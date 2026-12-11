#!/usr/bin/env python3
"""Production capture, scope switching, route failover and restart on disposable veths."""
import argparse
import concurrent.futures
import importlib.util
import json
import os
from pathlib import Path
import signal
import socket
import sqlite3
import subprocess
import sys
import tempfile
import time

spec = importlib.util.spec_from_file_location("hooks", Path(__file__).with_name("interface-hook-fixture.py"))
hooks = importlib.util.module_from_spec(spec)
spec.loader.exec_module(hooks)


def wait_for(predicate, message):
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        try:
            result = predicate()
            if result:
                return result
        except (sqlite3.Error, FileNotFoundError):
            pass
        time.sleep(.05)
    raise AssertionError(message)


def inside(args):
    group_path = next(line[3:] for line in Path("/proc/self/cgroup").read_text().splitlines() if line.startswith("0::"))
    group = Path(os.environ.get("CLEARWIRE_FIXTURE_CGROUP", str(Path("/sys/fs/cgroup") / group_path.lstrip("/"))))
    assert "clearwire-interface-fixture" in str(group)
    hooks.build(args.output, production=True)
    peers, helper, recorder = [], None, None
    live_server = None
    names, ports = ["cw-a", "cw-b"], []
    report = {"phases": []}
    args.output.mkdir(parents=True, exist_ok=True)
    db_path = args.output / "scope-fixture.sqlite3"
    assert not db_path.exists(), "use a fresh output directory"
    config = args.output / "interfaces"
    def preference(text):
        temporary = config.with_suffix(".tmp")
        temporary.write_text(text)
        temporary.replace(config)
    def query(sql, parameters=()):
        with sqlite3.connect(db_path) as db:
            return db.execute(sql, parameters).fetchall()
    def active(text, expected):
        preference(text)
        wait_for(lambda: query("SELECT applied FROM recorder_scope WHERE requested=? AND error IS NULL", (text,)) == [(expected,)], (text, expected))
        time.sleep(1.1)  # The first newly selected adapter sample is a baseline.
    def transfers(label="both"):
        start = time.time_ns()
        before = hooks.counters(names)
        with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
            for future in [pool.submit(hooks.transfer, case, port) for case, port in enumerate(ports)]:
                future.result(10)
        after = hooks.counters(names)
        end = time.time_ns()
        time.sleep(1.2)
        report["phases"].append(dict(label=label, utc_ns=[start,end], cli_half_open_seconds=[start//10**9,(end+10**9-1)//10**9], adapters={name:{direction:after[name][direction]-before[name][direction] for direction in ("rx","tx")} for name in names}))
    def totals():
        return query("SELECT interface,SUM(sent),SUM(received) FROM app_usage WHERE app='probe-client' GROUP BY interface ORDER BY interface")
    def start_recording():
        nonlocal helper, recorder
        helper = subprocess.Popen([args.output/"interface-probe",args.output/"probe.bpf.o",group,config], stdout=subprocess.PIPE, stderr=helper_log)
        recorder = subprocess.Popen([args.recorder,"record","--flow-events","--db",db_path], stdin=helper.stdout, stderr=recorder_log,
                                    env=dict(os.environ,CLEARWIRE_INTERFACE_CONFIG=str(config)))
        helper.stdout.close()
        wait_for(lambda: query("SELECT flow_events FROM recorder_coverage") == [(1,)], "enhanced collector not ready")
    def stop_recording():
        recorder.send_signal(signal.SIGTERM)
        assert recorder.wait(5) == 0
        assert helper.wait(5) == 0
    with tempfile.TemporaryFile(mode="w+t") as helper_log, tempfile.TemporaryFile(mode="w+t") as recorder_log:
        try:
            # Keep the IPv4 veth counter oracle free of unsolicited IPv6
            # control packets; the separate loopback fixture covers IPv6.
            hooks.command('sysctl','-q','-w','net.ipv6.conf.all.disable_ipv6=1','net.ipv6.conf.default.disable_ipv6=1')
            for case,name in enumerate(names):
                process=subprocess.Popen(["unshare","--net",sys.executable,hooks.__file__,"--peer",str(case)],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True)
                peers.append(process)
                ports.append(json.loads(process.stdout.readline()))
                hooks.command('nsenter','-t',process.pid,'-n','sysctl','-q','-w','net.ipv6.conf.all.disable_ipv6=1','net.ipv6.conf.default.disable_ipv6=1')
                hooks.command("ip","link","add",name,"type","veth","peer","name",name+"p")
                hooks.command("ip","link","set",name+"p","netns",process.pid)
                hooks.command("ip","addr","add",f"192.0.2.{case*4+1}/30","dev",name)
                hooks.command("ip","link","set",name,"up")
                hooks.command("nsenter","-t",process.pid,"-n","ip","addr","add",f"192.0.2.{case*4+2}/30","dev",name+"p")
                hooks.command("nsenter","-t",process.pid,"-n","ip","link","set",name+"p","up")
            # This socket predates ownership tracking but still has packet-device evidence.
            unknown=socket.socket(type=socket.SOCK_DGRAM)
            unknown.settimeout(5)
            preference("manual\ncw-a\ncw-b\n")
            start_recording()
            active("manual\ncw-a\ncw-b\n","cw-a cw-b")
            transfers("both")
            expected=[("cw-a",8293,4299),("cw-b",16691,2457)]
            assert totals()==expected,totals()
            assert query("SELECT COUNT(DISTINCT process_id) FROM app_usage WHERE app='probe-client'")==[(1,)]
            report['same_process_two_interfaces']=[dict(interface=name,sent_expected=sent,received_expected=received,sent_observed=row[1],received_observed=row[2]) for (name,sent,received),row in zip(expected,totals())]
            preference("manual\n\ncw-a\n")
            wait_for(lambda:query("SELECT applied FROM recorder_scope WHERE error IS NOT NULL")==[("",)],"invalid preference must fail closed")
            time.sleep(1.1)
            transfers("invalid preference; no capture")
            assert totals()==expected,totals()
            active("manual\ncw-a\ncw-b\n","cw-a cw-b")
            unknown.sendto(bytes(101),("192.0.2.2",ports[0][0]))
            assert len(unknown.recv(65535))==203
            time.sleep(1.2)
            assert query("SELECT SUM(sent),SUM(received) FROM app_usage WHERE app IS NULL AND interface='cw-a'")==[(101,203)]
            active("manual\ncw-a\n","cw-a")
            transfers("A only; B traffic excluded before SQLite")
            assert totals()==[("cw-a",16586,8598),("cw-b",16691,2457)],totals()
            active("manual\ncw-b\n","cw-b")
            transfers("switch to B; A traffic excluded before SQLite")
            assert totals()==[("cw-a",16586,8598),("cw-b",33382,4914)],totals()
            # A separate executable uses only B, and must have no A observations.
            subprocess.run(["/usr/bin/python3",__file__,"--client",str(ports[1][0]),str(ports[1][1])],check=True)
            time.sleep(1.2)
            assert query("SELECT DISTINCT interface FROM app_usage WHERE app='only-b'")==[("cw-b",)]
            hooks.command("ip","link","set","cw-b","down")
            time.sleep(1.1)
            hooks.command("ip","link","set","cw-b","up")
            time.sleep(1.2)
            transfers("manual disconnect/reconnect")
            hooks.command("ip","route","add","default","via","192.0.2.2","dev","cw-a","metric","10")
            hooks.command("ip","route","add","default","via","192.0.2.6","dev","cw-b","metric","20")
            active("manual\ncw-a\ncw-b\n","cw-a cw-b")
            transfers("manual both; historical main role remains A")
            role_from,role_to=report['phases'][-1]['cli_half_open_seconds']
            role=query("SELECT interface,SUM(sent),SUM(received) FROM app_usage WHERE app='probe-client' AND main_selected=1 AND sampled_at>=? AND sampled_at<? GROUP BY interface",(role_from,role_to))
            assert role==[("cw-a",8293,4299)],role
            report['main_role_during_manual_capture']=role
            active("main\n","cw-a")
            transfers("automatic main A")
            before_failover=totals()
            hooks.command("ip","route","del","default","via","192.0.2.2","dev","cw-a")
            wait_for(lambda:query("SELECT applied FROM recorder_scope WHERE error IS NULL")==[("cw-b",)],"route failover")
            time.sleep(1.2)
            transfers("automatic failover B")
            assert totals()[0]==before_failover[0],(before_failover,totals())
            hooks.command("ip","route","del","default","via","192.0.2.6","dev","cw-b")
            wait_for(lambda:query("SELECT applied FROM recorder_scope WHERE error IS NULL")==[("",)],"no default route")
            time.sleep(1.2)
            no_route_before=totals()
            transfers("no default route; capture remains empty")
            assert totals()==no_route_before
            active("manual\ncw-a\n","cw-a")
            previous_index=socket.if_nametoindex("cw-a")
            previous_generations={row[0].rsplit(":",1)[1] for row in query("SELECT DISTINCT interface_id FROM app_usage WHERE interface='cw-a'")}
            hooks.command("ip","link","del","cw-a")
            time.sleep(1.2)
            assert config.read_text()=="manual\ncw-a\n"
            hooks.command("ip","link","add","cw-a","index",previous_index,"type","veth","peer","name","cw-ap","netns",peers[0].pid)
            hooks.command("ip","addr","add","192.0.2.1/30","dev","cw-a")
            hooks.command("ip","link","set","cw-a","up")
            hooks.command("nsenter","-t",peers[0].pid,"-n","ip","addr","add","192.0.2.2/30","dev","cw-ap")
            hooks.command("nsenter","-t",peers[0].pid,"-n","ip","link","set","cw-ap","up")
            time.sleep(1.2)
            transfers("device deletion/recreation with the same index")
            generations={row[0].rsplit(":",1)[1] for row in query("SELECT DISTINCT interface_id FROM app_usage WHERE interface='cw-a'")}
            assert len(generations-previous_generations)==1,(previous_generations,generations)
            service_group=group/"system.slice/fixture.service"
            service_group.mkdir(parents=True)
            def enter_service(): (service_group/"cgroup.procs").write_text(str(os.getpid()))
            subprocess.run(["/usr/bin/python3",__file__,"--service",str(ports[0][0]),str(ports[0][1])],preexec_fn=enter_service,check=True)
            time.sleep(1.2)
            service=query("SELECT DISTINCT interface,service FROM app_usage WHERE app='fixture-svc'")
            assert service==[("cw-a","system:fixture.service")],service
            service_group.rmdir();service_group.parent.rmdir()
            report["service_cgroup_evidence"]=service
            # Keep TCP and UDP sockets open while the route changes. Replies
            # deliberately return through A, proving direction and path are
            # independent of connection initiation and socket-local addresses.
            active("manual\ncw-a\ncw-b\n","cw-a cw-b")
            hooks.command("nsenter","-t",peers[1].pid,"-n","ip","link","set","cw-bp","netns",peers[0].pid)
            hooks.command("nsenter","-t",peers[0].pid,"-n","ip","addr","add","192.0.2.6/30","dev","cw-bp")
            hooks.command("nsenter","-t",peers[0].pid,"-n","ip","link","set","cw-bp","up")
            hooks.command("nsenter","-t",peers[0].pid,"-n","ip","addr","add","198.51.100.1/32","dev","cw-ap")
            hooks.command("nsenter","-t",peers[0].pid,"-n","sysctl","-q","-w","net.ipv4.conf.all.rp_filter=0","net.ipv4.conf.cw-bp.rp_filter=0")
            hooks.command("ip","route","add","198.51.100.1/32","via","192.0.2.2","dev","cw-a")
            live_server=subprocess.Popen(["nsenter","-t",str(peers[0].pid),"-n","/usr/bin/python3",__file__,"--live-server"],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True)
            assert live_server.stdout.readline().strip()=="ready"
            assert hooks.ctypes.CDLL(None).prctl(15,b"live-client",0,0,0)==0
            with socket.socket(type=socket.SOCK_DGRAM) as udp, socket.create_connection(("198.51.100.1",19001),timeout=5) as tcp:
                udp.settimeout(5);udp.connect(("198.51.100.1",19000))
                route_start=time.time_ns()
                udp.send(bytes(111));assert len(udp.recv(65535))==111
                tcp.sendall(bytes(8192));hooks.receive(tcp,8192)
                hooks.command("ip","route","replace","198.51.100.1/32","via","192.0.2.6","dev","cw-b")
                udp.send(bytes(222));assert len(udp.recv(65535))==222
                tcp.sendall(bytes(16384));hooks.receive(tcp,16384)
                route_end=time.time_ns()
            time.sleep(1.2)
            live=query("SELECT interface,transport,SUM(sent),SUM(received) FROM app_usage WHERE app='live-client' GROUP BY interface,transport ORDER BY interface,transport")
            assert live==[("cw-a",6,8192,24576),("cw-a",17,111,333),("cw-b",6,16384,0),("cw-b",17,222,0)],live
            report["live_socket_route_change"]={"utc_ns":[route_start,route_end],"observed":live}
            live_server.stdin.close();live_server.wait(5);live_server=None
            # Align an independent kernel-counter delta with committed recorder
            # sample endpoints, leaving both endpoints idle to avoid timing skew.
            time.sleep(.3)
            anchor=query('SELECT MAX(sampled_at) FROM interface_usage')[0][0]
            anchor=wait_for(lambda: (lambda value:value if value>anchor else None)(query('SELECT MAX(sampled_at) FROM interface_usage')[0][0]),'counter sample anchor')
            counter_start=time.time_ns();kernel_before=hooks.counters(names)
            assert hooks.ctypes.CDLL(None).prctl(15,b'counter-check',0,0,0)==0
            for case,size in enumerate((997,503)):
                for _ in range(8):
                    with socket.socket(type=socket.SOCK_DGRAM) as datagram:
                        datagram.bind((f'192.0.2.{case*4+1}',0))
                        datagram.sendto(bytes(size),(f'192.0.2.{case*4+2}',19002))
            time.sleep(.2)
            ending=wait_for(lambda: (lambda value:value if value>anchor else None)(query('SELECT MAX(sampled_at) FROM interface_usage')[0][0]),'counter sample ending')
            kernel_after=hooks.counters(names);counter_end=time.time_ns()
            expected_counters={name:[kernel_after[name]['tx']-kernel_before[name]['tx'],kernel_after[name]['rx']-kernel_before[name]['rx']] for name in names}
            stored_counters={name:[sent,received] for name,sent,received in query('SELECT interface,SUM(sent),SUM(received) FROM interface_usage WHERE sampled_at>? AND sampled_at<=? GROUP BY interface',(anchor,ending))}
            assert stored_counters==expected_counters,(expected_counters,stored_counters)
            report['counter_reconciliation']={'sample_query_utc_seconds':[anchor+1,ending+1],'measured_utc_ns':[counter_start,counter_end],'linux_expected_sent_received':expected_counters,'sqlite_observed_sent_received':stored_counters}
            # Restart retains newly recorded history and establishes fresh baselines.
            stop_recording()
            before_restart=query("SELECT COUNT(*),SUM(sent),SUM(received) FROM app_usage")
            start_recording()
            active("manual\ncw-a\n","cw-a")
            assert query("SELECT COUNT(*),SUM(sent),SUM(received) FROM app_usage")==before_restart
            duplicate=subprocess.run([args.recorder,"record","--db",db_path],stdout=subprocess.DEVNULL,stderr=subprocess.PIPE)
            assert duplicate.returncode==75,duplicate.stderr
            stop_recording()
            recorder=None; helper=None
            assert query("PRAGMA quick_check")==[("ok",)]
            assert query("SELECT COUNT(*) FROM history_upgrade")==[(1,)]
            unavailable_path=args.output/'unavailable.sqlite3'
            unavailable=subprocess.Popen([args.recorder,'record','--flow-events','--db',unavailable_path],stdin=subprocess.PIPE,stderr=recorder_log,env=dict(os.environ,CLEARWIRE_INTERFACE_CONFIG=str(config)))
            unavailable.stdin.write(b'TFLOW2\r\n');unavailable.stdin.close()
            def failure_visible():
                with sqlite3.connect(unavailable_path) as unavailable_db:
                    row=unavailable_db.execute('SELECT error FROM recorder_scope').fetchone()
                    return row and row[0] and 'Flow collector unavailable' in row[0]
            wait_for(failure_visible,'helper failure must be visible in recorder status')
            unavailable.send_signal(signal.SIGTERM);assert unavailable.wait(5)==0
            report['helper_failure_visible']=True
            report["application_totals"]=totals()
            report["unresolved_owner"]={"interface":"cw-a","sent":101,"received":203}
            report["cli"]={}
            for name in names:
                report["cli"][name]=subprocess.check_output([args.recorder,"history","--db",db_path,"--from","0","--to",str(int(time.time())+1),"--interface",name],text=True)
            (args.output/"results.json").write_text(json.dumps(report,indent=2))
            print(json.dumps(report,indent=2))
        finally:
            unknown.close() if 'unknown' in locals() else None
            for process in (recorder,helper,live_server):
                if process is not None and process.poll() is None:
                    process.terminate(); process.wait(5)
            for process in peers:
                process.stdin.close()
                if process.poll() is None: process.terminate()
                process.wait(5)
            for log in (helper_log,recorder_log):
                log.seek(0)
                diagnostics=log.read()
                if diagnostics: print(diagnostics,file=sys.stderr,end="")


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--recorder",type=Path)
    parser.add_argument("--output",type=Path,default=Path("target/interface-scope-proof"))
    parser.add_argument("--inside",action="store_true")
    parser.add_argument("--client",nargs=2,type=int)
    parser.add_argument("--service",nargs=2,type=int)
    parser.add_argument("--live-server",action="store_true")
    args=parser.parse_args()
    if args.live_server:
        import threading
        with socket.socket(type=socket.SOCK_DGRAM) as udp, socket.socket() as tcp:
            udp.bind(("198.51.100.1",19000));tcp.bind(("198.51.100.1",19001));tcp.listen()
            def datagrams():
                while True:
                    data,peer=udp.recvfrom(65535);udp.sendto(data,peer)
            def stream():
                connection,_=tcp.accept()
                with connection:
                    while data:=connection.recv(65535):connection.sendall(data)
            for function in (datagrams,stream):threading.Thread(target=function,daemon=True).start()
            print("ready",flush=True);sys.stdin.read()
    elif args.service:
        hooks.transfer(0,args.service,b"fixture-svc"); time.sleep(1)
    elif args.client: hooks.transfer(1,args.client,b"only-b")
    elif args.inside: inside(args)
    else:
        assert args.recorder
        group_path = next(line[3:] for line in Path("/proc/self/cgroup").read_text().splitlines() if line.startswith("0::"))
        os.environ["CLEARWIRE_FIXTURE_CGROUP"] = str(Path("/sys/fs/cgroup")/group_path.lstrip("/"))
        subprocess.run(["unshare","--net","--cgroup",sys.executable,__file__,"--inside","--recorder",str(args.recorder.resolve()),"--output",str(args.output.resolve())],check=True)
