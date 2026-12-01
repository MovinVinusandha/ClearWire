use std::{
    collections::{BTreeSet, HashMap},
    fs, io,
    path::PathBuf,
    sync::{mpsc, Mutex},
};

use tauri::Manager;

mod labels;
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
#[serde(rename_all = "camelCase")]
struct Destination {
    app: Option<String>,
    remote: String,
    process_names: BTreeSet<String>,
    host_names: Option<labels::HostNames>,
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
    applications: HashMap<String, labels::AppLabel>,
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
    app: tauri::AppHandle,
    path: Option<PathBuf>,
    period: Option<Period>,
    target: Target,
) -> Result<History, ReadError> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut history = read(path, period, target)?;
        let (send, receive) = mpsc::sync_channel(1);
        app.run_on_main_thread(move || {
            labels::LABELS.with_borrow_mut(|labels| {
                for row in &mut history.destinations {
                    if let Some(id) = row.app.as_deref() {
                        if let Some(path) = id.strip_prefix("exe:") {
                            if !history.applications.contains_key(id) {
                                history
                                    .applications
                                    .insert(id.to_owned(), labels.application(path));
                            }
                        }
                    }
                    row.host_names = labels.destination(&row.remote);
                }
            });
            let _ = send.send(history);
        })
        .map_err(ReadError::from_error)?;
        receive.recv().map_err(ReadError::from_error)
    })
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
        applications: HashMap::new(),
        destinations: snapshot
            .destinations
            .into_iter()
            .map(|row| Destination {
                app: row.app,
                remote: row.remote,
                process_names: row.process_names,
                host_names: None,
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
