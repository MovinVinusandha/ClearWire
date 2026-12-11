//! Installed-only activation. No privileged command or path comes from the webview.
use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::{Path, PathBuf},
    process::Command,
    sync::Mutex,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Manager};
use traffic_monitor::{history, scope};
const CONTROL: &str = "/usr/libexec/traffic-monitor/traffic-monitor-capture-control";
const SESSION: &str = "/usr/libexec/traffic-monitor/traffic-monitor-session";
const UNIT: &str = "traffic-monitor.service";
static TRANSITION: Mutex<()> = Mutex::new(());
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Action {
    Enable,
    Disable,
    Repair,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub state: String,
    pub enabled: bool,
    pub authorized: bool,
    pub reason: String,
    pub details: String,
    pub applied: Vec<String>,
    pub since: Option<u64>,
    pub scope: String,
    pub repair_available: bool,
}
fn preference_path() -> Result<PathBuf, String> {
    Ok(scope::path()
        .map_err(|e| e.to_string())?
        .with_file_name("per-app-capture"))
}
fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}
fn user_uid() -> Result<u32, String> {
    let text = fs::read_to_string("/proc/self/status").map_err(|e| e.to_string())?;
    text.lines()
        .find_map(|l| {
            l.strip_prefix("Uid:")
                .and_then(|v| v.split_whitespace().next())?
                .parse()
                .ok()
        })
        .ok_or("Cannot identify desktop user".into())
}
fn trusted_component(path: &str) -> bool {
    use std::os::unix::fs::MetadataExt;
    let path = Path::new(path);
    path.is_file()
        && path.ancestors().all(|item| {
            fs::symlink_metadata(item).is_ok_and(|info| {
                info.uid() == 0 && info.mode() & 0o022 == 0 && !info.file_type().is_symlink()
            })
        })
}
pub fn status() -> Status {
    let marker = preference_path().ok();
    let since = marker
        .as_ref()
        .and_then(|p| fs::read_to_string(p).ok())
        .and_then(|t| t.trim().parse().ok());
    let enabled = marker.as_ref().is_some_and(|p| p.exists());
    let missing = [
        CONTROL,
        SESSION,
        "/usr/libexec/traffic-monitor/traffic-monitor-flow",
        "/usr/libexec/traffic-monitor/collector.bpf.o",
        "/usr/lib/systemd/system/traffic-monitor-capture@.service",
        "/usr/lib/systemd/system/traffic-monitor-capture@.socket",
        "/usr/share/polkit-1/actions/io.traffic_monitor.capture.policy",
        "/usr/bin/pkexec",
    ]
    .into_iter()
    .filter(|p| !trusted_component(p))
    .collect::<Vec<_>>();
    let state = history::default_path().ok().and_then(|p| {
        if !history::Recorder::is_locked(&p).ok()? || !history::flow_coverage(&p).ok()?? {
            return None;
        }
        history::scope_state(&p).ok().flatten()
    });
    let active = state.as_ref().is_some_and(|s| {
        s.helper_revision.is_some()
            && s.error.is_none()
            && now().saturating_sub(s.updated as u64) <= 4
            && scope::read().is_ok_and(|v| v.text() == s.requested)
    });
    let runtime = user_uid()
        .ok()
        .map(|uid| PathBuf::from(format!("/run/traffic-monitor/{uid}")));
    let authorized = runtime
        .as_ref()
        .is_some_and(|p| p.join("events.sock").exists());
    let consumer = runtime
        .as_ref()
        .and_then(|p| fs::read_to_string(p.join("consumer")).ok())
        .and_then(|p| p.trim().parse::<u32>().ok());
    let recorder_parent = history::default_path()
        .ok()
        .and_then(|p| history::recorder_pid(&p).ok().flatten())
        .and_then(|pid| fs::read_to_string(format!("/proc/{pid}/status")).ok())
        .and_then(|text| {
            text.lines()
                .find_map(|line| line.strip_prefix("PPid:")?.trim().parse::<u32>().ok())
        });
    let own_stream = consumer.is_some() && consumer == recorder_parent;
    let applying = state.as_ref().is_some_and(|s| {
        s.helper_revision.is_some()
            && (scope::read().is_ok_and(|v| v.text() != s.requested)
                || s.error
                    .as_deref()
                    .is_some_and(|error| error.contains("has not applied")))
            && scope::path()
                .ok()
                .and_then(|p| fs::metadata(p).ok())
                .and_then(|m| m.modified().ok())
                .and_then(|time| time.elapsed().ok())
                .is_some_and(|age| age < Duration::from_secs(5))
    });
    let mut details = user_uid()
        .ok()
        .and_then(|uid| fs::read_to_string(format!("/run/traffic-monitor/{uid}/error")).ok())
        .unwrap_or_default();
    if details.is_empty() {
        details = state
            .as_ref()
            .and_then(|s| s.error.clone())
            .unwrap_or_default();
    }
    let diagnostic = details.to_ascii_lowercase();
    let failure = if diagnostic.contains("not permitted")
        || diagnostic.contains("permission denied")
    {
        "The kernel denied BPF capture. Check kernel policy, then Retry."
    } else if diagnostic.contains("elf") {
        "The BPF object could not be loaded. Reinstall ClearWire, then Retry."
    } else if diagnostic.contains("current-user cgroup") {
        "Log into a systemd desktop session, then Retry."
    } else {
        "The collector has not acknowledged usable per-app capture. Check diagnostics and Retry."
    };
    let (kind, reason) = if active {
        ("active", "Per-app capture is active.")
    } else if applying {
        ("starting", "Applying the selected interfaces…")
    } else if !missing.is_empty() {
        (
            "missing",
            "Per-app capture components are missing or not securely installed. Reinstall the ClearWire package.",
        )
    } else if enabled {
        ("failed", failure)
    } else {
        ("off", "Per-app capture is off.")
    };
    let scope = if active && !own_stream {
        "External collector: its capture scope is not controlled by this setting."
    } else {
        "Your applications and user services in this login user's cgroup; system services and other users are excluded."
    };
    Status {
        state: kind.into(),
        enabled,
        authorized,
        reason: reason.into(),
        details: if missing.is_empty() {
            details
        } else {
            missing.join("\n")
        },
        applied: state.map(|s| s.applied).unwrap_or_default(),
        since,
        scope: scope.into(),
        repair_available: Path::new("/usr/bin/gnome-software").is_file(),
    }
}
fn service(operation: &str) -> Result<(), String> {
    let output = Command::new("/usr/bin/systemctl")
        .args(["--user", operation, UNIT])
        .output()
        .map_err(|e| e.to_string())?;
    if output.status.success() {
        Ok(())
    } else {
        Err(String::from_utf8_lossy(&output.stderr).trim().to_owned())
    }
}
fn check_session_paths(environment: &str, config: &Path, database: &Path) -> Result<(), String> {
    let values = environment
        .lines()
        .filter_map(|line| line.split_once('='))
        .collect::<std::collections::BTreeMap<_, _>>();
    let home = values
        .get("HOME")
        .map(PathBuf::from)
        .filter(|p| p.is_absolute())
        .ok_or("Cannot verify the recorder login environment.")?;
    let config_root = values
        .get("XDG_CONFIG_HOME")
        .map(PathBuf::from)
        .filter(|p| p.is_absolute())
        .unwrap_or_else(|| home.join(".config"));
    let state_root = values
        .get("XDG_STATE_HOME")
        .map(PathBuf::from)
        .filter(|p| p.is_absolute())
        .unwrap_or_else(|| home.join(".local/state"));
    let session_config = values
        .get("CLEARWIRE_INTERFACE_CONFIG")
        .map(PathBuf::from)
        .unwrap_or_else(|| config_root.join("traffic-monitor/interfaces"));
    if !session_config.is_absolute()
        || session_config != config
        || state_root.join("traffic-monitor/usage.sqlite3") != database
    {
        return Err("The desktop and recorder login session use different history or interface-config paths. Existing recording is unchanged; use the same login-session environment before enabling capture.".into());
    }
    Ok(())
}

