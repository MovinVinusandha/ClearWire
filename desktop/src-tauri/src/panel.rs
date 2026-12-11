use std::{
    fs, io,
    sync::Mutex,
    time::{SystemTime, UNIX_EPOCH},
};

use gtk::{
    gio,
    glib::{self, ToVariant},
};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, WebviewWindowBuilder};
use traffic_monitor::history::{self, Range, Recorder, MAIN_INTERFACE, SYSTEM_TRAFFIC};

const NAME: &str = "io.traffic_monitor.Panel";
const PATH: &str = "/io/traffic_monitor/Panel";
const HOST: &str = "io.traffic_monitor.PanelHost";
const STEP: i64 = 5;
const GRAPH_STEPS: i64 = 60;

const XML: &str = r#"<node><interface name="io.traffic_monitor.Panel">
  <method name="GetState">
    <arg type="b" direction="out"/><arg type="s" direction="out"/><arg type="s" direction="out"/>
    <arg type="x" direction="out"/><arg type="s" direction="out"/><arg type="s" direction="out"/>
  </method>
  <method name="ReadOverview">
    <arg type="a(xx)"/><arg type="x" direction="out"/>
    <arg type="a(xss)" direction="out"/><arg type="a(xss)" direction="out"/>
  </method>
  <method name="OpenMain"><arg type="s"/></method>
  <method name="OpenSettings"><arg type="s"/></method>
  <method name="Quit"/>
</interface></node>"#;

