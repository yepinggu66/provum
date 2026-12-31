package main

// Provum Day 2: historical replay engine for "verify" and "diff" (Go).
// Mirrors verify.js.

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"strings"
	"unicode/utf8"
)

const pvMaxRecords = 10000
const pvMaxSamples = 10

type pvError struct {
	Code  string
	Msg   string
	Hint  string
	Line  any
	Col   any
	Diags []pvDiag
}

func (e *pvError) Error() string { return e.Msg }

func pvErr(code, msg, hint string) *pvError { return &pvError{Code: code, Msg: msg, Hint: hint} }

func pvSHA(b []byte) string {
	s := sha256.Sum256(b)
	return hex.EncodeToString(s[:])
}

func pvResolvePath(p, baseDir string) string {
	if filepath.IsAbs(p) {
		return p
	}
	near := filepath.Join(baseDir, p)
	if _, err := os.Stat(near); err == nil {
		return near
	}
	return p
}

type pvDataset struct {
	Records []map[string]any
	Raw     [][]byte
	SHA     string
}

func pvDecodeRecord(b []byte) (map[string]any, bool) {
	dec := json.NewDecoder(bytes.NewReader(b))
	dec.UseNumber()
	var v any
	if dec.Decode(&v) != nil {
		return nil, false
	}
	if dec.More() {
		return nil, false
	}
	m, ok := v.(map[string]any)
	return m, ok
}

func pvLoadDataset(file string) (*pvDataset, *pvError) {
	raw, err := os.ReadFile(file)
	if err != nil {
		return nil, pvErr("E_DATASET", "cannot read dataset "+file, "check the dataset path (relative paths are resolved next to the source file, then the current directory)")
	}
	if len(raw) > 64*1024*1024 {
		return nil, pvErr("E_DATASET", "dataset "+file+" is larger than 64 MiB", "split the dataset into smaller files")
	}
	if !utf8.Valid(raw) {
		return nil, pvErr("E_DATASET", "dataset "+file+" must be UTF-8", "save the dataset as UTF-8 JSON or JSONL")
	}
	rawSHA := pvSHA(raw)
	raw = bytes.TrimPrefix(raw, []byte{0xEF, 0xBB, 0xBF})
	text := string(raw)
	trimmed := strings.TrimSpace(text)
	items := [][]byte{}
	switch {
	case strings.HasPrefix(trimmed, "["):
		var arr []json.RawMessage
		if json.Unmarshal([]byte(trimmed), &arr) != nil {
			return nil, pvErr("E_DATASET", "dataset "+file+" is not valid JSON", "use a JSON array of records or JSONL (one object per line)")
		}
		for _, a := range arr {
			items = append(items, a)
		}
	case strings.HasPrefix(trimmed, "{") && !strings.Contains(trimmed, "\n"):
		var obj map[string]json.RawMessage
		if json.Unmarshal([]byte(trimmed), &obj) != nil {
			return nil, pvErr("E_DATASET", "dataset "+file+" is not valid JSON", "use a JSON array of records or JSONL (one object per line)")
		}
		if recs, ok := obj["records"]; ok && strings.HasPrefix(strings.TrimSpace(string(recs)), "[") {
			var arr []json.RawMessage
			json.Unmarshal(recs, &arr)
			for _, a := range arr {
				items = append(items, a)
			}
		} else {
			items = append(items, []byte(trimmed))
		}
	default:
		for i, line := range strings.Split(text, "\n") {
			line = strings.TrimSuffix(line, "\r")
			if strings.TrimSpace(line) == "" {
				continue
			}
			if !json.Valid([]byte(line)) {
				return nil, pvErr("E_DATASET", fmt.Sprintf("dataset %s line %d is not valid JSON", file, i+1), "use one JSON object per line (JSONL) or a JSON array")
			}
			items = append(items, []byte(line))
		}
	}
	if len(items) == 0 {
		return nil, pvErr("E_DATASET", "dataset "+file+" has no records", "provide at least one historical record")
	}
	if len(items) > pvMaxRecords {
		return nil, pvErr("E_DATASET", fmt.Sprintf("dataset %s has %d records; the limit is %d", file, len(items), pvMaxRecords), fmt.Sprintf("use at most %d records per run", pvMaxRecords))
	}
	ds := &pvDataset{SHA: rawSHA}
	for i, it := range items {
		m, ok := pvDecodeRecord(it)
		if !ok {
			return nil, pvErr("E_DATASET", fmt.Sprintf("dataset %s record %d is not a JSON object", file, i+1), "each record must be a JSON object")
		}
		ds.Records = append(ds.Records, m)
		ds.Raw = append(ds.Raw, bytes.TrimSpace(it))
	}
	return ds, nil
}

