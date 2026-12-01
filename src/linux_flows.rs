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

const RECORD_SIZE: usize = 72;
const CREATOR_CACHE_LIMIT: usize = 65_536;
const READY: &[u8] = b"TFLOW2\r\n";
pub const CHECK_INTERVAL: Duration = Duration::from_millis(20);

#[derive(Eq, Hash, PartialEq)]
struct Endpoint {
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

#[derive(Default)]
pub struct Batch {
    totals: HashMap<Endpoint, [u64; 2]>,
    dropped: u64,
}

impl Batch {
    fn push(
        &mut self,
        record: &[u8],
        creator_path: impl FnOnce(Creator) -> Option<String>,
    ) -> io::Result<()> {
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
        if received > 1 || record[69..] != [0; 3] {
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
        let executable = app.as_ref().and_then(|_| {
            creator_path(Creator {
                started_ns: u64::from_ne_bytes(record[16..24].try_into().unwrap()),
                inode: u64::from_ne_bytes(record[24..32].try_into().unwrap()),
                pid: u32::from_ne_bytes(record[32..36].try_into().unwrap()),
                device: u32::from_ne_bytes(record[36..40].try_into().unwrap()),
            })
        });
        let key = Endpoint {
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
    creators: HashMap<Creator, Option<String>>,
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
                                return None;
                            }
                            if let Some(path) = self.creators.get(&creator) {
                                return path.clone();
                            }
                            if self.creators.len() >= CREATOR_CACHE_LIMIT {
                                if let Some(oldest) = self.creator_order.pop_front() {
                                    self.creators.remove(&oldest);
                                }
                            }
                            let path = creator.executable(self.ticks_per_second);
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
