// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package plugin

import (
	"bytes"
	"cmp"
	"fmt"
	"math"
	"reflect"
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/dop251/goja"
	"github.com/siyuan-note/siyuan/kernel/plugin/gojaext"
)

const (
	logTextMaxSize     = 64 << 10 // 一条日志的最大字节数
	logStringMaxLength = 10000    // 对象中的字符串与错误消息的最大长度，按 UTF-16 编码单元计算
	logMaxItems        = 100      // 每个对象最多显示的元素或属性数
	logMaxBytes        = 50       // Buffer 与 ArrayBuffer 最多显示的字节数
	logMaxStackFrames  = 10       // 每个错误最多显示的调用位置数
	logPlainDataDepth  = 50       // siyuan.logger 写为 JSON 的数据的最大嵌套层数
)

// formatOptions 是对象的显示方式。
type formatOptions struct {
	depth       int  // 展开的嵌套层数，更深的对象只显示类名
	lineLength  int  // 超出此长度时每个属性单独一行，0 表示始终写在一行中
	stackFrames int  // 每个错误最多显示的调用位置数
	json        bool // 只含数据的对象与数组写为 JSON
}

var (
	consoleFormat = formatOptions{depth: 2, lineLength: 120, stackFrames: logMaxStackFrames}
	loggerFormat  = formatOptions{depth: 4, stackFrames: logMaxStackFrames, json: true}
)

// nativeFunction 是 goja 内置函数的 Go 实现。直接调用它而不通过 goja.AssertFunction：在 Promise 回调中，后者返回前会执行其他已排队
// 的 Promise 回调。
type nativeFunction func(goja.FunctionCall) goja.Value

// valueFormatter 把脚本中的值转换为日志文本，格式与 Node.js 的 util.inspect 相近，但长度有限。只能在事件循环上使用。
//
// 读取属性时不执行 getter 与 Proxy 的处理函数；%s、%d、%j 等格式符按规定会调用 toString、valueOf 与 toJSON，它们抛出的错误不会传给
// 记录日志的脚本。所用的内置函数在创建时取得，插件改写同名全局不影响日志。
type valueFormatter struct {
	rt *goja.Runtime

	ownPropertyDescriptor, functionSource, stringValue, dateText, regExpText nativeFunction
	mapEntries, mapNext, mapSize, setValues, setNext, setSize                nativeFunction
	jsonStringify, parseInt, parseFloat                                      nativeFunction
}

func newValueFormatter(rt *goja.Runtime) *valueFormatter {
	f := &valueFormatter{rt: rt}
	native := func(value goja.Value) nativeFunction {
		return value.Export().(func(goja.FunctionCall) goja.Value)
	}
	builtin := func(path ...string) nativeFunction {
		value := goja.Value(rt.GlobalObject())
		for _, name := range path {
			value = value.ToObject(rt).Get(name)
		}
		return native(value)
	}
	f.ownPropertyDescriptor = builtin("Object", "getOwnPropertyDescriptor")
	f.functionSource = builtin("Function", "prototype", "toString")
	f.stringValue = builtin("String", "prototype", "valueOf")
	f.dateText = builtin("Date", "prototype", "toISOString")
	f.regExpText = builtin("RegExp", "prototype", "toString")
	f.jsonStringify = builtin("JSON", "stringify")
	f.parseInt, f.parseFloat = builtin("parseInt"), builtin("parseFloat")

	// 遍历器的 next 与 size 的 getter 不能按路径取得。
	collection := func(class, iterate string) (entries, next, size nativeFunction) {
		entries = builtin(class, "prototype", iterate)
		empty, err := rt.New(rt.Get(class))
		if err != nil {
			panic(err)
		}
		next = native(entries(goja.FunctionCall{This: empty}).ToObject(rt).Get("next"))
		prototype := rt.Get(class).ToObject(rt).Get("prototype")
		size = native(f.ownPropertyDescriptor(goja.FunctionCall{Arguments: []goja.Value{prototype, rt.ToValue("size")}}).ToObject(rt).Get("get"))
		return
	}
	f.mapEntries, f.mapNext, f.mapSize = collection("Map", "entries")
	f.setValues, f.setNext, f.setSize = collection("Set", "values")
	return f
}

