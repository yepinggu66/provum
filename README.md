# Project X 1.9.0 · Windows 桌面 IDE

打开 STUDIO.md 查看操作步骤。Windows 工具包中的 ProjectX-Deviation.exe 是直接由 workspace/deviation.px 和 deviation.layout.json 导出的独立 Win32 示例。双击 ProjectX-Studio.exe 可修改程序，选择“界面设计器 → 生成 EXE”。桌面版可选接入本机模型，默认不会请求模型。

Windows x64 源码包请在新目录运行 .\build-windows.ps1，再按顺序运行 node verify.js 和 python verify_window.py。构建脚本先编译 Win32 宿主，再以 studio 构建标记把它嵌入 pxvm.exe。直接运行不带标记的 go build 不包含窗口模板。

V1.8 增加输入后的静态检查、函数跳转、条件断点、跨文件调试、界面设计器和本地候选代码验证。随包的 workspace/meter 是可调试的双文件项目，workspace/deviation.px 搭配 deviation.layout.json 可生成离线应用。

完整解压桌面包，双击 ProjectX-Studio.exe，按 F1 打开帮助。入门建议先运行 main.px，再点击第 6 行行号并按 F5 调试。快捷键、构建说明和运行边界见 STUDIO.md。桌面版使用 WPF 和 .NET Framework 4.8。V1.6 网页工具作为兼容版本保留在源码目录中。

## V1.6 工具与语言核心

Windows x64 版包含 Project X 编写的编译器前端与 Go 编写的宿主、参考编译器、解释器和虚拟机。解压后，写源码、编译、构建本地模块和运行字节码都可以只用 pxvm.exe。无需安装 Go、Node.js 或 Python。V1.1 生成的 PXB1 文件仍可运行。

## 先试用独立模块

打开 ProjectX-Studio-1.6.html，在示例中选「Wasm · 偏差检测」。修改输入后点击「验证 Wasm」，再选择「导出离线应用」。双击保存的 HTML 即可使用。工具包中的 ProjectX-Deviation-1.6.html 是可以直接试用的样例。

这条路径使用 Project X 编写的 WebAssembly 代码生成器，浏览器负责解析源码和运行模块。它不需要 Go、Node 或 PXVM 可执行文件。具体接口、限制及测试见 WASM.md。

## 先运行 V1.6 的自举和优化对照

- Windows 工具包中双击 Start-Bootstrap.cmd。它会生成三代编译器文件，比较字节并运行集合分析、生产计划模块、预算优化和浮点程序。更多说明见 BOOTSTRAP.md。
- Signal 独立应用包中双击 ProjectX-Signal.exe。右上角可切换概况与波动分析。应用无需安装开发工具。
- 源码包不含预编译的 EXE。请在未修改的 Windows x64 源码目录中运行 .\build-windows.ps1，随后运行 node verify.js。需要 Go 1.26.4、Python 3 及 Node.js 24。若系统不允许运行脚本，可直接按脚本内列出的构建命令执行。源文件摘要覆盖分发时的源码与测试材料，新生成的可执行程序另由测试检查。
- 下文涉及的命令与程序按完整构建目录说明。单独的工具包和应用包各自只含相应部分。

## 直接体验桌面应用

双击 ProjectX-Signal.exe 即可独立运行。窗口和曲线由 Go 调用 Windows 原生接口绘制。统计、按原始顺序查找相邻数据的最大绝对变化等计算使用随程序嵌入的 Project X 源码。原文件在完整包的 native/signal.px，lab/signal.px 为相同的可读副本。应用在内存中进行解释和编译执行，对比结果后显示数据。旁边的源码不会在启动时自动加载。嵌入新的逻辑需要重新构建程序。

- 输入 2 至 2000 个数，可用空格、逗号、分号和换行分隔。分隔符连续时按一个处理。支持拖入不超过 64 KiB 的 UTF-8 纯数字 TXT、无表头的数字 CSV 或一维 JSON 数组。多行按行展开。请勿输入含缺测值的表格。试用 lab/numbers.csv。
- 显示总体标准差，横轴从第 1 项开始。相同的最大跳变保留最早一次。显示数字经过舍入。内置示例含 36 项，最大跳变为第 17 项到第 18 项的 55 到 65。
- ProjectX-Sets.exe 是另一个可独立运行的控制台程序，建议在 PowerShell 中启动，输出同时包含指定 7 个元素的行号。

## 解释器与编译器

    .\pxvm.exe interpret examples\sets.px
    .\pxvm.exe compile examples\sets.px my-sets.pxb
    .\pxvm.exe run my-sets.pxb
    .\pxvm.exe compare lab\signal.px --input lab\signal.json

