package main

import (
	"bytes"
	"io/fs"
	"os"
	"path/filepath"
	"testing"
)

func TestCompiler(t *testing.T) {
	files, _ := fs.Glob(samples, "samples/*.pxb")
	for _, f := range files {
		t.Run(f, func(t *testing.T) {
			ref, _ := samples.ReadFile(f)
			src, err := os.ReadFile(filepath.Join("..", "examples", filepath.Base(f[:len(f)-1])))
			if err != nil {
				t.Fatal(err)
			}
			got := (&run{}).compile(src)
			decode(got)
			if !bytes.Equal(ref, got) {
				for i := 20; i < min(len(got), len(ref)); i++ {
					if ref[i] != got[i] {
						t.Fatalf("%d: %q vs %q", i, ref[i:min(len(ref), i+50)], got[i:min(len(got), i+50)])
					}
				}
				t.Fatal("size mismatch")
			}
		})
	}
}
func TestStaticErrors(t *testing.T) {
	for _, s := range []string{"let x:Int=false", "let q=noSuch", "fn f(){return missing}", "break", "continue", "let a=1;let a=2", "print(3", "fn a(){fn b(){}}", "fn a(x,x){}", "let x={k:1,k:2}", "fn print(){}", "if 1 {}", "fn f()->Int{return true}", "fn inc(x:Int){} inc(false)", "while true {", "let x=3 x=7"} {
		t.Run(s, func(t *testing.T) { rejected(t, "", func() { (&run{}).compile([]byte(s)) }) })
	}
}
