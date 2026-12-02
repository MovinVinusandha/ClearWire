#!/usr/bin/env python3
"""Create a disposable recording and IP lookup for the offline map."""
import argparse
import sqlite3
from datetime import datetime, timezone
from pathlib import Path
from shutil import copyfile


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path, help="an empty temporary directory")
    parser.add_argument("--europe", action="store_true", help="use the synthetic European city visual fixture")
    args = parser.parse_args()
    root = args.directory.resolve()
    root.mkdir(parents=True, exist_ok=True)
    if any(root.iterdir()):
        parser.error("the fixture directory must be empty")
    state = root / "state" / "traffic-monitor"
    data = root / "data" / "io.traffic-monitor.desktop"
    state.mkdir(parents=True)
    data.mkdir(parents=True)
    start = 1796126400
    end = start + 12
    app = "atlas-demo" if args.europe else "atlas"
    alpha = f"/synthetic/bin/{app}"
    with sqlite3.connect(state / "usage.sqlite3") as db:
        db.executescript("""
            CREATE TABLE app_usage (sampled_at INTEGER NOT NULL, app TEXT, remote TEXT NOT NULL,
                                    received INTEGER, sent INTEGER, executable TEXT, transport INTEGER NOT NULL);
            CREATE INDEX app_usage_time ON app_usage (sampled_at);
            CREATE TABLE interface_usage (sampled_at INTEGER NOT NULL, interface TEXT NOT NULL,
                                          received INTEGER, sent INTEGER);
            CREATE INDEX interface_usage_name_time ON interface_usage (interface, sampled_at);
        """)
        db.executemany("INSERT INTO app_usage VALUES (?, ?, ?, ?, ?, ?, ?)", [
            (start - 1, app, "192.0.2.10:443", 9000, 9000, alpha, 6),
            (start, app, "192.0.2.10:443", 4200, 2400, alpha, 6),
            (start + 1, app, "192.0.2.10:443", 750, 450, alpha, 17),
            (start + 2, app, "[2001:db8::42]:8443", 3150, 1250, alpha, 17),
            (start + 3, app, "10.0.0.4:8000", 140, 70, alpha, 6),
            (start + 4, app, "127.0.0.1:9000", 210, 120, alpha, 6),
            (start + 5, app, "[fe80::2%3]:5353", 90, 60, alpha, 17),
            (start + 6, app, "203.0.113.9:443", 410, 200, alpha, 6),
            (start + 6, "beacon", "192.0.2.10:443", 1100, 321, "/synthetic/bin/beacon", 6),
            (end, app, "192.0.2.10:443", 8000, 8000, alpha, 6),
        ])
        if args.europe:
            # IPs .20–.32 represent Manchester, London, Copenhagen, Amsterdam, Brussels,
            # Berlin, Munich, Prague, Zurich, Milan, Marseille, Madrid, and Paris.
            db.executemany("INSERT INTO app_usage VALUES (?, ?, ?, ?, ?, ?, ?)", [
                (start + offset % 12, app, f"192.0.2.{offset}:443",
                 (2048 - offset * 27) * 1024, (760 - offset * 11) * 1024, alpha, 6)
                for offset in range(20, 33)
            ])
            db.execute("INSERT INTO app_usage VALUES (?, ?, ?, ?, ?, ?, ?)",
                       (start + 9, app, "192.0.2.10:443", 812 * 1024, 295 * 1024, alpha, 6))
            db.execute("INSERT INTO app_usage VALUES (?, ?, ?, ?, ?, ?, ?)",
                       (start + 10, app, "[2001:db8::42]:8443", 1750 * 1024, 511 * 1024, alpha, 17))
        db.execute("INSERT INTO interface_usage VALUES (?, 'eth-test', 12000, 6500)", (start,))
    if args.europe:
        copyfile(Path(__file__).with_name("fixtures") / "synthetic-europe.mmdb", data / "dbip-city-lite.mmdb")
        print("Synthetic coordinates for Device Location: latitude 46.9, longitude 2.4")
    else:
        (data / "dbip-country-lite.csv").write_text(
            "192.0.2.10,192.0.2.10,US\n2001:db8::42,2001:db8::42,JP\n", encoding="utf-8"
        )
    print(f"UTC range [{start}, {end})")
    for timestamp in (start, end):
        print(datetime.fromtimestamp(timestamp, timezone.utc).strftime("%Y-%m-%d %H:%M:%S"))
    print(f"XDG_STATE_HOME={state.parent}")
    print(f"XDG_DATA_HOME={data.parent}")


if __name__ == "__main__":
    main()
