# Project X 1.1.0 ｜ MCP-Sentry 决策回放

本版配合 MCP-Sentry v3.0 审计表使用。它从已经记录的事件计算建议，再与原决定对照。它不会调用原工具、批准或拒绝请求、回滚文件，也不改动 MCP-Sentry 的程序和策略。所有规则在本地 PXVM 上执行。

## 两种体验方式

1. 打开 ProjectX-Replay-1.1.html。页面默认使用 12 条模拟记录，点“有分歧”可以查看原拦截变为建议放行、原放行变为建议拦截的两条记录。尝试将“其他 HIGH 级调用”切换为“模拟拦截”，比较覆盖率和分歧变化。导出只保存筛选前的完整结果。离线模式可导入自己的 JSON。
2. 在安装了 Node.js 的 Windows 上，解压后双击 Start-Replay.cmd，在浏览器打开 http://127.0.0.1:18790/replay ，点击“读取本机历史”。该入口通过 Node 内置 SQLite 以只读方式查询当前用户主目录下 .mcp-sentry/audit_ledger.db，显示最近 500 条记录。无需原网关在线。建议使用本次实测的 Node.js 24.15.0，不需要 npm 安装依赖。结束时按 Ctrl+C。

Start-Replay.cmd 启用本机历史读取，Start-Review.cmd 仅启用旧版快照入口。两个服务使用同一端口，一次启动一个。只在可信的本机使用。启用历史读取后，其他本机进程也可能读取这五个字段。普通模式不开放历史接口。回放页只在点击后查询一次，显示的是历史快照，需重新点击获取更新。

## 命令行

在解压后的 ProjectX08 目录运行。

    node px.js replay --demo
    node px.js replay --demo --high block
    node px.js replay --local --out report.json
    node px.js replay report.json --high block --out alternative.json
    node px.js replay replay/demo.json
    node px.js watch

- replay --local 从序号大于 0 的首条记录按升序读取，单批上限 10000 条。当返回 more 为 true 时，用 --after 加上上次结果的 next 数字继续。单次回放默认输出一行 JSON，--out 只能创建新的 JSON 文件。
- watch 初次从头分批处理，也可指定 --after 序号。每批最多 500 条，追上最新记录后每 3 秒检查新增条目。有新增时输出一行 JSON。首批即使为空也输出。程序默认不持久化进度，重启时可用上次成功保存的 next 续读。序号上限回退时停止，序号被复用或记录原地修改的情况可能无法识别。没有长期后台安装。
- --high review 是默认设置。--high block 仅改变未被专门规则处理的 HIGH 级调用。已命中的类别规则保持原优先级。
- --demo 和 JSON 输入不读取本机账本。支持 JSON 数组、包含 events 数组的原始快照，以及本版导出的 PX-REPLAY-1 报告。导入报告时重新计算决策，不采用其中的旧候选结论。JSON 限制 8 MiB、10000 条。不要上传真实审计文件到公共服务。

## 对照方法

1. 宿主只选取 seq、event_type、category、severity、action 五个字段。按序号排序，重复或非法序号终止处理。标签限字母、数字、点、冒号、下划线和短横线，最长 64 个字符，缺失值记为 UNKNOWN。
2. 主机每批向 PXVM 提供最多 128 项。每项只有事件类型、类别和级别。另提供当前 HIGH 处理方式。原动作和原序号不参与规则计算。运行时校验输出条数、位置、决定枚举及事件类型。
3. 只将 HTTP_TOOL_CALL 和 TOOL_CALL 计为调用。其他记录保留在报告中，记为 skipped。原决定不是 ALLOW 或 BLOCK 时记为 unrated。新规则要求人工处理时记为 review。直接可比的调用中，原拦截变建议放行为 looser，反向为 stricter，一致为 same。
4. 一致率为 same / (same + looser + stricter)。覆盖率为可比数 / 调用数。没有对应分母时显示破折号，JSON 中为 null。优先检查放宽项，尤其要排查原网关使用过、当前标签没有体现的上下文。两个指标都不表示独立的风险检测准确率。
5. 输出包含规则文件 SHA-256 摘要、模式、指令计数和逐项依据。摘要用于识别版本，不能代替签名。导出的数据仍含序号和标签，请按审计数据保护。此路径未核验原始账本的签名或哈希链。

### 演示数据的预期结果

| 模式 | 全部 | 工具调用 | 直接可比 | 一致 | 建议放宽 | 建议收紧 | 人工复核 | 非调用 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| review | 12 | 10 | 7 | 5 | 1 | 1 | 3 | 2 |
| block | 12 | 10 | 9 | 6 | 1 | 2 | 1 | 2 |

两组的可比样本不同。建议结合逐条依据评估，不应只看一致率。内置规则是可编辑的示例策略，未训练模型，也没有直接访问工具调用内容。

## 修改规则与复测

实际规则在 replay/policy.px，调用入口在 replay/main.px，模块顺序在 replay/bundle.json。编辑后运行 node build.js 会同时生成两组规则字节码和四个单文件网页。浏览器和命令行默认使用包内规则。第三方策略可以通过以下命令先签名再传入回放器。

    node px.js bundle replay/bundle.json candidate.pxb
    node px.js sign candidate.pxb dev.private.pem candidate.sig
    node px.js replay --demo --signed candidate.pxb candidate.sig dev.public.pem

使用自有可信公钥，签名验证失败时不会回退。签名仅覆盖字节码。第三方规则仍需审查。回放工作线程默认总超时 10 秒，每 128 条的 PXVM 步数预算为 200000。

    node test.js
    node test-vm05.js
    node test06.js
    node test07.js
    node test08.js
    node test-ui.js
    node bench08.js

两套旧引擎各有 49 项用例，V0.6 对照 119 个程序，V0.7 有 31 项测试，V0.8 有 25 项新测试。test-ui.js 使用内存中的 DOM 和 Worker 替身验证四个页面的控制逻辑，包含数据导入、模式切换、分页与错误清理。测试中实际浏览器访问本地端口超时，页面视觉效果和在线原服务联调仍未验收。

benchmark08.json 保留 V0.8 的本机两轮预热、七轮计时的原始数据。重复模拟样本，预先准备好规则，在同一进程内测量输入校验、排序、投影、PXVM 执行与结果汇总。500 条的中位数为 4.898 ms，10000 条为 58.146 ms。未计入数据库、文件、网络、页面和工作线程启动时间，也不能推算实际网关吞吐量。

## 其他入口

Studio、旧版只读控制台、模块和签名工具的操作见 GUIDE.md。语言规格见 LANGUAGE.md，字节码见 PXB.md。完整交付清单及摘要见 SHA256.json。压缩包不含本机真实事件、私钥或许可证。
