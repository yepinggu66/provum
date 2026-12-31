# Project X 1.6 · 从源码到执行结果

本版增加独立的 Wasm 编译目标，接口、演示与使用限制见 WASM.md。以下保留原有自举和 Go 数值路径。

## 三分钟复核

在 Windows x64 工具包内双击 Start-Bootstrap.cmd。脚本创建新目录，检查编译器能否连续编译自己，再运行集合与预算示例、比较多模块工程、调用独立浮点程序。最后一行应以 PASS 开头。脚本不会覆盖已有编译输出。

也可以在工具包目录打开 PowerShell，分步执行。所有新建的文件和目录都应使用未占用的名称。

    .\pxvm.exe bootstrap proof-new
    Get-FileHash .\proof-new\*.pxb -Algorithm SHA256
    .\pxvm.exe pxc native\boot\compiler.px compiler-new.pxb
    .\pxvm.exe pxproject project\project.json workshop-new.pxb
    Get-FileHash .\workshop*.pxb

## 编译器能自行完成哪些工作

native/boot/compiler.px 用 Project X 实现词法分析、语法解析、函数签名收集、作用域与部分静态类型检查、模块别名和导出检查、指令选择与跳转回填。native/boot/resolve.px 按精确版本排序依赖，拒绝循环与未引用的模块。pxc 编译单文件，pxproject 处理模块工程。compile 和 project 保留 Go 参考实现。

V1.4 的 pxc 编译新前端得到种子。种子编译相同源码产生第一代，第一代再编译同一源码产生第二代。bootstrap/proof 内三份 PXB1 均为 60,032 字节，工具逐字节比较。两次编译各用 5,120,227 步。SHA-256 为

    f3874d0abba3db62afbef67ba8f635584b2d8e74b9752db7db39ae4b31aff992

自举证明这份源码在当前宿主下可以再生成同样的前端。Go 宿主仍负责文件、清单、锁文件、内置函数信息、常量转换、IR 组装、验证、解释器和虚拟机。自举路径每次最多接收 18,000 个 UTF-16 单元，模块合并后的换行也计入。在达到长度上限前，也可能耗尽编译步数或输入预算。Any、容器成员和部分运算在运行时检查。项目输入必须使用静态资源名称并与清单匹配。

## 比较原始程序与优化程序

    .\pxvm.exe audit lab\folding.px
    .\pxvm.exe ir lab\folding.px --opt
    .\pxvm.exe opt lab\folding.px result-new.pxb
    .\pxvm.exe trial lab\folding.px policy.json

audit 只编译与检查目标源码，报告两个前端生成的 PXB1 是否一致、输入名称和优化计数。ir 导出 PXIR1 基本块、跳转后继、源位置和指令。opt 仅在同一块内折叠结果不溢出的整数常量加减乘，并重新计算函数入口和跳转地址。默认编译保留原有字节码布局。

trial 要求 Windows Job 可用。它先在宿主检查源码并对照两个编译器，再分别用相同的授权、步数上限和超时启动两个受限进程。可追加 --input data.json。遇到动态输入名、缺失授权、两个版本未同时满足策略摘要、执行失败或输出及搜索记录不一致时，测试失败。每个进程独立计费。两次结果相同只说明给定输入下两条路径一致，业务正确性还需已知答案。Windows Job 只限制部分资源。编译在宿主进程完成，不要依赖它隔离敌对代码。

| 预算示例 | 原始 | 优化后 |
|---|---:|---:|
| 静态指令条数 | 57 | 49 |
| 实际执行指令条数 | 425 | 339 |
| VM 计费步数 | 446 | 360 |
| 可行方案数 | 10 | 10 |

两次均输出“线路 10 产量 300 成本 4700”。这组数据衡量指令数。运行时间受编译与进程启动成本影响，需要另行测量。

## 编译独立的数值程序

    .\scalar\Curve.exe -10 0 10
    .\pxvm.exe gen scalar\curve.px curve-new.go
    go build -trimpath -o CurveNew.exe curve-new.go
    .\CurveNew.exe -10 0 10

示例结果依次为 4.125、1.625、4.125。已生成的 EXE 可直接运行。重新编译需要 Go。gen 把可达控制流生成为 Go 函数和分支，无需加载 PXB1 或启动 PXVM。生成的程序携带数值和作用域辅助代码。入口为单参数 kernel，参数为 Int 或 Float。只接受函数定义，参数和返回值须有显式标量类型，支持 Int、Float、Bool、if、while、函数调用、递归、短路逻辑和 int、float、abs、sqrt。每个输入最多 500,000 次指令计数、100 层调用。暂不提供集合、字符串、输入授权、discover 和完整标准库。旧 asm 接口保留整数表达式子集。两种后端的例子分别在 scalar 和 kernel 目录。

## 查看和调试

打开 ProjectX-Studio-1.6.html。输入 pri，按 Ctrl + Space 或点击“补全”，选择 print。候选来自关键词、部分内置名称和当前文件的声明。选择后会撤销原输入授权。浏览器使用 JavaScript 参考实现。

    .\pxvm.exe trace lab\folding.px
    .\pxvm.exe interpret lab\folding.px
    .\pxvm.exe compare lab\folding.px

trace 在本进程运行可信源码或字节码，返回执行结果和前 1,500 条指令的地址、行列、函数、调用深度与栈高。它不提供断点暂停。解释器与虚拟机在执行结束后释放本次全局作用域和输入缓存的引用，虚拟机最多保留八层可复用帧。内存回收仍由 Go 管理。

## 从源码复核

在新解压的源码包目录中运行 .\build-windows.ps1，然后运行 node verify.js。脚本要求 Windows x64、Go 1.26.4、Python 3 和 Node.js 24。可另用已安装 Playwright 和 Chrome 的 Python 执行 python verify_ui.py。test15.js 对照生成源码、字节码、诊断和受限运行结果。native/ir_test.go 测试分支、短路、溢出和运行后清理。scalar/curve_test.go 将 20,001 个输入与数学公式逐项比较。HISTORY-1.4.md 记录旧版汇编接口和面板设计，旧版构建数字只适用于当时的版本。
