package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"math"
	"math/big"
	"sort"
	"strconv"
	"strings"
	"unicode/utf16"
	"unicode/utf8"
)

type Box struct {
	kind   string
	values []any
	keys   []string
	lookup map[any]int
	weight int
}

func units(s string) int {
	n := 0
	for _, r := range s {
		n++
		if r > 65535 {
			n++
		}
	}
	return n
}
func limit(n int) int         { must(n <= 20000, "容器或字符串长度超过 20000"); return n }
func checked(s string) string { limit(units(s)); return s }
func kind(x any) string {
	switch v := x.(type) {
	case nil:
		return "Null"
	case bool:
		return "Bool"
	case int64:
		return "Int"
	case float64:
		return "Float"
	case string:
		return "String"
	case *Box:
		return v.kind
	}
	fail("未知类型")
	return ""
}
func require(x any, k string) any {
	if k != "Any" && kind(x) != k {
		fail("需要 " + k + "，实际为 " + kind(x))
	}
	return x
}
func asInt(x any) int64          { return require(x, "Int").(int64) }
func asBool(x any) bool          { return require(x, "Bool").(bool) }
func asStr(x any) string         { return require(x, "String").(string) }
func asBox(x any, k string) *Box { return require(x, k).(*Box) }
func numeric(x any) float64 {
	switch v := x.(type) {
	case int64:
		return float64(v)
	case float64:
		return v
	}
	fail("需要 Int 或 Float，实际为 " + kind(x))
	return 0
}
func num(n float64, fp bool) any {
	must(!math.IsNaN(n) && !math.IsInf(n, 0), "没有有限数值结果，请检查参数")
	if fp {
		return n
	}
	must(math.Trunc(n) == n && math.Abs(n) <= maxInt, "整数超过安全范围")
	return int64(n)
}
func scalar(x any) {
	switch x.(type) {
	case bool, int64, string, nil:
		return
	}
	fail("集合元素须为 Int、String、Bool 或 Null")
}
func sequence(x any) []any {
	switch v := x.(type) {
	case *Box:
		if v.kind != "Object" {
			return v.values
		}
	case string:
		items := make([]any, 0, utf8.RuneCountInString(v))
		for _, r := range v {
			items = append(items, string(r))
		}
		return items
	}
	fail("需要 Array、Set 或 String")
	return nil
}
func (r *run) box(k string, items []any, keys []string) *Box {
	limit(len(items))
	b := &Box{kind: k, keys: keys, weight: 1, values: items}
	if k == "Set" {
		b.lookup = map[any]int{}
		b.values = nil
		for _, x := range items {
			scalar(x)
			if _, ok := b.lookup[x]; !ok {
				b.lookup[x] = len(b.values)
				b.values = append(b.values, x)
			}
		}
	}
	if k == "Object" {
		b.lookup = map[any]int{}
		for i, key := range keys {
			b.lookup[key] = i
		}
	}
	for _, x := range b.values {
		switch v := x.(type) {
		case *Box:
			b.weight += v.weight
		case string:
			b.weight += 1 + units(v)
		default:
			b.weight++
		}
		must(b.weight <= 100000, "复合值展开规模过大")
	}
	r.tick(min(b.weight, 20000))
	return b
}
func jsFloat(x float64) string {
	if x == 0 {
		return "0"
	}
	if math.Abs(x) >= 1e-6 && math.Abs(x) < 1e21 {
		return strconv.FormatFloat(x, 'f', -1, 64)
	}
	return strings.Replace(strconv.FormatFloat(x, 'e', -1, 64), "e-0", "e-", 1)
}
func quote(s string) string {
	var b bytes.Buffer
	e := json.NewEncoder(&b)
	e.SetEscapeHTML(false)
	e.Encode(s)
	return strings.TrimSuffix(b.String(), "\n")
}
func format(x any) string {
	var out strings.Builder
	var write func(any, int)
	write = func(x any, d int) {
		must(d <= 80, "输出嵌套过深")
		must(out.Len() <= 400000, "输出超过 100000 字符")
		switch v := x.(type) {
		case nil:
			out.WriteString("null")
		case float64:
			out.WriteString(jsFloat(v))
		case string:
			if d > 0 {
				out.WriteString(quote(v))
			} else {
				out.WriteString(v)
			}
		case *Box:
			switch v.kind {
			case "Set":
				out.WriteString("set([")
			case "Array":
				out.WriteString("[")
			default:
				out.WriteString("{")
			}
			for i, y := range v.values {
				if i > 0 {
					out.WriteString(", ")
				}
				if v.kind == "Object" {
					out.WriteString(v.keys[i])
					out.WriteString(": ")
				}
				write(y, d+1)
			}
			switch v.kind {
			case "Set":
				out.WriteString("])")
			case "Array":
				out.WriteString("]")
			default:
				out.WriteString("}")
			}
		default:
			fmt.Fprint(&out, v)
		}
	}
	write(x, 0)
	return out.String()
}
func same(a, b any) bool {
	if (kind(a) == "Int" || kind(a) == "Float") && (kind(b) == "Int" || kind(b) == "Float") {
		return numeric(a) == numeric(b)
	}
	return a == b
}
func less(a, b string) bool {
	x, y := utf16.Encode([]rune(a)), utf16.Encode([]rune(b))
	for i := 0; i < min(len(x), len(y)); i++ {
		if x[i] != y[i] {
			return x[i] < y[i]
		}
	}
	return len(x) < len(y)
}
func (r *run) bin(op string, a, b any) any {
	switch op {
	case "==":
		return same(a, b)
	case "!=":
		return !same(a, b)
	case "in":
		if z, ok := b.(*Box); ok {
			if z.kind == "Set" {
				scalar(a)
				_, found := z.lookup[a]
				return found
			}
			if z.kind == "Object" {
				_, found := z.lookup[asStr(a)]
				return found
			}
		}
		if z, ok := b.(string); ok {
			return strings.Contains(z, asStr(a))
		}
		items := asBox(b, "Array").values
		r.tick(len(items))
		for _, v := range items {
			if same(a, v) {
				return true
			}
		}
		return false
	case "+":
		if kind(a) == "String" && kind(b) == "String" {
			return checked(a.(string) + b.(string))
		}
		if kind(a) == "Array" && kind(b) == "Array" {
			return r.box("Array", append(append([]any{}, a.(*Box).values...), b.(*Box).values...), nil)
		}
	case "<", "<=", ">", ">=":
		var lt, eq bool
		if kind(a) == "String" && kind(b) == "String" {
			lt = less(asStr(a), asStr(b))
			eq = a == b
		} else {
			x, y := numeric(a), numeric(b)
			lt = x < y
			eq = x == y
		}
		switch op {
		case "<":
			return lt
		case ">":
			return !lt && !eq
		case "<=":
			return lt || eq
		default:
			return !lt
		}
	}
	x, y := numeric(a), numeric(b)
	fp := kind(a) == "Float" || kind(b) == "Float"
	if (op == "/" || op == "%") && y == 0 {
		fail("除数不能为零")
	}
	switch op {
	case "+":
		return num(x+y, fp)
	case "-":
		return num(x-y, fp)
	case "*":
		return num(x*y, fp)
	case "/":
		return num(x/y, true)
	default:
		return num(math.Mod(x, y), fp)
	}
}

