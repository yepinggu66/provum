//go:build !windows

package main

import "errors"

func attachJob(pid int) (func(), error) { return nil, errors.New("Windows Job Object unavailable") }
