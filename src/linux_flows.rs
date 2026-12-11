//! Reader for the optional privileged collector's metadata-only pipe.
use std::{
    collections::{HashMap, VecDeque},
    fs::File,
    io::{self, Read},
    net::{Ipv4Addr, Ipv6Addr, SocketAddr, SocketAddrV6},
    os::{
        fd::{AsRawFd, FromRawFd},
        unix::fs::FileTypeExt,
    },
    path::Path,
    thread,
    time::{Duration, Instant},
};

use crate::{
    history::{AppDelta, Bytes, Transport},
    linux_process::{process_name, Process},
};

const RECORD_SIZE: usize = 128;
const CREATOR_CACHE_LIMIT: usize = 65_536;
const READY: &[u8] = b"TFLOW3\r\n";
pub const CHECK_INTERVAL: Duration = Duration::from_millis(20);

#[derive(Eq, Hash, PartialEq)]
struct Endpoint {
    interface: String,
    identity: String,
    timestamp_ns: i64,
    main: bool,
    service: Option<String>,
    process_id: u32,
    process_generation: u64,
    app: Option<String>,
    executable: Option<String>,
    remote: SocketAddr,
    transport: Transport,
}

#[derive(Clone, Copy, Eq, Hash, PartialEq)]
struct Creator {
    started_ns: u64,
    inode: u64,
    pid: u32,
    device: u32,
}

impl Creator {
    fn executable(self, ticks_per_second: u64) -> Option<String> {
        if self.pid == 0 || self.started_ns == 0 || self.inode == 0 || ticks_per_second == 0 {
            return None;
        }
        let process = Process::open(&Path::new("/proc").join(self.pid.to_string())).ok()?;
        let ticks = (u128::from(self.started_ns) * u128::from(ticks_per_second) / 1_000_000_000)
            .try_into()
            .ok()?;
        let file_id = Some((self.device, self.inode));
        if process.start_ticks() != Some(ticks) || process.file_id() != file_id {
            return None;
        }
        let path = process.executable()?;
        (process.file_id() == file_id).then_some(path)
    }
}

#[derive(Clone, Default)]
pub struct Applied {
    pub last_seen: Option<Instant>,
    pub epoch: u64,
    pub revision: u64,
    pub names: Vec<String>,
    pub expected: u32,
    pub error: bool,
}
#[derive(Default)]
pub struct Batch {
    pub applied: Option<Applied>,
    pub failure: Option<String>,
    totals: HashMap<Endpoint, [u64; 2]>,
    dropped: u64,
}

