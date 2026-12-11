use crate::linux_process::Process;
use std::{
    collections::{BTreeMap, HashMap},
    ffi::CString,
    fs, io,
    net::{Ipv4Addr, Ipv6Addr, SocketAddr, SocketAddrV6},
    os::fd::{AsRawFd, FromRawFd, OwnedFd},
    path::Path,
    thread,
    time::{Duration, Instant},
};

use crate::{
    history::{AppDelta, Bytes, Recorder, Result, Transport},
    linux_flows::{Batch, FlowEvents, CHECK_INTERVAL},
};

// Linux UAPI: linux/{netlink,sock_diag,inet_diag,tcp}.h and net/tcp_states.h.
const SOCK_DIAG_BY_FAMILY: u16 = 20;
const INET_DIAG_INFO: u16 = 2;
const NLM_F_DUMP_INTR: u16 = 0x10;
// ESTABLISHED and all connected teardown states except TIME_WAIT.
const TCP_STATES: u32 = (1 << 1) | (1 << 4) | (1 << 5) | (1 << 8) | (1 << 9) | (1 << 11);
const NLMSG_HEADER_LEN: usize = 16;
const INET_DIAG_MSG_LEN: usize = 72;
const BYTES_RECEIVED_OFFSET: usize = 128;
const BYTES_SENT_OFFSET: usize = 200;

pub(crate) struct Socket {
    pub inode: u32,
    pub local: SocketAddr,
    pub remote: SocketAddr,
    received: Option<u64>,
    sent: Option<u64>,
}

struct Owner {
    pid: u32,
    name: String,
    executable: Option<String>,
}

fn invalid_reply() -> io::Error {
    io::Error::new(
        io::ErrorKind::InvalidData,
        "invalid Linux socket diagnostic reply",
    )
}

// Netlink headers and attributes both carry an unpadded length and align to four bytes.
fn split_record(input: &mut &[u8], length: usize, header: usize) -> io::Result<()> {
    if length < header || length > input.len() {
        return Err(invalid_reply());
    }
    *input = &input[length.next_multiple_of(4).min(input.len())..];
    Ok(())
}

fn read_socket(message: &[u8]) -> io::Result<(u64, Socket)> {
    let (base, mut attrs) = message
        .split_at_checked(INET_DIAG_MSG_LEN)
        .ok_or_else(invalid_reply)?;
    let endpoint = |port: usize, addr: usize| {
        let port = u16::from_be_bytes(base[port..port + 2].try_into().unwrap());
        match i32::from(base[0]) {
            libc::AF_INET => {
                let address: [u8; 4] = base[addr..addr + 4].try_into().unwrap();
                Ok(SocketAddr::from((Ipv4Addr::from(address), port)))
            }
            libc::AF_INET6 => {
                let address: [u8; 16] = base[addr..addr + 16].try_into().unwrap();
                let ip = Ipv6Addr::from(address);
                let scope = if ip.is_unicast_link_local() {
                    u32::from_ne_bytes(base[40..44].try_into().unwrap())
                } else {
                    0
                };
                Ok(SocketAddrV6::new(ip, port, 0, scope).into())
            }
            _ => Err(invalid_reply()),
        }
    };
    let cookie_low = u32::from_ne_bytes(base[44..48].try_into().unwrap());
    let cookie_high = u32::from_ne_bytes(base[48..52].try_into().unwrap());
    let cookie = (u64::from(cookie_high) << 32) | u64::from(cookie_low);
    let mut socket = Socket {
        inode: u32::from_ne_bytes(base[68..72].try_into().unwrap()),
        local: endpoint(4, 8)?,
        remote: endpoint(6, 24)?,
        received: None,
        sent: None,
    };
    while !attrs.is_empty() {
        let record = attrs;
        let header = record.first_chunk::<4>().ok_or_else(invalid_reply)?;
        let length = u16::from_ne_bytes([header[0], header[1]]) as usize;
        split_record(&mut attrs, length, 4)?;
        if u16::from_ne_bytes([header[2], header[3]]) == INET_DIAG_INFO {
            let info = &record[4..length];
            let counter = |offset| {
                let bytes = info.get(offset..)?.first_chunk::<8>()?;
                Some(u64::from_ne_bytes(*bytes))
            };
            socket.received = counter(BYTES_RECEIVED_OFFSET);
            socket.sent = counter(BYTES_SENT_OFFSET);
        }
    }
    Ok((cookie, socket))
}

