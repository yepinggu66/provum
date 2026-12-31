package main

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"hash/crc32"
	"strings"
)

// Struct field order is part of deterministic PXB1 emission.
type segment struct {
	Name   string     `json:"name"`
	Entry  int        `json:"entry"`
	Params [][]string `json:"params"`
	Result string     `json:"result"`
	Line   int        `json:"line"`
	Col    int        `json:"col"`
	End    int        `json:"end"`
}
type operation struct {
	op  string
	arg any
	at  token
}
type loopTarget struct {
	head, level int
	exits       []int
}
type compiler struct {
	r         *run
	code      []operation
	segments  []segment
	functions map[string]*node
	scopes    []map[string]string
	loops     []*loopTarget
	result    string
	depth     int
}

var returns = map[string]string{"print": "Null", "assert": "Null", "len": "Int", "int": "Int", "float": "Float", "str": "String", "type": "String", "keys": "Array", "sort": "Array", "push": "Array", "range": "Array", "set": "Set", "intersect": "Set", "difference": "Set", "union": "Set", "mean": "Float", "sqrt": "Float", "pow": "Float", "sin": "Float", "cos": "Float", "log": "Float", "round": "Float"}

func (c *compiler) emit(n *node, op string, arg any) int {
	c.r.at(n.token)
	must(len(c.code) < 100000, "指令超过上限")
	c.code = append(c.code, operation{op, arg, n.token})
	return len(c.code) - 1
}
func (c *compiler) patch(j int) { c.code[j].arg = len(c.code) }
func (c *compiler) enter(n *node) {
	c.emit(n, "ENTER", nil)
	c.scopes = append(c.scopes, map[string]string{})
}
func (c *compiler) leave(n *node) { c.emit(n, "LEAVE", nil); c.scopes = c.scopes[:len(c.scopes)-1] }
func (c *compiler) lookup(n *node) string {
	for i := len(c.scopes) - 1; i >= 0; i-- {
		if k := c.scopes[i][n.name]; k != "" {
			return k
		}
	}
	c.r.at(n.token)
	fail("未声明变量 " + n.name)
	return ""
}
func (c *compiler) expect(n *node, want, got string) {
	c.r.at(n.token)
	if want != "" && want != "Any" && got != "Any" && want != got {
		fail("需要 " + want + "，实际为 " + got)
	}
}
func (c *compiler) number(n *node, k string) {
	if k != "Any" && k != "Int" && k != "Float" {
		c.r.at(n.token)
		fail("需要 Int 或 Float，实际为 " + k)
	}
}
func (c *compiler) expr(n *node) string {
	c.r.at(n.token)
	c.depth++
	must(c.depth <= 1024, "编译表达式嵌套过深")
	defer func() { c.depth-- }()
	switch n.tag {
	case "literal":
		c.emit(n, "CONST", []any{n.spec, n.value})
		return n.spec
	case "name":
		k := c.lookup(n)
		c.emit(n, "LOAD", n.name)
		return k
	case "array", "object":
		for _, x := range n.args {
			c.expr(x)
		}
		if n.tag == "array" {
			c.emit(n, "ARRAY", len(n.args))
			return "Array"
		}
		c.emit(n, "RECORD", append([]string{}, n.names...))
		return "Object"
	case "field":
		c.expect(n, "Object", c.expr(n.args[0]))
		c.emit(n, "FIELD", n.name)
		return "Any"
	case "index":
		c.expr(n.args[0])
		c.expr(n.args[1])
		c.emit(n, "INDEX", nil)
		return "Any"
	case "call":
		f := c.functions[n.name]
		ar, ok := builtins[n.name]
		must(f != nil || ok, "未知函数 "+n.name)
		count := len(n.args)
		if f != nil {
			ar = [2]int{len(f.params), len(f.params)}
		}
		must(count >= ar[0] && count <= ar[1], n.name+" 参数数量错误")
		for i, x := range n.args {
			k := c.expr(x)
			if f != nil {
				c.expect(n, f.params[i][1], k)
			}
		}
		c.emit(n, "CALL", []any{n.name, count})
		if f != nil {
			return f.spec
		}
		if k := returns[n.name]; k != "" {
			return k
		}
		return "Any"
	case "unary":
		k := c.expr(n.args[0])
		if n.v == "!" {
			c.expect(n, "Bool", k)
			c.emit(n, "NOT", nil)
		} else {
			c.number(n, k)
			c.emit(n, "NEG", nil)
		}
		return k
	case "binary":
		left := n.args[0]
		a := c.expr(left)
		if n.v == "&&" || n.v == "||" {
			if left.tag == "literal" && (n.v == "&&" && left.value == false || n.v == "||" && left.value == true) {
				return "Bool"
			}
			c.expect(n, "Bool", a)
			c.emit(n, "DUP", nil)
			op := "JFALSE"
			if n.v == "||" {
				op = "JTRUE"
			}
			j := c.emit(n, op, nil)
			c.emit(n, "POP", nil)
			c.expect(n, "Bool", c.expr(n.args[1]))
			c.emit(n, "BOOL", nil)
			c.patch(j)
			return "Bool"
		}
		b := c.expr(n.args[1])
		c.emit(n, "BIN", n.v)
		if precedence[n.v] <= 4 {
			return "Bool"
		}
		if n.v == "+" {
			if a == "Any" || b == "Any" {
				return "Any"
			}
			if a == b && (a == "Array" || a == "String") {
				return a
			}
		}
		c.number(n, a)
		c.number(n, b)
		if n.v == "/" || a == "Float" || b == "Float" {
			return "Float"
		}
		if a == "Any" || b == "Any" {
			return "Any"
		}
		return "Int"
	}
	fail("未知表达式")
	return ""
}
func (c *compiler) loop(n *node) {
	it, query := n.tag != "while", n.tag == "discover"
	x := n.args[0]
	if it {
		c.expr(x)
		if query {
			c.emit(n, "SEARCH", []string{n.name, n.spec})
		} else {
			c.emit(n, "ITER", nil)
		}
	}
	l := &loopTarget{head: len(c.code), level: len(c.scopes)}
	if it {
		l.exits = []int{c.emit(n, "NEXT", nil)}
	} else {
		c.expect(x, "Bool", c.expr(x))
		l.exits = []int{c.emit(x, "JFALSE", nil)}
	}
	c.loops = append(c.loops, l)
	c.enter(n)
	if it {
		k := n.name
		if query {
			k = n.alias
		}
		c.scopes[len(c.scopes)-1][k] = "Any"
		c.emit(n, "BIND", []string{k, "Any"})
	}
	if query {
		j := -1
		if len(n.args) == 3 {
			w := n.args[1]
			c.expect(w, "Bool", c.expr(w))
			j = c.emit(w, "JFALSE", nil)
		}
		score := n.args[len(n.args)-1]
		c.number(score, c.expr(score))
		c.emit(score, "SCORE", nil)
		if j >= 0 {
			c.patch(j)
		}
	} else {
		c.body(n.body)
	}
	c.leave(n)
	c.emit(n, "JMP", l.head)
	for _, j := range l.exits {
		c.patch(j)
	}
	c.loops = c.loops[:len(c.loops)-1]
	if query {
		c.emit(n, "FINISH", nil)
	} else if it {
		c.emit(n, "CLOSE", nil)
	}
}
func (c *compiler) body(body []*node) {
	for _, n := range body {
		c.r.at(n.token)
		env := c.scopes[len(c.scopes)-1]
		if n.tag == "let" || n.tag == "discover" {
			must(env[n.name] == "", "重复声明 "+n.name)
		}
		switch n.tag {
		case "fn":
			continue
		case "let":
			k := c.expr(n.args[0])
			c.expect(n, n.spec, k)
			var spec any
			if n.spec != "" {
				spec = n.spec
				k = n.spec
			}
			env[n.name] = k
			c.emit(n, "BIND", []any{n.name, spec})
		case "assign":
			c.expect(n, c.lookup(n), c.expr(n.args[0]))
			c.emit(n, "STORE", n.name)
		case "expr":
			c.expr(n.args[0])
			c.emit(n, "POP", nil)
		case "if":
			x := n.args[0]
			c.expect(x, "Bool", c.expr(x))
			j := c.emit(x, "JFALSE", nil)
			c.enter(n)
			c.body(n.body)
			c.leave(n)
			end := c.emit(n, "JMP", nil)
			c.patch(j)
			if len(n.other) > 0 {
				c.enter(n)
				c.body(n.other)
				c.leave(n)
			}
			c.patch(end)
		case "for", "while", "discover":
			c.loop(n)
			if n.tag == "discover" {
				env[n.name] = "Object"
			}
		case "break", "continue":
			l := c.loops[len(c.loops)-1]
			for i := l.level; i < len(c.scopes); i++ {
				c.emit(n, "LEAVE", nil)
			}
			if n.tag == "break" {
				l.exits = append(l.exits, c.emit(n, "JMP", nil))
			} else {
				c.emit(n, "JMP", l.head)
			}
		case "return":
			k := "Null"
			if len(n.args) > 0 {
				k = c.expr(n.args[0])
			} else {
				c.emit(n, "CONST", []any{"Null", nil})
			}
			c.expect(n, c.result, k)
			c.emit(n, "RETURN", nil)
		default:
			fail("未知语句")
		}
	}
}
func (r *run) compileTree(body []*node) []byte {
	c := &compiler{r: r, functions: map[string]*node{}}
	main := &node{token: token{"", 1, 1}, name: "@main", spec: "Null", params: [][]string{}, body: body}
	units := []*node{main}
	for _, n := range body {
		if n.tag == "fn" {
			r.at(n.token)
			_, reserved := builtins[n.name]
			must(!reserved && c.functions[n.name] == nil, "重复函数名 "+n.name)
			c.functions[n.name] = n
			units = append(units, n)
		}
	}
	global := map[string]string{}
	for _, f := range units {
		c.result = f.spec
		seg := segment{f.name, len(c.code), f.params, f.spec, f.line, f.col, 0}
		c.scopes = []map[string]string{global}
		if f != main {
			if f.alias == "library" {
				c.scopes = nil
			}
			local := map[string]string{}
			for _, p := range f.params {
				local[p[0]] = p[1]
			}
			c.scopes = append(c.scopes, local)
		}
		c.body(f.body)
		if f == main {
			c.emit(f, "HALT", nil)
		} else {
			c.emit(f, "CONST", []any{"Null", nil})
			c.emit(f, "RETURN", nil)
		}
		seg.End = len(c.code)
		c.segments = append(c.segments, seg)
	}
	return c.encode()
}
func compactJSON(v any) string {
	var b bytes.Buffer
	enc := json.NewEncoder(&b)
	enc.SetEscapeHTML(false)
	must(enc.Encode(v) == nil, "无法编码元数据")
	s := strings.TrimSuffix(b.String(), "\n")
	// Match JSON.stringify on line separators, without changing escaped backslashes.
	if !strings.Contains(s, "\\u202") {
		return s
	}
	var out strings.Builder
	for i := 0; i < len(s); i++ {
		if s[i] == '\\' && i+1 < len(s) {
			if strings.HasPrefix(s[i:], "\\"+"u2028") {
				out.WriteRune('\u2028')
				i += 5
				continue
			}
			if strings.HasPrefix(s[i:], "\\"+"u2029") {
				out.WriteRune('\u2029')
				i += 5
				continue
			}
			out.WriteByte(s[i])
			i++
		}
		out.WriteByte(s[i])
	}
	return out.String()
}
func (c *compiler) serialize() []byte {
	ids := map[string]int{}
	for i, k := range ops {
		ids[k] = i
	}
	index := map[string]int{}
	pool := []string{}
	data := make([]byte, 16*len(c.code))
	put := func(b []byte, x int) { binary.LittleEndian.PutUint32(b, uint32(x)) }
	expanded := 0
	for i, o := range c.code {
		s := compactJSON(o.arg)
		expanded += len(s)
		must(expanded <= 8000000, "PXB 展开操作数过大")
		idx, ok := index[s]
		if !ok {
			idx = len(pool)
			index[s] = idx
			pool = append(pool, s)
		}
		id, ok := ids[o.op]
		must(ok, "无效操作码")
		b := data[16*i:]
		put(b, id)
		put(b[4:], idx)
		put(b[8:], o.at.line)
		put(b[12:], o.at.col)
	}
	meta := "{\"funcs\":" + compactJSON(c.segments) + ",\"pool\":[" + strings.Join(pool, ",") + "]}"
	must(len(meta) <= 4194304, "元数据过大")
	res := make([]byte, 20, 20+len(meta)+len(data))
	copy(res, "PXBC")
	put(res[4:], 1)
	put(res[8:], len(meta))
	put(res[12:], len(c.code))
	res = append(res, meta...)
	res = append(res, data...)
	binary.LittleEndian.PutUint32(res[16:], crc32.ChecksumIEEE(res[20:]))
	return res
}
func (r *run) compile(b []byte) []byte { return r.compileTree(r.parse(source(b), 0, false)) }
