use serde::Serialize;
use std::process::Command;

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
    let output = systemctl(&["show", UNIT, "--property=FragmentPath", "--value"])?;
    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).trim().to_string());
    }
    let path = String::from_utf8_lossy(&output.stdout);
    let available = matches!(
        path.trim(),
        "/usr/lib/systemd/user/traffic-monitor.service"
            | "/lib/systemd/user/traffic-monitor.service"
    );
    let enabled = systemctl(&["is-enabled", UNIT])?;
    let active = systemctl(&["is-active", UNIT])?;
    let failed = String::from_utf8_lossy(&active.stdout).trim() == "failed";
    Ok(Startup {
        available,
        enabled: String::from_utf8_lossy(&enabled.stdout).trim() == "enabled",
        active: String::from_utf8_lossy(&active.stdout).trim() == "active",
        error: if !available {
            Some({
                "Install the packaged recorder service to use login startup. A custom user unit must be managed separately.".into()
            })
        } else if failed {
            Some("Recorder service failed. Check journalctl --user -u traffic-monitor.service for details.".into())
        } else {
            None
        },
    })
}

#[tauri::command]
pub async fn recording_startup(value: Option<bool>) -> Result<Startup, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let current = status()?;
        let Some(enabled) = value else {
            return Ok(current);
        };
        if !current.available {
            return Err(current.error.unwrap());
        }
        apply(&["daemon-reload"])?;
        apply(&[if enabled { "enable" } else { "disable" }, UNIT])?;
        // Disabling login startup deliberately leaves the current recorder running.
        let start_error = if enabled {
            apply(&["start", UNIT]).err()
        } else {
            None
        };
        let mut result = status()?;
        if let Some(error) = start_error {
            result.error = Some(format!(
                "Login startup is enabled, but recording could not start: {error}"
            ));
        }
        Ok(result)
    })
    .await
    .map_err(|error| error.to_string())?
}