pub(crate) fn dump(
    family: u8,
    transport: Transport,
    sockets: &mut BTreeMap<u64, Socket>,
) -> io::Result<()> {
    // Use one request per descriptor so replies cannot overlap between samples.
    // SAFETY: socket takes scalar arguments. A successful call returns a fresh fd.
    let fd = unsafe {
        libc::socket(
            libc::AF_NETLINK,
            libc::SOCK_RAW | libc::SOCK_CLOEXEC,
            libc::NETLINK_SOCK_DIAG,
        )
    };
    if fd < 0 {
        return Err(io::Error::last_os_error());
    }
    // SAFETY: the fresh descriptor is owned by this function.
    let fd = unsafe { OwnedFd::from_raw_fd(fd) };
    // SAFETY: sockaddr_nl contains only integer fields. Port and group zero address the kernel.
    let mut kernel: libc::sockaddr_nl = unsafe { std::mem::zeroed() };
    kernel.nl_family = libc::AF_NETLINK as _;
    let mut request = [0_u8; NLMSG_HEADER_LEN + 56];
    let length = request.len() as u32;
    request[..4].copy_from_slice(&length.to_ne_bytes());
    request[4..6].copy_from_slice(&SOCK_DIAG_BY_FAMILY.to_ne_bytes());
    let flags = (libc::NLM_F_REQUEST | libc::NLM_F_DUMP) as u16;
    request[6..8].copy_from_slice(&flags.to_ne_bytes());
    request[16] = family;
    let states = match transport {
        Transport::Tcp => {
            request[17] = libc::IPPROTO_TCP as u8;
            request[18] = 1 << (INET_DIAG_INFO - 1);
            TCP_STATES
        }
        Transport::Udp => {
            request[17] = libc::IPPROTO_UDP as u8;
            u32::MAX
        }
    };
    request[20..24].copy_from_slice(&states.to_ne_bytes());
    // SAFETY: the pointers and lengths refer to initialized buffers valid through the call.
    let sent = unsafe {
        libc::sendto(
            fd.as_raw_fd(),
            request.as_ptr().cast(),
            request.len(),
            0,
            (&kernel as *const libc::sockaddr_nl).cast(),
            size_of::<libc::sockaddr_nl>() as _,
        )
    };
    if sent < 0 {
        return Err(io::Error::last_os_error());
    }
    if sent as usize != request.len() {
        return Err(io::Error::new(
            io::ErrorKind::WriteZero,
            "short socket diagnostic request",
        ));
    }

    let mut buffer = [0_u8; 64 * 1024];
    loop {
        let mut sender = kernel;
        let mut sender_len = size_of::<libc::sockaddr_nl>() as libc::socklen_t;
        // SAFETY: buffer and sender have the stated writable capacities.
        let length = unsafe {
            libc::recvfrom(
                fd.as_raw_fd(),
                buffer.as_mut_ptr().cast(),
                buffer.len(),
                libc::MSG_TRUNC,
                (&mut sender as *mut libc::sockaddr_nl).cast(),
                &mut sender_len,
            )
        };
        if length < 0 {
            return Err(io::Error::last_os_error());
        }
        if sender.nl_pid != 0 {
            continue;
        }
        if length == 0 || length as usize > buffer.len() {
            return Err(invalid_reply());
        }
        let mut messages = &buffer[..length as usize];
        while !messages.is_empty() {
            let record = messages;
            let header = record
                .first_chunk::<NLMSG_HEADER_LEN>()
                .ok_or_else(invalid_reply)?;
            let length = u32::from_ne_bytes(header[..4].try_into().unwrap()) as usize;
            split_record(&mut messages, length, NLMSG_HEADER_LEN)?;
            let flags = u16::from_ne_bytes(header[6..8].try_into().unwrap());
            if flags & NLM_F_DUMP_INTR != 0 {
                return Err(io::Error::new(
                    io::ErrorKind::Interrupted,
                    "socket table changed during dump",
                ));
            }
            let payload = &record[NLMSG_HEADER_LEN..length];
            match u16::from_ne_bytes(header[4..6].try_into().unwrap()) {
                SOCK_DIAG_BY_FAMILY => {
                    let (cookie, socket) = read_socket(payload)?;
                    sockets.insert(cookie, socket);
                }
                kind if kind == libc::NLMSG_DONE as u16 || kind == libc::NLMSG_ERROR as u16 => {
                    let status = match payload.first_chunk::<4>() {
                        Some(bytes) => i32::from_ne_bytes(*bytes),
                        None if kind == libc::NLMSG_DONE as u16 && payload.is_empty() => 0,
                        None => return Err(invalid_reply()),
                    };
                    return match status {
                        0 => Ok(()),
                        -4095..=-1 => Err(io::Error::from_raw_os_error(-status)),
                        _ => Err(invalid_reply()),
                    };
                }
                _ => return Err(invalid_reply()),
            }
        }
    }
}

