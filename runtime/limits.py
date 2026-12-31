"""OS controls for the local PXVM release worker. No user program before limits."""
import json, os, subprocess, sys
from pathlib import Path

def windows_job(child):
    import ctypes as C
    from ctypes import wintypes as W
    kernel = C.WinDLL("kernel32", use_last_error=True)
    def api(name,restype,*args):
        f=getattr(kernel,name)
        f.restype=restype
        f.argtypes=args
        return f
    def check(ok):
        if not ok:
            raise C.WinError(C.get_last_error())
    class Basic(C.Structure):
        _fields_=[
          ("processCPU",C.c_int64),("jobCPU",C.c_int64),("flags",W.DWORD),
          ("minimum",C.c_size_t),("maximum",C.c_size_t),("active",W.DWORD),
          ("affinity",C.c_size_t),("priority",W.DWORD),("scheduling",W.DWORD)]
    class Extended(C.Structure):
        _fields_=[("basic",Basic),("io",C.c_uint64*6),
          ("processMemory",C.c_size_t),("jobMemory",C.c_size_t),
          ("peakProcess",C.c_size_t),("peakJob",C.c_size_t)]
    create=api("CreateJobObjectW",W.HANDLE,C.c_void_p,W.LPCWSTR)
    close=api("CloseHandle",W.BOOL,W.HANDLE)
    setinfo=api("SetInformationJobObject",W.BOOL,W.HANDLE,C.c_int,C.c_void_p,W.DWORD)
    assign=api("AssignProcessToJobObject",W.BOOL,W.HANDLE,W.HANDLE)
    inside=api("IsProcessInJob",W.BOOL,W.HANDLE,W.HANDLE,C.POINTER(W.BOOL))
    job=create(None,None)
    check(job)
    try:
        info=Extended()
        # PROCESS_TIME, ACTIVE_PROCESS, PROCESS_MEMORY, KILL_ON_JOB_CLOSE
        info.basic.flags=0x2|0x8|0x100|0x2000
        info.basic.processCPU=3*10_000_000
        info.basic.active=1
        info.processMemory=256*1024*1024
        check(setinfo(job,9,C.byref(info),C.sizeof(info)))
        check(assign(job,int(child._handle)))
        active=W.BOOL()
        check(inside(int(child._handle),job,C.byref(active)))
        if not active.value:
            raise RuntimeError("job membership")
        return lambda: close(job)
    except BaseException:
        close(job)
        raise

def unix_limits():
    import resource
    for key,cap in [(resource.RLIMIT_CPU,3),(resource.RLIMIT_NOFILE,64),
                    (resource.RLIMIT_CORE,0),(resource.RLIMIT_FSIZE,0)]:
        hard=resource.getrlimit(key)[1]
        bound=cap if hard==resource.RLIM_INFINITY else min(cap,hard)
        resource.setrlimit(key,(bound,bound))

def run():
    payload=sys.stdin.buffer.read(9_000_001)
    if len(payload)>9_000_000:
        raise ValueError("oversize")
    root=Path(__file__).resolve().parent
    runner=str(root/'runner.js')
    env={k:os.environ[k] for k in ('SystemRoot','WINDIR') if k in os.environ}
    args=[sys.argv[1],"--permission","--allow-fs-read="+runner,"--no-addons","--disable-proto=throw",
          "--max-old-space-size=80","--stack-size=1024",runner]
    if os.name=='nt':
        backend="windows-job"
        config={"creationflags":subprocess.CREATE_NO_WINDOW}
    elif sys.platform in ('linux','darwin'):
        backend="unix-rlimit"
        config={"preexec_fn":unix_limits}
    else:
        raise RuntimeError("unsupported OS")
    with subprocess.Popen(args,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,
                          env=env,cwd=root,close_fds=True,**config) as child:
        release=None
        try:
            if os.name=='nt':
                release=windows_job(child)
            out,err=child.communicate(payload,timeout=5)
            if child.returncode or len(out)>2_000_000:
                raise RuntimeError("worker failed code "+str(child.returncode))
            result=json.loads(out)
            result["backend"]=backend
            sys.stdout.write(json.dumps(result,ensure_ascii=True,separators=(',',':')))
        finally:
            if child.poll() is None:
                child.kill()
                child.wait()
            if release:
                release()
if __name__=="__main__":
    try:
        run()
    except Exception as exc:
        print("PX isolation failed:",type(exc).__name__,getattr(exc,"winerror",""),str(exc)[:110],file=sys.stderr)
        sys.exit(1)
