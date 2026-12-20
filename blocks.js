/* HEXA Workspace: Notion rich text + every block type (read view for complex blocks, editing for text blocks) */
"use strict";

const NCOLOR = { gray: "#787774", brown: "#9F6B53", orange: "#D9730D", yellow: "#CB912F", green: "#448361", blue: "#337EA9", purple: "#9065B0", pink: "#C14C8A", red: "#D44C47" };
const NBG = { gray: "#F1F1EF", brown: "#F4EEEE", orange: "#FBECDD", yellow: "#FBF3DB", green: "#EDF3EC", blue: "#E7F3F8", purple: "#F6F3F9", pink: "#FAF1F5", red: "#FDEBEC", default: "transparent" };
function colorStyle(c) {
  if (!c || c === "default") return {};
  if (c.endsWith("_background")) return { background: NBG[c.replace("_background", "")] || "transparent" };
  return { color: NCOLOR[c] || "inherit" };
}

/** Notion rich_text -> DOM nodes (keeps bold, italic, colors, links, mentions) */
function richNodes(list, openPage) {
  const out = [];
  for (const x of list || []) {
    const a = x.annotations || {}, text = x.plain_text ?? x.text?.content ?? "";
    let n;
    if (x.type === "mention") {
      const m = x.mention || {};
      if (m.type === "page" || m.type === "database") {
        n = el("span", { class: "mention", "data-rich": JSON.stringify(x), contenteditable: "false", onclick: () => openPage && openPage(m[m.type].id) }, el("span", { text: "↗ " }), el("u", { text }));
      } else n = el("span", { class: "mention", "data-rich": JSON.stringify(x), contenteditable: "false", text: (m.type === "user" ? "@" : "") + text });
    } else if (x.type === "equation") {
      n = el("span", { class: "equation", "data-rich": JSON.stringify(x), contenteditable: "false", text: x.equation?.expression || text });
    } else {
      n = document.createTextNode(text);
      const href = x.href || x.text?.link?.url;
      if (href) { const l = el("a", { href, target: "_blank", rel: "noopener" }); l.append(n); n = l; }
      if (a.code) { const c = el("code", { class: "icode" }); c.append(n); n = c; }
      if (a.bold) { const c = el("b"); c.append(n); n = c; }
      if (a.italic) { const c = el("i"); c.append(n); n = c; }
      if (a.underline) { const c = el("u"); c.append(n); n = c; }
      if (a.strikethrough) { const c = el("s"); c.append(n); n = c; }
      if (a.color && a.color !== "default") { const c = el("span", { "data-color": a.color, style: colorStyle(a.color) }); c.append(n); n = c; }
    }
    out.push(n);
  }
  return out;
}

/** DOM (edited text) -> Notion rich_text, keeping the formatting that was there */
function domToRich(root) {
  const out = [];
  const walk = (node, ann) => {
    if (node.nodeType === 3) {
      if (!node.data) return;
      const last = out[out.length - 1];
      const same = last && last.type === "text" && JSON.stringify(last.annotations) === JSON.stringify(ann.a) && (last.href || null) === (ann.href || null);
      if (same) { last.text.content += node.data; last.plain_text += node.data; }
      else out.push({ type: "text", text: { content: node.data, link: ann.href ? { url: ann.href } : null }, annotations: { ...ann.a }, plain_text: node.data, href: ann.href || null });
      return;
    }
    if (node.nodeType !== 1) return;
    if (node.dataset?.rich) { try { out.push(JSON.parse(node.dataset.rich)); } catch {} return; }
    if (node.tagName === "BR") { walk(document.createTextNode("\n"), ann); return; }
    const a = { ...ann.a }; let href = ann.href;
    const t = node.tagName;
    if (t === "B" || t === "STRONG") a.bold = true;
    if (t === "I" || t === "EM") a.italic = true;
    if (t === "U") a.underline = true;
    if (t === "S" || t === "STRIKE") a.strikethrough = true;
    if (t === "CODE") a.code = true;
    if (t === "A") href = node.getAttribute("href");
    if (node.dataset?.color) a.color = node.dataset.color;
    for (const c of node.childNodes) walk(c, { a, href });
    if ((t === "DIV" || t === "P") && node !== root && node.nextSibling) walk(document.createTextNode("\n"), ann);
  };
  for (const c of root.childNodes) walk(c, { a: { bold: false, italic: false, strikethrough: false, underline: false, code: false, color: "default" }, href: null });
  return out;
}

function fileUrl(d) { return d?.file?.url || d?.external?.url || ""; }
function fileName(d) { const u = fileUrl(d); try { return decodeURIComponent(new URL(u).pathname.split("/").pop()) || "file"; } catch { return d?.name || "file"; } }

