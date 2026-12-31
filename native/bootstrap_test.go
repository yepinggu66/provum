package main

import (
	"bytes"
	"encoding/json"
	"os"
	"strings"
	"testing"
)

func TestBootstrap(t *testing.T) {
	if !bytes.Equal(bootSeed, (&run{}).compile(bootSource)) {
		t.Fatal("seed cannot be reproduced")
	}
	stage1, _ := compilePX(decode(bootSeed), bootSource)
	stage2, _ := compilePX(decode(stage1), bootSource)
	if !bytes.Equal(stage1, stage2) || !bytes.Equal(bootSeed, stage2) {
		t.Fatal("bootstrap fixed point failed")
	}
	// Make a real, semantics-preserving change. A precomputed answer cannot pass.
	variant := bytes.Replace(bootSource, []byte("let pc = 0"), []byte("let pc = 1 - 1"), 1)
	changed, _ := compilePX(decode(stage2), variant)
	next, _ := compilePX(decode(changed), variant)
	if bytes.Equal(changed, stage2) || !bytes.Equal(next, changed) || !bytes.Equal(changed, (&run{}).compile(variant)) {
		t.Fatal("variant fixed point failed")
	}
	for _, src := range []string{
		"print(6*7)", "let 数=5;print(\"🌍\",数+1)", "if false {} else {}",
		"let x=0; if x>2 {print(1)} else if x==0 {print(0)} else {print(2)}",
		"print(1e-3,2.3e4,\"a\\u4e2d\\\"\\\\\")", "fn f(x){if x==0{return}return x} print(f(0))",
		"discover a for x in [1,2,3] where x>1 maximize -x \nprint(a)",
		"print(true || unknown(),false && unknown())", string(signalSource), string(loweringSource),
	} {
		got, _ := compilePX(decode(changed), []byte(src))
		want := (&run{}).compile([]byte(src))
		if !bytes.Equal(got, want) {
			t.Fatalf("mismatch: %s", src)
		}
	}
}
func TestBootstrapRejects(t *testing.T) {
	for _, s := range []string{"let x = ", "print(1", "return 5", "break", "for x in [] {", "let n: Unknown=0", "print(2e+)", "fn f(){", "fn f(a,a){}", "let x={a:1,a:2}", strings.Repeat(" ", 18001)} {
		rejected(t, "", func() { compilePX(decode(bootSeed), []byte(s)) })
	}
}
func TestNativeLowering(t *testing.T) {
	for _, arch := range []string{"amd64", "arm64"} {
		src := readFile("../kernel/kernel.px", 4096)
		got := lower(src, arch)
		expected, err := os.ReadFile("../kernel/kernel_" + arch + ".s")
		if err != nil || got != string(expected) {
			t.Fatal(arch, err)
		}
		for _, s := range []string{"x*x*x*x", "x/2", "x+z", "abs(x)", "2147483648", "x; return x"} {
			rejected(t, "", func() { lower([]byte("fn kernel(x:Int)->Int{return "+s+"}"), arch) })
		}
	}
}
func TestFrameOwnership(t *testing.T) {
	r := &run{}
	p := decode(r.compile([]byte("fn f(x:Int){return [x,x]} let a=f(1);let b=f(2);print(a,b)")))
	for range 10 {
		if r.execute(p).Output[0] != "[1, 1] [2, 2]" {
			t.Fatal("frame alias")
		}
	}
	bad := decode(r.compile([]byte("fn f(x:Int){return x} f(input(\"v\"))")))
	r.grants = map[string]json.RawMessage{"v": []byte("true")}
	rejected(t, "Int", func() { r.execute(bad) })
	for _, f := range r.frames {
		if f.local.parent != nil || f.local.first.v != nil || len(f.local.more) != 0 {
			t.Fatal("retained locals")
		}
	}
	if r.execute(p).Output[0] != "[1, 1] [2, 2]" {
		t.Fatal("state leak")
	}
}
func TestPanelProtocol(t *testing.T) {
	if !bytes.Equal(defaultView, (&run{}).project("../panel/project.json", false)) {
		t.Fatal("panel image mismatch")
	}
	for _, s := range []string{"1, 2, 8", strings.Repeat("1,", 1999) + "1"} {
		data := analyzeSeries(s)
		for _, mode := range []string{"overview", "variation"} {
			v, msg := viewFor(defaultView, data, mode)
			if msg != "" || v.title == "" {
				t.Fatal(msg)
			}
			if mode == "variation" && v.values[0] != data.high-data.low {
				t.Fatal("span")
			}
		}
	}
	if _, err := viewFor(bootSeed, analyzeSeries("1,2"), "overview"); err == "" {
		t.Fatal("bad panel accepted")
	}
}
