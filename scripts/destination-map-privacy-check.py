#!/usr/bin/env python3
"""Check the production desktop's opt-in public IP lookup in an offline session."""
import argparse
import os
import runpy
import subprocess
import sys
import tempfile
import time
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parent
Desktop = runpy.run_path(str(SCRIPTS / "history-performance.py"))["Desktop"]
PROVIDERS = ["https://api64.ipify.org/", "https://api.ipify.org/"]


def check(desktop):
    def click(selector):
        desktop.js("document.querySelector(arguments[0]).click()", selector)

    def probe():
        assert desktop.js("""return !performance.getEntriesByType('resource')
            .some(({name}) => new URL(name).protocol === 'https:')""")
        desktop.js("""
            window.lookupCalls = [];
            const original = window.fetch.bind(window);
            window.fetch = (resource, options) => {
                const url = new URL(resource.url ?? resource, location.href);
                if (url.protocol !== 'https:') return original(resource, options);
                lookupCalls.push([url.href, options?.method ?? 'GET', options?.body ?? null]);
                if (window.reply && url.hostname === 'api.ipify.org') {
                    return Promise.resolve(new Response(window.reply));
                }
                return Promise.reject(new TypeError('Offline'));
            };
        """)

    def switch(handle):
        desktop.request("/window", {"handle": handle})

    def open_map():
        desktop.wait("document.querySelector('.range-trigger')")
        probe()
        click(".range-trigger")
        desktop.wait("document.querySelector('#time-range:popover-open .apply:enabled')")
        desktop.js("""
            document.querySelector('#period-from').value = '2026-12-01 12:00:00';
            document.querySelector('#period-to').value = '2026-12-01 12:00:12';
            document.querySelector('.range-form').requestSubmit();
        """)
        desktop.wait("document.querySelector('.active-period dl')?.title === '[1796126400, 1796126412)'")
        click(".traffic-view-controls button:last-child")
        desktop.wait("document.querySelector('.map-pin')")
        assert desktop.js("return lookupCalls") == []

    detect = '[aria-describedby="device-detection-provider"]'
    expected = [[provider, "GET", None] for provider in PROVIDERS]
    desktop.open()
    open_map()
    assert desktop.js("return !document.querySelector('.map-device')")
    assert desktop.js("return document.querySelectorAll('.map-pin').length === 2")
    main = desktop.request("/window")
    click(".settings-trigger")
    for _ in range(100):
        windows = set(desktop.request("/window/handles")) - {main}
        if windows:
            break
        time.sleep(0.05)
    settings, = windows
    switch(settings)
    desktop.wait("document.querySelector('#device-location')")
    probe()
    assert desktop.js("return lookupCalls") == []
    click(detect)
    desktop.wait("document.querySelector('#device-location [role=status]')?.textContent.includes('unreachable')")
    assert desktop.js("return lookupCalls") == expected
    switch(main)
    assert desktop.js("return lookupCalls") == []
    assert desktop.js("return document.querySelectorAll('.map-pin').length === 2")

    switch(settings)
    desktop.js("document.querySelector('[name=publicIp]').value = '192.0.2.10'; lookupCalls.length = 0")
    click("#device-location form button[type=submit]")
    switch(main)
    desktop.wait("document.querySelector('.map-device')")
    switch(settings)
    assert desktop.js("return lookupCalls") == []
    click("#device-location summary")
    click(".map-origin-settings button[type=button]")
    switch(main)
    desktop.wait("!document.querySelector('.map-device')")
    switch(settings)

    desktop.js("window.reply = '192.0.2.10'; lookupCalls.length = 0")
    click(detect)
    switch(main)
    desktop.wait("document.querySelector('.map-device') && document.querySelector('.map-connections path')")
    switch(settings)
    assert desktop.js("return lookupCalls") == expected
    desktop.close()

    desktop.open()
    open_map()
    desktop.wait("document.querySelector('.map-device') && document.querySelector('.map-connections path')")
    assert desktop.js("return lookupCalls") == []


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("desktop", type=Path)
    parser.add_argument("--driver", default="tauri-driver")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="traffic-map-privacy-") as directory:
        root = Path(directory)
        subprocess.run([sys.executable, str(SCRIPTS / "destination-map-fixture.py"), directory], check=True)
        env = os.environ | {
            f"XDG_{part.upper()}_HOME": str(root / part)
            for part in ("state", "data", "config", "cache")
        }
        desktop = Desktop(4751, args.desktop.resolve())
        with subprocess.Popen([args.driver, "--port", "4751", "--native-port", "4752"], env=env) as driver:
            try:
                time.sleep(1)
                check(desktop)
                print("Map privacy check passed.")
            finally:
                try:
                    desktop.close()
                finally:
                    driver.terminate()


if __name__ == "__main__":
    main()
