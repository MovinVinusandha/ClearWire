use std::{
    collections::{BTreeSet, HashMap},
    fs, io,
    path::PathBuf,
    sync::{mpsc, Mutex},
};

use gtk::prelude::{CssProviderExt, GtkWindowExt, StyleContextExt, WidgetExt};
use tauri::Manager;

mod capture;
mod geolocation;
mod labels;
mod map_input;
mod network;
mod owner;
mod panel;
mod recording;
mod storage;

use serde::{Deserialize, Serialize};
use traffic_monitor::history::{self, Range, Selection};

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
enum Target {
    All,
    App {
        app: Option<String>,
    },
    Endpoint {
        app: Option<String>,
        remote: String,
    },
    Interface {
        name: String,
    },
    Group {
        group: RemoteGroup,
        application: Option<GroupApplication>,
    },
}

#[derive(Clone, Deserialize)]
#[serde(tag = "kind", content = "value", rename_all = "camelCase")]
enum RemoteGroup {
    Domain(Option<String>),
    RawIp(String),
    Server(String),
    Country(Option<String>),
}

#[derive(Deserialize)]
struct GroupApplication {
    app: Option<String>,
}

fn domain(names: Option<&labels::HostNames>) -> Option<&str> {
    match names?.names.as_slice() {
        [name] => Some(name),
        _ => None,
    }
}