// Round the exact binary fraction to a decimal, with halfway cases away from zero.
func rounded(x float64, d int) float64 {
	if math.Abs(x) >= 1e21 {
		return x
	}
	f, _ := strconv.ParseFloat(new(big.Rat).SetFloat64(x).FloatString(d), 64)
	return f
}
func (r *run) builtin(k string, args []any) any {
	var a, b any
	if len(args) > 0 {
		a = args[0]
	}
	if len(args) > 1 {
		b = args[1]
	}
	switch k {
	case "print":
		if r.emitRecord != nil {
			r.emitRecord(args)
			return nil
		}
		var out strings.Builder
		for i, v := range args {
			if i != 0 {
				out.WriteByte(' ')
			}
			out.WriteString(format(v))
			must(out.Len() <= 400000, "输出超过 100000 字符")
		}
		r.written += units(out.String()) + 1
		must(r.written <= 100000, "输出超过 100000 字符")
		r.result.Output = append(r.result.Output, out.String())
		return nil
	case "input":
		return r.input(asStr(a))
	case "type":
		return kind(a)
	case "str":
		return checked(format(a))
	case "assert":
		if !asBool(a) {
			if len(args) > 1 {
				fail("断言失败 " + format(b))
			}
			fail("断言失败")
		}
		return nil
	case "len":
		if v, ok := a.(string); ok {
			return int64(utf8.RuneCountInString(v))
		}
		if v, ok := a.(*Box); ok {
			return int64(len(v.values))
		}
		require(a, "Array")
	case "range":
		start, stop, step := int64(0), asInt(a), int64(1)
		if len(args) > 1 {
			start, stop = stop, asInt(b)
		}
		if len(args) > 2 {
			step = asInt(args[2])
		}
		must(step != 0, "range 步长不能为零")
		xs := []any{}
		for x := start; (step > 0 && x < stop) || (step < 0 && x > stop); x += step {
			limit(len(xs) + 1)
			xs = append(xs, x)
		}
		return r.box("Array", xs, nil)
	case "keys":
		keys := asBox(a, "Object").keys
		xs := make([]any, len(keys))
		for i, s := range keys {
			xs[i] = s
		}
		return r.box("Array", xs, nil)
	case "push":
		xs := asBox(a, "Array").values
		return r.box("Array", append(append([]any{}, xs...), b), nil)
	case "set":
		return r.box("Set", sequence(a), nil)
	case "union", "intersect", "difference":
		u, v := asBox(a, "Set"), asBox(b, "Set")
		r.tick(len(u.values))
		xs := []any{}
		for _, x := range u.values {
			_, found := v.lookup[x]
			if k == "union" || found == (k == "intersect") {
				xs = append(xs, x)
			}
		}
		if k == "union" {
			for _, x := range v.values {
				if _, found := u.lookup[x]; !found {
					xs = append(xs, x)
				}
			}
		}
		return r.box("Set", xs, nil)
	case "sort":
		xs := append([]any{}, sequence(a)...)
		text := true
		for _, x := range xs {
			if kind(x) != "String" {
				text = false
				break
			}
		}
		if !text {
			for _, x := range xs {
				numeric(x)
			}
		}
		sort.SliceStable(xs, func(i, j int) bool {
			if text {
				return less(asStr(xs[i]), asStr(xs[j]))
			}
			return numeric(xs[i]) < numeric(xs[j])
		})
		return r.box("Array", xs, nil)
	case "sum", "min", "max", "mean":
		xs := sequence(a)
		r.tick(len(xs))
		must(len(xs) > 0 || k == "sum", "空序列无法计算 "+k)
		fp := k == "mean"
		var winner any
		for i, v := range xs {
			x := numeric(v)
			fp = fp || kind(v) == "Float"
			if i == 0 || k == "min" && x < numeric(winner) || k == "max" && x > numeric(winner) {
				winner = v
			}
		}
		if k == "min" || k == "max" {
			return winner
		}
		total := 0.0
		for _, v := range xs {
			total += numeric(v)
			if !fp {
				num(total, false)
			}
		}
		if k == "mean" {
			total /= float64(len(xs))
		}
		return num(total, fp)
	}
	x := numeric(a)
	switch k {
	case "int":
		return num(math.Trunc(x), false)
	case "float":
		return x
	case "abs":
		return num(math.Abs(x), kind(a) == "Float")
	case "pow":
		return num(math.Pow(x, numeric(b)), true)
	case "sqrt":
		return num(math.Sqrt(x), true)
	case "sin":
		return num(math.Sin(x), true)
	case "cos":
		return num(math.Cos(x), true)
	case "log":
		return num(math.Log(x), true)
	case "round":
		d := int64(0)
		if len(args) == 2 {
			d = asInt(b)
		}
		must(d >= 0 && d <= 12, "小数位须在 0 至 12 之间")
		return rounded(x, int(d))
	}
	fail("未知函数 " + k)
	return nil
}
