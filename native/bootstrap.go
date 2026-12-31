package main

import (
	"bytes"
	_ "embed"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"unicode/utf8"
)

//go:embed boot/compiler.px
var bootSource []byte

//go:embed boot/seed.pxb
var bootSeed []byte

// The host accepts an ordered stream of PXB1 records. It does not parse PX
// syntax, select opcodes, plan control flow, or call the Go frontend.
type assembler struct {
	c        compiler
	pending  map[int]bool
	requests map[string]bool
}

func arrayOf(v any) []any { return asBox(v, "Array").values }
func bootArgument(x any) any {
	switch v := x.(type) {
	case *Box:
		xs := arrayOf(v)
		a := make([]any, len(xs))
		for i, v := range xs {
			a[i] = bootArgument(v)
		}
		return a
	default:
		return x
	}
}
func (a *assembler) accept(args []any) {
	must(len(args) > 0, "empty compiler record")
	c := &a.c
	op := asStr(args[0])
	pc := len(c.code)
	switch op {
	case "request":
		var key string
		must(len(args) == 2 && json.Unmarshal([]byte(asStr(args[1])), &key) == nil, "资源名称无效")
		_, ok := a.requests[key]
		must(ok, "未声明输入 "+key)
		a.requests[key] = true
	case "function":
		must(len(args) == 6 && len(c.segments) < 6000, "invalid function")
		if len(c.segments) > 0 {
			c.segments[len(c.segments)-1].End = pc
		}
		params := [][]string{}
		for _, x := range arrayOf(args[2]) {
			p := arrayOf(x)
			must(len(p) == 2, "invalid parameter")
			params = append(params, []string{asStr(p[0]), asStr(p[1])})
		}
		c.segments = append(c.segments, segment{asStr(args[1]), pc, params, asStr(args[3]), int(asInt(args[4])), int(asInt(args[5])), 0})
	case "patch":
		must(len(args) == 3, "invalid relocation")
		k := int(asInt(args[1]))
		must(a.pending[k], "unexpected relocation")
		c.code[k].arg = bootArgument(args[2])
		delete(a.pending, k)
	default:
		must(len(args) == 4 && pc < 100000 && len(c.segments) > 0, "invalid instruction")
		at := token{line: int(asInt(args[1])), col: int(asInt(args[2]))}
		operand := bootArgument(args[3])
		if operand == nil && has([]string{"JMP", "JTRUE", "JFALSE", "NEXT", "SEARCH"}, op) {
			a.pending[pc] = true
		}
		if op == "CONST" {
			pair, ok := operand.([]any)
			must(ok && len(pair) == 2, "invalid literal")
			switch pair[0] {
			case "Int":
				n, e := strconv.ParseInt(asStr(pair[1]), 10, 64)
				must(e == nil && n >= 0 && n <= maxInt, "整数超出范围")
				pair[1] = n
			case "Float":
				n, e := strconv.ParseFloat(asStr(pair[1]), 64)
				must(e == nil, "浮点数超出范围")
				pair[1] = n
			case "String":
				var s string
				must(json.Unmarshal([]byte(asStr(pair[1])), &s) == nil, "字符串转义无效")
				pair[1] = checked(s)
			}
		}
		c.code = append(c.code, operation{op, operand, at})
	}
}
func (a *assembler) finish(dest **representation) []byte {
	must(len(a.pending) == 0 && len(a.c.segments) > 0, "unresolved compiler record")
	a.c.segments[len(a.c.segments)-1].End = len(a.c.code)
	graph := a.c.graph()
	if dest != nil {
		*dest = graph
	}
	data := graph.encode()
	decode(data)
	return data
}
func compilePX(comp *Program, src []byte) ([]byte, int) {
	return compileGraph(comp, src, nil)
}
func compileGraph(comp *Program, src []byte, dest **representation) ([]byte, int) {
	return compileUnits(comp, source(src), []unitMeta{{Last: 131073, Entry: true, Imports: map[string]aliasMeta{}, Exports: []string{}}}, nil, dest)
}

type aliasMeta struct {
	Prefix  string
	Exports []string
}
type unitMeta struct {
	Last    int
	Entry   bool
	Prefix  string
	Imports map[string]aliasMeta
	Exports []string
}

