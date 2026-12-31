package main

// Provum CLI (Go engine). Active when the binary is named "provum" (or "provum.exe"),
// or when PROVUM_CLI=1. The existing pxvm entrypoint is unchanged.

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"unicode/utf8"
)

const provumVersion = "2.0.0-day3"

const provumHelp = "Provum " + provumVersion + " (Go engine) — the deterministic, verifiable, signable language for AI-generated logic\n" +
	"provum check  FILE.pv [--diag json]\n" +
	"provum run    FILE.pv [--input grants.json] [--diag json]\n" +
	"provum verify FILE.pv [--dataset data.jsonl] [--input grants.json] [--diag json]\n" +
	"provum diff   FILE.pv [--baseline old.pv|old.pvb] [--dataset data.jsonl] [--input grants.json] [--diag json]\n" +
	"provum keygen [--out prefix] [--priv priv.pem] [--pub pub.pem] [--force] [--diag json]\n" +
	"provum seal   FILE.pv [--key priv.pem] [--out out.pvb] [--receipt out.receipt.json] [--history data.jsonl] [--baseline old.pv|old.pvb] [--approve] [--approver name] [--diag json]\n" +
	"provum audit  RECEIPT.json --pub pub.pem [--pvb file.pvb] [--history data.jsonl] [--baseline old.pv|old.pvb] [--diag json]\n" +
	"provum --version | --help\n" +
	"Exit codes: 0 ok, 1 diagnostics contain errors or verification/audit failed, 2 usage error."

func init() {
	base := strings.ToLower(filepath.Base(os.Args[0]))
	base = strings.TrimSuffix(base, ".exe")
	if base == "provum" || os.Getenv("PROVUM_CLI") == "1" {
		application = provumMain
	}
}

type pvOptions struct {
	mode, file, input string
	dataset, baseline string
	key, pub, priv    string
	out, receipt, pvb string
	approver          string
	approve, force    bool
	diag              bool
}

func pvUsage(msg string) int {
	if msg != "" {
		fmt.Fprintln(os.Stderr, "provum: "+msg)
	}
	fmt.Fprintln(os.Stderr, provumHelp)
	return 2
}

func pvParseArgs(argv []string) (pvOptions, int) {
	o := pvOptions{}
	rest := []string{}
	for i := 0; i < len(argv); i++ {
		a := argv[i]
		switch {
		case a == "--diag":
			if i+1 >= len(argv) || argv[i+1] != "json" {
				return o, pvUsage("--diag only supports: json")
			}
			o.diag = true
			i++
		case strings.HasPrefix(a, "--diag="):
			if a != "--diag=json" {
				return o, pvUsage("--diag only supports: json")
			}
			o.diag = true
		case a == "--input":
			if i+1 >= len(argv) {
				return o, pvUsage("--input needs a file")
			}
			o.input = argv[i+1]
			i++
		case a == "--dataset" || strings.HasPrefix(a, "--dataset="):
			if strings.HasPrefix(a, "--dataset=") {
				o.dataset = a[len("--dataset="):]
			} else {
				if i+1 >= len(argv) {
					return o, pvUsage("--dataset needs a value")
				}
				o.dataset = argv[i+1]
				i++
			}
		case a == "--history" || strings.HasPrefix(a, "--history="):
			if strings.HasPrefix(a, "--history=") {
				o.dataset = a[len("--history="):]
			} else {
				if i+1 >= len(argv) {
					return o, pvUsage("--history needs a value")
				}
				o.dataset = argv[i+1]
				i++
			}
		case a == "--baseline" || strings.HasPrefix(a, "--baseline="):
			if strings.HasPrefix(a, "--baseline=") {
				o.baseline = a[len("--baseline="):]
			} else {
				if i+1 >= len(argv) {
					return o, pvUsage("--baseline needs a value")
				}
				o.baseline = argv[i+1]
				i++
			}
		case a == "--key" || strings.HasPrefix(a, "--key="):
			if strings.HasPrefix(a, "--key=") {
				o.key = a[len("--key="):]
			} else {
				if i+1 >= len(argv) {
					return o, pvUsage("--key needs a value")
				}
				o.key = argv[i+1]
				i++
			}
		case a == "--pub" || strings.HasPrefix(a, "--pub="):
			if strings.HasPrefix(a, "--pub=") {
				o.pub = a[len("--pub="):]
			} else {
				if i+1 >= len(argv) {
					return o, pvUsage("--pub needs a value")
				}
				o.pub = argv[i+1]
				i++
			}
		case a == "--priv" || strings.HasPrefix(a, "--priv="):
			if strings.HasPrefix(a, "--priv=") {
				o.priv = a[len("--priv="):]
			} else {
				if i+1 >= len(argv) {
					return o, pvUsage("--priv needs a value")
				}
				o.priv = argv[i+1]
				i++
			}
		case a == "--out" || strings.HasPrefix(a, "--out="):
			if strings.HasPrefix(a, "--out=") {
				o.out = a[len("--out="):]
			} else {
				if i+1 >= len(argv) {
					return o, pvUsage("--out needs a value")
				}
				o.out = argv[i+1]
				i++
			}
		case a == "--receipt" || strings.HasPrefix(a, "--receipt="):
			if strings.HasPrefix(a, "--receipt=") {
				o.receipt = a[len("--receipt="):]
			} else {
				if i+1 >= len(argv) {
					return o, pvUsage("--receipt needs a value")
				}
				o.receipt = argv[i+1]
				i++
			}
		case a == "--pvb" || strings.HasPrefix(a, "--pvb="):
			if strings.HasPrefix(a, "--pvb=") {
				o.pvb = a[len("--pvb="):]
			} else {
				if i+1 >= len(argv) {
					return o, pvUsage("--pvb needs a value")
				}
				o.pvb = argv[i+1]
				i++
			}
		case a == "--approver" || strings.HasPrefix(a, "--approver="):
			if strings.HasPrefix(a, "--approver=") {
				o.approver = a[len("--approver="):]
			} else {
				if i+1 >= len(argv) {
					return o, pvUsage("--approver needs a value")
				}
				o.approver = argv[i+1]
				i++
			}
		case a == "--approve":
			o.approve = true
		case a == "--force":
			o.force = true
		default:
			rest = append(rest, a)
		}
	}
	if len(rest) == 1 && (rest[0] == "--help" || rest[0] == "-h") {
		fmt.Println(provumHelp)
		return o, -1
	}
	if len(rest) == 1 && rest[0] == "--version" {
		fmt.Println(provumVersion)
		return o, -1
	}
	if len(rest) == 1 && rest[0] == "keygen" {
		o.mode = "keygen"
		return o, 0
	}
	if len(rest) != 2 || (rest[0] != "check" && rest[0] != "run" && rest[0] != "verify" && rest[0] != "diff" && rest[0] != "seal" && rest[0] != "audit") {
		return o, pvUsage("expected: provum check|run|verify|diff|seal|audit FILE (or provum keygen)")
	}
	o.mode, o.file = rest[0], rest[1]
	if o.input != "" && o.mode == "check" {
		return o, pvUsage("--input is not valid with check")
	}
	if o.dataset != "" && o.mode != "verify" && o.mode != "diff" && o.mode != "seal" && o.mode != "audit" {
		return o, pvUsage("--dataset/--history is only valid with verify, diff, seal, or audit")
	}
	if o.baseline != "" && o.mode != "diff" && o.mode != "seal" && o.mode != "audit" {
		return o, pvUsage("--baseline is only valid with diff, seal, or audit")
	}
	if o.mode == "seal" && o.approve && o.key == "" {
		return o, pvUsage("--approve requires --key <private.pem>")
	}
	if o.mode == "audit" && o.pub == "" {
		return o, pvUsage("audit requires --pub <public.pem>")
	}
	return o, 0
}

