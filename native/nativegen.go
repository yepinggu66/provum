package main

import (
	_ "embed"
	"fmt"
	gofmt "go/format"
	"strings"
)

//go:embed boot/scalar.txt
var scalarRuntime string

// Lower a verified PXIR graph to static functions. The host Go compiler
// and linker provide the target ABI. User names become numeric IDs.
func generateGo(src []byte) []byte {
	var ir *representation
	compileGraph(decode(bootSeed), src, &ir)
	ir.optimize()
	p := decode(ir.encode())
	blocks := map[int]irBlock{}
	live := map[int]bool{}
	for _, b := range ir.Blocks {
		blocks[b.Entry] = b
	}
	for _, seg := range ir.Functions {
		work := []int{seg.Entry}
		for len(work) > 0 {
			pos := work[len(work)-1]
			work = work[:len(work)-1]
			if live[pos] {
				continue
			}
			b := blocks[pos]
			for off := range b.Code {
				live[pos+off] = true
			}
			work = append(work, b.Next...)
		}
	}
	must(p.Funcs[0].End == 1, "原生模块只接受函数定义")
	entry, ok := p.Lookup["kernel"]
	must(ok && entry > 0, "需要 kernel 入口")
	k := p.Funcs[entry]
	must(len(k.Params) == 1 && has([]string{"Int", "Float"}, k.Params[0][1]), "入口需要一个 Int 或 Float 参数")
	var out strings.Builder
	out.WriteString(scalarRuntime)
	line := func(s string, args ...any) { fmt.Fprintf(&out, s+"\n", args...) }
	line("func entry(c *state,x float64)val{return fn%d(c,[]val{numeric(x,%q)})}", entry, k.Params[0][1])
	for i, f := range p.Funcs {
		if i == 0 {
			continue
		}
		scalar := func(kind string) bool { return has([]string{"Bool", "Int", "Float"}, kind) }
		must(scalar(f.Result), "函数需要数值或布尔返回类型")
		names := map[string]int{}
		id := func(s string) int {
			if v, ok := names[s]; ok {
				return v
			}
			n := len(names)
			names[s] = n
			return n
		}
		line("func fn%d(c *state,args []val)val{c.call();defer c.leave();var f frame;f.enter()", i)
		for j, pair := range f.Params {
			must(scalar(pair[1]), "参数需要显式标量类型")
			line("f.bind(%d,args[%d].as(%q))", id(pair[0]), j, pair[1])
		}
		targets := map[int]bool{}
		for pc := f.Entry; pc < f.End; pc++ {
			if !live[pc] || pc == f.End-1 {
				continue
			}
			t := p.Code[pc]
			if jump(t.Op) {
				targets[t.N] = true
			}
		}
		for pc := f.Entry; pc < f.End; pc++ {
			if !live[pc] || pc == f.End-1 {
				continue
			}
			t := p.Code[pc]
			if targets[pc] {
				line("L%d:", pc)
			}
			line("c.tick(%d)", t.Line)
			switch t.Op {
			case "CONST":
				switch t.Name {
				case "Bool":
					line("f.push(boolean(%t))", t.Value)
				case "Int", "Float":
					line("f.push(numeric(%v,%q))", t.Value, t.Name)
				case "Null":
					must(pc == f.End-2, "不支持 null")
					line("panic(\"missing return\")")
				default:
					fail("只支持数字或布尔常量")
				}
			case "LOAD":
				n := id(t.Name)
				line("f.push(f.find(%d)[%d])", n, n)
			case "BIND":
				must(t.Spec == "" || scalar(t.Spec), "仅支持标量变量")
				line("f.bind(%d,f.pop().as(%q))", id(t.Name), t.Spec)
			case "STORE":
				line("f.store(%d)", id(t.Name))
			case "ENTER":
				line("f.enter()")
			case "LEAVE":
				line("f.leave()")
			case "POP":
				line("f.pop()")
			case "DUP":
				line("f.push(f.top())")
			case "NEG":
				line("f.neg()")
			case "BOOL":
				line("f.top().truth()")
			case "NOT":
				line("f.push(boolean(!f.pop().truth()))")
			case "BIN":
				must(t.Name != "in", "不支持 in")
				line("f.binary(%q)", t.Name)
			case "JMP":
				line("goto L%d", t.N)
			case "JTRUE":
				line("if f.pop().truth(){goto L%d}", t.N)
			case "JFALSE":
				line("if !f.pop().truth(){goto L%d}", t.N)
			case "RETURN":
				if pc != f.End-1 {
					line("return f.pop().as(%q)", f.Result)
				}
			case "CALL":
				if target, ok := p.Lookup[t.Name]; ok {
					line("f.push(fn%d(c,f.args(%d)))", target, t.N)
					continue
				}
				switch t.Name {
				case "float":
					line("f.push(numeric(f.pop().num(),\"Float\"))")
				case "int":
					line("f.push(numeric(math.Trunc(f.pop().num()),\"Int\"))")
				case "sqrt":
					line("f.push(numeric(math.Sqrt(f.pop().num()),\"Float\"))")
				case "abs":
					line("{v:=f.pop();f.push(numeric(math.Abs(v.num()),v.k))}")
				default:
					fail("不支持的内置函数 " + t.Name)
				}
			default:
				fail("原生后端暂不支持 " + t.Op)
			}
		}
		line("}")
	}
	data, e := gofmt.Source([]byte(out.String()))
	if e != nil {
		fail("无法生成 Go 源码 " + e.Error())
	}
	return data
}
