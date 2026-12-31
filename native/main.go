package main

import (
	"bytes"
	"embed"
	"encoding/json"
	"fmt"
	"io"
	"io/fs"
	"os"
	"runtime/debug"
	"strings"
	"unicode/utf8"
)

//go:embed samples/*.pxb
var samples embed.FS

const help = "Project X Native " + version + " / PXB1\npxvm trace FILE.px [--input data.json]\npxvm trial FILE.px policy.json [--input data.json]\npxvm window FILE.px LAYOUT.json NEW.exe\npxvm design FILE.px LAYOUT.json NEW.html\npxvm debug FILE.px | debug-project project.json [--input grants.json] | app FILE.px NEW.html\npxvm wasm FILE.px NEW.wasm\npxvm gen kernel.px NEW.go\npxvm ir FILE.px [--opt] | opt FILE.px OUT.pxb | audit FILE.px\npxvm pxproject project.json OUT.pxb\npxvm asm kernel.px amd64|arm64 kernel_ARCH.s\npxvm bootstrap [NEW_DIRECTORY] | pxc SOURCE.px OUT.pxb\npxvm demo | --version | --help\npxvm interpret|compare FILE.px [--input data.json | --csv data.csv | --sqlite data.sqlite | --api URL]\npxvm batch FILE.px jobs.json | repair FILE.px NEW.px\npxvm inspect FILE.px | safe FILE.px|FILE.pxb policy.json [--input grants.json]\npxvm lock project.json | project project.json OUT.pxb\npxvm check FILE.px | compile FILE.px OUT.pxb\npxvm run|json FILE.px [--input grants.json]\npxvm run|json FILE.pxb [--input grants.json]\npxvm signed FILE.pxb FILE.sig PUBLIC.pem [--input grants.json]\npxvm verify|disasm FILE.pxb\n仅运行可信的本地 PXB1 文件。verify 检查结构，不认证作者。"