var pvSourceExt = regexp.MustCompile(`(?i)\.(pv|provum|px)$`)

func pvClassify(msg string) string {
	return pvEngineCode(msg)
}

func pvHint(code string, limit int) string {
	switch code {
	case "E_BUDGET_STEPS":
		return fmt.Sprintf("reduce the work done by the program or raise \"budget steps\" (current limit %d)", limit)
	case "E_CAP_DENIED":
		return "pass the input with --input grants.json; host grants cannot exceed what the program declares"
	case "E_SYNTAX":
		return "fix the syntax at the reported line and column"
	case "E_TYPE":
		return "fix the type mismatch at the reported line and column"
	case "E_ASSERT":
		return "an assert() condition was false; fix the rule or the asserted expectation"
	}
	return "fix the runtime error at the reported line and column"
}

func pvHasError(ds []pvDiag) bool {
	for _, d := range ds {
		if d.Severity == "error" {
			return true
		}
	}
	return false
}

func provumMain() int {
	o, rc := pvParseArgs(os.Args[1:])
	if rc == -1 {
		return 0
	}
	if rc != 0 {
		return rc
	}
	if o.mode == "keygen" {
		return pvKeygenMode(o)
	}
	if o.mode == "audit" {
		return pvAuditMode(o)
	}
	if !pvSourceExt.MatchString(o.file) {
		return pvUsage("source must be .pv, .provum or .px")
	}
	if o.mode == "seal" {
		return pvSealMode(o)
	}
	if o.mode == "verify" || o.mode == "diff" {
		return pvHistoryMode(o)
	}
	raw, err := os.ReadFile(o.file)
	if err != nil {
		return pvUsage("cannot read " + o.file)
	}
	if len(raw) > 524288 {
		return pvUsage("source file too large")
	}
	if !utf8.Valid(raw) {
		return pvUsage("source must be UTF-8")
	}
	h := pvPreprocess(string(raw))
	diags := append([]pvDiag{}, h.Diagnostics...)
	declared, used := pvNames(h.Declared), []string{}
	limit := provumMaxSteps
	if h.Steps != nil {
		limit = *h.Steps
	}

	r := &run{}
	var program *Program
	var compiled []byte
	if !pvHasError(diags) {
		var nodes []*node
		perr := ""
		pline, pcol := 0, 0
		func() {
			defer func() {
				if x := recover(); x != nil {
					msg, ok := x.(fault)
					if !ok {
						msg = "内部执行异常"
					}
					perr, pline, pcol = string(msg), r.line, r.col
				}
			}()
			nodes = r.parse(source([]byte(h.Stripped)), 0, false)
			compiled = r.compileTree(nodes)
			program = decode(compiled)
		}()
		if perr != "" {
			text := perr
			if en := pvEnglishEngine(perr); en != perr {
				text = en + " (" + perr + ")"
			}
			d := pvNewDiag("E_SYNTAX", "error", pline, pcol, text, pvHint("E_SYNTAX", limit))
			d.EngineMsg = perr
			diags = append(diags, d)
		}
		if nodes != nil {
			cd, dn, un, _ := pvCheckCapabilities(h, nodes)
			declared, used = dn, un
			referenced := map[string]bool{}
			if h.Verify != nil && h.Verify.Input != nil {
				referenced[*h.Verify.Input] = true
			}
			if h.Diff != nil && h.Diff.Input != nil {
				referenced[*h.Diff.Input] = true
			}
			for _, d := range cd {
				if d.Severity != "error" && d.Code == "W_CAP_UNUSED" && referenced[d.Symbol] {
					continue
				}
				diags = append(diags, d)
			}
		}
	}

	var result *Result
	if o.mode == "run" && program != nil && !pvHasError(diags) {
		var grants map[string]json.RawMessage
		if o.input != "" {
			g, gerr := os.ReadFile(o.input)
			if gerr != nil {
				return pvUsage("cannot read grants JSON " + o.input)
			}
			ok := true
			func() {
				defer func() {
					if recover() != nil {
						ok = false
					}
				}()
				grants = parseInput(g)
			}()
			if !ok {
				return pvUsage("grants must be a JSON object with valid input names")
			}
			if h.HasHeader {
				// Declarations can only narrow host grants, never widen them.
				narrowed := map[string]json.RawMessage{}
				for _, k := range declared {
					if v, ok := grants[k]; ok {
						narrowed[k] = v
					}
				}
				grants = narrowed
			}
		}
		r.grants = grants
		r.budget = limit
		func() {
			defer func() {
				if x := recover(); x != nil {
					msg, ok := x.(fault)
					if !ok {
						msg = "内部执行异常"
					}
					m := string(msg)
					code := pvClassify(m)
					text := m
					if en := pvEnglishEngine(m); en != m {
						text = en + " (" + m + ")"
					}
					if code == "E_BUDGET_STEPS" {
						text = "step budget exceeded (" + m + ")"
					} else if code == "E_CAP_DENIED" {
						text = "input is not granted by the host (" + m + ")"
					}
					d := pvNewDiag(code, "error", r.line, r.col, text, pvHint(code, limit))
					d.EngineMsg = m
					if code == "E_BUDGET_STEPS" {
						l := limit
						d.StepsLimit = &l
						d.BudgetSrc = "default"
						if h.Steps != nil {
							d.BudgetSrc = "header"
						}
					}
					if code == "E_CAP_DENIED" {
						if i := strings.Index(m, "未授权输入 "); i >= 0 {
							d.Symbol = m[i+len("未授权输入 "):]
						}
					}
					diags = append(diags, d)
				}
			}()
			res := r.execute(program)
			result = &res
		}()
	}

	okAll := !pvHasError(diags)
	if o.diag {
		var mem any
		if h.Mem != nil {
			mem = *h.Mem
		}
		out := map[string]any{
			"format":       "PROVUM-DIAG-1",
			"ok":           okAll,
			"mode":         o.mode,
			"engine":       "go",
			"file":         o.file,
			"diagnostics":  diags,
			"capabilities": map[string]any{"declared": declared, "used": used, "header": h.HasHeader},
			"budget":       map[string]any{"steps": limit, "mem": mem},
		}
		if h.Verify != nil {
			out["verify"] = h.Verify
		}
		if h.Diff != nil {
			out["diff"] = h.Diff
		}
		if result != nil {
			out["output"] = result.Output
			out["steps_used"] = result.Steps
		}
		enc := json.NewEncoder(os.Stdout)
		enc.SetIndent("", "  ")
		enc.Encode(out)
	} else {
		for _, d := range diags {
			line, col := "?", "?"
			if d.Line != nil {
				line, col = fmt.Sprint(d.Line), fmt.Sprint(d.Col)
			}
			fmt.Fprintf(os.Stderr, "%s:%s:%s %s %s: %s\n  hint: %s\n", o.file, line, col, d.Severity, d.Code, d.Message, d.Hint)
		}
		if okAll && o.mode == "check" {
			fmt.Printf("Provum OK | %d declared | %d inputs used | budget steps %d | %d bytes\n", len(declared), len(used), limit, len(compiled))
		}
		if okAll && result != nil {
			for _, s := range result.Output {
				fmt.Println(s)
			}
		}
	}
	if okAll {
		return 0
	}
	return 1
}