// try 执行可能运行脚本代码的 fn，返回它是否完成。调用深度超限等脚本无法捕获的错误继续向外传递，以结束当前任务。
func (f *valueFormatter) try(fn func()) (ok bool) {
	defer func() {
		if r := recover(); r != nil {
			if err, isErr := r.(error); isErr && gojaext.IsUncatchable(err) {
				panic(r)
			}
			ok = false
		}
	}()
	return f.rt.Try(fn) == nil
}

// formatArguments 按 Node.js 的 util.format 把一次日志调用的全部参数合并为文本，第一个参数是字符串时可以包含格式符。
func (f *valueFormatter) formatArguments(args []goja.Value, options formatOptions) (text string) {
	s := &valueFormatting{valueFormatter: f, formatOptions: options, remaining: logTextMaxSize}
	if !f.try(func() { text = s.arguments(args) }) {
		return "failed to format the log message"
	}
	return limitLogText(text)
}

// formatValue 返回一个值的文本，字符串不加引号。
func (f *valueFormatter) formatValue(value goja.Value, options formatOptions) string {
	return f.formatArguments([]goja.Value{value}, options)
}

// formatStack 返回调用位置列表，每个位置前换行。
func (f *valueFormatter) formatStack(frames []goja.StackFrame) string {
	buffer := bytes.Buffer{}
	f.try(func() { // 源映射有误时，引擎在读取位置时 panic
		for i := range frames[:min(len(frames), logMaxStackFrames)] {
			buffer.WriteString("\n    at ")
			frames[i].Write(&buffer)
		}
	})
	return buffer.String()
}

// limitLogText 限制一条日志的长度，不截断多字节字符。
func limitLogText(text string) string {
	if len(text) <= logTextMaxSize {
		return text
	}
	end := logTextMaxSize
	for end > 0 && !utf8.RuneStart(text[end]) {
		end--
	}
	return text[:end] + "... (truncated)"
}

// limitString 返回最多 limit 个编码单元的 Go 字符串，超出时在末尾说明省略的数量。
func limitString(value goja.String, limit int) string {
	text, omitted := cutString(value, limit)
	return text + omitted
}

// cutString 先截断再转换为 Go 字符串，不为很长的文本分配内存。
func cutString(value goja.String, limit int) (text, omitted string) {
	length := value.Length()
	if length <= limit {
		return value.String(), ""
	}
	if limit > 0 && value.CharAt(limit-1)&0xFC00 == 0xD800 {
		limit-- // 不拆开代理对
	}
	return value.Substring(0, limit).String(), "..." + moreItems(length-limit, "character")
}

func moreItems(count int, unit string) string {
	if count != 1 {
		unit += "s"
	}
	return fmt.Sprintf(" %d more %s", count, unit)
}

// quoteLogString 返回加引号的字符串，选择不需要转义的引号，控制字符写为转义序列。
func quoteLogString(text string) string {
	quote := '\''
	if strings.ContainsRune(text, '\'') {
		if !strings.ContainsRune(text, '"') {
			quote = '"'
		} else if !strings.ContainsRune(text, '`') {
			quote = '`'
		}
	}
	builder := strings.Builder{}
	builder.WriteRune(quote)
	for _, char := range text {
		switch {
		case char == quote || char == '\\':
			builder.WriteByte('\\')
			builder.WriteRune(char)
		case char == '\n':
			builder.WriteString(`\n`)
		case char == '\r':
			builder.WriteString(`\r`)
		case char == '\t':
			builder.WriteString(`\t`)
		case char < 0x20 || char >= 0x7F && char < 0xA0:
			fmt.Fprintf(&builder, `\x%02X`, char)
		default:
			builder.WriteRune(char)
		}
	}
	builder.WriteRune(quote)
	return builder.String()
}

func isIdentifier(key string) bool {
	for i, char := range key {
		if char != '_' && (char < 'a' || char > 'z') && (char < 'A' || char > 'Z') && (i == 0 || char < '0' || char > '9') {
			return false
		}
	}
	return key != ""
}

