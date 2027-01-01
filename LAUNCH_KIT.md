# Provum V2.1 — Launch Kit (Day 4–14 Execution Playbook)

> **Brand Claim**: **AI writes. Provum verifies. You decide.**  
> **Live Playground**: `https://provum.weixiayu.com/`  
> **Repo**: `https://github.com/yepinggu66/provum`

---

## 1. Pre-Publish 5-Minute Checklist

1. Run local verification:
   ```powershell
   node build-playground.js
   node test-playground.js
   node test-impact-preview.js
   node test-provum.js
   ```
2. Record a clean **60-second video/GIF** by clicking **`▶ 60s Story`** in `playground/index.html` (no voiceover needed; the 8-act progress bar narrates the entire flow).
3. Push `v2.1-impact-preview` and merge into `main` so `https://provum.weixiayu.com/` deploys the updated single-file `playground/index.html`:
   ```powershell
   cd C:\Users\pingguye\.gemini\antigravity\scratch\Provum-V2.1-ImpactPreview
   git push -u origin v2.1-impact-preview
   ```
4. Verify live URL: open `https://provum.weixiayu.com/`, click **`▶ 60s Story`**, confirm all 8 acts run cleanly with zero console errors.

---

## 2. Hacker News (*Show HN*) Draft

**Title**:
```text
Show HN: Provum – Replay AI-generated rules against 1,000 past decisions before shipping
```

**First Comment (Author Post)**:
```text
Hi HN,

I built Provum because LLMs can now write business rules faster than teams can safely review them. The hard part isn't generating a refund, risk, or pricing rule — it's answering four concrete questions before it touches production:

1. What inputs is this rule allowed to read?
2. Is its execution bounded (no accidental infinite loops)?
3. How many past decisions — and how many dollars — would change compared to our current rule?
4. Who reviewed the impact and signed off on the exact bytecode?

Live 60-second offline browser playground (zero external requests):
https://provum.weixiayu.com/
Click "▶ 60s Story" at the top left for an 8-act walkthrough, or drag the refund threshold sliders yourself.

What you can verify right in the browser:
- Capability gate: `refund_bad.pv` tries to read undeclared `input("customer.email")` -> rejected before execution (`E_CAP_UNDECLARED`) with machine-readable JSON diagnostics and a fix hint.
- Deterministic 1,000-order replay: compares `refund_v2.pv` vs `refund_v1.pv` across 1,000 embedded orders (max 99 / 200,000 steps) and computes exact dollar exposure ($70,602.29 impacted across 185 flipped orders; tighten threshold from $400 to $250 and watch it jump to 341 orders / $120,611.09).
- Signed receipt & tamper test: signs a `PROVUM-RECEIPT-1` in-browser via WebCrypto Ed25519 bound to the bytecode and dataset SHA-256, then mutates an in-memory copy (`verify.passed + 1`) to show `FAIL: E_AUDIT_BAD_SIGNATURE`.

Honest scope & limitations:
- Provum is built on a deterministic bytecode VM (both Go and JS reference engines with 127 cross-engine parity tests and a 523-line self-hosting compiler).
- It has NOT had an independent security audit and should not be treated as a sole OS sandbox for hostile arbitrary code.
- The embedded Wasm demo is currently a scalar-only subset (zero host imports), not full business rules.

Code (MIT): https://github.com/yepinggu66/provum
I'd love blunt technical feedback — especially from teams running automated refund, fraud, pricing, or underwriting rules.
```

---

## 3. X (Twitter) / Reddit (`r/LocalLLaMA`, `r/ProgrammingLanguages`) Short Post

```text
AI writes. Provum verifies. You decide.

Before shipping an AI-generated business rule, Provum lets you:
1) Block undeclared PII reads at compile time (`E_CAP_UNDECLARED`)
2) Replay it deterministically against 1,000 past orders & see exact $ exposure
3) Drag thresholds live and export an offline audit report
4) Sign the exact bytecode + replay hash with Ed25519

Try the 60s single-file browser playground (zero install, zero tracking):
https://provum.weixiayu.com/
GitHub (MIT): https://github.com/yepinggu66/provum
```

---

## 4. 中文社区首发稿（V2EX / 知乎 / 掘金）

**标题**：`开源了我做的 Provum V2.1：让 AI 生成的业务规则在上线前，先回放 1,000 条历史决策并算出影响金额`

**正文**：
```markdown
现在让大模型写一段退款、风控、定价或审批规则只要 3 秒钟，但几乎没有团队敢直接把 AI 写的代码放进生产环境。

真正卡住落地的不是“写不出代码”，而是上线前没人能回答这四个问题：
1. 这段 AI 代码有没有偷偷读取未授权的敏感字段（比如客户邮箱）？
2. 它有没有可能死循环把服务拖垮？
3. 相比线上旧规则，它会翻转多少笔历史订单、多放行或拦截多少钱？
4. 谁审批过这个版本，上线后有没有被偷偷篡改？

所以我把之前做的自举语言 Project X 1.9（523 行三代固定点自举 + 127 个双引擎一致性测试）演进成了 **Provum V2.1 — Impact Preview**。

一句话主张：**AI 创造，Provum 验证，你来决定（AI writes. Provum verifies. You decide.）**

### 60 秒在线体验（单文件离线运行，无需安装）
链接：https://provum.weixiayu.com/  
进入后直接点左上角 **`▶ 60s Story`**，60 秒真实跑完 8 幕（全部调用浏览器内真实编译器与 WebCrypto Ed25519，非假动画）：
1. AI 生成一条新退款规则，暗中读取未声明的 `customer.email`；
2. 编译器在执行前直接拦截（`E_CAP_UNDECLARED`）并给出结构化修复提示；
3. 修正后通过静态检查，确定性回放 1,000 条历史订单（最大 99 / 200,000 步）；
4. **Impact Preview** 直接展示：**185 笔决策翻转、126 笔转人工、涉及金额 $70,602.29**；
5. 实时拖动金额阈值滑块（$400 → $250），立刻看到翻转订单跳至 **341 笔 / $120,611.09**；
6. 审批人一键签发 Ed25519 `PROVUM-RECEIPT-1` 凭证，绑定字节码与数据集 SHA-256；
7. 篡改内存副本中的 1 个数字，审计瞬间报错 `FAIL: E_AUDIT_BAD_SIGNATURE`。

### 坦诚说明边界
- 尚未经过第三方独立安全审计，不能作为隔离恶意代码的唯一操作系统边界；
- 内置 Wasm 目标目前仅覆盖单标量核演示，通用业务规则运行在确定性 PXB 字节码虚拟机中。

MIT 开源仓库：https://github.com/yepinggu66/provum  
欢迎各位开发者拍砖，如果你们团队正在做风控/退款/定价等自动化规则，也非常欢迎聊聊真实场景！
```

---

## 5. Day 8–14 B2B Validation Cold Outreach (Target: 20 Companies -> 10 Interviews -> 1 Paid Pilot)

**Subject**: `Quick question on testing AI-edited refund/fraud rules before shipping`

```text
Hi [Name],

I noticed [Company] runs automated [refund / risk / pricing] rules at scale.

I built an open-source tool called Provum that lets teams replay proposed rule changes (especially AI-assisted edits) deterministically against 1,000+ past cases before shipping — showing exact flipped decisions, dollar exposure, undeclared data access, and a signed audit receipt.

60-second browser demo (no signup): https://provum.weixiayu.com/

Would you be open to a 15-minute chat next week about how your team currently validates rule changes? If useful, I'd be happy to run a free anonymized replay benchmark on one of your historical rule updates.

Best,
Pinggu
```
