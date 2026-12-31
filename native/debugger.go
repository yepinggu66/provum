package main

import (
	"bufio"
	"encoding/json"
	"io"
	"os"
	"sort"
	"strings"
)

type debugger struct {
	sources                []debugSource
	watches                []probe
	conditions             map[int]probe
	input                  *bufio.Scanner
	send                   *json.Encoder
	command                string
	breaks                 map[int]bool
	depth, origin, printed int
	lastLine, lastPC       [101]int
	frames                 []string
}
type watch struct{ Name, Type, Value string }
type debugExit struct{}

func (d *debugger) commandAt(depth int) {
	if !d.input.Scan() {
		must(d.input.Err() == nil, "调试输入错误")
		panic(debugExit{})
	}
	var req struct {
		Cmd     string
		Lines   []int
		Points  []breakPoint
		Watches []string
	}
	strict(d.input.Bytes(), &req)
	if req.Cmd == "stop" {
		panic(debugExit{})
	}
	must(has([]string{"into", "next", "out", "continue"}, req.Cmd), "未知调试操作")
	d.command = req.Cmd
	d.origin = depth
	d.breaks = map[int]bool{}
	for _, line := range req.Lines {
		must(line > 0, "断点行号须为正数")
		d.breaks[line] = true
	}
	d.setup(req.Points, req.Watches)
}
func preview(v any) (text string) {
	defer func() {
		if recover() != nil {
			text = "…"
		}
	}()
	s := format(v)
	if r := []rune(s); len(r) > 144 {
		return string(r[:144]) + "…"
	}
	return s
}
func visible(env *scope) []watch {
	vars := []watch{}
	seen := map[string]bool{}
	add := func(name string, s *slot) {
		if name == "" || seen[name] || len(vars) >= 80 {
			return
		}
		seen[name] = true
		vars = append(vars, watch{name, kind(s.v), preview(s.v)})
	}
	for e := env; e != nil && len(vars) < 80; e = e.parent {
		add(e.name, &e.first)
		names := make([]string, 0, len(e.more))
		for name := range e.more {
			names = append(names, name)
		}
		sort.Strings(names)
		for _, name := range names {
			add(name, e.more[name])
		}
	}
	return vars
}
func (d *debugger) before(r *run, fn Function, env *scope, depth, pc int, t *Instruction) {
	// One stop per source line, including loop back edges, skipping synthetic control flow.
	if t.Op == "HALT" || t.Op == "ENTER" || t.Op == "LEAVE" || t.Op == "JMP" || t.Op == "CLOSE" || t.Op == "FINISH" || pc >= fn.End-2 && depth > 0 {
		return
	}
	// Returning from a callee must not re-trigger a breakpoint on the same call site.
	returning := depth < d.depth
	changed := depth > d.depth || d.lastLine[depth] != t.Line || pc <= d.lastPC[depth]
	d.lastLine[depth], d.lastPC[depth], d.depth = t.Line, pc, depth
	d.frames = append(d.frames[:depth], fn.Name)
	if !changed && !(returning && (d.command == "into" || d.command == "out" && depth < d.origin)) {
		return
	}
	hit := changed && d.breaks[t.Line]
	if condition, ok := d.conditions[t.Line]; hit && ok {
		value, msg := condition.value(env)
		if msg != "" {
			fail("断点条件 " + condition.text + " · " + msg)
		}
		must(kind(value) == "Bool", "断点条件必须返回 Bool")
		hit = asBool(value)
	}
	if !hit && !(d.command == "into" || d.command == "next" && depth <= d.origin || d.command == "out" && depth < d.origin) {
		return
	}
	file, line := d.location(t.Line)
	event := map[string]any{"event": "paused", "file": file, "watches": d.probes(env), "line": line, "col": t.Col, "pc": pc, "op": t.Op, "stack": d.frames, "variables": visible(env), "output": r.result.Output[d.printed:], "steps": r.result.Steps}
	must(d.send.Encode(event) == nil, "无法通知调试客户端")
	d.printed = len(r.result.Output)
	d.commandAt(depth)
}
func (r *run) debugProgram(p *Program, input io.Reader, output io.Writer) {
	d := &debugger{sources: r.sourceMap, input: bufio.NewScanner(input), send: json.NewEncoder(output)}
	d.input.Buffer(make([]byte, 4096), 524288)
	r.debug = d
	defer func() {
		r.debug = nil
		if e := recover(); e != nil {
			if _, ok := e.(debugExit); !ok {
				panic(e)
			}
			d.send.Encode(map[string]string{"event": "stopped"})
		}
	}()
	d.commandAt(0)
	res := r.execute(p)
	d.send.Encode(map[string]any{"event": "done", "steps": res.Steps, "output": res.Output[d.printed:]})
}
func (r *run) debugCLI(args []string) {
	if args[0] == "debug-project" {
		must(len(args) == 2 || len(args) == 4 && args[2] == "--input", "pxvm debug-project project.json [--input grants.json]")
		if len(args) == 4 {
			r.grants = grantsFrom(args[2], args[3])
		}
		r.sourceMap = []debugSource{}
		r.debugProgram(decode(r.project(args[1], false)), os.Stdin, os.Stdout)
		return
	}
	must(len(args) == 2 && strings.HasSuffix(strings.ToLower(args[1]), ".px"), "pxvm debug FILE.px")
	r.debugProgram(decode(r.compile(readFile(args[1], 524288))), os.Stdin, os.Stdout)
}