// arrayIndex 返回属性名对应的数组下标。
func arrayIndex(key string) (index int, ok bool) {
	value, err := strconv.ParseUint(key, 10, 32)
	return int(min(value, math.MaxInt)), err == nil && strconv.FormatUint(value, 10) == key
}

// valueFormatting 是一次转换的状态。
type valueFormatting struct {
	*valueFormatter
	formatOptions

	remaining int                  // 剩余的输出长度，用尽后不再读取更多内容
	path      []*goja.Object       // 正在转换的各层对象，用于发现循环引用
	circular  map[*goja.Object]int // 被循环引用的对象 -> 编号
}

func (s *valueFormatting) arguments(args []goja.Value) string {
	if len(args) == 0 {
		return ""
	}
	builder := strings.Builder{}
	write := func(text string) {
		builder.WriteString(text)
		s.remaining = logTextMaxSize - builder.Len()
	}

	next := 0
	if format, ok := args[0].(goja.String); ok {
		next = 1
		text := limitString(format, logTextMaxSize)
		for len(args) > 1 {
			literal, rest, found := strings.Cut(text, "%")
			if !found || rest == "" {
				break
			}
			write(literal)
			verb := rest[:1]
			switch {
			case verb == "%":
				write("%")
			case next < len(args) && strings.Contains("sdifjoOc", verb):
				write(s.verb(verb[0], args[next]))
				next++
			default:
				write("%" + verb)
			}
			text = rest[1:]
		}
		write(text)
	}
	for i := next; i < len(args); i++ {
		if i > 0 {
			write(" ")
		}
		if s.remaining <= 0 {
			write("...")
			break
		}
		if text, ok := args[i].(goja.String); ok {
			write(limitString(text, s.remaining))
		} else {
			write(s.argument(args[i]))
		}
	}
	return builder.String()
}

// argument 返回不是字符串的参数的文本。
func (s *valueFormatting) argument(value goja.Value) (text string) {
	if object, ok := value.(*goja.Object); ok && s.json {
		if budget := s.remaining; s.isPlainData(object, 0, &budget) {
			if data, err := object.MarshalJSON(); err == nil {
				return string(data)
			}
		}
	}
	if !s.try(func() { text = s.value(value, 0) }) {
		s.path = nil
		text = "[failed to format the value]" // 不影响其他参数
	}
	return text
}

// verb 返回格式符对应的文本。
func (s *valueFormatting) verb(verb byte, value goja.Value) (text string) {
	number := func(convert func() goja.Value) string {
		result := goja.NaN()
		if goja.IsBigInt(value) {
			result = value
		} else if _, isSymbol := value.(*goja.Symbol); !isSymbol {
			s.try(func() { result = convert() })
		}
		return s.primitive(result)
	}
	call := func(fn nativeFunction) goja.Value { return fn(goja.FunctionCall{Arguments: []goja.Value{value}}) }

	switch verb {
	case 'c': // 样式只对浏览器控制台有意义
		return ""
	case 's':
		return s.text(value)
	case 'd':
		return number(value.ToNumber)
	case 'i':
		return number(func() goja.Value { return call(s.parseInt) })
	case 'f':
		return number(func() goja.Value { return call(s.parseFloat) })
	case 'j':
		text = "undefined"
		ex := s.rt.Try(func() {
			if data, ok := call(s.jsonStringify).(goja.String); ok {
				text = limitString(data, s.remaining)
			}
		})
		if ex == nil {
			return text
		}
		if reason, ok := ex.Value().(*goja.Object); ok && strings.Contains(s.inherited(reason, "message"), "circular") {
			return "[Circular]"
		}
	}
	options := s.formatOptions
	defer func() { s.formatOptions = options }()
	s.json = false
	if verb == 'o' {
		s.depth = 4
	}
	return s.value(value, 0)
}

// text 返回 %s 的文本：自定义了 toString 的对象使用它的结果，其他对象只显示第一层。
func (s *valueFormatting) text(value goja.Value) (text string) {
	object, ok := value.(*goja.Object)
	if !ok {
		if str, isString := value.(goja.String); isString {
			return limitString(str, s.remaining)
		}
		return s.primitive(value)
	}
	if method, _ := s.customToString(object); method != nil && s.try(func() { text = limitString(object.ToString().(goja.String), s.remaining) }) {
		return text
	}
	options := s.formatOptions
	defer func() { s.formatOptions = options }()
	s.depth = 0
	return s.value(value, 0)
}

