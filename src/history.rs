use std::{
    collections::{BTreeMap, BTreeSet, HashMap},
    env,
    fs::{DirBuilder, File, OpenOptions, TryLockError},
    io::{self, Write},
    net::SocketAddr,
    os::unix::fs::{DirBuilderExt, OpenOptionsExt},
    path::{Path, PathBuf},
    sync::Arc,
    thread,
    time::{Duration, Instant},
};

use rusqlite::{named_params, params, Connection, OpenFlags, OptionalExtension};

mod retention;
pub use retention::{preview_retention, set_retention, storage, Expiry, Storage};

// The (interface, sampled_at) index can seek directly to each different name.
/// Aggregate history uses a name that cannot occur in the Linux interface list.
pub const MAIN_INTERFACE: &str = "Main interface";
pub const SYSTEM_TRAFFIC: &str = "Automatic traffic";

const INTERFACE_NAMES: &str = "WITH RECURSIVE names(name) AS (
    SELECT MIN(interface) FROM interface_usage
    UNION ALL
    SELECT (SELECT MIN(interface) FROM interface_usage WHERE interface > names.name)
    FROM names WHERE name IS NOT NULL
)";

pub type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;

#[derive(Debug, PartialEq, Eq)]
pub struct Bytes {
    pub received: Option<u64>,
    pub sent: Option<u64>,
}

impl Bytes {
    pub fn delta(old: (Option<u64>, Option<u64>), new: (Option<u64>, Option<u64>)) -> Option<Self> {
        fn difference(old: Option<u64>, new: Option<u64>) -> Option<u64> {
            new?.checked_sub(old?)
        }
        let received = difference(old.0, new.0);
        let sent = difference(old.1, new.1);
        (received.unwrap_or(0) > 0 || sent.unwrap_or(0) > 0).then_some(Self { received, sent })
    }

    fn sql_values(&self) -> Result<(Option<i64>, Option<i64>)> {
        Ok((
            self.received.map(i64::try_from).transpose()?,
            self.sent.map(i64::try_from).transpose()?,
        ))
    }
}

#[derive(Clone, Copy, Debug, Eq, Hash, PartialEq)]
pub enum Transport {
    Tcp = 6,
    Udp = 17,
}

pub struct Observation<'a> {
    pub interface: &'a str,
    /// Opaque capture-scope and device-lifetime identifier.
    pub identity: &'a str,
    pub timestamp_ns: i64,
    pub main: bool,
    pub service: Option<&'a str>,
    pub process_id: u32,
    pub process_generation: u64,
}

pub struct AppDelta<'a> {
    pub observation: Option<Observation<'a>>,
    /// The recorded process name, or no owner if both identity fields are absent.
    pub app: Option<&'a str>,
    pub executable: Option<&'a str>,
    pub remote: SocketAddr,
    pub transport: Transport,
    pub bytes: Bytes,
}

pub struct Recorder {
    db: Connection,
    _lock: File,
}

#[derive(Debug)]
pub struct RecorderBusy;

impl std::fmt::Display for RecorderBusy {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("the recorder database is busy")
    }
}

impl std::error::Error for RecorderBusy {}

impl Recorder {
    pub fn is_locked(path: &Path) -> io::Result<bool> {
        let file = match File::open(path) {
            Ok(file) => file,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(false),
            Err(error) => return Err(error),
        };
        // Take a shared lock on a read-only descriptor. It conflicts with the
        // recorder's exclusive lock and leaves SQLite's own locks alone.
        match file.try_lock_shared() {
            Ok(()) => Ok(false),
            Err(TryLockError::WouldBlock) => Ok(true),
            Err(TryLockError::Error(error)) => Err(error),
        }
    }

    pub fn open(path: &Path) -> Result<Self> {
        let lock = OpenOptions::new()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .mode(0o600)
            .open(path)?;
        // On Linux, flock is independent of SQLite's record locks. History readers
        // can still open the database while this process holds the recorder lock.
        let deadline = Instant::now() + Duration::from_millis(100);
        loop {
            match lock.try_lock() {
                Ok(()) => break,
                // A brief shared status probe can contend with this start too.
                Err(TryLockError::WouldBlock)
                    if Instant::now() < deadline && !Self::is_locked(path)? =>
                {
                    thread::sleep(Duration::from_millis(1));
                }
                Err(TryLockError::WouldBlock) => return Err(RecorderBusy.into()),
                Err(TryLockError::Error(error)) => return Err(error.into()),
            }
        }
        let mut db = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_WRITE)?;
        let schema = db.transaction()?;
        schema.execute_batch(
            "CREATE TABLE IF NOT EXISTS app_usage (
                 sampled_at INTEGER NOT NULL,
                 app TEXT,
                 remote TEXT NOT NULL,
                 received INTEGER,
                 sent INTEGER,
                 transport INTEGER NOT NULL DEFAULT 6
             );
             CREATE TABLE IF NOT EXISTS recorder_coverage (
                 singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
                 flow_events INTEGER NOT NULL,
                 pid INTEGER NOT NULL,
                 started TEXT NOT NULL
             );
             DELETE FROM recorder_coverage;
             CREATE INDEX IF NOT EXISTS app_usage_time ON app_usage (sampled_at);
             CREATE TABLE IF NOT EXISTS interface_usage (
                 sampled_at INTEGER NOT NULL,
                 interface TEXT NOT NULL,
                 received INTEGER,
                 sent INTEGER
             );
             CREATE INDEX IF NOT EXISTS interface_usage_name_time
                 ON interface_usage (interface, sampled_at);",
        )?;
        if !has_column(&schema, "transport")? {
            schema.execute(
                "ALTER TABLE app_usage ADD COLUMN transport INTEGER NOT NULL DEFAULT 6",
                [],
            )?;
        }
        if !has_column(&schema, "executable")? {
            schema.execute("ALTER TABLE app_usage ADD COLUMN executable TEXT", [])?;
        }
        let timed: bool = schema.query_row(
            "SELECT EXISTS(SELECT 1 FROM pragma_table_info('interface_usage') WHERE name = 'elapsed_ns')",
            [], |row| row.get(0),
        )?;
        if !timed {
            schema.execute(
                "ALTER TABLE interface_usage ADD COLUMN elapsed_ns INTEGER",
                [],
            )?;
        }
        let classified: bool = schema.query_row(
            "SELECT EXISTS(SELECT 1 FROM pragma_table_info('interface_usage') WHERE name = 'link_class')",
            [], |row| row.get(0),
        )?;
        if !classified {
            schema.execute("ALTER TABLE interface_usage ADD COLUMN link_class TEXT", [])?;
        }
        schema.execute(
            "CREATE INDEX IF NOT EXISTS interface_usage_time ON interface_usage(sampled_at)",
            [],
        )?;
        let upgraded_table: bool = schema.query_row("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='history_upgrade')",[],|row|row.get(0))?;
        let upgraded = upgraded_table
            && schema.query_row(
                "SELECT EXISTS(SELECT 1 FROM history_upgrade WHERE version=1)",
                [],
                |row| row.get::<_, bool>(0),
            )?;
        if !upgraded {
            // Reset and schema marker commit together. Older service-attribution
            // databases may already have some of these columns.
            schema.execute_batch("DELETE FROM app_usage; DELETE FROM interface_usage;")?;
            for (name, definition) in [
                ("interface", "TEXT"),
                ("interface_id", "TEXT"),
                ("observed_ns", "INTEGER"),
                ("main_selected", "INTEGER NOT NULL DEFAULT 0"),
                ("service", "TEXT"),
                ("process_id", "INTEGER"),
                ("process_generation", "INTEGER"),
            ] {
                if !has_column(&schema, name)? {
                    schema.execute(
                        &format!("ALTER TABLE app_usage ADD COLUMN {name} {definition}"),
                        [],
                    )?;
                }
            }
            for (name, definition) in [
                ("main_selected", "INTEGER NOT NULL DEFAULT 0"),
                ("interface_id", "TEXT"),
            ] {
                let exists: bool = schema.query_row("SELECT EXISTS(SELECT 1 FROM pragma_table_info('interface_usage') WHERE name=?1)",[name],|row|row.get(0))?;
                if !exists {
                    schema.execute(
                        &format!("ALTER TABLE interface_usage ADD COLUMN {name} {definition}"),
                        [],
                    )?;
                }
            }
            schema.execute_batch("CREATE TABLE IF NOT EXISTS history_upgrade(version INTEGER PRIMARY KEY,reset_at TEXT NOT NULL);
                INSERT INTO history_upgrade VALUES(1,strftime('%Y-%m-%dT%H:%M:%SZ','now'));")?;
            eprintln!(
                "Interface history upgrade: cleared unscoped traffic once; settings preserved"
            );
        }
        schema.execute_batch("CREATE INDEX IF NOT EXISTS app_usage_interface_time ON app_usage(interface, sampled_at);
            CREATE TABLE IF NOT EXISTS recorder_scope (singleton INTEGER PRIMARY KEY CHECK(singleton=1),
            requested TEXT NOT NULL, applied TEXT NOT NULL, helper_revision TEXT, error TEXT, updated INTEGER NOT NULL);")?;
        schema.execute("DELETE FROM recorder_scope", [])?;
        schema.execute(retention::CREATE_POLICY, [])?;
        schema.commit()?;
        Ok(Self { db, _lock: lock })
    }

    pub fn set_coverage(&self, flow_events: bool) -> Result<()> {
        self.db.execute(
            "INSERT OR REPLACE INTO recorder_coverage VALUES (1, ?1, ?2, ?3)",
            params![flow_events, std::process::id(), process_start("self")?],
        )?;
        Ok(())
    }

    pub fn prune(&mut self, timestamp: i64) -> Result<()> {
        // A busy reader can defer expiry without delaying the next capture.
        self.db.busy_timeout(Duration::from_millis(25))?;
        let result = retention::prune(&mut self.db, timestamp);
        self.db.busy_timeout(Duration::from_secs(5))?;
        result
    }

    pub fn write<'a>(
        &mut self,
        timestamp: i64,
        apps: impl Iterator<Item = AppDelta<'a>>,
        interfaces: impl Iterator<Item = (&'a str, Bytes)>,
    ) -> Result<()> {
        self.write_sample(timestamp, None, apps, interfaces)
    }

    pub fn write_sample<'a>(
        &mut self,
        timestamp: i64,
        elapsed: Option<Duration>,
        apps: impl Iterator<Item = AppDelta<'a>>,
        interfaces: impl Iterator<Item = (&'a str, Bytes)>,
    ) -> Result<()> {
        self.write_observed_sample(
            timestamp,
            elapsed,
            apps,
            interfaces.map(|(name, bytes)| (name, bytes, false, "")),
        )
    }

    pub fn write_observed_sample<'a>(
        &mut self,
        timestamp: i64,
        elapsed: Option<Duration>,
        apps: impl Iterator<Item = AppDelta<'a>>,
        interfaces: impl Iterator<Item = (&'a str, Bytes, bool, &'a str)>,
    ) -> Result<()> {
        let elapsed_ns = elapsed
            .map(|duration| i64::try_from(duration.as_nanos()))
            .transpose()?;
        let transaction = self.db.transaction()?;
        {
            let mut insert_app = transaction.prepare_cached(
                "INSERT INTO app_usage (sampled_at, app, remote, received, sent, transport, executable, interface, interface_id, observed_ns, main_selected, service, process_id, process_generation)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)",
            )?;
            for app in apps {
                let (received, sent) = app.bytes.sql_values()?;
                insert_app.execute(params![
                    app.observation
                        .as_ref()
                        .map_or(timestamp, |o| o.timestamp_ns / 1_000_000_000),
                    app.app,
                    app.remote.to_string(),
                    received,
                    sent,
                    app.transport as u8,
                    app.executable,
                    app.observation.as_ref().map(|o| o.interface),
                    app.observation.as_ref().map(|o| o.identity),
                    app.observation.as_ref().map(|o| o.timestamp_ns),
                    app.observation.as_ref().is_some_and(|o| o.main),
                    app.observation.as_ref().and_then(|o| o.service),
                    app.observation.as_ref().map(|o| o.process_id),
                    app.observation
                        .as_ref()
                        .map(|o| o.process_generation as i64)
                ])?;
            }
            let mut insert_interface = transaction.prepare_cached(
                "INSERT INTO interface_usage (sampled_at, interface, received, sent, elapsed_ns, link_class, main_selected, interface_id)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            )?;
            for (interface, bytes, main, identity) in interfaces {
                let (received, sent) = bytes.sql_values()?;
                insert_interface.execute(params![
                    timestamp,
                    interface,
                    received,
                    sent,
                    elapsed_ns,
                    crate::interfaces::link_class(interface),
                    main,
                    format!("{identity}:{interface}")
                ])?;
            }
        }
        transaction.commit()?;
        Ok(())
    }
}

