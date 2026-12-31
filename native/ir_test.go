package main

import (
	"encoding/json"
	"reflect"
	"testing"
)

func TestIRBranchesAndLimits(t *testing.T) {
	seed := decode(bootSeed)
	for _, s := range []string{
		"fn f(n:Int)->Int{if n==0{return 2+3} else {return 5*7}} print(f(0),f(1))",
		"let n=2*3; while n>0 {n=n-1; if n==3 {continue} print(n+2*5)}",
		"let x=false;print(x && (2+3)/0>0, !x || 7*8==1)",
		"print((5-6)*7,(2+4)*(8-2), 3.0+4.0)",
	} {
		var g *representation
		data, _ := compileGraph(seed, []byte(s), &g)
		original := (&run{}).execute(decode(data))
		g.optimize()
		if g.Folded == 0 {
			t.Fatal(s)
		}
		later := (&run{}).execute(decode(g.encode()))
		if !reflect.DeepEqual(original.Output, later.Output) || !reflect.DeepEqual(original.Traces, later.Traces) {
			t.Fatalf("%s: %v %v", s, original, later)
		}
	}
	for _, s := range []string{"9007199254740991+1", "9007199254740991*9007199254740991", "(0-9007199254740991)-1"} {
		var g *representation
		data, _ := compileGraph(seed, []byte("print("+s+")"), &g)
		g.optimize()
		for _, b := range [][]byte{data, g.encode()} {
			rejected(t, "整数超过安全范围", func() { (&run{}).execute(decode(b)) })
		}
	}
}

func TestTransientData(t *testing.T) {
	r := &run{grants: map[string]json.RawMessage{"v": []byte("12")}}
	p := decode(r.compile([]byte("fn f(n:Int)->Int{if n==0{return 0} return f(n-1)} let i=input(\"v\");print(f(i))")))
	if r.execute(p).MaxDepth < 10 {
		t.Fatal("depth")
	}
	check := func() {
		if r.root != nil || r.p != nil || r.cache != nil || len(r.frames) > 8 {
			t.Fatal("retained execution data")
		}
	}
	check()
	r.grants["v"] = []byte("false")
	rejected(t, "Int", func() { r.execute(p) })
	check()
	r.grants["v"] = []byte("1")
	if r.execute(p).Output[0] != "0" {
		t.Fatal("reuse")
	}
	check()
}