// customToString 返回对象与内置类型不同的 toString，own 表示它是对象的自有属性。
func (s *valueFormatting) customToString(object *goja.Object) (method goja.Value, own bool) {
	for holder := object; holder != nil && !isProxy(holder); holder = holder.Prototype() {
		property, found := s.own(holder, "toString")
		if !found {
			continue
		}
		own = holder == object
		constructor, _ := s.own(holder, "constructor")
		switch s.functionName(constructor.value) {
		case "Object", "Array", "TypedArray", "Error", "Date", "RegExp", "Number", "String", "Boolean", "Symbol", "BigInt":
			if !own {
				return nil, false
			}
		}
		return property.value, own
	}
	return
}

// isPlainData 判断值是否只由 JSON 能够完整表示的数据构成，budget 是允许的大致长度。
func (s *valueFormatting) isPlainData(value goja.Value, depth int, budget *int) bool {
	if *budget -= 2; *budget < 0 || depth > logPlainDataDepth {
		return false
	}
	object, ok := value.(*goja.Object)
	if !ok {
		if text, isString := value.(goja.String); isString {
			*budget -= text.Length()
			return *budget >= 0
		}
		return !goja.IsUndefined(value) && !goja.IsNaN(value) && !goja.IsInfinity(value) &&
			(goja.IsNull(value) || goja.IsNumber(value) || value.ExportType().Kind() == reflect.Bool)
	}
	if isProxy(object) {
		return false
	}
	isArray := object.ClassName() == "Array"
	if isArray && s.arrayLength(object) > *budget || !isArray && (object.ClassName() != "Object" || object.ExportType().Kind() != reflect.Map) {
		return false
	}
	if name := s.constructorName(object); name != "" && name != object.ClassName() || s.inherited(object, goja.SymToStringTag) != "" || len(object.Symbols()) > 0 {
		return false
	}
	keys := object.Keys()
	if isArray && len(keys) != s.arrayLength(object) {
		return false
	}
	for _, key := range keys {
		property, found := s.own(object, key)
		if !found || property.accessor != "" || !s.isPlainData(property.value, depth+1, budget) {
			return false
		}
		*budget -= len(key)
	}
	return *budget >= 0
}

// ownProperty 是自有属性的描述，accessor 不为空时属性由 getter 或 setter 定义。
type ownProperty struct {
	value    goja.Value
	accessor string
}

// own 读取自有属性而不执行 getter，key 为属性名、数组下标或 Symbol。
func (f *valueFormatter) own(object *goja.Object, key any) (property ownProperty, found bool) {
	arguments := []goja.Value{object, f.rt.ToValue(key)}
	descriptor, found := f.ownPropertyDescriptor(goja.FunctionCall{Arguments: arguments}).(*goja.Object)
	if !found {
		return
	}
	if property.value = descriptor.Get("value"); property.value != nil {
		return
	}
	hasGetter, hasSetter := false, false
	if getter := descriptor.Get("get"); getter != nil {
		hasGetter = !goja.IsUndefined(getter)
	}
	if setter := descriptor.Get("set"); setter != nil {
		hasSetter = !goja.IsUndefined(setter)
	}
	switch {
	case hasGetter && hasSetter:
		property.accessor = "[Getter/Setter]"
	case hasSetter:
		property.accessor = "[Setter]"
	default:
		property.accessor = "[Getter]"
	}
	return
}

// inherited 在原型链上查找值为字符串的数据属性。
func (s *valueFormatting) inherited(object *goja.Object, key any) string {
	for ; object != nil && !isProxy(object); object = object.Prototype() {
		if property, found := s.own(object, key); found {
			if text, ok := property.value.(goja.String); ok {
				return limitString(text, logStringMaxLength)
			}
			return ""
		}
	}
	return ""
}

func isProxy(object *goja.Object) bool {
	return object.ExportType() == reflect.TypeFor[goja.Proxy]()
}

