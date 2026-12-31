package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"unicode/utf8"
)

type dependency struct{ Module, Version string }
type module struct {
	File, Version string
	Exports       []string
	Imports       json.RawMessage
	parsed        []*node
	aliases       map[string]*module
	order         []string
	index         int
	state         int
}
type manifest struct {
	Name, Version, Entry string
	Requests             []string
	Modules              json.RawMessage
}
type lockEntry struct {
	ID      string `json:"id"`
	Version string `json:"version"`
	File    string `json:"file"`
	Digest  string `json:"sha256"`
}
type lockfile struct {
	Format   string      `json:"format"`
	Manifest string      `json:"manifest"`
	Files    []lockEntry `json:"files"`
}

var modID = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9_]{0,47}$`)
var modVer = regexp.MustCompile(`^(0|[1-9][0-9]{0,7})\.(0|[1-9][0-9]{0,7})\.(0|[1-9][0-9]{0,7})$`)
var modPart = regexp.MustCompile(`^[\pL\pN_-][\pL\pN_.-]*$`)
var modRequest = regexp.MustCompile(`^(file|net|device)\.[a-z][a-z0-9_-]{0,39}$`)

func digest(b []byte) string { h := sha256.Sum256(b); return hex.EncodeToString(h[:]) }
func strict(b []byte, to any) {
	d := json.NewDecoder(bytes.NewReader(bytes.TrimPrefix(b, []byte{239, 187, 191})))
	d.DisallowUnknownFields()
	must(utf8.Valid(b) && d.Decode(to) == nil, "JSON 格式或字段错误")
	_, e := d.Token()
	must(e == io.EOF, "JSON 多余内容")
}
func object(b []byte, apply func(string, []byte)) {
	d := json.NewDecoder(bytes.NewReader(bytes.TrimPrefix(b, []byte{239, 187, 191})))
	start, e := d.Token()
	must(e == nil && start == json.Delim('{'), "需要 JSON 对象")
	seen := map[string]bool{}
	for d.More() {
		tok, e := d.Token()
		k, ok := tok.(string)
		must(e == nil && ok && !seen[k], "字段名称重复或无效")
		seen[k] = true
		var raw json.RawMessage
		must(d.Decode(&raw) == nil, "JSON 字段无效")
		apply(k, raw)
	}
	end, e := d.Token()
	must(e == nil && end == json.Delim('}'), "JSON 不完整")
	_, e = d.Token()
	must(e == io.EOF, "JSON 多余内容")
}
func moduleFile(root *os.Root, name string) []byte {
	must(units(name) <= 230 && filepath.IsLocal(name), "工程路径错误")
	path := ""
	for _, part := range strings.Split(name, "/") {
		must(modPart.MatchString(part) && !strings.HasSuffix(part, "."), "模块相对路径错误")
		path = filepath.Join(path, part)
		st, err := root.Lstat(path)
		must(err == nil && st.Mode()&os.ModeSymlink == 0, "模块不存在或为符号链接 "+name)
	}
	f, err := root.Open(path)
	must(err == nil, "无法打开 "+name)
	defer f.Close()
	st, err := f.Stat()
	must(err == nil && st.Mode().IsRegular(), "需要普通文件")
	b, err := io.ReadAll(io.LimitReader(f, 524289))
	must(err == nil && len(b) <= 524288, "模块过大")
	return b
}
func (m *module) internal(name string) string { return "__pxm" + strconv.Itoa(m.index) + "_" + name }
func walkNodes(nodes []*node, f func(*node)) {
	for _, n := range nodes {
		f(n)
		walkNodes(n.args, f)
		walkNodes(n.body, f)
		walkNodes(n.other, f)
	}
}
func (r *run) project(path string, create bool) []byte { return r.buildProject(path, create, false) }
func (r *run) buildProject(path string, create, px bool) []byte {
	base := filepath.Dir(path)
	root, e := os.OpenRoot(base)
	must(e == nil, "工程目录不存在")
	defer root.Close()
	raw := moduleFile(root, filepath.Base(path))
	must(len(raw) <= 65536, "清单过大")
	var m manifest
	strict(raw, &m)
	must(modID.MatchString(m.Name) && modID.MatchString(m.Entry) && modVer.MatchString(m.Version) && m.Requests != nil && len(m.Requests) <= 16, "工程清单错误")
	asked, used := map[string]bool{}, map[string]bool{}
	for _, k := range m.Requests {
		must(modRequest.MatchString(k) && !asked[k], "无效资源声明 "+k)
		asked[k] = true
	}
	lock := lockfile{"PXLOCK1", digest(raw), nil}
	modules := map[string]*module{}
	ids := []string{}
	names, files := map[string]bool{}, map[string]bool{}
	sources := map[string]string{}
	size := 0
	object(m.Modules, func(id string, data []byte) {
		lower := strings.ToLower(id)
		must(len(ids) < 64 && modID.MatchString(id) && !names[lower], "无效或重复模块 "+id)
		names[lower] = true
		u := &module{}
		strict(data, u)
		file := strings.ToLower(u.File)
		must(modVer.MatchString(u.Version) && u.Exports != nil && strings.HasSuffix(u.File, ".px") && !files[file], "模块版本或源路径错误 "+id)
		files[file] = true
		u.index = len(ids)
		ids = append(ids, id)
		modules[id] = u
		b := moduleFile(root, u.File)
		s := source(b)
		size += units(s)
		must(size <= 131072, "工程源码合计超限")
		sources[id] = s
		lock.Files = append(lock.Files, lockEntry{id, u.Version, u.File, digest(b)})
	})
	must(modules[m.Entry] != nil, "入口模块不存在")
	if !create {
		var pinned lockfile
		strict(moduleFile(root, "px.lock.json"), &pinned)
		must(compactJSON(pinned) == compactJSON(lock), "依赖锁不匹配，请审查变更")
	}
	if px {
		return linkPX(m, ids, modules, sources)
	}
	for _, id := range ids {
		u := modules[id]
		u.aliases = map[string]*module{}
		object(u.Imports, func(alias string, d []byte) {
			var dep dependency
			strict(d, &dep)
			target := modules[dep.Module]
			must(modID.MatchString(alias) && target != nil && dep.Module != m.Entry, "未知模块或非法导入 "+alias)
			must(dep.Version == target.Version, "依赖版本不符 "+dep.Module)
			u.aliases[alias] = target
			u.order = append(u.order, dep.Module)
		})
	}
	var body []*node
	offset, visited := 0, 0
	var visit func(string)
	visit = func(id string) {
		u := modules[id]
		if u.state == 2 {
			return
		}
		must(u.state == 0, "循环依赖 "+id)
		u.state = 1
		for _, k := range u.order {
			visit(k)
		}
		u.state = 2
		visited++
		s := sources[id]
		if r.sourceMap != nil {
			r.sourceMap = append(r.sourceMap, debugSource{u.File, offset, strings.Count(s, "\n") + 1})
		}
		u.parsed = r.parse(s, offset, true)
		offset += strings.Count(s, "\n") + 1
		local := map[string]bool{}
		for _, n := range u.parsed {
			if n.tag != "fn" {
				must(id == m.Entry, "库只允许声明函数")
				continue
			}
			_, builtin := builtins[n.name]
			must(!builtin && !strings.HasPrefix(n.name, "__pxm") && !local[n.name], "模块函数名保留或重复 "+n.name)
			local[n.name] = true
			if id != m.Entry {
				n.alias = "library"
			}
		}
		exports := map[string]bool{}
		for _, name := range u.Exports {
			must(local[name] && !exports[name], "导出函数不存在或重复 "+name)
			exports[name] = true
		}
		walkNodes(u.parsed, func(n *node) {
			r.at(n.token)
			if n.tag == "fn" {
				n.name = u.internal(n.name)
			}
			if n.tag != "call" {
				return
			}
			if n.alias != "" {
				target := u.aliases[n.alias]
				must(target != nil && has(target.Exports, n.name), "未导入或未公开 "+n.alias+"."+n.name)
				n.name = target.internal(n.name)
			} else if local[n.name] {
				n.name = u.internal(n.name)
			} else {
				_, ok := builtins[n.name]
				must(ok, "未声明的模块内函数 "+n.name)
				if n.name == "input" {
					must(len(n.args) == 1 && n.args[0].tag == "literal" && n.args[0].spec == "String", "输入须为资源常量")
					k := n.args[0].value.(string)
					must(asked[k], "输入未在清单中声明 "+k)
					used[k] = true
				}
			}
		})
		body = append(body, u.parsed...)
	}
	visit(m.Entry)
	must(visited == len(ids), "存在入口未引用的模块")
	must(len(asked) == len(used), "存在未使用的资源声明")
	b := r.compileTree(body)
	decode(b)
	if create {
		data, _ := json.MarshalIndent(lock, "", "  ")
		saveNew(filepath.Join(base, "px.lock.json"), append(data, '\n'))
	}
	return b
}
