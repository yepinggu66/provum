# Project X Studio 1.9 · Windows 桌面版

## 五分钟生成 Windows 应用

1. 完整解压 Windows x64 工具包到可写的新目录。双击 ProjectX-Deviation.exe 体验成品。该文件可以单独复制到另一台兼容的 Windows x64 计算机，不需要 Studio、浏览器或额外安装 Go。
2. 运行 ProjectX-Studio.exe，打开 workspace 中的 deviation.px，点击“界面设计器”，再点“载入布局”，选择同目录的 deviation.layout.json。可以改标题、调颜色、拖动组件、调整示例数据。初始值会公开保存在产物里。
3. 点击“生成 EXE”，等待控制台显示构建完成，点“打开输出目录”。双击带时间戳的 .exe，输入 94.9, 95, 100, 105, 105.1 并按 Enter。只有第一项和最后一项为 true。试着把函数中的 0.05 改成 0.10，修改说明文字后再次生成，这组输入的结果应全部为 false。
4. 在独立应用的“文件”菜单打开 readings.csv。可以另存 CSV 或 JSON 结果，再将这些结果文件重新导入，程序只读取 value。保存时请使用新文件名。每页显示 5 行，“恢复示例”重新加载初始数据。
5. 点击“运行权限”查看限制。“文件 → 另存审计记录”导出最近 100 条会话事件。退出即清空内存中的记录。

## 原生窗口的能力与边界

EXE 包含 Win32 宿主、单列界面配置和 PXB1 字节码。数值计算由内置虚拟机完成。源码只允许函数定义，必须提供一个单参数 kernel，参数为 Int 或 Float，返回 Int、Float 或 Bool。计算函数不能直接使用 input 或 print。支持标题、输入、按钮、柱图、分页表格和固定的菜单命令，暂不支持用户任意增加窗口或编写菜单事件。

每批最多 32 个数值，合计 800 字符，绝对值不超过 9007199254740991。计算子进程在 Windows Job 中运行，最多 500,000 步、4 秒、256 MiB 进程内存，任务无法建立时拒绝执行。界面宿主读取用户选定的文件，仅向计算程序传入名为 values 的数值数组。审计导出含 UTC 时间、事件、成功标志、读数条数、步数、预算和字节码摘要，不记录输入内容或路径。审计文件由用户保管，可被修改。内置摘要用于检测数据损坏，不验证发布者，软件未做代码签名。请只使用可信的源码、数据库与可执行文件。

命令行示例（在工具包根目录运行，输出文件须尚不存在）

    .\pxvm.exe window workspace\deviation.px workspace\deviation.layout.json MyApp.exe
    .\MyApp.exe --batch workspace\readings.csv result.json audit.json
    .\pxvm.exe run workspace\readings.px --csv workspace\readings.csv
    .\pxvm.exe run workspace\readings.px --sqlite sample.sqlite

窗口导入支持 UTF-8 CSV 单列（可含 value 表头）或 value,result 两列、JSON 数字数组或含 value 的对象数组。CSV 和 JSON 上限 64 KiB。SQLite 需要系统自带的 winsqlite3.dll，本地 .sqlite 文件最多 16 MiB，按 rowid 顺序读普通表 readings 的数值列 value。只支持此固定查询。可用已有 SQLite 工具建一个测试库

    CREATE TABLE readings (value REAL NOT NULL);
    INSERT INTO readings VALUES (94.9),(95),(100),(105),(105.1);

命令行的 --csv 和 --sqlite 通过 table 传入记录数组，见 workspace/readings.px。--input 仍读取具名 JSON 授权。网络数据沿用 interpret 或 compare 的 --api URL，由宿主指定返回 JSON 的 HTTPS 地址或本机 127.0.0.1 HTTP 地址，程序通过 input("net.api") 使用响应值。窗口计算函数没有数据库连接和网络接口。

## 从第一个断点开始

完整解压到可写目录，双击 ProjectX-Studio.exe。保留同目录的 pxvm.exe 和 workspace 文件夹。Windows x64 下使用 .NET Framework 4.8 的 WPF 桌面环境。无需安装 Go、Python、Node.js 或启动本地网站。程序未经商业代码签名。

1. 初次打开的是 workspace/main.px。按 Ctrl + Enter，控制台应显示“线路 10 产量 240”。
2. 单击第 6 行左侧行号，再按 F5。虚拟机在加法执行前暂停。首次命中时，右侧变量面板显示 row、lines 和 total，total 的值为 0。
3. 按 F10，下一行可以看到 total 已变为 30。按 Shift + F11 回到主程序。再次单击第 6 行取消断点，按 F5 继续到结束。
4. 点击左侧 deviation.px，打开右上方“构建发布”，选择“离线应用”。点击控制台旁的“打开输出目录”，双击新生成的 HTML。输入 94.9、95、100、105、105.1，预期得到 true、false、false、false、true。使用逗号或空格分隔。

