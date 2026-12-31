# Project X 1.6 · WebAssembly 编译目标

## 从示例开始

用支持 WebAssembly 的桌面浏览器打开 ProjectX-Studio-1.6.html。选择「Wasm · 偏差检测」，编辑输入框中的一排读数，点击「验证 Wasm」。按钮会编译当前编辑区的代码，分别执行 WebAssembly 与 PXVM，对照每个返回值。两者一致代表本次输入得到相同输出，仍应使用已知答案检验业务规则。

示例以 100 为标称值，用 abs(x-100)/100 > 0.05 判定是否超过范围。94.9 和 105.1 会被标记，95、100 与 105 都在范围内。这里使用演示数据，不连接设备。

- 「导出 .wasm」只输出模块，适合在其他应用里调用。
- 「导出离线应用」保存一个内含模块和输入表格的 HTML。可直接在浏览器打开。原样的偏差示例使用五个预设输入，其他程序默认输入 0。模板不写入用户的测试数值、授权对象或原始 PX 文本。程序常量与计算逻辑仍存在于模块中，不能据此保护商业秘密。
- 「运行」会执行普通 PX 顶层代码。只声明函数的模块请用「验证 Wasm」调用入口。
- 「编译 .pxb」保留旧的 PXVM 目标。无法用 Wasm 表达的程序可以继续使用此路线。

## 自己试写

    fn kernel(x: Int) -> Int {
        let n = 0
        while x > 0 {
            n = n + x
            x = x - 1
        }
        return n
    }

分别输入 0、3、10，预期得到 0、6、55。输入 0.5 应拒绝，因为入口参数是 Int。

在 Windows 工具包下执行以下命令。生成时只需要 pxvm.exe，输出路径必须是新文件。

    .\pxvm.exe wasm scalar\curve.px curve-new.wasm
    Get-FileHash .\curve-new.wasm, .\scalar\curve.wasm
    .\pxvm.exe wasm lab\deviation.px demo-new.wasm

源码包也可直接使用 Node.js，无须 Go，不安装 npm 依赖。以下命令在源码根目录执行。

    node px.js wasm scalar/curve.px new.wasm
    node -e "const b=require('fs').readFileSync('new.wasm');const m=new WebAssembly.Module(b);console.log(WebAssembly.Module.imports(m),new WebAssembly.Instance(m).exports.kernel(-10))"

预期显示空导入列表与 4.125。浏览器或 Node 的 WebAssembly 引擎负责执行。模块自身没有 PXVM、Go 运行时、外部导入、线性内存或文件与网络接口。模块不能当作 Windows EXE 双击执行。

## 编译器分工

native/boot/wasm.px 实现标量类型检查、名称与局部槽位绑定、结构化控制流、指令选择、长度编码、节布局、数值保护和调用预算。由 Project X 自举前端编译生成 native/boot/wasm.pxb，随 Windows 编译器嵌入。

native/webassembly.go 与 pxwasm.js 分别负责 Windows 和浏览器或 Node 宿主适配。它们使用各自的语法解析与静态检查，将保留结构的语法树转换为前缀序列。二进制浮点字面量由宿主转换为 8 个小端字节。两端执行同一份 Project X 后端。Wasm 路径直接保留 if 和 while 的结构，不使用 opt 的 PXB1 常量折叠。原有解释器、PXIR1、Go 源码生成和独立 EXE 的构建路径仍在。

## 支持范围与限制

| 项目 | V1.6 约定 |
|---|---|
| 输入文件 | 仅函数定义，必须有名为 kernel 的单参数数值入口，形参和返回类型需显式声明 |
| 标量 | Int、Float、Bool，变量允许类型推断，暂不支持 Any |
| 语句 | let、赋值、if、else、while、break、continue、return、函数调用和递归 |
| 运算 | 加减乘除、整数取余、比较、布尔短路和取反，内置 abs、sqrt、int、float |
| 返回 | 要求每个函数有明确的返回路径，保守地将循环视为可能不执行 |
| 模块接口 | 只导出 kernel，Int 和 Float 使用 f64，Bool 返回 i32 的 0 或 1 |
| 数值检查 | Int 范围为正负 9,007,199,254,740,991，拒绝小数作为 Int 输入、非有限数、溢出与除零 |
| 调用限制 | 每次调用入口重置 100,000 个计数单位，每次进入函数、检查 while 条件各耗一个，调用深度最多 100 层 |
| 编译限制 | 沿用 PXVM 容器、输入节点、运算步数等预算，适用于小型计算模块。长函数及深度嵌套代码可能提前触发限制 |
| 未覆盖 | 多文件链接、字符串、数组、对象、集合、for、discover、输入授权、打印和完整标准库 |

数值异常或执行预算耗尽会触发 WebAssembly 陷阱。再次调用 kernel 会重新初始化计数器。宿主输入、模块装载与结果验证仍需要应用负责。以上限制适用于本生成器的输出，不能用来认证第三方文件。

## 重建与验收

在没有预编译 EXE 的 Windows x64 源码目录运行 build-windows.ps1，再运行 node verify.js。单独运行 node test16.js 可复核双宿主编译结果、数值与错误处理。安装 Chrome 和 Python Playwright 后可另运行 python verify_ui.py 检查编辑器、下载和离线应用。

若修改 wasm.px，先用 pxvm.exe pxc 将其编译到新的 .pxb 并审查差异。更新 native/boot/wasm.pxb 后重建工具。用新工具生成两份示例 .wasm，再运行 node build.js 更新离线页面。测试会比较保存的后端和示例，避免使用旧产物。