pub fn create_default_directory(path: &Path) -> io::Result<()> {
    let directory = path
        .parent()
        .ok_or_else(|| io::Error::other("missing database directory"))?;
    DirBuilder::new()
        .recursive(true)
        .mode(0o700)
        .create(directory)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Range {
    from: i64,
    to: i64,
}

impl Range {
    pub fn new(from: i64, to: i64) -> io::Result<Self> {
        if from < 0 || from >= to {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "start must be a nonnegative Unix time before end",
            ));
        }
        Ok(Self { from, to })
    }

    pub fn from(self) -> i64 {
        self.from
    }

    pub fn to(self) -> i64 {
        self.to
    }
}

#[derive(Clone, Copy)]
pub enum Selection<'a> {
    All,
    App(Option<&'a str>),
    Endpoint(Option<&'a str>, &'a str),
    Interface(&'a str),
    Group(Option<Option<&'a str>>, &'a RemoteFilter),
}

pub type RemoteFilter = Arc<dyn Fn(&str) -> bool + Send + Sync>;

#[derive(Debug, PartialEq, Eq)]
pub struct Destination {
    /// The opaque application selection key. NULL denotes unattributed traffic.
    pub app: Option<String>,
    pub process_names: BTreeSet<String>,
    pub services: BTreeSet<String>,
    pub remote: String,
    pub bytes: Bytes,
}

#[derive(Debug, PartialEq, Eq)]
pub struct Bucket {
    pub from: i64,
    pub bytes: Bytes,
}

pub struct AppSeries {
    pub app: Option<String>,
    pub other: bool,
    pub buckets: Vec<Bucket>,
}

pub struct Snapshot {
    pub bounds: Option<Range>,
    pub period: Option<Range>,
    pub destinations: Vec<Destination>,
    pub breakdowns: BTreeMap<String, Vec<Destination>>,
    pub interfaces: Vec<String>,
    pub interface_totals: Option<Bytes>,
    pub parent_interfaces: BTreeMap<String, Bytes>,
    pub calendar: Vec<Bucket>,
    pub app_usage: Vec<AppSeries>,
    pub bucket_seconds: i64,
    pub buckets: Vec<Bucket>,
}

/// The caller uses the writer lock to decide whether coverage is currently active.
pub fn flow_coverage(path: &Path) -> Result<Option<bool>> {
    let mut db = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    let view = db.transaction()?;
    if !view.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_schema WHERE name = 'recorder_coverage')",
        [],
        |row| row.get::<_, bool>(0),
    )? {
        return Ok(Some(false)); // Preview recorder.
    }
    let state = view
        .query_row(
            "SELECT flow_events, pid, started FROM recorder_coverage",
            [],
            |row| {
                Ok((
                    row.get::<_, bool>(0)?,
                    row.get::<_, u32>(1)?,
                    row.get::<_, String>(2)?,
                ))
            },
        )
        .optional()?;
    Ok(state.map(|(flow_events, pid, started)| {
        flow_events && process_start(&pid.to_string()).is_ok_and(|value| value == started)
    }))
}

fn process_start(pid: &str) -> io::Result<String> {
    let stat = std::fs::read_to_string(format!("/proc/{pid}/stat"))?;
    // The command field is parenthesized and may itself contain spaces or ')'.
    stat.rsplit_once(')')
        .and_then(|(_, fields)| fields.split_whitespace().nth(19))
        .map(str::to_owned)
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidData, "missing process start time"))
}

fn has_column(db: &Connection, name: &str) -> rusqlite::Result<bool> {
    db.query_row(
        "SELECT EXISTS(SELECT 1 FROM pragma_table_info('app_usage') WHERE name = ?1)",
        [name],
        |row| row.get(0),
    )
}

struct AppColumns {
    identity: &'static str,
    endpoint: &'static str,
    service: &'static str,
}

impl AppColumns {
    fn read(db: &Connection) -> rusqlite::Result<Self> {
        // The namespaces keep a path, a recorded name and NULL disjoint.
        let service = if has_column(db, "service")? {
            "service"
        } else {
            "NULL"
        };
        let identity = if service == "service" && has_column(db, "executable")? {
            "COALESCE('svc:' || service, 'exe:' || executable, 'name:' || app)"
        } else if service == "service" {
            "COALESCE('svc:' || service, 'name:' || app)"
        } else if has_column(db, "executable")? {
            "COALESCE('exe:' || executable, 'name:' || app)"
        } else {
            "'name:' || app"
        };
        // TCP keeps the preview endpoint key. A socket address contains no whitespace.
        let endpoint = if has_column(db, "transport")? {
            "CASE WHEN transport = 17 THEN remote || ' UDP' ELSE remote END"
        } else {
            "remote"
        };
        Ok(Self {
            identity,
            endpoint,
            service,
        })
    }

    fn selection_filter(&self, grouped: bool) -> String {
        let Self {
            identity, endpoint, ..
        } = self;
        let mut filter = format!(
            "(:filter = 0 OR ({identity}) IS :app) AND (:filter < 2 OR ({endpoint}) = :remote)"
        );
        if grouped {
            filter.push_str(&format!(" AND remote_in_group({endpoint})"));
        }
        filter
    }
}

fn application_totals(
    db: &Connection,
    range: Range,
    columns: &AppColumns,
) -> Result<Vec<Destination>> {
    let AppColumns {
        identity,
        endpoint,
        service,
    } = columns;
    let mut statement = db.prepare(&format!(
        "SELECT {identity} AS identity, {endpoint} AS destination, app, SUM(received), SUM(sent), {service} AS recorded_service
         FROM app_usage WHERE sampled_at >= ?1 AND sampled_at < ?2
         GROUP BY identity, destination, app, recorded_service"
    ))?;
    let mut rows = statement.query(params![range.from, range.to])?;
    let mut groups = AppGroups::default();
    while let Some(row) = rows.next()? {
        groups.add(
            row.get(0)?,
            row.get(1)?,
            row.get(2)?,
            row.get(5)?,
            Sums([row.get(3)?, row.get(4)?]),
        )?;
    }
    groups.destinations()
}

// Keep SQLite's NULL and signed SUM behavior while aggregating a full table
// scan without sorting one temporary record per sample.
#[derive(Clone, Copy, Default)]
struct Sums([Option<i64>; 2]);

impl Sums {
    fn add(&mut self, sample: Self) -> Result<()> {
        for (total, value) in self.0.iter_mut().zip(sample.0) {
            if let Some(value) = value {
                *total = Some(
                    total
                        .unwrap_or(0)
                        .checked_add(value)
                        .ok_or_else(|| io::Error::other("integer overflow in history totals"))?,
                );
            }
        }
        Ok(())
    }

    fn bytes(self) -> Result<Bytes> {
        let [received, sent] = self.0;
        Ok(Bytes {
            received: received.map(u64::try_from).transpose()?,
            sent: sent.map(u64::try_from).transpose()?,
        })
    }
}