// functionName 返回函数的名称，value 不是函数时返回空字符串。
func (s *valueFormatting) functionName(value goja.Value) string {
	object, ok := value.(*goja.Object)
	if !ok || isProxy(object) {
		return ""
	}
	if _, ok = goja.AssertFunction(object); !ok {
		return ""
	}
	property, _ := s.own(object, "name")
	text, _ := property.value.(goja.String)
	if text == nil {
		return ""
	}
	name := limitString(text, 100)
	if strings.Contains(name, "/") || strings.HasPrefix(name, "reflect.") {
		return "(native)" // Go 函数的名称是它的包路径，全局函数除外，见 nameGlobalFunctions
	}
	return name
}

// constructorName 返回对象的类名，原型链上没有构造函数时返回空字符串。
func (s *valueFormatting) constructorName(object *goja.Object) string {
	for object = object.Prototype(); object != nil && !isProxy(object); object = object.Prototype() {
		if constructor, found := s.own(object, "constructor"); found {
			if name := s.functionName(constructor.value); name != "" {
				return name
			}
		}
	}
	return ""
}

func (s *valueFormatting) arrayLength(object *goja.Object) int {
	length, _ := s.own(object, "length")
	if length.value == nil {
		return 0
	}
	return int(min(length.value.ToInteger(), math.MaxInt))
}

// primitive 返回原始值的文本，字符串加引号。
func (s *valueFormatting) primitive(value goja.Value) string {
	if value == nil {
		return "undefined"
	}
	switch v := value.(type) {
	case goja.String:
		text, omitted := cutString(v, min(logStringMaxLength, max(s.remaining, 0)))
		return quoteLogString(text) + omitted
	case *goja.Symbol:
		return "Symbol(" + v.String() + ")"
	}
	if goja.IsBigInt(value) {
		return value.String() + "n"
	}
	if goja.IsNumber(value) && value.ToFloat() == 0 && math.Signbit(value.ToFloat()) {
		return "-0"
	}
	return value.String()
}

// value 返回一个值的文本，depth 是它所在的嵌套层数。
func (s *valueFormatting) value(value goja.Value, depth int) string {
	object, ok := value.(*goja.Object)
	if !ok {
		text := s.primitive(value)
		s.remaining -= len(text)
		return text
	}
	s.remaining -= 2
	if isProxy(object) {
		target := object.Export().(goja.Proxy).Target()
		if target == nil {
			return "<Revoked Proxy>"
		}
		if depth > s.depth {
			return "[Proxy]"
		}
		return "Proxy(" + s.value(target, depth+1) + ")"
	}
	if slices.Contains(s.path, object) {
		if s.circular == nil {
			s.circular = map[*goja.Object]int{}
		}
		if s.circular[object] == 0 {
			s.circular[object] = len(s.circular) + 1
		}
		return fmt.Sprintf("[Circular *%d]", s.circular[object])
	}
	s.path = append(s.path, object)
	text := s.object(object, depth)
	s.path = s.path[:len(s.path)-1]
	if index := s.circular[object]; index != 0 {
		text = fmt.Sprintf("<ref *%d> %s", index, text)
	}
	return text
}

// label 返回对象的类名，size 是元素个数，不适用时为负数。
func (s *valueFormatting) label(object *goja.Object, name, fallback string, size int) string {
	suffix := ""
	if size >= 0 {
		suffix = fmt.Sprintf("(%d)", size)
	}
	label := name + suffix
	if name == "" {
		label = "[" + fallback + suffix + ": null prototype]"
	}
	if tag := s.inherited(object, goja.SymToStringTag); tag != "" && tag != name {
		label += " [" + tag + "]"
	}
	return label
}

