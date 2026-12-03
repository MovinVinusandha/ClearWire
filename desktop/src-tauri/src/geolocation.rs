use std::{
    collections::HashMap,
    fs::File,
    io::{self, BufRead, BufReader},
    net::IpAddr,
    path::Path,
    sync::{Arc, Mutex},
};

use serde::Serialize;

use crate::labels::endpoint_ip;

const COUNTRY_FILE: &str = "dbip-country-lite.csv";
const CITY_FILE: &str = "dbip-city-lite.mmdb";

#[derive(Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum DatabaseStatus {
    Ready,
    Missing,
    Invalid,
}

#[derive(Clone, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Location {
    Country {
        code: String,
    },
    City {
        code: String,
        name: String,
        latitude: f64,
        longitude: f64,
    },
    Private,
    Loopback,
    LinkLocal,
    Unresolved,
}

struct Block {
    first: IpAddr,
    last: IpAddr,
    code: [u8; 2],
}

pub struct Countries(Vec<Block>);

impl Countries {
    fn parse(reader: impl BufRead) -> io::Result<Self> {
        fn invalid() -> io::Error {
            io::Error::new(io::ErrorKind::InvalidData, "invalid DB-IP Country Lite CSV")
        }

        let mut blocks = Vec::new();
        for line in reader.lines() {
            let line = line?;
            let mut fields = line.split(',').map(|field| field.trim().trim_matches('"'));
            let first = fields.next().and_then(|field| field.parse::<IpAddr>().ok());
            let last = fields.next().and_then(|field| field.parse::<IpAddr>().ok());
            let code = fields
                .next()
                .and_then(|field| <[u8; 2]>::try_from(field.as_bytes()).ok());
            let (Some(first), Some(last), Some(code)) = (first, last, code) else {
                return Err(invalid());
            };
            if first.is_ipv4() != last.is_ipv4()
                || first > last
                || !code.iter().all(u8::is_ascii_uppercase)
                || fields.next().is_some()
            {
                return Err(invalid());
            }
            blocks.push(Block { first, last, code });
        }
        blocks.sort_unstable_by_key(|block| block.first);
        if blocks.is_empty() || blocks.windows(2).any(|pair| pair[0].last >= pair[1].first) {
            return Err(invalid());
        }
        Ok(Self(blocks))
    }

    fn lookup(&self, ip: IpAddr) -> Option<String> {
        let index = self.0.partition_point(|block| block.first <= ip);
        let block = self.0.get(index.checked_sub(1)?)?;
        (ip <= block.last && block.code != *b"ZZ")
            .then(|| String::from_utf8_lossy(&block.code).into_owned())
    }
}

impl Location {
    pub fn country_group(&self) -> Option<&str> {
        match self {
            Self::City { code, .. } | Self::Country { code } => Some(code),
            Self::Private | Self::Loopback | Self::LinkLocal => Some("local"),
            Self::Unresolved => None,
        }
    }
}

pub struct Databases {
    locations: Mutex<HashMap<IpAddr, Location>>,
    countries: Option<Countries>,
    cities: Option<maxminddb::Reader<Vec<u8>>>,
    pub status: DatabaseStatus,
}

pub fn database(path: Option<&Path>, retry_unavailable: bool) -> Arc<Databases> {
    static DATABASE: Mutex<Option<Arc<Databases>>> = Mutex::new(None);
    let mut cached = DATABASE
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    if let Some(database) = &*cached {
        if !retry_unavailable || matches!(database.status, DatabaseStatus::Ready) {
            return Arc::clone(database);
        }
    }
    let database = Arc::new(load_database(path));
    *cached = Some(Arc::clone(&database));
    database
}

fn load_database(path: Option<&Path>) -> Databases {
    let mut status = DatabaseStatus::Missing;
    let mut countries = None;
    let mut cities = None;
    if let Some(path) = path {
        match File::open(path.join(COUNTRY_FILE))
            .and_then(|file| Countries::parse(BufReader::new(file)))
        {
            Ok(data) => countries = Some(data),
            Err(error) if error.kind() == io::ErrorKind::NotFound => {}
            Err(_) => status = DatabaseStatus::Invalid,
        }
        match std::fs::read(path.join(CITY_FILE)) {
            Ok(data) => match maxminddb::Reader::from_source(data) {
                Ok(data) => cities = Some(data),
                Err(_) => status = DatabaseStatus::Invalid,
            },
            Err(error) if error.kind() == io::ErrorKind::NotFound => {}
            Err(_) => status = DatabaseStatus::Invalid,
        }
    } else {
        status = DatabaseStatus::Invalid;
    }
    if countries.is_some() || cities.is_some() {
        status = DatabaseStatus::Ready;
    }
    Databases {
        locations: Mutex::default(),
        countries,
        cities,
        status,
    }
}