## 调试两个文件组成的程序

1. 展开 workspace 下的 meter。打开其中的 main.px，将光标放到 meter.offset 的 offset 上按 F12，编辑器会打开 measure.px。
2. 光标放在第 3 行 return 上，按 Shift + F9，输入 reading > 100，确定。点右侧“监视 +”，输入 reading - base 后确定。
3. 点“项目调试”，选 workspace\meter\project.json。控制台先显示 95 5 和 100 0。到 107 时，measure.px 第 3 行暂停，变量区显示 reading 为 107、base 为 100、差值为 7。
4. 按 F5 继续，控制台最后显示 107 7。请先保存项目中所有模块，检查并更新锁。桌面调试不提供外部输入授权，只调试自己信任的项目。

条件必须返回布尔值。监视每行一个，最多 12 个，每条最多 512 个 UTF-8 字节，下一次暂停时更新。允许 len、abs、sqrt、type、int、float 等只读计算。变量超出作用域时监视项显示不可用，条件求值错误会停止调试。命令行可运行 pxvm.exe debug-project workspace\meter\project.json，逐行发送以下两条 JSON。每次恢复都需重新提交要保留的断点和监视。

    {"cmd":"continue","points":[{"file":"measure.px","line":3,"condition":"reading > 100"}],"watches":["reading - base"]}
    {"cmd":"continue"}

## 用自己的函数生成界面

打开 workspace\deviation.px，点左侧“界面设计器”，载入 workspace\deviation.layout.json。拖动画布上组件名称可调整顺序，也可从左侧添加已移除的组件。修改标题、说明、初始数据、按钮、列名或配色，点“保存布局”以便下次载入。布局与 .px 源码分开保存。画布使用示意数据。

点“导出 HTML”，打开输出目录中的新 HTML。在浏览器中，程序会用实际编译的 Wasm 计算。默认输入的 5 个值中只有 94.9 和 105.1 超过范围。每次输入 1 至 32 个数值。初始数值会写入 HTML，请勿填入敏感信息。只支持单列、单参数数值 kernel，必须保留输入、按钮和至少一个结果组件。导出文件不需要网络和本机 PXVM。命令行等效示例为

    .\pxvm.exe design workspace\deviation.px workspace\deviation.layout.json demo.html

## 验证 AI 生成的单文件候选代码

打开 deviation.px，点“AI 代码助手”。不使用模型时，直接粘贴或复制原文到右侧即可。“复制需求与源码”默认仅包含当前文件，选中复选框会加入其他所有已打开的源码，包括未保存的编辑。请在分享剪贴板内容前检查是否包含私密信息。

如果已有可信的本机模型服务，填写监听端口和准确的模型 ID，点“预览并请求生成”。确认后，Studio 将按非流式 chat/completions 格式发送列出的文本到 http://127.0.0.1:端口/v1/chat/completions。默认端口 11434 只是可修改的示例。无自动发现、无密钥、无代理和重定向，请求可取消，超时 90 秒。服务本身可能连接外网，确认前请检查其配置。工具包不含模型。回复仅填入候选框，仍需手动审查和验证。

把外部 AI 返回的完整单文件源码粘贴在右侧，也可点“复制原文到右侧”试用。附加测试可填写

    assert(kernel(105.0) == false)
    assert(kernel(105.1) == true)

“审查并验证”先用两套编译器核对候选，再将测试追加到候选结尾，对照执行普通和优化版本。验证会执行代码，使用零输入授权的 Windows Job，仍需自行审阅。候选和测试合计最多 18,000 个 UTF-16 单元。通过后点“在新标签打开”，原文件保持不变。修改候选或测试后需再次验证。对照结果一致不能证明程序与原文等价，也不能覆盖未经测试的业务情况。

## 编辑与项目

停止输入后会自动静态检查，不执行源码。点击提示可定位常规单文件错误。带锁项目按磁盘内容检查，未保存时请先保存并核对锁。补全和定义跳转按词法与清单信息匹配，复杂作用域仍需参考编译结果。