impl Batch {
    fn push(
        &mut self,
        record: &[u8],
        creator_path: impl FnOnce(Creator) -> (Option<String>, Option<String>),
    ) -> io::Result<()> {
        let number =
            |start: usize| u64::from_ne_bytes(record[start..start + 8].try_into().unwrap());
        use std::os::unix::fs::MetadataExt;
        let namespace = u32::from_ne_bytes(record[104..108].try_into().unwrap());
        static NAMESPACE: std::sync::OnceLock<u64> = std::sync::OnceLock::new();
        let own_namespace = if let Some(value) = NAMESPACE.get() {
            *value
        } else {
            let value = std::fs::metadata("/proc/self/ns/net")?.ino();
            let _ = NAMESPACE.set(value);
            value
        };
        if u64::from(namespace) != own_namespace {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "flow helper uses a different network namespace",
            ));
        }
        let name = std::str::from_utf8(record[112..128].split(|b| *b == 0).next().unwrap())
            .map_err(|_| invalid_record())?;
        if matches!(record[69], 1 | 2) {
            let epoch = number(88);
            if self
                .applied
                .as_ref()
                .is_none_or(|state| state.epoch != epoch)
            {
                self.applied = Some(Applied {
                    epoch,
                    revision: number(96),
                    expected: u32::from_ne_bytes(record[56..60].try_into().unwrap()),
                    error: record[69] == 2,
                    ..Applied::default()
                });
            }
            let state = self.applied.as_mut().unwrap();
            state.last_seen = Some(Instant::now());
            if !name.is_empty() && !state.names.iter().any(|n| n == name) {
                state.names.push(name.to_owned());
            }
            return Ok(());
        }
        if !crate::scope::valid_name(name) || number(80) == 0 || number(72) < number(88) {
            return Err(invalid_record());
        }
        let port = u16::from_be_bytes(record[64..66].try_into().unwrap());
        let remote = match record[66] {
            4 => SocketAddr::from((
                Ipv4Addr::from(<[u8; 4]>::try_from(&record[..4]).unwrap()),
                port,
            )),
            6 => {
                let ip = Ipv6Addr::from(<[u8; 16]>::try_from(&record[..16]).unwrap());
                let scope = u32::from_ne_bytes(record[60..64].try_into().unwrap());
                SocketAddrV6::new(ip, port, 0, scope).into()
            }
            _ => return Err(invalid_record()),
        };
        let transport = match record[67] {
            6 => Transport::Tcp,
            17 => Transport::Udp,
            _ => return Err(invalid_record()),
        };
        let received = usize::from(record[68]);
        if received > 1 || record[69] != 0 || record[70] > 1 || record[71] != 0 {
            return Err(invalid_record());
        }
        let bytes = u32::from_ne_bytes(record[56..60].try_into().unwrap());
        if bytes == 0 {
            return Err(invalid_record());
        }
        let comm = &record[40..56];
        let comm = &comm[..comm
            .iter()
            .position(|&byte| byte == 0)
            .unwrap_or(comm.len())];
        let app = (!comm.is_empty()).then(|| process_name(comm));
        let creator = Creator {
            started_ns: number(16),
            inode: number(24),
            pid: u32::from_ne_bytes(record[32..36].try_into().unwrap()),
            device: u32::from_ne_bytes(record[36..40].try_into().unwrap()),
        };
        let (executable, service) = if app.is_some() {
            creator_path(creator)
        } else {
            (None, None)
        };
        static BOOT: std::sync::OnceLock<String> = std::sync::OnceLock::new();
        let boot = BOOT.get_or_init(|| {
            std::fs::read_to_string("/proc/sys/kernel/random/boot_id").unwrap_or_default()
        });
        let namespace = u32::from_ne_bytes(record[104..108].try_into().unwrap());
        let identity = format!(
            "{}:{}:{}:{}",
            boot.trim(),
            namespace,
            number(88),
            number(80)
        );
        let wall = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_err(io::Error::other)?
            .as_nanos() as i128;
        let timestamp_ns =
            i64::try_from(wall - i128::from(crate::scope::monotonic_ns()) + i128::from(number(72)))
                .map_err(io::Error::other)?;
        // Batch at one-second observation buckets, retaining per-device ownership.
        let timestamp_ns = timestamp_ns / 1_000_000_000 * 1_000_000_000;
        let key = Endpoint {
            interface: name.to_owned(),
            identity,
            timestamp_ns,
            main: record[70] == 1,
            service,
            process_id: creator.pid,
            process_generation: creator.started_ns,
            app,
            executable,
            remote,
            transport,
        };
        // Bound memory if a burst contains highly diverse endpoints.
        if self.totals.len() >= 65_536 && !self.totals.contains_key(&key) {
            self.dropped += 1;
        } else {
            self.totals.entry(key).or_default()[received] += u64::from(bytes);
        }
        Ok(())
    }

    pub fn clear_traffic(&mut self) {
        self.totals.clear();
        self.dropped = 0;
    }

    pub fn is_empty(&self) -> bool {
        self.totals.is_empty()
    }

    pub fn deltas(&self) -> impl Iterator<Item = AppDelta<'_>> {
        if self.dropped > 0 {
            eprintln!(
                "Flow collector: lost {} events above the endpoint batch limit",
                self.dropped
            );
        }
        self.totals.iter().map(|(key, &[sent, received])| AppDelta {
            observation: Some(crate::history::Observation {
                interface: &key.interface,
                identity: &key.identity,
                timestamp_ns: key.timestamp_ns,
                main: key.main,
                service: key.service.as_deref(),
                process_id: key.process_id,
                process_generation: key.process_generation,
            }),
            app: key.app.as_deref(),
            executable: key.executable.as_deref(),
            remote: key.remote,
            transport: key.transport,
            bytes: Bytes {
                received: Some(received),
                sent: Some(sent),
            },
        })
    }
}