fn managed_writer(path: &Path) -> Result<bool, String> {
    if !history::Recorder::is_locked(path).map_err(|e| e.to_string())? {
        return Ok(true);
    }
    // Validate the actual flock owner, not merely a running unit with another DB.
    use std::os::unix::fs::MetadataExt;
    let meta = fs::metadata(path).map_err(|e| e.to_string())?;
    let locks = fs::read_to_string("/proc/locks").map_err(|e| e.to_string())?;
    let mut owner = None;
    for line in locks.lines() {
        let fields = line.split_whitespace().collect::<Vec<_>>();
        if fields.len() < 6 || fields[1] != "FLOCK" {
            continue;
        }
        let dev = fields[5].split(':').collect::<Vec<_>>();
        if dev.len() != 3 {
            continue;
        }
        let major = u64::from_str_radix(dev[0], 16).unwrap_or(u64::MAX);
        let minor = u64::from_str_radix(dev[1], 16).unwrap_or(u64::MAX);
        // Linux dev_t encoding, including high minor/major bits.
        let device = (minor & 255)
            | ((major & 4095) << 8)
            | ((minor & !255) << 12)
            | ((major & !4095) << 32);
        if device == meta.dev() && dev[2].parse::<u64>().ok() == Some(meta.ino()) {
            owner = fields[4].parse::<u32>().ok();
            break;
        }
    }
    let output = Command::new("/usr/bin/systemctl")
        .args(["--user", "show", UNIT, "-p", "MainPID", "--value"])
        .output()
        .map_err(|e| e.to_string())?;
    let main = String::from_utf8_lossy(&output.stdout)
        .trim()
        .parse::<u32>()
        .unwrap_or(0);
    if main == 0 {
        return Ok(false);
    }
    let command = fs::read(format!("/proc/{main}/cmdline")).unwrap_or_default();
    if !command
        .split(|b| *b == 0)
        .any(|arg| arg == SESSION.as_bytes() || arg == b"/usr/bin/traffic-monitor")
    {
        return Ok(false);
    }
    let mut pid = owner.unwrap_or(0);
    for _ in 0..32 {
        if pid == main {
            return Ok(true);
        }
        if pid <= 1 {
            break;
        }
        let text = fs::read_to_string(format!("/proc/{pid}/status")).unwrap_or_default();
        pid = text
            .lines()
            .find_map(|l| l.strip_prefix("PPid:")?.trim().parse().ok())
            .unwrap_or(0);
    }
    Ok(false)
}
fn change(app: &AppHandle, action: Action) -> Result<Status, String> {
    let _transition = TRANSITION
        .try_lock()
        .map_err(|_| "Capture is already changing. Please wait.".to_owned())?;
    if matches!(action, Action::Repair) {
        Command::new("/usr/bin/gnome-software")
            .spawn()
            .map_err(|e| e.to_string())?;
        return Ok(status());
    }
    let enable = matches!(action, Action::Enable);
    let observed = status();
    if enable && observed.state == "missing" {
        return Err(observed.details);
    }
    let path = history::default_path().map_err(|e| e.to_string())?;
    let state = app.state::<Mutex<crate::recording::Recording>>();
    let mut recording = state.lock().map_err(|e| e.to_string())?;
    let independent = !recording.owns_worker() && !managed_writer(&path)?;
    if independent && enable {
        return Err("Another independently started recorder owns this history. Stop it before changing capture.".into());
    }
    if !independent {
        let reload = Command::new("/usr/bin/systemctl")
            .args(["--user", "daemon-reload"])
            .output()
            .map_err(|e| e.to_string())?;
        if !reload.status.success() {
            return Err(
                "A systemd user session is required. Existing recording is unchanged.".into(),
            );
        }
        let definition = Command::new("/usr/bin/systemctl")
            .args(["--user", "show", UNIT, "-p", "ExecStart", "--value"])
            .output()
            .map_err(|e| e.to_string())?;
        if !String::from_utf8_lossy(&definition.stdout).contains(&format!("path={SESSION} ;"))
            && !String::from_utf8_lossy(&definition.stdout).contains(&format!("path={SESSION};"))
        {
            return Err("The recorder user unit overrides the installed capture supervisor. Remove the old override or reinstall ClearWire; existing recording is unchanged.".into());
        }
    }
    if enable {
        let overrides = Command::new("/usr/bin/systemctl")
            .args([
                "--user",
                "show",
                UNIT,
                "-p",
                "Environment",
                "-p",
                "EnvironmentFiles",
            ])
            .output()
            .map_err(|e| e.to_string())?;
        let overrides = String::from_utf8_lossy(&overrides.stdout);
        if overrides.lines().any(|line| {
            line.strip_prefix("EnvironmentFiles=")
                .is_some_and(|value| !value.is_empty())
        }) || [
            "HOME=",
            "XDG_CONFIG_HOME=",
            "XDG_STATE_HOME=",
            "CLEARWIRE_INTERFACE_CONFIG=",
        ]
        .iter()
        .any(|key| {
            overrides
                .lines()
                .filter_map(|line| line.strip_prefix("Environment="))
                .any(|line| line.contains(key))
        }) {
            return Err("The recorder unit overrides its config/history environment. Existing recording is unchanged; remove those overrides before graphical activation.".into());
        }
        let environment = Command::new("/usr/bin/systemctl")
            .args(["--user", "show-environment"])
            .output()
            .map_err(|e| e.to_string())?;
        if !environment.status.success() {
            return Err(
                "Cannot verify the recorder login environment. Existing recording is unchanged."
                    .into(),
            );
        }
        check_session_paths(
            &String::from_utf8_lossy(&environment.stdout),
            &scope::path().map_err(|e| e.to_string())?,
            &path,
        )?;
    }
    let authorization = Command::new("/usr/bin/pkexec")
        .arg(CONTROL)
        .arg(if enable { "enable" } else { "disable" })
        .output()
        .map_err(|e| format!("Could not open graphical authorization: {e}"))?;
    if !authorization.status.success() {
        return Err(if authorization.status.code() == Some(126) {
            "Authorization cancelled. Existing recording is unchanged.".into()
        } else {
            format!(
                "Authorization was denied or unavailable. Existing recording is unchanged. {}",
                String::from_utf8_lossy(&authorization.stderr).trim()
            )
        });
    }
    let marker = preference_path()?;
    fs::create_dir_all(marker.parent().unwrap()).map_err(|e| e.to_string())?;
    if enable {
        let temporary = marker.with_extension("new");
        fs::write(&temporary, now().to_string())
            .and_then(|_| fs::rename(temporary, &marker))
            .map_err(|e| e.to_string())?;
    } else if marker.exists() {
        fs::remove_file(&marker).map_err(|e| e.to_string())?;
    }
    if independent {
        return Ok(status());
    }
    recording.handoff();
    if let Err(error) = service("restart") {
        let _ = fs::remove_file(&marker);
        recording.restore_adapter_recording(&path);
        return Err(format!(
            "Could not start the packaged recorder; restored adapter recording: {error}"
        ));
    }
    drop(recording);
    if enable {
        for _ in 0..60 {
            let observed = status();
            if observed.state == "active" {
                return Ok(observed);
            }
            std::thread::sleep(Duration::from_millis(200));
        }
        // Recover interface totals if the unit itself failed before acquiring a writer.
        if !history::Recorder::is_locked(&path).unwrap_or(true) {
            if let Ok(mut control) = state.lock() {
                control.restore_adapter_recording(&path);
            }
        }
    }
    Ok(status())
}
#[tauri::command]
pub async fn per_app_capture(app: AppHandle, action: Option<Action>) -> Result<Status, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if let Some(action) = action {
            return change(&app, action);
        }
        let mut observed = status();
        if TRANSITION.try_lock().is_err() {
            observed.state = "starting".into();
            observed.reason = "Starting or updating per-app capture…".into();
        }
        Ok(observed)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn mismatched_login_environment_cannot_capture_a_different_interface_scope() {
        let environment = "HOME=/home/fixture\nXDG_CONFIG_HOME=/config\nXDG_STATE_HOME=/state\n";
        assert!(check_session_paths(
            environment,
            Path::new("/config/traffic-monitor/interfaces"),
            Path::new("/state/traffic-monitor/usage.sqlite3")
        )
        .is_ok());
        assert!(check_session_paths(
            environment,
            Path::new("/other/interfaces"),
            Path::new("/state/traffic-monitor/usage.sqlite3")
        )
        .is_err());
        assert!(check_session_paths(
            environment,
            Path::new("/config/traffic-monitor/interfaces"),
            Path::new("/other/usage.sqlite3")
        )
        .is_err());
        assert!(check_session_paths(
            "HOME=/home/fixture\nCLEARWIRE_INTERFACE_CONFIG=relative",
            Path::new("relative"),
            Path::new("/home/fixture/.local/state/traffic-monitor/usage.sqlite3")
        )
        .is_err());
    }
    #[test]
    fn privileged_components_require_root_ownership_through_all_ancestors() {
        use std::os::unix::fs::PermissionsExt;
        let directory =
            std::env::temp_dir().join(format!("clearwire-untrusted-{}", std::process::id()));
        fs::create_dir(&directory).unwrap();
        fs::set_permissions(&directory, fs::Permissions::from_mode(0o777)).unwrap();
        let path = directory.join("component");
        fs::write(&path, b"not a trusted installed helper").unwrap();
        assert!(!trusted_component(path.to_str().unwrap()));
        fs::remove_file(path).unwrap();
        fs::remove_dir(directory).unwrap();
    }
}
