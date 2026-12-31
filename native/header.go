package main

// Provum header preprocessor (Day 1). Mirrors header.js.
// "allow" and "budget" are contextual keywords: they are only declarations
// inside the leading declaration region, so "let budget = 5000" is untouched.

import (
	"regexp"
	"strconv"
	"strings"
)

const provumMaxSteps = 500000

var (
	pvAllowRE     = regexp.MustCompile(`^allow\s+input\s*\(\s*"([^"\\]*)"\s*\)\s*$`)
	pvBudgetRE    = regexp.MustCompile(`^budget\s+(.*)$`)
	pvAllowWord   = regexp.MustCompile(`^allow\b`)
	pvBudgetWord  = regexp.MustCompile(`^budget\s+(steps|mem)\b`)
	pvVerifyWord  = regexp.MustCompile(`^(verify|diff)\b`)
	pvDirectiveStart = regexp.MustCompile(`^(verify|diff)(\s|$)`)
	pvDirectiveNot   = regexp.MustCompile(`^\s*(verify|diff)\s*[=(.\[]`)
	pvContWord       = regexp.MustCompile(`^(over|against|require|min_pass|expect|baseline)\b`)
	pvStepsPart   = regexp.MustCompile(`^steps\s+(\S+)$`)
	pvMemPart     = regexp.MustCompile(`^mem\s+(\S+)$`)
	pvDigits      = regexp.MustCompile(`^[0-9]+$`)
	pvMemValue    = regexp.MustCompile(`(?i)^[0-9]+(b|kb|mb)?$`)
)

type pvDiag struct {
	Code        string   `json:"code"`
	Severity    string   `json:"severity"`
	Line        any      `json:"line"`
	Col         any      `json:"col"`
	Message     string   `json:"message"`
	Hint        string   `json:"hint"`
	FixHint     string   `json:"fix_hint"`
	RepairScope string   `json:"repair_scope"`
	Symbol      string   `json:"symbol,omitempty"`
	Declared    []string `json:"declared,omitempty"`
	Used        []string `json:"used,omitempty"`
	EngineMsg   string   `json:"engine_message,omitempty"`
	StepsLimit  *int     `json:"steps_limit,omitempty"`
	BudgetSrc   string   `json:"budget_source,omitempty"`
}

func pvNewDiag(code, severity string, line, col int, message, hint string) pvDiag {
	d := pvDiag{Code: code, Severity: severity, Line: line, Col: col, Message: message, Hint: hint, FixHint: hint, RepairScope: "line"}
	if line == 0 {
		d.Line, d.Col = nil, nil
	}
	return d
}

type pvDecl struct {
	Name string
	Line int
	Col  int
}

type pvHeader struct {
	Stripped    string
	HasHeader   bool
	Declared    []pvDecl
	Steps       *int
	Mem         *string
	Diagnostics []pvDiag
	Verify      *pvDirective
	Diff        *pvDirective
}

func pvCommentOrBlank(line string) bool {
	t := strings.TrimSpace(line)
	return t == "" || strings.HasPrefix(t, "#") || strings.HasPrefix(t, "//")
}

func pvStripComment(line string) string {
	inStr := false
	for i := 0; i < len(line); i++ {
		c := line[i]
		if c == '"' {
			inStr = !inStr
		}
		if !inStr && (c == '#' || (c == '/' && i+1 < len(line) && line[i+1] == '/')) {
			return strings.TrimSpace(line[:i])
		}
	}
	return strings.TrimSpace(line)
}

func pvCol(line string) int {
	return len([]rune(line[:len(line)-len(strings.TrimLeft(line, " \t"))])) + 1
}

