package main

// Provum Day 2: verify / diff execution and reporting (Go). Mirrors verify.js + provum.js.

import (
	"bytes"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"
)

func pvJSONString(v any) string {
	switch x := v.(type) {
	case string:
		return x
	case nil:
		return "null"
	case json.Number:
		return x.String()
	}
	b, _ := json.Marshal(v)
	return string(b)
}

type pvSample map[string]any

type pvVerifyResult struct {
	OK         bool
	Total      int
	Passed     int
	Failed     int
	PassRate   float64
	Errors     int
	MaxSteps   int
	Required   *float64
	Against    *string
	Expect     *string
	Samples    []pvSample
	ElapsedMs  float64
}

func pvRunVerify(rule *pvRule, ds *pvDataset, spec *pvDirective, extra map[string]json.RawMessage) pvVerifyResult {
	t0 := time.Now()
	var expect *string
	if spec != nil {
		expect = spec.Expect
	}
	var against *string
	if expect == nil {
		a := "decision"
		if spec != nil && spec.Against != nil {
			a = *spec.Against
		}
		against = &a
	}
	res := pvVerifyResult{Required: nil, Against: against, Expect: expect, Samples: []pvSample{}}
	if spec != nil {
		res.Required = spec.Require
	}
	for i, rec := range ds.Records {
		id := pvRecordID(rec, i)
		r := rule.runRecord(ds.Raw[i], rule.Limit, extra)
		if r.HasSteps && r.Steps > res.MaxSteps {
			res.MaxSteps = r.Steps
		}
		ok := false
		var sample pvSample
		if r.Err != nil {
			res.Errors++
			sample = pvSample{"id": id, "index": i + 1, "code": r.Err["code"], "reason": r.Err["reason"]}
		} else {
			var expected any
			haveExpected := true
			if expect != nil {
				expected = *expect
			} else if v, has := rec[*against]; !has {
				res.Errors++
				haveExpected = false
				sample = pvSample{"id": id, "index": i + 1, "code": "E_FIELD_MISSING", "reason": "record has no field " + q + *against + q, "actual": r.Decision}
			} else {
				expected = v
			}
			if haveExpected {
				es := pvJSONString(expected)
				ok = r.Decision == es
				if !ok {
					sample = pvSample{"id": id, "index": i + 1, "code": "E_MISMATCH", "reason": "expected " + q + es + q + ", got " + q + r.Decision + q, "expected": es, "actual": r.Decision}
				}
			}
		}
		if ok {
			res.Passed++
		} else {
			res.Failed++
			if len(res.Samples) < pvMaxSamples {
				res.Samples = append(res.Samples, sample)
			}
		}
	}
	res.Total = len(ds.Records)
	res.PassRate = pvPct(res.Passed, res.Total)
	res.OK = res.Errors == 0 && (res.Required == nil || res.PassRate >= *res.Required)
	res.ElapsedMs = pvElapsed(t0)
	return res
}

func pvElapsed(t0 time.Time) float64 {
	return float64(time.Since(t0).Microseconds()) / 1000
}

type pvDiffResult struct {
	OK           bool
	Total        int
	Counts       map[string]int
	Errors       int
	MaxSteps     int
	Samples      []json.RawMessage
	ErrorSamples []pvSample
	ElapsedMs    float64
}

