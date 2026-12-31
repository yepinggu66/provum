# Project X 1.4 · 自举验证与使用边界

## 快速验证

在 Windows 工具包目录双击 Start-Bootstrap.cmd。脚本新建带随机编号的目录，生成三份编译器字节码，使用自举前端编译集合分析示例，再通过 Windows Job 受限运行。预期结果包含 PASS 和 [1, 3, 5]。失败时不回退到旧编译器。

也可以在 PowerShell 中逐步操作。输出目录和文件需要使用新名称。

    .\pxvm.exe bootstrap proof-new
    Get-FileHash .\proof-new\*.pxb -Algorithm SHA256
    .\pxvm.exe pxc examples\sets.px new-sets.pxb
    .\pxvm.exe safe new-sets.pxb policy.json
    .\pxvm.exe pxc native\boot\compiler.px new-compiler.pxb
    Get-FileHash .\new-compiler.pxb -Algorithm SHA256

不带目录运行 .\pxvm.exe bootstrap 只在内存中检查。bootstrap\proof 保存本次构建的三份文件，可以自行逐字节核对。

## 三代编译器

| 产物 | 生成过程 | 文件长度 |
|---|---|---|
| stage0.pxb | 未改动的 V1.3 Windows 编译器编译 native/boot/compiler.px | 39,097 字节 |
| stage1.pxb | 在 PXVM 上执行 stage0，输入同一份源码 | 39,097 字节 |
| stage2.pxb | 在 PXVM 上执行 stage1，输入同一份源码 | 39,097 字节 |

三份文件经逐字节比较完全相同。SHA-256 均为 ed6ead0a5cd3eb2e1f4813ab6ff3f628a3eb7d671f9a253f28f703c4e3eb86aa。初始 V1.3 可执行程序的 SHA-256 为 cf1a6ea8013bcf3cc1cfaca0d01d61f8e843b2a6d75629bf1e2e0a9a9e0c9c37。V1.4 的 Go 前端和 JavaScript 前端也能单独重建这份初始文件。重新编译时请保留源码中的空行和缩进，字节码记录行号与列号。

测试还把编译器源码中的 let pc = 0 改为 let pc = 1 - 1。修改后产物和原文件不同，用修改后的编译器重编译修改后的源码，两代再次逐字节相同。可在源码包的 native 目录运行 go test -trimpath -run TestBootstrap -v。文件一致性只说明测试条件下的可重复性，不能证明所有输入语义正确或工具链值得信任。

## 实现分工

- native/boot/compiler.px 自己扫描源码字符，识别单词与标点，按优先级解析表达式，处理作用域、函数、条件、循环和 discover，选择指令并计算跳转位置。它把指令、函数记录和地址修正交给宿主。
- native/bootstrap.go 传入字符和 UTF-16 宽度信息，接收记录，解码字面量，应用编译器已算好的地址，复用 PXB1 封装及验证。它不调用 Go 的词法、语法和类型检查前端。虚拟机、验证器、字节码编码和底层内存服务仍由 Go 实现。
- pxc 是实验性单文件编译入口。上限 18,000 个 UTF-16 单元，编译器专用步数上限 16,000,000，仅适用于内置编译器执行。普通程序保持原预算。尚未移植完整静态类型检查、模块解析和全部错误诊断。部分无效源码可生成字节码并在运行时才失败。用于已审查的程序，正式检查和工程构建请用 check、compile、project。
- bootstrap 使用内置只读源码和初始字节码。编辑磁盘上的副本不会自动替换内置编译器。修改时，用原始工具编译该文件生成新 seed.pxb，再重新构建验证。不要把不同来源且未经核对的 seed 放入构建目录。

## 原生整数运算实验

    .\pxvm.exe asm kernel\kernel.px amd64 demo_amd64.s
    .\pxvm.exe asm kernel\kernel.px arm64 demo_arm64.s
    .\kernel\Kernel.exe 10

示例计算 x × x + 3 × x − 7，输入 10 得到 123。native/boot/lower.px 将通过约束检查的指令映射到两种架构的 Go 汇编。Go 汇编器和链接器生成目标机器码。生成的算术函数运行时不需要 PXVM。命令行包装和范围检查仍使用 Go。

该实验只接受单一函数 fn kernel(x: Int) -> Int，函数体为一条 return 表达式，可用参数、非负的 32 位有符号范围整数字面量、括号、加减乘和一元负号。宿主保守估算每步绝对值上界，不支持分支、函数调用、浮点、除法和超过 8 个寄存器的表达式。调用者须保证输入介于 -10000 和 10000。示例包装器已执行这个检查。

在 kernel 目录运行 go test -trimpath ./... 可遍历示例的 20,001 个整数输入。Windows x64 已实测；Windows ARM64 仅交叉构建并检查了反汇编。替换表达式后，应重新生成两个架构文件，并相应更新测试中的参考公式。asm 不覆盖旧文件。

## 运行时与界面

PXVM 对同一轮执行中相同深度的调用复用操作数栈、迭代器和局部作用域，退出时清空引用。超大栈不保留。仍然使用 Go 垃圾回收。Windows x64、Go 1.26.4，预加载 filter.pxb 后，对照修改前后各运行三轮 BenchmarkPrepared，每轮 500 毫秒。单次累计分配字节数的中位数由 164,549 降至 103,911，分配次数由 7,663 降至 6,866。此结果只代表该样例，不代表峰值内存或其他程序的速度。

Signal 的 panel/main.px 通过 panel/lib/ui.px 声明窗口、五张指标卡、图例及控件文字。panel/lib/series.px 新增极差、均方根、平均绝对变化和平均绝对偏差。Windows 宿主负责布局、绘制和输入事件。模板只支持这一类固定面板。文件中的 file.series、file.summary 和 file.mode 是宿主传入的 JSON 值。

重新构建可信面板时，在工程副本中修改源码，核对差异后将原 px.lock.json 另存到其他名称。使用以下命令生成锁和新的字节码。将 Signal 可执行程序与工具包放在同一目录可直接试验。

    .\pxvm.exe lock panel\project.json
    .\pxvm.exe project panel\project.json my-panel.pxb
    .\ProjectX-Signal.exe --view my-panel.pxb

只加载自己检查过的面板。自定义视图在桌面进程内执行，会收到所有输入的数值。默认使用内置面板，普通启动不会加载旁边的代码。
