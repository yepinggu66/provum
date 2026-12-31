package main

import (
	"bytes"
	"encoding/json"

	"math"
	"runtime"
	"sort"
	"strconv"
)

type slot struct {
	spec string
	v    any
}

// Most loop bodies bind at most one local. Keep that slot inline.
type scope struct {
	parent *scope
	name   string
	first  slot
	more   map[string]*slot
}

func child(s *scope) *scope { return &scope{parent: s} }
func (s *scope) find(name string) *slot {
	for ; s != nil; s = s.parent {
		if name == s.name {
			return &s.first
		}
		if v := s.more[name]; v != nil {
			return v
		}
	}
	fail("未声明变量 " + name)
	return nil
}
func (s *scope) bind(name, spec string, x any) {
	if s.name == name || s.more[name] != nil {
		fail("重复声明 " + name)
	}
	if spec == "" {
		spec = kind(x)
	}
	v := require(x, spec)
	if s.name == "" {
		s.name = name
		s.first = slot{spec, v}
		return
	}
	if s.more == nil {
		s.more = map[string]*slot{}
	}
	s.more[name] = &slot{spec, v}
}

type iterator struct {
	seq               []any
	at, scored, count int
	name, goal        string
	winner, best      any
}
type Result struct {
	Output       []string         `json:"output"`
	Traces       []map[string]any `json:"traces"`
	Steps        int              `json:"steps"`
	Instructions int              `json:"instructions"`
	Peak         int              `json:"peak"`
	MaxDepth     int              `json:"maxDepth"`
}

// A run owns its frame storage. Calls at the same depth never overlap.
// Remove all borrowed references on unwind, including error paths.
type frameCache struct {
	stack []any
	iters []iterator
	local scope
	spare *scope
}

func (r *run) frame(depth int) *frameCache {
	for len(r.frames) <= depth {
		r.frames = append(r.frames, &frameCache{})
	}
	return r.frames[depth]
}
func (f *frameCache) release(stack []any, it []iterator, spare *scope) {
	clear(stack)
	clear(it)
	if cap(stack) > 4096 {
		stack = nil
	}
	f.stack = stack[:0]
	f.iters = it[:0]
	f.spare = spare
	clear(f.local.more)
	f.local = scope{more: f.local.more}
}

type instructionStep struct {
	PC       int    `json:"pc"`
	Function string `json:"function"`
	Line     int    `json:"line"`
	Col      int    `json:"col"`
	Op       string `json:"op"`
	Depth    int    `json:"depth"`
	Stack    int    `json:"stack"`
}
type run struct {
	sourceMap                             []debugSource
	debug                                 *debugger
	trace                                 []instructionStep
	frames                                []*frameCache
	emitRecord                            func([]any)
	p                                     *Program
	root                                  *scope
	result                                Result
	grants                                map[string]json.RawMessage
	cache                                 map[string]any
	inputSize, written, line, col, budget int
}