impl RemoteGroup {
    fn contains(&self, remote: &str, database: &geolocation::Databases) -> bool {
        match self {
            Self::Domain(value) => domain(labels::destination(remote)) == value.as_deref(),
            Self::RawIp(value) => {
                domain(labels::destination(remote)).is_none() && labels::server(remote) == *value
            }
            Self::Server(value) => labels::server(remote) == *value,
            Self::Country(value) => {
                geolocation::locate(remote, database).country_group() == value.as_deref()
            }
        }
    }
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
    services: BTreeSet<String>,
    host_names: Option<&'static labels::HostNames>,
    server: String,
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
    breakdowns: HashMap<String, Vec<Destination>>,
    bounds: Option<Period>,
    period: Option<Period>,
    destinations: Vec<Destination>,
    applications: HashMap<String, labels::AppLabel>,
    geolocation: Option<geolocation::DatabaseStatus>,
    interfaces: Vec<String>,
    source_label: String,
    interface_totals: Option<ByteCounts>,
    parent_interfaces: HashMap<String, ByteCounts>,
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
#[allow(clippy::too_many_arguments)]
async fn read_history(
    app: tauri::AppHandle,
    path: Option<PathBuf>,
    period: Option<Period>,
    target: Target,
    calendar: Option<Vec<Period>>,
    app_usage_span: Option<i64>,
    parent_scope: Option<bool>,
    interface_filter: Option<String>,
) -> Result<History, ReadError> {
    tauri::async_runtime::spawn_blocking(move || {
        let data_dir = app.path().app_data_dir().ok();
        let database = geolocation::database(data_dir.as_deref(), false);
        let mut history = read(
            path,
            period,
            target,
            calendar.unwrap_or_default(),
            app_usage_span,
            database,
            parent_scope.unwrap_or(false),
            interface_filter.as_deref(),
        )?;
        let (send, receive) = mpsc::sync_channel(1);
        app.run_on_main_thread(move || {
            labels::LABELS.with_borrow_mut(|labels| {
                for row in &history.destinations {
                    if let Some(id) = row.app.as_deref() {
                        if let Some(path) = id.strip_prefix("exe:") {
                            if !history.applications.contains_key(id) {
                                history
                                    .applications
                                    .insert(id.to_owned(), labels.application(path));
                            }
                        }
                    }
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

#[allow(clippy::too_many_arguments)]
fn read(
    path: Option<PathBuf>,
    period: Option<Period>,
    target: Target,
    calendar: Vec<Period>,
    app_usage_span: Option<i64>,
    database: std::sync::Arc<geolocation::Databases>,
    parent_scope: bool,
    interface_filter: Option<&str>,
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
    let predicate: Option<history::RemoteFilter> = match &target {
        Target::Group { group, .. } => {
            let group = group.clone();
            let database = database.clone();
            Some(std::sync::Arc::new(move |remote| {
                group.contains(remote, &database)
            }))
        }
        _ => None,
    };
    let scope = traffic_monitor::scope::read()
        .map_err(ReadError::from_error)?
        .source();
    let selection = match &target {
        Target::All if app_usage_span.is_none() => Selection::Interface(&scope),
        Target::All => Selection::All,
        Target::App { app } => Selection::App(app.as_deref()),
        Target::Endpoint { app, remote } => Selection::Endpoint(app.as_deref(), remote),
        Target::Interface { name } => Selection::Interface(name),
        Target::Group { application, .. } => Selection::Group(
            application
                .as_ref()
                .map(|application| application.app.as_deref()),
            predicate.as_ref().expect("group predicate"),
        ),
    };
    let calendar = calendar
        .into_iter()
        .map(|period| Range::new(period.from, period.to))
        .collect::<Result<Vec<_>, _>>()
        .map_err(ReadError::from_error)?;
    let intersection = interface_filter.or_else(|| match &target {
        Target::Interface { name } if name != &scope => Some(name.as_str()),
        _ => None,
    });
    let snapshot = history::browse_scoped(
        &path,
        period,
        if parent_scope {
            Selection::All
        } else {
            selection
        },
        &calendar,
        app_usage_span,
        &scope,
        intersection,
    )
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
        breakdowns: snapshot
            .breakdowns
            .into_iter()
            .map(|(name, rows)| {
                (
                    name,
                    rows.into_iter()
                        .map(|row| Destination {
                            app: row.app,
                            host_names: labels::destination(&row.remote),
                            server: labels::server(&row.remote),
                            location: Some(geolocation::locate(&row.remote, &database)),
                            remote: row.remote,
                            process_names: row.process_names,
                            services: row.services,
                            bytes: row.bytes.into(),
                        })
                        .collect(),
                )
            })
            .collect(),
        bounds: snapshot.bounds.map(Period::from),
        period: snapshot.period.map(Period::from),
        interfaces: snapshot.interfaces,
        source_label: panel::source_label(Some(&scope)),
        interface_totals: snapshot.interface_totals.map(ByteCounts::from),
        parent_interfaces: snapshot
            .parent_interfaces
            .into_iter()
            .map(|(name, bytes)| (name, bytes.into()))
            .collect(),
        applications: HashMap::new(),
        geolocation: Some(database.status),
        destinations: snapshot
            .destinations
            .into_iter()
            .map(|row| Destination {
                app: row.app,
                host_names: labels::destination(&row.remote),
                server: labels::server(&row.remote),
                location: Some(geolocation::locate(&row.remote, &database)),
                remote: row.remote,
                process_names: row.process_names,
                services: row.services,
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

fn show_framed_window(window: &tauri::WebviewWindow) -> tauri::Result<()> {
    let gtk_window = window.gtk_window()?;
    let titlebar = gtk::Box::new(gtk::Orientation::Horizontal, 0);
    // Keep GTK's client-side frame while leaving the entire content area to the webview.
    titlebar.set_no_show_all(true);
    gtk_window.set_titlebar(Some(&titlebar));
    titlebar.hide();
    gtk_window.set_decorated(true);

    let style = gtk::CssProvider::new();
    style
        .load_from_data(
            b"window.csd:not(.maximized):not(.fullscreen) decoration {
                box-shadow: 0 1px 11px -8px rgba(0, 0, 0, 0.22);
            }",
        )
        .map_err(|error| io::Error::other(error.to_string()))?;
    gtk_window
        .style_context()
        .add_provider(&style, gtk::STYLE_PROVIDER_PRIORITY_APPLICATION);
    window.show()
}

#[tauri::command]
async fn open_settings(
    app: tauri::AppHandle,
    settings: tauri::State<'_, SettingsWindow>,
    section: Option<String>,
) -> Result<(), String> {
    show_settings(
        app,
        settings,
        String::new(),
        section.as_deref() == Some("capture"),
    )
    .await
}

fn present_window(window: &tauri::WebviewWindow, token: &str) -> tauri::Result<()> {
    let gtk = window.gtk_window()?;
    if !token.is_empty() {
        gtk.set_startup_id(token);
    }
    gtk.present();
    Ok(())
}

async fn show_settings(
    app: tauri::AppHandle,
    settings: tauri::State<'_, SettingsWindow>,
    token: String,
    capture: bool,
) -> Result<(), String> {
    // Serialize creation outside the synchronous IPC callback on Linux.
    let _guard = settings.0.lock().map_err(|error| error.to_string())?;
    if let Some(window) = app.get_webview_window("settings") {
        if capture {
            window.eval("location.hash='per-app-capture'; window.dispatchEvent(new Event('hashchange'))").map_err(|e|e.to_string())?;
        }
        return app
            .run_on_main_thread(move || {
                let _ = present_window(&window, &token);
            })
            .map_err(|error| error.to_string());
    }
    let window = tauri::WebviewWindowBuilder::new(
        &app,
        "settings",
        tauri::WebviewUrl::App(
            if capture {
                "index.html?window=settings#per-app-capture"
            } else {
                "index.html?window=settings"
            }
            .into(),
        ),
    )
    .title("Traffic Monitor Settings")
    .decorations(false)
    .transparent(true)
    .visible(false)
    .inner_size(450.0, 560.0)
    .min_inner_size(340.0, 380.0)
    .build()
    .map_err(|error| error.to_string())?;
    let (send, receive) = mpsc::sync_channel(1);
    app.run_on_main_thread(move || {
        let _ =
            send.send(show_framed_window(&window).and_then(|()| present_window(&window, &token)));
    })
    .map_err(|error| error.to_string())?;
    receive
        .recv()
        .map_err(|error| error.to_string())?
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn copy_executable_path(path: String) -> Result<(), String> {
    if path.contains('\0') {
        return Err("Invalid executable path.".into());
    }
    let display = gtk::gdk::Display::default().ok_or("Clipboard unavailable.")?;
    gtk::Clipboard::for_display(&display, &gtk::gdk::SELECTION_CLIPBOARD).set_text(&path);
    Ok(())
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(map_input::MapInput::default())
        .manage(SettingsWindow::default())
        .manage(panel::Panel::default())
        .setup(|app| {
            panel::setup(app.handle());
            if let Some(window) = app.get_webview_window("main") {
                map_input::connect(window.clone())?;
                show_framed_window(&window)?;
            }
            Ok(())
        })
        .manage(Mutex::new(recording::Recording::default()))
        .invoke_handler(tauri::generate_handler![
            copy_executable_path,
            read_history,
            owner::inspect_owner,
            open_settings,
            panel::panel_settings,
            network::network_settings,
            capture::per_app_capture,
            panel::panel_context,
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
            if let tauri::RunEvent::ExitRequested {
                code: None, api, ..
            } = &event
            {
                if app.state::<panel::Panel>().keeps_running() {
                    api.prevent_exit();
                }
            }
            if matches!(event, tauri::RunEvent::Exit) {
                app.state::<Mutex<recording::Recording>>()
                    .lock()
                    .unwrap_or_else(std::sync::PoisonError::into_inner)
                    .shutdown();
            }
        });
}