interpret 从语法树直接执行，不调用字节码编译器。compile 将源码转换成 PXB1 文件。run 对源码先编译再执行，传入字节码则直接验证并执行。compare 在相同输入、独立状态下执行两次，核对输出与 discover 记录。两条路径共享解析器、值类型和内置函数，各自执行控制流。解释模式按实际走到的路径检查，编译模式额外检查未执行分支中的类型和函数引用。两种计步规则不同，接近步数上限时可能只有一种模式成功。对未经审查的程序继续使用 safe。

## 数据、批处理和辅助检查

    .\pxvm.exe compare lab\table.px --csv lab\table.csv
    .\pxvm.exe batch lab\jobs.px lab\jobs.json
    .\pxvm.exe repair lab\repair.txt fixed.px

- --csv 提供 input("table")，支持带表头的 UTF-8 CSV。使用唯一标识符作为列名，空白字段为 null，符合 JSON 数字格式的字段转为数字，其他内容保留为字符串。表格和输入有长度限制。表格测试输出 108.5。
- batch 只编译一次，最多四个工作协程并发处理 1 至 64 组独立输入。按原输入顺序输出 JSON。某组失败不丢弃其他结果，整批退出码为 1。该入口用于可信源码。
- interpret 和 compare 可通过 --api 加指定的 HTTPS 地址获取一次 JSON 数据，最多 64 KiB、4 秒、不跟随重定向。也允许 127.0.0.1 的 HTTP 用于本机测试。由命令调用者选择地址，程序只能读 input("net.api")。样例在 lab/api.px。仅测试过本地回环响应，未连接外部业务服务。授权数据可能被打印，避免提供敏感值。
- repair 只在字符串和注释外修正常见的中文全角标点，通过编译检查后写到新文件。不会自动运行，不调用外部 AI，不处理任意逻辑错误。inspect 与 safe 继续用于检查和试运行 AI 生成的程序。

## 先试一次

1. 双击 Start-Native.cmd。先运行 7 个内置样例，再在 Windows Job 中编译并执行产量示例及四模块工程。最后应看到 10 条线路、产量 240、成本 4700。
2. 打开 ProjectX-Studio-1.6.html，把下面的程序粘贴进编辑区，运行后保存为 UTF-8 的 best.px。
3. 把 best.px 拖到 Start-Native.cmd 上。正常结果为 4 16。拖放走 safe 模式，使用不授予输入的 policy.json。

    discover 最优 for n in range(1, 8)
        where n * n <= 20
        maximize n * n
    print(最优.value, 最优.score)

浏览器使用 JavaScript 工作线程。离线网页不会启动本机可执行文件。要比较两端，在“四模块工程”模拟预算 4700，双击 Compare-Workshop.cmd，然后在“Windows 原生验证”导入生成的结果文件。比较脚本用普通 json 模式和随包的可信样例。若修改预算，请同时导出配套输入并替换测试副本中的 workshop.json。

## 原生工具

在解压目录打开 PowerShell。编译输出与新依赖锁均拒绝覆盖已有文件。

    .\pxvm.exe --version
    .\pxvm.exe check examples\capacity.px
    .\pxvm.exe inspect examples\capacity.px
    .\pxvm.exe compile examples\capacity.px my-plan.pxb
    .\pxvm.exe verify my-plan.pxb
    .\pxvm.exe disasm my-plan.pxb
    .\pxvm.exe safe my-plan.pxb policy.json
    .\pxvm.exe run examples\sets.px
    .\pxvm.exe json examples\filter.px

check 进行语法、静态类型及生成后结构检查。inspect 只编译单文件并列出输入名称、动态输入标志、程序摘要、函数与指令数。常规 run 和 json 可直接编译源码，或加载已有字节码。verify 只检查 PXB1 文件结构。

## 给 AI 生成的代码分配资源

对待评估的单个 .px 文件，可先用 inspect 查看请求的输入，再用 safe 执行。safe 将源码编译和执行放在子进程内，默认示例 policy.json 无任何数据授权。只使用自己审查过的策略，拒绝把外部程序附带的策略直接当作授权依据。对未审查的源码，优先使用无输入的 safe 进行受限试跑。

    .\pxvm.exe safe examples\filter.px policy.json
    .\pxvm.exe safe workshop.pxb workshop-policy.json --input workshop.json
    .\pxvm.exe safe workshop.pxb revoked.json --input workshop.json

