//go:build studio && windows

package main

import _ "embed"

//go:embed boot/window.bin
var winImage []byte

func init() { windowTemplate = winImage }
