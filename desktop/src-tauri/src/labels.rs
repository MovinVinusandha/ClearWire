use std::{
    cell::RefCell,
    collections::{BTreeSet, HashMap},
    fs,
    net::{IpAddr, SocketAddr, SocketAddrV6},
    path::PathBuf,
};

use base64::{engine::general_purpose::STANDARD, Engine};
use gtk::{gio, glib, prelude::*};
use serde::Serialize;

const HOSTS_PATH: &str = "/etc/hosts";

#[derive(Clone, Default, Serialize)]
pub struct AppLabel {
    name: Option<String>,
    icon: Option<String>,
    desktop_id: Option<String>,
}

#[derive(Clone, Serialize)]
pub struct HostNames {
    names: Vec<String>,
    source: &'static str,
}

type ScopedIp = (IpAddr, u32);

fn hosts(contents: &str) -> HashMap<ScopedIp, HostNames> {
    let mut entries = HashMap::<_, BTreeSet<_>>::new();
    for line in contents.lines() {
        let mut tokens = line.split('#').next().unwrap_or("").split_whitespace();
        let Some(ip) = tokens.next() else { continue };
        let address = ip.parse::<IpAddr>().ok().map(|ip| (ip, 0)).or_else(|| {
            let endpoint = format!("[{ip}]:0").parse::<SocketAddrV6>().ok()?;
            Some((IpAddr::V6(*endpoint.ip()), endpoint.scope_id()))
        });
        if let Some(address) = address {
            let names = entries.entry(address).or_default();
            names.extend(tokens.filter_map(|name| {
                let name = name.trim_end_matches('.');
                (!name.is_empty()
                    && name.len() <= 253
                    && name
                        .bytes()
                        .all(|byte| byte.is_ascii_alphanumeric() || b".-_".contains(&byte)))
                .then(|| name.to_ascii_lowercase())
            }));
        }
    }
    entries
        .into_iter()
        .filter(|(_, names)| !names.is_empty())
        .map(|(ip, names)| {
            (
                ip,
                HostNames {
                    names: names.into_iter().collect(),
                    source: HOSTS_PATH,
                },
            )
        })
        .collect()
}

pub(crate) fn endpoint_ip(remote: &str) -> Option<ScopedIp> {
    let address = remote
        .strip_suffix(" UDP")
        .unwrap_or(remote)
        .parse::<SocketAddr>()
        .ok()?;
    Some((
        address.ip(),
        match address {
            SocketAddr::V4(_) => 0,
            SocketAddr::V6(address) => address.scope_id(),
        },
    ))
}

fn direct_executable(entry: &gio::DesktopAppInfo) -> Option<PathBuf> {
    if entry.is_hidden() {
        return None;
    }
    let command = entry.string("Exec")?;
    let args = glib::shell_parse_argv(command).ok()?;
    let (program, arguments) = args.split_first()?;
    // Literal arguments can make a shell, interpreter or launcher represent
    // several unrelated applications. Match only direct launches.
    if !arguments.iter().all(|arg| {
        matches!(
            arg.to_str(),
            Some("%f" | "%F" | "%u" | "%U" | "%i" | "%c" | "%k")
        )
    }) {
        return None;
    }
    let program = PathBuf::from(program);
    if program.is_absolute() {
        program.canonicalize().ok()
    } else if program.components().count() == 1 {
        glib::find_program_in_path(program)?.canonicalize().ok()
    } else {
        None
    }
}

fn render_icon(entry: &gio::DesktopAppInfo) -> Option<String> {
    let theme = gtk::IconTheme::default()?;
    let icon = theme.lookup_by_gicon(&entry.icon()?, 32, gtk::IconLookupFlags::FORCE_SIZE)?;
    let png = icon.load_icon().ok()?.save_to_bufferv("png", &[]).ok()?;
    Some(format!("data:image/png;base64,{}", STANDARD.encode(png)))
}

pub struct Labels {
    desktops: Option<HashMap<PathBuf, Option<gio::DesktopAppInfo>>>,
    apps: HashMap<String, AppLabel>,
    hosts: HashMap<ScopedIp, HostNames>,
}

impl Labels {
    fn new() -> Self {
        Self {
            desktops: None,
            apps: HashMap::new(),
            hosts: hosts(&fs::read_to_string(HOSTS_PATH).unwrap_or_default()),
        }
    }

    pub fn application(&mut self, executable: &str) -> AppLabel {
        self.apps
            .entry(executable.to_owned())
            .or_insert_with(|| {
                let desktops = self.desktops.get_or_insert_with(|| {
                    let mut entries = HashMap::new();
                    for entry in gio::AppInfo::all()
                        .into_iter()
                        .filter_map(|app| app.downcast::<gio::DesktopAppInfo>().ok())
                    {
                        if let Some(path) = direct_executable(&entry) {
                            // More than one launcher is insufficient evidence for choosing a name.
                            entries
                                .entry(path)
                                .and_modify(|entry| *entry = None)
                                .or_insert(Some(entry));
                        }
                    }
                    entries
                });
                match desktops
                    .get(&PathBuf::from(executable))
                    .and_then(Option::as_ref)
                {
                    Some(entry) => AppLabel {
                        name: Some(entry.name().to_string()),
                        icon: render_icon(entry),
                        desktop_id: entry.id().map(|value| value.to_string()),
                    },
                    None => AppLabel::default(),
                }
            })
            .clone()
    }

    pub fn destination(&self, remote: &str) -> Option<HostNames> {
        self.hosts.get(&endpoint_ip(remote)?).cloned()
    }
}

// GTK's themed icon lookup is confined to the desktop main thread.
thread_local! {
    pub static LABELS: RefCell<Labels> = RefCell::new(Labels::new());
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exact_hosts_matches_keep_scope_and_disclose_aliases() {
        let entries = hosts("192.0.2.1 relay.test RELAY.test. # comment\n192.0.2.2 one.test two.test\nfe80::1%4 scoped.test\n");
        let match_names = |endpoint| {
            entries
                .get(&endpoint_ip(endpoint).unwrap())
                .map(|entry| entry.names.join(", "))
        };
        assert_eq!(match_names("192.0.2.1:80"), Some("relay.test".into()));
        assert_eq!(
            match_names("192.0.2.2:80 UDP"),
            Some("one.test, two.test".into())
        );
        assert_eq!(match_names("[fe80::1%4]:80"), Some("scoped.test".into()));
        assert_eq!(match_names("[fe80::1%5]:80"), None);
        assert_eq!(match_names("[fe80::1]:80"), None);
        assert_eq!(match_names("192.0.2.10:80"), None);
    }

    #[test]
    fn desktop_entries_require_direct_exec() {
        let entry = |command| {
            let keyfile = glib::KeyFile::new();
            keyfile.set_string("Desktop Entry", "Type", "Application");
            keyfile.set_string("Desktop Entry", "Name", "Synthetic desktop entry");
            keyfile.set_string("Desktop Entry", "Exec", command);
            gio::DesktopAppInfo::from_keyfile(&keyfile).unwrap()
        };
        assert_eq!(
            direct_executable(&entry("/bin/sh %f")),
            fs::canonicalize("/bin/sh").ok()
        );
        assert!(direct_executable(&entry("/bin/sh /tmp/helper")).is_none());
    }
}
