package main

import (
	_ "embed"
	"encoding/json"
	"strings"
)

//go:embed boot/view.pxb
var defaultView []byte

type panelView struct {
	title, toggle, chart, legend, marker, input, submit, restore string
	labels                                                       [5]string
	values                                                       [5]float64
}

func viewFor(data []byte, v seriesResult, mode string) (view panelView, err string) {
	defer func() {
		if x := recover(); x != nil {
			err = "面板定义无效"
			if f, ok := x.(fault); ok {
				err += " · " + string(f)
			}
		}
	}()
	js := func(x any) json.RawMessage { b, e := json.Marshal(x); must(e == nil, "值不可序列化"); return b }
	r := &run{grants: map[string]json.RawMessage{"file.mode": js(mode), "file.series": js(v.values), "file.summary": js(map[string]float64{"avg": v.avg, "sd": v.sd, "low": v.low, "high": v.high, "delta": v.delta})}}
	result := r.execute(decode(data))
	must(len(result.Output) == 8, "面板需要 8 条声明")
	row := func(idx int, tag string, n int) []any {
		var a []any
		must(json.Unmarshal([]byte(result.Output[idx]), &a) == nil && len(a) == n && a[0] == tag, "错误的面板声明 "+tag)
		return a
	}
	caption := func(v any) string {
		s := asStr(v)
		must(units(s) <= 20 && strings.TrimSpace(s) != "" && !strings.ContainsAny(s, "\x00\r\n\t"), "标题无效")
		return s
	}
	w := row(0, "window", 3)
	view.title = caption(w[1])
	view.toggle = caption(w[2])
	for i := range view.labels {
		c := row(i+1, "card", 3)
		view.labels[i] = caption(c[1])
		view.values[i] = numeric(c[2])
	}
	ch := row(6, "chart", 4)
	view.chart, view.legend, view.marker = caption(ch[1]), caption(ch[2]), caption(ch[3])
	in := row(7, "controls", 4)
	view.input, view.submit, view.restore = caption(in[1]), caption(in[2]), caption(in[3])
	return view, ""
}