func pvRunDiff(cand, base *pvRule, ds *pvDataset, extra map[string]json.RawMessage) pvDiffResult {
	t0 := time.Now()
	res := pvDiffResult{Counts: map[string]int{"unchanged": 0, "stricter": 0, "looser": 0, "to_manual_review": 0, "other_change": 0}, Samples: []json.RawMessage{}, ErrorSamples: []pvSample{}}
	for i, rec := range ds.Records {
		id := pvRecordID(rec, i)
		b := base.runRecord(ds.Raw[i], cand.Limit, extra)
		c := cand.runRecord(ds.Raw[i], cand.Limit, extra)
		for _, x := range []pvRecordResult{b, c} {
			if x.HasSteps && x.Steps > res.MaxSteps {
				res.MaxSteps = x.Steps
			}
		}
		if b.Err != nil || c.Err != nil {
			res.Errors++
			e, side := b.Err, "baseline"
			if b.Err == nil {
				e, side = c.Err, "candidate"
			}
			if len(res.ErrorSamples) < pvMaxSamples {
				res.ErrorSamples = append(res.ErrorSamples, pvSample{"id": id, "index": i + 1, "side": side, "code": e["code"], "reason": e["reason"]})
			}
			continue
		}
		change := pvClassifyChange(b.Decision, c.Decision)
		res.Counts[change]++
		if change != "unchanged" && len(res.Samples) < pvMaxSamples {
			var buf bytes.Buffer
			buf.WriteString(`{"id":`)
			idb, _ := json.Marshal(id)
			buf.Write(idb)
			fmt.Fprintf(&buf, `,"index":%d,"change":%s,"old":%s,"new":%s,"fields":`, i+1, pvQuote(change), pvQuote(b.Decision), pvQuote(c.Decision))
			buf.Write(pvKeyFields(ds.Raw[i]))
			buf.WriteByte('}')
			res.Samples = append(res.Samples, buf.Bytes())
		}
	}
	res.Total = len(ds.Records)
	res.OK = res.Errors == 0
	res.ElapsedMs = pvElapsed(t0)
	return res
}

func pvQuote(s string) string {
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	enc.Encode(s)
	return strings.TrimRight(buf.String(), "\n")
}

func pvPrintJSON(v any) {
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	enc.SetIndent("", "  ")
	enc.Encode(v)
	os.Stdout.Write(buf.Bytes())
}

func pvFailReport(o pvOptions, e *pvError) int {
	line, col := e.Line, e.Col
	d := pvDiag{Code: e.Code, Severity: "error", Line: line, Col: col, Message: e.Msg, Hint: e.Hint, FixHint: e.Hint, RepairScope: "line"}
	if o.diag {
		format := "PROVUM-VERIFY-1"
		if o.mode == "diff" {
			format = "PROVUM-DIFF-1"
		}
		pvPrintJSON(map[string]any{"format": format, "ok": false, "mode": o.mode, "engine": "go", "file": o.file, "diagnostics": []pvDiag{d}})
	} else {
		ls, cs := "?", "?"
		if line != nil {
			ls = fmt.Sprint(line)
		}
		if col != nil {
			cs = fmt.Sprint(col)
		}
		fmt.Fprintf(os.Stderr, "%s:%s:%s error %s: %s\n  hint: %s\n", o.file, ls, cs, d.Code, d.Message, d.Hint)
	}
	return 1
}

func pvReadGrantsRaw(file string) (map[string]json.RawMessage, bool) {
	g, err := os.ReadFile(file)
	if err != nil {
		return nil, false
	}
	var grants map[string]json.RawMessage
	ok := true
	func() {
		defer func() {
			if recover() != nil {
				ok = false
			}
		}()
		grants = parseInput(g)
	}()
	return grants, ok
}

