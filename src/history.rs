use std::{
    env,
    ffi::OsString,
    fs::{DirBuilder, File, OpenOptions},
    io::{self, Write},
    net::SocketAddr,
    os::unix::fs::{DirBuilderExt, OpenOptionsExt},
    path::{Path, PathBuf},
};

use rusqlite::{params, Connection, OpenFlags};

pub type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;

#[derive(Debug, PartialEq, Eq)]
pub struct Bytes {
    received: Option<u64>,
    sent: Option<u64>,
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

pub struct AppDelta<'a> {
    pub app: Option<&'a str>,
    pub remote: SocketAddr,
    pub bytes: Bytes,
}

pub struct Recorder {
    db: Connection,
    _lock: File,
}

impl Recorder {
    fn open(path: &Path) -> Result<Self> {
        let lock = OpenOptions::new()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .mode(0o600)
            .open(path)?;
        // On Linux, flock is independent of SQLite's record locks. History readers
        // can still open the database while this process holds the recorder lock.
        lock.try_lock()
            .map_err(|error| io::Error::other(format!("cannot lock recorder database: {error}")))?;
        let db = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_WRITE)?;
        db.execute_batch(
            "BEGIN;
             CREATE TABLE IF NOT EXISTS app_usage (
                 sampled_at INTEGER NOT NULL,
                 app TEXT,
                 remote TEXT NOT NULL,
                 received INTEGER,
                 sent INTEGER
             );
             CREATE INDEX IF NOT EXISTS app_usage_time ON app_usage (sampled_at);
             CREATE TABLE IF NOT EXISTS interface_usage (
                 sampled_at INTEGER NOT NULL,
                 interface TEXT NOT NULL,
                 received INTEGER,
                 sent INTEGER
             );
             CREATE INDEX IF NOT EXISTS interface_usage_name_time
                 ON interface_usage (interface, sampled_at);
             COMMIT;",
        )?;
        Ok(Self { db, _lock: lock })
    }

    pub fn write<'a>(
        &mut self,
        timestamp: i64,
        apps: impl Iterator<Item = AppDelta<'a>>,
        interfaces: impl Iterator<Item = (&'a str, Bytes)>,
    ) -> Result<()> {
        let transaction = self.db.transaction()?;
        {
            let mut insert_app = transaction.prepare_cached(
                "INSERT INTO app_usage (sampled_at, app, remote, received, sent)
                 VALUES (?1, ?2, ?3, ?4, ?5)",
            )?;
            for app in apps {
                let (received, sent) = app.bytes.sql_values()?;
                insert_app.execute(params![
                    timestamp,
                    app.app,
                    app.remote.to_string(),
                    received,
                    sent
                ])?;
            }
            let mut insert_interface = transaction.prepare_cached(
                "INSERT INTO interface_usage (sampled_at, interface, received, sent)
                 VALUES (?1, ?2, ?3, ?4)",
            )?;
            for (interface, bytes) in interfaces {
                let (received, sent) = bytes.sql_values()?;
                insert_interface.execute(params![timestamp, interface, received, sent])?;
            }
        }
        transaction.commit()?;
        Ok(())
    }
}

fn query(
    path: &Path,
    from: i64,
    to: i64,
    interface: Option<&str>,
    mut out: impl Write,
) -> Result<()> {
    let db = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    let sql = if interface.is_some() {
        "SELECT interface, NULL, SUM(received), SUM(sent) FROM interface_usage
         WHERE sampled_at >= ?1 AND sampled_at < ?2 AND interface = ?3 GROUP BY interface"
    } else {
        "SELECT app, remote, SUM(received), SUM(sent) FROM app_usage
         WHERE sampled_at >= ?1 AND sampled_at < ?2
         GROUP BY app, remote ORDER BY app, remote"
    };
    let mut statement = db.prepare(sql)?;
    let mut rows = if let Some(interface) = interface {
        statement.query(params![from, to, interface])?
    } else {
        statement.query(params![from, to])?
    };
    let columns = if interface.is_some() {
        "Interface"
    } else {
        "Application\tRemote destination"
    };
    writeln!(out, "{columns}\tReceived B\tSent B")?;
    while let Some(row) = rows.next()? {
        let name: Option<String> = row.get(0)?;
        let remote: Option<String> = row.get(1)?;
        let name = match name.as_deref() {
            None => "Unattributed",
            Some("Unattributed") if remote.is_some() => "\"Unattributed\"",
            Some(name) => name,
        };
        let display = |value: Option<i64>| {
            value.map_or_else(|| "unavailable".to_owned(), |value| value.to_string())
        };
        write!(out, "{name}")?;
        if let Some(remote) = remote {
            write!(out, "\t{remote}")?;
        }
        writeln!(out, "\t{}\t{}", display(row.get(2)?), display(row.get(3)?))?;
    }
    Ok(())
}

fn default_path() -> io::Result<PathBuf> {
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

pub fn run(record: bool, mut args: impl Iterator<Item = OsString>) -> Result<()> {
    let invalid = || io::Error::new(io::ErrorKind::InvalidInput, crate::USAGE);
    let mut database = None;
    let mut from = None;
    let mut to = None;
    let mut interface = None;
    while let Some(flag) = args.next() {
        let value = args
            .next()
            .filter(|arg| !arg.is_empty())
            .ok_or_else(invalid)?;
        let text = || value.to_str().ok_or_else(invalid);
        match flag.to_str() {
            Some("--db") if database.is_none() => database = Some(PathBuf::from(value)),
            Some("--from") if !record && from.is_none() => {
                from = Some(text()?.parse::<i64>().map_err(|_| invalid())?);
            }
            Some("--to") if !record && to.is_none() => {
                to = Some(text()?.parse::<i64>().map_err(|_| invalid())?);
            }
            Some("--interface") if !record && interface.is_none() => {
                interface = Some(text()?.to_owned());
            }
            _ => return Err(invalid().into()),
        }
    }
    let use_default = database.is_none();
    let path = match database {
        Some(path) => path,
        None => default_path()?,
    };
    let path = std::path::absolute(path)?;
    if record {
        if use_default {
            DirBuilder::new()
                .recursive(true)
                .mode(0o700)
                .create(path.parent().unwrap())?;
        }
        let recorder = Recorder::open(&path)?;
        eprintln!("Recording usage to {}", path.display());
        return crate::linux_apps::record(recorder);
    }
    match (from, to) {
        (Some(from), Some(to)) if from >= 0 && from < to => {
            query(&path, from, to, interface.as_deref(), io::stdout().lock())
        }
        _ => Err(invalid().into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn reopens_history_and_groups_a_half_open_range() -> Result<()> {
        let nonce = SystemTime::now().duration_since(UNIX_EPOCH)?.as_nanos();
        let path = env::temp_dir().join(format!(
            "traffic-monitor-{}-{nonce}.sqlite3",
            std::process::id()
        ));
        let result = (|| -> Result<()> {
            let mut recorder = Recorder::open(&path)?;
            assert!(Recorder::open(&path).is_err());
            let row = |app, remote: &str, received, sent| AppDelta {
                app,
                remote: remote.parse().unwrap(),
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
            drop(recorder);

            let mut output = Vec::new();
            query(&path, 10, 12, None, &mut output)?;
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
            query(&path, 10, 12, Some("lo"), &mut output)?;
            assert_eq!(
                String::from_utf8(output)?,
                "Interface\tReceived B\tSent B\nlo\t140\t140\n"
            );
            Ok(())
        })();
        std::fs::remove_file(path)?;
        result
    }
}
