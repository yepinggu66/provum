package main

import (
	_ "embed"
	"encoding/json"
	"math"
	"strconv"
	"strings"
	"unicode"
)

//go:embed signal.px
var signalSource []byte

const sampleSeries = "48, 49, 51, 50, 53, 55, 54, 56, 55, 52, 51, 49, 48, 51, 53, 54, 55, 65, 64, 62, 60, 59, 57, 58, 54, 53, 51, 52, 55, 56, 54, 53, 52, 51, 50, 48"

type seriesResult struct {
	values                    []float64
	avg, sd, low, high, delta float64
	jump                      int
	err                       string
}

func parseSeries(s string) []float64 {
	s = strings.TrimSpace(strings.TrimPrefix(s, "\ufeff"))
	fields := strings.FieldsFunc(s, func(c rune) bool { return unicode.IsSpace(c) || strings.ContainsRune("，,;；", c) })
	if strings.HasPrefix(s, "[") {
		var values []json.RawMessage
		strict([]byte(s), &values)
		fields = nil
		for _, v := range values {
			fields = append(fields, string(v))
		}
	}
	must(len(fields) >= 2 && len(fields) <= 2000, "请输入 2 至 2000 个数字")
	xs := make([]float64, len(fields))
	for i, f := range fields {
		x, e := strconv.ParseFloat(f, 64)
		must(e == nil && !math.IsNaN(x) && math.Abs(x) <= 1e12, "第 "+strconv.Itoa(i+1)+" 项无效，数值范围为正负一万亿")
		xs[i] = x
	}
	return xs
}
func analyzeSeries(s string) (res seriesResult) {
	defer func() {
		if x := recover(); x != nil {
			res = seriesResult{err: "计算失败，请检查数据"}
			if f, ok := x.(fault); ok {
				res.err = string(f)
			}
		}
	}()
	xs := parseSeries(s)
	data, e := json.Marshal(xs)
	must(e == nil, "数据格式无效")
	r := &run{grants: map[string]json.RawMessage{"series": data}}
	v := r.compare(r.parse(source(signalSource), 0, false)).Output
	scalar := func(i int) float64 {
		x, e := strconv.ParseFloat(v[i], 64)
		must(e == nil, "统计结果无效")
		return x
	}
	return seriesResult{xs, scalar(1), scalar(2), scalar(3), scalar(4), scalar(6), int(scalar(5)), ""}
}
