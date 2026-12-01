use super::{Connection, OpenFlags, Result, INTERFACE_NAMES};
use rusqlite::{OptionalExtension, TransactionBehavior};
use std::{
    fs, io,
    path::Path,
    time::{SystemTime, UNIX_EPOCH},
};

const SECONDS_PER_DAY: i64 = 86_400;
const BATCH_SIZE: i64 = 2048;
pub(super) const CREATE_POLICY: &str = "CREATE TABLE IF NOT EXISTS history_retention (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    days INTEGER NOT NULL CHECK (days BETWEEN 1 AND 365)
)";

pub struct Storage {
    pub bytes: Option<u64>,
    pub days: Option<u32>,
}

pub struct Expiry {
    pub before: i64,
    pub app_rows: u64,
    pub interface_rows: u64,
}

fn cutoff(timestamp: i64, days: u32) -> Result<i64> {
    if !(1..=365).contains(&days) {
        return Err(io::Error::new(io::ErrorKind::InvalidInput, "Choose 1 to 365 days").into());
    }
    Ok(timestamp - i64::from(days) * SECONDS_PER_DAY)
}

fn policy(db: &Connection) -> rusqlite::Result<Option<u32>> {
    db.query_row(
        "SELECT days FROM history_retention WHERE id = 1",
        [],
        |row| row.get(0),
    )
    .optional()
}

pub(super) fn prune(db: &mut Connection, timestamp: i64) -> Result<()> {
    if policy(db)?.is_none() {
        return Ok(());
    }

    let cleanup = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    // Read the choice again under the writer lock so a saved change takes
    // effect before the next batch starts.
    let Some(days) = policy(&cleanup)? else {
        return Ok(());
    };
    let before = cutoff(timestamp, days)?;
    cleanup.execute(
        "DELETE FROM app_usage WHERE rowid IN (
            SELECT rowid FROM app_usage WHERE sampled_at < ?1 ORDER BY sampled_at LIMIT ?2
        )",
        (before, BATCH_SIZE),
    )?;
    // Seek into each name's time index and expire one interface per tick.
    // Extra batches resume from the remaining rows after a stop or restart.
    cleanup.execute(
        &format!(
            "{INTERFACE_NAMES}
            DELETE FROM interface_usage WHERE rowid IN (
                SELECT rowid FROM interface_usage
                WHERE interface = (
                    SELECT name FROM names
                    WHERE (SELECT MIN(sampled_at) FROM interface_usage WHERE interface = name) < ?1
                    LIMIT 1
                ) AND sampled_at < ?1
                ORDER BY sampled_at LIMIT ?2
            )"
        ),
        (before, BATCH_SIZE),
    )?;
    cleanup.commit()?;
    Ok(())
}

pub fn storage(path: &Path) -> Result<Storage> {
    let mut bytes = match fs::metadata(path) {
        Ok(file) => file.len(),
        Err(error) if error.kind() == io::ErrorKind::NotFound => {
            return Ok(Storage {
                bytes: None,
                days: None,
            });
        }
        Err(error) => return Err(error.into()),
    };
    for suffix in ["-wal", "-shm", "-journal"] {
        let mut sidecar = path.as_os_str().to_owned();
        sidecar.push(suffix);
        match fs::metadata(sidecar) {
            Ok(file) => bytes = bytes.saturating_add(file.len()),
            Err(error) if error.kind() == io::ErrorKind::NotFound => {}
            Err(error) => return Err(error.into()),
        }
    }

    let db = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    let has_policy: bool = db.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'history_retention')",
        [],
        |row| row.get(0),
    )?;
    Ok(Storage {
        bytes: Some(bytes),
        days: if has_policy { policy(&db)? } else { None },
    })
}

pub fn preview_retention(path: &Path, days: u32) -> Result<Expiry> {
    let now = SystemTime::now().duration_since(UNIX_EPOCH)?.as_secs();
    let before = cutoff(now.try_into()?, days)?;
    let mut db = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    let view = db.transaction()?;
    Ok(Expiry {
        before,
        app_rows: view.query_row(
            "SELECT COUNT(*) FROM app_usage WHERE sampled_at < ?1",
            [before],
            |row| row.get(0),
        )?,
        interface_rows: view.query_row(
            "SELECT COUNT(*) FROM interface_usage WHERE sampled_at < ?1",
            [before],
            |row| row.get(0),
        )?,
    })
}