func pvRecordID(rec map[string]any, index int) string {
	for _, k := range []string{"id", "record_id", "seq"} {
		switch v := rec[k].(type) {
		case string:
			return v
		case json.Number:
			return v.String()
		}
	}
	return fmt.Sprint(index + 1)
}

func pvEnglishEngine(msg string) string {
	type rule struct {
		prefix string
		f      func(rest string) string
	}
	switch {
	case strings.HasPrefix(msg, "断言失败"):
		rest := strings.TrimPrefix(strings.TrimPrefix(msg, "断言失败"), " ")
		if rest != "" {
			return "assertion failed: " + rest
		}
		return "assertion failed"
	case msg == "超过执行步数上限":
		return "step budget exceeded"
	case strings.HasPrefix(msg, "未授权输入 "):
		return "input " + q + strings.TrimPrefix(msg, "未授权输入 ") + q + " is not granted by the host"
	case strings.HasPrefix(msg, "对象没有字段 "):
		return "object has no field " + q + strings.TrimPrefix(msg, "对象没有字段 ") + q
	case strings.HasPrefix(msg, "未声明变量 "):
		return "undeclared variable " + q + strings.TrimPrefix(msg, "未声明变量 ") + q
	case strings.HasPrefix(msg, "未知函数 "):
		return "unknown function " + q + strings.TrimPrefix(msg, "未知函数 ") + q
	case strings.HasPrefix(msg, "重复函数名 "):
		return "duplicate function name " + q + strings.TrimPrefix(msg, "重复函数名 ") + q
	case strings.HasPrefix(msg, "重复声明 "):
		return "duplicate declaration " + q + strings.TrimPrefix(msg, "重复声明 ") + q
	case msg == "只有 Object 支持字段访问":
		return "only Object values support field access"
	case msg == "除数不能为零":
		return "division by zero"
	case strings.HasPrefix(msg, "索引越界"):
		rest := strings.TrimPrefix(strings.TrimPrefix(msg, "索引越界"), " ")
		if rest != "" {
			return "index out of range " + rest
		}
		return "index out of range"
	case msg == "递归调用超过 100 层":
		return "recursion deeper than 100 calls"
	case msg == "需要非保留字的变量名":
		return "expected a variable name that is not a reserved word"
	case msg == "未知语句":
		return "unknown statement"
	case msg == "未知表达式":
		return "unknown expression"
	case msg == "语句之间需要换行或分号":
		return "statements must be separated by a newline or semicolon"
	case msg == "代码块缺少 }":
		return "missing closing } of block"
	case msg == "函数仅可在顶层声明":
		return "functions can only be declared at the top level"
	case msg == "return 只能在函数中使用":
		return "return can only be used inside a function"
	case msg == "程序意外结束":
		return "unexpected end of program"
	case msg == "字符串转义无效":
		return "invalid string escape"
	case strings.HasPrefix(msg, "此处需要表达式，实际为 "):
		return "expected an expression, got " + q + strings.TrimPrefix(msg, "此处需要表达式，实际为 ") + q
	case strings.HasPrefix(msg, "需要 Int 或 Float，实际为 "):
		return "expected Int or Float, got " + strings.TrimPrefix(msg, "需要 Int 或 Float，实际为 ")
	case strings.HasPrefix(msg, "需要 ") && strings.Contains(msg, "，实际为 "):
		parts := strings.SplitN(strings.TrimPrefix(msg, "需要 "), "，实际为 ", 2)
		if isASCIIWord(parts[0]) && isASCIIWord(parts[1]) {
			return "expected " + parts[0] + ", got " + parts[1]
		}
		return "expected " + q + parts[0] + q + ", got " + q + parts[1] + q
	}
	return msg
}

