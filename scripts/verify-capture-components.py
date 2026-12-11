#!/usr/bin/env python3
"""Security/data validation checks; not a graphical authorization acceptance test."""
from pathlib import Path
import runpy
import tempfile
import xml.etree.ElementTree as ET
ROOT = Path(__file__).resolve().parents[1]
module = runpy.run_path(str(ROOT/'packaging/capture/traffic-monitor-capture-control'))
parse = module['preference']
assert parse(b'main\n') == 'main\n'
assert parse(b'manual\ncw-b\ncw-a\ncw-b\n') == 'manual\ncw-a\ncw-b\n'
for text in (b'',b'manual\n',b'main\ncw-a\n',b'manual\n../secret\n',b'manual\nname:bad\n',b'manual\nname\\bad\n',b'manual\nlo\x00\n', b'manual\n' + b'\n'.join(f'v{i}'.encode() for i in range(65))):
    try:
        parse(text)
    except (ValueError, UnicodeError):
        pass
    else:
        raise AssertionError(f'accepted invalid preference {text!r}')
with tempfile.TemporaryDirectory() as directory:
    target = Path(directory)/'not-a-package-component'
    target.write_text('data')
    try:
        module['trusted'](target)
    except RuntimeError:
        pass
    else:
        raise AssertionError('accepted a user-writable component')
policy=ET.parse(ROOT/'packaging/capture/io.traffic_monitor.capture.policy').getroot()
action=policy.find('action')
assert action.find('defaults/allow_active').text == 'auth_admin'
assert action.find('defaults/allow_inactive').text == 'no'
assert action.find('annotate').text == '/usr/libexec/traffic-monitor/traffic-monitor-capture-control'
print('PASS: bounded preference validation, canonical scope, untrusted-path rejection, narrow polkit policy (no graphical activation claimed)')
