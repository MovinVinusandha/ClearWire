use std::{
    fs::{self, File},
    io,
    os::{fd::AsRawFd, unix::fs::MetadataExt},
    path::{Path, PathBuf},
};

pub(crate) struct Process(File);

impl Process {
    // Following links relative to this open directory keeps every lookup on the
    // original process even if its numeric PID is recycled.
    pub(crate) fn open(path: &Path) -> io::Result<Self> {
        File::open(path).map(Self)
    }

    pub(crate) fn path(&self) -> PathBuf {
        Path::new("/proc/self/fd").join(self.0.as_raw_fd().to_string())
    }

    pub(crate) fn socket_inode(descriptor: &Path) -> io::Result<Option<u32>> {
        let target = fs::read_link(descriptor)?;
        Ok(target.to_str().and_then(|target| {
            target
                .strip_prefix("socket:[")?
                .strip_suffix(']')?
                .parse()
                .ok()
        }))
    }

    pub(crate) fn cgroup(&self) -> io::Result<String> {
        fs::read_to_string(self.path().join("cgroup"))
    }

    pub(crate) fn name(&self) -> io::Result<String> {
        let comm = fs::read(self.path().join("comm"))?;
        Ok(process_name(comm.strip_suffix(b"\n").unwrap_or(&comm)))
    }

    pub(crate) fn executable(&self) -> Option<String> {
        let path = fs::read_link(self.path().join("exe")).ok()?;
        let path = path.to_str()?;
        if !path.starts_with('/') || path.ends_with(" (deleted)") {
            return None;
        }
        // A process in a different mount namespace can report an identical
        // path to a different binary. Verify the path in the recorder's view.
        let local = fs::metadata(path).ok()?;
        (self.file_id() == Some(file_id(&local))).then(|| path.to_owned())
    }

    pub(crate) fn start_ticks(&self) -> Option<u64> {
        let stat = fs::read(self.path().join("stat")).ok()?;
        // The process name can contain non-UTF-8 bytes, spaces and parentheses.
        let last_paren = stat.iter().rposition(|byte| *byte == b')')?;
        std::str::from_utf8(&stat[last_paren + 1..])
            .ok()?
            .split_whitespace()
            .nth(19)?
            .parse()
            .ok()
    }

    pub(crate) fn file_id(&self) -> Option<(u32, u64)> {
        let metadata = fs::metadata(self.path().join("exe")).ok()?;
        Some(file_id(&metadata))
    }
}

fn file_id(metadata: &fs::Metadata) -> (u32, u64) {
    let device = (libc::major(metadata.dev()) << 20) | libc::minor(metadata.dev());
    (device, metadata.ino())
}

pub(crate) fn process_name(comm: &[u8]) -> String {
    String::from_utf8_lossy(comm).escape_debug().to_string()
}
