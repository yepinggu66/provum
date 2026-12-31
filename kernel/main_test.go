package main

import "testing"

func TestAllInputs(t *testing.T) {
	for x := int64(-10000); x <= 10000; x++ {
		if y := PXKernel(x); y != x*x+3*x-7 {
			t.Fatalf("x=%d: got %d", x, y)
		}
	}
}
