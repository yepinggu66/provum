//go:build desktop && windowapp

package main

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"syscall"
	"time"
	"unsafe"
)

const dw = 854

var dh, accent, page int
var pos = map[string]int{}
var spec windowSpec
var result windowResult
var message string
var bad bool

type eventRow struct {
	Time  string `json:"timeUTC"`
	Event string `json:"event"`
	OK    bool   `json:"ok"`
	Rows  int    `json:"rows"`
	Steps int    `json:"steps"`
}

var logItems []eventRow

func recordEvent(event string, ok bool) {
	logItems = append(logItems, eventRow{time.Now().UTC().Format(time.RFC3339), event, ok, len(result.Rows), result.Steps})
	if len(logItems) > 100 {
		logItems = logItems[1:]
	}
}
func saveLog(path string) {
	must(strings.EqualFold(filepath.Ext(path), ".json"), "审计记录请另存为 .json 文件")
	data, _ := json.MarshalIndent(map[string]any{"events": logItems, "engine": "windows-job", "sha256": digest(spec.Code), "allow": []string{"values"}, "maxSteps": 500000, "timeoutMs": 4000}, "", "  ")
	saveNew(path, data)
}
func init() { windowEntry = windowMain }
func windowMain() (status int) {
	args := os.Args[1:]
	runtime.LockOSThread()
	defer func() {
		if e := recover(); e != nil {
			status = 1
			fmt.Fprintln(os.Stderr, "PX", e)
			if len(args) == 0 {
				ui("MessageBoxW", 0, wide(fmt.Sprint(e)), wide("Project X"), 16)
			}
		}
	}()
	self, e := os.Executable()
	must(e == nil, "无法读取应用程序")
	spec = readWindow(readFile(self, 32<<20))
	if len(args) == 1 && args[0] == "--worker-stdin" {
		// A window worker can only execute the program bundled with this window.
		raw, err := io.ReadAll(io.LimitReader(os.Stdin, 10000001))
		must(err == nil && len(raw) <= 10000000, "PX 工作请求过大")
		var request payload
		strict(raw, &request)
		must(!request.Source && request.Steps == 500000 && request.SHA == digest(spec.Code) && bytes.Equal(request.Data, spec.Code) && len(request.Grants) == 1, "PX 工作请求不匹配")
		var values []float64
		strict(request.Grants["values"], &values)
		must(len(values) > 0 && len(values) <= 32, "PX 读数数量错误")
		for _, v := range values {
			numberList(jsFloat(v), spec.Argument)
		}
		vm := &run{grants: request.Grants, budget: request.Steps}
		json.NewEncoder(os.Stdout).Encode(vm.execute(decode(spec.Code)))
		return 0
	}
	if len(args) > 0 && args[0] == "--batch" {
		must(len(args) == 3 || len(args) == 4, "--batch IN OUT [AUDIT.json]")
		text := importNumbers(args[1], spec.Argument)
		recordEvent("import", true)
		result = spec.calculate(text)
		recordEvent("calculate", true)
		result.save(args[2])
		recordEvent("export", true)
		if len(args) > 3 {
			saveLog(args[3])
		}
		return 0
	}
	test := len(args) == 2 && args[0] == "--self-test" && strings.EqualFold(filepath.Ext(args[1]), ".png")
	must(test || len(args) == 0, "请双击启动窗口，或使用 --batch IN OUT [AUDIT.json]")
	makeUI()
	if test {
		ui("SetWindowPos", win, 0, 0xffffc000, 0xffffc000, 0, 0, 5)
		ui("ShowWindow", win, 4)
		ui("UpdateWindow", win)
		must(ui("GetMenu", win) != 0, "菜单创建失败")
		changeText("1,2,3,4,5,6")
		if _, ok := pos["table"]; ok {
			result = windowResult{Rows: make([]windowRow, 6)}
			for i := range result.Rows {
				result.Rows[i].Output = false
			}
			updateShape()
			ui("SendMessageW", ui("GetDlgItem", win, 5), 0xf5, 0, 0)
			must(page == 1, "翻页失败")
		}
		changeText("invalid")
		ui("SendMessageW", ui("GetDlgItem", win, 2), 0xf5, 0, 0)
		must(bad && len(result.Rows) == 0, "无效输入未被拒绝")
		ui("SendMessageW", win, 0x111, 3, 0)
		must(!bad && len(result.Rows) > 0, message)
		captureWindow(args[1])
		json.NewEncoder(os.Stdout).Encode(result)
		return 0
	}
	ui("ShowWindow", win, 1)
	ui("UpdateWindow", win)
	var msg [64]byte
	for {
		m := ptr(&msg[0])
		v := ui("GetMessageW", m, 0, 0, 0)
		if int32(v) <= 0 {
			break
		}
		if binaryKey(msg[:]) {
			continue
		}
		if ui("IsDialogMessageW", win, m) == 0 {
			ui("TranslateMessage", m)
			ui("DispatchMessageW", m)
		}
	}
	return 0
}
func binaryKey(msg []byte) bool {
	if binary.LittleEndian.Uint32(msg[8:]) == 0x100 && binary.LittleEndian.Uint64(msg[16:]) == 13 && ui("GetFocus") == edit {
		action(2)
		return true
	}
	return false
}
func makeUI() {
	d := spec.Layout
	rgb, _ := strconv.ParseInt(d.Accent[1:], 16, 32)
	accent = int(rgb)
	dh = 70
	for _, id := range d.Order {
		pos[id] = dh
		dh += map[string]int{"title": 68, "input": 60, "button": 52, "chart": 150, "table": 174}[id]
	}
	dh += 30
	instance = api(kernel, "GetModuleHandleW", 0)
	wc := wndClass{proc: syscall.NewCallback(winProc19), instance: instance, cursor: ui("LoadCursorW", 0, 32512), name: wide("PXWindow19")}
	must(ui("RegisterClassW", ptr(&wc)) != 0, "无法注册窗口")
	menu := ui("CreateMenu")
	file := ui("CreatePopupMenu")
	for _, option := range []struct {
		id   uintptr
		text string
	}{{10, "打开数据…  CSV / JSON / SQLite"}, {11, "另存结果…  CSV / JSON"}, {12, "另存审计记录…  JSON"}, {13, "退出"}} {
		ui("AppendMenuW", file, 0, option.id, wide(option.text))
	}
	ui("AppendMenuW", menu, 16, file, wide("文件(&F)"))
	ui("AppendMenuW", menu, 0, 3, wide("恢复示例(&R)"))
	ui("AppendMenuW", menu, 0, 14, wide("运行权限(&P)"))
	const style = 0x02ca0000
	bounds := rect{0, 0, dw, int32(dh)}
	ui("AdjustWindowRect", ptr(&bounds), style, 1)
	width, height := uintptr(bounds.r-bounds.l), uintptr(bounds.b-bounds.t)
	win = ui("CreateWindowExW", 0, wc.name, wide(d.Title+"  ·  Project X"), style, (max(ui("GetSystemMetrics", 0), width)-width)/2, (max(ui("GetSystemMetrics", 1), height)-height)/2, width, height, 0, menu, instance, 0)
	must(win != 0, "创建窗口失败")
	control := func(id uintptr, class, title string, style, x, y, w, h int) uintptr {
		v := ui("CreateWindowExW", 0, wide(class), wide(title), uintptr(style|0x50010000), uintptr(x), uintptr(y), uintptr(w), uintptr(h), win, id, instance, 0)
		must(v != 0, "控件创建失败")
		ui("SendMessageW", v, 0x30, font(16, false), 1)
		return v
	}
	edit = control(1, "EDIT", "", 0x00800080, 42, pos["input"]+8, 770, 36)
	ui("SendMessageW", edit, 0xc5, 800, 0)
	ui("SendMessageW", edit, 0xd3, 3, 10|10<<16)
	control(2, "BUTTON", d.Button, 11, 42, pos["button"], 176, 36)
	if y, ok := pos["table"]; ok {
		control(4, "BUTTON", "上一页", 11, 664, y+5, 68, 28)
		control(5, "BUTTON", "下一页", 11, 740, y+5, 68, 28)
	}
	action(3)
	ui("SetFocus", edit)
}
func updateShape() {
	ui("EnableWindow", ui("GetDlgItem", win, 4), uintptrBool(page > 0))
	ui("EnableWindow", ui("GetDlgItem", win, 5), uintptrBool((page+1)*5 < len(result.Rows)))
	redraw()
}
func uintptrBool(t bool) uintptr {
	if t {
		return 1
	}
	return 0
}
func action(id uintptr) {
	event := map[uintptr]string{2: "calculate", 3: "reset", 10: "import", 11: "export", 12: "audit"}[id]
	defer func() {
		if e := recover(); e != nil {
			bad = true
			message = fmt.Sprint(e)
			if event != "" {
				recordEvent(event, false)
			}
		}
		updateShape()
	}()
	switch id {
	case 2, 3, 10:
		if id == 10 {
			path := chooseFile(10)
			if path == "" {
				return
			}
			text := importNumbers(path, spec.Argument)
			changeText(text)
			recordEvent("import", true)
			event = "calculate"
		}
		if id == 3 {
			changeText(spec.Layout.Values)
		}
		buf := make([]uint16, 801)
		ui("GetWindowTextW", edit, ptr(&buf[0]), 801)
		text := syscall.UTF16ToString(buf)
		result = windowResult{}
		page = 0
		bad = false
		if id == 3 && strings.TrimSpace(text) == "" {
			message = "输入数值后点击计算"
			return
		}
		message = "正在计算…"
		redraw()
		ui("UpdateWindow", win)
		result = spec.calculate(text)
		message = fmt.Sprintf("已计算 %d 组      /      %d 步", len(result.Rows), result.Steps)
	case 4:
		page = max(0, page-1)
		return
	case 5:
		if (page+1)*5 < len(result.Rows) {
			page++
		}
		return
	case 11, 12:
		if id == 11 {
			must(len(result.Rows) > 0, "请先计算")
		}
		path := chooseFile(id)
		if path == "" {
			return
		}
		if id == 11 {
			result.save(path)
		} else {
			saveLog(path)
		}
		message = "已保存到新文件"
		bad = false
	case 13:
		ui("DestroyWindow", win)
		return
	case 14:
		ui("MessageBoxW", win, wide("计算函数只接收输入数值。文件由用户选择。每批上限 32 项、500000 步、4 秒。最近 100 条操作记录只保存在本次会话内，可手动另存。"), wide("运行权限"), 64)
		return
	default:
		return
	}
	recordEvent(event, true)
}

