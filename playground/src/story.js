"use strict";
(function (global) {
  const api = global.ProvumPlayground;
  const FILES = global.__provumFiles || {};

  function textOf(name) {
    const hit = FILES["/playground/" + name] ?? FILES[name];
    if (hit == null) throw new Error("missing embedded file " + name);
    return typeof hit === "string" ? hit : new TextDecoder().decode(hit);
  }

  const ACTS = [
    {
      id: "ai-draft",
      window: "0–5s",
      durationMs: 5000,
      title: "AI drafts a new refund rule",
      caption: "An AI assistant proposes refund_bad.pv — look closely at line 11, where it tries to read customer.email.",
    },
    {
      id: "cap-block",
      window: "5–12s",
      durationMs: 7000,
      title: "Compiler rejects unauthorized PII read",
      caption: "Before a single line runs, Provum catches undeclared input(\"customer.email\") with E_CAP_UNDECLARED and a fix hint.",
    },
    {
      id: "fix-verify",
      window: "12–20s",
      durationMs: 8000,
      title: "Fix the rule & pass static check",
      caption: "Applying the clean candidate (refund_v2.pv) removes the unauthorized PII read and passes capability & syntax checks.",
    },
    {
      id: "replay-1000",
      window: "20–30s",
      durationMs: 10000,
      title: "Replay 1,000 historical orders",
      caption: "Deterministic VM replays all 1,000 embedded past orders in milliseconds (max 99 / 200,000 steps) against refund_v1.pv.",
    },
    {
      id: "impact-diff",
      window: "30–40s",
      durationMs: 10000,
      title: "185 decisions flipped · 126 to manual review",
      caption: "Impact Preview surfaces exact business exposure: $70,602.29 total affected, $5,515.49 looser payout, $43,880.56 routed to review.",
    },
    {
      id: "live-slider",
      window: "40–48s",
      durationMs: 8000,
      title: "Live threshold simulation ($400 -> $250)",
      caption: "Tightening the amount threshold from $400 to $250 instantly recomputes all 1,000 orders -> 341 flipped ($120,611.09 impacted).",
    },
    {
      id: "seal-sign",
      window: "48–55s",
      durationMs: 7000,
      title: "Human approves & seals Ed25519 receipt",
      caption: "Restoring the approved $400 rule, the reviewer signs a verifiable PROVUM-RECEIPT-1 bound to bytecode + dataset SHA-256.",
    },
    {
      id: "tamper-fail",
      window: "55–60s",
      durationMs: 5000,
      title: "Tampered copy immediately fails audit",
      caption: "Altering verify.passed by +1 on an in-memory copy breaks the Ed25519 signature -> FAIL: E_AUDIT_BAD_SIGNATURE.",
    },
  ];

  // Headless metadata exposed for automated tests
  api.storyMeta = {
    totalDurationSec: 60,
    acts: ACTS.map(a => ({ id: a.id, window: a.window, durationMs: a.durationMs, title: a.title })),
  };

  if (typeof document === "undefined") return;
  const bar = document.getElementById("story-bar");
  const startBtn = document.getElementById("step-story");
  const codeEl = document.getElementById("code");
  const fileEl = document.getElementById("file-name");
  if (!bar || !startBtn || !codeEl) return;

  let active = false;
  let playing = false;
  let idx = 0;
  let timer = null;

  function clearTimer() {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  }

  function clickIf(id) {
    const el = document.getElementById(id);
    if (el) el.click();
  }

  function clickTab(tabName) {
    const btn = document.querySelector('#tabs button[data-tab="' + tabName + '"]');
    if (btn) btn.click();
  }

  function setPresetButton(fileName) {
    const btn = document.querySelector('#presets button[data-file="' + fileName + '"]');
    if (btn) {
      btn.click();
    } else {
      codeEl.value = textOf(fileName);
      if (fileEl) fileEl.textContent = fileName;
      codeEl.dispatchEvent(new Event("input"));
    }
  }

  async function runAct(n) {
    idx = Math.max(0, Math.min(ACTS.length - 1, n));
    const act = ACTS[idx];
    renderBar();

    switch (act.id) {
      case "ai-draft": {
        setPresetButton("refund_bad.pv");
        clickTab("diag");
        const panelDiag = document.getElementById("panel-diag");
        if (panelDiag) {
          panelDiag.innerHTML =
            '<div class="card"><span translate="no" class="badge notranslate">AI CANDIDATE</span> <strong>refund_bad.pv loaded</strong>' +
            '<div class="note" style="margin-top:6px">Look at line 11 in the editor: the AI-generated rule calls <code translate="no" class="notranslate">input("customer.email")</code> without declaring it in the capability header.</div></div>';
        }
        break;
      }
      case "cap-block": {
        setPresetButton("refund_bad.pv");
        clickIf("step-check");
        break;
      }
      case "fix-verify": {
        clickIf("step-fix");
        break;
      }
      case "replay-1000": {
        setPresetButton("refund_v2.pv");
        clickIf("step-vd");
        break;
      }
      case "impact-diff": {
        setPresetButton("refund_v2.pv");
        clickTab("impact");
        break;
      }
      case "live-slider": {
        setPresetButton("refund_v2.pv");
        clickTab("impact");
        const slider = document.getElementById("imp-amt");
        if (slider) {
          slider.value = "250";
          slider.dispatchEvent(new Event("change"));
        }
        break;
      }
      case "seal-sign": {
        setPresetButton("refund_v2.pv");
        clickIf("step-seal");
        await new Promise(r => setTimeout(r, 60));
        clickIf("btn-seal");
        break;
      }
      case "tamper-fail": {
        clickTab("seal");
        if (!api.sealSession || !api.sealSession.receipt) {
          setPresetButton("refund_v2.pv");
          clickIf("step-seal");
          await new Promise(r => setTimeout(r, 60));
          clickIf("btn-seal");
          await new Promise(r => setTimeout(r, 250));
        }
        clickIf("btn-bad-receipt");
        break;
      }
    }

    if (playing && active) {
      clearTimer();
      if (idx < ACTS.length - 1) {
        timer = setTimeout(() => {
          if (playing && active) runAct(idx + 1);
        }, act.durationMs);
      } else {
        playing = false;
        renderBar();
      }
    }
  }

  function renderBar() {
    bar.hidden = !active;
    document.body.classList.toggle("story-open", active);
    if (!active) return;
    const act = ACTS[idx];
    const segs = ACTS.map((a, i) => {
      const cls = i < idx ? "done" : (i === idx ? "now" : "");
      return '<button type="button" class="story-seg ' + cls + '" data-act="' + i + '" title="' + a.window + ': ' + a.title + '"></button>';
    }).join("");

    bar.innerHTML =
      '<div class="story-main">' +
        '<div class="story-meta">' +
          '<span translate="no" class="story-pill notranslate">Act ' + (idx + 1) + ' / ' + ACTS.length + ' · ' + act.window + '</span>' +
          '<strong>' + act.title + '</strong>' +
          '<span class="story-cap">' + act.caption + '</span>' +
        '</div>' +
        '<div class="story-actions">' +
          '<button type="button" class="btn" id="st-prev"' + (idx === 0 ? " disabled" : "") + '>Prev</button>' +
          '<button type="button" class="btn primary" id="st-toggle">' + (playing ? "Pause" : (idx === ACTS.length - 1 ? "Replay <span translate=\"no\" class=\"notranslate\">60s</span>" : "Resume")) + '</button>' +
          '<button type="button" class="btn" id="st-next"' + (idx === ACTS.length - 1 ? " disabled" : "") + '>Next</button>' +
          '<button type="button" class="btn" id="st-close" title="Close story bar">×</button>' +
        '</div>' +
      '</div>' +
      '<div class="story-progress">' + segs + '</div>';

    document.getElementById("st-prev").onclick = () => { playing = false; clearTimer(); runAct(idx - 1); };
    document.getElementById("st-next").onclick = () => { playing = false; clearTimer(); runAct(idx + 1); };
    document.getElementById("st-close").onclick = () => { active = false; playing = false; clearTimer(); renderBar(); };
    document.getElementById("st-toggle").onclick = () => {
      if (playing) {
        playing = false;
        clearTimer();
        renderBar();
      } else {
        playing = true;
        runAct(idx === ACTS.length - 1 ? 0 : idx);
      }
    };
    bar.querySelectorAll(".story-seg").forEach(b => {
      b.onclick = () => { playing = false; clearTimer(); runAct(Number(b.dataset.act)); };
    });
  }

  startBtn.addEventListener("click", () => {
    active = true;
    playing = true;
    clearTimer();
    runAct(0);
  });

  api.story = {
    start() { active = true; playing = true; clearTimer(); return runAct(0); },
    goTo(n) { active = true; playing = false; clearTimer(); return runAct(n); },
    stop() { active = false; playing = false; clearTimer(); renderBar(); },
    current() { return idx; },
  };
})(globalThis);