func pvParseBudget(rest string, line, col int, diags *[]pvDiag) (*int, *string) {
	var steps *int
	var mem *string
	for _, p := range strings.Split(rest, ",") {
		p = strings.TrimSpace(p)
		if m := pvStepsPart.FindStringSubmatch(p); m != nil {
			n, err := strconv.Atoi(m[1])
			if !pvDigits.MatchString(m[1]) || err != nil || n < 1 || n > provumMaxSteps {
				d := pvNewDiag("E_BUDGET_INVALID", "error", line, col, "budget steps must be an integer from 1 to 500000, got \""+m[1]+"\"", "use: budget steps N with 1 <= N <= 500000")
				d.Symbol = m[1]
				*diags = append(*diags, d)
			} else if steps != nil {
				*diags = append(*diags, pvNewDiag("E_HEADER_SYNTAX", "error", line, col, "budget steps is declared more than once", "keep a single budget steps declaration"))
			} else {
				v := n
				steps = &v
			}
		} else if m := pvMemPart.FindStringSubmatch(p); m != nil {
			if !pvMemValue.MatchString(m[1]) {
				*diags = append(*diags, pvNewDiag("E_HEADER_SYNTAX", "error", line, col, "invalid memory budget \""+m[1]+"\"", "use: budget mem 1mb"))
			} else {
				v := strings.ToLower(m[1])
				mem = &v
				d := pvNewDiag("E_BUDGET_MEM_UNSUPPORTED", "error", line, col, "budget mem is not supported in Provum V2.0 (memory use cannot be metered deterministically across engines)", "remove the mem part and keep a deterministic limit: budget steps 200000")
				d.Symbol = m[1]
				*diags = append(*diags, d)
			}
		} else {
			d := pvNewDiag("E_HEADER_SYNTAX", "error", line, col, "invalid budget declaration \"budget "+rest+"\"", "use: budget steps 200000")
			d.Symbol = p
			*diags = append(*diags, d)
		}
	}
	return steps, mem
}

func pvPreprocess(src string) pvHeader {
	src = strings.TrimPrefix(src, "\uFEFF")
	src = strings.ReplaceAll(strings.ReplaceAll(src, "\r\n", "\n"), "\r", "\n")
	lines := strings.Split(src, "\n")
	out := append([]string(nil), lines...)
	h := pvHeader{Diagnostics: []pvDiag{}}
	inRegion, budgetSeen := true, false
	for i, raw := range lines {
		if pvCommentOrBlank(raw) {
			continue
		}
		text := pvStripComment(raw)
		col, lineNo := pvCol(raw), i+1
		if inRegion {
			if m := pvAllowRE.FindStringSubmatch(text); m != nil {
				h.HasHeader = true
				out[i] = ""
				name := m[1]
				dup := false
				for _, d := range h.Declared {
					dup = dup || d.Name == name
				}
				if !keyRE.MatchString(name) {
					d := pvNewDiag("E_CAP_NAME", "error", lineNo, col, "invalid input name \""+name+"\"", "input names must match ^[a-z][a-z0-9_.-]{0,63}$")
					d.Symbol = name
					h.Diagnostics = append(h.Diagnostics, d)
				} else if dup {
					d := pvNewDiag("W_CAP_DUPLICATE", "warning", lineNo, col, "input \""+name+"\" is declared more than once", "remove the duplicate: allow input(\""+name+"\")")
					d.Symbol = name
					h.Diagnostics = append(h.Diagnostics, d)
				} else {
					h.Declared = append(h.Declared, pvDecl{name, lineNo, col})
				}
				continue
			}
			if m := pvBudgetRE.FindStringSubmatch(text); m != nil && (strings.HasPrefix(m[1], "steps") || strings.HasPrefix(m[1], "mem")) && pvBudgetWord.MatchString(text) {
				h.HasHeader = true
				out[i] = ""
				if budgetSeen {
					h.Diagnostics = append(h.Diagnostics, pvNewDiag("E_HEADER_SYNTAX", "error", lineNo, col, "budget is declared more than once", "combine budgets on one line: budget steps 200000"))
				}
				budgetSeen = true
				s, mm := pvParseBudget(m[1], lineNo, col, &h.Diagnostics)
				if s != nil {
					h.Steps = s
				}
				if mm != nil {
					h.Mem = mm
				}
				continue
			}
			if pvAllowWord.MatchString(text) || pvBudgetWord.MatchString(text) {
				h.HasHeader = true
				out[i] = ""
				h.Diagnostics = append(h.Diagnostics, pvNewDiag("E_HEADER_SYNTAX", "error", lineNo, col, "invalid declaration \""+text+"\"", "use: allow input(\"name\") or budget steps 200000"))
				continue
			}
		}
		if pvDirectiveStart.MatchString(text) && !pvDirectiveNot.MatchString(text) {
			kind := strings.Fields(text)[0]
			joined := text
			out[i] = ""
			inRegion = false
			j := i + 1
			for j < len(lines) {
				k := j
				for k < len(lines) && strings.TrimSpace(lines[k]) == "" {
					k++
				}
				if k >= len(lines) {
					break
				}
				ct := pvStripComment(lines[k])
				if !pvContWord.MatchString(ct) {
					break
				}
				joined += " " + ct
				for q := j; q <= k; q++ {
					out[q] = ""
				}
				j = k + 1
			}
			i = j - 1
			d := pvParseDirective(kind, joined, lineNo, col, &h.Diagnostics)
			if kind == "verify" {
				if h.Verify != nil {
					h.Diagnostics = append(h.Diagnostics, pvNewDiag("E_VERIFY_SYNTAX", "error", lineNo, col, "verify is declared more than once", "keep a single verify statement"))
				} else {
					h.Verify = d
				}
			} else {
				if h.Diff != nil {
					h.Diagnostics = append(h.Diagnostics, pvNewDiag("E_DIFF_SYNTAX", "error", lineNo, col, "diff is declared more than once", "keep a single diff statement"))
				} else {
					h.Diff = d
				}
			}
			continue
		}
		inRegion = false
		if pvAllowRE.MatchString(text) || pvBudgetWord.MatchString(text) {
			h.Diagnostics = append(h.Diagnostics, pvNewDiag("E_HEADER_POSITION", "error", lineNo, col, "declarations are only allowed at the top of the file, before any other statement", "move this declaration to the top of the file"))
			out[i] = ""
		}
	}
	h.Stripped = strings.Join(out, "\n")
	return h
}

