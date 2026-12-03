use std::{
    io,
    time::{SystemTime, UNIX_EPOCH},
};

use serde::Serialize;
use traffic_monitor::linux_owner::{self, Service};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Inspection {
    inspected_at: u64,
    #[serde(flatten)]
    result: ResultKind,
}

#[derive(Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
enum ResultKind {
    Visible {
        protocol: &'static str,
        family: &'static str,
        remote: String,
        connections: Vec<Connection>,
        restricted: bool,
    },
    Restricted,
    Unsupported,
    Unavailable,
}

#[derive(Serialize)]
struct Connection {
    local: String,
    owners: Vec<Owner>,
}

#[derive(Serialize)]
struct Owner {
    pid: u32,
    name: String,
    service: Option<Unit>,
}

#[derive(Serialize)]
struct Unit {
    name: String,
    scope: &'static str,
}

impl From<Service> for Unit {
    fn from(service: Service) -> Self {
        Self {
            name: service.name,
            scope: if service.user { "user" } else { "system" },
        }
    }
}

#[tauri::command]
pub async fn inspect_owner(endpoint: String) -> Result<Inspection, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let result = match linux_owner::inspect(&endpoint) {
            Ok(inspection) => ResultKind::Visible {
                protocol: inspection.protocol,
                family: if inspection.remote.is_ipv4() {
                    "IPv4"
                } else {
                    "IPv6"
                },
                remote: inspection.remote.to_string(),
                connections: inspection
                    .connections
                    .into_iter()
                    .map(|connection| Connection {
                        local: connection.local.to_string(),
                        owners: connection
                            .owners
                            .into_iter()
                            .map(|owner| Owner {
                                pid: owner.pid,
                                name: owner.name,
                                service: owner.service.map(Unit::from),
                            })
                            .collect(),
                    })
                    .collect(),
                restricted: inspection.restricted,
            },
            Err(error) => match error.kind() {
                io::ErrorKind::PermissionDenied => ResultKind::Restricted,
                io::ErrorKind::Unsupported => ResultKind::Unsupported,
                _ => ResultKind::Unavailable,
            },
        };
        let inspected_at = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |duration| duration.as_secs());
        Inspection {
            inspected_at,
            result,
        }
    })
    .await
    .map_err(|_| "Owner inspection could not finish.".to_owned())
}
