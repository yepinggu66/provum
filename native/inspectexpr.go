package main

import (
	"fmt"
	"strings"
)

// Read-only debugger expressions have no I/O, user calls or assignments.
// The evaluation budget is independent of the paused program's instruction count.
type probe struct {
	text string
	root *node
}
type breakPoint struct {
	File      string
	Line      int
	Condition string
}
type debugSource struct {
	file          string
	offset, count int
}

func newProbe(s string) probe {
	must(len(s) <= 512 && strings.TrimSpace(s) != "", "表达式应为 1 至 512 字节")
	body := (&run{}).parse(s, 0, false)
	must(len(body) == 1 && body[0].tag == "expr", "需要只读表达式")
	walkNodes(body, func(n *node) {
		if n.tag == "call" {
			must(has([]string{"len", "abs", "sqrt", "type", "int", "float"}, n.name), "监视中不允许调用 "+n.name)
		}
	})
	return probe{s, body[0].args[0]}
}
func (p probe) value(env *scope) (v any, err string) {
	defer func() {
		if e := recover(); e != nil {
			err = fmt.Sprint(e)
		}
	}()
	ev := evaluator{run: &run{budget: 4096}}
	return ev.eval(p.root, env), ""
}
func (d *debugger) probes(env *scope) []watch {
	out := []watch{}
	for _, p := range d.watches {
		v, msg := p.value(env)
		if msg != "" {
			out = append(out, watch{p.text, "不可用", msg})
		} else {
			out = append(out, watch{p.text, kind(v), preview(v)})
		}
	}
	return out
}
func (d *debugger) setup(points []breakPoint, watches []string) {
	must(len(points) <= 256 && len(watches) <= 12, "断点或监视数量超限")
	d.conditions = map[int]probe{}
	d.watches = nil
	for _, s := range watches {
		d.watches = append(d.watches, newProbe(s))
	}
	for _, b := range points {
		line := b.Line
		must(line > 0, "行号须为正数")
		if len(d.sources) > 0 {
			found := false
			for _, src := range d.sources {
				if strings.EqualFold(src.file, b.File) {
					must(line <= src.count, "断点超出文件范围")
					line += src.offset
					found = true
					break
				}
			}
			must(found, "断点文件未列入项目 "+b.File)
		}
		d.breaks[line] = true
		if b.Condition != "" {
			d.conditions[line] = newProbe(b.Condition)
		}
	}
}
func (d *debugger) location(line int) (string, int) {
	for _, s := range d.sources {
		if line > s.offset && line <= s.offset+s.count {
			return s.file, line - s.offset
		}
	}
	return "", line
}
