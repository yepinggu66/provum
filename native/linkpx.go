package main

import (
	_ "embed"
	"encoding/json"
	"strings"
)

//go:embed boot/resolve.px
var resolverSource []byte

func linkPX(m manifest, ids []string, mods map[string]*module, src map[string]string) []byte {
	table := map[string]any{}
	for _, id := range ids {
		u := mods[id]
		edges := []map[string]string{}
		object(u.Imports, func(k string, b []byte) {
			var dep dependency
			strict(b, &dep)
			must(modID.MatchString(k), "非法别名")
			edges = append(edges, map[string]string{"module": dep.Module, "version": dep.Version})
		})
		table[id] = map[string]any{"version": u.Version, "edges": edges}
		added := map[string]bool{}
		for _, name := range u.Exports {
			must(validID(name) && !added[name], "无效或重复导出 "+name)
			added[name] = true
		}
	}
	graph, _ := json.Marshal(map[string]any{"entry": m.Entry, "modules": table})
	comp := decode(bootSeed)
	resolver, _ := compilePX(comp, resolverSource)
	r := &run{grants: map[string]json.RawMessage{"graph": graph}, budget: 2000000}
	order := r.execute(decode(resolver)).Output
	must(len(order) == len(ids) && order[len(order)-1] == m.Entry, "模块顺序错误")
	var inputs []string
	var metadata []unitMeta
	last := 0
	for _, id := range order {
		u := mods[id]
		s := src[id]
		last += strings.Count(s, "\n") + 1
		info := unitMeta{Last: last, Entry: id == m.Entry, Prefix: u.internal(""), Exports: u.Exports, Imports: map[string]aliasMeta{}}
		object(u.Imports, func(k string, b []byte) {
			var dep dependency
			strict(b, &dep)
			to := mods[dep.Module]
			info.Imports[k] = aliasMeta{to.internal(""), to.Exports}
		})
		inputs = append(inputs, s)
		metadata = append(metadata, info)
	}
	b, _ := compileUnits(comp, strings.Join(inputs, "\n"), metadata, m.Requests, nil)
	return b
}
