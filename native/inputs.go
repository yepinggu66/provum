package main

import (
	"bytes"
	"encoding/csv"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/url"
	"os"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"
)

// The host chooses the endpoint. A PX program receives data, never a network handle.
func apiValue(address string) []byte {
	u, err := url.Parse(address)
	must(err == nil && u.User == nil && u.Fragment == "" && u.Hostname() != "" && (u.Scheme == "https" || u.Scheme == "http" && u.Hostname() == "127.0.0.1"), "只支持固定 HTTPS 或本机回环 HTTP 地址")
	client := &http.Client{Timeout: 4 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	resp, err := client.Get(address)
	must(err == nil, "读取接口失败")
	defer resp.Body.Close()
	must(resp.StatusCode == 200 && strings.EqualFold(strings.TrimSpace(strings.Split(resp.Header.Get("Content-Type"), ";")[0]), "application/json"), "接口状态或类型错误")
	b, e := io.ReadAll(io.LimitReader(resp.Body, 65537))
	must(e == nil && len(b) <= 65536 && utf8.Valid(b) && json.Valid(b), "无效或过大的 JSON 响应")
	return b
}
func readCSV(b []byte) []byte {
	must(utf8.Valid(b), "需要 UTF-8 CSV")
	reader := csv.NewReader(bytes.NewReader(bytes.TrimPrefix(b, []byte{239, 187, 191})))
	header, e := reader.Read()
	must(e == nil && len(header) <= 128, "无效表头")
	seen := map[string]bool{}
	for i, k := range header {
		k = strings.TrimSpace(k)
		must(validID(k) && units(k) <= 128 && !seen[k], "列名必须为唯一标识符")
		seen[k] = true
		header[i] = k
	}
	var buf bytes.Buffer
	buf.WriteByte('[')
	for row := 0; ; row++ {
		record, err := reader.Read()
		if err == io.EOF {
			break
		}
		must(err == nil, fmt.Sprintf("CSV 第 %d 条数据列数或引号错误", row+1))
		must((row+1)*(len(header)+1) < 20000, "表格节点过多")
		if row != 0 {
			buf.WriteByte(',')
		}
		buf.WriteByte('{')
		for i, s := range record {
			if i != 0 {
				buf.WriteByte(',')
			}
			buf.WriteString(quote(header[i]))
			buf.WriteByte(':')
			x := strings.TrimSpace(s)
			if x == "" {
				buf.WriteString("null")
			} else if v, err := strconv.ParseFloat(x, 64); err == nil && json.Valid([]byte(x)) && !math.IsInf(v, 0) && !math.IsNaN(v) {
				buf.WriteString(x)
			} else {
				buf.WriteString(quote(s))
			}
		}
		buf.WriteByte('}')
		must(buf.Len() <= 262143, "转换后的表格过大")
	}
	buf.WriteByte(']')
	return buf.Bytes()
}
func grantsFrom(flag, file string) map[string]json.RawMessage {
	switch flag {
	case "--input":
		return parseInput(readFile(file, 262144))
	case "--csv":
		return map[string]json.RawMessage{"table": readCSV(readFile(file, 262144))}
	case "--sqlite":
		rows := []map[string]float64{}
		for _, x := range readDB(file) {
			rows = append(rows, map[string]float64{"value": x})
		}
		data, _ := json.Marshal(rows)
		return map[string]json.RawMessage{"table": data}
	case "--api":
		return map[string]json.RawMessage{"net.api": apiValue(file)}
	}
	fail("未知输入选项")
	return nil
}

type jobResult struct {
	Index  int      `json:"index"`
	Output []string `json:"output,omitempty"`
	Error  string   `json:"error,omitempty"`
}

func job(p *Program, i int, data []byte) (res jobResult) {
	res.Index = i
	defer func() {
		if x := recover(); x != nil {
			if f, ok := x.(fault); ok {
				res.Error = string(f)
			} else {
				res.Error = "执行错误"
			}
		}
	}()
	r := &run{grants: parseInput(data)}
	res.Output = r.execute(p).Output
	return
}
func (r *run) batch(file, input string) int {
	p := decode(r.compile(readFile(file, 524288)))
	var data []json.RawMessage
	strict(readFile(input, 262144), &data)
	must(len(data) > 0 && len(data) <= 64, "批次须包含 1 至 64 组授权")
	results := make([]jobResult, len(data))
	queue := make(chan int, len(data))
	var wg sync.WaitGroup
	workers := min(runtime.GOMAXPROCS(0), 4, len(data))
	for range workers {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for i := range queue {
				results[i] = job(p, i, data[i])
			}
		}()
	}
	for i := range data {
		queue <- i
	}
	close(queue)
	wg.Wait()
	json.NewEncoder(os.Stdout).Encode(results)
	for _, res := range results {
		if res.Error != "" {
			return 1
		}
	}
	return 0
}

// Only normalize full-width syntax outside quoted strings and line comments.
func (r *run) repair(src, out string) {
	must(strings.HasSuffix(out, ".px"), "修复输出应为新 .px 文件")
	s := source(readFile(src, 524288))
	var b strings.Builder
	repl := map[rune]rune{'（': '(', '）': ')', '，': ',', '；': ';', '：': ':', '！': '!', '＋': '+', '－': '-', '＝': '=', '［': '[', '］': ']', '｛': '{', '｝': '}', '　': ' '}
	quoted, escaped, comment := false, false, false
	count := 0
	for i, x := range s {
		if x == '\n' {
			comment = false
		}
		if !quoted && (x == '#' || x == '/' && strings.HasPrefix(s[i:], "//")) {
			comment = true
		}
		if !comment {
			if escaped {
				escaped = false
			} else if quoted && x == '\\' {
				escaped = true
			} else if x == '"' {
				quoted = !quoted
			} else if !quoted {
				if v, ok := repl[x]; ok {
					x = v
					count++
				}
			}
		}
		b.WriteRune(x)
	}
	must(count != 0, "没有可修复的全角标点")
	data := []byte(b.String())
	decode(r.compile(data))
	saveNew(out, data)
	fmt.Printf("已替换 %d 个标点，静态检查通过，未执行程序\n", count)
}
