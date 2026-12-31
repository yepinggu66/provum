# Project X 1.6.0 ｜ 模块工程和受限发布

## 第一次运行

- **直接体验**　用桌面浏览器打开 ProjectX-Studio-1.6.html，展开“四模块工程”。默认预算为 4700，点击“模拟运行”，应看到 10 条线路、产量 240、成本 4700。将预算调成 4230 后应得到 9、210、4230。下拉菜单可以查看四份源文件。此处使用内嵌的已链接字节码和模拟资源，普通编辑框仍采用单文件语法。
- **完整演示**　在解压后的 ProjectX15 目录运行 node px.js tour，Windows 也可双击 Start-Workshop.cmd。该命令在内存中生成临时 Ed25519 密钥，编译并签署四模块项目，核验后读取演示数据和系统平台，交给受限子进程运行。不会在磁盘保存私钥或安装服务。临时密钥仅用于演示，不能证明第三方发布者的身份。
- **复测**　使用原始解压包执行 node verify.js。命令会核对文件摘要、运行历史及新增测试，并执行一次完整演示。测试会创建短期回环 HTTP 服务和临时测试密钥，测试数据为合成数据。修改文件会导致原交付摘要不再匹配，开发时请直接运行相应测试脚本。
- **依赖**　已实测 Windows x64、Node.js 24.15.0、Python 3.12.2。日常开发和离线浏览器演示无需 Python。Node.js 受限发布入口在 Windows 调用 python，在 Linux 和 macOS 调用 python3。未提供依赖安装器。Linux 与 macOS 的资源限制分支尚未进行实机验证。

## 模块、依赖和构建

project/project.json 定义项目名称、版本、入口、请求的资源、模块和导出列表。示例中 plan 和 bill 都导出了 total，内部各自有私有的 factor。两个模块都引用了 shared 1.0.0。修改源码后，检查变更再更新锁并重新构建。

    node px.js project project/project.json workshop.pxb
    node px.js disasm workshop.pxb
    node px.js lock project/project.json --update
    node build.js

首次创建锁时不用 --update。构建只读取同一目录树的普通 .px 文件，禁止目录跳转和符号链接。最多 64 个模块，合计 131072 个 UTF-16 单元。依赖用本地模块标识与确切版本匹配，拒绝循环、未公开函数、漏声明依赖及未引用模块。库文件只有函数，不能读取入口的全局变量。模块共享同一程序的资源授权，模块命名空间本身不构成安全隔离。

px.lock.json 保存原始清单和各源文件的 SHA-256 摘要。换行或编码改变也需要复查。没有联网取包、版本范围求解或公共包仓库。build.js 会按锁重建四个网页、执行器及旧版规则字节码。工程的模块语法只通过 project、publish 和四模块示例构建路径处理。原有的 bundle 命令兼容旧版清单。

## 受信发布流程

普通 run、interpret、浏览器编辑器及旧版入口用于开发，允许未签名代码。仅 deploy 入口强制验证 PXR1 发布包。它不会在报错后切换到旧入口。

1. 在受控发布环境持有 Ed25519 私钥。开发者可用 node px.js keygen release 生成本地测试密钥，私钥为未加密 PEM，不得放入交付包或共享目录。
2. 执行下面的发布命令。命令输出 JSON 策略草案，另在标准错误中显示公钥指纹。发布包和开发用 .pxb 文件均不覆盖已有文件。
3. 由部署方独立核查发布人公钥、项目名、版本、锁摘要、发布包摘要及程序所需权限。将确认过的策略写入部署目录的 trusted-policy.json，公钥文件放在同一目录树。policy 的 resources 初始为空，只有明确授权的字段才应加入。试用本项目时可把 project/resources.json 的内容作为 resources 的值，同时将 batch.json 置于策略同目录。不要让待执行程序、来历不明的发布包或第三方提供的策略草案直接决定自己的权限。
4. 运行 deploy。更换发布包或版本需要重新确认可信摘要。可将应吊销公钥的 64 位小写十六进制指纹加入 revoked 数组。该名单由部署方维护。本地策略文件及运行时必须由可信管理员保护，未实现在线吊销、策略防回滚或自动证书管理。

    node px.js publish project/project.json release.private.pem workshop.pxr
    node px.js deploy workshop.pxr trusted-policy.json

