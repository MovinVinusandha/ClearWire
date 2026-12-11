#!/usr/bin/env python3
"""Reconcile synthetic scoped history through the production Linux webview and panel."""
import base64
from datetime import datetime
import fcntl
import json
import os
from pathlib import Path
import runpy
import signal
import socket
import sqlite3
import subprocess
import tempfile
import time
from gi.repository import Gio, GLib

ROOT=Path(__file__).resolve().parents[1]
TOOLS=runpy.run_path(str(ROOT/"scripts/history-performance.py"))
RANGE=runpy.run_path(str(ROOT/"scripts/verify-time-range.py"))
OUT=ROOT/"target/interface-scope-review"
BINARY=Path(os.environ.get("CLEARWIRE_UI_BINARY",str(ROOT/"desktop/src-tauri/target/release/traffic-monitor-desktop")))

RECORDER=Path(os.environ.get("CLEARWIRE_RECORDER_BINARY",str(ROOT/"target/release/traffic-monitor")))

def resize(app, width, height):
    app.request('/window/rect',{'width':width,'height':height})
    app.wait(f'innerWidth === {width} && innerHeight === {height}')
    # WebKit automation changes the viewport without invalidating stylesheet
    # media queries. Reload at the target size to verify its rendered layout.
    app.request('/refresh',{})
    app.wait("document.querySelector('.interface-breakdown') || document.querySelector('#network-interfaces-title ~ fieldset input[type=checkbox]:checked')")
    app.js('const done=arguments[arguments.length-1]; requestAnimationFrame(()=>requestAnimationFrame(()=>done(true)))',async_=True)


