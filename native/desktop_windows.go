//go:build desktop && windows

package main

import (
	"fmt"
	"math"
	"os"
	"runtime"
	"strconv"
	"strings"
	"syscall"
	"unsafe"
)

var user = syscall.NewLazyDLL("user32.dll")
var gdi = syscall.NewLazyDLL("gdi32.dll")
var shell = syscall.NewLazyDLL("shell32.dll")
var kernel = syscall.NewLazyDLL("kernel32.dll")
var apis = map[string]*syscall.LazyProc{}

func api(d *syscall.LazyDLL, k string, a ...uintptr) uintptr {
	p := apis[k]
	if p == nil {
		p = d.NewProc(k)
		apis[k] = p
	}
	v, _, _ := p.Call(a...)
	return v
}
func ui(k string, a ...uintptr) uintptr { return api(user, k, a...) }
func gd(k string, a ...uintptr) uintptr { return api(gdi, k, a...) }
func ptr[T any](v *T) uintptr           { return uintptr(unsafe.Pointer(v)) }

var widePool = map[string]*uint16{}

func wide(s string) uintptr {
	if widePool[s] == nil {
		widePool[s] = syscall.StringToUTF16Ptr(s)
	}
	return ptr(widePool[s])
}

type rect struct{ l, t, r, b int32 }
type wndClass struct {
	style                                     uint32
	proc                                      uintptr
	classExtra, windowExtra                   int32
	instance, icon, cursor, brush, menu, name uintptr
}
type drawItem struct {
	typ, id, item, action, state uint32
	window, dc                   uintptr
	bounds                       rect
	data                         uintptr
}

const (
	W     = 964
	H     = 650
	ink   = 0x112D3C
	muted = 0x526C7B
	teal  = 0x007E72
	coral = 0xBD4D24
	paper = 0xFFFFFF
	cloud = 0xF2F6F7
	grid  = 0xDFE8EB
)

var win, edit, instance uintptr
var report seriesResult
var layout panelView
var viewImage = defaultView
var mode = "overview"

func refreshPanel() {
	if report.err == "" {
		next, msg := viewFor(viewImage, report, mode)
		if msg != "" {
			report.err = msg
		} else {
			layout = next
		}
	}
	for id, name := range map[uintptr]string{2: layout.submit, 3: layout.restore, 4: layout.toggle} {
		button := ui("GetDlgItem", win, id)
		if button != 0 {
			s := syscall.StringToUTF16Ptr(name)
			ui("SetWindowTextW", button, ptr(s))
			runtime.KeepAlive(s)
			ui("InvalidateRect", button, 0, 1)
		}
	}
	redraw()
}

var stale bool
var fonts = map[int]uintptr{}

