use std::{
    cell::{Cell, RefCell},
    collections::{BTreeSet, HashMap},
    fs,
    io::Read,
    net::{IpAddr, SocketAddr, SocketAddrV6},
    path::{Path, PathBuf},
    rc::Rc,
    sync::OnceLock,
    time::{Duration, Instant},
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
    flatpak_id: Option<String>,
    snap_instance: Option<String>,
}

#[derive(Clone, Serialize)]
pub struct HostNames {
    pub names: Vec<String>,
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
    let args = glib::shell_parse_argv(entry.string("Exec")?).ok()?;
    let program = args.first()?;
    let path = Path::new(program);
    let executable = if path.is_absolute() {
        path.canonicalize().ok()?
    } else if path.components().count() == 1 {
        glib::find_program_in_path(path)?.canonicalize().ok()?
    } else {
        return None;
    };
    // An interpreter or dispatcher can launch unrelated programs with the
    // same executable. Its launcher metadata cannot identify those processes.
    let name = executable.file_name()?.to_str()?;
    if matches!(
        name,
        "env"
            | "flatpak"
            | "snap"
            | "snapd"
            | "xdg-open"
            | "gio"
            | "sh"
            | "bash"
            | "dash"
            | "zsh"
            | "fish"
            | "ksh"
            | "ash"
            | "busybox"
            | "java"
            | "node"
            | "perl"
            | "ruby"
            | "electron"
            | "wine"
            | "wine64"
    ) || ["python", "pypy"].iter().any(|prefix| {
        name.strip_prefix(prefix).is_some_and(|version| {
            version
                .bytes()
                .all(|byte| byte.is_ascii_digit() || byte == b'.')
        })
    }) {
        return None;
    }
    // Arguments alone do not make a direct executable ambiguous. Matching
    // aliases are all kept so a shared executable never inherits a random icon.
    Some(executable)
}

