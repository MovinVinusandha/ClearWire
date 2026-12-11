use std::{
    io, thread,
    time::{Duration, Instant},
};

#[cfg(target_os = "linux")]
use std::sync::atomic::{AtomicBool, Ordering};
use traffic_monitor::interfaces::snapshot;
#[cfg(target_os = "linux")]
use traffic_monitor::{history, linux_apps};

const USAGE: &str = "usage: traffic-monitor [--apps]
       traffic-monitor record [--flow-events] [--db PATH]
       traffic-monitor history --from UNIX_SECONDS --to UNIX_SECONDS [--interface NAME] [--db PATH]";

fn main() -> std::process::ExitCode {
    if let Err(error) = run() {
        eprintln!("traffic-monitor: {error}");
        #[cfg(target_os = "linux")]
        if error.is::<history::RecorderBusy>() {
            // EX_TEMPFAIL tells the user service to leave the current owner alone.
            return std::process::ExitCode::from(75);
        }
        return std::process::ExitCode::FAILURE;
    }
    std::process::ExitCode::SUCCESS
}

fn run() -> Result<(), Box<dyn std::error::Error>> {
    let mut args = std::env::args_os().skip(1);
    match args.next() {
        None => Ok(interfaces()?),
        Some(arg) if arg == "--apps" && args.next().is_none() => {
            #[cfg(target_os = "linux")]
            return Ok(linux_apps::run()?);
            #[cfg(not(target_os = "linux"))]
            return Err(io::Error::other("--apps requires Linux").into());
        }
        Some(arg) if (arg == "--help" || arg == "-h") && args.next().is_none() => {
            println!("{USAGE}");
            Ok(())
        }
        #[cfg(target_os = "linux")]
        Some(arg) if arg == "record" || arg == "history" => history_command(arg == "record", args),
        _ => Err(io::Error::new(io::ErrorKind::InvalidInput, USAGE).into()),
    }
}

#[cfg(target_os = "linux")]
fn history_command(
    record: bool,
    mut args: impl Iterator<Item = std::ffi::OsString>,
) -> history::Result<()> {
    use history::{default_path, write_history};
    use std::path::PathBuf;

    let invalid = || io::Error::new(io::ErrorKind::InvalidInput, USAGE);
    let mut database = None;
    let mut from = None;
    let mut to = None;
    let mut interface = None;
    let mut flow_events = false;
    while let Some(flag) = args.next() {
        if flag == "--flow-events" && record && !flow_events {
            flow_events = true;
            continue;
        }
        let value = args
            .next()
            .filter(|arg| !arg.is_empty())
            .ok_or_else(invalid)?;
        let text = || value.to_str().ok_or_else(invalid);
        match flag.to_str() {
            Some("--db") if database.is_none() => database = Some(PathBuf::from(value)),
            Some("--from") if !record && from.is_none() => {
                from = Some(text()?.parse::<i64>().map_err(|_| invalid())?);
            }
            Some("--to") if !record && to.is_none() => {
                to = Some(text()?.parse::<i64>().map_err(|_| invalid())?);
            }
            Some("--interface") if !record && interface.is_none() => {
                interface = Some(text()?.to_owned());
            }
            _ => return Err(invalid().into()),
        }
    }
    let use_default = database.is_none();
    let path = match database {
        Some(path) => path,
        None => default_path()?,
    };
    let path = std::path::absolute(path)?;
    if record {
        return record_usage(&path, use_default, flow_events);
    }
    match (from, to) {
        (Some(from), Some(to)) if from >= 0 && from < to => {
            write_history(&path, from, to, interface.as_deref(), io::stdout().lock())
        }
        _ => Err(invalid().into()),
    }
}

#[cfg(target_os = "linux")]
fn record_usage(
    path: &std::path::Path,
    use_default: bool,
    flow_events: bool,
) -> history::Result<()> {
    static STOP: AtomicBool = AtomicBool::new(false);

    extern "C" fn request_stop(_: libc::c_int) {
        STOP.store(true, Ordering::Relaxed);
    }

    // The handler only sets a lock-free flag. The recorder drops its database
    // and writer lock on the main thread after the current sample completes.
    unsafe {
        let mut action: libc::sigaction = std::mem::zeroed();
        action.sa_sigaction = request_stop as *const () as libc::sighandler_t;
        action.sa_flags = libc::SA_RESTART;
        libc::sigemptyset(&mut action.sa_mask);
        for signal in [libc::SIGINT, libc::SIGTERM] {
            if libc::sigaction(signal, &action, std::ptr::null_mut()) == -1 {
                return Err(io::Error::last_os_error().into());
            }
        }
    }

    if use_default {
        history::create_default_directory(path)?;
    }
    // Resolve any legacy named preference before a one-time history upgrade.
    let _ = traffic_monitor::scope::read();
    let recorder = history::Recorder::open(path)?;
    eprintln!("Recording usage to {}", path.display());
    let wait = |delay| {
        if !STOP.load(Ordering::Relaxed) {
            thread::sleep(delay);
        }
        !STOP.load(Ordering::Relaxed)
    };
    if flow_events {
        linux_apps::record_with_flow_pipe(recorder, wait)?;
    } else {
        linux_apps::record(recorder, wait)?;
    }
    eprintln!("Recording stopped");
    Ok(())
}

fn interfaces() -> io::Result<()> {
    let mut previous = snapshot()?;
    let mut start = Instant::now();
    println!("Interface   Receive KiB/s   Send KiB/s   Received MiB   Sent MiB");
    loop {
        thread::sleep(Duration::from_secs(1));
        let current = snapshot()?;
        let now = Instant::now();
        let divisor = (now - start).as_secs_f64() * 1024.0;
        for (name, &(rx, tx)) in &current {
            if let Some(&(old_rx, old_tx)) = previous.get(name) {
                if rx >= old_rx && tx >= old_tx {
                    println!(
                        "{name:<12} {:>12.1} {:>12.1} {:>14.2} {:>10.2}",
                        (rx - old_rx) as f64 / divisor,
                        (tx - old_tx) as f64 / divisor,
                        rx as f64 / 1048576.0,
                        tx as f64 / 1048576.0
                    );
                }
            }
        }
        previous = current;
        start = now;
    }
}
