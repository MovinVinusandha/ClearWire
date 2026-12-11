#!/usr/bin/env python3
"""Installed broker/supervisor proof in disposable namespaces, NOT polkit acceptance."""
import argparse
from contextlib import contextmanager
import importlib.util
import json
import os
from pathlib import Path
import pwd
import signal
import socket
import sqlite3
import subprocess
import sys
import time
ROOT=Path(__file__).resolve().parents[1]
spec=importlib.util.spec_from_file_location('hooks',ROOT/'scripts/interface-hook-fixture.py');hooks=importlib.util.module_from_spec(spec);spec.loader.exec_module(hooks)

def wait_for(test,label):
    end=time.monotonic()+15
    while time.monotonic()<end:
        try:
            if test():return
        except (sqlite3.Error,FileNotFoundError):pass
        time.sleep(.1)
    raise AssertionError(label)

def inside(args):
    assert os.geteuid()==0
    assert os.readlink('/proc/self/ns/net')!=os.environ['CLEARWIRE_PARENT_NETNS']
    uid=args.uid;gid=pwd.getpwuid(uid).pw_gid
    group=Path(f'/sys/fs/cgroup/user.slice/user-{uid}.slice')
    assert not group.exists(),'Use a disposable machine with no existing user slice for this UID'
    group.mkdir(parents=True)
    runtime=Path(f'/run/traffic-monitor/{uid}')
    assert not runtime.exists(),'Existing capture runtime must not be touched'
    output=args.output.resolve();output.mkdir(parents=True,exist_ok=True)
    os.chown(output,uid,gid);os.chmod(output,0o755)
    home=output/'profile';home.mkdir();os.chown(home,uid,gid)
    for kind in ('config','state','cache','data'):
        folder=home/kind;folder.mkdir();os.chown(folder,uid,gid)
    config=home/'config/traffic-monitor';config.mkdir();os.chown(config,uid,gid)
    interfaces=config/'interfaces';marker=config/'per-app-capture'
    def preference(text):
        temp=interfaces.with_suffix('.new');temp.write_text(text);os.chown(temp,uid,gid);temp.replace(interfaces)
    preference('manual\ncw-a\n')
    env=os.environ|{f'XDG_{kind.upper()}_HOME':str(home/kind) for kind in ('config','state','cache','data')}
    env['CLEARWIRE_INTERFACE_CONFIG']=str(interfaces)
    env['HOME']=str(home)
    database=home/'state/traffic-monitor/usage.sqlite3'
    phases=[]
    def query(sql,values=()):
        with sqlite3.connect(database) as db:return db.execute(sql,values).fetchall()
    def healthy():return query('SELECT helper_revision IS NOT NULL AND error IS NULL AND updated>=? FROM recorder_scope',(int(time.time())-3,))==[(1,)]
    def as_user():
        os.setgroups([]);os.setgid(gid);os.setuid(uid)
    def client(case=None,service=False):
        target=group
        if service:
            target=group/f'user@{uid}.service/app.slice/fixture.service';target.mkdir(parents=True,exist_ok=True)
        def enter():
            (target/'cgroup.procs').write_text(str(os.getpid()));as_user()
        command=[sys.executable,__file__,'--client',json.dumps(ports),'--case',str(case if case is not None else -1)]
        begin=time.time_ns()
        subprocess.run(command,env=env,preexec_fn=enter,check=True)
        end=time.time_ns()
        time.sleep(1.3)
        phases.append({'selection':interfaces.read_text(),'case':case,'user_service':service,'utc_ns':[begin,end],'cumulative_app_rows':query('SELECT interface,SUM(sent),SUM(received) FROM app_usage GROUP BY interface ORDER BY interface')})
    def ui(state):
        subprocess.run(['xvfb-run','-a','-s','-screen 0 1600x1100x24','dbus-run-session','--','/usr/bin/python3',str(ROOT/'scripts/verify-capture-ui.py'),'--state',state,'--output',str(output)],env=env,preexec_fn=as_user,check=True,stdout=logs,stderr=logs)
    def stop(process):
        if process and process.poll() is None:process.terminate();process.wait(10)
    @contextmanager
    def component(name, replacement=None):
        original=Path('/usr/libexec/traffic-monitor')/name
        saved=original.with_name(original.name+'.fixture-saved')
        assert not saved.exists()
        original.rename(saved)
        try:
            if replacement is not None:original.write_bytes(replacement);original.chmod(0o644)
            yield
        finally:
            original.unlink(missing_ok=True);saved.rename(original)
    supervisor=broker=None;peers=[];ports=[]
    with (output/'runtime.log').open('w') as logs:
      try:
        hooks.command('ip','link','set','lo','up')
        hooks.command('sysctl','-q','-w','net.ipv6.conf.all.disable_ipv6=1','net.ipv6.conf.default.disable_ipv6=1')
        for case,name in enumerate(('cw-a','cw-b')):
            peer=subprocess.Popen(['unshare','--net',sys.executable,hooks.__file__,'--peer',str(case)],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True);peers.append(peer);ports.append(json.loads(peer.stdout.readline()))
            hooks.command('ip','link','add',name,'type','veth','peer','name',name+'p');hooks.command('ip','link','set',name+'p','netns',peer.pid)
            hooks.command('ip','addr','add',f'192.0.2.{case*4+1}/30','dev',name);hooks.command('ip','link','set',name,'up')
            hooks.command('nsenter','-t',peer.pid,'-n','ip','addr','add',f'192.0.2.{case*4+2}/30','dev',name+'p');hooks.command('nsenter','-t',peer.pid,'-n','ip','link','set',name+'p','up')
        hooks.command('ip','route','add','default','via','192.0.2.2','dev','cw-a')
        supervisor=subprocess.Popen(['/usr/libexec/traffic-monitor/traffic-monitor-session'],env=env,preexec_fn=as_user,stdout=logs,stderr=logs)
        wait_for(lambda:query('SELECT COUNT(*) FROM recorder_scope')==[(1,)],'ordinary recorder startup')
        client();assert query('SELECT COUNT(*) FROM app_usage')==[(0,)]
        assert query('SELECT SUM(sent)>0 FROM interface_usage')==[(1,)]
        ui('off')
        broker=subprocess.Popen(['/usr/libexec/traffic-monitor/traffic-monitor-capture-control','--serve',str(uid)],stdout=logs,stderr=logs)
        wait_for(lambda:(runtime/'events.sock').exists(),'installed broker socket')
        marker.write_text(str(int(time.time())));os.chown(marker,uid,gid)
        wait_for(healthy,'attached helper acknowledgement consumed by recorder')
        begin=time.time_ns();client();end=time.time_ns()
        assert query('SELECT interface,SUM(sent),SUM(received) FROM app_usage GROUP BY interface')==[('cw-a',8293,4299)]
        preference('manual\ncw-a\ncw-b\n');wait_for(lambda:query('SELECT applied FROM recorder_scope')==[('cw-a cw-b',)],'both applied')
        client()
        observed=query('SELECT interface,SUM(sent),SUM(received) FROM app_usage GROUP BY interface ORDER BY interface')
        assert observed==[('cw-a',16586,8598),('cw-b',16691,2457)],observed
        before_main=dict((name,(sent,received)) for name,sent,received in observed)
        preference('main\n');wait_for(lambda:query('SELECT applied FROM recorder_scope')==[('cw-a',)],'system main selection')
        client()
        after_main=query('SELECT interface,SUM(sent),SUM(received) FROM app_usage GROUP BY interface ORDER BY interface')
        assert after_main==[('cw-a',24879,12897),('cw-b',16691,2457)],after_main
        preference('manual\ncw-b\n');wait_for(lambda:query('SELECT applied FROM recorder_scope')==[('cw-b',)],'single B selection')
        client()
        after_b=query('SELECT interface,SUM(sent),SUM(received) FROM app_usage GROUP BY interface ORDER BY interface')
        assert after_b==[('cw-a',24879,12897),('cw-b',33382,4914)],after_b
        preference('manual\ncw-a\ncw-b\n');wait_for(lambda:query('SELECT applied FROM recorder_scope')==[('cw-a cw-b',)],'restore both')
        client(0,service=True)
        wait_for(lambda:query('SELECT COUNT(*) FROM app_usage WHERE service=?',(f'user:{uid}:fixture.service',))[0][0]>0,'user service identity')
        time.sleep(6);assert healthy(),'idle attachment lost'
        duplicate=subprocess.run(['/usr/bin/traffic-monitor','record','--db',str(database)],env=env,preexec_fn=as_user,capture_output=True);assert duplicate.returncode==75
        ui('active')
        before=query('SELECT COUNT(*),SUM(sent),SUM(received) FROM app_usage')
        stop(supervisor)
        supervisor=subprocess.Popen(['/usr/libexec/traffic-monitor/traffic-monitor-session'],env=env,preexec_fn=as_user,stdout=logs,stderr=logs)
        wait_for(healthy,'recorder restart');time.sleep(2);assert query('SELECT COUNT(*),SUM(sent),SUM(received) FROM app_usage')==before
        # Actual helper termination, not a fabricated success/failure response.
        children=Path(f'/proc/{broker.pid}/task/{broker.pid}/children').read_text().split();assert len(children)==1,children
        os.kill(int(children[0]),signal.SIGKILL)
        wait_for(lambda:query('SELECT helper_revision FROM recorder_scope')==[(None,)],'fallback to adapter-only recorder')
        assert query('SELECT COUNT(*) FROM interface_usage')[0][0]>0
        fallback_before=query('SELECT COUNT(*) FROM interface_usage')[0][0]
        app_before=query('SELECT COUNT(*),SUM(sent),SUM(received) FROM app_usage')
        client(0);time.sleep(1.2)
        assert query('SELECT COUNT(*) FROM interface_usage')[0][0]>fallback_before
        assert query('SELECT COUNT(*),SUM(sent),SUM(received) FROM app_usage')==app_before
        ui('failed')
        marker.write_text(str(int(time.time())));os.chown(marker,uid,gid)
        wait_for(healthy,'explicit retry reattaches and resumes consumption')
        assert not (runtime/'error').exists(),'stale diagnostics after successful retry'
        assert query('SELECT COUNT(*),SUM(sent),SUM(received) FROM app_usage')==app_before
        marker.unlink();time.sleep(2)
        stop(broker);broker=None
        wait_for(lambda:query('SELECT helper_revision FROM recorder_scope')==[(None,)],'disable fallback')
        with component('collector.bpf.o'):ui('missing')
        with component('traffic-monitor-flow'):ui('missing')
        # Real incompatible ELF failure using the installed, fixed object path.
        with component('collector.bpf.o',b'not an ELF object\n'):
            (runtime/'error').unlink(missing_ok=True)
            broker=subprocess.Popen(['/usr/libexec/traffic-monitor/traffic-monitor-capture-control','--serve',str(uid)],stdout=logs,stderr=logs)
            wait_for(lambda:(runtime/'events.sock').exists(),'incompatible-object broker')
            marker.write_text(str(int(time.time())));os.chown(marker,uid,gid)
            wait_for(lambda:(runtime/'error').exists() and 'libbpf' in (runtime/'error').read_text(),'incompatible object failure diagnostics')
            wait_for(lambda:query('SELECT helper_revision FROM recorder_scope')==[(None,)],'incompatible object fallback')
            ui('failed')
            marker.unlink();stop(broker);broker=None;time.sleep(1)
        # Drop privilege only in this disposable child, to exercise real EPERM.
        (runtime/'error').unlink(missing_ok=True)
        broker=subprocess.Popen(['/usr/bin/setpriv','--bounding-set=-bpf,-perfmon,-net_admin,-sys_admin','/usr/libexec/traffic-monitor/traffic-monitor-capture-control','--serve',str(uid)],stdout=logs,stderr=logs)
        wait_for(lambda:(runtime/'events.sock').exists(),'restricted broker')
        marker.write_text(str(int(time.time())));os.chown(marker,uid,gid)
        wait_for(lambda:(runtime/'error').exists() and any(word in (runtime/'error').read_text().lower() for word in ('not permitted','permission denied')),'real BPF permission failure')
        wait_for(lambda:query('SELECT helper_revision FROM recorder_scope')==[(None,)],'permission failure adapter fallback')
        marker.unlink();stop(broker);broker=None;time.sleep(1)
        report={'acceptance':'component and runtime evidence only; graphical polkit authorization NOT tested','kernel':os.uname().release,'transfer_phases':phases,'first_selected_A_transfer_utc_ns':[begin,end],'selected_A_expected_observed_sent_received':[8293,8293,4299,4299],'both_cumulative_rows':observed,'main_cumulative_rows':after_main,'B_only_cumulative_rows':after_b,'idle_seconds':6,'user_service':f'user:{uid}:fixture.service','duplicate_writer_exit':75,'recorder_restart_no_replay':True,'helper_termination_fallback':True,'retry_without_replay':True,'disable_detaches':True,'missing_helper_and_object':True,'incompatible_object_fallback':True,'BPF_permission_denied_fallback':True}
        (output/'results.json').write_text(json.dumps(report,indent=2));print(json.dumps(report,indent=2))
      finally:
        stop(supervisor);stop(broker)
        for peer in peers:
            peer.stdin.close();stop(peer)
        if runtime.exists():
            for file in runtime.iterdir():file.unlink()
            runtime.rmdir()
        for child in sorted(group.rglob('*'),key=lambda p:len(p.parts),reverse=True):
            if child.is_dir():child.rmdir()
        group.rmdir()

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--uid',type=int,default=1000);p.add_argument('--output',type=Path,default=ROOT/'target/capture-runtime-proof');p.add_argument('--inside',action='store_true');p.add_argument('--client');p.add_argument('--case',type=int,default=-1);args=p.parse_args()
    if args.client:
        import concurrent.futures
        ports=json.loads(args.client)
        with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
            for future in [pool.submit(hooks.transfer,case,ports[case],b'capture-client') for case in range(2) if args.case in (-1,case)]:future.result()
        time.sleep(.4)
    elif args.inside:inside(args)
    else:
        assert os.geteuid()==0
        env=os.environ|{'CLEARWIRE_PARENT_NETNS':os.readlink('/proc/self/ns/net')}
        subprocess.run(['unshare','--net',sys.executable,__file__,'--inside','--uid',str(args.uid),'--output',str(args.output.resolve())],env=env,check=True)