fn find_owners(proc: &Path, owners: &mut HashMap<u32, Option<Owner>>) -> io::Result<()> {
    for entry in fs::read_dir(proc)?.flatten() {
        let Some(pid) = entry
            .file_name()
            .to_str()
            .and_then(|name| name.parse::<u32>().ok())
        else {
            continue;
        };
        let Ok(process) = Process::open(&entry.path()) else {
            continue;
        };
        let Ok(descriptors) = fs::read_dir(process.path().join("fd")) else {
            continue;
        };
        let mut identity = None;
        for fd in descriptors.flatten() {
            let Ok(Some(inode)) = Process::socket_inode(&fd.path()) else {
                continue;
            };
            let Some(owner) = owners.get_mut(&inode) else {
                continue;
            };
            if owner.as_ref().is_some_and(|owner| owner.pid <= pid) {
                continue;
            }
            if identity.is_none() {
                let before = process.executable();
                let Ok(name) = process.name() else {
                    break;
                };
                let executable = before.filter(|path| process.executable().as_ref() == Some(path));
                identity = Some((name, executable));
            }
            *owner = identity.as_ref().map(|(name, executable)| Owner {
                pid,
                name: name.clone(),
                executable: executable.clone(),
            });
        }
    }
    Ok(())
}

fn bytes(value: Option<u64>) -> String {
    value.map_or_else(|| "unavailable".to_owned(), |bytes| bytes.to_string())
}

fn snapshot() -> io::Result<BTreeMap<u64, Socket>> {
    let mut sockets = BTreeMap::new();
    for (family, label) in [(libc::AF_INET, "IPv4"), (libc::AF_INET6, "IPv6")] {
        dump(family as u8, Transport::Tcp, &mut sockets).map_err(|error| {
            io::Error::new(
                error.kind(),
                format!("{label} TCP counters unavailable via Linux NETLINK_SOCK_DIAG: {error}"),
            )
        })?;
    }
    Ok(sockets)
}

pub fn run() -> io::Result<()> {
    let started = Instant::now();
    loop {
        let sample = Instant::now();
        let sockets = match snapshot() {
            Ok(sockets) => sockets,
            Err(error) if error.kind() == io::ErrorKind::Interrupted => {
                eprintln!("Skipping interrupted TCP socket sample: {error}");
                thread::sleep(Duration::from_secs(1).saturating_sub(sample.elapsed()));
                continue;
            }
            Err(error) => return Err(error),
        };
        let owners = sample_owners(&sockets);
        println!(
            "\nTCP sockets at {:.1}s (socket-lifetime bytes)",
            (sample - started).as_secs_f64()
        );
        println!(
            "{:<38} {:<38} {:>12} {:>12}  Application (PID)",
            "Local", "Remote", "Received B", "Sent B"
        );
        for socket in sockets.values() {
            let owner = owners
                .get(&socket.inode)
                .and_then(Option::as_ref)
                .map_or_else(
                    || "Unattributed".to_owned(),
                    |owner| format!("{} ({})", owner.name, owner.pid),
                );
            println!(
                "{:<38} {:<38} {:>12} {:>12}  {owner}",
                socket.local,
                socket.remote,
                bytes(socket.received),
                bytes(socket.sent)
            );
        }
        thread::sleep(Duration::from_secs(1).saturating_sub(sample.elapsed()));
    }
}