#[derive(Default)]
struct AppTotal {
    totals: Sums,
    names: BTreeSet<String>,
    services: BTreeSet<String>,
}

#[derive(Default)]
struct AppGroups(HashMap<(Option<String>, String), AppTotal>);

impl AppGroups {
    fn add(
        &mut self,
        app: Option<String>,
        remote: String,
        name: Option<String>,
        service: Option<String>,
        sample: Sums,
    ) -> Result<()> {
        let row = self.0.entry((app, remote)).or_default();
        row.names.extend(name);
        row.services.extend(service);
        row.totals.add(sample)
    }

    fn destinations(self) -> Result<Vec<Destination>> {
        let mut groups: Vec<_> = self.0.into_iter().collect();
        groups.sort_unstable_by(|(left, _), (right, _)| left.cmp(right));
        groups
            .into_iter()
            .map(
                |(
                    (app, remote),
                    AppTotal {
                        totals,
                        names: process_names,
                        services,
                    },
                )| {
                    Ok(Destination {
                        app,
                        process_names,
                        services,
                        remote,
                        bytes: totals.bytes()?,
                    })
                },
            )
            .collect()
    }
}

struct AppHistory {
    destinations: Vec<Destination>,
    buckets: Vec<Bucket>,
    app_usage: Vec<AppSeries>,
}

fn usage_series<'a>(
    samples: HashMap<(Option<String>, i64), Sums>,
    destinations: impl IntoIterator<Item = &'a Destination>,
) -> Result<Vec<AppSeries>> {
    let mut totals = HashMap::<&str, u128>::new();
    for row in destinations {
        if let Some(app) = row.app.as_deref() {
            *totals.entry(app).or_default() += u128::from(row.bytes.received.unwrap_or(0))
                + u128::from(row.bytes.sent.unwrap_or(0));
        }
    }
    let mut ranked: Vec<_> = totals.into_iter().collect();
    ranked.sort_unstable_by_key(|&(app, bytes)| (std::cmp::Reverse(bytes), app));
    let top: BTreeSet<_> = ranked.into_iter().take(6).map(|(app, _)| app).collect();
    let mut groups = BTreeMap::<_, Vec<Bucket>>::new();
    let mut other = HashMap::<i64, Sums>::new();
    for ((app, from), sample) in samples {
        if app.as_deref().is_some_and(|app| !top.contains(app)) {
            other.entry(from).or_default().add(sample)?;
        } else {
            groups.entry(app).or_default().push(Bucket {
                from,
                bytes: sample.bytes()?,
            });
        }
    }
    let mut series: Vec<_> = groups
        .into_iter()
        .map(|(app, mut buckets)| {
            buckets.sort_unstable_by_key(|bucket| bucket.from);
            AppSeries {
                app,
                other: false,
                buckets,
            }
        })
        .collect();
    if !other.is_empty() {
        let mut buckets = other
            .into_iter()
            .map(|(from, sample)| {
                Ok(Bucket {
                    from,
                    bytes: sample.bytes()?,
                })
            })
            .collect::<Result<Vec<_>>>()?;
        buckets.sort_unstable_by_key(|bucket| bucket.from);
        series.push(AppSeries {
            app: None,
            other: true,
            buckets,
        });
    }
    Ok(series)
}

fn stream_app_history(
    db: &Connection,
    range: Range,
    bucket_seconds: i64,
    selection: Selection<'_>,
    columns: &AppColumns,
    app_usage: bool,
    full_history: bool,
) -> Result<AppHistory> {
    let AppColumns {
        identity,
        endpoint,
        service,
    } = columns;
    let query = format!(
        "SELECT sampled_at, {identity}, {endpoint}, app, received, sent, {service} FROM app_usage"
    );
    let mut statement = if full_history {
        db.prepare(&query)?
    } else {
        db.prepare(&format!(
            "{query} WHERE sampled_at >= ?1 AND sampled_at < ?2"
        ))?
    };
    let mut rows = if full_history {
        statement.query([])?
    } else {
        statement.query(params![range.from, range.to])?
    };
    let mut groups = AppGroups::default();
    let mut buckets = [None::<Sums>; 121];
    let mut by_app = HashMap::<_, Sums>::new();
    let mut remote_matches = HashMap::new();
    let split_apps = matches!(selection, Selection::All | Selection::Group(None, _));
    // App Usage aligns to Unix time. Speed retains its existing window-relative buckets.
    let anchor = if app_usage {
        range.from / bucket_seconds * bucket_seconds
    } else {
        range.from
    };
    while let Some(row) = rows.next()? {
        let time: i64 = row.get(0)?;
        let app: Option<String> = row.get(1)?;
        let remote: String = row.get(2)?;
        let sample = Sums([row.get(4)?, row.get(5)?]);
        let selected = match selection {
            Selection::All => true,
            Selection::App(id) => app.as_deref() == id,
            Selection::Endpoint(id, address) => app.as_deref() == id && remote == address,
            Selection::Interface(_) => false,
            Selection::Group(id, predicate) => {
                id.is_none_or(|id| app.as_deref() == id)
                    && match remote_matches.get(&remote) {
                        Some(&matches) => matches,
                        None => {
                            let matches = predicate(&remote);
                            remote_matches.insert(remote.clone(), matches);
                            matches
                        }
                    }
            }
        };
        if selected {
            let index = (time - anchor) / bucket_seconds;
            buckets[index as usize]
                .get_or_insert_default()
                .add(sample)?;
            if app_usage && split_apps {
                by_app
                    .entry((app.clone(), anchor + index * bucket_seconds))
                    .or_default()
                    .add(sample)?;
            }
        }
        groups.add(app, remote, row.get(3)?, row.get(6)?, sample)?;
    }
    let destinations = groups.destinations()?;
    let make_buckets = || {
        buckets
            .iter()
            .enumerate()
            .filter_map(|(index, totals)| totals.map(|totals| (index, totals)))
            .map(|(index, totals)| {
                Ok(Bucket {
                    from: anchor + index as i64 * bucket_seconds,
                    bytes: totals.bytes()?,
                })
            })
            .collect::<Result<Vec<_>>>()
    };
    let app_usage = if app_usage {
        match selection {
            Selection::All | Selection::Group(None, _) => usage_series(
                by_app,
                destinations.iter().filter(|row| match selection {
                    Selection::Group(None, _) => remote_matches[&row.remote],
                    _ => true,
                }),
            )?,
            Selection::App(id) | Selection::Endpoint(id, _) | Selection::Group(Some(id), _) => {
                vec![AppSeries {
                    app: id.map(str::to_owned),
                    other: false,
                    buckets: make_buckets()?,
                }]
            }
            Selection::Interface(_) => Vec::new(),
        }
    } else {
        Vec::new()
    };
    Ok(AppHistory {
        destinations,
        buckets: make_buckets()?,
        app_usage,
    })
}

// Quantized widths stay fixed as a rolling range moves by one second.
fn aligned_bucket_seconds(span: i64) -> i64 {
    let minimum = 1 + (span - 1) / 120;
    [
        1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1_800, 3_600, 7_200, 14_400, 28_800, 43_200,
        86_400, 172_800, 604_800, 1_209_600, 2_419_200,
    ]
    .into_iter()
    .find(|&width| width >= minimum)
    .unwrap_or_else(|| (1 + (minimum - 1) / 2_419_200) * 2_419_200)
}

fn grouped(source: &str) -> bool {
    source == SYSTEM_TRAFFIC || source.starts_with("Custom:")
}

// Linux adapter names cannot contain whitespace or a slash. Match whole
// selection tokens so an adapter selected by both name and class counts once.
fn interface_filter(db: &Connection, source: &str, parameter: &str) -> rusqlite::Result<String> {
    if source == MAIN_INTERFACE && db.query_row("SELECT EXISTS(SELECT 1 FROM pragma_table_info('interface_usage') WHERE name='main_selected')", [], |row| row.get::<_,bool>(0))? { return Ok(format!("({parameter} IS NOT NULL AND main_selected=1)")); }

    if !grouped(source) {
        return Ok(format!("interface = {parameter}"));
    }
    let classified: bool = db.query_row(
        "SELECT EXISTS(SELECT 1 FROM pragma_table_info('interface_usage') WHERE name='link_class')",
        [],
        |row| row.get(0),
    )?;
    let class = if classified { "link_class" } else { "NULL" };
    if source == SYSTEM_TRAFFIC {
        return Ok(format!(
            "{class} IN ('/wifi', '/ethernet') AND {parameter} IS NOT NULL"
        ));
    }
    let tokens = format!("(' ' || substr({parameter}, 8) || ' ')");
    Ok(format!("(instr({tokens}, ' ' || interface || ' ') > 0 OR instr({tokens}, ' ' || {class} || ' ') > 0)"))
}

pub fn recorded_external_interfaces(path: &Path, class: Option<&str>) -> Result<Vec<String>> {
    let db = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    let mut stmt = db.prepare(&format!(
        "{INTERFACE_NAMES} SELECT name FROM names WHERE EXISTS (
            SELECT 1 FROM interface_usage WHERE interface = name
            AND link_class IN ('/wifi', '/ethernet') AND (?1 IS NULL OR link_class = ?1)
        )"
    ))?;
    let names = stmt
        .query_map([class], |row| row.get(0))?
        .collect::<rusqlite::Result<_>>()?;
    Ok(names)
}

fn interface_totals(
    db: &Connection,
    from: i64,
    to: i64,
    interface: &str,
) -> rusqlite::Result<Option<Bytes>> {
    let filter = interface_filter(db, interface, "?3")?;
    db.query_row(
        &format!(
            "SELECT SUM(received), SUM(sent) FROM interface_usage
         WHERE sampled_at >= ?1 AND sampled_at < ?2 AND {filter} HAVING COUNT(*) > 0"
        ),
        params![from, to, interface],
        |row| {
            Ok(Bytes {
                received: row.get(0)?,
                sent: row.get(1)?,
            })
        },
    )
    .optional()
}