// These launchers start a separate binary. Recognize the installed wrapper
// layout and its explicit binary handoff; never infer ownership from a process
// name, command line, or a shared runtime's directory.
fn browser_launcher_target(wrapper: &Path) -> Option<PathBuf> {
    let chromium_wrapper = match wrapper.to_str()? {
        "/opt/google/chrome/google-chrome"
        | "/opt/google/chrome-beta/google-chrome-beta"
        | "/opt/google/chrome-unstable/google-chrome-unstable" => {
            Some(("chrome", r#"exec -a "$0" "$HERE/chrome" "$@""#))
        }
        "/opt/brave.com/brave/brave-browser" => Some(("brave", r#""$HERE/brave" "$@" || true"#)),
        _ => None,
    };
    let firefox = wrapper == Path::new("/usr/bin/firefox");
    if chromium_wrapper.is_none() && !firefox {
        return None;
    }
    let mut script = String::new();
    fs::File::open(wrapper)
        .ok()?
        .take(16_384)
        .read_to_string(&mut script)
        .ok()?;
    let has_line = |line: &str| script.lines().any(|candidate| candidate.trim() == line);
    let executable = if let Some((filename, handoff)) = chromium_wrapper {
        if !has_line(r#"export CHROME_WRAPPER="`readlink -f "$0"`""#)
            || !has_line(r#"HERE="`dirname "$CHROME_WRAPPER"`""#)
            || !has_line(handoff)
        {
            return None;
        }
        let binary = wrapper.with_file_name(filename);
        (binary.canonicalize().ok()? == binary).then_some(binary)?
    } else {
        if !has_line(r#"MOZ_FIREFOX_FILE="firefox""#)
            || !has_line(r#"MOZ_DIST_BIN="$MOZ_LIB_DIR/firefox""#)
            || !has_line(r#"MOZ_PROGRAM="$MOZ_DIST_BIN/$MOZ_FIREFOX_FILE""#)
            || !has_line(r#"exec $MOZ_PROGRAM "$@""#)
        {
            return None;
        }
        let programs: BTreeSet<_> = ["/usr/lib64/firefox/firefox", "/usr/lib/firefox/firefox"]
            .iter()
            .filter_map(|path| {
                let expected = Path::new(path);
                let actual = expected.canonicalize().ok()?;
                matches!(
                    actual.to_str()?,
                    "/usr/lib64/firefox/firefox" | "/usr/lib/firefox/firefox"
                )
                .then_some(actual)
            })
            .collect();
        if programs.len() != 1 {
            return None;
        }
        programs.into_iter().next()?
    };
    executable.is_file().then_some(executable)
}

#[derive(Eq, Hash, PartialEq)]
enum Package {
    Flatpak(String),
    Snap(String),
}

fn flatpak_package(executable: &Path, installation: &Path) -> Option<Package> {
    let path = executable.strip_prefix(installation.join("app")).ok()?;
    let mut components = path.components();
    let id = components.next()?.as_os_str().to_str()?;
    let arch = components.next()?;
    let branch = components.next()?;
    let deployment = components.next()?;
    if components.next()?.as_os_str() != "files" || components.next().is_none() {
        return None;
    }
    let metadata = installation
        .join("app")
        .join(id)
        .join(arch)
        .join(branch)
        .join(deployment)
        .join("metadata");
    let manifest = glib::KeyFile::new();
    manifest
        .load_from_file(metadata, glib::KeyFileFlags::NONE)
        .ok()?;
    (manifest.string("Application", "name").ok()?.as_str() == id)
        .then(|| Package::Flatpak(id.into()))
}

fn snap_package(executable: &Path, mount: &Path) -> Option<Package> {
    let path = executable.strip_prefix(mount).ok()?;
    let mut components = path.components();
    let instance = components.next()?.as_os_str().to_str()?;
    let revision = components.next()?.as_os_str().to_str()?;
    let number = revision.strip_prefix('x').unwrap_or(revision);
    if number.is_empty()
        || !number.bytes().all(|byte| byte.is_ascii_digit())
        || components.next().is_none()
    {
        return None;
    }
    let metadata =
        fs::read_to_string(mount.join(instance).join(revision).join("meta/snap.yaml")).ok()?;
    let name = instance.split('_').next()?;
    metadata
        .lines()
        .any(|line| {
            line.strip_prefix("name:")
                .is_some_and(|value| value.trim().trim_matches(['\'', '"']) == name)
        })
        .then(|| Package::Snap(instance.into()))
}

fn installed_package(executable: &Path) -> Option<Package> {
    let executable = executable.canonicalize().ok()?;
    flatpak_package(&executable, Path::new("/var/lib/flatpak"))
        .or_else(|| flatpak_package(&executable, &glib::user_data_dir().join("flatpak")))
        .or_else(|| snap_package(&executable, Path::new("/snap")))
        .or_else(|| snap_package(&executable, Path::new("/var/lib/snapd/snap")))
}

fn launcher_package(entry: &gio::DesktopAppInfo) -> Option<Package> {
    if let Some(id) = entry.string("X-Flatpak") {
        return Some(Package::Flatpak(id.to_string()));
    }
    if entry
        .filename()?
        .starts_with("/var/lib/snapd/desktop/applications")
    {
        let id = entry.id()?;
        let instance = entry
            .string("X-SnapInstanceName")
            .map(|name| name.to_string())
            .or_else(|| {
                id.trim_end_matches(".desktop")
                    .rsplit_once('_')
                    .map(|(prefix, _)| prefix.into())
            })?;
        return Some(Package::Snap(instance));
    }
    None
}

#[derive(Default)]
struct Launchers {
    executables: HashMap<PathBuf, Vec<gio::DesktopAppInfo>>,
    packages: HashMap<Package, Vec<gio::DesktopAppInfo>>,
}

impl Launchers {
    fn installed() -> Self {
        let mut launchers = Self::default();
        for entry in gio::AppInfo::all()
            .into_iter()
            .filter_map(|app| app.downcast::<gio::DesktopAppInfo>().ok())
            .filter(|entry| !entry.is_hidden())
        {
            if let Some(package) = launcher_package(&entry) {
                launchers.packages.entry(package).or_default().push(entry);
            } else if let Some(path) = direct_executable(&entry) {
                if let Some(target) = browser_launcher_target(&path) {
                    launchers
                        .executables
                        .entry(target)
                        .or_default()
                        .push(entry.clone());
                }
                launchers.executables.entry(path).or_default().push(entry);
            }
        }
        launchers
    }

    fn matching(&self, path: &Path) -> &[gio::DesktopAppInfo] {
        if let Some(package) = installed_package(path) {
            if let Some(entries) = self.packages.get(&package) {
                if let Package::Flatpak(id) = &package {
                    let primary = format!("{id}.desktop");
                    if let Some(entry) = entries
                        .iter()
                        .find(|entry| entry.id().as_deref() == Some(&primary))
                    {
                        return std::slice::from_ref(entry);
                    }
                }
                return entries;
            }
        }
        self.executables
            .get(path)
            .or_else(|| {
                path.canonicalize()
                    .ok()
                    .and_then(|path| self.executables.get(&path))
            })
            .map_or(&[], Vec::as_slice)
    }
}

fn shared_icon(entries: &[gio::DesktopAppInfo]) -> Option<gio::Icon> {
    let icon = entries.first()?.icon()?;
    entries
        .iter()
        .skip(1)
        .all(|entry| icon.equal(entry.icon().as_ref()))
        .then_some(icon)
}

fn render_icon(theme: Option<&gtk::IconTheme>, icon: &gio::Icon) -> Option<String> {
    let pixbuf = if let Some(file) = icon.downcast_ref::<gio::FileIcon>() {
        gtk::gdk_pixbuf::Pixbuf::from_file_at_scale(file.file().path()?, 32, 32, true).ok()?
    } else {
        theme?
            .lookup_by_gicon(icon, 32, gtk::IconLookupFlags::FORCE_SIZE)?
            .load_icon()
            .ok()?
    };
    let png = pixbuf.save_to_bufferv("png", &[]).ok()?;
    Some(format!("data:image/png;base64,{}", STANDARD.encode(png)))
}

pub struct Labels {
    desktops: Option<Launchers>,
    apps: HashMap<String, AppLabel>,
    launchers_changed: Rc<Cell<bool>>,
    icons_changed: Rc<Cell<bool>>,
    _monitor: gio::AppInfoMonitor,
    theme: Option<gtk::IconTheme>,
    last_theme_check: Instant,
    files: HashMap<PathBuf, gio::FileMonitor>,
}

impl Labels {
    fn new() -> Self {
        let launchers_changed = Rc::new(Cell::new(false));
        let monitor = gio::AppInfoMonitor::get();
        let changed = launchers_changed.clone();
        monitor.connect_changed(move |_| changed.set(true));
        let icons_changed = Rc::new(Cell::new(false));
        let theme = gtk::IconTheme::default();
        if let Some(theme) = &theme {
            let changed = icons_changed.clone();
            theme.connect_changed(move |_| changed.set(true));
        }

        Self {
            desktops: None,
            apps: HashMap::new(),
            launchers_changed,
            icons_changed,
            _monitor: monitor,
            theme,
            last_theme_check: Instant::now(),
            files: HashMap::new(),
        }
    }

    pub fn application(&mut self, executable: &str) -> AppLabel {
        if self.last_theme_check.elapsed() >= Duration::from_secs(5) {
            self.last_theme_check = Instant::now();
            if self
                .theme
                .as_ref()
                .is_some_and(gtk::prelude::IconThemeExt::rescan_if_needed)
            {
                self.icons_changed.set(true);
            }
        }
        if self.launchers_changed.replace(false) {
            self.desktops = None;
            self.files.clear();
            self.apps.clear();
        }
        if self.icons_changed.replace(false) {
            self.apps.clear();
        }

        self.apps
            .entry(executable.to_owned())
            .or_insert_with(|| {
                let entries = self
                    .desktops
                    .get_or_insert_with(Launchers::installed)
                    .matching(Path::new(executable));
                let mut label = AppLabel::default();
                match installed_package(Path::new(executable)) {
                    Some(Package::Flatpak(id)) => label.flatpak_id = Some(id),
                    Some(Package::Snap(instance)) => label.snap_instance = Some(instance),
                    None => {}
                }
                if let [entry] = entries {
                    label.name = Some(entry.name().to_string());
                    label.desktop_id = entry.id().map(|value| value.to_string());
                }
                if let Some(icon) = shared_icon(entries) {
                    if let Some(path) = icon
                        .downcast_ref::<gio::FileIcon>()
                        .and_then(|icon| icon.file().path())
                    {
                        if !self.files.contains_key(&path) {
                            if let Ok(monitor) = gio::File::for_path(&path).monitor_file(
                                gio::FileMonitorFlags::WATCH_MOVES,
                                gio::Cancellable::NONE,
                            ) {
                                let changed = self.icons_changed.clone();
                                monitor.connect_changed(move |_, _, _, _| changed.set(true));
                                self.files.insert(path, monitor);
                            }
                        }
                    }
                    label.icon = render_icon(self.theme.as_ref(), &icon);
                }
                label
            })
            .clone()
    }
}

pub fn destination(remote: &str) -> Option<&'static HostNames> {
    static HOSTS: OnceLock<HashMap<ScopedIp, HostNames>> = OnceLock::new();
    HOSTS
        .get_or_init(|| hosts(&fs::read_to_string(HOSTS_PATH).unwrap_or_default()))
        .get(&endpoint_ip(remote)?)
}

pub fn server(remote: &str) -> String {
    match endpoint_ip(remote) {
        Some((ip, 0)) => ip.to_string(),
        Some((ip, scope)) => format!("{ip}%{scope}"),
        None => remote.to_owned(),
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
    fn shared_executables_require_icon_agreement() {
        let entry = |icon| {
            let keyfile = glib::KeyFile::new();
            keyfile.set_string("Desktop Entry", "Type", "Application");
            keyfile.set_string("Desktop Entry", "Name", "Synthetic launcher");
            keyfile.set_string("Desktop Entry", "Exec", "/bin/ls --color=auto");
            keyfile.set_string("Desktop Entry", "Icon", icon);
            gio::DesktopAppInfo::from_keyfile(&keyfile).unwrap()
        };
        let shared = [entry("fixture-icon"), entry("fixture-icon")];
        assert!(shared_icon(&shared).is_some());
        assert!(shared_icon(&[entry("fixture-icon"), entry("different-icon")]).is_none());
    }

    #[test]
    fn deployment_paths_need_matching_package_metadata() -> std::io::Result<()> {
        let root =
            std::env::temp_dir().join(format!("traffic-icon-packages-{}", std::process::id()));
        let flat = root.join("app/org.example.Fixture/x86_64/stable/deployment");
        let snap = root.join("fixture_test/42");
        fs::create_dir_all(&flat)?;
        fs::create_dir_all(snap.join("meta"))?;
        fs::write(
            flat.join("metadata"),
            "[Application]\nname=org.example.Fixture\n",
        )?;
        fs::write(snap.join("meta/snap.yaml"), "name: fixture\n")?;
        assert!(
            matches!(flatpak_package(&flat.join("files/bin/fixture"), &root),
            Some(Package::Flatpak(id)) if id == "org.example.Fixture")
        );
        assert!(matches!(snap_package(&snap.join("bin/fixture"), &root),
            Some(Package::Snap(id)) if id == "fixture_test"));
        fs::write(
            flat.join("metadata"),
            "[Application]\nname=org.example.Other\n",
        )?;
        fs::write(snap.join("meta/snap.yaml"), "name: other\n")?;
        assert!(flatpak_package(&flat.join("files/bin/fixture"), &root).is_none());
        assert!(snap_package(&snap.join("bin/fixture"), &root).is_none());
        fs::remove_dir_all(root)
    }

    #[test]
    fn desktop_entries_allow_direct_options_and_skip_dispatchers() {
        let entry = |command| {
            let keyfile = glib::KeyFile::new();
            keyfile.set_string("Desktop Entry", "Type", "Application");
            keyfile.set_string("Desktop Entry", "Name", "Synthetic desktop entry");
            keyfile.set_string("Desktop Entry", "Exec", command);
            gio::DesktopAppInfo::from_keyfile(&keyfile).unwrap()
        };
        assert_eq!(
            direct_executable(&entry("/bin/ls --color=auto %f")),
            fs::canonicalize("/bin/ls").ok()
        );
        assert!(direct_executable(&entry("/bin/sh /tmp/helper")).is_none());
    }
}
