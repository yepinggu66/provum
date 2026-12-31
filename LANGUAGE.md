# Project X 1.6 ｜ 语言参考

## 文本、作用域与类型

使用 UTF-8、英文关键字、英文标点。名称区分大小写，支持Unicode 字母或下划线开头，后续也允许组合标记和 ASCII 数字。用 # 或 // 写行注释。字符串使用双引号和 JSON 转义。相邻语句可换行或使用分号，不需要在右花括号前加分号。表达式可跨行。换行后若出现可继续前一个表达式的符号，如减号或左方括号，建议在前一行显式写分号。return 与返回表达式在同一行开始。

    let x = 2
    let rate: Float = 0.25
    let title: String = "样例"
    let ready = true
    let item: Any = null
    item = {name: title, values: [x, rate]}
    print(item.name, item.values[0])

let 在当前块声明变量，同一作用域不能重复声明。省略注解时固定为初值的运行时类型；Any 接受任意值。块内可遮蔽外层变量，赋值更新最近的已有变量。函数与变量分属不同命名空间。仅顶层可声明函数，允许先调用后定义。函数能读写全局变量，不访问调用者局部变量。函数无显式返回则返回 null。参数、返回值缺省类型为 Any。显式 Float 不自动接收 Int，请用 float 转换。容器不约束元素类型。

| 类型 | 说明 |
|---|---|
| Int | 绝对值不超过 9007199254740991 的安全整数 |
| Float | 有限双精度数，带小数点或指数的字面量为 Float |
| Bool、Null | true、false、null。条件必须为 Bool |
| String | 长度和索引按 Unicode 码点计算，内部诊断列按 UTF-16 位置 |
| Array | 有序；索引从 0 开始，不允许负数，push 和拼接返回新数组 |
| Set | 通过 set 创建，允许 Int、String、Bool、Null，移除重复，迭代保留插入次序 |
| Object | 字段名使用标识符，通过点号或字符串下标访问，不可直接修改字段 |

## 运算与控制流

优先级从低到高为 ||，&&，== !=，< <= > >= in，+ -，* / %，一元 - !，调用与索引。逻辑运算短路。+ 可拼接同类字符串或数组。/ 总返回 Float。% 的符号跟随被除数。数值相等按数值比较，数组、集合、对象相等按同一实例比较。in 对数组检查元素，对集合检查成员，对对象检查字段名，对字符串检查子串。

    fn even(n: Int) -> Bool { return n % 2 == 0 }
    for n in range(10) {
        if !even(n) { continue }
        if n > 6 { break }
        print(n)
    }

支持 if / else if / else、for 名称 in 序列、while 条件、break、continue、return。语句块须有花括号。数组、集合和字符串可迭代。

## 标准函数

- print、str、type、assert(condition, optionalMessage)。
- int 向零截断，float 转换数值，不能把字符串作为数字解析。
- len、range(stop)、range(start, stop, step)、push、keys、sort。range 不含终点，允许负步长。sort 支持数值或同类字符串，返回新数组。
- set、intersect、union、difference。建议通过 len(difference(候选, 行)) == 0 判断行是否含全部候选。
- abs、pow、sqrt、log（自然对数）、sin、cos（弧度）、round(x, decimals)。round 支持 0 至 12 位小数，结果类型为 Float。sum、mean、min、max 接收一个数值序列。

## 有限搜索

    discover winner for x in range(1, 11)
        where x % 2 == 0
        minimize abs(x - 7)
    print(winner.value, winner.score)

上例 6 和 8 同分，取较早出现的 6。可以省略 where。目标为 minimize 或 maximize，得分必须是有限数值。逐个遍历候选，约束返回 false 时跳过评分。没有合格候选时报错。结果为 Object，包含 value、score、checked、feasible。checked 包含被约束过滤的项。仅保证在给定有限候选内按本次计算结果比较；含全局赋值等副作用的目标函数会受遍历次序影响。建议目标函数保持纯计算。运行摘要最多保留 50 次搜索记录。

## 编译与检查

默认引擎 PXVM 先检查名称、调用参数数量和可确定的类型，再编译为指令。例如检查 let n: Int = "1" 会直接报告类型不匹配。Any、容器元素类型、下标范围、函数是否在所有路径返回值、部分内置函数参数和全局变量初始化顺序仍可在运行时导致错误。

编译器会检查未调用的函数和普通 if 分支。常量 true || ... 与 false && ... 的右侧只做语法解析，不生成指令。AST 解释器仅对实际执行的路径做运行时检查。因此编译器可能拒绝旧解释器可以运行的程序。旧程序可先使用 interpret 命令检查实际输出。

## 限额与诊断

源程序上限为 131072 个 UTF-16 单元、30000 个词法单元。容器或字符串长度上限 20000，复合值与累计输出另有限额。两种引擎默认各有 500000 步预算，计数方式不同，用户函数同时最多 100 层。源文件诊断提供文件名、行列、原句和指示符。字节码运行错误显示编译时记录的行列，文件级错误默认指向 1:1。执行失败不会返回尚未完成程序的缓冲输出。限制不构成操作系统隔离。

## 从 0.7 起按名称读取输入

input("case") 只查询本次执行显式传入的 grants 的自有字段。键以小写英文字母开头，可含小写字母、数字、点、下划线和短横线，最长 64 个字符。键不解析为路径。缺少授权时引发运行错误。两种引擎采用相同检查。兼容说明：input 现已成为内置函数，原先定义同名函数的源码需要改名。

JSON 数组与对象转为语言 Array 和 Object。安全整数映射为 Int，非整数有限数值映射为 Float，空值为 Null。字符串、布尔值同名映射。输入嵌套最多 24 层，单次运行累计最多读取 20000 个节点。每个顶层授权键首次读取时转换并在本次执行期间复用。同一授权键下的所有字段都可以被脚本访问，因此宿主应先筛选必要字段。

    const V = require("./pxvm");
    const bytes = V.encode(V.compile('print(input("case").value)'));
    const run = V.prepare(bytes);
    console.log(run({grants:{case:{value:42}}}).output);

prepare 首次解码并验证，后续每次创建新的变量、调用栈和授权上下文。模块导入在构建期通过 bundle 清单完成，不在语言运行时查找文件。

## 0.10 命名空间

在 project.json 的 imports 中以别名声明确切版本的模块，并使用 alias.function(args) 调用 exports 中列出的函数。模块标识和导入别名使用 ASCII 字母开头的字母数字下划线名称，导出函数可使用中文标识符。模块内可以直接使用本地函数名。名称前缀 __pxm 保留。项目模式下 input 参数必须是 requests 中列出的资源字面量。参见 project 目录的完整示例。
