# Project X 1.1.0 ｜ 只读规则与受限执行

## 先体验 Sentry 复核

直接用现代浏览器打开 ProjectX-Sentry-1.1.html。单文件自带 PXVM、已编译规则和模拟数据。示例显示 6 条事件、1 次拦截、3 项待审批，其中 2 项优先复核。默认慢调用阈值 100 ms，有两条达到阈值。把阈值改成 142，只有一条达到。阈值是演示值，可按业务调整。页面可导入 sentry/example.json 格式的快照。

### 与本机服务联用

1. 本地 MCP-Sentry 应已在 127.0.0.1:18788 提供 /sentry/ui 及其接口。项目不会启动或修改它。
2. 安装有 Node.js 的 Windows 电脑可双击 Start-Review.cmd，也可在解压后的 ProjectX07 目录执行 node dashboard.js。核心在 Node.js 24.15.0 下测试，无需安装 npm 包。
3. 浏览器访问 http://127.0.0.1:18790/ ，默认显示模拟数据。点击“读取本机”才会请求真实数据。停止服务时在终端按 Ctrl+C。未获授权的电脑上请使用离线模拟版。

常规快照服务只接收本机 GET 请求，固定请求原端口的 /sentry/api/events 与 /sentry/api/pending。它不带入浏览器会话、不接受任意 URL、常规模式不读取许可证或本地数据库、不调用审批、回滚及其他写操作。若原接口需要身份凭据或格式变化，请保留原系统设置，使用去敏快照。桥接服务只适用于可信单机开发环境，本机其他进程仍可能访问该服务。需要共享时请先完成访问控制和部署审查。

### 对原页面的改造取舍

按本地 MCP-Sentry v3.0 源码中的控制台模板和接口实现设计。本次直接访问原端口时连接被拒绝，尚未核对运行实例是否与这份源码完全一致。

| 原页面行为 | 本版处理 |
|---|---|
| events 接口取最近 50 条，TOTAL EVENTS 取这个数组长度 | 明示窗口上限和本次条数，保留原序号。全历史累计仍需原服务提供 |
| 服务每隔 1.5 秒重新请求 events、pending、evolution | 只在手动读取时取前两个接口，未改原服务刷新机制 |
| 请求异常后可能保持旧值 | 失败清空统计，手动获取的本机快照 30 秒后失效 |
| 审批表包含入参及操作 | 复核页面保留工具名和级别，工具名仅按文本展示，原控制台仍负责审批 |
| 账本状态来自服务 | 仅转述原接口结果，异常优先提示，缺失时不展示正常状态 |

events 和 pending 分两次读取，不能保证属于同一时刻。对接程序短暂接收原接口的完整响应，筛选后才交给页面，不将原始入参写入磁盘。规则只得到动作、耗时、待审批级别、账本状态和阈值，工具名称与序号只在页面展示。默认按 CRITICAL、HIGH、MEDIUM、LOW/INFO 排序，未知级别与 HIGH 同级，同级保持原次序。最多支持 50 个事件和 300 条待审记录，超过时显示错误，不会静默截断。复核结果只作提示，不能代替原系统决策。

## 语言和开发环境

ProjectX-Studio-1.1.html 是独立的离线编辑器。Ctrl+Enter 运行，Ctrl+S 保存副本。可编译 .pxb、检查、反汇编、查看执行跟踪和对照两种引擎。输出及搜索记录由两套引擎对比。

试写 print(input("demo").latency_ms) 并运行。第一次应提示未授权。展开“输入授权”，勾选授权，再点“对照运行”，示例输出 142。切换文件、编辑代码或输入数据会撤销授权。避免向未审查的程序授权敏感数据，程序可通过输出展示获准读取的值。

    node px.js --help
    node px.js check examples/capacity.px
    node px.js compare examples/filter.px
    node px.js compile examples/planning.px plan.pxb
    node px.js verify plan.pxb
    node px.js run plan.pxb
    node px.js disasm plan.pxb
    node px.js trace plan.pxb
    node px.js interpret examples/sets.px

## 复用规则与签名执行

    node px.js bundle sentry/bundle.json check.pxb
    node px.js isolated check.pxb sentry/grants.json

示例输出首行 URGENT 3 1 1 2 1 1 0，依次为状态、条数、拦截、脱敏、待审、优先复核、慢调用、未知动作。随后两行是按优先级排列的下标 1、0。这个最小授权示例与页面的六事件模拟数据不同。

bundle 按清单顺序合并同目录的函数模块及一个入口。模块只能含顶层函数，最多 32 个，不允许重复文件名、目录跳转或符号链接。函数共用一个名字空间。签名覆盖生成的整个 .pxb 文件，不覆盖外部授权数据。行号按合并后的源码计算。

下列命令演示本地签名流程。请在受控目录操作，将私钥放在仅本人可访问的位置，私钥文件为未加密 PEM，请勿随程序分发。使用者需从可信渠道另行取得公钥。

    node px.js keygen dev
    node px.js sign check.pxb dev.private.pem check.sig
    node px.js signed check.pxb check.sig dev.public.pem sentry/grants.json

signed 用 Node.js 内置 Ed25519 核对输入文件后执行。认证失败时不会退回普通模式。普通 run、isolated、Studio 和演示面板不要求签名。verify 只做结构验证。签名无法保密程序逻辑，也不判断程序是否符合业务预期。项目包未附带私钥。

isolated 和 signed 使用单独的 Node Worker，默认超时 3 秒，步数预算 500000，授权 JSON 最多 256 KiB，设置 V8 老生代 64 MiB 和新生代 16 MiB 限额。工作线程共享宿主进程，限额不覆盖全部系统内存。Studio 使用浏览器 Worker 并设 5 秒超时，Sentry 规则设 3 秒超时。此开发版没有操作系统级沙箱或第三方安全审计。

### 文件导航与旧版

语言参考见 LANGUAGE.md，字节码格式见 PXB.md。核心为 px-core.js、pxvm.js、px.js，模块与受限执行见 secure.js。sentry 目录含复核规则、模板、数据约束、样例和编译结果。dashboard.js 是可选只读服务。SHA256.json 列出交付包中其余文件的摘要。

V0.4 保留在 legacy04，可运行 node px.js legacy legacy04/research.px new-experiment，输出目录须不存在。旧版 discover expressions 仍走原入口。
