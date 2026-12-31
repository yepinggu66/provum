"""Build a console application using the local Go toolchain and PXB1 runtime."""
import argparse
import os
import shutil
import subprocess
import tempfile
from pathlib import Path

root = Path(__file__).resolve().parent
parser = argparse.ArgumentParser(description="Build a Project X console executable")
parser.add_argument("source", type=Path)
parser.add_argument("target", type=Path)
args = parser.parse_args()
src = args.source.resolve(strict=True)
out = args.target.absolute()
if src.suffix.lower() not in {".px", ".pxb"}:
    parser.error("expected .px or .pxb")
if os.name == "nt" and out.suffix.lower() != ".exe":
    parser.error("output filename must end with .exe")
if out.exists():
    parser.error("output already exists")
go = shutil.which("go")
if not go:
    parser.error("Go 1.26 is required")
vm = Path(os.environ.get("PXVM", root / "pxvm.exe")).resolve(strict=True)
with tempfile.TemporaryDirectory(prefix="pxpack-") as d:
    work = Path(d)
    native = root / "native"
    for file in native.glob("*.go"):
        if not file.name.endswith("_test.go"):
            shutil.copyfile(file,work / file.name)
    for name in ("go.mod","signal.px"):
        shutil.copyfile(native / name,work / name)
    shutil.copytree(native / "samples",work / "samples")
    shutil.copytree(native / "boot",work / "boot")
    bytecode = work / "packed.pxb"
    if src.suffix.lower() == ".px":
        subprocess.run([vm,"compile",src,bytecode],check=True)
    else:
        shutil.copyfile(src,bytecode)
    subprocess.run([vm,"verify",bytecode],check=True)
    env = dict(os.environ,CGO_ENABLED="0",GOPROXY="off",GOTOOLCHAIN="local",GOWORK="off")
    exe = work / "console.exe"
    subprocess.run([go,"build","-trimpath","-tags","packed","-ldflags=-s -w","-o",exe,"."],
                   cwd=work,env=env,check=True)
    with exe.open("rb") as f, out.open("xb") as dst:
        shutil.copyfileobj(f,dst)
    out.chmod(0o755)
print("OK",out)