签名覆盖项目名、版本、签名密钥标识、依赖锁摘要、资源请求、模块位置和字节码。运行时资源内容不包含在签名中。PXR 是签名容器，字节码可反汇编。程序无法凭签名自动获得权限。

## 资源代理

项目用 input("file.batch") 等字符串常量声明需求，与 requests 逐项匹配。宿主在包通过核验后先检查全部授权，再按顺序预取数据。即使程序分支未运行，也可能读取所有声明资源。因此网络地址只应指向明确批准且没有写入副作用的端点。

| 名称前缀 | 策略字段 | 可用范围 |
|---|---|---|
| file | kind=file，path，format | 策略目录下的普通文件，只读 UTF-8 text 或 json，单项最大 65536 字节 |
| net | kind=net，url | 只对宿主指定的 HTTPS 地址或本机 127.0.0.1 HTTP 地址做固定 GET。只收 application/json，不跟随重定向，不接受 URL 内嵌身份信息。单项最多 65536 字节，2 秒超时 |
| device | kind=device，metric | system 返回平台与架构，cpu 返回可用并行度。没有摄像头、串口、PLC 写入或其他设备控制权 |

最多 16 个授权项，合计 JSON 大小上限 256 KiB，仍受语言的输入节点数与字符串长度限制。目录校验要求可信且稳定的本地目录，不能防御同时替换文件的本机攻击者。签名和授权在可信宿主中完成，外部网络可用性、DNS 和目标响应仍由部署环境决定。运行时只取得投影后的输入数据，授权信息也可能被程序打印，请勿向未经审查的程序授予敏感数据。

## 隔离范围

- Windows 使用独立 Node 进程。启动器确认加入 Job Object 后才发送程序和输入。活动进程数上限 1，进程提交内存 256 MiB，用户态 CPU 时间 3 秒，关闭 Job 句柄时终止成员进程。
- Linux、macOS 分支使用资源上限，设置 CPU 时间、文件描述符数量、普通文件输出大小和 core dump。其限制与 Windows 不完全相同。
- 两种路径都使用 Node 权限模式，限制文件访问及派生进程等能力，执行器文件可读，V8 老生代上限 80 MiB。Python 限定子进程 5 秒，宿主限定启动器 8 秒，PXVM 预算 500000 步。不支持的平台、启动失败或资源限制设置失败都会终止部署。
- 这是进程边界和资源约束。未采用 Windows AppContainer、单独系统账户或内核级网络隔离。Node 权限机制和 Job Object 不足以保证能安全运行任意恶意原生代码。发布程序限定为本项目字节码。未做独立安全审计。
- 机制参考 [Windows Job Objects](https://learn.microsoft.com/en-us/windows/win32/procthread/job-objects)、[Node.js 权限模型](https://nodejs.org/api/permissions.html)、[Python resource](https://docs.python.org/3/library/resource.html)。

## 性能与验证

准备字节码时预先解析调用目标，执行用户函数时直接从操作数栈绑定形参。内置函数常见参数数量走简化路径。bench10.js 使用 reference09 中冻结的 V0.9 引擎，验证字节码和输出一致后，再用相同的字节码比较两个版本。每项预热 5 批，交替顺序测 15 批，每批 20 次。表中为每批单次均值的中位数，单位毫秒。

| 任务 | V0.9 | V0.10 | 耗时降低 |
|---|---:|---:|---:|
| 循环累加 | 0.6833 | 0.6528 | 4.45% |
| 递归 | 0.8088 | 0.6173 | 23.69% |
| 滤波参数搜索 | 1.9272 | 1.6110 | 21.69% |
| 产量计算 | 0.0881 | 0.0636 | 27.77% |

原始记录见 benchmark10.json。运行 node bench10.js 可自行复测。结果只针对已准备好的 PXVM 执行，不含编译、签名、读取资源、进程启动或网络耗时。短任务容易受系统负载影响。未测量生产吞吐量。

test10.js 包含 28 项新增测试。test-ui.js 用 DOM 和工作线程替身检查页面交互，Studio 额外使用 verify_ui.py 在 Chrome 中验证。保留的只读 Sentry、决策回放、Guard 权限评估分别见 GUIDE.md、REPLAY.md 和 GUARD.md。此版未接管真实网关。