fn sample_owners(sockets: &BTreeMap<u64, Socket>) -> HashMap<u32, Option<Owner>> {
    let mut owners: HashMap<_, _> = sockets
        .values()
        .filter(|s| s.inode != 0)
        .map(|s| (s.inode, None))
        .collect();
    if !owners.is_empty() {
        if let Err(error) = find_owners(Path::new("/proc"), &mut owners) {
            eprintln!("TCP socket ownership unavailable via /proc: {error}");
        }
    }
    owners
}

fn app_deltas<'a>(
    previous: &'a BTreeMap<u64, Socket>,
    current: &'a BTreeMap<u64, Socket>,
    owners: &'a HashMap<u32, Option<Owner>>,
) -> impl Iterator<Item = AppDelta<'a>> {
    current.iter().filter_map(|(cookie, socket)| {
        // INET_DIAG_NOCOOKIE means the kernel did not supply a usable identity.
        if *cookie == u64::MAX {
            return None;
        }
        let old = previous.get(cookie)?;
        let bytes = Bytes::delta((old.received, old.sent), (socket.received, socket.sent))?;
        let owner = owners.get(&socket.inode).and_then(Option::as_ref);
        Some(AppDelta {
            app: owner.map(|owner| owner.name.as_str()),
            executable: owner.and_then(|owner| owner.executable.as_deref()),
            remote: socket.remote,
            transport: Transport::Tcp,
            bytes,
        })
    })
}

type Interfaces = BTreeMap<String, (u32, u64, u64)>;

fn interface_snapshot() -> io::Result<Interfaces> {
    Ok(crate::interfaces::snapshot()?
        .into_iter()
        .filter_map(|(name, (rx, tx))| {
            let c_name = CString::new(name.as_bytes()).ok()?;
            // SAFETY: c_name is a valid, NUL-terminated string for the duration of the call.
            let index = unsafe { libc::if_nametoindex(c_name.as_ptr()) };
            (index != 0).then_some((name, (index, rx, tx)))
        })
        .collect())
}

fn interface_deltas<'a>(
    previous: &'a Interfaces,
    current: &'a Interfaces,
) -> impl Iterator<Item = (&'a str, Bytes)> {
    current.iter().filter_map(|(name, &(index, rx, tx))| {
        let &(old_index, old_rx, old_tx) = previous.get(name)?;
        if index != old_index {
            return None;
        }
        let bytes = Bytes {
            received: rx.checked_sub(old_rx),
            sent: tx.checked_sub(old_tx),
        };
        if bytes.received.is_none() && bytes.sent.is_none() {
            return None;
        }
        Some((name.as_str(), bytes))
    })
}

/// Sample until the caller declines to wait for the next sample.
pub fn record(recorder: Recorder, wait: impl FnMut(Duration) -> bool) -> Result<()> {
    record_samples(recorder, None, wait)
}

pub fn record_with_flow_pipe(recorder: Recorder, wait: impl FnMut(Duration) -> bool) -> Result<()> {
    let events = match FlowEvents::from_stdin() {
        Ok(events) => Some(events),
        Err(error) => {
            eprintln!("Flow collector unavailable, using TCP polling: {error}");
            None
        }
    };
    record_samples(recorder, events, wait)
}

fn drain_flows(
    events: &mut Option<FlowEvents>,
    batch: &mut Batch,
    recorder: &Recorder,
) -> Result<()> {
    if let Some(source) = events {
        if let Err(error) = source.drain(batch) {
            *events = None;
            recorder.set_coverage(false)?;
            eprintln!("Flow collector stopped, using TCP polling: {error}");
        }
    }
    Ok(())
}

