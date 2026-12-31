package main

import (
	"fmt"
	"os"
	"strconv"
)

func PXKernel(x int64) (ret int64)
func main() {
	x := int64(10)
	if len(os.Args) > 2 {
		fmt.Fprintln(os.Stderr, "usage: kernel [integer]")
		os.Exit(2)
	}
	if len(os.Args) == 2 {
		n, e := strconv.ParseInt(os.Args[1], 10, 64)
		if e != nil || n < -10000 || n > 10000 {
			fmt.Fprintln(os.Stderr, "range: -10000..10000")
			os.Exit(2)
		}
		x = n
	}
	fmt.Println(PXKernel(x))
}
