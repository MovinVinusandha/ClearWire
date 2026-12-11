//! Shared capture preference. Missing devices remain selected; errors fail closed.
use std::{env, fs, io, io::Write, os::unix::fs::OpenOptionsExt, path::PathBuf};

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Scope {
    pub main: bool,
    pub names: Vec<String>,
}
impl Default for Scope {
    fn default() -> Self {
        Self {
            main: true,
            names: Vec::new(),
        }
    }
}
impl Scope {
    pub fn parse(text: &str) -> io::Result<Self> {
        let mut lines = text.lines();
        let mode = lines.next();
        let mut names: Vec<_> = lines.map(str::to_owned).collect();
        names.sort();
        names.dedup();
        if mode == Some("main") && names.is_empty() {
            return Ok(Self::default());
        }
        if mode != Some("manual")
            || names.is_empty()
            || names.len() > 64
            || names.iter().any(|name| !valid_name(name))
        {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "Choose one or more valid interface names.",
            ));
        }
        Ok(Self { main: false, names })
    }
    pub fn text(&self) -> String {
        if self.main {
            "main\n".into()
        } else {
            format!("manual\n{}\n", self.names.join("\n"))
        }
    }
    pub fn source(&self) -> String {
        if self.main {
            crate::history::MAIN_INTERFACE.into()
        } else {
            format!("Custom:{}", self.names.join(" "))
        }
    }
    pub fn resolved(&self) -> Vec<String> {
        if self.main {
            crate::interfaces::main_interface().into_iter().collect()
        } else {
            self.names.clone()
        }
    }
    pub fn revision(&self) -> u64 {
        revision(self.text().as_bytes())
    }
}
pub fn revision(bytes: &[u8]) -> u64 {
    bytes.iter().fold(14695981039346656037, |hash, byte| {
        (hash ^ u64::from(*byte)).wrapping_mul(1099511628211)
    })
}
pub fn valid_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() < 16
        && !matches!(name, "." | "..")
        && name
            .bytes()
            .all(|c| c.is_ascii_graphic() && c != b'/' && c != b':' && c != b'\\')
}
pub fn path() -> io::Result<PathBuf> {
    if let Some(path) = env::var_os("CLEARWIRE_INTERFACE_CONFIG") {
        return Ok(path.into());
    }
    let root = env::var_os("XDG_CONFIG_HOME")
        .map(PathBuf::from)
        .or_else(|| env::var_os("HOME").map(|home| PathBuf::from(home).join(".config")))
        .ok_or_else(|| io::Error::other("No configuration directory"))?;
    Ok(root.join("traffic-monitor/interfaces"))
}
pub fn read() -> io::Result<Scope> {
    match fs::read_to_string(path()?) {
        Ok(text) => Scope::parse(&text),
        Err(e) if e.kind() == io::ErrorKind::NotFound => {
            if env::var_os("CLEARWIRE_INTERFACE_CONFIG").is_none() {
                let legacy = path()?
                    .parent()
                    .and_then(|p| p.parent())
                    .map(|p| p.join("io.traffic-monitor.desktop/panel-indicator"));
                if let Some(text) = legacy.and_then(|p| fs::read_to_string(p).ok()) {
                    if let Some(source) = text.lines().nth(2) {
                        let mut names: Vec<String> = source
                            .strip_prefix("Custom:")
                            .unwrap_or(source)
                            .split_whitespace()
                            .filter(|name| {
                                valid_name(name)
                                    && !matches!(
                                        *name,
                                        "Main"
                                            | "interface"
                                            | "Automatic"
                                            | "traffic"
                                            | "Recorded"
                                            | "applications"
                                    )
                            })
                            .map(str::to_owned)
                            .collect();
                        if source.starts_with("Custom:") {
                            for name in crate::interfaces::snapshot()?.into_keys() {
                                if crate::interfaces::link_class(&name).is_some_and(|class| {
                                    source[7..].split_whitespace().any(|token| token == class)
                                }) {
                                    names.push(name);
                                }
                            }
                        }
                        if source.starts_with("Custom:") || valid_name(source) {
                            names.sort();
                            names.dedup();
                            if names.is_empty() {
                                return Err(io::Error::other("The previous adapter selection has no available named devices. Choose interfaces in Settings."));
                            }
                            let migrated = Scope { main: false, names };
                            save(&migrated)?;
                            return Ok(migrated);
                        }
                    }
                }
            }
            Ok(Scope::default())
        }
        Err(e) => Err(e),
    }
}
pub fn save(scope: &Scope) -> io::Result<()> {
    Scope::parse(&scope.text())?;
    let path = path()?;
    fs::create_dir_all(
        path.parent()
            .ok_or_else(|| io::Error::other("Invalid config path"))?,
    )?;
    let temporary = path.with_extension(format!("tmp-{}-{}", std::process::id(), monotonic_ns()));
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(&temporary)?;
    let result = (|| {
        file.write_all(scope.text().as_bytes())?;
        file.sync_all()?;
        fs::rename(&temporary, &path)
    })();
    if result.is_err() {
        let _ = fs::remove_file(temporary);
    }
    result
}
#[test]
fn preference_is_canonical_and_never_widens_empty_or_missing_manual_devices() {
    let scope = Scope::parse("manual\ncw-b\ncw-a\ncw-b\n").unwrap();
    assert_eq!(scope.text(), "manual\ncw-a\ncw-b\n");
    assert_eq!(scope.resolved(), ["cw-a", "cw-b"]);
    for invalid in [
        "manual\n",
        "main\ncw-a\n",
        "manual\n../x\n",
        "manual\nwhite space\n",
    ] {
        assert!(Scope::parse(invalid).is_err());
    }
}

pub fn monotonic_ns() -> u64 {
    let mut time = libc::timespec {
        tv_sec: 0,
        tv_nsec: 0,
    };
    // SAFETY: valid writable timespec, no pointers escape.
    unsafe {
        libc::clock_gettime(libc::CLOCK_MONOTONIC, &mut time);
    }
    time.tv_sec as u64 * 1_000_000_000 + time.tv_nsec as u64
}
