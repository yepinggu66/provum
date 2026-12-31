package main

import (
	"fmt"
	"reflect"
	"runtime"
)

// Walk the parsed tree directly. Neither code generation nor PXB loading occurs here.
type evaluator struct {
	*run
	functions              map[string]*node
	calls, nesting, visits int
}
type flow struct {
	action string
	value  any
}

func (r *run) interpret(nodes []*node) Result {
	r.reset()
	defer r.releaseValues()
	e := &evaluator{run: r, functions: map[string]*node{}}
	for _, f := range nodes {
		if f.tag != "fn" {
			continue
		}
		r.at(f.token)
		_, exists := builtins[f.name]
		must(!exists && e.functions[f.name] == nil, "重复函数名 "+f.name)
		e.functions[f.name] = f
	}
	e.block(nodes, r.root)
	return r.result
}
func (e *evaluator) step(n *node) {
	e.at(n.token)
	e.tick(1)
	e.visits++
	if e.visits%2048 == 0 {
		var m runtime.MemStats
		runtime.ReadMemStats(&m)
		must(m.HeapAlloc <= 160<<20, "堆内存超过限额")
	}
}
func (e *evaluator) eval(n *node, env *scope) any {
	e.step(n)
	e.nesting++
	must(e.nesting <= 2048, "计算嵌套过深")
	defer func() { e.nesting-- }()
	arg := func(i int) any { v := e.eval(n.args[i], env); e.at(n.token); return v }
	switch n.tag {
	case "literal":
		return n.value
	case "name":
		return env.find(n.name).v
	case "array", "object":
		xs := make([]any, len(n.args))
		for i := range xs {
			xs[i] = arg(i)
		}
		if n.tag == "array" {
			return e.box("Array", xs, nil)
		}
		return e.box("Object", xs, n.names)
	case "field":
		return access(arg(0), n.name, true)
	case "index":
		base := arg(0)
		return access(base, arg(1), false)
	case "unary":
		x := arg(0)
		if n.v == "!" {
			return !asBool(x)
		}
		return num(-numeric(x), kind(x) == "Float")
	case "binary":
		x := arg(0)
		if n.v == "&&" {
			return asBool(x) && asBool(arg(1))
		}
		if n.v == "||" {
			return asBool(x) || asBool(arg(1))
		}
		return e.bin(n.v, x, arg(1))
	case "call":
		f := e.functions[n.name]
		ar, known := builtins[n.name]
		must(f != nil || known, "未知函数 "+n.name)
		if f != nil {
			ar = [2]int{len(f.params), len(f.params)}
		}
		must(len(n.args) >= ar[0] && len(n.args) <= ar[1], n.name+" 参数数量错误")
		xs := make([]any, len(n.args))
		for i := range xs {
			xs[i] = arg(i)
		}
		if f == nil {
			return e.builtin(n.name, xs)
		}
		must(e.calls < 100, "递归调用超过 100 层")
		e.calls++
		e.result.MaxDepth = max(e.result.MaxDepth, e.calls)
		local := child(e.root)
		for i, p := range f.params {
			local.bind(p[0], p[1], xs[i])
		}
		ret := e.block(f.body, local)
		e.calls--
		e.at(f.token)
		return require(ret.value, f.spec)
	}
	fail("未知表达式")
	return nil
}
func access(base, key any, field bool) any {
	if kind(base) == "Object" {
		obj := base.(*Box)
		k := asStr(key)
		i, ok := obj.lookup[k]
		if !ok {
			fail("对象没有字段 " + k)
		}
		return obj.values[i]
	}
	must(!field, "只有 Object 支持字段访问")
	i := asInt(key)
	if kind(base) != "String" {
		require(base, "Array")
	}
	xs := sequence(base)
	if i < 0 || i >= int64(len(xs)) {
		fail(fmt.Sprintf("索引越界 %d，长度为 %d", i, len(xs)))
	}
	return xs[i]
}
func (e *evaluator) discover(n *node, env *scope) {
	xs := sequence(e.eval(n.args[0], env))
	var winner, best any
	count := 0
	for _, x := range xs {
		e.step(n)
		local := child(env)
		local.bind(n.alias, "Any", x)
		if len(n.args) == 3 && !asBool(e.eval(n.args[1], local)) {
			continue
		}
		score := n.args[len(n.args)-1]
		v := e.eval(score, local)
		e.at(score.token)
		z := numeric(v)
		if count == 0 || n.spec == "minimize" && z < numeric(best) || n.spec == "maximize" && z > numeric(best) {
			winner, best = x, v
		}
		count++
	}
	e.at(n.token)
	must(count > 0, "没有符合约束的候选项")
	obj := e.box("Object", []any{winner, best, int64(len(xs)), int64(count)}, []string{"value", "score", "checked", "feasible"})
	env.bind(n.name, "Object", obj)
	if len(e.result.Traces) < 50 {
		e.result.Traces = append(e.result.Traces, map[string]any{"name": n.name, "goal": n.spec, "checked": len(xs), "feasible": count, "score": best})
	}
}
func (e *evaluator) block(body []*node, env *scope) flow {
	for _, n := range body {
		e.step(n)
		first := func() any { v := e.eval(n.args[0], env); e.at(n.token); return v }
		switch n.tag {
		case "fn":
			continue
		case "let":
			env.bind(n.name, n.spec, first())
		case "assign":
			s := env.find(n.name)
			s.v = require(first(), s.spec)
		case "expr":
			first()
		case "return":
			var v any
			if len(n.args) > 0 {
				v = first()
			}
			return flow{"return", v}
		case "break", "continue":
			return flow{action: n.tag}
		case "if":
			branch := n.other
			if asBool(first()) {
				branch = n.body
			}
			if f := e.block(branch, child(env)); f.action != "" {
				return f
			}
		case "while":
			for asBool(first()) {
				e.step(n)
				f := e.block(n.body, child(env))
				if f.action == "return" {
					return f
				}
				if f.action == "break" {
					break
				}
			}
		case "for":
			for _, x := range sequence(first()) {
				e.step(n)
				local := child(env)
				local.bind(n.name, "Any", x)
				f := e.block(n.body, local)
				if f.action == "return" {
					return f
				}
				if f.action == "break" {
					break
				}
			}
		case "discover":
			e.discover(n, env)
		default:
			fail("未知语句")
		}
	}
	return flow{}
}

type comparison struct {
	Matched      bool             `json:"matched"`
	Output       []string         `json:"output"`
	Traces       []map[string]any `json:"traces"`
	ASTSteps     int              `json:"astSteps"`
	VMSteps      int              `json:"vmSteps"`
	Instructions int              `json:"instructions"`
}

func (r *run) compare(nodes []*node) comparison {
	program := decode(r.compileTree(nodes))
	ast := r.interpret(nodes)
	vm := r.execute(program)
	must(reflect.DeepEqual(ast.Output, vm.Output) && reflect.DeepEqual(ast.Traces, vm.Traces), "解释器与字节码结果不一致")
	return comparison{true, ast.Output, ast.Traces, ast.Steps, vm.Steps, vm.Instructions}
}
