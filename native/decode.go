package main

import (
	"encoding/binary"
	"encoding/json"
	"fmt"
	"hash/crc32"
	"regexp"
	"strings"
	"unicode/utf8"
)

const version = "1.9.0"
const maxBytes = 5800000
const maxInt = 9007199254740991

var ops = strings.Fields("CONST LOAD BIND STORE POP DUP ARRAY RECORD FIELD INDEX NEG NOT BOOL BIN JMP JFALSE JTRUE ENTER LEAVE CALL RETURN ITER SEARCH NEXT SCORE CLOSE FINISH HALT")
var idRE = regexp.MustCompile("^[\\pL_][\\pL\\pM_0-9]*$")
var keyRE = regexp.MustCompile("^[a-z][a-z0-9_.-]{0,63}$")
var types = strings.Fields("Int Float String Bool Null Array Object Set Any")
var builtins = map[string][2]int{}

func init() {
	for _, k := range strings.Fields("input type str float int len set sort keys abs sqrt sin cos log sum min max mean") {
		builtins[k] = [2]int{1, 1}
	}
	for _, k := range strings.Fields("push union intersect difference pow") {
		builtins[k] = [2]int{2, 2}
	}
	builtins["print"] = [2]int{0, 32}
	builtins["range"] = [2]int{1, 3}
	for _, k := range []string{"assert", "round"} {
		builtins[k] = [2]int{1, 2}
	}
}

type Function struct {
	Name, Result          string
	Params                [][]string
	Entry, End, Line, Col int
}
type Instruction struct {
	Op         string
	Line, Col  int
	Value      any
	Name, Spec string
	N          int
	Keys       []string
}
type Program struct {
	Code   []Instruction
	Funcs  []Function
	Lookup map[string]int
}
type fault string

func fail(s string) { panic(fault(s)) }
func must(ok bool, msg string) {
	if !ok {
		fail(msg)
	}
}
func has(xs []string, x string) bool {
	for _, e := range xs {
		if x == e {
			return true
		}
	}
	return false
}
func validLoc(line, col int) bool { return line >= 1 && line <= 131073 && col >= 1 && col <= 131073 }
func validID(s string) bool       { return units(s) <= 131072 && idRE.MatchString(s) }
func index(a any, min, max int) int {
	x, ok := a.(float64)
	must(ok && x >= float64(min) && x <= float64(max) && x == float64(int(x)), "PXB 非法整数操作数")
	return int(x)
}

// Entry zero is valid only if the field is present in the file.
func (f *Function) UnmarshalJSON(b []byte) error {
	type plain Function
	f.Entry = -1
	return json.Unmarshal(b, (*plain)(f))
}

