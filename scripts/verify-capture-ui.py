#!/usr/bin/env python3
"""Real runtime-status screenshots; this does not approve a polkit dialog."""
import argparse
import base64
import os
from pathlib import Path
import runpy
import socket
import subprocess
import time
ROOT=Path(__file__).resolve().parents[1]
Desktop=runpy.run_path(str(ROOT/'scripts/history-performance.py'))['Desktop']
p=argparse.ArgumentParser();p.add_argument('--state',required=True);p.add_argument('--output',type=Path,required=True);args=p.parse_args()
with socket.socket() as sock:sock.bind(('127.0.0.1',0));port=sock.getsockname()[1]
env=os.environ|dict(TAURI_AUTOMATION='true',TAURI_WEBVIEW_AUTOMATION='true',WEBKIT_DISABLE_DMABUF_RENDERER='1',GSETTINGS_BACKEND='memory',GDK_BACKEND='x11')
driver=subprocess.Popen(['WebKitWebDriver','--host=127.0.0.1',f'--port={port}'],env=env)
app=Desktop(port,Path('/usr/bin/traffic-monitor-desktop'))
try:
    deadline=time.monotonic()+10
    while True:
        try:
            with socket.create_connection(('127.0.0.1',port),timeout=.2):break
        except OSError:
            assert driver.poll() is None,'WebKitWebDriver exited before listening'
            assert time.monotonic()<deadline,'WebKitWebDriver did not listen'
            time.sleep(.05)
    result=app.request('/session',{'capabilities':{'alwaysMatch':{'webkitgtk:browserOptions':{'binary':'/usr/bin/traffic-monitor-desktop','args':[]}}}})
    app.session='/session/'+result['sessionId']
    app.wait("document.querySelector('.settings-trigger')")
    if args.state=='active':
        app.wait("document.querySelector('.interface-breakdown')?.textContent.includes('Python') || document.querySelector('.interface-breakdown li')")
        args.output.mkdir(parents=True,exist_ok=True)
        (args.output/'selected-application.png').write_bytes(base64.b64decode(app.request('/screenshot')))
        ranges=runpy.run_path(str(ROOT/'scripts/verify-time-range.py'))
        since=int(Path(os.environ['CLEARWIRE_INTERFACE_CONFIG']).with_name('per-app-capture').read_text())
        ranges['clock'](app,since-1)
        app.wait("[...document.querySelectorAll('.capture-empty')].some(row=>row.textContent.includes('No per-app data was recorded for this period.'))")
        app.wait("[...document.querySelectorAll('.total-exact')].some(row=>+row.textContent.replace(/[^\\d]/g,'')>0)")
        (args.output/'older-adapter-only-history.png').write_bytes(base64.b64decode(app.request('/screenshot')))
        ranges['clock'](app,int(time.time()))
        app.wait("document.querySelector('.interface-breakdown li')")

    if args.state=='off':
        app.wait("document.querySelector('.capture-empty button')")
        app.js("document.querySelector('.capture-empty button').click()")
    else:
        app.js("document.querySelector('.settings-trigger').click()")
    main=app.request('/window');deadline=time.monotonic()+10
    while True:
        settings=next((h for h in app.request('/window/handles') if h!=main),None)
        if settings:break
        assert time.monotonic()<deadline
        time.sleep(.1)
    app.request('/window',{'handle':settings})
    app.request('/window/rect',{'width':700,'height':1000})
    app.request('/refresh',{})
    if args.state=='off':
        app.wait("location.hash==='#per-app-capture' && document.activeElement.id==='per-app-capture'")
    app.wait(f"document.querySelector('#per-app-capture')?.dataset.captureState === {args.state!r}")
    if args.state=='active':
        app.wait("document.querySelector('#per-app-capture').textContent.includes('Your applications and user services')")
    if args.state in ('failed','missing'):
        app.js("const details=document.querySelector('#per-app-capture details');if(details)details.open=true")
    app.js("document.querySelector('#per-app-capture').scrollIntoView({block:'center'})")
    app.js('const done=arguments[arguments.length-1];requestAnimationFrame(()=>requestAnimationFrame(()=>done(true)))',async_=True)
    args.output.mkdir(parents=True,exist_ok=True)
    (args.output/f'settings-{args.state}.png').write_bytes(base64.b64decode(app.request('/screenshot')))
    print(f'PASS: real {args.state} runtime status rendered; no graphical authorization acceptance claimed')
finally:
    try:app.close()
    finally:driver.terminate();driver.wait(5)
