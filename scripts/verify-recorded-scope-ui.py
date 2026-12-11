#!/usr/bin/env python3
"""Compare a completed synthetic capture with independent SQL, CLI and installed UI."""
import argparse
import base64
from datetime import datetime
import json
import os
from pathlib import Path
import re
import runpy
import shutil
import socket
import sqlite3
import subprocess
import tempfile
import time

ROOT=Path(__file__).resolve().parents[1]
TOOLS=runpy.run_path(str(ROOT/'scripts/history-performance.py'))
RANGE=runpy.run_path(str(ROOT/'scripts/verify-time-range.py'))
IDENTITY="COALESCE('svc:'||service,'exe:'||executable,'name:'||app)"


def main(args):
    output=ROOT/'target/interface-scope-recorded-review'
    output.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='clearwire-recorded-review-') as directory:
        work=Path(directory)
        database=work/'state/traffic-monitor/usage.sqlite3'
        database.parent.mkdir(parents=True)
        shutil.copyfile(args.db,database)
        with sqlite3.connect(database) as db:
            latest=max(db.execute('SELECT MAX(sampled_at) FROM app_usage').fetchone()[0],db.execute('SELECT MAX(sampled_at) FROM interface_usage').fetchone()[0])
            rows=db.execute('SELECT interface,SUM(sent),SUM(received) FROM interface_usage GROUP BY interface ORDER BY interface').fetchall()
            adapters={name:(sent,received) for name,sent,received in rows}
            applications={}
            for name in adapters:
                applications[name]=sorted(db.execute(f'SELECT SUM(sent),SUM(received) FROM app_usage WHERE interface=? GROUP BY {IDENTITY}',(name,)).fetchall(),reverse=True)
        config=work/'interfaces';config.write_text('manual\n'+'\n'.join(adapters)+'\n')
        env=os.environ|{f'XDG_{name.upper()}_HOME':str(work/name) for name in ('state','config','cache','data')}
        env.update(CLEARWIRE_INTERFACE_CONFIG=str(config),TAURI_AUTOMATION='true',TAURI_WEBVIEW_AUTOMATION='true',WEBKIT_DISABLE_DMABUF_RENDERER='1',GSETTINGS_BACKEND='memory',GDK_BACKEND='x11')
        with socket.socket() as listener:
            listener.bind(('127.0.0.1',0));port=listener.getsockname()[1]
        driver=subprocess.Popen(['WebKitWebDriver','--host=127.0.0.1',f'--port={port}'],env=env)
        app=TOOLS['Desktop'](port,args.binary)
        try:
            time.sleep(.5)
            session=app.request('/session',{'capabilities':{'alwaysMatch':{'webkitgtk:browserOptions':{'binary':str(args.binary),'args':[]}}}})
            app.session='/session/'+session['sessionId']
            app.wait("document.querySelectorAll('.interface-breakdown').length===2")
            RANGE['clock'](app,latest+2)
            app.js("document.querySelector('[aria-label=\"Zoom Out to Day\"]').click()")
            app.wait("document.querySelector('.range-trigger').textContent.includes('Day')")
            expected_sent=sum(pair[0] for pair in adapters.values());expected_received=sum(pair[1] for pair in adapters.values())
            RANGE['totals'](app,expected_sent,expected_received)
            app.wait(f"document.querySelector('.active-period dl').title.endsWith(', {latest+2})')")
            tree=app.js("return document.querySelector('[data-key=all]').title")
            tree_received=int(re.search(r'Received ([\d,]+)',tree).group(1).replace(',',''))
            tree_sent=int(re.search(r'Sent ([\d,]+)',tree).group(1).replace(',',''))
            assert (tree_sent,tree_received)==tuple(sum(pair[index] for pairs in applications.values() for pair in pairs) for index in (0,1)),tree
            period=app.js("return document.querySelector('.active-period dl').title")
            bounds=list(map(int,re.findall(r'\d+',period)))
            assert bounds[1]==latest+2,(bounds,latest)
            calendar=app.js("return [...document.querySelectorAll('.source-totals dd')].map(row=>+row.title.replace(/[^\\d]/g,''))")
            assert calendar==[expected_sent,expected_received],calendar
            # Exact interface rankings from the live capture must match raw SQL.
            ranking=app.js("""return Object.fromEntries([...document.querySelectorAll('.interface-breakdown')].map(section=>[section.querySelector('h3').textContent,[...section.querySelectorAll('li')].map(row=>['sent','received'].map(direction=>+row.querySelector('.'+direction+' .sr-only').textContent.replace(/[^\\d]/g,'')))]))""")
            assert {name:sorted(map(tuple,values),reverse=True) for name,values in ranking.items()}==applications,(ranking,applications)
            cli={name:subprocess.check_output([str(args.recorder),'history','--db',str(database),'--from',str(bounds[0]),'--to',str(bounds[1]),'--interface',name],text=True) for name in adapters}
            for name,text in cli.items():
                fields=text.splitlines()[1].split('\t')
                assert (int(fields[2]),int(fields[1]))==adapters[name],text
            (output/'captured-summary.png').write_bytes(base64.b64decode(app.request('/screenshot')))
            name='cw-b';selected=applications[name][0]
            app.js("[...document.querySelectorAll('.interface-breakdown')].find(s=>s.querySelector('h3').textContent===arguments[0]).querySelector('li button').click()",name)
            RANGE['totals'](app,*selected)
            app.js("[...document.querySelectorAll('.traffic-view-controls button')].find(b=>b.textContent==='App Usage').click()")
            app.wait("document.querySelector('#chart-title').textContent==='App Usage'")
            RANGE['totals'](app,*selected)
            app.js("[...document.querySelectorAll('.traffic-view-controls button')].find(b=>b.textContent==='Map').click()")
            condition = r"""JSON.stringify([...document.querySelectorAll('[aria-label="Unplotted traffic"] dd')].map(row=>+row.textContent.replace(/[^\d]/g,'')))==="""
            app.wait(condition + json.dumps(json.dumps(list(selected),separators=(',',':'))))
            result={'period_utc_seconds':bounds,'adapter_sent_received':adapters,'application_rankings_sent_received':applications,'selected_intersection_sent_received':selected,'cli':cli}
            (output/'results.json').write_text(json.dumps(result,indent=2))
            print('PASS: captured SQLite -> exact CLI interval -> tree/calendar/Speed/rankings -> app intersection/App Usage/Map')
        finally:
            try:app.close()
            finally:driver.terminate();driver.wait(5)

if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--db',type=Path,required=True)
    parser.add_argument('--binary',type=Path,default=Path('/usr/bin/traffic-monitor-desktop'))
    parser.add_argument('--recorder',type=Path,default=Path('/usr/bin/traffic-monitor'))
    main(parser.parse_args())
