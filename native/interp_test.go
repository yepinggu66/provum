package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"
)

func TestASTIndependent(t *testing.T) {
	r := &run{}
	// An unreachable dynamic error is skipped in direct execution, but rejected by static compilation.
	tree := r.parse("if false {missing()} print(42)", 0, false)
	result := r.interpret(tree)
	if result.Output[0] != "42" || result.Instructions != 0 || r.p != nil {
		t.Fatal(result)
	}
	rejected(t, "未知函数", func() { r.compileTree(tree) })
	for _, s := range []string{"while true {}", "fn f(){return f()} f()", "let v=1;v=true", "print(input(\"secret\"))", "discover p for x in [] maximize x", "let x=0; print(1/x)", "print([1][3])", "let s=set([1]);print(s[0])"} {
		t.Run(s, func(t *testing.T) { rejected(t, "", func() { r.interpret(r.parse(s, 0, false)) }) })
	}
}
func TestSignal(t *testing.T) {
	for _, s := range []string{"1,2,6,4", "[1,2,6,4]", "1  2，6\n4"} {
		a := analyzeSeries(s)
		if a.avg != 3.25 || a.jump != 2 || a.delta != 4 || a.err != "" {
			t.Fatal(a)
		}
	}
	if v := analyzeSeries(strings.Repeat("2,", 1999) + "2"); v.sd != 0 || v.err != "" || len(v.values) != 2000 {
		t.Fatal(v.err)
	}
	for _, bad := range []string{"3", "[null,2]", "NaN,2", "3,+Inf", strings.Repeat("0,", 2001)} {
		if analyzeSeries(bad).err == "" {
			t.Fatal("expected error")
		}
	}
}
func TestHostData(t *testing.T) {
	csv := readCSV([]byte("\ufeffname,金额\n\"a,b\",3.5\n001,2\n"))
	r := &run{grants: map[string]json.RawMessage{"table": csv}}
	src := "let t=input(\"table\")\nprint(t[0].name,t[1].name,t[0].金额+t[1].金额)"
	if o := r.compare(r.parse(src, 0, false)).Output; !reflect.DeepEqual(o, []string{"a,b 001 5.5"}) {
		t.Fatal(o)
	}
	rejected(t, "列名", func() { readCSV([]byte("a,a\n3,4")) })
	rejected(t, "列数", func() { readCSV([]byte("a,b\n3")) })
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		if req.URL.Path == "/redirect" {
			http.Redirect(w, req, "/data", 302)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.Write([]byte("{\"qty\":7}"))
	}))
	defer srv.Close()
	r.grants = grantsFrom("--api", srv.URL+"/data")
	if o := r.compare(r.parse("print(input(\"net.api\").qty)", 0, false)).Output[0]; o != "7" {
		t.Fatal(o)
	}
	rejected(t, "状态", func() { apiValue(srv.URL + "/redirect") })
	rejected(t, "只支持", func() { apiValue("http://example.invalid/") })
}
