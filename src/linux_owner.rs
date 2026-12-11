//! On-demand inspection of the current network namespace. History stores only
//! the peer and transport, so a live match is evidence about the present.
use std::{
    collections::{BTreeMap, HashMap},
    fs, io,
    net::SocketAddr,
    path::Path,
};

use crate::{history::Transport, linux_apps, linux_process::Process};

pub struct Inspection {
    pub protocol: &'static str,
    pub remote: SocketAddr,
    pub connections: Vec<Connection>,
    pub restricted: bool,
}

pub struct Connection {
    pub local: SocketAddr,
    pub owners: Vec<Owner>,
}

pub struct Owner {
    pub pid: u32,
    pub name: String,
    pub service: Option<Service>,
}

#[derive(Debug, PartialEq, Eq)]
pub struct Service {
    pub name: String,
    pub user: bool,
}

fn service(cgroup: &str) -> Option<Service> {
    // Only recognize service units in systemd's manager hierarchies. In a user
    // hierarchy, user@UID.service is the manager, not the process's user unit.
    let path = cgroup.lines().find_map(|line| line.strip_prefix("0::/"))?;
    let mut components = path.split('/');
    let user = match components.next()? {
        "system.slice" => false,
        "user.slice" => {
            let uid = components
                .next()?
                .strip_prefix("user-")?
                .strip_suffix(".slice")?;
            uid.parse::<u32>().ok()?;
            if components.next()? != format!("user@{uid}.service") {
                return None;
            }
            true
        }
        _ => return None,
    };
    let unit = components.find(|part| !part.ends_with(".slice"))?;
    if !unit.ends_with(".service") || unit == ".service" {
        return None;
    }
    Some(Service {
        name: unit.to_owned(),
        user,
    })
}

/// Keep user-manager instances distinct even when their unit names match.
pub(crate) fn service_identity(cgroup: &str) -> Option<String> {
    let service = service(cgroup)?;
    let manager = if service.user {
        let uid = cgroup
            .lines()
            .find_map(|line| line.strip_prefix("0::/user.slice/user-"))?
            .split_once(".slice/")?
            .0
            .parse::<u32>()
            .ok()?;
        format!("user:{uid}")
    } else {
        "system".to_owned()
    };
    Some(format!("{manager}:{}", service.name))
}

fn read_visible<T>(result: io::Result<T>, restricted: &mut bool) -> Option<T> {
    result
        .map_err(|error| {
            *restricted |= error.kind() == io::ErrorKind::PermissionDenied;
        })
        .ok()
}

fn owners(inodes: impl Iterator<Item = u32>) -> io::Result<(HashMap<u32, Vec<Owner>>, bool)> {
    let mut owners: HashMap<_, Vec<Owner>> = inodes
        .filter(|&inode| inode != 0)
        .map(|inode| (inode, Vec::new()))
        .collect();
    let mut restricted = false;
    if owners.is_empty() {
        return Ok((owners, restricted));
    }
    let systemd = Path::new("/run/systemd/system").is_dir();
    for entry in fs::read_dir("/proc")?.flatten() {
        let Some(pid) = entry
            .file_name()
            .to_str()
            .and_then(|name| name.parse().ok())
        else {
            continue;
        };
        let Some(process) = read_visible(Process::open(&entry.path()), &mut restricted) else {
            continue;
        };
        let Some(descriptors) =
            read_visible(fs::read_dir(process.path().join("fd")), &mut restricted)
        else {
            continue;
        };
        for fd in descriptors.flatten() {
            let Some(Some(inode)) =
                read_visible(Process::socket_inode(&fd.path()), &mut restricted)
            else {
                continue;
            };
            let Some(matches) = owners.get_mut(&inode) else {
                continue;
            };
            if matches.last().is_some_and(|owner| owner.pid == pid) {
                continue;
            }
            let Some(start) = process.start_ticks() else {
                continue;
            };
            let Some(name) = read_visible(process.name(), &mut restricted) else {
                continue;
            };
            let service = if systemd {
                process.cgroup().ok().and_then(|path| service(&path))
            } else {
                None
            };
            if process.start_ticks() == Some(start)
                && Process::socket_inode(&fd.path()).ok().flatten() == Some(inode)
            {
                matches.push(Owner { pid, name, service });
            }
        }
    }
    for matches in owners.values_mut() {
        matches.sort_unstable_by_key(|owner| owner.pid);
    }
    Ok((owners, restricted))
}

