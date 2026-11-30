use std::{
    collections::BTreeMap,
    fs, io, thread,
    time::{Duration, Instant},
};

#[cfg(target_os = "linux")]
mod history;
#[cfg(target_os = "linux")]
mod linux_apps;

const USAGE: &str = "usage: traffic-monitor [--apps]
       traffic-monitor record [--db PATH]
       traffic-monitor history --from UNIX_SECONDS --to UNIX_SECONDS [--interface NAME] [--db PATH]";

fn counters(input: &str) -> io::Result<BTreeMap<String, (u64, u64)>> {
    input
        .lines()
        .skip(2)
        .map(|line| {
            let invalid = || {
                io::Error::new(
                    io::ErrorKind::InvalidData,
                    "invalid Linux interface counters",
                )
            };
            let (name, values) = line.rsplit_once(':').ok_or_else(invalid)?;
            let mut fields = values.split_whitespace();
            let rx = fields
                .next()
                .and_then(|v| v.parse().ok())
                .ok_or_else(invalid)?;
            let tx = fields
                .nth(7)
                .and_then(|v| v.parse().ok())
                .ok_or_else(invalid)?;
            Ok((name.trim().to_owned(), (rx, tx)))
        })
        .collect()
}

fn snapshot() -> io::Result<BTreeMap<String, (u64, u64)>> {
    counters(&fs::read_to_string("/proc/net/dev")?)
}

fn main() -> std::process::ExitCode {
    if let Err(error) = run() {
        eprintln!("traffic-monitor: {error}");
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
        Some(arg) if arg == "record" || arg == "history" => history::run(arg == "record", args),
        _ => Err(io::Error::new(io::ErrorKind::InvalidInput, USAGE).into()),
    }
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

#[test]
fn reads_receive_and_transmit_byte_columns() {
    let sample = "header\nheader\n eth0: 1024 2 0 0 0 0 0 0 4096 3 0 0 0 0 0 0";
    assert_eq!(counters(sample).unwrap()["eth0"], (1024, 4096));
}