#[derive(Clone, Copy, Default, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
enum Display {
    Upload,
    Download,
    Combined,
    #[default]
    Both,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Preferences {
    enabled: bool,
    display: Display,
    interface: Option<String>,
}

impl Default for Preferences {
    fn default() -> Self {
        Self {
            enabled: false,
            display: Display::default(),
            interface: Some(MAIN_INTERFACE.into()),
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Scale {
    Hour,
    Day,
    Week,
    Month,
    Year,
}

impl Scale {
    fn name(&self) -> &'static str {
        match self {
            Self::Hour => "hour",
            Self::Day => "day",
            Self::Week => "week",
            Self::Month => "month",
            Self::Year => "year",
        }
    }
}

#[derive(Deserialize)]
pub struct Calendar {
    scale: Scale,
    anchor: Option<i64>,
}

#[derive(Default)]
pub struct Panel {
    preferences: Mutex<Preferences>,
    host: Mutex<Option<String>>,
    calendar: Mutex<Option<Calendar>>,
    appearance: Mutex<String>,
    windows: Mutex<()>,
}

impl Panel {
    pub fn keeps_running(&self) -> bool {
        self.preferences.lock().unwrap().enabled && self.host.lock().unwrap().is_some()
    }
}

#[tauri::command]
pub fn panel_context(app: AppHandle, calendar: Option<Calendar>, appearance: Option<String>) {
    let panel = app.state::<Panel>();
    if let Some(calendar) = calendar {
        *panel.calendar.lock().unwrap() = Some(calendar);
    }
    if let Some(appearance) = appearance {
        *panel.appearance.lock().unwrap() = appearance;
    }
}

pub fn setup(app: &AppHandle) {
    load_preferences(app);
    if let Err(error) = register(app) {
        eprintln!("Could not connect to the GNOME panel: {error}");
    }
}

fn register(app: &AppHandle) -> Result<(), glib::Error> {
    let bus = gio::bus_get_sync(gio::BusType::Session, gio::Cancellable::NONE)?;
    let interface = gio::DBusNodeInfo::for_xml(XML)?
        .lookup_interface(NAME)
        .unwrap();
    let ui = app.clone();
    bus.register_object(
        PATH,
        &interface,
        move |_, sender, _, _, method, args, call| {
            let panel = ui.state::<Panel>();
            let preferences = panel.preferences.lock().unwrap().clone();
            match method {
                "GetState" => {
                    let (scale, anchor) = panel
                        .calendar
                        .lock()
                        .unwrap()
                        .as_ref()
                        .map_or(("hour", None), |calendar| {
                            (calendar.scale.name(), calendar.anchor)
                        });
                    let appearance = panel.appearance.lock().unwrap().clone();
                    let interface = preferences.interface.clone();
                    let read = tauri::async_runtime::spawn_blocking(move || {
                        let label = if preferences.enabled {
                            panel_text(preferences.display, recent_rate(interface.as_deref()))
                        } else {
                            String::new()
                        };
                        (label, source_label(interface.as_deref()))
                    });
                    glib::MainContext::default().spawn_local(async move {
                        let (label, source) = read
                            .await
                            .unwrap_or_else(|_| ("Traffic unavailable".into(), String::new()));
                        call.return_value(Some(
                            &(
                                preferences.enabled,
                                label,
                                scale,
                                anchor.unwrap_or(-1),
                                appearance,
                                source,
                            )
                                .to_variant(),
                        ));
                    });
                }
                "ReadOverview" if preferences.enabled => {
                    let ranges = args.child_get::<Vec<(i64, i64)>>(0);
                    let read = tauri::async_runtime::spawn_blocking(move || {
                        overview(ranges, preferences.interface.as_deref())
                    });
                    glib::MainContext::default().spawn_local(async move {
                        match read.await {
                            Ok(Ok(value)) => call.return_value(Some(&value.to_variant())),
                            Ok(Err(message)) => call.return_dbus_error(
                                "io.traffic_monitor.Panel.Unavailable",
                                &message,
                            ),
                            Err(_) => call.return_dbus_error(
                                "io.traffic_monitor.Panel.Unavailable",
                                "Traffic unavailable",
                            ),
                        }
                    });
                }
                _ if !preferences.enabled
                    || panel.host.lock().unwrap().as_deref() != Some(sender) =>
                {
                    call.return_dbus_error(
                        "io.traffic_monitor.Panel.Inactive",
                        "ClearWire panel is inactive",
                    );
                }
                "OpenMain" | "OpenSettings" => {
                    let app = ui.clone();
                    let token = args.child_get::<String>(0);
                    let main = method == "OpenMain";
                    let result = tauri::async_runtime::spawn(async move {
                        if main {
                            open_main(app, token).await
                        } else {
                            let settings = app.state::<crate::SettingsWindow>();
                            crate::show_settings(app.clone(), settings, token).await
                        }
                    });
                    glib::MainContext::default().spawn_local(async move {
                        match result.await {
                            Ok(Ok(())) => call.return_value(None),
                            _ => call.return_dbus_error(
                                "io.traffic_monitor.Panel.Window",
                                "Could not open ClearWire",
                            ),
                        }
                    });
                }
                "Quit" => {
                    call.return_value(None);
                    ui.exit(0);
                }
                _ => call.return_dbus_error(
                    "io.traffic_monitor.Panel.UnknownMethod",
                    "Unknown panel method",
                ),
            }
        },
        |_, _, _, _, _| ().to_variant(),
        |_, _, _, _, _, _| false,
    )?;

    let appeared = app.clone();
    let vanished = app.clone();
    gio::bus_watch_name_on_connection(
        &bus,
        HOST,
        gio::BusNameWatcherFlags::NONE,
        move |_, _, owner| *appeared.state::<Panel>().host.lock().unwrap() = Some(owner.to_owned()),
        move |_, _| *vanished.state::<Panel>().host.lock().unwrap() = None,
    );
    gio::bus_own_name_on_connection(
        &bus,
        NAME,
        gio::BusNameOwnerFlags::DO_NOT_QUEUE,
        |_, _| {},
        |_, _| {},
    );
    Ok(())
}

fn config_file(app: &AppHandle) -> tauri::Result<std::path::PathBuf> {
    Ok(app.path().app_config_dir()?.join("panel-indicator"))
}

pub(crate) fn source_label(source: Option<&str>) -> String {
    use traffic_monitor::interfaces::{link_class, main_interface, snapshot};

    let adapter_label = |name: &str| {
        let kind = if link_class(name) == Some("/wifi") {
            "Wi-Fi"
        } else {
            "Ethernet"
        };
        format!("Current {kind} ({name})")
    };
    match source {
        Some(MAIN_INTERFACE) => main_interface()
            .as_deref()
            .map_or_else(|| MAIN_INTERFACE.into(), adapter_label),
        Some(SYSTEM_TRAFFIC) => {
            let active: Vec<_> = snapshot()
                .unwrap_or_default()
                .into_keys()
                .filter_map(|name| {
                    let class = link_class(&name)?;
                    let carrier = std::path::Path::new("/sys/class/net")
                        .join(&name)
                        .join("carrier");
                    fs::read_to_string(carrier)
                        .is_ok_and(|value| value.trim() == "1")
                        .then_some((name, class))
                })
                .collect();
            match active.as_slice() {
                [] => SYSTEM_TRAFFIC.into(),
                [(name, _)] => adapter_label(name),
                _ if active.iter().any(|(_, class)| *class == "/wifi")
                    && active.iter().any(|(_, class)| *class == "/ethernet") =>
                {
                    "Wi-Fi + Ethernet".into()
                }
                _ if active[0].1 == "/wifi" => "Wi-Fi adapters".into(),
                _ => "Ethernet adapters".into(),
            }
        }
        Some(source) if source.starts_with("Custom:") => "Custom adapters".into(),
        Some(name) => name.into(),
        None => String::new(),
    }
}

pub(crate) fn custom_interfaces(path: &std::path::Path, source: &str) -> Vec<String> {
    let Some(tokens) = source.strip_prefix("Custom:") else {
        return Vec::new();
    };
    let mut names = Vec::new();
    for token in tokens.split_whitespace() {
        if matches!(token, "/wifi" | "/ethernet") {
            names.extend(
                history::recorded_external_interfaces(path, Some(token)).unwrap_or_default(),
            );
            names.extend(
                traffic_monitor::interfaces::snapshot()
                    .unwrap_or_default()
                    .into_keys()
                    .filter(|name| traffic_monitor::interfaces::link_class(name) == Some(token)),
            );
        } else {
            names.push(token.to_owned());
        }
    }
    names.sort();
    names.dedup();
    names
}

pub(crate) fn external_interfaces(path: &std::path::Path) -> Vec<String> {
    let mut names = history::recorded_external_interfaces(path, None).unwrap_or_default();
    names.extend(
        traffic_monitor::interfaces::snapshot()
            .unwrap_or_default()
            .into_keys()
            .filter(|name| traffic_monitor::interfaces::link_class(name).is_some()),
    );
    names.sort();
    names.dedup();
    names
}

fn load_preferences(app: &AppHandle) {
    let result = config_file(app)
        .ok()
        .and_then(|path| fs::read_to_string(path).ok());
    if let Some(saved) = result {
        let mut lines = saved.lines();
        let mut preferences = Preferences {
            enabled: lines.next() == Some("on"),
            display: match lines.next() {
                Some("upload") => Display::Upload,
                Some("download") => Display::Download,
                Some("combined") => Display::Combined,
                _ => Display::Both,
            },
            interface: match lines.next() {
                Some("Recorded applications") => None,
                None | Some("") | Some("System traffic") => Some(SYSTEM_TRAFFIC.into()),
                Some(name) => Some(name.to_owned()),
            },
        };
        if let (Ok(path), Some(source)) =
            (history::default_path(), preferences.interface.as_deref())
        {
            let names = external_interfaces(&path);
            let is_external = |name: &str| names.iter().any(|item| item == name);
            if let Some(tokens) = source.strip_prefix("Custom:") {
                let kept: Vec<_> = tokens
                    .split_whitespace()
                    .filter(|token| matches!(*token, "/wifi" | "/ethernet") || is_external(token))
                    .collect();
                if !tokens.is_empty() {
                    preferences.interface = Some(if kept.is_empty() {
                        SYSTEM_TRAFFIC.into()
                    } else {
                        format!("Custom:{}", kept.join(" "))
                    });
                }
            } else if !matches!(source, SYSTEM_TRAFFIC | MAIN_INTERFACE) && !is_external(source) {
                preferences.interface = Some(SYSTEM_TRAFFIC.into());
            }
        }
        *app.state::<Panel>().preferences.lock().unwrap() = preferences;
    }
}

#[derive(Serialize)]
pub struct Settings {
    preferences: Preferences,
    available: bool,
    interfaces: Vec<String>,
}

#[tauri::command]
pub fn panel_settings(app: AppHandle, value: Option<Preferences>) -> Result<Settings, String> {
    let state = app.state::<Panel>();
    let path = history::default_path().map_err(|error| error.to_string())?;
    let interfaces = external_interfaces(&path);
    let mut preferences = state.preferences.lock().unwrap();
    if let Some(value) = value {
        if let Some(name) = value.interface.as_deref() {
            let valid = if let Some(tokens) = name.strip_prefix("Custom:") {
                tokens == tokens.split_whitespace().collect::<Vec<_>>().join(" ")
                    && tokens.split_whitespace().all(|token| {
                        matches!(token, "/wifi" | "/ethernet")
                            || interfaces.iter().any(|name| name == token)
                    })
            } else {
                matches!(name, SYSTEM_TRAFFIC | MAIN_INTERFACE)
                    || interfaces.iter().any(|item| item == name)
            };
            if !valid {
                return Err("Choose an available or recorded adapter.".into());
            }
        }
        let path = config_file(&app).map_err(|error| error.to_string())?;
        fs::create_dir_all(path.parent().expect("config directory"))
            .map_err(|error| error.to_string())?;
        let enabled = if value.enabled { "on" } else { "off" };
        let display = match value.display {
            Display::Upload => "upload",
            Display::Download => "download",
            Display::Combined => "combined",
            Display::Both => "both",
        };
        glib::file_set_contents(
            path,
            format!(
                "{enabled}\n{display}\n{}\n",
                value
                    .interface
                    .as_deref()
                    .unwrap_or("Recorded applications")
            )
            .as_bytes(),
        )
        .map_err(|error| error.to_string())?;
        *preferences = value;
    }
    let available = state.host.lock().unwrap().is_some();
    Ok(Settings {
        preferences: preferences.clone(),
        available,
        interfaces,
    })
}

async fn open_main(app: AppHandle, token: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<Panel>();
        let _guard = state.windows.lock().unwrap();
        let existing = app.get_webview_window("main");
        let created = existing.is_none();
        let window = match existing {
            Some(window) => window,
            None => {
                WebviewWindowBuilder::from_config(&app, &app.config().app.windows[0])?.build()?
            }
        };
        let (send, receive) = std::sync::mpsc::sync_channel(1);
        app.run_on_main_thread(move || {
            let result = (|| {
                if created {
                    crate::map_input::connect(window.clone())?;
                    crate::show_framed_window(&window)?;
                }
                crate::present_window(&window, &token)
            })();
            let _ = send.send(result);
        })?;
        receive
            .recv()
            .map_err(|error| tauri::Error::Io(io::Error::other(error)))?
    })
    .await
    .map_err(|error| error.to_string())?
    .map_err(|error: tauri::Error| error.to_string())
}

#[derive(Clone, Copy)]
enum Rate {
    Stopped,
    Unavailable,
    Measured {
        sent: Option<f64>,
        received: Option<f64>,
    },
}

fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as i64
}

