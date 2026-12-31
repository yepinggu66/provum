package main

import (
	_ "embed"
	"encoding/json"
	"strings"
)

//go:embed boot/lower.px
var loweringSource []byte

// Verify all reachable arithmetic stays in PX's exact integer range when |x|<=10000.
// Restrict emission to numeric literals and a fixed ISA vocabulary.
func lower(src []byte, arch string) string {
	must(arch == "amd64" || arch == "arm64", "目标须为 amd64 或 arm64")
	compiler := decode(bootSeed)
	b, _ := compilePX(compiler, src)
	p := decode(b)
	must(len(p.Funcs) == 2 && p.Funcs[0].End == 1, "仅接受一个函数，无顶层语句")
	f := p.Funcs[1]
	must(f.Name == "kernel" && len(f.Params) == 1 && f.Params[0][1] == "Int" && f.Result == "Int", "需要 fn kernel(x: Int) -> Int")
	must(f.End-f.Entry >= 4 && f.End-f.Entry <= 130 && p.Code[f.End-3].Op == "RETURN", "需要简单整数返回表达式")
	bound := []int64{}
	list := []map[string]any{}
	for pc := f.Entry; pc < f.End-2; pc++ {
		t := p.Code[pc]
		var arg any
		switch t.Op {
		case "CONST":
			v := asInt(t.Value)
			must(v >= 0 && v <= 2147483647, "字面量超过上限")
			bound = append(bound, v)
			arg = v
		case "LOAD":
			must(t.Name == f.Params[0][0], "仅允许读取参数")
			bound = append(bound, 10000)
		case "NEG":
			must(len(bound) > 0, "表达式错误")
		case "BIN":
			n := len(bound)
			must(n >= 2, "表达式错误")
			a, b := bound[n-2], bound[n-1]
			arg = t.Name
			if t.Name == "*" {
				must(a == 0 || b <= maxInt/a, "无法证明乘法保持精确整数")
				bound[n-2] = a * b
			} else {
				must(t.Name == "+" || t.Name == "-", "只支持 + - * 和一元负号")
				must(a <= maxInt-b, "无法证明加减法保持精确整数")
				bound[n-2] = a + b
			}
			bound = bound[:n-1]
		case "RETURN":
			must(pc == f.End-3 && len(bound) == 1, "只能有一个 return")
		default:
			fail("不支持的算术指令 " + t.Op)
		}
		must(len(bound) <= 8, "所需寄存器超过 8 个")
		list = append(list, map[string]any{"op": t.Op, "value": arg})
	}
	payload, _ := json.Marshal(map[string]any{"arch": arch, "ops": list})
	gen, _ := compilePX(compiler, loweringSource)
	r := &run{grants: map[string]json.RawMessage{"kernel": payload}}
	return strings.Join(r.execute(decode(gen)).Output, "\n") + "\n"
}
