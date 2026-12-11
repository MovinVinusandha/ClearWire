use std::{collections::BTreeMap, fs, io};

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

/// Persist the link class alongside each sample so unplugging an adapter
/// does not change which historical samples belong to a group.
pub fn link_class(name: &str) -> Option<&'static str> {
    let link = std::path::Path::new("/sys/class/net").join(name);
    if link.join("wireless").exists() || link.join("phy80211").exists() {
        Some("/wifi")
    } else if link.join("device").exists()
        && fs::read_to_string(link.join("type")).is_ok_and(|kind| kind.trim() == "1")
    {
        Some("/ethernet")
    } else {
        None
    }
}

/// Choose the lowest-metric usable default route in the main routing table.
pub fn main_interface() -> Option<String> {
    let ipv4 = fs::read_to_string("/proc/net/route").unwrap_or_default();
    let ipv6 = fs::read_to_string("/proc/net/ipv6_route").unwrap_or_default();
    preferred_route(&ipv4, &ipv6, |name| link_class(name).is_some()).map(str::to_owned)
}

fn preferred_route<'a>(
    ipv4: &'a str,
    ipv6: &'a str,
    eligible: impl Fn(&str) -> bool,
) -> Option<&'a str> {
    let usable = |flags: &str| u32::from_str_radix(flags, 16).is_ok_and(|flags| flags & 0x201 == 1);
    let v4 = ipv4.lines().skip(1).filter_map(|line| {
        let fields: Vec<_> = line.split_whitespace().collect();
        let [name, "00000000", _, flags, _, _, metric, "00000000", ..] = fields.as_slice() else {
            return None;
        };
        (usable(flags) && eligible(name)).then_some((metric.parse::<u32>().ok()?, *name))
    });
    let v6 = ipv6.lines().filter_map(|line| {
        let fields: Vec<_> = line.split_whitespace().collect();
        let [destination, "00", _, "00", _, metric, _, _, flags, name] = fields.as_slice() else {
            return None;
        };
        (*destination == "00000000000000000000000000000000" && usable(flags) && eligible(name))
            .then_some((u32::from_str_radix(metric, 16).ok()?, *name))
    });
    v4.min().or_else(|| v6.min()).map(|(_, name)| name)
}

#[test]
fn follows_preferred_external_default_route() {
    let v4 = "header\neth0 00000000 00000000 0001 0 0 20 00000000\n               wlan0 00000000 00000000 0001 0 0 10 00000000\n               vpn0 00000000 00000000 0001 0 0 1 00000000";
    let v6 = "00000000000000000000000000000000 00 00000000000000000000000000000000 00 \
              00000000000000000000000000000000 00000001 0 0 00000001 eth0";
    assert_eq!(
        preferred_route(v4, v6, |name| name != "vpn0"),
        Some("wlan0")
    );
    assert_eq!(preferred_route(v4, v6, |name| name == "eth0"), Some("eth0"));
    assert_eq!(preferred_route("", v6, |_| true), Some("eth0"));
    assert_eq!(preferred_route("", "", |_| true), None);
}

pub fn snapshot() -> io::Result<BTreeMap<String, (u64, u64)>> {
    counters(&fs::read_to_string("/proc/net/dev")?)
}

#[test]
fn reads_receive_and_transmit_byte_columns() {
    let sample = "header\nheader\n eth0: 1024 2 0 0 0 0 0 0 4096 3 0 0 0 0 0 0";
    assert_eq!(counters(sample).unwrap()["eth0"], (1024, 4096));
}
