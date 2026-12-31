package main

import (
	"encoding/json"
	"regexp"
	"strconv"
	"strings"
	"unicode/utf8"
)

type token struct {
	v         string
	line, col int
}
type node struct {
	token
	tag, name, spec, alias string
	value                  any
	args, body, other      []*node
	names                  []string
	params                 [][]string
}
type parser struct {
	r                 *run
	tokens            []token
	pos, depth, loops int
	qualified         bool
}

var tokenRE = regexp.MustCompile(`^[ \t]+|^#[^\n]*|^//[^\n]*|^\n|^"(?:[^"\\\n]|\\[^\n])*"|^[0-9]+(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?|^[\pL_][\pL\pM_0-9]*|^(?:->|==|!=|<=|>=|&&|\|\||[.,:;(){}\[\]+*%/!=<>-])`)
var reserved = strings.Fields("fn let return if else for in while true false null discover where minimize maximize break continue")
var precedence = map[string]int{"||": 1, "&&": 2, "==": 3, "!=": 3, "<": 4, ">": 4, "<=": 4, ">=": 4, "in": 4, "+": 5, "-": 5, "*": 6, "/": 6, "%": 6}

func source(b []byte) string {
	must(utf8.Valid(b), "源码必须是 UTF-8")
	s := strings.TrimPrefix(string(b), "\uFEFF")
	must(units(s) <= 131072, "程序超过 128 KiB 字符上限")
	return strings.ReplaceAll(strings.ReplaceAll(s, "\r\n", "\n"), "\r", "\n")
}
func (r *run) at(t token) { r.line = t.line; r.col = t.col }
func (r *run) parse(s string, offset int, qualified bool) []*node {
	p := &parser{r: r, qualified: qualified}
	line, col := 1+offset, 1
	for len(s) > 0 {
		t := token{line: line, col: col}
		r.at(t)
		v := tokenRE.FindString(s)
		if v == "" {
			if s[0] == '"' {
				fail("字符串缺少结束引号")
			}
			ch, _ := utf8.DecodeRuneInString(s)
			fail("无法识别的字符 " + string(ch))
		}
		s = s[len(v):]
		if v == "\n" {
			line++
			col = 1
			continue
		}
		col += units(v)
		if strings.ContainsRune(" \t#", rune(v[0])) || strings.HasPrefix(v, "//") {
			continue
		}
		t.v = v
		p.tokens = append(p.tokens, t)
		must(len(p.tokens) <= 30000, "词法单元超过 30000 个")
	}
	p.tokens = append(p.tokens, token{"<eof>", line, col})
	var body []*node
	for p.now().v != "<eof>" {
		body = append(body, p.statement(true, false))
	}
	return body
}
func (p *parser) now() token { return p.tokens[p.pos] }
func (p *parser) pop() token {
	t := p.now()
	p.r.at(t)
	must(t.v != "<eof>", "程序意外结束")
	p.pos++
	return t
}
func (p *parser) eat(s string) bool {
	if p.now().v != s {
		return false
	}
	p.pop()
	return true
}
func (p *parser) need(s string) {
	if !p.eat(s) {
		p.r.at(p.now())
		fail("需要 " + s + "，实际为 " + p.now().v)
	}
}
func (p *parser) id() string {
	t := p.now()
	p.r.at(t)
	must(validID(t.v) && !has(reserved, t.v), "需要非保留字的变量名")
	return p.pop().v
}
func (p *parser) annotation() string {
	t := p.pop()
	must(has(types, t.v), "未知类型 "+t.v)
	return t.v
}
func (p *parser) list(end string, f func()) {
	if p.now().v != end {
		for {
			f()
			if !p.eat(",") || p.now().v == end {
				break
			}
		}
	}
	p.need(end)
}
func (p *parser) unique(seen map[string]bool) string {
	name := p.id()
	must(!seen[name], "参数或字段名称重复")
	seen[name] = true
	return name
}
func (p *parser) nest() { p.depth++; must(p.depth <= 512, "语法嵌套过深") }
func (p *parser) expr(minimum int) *node {
	p.nest()
	defer func() { p.depth-- }()
	t := p.pop()
	a := &node{token: t, tag: "literal"}
	switch t.v {
	case "(":
		a = p.expr(1)
		p.need(")")
	case "[":
		a.tag = "array"
		p.list("]", func() { a.args = append(a.args, p.expr(1)) })
	case "{":
		a.tag = "object"
		seen := map[string]bool{}
		p.list("}", func() { a.names = append(a.names, p.unique(seen)); p.need(":"); a.args = append(a.args, p.expr(1)) })
	case "-", "!":
		a.tag = "unary"
		a.args = []*node{p.expr(7)}
	case "true", "false":
		a.spec = "Bool"
		a.value = t.v == "true"
	case "null":
		a.spec = "Null"
	default:
		if t.v[0] == '"' {
			var s string
			must(json.Unmarshal([]byte(t.v), &s) == nil, "字符串转义无效")
			a.spec = "String"
			a.value = checked(s)
		} else if t.v[0] >= '0' && t.v[0] <= '9' {
			v, e := strconv.ParseFloat(t.v, 64)
			must(e == nil, "数字超出可表示范围")
			if strings.ContainsAny(t.v, ".eE") {
				a.spec = "Float"
				a.value = v
			} else {
				must(v <= maxInt, "数字超出可表示范围")
				a.spec = "Int"
				a.value = int64(v)
			}
		} else {
			must(validID(t.v) && !has(reserved, t.v), "此处需要表达式，实际为 "+t.v)
			a.tag = "name"
			a.name = t.v
		}
	}
	for {
		t = p.now()
		switch t.v {
		case "(":
			p.pop()
			alias := ""
			if p.qualified && a.tag == "field" && a.args[0].tag == "name" {
				alias = a.args[0].name
			} else {
				must(a.tag == "name", "此版本只支持按名称调用函数")
			}
			a = &node{token: a.token, tag: "call", alias: alias, name: a.name}
			p.list(")", func() { a.args = append(a.args, p.expr(1)) })
		case ".":
			p.pop()
			a = &node{token: t, tag: "field", name: p.id(), args: []*node{a}}
		case "[":
			p.pop()
			a = &node{token: t, tag: "index", args: []*node{a, p.expr(1)}}
			p.need("]")
		default:
			rank := precedence[t.v]
			if rank < minimum {
				return a
			}
			p.pop()
			a = &node{token: t, tag: "binary", args: []*node{a, p.expr(rank + 1)}}
		}
	}
}
func (p *parser) block(loop, fn bool) []*node {
	p.need("{")
	var body []*node
	if loop {
		p.loops++
	}
	for !p.eat("}") {
		p.r.at(p.now())
		must(p.now().v != "<eof>", "代码块缺少 }")
		body = append(body, p.statement(false, fn))
	}
	if loop {
		p.loops--
	}
	return body
}
func (p *parser) statement(top, fn bool) *node {
	p.nest()
	defer func() { p.depth-- }()
	t := p.now()
	p.r.at(t)
	a := &node{token: t, tag: t.v}
	argument := func() { a.args = append(a.args, p.expr(1)) }
	switch t.v {
	case "fn":
		p.pop()
		must(top, "函数仅可在顶层声明")
		a.name = p.id()
		p.need("(")
		a.params = [][]string{}
		seen := map[string]bool{}
		p.list(")", func() {
			k := p.unique(seen)
			spec := "Any"
			if p.eat(":") {
				spec = p.annotation()
			}
			a.params = append(a.params, []string{k, spec})
		})
		a.spec = "Any"
		if p.eat("->") {
			a.spec = p.annotation()
		}
		a.body = p.block(false, true)
		return a
	case "if":
		p.pop()
		argument()
		a.body = p.block(false, fn)
		if p.eat("else") {
			if p.now().v == "if" {
				a.other = []*node{p.statement(false, fn)}
			} else {
				a.other = p.block(false, fn)
			}
		}
		return a
	case "for", "while":
		p.pop()
		if t.v == "for" {
			a.name = p.id()
			p.need("in")
		}
		argument()
		a.body = p.block(true, fn)
		return a
	case "let":
		p.pop()
		a.name = p.id()
		if p.eat(":") {
			a.spec = p.annotation()
		}
		p.need("=")
		argument()
	case "discover":
		p.pop()
		a.name = p.id()
		p.need("for")
		a.alias = p.id()
		p.need("in")
		argument()
		if p.eat("where") {
			argument()
		}
		a.spec = p.pop().v
		must(a.spec == "minimize" || a.spec == "maximize", "目标需要 minimize 或 maximize")
		argument()
	case "return":
		p.pop()
		must(fn, "return 只能在函数中使用")
		if p.now().line == t.line && p.now().v != "}" && p.now().v != ";" {
			argument()
		}
	case "break", "continue":
		p.pop()
		must(p.loops > 0, "循环外不能使用 "+t.v)
	default:
		a.tag = "expr"
		if validID(t.v) && p.tokens[p.pos+1].v == "=" {
			a.tag = "assign"
			a.name = p.id()
			p.need("=")
		}
		argument()
	}
	if !p.eat(";") && p.now().v != "}" && p.now().v != "<eof>" && p.tokens[p.pos-1].line == p.now().line {
		p.r.at(p.now())
		fail("语句之间需要换行或分号")
	}
	return a
}