func (s *valueFormatting) object(object *goja.Object, depth int) string {
	name := s.constructorName(object)
	if _, callable := goja.AssertFunction(object); callable {
		if s.tooDeep(object, depth) {
			return "[" + cmp.Or(name, "Function: null prototype") + "]" // 与 Node.js 相同，不显示函数的名称
		}
		label := s.function(object, name)
		if properties := s.properties(object, depth, nil); len(properties) > 0 {
			return s.group(label, "{", "}", properties, false)
		}
		return label
	}

	class := object.ClassName()
	exportType := object.ExportType()
	switch {
	case class == "Array":
		return s.array(object, name, depth)
	case class == "Error":
		return s.error(object, name, depth)
	case class == "Date":
		if object.Export() == nil {
			return "Invalid Date"
		}
		return s.dateText(goja.FunctionCall{This: object}).String()
	case class == "RegExp":
		text := name
		s.try(func() { text = s.regExpText(goja.FunctionCall{This: object}).String() })
		return text
	case class == "String":
		return "[String: " + s.primitive(s.stringValue(goja.FunctionCall{This: object})) + "]"
	case class == "Number" || class == "Boolean":
		return "[" + class + ": " + s.primitive(s.rt.ToValue(object.Export())) + "]"
	case exportType == reflect.TypeFor[*goja.Promise]():
		return s.promise(object, name, depth)
	case exportType == reflect.TypeFor[goja.ArrayBuffer]():
		data := object.Export().(goja.ArrayBuffer).Bytes()
		return fmt.Sprintf("%s { [Uint8Contents]: <%s>, byteLength: %d }", s.label(object, name, "ArrayBuffer", -1), hexBytes(data), len(data))
	case exportType == reflect.TypeFor[[][2]any]():
		return s.collection(object, name, "Map", depth)
	case exportType == reflect.TypeFor[[]any]():
		return s.collection(object, name, "Set", depth)
	case exportType.Kind() == reflect.Slice:
		return s.typedArray(object, name)
	}

	label := s.label(object, name, "Object", -1)
	if method, own := s.customToString(object); method != nil && !own && s.isNative(method) { // URL 等由 Go 实现的类没有可读取的属性
		s.try(func() { label += " { " + s.primitive(object.ToString()) + " }" })
		return label
	}
	if s.tooDeep(object, depth) {
		return "[" + label + "]"
	}
	if label == "Object" {
		label = ""
	}
	return s.group(label, "{", "}", s.properties(object, depth, nil), false)
}

// tooDeep 判断对象是否超出了展开的层数而且有属性，这样的对象只显示类名。
func (s *valueFormatting) tooDeep(object *goja.Object, depth int) bool {
	return depth > s.depth && (len(object.Keys()) > 0 || len(object.Symbols()) > 0)
}

// isNative 判断函数是否由 Go 实现，调用它不会执行脚本。
func (s *valueFormatting) isNative(function goja.Value) bool {
	object, ok := function.(*goja.Object)
	if _, callable := goja.AssertFunction(function); !ok || !callable || isProxy(object) {
		return false
	}
	return strings.HasSuffix(s.functionSource(goja.FunctionCall{This: object}).String(), "{ [native code] }")
}

// function 返回函数的名称与种类，name 是它的构造函数的名称，例如 AsyncFunction。
func (s *valueFormatting) function(object *goja.Object, name string) string {
	functionName := s.functionName(object)
	source := s.functionSource(goja.FunctionCall{This: object}).String()
	if rest, ok := strings.CutPrefix(source, "class"); ok && rest != "" && strings.ContainsAny(rest[:1], " \t\r\n{") {
		if functionName == "" {
			functionName = "(anonymous)"
		}
		if parent := s.functionName(object.Prototype()); parent != "" {
			functionName += " extends " + parent
		}
		return "[class " + functionName + "]"
	}
	if name == "" {
		name = "Function"
	}
	if functionName == "" || functionName == "(native)" {
		return "[" + name + " " + cmp.Or(functionName, "(anonymous)") + "]"
	}
	return "[" + name + ": " + functionName + "]"
}

func (s *valueFormatting) promise(object *goja.Object, name string, depth int) string {
	promise := object.Export().(*goja.Promise)
	label := s.label(object, name, "Promise", -1)
	if promise.State() == goja.PromiseStatePending {
		return label + " { <pending> }"
	}
	if depth > s.depth {
		return "[" + label + "]"
	}
	text := s.value(promise.Result(), depth+1)
	if promise.State() == goja.PromiseStateRejected {
		text = "<rejected> " + text
	}
	return s.group(label, "{", "}", []string{text}, false)
}