fn recent_rate(interface: Option<&str>) -> Rate {
    (|| {
        let path = history::default_path().ok()?;
        if !fs::metadata(&path).ok()?.is_file() {
            return None;
        }
        if !Recorder::is_locked(&path).ok()? {
            return Some(Rate::Stopped);
        }
        let end = now();
        if let Some(name) = interface {
            let (bytes, elapsed) = history::recent_interface_sample(&path, name, end).ok()??;
            let seconds = elapsed.as_secs_f64();
            return Some(Rate::Measured {
                sent: bytes.sent.map(|bytes| bytes as f64 / seconds),
                received: bytes.received.map(|bytes| bytes as f64 / seconds),
            });
        }
        let range = Range::new(end - STEP, end).ok()?;
        let buckets = history::global_calendar(&path, &[range]).ok()?;
        let divisor = (range.to() - range.from()) as f64;
        Some(match buckets.first() {
            Some(bucket) => Rate::Measured {
                sent: bucket.bytes.sent.map(|bytes| bytes as f64 / divisor),
                received: bucket.bytes.received.map(|bytes| bytes as f64 / divisor),
            },
            None => Rate::Measured {
                sent: Some(0.0),
                received: Some(0.0),
            },
        })
    })()
    .unwrap_or(Rate::Unavailable)
}