def main():
    OUT.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="clearwire-scoped-ui-") as temporary:
        work=Path(temporary)
        env=os.environ|{f"XDG_{name.upper()}_HOME":str(work/name) for name in ("state","config","cache","data")}
        env.update(TAURI_AUTOMATION="true",TAURI_WEBVIEW_AUTOMATION="true",WEBKIT_DISABLE_DMABUF_RENDERER="1",GSETTINGS_BACKEND="memory",GDK_BACKEND="x11")
        config=work/"interfaces";config.write_text("manual\ncw-a\ncw-b\n")
        env["CLEARWIRE_INTERFACE_CONFIG"]=str(config)
        db=work/"state/traffic-monitor/usage.sqlite3";db.parent.mkdir(parents=True)
        recorder=subprocess.Popen([str(RECORDER),"record","--db",str(db)],env=env,stderr=subprocess.DEVNULL)
        deadline=time.monotonic()+10
        while time.monotonic()<deadline:
            try:
                with sqlite3.connect(db) as ready:
                    if ready.execute("SELECT COUNT(*) FROM recorder_scope").fetchone()==(1,):break
            except sqlite3.Error:pass
            time.sleep(.05)
        else:raise AssertionError("fixture recorder did not initialize")
        recorder.send_signal(signal.SIGTERM);assert recorder.wait(5)==0
        now=int(time.time());hour=int(datetime.now().replace(minute=0,second=0,microsecond=0).timestamp());sample=max(hour,min(hour+60,now-2))
        with sqlite3.connect(db) as writer:
            writer.execute("DELETE FROM interface_usage")
            writer.executemany("INSERT INTO app_usage(sampled_at,app,remote,received,sent,interface,interface_id,observed_ns,main_selected,service) VALUES(?,?,?,?,?,?,?,?,?,?)",[
                (sample,"Client A","192.0.2.10:443",80000000,1000000,"cw-a","fixture-a",sample*10**9,1,None),
                (sample,"Client A","192.0.2.20:443",20000000,2000000,"cw-b","fixture-b",sample*10**9,0,None),
                (sample,"Only B","192.0.2.30:443",7000000,300000,"cw-b","fixture-b",sample*10**9,0,None),
                (sample,None,"192.0.2.40:443",300,100,"cw-a","fixture-a",sample*10**9,1,None),
                (sample,"service-client","192.0.2.50:443",4000,1000,"cw-b","fixture-b",sample*10**9,0,"system:fixture.service"),
            ])
            writer.executemany("INSERT INTO interface_usage(sampled_at,interface,received,sent,elapsed_ns,main_selected,interface_id) VALUES(?,?,?,?,1000000000,?,?)",[(sample,"cw-a",80010000,1001000,1,"fixture-a"),(sample,"cw-b",27020000,2303000,0,"fixture-b")])
            writer.execute("INSERT OR REPLACE INTO recorder_scope VALUES(1,?,'cw-a cw-b',NULL,NULL,?)",(config.read_text(),now))
        cli={}
        for name,expected in [('cw-a',(1001000,80010000)),('cw-b',(2303000,27020000))]:
            cli[name]=subprocess.check_output([str(RECORDER),'history','--db',str(db),'--from',str(hour),'--to',str(now+1),'--interface',name],text=True)
            fields=cli[name].splitlines()[1].split('\t')
            assert (int(fields[2]),int(fields[1]))==expected,cli[name]
        with socket.socket() as listener:
            listener.bind(("127.0.0.1",0));port=listener.getsockname()[1]
        driver=subprocess.Popen(["WebKitWebDriver","--host=127.0.0.1",f"--port={port}"],env=env)
        app=TOOLS["Desktop"](port,BINARY)
        try:
            time.sleep(.5)
            session=app.request("/session",{"capabilities":{"alwaysMatch":{"webkitgtk:browserOptions":{"binary":str(BINARY),"args":[]}}}})
            app.session="/session/"+session["sessionId"]
            app.wait("document.querySelectorAll('.interface-breakdown').length===2")
            resize(app,1360,900)
            app.wait("document.querySelectorAll('.interface-breakdown li').length===5")
            def shot(name): (OUT/name).write_bytes(base64.b64decode(app.request("/screenshot")))
            shot("summary-two-interfaces.png")
            calendar=app.js("return [...document.querySelectorAll('.source-totals dd')].map(row=>row.title)")
            assert [int(''.join(c for c in value if c.isdigit())) for value in calendar]==[3304000,107030000],calendar
            # Click B -> Client A and verify that its A contribution is excluded.
            app.js("[...document.querySelectorAll('.interface-breakdown')].find(s=>s.querySelector('h3').textContent==='cw-b').querySelector('li button').click()")
            RANGE["totals"](app,2000000,20000000)
            app.js("[...document.querySelectorAll('.traffic-view-controls button')].find(b=>b.textContent==='App Usage').click()")
            app.wait("document.querySelector('#chart-title').textContent==='App Usage'")
            RANGE["totals"](app,2000000,20000000)
            app.js("[...document.querySelectorAll('.traffic-view-controls button')].find(b=>b.textContent==='Map').click()")
            app.wait("document.querySelector('.destination-map') || document.querySelector('canvas')")
            app.wait("JSON.stringify([...document.querySelectorAll('[aria-label=\"Unplotted traffic\"] dd')].map(row=>+row.textContent.replace(/[^\\d]/g,'')))==='[2000000,20000000]'")
            # Change the common preference through the actual Settings command/UI.
            main=app.request("/window")
            app.js("document.querySelector('.settings-trigger').click()")
            app.wait("true")
            deadline=time.monotonic()+10;settings=None
            while time.monotonic()<deadline:
                settings=next((h for h in app.request('/window/handles') if h!=main),None)
                if settings:break
                time.sleep(.1)
            assert settings
            app.request('/window',{'handle':settings})
            app.wait("document.querySelector('#network-interfaces-title')")
            app.wait("[...document.querySelectorAll('label')].some(l=>l.textContent.includes('cw-b') && l.querySelector('input:checked'))")
            resize(app,650,900)
            shot("settings-network-interfaces.png")
            app.js("[...document.querySelectorAll('label')].find(l=>l.textContent.includes('Show panel indicator')).querySelector('input').click()")
            bus=Gio.bus_get_sync(Gio.BusType.SESSION)
            def overview():
                return bus.call_sync("io.traffic_monitor.Panel","/io/traffic_monitor/Panel","io.traffic_monitor.Panel","ReadOverview",GLib.Variant("(a(xx))", ([(hour,now+1)],)),None,Gio.DBusCallFlags.NO_AUTO_START,2000,None).unpack()
            time.sleep(.3)
            panel=overview()
            assert (sum(int(row[1] or 0) for row in panel[2]),sum(int(row[2] or 0) for row in panel[2]))==(3304000,107030000),panel
            with db.open('rb') as lock:
                fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
                with sqlite3.connect(db) as writer:
                    writer.executemany("INSERT INTO interface_usage(sampled_at,interface,received,sent,elapsed_ns,main_selected,interface_id) VALUES(?,?,?,?,1000000000,?,?)",[(int(time.time()),'cw-a',1000,200,1,'fixture-a'),(int(time.time()),'cw-b',3000,400,0,'fixture-b')])
                state=bus.call_sync("io.traffic_monitor.Panel","/io/traffic_monitor/Panel","io.traffic_monitor.Panel","GetState",None,None,Gio.DBusCallFlags.NO_AUTO_START,2000,None).unpack()
                assert '600 B/s' in state[1] and '4 KB/s' in state[1],state
                deadline=time.monotonic()+5
                while time.monotonic()<deadline:
                    if any(sent=='600' and received=='4000' for _,sent,received in overview()[1]):break
                    time.sleep(.1)
                else:raise AssertionError("panel graph did not include the fresh half-open bucket")
            # Remove B; the missing A device stays selected and the last box is protected.
            app.js("[...document.querySelectorAll('#network-interfaces-title ~ fieldset label')].find(l=>l.textContent.includes('cw-b')).querySelector('input').click()")
            app.wait("document.querySelector('input[type=checkbox]:checked:disabled')")
            assert config.read_text()=="manual\ncw-a\n",config.read_text()
            app.js("document.querySelector('[aria-label=\"Close Settings Window\"]').click()")
            deadline=time.monotonic()+5
            while settings in app.request('/window/handles'):
                assert time.monotonic()<deadline,'Settings did not close'
                time.sleep(.05)
            app.request('/window',{'handle':main})
            app.wait("!document.querySelector('.tree-scroll').textContent.includes('Only B')")
            RANGE["totals"](app,1001200,80011000)
            for grouping in ('domain','server','country','application'):
                RANGE['grouping'](app,grouping)
                app.wait("!document.querySelector('.tree-scroll').textContent.includes('Only B')")
                RANGE['totals'](app,1001200,80011000)
            # Compact-size verification keeps the selected intersection usable.
            resize(app,900,650)
            shot('compact.png')
            assert app.js("return document.documentElement.scrollWidth <= innerWidth"),"horizontal overflow"
            resize(app,640,515)
            shot('minimum-size.png')
            axis_layout=app.js("return {grid:getComputedStyle(document.querySelector('.workspace')).gridTemplateColumns,width:innerWidth,media:matchMedia('(max-width:820px)').matches,axes:[...document.querySelectorAll('.x-axis')].map(axis=>[...axis.children].map(label=>({match:label.matches('.x-axis > span:not(:first-child, :last-child)'),text:label.textContent,display:getComputedStyle(label).display})))}")
            assert all(all(label['display']=='none' for label in axis[1:-1]) for axis in axis_layout['axes']),axis_layout
            assert app.js("return document.documentElement.scrollWidth <= innerWidth"),'minimum-size horizontal overflow'
            panel=overview()
            assert sum(int(row[1] or 0) for row in panel[2]) in (1001000,1001200),panel
            (OUT/'results.json').write_text(json.dumps({'cli':cli,'calendar_sent_received':[3304000,107030000],'intersection_sent_received':[2000000,20000000],'map_sent_received':[2000000,20000000],'panel_rate_sent_received':[600,4000],'groupings':['application','domain','server','country']},indent=2))
            print("PASS: panel rates/graph/calendar, tree/calendar/Speed/App Usage/Map, B∩Client A, settings, missing-device retention, and compact layout")
        finally:
            try:app.close()
            finally:driver.terminate();driver.wait(5)

if __name__=='__main__':main()
