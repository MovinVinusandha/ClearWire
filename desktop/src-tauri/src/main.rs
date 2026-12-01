use std::{fs, io, path::PathBuf, sync::Mutex};

use tauri::Manager;

mod recording;
mod storage;

use serde::{Deserialize, Serialize};
use traffic_monitor::history::{self, Range, Selection};

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
enum Target {
    All,
    App { app: Option<String> },
    Endpoint { app: Option<String>, remote: String },
    Interface { name: String },
}

#[derive(Clone, Copy, Deserialize, Serialize)]
struct Period {
    from: i64,
    to: i64,
}

impl From<Range> for Period {
    fn from(range: Range) -> Self {
        Self {
            from: range.from(),
            to: range.to(),
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ByteCounts {
    received: Option<String>,
    sent: Option<String>,
}

impl From<history::Bytes> for ByteCounts {
    fn from(bytes: history::Bytes) -> Self {
        // JSON numbers cannot represent every SQLite integer exactly in JavaScript.
        Self {
            received: bytes.received.map(|value| value.to_string()),
            sent: bytes.sent.map(|value| value.to_string()),
        }
    }
}

#[derive(Serialize)]
struct Destination {
    app: Option<String>,
    remote: String,
    #[serde(flatten)]
    bytes: ByteCounts,
}

#[derive(Serialize)]
struct Bucket {
    from: i64,
    #[serde(flatten)]
    bytes: ByteCounts,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct History {
    path: String,
    bounds: Option<Period>,
    period: Option<Period>,
    destinations: Vec<Destination>,
    interfaces: Vec<String>,
    interface_totals: Option<ByteCounts>,
    bucket_seconds: i64,
    buckets: Vec<Bucket>,
}

#[derive(Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
enum ReadError {
    Missing { path: String },
    Read { message: String },
}

impl ReadError {
    fn from_error(error: impl std::fmt::Display) -> Self {
        Self::Read {
            message: error.to_string(),
        }
    }
}

#[tauri::command]
async fn read_history(
    path: Option<PathBuf>,
    period: Option<Period>,
    target: Target,
) -> Result<History, ReadError> {
    tauri::async_runtime::spawn_blocking(move || read(path, period, target))
        .await
        .map_err(ReadError::from_error)?
}

fn read(
    path: Option<PathBuf>,
    period: Option<Period>,
    target: Target,
) -> Result<History, ReadError> {
    let path = match path {
        Some(path) => path,
        None => history::default_path().map_err(ReadError::from_error)?,
    };
    let label = path.display().to_string();
    match fs::metadata(&path) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => {
            return Err(ReadError::Missing { path: label });
        }
        Err(error) => return Err(ReadError::from_error(error)),
        Ok(_) => {}
    }

    let period = period
        .map(|period| Range::new(period.from, period.to))
        .transpose()
        .map_err(ReadError::from_error)?;
    let selection = match &target {
        Target::All => Selection::All,
        Target::App { app } => Selection::App(app.as_deref()),
        Target::Endpoint { app, remote } => Selection::Endpoint(app.as_deref(), remote),
        Target::Interface { name } => Selection::Interface(name),
    };
    let snapshot = history::browse(&path, period, selection).map_err(ReadError::from_error)?;
    const MAX_UTC: i64 = 253_402_300_799; // 9999-12-31 23:59:59 UTC
    if [snapshot.bounds, snapshot.period]
        .into_iter()
        .flatten()
        .any(|range| range.to() > MAX_UTC)
    {
        return Err(ReadError::from_error(
            "timestamp outside the supported UTC date range",
        ));
    }
    Ok(History {
        path: label,
        bounds: snapshot.bounds.map(Period::from),
        period: snapshot.period.map(Period::from),
        interfaces: snapshot.interfaces,
        interface_totals: snapshot.interface_totals.map(ByteCounts::from),
        destinations: snapshot
            .destinations
            .into_iter()
            .map(|row| Destination {
                app: row.app,
                remote: row.remote,
                bytes: row.bytes.into(),
            })
            .collect(),
        bucket_seconds: snapshot.bucket_seconds,
        buckets: snapshot
            .buckets
            .into_iter()
            .map(|row| Bucket {
                from: row.from,
                bytes: row.bytes.into(),
            })
            .collect(),
    })
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(Mutex::new(recording::Recording::default()))
        .invoke_handler(tauri::generate_handler![
            read_history,
            recording::recording,
            storage::history_storage,
            storage::preview_history_retention,
            storage::save_history_retention
        ])
        .build(tauri::generate_context!())
        .expect("could not build Traffic Monitor")
        .run(|app, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                app.state::<Mutex<recording::Recording>>()
                    .lock()
                    .unwrap_or_else(std::sync::PoisonError::into_inner)
                    .shutdown();
            }
        });
}
