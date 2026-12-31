//go:build desktop && windowapp

package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"image"
	"image/png"
	"math"
	"unsafe"
)

func winProc19(hwnd, msg, w, l uintptr) uintptr {
	switch msg {
	case 2:
		ui("PostQuitMessage", 0)
		return 0
	case 20:
		return 1
	case 15:
		var paint [96]byte
		dc := ui("BeginPaint", hwnd, ptr(&paint[0]))
		mem := gd("CreateCompatibleDC", dc)
		bmp := gd("CreateCompatibleBitmap", dc, dw, uintptr(dh))
		old := gd("SelectObject", mem, bmp)
		drawWindow(mem)
		gd("BitBlt", dc, 0, 0, dw, uintptr(dh), mem, 0, 0, 0x00cc0020)
		gd("SelectObject", mem, old)
		gd("DeleteObject", bmp)
		gd("DeleteDC", mem)
		ui("EndPaint", hwnd, ptr(&paint[0]))
		return 0
	case 0x2b:
		if l == 0 {
			return 0
		}
		var item drawItem
		api(kernel, "RtlMoveMemory", ptr(&item), l, unsafe.Sizeof(item))
		cw, ch := int(item.bounds.r), int(item.bounds.b)
		name, bg, fg := spec.Layout.Button, accent, paper
		if w == 4 || w == 5 {
			name = "上一页"
			if w == 5 {
				name = "下一页"
			}
			bg = 0xe8f0f3
			fg = ink
			if item.state&4 != 0 {
				fg = 0x94a9b7
			}
		}
		if item.state&1 != 0 {
			bg = ink
			fg = paper
		}
		fill(item.dc, 0, 0, cw, ch, bg)
		label(item.dc, 4, 0, cw-8, ch, 14, fg, true, 1, name)
		if item.state&16 != 0 {
			ui("DrawFocusRect", item.dc, ptr(&item.bounds))
		}
		return 1
	case 0x111:
		id := w & 0xffff
		if id == 1 {
			if w>>16 == 0x300 {
				result = windowResult{}
				page = 0
				message = "输入已改变，请重新计算"
				bad = false
				updateShape()
			}
		} else if w>>16 == 0 {
			action(id)
		}
		return 0
	}
	return ui("DefWindowProcW", hwnd, msg, w, l)
}
func rowY(r windowRow) float64 {
	if r.Output == true {
		return 1
	}
	if r.Output == false {
		return 0
	}
	return r.Output.(float64)
}
func drawWindow(dc uintptr) {
	d := spec.Layout
	fill(dc, 0, 0, dw, dh, 0xf1f5f7)
	fill(dc, 0, 0, dw, 56, 0x132b3e)
	fill(dc, 26, 12, 32, 32, accent)
	label(dc, 26, 12, 32, 32, 22, paper, true, 1, "X")
	label(dc, 72, 9, 360, 38, 18, paper, true, 0, "Project X    /    Desktop")
	label(dc, 450, 10, 370, 36, 14, 0xa5dfd4, false, 2, "本地运行      ·      Windows Job      /      1.9")
	for _, id := range d.Order {
		y := pos[id]
		switch id {
		case "title":
			label(dc, 40, y, 770, 32, 23, ink, true, 0, d.Title)
			label(dc, 41, y+32, 770, 26, 15, muted, false, 0, d.Hint)
		case "button":
			c := accent
			if bad {
				c = coral
			}
			label(dc, 238, y, 568, 36, 15, c, false, 0, message)
		case "chart":
			fill(dc, 26, y, 802, 138, paper)
			label(dc, 42, y+4, 435, 26, 15, ink, true, 0, d.Label)
			if len(result.Rows) == 0 {
				label(dc, 40, y+50, 770, 34, 14, muted, false, 1, "等待计算")
				continue
			}
			lo, hi := 0.0, 0.0
			for _, r := range result.Rows {
				v := rowY(r)
				lo = math.Min(lo, v)
				hi = math.Max(hi, v)
			}
			scale := math.Max(math.Abs(hi), math.Abs(lo))
			if scale == 0 {
				scale = 1
			}
			span := hi/scale - lo/scale
			if span == 0 {
				span = 1
			}
			desc := "范围   " + number(lo) + "  至  " + number(hi)
			if spec.Return == "Bool" {
				desc = "true = 1     /     false = 0"
			}
			label(dc, 486, y+4, 320, 26, 14, muted, false, 2, desc)
			n := len(result.Rows)
			step := 770 / n
			bar := min(64, step-6)
			base := y + 35 + int(math.Round(72*(hi/scale)/span))
			fill(dc, 42, base, 770, 1, grid)
			for i, r := range result.Rows {
				h := int(math.Round(72 * (rowY(r) / scale) / span))
				x := 42 + i*step + step/2
				c := accent
				if h < 0 {
					c = coral
				}
				fill(dc, x-bar/2, min(base, base-h), bar, max(1, max(h, -h)), c)
				text := number(r.Input)
				if n > 10 {
					text = fmt.Sprint(i + 1)
				}
				label(dc, x-step/2, y+110, step, 22, 13, muted, false, 1, text)
			}
		case "table":
			fill(dc, 26, y, 802, 166, paper)
			for k, text := range []string{"序号", "输入", d.Label} {
				label(dc, []int{42, 128, 380}[k], y+3, []int{76, 230, 270}[k], 32, 14, muted, true, 0, text)
			}
			fill(dc, 40, y+37, 772, 1, grid)
			for i := 0; i < 5 && page*5+i < len(result.Rows); i++ {
				index := page*5 + i
				r := result.Rows[index]
				top := y + 39 + i*24
				if i%2 == 1 {
					fill(dc, 36, top, 780, 24, 0xf5f8fa)
				}
				label(dc, 42, top, 80, 24, 14, muted, false, 0, fmt.Sprintf("%02d", index+1))
				label(dc, 128, top, 242, 24, 15, ink, false, 0, jsFloat(r.Input))
				raw, _ := json.Marshal(r.Output)
				label(dc, 380, top, 412, 24, 15, accent, true, 0, string(raw))
			}
		}
	}
	label(dc, 40, dh-30, 770, 26, 13, muted, false, 0, "kernel("+spec.Argument+") → "+spec.Return+"       /       最多 32 项，空格或逗号分隔，按 Enter 计算")
}
func captureWindow(path string) {
	dc := ui("GetDC", win)
	defer ui("ReleaseDC", win, dc)
	mem := gd("CreateCompatibleDC", dc)
	defer gd("DeleteDC", mem)
	bmp := gd("CreateCompatibleBitmap", dc, dw, uintptr(dh))
	defer gd("DeleteObject", bmp)
	old := gd("SelectObject", mem, bmp)
	must(ui("PrintWindow", win, mem, 1) != 0, "绘制失败")
	gd("SelectObject", mem, old)
	img := image.NewRGBA(image.Rect(0, 0, dw, dh))
	header := [11]int32{40, dw, -int32(dh), 32<<16 | 1}
	must(gd("GetDIBits", dc, bmp, 0, uintptr(dh), ptr(&img.Pix[0]), ptr(&header[0]), 0) != 0, "截图失败")
	for i := 0; i < len(img.Pix); i += 4 {
		p := img.Pix[i : i+4]
		p[0], p[2], p[3] = p[2], p[0], 255
	}
	var b bytes.Buffer
	must(png.Encode(&b, img) == nil, "PNG 编码失败")
	saveNew(path, b.Bytes())
}
