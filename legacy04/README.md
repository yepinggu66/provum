# Project X · Discovery V0.4

## 从这里开始

解压后双击 Discovery04.html。它是独立离线实验页，可切换场景、拖动采样点、输入公式、读取单列 CSV 并导出对照结果。界面默认使用第二轮确认规则。修改页面公式只影响演示与导出，不修改已封存的测试数据。没有联网、PLC 通信或控制输出。本项目仅用于计算实验，不能用模拟结果证明设备安全或真实工况有效性。

完整搜索使用 Node.js，附 Python 命令行入口。复验环境 Windows、Node.js 24.15.0、Python 3.12.2，无第三方运行依赖。仅 verify_ui.py 单独需要 Playwright 和 Chrome。以下命令在解压目录运行。输出文件和实验目录须使用新名字，防止覆盖旧结果。

    python -B discovery.py test
    python -B discovery.py filter readings.csv my-output.csv
    python -B discovery.py filter readings.csv custom.csv --formula "avg(x,b)" --always
    python -B discovery.py experiment my-run
    python -B discovery.py filter readings.csv rerun.csv --lock my-run/followup/lock.json

输入 UTF-8 单列数值，表头可为 reading，最多 10 万行、3 MB。导出 active=1 表示调用候选公式。输出含 index、reading、v02、v03、v04、active。真实输入没有真值，程序不会推断实际准确率。

## 研究程序

research.px 是本轮实际配置。复制后通过 --program 加载。seed 为随机种子，rounds 为搜索代数，budget 为每代通过去重的公式数，trials 为配对次数，max_nodes 为函数节点上限。transition 为突变后三点误差权重，complexity 为每个运算节点惩罚。tolerance 为可接受的相对误差回退，本轮自定 0.01。控制参数只用于实验。启动另一轮时可以用 --memory results/memory.json 导入候选，必须将新种子与记忆库种子至少错开 5000，另请主动避免与历史实验的测试种子重合。新实验结果在新目录，不改包内报告。build.js 生成的报告是本次快照，有本轮专用文案，不能用它替代对其他实验数据的重新解释。

表达式可用 x 当前读数、y 前一次、z 前两次、p 上一次候选输出、b 冻结的 V0.3 自适应输出、v 冻结的 V0.2 公式、s 慢速平滑。初始化历史值为首个读数。avg(a,b) 取平均，fast(a,b) 取 0.75a+0.25b，med(a,b,c) 取中位数。near2、near5、near10 各有四个参数，两输入之差的绝对值不超过对应阈值时返回第三项，否则返回第四项。语言只编译受限表达式树到闭包，不运行任意用户脚本。

## 方法与边界

1. v03.js 是上一版的核心和数据生成器，frozen03.json 保存先前选中的树。previous.json 保存旧结果，用于核对 12 项动态融合 RMSE。新实验用另一批种子。候选可以调用旧算法，也可以直接使用观测与自身历史。公式生成使用符号搜索，没有重新调用大模型。
2. 第一轮共 5 次配对，每组每次 6 代 × 36 条。每对使用相同的首轮公式与数据。进化组从排名前十的父代出发交叉、替换子树、生成条件分支、加权组合或重新探索。对照组继续随机生成。结构规则合并对称参数、重复中位数、相同条件分支和部分线性等价表达式。再用一条模拟信号及额外探针按 7 位小数排重。探针相同不代表数学等价，可能误删。没有证明算法新颖性。实际评分预算相同，运算时间不一定相同。
3. 每次使用 36 条训练序列及 45 条验证序列，训练前六名参加验证。每组得到 5 个入选者，再用 90 条独立校准序列选择固定公式。分数为总体 RMSE 加 0.15 倍突变窗口 RMSE 加 0.0006 倍节点数。真实模拟信号的相邻变化绝对值超过 6 时，取该点及后两点的并集，跳过开头 5 点。这是误差指标，不是响应时间。校准时自动登记预期改进的方向和工况。先封存假设再生成首批 1200 条测试序列。测试真值与场景标签不进入在线估计。
4. 首轮进化组总体结果不满足要求，详见 results/report.json。根据它暴露的尖峰与阶跃冲突，开发者新增“等待一个读数确认”的约束，再由程序生成 47 个表达式 × 35 个阈值配对，共 1645 组。前一读数与更早读数差至少 jump，当前读数和前次相差至多 agree，当前及前次均位于较早读数的同一侧时，候选才生效。其他时刻输出 b。该规则只用已经到达的数据，允许一次采样延迟。公式是搜索得到的，确认结构是人为设计的。
5. 第二轮使用新种子，80 条训练序列选至多 20 名，400 条验证序列确认。每类相对 V0.3 回退不超过 1%，突变窗口全部改善。按各类平均降幅 + 0.25 × 最差突变降幅 − 0.00015 × 运算数排序，若无合格者回到 b。锁定后使用 1200 条新序列测试，又以同一规则重测 10 批各 1200 条。十批仅改变测试数据，没有重复训练。每批均包含常规 400 条、强化 400 条、连续切换 200 条及模拟服务器 200 条。前两组四种子工况等量。所有序列来自合成生成器，服务器请求量与张力不同量纲。服务器未参与训练校准。正降幅表示误差降低。每批要求所有分项回退不超过 1%，且四组突变后三点误差下降。实际并非每项都改善。
6. 确认公式为 avg(x,b)，jump=11，agree=6。阈值和信号幅度相关。10 批常规总体平均降幅 0.409%，阶跃约 2.021%，尖峰约 -0.503%。强化总体 0.127%，连续切换 0.411%，服务器 -0.419%。改善幅度有限，不建议直接替代所有 V0.3 应用。10/10 是指定容差下通过的批次数，不能当作 100% 准确率。

## 复核文件

- results/history.csv、generations.csv、validation.csv、reject.csv 记录全体候选、血缘、每代成绩、验证、各类排重数量。memory.json 为可复用库。frozen.json、plan.json 为筛选和假设，scores.csv、hypotheses.csv、perTrial.csv 为独立测试。
- followup/hypotheses.csv、validation.csv、lock.json 保存追加实验的全候选、验证和锁定值。scores.csv、paired.csv、repeat.csv、stress.json 为分项误差、逐序列、10 批结果与汇总。
- search.js、evaluate.js、confirm.js、stress.js 依次负责搜索、假设检验、确认规则与跨批复测。expressions.js、replay.js、cli.js 负责语言和逐点计算。discovery.py 为 Python 调用入口，底层仍使用 JavaScript。
- test.js 核对旧模型、等价、非法输入、未来信息隔离、预算和复测结果。verify_ui.py 额外检查浏览器和 CSV 一致性。
