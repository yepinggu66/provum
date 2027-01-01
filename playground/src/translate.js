;"use strict";
// Keep dynamically rendered technical content unchanged by browser translation.
(function () {
  if (typeof document === "undefined" || typeof MutationObserver === "undefined") return;
  const app = document.getElementById("app");
  if (!app) return;
  const selector = "pre, code, textarea, .editor, .gutter, .gutter > div, .pills, .pill, .hash, .badge, .tag-k, table, .kpi b, .sliders label b, .story-pill, .step-no, #wasm-inputs";
  function mark(el) {
    if (el.getAttribute("translate") !== "no") el.setAttribute("translate", "no");
    if (!el.classList.contains("notranslate")) el.classList.add("notranslate");
  }
  function scan(node) {
    if (!node || node.nodeType !== 1) return;
    if (node.matches(selector)) mark(node);
    node.querySelectorAll(selector).forEach(mark);
  }
  scan(app);
  new MutationObserver(records => {
    for (const r of records) r.addedNodes.forEach(scan);
  }).observe(document.body, { childList: true, subtree: true });
})();
