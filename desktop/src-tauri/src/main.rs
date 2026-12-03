use std::{
    collections::{BTreeSet, HashMap},
    fs, io,
    path::PathBuf,
    sync::{mpsc, Mutex},
};

use tauri::Manager;

mod geolocation;
mod labels;
mod map_input;
mod owner;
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
    location: Option<geolocation::Location>,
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
struct AppSeries {
    app: Option<String>,
    other: bool,
    buckets: Vec<Bucket>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct History {
    path: String,
    bounds: Option<Period>,
    period: Option<Period>,
    destinations: Vec<Destination>,
    applications: HashMap<String, labels::AppLabel>,
    geolocation: Option<geolocation::DatabaseStatus>,
    interfaces: Vec<String>,
    interface_totals: Option<ByteCounts>,
    bucket_seconds: i64,
    buckets: Vec<Bucket>,
    calendar: Vec<Bucket>,
    app_usage: Vec<AppSeries>,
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
    calendar: Option<Vec<Period>>,
    app_usage_span: Option<i64>,
) -> Result<History, ReadError> {
    tauri::async_runtime::spawn_blocking(move || {
        let include_locations =
            app_usage_span.is_none() && !matches!(target, Target::Interface { .. });
        let mut history = read(
            path,
            period,
            target,
            calendar.unwrap_or_default(),
            app_usage_span,
        )?;
        if include_locations {
            let data_dir = app.path().app_data_dir().ok();
            let database = geolocation::database(data_dir.as_deref(), false);
            history.geolocation = Some(database.status);
            for row in &mut history.destinations {
                row.location = Some(geolocation::locate(&row.remote, &database));
            }
        }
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
    calendar: Vec<Period>,
    app_usage_span: Option<i64>,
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
    let calendar = calendar
        .into_iter()
        .map(|period| Range::new(period.from, period.to))
        .collect::<Result<Vec<_>, _>>()
        .map_err(ReadError::from_error)?;
    let snapshot = history::browse_timeline(&path, period, selection, &calendar, app_usage_span)
        .map_err(ReadError::from_error)?;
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
        geolocation: None,
        destinations: snapshot
            .destinations
            .into_iter()
            .map(|row| Destination {
                app: row.app,
                remote: row.remote,
                process_names: row.process_names,
                host_names: None,
                location: None,
                bytes: row.bytes.into(),
            })
            .collect(),
        bucket_seconds: snapshot.bucket_seconds,
        buckets: serialize_buckets(snapshot.buckets),
        calendar: serialize_buckets(snapshot.calendar),
        app_usage: snapshot
            .app_usage
            .into_iter()
            .map(|series| AppSeries {
                app: series.app,
                other: series.other,
                buckets: serialize_buckets(series.buckets),
            })
            .collect(),
    })
}

fn serialize_buckets(buckets: Vec<history::Bucket>) -> Vec<Bucket> {
    buckets
        .into_iter()
        .map(|row| Bucket {
            from: row.from,
            bytes: row.bytes.into(),
        })
        .collect()
}

#[tauri::command]
async fn locate_device(
    app: tauri::AppHandle,
    address: String,
) -> Result<geolocation::Location, String> {
    let address = address
        .trim()
        .parse::<std::net::IpAddr>()
        .map_err(|_| "Enter a valid public IPv4 or IPv6 address.".to_owned())?;
    let path = app.path().app_data_dir().ok();
    tauri::async_runtime::spawn_blocking(move || {
        use geolocation::{DatabaseStatus, Location};

        let database = geolocation::database(path.as_deref(), true);
        match database.status {
            DatabaseStatus::Missing => {
                return Err("Install a local DB-IP database, then try the IP lookup again.")
            }
            DatabaseStatus::Invalid => return Err(
                "The local DB-IP database is unreadable. Replace it and try the IP lookup again.",
            ),
            DatabaseStatus::Ready => {}
        }
        match geolocation::locate_ip(address, &database) {
            Location::Private | Location::LinkLocal | Location::Loopback => {
                Err("That IP is local. Enter your public IP or use coordinates.")
            }
            location => Ok(location),
        }
    })
    .await
    .map_err(|_| "Could not look up the device location.".to_owned())?
    .map_err(str::to_owned)
}

#[derive(Default)]
struct SettingsWindow(Mutex<()>);

#[tauri::command]
async fn open_settings(
    app: tauri::AppHandle,
    settings: tauri::State<'_, SettingsWindow>,
) -> Result<(), String> {
    // Serialize creation outside the synchronous IPC callback on Linux.
    let _guard = settings.0.lock().map_err(|error| error.to_string())?;
    if let Some(window) = app.get_webview_window("settings") {
        window.unminimize().map_err(|error| error.to_string())?;
        return window.set_focus().map_err(|error| error.to_string());
    }
    tauri::WebviewWindowBuilder::new(
        &app,
        "settings",
        tauri::WebviewUrl::App("index.html?window=settings".into()),
    )
    .title("Traffic Monitor Settings")
    .decorations(false)
    .transparent(true)
    .visible(false)
    .inner_size(450.0, 560.0)
    .min_inner_size(340.0, 380.0)
    .build()
    .and_then(|window| window.show())
    .map_err(|error| error.to_string())
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(map_input::MapInput::default())
        .manage(SettingsWindow::default())
        .setup(|app| {
            if let Some(window) = app.get_webview_window("main") {
                map_input::connect(window.clone())?;
                window.show()?;
            }
            Ok(())
        })
        .manage(Mutex::new(recording::Recording::default()))
        .invoke_handler(tauri::generate_handler![
            read_history,
            owner::inspect_owner,
            open_settings,
            locate_device,
            map_input::set_map_bounds,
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