func pvHistoryMode(o pvOptions) int {
	baseDir := filepath.Dir(o.file)
	if abs, err := filepath.Abs(o.file); err == nil {
		baseDir = filepath.Dir(abs)
	}
	rule, e := pvLoadRule(o.file, "decide")
	if e != nil {
		return pvFailReport(o, e)
	}
	h := rule.Header
	spec := h.Verify
	if o.mode == "diff" {
		spec = h.Diff
	}
	if o.mode == "verify" && spec == nil && o.dataset == "" {
		return pvFailReport(o, pvErr("E_VERIFY_MISSING", o.file+" has no verify statement and no --dataset was given", "add: verify decide over "+q+"history.jsonl"+q+" against "+q+"decision"+q+"   or pass --dataset history.jsonl"))
	}
	fn := "decide"
	if spec != nil {
		fn = spec.Fn
	}
	if fn != "decide" {
		rule, e = pvLoadRule(o.file, fn)
		if e != nil {
			return pvFailReport(o, e)
		}
		h = rule.Header
	}
	dsPath := o.dataset
	if dsPath == "" && spec != nil && spec.Dataset != nil {
		dsPath = *spec.Dataset
	}
	if dsPath == "" && h.Verify != nil && h.Verify.Dataset != nil {
		dsPath = *h.Verify.Dataset
	}
	if dsPath == "" && h.Diff != nil && h.Diff.Dataset != nil {
		dsPath = *h.Diff.Dataset
	}
	if dsPath == "" {
		return pvFailReport(o, pvErr("E_DATASET", "no historical dataset given", "pass --dataset history.jsonl, or write: "+o.mode+" "+fn+" over "+q+"history.jsonl"+q))
	}
	dsFile := pvResolvePath(dsPath, baseDir)
	ds, de := pvLoadDataset(dsFile)
	if de != nil {
		return pvFailReport(o, de)
	}
	var grants map[string]json.RawMessage
	if o.input != "" {
		g, ok := pvReadGrantsRaw(o.input)
		if !ok {
			return pvUsage("cannot read grants JSON " + o.input)
		}
		grants = g
	}
	var mem any
	if h.Mem != nil {
		mem = *h.Mem
	}

	if o.mode == "verify" {
		vs := spec
		res := pvRunVerify(rule, ds, vs, grants)
		diags := append([]pvDiag{}, rule.Warnings...)
		if !res.OK {
			msg := fmt.Sprintf("pass rate %v%% is below the required %v%%", pvNum(res.PassRate), pvNum(*pvReq(res.Required)))
			if res.Errors > 0 {
				msg = fmt.Sprintf("verification hit %d execution or data errors", res.Errors)
			}
			d := pvNewDiag("E_VERIFY_FAILED", "error", 0, 0, msg, "inspect the sample failures, then fix the rule or revisit the requirement")
			if vs != nil {
				d.Line, d.Col = vs.Line, vs.Col
			}
			diags = append(diags, d)
		}
		if o.diag {
			pvPrintJSON(map[string]any{
				"format": "PROVUM-VERIFY-1", "ok": res.OK, "mode": "verify", "engine": "go", "file": o.file, "function": fn,
				"dataset": dsPath, "dataset_sha256": ds.SHA, "bytecode_sha256": rule.BytecodeSH,
				"against": res.Against, "expect": res.Expect,
				"total": res.Total, "passed": res.Passed, "failed": res.Failed, "pass_rate": res.PassRate, "errors": res.Errors,
				"max_steps_used": res.MaxSteps, "required_pass_rate": res.Required, "elapsed_ms": res.ElapsedMs,
				"samples": res.Samples, "diagnostics": diags,
				"capabilities": map[string]any{"declared": rule.Declared, "used": rule.Used, "header": rule.HasHeader},
				"budget":       map[string]any{"steps": rule.Limit, "mem": mem},
			})
		} else {
			for _, d := range diags {
				fmt.Fprintf(os.Stderr, "%s:%v:%v %s %s: %s\n  hint: %s\n", o.file, pvPos(d.Line), pvPos(d.Col), d.Severity, d.Code, d.Message, d.Hint)
			}
			fmt.Printf("Provum verify | %s | fn %s\n", o.file, fn)
			fmt.Printf("dataset: %s (%d records)\n", dsPath, res.Total)
			againstText := ""
			if res.Against != nil {
				againstText = " | against field " + q + *res.Against + q
			} else {
				againstText = " | expect " + q + *res.Expect + q
			}
			fmt.Printf("passed: %d / %d (%.2f%%)%s\n", res.Passed, res.Total, res.PassRate, againstText)
			fmt.Printf("failed: %d | errors: %d | max steps used: %d / %d\n", res.Failed, res.Errors, res.MaxSteps, rule.Limit)
			if res.Required != nil {
				fmt.Printf("required pass rate: >= %v%%\n", pvNum(*res.Required))
			}
			for _, s := range res.Samples {
				fmt.Printf("  - %v: %v %v\n", s["id"], s["code"], s["reason"])
			}
			fmt.Printf("result: %s | %.3f ms\n", pvPassFail(res.OK, "PASS", "FAIL"), res.ElapsedMs)
		}
		if res.OK {
			return 0
		}
		return 1
	}

	basePath := o.baseline
	if basePath == "" && spec != nil && spec.Baseline != nil {
		basePath = *spec.Baseline
	}
	if basePath == "" {
		return pvFailReport(o, pvErr("E_BASELINE", "no baseline given", "pass --baseline refund_v1.pv, or write: diff "+fn+" baseline "+q+"refund_v1.pv"+q))
	}
	baseFile := basePath
	if o.baseline != "" {
		if _, err := os.Stat(o.baseline); err != nil {
			baseFile = pvResolvePath(o.baseline, baseDir)
		}
	} else {
		baseFile = pvResolvePath(basePath, baseDir)
	}
	base, be := pvLoadRule(baseFile, fn)
	if be != nil {
		return pvFailReport(o, be)
	}
	res := pvRunDiff(rule, base, ds, grants)
	diags := append([]pvDiag{}, rule.Warnings...)
	if !res.OK {
		diags = append(diags, pvNewDiag("E_DIFF_FAILED", "error", 0, 0, fmt.Sprintf("diff hit %d execution errors", res.Errors), "inspect the error samples; every record must run within the step budget in both versions"))
	}
	if o.diag {
		pvPrintJSON(map[string]any{
			"format": "PROVUM-DIFF-1", "ok": res.OK, "mode": "diff", "engine": "go", "file": o.file, "function": fn,
			"baseline": basePath, "dataset": dsPath, "dataset_sha256": ds.SHA,
			"baseline_sha256": base.BytecodeSH, "candidate_sha256": rule.BytecodeSH,
			"total": res.Total, "unchanged": res.Counts["unchanged"], "stricter": res.Counts["stricter"], "looser": res.Counts["looser"],
			"to_manual_review": res.Counts["to_manual_review"], "other_change": res.Counts["other_change"], "same": res.Counts["unchanged"], "review": res.Counts["to_manual_review"],
			"errors": res.Errors, "max_steps_used": res.MaxSteps, "elapsed_ms": res.ElapsedMs,
			"samples": res.Samples, "error_samples": res.ErrorSamples, "diagnostics": diags,
			"budget": map[string]any{"steps": rule.Limit, "mem": mem},
		})
	} else {
		for _, d := range diags {
			fmt.Fprintf(os.Stderr, "%s error %s: %s\n  hint: %s\n", o.file, d.Code, d.Message, d.Hint)
		}
		fmt.Printf("Provum diff | %s vs baseline %s | fn %s\n", o.file, basePath, fn)
		fmt.Printf("dataset: %s (%d records)\n", dsPath, res.Total)
		fmt.Printf("unchanged: %d | stricter: %d | looser: %d | to_manual_review: %d | other_change: %d | errors: %d\n", res.Counts["unchanged"], res.Counts["stricter"], res.Counts["looser"], res.Counts["to_manual_review"], res.Counts["other_change"], res.Errors)
		fmt.Printf("baseline bytecode sha256:  %s\n", base.BytecodeSH)
		fmt.Printf("candidate bytecode sha256: %s\n", rule.BytecodeSH)
		for _, s := range res.Samples {
			var m map[string]any
			json.Unmarshal(s, &m)
			fb, _ := json.Marshal(m["fields"])
			fmt.Printf("  - %v [%v] %s -> %s %s\n", m["id"], m["change"], pvQuote(fmt.Sprint(m["old"])), pvQuote(fmt.Sprint(m["new"])), fb)
		}
		for _, s := range res.ErrorSamples {
			fmt.Printf("  ! %v %v %v %v\n", s["id"], s["side"], s["code"], s["reason"])
		}
		fmt.Printf("result: %s | %.3f ms\n", pvPassFail(res.OK, "OK", "FAIL"), res.ElapsedMs)
	}
	if res.OK {
		return 0
	}
	return 1
}

func pvReq(p *float64) *float64 {
	if p == nil {
		z := 0.0
		return &z
	}
	return p
}

func pvNum(f float64) string {
	return strings.TrimRight(strings.TrimRight(fmt.Sprintf("%.6f", f), "0"), ".")
}

func pvPos(v any) string {
	if v == nil {
		return "?"
	}
	return fmt.Sprint(v)
}

func pvPassFail(ok bool, a, b string) string {
	if ok {
		return a
	}
	return b
}