func decode(b []byte) *Program {
	must(len(b) >= 20 && len(b) <= maxBytes, "PXB 文件长度错误")
	word := func(i int) int { return int(binary.LittleEndian.Uint32(b[i : i+4])) }
	must(string(b[:4]) == "PXBC" && word(4) == 1, "PXB 文件标识或版本错误")
	m, n := word(8), word(12)
	must(m <= 4194304 && n > 0 && n <= 100000 && 20+m+16*n == len(b), "PXB 段长度错误")
	must(crc32.ChecksumIEEE(b[20:]) == uint32(word(16)), "PXB CRC 校验失败")
	var metadata struct {
		Funcs []Function
		Pool  []json.RawMessage
	}
	must(utf8.Valid(b[20:20+m]) && json.Unmarshal(b[20:20+m], &metadata) == nil, "PXB 元数据损坏")
	must(len(metadata.Funcs) > 0 && len(metadata.Funcs) <= 6000 && len(metadata.Pool) <= n, "PXB 元数据大小错误")
	p := &Program{make([]Instruction, n), metadata.Funcs, map[string]int{}}
	start := 0
	for j, f := range p.Funcs {
		must(f.Entry == start && f.End > start && f.End <= n && f.Params != nil && len(f.Params) <= 4096 && has(types, f.Result) && validLoc(f.Line, f.Col), "PXB 函数表错误")
		if j == 0 {
			must(f.Name == "@main" && f.Result == "Null" && len(f.Params) == 0, "PXB 主函数错误")
		} else {
			_, exists := p.Lookup[f.Name]
			_, reserved := builtins[f.Name]
			must(validID(f.Name) && !exists && !reserved, "PXB 函数名错误")
		}
		seen := map[string]bool{}
		for _, pair := range f.Params {
			must(len(pair) == 2 && validID(pair[0]) && has(types, pair[1]) && !seen[pair[0]], "PXB 参数表错误")
			seen[pair[0]] = true
		}
		p.Lookup[f.Name] = j
		start = f.End
	}
	must(start == n, "PXB 代码未完全分段")
	pool := make([]any, len(metadata.Pool))
	for i, raw := range metadata.Pool {
		must(json.Unmarshal(raw, &pool[i]) == nil, "PXB 操作数池损坏")
	}
	size := 0
	for fi, f := range p.Funcs {
		for pc := f.Entry; pc < f.End; pc++ {
			at := 20 + m + 16*pc
			id, k := word(at), word(at+4)
			must(id < len(ops) && k < len(pool), "PXB 指令或池索引错误")
			size += len(metadata.Pool[k])
			must(size <= 8000000, "PXB 展开操作数过大")
			t := Instruction{Op: ops[id], Line: word(at + 8), Col: word(at + 12)}
			must(validLoc(t.Line, t.Col), "PXB 源位置无效")
			arg := pool[k]
			text, _ := arg.(string)
			pair, _ := arg.([]any)
			switch t.Op {
			case "CONST", "BIND", "SEARCH", "CALL":
				must(len(pair) == 2, "PXB 需要二元操作数")
				t.Name, _ = pair[0].(string)
				t.Spec, _ = pair[1].(string)
				must(validID(t.Name), "PXB 名称错误")
				switch t.Op {
				case "CONST":
					t.Value = pair[1]
					switch t.Name {
					case "Int":
						t.Value = int64(index(pair[1], -maxInt, maxInt))
					case "Float":
						_, ok := pair[1].(float64)
						must(ok, "PXB 浮点错误")
					case "String":
						_, ok := pair[1].(string)
						must(ok && units(t.Spec) <= 20000, "PXB 文本错误")
					case "Bool":
						_, ok := pair[1].(bool)
						must(ok, "PXB 布尔错误")
					case "Null":
						must(pair[1] == nil, "PXB 空值错误")
					default:
						fail("PXB 常量类型错误")
					}
				case "BIND":
					must(pair[1] == nil || has(types, t.Spec), "PXB 绑定类型错误")
				case "SEARCH":
					must(t.Spec == "minimize" || t.Spec == "maximize", "PXB 搜索方向错误")
				case "CALL":
					t.N = index(pair[1], 0, 4096)
					if i, ok := p.Lookup[t.Name]; ok {
						must(i > 0 && len(p.Funcs[i].Params) == t.N, "PXB 函数参数数量错误")
					} else {
						ar, ok := builtins[t.Name]
						must(ok && ar[0] <= t.N && ar[1] >= t.N, "PXB 内置调用非法")
					}
				}
			case "FIELD", "LOAD", "STORE":
				must(validID(text), "PXB 标识符错误")
				t.Name = text
			case "BIN":
				must(has(strings.Fields("+ - * / % == != < > <= >= in"), text), "PXB 运算符错误")
				t.Name = text
			case "ARRAY":
				t.N = index(arg, 0, 20000)
			case "RECORD":
				must(pair != nil && len(pair) <= 20000, "PXB 字段表错误")
				seen := map[string]bool{}
				for _, key := range pair {
					s, _ := key.(string)
					must(validID(s) && !seen[s], "PXB 字段名错误")
					seen[s] = true
					t.Keys = append(t.Keys, s)
				}
				t.N = len(t.Keys)
			case "JMP", "JFALSE", "JTRUE", "NEXT":
				t.N = index(arg, f.Entry, f.End-1)
			default:
				must(arg == nil && (t.Op != "RETURN" || fi > 0) && (t.Op != "HALT" || fi == 0), "PXB 指令不适用")
			}
			p.Code[pc] = t
		}
		last := p.Code[f.End-1].Op
		must(fi == 0 && last == "HALT" || fi > 0 && last == "RETURN", "PXB 结束指令错误")
		p.verifyFlow(f)
	}
	return p
}

// Each reachable instruction has one stack height, scope depth and iterator shape.
func (p *Program) verifyFlow(f Function) {
	type shape struct {
		h, d int
		it   string
	}
	states := map[int]shape{}
	queue := []int{}
	send := func(pc int, s shape) {
		must(pc >= f.Entry && pc < f.End && s.h >= 0 && s.h <= 20000 && s.d >= 0 && s.d <= 512 && len(s.it) <= 128, "PXB 非法控制流")
		if old, ok := states[pc]; ok {
			must(old == s, "PXB 分支合并状态不一致")
			return
		}
		states[pc] = s
		queue = append(queue, pc)
	}
	send(f.Entry, shape{})
	for len(queue) > 0 {
		pc := queue[len(queue)-1]
		queue = queue[:len(queue)-1]
		s := states[pc]
		t := p.Code[pc]
		take := func(n int) {
			if s.h < n {
				fail(fmt.Sprintf("PXB 栈下溢 #%d", pc))
			}
			s.h -= n
		}
		switch t.Op {
		case "CONST", "LOAD":
			s.h++
		case "POP", "STORE", "BIND":
			take(1)
		case "DUP":
			take(1)
			s.h += 2
		case "FIELD", "NEG", "NOT", "BOOL":
			take(1)
			s.h++
		case "BIN", "INDEX":
			take(2)
			s.h++
		case "CALL", "ARRAY", "RECORD":
			take(t.N)
			s.h++
		case "ENTER":
			s.d++
		case "LEAVE":
			s.d--
		case "JMP":
			send(t.N, s)
			continue
		case "JTRUE", "JFALSE":
			take(1)
			send(t.N, s)
		case "ITER", "SEARCH":
			take(1)
			if t.Op == "ITER" {
				s.it += "I"
			} else {
				s.it += "Q"
			}
		case "NEXT":
			must(s.it != "", "PXB 缺少迭代器")
			send(t.N, s)
			s.h++
		case "SCORE":
			must(strings.HasSuffix(s.it, "Q"), "PXB 缺少搜索上下文")
			take(1)
		case "CLOSE", "FINISH":
			must(t.Op == "CLOSE" && strings.HasSuffix(s.it, "I") || t.Op == "FINISH" && strings.HasSuffix(s.it, "Q"), "PXB 迭代类型错误")
			s.it = s.it[:len(s.it)-1]
		case "RETURN":
			must(s.h == 1, "PXB 返回值栈高度错误")
			continue
		case "HALT":
			must(s == shape{}, "PXB 主段未清理")
			continue
		default:
			fail("PXB 未实现指令")
		}
		send(pc+1, s)
	}
}
