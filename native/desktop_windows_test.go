//go:build desktop && windows

package main

import (
	"image"
	"image/png"
	"os"
	"runtime"
	"strings"
	"testing"
	"unsafe"
)

func TestNativeWindow(t *testing.T) {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	setup()
	defer ui("DestroyWindow", win)
	if report.err != "" || report.jump != 17 || report.delta != 10 {
		t.Fatal(report)
	}
	ui("SendMessageW", edit, 0xb1, 0, ^uintptr(0))
	ui("SendMessageW", edit, 0xc2, 1, wide("1, 2, 8"))
	if !stale {
		t.Fatal("stale")
	}
	ui("SendMessageW", win, 0x111, 2, 0)
	if report.err != "" || report.jump != 2 || report.delta != 6 {
		t.Fatal(report)
	}
	ui("SendMessageW", win, 0x111, 4, 0)
	if mode != "variation" || layout.labels[0] != "极差" || layout.values[0] != 7 || layout.values[3] != 3.5 {
		t.Fatal(layout)
	}
	changeText("bad")
	calculate()
	if report.err == "" {
		t.Fatal("invalid")
	}
	ui("SendMessageW", win, 0x111, 3, 0)
	if report.err != "" || len(report.values) != 36 {
		t.Fatal(report)
	}
	if dst := os.Getenv("PX_SCREEN"); dst != "" {
		ui("SendMessageW", win, 0x111, 4, 0)
		if mode != "variation" || layout.values[0] != 17 {
			t.Fatal(layout)
		}
		dc := ui("GetDC", win)
		defer ui("ReleaseDC", win, dc)
		mem := gd("CreateCompatibleDC", dc)
		defer gd("DeleteDC", mem)
		info := [11]int32{40, W, -H, 1 | (32 << 16)}
		var bits *byte
		bmp := gd("CreateDIBSection", dc, ptr(&info[0]), 0, ptr(&bits), 0, 0)
		if bmp == 0 {
			t.Fatal("bitmap")
		}
		defer gd("DeleteObject", bmp)
		old := gd("SelectObject", mem, bmp)
		defer gd("SelectObject", mem, old)
		draw(mem)
		for i := uintptr(1); i <= 4; i++ {
			c := ui("GetDlgItem", win, i)
			var r rect
			ui("GetWindowRect", c, ptr(&r))
			ui("MapWindowPoints", 0, win, ptr(&r), 2)
			gd("SaveDC", mem)
			gd("SetViewportOrgEx", mem, uintptr(r.l), uintptr(r.t), 0)
			ui("SendMessageW", c, 0x317, mem, 0x1e)
			gd("RestoreDC", mem, ^uintptr(0))
		}
		gd("GdiFlush")
		img := image.NewRGBA(image.Rect(0, 0, W, H))
		b := unsafe.Slice(bits, len(img.Pix))
		for i := 0; i < len(b); i += 4 {
			copy(img.Pix[i:], []byte{b[i+2], b[i+1], b[i], 255})
		}
		f, e := os.Create(dst)
		if e != nil {
			t.Fatal(e)
		}
		defer f.Close()
		if e = png.Encode(f, img); e != nil {
			t.Fatal(e)
		}
	}
	if !strings.Contains(sampleSeries, "65") {
		t.Fatal("sample")
	}
}