fn panel_text(display: Display, value: Rate) -> String {
    let (sent, received) = match value {
        Rate::Stopped => return "Recording stopped".into(),
        Rate::Unavailable => return "Traffic unavailable".into(),
        Rate::Measured { sent, received } => (sent, received),
    };
    let format = |value: Option<f64>| {
        let Some(mut amount) = value else {
            return "—".to_owned();
        };
        let mut units = ["B/s", "KB/s", "MB/s", "GB/s"].into_iter();
        let mut unit = units.next().unwrap();
        while amount >= 999.5 {
            let Some(next) = units.next() else { break };
            amount /= 1000.0;
            unit = next;
        }
        let number = if amount < 10.0 && amount.fract() != 0.0 {
            format!("{amount:.1}")
        } else {
            format!("{amount:.0}")
        };
        let padding = "\u{2007}".repeat(3usize.saturating_sub(number.len()));
        format!("{padding}{number} {unit}")
    };
    match display {
        Display::Upload => format!("↗ {}", format(sent)),
        Display::Download => format!("↙ {}", format(received)),
        Display::Both => format!("↗ {}  ↙ {}", format(sent), format(received)),
        Display::Combined => format(sent.zip(received).map(|(sent, received)| sent + received)),
    }
}

type Rows = Vec<(i64, String, String)>;

