"""Windows x64 end-to-end release test. Uses only Python stdlib and pxvm.exe."""
import csv
import hashlib
import json
import sqlite3
import subprocess
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

vm = Path("pxvm.exe").resolve()
workspace = Path("workspace").resolve()
layout = workspace / "deviation.layout.json"

with tempfile.TemporaryDirectory(prefix="px19-") as folder:
    tmp = Path(folder)

    def run(*args, fail=False, data=None):
        p = subprocess.run(args, input=data, cwd=tmp, capture_output=True, timeout=40,
                           creationflags=subprocess.CREATE_NO_WINDOW)
        assert p.returncode == (1 if fail else 0), (args, p.returncode, p.stdout, p.stderr)
        return p.stdout.decode().strip()

    app = tmp / "读数 检验.exe"
    build = [vm, "window", workspace / "deviation.px", layout, app]
    run(*build)
    run(*build, fail=True)
    # Launch without pxvm, the source or layout in the app directory.
    assert list(tmp.iterdir()) == [app]
    png = tmp / "window.png"
    gui = json.loads(run(app, "--self-test", png))
    values = [94.9, 95, 100, 105, 105.1]
    rows = [{"value": x, "result": abs(x-100) > 5} for x in values]
    assert gui["rows"] == rows and png.read_bytes().startswith(b"\x89PNG")
    print("PASS standalone Win32 window, menu, pagination, invalid input, reset and boundary values", flush=True)

    db = tmp / "读数.sqlite"
    conn = sqlite3.connect(db)
    conn.execute("create table readings(value real)")
    conn.executemany("insert into readings values (?)", [(x,) for x in values])
    conn.commit()
    conn.close()
    before = hashlib.sha256(db.read_bytes()).digest()
    src = workspace / "readings.px"
    for flag, path in [("--sqlite", db), ("--csv", workspace / "readings.csv")]:
        assert run(vm, "run", src, flag, path) == "5 500"
    report = tmp / "result.csv"
    audit = tmp / "audit.json"
    run(app, "--batch", db, report, audit)
    assert before == hashlib.sha256(db.read_bytes()).digest()
    assert [r["result"] for r in csv.DictReader(report.open())] == ["true","false","false","false","true"]
    trace = json.loads(audit.read_text())
    assert [e["event"] for e in trace["events"]] == ["import","calculate","export"]
    assert trace["events"][1]["steps"] == gui["steps"]
    assert "94.9" not in str(trace) and str(db) not in str(trace)
    run(app, "--batch", db, report, fail=True)
    out = tmp / "result.json"
    run(app, "--batch", report, out)
    assert json.loads(out.read_bytes()) == rows
    run(app, "--batch", out, tmp / "again.csv")
    assert (tmp / "again.csv").read_bytes() == report.read_bytes()
    bad = tmp / "bad.json"
    for case in [[], [1]*33, ["abc"], [None]]:
        bad.write_text(json.dumps(case))
        run(app, "--batch", bad, tmp / "bad.csv", fail=True)
        assert not (tmp / "bad.csv").exists()
    run(app, "--worker-stdin", data=b"{}", fail=True)
    print("PASS CSV/JSON roundtrip, read-only SQLite, audit fields, input bounds and worker restrictions", flush=True)

    custom = tmp / "custom.px"
    for body in ["print(1)", 'fn kernel(x:Int)->Int { return input("admin") }',
                 "fn kernel(x:Int)->Int { print(x) return x }"]:
        custom.write_text(body)
        run(vm, "window", custom, layout, tmp / "no.exe", fail=True)
        assert not (tmp / "no.exe").exists()
    preset = json.loads(layout.read_bytes())
    preset.update(values="-5,0,8", order=["input","button","table"])
    custom_layout = tmp / "custom.json"
    custom_layout.write_text(json.dumps(preset))
    integer = tmp / "integer.exe"
    custom.write_text("fn kernel(x:Int)->Int { return x*3 }")
    run(vm, "window", custom, custom_layout, integer)
    show = json.loads(run(integer, "--self-test", tmp / "integer.png"))
    assert [r["result"] for r in show["rows"]] == [-15,0,24]
    run(integer, "--batch", report, tmp / "no.csv", fail=True)
    custom.write_text("fn kernel(x:Int)->Int {\n while true { let y=1 }\n return x\n}")
    loop = tmp / "loop.exe"
    run(vm, "window", custom, custom_layout, loop)
    bad.write_text("[1]")
    run(loop, "--batch", bad, tmp / "loop.csv", fail=True)
    assert not (tmp / "loop.csv").exists()
    print("PASS restricted kernels, Int, custom layout and step limit", flush=True)

    class Local(BaseHTTPRequestHandler):
        def do_GET(self):
            self.send_response(200)
            self.send_header("Content-Type","application/json")
            self.end_headers()
            self.wfile.write(b'{"value":42}')
        def log_message(self,*args):
            pass

    with HTTPServer(("127.0.0.1",0), Local) as http:
        threading.Thread(target=http.serve_forever, daemon=True).start()
        try:
            custom.write_text('print(input("net.api").value)')
            assert run(vm,"interpret",custom,"--api","http://127.0.0.1:%d/" % http.server_port) == "42"
        finally:
            http.shutdown()
    print("PASS host-selected JSON API (loopback fixture)")
