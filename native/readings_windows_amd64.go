package main

import (
	"math"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"syscall"
	"unsafe"
)

// Only the host chooses a file. The PX program gets a snapshot of a numeric column.
func init() { readDB = sqliteReadings }
func sqliteReadings(path string) []float64 {
	p, err := filepath.Abs(path)
	must(err == nil && !strings.HasPrefix(p, `\\`) && strings.EqualFold(filepath.Ext(p), ".sqlite"), "请指定本地 .sqlite 文件")
	info, err := os.Stat(p)
	must(err == nil && info.Mode().IsRegular() && info.Size() <= 16<<20, "数据库不存在或超过 16 MiB")
	dll := syscall.NewLazyDLL(filepath.Join(os.Getenv("SystemRoot"), "System32", "winsqlite3.dll"))
	must(dll.Load() == nil, "本系统没有可用的 Windows SQLite 组件")
	var db uintptr
	name, err := syscall.BytePtrFromString(p)
	must(err == nil, "文件名无效")
	rc, _, _ := dll.NewProc("sqlite3_open_v2").Call(uintptr(unsafe.Pointer(name)), uintptr(unsafe.Pointer(&db)), 1, 0)
	runtime.KeepAlive(name)
	if db != 0 {
		defer dll.NewProc("sqlite3_close").Call(db)
	}
	must(rc == 0, "无法以只读方式打开 SQLite 数据库")
	query := func(sql string, consume func(uintptr)) {
		var stmt uintptr
		s, _ := syscall.BytePtrFromString(sql)
		rc, _, _ := dll.NewProc("sqlite3_prepare_v2").Call(db, uintptr(unsafe.Pointer(s)), 0xffffffff, uintptr(unsafe.Pointer(&stmt)), 0)
		runtime.KeepAlive(s)
		must(rc == 0, "需要普通表 readings 和数值列 value")
		defer dll.NewProc("sqlite3_finalize").Call(stmt)
		step := dll.NewProc("sqlite3_step")
		for {
			code, _, _ := step.Call(stmt)
			if code == 101 {
				break
			}
			must(code == 100, "SQLite 读取失败")
			consume(stmt)
		}
	}
	query("PRAGMA query_only=ON", nil)
	query("PRAGMA trusted_schema=OFF", nil)
	found := false
	query("SELECT 1 FROM sqlite_master WHERE name='readings' AND type='table' AND upper(sql) LIKE 'CREATE TABLE %'", func(uintptr) { found = true })
	must(found, "请使用名为 readings 的普通表")
	var result []float64
	typ := dll.NewProc("sqlite3_column_type")
	value := dll.NewProc("sqlite3_column_double")
	query("SELECT value FROM readings ORDER BY rowid LIMIT 33", func(stmt uintptr) {
		k, _, _ := typ.Call(stmt, 0)
		must(k == 1 || k == 2, "value 仅支持非空数值")
		_, r, _ := value.Call(stmt, 0)
		f := math.Float64frombits(uint64(r))
		must(!math.IsInf(f, 0) && !math.IsNaN(f) && math.Abs(f) <= maxInt, "超出数值范围")
		result = append(result, f)
	})
	must(len(result) > 0 && len(result) <= 32, "数据库需含 1 至 32 项读数")
	return result
}
