package main

import (
	"runtime"
	"syscall"
	"unsafe"
)

// No code or grants are sent until membership is confirmed.
type jobLimits struct {
	processTime, jobTime                           int64
	flags                                          uint32
	minimum, maximum                               uintptr
	active                                         uint32
	affinity                                       uintptr
	priority, scheduling                           uint32
	io                                             [6]uint64
	processMemory, jobMemory, peakProcess, peakJob uintptr
}

func attachJob(pid int) (func(), error) {
	if unsafe.Sizeof(uintptr(0)) != 8 || unsafe.Sizeof(jobLimits{}) != 144 {
		return nil, syscall.EINVAL
	}
	kernel := syscall.NewLazyDLL("kernel32.dll")
	create := kernel.NewProc("CreateJobObjectW")
	set := kernel.NewProc("SetInformationJobObject")
	assign := kernel.NewProc("AssignProcessToJobObject")
	contains := kernel.NewProc("IsProcessInJob")
	proc, err := syscall.OpenProcess(0x100|0x1|0x400, false, uint32(pid))
	if err != nil {
		return nil, err
	}
	defer syscall.CloseHandle(proc)
	job, _, e := create.Call(0, 0)
	if job == 0 {
		return nil, e
	}
	closeJob := func() { syscall.CloseHandle(syscall.Handle(job)) }
	// PROCESS_TIME | ACTIVE_PROCESS | PROCESS_MEMORY | KILL_ON_JOB_CLOSE
	limits := jobLimits{flags: 0x210a, processTime: 30000000, active: 1, processMemory: 256 << 20}
	ok, _, e := set.Call(job, 9, uintptr(unsafe.Pointer(&limits)), unsafe.Sizeof(limits))
	runtime.KeepAlive(&limits)
	if ok == 0 {
		closeJob()
		return nil, e
	}
	ok, _, e = assign.Call(job, uintptr(proc))
	if ok == 0 {
		closeJob()
		return nil, e
	}
	var yes int32
	ok, _, e = contains.Call(uintptr(proc), job, uintptr(unsafe.Pointer(&yes)))
	if ok == 0 || yes == 0 {
		closeJob()
		return nil, e
	}
	return closeJob, nil
}
