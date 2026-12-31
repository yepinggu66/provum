package main

import (
	"bytes"
	_ "embed"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"math"
	"strings"
)

//go:embed boot/wasm.pxb
var wasmEmitter []byte

// Translate the checked syntax tree to a flat prefix stream for wasm.px.
// The backend assigns locals, encodes branches and lays out the module.
func (r *run) wasmModule(b []byte) []byte {
	tree := r.parse(source(b), 0, false)
	decode(r.compileTree(tree))
	functions := []any{}
	for _, f := range tree {
		r.at(f.token)
		must(f.tag == "fn", "Wasm 只允许函数定义")
		ops := []any{}
		var visit func(*node)
		block := func(body []*node) {
			for _, s := range body {
				visit(s)
			}
			ops = append(ops, []any{"end", f.line, "", ""})
		}
		visit = func(n *node) {
			r.at(n.token)
			var a, detail any = n.name, ""
			switch n.tag {
			case "literal":
				a = n.spec
				if n.spec == "Bool" {
					detail = n.value
				} else {
					must(n.spec == "Int" || n.spec == "Float", "Wasm 只支持标量")
					var raw [8]byte
					binary.LittleEndian.PutUint64(raw[:], math.Float64bits(numeric(n.value)))
					detail = raw
				}
			case "binary", "unary":
				a = n.v
			case "call":
				detail = len(n.args)
			case "let":
				detail = n.spec
			case "return":
				must(len(n.args) == 1, "需要返回标量")
			case "while", "if", "assign", "name", "expr", "break", "continue":
			default:
				fail("Wasm 不支持 " + n.tag)
			}
			ops = append(ops, []any{n.tag, n.line, a, detail})
			for _, v := range n.args {
				visit(v)
			}
			if n.tag == "while" || n.tag == "if" {
				block(n.body)
			}
			if n.tag == "if" {
				block(n.other)
			}
		}
		block(f.body)
		functions = append(functions, map[string]any{"name": f.name, "params": f.params, "result": f.spec, "line": f.line, "ops": ops})
	}
	data, err := json.Marshal(functions)
	must(err == nil, "Wasm 输入无效")
	backend := &run{budget: 16000000, grants: map[string]json.RawMessage{"functions": data}}
	result := backend.execute(decode(wasmEmitter))
	var module []byte
	must(len(result.Output) == 1 && json.Unmarshal([]byte(result.Output[0]), &module) == nil && bytes.HasPrefix(module, []byte{0, 97, 115, 109, 1, 0, 0, 0}), "Wasm 编译输出错误")
	return module
}

func (r *run) wasmCommand(args []string) {
	must(len(args) == 3 && strings.HasSuffix(strings.ToLower(args[1]), ".px") && strings.HasSuffix(strings.ToLower(args[2]), ".wasm"), "pxvm wasm FILE.px NEW.wasm")
	module := r.wasmModule(readFile(args[1], 524288))
	saveNew(args[2], module)
	fmt.Printf("Wasm | %d bytes | %s\n", len(module), digest(module))
}

//go:embed boot/app.html
var appHTML string

//go:embed boot/layout.html
var layoutHTML string

type appLayout struct {
	Title  string   `json:"title"`
	Hint   string   `json:"hint"`
	Values string   `json:"values"`
	Label  string   `json:"label"`
	Button string   `json:"button"`
	Accent string   `json:"accent"`
	Order  []string `json:"order"`
}

func readLayout(path string) appLayout {
	var d appLayout
	strict(readFile(path, 16384), &d)
	checkLayout(d)
	return d
}
func checkLayout(d appLayout) {
	must(len(d.Title) > 0 && len(d.Button) > 0 && len(d.Label) > 0 && units(d.Values) <= 800, "请填写标题、按钮名与结果列名称，检查初始数值长度")
	must(has([]string{"#086D63", "#3555BA", "#8344A0", "#AB5126"}, d.Accent), "未知配色")
	seen := map[string]bool{}
	for _, id := range d.Order {
		must(has([]string{"title", "input", "button", "table", "chart"}, id) && !seen[id], "重复或未知组件")
		seen[id] = true
	}
	must(seen["input"] && seen["button"] && (seen["chart"] || seen["table"]), "至少需要输入框、按钮和一个结果组件")
}
func (r *run) exportHTML(args []string) {
	template := appHTML
	var layout *appLayout
	if args[0] == "design" {
		must(len(args) == 4, "pxvm design FILE.px LAYOUT.json NEW.html")
		d := readLayout(args[2])
		layout = &d
		template = layoutHTML
		args = []string{"design", args[1], args[3]}
	}
	must(len(args) == 3 && strings.HasSuffix(strings.ToLower(args[1]), ".px") && strings.HasSuffix(strings.ToLower(args[2]), ".html"), "pxvm app FILE.px NEW.html")
	src := readFile(args[1], 524288)
	data := r.wasmModule(src)
	payload := map[string]any{"demo": false, "inputs": []int{0}}
	numbers := make([]int, len(data))
	for i, b := range data {
		numbers[i] = int(b)
	}
	payload["bytes"] = numbers
	for _, n := range r.parse(source(src), 0, false) {
		if n.name == "kernel" {
			payload["argument"] = n.params[0][1]
			payload["result"] = n.spec
		}
	}
	if layout != nil {
		payload["layout"] = layout
	}
	raw, err := json.Marshal(payload)
	must(err == nil && strings.Count(template, "/* PX_MODULE */") == 1, "应用模板错误")
	saveNew(args[2], []byte(strings.Replace(strings.Replace(template, "Project X 1.6", "Project X 1.8", 1), "/* PX_MODULE */", string(raw), 1)))
	fmt.Printf("HTML | kernel(%s) -> %s | %d bytes Wasm\n", payload["argument"], payload["result"], len(data))
}