func isASCIIWord(s string) bool {
	if s == "" {
		return false
	}
	for _, c := range s {
		if !(c == '_' || (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9')) {
			return false
		}
	}
	return true
}

func pvEngineCode(msg string) string {
	switch {
	case strings.HasPrefix(msg, "断言失败"):
		return "E_ASSERT"
	case strings.Contains(msg, "超过执行步数上限"):
		return "E_BUDGET_STEPS"
	case strings.Contains(msg, "未授权输入"):
		return "E_CAP_DENIED"
	}
	for _, t := range []string{"Int", "Float", "Bool", "String", "Array", "Object", "Set"} {
		if strings.Contains(msg, "需要 "+t) {
			return "E_TYPE"
		}
	}
	if strings.Contains(msg, "类型") {
		return "E_TYPE"
	}
	return "E_RUNTIME"
}

type pvRule struct {
	Kind       string
	Header     pvHeader
	HasHeader  bool
	Declared   []string
	Used       []string
	Warnings   []pvDiag
	BytecodeSH string
	Limit      int
	program    *Program
	bytecode   bool
}

type pvRecordResult struct {
	Decision string
	Steps    int
	HasSteps bool
	Err      map[string]any
}

func pvRecoverMsg(x any) string {
	if f, ok := x.(fault); ok {
		return string(f)
	}
	return "内部执行异常"
}

// pvLoadRule compiles a source or bytecode rule. fn is the rule function name.
func pvLoadRule(file, fn string) (*pvRule, *pvError) {
	raw, err := os.ReadFile(file)
	if err != nil {
		return nil, pvErr("E_FILE", "cannot read "+file, "check the file path")
	}
	ext := strings.ToLower(filepath.Ext(file))
	if ext == ".pvb" || ext == ".pxb" {
		var prog *Program
		msg := ""
		func() {
			defer func() {
				if x := recover(); x != nil {
					msg = pvRecoverMsg(x)
				}
			}()
			prog = decode(raw)
		}()
		if msg != "" {
			return nil, pvErr("E_BYTECODE", "cannot load bytecode "+file+": "+pvEnglishEngine(msg), "recompile the baseline from its .pv source")
		}
		return &pvRule{Kind: "bytecode", BytecodeSH: pvSHA(raw), Limit: provumMaxSteps, program: prog, bytecode: true}, nil
	}
	if !utf8.Valid(raw) {
		return nil, pvErr("E_FILE", file+" must be UTF-8", "save the source as UTF-8")
	}
	h := pvPreprocess(string(raw))
	for _, d := range h.Diagnostics {
		if d.Severity == "error" {
			e := pvErr(d.Code, file+": "+d.Message, d.Hint)
			e.Line, e.Col, e.Diags = d.Line, d.Col, h.Diagnostics
			return nil, e
		}
	}
	r := &run{}
	var nodes []*node
	var compiled []byte
	perr, pline, pcol := "", 0, 0
	func() {
		defer func() {
			if x := recover(); x != nil {
				perr, pline, pcol = pvRecoverMsg(x), r.line, r.col
			}
		}()
		nodes = r.parse(source([]byte(h.Stripped)), 0, false)
		compiled = r.compileTree(nodes)
	}()
	if perr != "" {
		e := pvErr("E_SYNTAX", file+": "+pvEnglishEngine(perr), "fix the syntax at the reported line and column")
		if pline != 0 {
			e.Line, e.Col = pline, pcol
		}
		return nil, e
	}
	cd, dn, un, _ := pvCheckCapabilities(h, nodes)
	referenced := map[string]bool{}
	if h.Verify != nil && h.Verify.Input != nil {
		referenced[*h.Verify.Input] = true
	}
	if h.Diff != nil && h.Diff.Input != nil {
		referenced[*h.Diff.Input] = true
	}
	warnings := []pvDiag{}
	for _, d := range cd {
		if d.Severity != "error" && d.Code == "W_CAP_UNUSED" && referenced[d.Symbol] {
			continue
		}
		if d.Severity == "error" {
			e := pvErr(d.Code, file+": "+d.Message, d.Hint)
			e.Line, e.Col = d.Line, d.Col
			return nil, e
		}
		warnings = append(warnings, d)
	}
	var fnNode *node
	for _, n := range nodes {
		if n.tag == "fn" && n.name == fn {
			fnNode = n
		}
	}
	if fnNode == nil {
		return nil, pvErr("E_FUNCTION", file+" does not define fn "+fn, "define fn "+fn+"(o: Object) -> String, or name the rule function in the verify/diff statement")
	}
	if len(fnNode.params) != 1 {
		return nil, pvErr("E_FUNCTION", "fn "+fn+" in "+file+" must take exactly one Object parameter", "use fn "+fn+"(o: Object) -> String")
	}
	harness := h.Stripped + "\nprint(" + fn + "(input(" + q + "case" + q + ")))\n"
	var prog *Program
	herr := ""
	func() {
		defer func() {
			if x := recover(); x != nil {
				herr = pvRecoverMsg(x)
			}
		}()
		prog = decode(r.compile([]byte(harness)))
	}()
	if herr != "" {
		return nil, pvErr("E_SYNTAX", file+": "+pvEnglishEngine(herr), "fix the rule source")
	}
	limit := provumMaxSteps
	if h.Steps != nil {
		limit = *h.Steps
	}
	return &pvRule{Kind: "source", Header: h, HasHeader: h.HasHeader, Declared: dn, Used: un, Warnings: warnings, BytecodeSH: pvSHA(compiled), Limit: limit, program: prog}, nil
}

func (rule *pvRule) runRecord(rec json.RawMessage, limit int, extra map[string]json.RawMessage) pvRecordResult {
	grants := map[string]json.RawMessage{"case": rec}
	if extra != nil {
		grants = map[string]json.RawMessage{}
		for k, v := range extra {
			if rule.Kind == "source" && rule.HasHeader && !has(rule.Declared, k) {
				continue
			}
			grants[k] = v
		}
		grants["case"] = rec
	}
	r := &run{grants: grants, budget: limit}
	var res Result
	msg := ""
	func() {
		defer func() {
			if x := recover(); x != nil {
				msg = pvRecoverMsg(x)
			}
		}()
		res = r.execute(rule.program)
	}()
	if msg != "" {
		return pvRecordResult{Err: map[string]any{"code": pvEngineCode(msg), "reason": pvEnglishEngine(msg), "engine_message": msg}}
	}
	if len(res.Output) == 0 {
		reason := "rule printed no decision"
		if rule.bytecode {
			reason = "bytecode baseline printed no decision; use a .pvb compiled with a decision print, or the .pv source baseline"
		}
		return pvRecordResult{Steps: res.Steps, HasSteps: true, Err: map[string]any{"code": "E_NO_DECISION", "reason": reason}}
	}
	return pvRecordResult{Decision: res.Output[len(res.Output)-1], Steps: res.Steps, HasSteps: true}
}

func pvDecisionClass(s string) string {
	t := strings.ToUpper(strings.TrimSpace(s))
	head := t
	if i := strings.IndexFunc(t, func(c rune) bool { return c == ' ' || c == '\t' || c == '\n' || c == '\r' || c == ':' || c == '_' || c == '-' }); i >= 0 {
		head = t[:i]
	}
	switch head {
	case "APPROVE", "APPROVED", "ALLOW", "ALLOWED", "ACCEPT", "OK", "PASS":
		return "approve"
	case "REVIEW", "MANUAL", "HOLD", "ESCALATE":
		return "review"
	case "DENY", "DENIED", "REJECT", "REJECTED", "BLOCK", "BLOCKED", "DECLINE", "REFUSE":
		return "reject"
	}
	return "other"
}

func pvClassifyChange(oldD, newD string) string {
	if oldD == newD {
		return "unchanged"
	}
	a, b := pvDecisionClass(oldD), pvDecisionClass(newD)
	if b == "review" && a != "review" {
		return "to_manual_review"
	}
	rank := map[string]int{"approve": 0, "review": 1, "reject": 2}
	ra, oka := rank[a]
	rb, okb := rank[b]
	if oka && okb {
		if rb > ra {
			return "stricter"
		}
		if rb < ra {
			return "looser"
		}
	}
	return "other_change"
}

func pvKeyFields(raw json.RawMessage) json.RawMessage {
	// Preserve the record's key order like JavaScript does.
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.UseNumber()
	tok, err := dec.Token()
	if err != nil || tok != json.Delim('{') {
		return json.RawMessage("{}")
	}
	var buf bytes.Buffer
	buf.WriteByte('{')
	first := true
	for dec.More() {
		kt, _ := dec.Token()
		k := kt.(string)
		var v json.RawMessage
		dec.Decode(&v)
		if k == "id" || k == "record_id" || k == "seq" {
			continue
		}
		tv := bytes.TrimSpace(v)
		if len(tv) == 0 || tv[0] == '{' || tv[0] == '[' {
			continue
		}
		if !first {
			buf.WriteByte(',')
		}
		first = false
		kb, _ := json.Marshal(k)
		buf.Write(kb)
		buf.WriteByte(':')
		var compact bytes.Buffer
		json.Compact(&compact, tv)
		buf.Write(compact.Bytes())
	}
	buf.WriteByte('}')
	return buf.Bytes()
}

func pvPct(n, total int) float64 {
	if total == 0 {
		return 0
	}
	return math.Round(float64(n)*10000/float64(total)) / 100
}
