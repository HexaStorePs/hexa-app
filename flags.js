/* HEXA Workspace: Windows can't draw flag emojis (shows "UA"), so flags are drawn as images like Notion does */
"use strict";
(() => {
  const FLAG = /[\u{1F1E6}-\u{1F1FF}]{2}|\u{1F3F4}[\u{E0061}-\u{E007A}]+\u{E007F}/gu;
  const url = (e) => `https://cdn.jsdelivr.net/gh/jdecked/twemoji@15.1.0/assets/svg/${[...e].map((c) => c.codePointAt(0).toString(16)).join("-")}.svg`;
  const fix = (root) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (FLAG.test(n.data) && !n.parentElement?.closest("input, textarea, [contenteditable=true]") ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT) });
    const nodes = []; let n; while ((n = walker.nextNode())) nodes.push(n);
    for (const t of nodes) {
      FLAG.lastIndex = 0;
      const frag = document.createDocumentFragment(); let last = 0, m;
      while ((m = FLAG.exec(t.data))) {
        if (m.index > last) frag.append(t.data.slice(last, m.index));
        const img = document.createElement("img"); img.className = "flag"; img.alt = m[0]; img.src = url(m[0]); img.draggable = false;
        frag.append(img); last = m.index + m[0].length;
      }
      if (last < t.data.length) frag.append(t.data.slice(last));
      t.replaceWith(frag);
    }
  };
  const obs = new MutationObserver((list) => { for (const r of list) for (const a of r.addedNodes) { if (a.nodeType === 1) fix(a); else if (a.nodeType === 3 && a.parentElement) fix(a.parentElement); } });
  const start = () => { fix(document.body); obs.observe(document.body, { childList: true, subtree: true }); };
  if (document.body) start(); else document.addEventListener("DOMContentLoaded", start);
})();