/** blocks that are shown (not edited as plain text) */
const VIEW_ONLY = new Set(["image", "video", "audio", "file", "pdf", "bookmark", "embed", "link_preview", "table", "table_row", "column_list", "column",
  "child_page", "child_database", "link_to_page", "synced_block", "equation", "table_of_contents", "breadcrumb", "unsupported", "template"]);

function viewBlock(b, ctx) {
  const d = b[b.type] || {}, cap = d.caption?.length ? el("div", { class: "bcap", dir: "auto" }, ...richNodes(d.caption, ctx.openPage)) : null;
  switch (b.type) {
    case "image": { const u = fileUrl(d); return el("figure", { class: "bimg" }, u ? el("img", { src: u, alt: "", loading: "lazy", onclick: () => window.open(u, "_blank") }) : el("div", { class: "muted", text: "صورة مش متاحة" }), cap); }
    case "video": { const u = fileUrl(d); return el("figure", { class: "bimg" }, /youtube\.com|youtu\.be|vimeo/.test(u) ? el("iframe", { src: u.replace("watch?v=", "embed/").replace("youtu.be/", "youtube.com/embed/"), allowfullscreen: "true", style: { width: "100%", aspectRatio: "16/9", border: 0 } }) : el("video", { src: u, controls: "true", style: { maxWidth: "100%" } }), cap); }
    case "audio": return el("div", {}, el("audio", { src: fileUrl(d), controls: "true", style: { width: "100%" } }), cap);
    case "pdf": return el("figure", { class: "bimg" }, el("iframe", { src: fileUrl(d), style: { width: "100%", height: "560px", border: "1px solid var(--line)", borderRadius: "4px" } }), cap);
    case "file": return el("div", {}, el("a", { class: "bfile", href: fileUrl(d), target: "_blank", rel: "noopener" }, el("span", { text: "📎" }), el("span", { dir: "auto", text: d.name || fileName(d) })), cap);
    case "bookmark": case "link_preview": case "embed": {
      const u = d.url || "";
      let host = u; try { host = new URL(u).host; } catch {}
      return el("div", {}, el("a", { class: "bmark", href: u, target: "_blank", rel: "noopener" }, el("div", { class: "bm-t", dir: "auto", text: u }), el("div", { class: "muted", text: host })), cap);
    }
    case "equation": return el("div", { class: "equation block", text: d.expression || "" });
    case "child_page": return el("div", { class: "bchild", onclick: () => ctx.openPage(b.id) }, el("span", { text: "📄" }), el("u", { dir: "auto", text: d.title || "Untitled" }));
    case "child_database": return inlineDb(b, ctx);
    case "link_to_page": { const id = d.page_id || d.database_id; const t = el("u", { text: "صفحة" }); API.resolveTitles([id]).then(() => { const x = API.titles.get(id); if (x?.title) t.textContent = x.title; }).catch(() => {}); return el("div", { class: "bchild", onclick: () => ctx.openPage(id) }, el("span", { text: "↗" }), t); }
    case "table": {
      const t = el("table", { class: "btable" });
      (b.children || []).forEach((r, i) => {
        const tr = el("tr");
        (r.table_row?.cells || []).forEach((cell, j) => tr.append(el((d.has_column_header && i === 0) || (d.has_row_header && j === 0) ? "th" : "td", { dir: "auto" }, ...richNodes(cell, ctx.openPage))));
        t.append(tr);
      });
      return el("div", { style: { overflowX: "auto" } }, t);
    }
    case "column_list": return el("div", { class: "bcols" }, ...(b.children || []).map((c) => { const col = el("div", { class: "bcol" }); ctx.drawInto(col, c.children || []); return col; }));
    case "synced_block": case "template": { const box = el("div", { class: b.type === "synced_block" ? "bsynced" : "" }); ctx.drawInto(box, b.children || []); return box; }
    case "table_of_contents": {
      const box = el("div", { class: "btoc" });
      for (const h of ctx.headings()) box.append(el("div", { class: "btoc-i", style: { paddingLeft: (Number(h.type.slice(-1)) - 1) * 18 + "px" }, dir: "auto", text: plainText(h[h.type]?.rich_text), onclick: () => document.querySelector(`[data-id="${h.id}"]`)?.scrollIntoView({ behavior: "smooth" }) }));
      return box;
    }
    case "breadcrumb": return el("div", { class: "muted", text: "…" });
    default: return el("div", { class: "muted", style: { fontSize: "13px" }, text: `[${b.type}]` });
  }
}