pub fn set_retention(path: &Path, expected: Option<u32>, days: Option<u32>) -> Result<()> {
    let mut db = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_WRITE)?;
    let change = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    change.execute(CREATE_POLICY, [])?;
    if policy(&change)? != expected {
        return Err(io::Error::other(
            "Retention changed. Reopen History Storage to review the current policy.",
        )
        .into());
    }
    if let Some(days) = days {
        cutoff(0, days)?;
        change.execute(
            "INSERT INTO history_retention (id, days) VALUES (1, ?1)
             ON CONFLICT(id) DO UPDATE SET days = excluded.days",
            [days],
        )?;
    } else {
        change.execute("DELETE FROM history_retention WHERE id = 1", [])?;
    }
    change.commit()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::history::{browse, write_history, Bytes, Range, Recorder, Selection};

    #[test]
    fn expiry_batches_are_atomic_and_keep_the_cutoff_after_restart() -> Result<()> {
        let dir = std::env::temp_dir().join(format!(
            "traffic-retention-{}-{}",
            std::process::id(),
            SystemTime::now().duration_since(UNIX_EPOCH)?.as_nanos(),
        ));
        fs::create_dir(&dir)?;
        let path = dir.join("usage.sqlite3");
        let result = (|| -> Result<()> {
            assert_eq!(storage(&path)?.bytes, None);
            let db = Connection::open(&path)?;
            // Reproduce the schema from before retention existed.
            db.execute_batch(
                "CREATE TABLE app_usage (sampled_at INTEGER NOT NULL, app TEXT, remote TEXT NOT NULL,
                                         received INTEGER, sent INTEGER);
                 CREATE INDEX app_usage_time ON app_usage (sampled_at);
                 CREATE TABLE interface_usage (sampled_at INTEGER NOT NULL, interface TEXT NOT NULL,
                                               received INTEGER, sent INTEGER);
                 CREATE INDEX interface_usage_name_time ON interface_usage (interface, sampled_at);
                 WITH RECURSIVE batch(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM batch WHERE n < 2050)
                 INSERT INTO app_usage SELECT 99, 'test', '192.0.2.1:80', 9, 8 FROM batch;
                 INSERT INTO interface_usage SELECT sampled_at, 'test0', received, sent FROM app_usage;
                 INSERT INTO interface_usage VALUES (99, 'other0', 9, 8);
                 INSERT INTO app_usage VALUES (100, 'test', '192.0.2.1:80', 0, 4),
                                              (101, 'test', '192.0.2.1:80', NULL, 5),
                                              (101, NULL, '192.0.2.1:80', 7, NULL);
                 INSERT INTO interface_usage VALUES (100, 'test0', 0, 4), (101, 'test0', NULL, 5);",
            )?;
            let before = fs::read(&path)?;
            assert_eq!(storage(&path)?.days, None);
            assert_eq!(
                browse(&path, None, Selection::All)?.bounds,
                Some(Range::new(99, 102)?)
            );
            assert_eq!(fs::read(&path)?, before);

            let mut recorder = Recorder::open(&path)?;
            let now = 100 + SECONDS_PER_DAY;
            recorder.prune(now)?;
            assert_eq!(
                browse(&path, None, Selection::All)?.bounds,
                Some(Range::new(99, 102)?)
            );
            set_retention(&path, None, Some(1))?;
            assert!(set_retention(&path, None, Some(2)).is_err());
            assert_eq!(storage(&path)?.days, Some(1));

            let mut reader = Connection::open_with_flags(&path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
            let pinned = reader.transaction()?;
            let expired_apps = |db: &Connection| {
                db.query_row(
                    "SELECT COUNT(*) FROM app_usage WHERE sampled_at < 100",
                    [],
                    |row| row.get::<_, i64>(0),
                )
            };
            assert_eq!(expired_apps(&pinned)?, 2050);
            assert!(recorder.prune(now).is_err());
            drop(pinned);
            assert_eq!(expired_apps(&reader)?, 2050);

            recorder.prune(now)?;
            assert_eq!(expired_apps(&reader)?, 2);
            assert_eq!(
                reader.query_row(
                    "SELECT COUNT(*) FROM interface_usage WHERE sampled_at < 100",
                    [],
                    |row| row.get::<_, i64>(0)
                )?,
                2050
            );
            drop(recorder);
            let mut recorder = Recorder::open(&path)?;
            recorder.prune(now)?;
            recorder.prune(now)?;
            assert_eq!(expired_apps(&reader)?, 0);

            let range = Range::new(100, 102)?;
            let all = browse(&path, None, Selection::All)?;
            assert_eq!(all.bounds, Some(range));
            assert_eq!(all.interfaces, ["test0"]);
            for selection in [
                Selection::All,
                Selection::App(Some("name:test")),
                Selection::Endpoint(Some("name:test"), "192.0.2.1:80"),
                Selection::App(None),
                Selection::Interface("test0"),
            ] {
                let full = browse(&path, None, selection)?;
                let fixed = browse(&path, Some(range), selection)?;
                assert_eq!(full.destinations, fixed.destinations);
                assert_eq!(full.buckets, fixed.buckets);
                assert_eq!(full.interface_totals, fixed.interface_totals);
            }
            let totals = Bytes {
                received: Some(0),
                sent: Some(9),
            };
            let endpoint = browse(
                &path,
                None,
                Selection::Endpoint(Some("name:test"), "192.0.2.1:80"),
            )?;
            assert_eq!(endpoint.destinations[1].bytes, totals);
            assert_eq!(endpoint.buckets[0].from, 100);
            assert_eq!(endpoint.buckets[0].bytes.received, Some(0));
            assert_eq!(endpoint.buckets[1].bytes.received, None);
            let mut output = Vec::new();
            write_history(&path, 100, 102, Some("test0"), &mut output)?;
            assert_eq!(
                String::from_utf8(output)?,
                "Interface\tReceived B\tSent B\ntest0\t0\t9\n"
            );

            set_retention(&path, Some(1), None)?;
            recorder.prune(now + 10)?;
            assert_eq!(storage(&path)?.days, None);
            assert_eq!(browse(&path, None, Selection::All)?.bounds, Some(range));
            Ok(())
        })();
        fs::remove_dir_all(dir)?;
        result
    }
}
