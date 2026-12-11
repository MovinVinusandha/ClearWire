use serde::{Deserialize, Serialize};
use traffic_monitor::{history, interfaces, scope};

#[derive(Deserialize, Serialize)]
pub struct Preference {
    main: bool,
    names: Vec<String>,
}
#[derive(Serialize)]
pub struct Device {
    name: String,
    label: String,
    status: String,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    preference: Preference,
    devices: Vec<Device>,
    resolved: Vec<String>,
    source: String,
    recording: bool,
    applied: Vec<String>,
    error: Option<String>,
    coverage: String,
}
#[tauri::command]
pub fn network_settings(value: Option<Preference>) -> Result<Status, String> {
    settings(value).map_err(|error| error.to_string())
}

fn settings(value: Option<Preference>) -> history::Result<Status> {
    if let Some(value) = value {
        scope::save(&scope::Scope {
            main: value.main,
            names: value.names,
        })?;
    }
    let (preference, preference_error) = match scope::read() {
        Ok(preference) => (preference, None),
        Err(error) => (
            scope::Scope {
                main: false,
                names: Vec::new(),
            },
            Some(error.to_string()),
        ),
    };
    let resolved = preference.resolved();
    let present = interfaces::snapshot()?;
    let mut names: Vec<_> = present
        .keys()
        .cloned()
        .chain(preference.names.iter().cloned())
        .collect();
    names.sort();
    names.dedup();
    let devices = names
        .into_iter()
        .map(|name| {
            let label = match interfaces::link_class(&name) {
                Some("/wifi") => format!("Wi-Fi · {name}"),
                Some("/ethernet") => format!("Ethernet · {name}"),
                _ => name.clone(),
            };
            let status = if !present.contains_key(&name) {
                "Unavailable".into()
            } else {
                std::fs::read_to_string(
                    std::path::Path::new("/sys/class/net")
                        .join(&name)
                        .join("operstate"),
                )
                .unwrap_or_else(|_| "present".into())
                .trim()
                .to_owned()
            };
            Device {
                name,
                label,
                status,
            }
        })
        .collect();
    let path = history::default_path()?;
    let recording = history::Recorder::is_locked(&path)?;
    let mut applied = Vec::new();
    let mut error = preference_error;
    if recording {
        match history::scope_state(&path) {
                Ok(Some(state)) => { applied = state.applied; error = error.or(state.error).or_else(|| (state.requested != preference.text()).then(|| "Waiting for recorder to apply the requested interfaces.".into())); }
                _ => error = Some("Recorder has not acknowledged interface-scoped monitoring. Restart the updated recorder.".into()),
            }
    }
    let enhanced = history::flow_coverage(&path)
        .ok()
        .flatten()
        .unwrap_or(false);
    Ok(Status { preference: Preference { main: preference.main, names: preference.names.clone() }, devices, resolved, source: preference.source(), recording, applied,error,
            coverage: if enhanced { "Observed TCP and UDP payloads at cgroup packet hooks" } else { "Adapter totals only. Start the enhanced collector for per-interface applications; sampled TCP cannot identify the packet interface." }.into() })
}