func readFile(path string, n int) []byte {
	f, err := os.Open(path)
	must(err == nil, "无法打开文件 "+path)
	defer f.Close()
	info, err := f.Stat()
	must(err == nil && info.Mode().IsRegular(), "需要普通文件")
	b, err := io.ReadAll(io.LimitReader(f, int64(n+1)))
	must(err == nil && len(b) <= n, "文件读取失败或过大")
	return b
}
func parseInput(b []byte) map[string]json.RawMessage {
	b = bytes.TrimPrefix(b, []byte{239, 187, 191})
	d := json.NewDecoder(bytes.NewReader(b))
	open, e := d.Token()
	must(utf8.Valid(b) && e == nil && open == json.Delim('{'), "输入应为 UTF-8 JSON 对象")
	result := map[string]json.RawMessage{}
	for d.More() {
		key, e := d.Token()
		k, ok := key.(string)
		must(e == nil && ok && keyRE.MatchString(k) && result[k] == nil, "无效或重复的授权名称")
		var raw json.RawMessage
		must(d.Decode(&raw) == nil, "JSON 授权值无效")
		result[k] = raw
	}
	end, e := d.Token()
	must(e == nil && end == json.Delim('}'), "输入不完整")
	_, e = d.Token()
	must(e == io.EOF, "输入包含多余内容")
	return result
}
func writeNew(path string, b []byte) {
	must(strings.HasSuffix(strings.ToLower(path), ".pxb"), "输出文件须为 .pxb")
	saveNew(path, b)
}
func saveNew(path string, b []byte) {
	f, e := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	must(e == nil, "无法新建文件，拒绝覆盖 "+path)
	n, err := f.Write(b)
	closed := f.Close()
	if err != nil || closed != nil || n != len(b) {
		os.Remove(path)
		fail("写入失败")
	}
}
func cli(args []string) (status int) {
	r := &run{}
	defer func() {
		if x := recover(); x != nil {
			msg, ok := x.(fault)
			if !ok {
				msg = "内部执行异常"
			}
			if len(args) > 0 && args[0] == "json" {
				json.NewEncoder(os.Stderr).Encode(map[string]any{"error": msg, "line": r.line, "col": r.col})
			} else {
				if r.line == 0 {
					fmt.Fprintln(os.Stderr, "PX", msg)
				} else {
					fmt.Fprintf(os.Stderr, "PX %d:%d %s\n", r.line, r.col, msg)
				}
			}
			status = 1
		}
	}()
	if len(args) == 0 || len(args) == 1 && args[0] == "demo" {
		fmt.Println("Project X Native", version, "/ PXB1")
		files, _ := fs.Glob(samples, "samples/*.pxb")
		for _, name := range files {
			b, e := samples.ReadFile(name)
			must(e == nil, "内置样例读取失败")
			out := r.execute(decode(b))
			fmt.Printf("\n[%s] %d instructions\n", name, out.Instructions)
			for _, line := range out.Output {
				fmt.Println(line)
			}
		}
		fmt.Printf("\nPASS %d/%d\n", len(files), len(files))
		return 0
	}
	if len(args) == 1 && args[0] == "--version" {
		fmt.Println(version)
		return 0
	}
	if len(args) == 1 && args[0] == "--help" {
		fmt.Println(help)
		return 0
	}
	if args[0] == "window" {
		r.makeWindow(args)
		return 0
	}
	if args[0] == "gen" && len(args) == 3 {
		must(strings.HasSuffix(args[2], ".go"), "输出应为新 .go 文件")
		saveNew(args[2], generateGo(readFile(args[1], 524288)))
		fmt.Println("PXIR1 -> Go", args[2])
		return 0
	}
	if args[0] == "debug" || args[0] == "debug-project" {
		r.debugCLI(args)
		return 0
	}
	if args[0] == "app" || args[0] == "design" {
		r.exportHTML(args)
		return 0
	}
	if args[0] == "wasm" {
		r.wasmCommand(args)
		return 0
	}
	if irCLI(args) || bootCLI(args) {
		return 0
	}
	mode := args[0]
	if mode == "batch" && len(args) == 3 {
		return r.batch(args[1], args[2])
	}
	if mode == "repair" && len(args) == 3 {
		r.repair(args[1], args[2])
		return 0
	}
	if (mode == "interpret" || mode == "compare") && (len(args) == 2 || len(args) == 4) {
		must(strings.HasSuffix(strings.ToLower(args[1]), ".px"), "需要 .px 源码")
		if len(args) == 4 {
			r.grants = grantsFrom(args[2], args[3])
		}
		nodes := r.parse(source(readFile(args[1], 524288)), 0, false)
		if mode == "interpret" {
			for _, v := range r.interpret(nodes).Output {
				fmt.Println(v)
			}
		} else {
			json.NewEncoder(os.Stdout).Encode(r.compare(nodes))
		}
		return 0
	}
	if mode == "--worker-stdin" && len(args) == 1 {
		r.worker()
		return 0
	}
	if (mode == "safe" || mode == "trial") && (len(args) == 3 || len(args) == 5 && args[3] == "--input") {
		restricted(args)
		return 0
	}
	if mode == "inspect" && len(args) == 2 {
		info, _ := r.inspect(readFile(args[1], 524288))
		json.NewEncoder(os.Stdout).Encode(info)
		return 0
	}
	if (mode == "lock" && len(args) == 2) || (mode == "project" && len(args) == 3) {
		b := r.project(args[1], mode == "lock")
		if mode == "project" {
			writeNew(args[2], b)
		}
		fmt.Println("Project OK", digest(b))
		return 0
	}
	if (mode == "check" && len(args) == 2) || (mode == "compile" && len(args) == 3) {
		must(strings.HasSuffix(strings.ToLower(args[1]), ".px"), "需要 .px 源码")
		data := r.compile(readFile(args[1], 524288))
		p := decode(data)
		if mode == "compile" {
			writeNew(args[2], data)
		}
		fmt.Printf("PXB1 OK | %d functions | %d instructions | %d bytes\n", len(p.Funcs), len(p.Code), len(data))
		return 0
	}
	var sigFile, keyFile string
	if mode == "signed" {
		if len(args) != 4 && len(args) != 6 {
			fmt.Fprintln(os.Stderr, help)
			return 2
		}
		sigFile, keyFile = args[2], args[3]
		mode = "run"
		args = append(args[:2], args[4:]...)
	}
	if !has([]string{"verify", "disasm", "run", "json", "trace"}, mode) || !(len(args) == 2 || len(args) == 4 && has([]string{"--input", "--csv", "--sqlite"}, args[2]) && (mode == "run" || mode == "json" || mode == "trace")) {
		fmt.Fprintln(os.Stderr, help)
		return 2
	}
	var data []byte
	if (args[0] == "run" || args[0] == "json" || args[0] == "trace") && strings.HasSuffix(strings.ToLower(args[1]), ".px") {
		data = r.compile(readFile(args[1], 524288))
	} else {
		must(strings.HasSuffix(strings.ToLower(args[1]), ".pxb"), "仅支持 .pxb 字节码")
		data = readFile(args[1], maxBytes)
	}
	if args[0] == "signed" {
		authenticate(data, readFile(sigFile, 64), readFile(keyFile, 8192))
	}
	p := decode(data)
	if mode == "verify" {
		fmt.Printf("PXB1 OK | %d functions | %d instructions\n", len(p.Funcs), len(p.Code))
		return 0
	}
	if mode == "disasm" {
		for _, f := range p.Funcs {
			fmt.Println("@", f.Name)
			for i := f.Entry; i < f.End; i++ {
				t := p.Code[i]
				var arg any
				switch t.Op {
				case "CONST":
					arg = []any{t.Name, t.Value}
				case "SEARCH", "BIND":
					arg = []string{t.Name, t.Spec}
				case "CALL":
					arg = []any{t.Name, t.N}
				case "RECORD":
					arg = t.Keys
				case "ARRAY", "JMP", "JTRUE", "JFALSE", "NEXT":
					arg = t.N
				default:
					arg = t.Name
				}
				b, _ := json.Marshal(arg)
				fmt.Printf("%05d %5d:%-4d %-8s %s\n", i, t.Line, t.Col, t.Op, b)
			}
		}
		return 0
	}
	if len(args) == 4 {
		r.grants = grantsFrom(args[2], args[3])
	}
	if mode == "trace" {
		r.trace = make([]instructionStep, 0, 128)
	}
	out := r.execute(p)
	if mode == "trace" {
		json.NewEncoder(os.Stdout).Encode(map[string]any{"trace": r.trace, "truncated": out.Instructions > len(r.trace), "result": out})
	} else if mode == "json" {
		json.NewEncoder(os.Stdout).Encode(out)
	} else {
		for _, s := range out.Output {
			fmt.Println(s)
		}
	}
	return 0
}

var application func() int

func main() {
	debug.SetMemoryLimit(128 << 20)
	if application != nil {
		os.Exit(application())
	}
	os.Exit(cli(os.Args[1:]))
}
