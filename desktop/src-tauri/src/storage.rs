use serde::Serialize;
use std::path::PathBuf;
use traffic_monitor::history;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Storage {
    bytes: Option<u64>,
    days: Option<u32>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Expiry {
    before: i64,
    app_rows: u64,
    interface_rows: u64,
}

async fn with_history<T: Send + 'static>(
    action: impl FnOnce(PathBuf) -> history::Result<T> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(move || {
        history::default_path()
            .map_err(Into::into)
            .and_then(action)
            .map_err(|error| error.to_string())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn history_storage() -> Result<Storage, String> {
    with_history(|path| {
        let stats = history::storage(&path)?;
        Ok(Storage {
            bytes: stats.bytes,
            days: stats.days,
        })
    })
    .await
}

#[tauri::command]
pub async fn preview_history_retention(days: u32) -> Result<Expiry, String> {
    with_history(move |path| {
        let expiry = history::preview_retention(&path, days)?;
        Ok(Expiry {
            before: expiry.before,
            app_rows: expiry.app_rows,
            interface_rows: expiry.interface_rows,
        })
    })
    .await
}

#[tauri::command]
pub async fn save_history_retention(
    expected: Option<u32>,
    days: Option<u32>,
) -> Result<(), String> {
    with_history(move |path| history::set_retention(&path, expected, days)).await
}