func init()                 { application = desktopMain }
func color(rgb int) uintptr { return uintptr(rgb&255)<<16 | uintptr(rgb&65280) | uintptr(rgb>>16) }
func brush(rgb int) uintptr { return gd("CreateSolidBrush", color(rgb)) }
func fill(dc uintptr, x, y, w, h, c int) {
	r := rect{int32(x), int32(y), int32(x + w), int32(y + h)}
	b := brush(c)
	ui("FillRect", dc, ptr(&r), b)
	gd("DeleteObject", b)
}
func font(sz int, bold bool) uintptr {
	key, weight := sz, 400
	if bold {
		key = -key
		weight = 650
	}
	if f := fonts[key]; f != 0 {
		return f
	}
	f := gd("CreateFontW", uintptr(-sz), 0, 0, 0, uintptr(weight), 0, 0, 0, 1, 0, 0, 5, 0, wide("Microsoft YaHei UI"))
	fonts[key] = f
	return f
}
func label(dc uintptr, x, y, w, h, sz, c int, bold bool, align int, s string) {
	r := rect{int32(x), int32(y), int32(x + w), int32(y + h)}
	old := gd("SelectObject", dc, font(sz, bold))
	gd("SetBkMode", dc, 1)
	gd("SetTextColor", dc, color(c))
	text, _ := syscall.UTF16FromString(s)
	if len(text) > 0 {
		ui("DrawTextW", dc, ptr(&text[0]), uintptr(len(text)-1), ptr(&r), uintptr(0x0800|0x8000|0x20|4|align))
		runtime.KeepAlive(text)
	}
	gd("SelectObject", dc, old)
}
func line(dc uintptr, x, y, a, b, width, c int) {
	pen := gd("CreatePen", 0, uintptr(width), color(c))
	old := gd("SelectObject", dc, pen)
	gd("MoveToEx", dc, uintptr(x), uintptr(y), 0)
	gd("LineTo", dc, uintptr(a), uintptr(b))
	gd("SelectObject", dc, old)
	gd("DeleteObject", pen)
}
func dot(dc uintptr, x, y, r, c int) {
	b := brush(c)
	old := gd("SelectObject", dc, b)
	p := gd("SelectObject", dc, gd("GetStockObject", 8))
	gd("Ellipse", dc, uintptr(x-r), uintptr(y-r), uintptr(x+r+1), uintptr(y+r+1))
	gd("SelectObject", dc, p)
	gd("SelectObject", dc, old)
	gd("DeleteObject", b)
}
func number(x float64) string {
	if x == 0 {
		return "0"
	}
	if math.Abs(x) > 1e6 || math.Abs(x) < 0.001 {
		return strconv.FormatFloat(x, 'g', 5, 64)
	}
	return strings.TrimRight(strings.TrimRight(fmt.Sprintf("%.3f", x), "0"), ".")
}
func draw(dc uintptr) {
	fill(dc, 0, 0, W, H, cloud)
	fill(dc, 0, 0, W, 72, ink)
	fill(dc, 28, 18, 36, 36, teal)
	line(dc, 35, 39, 41, 39, 2, paper)
	line(dc, 41, 39, 45, 27, 2, paper)
	line(dc, 45, 27, 50, 45, 2, paper)
	line(dc, 50, 45, 54, 35, 2, paper)
	line(dc, 54, 35, 59, 35, 2, paper)
	label(dc, 78, 13, 192, 44, 24, paper, true, 0, layout.title)
	label(dc, 225, 19, 274, 36, 14, 0xB4D0D7, false, 0, "PROJECT X   /   SIGNAL   1.6")
	ok := report.err == "" && !stale && len(report.values) > 1
	badge := "等待分析"
	if ok {
		badge = "解释器与虚拟机结果一致"
	}
	label(dc, 512, 16, 271, 40, 14, 0x88E1CB, true, 2, badge)
	fill(dc, 28, 94, 908, 95, paper)
	for i, title := range layout.labels {
		x := 48 + i*181
		if i > 0 {
			fill(dc, x-20, 113, 1, 56, grid)
		}
		label(dc, x, 105, 155, 25, 14, muted, false, 0, title)
		value := "—"
		if ok {
			value = number(layout.values[i])
		}
		size := 26
		if len(value) > 8 {
			size = 19
		}
		label(dc, x, 129, 155, 43, size, ink, true, 0, value)
	}
	fill(dc, 28, 207, 908, 274, paper)
	label(dc, 48, 219, 225, 31, 17, ink, true, 0, layout.chart)
	fill(dc, 694, 235, 20, 2, teal)
	label(dc, 722, 221, 85, 28, 13, muted, false, 0, layout.legend)
	dot(dc, 819, 235, 4, coral)
	label(dc, 832, 221, 100, 28, 13, muted, false, 0, layout.marker)
	if ok {
		chart(dc)
	} else {
		msg := report.err
		if stale {
			msg = "数据已变更，请点击「分析数据」"
		}
		label(dc, 62, 320, 840, 45, 17, coral, false, 1, msg)
	}
	fill(dc, 28, 499, 908, 131, paper)
	label(dc, 48, 510, 96, 27, 16, ink, true, 0, layout.input)
	label(dc, 142, 510, 665, 27, 13, muted, false, 0, "可粘贴数字或拖入 CSV、TXT、JSON 数组文件，按原始顺序分析 2 至 2,000 项")
	fill(dc, 47, 546, 692, 67, 0xBECFD5)
}
func chart(dc uintptr) {
	v := report
	xs := v.values
	n := len(xs)
	span := v.high - v.low
	if span == 0 {
		span = math.Max(1, math.Abs(v.high)*.1)
	}
	lo, hi := v.low-span*.16, v.high+span*.16
	xx := func(i int) int { return 133 + 765*i/(n-1) }
	yy := func(value float64) int { return 264 + int(math.Round((hi-value)/(hi-lo)*135)) }
	for i := 0; i < 4; i++ {
		y := 264 + i*45
		fill(dc, 133, y, 766, 1, grid)
		label(dc, 35, y-12, 87, 24, 12, muted, false, 2, number(hi-(hi-lo)*float64(i)/3))
	}
	for i := 133; i < 899; i += 9 {
		fill(dc, i, yy(v.avg), 5, 1, 0x7AB8B3)
	}
	for i := 1; i < n; i++ {
		c := teal
		if i == v.jump && v.delta != 0 {
			c = coral
		}
		line(dc, xx(i-1), yy(xs[i-1]), xx(i), yy(xs[i]), 2, c)
	}
	if n <= 80 {
		for i, x := range xs {
			dot(dc, xx(i), yy(x), 3, teal)
		}
	}
	if v.delta != 0 {
		dot(dc, xx(v.jump), yy(xs[v.jump]), 6, coral)
	}
	for i := 0; i <= min(6, n-1); i++ {
		k := i * (n - 1) / min(6, n-1)
		label(dc, xx(k)-26, 403, 52, 21, 12, muted, false, 1, strconv.Itoa(k+1))
	}
	s := "所有数据点数值相同"
	if v.delta > 0 {
		s = fmt.Sprintf("第 %d → %d 项   ·   %s → %s   ·   绝对变化 %s", v.jump, v.jump+1, number(xs[v.jump-1]), number(xs[v.jump]), number(v.delta))
	}
	label(dc, 48, 436, 710, 28, 14, ink, true, 0, s)
	label(dc, 753, 436, 153, 28, 13, muted, false, 2, "虚线表示平均值")
}
func redraw() { ui("InvalidateRect", win, 0, 0) }
func changeText(s string) {
	str, _ := syscall.UTF16FromString(s)
	if len(str) == 0 {
		return
	}
	ui("SetWindowTextW", edit, ptr(&str[0]))
	runtime.KeepAlive(str)
}
func calculate() {
	chars := make([]uint16, 65537)
	n := ui("GetWindowTextW", edit, ptr(&chars[0]), uintptr(len(chars)))
	report = analyzeSeries(syscall.UTF16ToString(chars[:n]))
	stale = false
	refreshPanel()
}
func dropFiles(h uintptr) {
	defer api(shell, "DragFinish", h)
	defer func() {
		if recover() != nil {
			stale = false
			report = seriesResult{err: "请拖入一个 UTF-8 文本、CSV 或 JSON 数组文件，最多 64 KiB"}
			redraw()
		}
	}()
	must(api(shell, "DragQueryFileW", h, 0xffffffff, 0, 0) == 1, "file")
	buf := make([]uint16, 32768)
	api(shell, "DragQueryFileW", h, 0, ptr(&buf[0]), uintptr(len(buf)))
	path := syscall.UTF16ToString(buf)
	low := strings.ToLower(path)
	must(strings.HasSuffix(low, ".txt") || strings.HasSuffix(low, ".csv") || strings.HasSuffix(low, ".json"), "file")
	s := source(readFile(path, 65536))
	must(!strings.ContainsRune(s, 0), "text")
	changeText(s)
	calculate()
}
func wndProc(hwnd, msg, w, l uintptr) uintptr {
	switch msg {
	case 2:
		ui("PostQuitMessage", 0)
		return 0
	case 15:
		var paint [96]byte
		dc := ui("BeginPaint", hwnd, ptr(&paint[0]))
		mem := gd("CreateCompatibleDC", dc)
		bmp := gd("CreateCompatibleBitmap", dc, W, H)
		old := gd("SelectObject", mem, bmp)
		draw(mem)
		gd("BitBlt", dc, 0, 0, W, H, mem, 0, 0, 0x00cc0020)
		gd("SelectObject", mem, old)
		gd("DeleteObject", bmp)
		gd("DeleteDC", mem)
		ui("EndPaint", hwnd, ptr(&paint[0]))
		return 0
	case 20:
		return 1
	case 0x2b:
		if l == 0 || w < 2 || w > 4 {
			return 0
		}
		// Copy the native DRAWITEMSTRUCT for this paint callback only.
		var item drawItem
		api(kernel, "RtlMoveMemory", ptr(&item), l, unsafe.Sizeof(item))
		bg, fg, name := teal, paper, layout.submit
		if item.id == 3 {
			bg, fg, name = 0xE3F1F1, ink, layout.restore
		}
		if item.id == 4 {
			bg, fg, name = 0xD5F5E9, ink, layout.toggle
		}
		if item.state&1 != 0 {
			bg, fg = ink, paper
		}
		width, height := int(item.bounds.r), int(item.bounds.b)
		fill(item.dc, 0, 0, width, height, bg)
		label(item.dc, 0, 0, width, height, 14, fg, true, 1, name)
		if item.state&16 != 0 {
			ui("DrawFocusRect", item.dc, ptr(&item.bounds))
		}
		return 1
	case 0x111:
		switch w & 0xffff {
		case 1:
			if w>>16 == 0x300 {
				stale = true
				redraw()
			}
		case 2:
			calculate()
		case 4:
			if !stale && report.err == "" {
				if mode == "overview" {
					mode = "variation"
				} else {
					mode = "overview"
				}
				refreshPanel()
			}
		case 3:
			mode = "overview"
			changeText(sampleSeries)
			calculate()
		}
		return 0
	case 0x233:
		dropFiles(w)
		return 0
	}
	return ui("DefWindowProcW", hwnd, msg, w, l)
}
func setup() {
	layout, _ = viewFor(defaultView, analyzeSeries(sampleSeries), mode)
	instance = api(kernel, "GetModuleHandleW", 0)
	wc := wndClass{proc: syscall.NewCallback(wndProc), instance: instance, cursor: ui("LoadCursorW", 0, 32512), name: wide("ProjectXSignal15")}
	must(ui("RegisterClassW", ptr(&wc)) != 0, "注册窗口失败")
	var bounds = rect{0, 0, W, H}
	const style = 0x02ca0000
	ui("AdjustWindowRect", ptr(&bounds), style, 0)
	width, height := uintptr(bounds.r-bounds.l), uintptr(bounds.b-bounds.t)
	win = ui("CreateWindowExW", 0, wc.name, wide("Project X Signal  ·  序列分析"), style, (max(ui("GetSystemMetrics", 0), width)-width)/2, (max(ui("GetSystemMetrics", 1), height)-height)/2, width, height, 0, 0, instance, 0)
	must(win != 0, "窗口创建失败")
	control := func(id uintptr, class, title string, style, x, y, w, h uintptr) uintptr {
		v := ui("CreateWindowExW", 0, wide(class), wide(title), 0x50010000|style, x, y, w, h, win, id, instance, 0)
		must(v != 0, "控件创建失败")
		ui("SendMessageW", v, 0x30, font(15, false), 1)
		return v
	}
	edit = control(1, "EDIT", "", 0x00201044, 48, 547, 690, 65)
	ui("SendMessageW", edit, 0xc5, 65536, 0)
	ui("SendMessageW", edit, 0xd3, 3, 8|8<<16)
	control(2, "BUTTON", "分析数据", 11, 758, 546, 156, 31)
	control(3, "BUTTON", "恢复示例", 11, 758, 582, 156, 31)
	control(4, "BUTTON", layout.toggle, 11, 806, 18, 130, 36)
	api(shell, "DragAcceptFiles", win, 1)
	changeText(sampleSeries)
	calculate()
}
func readView(path string) (b []byte) {
	defer func() {
		if recover() != nil {
			b = nil
		}
	}()
	return readFile(path, maxBytes)
}
func desktopMain() int {
	if windowEntry != nil {
		return windowEntry()
	}
	runtime.LockOSThread()
	if len(os.Args) > 1 {
		if len(os.Args) != 3 || os.Args[1] != "--view" {
			ui("MessageBoxW", 0, wide("ProjectX-Signal.exe --view panel.pxb"), wide("Project X"), 16)
			return 2
		}
		b := readView(os.Args[2])
		if len(b) == 0 {
			ui("MessageBoxW", 0, wide("面板文件无效"), wide("Project X"), 16)
			return 1
		}
		if _, msg := viewFor(b, analyzeSeries(sampleSeries), mode); msg != "" {
			ui("MessageBoxW", 0, wide(msg), wide("Project X"), 16)
			return 1
		}
		viewImage = b
	}
	setup()
	ui("ShowWindow", win, 1)
	ui("UpdateWindow", win)
	var msg [64]byte
	for {
		m := ptr(&msg[0])
		v := ui("GetMessageW", m, 0, 0, 0)
		if v == 0 || int32(v) < 0 {
			break
		}
		if ui("IsDialogMessageW", win, m) == 0 {
			ui("TranslateMessage", m)
			ui("DispatchMessageW", m)
		}
	}
	return 0
}
