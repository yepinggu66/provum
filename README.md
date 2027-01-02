# Provum V2.1 — Impact Preview

**[Try the 60-second Browser Playground](https://provum.weixiayu.com/)**

**AI writes. Provum verifies. You decide.**  
*Replay AI-generated refund rules against 1,000 synthetic orders before shipping.*

The overview opens in Chinese for Chinese browser locales and English otherwise. Switch languages at the top, compare thresholds and export all changed decisions. Open **View rule & demo signing** for the selected policy, or **Workbench** to resume your editor.

The [demo generator](examples/provum/gen_refund_history.js) assigns every label using the v1 rule. Match measures agreement with v1, including reasons. It cannot establish that a refund is correct. Dollar amounts are order face values. The default minimum match is 80%. A $375 threshold gives 79.1% and must fail verification. A $400 threshold gives 81.5% and meets this demo requirement. Browser signing uses a local session key and has no effect on live orders.

> Status: V2.1 Impact Preview. Interactive threshold sliders with live financial impact, 60-second guided 8-act story demo (`▶ 60s Story`), capability declarations, step budgets, structured diagnostics, history replay (`verify` / `diff`), Ed25519 signed releases (`provum seal --approve`), and deterministic cross-engine verification (`provum audit`) work today across both JS and Go engines. Provum has not had an independent security audit.

## Why a language for AI-generated logic

Models can now write business rules faster than people can review them. The hard part is no longer writing the rule. It is knowing, before it runs, what the rule is allowed to read, how long it may run, whether it changes past decisions, and who approved it. General-purpose languages were designed for humans and leave those questions to surrounding tooling. Provum puts them in the language itself: a program declares the inputs it may read and the step budget it may spend, the compiler rejects undeclared inputs before execution and returns machine-readable diagnostics with fix hints that a model can act on, and execution is deterministic so the same program and inputs always produce the same result. Provum grew out of Project X 1.9.0, whose compiler, bytecode VM, self-hosting compiler and signing tools are the base it builds on.

## Syntax

```provum
# refund_ok.pv - demo refund rule
allow input("refund.history")
budget steps 200000

fn decide(o: Object) -> String {
    if o.amount > 500 { return "REVIEW AMOUNT" }
    if o.days > 30 { return "DENY WINDOW" }
    return "APPROVE OK"
}
let case = input("refund.history")
print(decide(case))
```

- `allow input("name")` declares an input the program may read. If the file has a declaration header and calls an `input()` that was not declared, compilation fails with `E_CAP_UNDECLARED`. A declaration can only narrow what the host grants; it never widens it.
- `budget steps N` (1 to 500,000) sets the deterministic step limit for the run. Exceeding it stops the program with `E_BUDGET_STEPS`.
- `allow` and `budget` are contextual keywords. They are declarations only at the top of the file, so existing code such as `let budget = 5000` keeps working unchanged.
- `discover ... where ... minimize|maximize` is inherited from Project X and searches a finite list.
- `verify <fn> over input("<capability>") against "<field or dataset.jsonl>" require pass >= N%` replays every historical record through `fn` and reports the pass rate. `diff <fn> ... baseline "<file.pv | file.pvb>"` runs the baseline and the candidate on the same records and classifies each change as unchanged, stricter, looser, to_manual_review or other_change. Both are contextual statements handled before compilation, so the compilers are unchanged.

## Verified properties of the toolchain

These numbers come from the Project X 1.9.0 base and are re-checked by the test suite in this repository:

- **523-line self-hosting compiler.** `native/boot/compiler.px` is written in the language itself. The seed, stage 1 and stage 2 compilers produce byte-identical output: 60,032 bytes, SHA-256 `f3874d0abba3db62afbef67ba8f635584b2d8e74b9752db7db39ae4b31aff992`.
- **127 cross-engine parity programs.** 127 programs compile to identical bytecode across the JavaScript, Go and self-hosted compilers (`test11.js`).
- **407-byte WebAssembly module with zero imports.** This is a proof for a scalar kernel (`scalar/curve.px`, one numeric argument). The Wasm backend does not compile general business rules.
- **Zero third-party dependencies.** The Go engine uses only the Go standard library; the JavaScript engine uses only Node.js built-ins.

## Quickstart

Requires Node.js. The Go engine additionally requires Go.

```bash
# Check a program: header, capabilities, compilation
node provum.js check examples/provum/refund_ok.pv

# Run it with host-granted inputs
node provum.js run examples/provum/refund_ok.pv --input examples/provum/refund.grants.json

# An undeclared input is rejected before execution, with a fix hint
node provum.js check examples/provum/refund_bad.pv --diag json

# A step budget stops an endless loop
node provum.js run examples/provum/loop.pv --diag json

# Existing Project X programs run unchanged
node provum.js run examples/planning.px

# Go engine (the binary must be named "provum")
cd native && go build -o ../provum-go . && cd ..
cp provum-go /tmp/provum && /tmp/provum check examples/provum/refund_bad.pv --diag json
```

Example diagnostic from `refund_bad.pv`:

```json
{
  "code": "E_CAP_UNDECLARED",
  "severity": "error",
  "line": 11,
  "col": 19,
  "message": "input \"customer.email\" is used but not declared",
  "hint": "remove input(\"customer.email\") or add: allow input(\"customer.email\")",
  "fix_hint": "remove input(\"customer.email\") or add: allow input(\"customer.email\")"
}
```

Exit codes: 0 success, 1 diagnostics contain errors, 2 usage error.

## Tests

```bash
node verify.js                 # existing Project X regression suite (JS part)
cd native && go test ./... && go build -o ../provum-go . && cd ..
PXVM=$PWD/provum-go node verify.js   # full suite including native cross-engine tests
node test-provum.js            # Provum Day 1 tests (JS engine, and Go engine if provum-go exists)
node test-provum-verify-diff.js   # Provum Day 2 verify/diff tests, JS vs Go parity
node test-provum-seal-audit.js    # Provum Day 3 keygen/seal/audit tests, JS <-> Go cross-verification
node provum.js verify examples/provum/refund_v2.pv
node provum.js diff   examples/provum/refund_v2.pv
node provum.js keygen --out /tmp/reviewer
node provum.js seal   examples/provum/refund_v2.pv --approve --approver "Pinggu" --key /tmp/reviewer.private.pem --out /tmp/v2.pvb --receipt /tmp/v2.receipt.json
PROVUM_CLI=1 ./provum-go audit /tmp/v2.receipt.json --pub /tmp/reviewer.public.pem --pvb /tmp/v2.pvb --history examples/provum/refund_history_1000.jsonl --baseline examples/provum/refund_v1.pv
```

## Limitations

- `budget mem` is not part of the V2.0 launch and is rejected with `E_BUDGET_MEM_UNSUPPORTED`; only `budget steps` is enforced.
- Provum CLI diagnostics show an English message (with the original engine message in parentheses) and a `fix_hint`; the underlying engine messages remain Chinese.
- The Wasm backend only supports scalar kernels.

## License

[MIT](LICENSE) © 2026-2027 Yongping Ye (Pinggu). The original Project X README is kept as [README.projectx.md](README.projectx.md).
