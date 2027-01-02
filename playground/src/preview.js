"use strict";
(function (api) {
  // Only vary one value in the shipped v2 preset. Keep the editor independent.
  const cache = new Map();
  function scenario(amount) {
    if (!Number.isInteger(amount) || amount < 200 || amount > 800) throw Error("Invalid threshold");
    if (!cache.has(amount)) {
      const original = api.presets["refund_v2.pv"];
      if (!original.includes("o.amount > 400")) throw Error("Unexpected v2 rule");
      const rule = amount === 400 ? original : original.slice(original.indexOf("allow input"))
        .replace("o.amount > 400", "o.amount > " + amount);
      const result = api.impactPreview(rule, "preview.pv");
      if (!result.ok) throw Error(result.diagnostics[0]?.message || "Replay failed");
      cache.set(amount, result);
    }
    return cache.get(amount);
  }
  api.refundScenario = scenario;
  if (typeof document === "undefined") return;
  const $ = id => document.getElementById(id);
  const root = $("overview");
  if (!root) return;
  const money = n => "$" + n.toLocaleString("en-US", {minimumFractionDigits:2, maximumFractionDigits:2});
  const signed = n => (n > 0 ? "+" : "") + n;
  const escape = s => String(s).replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;");
  let en = !/^zh(?:-|$)/i.test(navigator.language || "en"), amount = 400, filter = "all", query = "", page = 0, report;
  const T = (zh, english) => en ? english : zh;
  const kinds = () => ({
    all:T("全部变化","All changes"), to_manual_review:T("新转人工","To review"),
    stricter:T("收紧","Stricter"), looser:T("放宽","Looser"), other_change:T("原因变化","Reason changed")
  });
  const decisions = {
    "REVIEW AMOUNT":"人工 · 超额", "REVIEW RISK":"人工 · 拒付风险", "REVIEW REPEAT":"人工 · 多次退款",
    "DENY REPEAT":"拒绝 · 多次退款", "DENY WINDOW":"拒绝 · 超期", "APPROVE DAMAGED":"通过 · 破损豁免", "APPROVE OK":"通过 · 常规"
  };
  const decision = v => escape(en ? v : decisions[v] || v);
  function mount() {
    document.documentElement.lang = en ? "en" : "zh-CN";
    $("back-overview").textContent = T("← 返回预演","← Overview");
    root.innerHTML = `
      <header><div class="pv-wrap pv-row">
        <div class="pv-brand"><svg viewBox="0 0 36 36" width="34" height="34" aria-hidden="true"><rect width="36" height="36" rx="10" fill="#103443"/><path d="M10 27V9H21A6 6 0 0 1 21 21H16" fill="none" stroke="white" stroke-width="3.5"/><path d="M15 24L19 28L29 16" fill="none" stroke="#42dfb4" stroke-width="3.5"/></svg>Provum <small>V2.1</small></div>
        <nav><button id="pv-lang">${T("English","中文")}</button><button id="pv-story">▷ ${T("60 秒演示","60s story")}</button><button id="pv-editor">${T("开发工作台","Workbench")} ↗</button></nav>
      </div></header>
      <div class="pv-wrap pv-main">
        <div class="pv-row pv-lead"><div>
          <div class="pv-eyebrow"><i></i> ${T("离线模拟　/　1,000 笔合成订单","OFFLINE REPLAY　/　1,000 SYNTHETIC ORDERS")}</div>
          <h1>${T("退款规则影响预演","Refund policy preview")}</h1>
          <p>${T("比较基准规则 v1 和候选规则 v2。仅回放样例，不触发真实退款。","Compare v1 with a proposed v2 policy. No live refunds or approvals.")}</p>
        </div><nav><button id="pv-json">↓ JSON</button><button id="pv-html" class="pv-solid">↓ ${T("导出完整报告","Export HTML report")}</button></nav></div>
        <div class="pv-grid">
          <section class="pv-dial">
            <div class="pv-row"><h2><label for="pv-slider">${T("人工复核金额阈值","Amount review threshold")}</label></h2>
            <button id="pv-reset">${T("重置","Reset")}</button></div>
            <output for="pv-slider" id="pv-amount"></output><small>USD</small>
            <input type="range" id="pv-slider" min="200" max="800" step="25" value="${amount}">
            <div class="pv-row"><small>$200</small><small>$800</small></div>
            <p>${T("先检查拒付风险和超期破损豁免，再将超过阈值的订单转人工。其他条件保持不变。","After risk and late damage checks, orders above this amount go to review. Other v2 rules stay fixed.")}</p>
            <button id="pv-open">${T("查看本方案源码与模拟签名","View rule & demo signing")} →</button>
          </section>
          <section><div class="pv-row"><h2>${T("方案对比","Compare thresholds")}</h2><small>${T("选择一行切换方案","Select a row to replay")}</small></div>
            <div class="pv-line pv-head"><span>${T("阈值","Limit")}</span><span>${T("人工复核总量","Total reviews")}</span><span>${T("净增","Net")}</span><span>${T("变化","Changed")}</span><span>${T("匹配率","Match")}</span></div>
            <div id="pv-options"></div>
            <p id="pv-base"></p>
          </section>
        </div>
        <section id="pv-kpis" aria-live="polite"></section>
        <aside class="pv-row pv-proof">
          <div><strong id="pv-scope"></strong><p id="pv-result" role="status"></p></div>
          <button id="pv-test">${T("模拟越权读取邮箱","Test undeclared email access")}</button>
        </aside>
        <section class="pv-log"><div class="pv-row"><h2>${T("逐笔变化","Changed decisions")} <small id="pv-size"></small></h2>
          <input id="pv-find" type="search" aria-label="${T("订单号","Order ID")}" placeholder="${T("搜索订单号，如 R0004","Find an order, e.g. R0004")}">
        </div><nav id="pv-filters"></nav>
        <div class="pv-scroll"><table><thead><tr>${(en ? ["Order","Value","Days","Prior refunds","v1 decision","v2 decision","Change"] : ["订单号","订单金额","天数","以往退款","原规则 v1","候选规则 v2","变化类型"]).map(s=>"<th>"+s+"</th>").join("")}</tr></thead><tbody id="pv-body"></tbody></table></div>
        <div class="pv-row pv-pages"><small id="pv-count"></small><nav><button id="pv-prev">${T("上一页","Previous")}</button><button id="pv-next">${T("下一页","Next")}</button></nav></div>
        </section>
        <footer>${T("合成订单的标签由 v1 生成。匹配率表示决策和原因与 v1 一致的比例，不能证明退款正确。报告金额为订单面值。","v1 generated the labels for these synthetic orders. Match measures agreement with v1, including reasons. It cannot establish correctness. Amounts are order face values.")}</footer>
      </div>`;
    $("pv-find").value = query;
    $("pv-find").oninput = e => { query = e.target.value; page = 0; rows(); };
    $("pv-slider").oninput = e => change(Number(e.target.value));
    $("pv-prev").onclick = () => { page--; rows(); };
    $("pv-next").onclick = () => { page++; rows(); };
    $("pv-reset").onclick = () => { $("pv-find").value = query = ""; filter = "all"; change(400); };
    $("pv-lang").onclick = () => { en = !en; mount(); };
    $("pv-html").onclick = () => download("html", api.buildImpactHtmlReport(report),"text/html");
    $("pv-json").onclick = () => download("json", JSON.stringify(report,null,2),"application/json");
    $("pv-test").onclick = () => {
      // Run a separate probe. Never change the active policy, report or editor.
      const probe = report.rule_source.replace("-> String {", '-> String {\n    let leak = input("customer.email")');
      const check = api.check(probe, "permission-test.pv");
      const blocked = !check.ok && check.diagnostics.some(d => d.code === "E_CAP_UNDECLARED");
      $("pv-result").textContent = blocked ?
        T("测试副本已在执行前被拦截。未声明 customer.email 权限（E_CAP_UNDECLARED）。",
          "Test copy blocked before execution. Undeclared customer.email (E_CAP_UNDECLARED).") :
        T("未得到预期的拦截结果，请检查工作台。","Unexpected result. Inspect permissions in the workbench.");
      $("pv-result").className = blocked ? "pv-pass" : "pv-fail";
    };
    $("pv-editor").onclick = () => openEditor("resume");
    $("pv-open").onclick = () => openEditor("load");
    $("pv-story").onclick = () => openEditor("story");
    render();
  }
  function change(n) {
    amount = n;
    $("pv-slider").value = n;
    page = 0;
    render();
  }
  function render() {
    report = scenario(amount);
    const r = report, q = r.review;
    const options = [...new Set([400,450,500,amount])].sort((a,b)=>a-b);
    $("pv-amount").textContent = "$" + amount;
    $("pv-slider").style.setProperty("--fill", (amount-200)/6 + "%");
    $("pv-options").innerHTML = options.map(v => {
      const s = scenario(v);
      return `<button class="pv-line" data-amount="${v}" aria-pressed="${v===amount}"><strong>$${v}</strong>
        <span class="pv-volume"><i><b style="width:${100*s.review.candidate/s.total_records}%"></b></i>${s.review.candidate}</span>
        <span>${signed(s.review.net)}</span><span>${s.changed_records}</span><span class="${s.verify_passed?'':'pv-fail'}">${s.pass_rate}%</span></button>`;
    }).join("");
    $("pv-options").querySelectorAll("button").forEach(b => b.onclick = () => {
      change(Number(b.dataset.amount));
      $("pv-options").querySelector('[aria-pressed="true"]').focus({preventScroll:true});
    });
    $("pv-base").textContent = T("基准 v1 在 $500 下有 "+q.baseline+" 笔人工复核。v2 还调整了风险、破损和重复退款规则。",
      "v1 at $500 had "+q.baseline+" reviews. v2 also changes risk, damage and repeat-refund handling.");
    $("pv-scope").textContent = T("候选规则申请的权限　","Requested input · ") + r.capabilities.candidateDeclared.join(", ");
    $("pv-result").textContent = "";
    const pass = r.verify_passed;
    const cards = [
      [T("人工复核净增","Net reviews"),signed(q.net),T("转入 "+q.entered+" · 退出 "+q.exited,"In "+q.entered+" · Out "+q.exited)],
      [T("决策或原因变化","Changed outcomes"),r.changed_records, T("占样本 ","Of sample · ")+(100*r.changed_records/r.total_records).toFixed(1)+"%"],
      [T("变化订单总额","Affected value"),money(r.financial_impact.changed_usd),T("订单面值，非损益","Face value, not savings")],
      [T("基准匹配率","Baseline match"),r.pass_rate+"%",(pass?T("达标","Pass"):T("未达标，禁止签名","Fail · signing blocked"))+" · ≥ "+r.required_pass_rate+"%"]
    ];
    $("pv-kpis").innerHTML = cards.map(([key,val,tip],i) =>
      `<div><small>${key}</small><strong>${val}</strong><span class="${i===3?(pass?'pv-pass':'pv-fail'):''}">${tip}</span></div>`).join("");
    filters();
  }
  function filters() {
    $("pv-filters").innerHTML = Object.entries(kinds()).map(([k,label])=>
      `<button data-kind="${k}" aria-pressed="${filter===k}">${label}　${k==='all'?report.changed_records:report.counts[k]}</button>`).join("");
    $("pv-filters").querySelectorAll("button").forEach(b=> b.onclick = () => {
      filter = b.dataset.kind;
      page = 0;
      filters();
      $("pv-filters").querySelector('[aria-pressed="true"]').focus({preventScroll:true});
    });
    rows();
  }
  function rows() {
    const data = report.samples.filter(v => (filter === "all" || v.kind === filter) &&
       String(v.id).toLowerCase().includes(query.trim().toLowerCase()));
    const size = 10, offset = size * page;
    $("pv-size").textContent = data.length + " / " + report.changed_records;
    $("pv-body").innerHTML = data.slice(offset,offset+size).map(v =>
      `<tr><td>${escape(v.id)}</td><td>${money(v.amount)}</td><td>${v.days}</td><td>${v.prior_refunds}</td>
      <td>${decision(v.baseline)}</td><td>${decision(v.candidate)}</td><td><span class="pv-tag ${v.kind}">${kinds()[v.kind]}</span></td></tr>`).join("") ||
      `<tr><td colspan="7">${T("没有符合条件的变化订单","No matching changes")}</td></tr>`;
    $("pv-count").textContent = (data.length ? offset+1 : 0)+"–"+Math.min(offset+size,data.length)+" / "+data.length;
    $("pv-prev").disabled = !page;
    $("pv-next").disabled = offset + size >= data.length;
  }
  function download(ext, content, mime) {
    const a = document.createElement("a");
    a.download = "provum-refund-"+amount+"."+ext;
    a.href = URL.createObjectURL(new Blob([content], {type:mime+";charset=utf-8"}));
    a.click();
    setTimeout(()=> URL.revokeObjectURL(a.href), 2000);
  }
  let lastLoaded;
  function openEditor(mode) {
    const source = $("code").value;
    if (mode !== "resume" && source !== lastLoaded && !Object.values(api.presets).includes(source) &&
        !confirm(T("这将替换工作台中的代码，未保存的修改会丢失。继续吗？","Replace the current editor contents? Unsaved changes will be lost."))) return;
    root.hidden = true;
    $("app").hidden = false;
    document.documentElement.lang = "en";
    window.scrollTo(0,0);
    if (mode === "load") {
      lastLoaded = report.rule_source;
      api.loadEditorFile("preview.pv",lastLoaded);
      $("step-impact").click();
    }
    if (mode === "story") $("step-story").click();
  }
  $("back-overview").onclick = () => {
    api.story.stop();
    $("app").hidden = true;
    root.hidden = false;
    document.documentElement.lang = en ? "en":"zh-CN";
    window.scrollTo(0,0);
  };
  mount();
  $("app").hidden = true;
  root.hidden = false;
})(globalThis.ProvumPlayground);