fn city_location(database: &maxminddb::Reader<Vec<u8>>, ip: IpAddr) -> Option<Location> {
    let city: maxminddb::geoip2::City = database.lookup(ip).ok()?.decode().ok()??;
    let code = city.country.iso_code.filter(|code| {
        code.len() == 2 && *code != "ZZ" && code.bytes().all(|byte| byte.is_ascii_uppercase())
    })?;
    match (
        city.city.names.english,
        city.location.latitude,
        city.location.longitude,
    ) {
        (Some(name), Some(latitude), Some(longitude))
            if !name.trim().is_empty()
                && (-90.0..=90.0).contains(&latitude)
                && (-180.0..=180.0).contains(&longitude) =>
        {
            Some(Location::City {
                code: code.into(),
                name: name.into(),
                latitude,
                longitude,
            })
        }
        _ => Some(Location::Country { code: code.into() }),
    }
}

pub fn locate(remote: &str, databases: &Databases) -> Location {
    let Some((address, _)) = endpoint_ip(remote) else {
        return Location::Unresolved;
    };
    let address = address.to_canonical();
    let mut cache = databases
        .locations
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    if let Some(location) = cache.get(&address) {
        return location.clone();
    }
    let location = locate_ip(address, databases);
    if cache.len() >= 16384 {
        cache.clear();
    }
    cache.insert(address, location.clone());
    location
}

pub fn locate_ip(address: IpAddr, databases: &Databases) -> Location {
    let ip = address.to_canonical();
    match ip {
        ip if ip.is_loopback() => return Location::Loopback,
        IpAddr::V4(ip) if ip.is_link_local() => return Location::LinkLocal,
        IpAddr::V6(ip) if ip.is_unicast_link_local() => return Location::LinkLocal,
        IpAddr::V4(ip) if ip.is_private() || matches!(ip.octets(), [100, 64..=127, ..]) => {
            return Location::Private
        }
        IpAddr::V6(ip) if ip.is_unique_local() => return Location::Private,
        ip if ip.is_unspecified() || ip.is_multicast() => return Location::Unresolved,
        _ => {}
    }
    if let Some(location) = databases
        .cities
        .as_ref()
        .and_then(|database| city_location(database, ip))
    {
        return location;
    }
    match databases
        .countries
        .as_ref()
        .and_then(|database| database.lookup(ip))
    {
        Some(code) => Location::Country { code },
        None => Location::Unresolved,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn explicit_lookup_retries_a_missing_database() -> io::Result<()> {
        let suffix = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let directory = std::env::temp_dir().join(format!("traffic-monitor-geo-{suffix}"));
        std::fs::create_dir(&directory)?;

        let initial = database(Some(&directory), false);
        std::fs::write(directory.join(COUNTRY_FILE), "192.0.2.10,192.0.2.10,US\n")?;
        let cached = database(Some(&directory), false);
        let retried = database(Some(&directory), true);
        let later = database(Some(&directory), false);
        std::fs::remove_dir_all(directory)?;

        assert!(matches!(initial.status, DatabaseStatus::Missing));
        assert!(Arc::ptr_eq(&cached, &initial));
        assert!(matches!(retried.status, DatabaseStatus::Ready));
        assert!(Arc::ptr_eq(&later, &retried));
        assert!(
            matches!(locate("192.0.2.10:443", &later), Location::Country { code } if code == "US")
        );
        Ok(())
    }

    #[test]
    fn country_ranges_and_local_addresses() {
        let data = Countries::parse(
            &b"2001:db8::1,2001:db8::2,JP\n192.0.2.10,192.0.2.19,US\n192.0.2.20,192.0.2.21,ZZ\n"[..],
        )
        .unwrap();
        let databases = Databases {
            locations: Mutex::default(),
            countries: Some(data),
            cities: None,
            status: DatabaseStatus::Ready,
        };
        for (endpoint, expected) in [
            ("192.0.2.10:443", "US"),
            ("192.0.2.19:443 UDP", "US"),
            ("[::ffff:192.0.2.10]:443", "US"),
            ("[2001:db8::2]:443 UDP", "JP"),
        ] {
            assert!(
                matches!(locate(endpoint, &databases), Location::Country { code } if code == expected)
            );
        }
        for endpoint in [
            "192.0.2.9:443",
            "192.0.2.20:443",
            "[2001:db8::3]:443",
            "invalid",
        ] {
            assert!(matches!(locate(endpoint, &databases), Location::Unresolved));
        }
        assert!(matches!(
            locate("127.0.0.1:443", &databases),
            Location::Loopback
        ));
        assert!(matches!(
            locate("[::ffff:10.0.0.2]:443", &databases),
            Location::Private
        ));
        assert!(matches!(
            locate("100.64.0.1:443", &databases),
            Location::Private
        ));
        assert!(matches!(
            locate("[fd00::1]:443", &databases),
            Location::Private
        ));
        assert!(matches!(
            locate("[fe80::1%3]:443", &databases),
            Location::LinkLocal
        ));
        assert!(matches!(
            locate("169.254.2.3:443", &databases),
            Location::LinkLocal
        ));
        assert!(
            Countries::parse(&b"192.0.2.0,192.0.2.2,US\n192.0.2.2,192.0.2.3,JP\n"[..]).is_err()
        );
    }
}