// Each SELECT can seek to its interval and aggregate without a temporary GROUP BY
// for the samples. The compound query returns at most one row per interval.
fn calendar_buckets(
    db: &Connection,
    intervals: &[Range],
    interface: Option<&str>,
    app_filter: i64,
    app: Option<&str>,
    remote: Option<&str>,
    filter_sql: &str,
) -> Result<Vec<Bucket>> {
    let source = if let Some(name) = interface {
        format!(
            "interface_usage WHERE {}",
            interface_filter(db, name, "?1")?
        )
    } else if filter_sql.is_empty() {
        "app_usage WHERE 1".to_owned()
    } else {
        format!("app_usage WHERE {filter_sql}")
    };
    let sql = intervals
        .iter()
        .map(|range| {
            let Range { from, to } = range;
            format!(
                "SELECT {from}, SUM(received), SUM(sent) FROM {source}
                 AND sampled_at >= {from} AND sampled_at < {to} HAVING COUNT(*) > 0"
            )
        })
        .collect::<Vec<_>>()
        .join(" UNION ALL ");
    let mut statement = db.prepare(&sql)?;
    let rows = match interface {
        Some(name) => statement.query([name])?,
        None if filter_sql.is_empty() => statement.query([])?,
        None => statement
            .query(named_params! {":filter": app_filter, ":app": app, ":remote": remote})?,
    };
    Ok(rows.mapped(read_bucket).collect::<rusqlite::Result<_>>()?)
}

/// Read only the global application calendar, without resolving identities,
/// destinations, or interface counters.
pub fn global_calendar(path: &Path, intervals: &[Range]) -> Result<Vec<Bucket>> {
    let db = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    db.busy_timeout(Duration::from_millis(250))?;
    calendar_buckets(&db, intervals, None, 0, None, None, "")
}

pub fn interface_calendar(path: &Path, intervals: &[Range], name: &str) -> Result<Vec<Bucket>> {
    let db = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    db.busy_timeout(Duration::from_millis(250))?;
    calendar_buckets(&db, intervals, Some(name), 0, None, None, "")
}

/// Return the most recent fresh counter delta and its measured interval.
pub fn recent_interface_sample(
    path: &Path,
    name: &str,
    now: i64,
) -> Result<Option<(Bytes, Duration)>> {
    let db = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    db.busy_timeout(Duration::from_millis(250))?;
    let filter = interface_filter(&db, name, "?1")?;
    Ok(db
        .query_row(
            &format!(
                "SELECT SUM(received), SUM(sent), elapsed_ns FROM interface_usage
         WHERE {filter} AND sampled_at BETWEEN ?2 AND ?3 AND elapsed_ns > 0
         GROUP BY sampled_at, elapsed_ns ORDER BY sampled_at DESC, MAX(rowid) DESC LIMIT 1"
            ),
            params![name, now.saturating_sub(2), now],
            |row| {
                Ok((
                    Bytes {
                        received: row.get(0)?,
                        sent: row.get(1)?,
                    },
                    Duration::from_nanos(row.get(2)?),
                ))
            },
        )
        .optional()?)
}

fn read_bucket(row: &rusqlite::Row<'_>) -> rusqlite::Result<Bucket> {
    Ok(Bucket {
        from: row.get(0)?,
        bytes: Bytes {
            received: row.get(1)?,
            sent: row.get(2)?,
        },
    })
}

pub fn browse(path: &Path, period: Option<Range>, selection: Selection<'_>) -> Result<Snapshot> {
    browse_with_calendar(path, period, selection, &[])
}

pub fn browse_with_calendar(
    path: &Path,
    period: Option<Range>,
    selection: Selection<'_>,
    intervals: &[Range],
) -> Result<Snapshot> {
    browse_timeline(path, period, selection, intervals, None)
}

pub fn browse_timeline(
    path: &Path,
    period: Option<Range>,
    selection: Selection<'_>,
    intervals: &[Range],
    app_usage_span: Option<i64>,
) -> Result<Snapshot> {
    browse_snapshot(
        path,
        period,
        selection,
        intervals,
        app_usage_span,
        false,
        None,
    )
}

pub fn browse_parent(
    path: &Path,
    period: Range,
    intervals: &[Range],
    calendar_interface: Option<&str>,
) -> Result<Snapshot> {
    browse_snapshot(
        path,
        Some(period),
        Selection::All,
        intervals,
        None,
        true,
        calendar_interface,
    )
}

fn browse_snapshot(
    path: &Path,
    period: Option<Range>,
    selection: Selection<'_>,
    intervals: &[Range],
    app_usage_span: Option<i64>,
    include_parent_interfaces: bool,
    calendar_interface: Option<&str>,
) -> Result<Snapshot> {
    browse_snapshot_scoped(
        path,
        period,
        selection,
        intervals,
        app_usage_span,
        include_parent_interfaces,
        calendar_interface,
        None,
    )
}

#[allow(clippy::too_many_arguments)]
fn browse_snapshot_scoped(
    path: &Path,
    period: Option<Range>,
    selection: Selection<'_>,
    intervals: &[Range],
    app_usage_span: Option<i64>,
    include_parent_interfaces: bool,
    calendar_interface: Option<&str>,
    application_scope: Option<(&str, Option<&str>)>,
) -> Result<Snapshot> {
    if intervals.len() > 31 || intervals.windows(2).any(|pair| pair[0].to != pair[1].from) {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "expected up to 31 consecutive calendar intervals",
        )
        .into());
    }
    let mut db = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    // Keep the bounds, tree and graph on the same committed version during recording.
    if let Some((scope, interface)) = application_scope {
        apply_application_scope(&db, scope, interface)?;
    }
    let view = db.transaction()?;
    let (mut first, mut last): (Option<i64>, Option<i64>) = view.query_row(
        "SELECT (SELECT MIN(sampled_at) FROM app_usage),
                (SELECT MAX(sampled_at) FROM app_usage)",
        [],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )?;
    let mut statement = view.prepare(&format!(
        "{INTERFACE_NAMES}
         SELECT name,
            (SELECT MIN(sampled_at) FROM interface_usage WHERE interface = name),
            (SELECT MAX(sampled_at) FROM interface_usage WHERE interface = name)
         FROM names WHERE name IS NOT NULL ORDER BY name"
    ))?;
    let mut rows = statement.query([])?;
    let mut interfaces = Vec::new();
    while let Some(row) = rows.next()? {
        interfaces.push(row.get(0)?);
        let start: i64 = row.get(1)?;
        let end: i64 = row.get(2)?;
        first = Some(first.map_or(start, |first| first.min(start)));
        last = Some(last.map_or(end, |last| last.max(end)));
    }
    let bounds = first
        .zip(last)
        .map(|(first, last)| Range::new(first, last.saturating_add(1)))
        .transpose()?;
    let Some(range) = period.or(bounds) else {
        return Ok(Snapshot {
            bounds,
            period: None,
            destinations: Vec::new(),
            breakdowns: BTreeMap::new(),
            interfaces,
            interface_totals: None,
            parent_interfaces: BTreeMap::new(),
            calendar: Vec::new(),
            app_usage: Vec::new(),
            bucket_seconds: 1,
            buckets: Vec::new(),
        });
    };
    let mut parent_interfaces = BTreeMap::new();
    if include_parent_interfaces {
        for name in interfaces
            .iter()
            .map(String::as_str)
            .chain(calendar_interface.filter(|name| grouped(name)))
        {
            if let Some(bytes) = interface_totals(&view, range.from, range.to, name)? {
                parent_interfaces.insert(name.to_owned(), bytes);
            }
        }
    }
    let app_usage_span = app_usage_span.filter(|_| !matches!(selection, Selection::Interface(_)));
    let span = range.to - range.from;
    let bucket_seconds = match app_usage_span {
        Some(planned) => aligned_bucket_seconds(planned.max(span)),
        None => 1 + (span - 1) / 120,
    };
    let columns = AppColumns::read(&view)?;
    let mut breakdowns = BTreeMap::new();
    if application_scope.is_some() && has_column(&view, "interface")? {
        let sql = format!("SELECT interface, {} AS identity, {} AS destination, app, SUM(received), SUM(sent), {} AS recorded_service FROM app_usage WHERE sampled_at>=?1 AND sampled_at<?2 GROUP BY interface, identity, destination, app, recorded_service", columns.identity, columns.endpoint, columns.service);
        let mut statement = view.prepare(&sql)?;
        let mut rows = statement.query(params![range.from, range.to])?;
        let mut groups = BTreeMap::<String, AppGroups>::new();
        while let Some(row) = rows.next()? {
            if let Some(name) = row.get::<_, Option<String>>(0)? {
                groups.entry(name).or_default().add(
                    row.get(1)?,
                    row.get(2)?,
                    row.get(3)?,
                    row.get(6)?,
                    Sums([row.get(4)?, row.get(5)?]),
                )?;
            }
        }
        for (name, group) in groups {
            breakdowns.insert(name, group.destinations()?);
        }
    }

    for name in &interfaces {
        if application_scope.is_some() {
            breakdowns.entry(name.clone()).or_default();
        }
    }
    let (interface, filter, app, remote) = match selection {
        Selection::Interface(name) => (Some(name), 0, None, None),
        Selection::All => (None, 0, None, None),
        Selection::App(app) => (None, 1, app, None),
        Selection::Endpoint(app, remote) => (None, 2, app, Some(remote)),
        Selection::Group(app, predicate) => {
            let predicate = Arc::clone(predicate);
            let cache = std::cell::RefCell::new(HashMap::new());
            view.create_scalar_function(
                "remote_in_group",
                1,
                rusqlite::functions::FunctionFlags::SQLITE_DETERMINISTIC,
                move |ctx| {
                    let remote = ctx.get_raw(0).as_str()?;
                    if let Some(&matches) = cache.borrow().get(remote) {
                        return Ok(matches);
                    }
                    let matches = predicate(remote);
                    cache.borrow_mut().insert(remote.to_owned(), matches);
                    Ok(matches)
                },
            )?;
            (None, i64::from(app.is_some()), app.flatten(), None)
        }
    };
    let filter_sql = columns.selection_filter(matches!(selection, Selection::Group(..)));
    let calendar = if intervals.is_empty() {
        Vec::new()
    } else {
        calendar_buckets(
            &view,
            intervals,
            calendar_interface.or(interface),
            filter,
            app,
            remote,
            if matches!(selection, Selection::All) {
                ""
            } else {
                &filter_sql
            },
        )?
    };
    let full_history =
        bounds.is_some_and(|bounds| range.from <= bounds.from && range.to >= bounds.to);
    let destinations = if full_history || app_usage_span.is_some() {
        let result = stream_app_history(
            &view,
            range,
            bucket_seconds,
            selection,
            &columns,
            app_usage_span.is_some(),
            full_history,
        )?;
        if interface.is_none() {
            return Ok(Snapshot {
                bounds,
                period: Some(range),
                destinations: result.destinations,
                breakdowns,
                interfaces,
                interface_totals: None,
                parent_interfaces,
                calendar,
                bucket_seconds,
                buckets: result.buckets,
                app_usage: result.app_usage,
            });
        }
        result.destinations
    } else {
        application_totals(&view, range, &columns)?
    };
    let mut statement;
    let (rows, interface_totals) = if let Some(name) = interface {
        let filter = interface_filter(&view, name, "?4")?;
        statement = view.prepare(&format!(
            "SELECT ?1 + (sampled_at - ?1) / ?3 * ?3 AS bucket, SUM(received), SUM(sent)
             FROM interface_usage
             WHERE sampled_at >= ?1 AND sampled_at < ?2 AND {filter}
             GROUP BY bucket ORDER BY bucket"
        ))?;
        (
            statement.query(params![range.from, range.to, bucket_seconds, name])?,
            interface_totals(&view, range.from, range.to, name)?,
        )
    } else {
        statement = view.prepare(&format!(
            "SELECT :from + (sampled_at - :from) / :seconds * :seconds AS bucket, SUM(received), SUM(sent)
             FROM app_usage
             WHERE sampled_at >= :from AND sampled_at < :to AND {filter_sql}
             GROUP BY bucket ORDER BY bucket"
        ))?;
        (
            statement.query(named_params! {
                ":from": range.from, ":to": range.to, ":seconds": bucket_seconds,
                ":filter": filter, ":app": app, ":remote": remote,
            })?,
            None,
        )
    };
    let buckets = rows.mapped(read_bucket).collect::<rusqlite::Result<_>>()?;
    Ok(Snapshot {
        bounds,
        period: Some(range),
        destinations,
        breakdowns,
        interfaces,
        interface_totals,
        parent_interfaces,
        calendar,
        app_usage: Vec::new(),
        bucket_seconds,
        buckets,
    })
}

