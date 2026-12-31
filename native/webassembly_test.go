package main

import (
	"bytes"
	"os"
	"testing"
)

func TestWasmEmitter(t *testing.T) {
	src, err := os.ReadFile("boot/wasm.px")
	if err != nil {
		t.Fatal(err)
	}
	px, _ := compilePX(decode(bootSeed), src)
	if !bytes.Equal(px, wasmEmitter) || !bytes.Equal((&run{}).compile(src), wasmEmitter) {
		t.Fatal("rebuild boot/wasm.pxb")
	}
	for _, name := range []string{"../scalar/curve", "../lab/deviation"} {
		source, err := os.ReadFile(name + ".px")
		if err != nil {
			t.Fatal(err)
		}
		fixture, err := os.ReadFile(name + ".wasm")
		if err != nil {
			t.Fatal(err)
		}
		if !bytes.Equal((&run{}).wasmModule(source), fixture) {
			t.Fatal(name)
		}
	}
}
