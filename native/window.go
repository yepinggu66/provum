package main

import (
	"bytes"
	"encoding/binary"
	"encoding/csv"
	"encoding/json"
	"fmt"
	"math"
	"path/filepath"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"
)

var readDB = func(string) []float64 { fail("SQLite 需要 Windows x64"); return nil }
var windowTemplate []byte
var windowEntry func() int

const windowMark = "PXWIN019"

type windowSpec struct {
	Layout           appLayout
	Argument, Return string
	Code             []byte
}

func (r *run) windowProgram(src []byte, d appLayout) windowSpec {
	checkLayout(d)
	tree := r.parse(source(src), 0, false)
	a, b := "", ""
	for _, f := range tree {
		r.at(f.token)
		must(f.tag == "fn", "窗口程序只允许函数定义")
		if f.name == "kernel" {
			must(len(f.params) == 1, "kernel 须有一个参数")
			a, b = f.params[0][1], f.spec
		}
	}
	must(has([]string{"Int", "Float"}, a) && has([]string{"Int", "Float", "Bool"}, b), "需要 kernel(Int 或 Float) 返回 Int、Float 或 Bool")
	walkNodes(tree, func(n *node) {
		if n.tag == "call" && (n.name == "input" || n.name == "print") {
			r.at(n.token)
			fail("窗口函数不能直接读输入或打印，请通过 kernel 参数和返回值传递数据")
		}
	})
	arg := "__pxValue"
	if a == "Float" {
		arg = "float(" + arg + ")"
	}
	wrapper := "\nfor __pxValue in input(\"values\") { print(kernel(" + arg + ")) }\n"
	code := (&run{}).compile(append(bytes.Clone(src), wrapper...))
	decode(code)
	if strings.TrimSpace(d.Values) != "" {
		numberList(d.Values, a)
	}
	return windowSpec{d, a, b, code}
}
func (r *run) makeWindow(args []string) {
	must(len(args) == 4 && strings.EqualFold(filepath.Ext(args[1]), ".px") && strings.EqualFold(filepath.Ext(args[3]), ".exe"), "pxvm window FILE.px LAYOUT.json NEW.exe")
	must(len(windowTemplate) > 0, "当前构建未包含 Windows 模板，请使用 Windows 桌面发行版")
	spec := r.windowProgram(readFile(args[1], 524288), readLayout(args[2]))
	for _, s := range []string{spec.Layout.Title, spec.Layout.Hint, spec.Layout.Button, spec.Layout.Label, spec.Layout.Values} {
		must(!strings.ContainsRune(s, 0), "界面属性包含无效字符")
	}
	// The footer detects truncated or damaged data. It does not authenticate the publisher.
	raw, e := json.Marshal(spec)
	must(e == nil && len(raw) < 9<<20, "布局或字节码过大")
	data := append(bytes.Clone(windowTemplate), raw...)
	data = append(data, digest(raw)...)
	data = binary.LittleEndian.AppendUint32(data, uint32(len(raw)))
	data = append(data, windowMark...)
	saveNew(args[3], data)
	fmt.Printf("Windows x64 | kernel(%s) -> %s | PXB1 %s | windows-job\n", spec.Argument, spec.Return, digest(spec.Code))
}
func readWindow(b []byte) windowSpec {
	end := len(b) - 76
	must(end > 0 && string(b[len(b)-8:]) == windowMark, "窗口载荷不完整")
	size := int(binary.LittleEndian.Uint32(b[end+64:]))
	must(size > 0 && size < 9<<20 && size < end, "窗口载荷大小错误")
	data := b[end-size : end]
	must(digest(data) == string(b[end:end+64]), "窗口载荷校验失败")
	var w windowSpec
	strict(data, &w)
	checkLayout(w.Layout)
	decode(w.Code)
	return w
}
func numberList(s, kind string) []float64 {
	parts := strings.FieldsFunc(s, func(c rune) bool { return c == ',' || c == '，' || unicode.IsSpace(c) })
	must(len(parts) > 0 && len(parts) <= 32, "请输入 1 至 32 个数值，用空格或逗号分隔")
	xs := make([]float64, len(parts))
	for i, word := range parts {
		x, e := strconv.ParseFloat(word, 64)
		must(e == nil && !strings.ContainsAny(word, "_xX") && !math.IsInf(x, 0) && !math.IsNaN(x) && math.Abs(x) <= maxInt &&
			(kind != "Int" || math.Abs(x) <= maxInt && math.Trunc(x) == x), fmt.Sprintf("第 %d 项需要有效的 %s 数值", i+1, kind))
		xs[i] = x
	}
	return xs
}

