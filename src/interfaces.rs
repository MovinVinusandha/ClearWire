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

pub fn snapshot() -> io::Result<BTreeMap<String, (u64, u64)>> {
    counters(&fs::read_to_string("/proc/net/dev")?)
}

#[test]
fn reads_receive_and_transmit_byte_columns() {
    let sample = "header\nheader\n eth0: 1024 2 0 0 0 0 0 0 4096 3 0 0 0 0 0 0";
    assert_eq!(counters(sample).unwrap()["eth0"], (1024, 4096));
}