fn invalid_record() -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, "invalid flow event stream")
}

pub struct FlowEvents {
    pipe: File,
    buffer: [u8; RECORD_SIZE * 1024],
    partial: usize,
    ticks_per_second: u64,
    creators: HashMap<Creator, (Option<String>, Option<String>)>,
    creator_order: VecDeque<Creator>,
}

impl FlowEvents {
    pub fn from_stdin() -> io::Result<Self> {
        // SAFETY: fcntl duplicates the inherited descriptor with independent
        // ownership. The pipe's read end is reserved for this recorder.
        let fd = unsafe { libc::fcntl(libc::STDIN_FILENO, libc::F_DUPFD_CLOEXEC, 3) };
        if fd < 0 {
            return Err(io::Error::last_os_error());
        }
        let pipe = unsafe { File::from_raw_fd(fd) };
        if !pipe.metadata()?.file_type().is_fifo() {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "--flow-events requires the collector pipe on stdin",
            ));
        }
        // Release the original read end so the producer detects a failed or
        // stopped recorder even when that recorder falls back and stays alive.
        let null = File::open("/dev/null")?;
        if unsafe { libc::dup2(null.as_raw_fd(), libc::STDIN_FILENO) } == -1 {
            return Err(io::Error::last_os_error());
        }
        Self::open(pipe)
    }

    fn open(mut pipe: File) -> io::Result<Self> {
        let flags = unsafe { libc::fcntl(pipe.as_raw_fd(), libc::F_GETFL) };
        if flags == -1
            || unsafe { libc::fcntl(pipe.as_raw_fd(), libc::F_SETFL, flags | libc::O_NONBLOCK) }
                == -1
        {
            return Err(io::Error::last_os_error());
        }
        let deadline = Instant::now() + Duration::from_secs(2);
        let mut header = [0; READY.len()];
        let mut pos = 0;
        while pos < header.len() {
            match pipe.read(&mut header[pos..]) {
                Ok(0) => return Err(io::Error::from(io::ErrorKind::UnexpectedEof)),
                Ok(count) => pos += count,
                Err(error) if error.kind() == io::ErrorKind::Interrupted => {}
                Err(error) if error.kind() == io::ErrorKind::WouldBlock => {
                    if Instant::now() >= deadline {
                        return Err(io::Error::new(
                            io::ErrorKind::TimedOut,
                            "flow collector did not become ready",
                        ));
                    }
                    thread::sleep(CHECK_INTERVAL);
                }
                Err(error) => return Err(error),
            }
        }
        if header != READY {
            return Err(invalid_record());
        }
        Ok(Self {
            pipe,
            buffer: [0; RECORD_SIZE * 1024],
            partial: 0,
            // SAFETY: sysconf reads a system constant.
            ticks_per_second: unsafe { libc::sysconf(libc::_SC_CLK_TCK) }
                .try_into()
                .unwrap_or(0),
            creators: HashMap::new(),
            creator_order: VecDeque::new(),
        })
    }

    pub fn drain(&mut self, batch: &mut Batch) -> io::Result<()> {
        // Return to the recorder periodically, even if there is a continuous burst.
        for _ in 0..16 {
            match self.pipe.read(&mut self.buffer[self.partial..]) {
                Ok(0) => {
                    return Err(io::Error::new(
                        io::ErrorKind::UnexpectedEof,
                        "flow collector disconnected",
                    ))
                }
                Ok(count) => {
                    let end = self.partial + count;
                    let (records, remainder) = self.buffer[..end].as_chunks::<RECORD_SIZE>();
                    for record in records {
                        batch.push(record, |creator| {
                            if creator.pid == 0 || creator.started_ns == 0 || creator.inode == 0 {
                                return (None, None);
                            }
                            if let Some(path) = self.creators.get(&creator) {
                                return path.clone();
                            }
                            if self.creators.len() >= CREATOR_CACHE_LIMIT {
                                if let Some(oldest) = self.creator_order.pop_front() {
                                    self.creators.remove(&oldest);
                                }
                            }
                            let service =
                                Process::open(&Path::new("/proc").join(creator.pid.to_string()))
                                    .ok()
                                    .and_then(|process| {
                                        let ticks = (u128::from(creator.started_ns)
                                            * u128::from(self.ticks_per_second)
                                            / 1_000_000_000)
                                            as u64;
                                        if process.start_ticks() != Some(ticks) {
                                            return None;
                                        }
                                        crate::linux_owner::service_identity(
                                            &process.cgroup().ok()?,
                                        )
                                    });
                            let path = (creator.executable(self.ticks_per_second), service);
                            // Keep the result throughout the cache lifetime, including name-only
                            // attribution after the original process has already exited.
                            self.creators.insert(creator, path.clone());
                            self.creator_order.push_back(creator);
                            path
                        })?;
                    }
                    self.partial = remainder.len();
                    self.buffer.copy_within(end - self.partial..end, 0);
                }
                Err(error) if error.kind() == io::ErrorKind::Interrupted => continue,
                Err(error) if error.kind() == io::ErrorKind::WouldBlock => break,
                Err(error) => return Err(error),
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{io::Write, os::fd::OwnedFd};

    #[test]
    fn verifies_process_generation_and_executable_before_using_a_path() {
        let process = Process::open(Path::new("/proc/self")).unwrap();
        let (device, inode) = process.file_id().unwrap();
        let ticks = process.start_ticks().unwrap();
        let creator = Creator {
            started_ns: ticks * 10_000_000,
            inode,
            pid: std::process::id(),
            device,
        };
        assert_eq!(creator.executable(100), process.executable());
        assert!(creator.executable(100).is_some());
        assert!(Creator {
            started_ns: creator.started_ns + 10_000_000,
            ..creator
        }
        .executable(100)
        .is_none());
        assert!(Creator {
            inode: inode + 1,
            ..creator
        }
        .executable(100)
        .is_none());
    }

    #[test]
    fn reads_partial_records_and_keeps_unresolved_ownership() -> io::Result<()> {
        let (consumer, mut producer) = io::pipe()?;
        producer.write_all(READY)?;
        let mut events = FlowEvents::open(File::from(OwnedFd::from(consumer)))?;
        let mut batch = Batch::default();
        let mut record = [0; RECORD_SIZE];
        record[..4].copy_from_slice(&[127, 0, 0, 1]);
        record[56..60].copy_from_slice(&101_u32.to_ne_bytes());
        record[64..66].copy_from_slice(&18080_u16.to_be_bytes());
        record[66..69].copy_from_slice(&[4, 17, 1]);
        record[72..80].copy_from_slice(&crate::scope::monotonic_ns().to_ne_bytes());
        record[80..88].copy_from_slice(&1_u64.to_ne_bytes());
        record[112..114].copy_from_slice(b"lo");
        use std::os::unix::fs::MetadataExt;
        record[104..108]
            .copy_from_slice(&(std::fs::metadata("/proc/self/ns/net")?.ino() as u32).to_ne_bytes());
        producer.write_all(&record[..43])?;
        events.drain(&mut batch)?;
        assert!(batch.is_empty());
        producer.write_all(&record[43..])?;
        events.drain(&mut batch)?;
        let row = batch.deltas().next().unwrap();
        assert_eq!(row.app, None);
        assert_eq!(row.remote.to_string(), "127.0.0.1:18080");
        assert_eq!(row.transport, Transport::Udp);
        assert_eq!(
            row.bytes,
            Bytes {
                received: Some(101),
                sent: Some(0),
            }
        );
        Ok(())
    }
}