type ofn19 struct {
	Size                                    uint32
	Owner, Instance, Filter, Custom         uintptr
	MaxCustom, Index                        uint32
	File                                    uintptr
	MaxFile                                 uint32
	FileTitle                               uintptr
	MaxTitle                                uint32
	Dir, Title                              uintptr
	Flags                                   uint32
	Offset, Ext                             uint16
	Default, Data, Hook, Template, Reserved uintptr
	Reserved2, FlagsEx                      uint32
}

func chooseFile(id uintptr) string {
	raw := "CSV 数值文件 (*.csv)\x00*.csv\x00JSON 数据 (*.json)\x00*.json\x00\x00"
	if id == 10 {
		raw = "数值文件 (*.csv, *.json, *.sqlite)\x00*.csv;*.json;*.sqlite\x00\x00"
	}
	if id == 12 {
		raw = "JSON 审计记录 (*.json)\x00*.json\x00\x00"
	}
	filter := make([]uint16, 0, len(raw))
	for _, r := range raw {
		filter = append(filter, uint16(r))
	}
	buf := make([]uint16, 32768)
	var dialog ofn19
	dialog = ofn19{Size: uint32(unsafe.Sizeof(dialog)), Owner: win, Filter: ptr(&filter[0]), Index: 1, File: ptr(&buf[0]), MaxFile: 32768, Flags: 0x80000 | 0x800 | 8 | 4}
	key := "GetSaveFileNameW"
	if id == 10 {
		key = "GetOpenFileNameW"
		dialog.Flags |= 0x1000
	}
	dll := syscall.NewLazyDLL("comdlg32.dll")
	ok := api(dll, key, ptr(&dialog))
	runtime.KeepAlive(filter)
	if ok == 0 {
		must(api(dll, "CommDlgExtendedError") == 0, "文件对话框启动失败")
		return ""
	}
	path := syscall.UTF16ToString(buf)
	if id != 10 && filepath.Ext(path) == "" {
		if dialog.Index == 2 || id == 12 {
			path += ".json"
		} else {
			path += ".csv"
		}
	}
	return path
}