func hexBytes(data []byte) string {
	text := fmt.Sprintf("% x", data[:min(len(data), logMaxBytes)])
	if len(data) > logMaxBytes {
		text += " ..." + moreItems(len(data)-logMaxBytes, "byte")
	}
	return text
}

func (s *valueFormatting) typedArray(object *goja.Object, name string) string {
	elements := reflect.ValueOf(object.Export())
	if data, ok := elements.Interface().([]byte); ok && name == "Buffer" {
		return strings.TrimSpace("<Buffer "+hexBytes(data)) + ">"
	}
	var entries []string
	for i := range elements.Len() {
		if s.limited(&entries, i, elements.Len(), "item") {
			break
		}
		entries = append(entries, s.value(object.Get(strconv.Itoa(i)), 0))
	}
	return s.group(s.label(object, name, "TypedArray", elements.Len()), "[", "]", entries, true)
}

// limited 在达到显示数量或长度上限时添加剩余数量并返回 true。
func (s *valueFormatting) limited(entries *[]string, index, total int, unit string) bool {
	if len(*entries) < logMaxItems && s.remaining > 0 {
		return false
	}
	*entries = append(*entries, "..."+moreItems(total-index, unit))
	return true
}

func (s *valueFormatting) collection(object *goja.Object, name, class string, depth int) string {
	isMap := class == "Map"
	iterate, next, count := s.setValues, s.setNext, s.setSize
	if isMap {
		iterate, next, count = s.mapEntries, s.mapNext, s.mapSize
	}
	size := int(count(goja.FunctionCall{This: object}).ToInteger())
	if depth > s.depth && size > 0 {
		return "[" + s.label(object, name, class, -1) + "]"
	}
	var entries []string
	iterator := iterate(goja.FunctionCall{This: object})
	for i := range size {
		if s.limited(&entries, i, size, "item") {
			break
		}
		item, _ := next(goja.FunctionCall{This: iterator}).ToObject(s.rt).Get("value").(goja.Value)
		if !isMap {
			entries = append(entries, s.value(item, depth+1))
			continue
		}
		pair := item.ToObject(s.rt)
		entries = append(entries, s.value(pair.Get("0"), depth+1)+" => "+s.value(pair.Get("1"), depth+1))
	}
	return s.group(s.label(object, name, class, size), "{", "}", entries, false)
}

func (s *valueFormatting) array(object *goja.Object, name string, depth int) string {
	length := s.arrayLength(object)
	label := s.label(object, name, "Array", length)
	if depth > s.depth && length > 0 {
		return "[" + s.label(object, name, "Array", -1) + "]"
	}
	if name == "Array" {
		label = ""
	}

	var entries []string
	var indexes []int // 已有元素的下标，只在数组有空位时需要
	for i := 0; i < length; {
		if s.limited(&entries, i, length, "item") {
			break
		}
		element, found := s.own(object, i)
		if found {
			entries = append(entries, s.property(element, depth))
			i++
			continue
		}
		if indexes == nil {
			indexes = []int{length}
			for _, key := range object.Keys() {
				if index, ok := arrayIndex(key); ok {
					indexes = append(indexes, index)
				}
			}
			slices.Sort(indexes)
		}
		position, _ := slices.BinarySearch(indexes, i)
		end := indexes[position]
		unit := "items"
		if end-i == 1 {
			unit = "item"
		}
		entries = append(entries, fmt.Sprintf("<%d empty %s>", end-i, unit))
		s.remaining -= 2
		i = end
	}
	if length <= logMaxItems*10 { // 正则匹配结果等数组还有其他属性；很长的数组不为此列出全部下标
		entries = append(entries, s.properties(object, depth, func(key string, _ goja.Value) bool {
			_, isIndex := arrayIndex(key)
			return isIndex
		})...)
	}
	return s.group(label, "[", "]", entries, true)
}