type pvUse struct {
	Name string
	Line int
	Col  int
}

func pvInspectInputs(nodes []*node) ([]pvUse, []pvUse) {
	used, dynamic := []pvUse{}, []pvUse{}
	seen := map[string]bool{}
	walkNodes(nodes, func(n *node) {
		if n.tag != "call" || n.name != "input" {
			return
		}
		if len(n.args) != 1 || n.args[0].tag != "literal" || n.args[0].spec != "String" {
			dynamic = append(dynamic, pvUse{"", n.line, n.col})
			return
		}
		k := n.args[0].value.(string)
		if !seen[k] {
			seen[k] = true
			used = append(used, pvUse{k, n.line, n.args[0].col})
		}
	})
	return used, dynamic
}

func pvNames(ds []pvDecl) []string {
	out := []string{}
	for _, d := range ds {
		out = append(out, d.Name)
	}
	return out
}
func pvUseNames(us []pvUse) []string {
	out := []string{}
	for _, u := range us {
		out = append(out, u.Name)
	}
	return out
}

func pvCheckCapabilities(h pvHeader, nodes []*node) ([]pvDiag, []string, []string, bool) {
	diags := []pvDiag{}
	used, dynamic := pvInspectInputs(nodes)
	declared, usedNames := pvNames(h.Declared), pvUseNames(used)
	if h.HasHeader {
		for _, d := range dynamic {
			x := pvNewDiag("E_CAP_DYNAMIC", "error", d.Line, d.Col, "input() name must be a string literal so capabilities can be checked statically", "call input(\"literal.name\") instead of a computed name")
			x.Declared, x.Used = declared, usedNames
			diags = append(diags, x)
		}
		for _, u := range used {
			if !has(declared, u.Name) {
				x := pvNewDiag("E_CAP_UNDECLARED", "error", u.Line, u.Col, "input \""+u.Name+"\" is used but not declared", "remove input(\""+u.Name+"\") or add: allow input(\""+u.Name+"\")")
				x.Symbol, x.Declared, x.Used = u.Name, declared, usedNames
				diags = append(diags, x)
			}
		}
		for _, d := range h.Declared {
			if !has(usedNames, d.Name) {
				x := pvNewDiag("W_CAP_UNUSED", "warning", d.Line, d.Col, "input \""+d.Name+"\" is declared but never used", "remove: allow input(\""+d.Name+"\")")
				x.Symbol, x.Declared, x.Used = d.Name, declared, usedNames
				diags = append(diags, x)
			}
		}
	}
	return diags, declared, usedNames, len(dynamic) > 0
}
