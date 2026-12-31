package main

import (
	"math"
	"strconv"
	"strings"
	"unicode"
)

// ---- Day 2: verify / diff history directives (mirrors header.js) ----

type pvDirective struct {
	Kind     string   `json:"kind"`
	Fn       string   `json:"fn"`
	Dataset  *string  `json:"dataset"`
	Input    *string  `json:"input"`
	Against  *string  `json:"against"`
	Require  *float64 `json:"require"`
	Expect   *string  `json:"expect"`
	Baseline *string  `json:"baseline"`
	Line     int      `json:"line"`
	Col      int      `json:"col"`
}

type pvTok struct {
	k string
	v string
	n float64
}

func pvTokenizeDirective(text string) []pvTok {
	toks := []pvTok{}
	b := []rune(text)
	i := 0
	isIDStart := func(c rune) bool { return c == '_' || (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') }
	isID := func(c rune) bool { return isIDStart(c) || (c >= '0' && c <= '9') }
	isDigit := func(c rune) bool { return c >= '0' && c <= '9' }
	for i < len(b) {
		c := b[i]
		if unicode.IsSpace(c) {
			i++
			continue
		}
		if c == '"' {
			j := i + 1
			for j < len(b) && b[j] != '"' && b[j] != '\\' {
				j++
			}
			if j < len(b) && b[j] == '"' {
				toks = append(toks, pvTok{k: "str", v: string(b[i+1 : j])})
				i = j + 1
				continue
			}
		}
		if isIDStart(c) {
			j := i + 1
			for j < len(b) && isID(b[j]) {
				j++
			}
			toks = append(toks, pvTok{k: "id", v: string(b[i:j])})
			i = j
			continue
		}
		if isDigit(c) {
			j := i + 1
			for j < len(b) && isDigit(b[j]) {
				j++
			}
			if j+1 < len(b) && b[j] == '.' && isDigit(b[j+1]) {
				j++
				for j < len(b) && isDigit(b[j]) {
					j++
				}
			}
			s := string(b[i:j])
			n, _ := strconv.ParseFloat(s, 64)
			toks = append(toks, pvTok{k: "num", v: s, n: n})
			i = j
			continue
		}
		if c == '(' || c == ')' || c == '%' {
			toks = append(toks, pvTok{k: "sym", v: string(c)})
			i++
			continue
		}
		if c == '>' && i+1 < len(b) && b[i+1] == '=' {
			toks = append(toks, pvTok{k: "sym", v: ">="})
			i += 2
			continue
		}
		j := i + 1
		for j < len(b) && !unicode.IsSpace(b[j]) {
			j++
		}
		toks = append(toks, pvTok{k: "sym", v: string(b[i:j])})
		i = j
	}
	return toks
}

var pvClauseWords = map[string]bool{"over": true, "against": true, "require": true, "min_pass": true, "expect": true, "baseline": true}

func pvIsDatasetPath(p string) bool {
	l := strings.ToLower(p)
	return strings.HasSuffix(l, ".json") || strings.HasSuffix(l, ".jsonl") || strings.HasSuffix(l, ".ndjson")
}

const q = "\""

func pvStr(s string) *string { v := s; return &v }

func pvParseDirective(kind, text string, line, col int, diags *[]pvDiag) *pvDirective {
	d := &pvDirective{Kind: kind, Fn: "decide", Line: line, Col: col}
	code := "E_VERIFY_SYNTAX"
	usage := "use: verify decide over input(\"refund.history\") against \"decision\" require pass >= 95%"
	if kind == "diff" {
		code = "E_DIFF_SYNTAX"
		usage = "use: diff decide over input(\"refund.history\") baseline \"refund_v1.pv" + "\""
	}
	bad := func(msg string) { *diags = append(*diags, pvNewDiag(code, "error", line, col, msg, usage)) }
	t := pvTokenizeDirective(text)
	at := func(i int) *pvTok {
		if i < len(t) {
			return &t[i]
		}
		return nil
	}
	isWord := func(x *pvTok, w string) bool { return x != nil && x.k == "id" && x.v == w }
	isSym := func(x *pvTok, w string) bool { return x != nil && x.k == "sym" && x.v == w }
	i := 1
	if x := at(i); x != nil && x.k == "id" && !pvClauseWords[x.v] {
		d.Fn = x.v
		i++
	}
	seen := map[string]bool{}
	for i < len(t) {
		w := t[i]
		if w.k != "id" || !pvClauseWords[w.v] {
			bad("unexpected " + q + w.v + q + " in " + kind + " statement")
			return d
		}
		if seen[w.v] {
			bad(w.v + " is given more than once in " + kind + " statement")
			return d
		}
		seen[w.v] = true
		i++
		switch w.v {
		case "over":
			if isWord(at(i), "input") && isSym(at(i+1), "(") && at(i+2) != nil && at(i+2).k == "str" && isSym(at(i+3), ")") {
				d.Input = pvStr(at(i + 2).v)
				i += 4
			} else if at(i) != nil && at(i).k == "str" {
				d.Dataset = pvStr(at(i).v)
				i++
			} else {
				bad(kind + " ... over needs input(\"name\") or a dataset path \"file.jsonl\"")
				return d
			}
		case "against":
			if at(i) == nil || at(i).k != "str" {
				bad(kind + " ... against needs a quoted field name or dataset path")
				return d
			}
			if pvIsDatasetPath(at(i).v) {
				d.Dataset = pvStr(at(i).v)
			} else {
				d.Against = pvStr(at(i).v)
			}
			i++
		case "baseline":
			if kind != "diff" {
				bad("baseline is only valid in a diff statement")
				return d
			}
			if at(i) == nil || at(i).k != "str" {
				bad("diff ... baseline needs a quoted file path, e.g. baseline \"refund_v1.pv\"")
				return d
			}
			d.Baseline = pvStr(at(i).v)
			i++
		case "require":
			if kind != "verify" {
				bad("require pass is only valid in a verify statement")
				return d
			}
			if !isWord(at(i), "pass") || !isSym(at(i+1), ">=") || at(i+2) == nil || at(i+2).k != "num" {
				bad("require needs: require pass >= N%")
				return d
			}
			v := at(i + 2).n
			i += 3
			if isSym(at(i), "%") {
				i++
			}
			if v < 0 || v > 100 {
				bad("require pass threshold must be between 0% and 100%")
				return d
			}
			d.Require = &v
		case "min_pass":
			if kind != "verify" {
				bad("min_pass is only valid in a verify statement")
				return d
			}
			if at(i) == nil || at(i).k != "num" {
				bad("min_pass needs a number, e.g. min_pass 0.95")
				return d
			}
			v := at(i).n
			i++
			if isSym(at(i), "%") {
				i++
			} else if v <= 1 {
				v = v * 100
			}
			if v < 0 || v > 100 {
				bad("min_pass must be a fraction from 0 to 1 or a percentage from 0 to 100")
				return d
			}
			v = math.Round(v*1e6) / 1e6
			d.Require = &v
		case "expect":
			if kind != "verify" {
				bad("expect is only valid in a verify statement")
				return d
			}
			if at(i) == nil || at(i).k != "str" {
				bad("expect needs a quoted decision, e.g. expect \"APPROVE OK\"")
				return d
			}
			d.Expect = pvStr(at(i).v)
			i++
		}
	}
	if d.Against != nil && d.Expect != nil {
		bad("verify cannot use both against and expect")
	}
	return d
}