func (s *valueFormatting) error(object *goja.Object, name string, depth int) string {
	// 引擎在首次读取 stack 时才生成它，期间可能执行自定义的 name 与 message 的 getter。
	stack := ""
	readable := s.try(func() {
		if property, found := s.own(object, "stack"); found {
			if text, ok := property.value.(goja.String); ok {
				stack = strings.TrimSpace(text.String())
			}
		}
	})
	head, frames := stack, ""
	if i := strings.Index(stack, "\n\tat "); i >= 0 {
		head, frames = stack[:i], stack[i+1:]
	}
	head = limitString(s.rt.ToValue(head).(goja.String), logStringMaxLength)
	if stack == "" {
		head = cmp.Or(s.inherited(object, "name"), name, "Error")
		if message := s.inherited(object, "message"); message != "" {
			head += ": " + message
		}
		head = "[" + head + "]"
	}

	text := head
	if frames != "" {
		for i, frame := range strings.Split(frames, "\n") {
			if i == s.stackFrames {
				text += "\n    ..."
				break
			}
			text += "\n    " + strings.TrimSpace(frame)
		}
	}
	s.remaining -= len(text)
	if !readable {
		return text // 列出属性会再次生成 stack
	}

	included := func(key string, value goja.Value) bool {
		switch key {
		case "name", "message", "stack": // 已经包含在 stack 中
			property, ok := value.(goja.String)
			return ok && strings.Contains(stack, property.String())
		case "value": // GoError 引用的 Go 错误，文本与 message 相同
			return value != nil && value.ExportType() != nil && value.ExportType().Implements(reflect.TypeFor[error]())
		}
		return false
	}
	if depth > s.depth {
		return text
	}
	details := s.properties(object, depth, included)
	keys := object.Keys()
	for _, key := range []string{"cause", "errors"} { // 通常不可枚举
		if property, found := s.own(object, key); found && !slices.Contains(keys, key) {
			details = append(details, "["+key+"]: "+s.property(property, depth))
		}
	}
	if len(details) == 0 {
		return text
	}
	return s.group(text, "{", "}", details, false)
}

// properties 返回自有的可枚举属性，skip 返回 true 的属性不显示。
func (s *valueFormatting) properties(object *goja.Object, depth int, skip func(key string, value goja.Value) bool) (entries []string) {
	keys := object.Keys()
	for i, key := range keys {
		property, found := s.own(object, key)
		if !found || skip != nil && skip(key, property.value) {
			continue
		}
		if s.limited(&entries, i, len(keys), "item") {
			return
		}
		if !isIdentifier(key) {
			key = quoteLogString(key)
		}
		s.remaining -= len(key)
		entries = append(entries, key+": "+s.property(property, depth))
	}
	for _, symbol := range object.Symbols() {
		if property, found := s.own(object, symbol); found && s.remaining > 0 {
			entries = append(entries, s.primitive(symbol)+": "+s.property(property, depth))
		}
	}
	return
}

func (s *valueFormatting) property(property ownProperty, depth int) string {
	if property.accessor != "" {
		s.remaining -= len(property.accessor)
		return property.accessor
	}
	return s.value(property.value, depth+1)
}

// group 把各项合并到括号中：放得下时写在一行，否则每项一行；compact 为 true 时较短的项在一行中写多个。
func (s *valueFormatting) group(label, open, end string, entries []string, compact bool) string {
	if label != "" {
		label += " "
	}
	if len(entries) == 0 {
		return label + open + end
	}

	length, longest, multiline := len(label)+4, 0, strings.Contains(label, "\n")
	for _, entry := range entries {
		length += len(entry) + 2
		if !strings.HasPrefix(entry, "...") {
			longest = max(longest, len(entry))
		}
		multiline = multiline || strings.Contains(entry, "\n")
	}
	if s.lineLength == 0 || !multiline && length <= s.lineLength {
		return label + open + " " + strings.Join(entries, ", ") + " " + end
	}

	builder := strings.Builder{}
	builder.WriteString(label + open)
	column := 0
	for i, entry := range entries {
		if i > 0 {
			builder.WriteByte(',')
		}
		if column == 0 || !compact || longest > 16 || column+len(entry) > s.lineLength/2 {
			builder.WriteString("\n  ")
			column = 0
		} else {
			builder.WriteByte(' ')
		}
		builder.WriteString(strings.ReplaceAll(entry, "\n", "\n  "))
		column += len(entry) + 2
	}
	builder.WriteString("\n" + end)
	return builder.String()
}