fn record_samples(
    mut recorder: Recorder,
    mut events: Option<FlowEvents>,
    mut wait: impl FnMut(Duration) -> bool,
) -> Result<()> {
    recorder.set_coverage(events.is_some())?;
    let mut batch = Batch::default();
    let mut stopping = false;
    let mut first_sample = true;
    let mut previous_sockets = BTreeMap::new();
    let mut previous_interfaces = BTreeMap::new();
    let mut previous_interface_sample = None;
    let mut retry_expiry_at = Instant::now();
    loop {
        let started = Instant::now();
        drain_flows(&mut events, &mut batch, &recorder)?;
        let sockets = if events.is_some() || stopping {
            BTreeMap::new()
        } else {
            match snapshot() {
                Ok(sockets) => sockets,
                Err(error) if error.kind() == io::ErrorKind::Interrupted => {
                    eprintln!("Skipping interrupted TCP socket sample: {error}");
                    BTreeMap::new()
                }
                Err(error) => return Err(error.into()),
            }
        };
        let interfaces = interface_snapshot()?;
        let interface_sample = Instant::now();
        let elapsed = previous_interface_sample
            .replace(interface_sample)
            .map(|previous| interface_sample.duration_since(previous));
        let timestamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)?
            .as_secs()
            .try_into()?;
        let owners = sample_owners(&sockets);
        let main = crate::interfaces::main_interface();
        let main_sample = interface_deltas(&previous_interfaces, &interfaces)
            .find(|(name, _)| Some(*name) == main.as_deref())
            .map(|(_, bytes)| (crate::history::MAIN_INTERFACE, bytes));
        recorder.write_sample(
            timestamp,
            elapsed,
            app_deltas(&previous_sockets, &sockets, &owners).chain(batch.deltas()),
            interface_deltas(&previous_interfaces, &interfaces).chain(main_sample),
        )?;
        batch = Batch::default();
        if stopping {
            return Ok(());
        }
        if first_sample {
            let coverage = if events.is_some() {
                "TCP and UDP flow events"
            } else {
                "TCP polling"
            };
            eprintln!("Recording coverage: {coverage}");
            first_sample = false;
        }
        if started >= retry_expiry_at {
            if let Err(error) = recorder.prune(timestamp) {
                eprintln!("Could not expire history. Will retry: {error}");
                retry_expiry_at = started + Duration::from_secs(5);
            }
        }
        previous_sockets = sockets;
        previous_interfaces = interfaces;
        loop {
            let remaining = Duration::from_secs(1).saturating_sub(started.elapsed());
            let delay = if events.is_some() {
                remaining.min(CHECK_INTERVAL)
            } else {
                remaining
            };
            if !wait(delay) {
                if events.is_none() && batch.is_empty() {
                    return Ok(());
                }
                stopping = true;
                break;
            }
            drain_flows(&mut events, &mut batch, &recorder)?;
            if started.elapsed() >= Duration::from_secs(1) {
                break;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{os::unix::fs::symlink, time::SystemTime};

    #[test]
    fn attributes_only_consecutive_socket_deltas_by_cookie() {
        let socket = |inode, received, sent| Socket {
            inode,
            local: "127.0.0.1:50000".parse().unwrap(),
            remote: "127.0.0.1:18080".parse().unwrap(),
            received,
            sent,
        };
        let before = BTreeMap::from([
            (1, socket(42, Some(4000), Some(80))),
            (2, socket(0, Some(40), Some(90))),
            (u64::MAX, socket(0, Some(1), Some(1))),
        ]);
        let after = BTreeMap::from([
            (1, socket(42, Some(4500), None)),
            (2, socket(0, Some(70), Some(3))),
            (3, socket(43, Some(8000), Some(200))),
            (u64::MAX, socket(0, Some(10), Some(10))),
        ]);
        let owners = HashMap::from([(
            42,
            Some(Owner {
                pid: 12,
                name: "curl".to_owned(),
                executable: None,
            }),
        )]);
        assert_eq!(app_deltas(&BTreeMap::new(), &before, &owners).count(), 0);
        let deltas: Vec<_> = app_deltas(&before, &after, &owners).collect();
        assert_eq!(deltas.len(), 2);
        assert_eq!(deltas[0].app, Some("curl"));
        assert_eq!(deltas[0].remote, after[&1].remote);
        assert_eq!(
            Some(&deltas[0].bytes),
            Bytes::delta((Some(0), None), (Some(500), None)).as_ref()
        );
        assert_eq!(deltas[1].app, None);
        assert_eq!(
            Some(&deltas[1].bytes),
            Bytes::delta((Some(0), None), (Some(30), None)).as_ref()
        );

        let recovered = BTreeMap::from([(1, socket(42, Some(4500), Some(85)))]);
        assert_eq!(app_deltas(&after, &recovered, &owners).count(), 0);
        let reconnect = BTreeMap::from([(4, socket(43, Some(9000), Some(250)))]);
        assert_eq!(app_deltas(&recovered, &reconnect, &owners).count(), 0);
        assert_eq!(app_deltas(&BTreeMap::new(), &recovered, &owners).count(), 0);
    }

    #[test]
    fn interfaces_baseline_on_arrival_and_keep_the_other_direction_on_reset() {
        let before = Interfaces::from([
            ("lo".to_owned(), (1, 100, 200)),
            ("eth0".to_owned(), (2, 10, 20)),
        ]);
        let after = Interfaces::from([
            ("lo".to_owned(), (1, 10, 214)),
            ("eth0".to_owned(), (3, 500, 600)),
            ("wg0".to_owned(), (4, 900, 800)),
        ]);
        assert_eq!(interface_deltas(&Interfaces::new(), &before).count(), 0);
        assert_eq!(
            interface_deltas(&before, &after).collect::<Vec<_>>(),
            vec![(
                "lo",
                Bytes::delta((None, Some(0)), (None, Some(14))).unwrap()
            )]
        );
    }

    #[test]
    fn decodes_ipv6_and_distinguishes_missing_counters_from_zero() {
        let mut base = [0_u8; INET_DIAG_MSG_LEN];
        base[0] = libc::AF_INET6 as u8;
        base[4..6].copy_from_slice(&50000_u16.to_be_bytes());
        base[6..8].copy_from_slice(&8080_u16.to_be_bytes());
        base[8..24].copy_from_slice(&Ipv6Addr::LOCALHOST.octets());
        base[24..40].copy_from_slice(&"fe80::1".parse::<Ipv6Addr>().unwrap().octets());
        base[40..44].copy_from_slice(&3_u32.to_ne_bytes());
        base[44..48].copy_from_slice(&7_u32.to_ne_bytes());
        base[68..72].copy_from_slice(&42_u32.to_ne_bytes());
        let (_, socket) = read_socket(&base).unwrap();
        assert_eq!((socket.received, socket.sent), (None, None));

        let mut info = [0_u8; 208];
        info[200..208].copy_from_slice(&1234_u64.to_ne_bytes());
        let with_info = |info: &[u8]| {
            let mut message = base.to_vec();
            message.extend_from_slice(&((4 + info.len()) as u16).to_ne_bytes());
            message.extend_from_slice(&INET_DIAG_INFO.to_ne_bytes());
            message.extend_from_slice(info);
            read_socket(&message).unwrap()
        };
        let (_, older_socket) = with_info(&info[..136]);
        assert_eq!((older_socket.received, older_socket.sent), (Some(0), None));
        let (cookie, socket) = with_info(&info);
        assert_eq!(cookie, 7);
        assert_eq!(socket.inode, 42);
        assert_eq!(socket.local.to_string(), "[::1]:50000");
        assert_eq!(socket.remote.to_string(), "[fe80::1%3]:8080");
        assert_eq!((socket.received, socket.sent), (Some(0), Some(1234)));
        assert_eq!(bytes(socket.received), "0");
        assert_eq!(bytes(older_socket.sent), "unavailable");
    }

    #[test]
    fn resolves_shared_sockets_once_and_drops_disappeared_owners() -> io::Result<()> {
        let nonce = SystemTime::now()
            .duration_since(SystemTime::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let proc = std::env::temp_dir().join(format!(
            "traffic-monitor-proc-{}-{nonce}",
            std::process::id()
        ));
        fs::create_dir(&proc)?;
        let result: io::Result<_> = (|| {
            for (pid, name) in [(10, "gone"), (20, "curl"), (30, "other")] {
                let process = proc.join(pid.to_string());
                fs::create_dir_all(process.join("fd"))?;
                symlink("socket:[42]", process.join("fd/3"))?;
                if pid != 10 {
                    fs::write(process.join("comm"), format!("{name}\n"))?;
                }
            }
            let mut owners = HashMap::from([(42, None), (99, None)]);
            find_owners(&proc, &mut owners)?;
            for pid in [20, 30] {
                fs::remove_file(proc.join(format!("{pid}/fd/3")))?;
            }
            let mut next = HashMap::from([(42, None)]);
            find_owners(&proc, &mut next)?;
            Ok((owners, next))
        })();
        fs::remove_dir_all(proc)?;
        let (owners, next) = result?;
        let owner = owners[&42].as_ref().unwrap();
        assert_eq!((owner.pid, owner.name.as_str()), (20, "curl"));
        assert!(owners[&99].is_none());
        assert!(next[&42].is_none());
        Ok(())
    }
}
