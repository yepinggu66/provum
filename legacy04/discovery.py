"""Project X 0.4 CLI. Node.js runs the same evaluator as the offline dashboard."""
import argparse
import subprocess
import shutil
from pathlib import Path

ROOT=Path(__file__).resolve().parent
def run(file,*args):
    node=shutil.which("node")
    if not node:raise RuntimeError("Node.js required")
    subprocess.run([node,str(ROOT/file),*map(str,args)],cwd=ROOT,check=True)

def main():
    p=argparse.ArgumentParser()
    cmds=p.add_subparsers(dest="action",required=True)
    lab=cmds.add_parser("experiment")
    lab.add_argument("output",type=Path)
    lab.add_argument("--program",type=Path,default=ROOT/"research.px")
    lab.add_argument("--memory",type=Path)
    demo=cmds.add_parser("filter")
    demo.add_argument("input",type=Path)
    demo.add_argument("output",type=Path)
    demo.add_argument("--lock",type=Path,default=ROOT/"followup/lock.json")
    demo.add_argument("--formula")
    demo.add_argument("--always",action="store_true")
    cmds.add_parser("test")
    args=p.parse_args()
    if args.action=="test":
        run("test.js")
    elif args.action=="experiment":
        out=args.output.resolve()
        out.mkdir()
        a=out/"results"
        b=out/"followup"
        run("search.js",args.program.resolve(),a,*([args.memory.resolve()] if args.memory else []))
        run("evaluate.js",a)
        run("confirm.js",a,b)
        run("stress.js",b)
    else:
        import json
        f=args.formula or json.loads(args.lock.read_text(encoding="utf8"))["chosen"]["formula"]
        run("cli.js",args.input.resolve(),args.output.resolve(),args.lock.resolve(),f,"always" if args.always else "confirm")
if __name__=="__main__": main()
