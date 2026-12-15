#!/usr/bin/env python3
"""Exercise login startup Settings against an isolated fake user-service manager.

Run in a graphical Linux session with PyGObject/WebKitWebDriver after a release build.
No host service, login preference, or real history is changed.
"""
import argparse
import json
import os
from pathlib import Path
import runpy
import signal
import socket
import subprocess
import tempfile
import time

ROOT = Path(__file__).resolve().parents[1]
TOOLS = runpy.run_path(str(ROOT / 'scripts/history-performance.py'))
PANEL = runpy.run_path(str(ROOT / 'scripts/verify-panel.py'))

FAKE = '''#!/usr/bin/python3
import fcntl,json,os,signal,subprocess,sys
from pathlib import Path
p=Path(os.environ['CLEARWIRE_TEST_SERVICE'])
s=json.loads(p.read_text());a=sys.argv[3:];s['calls'].append(a)
code=0;output=''
if a[0]=='show':
 path=s.get('path','/usr/lib/systemd/user/traffic-monitor.service')
 active='failed' if s.get('failed') else ('active' if s['active'] else 'inactive')
 enabled='enabled' if s['enabled'] else 'disabled'
 output=f'LoadState=loaded\\nFragmentPath={path}\\nActiveState={active}\\nUnitFileState={enabled}'
elif a[0]=='enable': s['enabled']=True
elif a[0]=='disable': s['enabled']=False
elif a[0]=='start':
 if s.get('fail_start'): print('Synthetic start failure',file=sys.stderr);code=1
 else:
  db=Path(os.environ['XDG_STATE_HOME'])/'traffic-monitor/usage.sqlite3'
  db.parent.mkdir(parents=True,exist_ok=True)
  with db.open('ab') as lock:
   fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
   s['pid']=subprocess.Popen(['/usr/bin/sleep','30'],pass_fds=(lock.fileno(),),
     stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL).pid
  s['active']=True
elif a[0]=='stop':
 if s.get('pid'): os.kill(s.pop('pid'), signal.SIGTERM)
 s['active']=False
else: raise RuntimeError(a)
p.write_text(json.dumps(s));print(output);sys.exit(code)
'''


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--binary', type=Path, default=ROOT / 'desktop/src-tauri/target/release/traffic-monitor-desktop')
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix='clearwire-startup-') as directory:
        work = Path(directory)
        manager = work / 'systemctl'; manager.write_text(FAKE); manager.chmod(0o755)
        state = work / 'service.json'
        state.write_text(json.dumps(dict(enabled=False, active=False, calls=[])))
        env = os.environ | {f'XDG_{key.upper()}_HOME': str(work / key) for key in ('config', 'data', 'state', 'cache')}
        env.update(PATH=str(work) + ':' + os.environ['PATH'], CLEARWIRE_TEST_SERVICE=str(state),
                   TAURI_AUTOMATION='true', TAURI_WEBVIEW_AUTOMATION='true', WEBKIT_DISABLE_DMABUF_RENDERER='1')
        with socket.socket() as sock:
            sock.bind(('127.0.0.1', 0)); port = sock.getsockname()[1]
        driver = subprocess.Popen(['WebKitWebDriver', '--host=127.0.0.1', f'--port={port}'], env=env)
        app = TOOLS['Desktop'](port, args.binary)
        try:
            time.sleep(.5)
            session = app.request('/session', {'capabilities': {'alwaysMatch': {
                'webkitgtk:browserOptions': {'binary': str(args.binary), 'args': []}}}})
            app.session = '/session/' + session['sessionId']
            app.wait("document.querySelector('.settings-trigger')")
            main_window = app.request('/window')

            def open_settings():
                app.js("document.querySelector('.settings-trigger').click()")
                handle = PANEL['until'](lambda: [h for h in app.request('/window/handles') if h != main_window], bool)[0]
                app.request('/window', {'handle': handle})
                app.wait("document.querySelector('#recording-login-startup:not(:disabled)')")

            def click():
                app.js("document.querySelector('#recording-login-startup').click()")
                app.wait("document.querySelector('#recording-login-startup:not(:disabled)')")

            open_settings()
            assert not app.js("return document.querySelector('#recording-login-startup').checked")
            def record(label):
                app.js("document.querySelector('.recording-button').click()")
                app.wait(f"document.querySelector('.recording-button:not(:disabled)')?.textContent.trim() === {label!r}")

            record('Stop recording')
            assert not json.loads(state.read_text())['enabled']
            record('Record now')
            assert not json.loads(state.read_text())['enabled']
            click()
            first = json.loads(state.read_text())
            assert first['enabled'] and first['active']
            mutations = [a[0] for a in first['calls'] if a[0] in ('daemon-reload', 'enable', 'start', 'disable', 'stop')]
            assert mutations == ['start', 'stop', 'enable', 'start'], mutations
            first.update(active=False, failed=True); state.write_text(json.dumps(first))
            app.wait("document.querySelector('.recording-error')?.textContent.includes('Recorder is starting or failed')")
            recovered = json.loads(state.read_text()); recovered.update(active=True, failed=False); state.write_text(json.dumps(recovered))
            app.wait("[...document.querySelectorAll('[role=status]')].some(e=>e.textContent.includes('Recording service running')) && !document.querySelector('.recording-error')")
            click()
            second = json.loads(state.read_text())
            assert not second['enabled'] and second['active']
            assert sum(a[0] == 'stop' for a in second['calls']) == 1
            os.kill(second.pop('pid'), signal.SIGTERM)
            second.update(active=False, fail_start=True); state.write_text(json.dumps(second))
            click()
            app.wait("document.querySelector('.recording-error')?.textContent.includes('Synthetic start failure')")
            assert app.js("return document.querySelector('#recording-login-startup').checked")
            app.js("document.querySelector('[aria-label=\"Close Settings Window\"]').click()")
            PANEL['until'](lambda: app.request('/window/handles'), lambda handles: handles == [main_window])
            app.request('/window', {'handle': main_window})
            open_settings()
            assert app.js("return document.querySelector('#recording-login-startup').checked")
            # A custom unit is shown but never modified through this packaged-service control.
            app.js("document.querySelector('[aria-label=\"Close Settings Window\"]').click()")
            PANEL['until'](lambda: app.request('/window/handles'), lambda handles: handles == [main_window])
            custom = json.loads(state.read_text()); custom['path']='/tmp/custom/traffic-monitor.service'; state.write_text(json.dumps(custom))
            app.request('/window', {'handle': main_window})
            app.js("document.querySelector('.settings-trigger').click()")
            handle=PANEL['until'](lambda:[h for h in app.request('/window/handles') if h!=main_window],bool)[0]
            app.request('/window', {'handle': handle})
            app.wait("document.querySelector('#recording-login-startup:disabled') && document.querySelector('.recording-error')?.textContent.includes('custom or masked units')")
            print('PASS: enable/start ordering, disable without stop, partial failure, live failure refresh, persisted state and custom-unit guard.', flush=True)
        finally:
            pid = json.loads(state.read_text()).get('pid')
            if pid:
                try: os.kill(pid, signal.SIGTERM)
                except ProcessLookupError: pass
            try: app.close()
            finally: driver.terminate(); driver.wait(timeout=10)


if __name__ == '__main__':
    main()
