package main

import (
	"math"
	"testing"
)

func TestCurve(t *testing.T) {
	for i := -10000; i <= 10000; i++ {
		x := float64(i) / 8
		if y := eval(x); y.k != "Float" || y.n != math.Abs(x)*0.25+1.625 {
			t.Fatalf("x=%g, got %v", x, y)
		}
	}
}