pub fn write_history(
    path: &Path,
    from: i64,
    to: i64,
    interface: Option<&str>,
    mut out: impl Write,
) -> Result<()> {
    let mut db = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    let view = db.transaction()?;
    let display = |value: Option<u64>| {
        value.map_or_else(|| "unavailable".to_owned(), |value| value.to_string())
    };
    if let Some(interface) = interface {
        let totals = interface_totals(&view, from, to, interface)?;
        writeln!(out, "Interface\tReceived B\tSent B")?;
        if let Some(bytes) = totals {
            writeln!(
                out,
                "{interface}\t{}\t{}",
                display(bytes.received),
                display(bytes.sent)
            )?;
        }
        writeln!(out, "Application\tRemote destination\tReceived B\tSent B")?;
        if has_column(&view, "interface")? {
            let filter = if interface == MAIN_INTERFACE {
                "main_selected=1"
            } else {
                "interface=?3"
            };
            let columns = AppColumns::read(&view)?;
            let sql = format!("SELECT {} AS identity, {}, SUM(received), SUM(sent) FROM app_usage WHERE sampled_at>=?1 AND sampled_at<?2 AND {filter} GROUP BY identity, remote, transport", columns.identity, columns.endpoint);
            let mut statement = view.prepare(&sql)?;
            let mut rows = if interface == MAIN_INTERFACE {
                statement.query(params![from, to])?
            } else {
                statement.query(params![from, to, interface])?
            };
            while let Some(row) = rows.next()? {
                writeln!(
                    out,
                    "{}\t{}\t{}\t{}",
                    row.get::<_, Option<String>>(0)?
                        .unwrap_or_else(|| "Unattributed".into()),
                    row.get::<_, String>(1)?,
                    display(row.get(2)?),
                    display(row.get(3)?)
                )?;
            }
        }
        return Ok(());
    }
    let destinations = application_totals(&view, Range::new(from, to)?, &AppColumns::read(&view)?)?;
    writeln!(out, "Application\tRemote destination\tReceived B\tSent B")?;
    for row in destinations {
        let names = row
            .process_names
            .iter()
            .cloned()
            .collect::<Vec<_>>()
            .join(", ");
        let name = match row.app.as_deref() {
            None => "Unattributed".to_owned(),
            Some(id) if id.starts_with("exe:") => format!("{names} [{}]", id[4..].escape_debug()),
            Some(id) if id.starts_with("svc:") => id[4..].escape_debug().to_string(),
            Some("name:Unattributed") => "\"Unattributed\"".to_owned(),
            Some(_) => names,
        };
        writeln!(
            out,
            "{name}\t{}\t{}\t{}",
            row.remote,
            display(row.bytes.received),
            display(row.bytes.sent)
        )?;
    }
    Ok(())
}

pub fn default_path() -> io::Result<PathBuf> {
    let state = env::var_os("XDG_STATE_HOME")
        .map(PathBuf::from)
        .filter(|path| path.is_absolute())
        .or_else(|| {
            env::var_os("HOME")
                .filter(|home| !home.is_empty())
                .map(|home| PathBuf::from(home).join(".local/state"))
        })
        .ok_or_else(|| io::Error::other("set XDG_STATE_HOME or specify --db PATH"))?;
    Ok(state.join("traffic-monitor/usage.sqlite3"))
}

impl Recorder {
    pub fn scope_status(
        &self,
        requested: &str,
        applied: &[String],
        helper_revision: Option<u64>,
        error: Option<&str>,
        timestamp: i64,
    ) -> Result<()> {
        self.db.execute(
            "INSERT OR REPLACE INTO recorder_scope VALUES(1,?1,?2,?3,?4,?5)",
            params![
                requested,
                applied.join(" "),
                helper_revision.map(|r| r.to_string()),
                error,
                timestamp
            ],
        )?;
        Ok(())
    }
}

/// A connection-local view applies the same interface intersection to every
/// application query (tree, time series, calendar, grouping and map).
fn apply_application_scope(db: &Connection, source: &str, interface: Option<&str>) -> Result<()> {
    db.execute_batch("CREATE TEMP TABLE selected_interfaces(name TEXT PRIMARY KEY)")?;
    let names = source.strip_prefix("Custom:").unwrap_or(source);
    for name in names.split_whitespace() {
        db.execute(
            "INSERT OR IGNORE INTO selected_interfaces VALUES(?1)",
            [name],
        )?;
    }
    let modern = has_column(db, "interface")?;
    let filter = if !modern {
        "0"
    } else if source == MAIN_INTERFACE {
        "main_selected=1"
    } else {
        "interface IN (SELECT name FROM temp.selected_interfaces)"
    };
    db.execute_batch("CREATE TEMP TABLE interface_intersection(name TEXT)")?;
    if let Some(name) = interface {
        db.execute("INSERT INTO interface_intersection VALUES(?1)", [name])?;
    }
    let intersection = if interface.is_some() {
        " AND interface IN (SELECT name FROM temp.interface_intersection)"
    } else {
        ""
    };
    db.execute_batch(&format!(
        "CREATE TEMP VIEW app_usage AS SELECT * FROM main.app_usage WHERE {filter}{intersection}"
    ))?;
    let adapter_filter = if source == MAIN_INTERFACE {
        "main_selected=1"
    } else {
        "interface IN (SELECT name FROM temp.selected_interfaces)"
    };
    let has_main: bool = db.query_row("SELECT EXISTS(SELECT 1 FROM pragma_table_info('interface_usage') WHERE name='main_selected')", [], |row| row.get(0))?;
    db.execute_batch(&format!("CREATE TEMP VIEW interface_usage AS SELECT rowid, * FROM main.interface_usage WHERE {}{intersection}", if has_main { adapter_filter } else { "0" }))?;
    Ok(())
}

pub fn browse_scoped(
    path: &Path,
    period: Option<Range>,
    selection: Selection<'_>,
    intervals: &[Range],
    app_usage_span: Option<i64>,
    scope: &str,
    interface: Option<&str>,
) -> Result<Snapshot> {
    browse_snapshot_scoped(
        path,
        period,
        selection,
        intervals,
        app_usage_span,
        true,
        Some(scope),
        Some((scope, interface)),
    )
}

/// Current recorder PID, validated by the existing process-generation coverage check.
pub fn recorder_pid(path: &Path) -> Result<Option<u32>> {
    if flow_coverage(path)?.is_none() {
        return Ok(None);
    }
    let db = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    Ok(db
        .query_row("SELECT pid FROM recorder_coverage", [], |row| row.get(0))
        .optional()?)
}

