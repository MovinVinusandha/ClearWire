use std::{
    path::Path,
    sync::{mpsc, Mutex},
    thread::{self, JoinHandle},
    time::Duration,
};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};
use traffic_monitor::{
    history::{self, Recorder},
    linux_apps,
};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Action {
    Status,
    Start,
    Stop,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
enum Owner {
    Idle,
    Desktop,
    External,
    Unknown,
}

#[derive(Serialize)]
pub struct Status {
    path: String,
    owner: Owner,
    flow_events: Option<bool>,
    error: Option<String>,
}

struct Worker {
    stop: mpsc::Sender<()>,
    thread: JoinHandle<Result<(), String>>,
}

impl Worker {
    fn start(
        record: impl FnOnce(&mut dyn FnMut(Duration) -> bool) -> Result<(), String> + Send + 'static,
    ) -> Result<Self, String> {
        let (stop, stopped) = mpsc::channel();
        let (ready, started) = mpsc::channel();
        let thread = thread::Builder::new()
            .name("traffic-recorder".into())
            .spawn(move || {
                let mut ready = Some(ready);
                record(&mut |delay| {
                    if let Some(ready) = ready.take() {
                        let _ = ready.send(());
                    }
                    matches!(
                        stopped.recv_timeout(delay),
                        Err(mpsc::RecvTimeoutError::Timeout)
                    )
                })
            })
            .map_err(|error| error.to_string())?;
        let worker = Self { stop, thread };
        // The first completed sample confirms both startup and a fresh baseline.
        if started.recv().is_err() {
            return Err(worker
                .finish()
                .err()
                .unwrap_or_else(|| "Recorder stopped during startup.".into()));
        }
        Ok(worker)
    }

    fn finish(self) -> Result<(), String> {
        drop(self.stop);
        self.thread
            .join()
            .map_err(|_| "Recorder thread stopped unexpectedly.".to_string())?
    }
}

#[derive(Default)]
pub struct Recording {
    worker: Option<Worker>,
    error: Option<String>,
    quitting: bool,
}

impl Recording {
    pub fn owns_worker(&mut self) -> bool {
        self.reap();
        self.worker.is_some()
    }
    pub fn handoff(&mut self) {
        self.stop();
    }
    pub fn restore_adapter_recording(&mut self, path: &Path) {
        self.start(path, |recorder, wait| {
            linux_apps::record(recorder, wait).map_err(|e| e.to_string())
        });
    }
    fn reap(&mut self) {
        if self
            .worker
            .as_ref()
            .is_some_and(|worker| worker.thread.is_finished())
        {
            let result = self.worker.take().unwrap().finish();
            self.error = Some(match result {
                Ok(()) => "Recording ended unexpectedly.".into(),
                Err(error) => format!("Recording ended: {error}"),
            });
        }
    }

    fn start(
        &mut self,
        path: &Path,
        record: impl FnOnce(Recorder, &mut dyn FnMut(Duration) -> bool) -> Result<(), String>
            + Send
            + 'static,
    ) {
        if self.quitting || self.worker.is_some() {
            return;
        }
        self.error = None;
        let recorder = history::create_default_directory(path)
            .map_err(Into::into)
            .and_then(|()| Recorder::open(path));
        match recorder {
            Ok(recorder) => match Worker::start(move |wait| record(recorder, wait)) {
                Ok(worker) => self.worker = Some(worker),
                Err(error) => self.error = Some(format!("Could not start recording: {error}")),
            },
            Err(error) if error.is::<history::RecorderBusy>() => {
                if matches!(Recorder::is_locked(path), Ok(false)) {
                    self.error = Some("Recorder database was busy. Try starting again.".into());
                }
            }
            Err(error) => self.error = Some(format!("Could not start recording: {error}")),
        }
    }

    fn stop(&mut self) {
        if let Some(worker) = self.worker.take() {
            self.error = worker
                .finish()
                .err()
                .map(|error| format!("Recording ended: {error}"));
        }
    }

    fn status(&mut self, path: &Path) -> Status {
        self.reap();
        let mut error = self.error.clone();
        let owner = if self.worker.is_some() {
            Owner::Desktop
        } else {
            match Recorder::is_locked(path) {
                Ok(true) => Owner::External,
                Ok(false) => Owner::Idle,
                Err(probe_error) => {
                    error.get_or_insert_with(|| {
                        format!("Could not check recorder status: {probe_error}")
                    });
                    Owner::Unknown
                }
            }
        };
        let flow_events = match owner {
            Owner::Desktop | Owner::External => history::flow_coverage(path).unwrap_or(None),
            _ => None,
        };
        Status {
            flow_events,
            path: path.display().to_string(),
            owner,
            error,
        }
    }

    pub fn shutdown(&mut self) {
        self.quitting = true;
        self.stop();
    }
}

#[tauri::command]
pub async fn recording(app: AppHandle, action: Action) -> Result<Status, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = history::default_path()
            .and_then(std::path::absolute)
            .map_err(|error| error.to_string())?;
        let state = app.state::<Mutex<Recording>>();
        let mut control = state.lock().map_err(|error| error.to_string())?;
        control.reap();
        match action {
            Action::Status => {}
            Action::Start => control.start(&path, |recorder, wait| {
                linux_apps::record(recorder, wait).map_err(|error| error.to_string())
            }),
            Action::Stop => control.stop(),
        }
        Ok(control.status(&path))
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        fs,
        path::PathBuf,
        sync::Barrier,
        time::{Instant, SystemTime, UNIX_EPOCH},
    };

    struct TestDirectory(PathBuf);

    impl TestDirectory {
        fn new() -> Self {
            let suffix = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos();
            let path = std::env::temp_dir()
                .join(format!("traffic-lifecycle-{}-{suffix}", std::process::id()));
            fs::create_dir(&path).unwrap();
            Self(path)
        }
    }

    impl Drop for TestDirectory {
        fn drop(&mut self) {
            fs::remove_dir_all(&self.0).unwrap();
        }
    }

    fn stay_running(
        _recorder: Recorder,
        wait: &mut dyn FnMut(Duration) -> bool,
    ) -> Result<(), String> {
        while wait(Duration::from_secs(60)) {}
        Ok(())
    }

    #[test]
    fn simultaneous_starts_stop_and_shutdown_share_one_desktop_worker() {
        let dir = TestDirectory::new();
        let path = dir.0.join("usage.sqlite3");
        let control = Mutex::new(Recording::default());
        let barrier = Barrier::new(2);
        thread::scope(|scope| {
            for _ in 0..2 {
                scope.spawn(|| {
                    barrier.wait();
                    let mut control = control.lock().unwrap();
                    control.start(&path, stay_running);
                    assert_eq!(control.status(&path).owner, Owner::Desktop);
                });
            }
        });
        let mut control = control.lock().unwrap();
        assert!(Recorder::is_locked(&path).unwrap());
        control.stop();
        control.stop();
        assert_eq!(control.status(&path).owner, Owner::Idle);

        control.start(&path, stay_running);
        control.shutdown();
        control.start(&path, stay_running);
        assert_eq!(control.status(&path).owner, Owner::Idle);
        assert!(Recorder::open(&path).is_ok());
    }

    #[test]
    fn shares_database_lock_with_cli_and_leaves_external_owner_running() {
        let dir = TestDirectory::new();
        let path = dir.0.join("usage.sqlite3");
        let mut control = Recording::default();
        assert_eq!(control.status(&path).owner, Owner::Idle);
        assert!(!path.exists());

        let barrier = Barrier::new(2);
        let cli = thread::scope(|scope| {
            let cli = scope.spawn(|| {
                barrier.wait();
                Recorder::open(&path).ok()
            });
            barrier.wait();
            control.start(&path, stay_running);
            cli.join().unwrap()
        });

        let status = control.status(&path);
        assert_eq!(status.error, None);
        if let Some(cli) = cli {
            assert_eq!(status.owner, Owner::External);
            control.stop();
            control.shutdown();
            assert_eq!(control.status(&path).owner, Owner::External);
            drop(cli);
        } else {
            assert_eq!(status.owner, Owner::Desktop);
            assert!(Recorder::open(&path).is_err());
            control.shutdown();
        }
        assert_eq!(control.status(&path).owner, Owner::Idle);
        assert!(history::browse(&path, None, history::Selection::All).is_ok());
    }

    #[test]
    fn recovers_after_startup_failure_and_after_worker_exits() {
        let dir = TestDirectory::new();
        let path = dir.0.join("usage.sqlite3");
        let mut control = Recording::default();
        control.start(&path, |_, _| Err("test startup failure".into()));
        let status = control.status(&path);
        assert_eq!(status.owner, Owner::Idle);
        assert_eq!(
            status.error.as_deref(),
            Some("Could not start recording: test startup failure")
        );

        control.start(&path, |_, wait| {
            wait(Duration::ZERO);
            Err("test sampling failure".into())
        });
        let deadline = Instant::now() + Duration::from_secs(5);
        while !control.worker.as_ref().unwrap().thread.is_finished() {
            assert!(Instant::now() < deadline);
            thread::yield_now();
        }
        let status = control.status(&path);
        assert_eq!(status.owner, Owner::Idle);
        assert_eq!(
            status.error.as_deref(),
            Some("Recording ended: test sampling failure")
        );

        control.start(&path, stay_running);
        assert_eq!(control.status(&path).owner, Owner::Desktop);
        assert_eq!(control.status(&path).error, None);
        control.shutdown();
    }
}
