package main

import (
	"bytes"
	"context"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"os/exec"
	"reflect"
	"runtime"
	"strings"
	"time"
)

type policy struct {
	SHA     string   `json:"pxbSHA256"`
	Allow   []string `json:"allow"`
	Revoke  []string `json:"revoke"`
	Steps   int      `json:"steps"`
	Timeout int      `json:"timeoutMs"`
}
type payload struct {
	SHA    string
	Data   []byte
	Source bool
	Steps  int
	Grants map[string]json.RawMessage
}
type inspection struct {
	SHA256       string   `json:"pxbSHA256"`
	Inputs       []string `json:"inputs"`
	Dynamic      bool     `json:"dynamicInput"`
	Functions    int      `json:"functions"`
	Instructions int      `json:"instructions"`
}

func readPolicy(b []byte) policy {
	var p policy
	object(b, func(k string, v []byte) {
		if k == "pxbSHA256" {
			var s string
			strict(v, &s)
			_, err := hex.DecodeString(s)
			must(err == nil && len(s) == 64 && strings.ToLower(s) == s, "程序摘要必须是 64 位小写十六进制")
		}
		must(has([]string{"allow", "revoke", "steps", "timeoutMs", "pxbSHA256"}, k), "未知策略字段 "+k)
	})
	strict(b, &p)
	must(p.Allow != nil && p.Revoke != nil && p.Steps > 0 && p.Steps <= 500000 && p.Timeout >= 1 && p.Timeout <= 10000, "策略缺少授权列表或预算不合法")
	for _, ks := range [][]string{p.Allow, p.Revoke} {
		seen := map[string]bool{}
		for _, k := range ks {
			must(keyRE.MatchString(k) && !seen[k], "重复或非法资源名称")
			seen[k] = true
		}
	}
	return p
}
func (p policy) filter(all map[string]json.RawMessage) map[string]json.RawMessage {
	out := map[string]json.RawMessage{}
	for _, k := range p.Allow {
		if v, ok := all[k]; ok && !has(p.Revoke, k) {
			out[k] = v
		}
	}
	return out
}
func (r *run) inspect(b []byte) (inspection, *Program) {
	nodes := r.parse(source(b), 0, false)
	data := r.compileTree(nodes)
	program := decode(data)
	info := inspection{digest(data), []string{}, false, len(program.Funcs), len(program.Code)}
	seen := map[string]bool{}
	walkNodes(nodes, func(n *node) {
		if n.tag != "call" || n.name != "input" {
			return
		}
		if len(n.args) != 1 || n.args[0].tag != "literal" || n.args[0].spec != "String" {
			info.Dynamic = true
			return
		}
		k := n.args[0].value.(string)
		if !seen[k] {
			seen[k] = true
			info.Inputs = append(info.Inputs, k)
		}
	})
	return info, program
}
func (r *run) worker() {
	data, err := io.ReadAll(io.LimitReader(os.Stdin, 10000001))
	must(err == nil && len(data) <= 10000000, "工作进程输入超限")
	var in payload
	strict(data, &in)
	must(in.Steps > 0 && in.Steps <= 500000, "步数无效")
	r.grants = in.Grants
	r.budget = in.Steps
	var p *Program
	if in.Source {
		info, program := r.inspect(in.Data)
		must(in.SHA == "" || in.SHA == info.SHA256, "程序摘要不匹配")
		p = program
		must(!info.Dynamic, "受限源码不允许动态输入名称")
		for _, k := range info.Inputs {
			if _, ok := r.grants[k]; !ok {
				fail("未授权输入 " + k)
			}
		}
	} else {
		must(in.SHA == "" || in.SHA == digest(in.Data), "程序摘要不匹配")
		p = decode(in.Data)
	}
	res := r.execute(p)
	json.NewEncoder(os.Stdout).Encode(res)
}
func restricted(args []string) {
	must(runtime.GOOS == "windows", "本平台未提供 Windows Job，已拒绝执行")
	src := strings.HasSuffix(strings.ToLower(args[1]), ".px")
	must(src || strings.HasSuffix(strings.ToLower(args[1]), ".pxb"), "只接受 .px 或 .pxb")
	p := readPolicy(readFile(args[2], 16384))
	var grants map[string]json.RawMessage
	if len(args) == 5 {
		grants = parseInput(readFile(args[4], 262144))
	}
	limit := maxBytes
	if src {
		limit = 524288
	}
	program := readFile(args[1], limit)
	grants = p.filter(grants)
	if args[0] == "trial" {
		must(src, "trial 需要 .px 源码")
		info, _ := (&run{}).inspect(program)
		must(!info.Dynamic, "受限源码不允许动态输入名称")
		for _, key := range info.Inputs {
			_, ok := grants[key]
			must(ok, "未授权输入 "+key)
		}
		var g *representation
		base, _ := compileGraph(decode(bootSeed), program, &g)
		must(digest(base) == info.SHA256, "两个编译器结果不一致")
		g.optimize()
		optimized := g.encode()
		decode(optimized)
		must(p.SHA == "" || (p.SHA == info.SHA256 && p.SHA == digest(optimized)), "策略摘要不同时不能同时执行两份产物")
		plain := runJob(p, base, false, grants)
		fast := runJob(p, optimized, false, grants)
		must(reflect.DeepEqual(plain.Output, fast.Output) && reflect.DeepEqual(plain.Traces, fast.Traces), "优化前后的结果不一致")
		json.NewEncoder(os.Stdout).Encode(map[string]any{"matched": true, "backend": "windows-job", "original": plain, "optimized": fast, "folded": g.Folded})
		return
	}
	res := runJob(p, program, src, grants)
	fmt.Fprintln(os.Stderr, "windows-job |", res.Steps, "steps |", res.Instructions, "instructions")
	for _, s := range res.Output {
		fmt.Println(s)
	}
}
func runJob(p policy, program []byte, src bool, grants map[string]json.RawMessage) Result {
	data, err := json.Marshal(payload{p.SHA, program, src, p.Steps, grants})
	must(err == nil, "请求打包失败")
	self, err := os.Executable()
	must(err == nil, "找不到工作进程")
	ctx, cancel := context.WithTimeout(context.Background(), time.Duration(p.Timeout)*time.Millisecond)
	defer cancel()
	cmd := exec.CommandContext(ctx, self, "--worker-stdin")
	cmd.Env = []string{"SystemRoot=" + os.Getenv("SystemRoot"), "GOMAXPROCS=2"}
	pipe, err := cmd.StdinPipe()
	must(err == nil, "无法建立输入管道")
	var output, diagnostics bytes.Buffer
	cmd.Stdout = &output
	cmd.Stderr = &diagnostics
	if err := cmd.Start(); err != nil {
		pipe.Close()
		fail("无法启动工作进程")
	}
	release, err := attachJob(cmd.Process.Pid)
	if err != nil {
		pipe.Close()
		cmd.Process.Kill()
		cmd.Wait()
		if ctx.Err() != nil {
			fail("工作进程超时")
		}
		fail("Windows Job 设置失败，未提交程序 " + err.Error())
	}
	defer release()
	_, sendErr := pipe.Write(data)
	pipe.Close()
	err = cmd.Wait()
	if ctx.Err() != nil {
		fail("工作进程超时")
	}
	if err != nil || sendErr != nil {
		msg := strings.TrimSpace(diagnostics.String())
		if strings.HasPrefix(msg, "PX ") && len(msg) < 4096 {
			fail("受限执行失败 " + msg)
		}
		fail("工作进程异常或资源超限")
	}
	var res Result
	must(json.Unmarshal(output.Bytes(), &res) == nil && res.Output != nil, "工作进程结果错误")
	return res
}
