package main

import (
	"io/fs"
	"strings"
	"testing"
)

func rejected(t *testing.T, msg string, call func()) {
	t.Helper()
	defer func() {
		x := recover()
		e, ok := x.(fault)
		if !ok || !strings.Contains(string(e), msg) {
			t.Fatalf("want %s, got %v", msg, x)
		}
	}()
	call()
}
func TestExamples(t *testing.T) {
	files, _ := fs.Glob(samples, "samples/*.pxb")
	if len(files) != 7 {
		t.Fatal(files)
	}
	for _, name := range files {
		t.Run(name, func(t *testing.T) {
			b, _ := samples.ReadFile(name)
			p := decode(b)
			r := &run{}
			x := r.execute(p)
			y := r.execute(p)
			if len(x.Output) == 0 || x.Steps != y.Steps || strings.Join(x.Output, "\n") != strings.Join(y.Output, "\n") {
				t.Fatal(name)
			}
			b[len(b)-1] ^= 1
			rejected(t, "CRC", func() { decode(b) })
			r.budget = 5
			rejected(t, "步数", func() { r.execute(p) })
		})
	}
}
func TestGrants(t *testing.T) {
	p := decode(readFile("workshop.pxb", maxBytes))
	r := &run{grants: parseInput(readFile("workshop.json", 262144))}
	if r.execute(p).Output[0] != "线路 10 产量 240 成本 4700" {
		t.Fatal("workshop")
	}
	r.grants = nil
	rejected(t, "未授权", func() { r.execute(p) })
	for _, s := range []string{"{}{}", "[]", "{\"a\":1,\"a\":2}", "{\"/\":true}", "{"} {
		rejected(t, "", func() { parseInput([]byte(s)) })
	}
}
func TestLimits(t *testing.T) {
	r := &run{budget: 500000}
	rejected(t, "容器", func() { r.builtin("range", []any{int64(20001)}) })
	rejected(t, "输出", func() {
		for range 6 {
			r.builtin("print", []any{strings.Repeat("x", 19999)})
		}
	})
	raw := "{\"a\":" + strings.Repeat("[", 25) + "1" + strings.Repeat("]", 25) + "}"
	r.grants = parseInput([]byte(raw))
	rejected(t, "层级", func() { r.input("a") })
}
func BenchmarkPrepared(b *testing.B) {
	data, _ := samples.ReadFile("samples/filter.pxb")
	p := decode(data)
	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		(&run{}).execute(p)
	}
}