pub struct ScopeState {
    pub helper_revision: Option<String>,
    pub updated: i64,
    pub requested: String,
    pub applied: Vec<String>,
    pub error: Option<String>,
}
pub fn scope_state(path: &Path) -> Result<Option<ScopeState>> {
    let db = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    Ok(db
        .query_row(
            "SELECT requested,applied,error,helper_revision,updated FROM recorder_scope WHERE singleton=1",
            [],
            |row| {
                Ok(ScopeState {
                    helper_revision: row.get(3)?,
                    updated: row.get(4)?,
                    requested: row.get(0)?,
                    applied: row
                        .get::<_, String>(1)?
                        .split_whitespace()
                        .map(str::to_owned)
                        .collect(),
                    error: row.get(2)?,
                })
            },
        )
        .optional()?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn upgrade_resets_once_and_scoped_views_preserve_adapter_app_intersections() -> Result<()> {
        let path = env::temp_dir().join(format!(
            "traffic-scope-{}-{}.sqlite",
            std::process::id(),
            SystemTime::now().duration_since(UNIX_EPOCH)?.as_nanos()
        ));
        let db = Connection::open(&path)?;
        db.execute_batch("CREATE TABLE app_usage(sampled_at INTEGER,app TEXT,remote TEXT,received INTEGER,sent INTEGER,service TEXT);
            CREATE TABLE interface_usage(sampled_at INTEGER,interface TEXT,received INTEGER,sent INTEGER);
            INSERT INTO app_usage(sampled_at,app,remote,received,sent) VALUES(1,'legacy','192.0.2.1:80',100,100);
            INSERT INTO interface_usage VALUES(1,'legacy0',100,100);
            CREATE TRIGGER fail_reset BEFORE DELETE ON interface_usage BEGIN SELECT RAISE(ABORT,'fixture failure'); END;
            CREATE TABLE unrelated(value TEXT); INSERT INTO unrelated VALUES('keep');
            CREATE TABLE history_retention(id INTEGER PRIMARY KEY,days INTEGER); INSERT INTO history_retention VALUES(1,30);")?;
        drop(db);
        assert!(Recorder::open(&path).is_err());
        let check = Connection::open(&path)?;
        assert_eq!(
            check.query_row("SELECT COUNT(*) FROM app_usage", [], |row| row
                .get::<_, u64>(0))?,
            1
        );
        check.execute_batch("DROP TRIGGER fail_reset")?;
        drop(check);
        let mut recorder = Recorder::open(&path)?;
        assert_eq!(
            recorder
                .db
                .query_row("SELECT COUNT(*) FROM app_usage", [], |row| row
                    .get::<_, u64>(0))?,
            0
        );
        assert_eq!(storage(&path)?.days, Some(30));
        assert_eq!(
            recorder
                .db
                .query_row("SELECT value FROM unrelated", [], |row| row
                    .get::<_, String>(0))?,
            "keep"
        );
        for (name, rx, tx) in [("cw-a", 80, 10), ("cw-b", 20, 5)] {
            recorder.write_observed_sample(
                10,
                Some(Duration::from_secs(1)),
                [AppDelta {
                    observation: Some(Observation {
                        interface: name,
                        identity: name,
                        timestamp_ns: 10_000_000_000,
                        main: name == "cw-a",
                        service: None,
                        process_id: 1,
                        process_generation: 100,
                    }),
                    app: Some("client"),
                    executable: None,
                    remote: "192.0.2.1:80".parse()?,
                    transport: Transport::Tcp,
                    bytes: Bytes {
                        received: Some(rx),
                        sent: Some(tx),
                    },
                }]
                .into_iter(),
                [(
                    name,
                    Bytes {
                        received: Some(rx + 10),
                        sent: Some(tx + 10),
                    },
                    name == "cw-a",
                    name,
                )]
                .into_iter(),
            )?;
        }
        drop(recorder);
        drop(Recorder::open(&path)?);
        let range = Range::new(10, 11)?;
        for (source, expected) in [
            ("Custom:cw-a", 80),
            ("Custom:cw-b", 20),
            ("Custom:cw-a cw-b", 100),
            (MAIN_INTERFACE, 80),
        ] {
            let view = browse_scoped(
                &path,
                Some(range),
                Selection::All,
                &[range],
                Some(1),
                source,
                None,
            )?;
            assert_eq!(
                view.destinations
                    .iter()
                    .map(|r| r.bytes.received.unwrap())
                    .sum::<u64>(),
                expected
            );
            assert_eq!(
                view.calendar
                    .iter()
                    .map(|r| r.bytes.received.unwrap())
                    .sum::<u64>(),
                expected + if source == "Custom:cw-a cw-b" { 20 } else { 10 }
            );
        }
        let intersection = browse_scoped(
            &path,
            Some(range),
            Selection::App(Some("name:client")),
            &[],
            Some(1),
            "Custom:cw-a cw-b",
            Some("cw-b"),
        )?;
        assert_eq!(intersection.destinations[0].bytes.received, Some(20));
        assert_eq!(
            intersection.app_usage[0].buckets[0].bytes.received,
            Some(20)
        );
        assert_eq!(
            Connection::open(&path)?.query_row(
                "SELECT COUNT(*) FROM history_upgrade",
                [],
                |row| row.get::<_, u64>(0)
            )?,
            1
        );
        std::fs::remove_file(path)?;
        Ok(())
    }

    #[test]
    fn app_usage_aligns_clipped_slots_and_groups_smaller_apps_once() -> Result<()> {
        let nonce = SystemTime::now().duration_since(UNIX_EPOCH)?.as_nanos();
        let path = env::temp_dir().join(format!(
            "traffic-app-usage-{}-{nonce}.sqlite3",
            std::process::id()
        ));
        let result = (|| -> Result<()> {
            let mut recorder = Recorder::open(&path)?;
            let remote = "192.0.2.20:443".parse()?;
            let rows = [
                (
                    10,
                    Some("browser"),
                    Some("/opt/alpha"),
                    Transport::Tcp,
                    Some(600),
                    Some(900),
                ),
                (
                    11,
                    Some("browser"),
                    Some("/opt/alpha"),
                    Transport::Tcp,
                    Some(9),
                    Some(41),
                ),
                (
                    12,
                    Some("browser"),
                    Some("/opt/beta"),
                    Transport::Tcp,
                    Some(98),
                    Some(44),
                ),
                (
                    12,
                    Some("browser"),
                    None,
                    Transport::Tcp,
                    Some(12),
                    Some(14),
                ),
                (
                    12,
                    Some("backup"),
                    None,
                    Transport::Tcp,
                    Some(133),
                    Some(45),
                ),
                (12, Some("editor"), None, Transport::Tcp, Some(65), Some(66)),
                (12, Some("mail"), None, Transport::Tcp, Some(33), Some(44)),
                (12, Some("small"), None, Transport::Tcp, Some(2), Some(3)),
                (12, None, None, Transport::Tcp, Some(17), None),
                (
                    15,
                    Some("browser"),
                    Some("/opt/alpha"),
                    Transport::Tcp,
                    Some(0),
                    None,
                ),
                (
                    15,
                    Some("browser"),
                    Some("/opt/alpha"),
                    Transport::Udp,
                    Some(47),
                    Some(21),
                ),
                (
                    17,
                    Some("browser"),
                    Some("/opt/alpha"),
                    Transport::Tcp,
                    Some(900),
                    Some(900),
                ),
            ];
            for (time, app, executable, transport, received, sent) in rows {
                recorder.write(
                    time,
                    [AppDelta {
                        observation: None,
                        app,
                        executable,
                        transport,
                        remote,
                        bytes: Bytes { received, sent },
                    }]
                    .into_iter(),
                    std::iter::empty(),
                )?;
            }
            let range = Range::new(11, 17)?;
            let snapshot = browse_timeline(&path, Some(range), Selection::All, &[], Some(300))?;
            assert_eq!(snapshot.bucket_seconds, 5);
            assert_eq!(snapshot.app_usage.len(), 8);
            let other = snapshot.app_usage.iter().find(|row| row.other).unwrap();
            assert_eq!(
                other.buckets[0].bytes,
                Bytes {
                    received: Some(2),
                    sent: Some(3)
                }
            );
            let unattributed = snapshot
                .app_usage
                .iter()
                .find(|row| !row.other && row.app.is_none())
                .unwrap();
            assert_eq!(unattributed.buckets[0].bytes.sent, None);
            let sum = |rows: &[Bucket]| -> (u64, u64) {
                rows.iter().fold((0, 0), |(received, sent), row| {
                    (
                        received + row.bytes.received.unwrap_or(0),
                        sent + row.bytes.sent.unwrap_or(0),
                    )
                })
            };
            let stacked = snapshot
                .app_usage
                .iter()
                .fold((0, 0), |(received, sent), row| {
                    let (r, s) = sum(&row.buckets);
                    (received + r, sent + s)
                });
            assert_eq!(stacked, (416, 278));
            assert_eq!(stacked, sum(&snapshot.buckets));
            let endpoint = Selection::Endpoint(Some("exe:/opt/alpha"), "192.0.2.20:443");
            let scoped = browse_timeline(&path, Some(range), endpoint, &[], Some(300))?;
            assert_eq!(scoped.app_usage.len(), 1);
            let slots = &scoped.app_usage[0].buckets;
            assert_eq!(
                slots.iter().map(|row| row.from).collect::<Vec<_>>(),
                [10, 15]
            );
            assert_eq!(
                slots[1].bytes,
                Bytes {
                    received: Some(0),
                    sent: None
                }
            );
            assert_eq!(sum(slots), (9, 41));
            let udp: RemoteFilter = Arc::new(|remote| remote.ends_with(" UDP"));
            let grouped = Selection::Group(Some(Some("exe:/opt/alpha")), &udp);
            for app_usage_span in [None, Some(300)] {
                let scoped =
                    browse_timeline(&path, Some(range), grouped, &[range], app_usage_span)?;
                assert_eq!(sum(&scoped.buckets), (47, 21));
                assert_eq!(sum(&scoped.calendar), (47, 21));
                if app_usage_span.is_some() {
                    assert_eq!(sum(&scoped.app_usage[0].buckets), (47, 21));
                }
                assert_eq!(scoped.destinations.len(), snapshot.destinations.len());
            }

            let tcp: RemoteFilter = Arc::new(|remote| !remote.ends_with(" UDP"));
            let unattributed_scope = browse_timeline(
                &path,
                Some(range),
                Selection::Group(Some(None), &tcp),
                &[range],
                Some(300),
            )?;
            for buckets in [&unattributed_scope.buckets, &unattributed_scope.calendar] {
                assert_eq!(
                    buckets[0].bytes,
                    Bytes {
                        received: Some(17),
                        sent: None
                    }
                );
            }

            let mut out = Vec::new();
            write_history(&path, 11, 17, None, &mut out)?;
            assert!(
                String::from_utf8(out)?.contains("browser [/opt/alpha]\t192.0.2.20:443\t9\t41\n")
            );
            Ok(())
        })();
        std::fs::remove_file(&path)?;
        result
    }

    #[test]
    fn calendar_buckets_reconcile_with_detail_and_cli_at_a_five_minute_boundary() -> Result<()> {
        let nonce = SystemTime::now().duration_since(UNIX_EPOCH)?.as_nanos();
        let path = env::temp_dir().join(format!(
            "traffic-calendar-{}-{nonce}.sqlite3",
            std::process::id()
        ));
        let remote = "192.0.2.10:443";
        let result = (|| -> Result<()> {
            let mut recorder = Recorder::open(&path)?;
            for (time, executable, transport, received, sent) in [
                (599, "/opt/alpha", Transport::Tcp, Some(19), Some(41)),
                (600, "/opt/alpha", Transport::Tcp, Some(300), Some(70)),
                (601, "/opt/alpha", Transport::Tcp, Some(700), Some(53)),
                (601, "/opt/beta", Transport::Tcp, Some(79), Some(93)),
                (601, "/opt/alpha", Transport::Udp, Some(17), None),
                (1200, "/opt/alpha", Transport::Tcp, Some(0), None),
            ] {
                recorder.write(
                    time,
                    [AppDelta {
                        observation: None,
                        app: Some("test-client"),
                        executable: Some(executable),
                        remote: remote.parse()?,
                        transport,
                        bytes: Bytes { received, sent },
                    }]
                    .into_iter(),
                    [
                        (
                            "test0",
                            Bytes {
                                received: Some(61),
                                sent: Some(73),
                            },
                        ),
                        (
                            "test1",
                            Bytes {
                                received: Some(7),
                                sent: Some(11),
                            },
                        ),
                    ]
                    .into_iter(),
                )?;
            }
            let intervals =
                [300, 600, 900, 1200].map(|start| Range::new(start, start + 300).unwrap());
            let detail = intervals[1];
            let selection = Selection::Endpoint(Some("exe:/opt/alpha"), remote);
            let snapshot = browse_with_calendar(&path, Some(detail), selection, &intervals)?;
            let counts = |buckets: &[Bucket]| {
                buckets
                    .iter()
                    .map(|bucket| (bucket.from, bucket.bytes.received, bucket.bytes.sent))
                    .collect::<Vec<_>>()
            };
            assert_eq!(
                counts(&snapshot.calendar),
                [
                    (300, Some(19), Some(41)),
                    (600, Some(1000), Some(123)),
                    (1200, Some(0), None),
                ]
            );
            assert_eq!(
                snapshot
                    .buckets
                    .iter()
                    .filter_map(|row| row.bytes.received)
                    .sum::<u64>(),
                1000
            );
            assert_eq!(
                snapshot
                    .buckets
                    .iter()
                    .filter_map(|row| row.bytes.sent)
                    .sum::<u64>(),
                123
            );
            let mut output = Vec::new();
            write_history(&path, detail.from(), detail.to(), None, &mut output)?;
            assert!(String::from_utf8(output)?
                .contains("test-client [/opt/alpha]\t192.0.2.10:443\t1000\t123\n"));
            let selected = browse_with_calendar(
                &path,
                Some(detail),
                Selection::Interface("test0"),
                &intervals,
            )?;
            assert_eq!(
                counts(&selected.calendar),
                [
                    (300, Some(61), Some(73)),
                    (600, Some(244), Some(292)),
                    (1200, Some(61), Some(73)),
                ]
            );
            let parent = browse_parent(&path, Range::new(300, 1500)?, &intervals, None)?;
            assert_eq!(
                counts(&parent.calendar),
                [
                    (300, Some(19), Some(41)),
                    (600, Some(1096), Some(216)),
                    (1200, Some(0), None),
                ]
            );
            assert_eq!(
                counts(&global_calendar(&path, &intervals)?),
                counts(&parent.calendar),
            );
            assert_eq!(
                parent.parent_interfaces["test0"],
                Bytes {
                    received: Some(366),
                    sent: Some(438),
                }
            );
            Ok(())
        })();
        std::fs::remove_file(path)?;
        result
    }

    #[test]
    fn adapter_selections_share_history_calendar_and_rate() -> Result<()> {
        let nonce = SystemTime::now().duration_since(UNIX_EPOCH)?.as_nanos();
        let path = env::temp_dir().join(format!(
            "traffic-adapters-{}-{nonce}.db",
            std::process::id()
        ));
        let recorder = Recorder::open(&path)?;
        recorder.db.execute_batch(
            "INSERT INTO interface_usage (sampled_at,interface,received,sent,elapsed_ns,link_class) VALUES
          (10,'wifi0',100,10,1000000000,'/wifi'),
          (11,'wifi0',20,2,1000000000,'/wifi'),
          (11,'eth0',30,3,1000000000,'/ethernet'),
          (11,'vpn0',12,1,1000000000,NULL),
          (12,'eth0',40,4,1000000000,'/ethernet')",
        )?;
        let range = Range::new(10, 13)?;
        for (name, total, live) in [
            (SYSTEM_TRAFFIC, 190, 50),
            ("Custom:/wifi wifi0 vpn0", 132, 32),
            ("Custom:/ethernet", 70, 30),
        ] {
            let detail = browse(&path, Some(range), Selection::Interface(name))?;
            assert_eq!(detail.interface_totals.unwrap().received, Some(total));
            let parent = browse_parent(&path, range, &[range], Some(name))?;
            assert_eq!(parent.calendar[0].bytes.received, Some(total));
            assert_eq!(parent.parent_interfaces[name].received, Some(total));
            assert_eq!(
                interface_calendar(&path, &[range], name)?[0].bytes.received,
                Some(total)
            );
            let (bytes, elapsed) = recent_interface_sample(&path, name, 11)?.unwrap();
            assert_eq!(
                (bytes.received, elapsed),
                (Some(live), Duration::from_secs(1))
            );
        }
        drop(recorder);
        std::fs::remove_file(path)?;
        Ok(())
    }

    #[test]
    fn browses_interface_only_history_with_cli_byte_semantics() -> Result<()> {
        let nonce = SystemTime::now().duration_since(UNIX_EPOCH)?.as_nanos();
        let path = env::temp_dir().join(format!(
            "traffic-monitor-interfaces-{}-{nonce}.sqlite3",
            std::process::id()
        ));
        let result = (|| -> Result<()> {
            let mut recorder = Recorder::open(&path)?;
            for (time, name, received, sent) in [
                (4, "old0", Some(100), Some(200)),
                (10, "lo", Some(0), Some(30)),
                (12, "lo", None, Some(40)),
                (13, "lo", Some(90), Some(90)),
            ] {
                recorder.write(
                    time,
                    std::iter::empty(),
                    [(name, Bytes { received, sent })].into_iter(),
                )?;
            }

            let all = browse(&path, None, Selection::All)?;
            assert_eq!(all.period, Some(Range::new(4, 14)?));
            assert_eq!(all.interfaces, ["lo", "old0"]);
            assert!(all.destinations.is_empty() && all.buckets.is_empty());

            let period = Range::new(10, 13)?;
            let lo = browse(&path, Some(period), Selection::Interface("lo"))?;
            assert_eq!(lo.period, Some(period));
            assert_eq!(lo.interfaces, all.interfaces);
            assert_eq!(
                lo.interface_totals,
                Some(Bytes {
                    received: Some(0),
                    sent: Some(70)
                })
            );
            assert_eq!(
                lo.buckets,
                [
                    Bucket {
                        from: 10,
                        bytes: Bytes {
                            received: Some(0),
                            sent: Some(30)
                        }
                    },
                    Bucket {
                        from: 12,
                        bytes: Bytes {
                            received: None,
                            sent: Some(40)
                        }
                    },
                ]
            );
            let mut output = Vec::new();
            write_history(&path, 10, 13, Some("lo"), &mut output)?;
            assert_eq!(
                String::from_utf8(output)?,
                "Interface\tReceived B\tSent B\nlo\t0\t70\nApplication\tRemote destination\tReceived B\tSent B\n"
            );

            let old = browse(&path, Some(period), Selection::Interface("old0"))?;
            assert_eq!(old.period, lo.period);
            assert_eq!(old.bounds, lo.bounds);
            assert!(old.interface_totals.is_none() && old.buckets.is_empty());
            Ok(())
        })();
        std::fs::remove_file(path)?;
        result
    }

    #[test]
    fn reads_preview_history_and_keeps_tcp_and_udp_endpoints_separate() -> Result<()> {
        let nonce = SystemTime::now().duration_since(UNIX_EPOCH)?.as_nanos();
        let path = env::temp_dir().join(format!(
            "traffic-monitor-{}-{nonce}.sqlite3",
            std::process::id()
        ));
        let result = (|| -> Result<()> {
            let remote = "127.0.0.1:18080";
            let app = Some("fixture");
            let db = Connection::open(&path)?;
            db.execute_batch(
                "CREATE TABLE app_usage (sampled_at INTEGER, app TEXT, remote TEXT,
                                         received INTEGER, sent INTEGER);
                 CREATE TABLE interface_usage (sampled_at INTEGER, interface TEXT,
                                               received INTEGER, sent INTEGER);",
            )?;
            db.execute(
                "INSERT INTO app_usage VALUES (10, ?1, ?2, 12, 34)",
                params![app, remote],
            )?;
            drop(db);
            assert_eq!(flow_coverage(&path)?, Some(false));

            let period = Range::new(10, 12)?;
            let tcp = Selection::Endpoint(Some("name:fixture"), remote);
            let udp_label = format!("{remote} UDP");
            let udp = Selection::Endpoint(Some("name:fixture"), &udp_label);
            let preview = browse(&path, Some(period), tcp)?;
            assert_eq!(preview.destinations.len(), 1);
            assert_eq!(preview.buckets[0].bytes.received, Some(12));
            assert!(browse(&path, Some(period), udp)?.buckets.is_empty());

            let mut recorder = Recorder::open(&path)?;
            recorder.set_coverage(true)?;
            assert_eq!(flow_coverage(&path)?, Some(true));
            recorder.write(
                11,
                [AppDelta {
                    observation: None,
                    app,
                    executable: None,
                    remote: remote.parse()?,
                    transport: Transport::Udp,
                    bytes: Bytes {
                        received: Some(56),
                        sent: Some(0),
                    },
                }]
                .into_iter(),
                std::iter::empty(),
            )?;
            drop(recorder);
            for range in [None, Some(period)] {
                let snapshot = browse(&path, range, tcp)?;
                assert_eq!(snapshot.destinations.len(), 1);
                assert!(snapshot.buckets.is_empty());
                let snapshot = browse(&path, range, udp)?;
                assert_eq!(snapshot.buckets.len(), 1);
                assert_eq!(snapshot.buckets[0].bytes.received, Some(56));
                assert_eq!(snapshot.buckets[0].bytes.sent, Some(0));
            }

            let mut output = Vec::new();
            write_history(&path, 10, 12, None, &mut output)?;
            let rows = String::from_utf8(output)?;
            assert!(!rows.contains("fixture\t127.0.0.1:18080\t12\t34\n"));
            assert!(rows.contains("fixture\t127.0.0.1:18080 UDP\t56\t0\n"));
            Ok(())
        })();
        std::fs::remove_file(path)?;
        result
    }

    #[test]
    fn executable_identity_groups_restarts_and_preserves_name_only_history() -> Result<()> {
        let nonce = SystemTime::now().duration_since(UNIX_EPOCH)?.as_nanos();
        let path = env::temp_dir().join(format!(
            "traffic-monitor-identity-{}-{nonce}.sqlite3",
            std::process::id()
        ));
        let result = (|| -> Result<()> {
            let remote = "[fe80::12%4]:8080";
            let write = |time, name, executable, transport, sent| -> Result<()> {
                Recorder::open(&path)?.write(
                    time,
                    [AppDelta {
                        observation: None,
                        app: Some(name),
                        executable,
                        remote: remote.parse()?,
                        transport,
                        bytes: Bytes {
                            received: Some(0),
                            sent: Some(sent),
                        },
                    }]
                    .into_iter(),
                    std::iter::empty(),
                )
            };
            write(10, "same-worker", None, Transport::Tcp, 9)?;
            write(
                11,
                "same-worker",
                Some("/opt/alpha/worker"),
                Transport::Tcp,
                10,
            )?;
            write(
                12,
                "same-worker",
                Some("/opt/beta/worker"),
                Transport::Tcp,
                30,
            )?;
            write(
                13,
                "other-name",
                Some("/opt/alpha/worker"),
                Transport::Tcp,
                20,
            )?;
            write(
                14,
                "same-worker",
                Some("/opt/alpha/worker"),
                Transport::Udp,
                40,
            )?;
            let alpha = Some("exe:/opt/alpha/worker");
            let udp = format!("{remote} UDP");
            let before = std::fs::read(&path)?;
            for period in [None, Some(Range::new(10, 15)?)] {
                for (selection, expected) in [
                    (Selection::App(alpha), 70),
                    (Selection::App(Some("exe:/opt/beta/worker")), 30),
                    (Selection::App(Some("name:same-worker")), 9),
                    (Selection::Endpoint(alpha, remote), 30),
                    (Selection::Endpoint(alpha, &udp), 40),
                ] {
                    let snapshot = browse(&path, period, selection)?;
                    assert_eq!(snapshot.destinations.len(), 4);
                    let tcp = snapshot
                        .destinations
                        .iter()
                        .find(|row| row.app.as_deref() == alpha && row.remote == remote)
                        .unwrap();
                    assert_eq!(
                        tcp.process_names,
                        ["other-name".into(), "same-worker".into()].into()
                    );
                    let sent: u64 = snapshot
                        .buckets
                        .iter()
                        .filter_map(|bucket| bucket.bytes.sent)
                        .sum();
                    assert_eq!(sent, expected);
                }
            }
            assert_eq!(std::fs::read(&path)?, before);
            Ok(())
        })();
        std::fs::remove_file(&path)?;
        result
    }

    #[test]
    fn reopens_history_and_groups_a_half_open_range() -> Result<()> {
        let nonce = SystemTime::now().duration_since(UNIX_EPOCH)?.as_nanos();
        let path = env::temp_dir().join(format!(
            "traffic-monitor-{}-{nonce}.sqlite3",
            std::process::id()
        ));
        let result = (|| -> Result<()> {
            let mut recorder = Recorder::open(&path)?;
            assert!(matches!(Recorder::open(&path), Err(error) if error.is::<RecorderBusy>()));
            let row = |app, remote: &str, received, sent| AppDelta {
                observation: None,
                app,
                executable: None,
                remote: remote.parse().unwrap(),
                transport: Transport::Tcp,
                bytes: Bytes { received, sent },
            };
            let remote = "127.0.0.1:18080";
            let other = "127.0.0.1:18081";
            recorder.write(
                10,
                [
                    row(Some("curl"), remote, Some(100), Some(2)),
                    row(Some("curl"), other, None, Some(3)),
                    row(None, remote, Some(10), None),
                ]
                .into_iter(),
                [("lo", 140), ("wg0", 80)].into_iter().map(|(name, count)| {
                    (
                        name,
                        Bytes {
                            received: Some(count),
                            sent: Some(count),
                        },
                    )
                }),
            )?;
            drop(recorder);
            let mut recorder = Recorder::open(&path)?;
            recorder.write(
                11,
                [row(Some("curl"), remote, Some(150), Some(4))].into_iter(),
                std::iter::empty(),
            )?;
            recorder.write(
                12,
                [row(Some("curl"), remote, Some(200), Some(5))].into_iter(),
                std::iter::empty(),
            )?;
            // An unrepresentable interface delta rolls back the socket rows too.
            assert!(recorder
                .write(
                    11,
                    [row(Some("curl"), remote, Some(999), None)].into_iter(),
                    [(
                        "lo",
                        Bytes {
                            received: Some(u64::MAX),
                            sent: None,
                        },
                    )]
                    .into_iter(),
                )
                .is_err());
            let mut output = Vec::new();
            write_history(&path, 10, 12, None, &mut output)?;
            assert_eq!(
                String::from_utf8(output)?,
                concat!(
                    "Application\tRemote destination\tReceived B\tSent B\n",
                    "Unattributed\t127.0.0.1:18080\t10\tunavailable\n",
                    "curl\t127.0.0.1:18080\t250\t6\n",
                    "curl\t127.0.0.1:18081\tunavailable\t3\n",
                )
            );
            let mut output = Vec::new();
            write_history(&path, 10, 12, Some("lo"), &mut output)?;
            assert_eq!(
                String::from_utf8(output)?,
                "Interface\tReceived B\tSent B\nlo\t140\t140\nApplication\tRemote destination\tReceived B\tSent B\n"
            );

            // The recorder still owns its lock. Match both parts of the
            // destination key and preserve SQL NULL and measured zero.
            let period = Range::new(10, 12)?;
            let endpoint = browse(
                &path,
                Some(period),
                Selection::Endpoint(Some("name:curl"), remote),
            )?;
            assert_eq!(endpoint.bounds, Some(Range::new(10, 13)?));
            assert_eq!(endpoint.period, Some(period));
            assert_eq!(endpoint.bucket_seconds, 1);
            let received: u64 = endpoint
                .buckets
                .iter()
                .filter_map(|row| row.bytes.received)
                .sum();
            let sent: u64 = endpoint
                .buckets
                .iter()
                .filter_map(|row| row.bytes.sent)
                .sum();
            assert_eq!((received, sent), (250, 6));
            let app = browse(&path, Some(period), Selection::App(Some("name:curl")))?;
            assert_eq!(
                app.buckets[0].bytes,
                Bytes {
                    received: Some(100),
                    sent: Some(5)
                }
            );
            let unattributed = browse(&path, Some(period), Selection::Endpoint(None, remote))?;
            assert_eq!(
                unattributed.buckets[0].bytes,
                Bytes {
                    received: Some(10),
                    sent: None
                }
            );
            assert_eq!(unattributed.buckets.len(), 1);
            let wide = browse(&path, Some(Range::new(10, 251)?), Selection::All)?;
            assert_eq!(wide.bucket_seconds, 3);
            assert_eq!(wide.buckets.len(), 1);
            assert_eq!(
                wide.buckets[0].bytes,
                Bytes {
                    received: Some(460),
                    sent: Some(14)
                }
            );
            let empty = browse(&path, Some(Range::new(13, 14)?), Selection::All)?;
            assert!(empty.destinations.is_empty() && empty.buckets.is_empty());
            Ok(())
        })();
        std::fs::remove_file(path)?;
        result
    }
}
