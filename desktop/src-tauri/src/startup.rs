use serde::{Deserialize, Serialize};
use std::process::Command;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use traffic_monitor::history::{self, Recorder};

static CONTROL: Mutex<()> = Mutex::new(());

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Action {
    Status,
    Start,
    Stop,
    Enable,
    Disable,
}

impl Action {
    fn commands(self) -> &'static [&'static str] {
        match self {
            Self::Status => &[],
            Self::Start => &["start"],
            Self::Stop => &["stop"],
            Self::Enable => &["enable", "start"],
            Self::Disable => &["disable"],
        }
    }
}

const UNIT: &str = "traffic-monitor.service";

#[derive(Serialize)]
pub struct Startup {
    available: bool,
    enabled: bool,
    active: bool,
    error: Option<String>,
}

fn systemctl(args: &[&str]) -> Result<std::process::Output, String> {
    Command::new("systemctl")
        .args(["--user", "--no-ask-password"])
        .args(args)
        .output()
        .map_err(|error| format!("Could not run systemctl: {error}"))
}

fn apply(args: &[&str]) -> Result<(), String> {
    let output = systemctl(args)?;
    if output.status.success() {
        Ok(())
    } else {
        Err(String::from_utf8_lossy(&output.stderr).trim().to_string())
    }
}

fn status() -> Result<Startup, String> {
    let output = systemctl(&[
        "show",
        UNIT,
        "--property=LoadState,FragmentPath,UnitFileState,ActiveState",
    ])?;
    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).trim().to_string());
    }
    let properties = String::from_utf8_lossy(&output.stdout);
    let property = |name| {
        properties
            .lines()
            .filter_map(|line| line.split_once('='))
            .find_map(|(key, value)| (key == name).then_some(value))
            .unwrap_or("")
    };
    let available = property("LoadState") == "loaded"
        && matches!(
            property("FragmentPath"),
            "/usr/lib/systemd/user/traffic-monitor.service"
                | "/lib/systemd/user/traffic-monitor.service"
        );
    let active = property("ActiveState");
    Ok(Startup {
        available,
        enabled: property("UnitFileState") == "enabled",
        active: active == "active",
        error: if !available {
            Some("Install the packaged ClearWire recorder service. Manage custom or masked units with systemctl --user.".into())
        } else if matches!(active, "failed" | "activating") {
            Some("Recorder is starting or failed. Check journalctl --user -u traffic-monitor.service for details.".into())
        } else {
            None
        },
    })
}

fn start() -> Result<(), String> {
    if status()?.active {
        return Ok(());
    }
    let path = history::default_path().map_err(|error| error.to_string())?;
    let locked = || Recorder::is_locked(&path).map_err(|error| error.to_string());
    if locked()? {
        return Err("Another recorder is writing this history. Stop it before starting the ClearWire service.".into());
    }
    apply(&["start", UNIT])?;
    // Type=exec confirms exec, before the recorder has opened SQLite.
    let deadline = Instant::now() + Duration::from_secs(3);
    loop {
        let current = status()?;
        if current.active && locked()? {
            return Ok(());
        }
        if !current.active || Instant::now() >= deadline {
            return Err("Recording could not be confirmed. Check journalctl --user -u traffic-monitor.service for details.".into());
        }
        std::thread::sleep(Duration::from_millis(100));
    }
}

#[tauri::command]
pub async fn recording_startup(action: Action) -> Result<Startup, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _control = CONTROL.lock().map_err(|error| error.to_string())?;
        let current = status()?;
        let commands = action.commands();
        if commands.is_empty() || !current.available {
            return Ok(current);
        }

        let operation = (|| {
            for command in commands {
                if *command == "start" {
                    start()?;
                } else {
                    apply(&[command, UNIT])?;
                }
            }
            Ok::<(), String>(())
        })();
        let mut result = status()?;
        if let Err(error) = operation {
            result.error = Some(format!("Could not apply recording settings: {error}"));
        }
        Ok(result)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::Action;

    #[test]
    fn manual_controls_preserve_login_preference_and_disable_leaves_recorder_running() {
        assert_eq!(Action::Status.commands(), &[] as &[&str]);
        assert_eq!(Action::Start.commands(), ["start"]);
        assert_eq!(Action::Stop.commands(), ["stop"]);
        assert_eq!(Action::Enable.commands(), ["enable", "start"]);
        assert_eq!(Action::Disable.commands(), ["disable"]);
    }
}