type windowRow struct {
	Input  float64 `json:"value"`
	Output any     `json:"result"`
}
type windowResult struct {
	Rows  []windowRow `json:"rows"`
	Steps int         `json:"steps"`
}

func (w windowSpec) calculate(s string) windowResult {
	values := numberList(s, w.Argument)
	data, _ := json.Marshal(values)
	res := runJob(policy{SHA: digest(w.Code), Steps: 500000, Timeout: 4000}, w.Code, false, map[string]json.RawMessage{"values": data})
	must(len(res.Output) == len(values), "计算结果行数错误")
	result := windowResult{Steps: res.Steps}
	for i, text := range res.Output {
		var y any
		must(json.Unmarshal([]byte(text), &y) == nil, "返回值无效")
		_, isBool := y.(bool)
		_, isNum := y.(float64)
		must(w.Return == "Bool" && isBool || w.Return != "Bool" && isNum, "返回值类型错误")
		result.Rows = append(result.Rows, windowRow{values[i], y})
	}
	return result
}

// The host only passes numeric values into the VM, never a file name.
func importNumbers(path, kind string) string {
	var b []byte
	if strings.EqualFold(filepath.Ext(path), ".sqlite") {
		b, _ = json.Marshal(readDB(path))
	} else {
		b = bytes.TrimPrefix(readFile(path, 65536), []byte{239, 187, 191})
	}
	must(utf8.Valid(b), "需要 UTF-8 文件")
	values := []string{}
	switch strings.ToLower(filepath.Ext(path)) {
	case ".json", ".sqlite":
		var list []json.RawMessage
		strict(b, &list)
		for _, entry := range list {
			var n any
			strict(entry, &n)
			if obj, ok := n.(map[string]any); ok {
				n = obj["value"]
			}
			v, ok := n.(float64)
			must(ok, "JSON 需要数字数组或带 value 的记录数组")
			values = append(values, jsFloat(v))
		}
	case ".csv":
		rows, e := csv.NewReader(bytes.NewReader(b)).ReadAll()
		must(e == nil && len(rows) > 0, "CSV 格式错误")
		for i, row := range rows {
			must(len(row) == 1 || len(row) == 2 && len(rows[0]) == 2 && rows[0][0] == "value" && rows[0][1] == "result", "CSV 需要单列或 value,result 两列")
			if i == 0 && row[0] == "value" {
				continue
			}
			values = append(values, row[0])
		}
	default:
		fail("只接受 .csv、.json 或 .sqlite")
	}
	for _, s := range values {
		must(len(numberList(s, kind)) == 1, "每项只允许一个数值")
	}
	text := strings.Join(values, ", ")
	must(units(text) <= 800, "输入超过 800 字符")
	numberList(text, kind)
	return text
}
func (res windowResult) save(path string) {
	must(len(res.Rows) > 0, "请先计算")
	switch strings.ToLower(filepath.Ext(path)) {
	case ".json":
		data, err := json.MarshalIndent(res.Rows, "", "  ")
		must(err == nil, "JSON 生成失败")
		saveNew(path, data)
	case ".csv":
		var buf bytes.Buffer
		writer := csv.NewWriter(&buf)
		writer.UseCRLF = true
		writer.Write([]string{"value", "result"})
		for _, row := range res.Rows {
			b, _ := json.Marshal(row.Output)
			writer.Write([]string{jsFloat(row.Input), string(b)})
		}
		writer.Flush()
		saveNew(path, buf.Bytes())
	default:
		fail("请使用 .csv 或 .json 扩展名")
	}
}