func compileUnits(comp *Program, s string, modules []unitMeta, req []string, dest **representation) ([]byte, int) {
	var unitsJSON []map[string]any
	for _, m := range modules {
		aliases := map[string]any{}
		for k, v := range m.Imports {
			aliases[k] = map[string]any{"prefix": v.Prefix, "exports": v.Exports}
		}
		unitsJSON = append(unitsJSON, map[string]any{"last": m.Last, "entry": m.Entry, "prefix": m.Prefix, "imports": aliases, "exports": m.Exports})
	}
	table := map[string]any{}
	for name, a := range builtins {
		typ := returns[name]
		if typ == "" {
			typ = "Any"
		}
		table[name] = []any{a[0], a[1], typ}
	}
	build, _ := json.Marshal(map[string]any{"units": unitsJSON, "builtins": table})
	must(units(s) <= 18000, "自举编译器单文件上限 18000 个 UTF-16 单元")
	chars := make([]string, 0, utf8.RuneCountInString(s)+2)
	wide := []int{}
	for _, v := range s {
		if v > 65535 {
			wide = append(wide, len(chars))
		}
		chars = append(chars, string(v))
	}
	chars = append(chars, "", "")
	c, _ := json.Marshal(chars)
	w, _ := json.Marshal(wide)
	a := &assembler{pending: map[int]bool{}, requests: map[string]bool{}}
	for _, name := range req {
		a.requests[name] = false
	}
	r := &run{budget: 16000000, grants: map[string]json.RawMessage{"chars": c, "wide": w, "build": build}, emitRecord: a.accept}
	r.execute(comp)
	for _, name := range req {
		must(a.requests[name], "未使用的资源 "+name)
	}
	return a.finish(dest), r.result.Steps
}
func bootstrap(out string) {
	images := [][]byte{bootSeed}
	fmt.Println("Seed   ", digest(bootSeed))
	for i := 1; i <= 2; i++ {
		b, steps := compilePX(decode(images[i-1]), bootSource)
		fmt.Printf("Stage %d %s | %d steps\n", i, digest(b), steps)
		images = append(images, b)
	}
	for i := 1; i <= 2; i++ {
		if !bytes.Equal(images[i], images[i-1]) {
			p, q := decode(images[i-1]), decode(images[i])
			for k := 0; k < min(len(p.Code), len(q.Code)); k++ {
				if compactJSON(p.Code[k]) != compactJSON(q.Code[k]) {
					fail(fmt.Sprintf("stage %d mismatch at %d: %+v vs %+v", i, k, p.Code[k], q.Code[k]))
				}
			}
			fail(fmt.Sprintf("stage %d mismatch, %d vs %d bytes", i, len(images[i-1]), len(images[i])))
		}
	}
	if out != "" {
		must(os.Mkdir(out, 0755) == nil, "需要不存在的输出目录")
		for i, b := range images {
			saveNew(filepath.Join(out, fmt.Sprintf("stage%d.pxb", i)), b)
		}
	}
	fmt.Printf("PASS | seed == stage1 == stage2 | %d bytes | PXB1\n", len(bootSeed))
}
func bootCLI(args []string) bool {
	if args[0] == "pxproject" && len(args) == 3 {
		b := (&run{}).buildProject(args[1], false, true)
		writeNew(args[2], b)
		fmt.Println("PX project", digest(b))
		return true
	}
	if args[0] == "asm" && len(args) == 4 {
		must(strings.HasSuffix(args[3], "_"+args[2]+".s"), "输出文件名应以 _amd64.s 或 _arm64.s 结尾")
		text := lower(readFile(args[1], 524288), args[2])
		saveNew(args[3], []byte(text))
		fmt.Println("Generated", args[3])
		return true
	}
	if args[0] == "bootstrap" && len(args) <= 2 {
		path := ""
		if len(args) == 2 {
			path = args[1]
		}
		bootstrap(path)
		return true
	}
	if args[0] == "pxc" && len(args) == 3 {
		must(strings.HasSuffix(strings.ToLower(args[1]), ".px"), "需要 .px 源码")
		b, steps := compilePX(decode(bootSeed), readFile(args[1], 524288))
		writeNew(args[2], b)
		fmt.Printf("PX compiler | %d bytes | %d steps | %s\n", len(b), steps, digest(b))
		return true
	}
	return false
}