fn overview(
    intervals: Vec<(i64, i64)>,
    interface: Option<&str>,
) -> Result<(i64, Rows, Rows), String> {
    if intervals.is_empty() || intervals.len() > 31 {
        return Err("Invalid calendar intervals".into());
    }
    let end = now();
    let graph = (1..=GRAPH_STEPS)
        .rev()
        .map(|index| Range::new(end - index * STEP, end - (index - 1) * STEP));
    let calendar = intervals.into_iter().map(|(from, to)| Range::new(from, to));
    let ranges = graph
        .chain(calendar)
        .collect::<io::Result<Vec<_>>>()
        .map_err(|error| error.to_string())?;
    let path = history::default_path().map_err(|error| error.to_string())?;
    let read = |ranges: &[Range]| -> Result<Rows, String> {
        let buckets = match interface {
            Some(name) => history::interface_calendar(&path, ranges, name),
            None => history::global_calendar(&path, ranges),
        };
        Ok(buckets
            .map_err(|_| "Traffic unavailable".to_owned())?
            .into_iter()
            .map(|bucket| {
                (
                    bucket.from,
                    bucket
                        .bytes
                        .sent
                        .map_or_else(String::new, |bytes| bytes.to_string()),
                    bucket
                        .bytes
                        .received
                        .map_or_else(String::new, |bytes| bytes.to_string()),
                )
            })
            .collect())
    };
    let (graph, calendar) = ranges.split_at(GRAPH_STEPS as usize);
    Ok((end, read(graph)?, read(calendar)?))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn combined_rate_adds_both_directions_before_rounding() {
        let rate = Rate::Measured {
            sent: Some(600.0),
            received: Some(600.0),
        };
        assert_eq!(panel_text(Display::Combined, rate).trim(), "1.2 KB/s");
        let partial = Rate::Measured {
            sent: Some(600.0),
            received: None,
        };
        assert_eq!(panel_text(Display::Combined, partial), "—");
    }
}