func (r *run) tick(n int) {
	r.result.Steps += n
	must(r.result.Steps <= r.budget, "超过执行步数上限")
}
func (r *run) input(name string) any {
	if v, ok := r.cache[name]; ok {
		return v
	}
	raw, ok := r.grants[name]
	if !ok || !keyRE.MatchString(name) {
		v := []rune(name)
		fail("未授权输入 " + string(v[:min(64, len(v))]))
	}
	d := json.NewDecoder(bytes.NewReader(raw))
	tok := func() any { v, e := d.Token(); must(e == nil, "无效 JSON 输入"); return v }
	var read func(int) any
	read = func(depth int) any {
		r.inputSize++
		must(depth <= 24 && r.inputSize <= 20000, "输入层级或节点数超过限额")
		r.tick(1)
		switch v := tok().(type) {
		case string:
			return checked(v)
		case float64:
			return num(v, math.Trunc(v) != v)
		case json.Delim:
			if v == '[' {
				xs := []any{}
				for d.More() {
					xs = append(xs, read(depth+1))
				}
				tok()
				return r.box("Array", xs, nil)
			}
			keys := []string{}
			obj := map[string]any{}
			for d.More() {
				k := tok().(string)
				must(units(k) <= 128, "输入字段名过长")
				_, exists := obj[k]
				must(!exists, "输入字段重复")
				keys = append(keys, k)
				obj[k] = read(depth + 1)
			}
			tok()
			// JavaScript enumerates canonical array indices before other object keys.
			rank := func(k string) uint64 {
				n, e := strconv.ParseUint(k, 10, 32)
				if e != nil || strconv.FormatUint(n, 10) != k {
					return 4294967295
				}
				return n
			}
			sort.SliceStable(keys, func(i, j int) bool { return rank(keys[i]) < rank(keys[j]) })
			xs := make([]any, len(keys))
			for i, k := range keys {
				xs[i] = obj[k]
			}
			return r.box("Object", xs, keys)
		default:
			return v
		}
	}
	x := read(0)
	r.cache[name] = x
	return x
}
func (r *run) releaseValues() {
	r.cache = nil
	r.root = nil
	r.p = nil
	if len(r.frames) > 8 {
		clear(r.frames[8:])
		r.frames = r.frames[:8]
	}
}
func (r *run) reset() {
	r.trace = r.trace[:0]
	r.root = child(nil)
	r.cache = map[string]any{}
	r.p = nil
	r.result = Result{Output: []string{}, Traces: []map[string]any{}}
	r.inputSize = 0
	r.written = 0
	if r.budget == 0 {
		r.budget = 500000
	}
}
func (r *run) execute(p *Program) Result {
	r.reset()
	defer r.releaseValues()
	// Parameter binding may fail before the callee enters its frame.
	defer func() {
		for _, f := range r.frames {
			if f.local.parent != nil {
				f.release(nil, nil, nil)
			}
		}
	}()
	r.p = p
	r.call(p.Funcs[0], r.root, 0)
	return r.result
}
func (r *run) call(fn Function, env *scope, depth int) any {
	frame := r.frame(depth)
	s, iters, spare := frame.stack, frame.iters, frame.spare
	defer func() { frame.release(s, iters, spare) }()
	push := func(x any) { s = append(s, x) }
	pop := func() any { i := len(s) - 1; x := s[i]; s[i] = nil; s = s[:i]; return x }
	take := func(n int) []any {
		start := len(s) - n
		xs := append([]any(nil), s[start:]...)
		clear(s[start:])
		s = s[:start]
		return xs
	}
	r.result.MaxDepth = max(depth, r.result.MaxDepth)
	for pc := fn.Entry; ; {
		t := &r.p.Code[pc]
		if r.debug != nil {
			r.line, r.col = t.Line, t.Col
			r.debug.before(r, fn, env, depth, pc, t)
		}
		if r.trace != nil && len(r.trace) < 1500 {
			r.trace = append(r.trace, instructionStep{pc, fn.Name, t.Line, t.Col, t.Op, depth, len(s)})
		}
		pc++
		r.line = t.Line
		r.col = t.Col
		r.result.Peak = max(r.result.Peak, len(s))
		r.tick(1)
		r.result.Instructions++
		if r.result.Instructions%2048 == 0 {
			var m runtime.MemStats
			runtime.ReadMemStats(&m)
			must(m.HeapAlloc <= 160<<20, "堆内存超过限额")
		}
		switch t.Op {
		case "HALT":
			return nil
		case "CONST":
			push(t.Value)
		case "LOAD":
			push(env.find(t.Name).v)
		case "BIND":
			env.bind(t.Name, t.Spec, pop())
		case "STORE":
			v := env.find(t.Name)
			v.v = require(pop(), v.spec)
		case "ENTER":
			if spare != nil {
				spare.parent = env
				env, spare = spare, nil
			} else {
				env = child(env)
			}
		case "LEAVE":
			spare, env = env, env.parent
			*spare = scope{}
		case "DUP":
			push(s[len(s)-1])
		case "POP":
			pop()
		case "ARRAY":
			push(r.box("Array", take(t.N), nil))
		case "RECORD":
			push(r.box("Object", take(t.N), t.Keys))
		case "INDEX", "FIELD":
			var k any = t.Name
			if t.Op == "INDEX" {
				k = pop()
			}
			push(access(pop(), k, t.Op == "FIELD"))
		case "NEG":
			v := pop()
			push(num(-numeric(v), kind(v) == "Float"))
		case "NOT":
			push(!asBool(pop()))
		case "BOOL":
			asBool(s[len(s)-1])
		case "BIN":
			b := pop()
			push(r.bin(t.Name, pop(), b))
		case "JMP":
			pc = t.N
		case "JTRUE", "JFALSE":
			if asBool(pop()) == (t.Op == "JTRUE") {
				pc = t.N
			}
		case "CALL":
			// Calls borrow stack arguments until the callee returns.
			start := len(s) - t.N
			args := s[start:]
			var ret any
			if idx, ok := r.p.Lookup[t.Name]; ok {
				must(depth < 100, "递归调用超过 100 层")
				local := &r.frame(depth + 1).local
				local.parent = r.root
				callee := r.p.Funcs[idx]
				for i, p := range callee.Params {
					local.bind(p[0], p[1], args[i])
				}
				ret = r.call(callee, local, depth+1)
			} else {
				ret = r.builtin(t.Name, args)
			}
			clear(args)
			s = s[:start]
			push(ret)
		case "RETURN":
			r.line = fn.Line
			r.col = fn.Col
			return require(pop(), fn.Result)
		case "ITER", "SEARCH":
			iters = append(iters, iterator{seq: sequence(pop()), name: t.Name, goal: t.Spec})
		case "NEXT":
			it := &iters[len(iters)-1]
			if it.at == len(it.seq) {
				pc = t.N
			} else {
				push(it.seq[it.at])
				it.at++
			}
		case "SCORE":
			it := &iters[len(iters)-1]
			v := pop()
			x := numeric(v)
			must(it.at > 0 && it.at != it.scored, "重复或越序评分")
			it.scored = it.at
			if it.count == 0 || it.goal == "minimize" && x < numeric(it.best) || it.goal == "maximize" && x > numeric(it.best) {
				it.best = v
				it.winner = it.seq[it.at-1]
			}
			it.count++
		case "CLOSE", "FINISH":
			i := len(iters) - 1
			it := iters[i]
			iters[i] = iterator{}
			iters = iters[:i]
			if t.Op == "CLOSE" {
				continue
			}
			must(it.count > 0, "没有符合约束的候选项")
			obj := r.box("Object", []any{it.winner, it.best, int64(len(it.seq)), int64(it.count)}, []string{"value", "score", "checked", "feasible"})
			env.bind(it.name, "Object", obj)
			if len(r.result.Traces) < 50 {
				r.result.Traces = append(r.result.Traces, map[string]any{"name": it.name, "goal": it.goal, "checked": len(it.seq), "feasible": it.count, "score": it.best})
			}
		default:
			fail("未知指令")
		}
	}
}
