//go:build packed && !desktop

package main

import (
	_ "embed"
	"fmt"
	"os"
	"runtime/debug"
)

//go:embed packed.pxb
var executableProgram []byte

func init() { application = packedMain }
func packedMain() (status int) {
	debug.SetMemoryLimit(128 << 20)
	r := &run{}
	defer func() {
		if x := recover(); x != nil {
			msg, ok := x.(fault)
			if !ok {
				msg = "执行异常"
			}
			fmt.Fprintf(os.Stderr, "PX %d:%d %s\n", r.line, r.col, msg)
			status = 1
		}
	}()
	if len(os.Args) == 3 && os.Args[1] == "--input" {
		r.grants = parseInput(readFile(os.Args[2], 262144))
	} else if len(os.Args) != 1 {
		fmt.Fprintln(os.Stderr, "usage: application [--input data.json]")
		return 2
	}
	for _, s := range r.execute(decode(executableProgram)).Output {
		fmt.Println(s)
	}
	return 0
}
