package main

import (
	"encoding/json"
	"fmt"
	"os"
	"strings"
)

// PXIR1 is a stack-based control-flow graph. Block entries and edges use
// instruction offsets. A pass changing size must relocate all edges and segments.
type irBlock struct {
	Function string      `json:"function"`
	Entry    int         `json:"entry"`
	Next     []int       `json:"next"`
	Code     []operation `json:"code"`
}
type representation struct {
	Format    string    `json:"format"`
	Functions []segment `json:"functions"`
	Blocks    []irBlock `json:"blocks"`
	Count     int       `json:"instructions"`
	Folded    int       `json:"folded"`
}

func (op operation) MarshalJSON() ([]byte, error) {
	return json.Marshal(struct {
		Op   string `json:"op"`
		Arg  any    `json:"arg"`
		Line int    `json:"line"`
		Col  int    `json:"col"`
	}{op.op, op.arg, op.at.line, op.at.col})
}
func jump(op string) bool { return op == "JMP" || op == "JTRUE" || op == "JFALSE" || op == "NEXT" }
func addr(x any) int {
	switch n := x.(type) {
	case int:
		return n
	case int64:
		return int(n)
	}
	fail("IR 跳转目标无效")
	return 0
}
func (c *compiler) graph() *representation {
	ir := &representation{Format: "PXIR1", Functions: append([]segment(nil), c.segments...), Count: len(c.code)}
	for _, f := range c.segments {
		must(f.Entry >= 0 && f.End <= len(c.code) && f.End > f.Entry, "IR 函数范围无效")
		heads := map[int]bool{f.Entry: true, f.End: true}
		for pc := f.Entry; pc < f.End; pc++ {
			op := c.code[pc]
			if jump(op.op) {
				to := addr(op.arg)
				must(to >= f.Entry && to < f.End, "IR 跨函数跳转")
				heads[to] = true
				heads[pc+1] = true
			} else if op.op == "RETURN" || op.op == "HALT" {
				heads[pc+1] = true
			}
		}
		for start := f.Entry; start < f.End; {
			end := start + 1
			for !heads[end] {
				end++
			}
			tail := c.code[end-1]
			next := []int{}
			if jump(tail.op) {
				next = append(next, addr(tail.arg))
			}
			if tail.op != "JMP" && tail.op != "RETURN" && tail.op != "HALT" {
				must(end < f.End, "IR 分支越界")
				next = append(next, end)
			}
			ir.Blocks = append(ir.Blocks, irBlock{f.Name, start, next, append([]operation(nil), c.code[start:end]...)})
			start = end
		}
	}
	return ir
}
func integerConstant(o operation) (int64, bool) {
	if o.op != "CONST" {
		return 0, false
	}
	p, ok := o.arg.([]any)
	if !ok || len(p) != 2 || p[0] != "Int" {
		return 0, false
	}
	x, ok := p[1].(int64)
	return x, ok
}
func fold(code []operation, o operation) (operation, bool) {
	if o.op != "BIN" || len(code) < 2 {
		return o, false
	}
	x, ok := integerConstant(code[len(code)-2])
	if !ok {
		return o, false
	}
	y, ok := integerConstant(code[len(code)-1])
	if !ok {
		return o, false
	}
	var z int64
	switch o.arg {
	case "+":
		z = x + y
	case "-":
		z = x - y
	case "*":
		a, b := x, y
		if a < 0 {
			a = -a
		}
		if b < 0 {
			b = -b
		}
		if a > 0 && b > maxInt/a {
			return o, false
		}
		z = x * y
	default:
		return o, false
	}
	if z < -maxInt || z > maxInt {
		return o, false
	}
	return operation{"CONST", []any{"Int", z}, o.at}, true
}
func (ir *representation) optimize() {
	positions := map[int]int{}
	n := 0
	for i := range ir.Blocks {
		b := &ir.Blocks[i]
		positions[b.Entry] = n
		b.Entry = n
		out := b.Code[:0]
		for _, op := range b.Code {
			if v, ok := fold(out, op); ok {
				out = out[:len(out)-2]
				op = v
				ir.Folded++
			}
			out = append(out, op)
		}
		b.Code = out
		n += len(out)
	}
	positions[ir.Count] = n
	ir.Count = n
	relocate := func(old int) int { v, ok := positions[old]; must(ok, "IR 缺失块入口"); return v }
	for i := range ir.Functions {
		f := &ir.Functions[i]
		f.Entry = relocate(f.Entry)
		f.End = relocate(f.End)
	}
	for i := range ir.Blocks {
		b := &ir.Blocks[i]
		for j, old := range b.Next {
			b.Next[j] = relocate(old)
		}
		tail := &b.Code[len(b.Code)-1]
		if jump(tail.op) {
			tail.arg = b.Next[0]
		}
	}
}
func (ir *representation) encode() []byte {
	c := compiler{segments: ir.Functions, code: make([]operation, 0, ir.Count)}
	for _, b := range ir.Blocks {
		must(b.Entry == len(c.code), "IR 地址不连续")
		c.code = append(c.code, b.Code...)
	}
	must(len(c.code) == ir.Count, "IR 长度不一致")
	return c.serialize()
}
func (c *compiler) encode() []byte { return c.graph().encode() }
func irCLI(args []string) bool {
	mode := args[0]
	if mode != "ir" && mode != "opt" && mode != "audit" {
		return false
	}
	must((mode == "ir" && (len(args) == 2 || len(args) == 3 && args[2] == "--opt")) || (mode == "opt" && len(args) == 3) || (mode == "audit" && len(args) == 2), "参数不正确，请查看 --help")
	must(strings.HasSuffix(strings.ToLower(args[1]), ".px"), "需要 .px 源码")
	src := readFile(args[1], 524288)
	var graph *representation
	data, _ := compileGraph(decode(bootSeed), src, &graph)
	if mode == "audit" {
		r := &run{}
		info, _ := r.inspect(src)
		must(info.SHA256 == digest(data), "两个编译器结果不一致")
		graph.optimize()
		opt := graph.encode()
		decode(opt)
		json.NewEncoder(os.Stdout).Encode(map[string]any{"matched": true, "execution": false, "report": info, "blocks": len(graph.Blocks), "optimizedInstructions": graph.Count, "folded": graph.Folded})
		return true
	}
	if len(args) == 3 {
		graph.optimize()
	}
	encoded := graph.encode()
	decode(encoded)
	if mode == "ir" {
		json.NewEncoder(os.Stdout).Encode(graph)
	} else {
		writeNew(args[2], encoded)
		fmt.Printf("PXIR1 | %d blocks | %d folds | %d instructions\n", len(graph.Blocks), graph.Folded, graph.Count)
	}
	return true
}