| 操作 | 用法 |
|---|---|
| 新建工作目录 | 新建项目会在选定的父目录下建立带时间戳的文件夹和 main.px，适合单文件入门 |
| 资源管理器 | 选择目录，展开子目录，单击 .px 文件打开。默认每层列出至多 250 个子目录和 500 个源码文件，不递归展开链接目录 |
| Ctrl + N / O / S | 新建、打开、保存 UTF-8 源码。圆点表示修改尚未保存。外部修改冲突时请另存 |
| Ctrl + Shift + S | 另存为 .px |
| Ctrl + Tab / W | 切换标签、关闭当前标签。可用滚轮滚动标签栏 |
| Ctrl + Space | 根据前缀和光标位置建议局部变量、参数、类型、函数和模块别名后的导出函数。回车或 Tab 接受，Esc 关闭 |
| Ctrl + K | 静态检查，常规单文件错误会高亮对应行 |
| F12 | 光标放在函数名上，跳到当前源码或导入模块的函数定义 |
| Shift + F9 | 为当前行设置条件断点，清空条件可改为普通断点 |
| F1 | 打开使用帮助 |

单文件操作读取当前编辑内容的临时快照，结束后清理。运行中的文件暂时只读，可以切换到其他标签继续编辑。临时文件并非自动保存，关闭程序前请保存自己的代码。单文件按 512 KiB 限制打开，编辑器暂不打开超过 6,000 字符的单行，编译器另有自身限制。

## 执行方式

- “运行”或 Ctrl + Enter 使用 Windows Job 和零输入授权策略，预算 500,000 步，超时 4 秒。不能直接读取外部数据。该限制不能代替完整隔离环境。
- “解释运行”直接解释语法树。“调试”运行 PXVM 字节码，二者在单独的 pxvm.exe 进程内执行，未启用 Windows Job。仅对可信源码使用。桌面宿主对单次连续工作设置 25 秒超时，暂停等待不计入。
- F5 开始或继续。无断点时先停在第一条可执行指令。有断点时运行到命中，若只标记注释或未执行的路径，程序可能直接结束。F9 切换当前行断点。F10 单步跳过，F11 单步进入，Shift + F11 跳出，Shift + F5 停止。
- 调试按源码行和控制流暂停。每次循环能重复命中，控制流可能回到较小的行号。右侧显示当前可见的至多 80 个变量及调用栈，长值会被截断。断点属于当前会话，不会持久化。单文件用 F5，多个模块用“项目调试”。暂不支持编辑运行中的变量或切换历史栈帧。
- 新命令 pxvm debug FILE.px 按行接收 JSON 并输出 JSON 事件。第一行及每次暂停后，发送 {"cmd":"continue","lines":[6]} 或使用 into、next、out、stop。lines 是本次恢复的完整断点集合。断开标准输入即结束调试。

## 构建发布

单文件产物写入对应源码旁的 build 目录，未保存文件使用当前项目目录。输出名包含时间戳，不覆盖同名文件。构建不会自动上传或对外发布。

| 菜单 | 产物及限制 |
|---|---|
| 编译字节码 | Go 参考编译器生成 .pxb |
| 自举前端编译 | Project X 前端生成 .pxb，最多 18,000 个 UTF-16 单元并受编译预算约束 |
| 优化字节码 | 经 IR 常量折叠后生成 .pxb |
| WebAssembly | 生成 .wasm，要求单参数数值入口 kernel |
| Windows 应用 | 原生 Win32 窗口，内嵌 PXVM 和 PXB1，生成单个 .exe |
| 离线应用 | 生成嵌入 Wasm 的独立 HTML，默认测试输入为 0，不打包编辑器或用户数据 |
| 多模块项目 | 选取 workspace/modules/project.json，按磁盘文件和 px.lock.json 校验并链接。需提前保存修改。更改模块后必须先审查并按项目规则更新锁 |

Wasm 与 HTML 适用于显式标注参数和返回值的数值函数。普通带 print、discover 或集合的程序请用字节码目标。Windows 应用目标打开界面设计器，点“生成 EXE”即可。命令行可运行 pxvm.exe app workspace\curve.px new.html，详见 WASM.md。旧网页工具版本仍为 1.6。

## 从源码构建

完整源码包需在 Windows x64 新目录中构建，使用 Go 1.26.4、.NET Framework 4.8 自带的 C# 编译器与 WPF 程序集、Python 3 和 Node.js 24。在项目目录依次执行

    .\build-windows.ps1
    node verify.js
    python verify_window.py

verify_window.py 用 Python 标准库检查独立窗口、权限、导入导出、数据库和回环 API。Studio 自测的模型接口使用模拟服务，不需要外部网络。

桌面源代码在 ide 目录中，单独构建界面可运行 .\ide\build.ps1，需先确保输出文件不存在。test17.js 检查调试协议、作用域、循环断点、HTML 与 Wasm 一致性，并运行隐藏的 WPF 窗口测试。测试依赖原始 workspace 示例，因此请在干净的源码目录运行。test18.js 复核条件断点、监视表达式、项目源码位置和导出校验。可另运行 python verify_ui.py 复核旧浏览器版，python verify_designer.py 复核新设计器生成的离线程序，两项均需 Playwright 和 Chrome。