第二条命令允许读取模拟的 file.batch、device.system。第三条命令刻意撤销 device.system，应失败并报告“未授权输入”。即便 JSON 中有数据，撤销仍然优先。每次调用重新读取策略；运行中不回收已读数据。示例授权只传入 JSON 值，不提供直接文件、网络或设备访问。

| 策略字段 | 行为 |
|---|---|
| allow | 允许的输入名称，精确匹配，空列表表示不给数据 |
| revoke | 撤销的名称，优先于 allow |
| steps | 步数上限，1 至 500000 |
| timeoutMs | 启动子进程至返回结果的时限，1 至 10000 毫秒 |
| pxbSHA256 | 可选。要求实际执行字节码与指定的小写十六进制摘要一致。两个工程策略均已绑定随包的字节码 |

safe 对单文件源码检查所有 input 调用，包括没有执行的分支。输入名必须是字符串常量。已有 .pxb 按实际请求检查输入权限。可信策略中可以固定编译后的摘要；摘要不验证作者。授权数据可以经 print 返回，请避免传入无关数据或密钥。

Windows Job 限制单个进程、256 MiB 进程提交内存和 3 秒用户态 CPU 时间。启动器确认子进程加入 Job 后才发送程序和筛选过的授权值，设置失败时停止。VM 另有步数、容器、栈和输出限制。Job 不提供完整的文件、网络或用户身份隔离。当前版本未经过独立安全审计。不要将本工具作为敌对代码的唯一安全边界。

## 多模块工程与标准库

    .\pxvm.exe project project\project.json my-workshop.pxb
    .\pxvm.exe safe my-workshop.pxb workshop-policy.json --input workshop.json
    .\pxvm.exe project stdlib\project.json my-stats.pxb
    .\pxvm.exe safe my-stats.pxb policy.json

stdlib 中有五个用 Project X 编写的函数。统计模块提供 median、variance、stdev，方差和标准差按总体计算。数值模块提供 clamp 和 lerp。示例输出依次为 7、8、2.8284、100、15。

在独立的工程副本中按需修改源码和清单，首次使用 .\pxvm.exe lock 路径\project.json 创建 px.lock.json。已有锁需先审查变更并备份到其他名称。project 构建时要求清单及每份源码的 SHA-256 与锁一致。清单使用相对路径、明确版本及公开函数列表。模块在构建时静态链接，最多 64 个。当前没有在线仓库或依赖下载。请仅构建可信目录中的清单。

## 签名和发行

    .\pxvm.exe signed app.pxb app.sig publisher.public.pem

signed 用独立可信的 Ed25519 公钥核验 .pxb 的原始签名。它与 safe 是独立入口。需要同时强制发布者验证、资源策略及隔离时，请使用完整包的 node px.js deploy 和 PXR1 流程。原生工具不直接部署 .pxr。本次构建的 EXE 均没有 Windows 发行者代码签名。签名不隐藏程序，字节码可反汇编。

## 源码包与验证

- 在源码包目录完成构建后运行 node verify.js。它检查文件摘要、历史测试、双引擎结果、原生编译、权限和部署。使用 Node.js 24 及 Python 3，测试会启动临时回环服务并使用临时密钥。单独测试可运行 node test11.js、node test12.js、node test13.js 和 node test14.js。
- 在 native 目录运行 go test -trimpath ./... 和 go vet ./...。用 Go 1.26.4，设定 CGO_ENABLED=0，再执行 go build -trimpath -ldflags="-s -w" -o ../pxvm.exe . 即可重建。
- 在 native 目录使用 go test -trimpath -tags desktop ./... 验证 Windows 窗口，用 go build -trimpath -tags desktop -ldflags="-s -w -H windowsgui" -o ../ProjectX-Signal.exe . 打包桌面版。
- 控制台打包需要完整包、本地 Go 1.26 和 Python 3，在根目录执行 python pack.py examples/sets.px MySets.exe。产物包含 PXB1 字节码和运行时，支持 --input 文件.json，可单独使用。它不提供代码保密、发行者签名或进程隔离。分发时请附带 Go-LICENSE.txt。
- 在根目录用 node build.js 重建静态页面。安装 Chrome 和 Playwright Python 包后使用 python verify_ui.py 验证 Studio。
- LANGUAGE.md、PXB.md、STANDARD.md 分别说明语法、字节码和执行约定。完整包的 RELEASE.md 说明原有 Node.js 发布链。Go 许可见 Go-LICENSE.txt。
- Linux x64 和 macOS Apple Silicon 命令行版本仅做交叉构建与格式检查，未实机运行。源码包可通过 Go 目标平台设置自行编译；safe 在非 Windows 平台拒绝运行。