pub fn inspect(endpoint: &str) -> io::Result<Inspection> {
    let (address, transport, protocol) = match endpoint.split_once(' ') {
        None => (endpoint, Transport::Tcp, "TCP"),
        Some((address, "TCP")) => (address, Transport::Tcp, "TCP"),
        Some((address, "UDP")) => (address, Transport::Udp, "UDP"),
        Some(_) => {
            return Err(io::Error::new(
                io::ErrorKind::Unsupported,
                "transport protocol",
            ))
        }
    };
    let remote: SocketAddr = address
        .parse()
        .map_err(|_| io::Error::new(io::ErrorKind::InvalidInput, "invalid recorded endpoint"))?;
    let family = if remote.is_ipv4() {
        libc::AF_INET
    } else {
        libc::AF_INET6
    };
    let mut before = BTreeMap::new();
    linux_apps::dump(family as u8, transport, &mut before)?;
    before.retain(|&cookie, socket| {
        cookie != u64::MAX && socket.remote == remote && socket.remote.port() != 0
    });
    let (mut owners, restricted) = owners(before.values().map(|socket| socket.inode))?;
    let mut after = BTreeMap::new();
    if !before.is_empty() {
        linux_apps::dump(family as u8, transport, &mut after)?;
    }
    let mut connections: Vec<_> = before
        .into_iter()
        .filter(|(cookie, socket)| {
            after.get(cookie).is_some_and(|later| {
                later.inode == socket.inode
                    && later.local == socket.local
                    && later.remote == socket.remote
            })
        })
        .map(|(_, socket)| Connection {
            local: socket.local,
            owners: owners.remove(&socket.inode).unwrap_or_default(),
        })
        .collect();
    connections.sort_unstable_by_key(|connection| connection.local);
    Ok(Inspection {
        protocol,
        remote,
        connections,
        restricted,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn service_identity_includes_the_manager_and_user_uid() {
        assert_eq!(
            service_identity("0::/system.slice/example.service"),
            Some("system:example.service".into())
        );
        for uid in [1000, 1001] {
            assert_eq!(
                service_identity(&format!(
                    "0::/user.slice/user-{uid}.slice/user@{uid}.service/app.slice/example.service"
                )),
                Some(format!("user:{uid}:example.service"))
            );
        }
        assert!(service_identity("0::/user.slice/user-1000.slice/session-1.scope").is_none());
    }

    #[test]
    fn rejects_unsupported_transport_and_invalid_addresses_before_lookup() {
        assert!(matches!(inspect("127.0.0.1:1234 SCTP"), Err(error)
            if error.kind() == io::ErrorKind::Unsupported));
        assert!(matches!(inspect("localhost:1234"), Err(error)
            if error.kind() == io::ErrorKind::InvalidInput));
    }

    #[test]
    fn recognizes_systemd_services_and_ignores_scopes_and_slices() {
        for (path, name, user) in [
            ("/system.slice/example.service", "example.service", false),
            (
                "/system.slice/example.slice/worker@one.service/child",
                "worker@one.service",
                false,
            ),
            (
                "/user.slice/user-1000.slice/user@1000.service/app.slice/example.service",
                "example.service",
                true,
            ),
        ] {
            assert_eq!(
                service(&format!("0::{path}")),
                Some(Service {
                    name: name.into(),
                    user
                })
            );
        }
        for path in [
            "/user.slice/user-1000.slice/user@1000.service",
            "/user.slice/user-1000.slice/user@1000.service/app.slice/browser.scope/example.service",
            "/user.slice/user-1000.slice/session-4.scope",
            "/user.slice/user-1000.slice/user@1001.service/example.service",
            "/container/example.service",
        ] {
            assert_eq!(service(&format!("0::{path}")), None);
        }
    }
}
