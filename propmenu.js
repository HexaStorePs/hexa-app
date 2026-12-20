/* HEXA Workspace: the property menu, same items as Notion's (table header and page property names) */
"use strict";

const PTYPES = [["rich_text", "Text", "≡"], ["number", "Number", "#"], ["select", "Select", "⌄"], ["multi_select", "Multi-select", "☰"], ["status", "Status", "◌"], ["date", "Date", "▦"],
  ["checkbox", "Checkbox", "☑"], ["url", "URL", "🔗"], ["email", "Email", "@"], ["phone_number", "Phone", "☏"]];
const OPT_COLORS = ["default", "gray", "brown", "orange", "yellow", "green", "blue", "purple", "pink", "red"];

async function patchSchema(dbId, properties) {
  const r = await API.call("PATCH", `/v1/databases/${dbId}`, { properties });
  API.schemas.delete(hexId(dbId));
  return r;
}
function reopenDb(dbId) { API.schemas.delete(hexId(dbId)); if (App.view && hexId(App.view.dbId) === hexId(dbId)) { App.view = null; App.showDb(dbId); } }
function freeName(props, base) { let n = base, i = 2; while (props[n]) n = `${base} ${i++}`; return n; }

/** ctx: { dbId, name, sp, table?: TableView, after?: () => void } */
function propertyMenu(anchor, ctx) {
  const { dbId, name, sp, table } = ctx;
  const done = () => { reopenDb(dbId); ctx.after && ctx.after(); };
  const input = el("input", { class: "prop-name-in", value: name, dir: "auto", spellcheck: "false" });
  const rename = async () => {
    const v = input.value.trim(); if (!v || v === name) return;
    try { await patchSchema(dbId, { [name]: { name: v } }); if (table) { table.st.order = table.st.order.map((x) => (x === name ? v : x)); if (table.st.widths[name]) { table.st.widths[v] = table.st.widths[name]; delete table.st.widths[name]; } table.saveState(); } toast("اتغير الاسم"); done(); }
    catch (e) { toast(e.message, true); }
  };
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); Pop.close(); rename(); } });
  input.addEventListener("change", rename);
  const head = el("div", { class: "prop-head" }, el("span", { class: "pico big", text: PICO[sp.type] || "•" }), input);
  const ro = READONLY.has(sp.type), isTitle = sp.type === "title";
  const items = [{ node: head }];
  if (["select", "multi_select", "status"].includes(sp.type)) items.push({ icon: "⚙", text: "Edit property", run: () => optionsEditor(anchor, ctx) });
  else if (sp.type === "formula") items.push({ icon: "Σ", text: "Edit formula", run: () => formulaEditor(ctx) });
  else if (sp.type === "rollup" || sp.type === "relation") items.push({ icon: "⚙", text: "Edit property", run: () => infoBox(anchor, ctx) });
  if (!isTitle && !ro && sp.type !== "relation") items.push({ icon: "⇄", text: "Change type", sub: () => PTYPES.map(([t, l, i]) => ({ icon: i, text: l, check: t === sp.type, run: async () => {
    if (t === sp.type) return;
    try { await patchSchema(dbId, { [name]: { type: t, [t]: {} } }); toast("اتغير النوع"); done(); } catch (e) { toast(e.message, true); }
  } })) });
  items.push("-");
  if (table) {
    items.push({ icon: "⚲", text: "Filter", run: () => { table.st.filters.push({ prop: name, op: (OPS[table.kindOf(name)] || OPS.text)[0][0], value: "" }); table.saveState(); table.render(); table.drawBody(); table.filterMenu(table.host.querySelector(".tool")); } });
    items.push({ icon: "⇅", text: "Sort", sub: [
      { icon: "↑", text: "Ascending", run: () => { table.st.sorts = [{ prop: name, dir: "ascending" }]; table.apply(); } },
      { icon: "↓", text: "Descending", run: () => { table.st.sorts = [{ prop: name, dir: "descending" }]; table.apply(); } }] });
    if (["select", "multi_select", "status", "checkbox", "rich_text", "title", "number", "date", "relation", "url", "email", "phone_number"].includes(sp.type) || sp.type === "formula")
      items.push({ icon: "▤", text: table.st.group === name ? "Ungroup" : "Group", run: () => { table.st.group = table.st.group === name ? null : name; table.saveState(); table.drawBody(); } });
    items.push({ icon: "Σ", text: "Calculate", run: () => table.calcMenu(anchor, name) });
    const ci = table.cols().indexOf(name), frozen = table.st.freeze === ci;
    items.push({ icon: "📌", text: frozen ? "Unfreeze" : "Freeze", run: () => { table.st.freeze = frozen ? -1 : ci; table.saveState(); table.drawBody(); } });
    if (!isTitle) items.push({ icon: "⊘", text: "Hide", run: () => { table.st.hidden.push(name); table.saveState(); table.drawBody(); } });
    const wr = !!table.st.wrapCols?.[name];
    items.push({ icon: "↩", text: "Wrap content", check: wr, run: () => { table.st.wrapCols = { ...(table.st.wrapCols || {}), [name]: !wr }; table.saveState(); table.drawBody(); } });
    if (["number", "formula", "rollup"].includes(sp.type)) items.push(table.st.bars?.[name]
      ? { icon: "#", text: "Show as number", run: () => { delete table.st.bars[name]; table.saveState(); table.drawBody(); } }
      : { icon: "▬", text: "Show as bar", run: () => { const d = Number(prompt("الشريط يتملى لحد كام؟", "100")); if (d > 0) { table.st.bars = { ...(table.st.bars || {}), [name]: d }; table.saveState(); table.drawBody(); } } });
    items.push("-");
    const insert = (side) => async () => {
      const nn = freeName(table.props, "Property");
      try {
        await patchSchema(dbId, { [nn]: { name: nn, rich_text: {} } });
        const o = table.st.order.filter((x) => x !== nn), i = o.indexOf(name) + (side > 0 ? 1 : 0); o.splice(i, 0, nn);
        table.st.order = o; table.st.hidden = table.st.hidden.filter((x) => x !== nn); table.saveState(); done();
      } catch (e) { toast(e.message, true); }
    };
    items.push({ icon: "⇤", text: "Insert left", run: insert(-1) }, { icon: "⇥", text: "Insert right", run: insert(1) });
    items.push({ icon: "Σ", text: "New formula", run: () => formulaEditor({ ...ctx, name: null, sp: { type: "formula", formula: { expression: "" } }, insertAfter: name }) });
  }
  if (!isTitle) items.push({ icon: "🗑", text: "Delete property", danger: true, run: async () => {
    if (!confirm(`تمسح الخاصية «${name}»؟ تقدر ترجعها من Deleted properties.`)) return;
    try { await patchSchema(dbId, { [name]: null }); toast("اتمسحت · ترجعها من ••• ← Deleted properties"); done(); } catch (e) { toast(e.message, true); }
  } });
  return Pop.menu(anchor, items, { width: 260 });
}

/** select / multi-select / status options: rename, color, delete, add (like Notion's Edit property) */
function optionsEditor(anchor, ctx) {
  const { dbId, name, sp } = ctx;
  let opts = (sp[sp.type]?.options || []).map((o) => ({ id: o.id, name: o.name, color: o.color || "default" }));
  const box = el("div", { class: "opt-ed" });
  const save = async () => { try { await patchSchema(dbId, { [name]: { [sp.type]: { options: opts.map((o) => ({ ...(o.id ? { id: o.id } : {}), name: o.name, color: o.color })) } } }); reopenDb(dbId); ctx.after && ctx.after(); } catch (e) { toast(e.message, true); } };
  const draw = () => {
    box.replaceChildren(el("div", { class: "menu-label", text: "Options" }));
    opts.forEach((o, i) => {
      const inp = el("input", { value: o.name, dir: "auto", class: "opt-in" });
      inp.addEventListener("change", () => { const v = inp.value.trim(); if (v) { o.name = v; save(); } });
      const dot = el("span", { class: "opt-dot", style: { background: COLOR(o.color) }, onclick: () => Pop.menu(dot, [{ label: "Colors" }, ...OPT_COLORS.map((c) => ({ icon: "●", text: c[0].toUpperCase() + c.slice(1), check: c === o.color, run: () => { o.color = c; draw(); save(); } }))], { width: 180 }) });
      box.append(el("div", { class: "opt-row" }, dot, inp, el("button", { class: "icon-btn", title: "امسح", text: "✕", onclick: () => { if (confirm(`تمسح «${o.name}»؟`)) { opts.splice(i, 1); draw(); save(); } } })));
    });
    const add = el("input", { placeholder: "+ Add an option", class: "opt-in", dir: "auto" });
    add.addEventListener("keydown", (e) => { if (e.key === "Enter" && add.value.trim()) { opts.push({ name: add.value.trim(), color: OPT_COLORS[opts.length % OPT_COLORS.length] }); draw(); save(); } });
    box.append(el("div", { class: "opt-row" }, add));
  };
  draw();
  Pop.open(anchor, box, { width: 280 });
}
function infoBox(anchor, ctx) {
  const sp = ctx.sp, t = { formula: "Formula", rollup: "Rollup", relation: "Relation" }[sp.type];
  const lines = [el("div", { class: "menu-label", text: t })];
  if (sp.type === "relation") lines.push(el("div", { class: "muted", style: { padding: "4px 10px" }, text: "Related to: " + (API.dbInfo(sp.relation?.database_id)?.title || sp.relation?.database_id || "") }));
  if (sp.type === "rollup") lines.push(el("div", { class: "muted", style: { padding: "4px 10px" }, text: `${sp.rollup?.relation_property_name || ""} → ${sp.rollup?.rollup_property_name || ""} · ${sp.rollup?.function || ""}` }));
  if (sp.type === "formula") lines.push(el("div", { class: "muted", style: { padding: "4px 10px" }, text: "تعديل الفورميولا جاي في خطوة تعديل الفورميولا." }));
  Pop.open(anchor, el("div", {}, ...lines), { width: 300 });
}

/* ---------------------------------------------------------------- formula editor (like Notion's) */
const FX_FUNCS = [
  ["if", 'if(condition, "yes", "no")'], ["ifs", 'ifs(c1, v1, c2, v2, else)'], ["let", "let(x, value, x * 2)"], ["empty", "empty(value)"], ["and", "and(a, b)"], ["or", "or(a, b)"], ["not", "not value"],
  ["format", "format(value)"], ["toNumber", 'toNumber("12")'], ["length", "length(text or list)"], ["contains", 'contains(text, "x")'], ["test", 'test(text, "regex")'],
  ["replace", 'replace(text, "a", "b")'], ["replaceAll", 'replaceAll(text, "a", "b")'], ["lower", "lower(text)"], ["upper", "upper(text)"], ["substring", "substring(text, 0, 3)"], ["split", 'split(text, ",")'], ["join", 'join(list, ", ")'],
  ["round", "round(n, 2)"], ["floor", "floor(n)"], ["ceil", "ceil(n)"], ["abs", "abs(n)"], ["min", "min(a, b)"], ["max", "max(a, b)"], ["sum", "sum(a, b)"],
  ["now", "now()"], ["today", "today()"], ["dateAdd", 'dateAdd(date, 1, "months")'], ["dateSubtract", 'dateSubtract(date, 7, "days")'], ["dateBetween", 'dateBetween(a, b, "days")'], ["formatDate", 'formatDate(date, "DD/MM/YYYY")'],
  ["year", "year(date)"], ["month", "month(date)"], ["date", "date(date)"],
  ["map", 'prop("Relation").map(current.prop("Name"))'], ["filter", 'prop("Relation").filter(current.prop("Done"))'], ["first", "first(list)"], ["last", "last(list)"], ["id", "id()"],
];
function formulaEditor(ctx) {
  const { dbId, sp } = ctx, isNew = !ctx.name;
  const start = sp.formula?.expression || "";
  const back = el("div", { class: "fx-back" });
  const nameIn = el("input", { class: "prop-name-in", value: ctx.name || "Formula", dir: "auto", spellcheck: "false", style: { maxWidth: "260px" } });
  const ta = el("textarea", { class: "fx-code", spellcheck: "false", dir: "ltr" }); ta.value = start;
  const status = el("div", { class: "fx-status" });
  const insert = (txt) => { const a = ta.selectionStart, b = ta.selectionEnd; ta.value = ta.value.slice(0, a) + txt + ta.value.slice(b); ta.focus(); ta.selectionStart = ta.selectionEnd = a + txt.length; check(); };
  const q = el("input", { class: "search-in", placeholder: "دوّر على بروبيرتي أو دالة…", dir: "auto", style: { margin: "0 0 6px", width: "100%" } });
  const list = el("div", { class: "fx-list" }), help = el("div", { class: "fx-help muted" });
  const props = Object.keys(API.schemas.get(hexId(dbId))?.properties || App.view?.props || {});
  const drawList = () => {
    const t = q.value.trim().toLowerCase(); list.replaceChildren();
    const ps = props.filter((n) => !t || n.toLowerCase().includes(t)), fs = FX_FUNCS.filter(([f]) => !t || f.toLowerCase().includes(t));
    if (ps.length) list.append(el("div", { class: "menu-label", text: "Properties" }));
    for (const n of ps) list.append(el("div", { class: "menu-item", onmouseenter: () => (help.textContent = `prop("${n}")`), onclick: () => insert(`prop("${n}")`) }, el("span", { class: "mi", text: "◇" }), el("span", { dir: "auto", text: n })));
    if (fs.length) list.append(el("div", { class: "menu-label", text: "Functions" }));
    for (const [f, ex] of fs) list.append(el("div", { class: "menu-item", onmouseenter: () => (help.textContent = ex), onclick: () => insert(f + "(") }, el("span", { class: "mi", text: "ƒ" }), el("span", { text: f })));
  };
  q.addEventListener("input", drawList);
  let seq = 0, tmr = 0, okNow = !!start;
  const check = () => {
    clearTimeout(tmr);
    tmr = setTimeout(async () => {
      const my = ++seq, ex = ta.value.trim();
      if (!ex) { status.className = "fx-status"; status.textContent = "اكتب الفورميلا…"; okNow = false; return; }
      status.className = "fx-status"; status.textContent = "بيحسب…";
      try {
        const r = await API.call("POST", "/hexa/formula/check", { database: dbId, name: ctx.name || "", expression: ex });
        if (my !== seq) return;
        okNow = true; status.className = "fx-status ok";
        const show = (r.sample || []).slice(0, 3).map((v) => v == null || v === "" ? "(فاضي)" : typeof v === "boolean" ? (v ? "✓" : "✗") : String(v)).join("  ·  ");
        status.textContent = `✓ صح · النوع: ${{ numeric: "رقم", text: "نص", bool: "صح/غلط", timestamptz: "تاريخ" }[r.type] || r.type}${show ? " · أمثلة: " + show : ""}`;
      } catch (e) { if (my !== seq) return; okNow = false; status.className = "fx-status err"; status.textContent = "✗ " + e.message; }
    }, 350);
  };
  ta.addEventListener("input", check);
  ta.addEventListener("keydown", (e) => {
    if (e.key === "Tab") { e.preventDefault(); insert("  "); }
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); save(); }
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); }
  });
  const close = () => { back.style.transition = "opacity .15s"; back.style.opacity = "0"; box.style.transition = "opacity .12s, transform .12s"; box.style.opacity = "0"; setTimeout(() => { back.remove(); box.remove(); }, 150); };
  const save = async () => {
    const ex = ta.value.trim(), nn = nameIn.value.trim() || "Formula";
    if (!okNow) { toast("الفورميلا فيها غلط، صلّحها الأول", true); return; }
    saveBtn.disabled = true;
    try {
      if (isNew) {
        await patchSchema(dbId, { [nn]: { name: nn, formula: { expression: ex } } });
        const t = ctx.table; if (t && ctx.insertAfter) { const o = t.st.order.filter((x) => x !== nn); o.splice(o.indexOf(ctx.insertAfter) + 1, 0, nn); t.st.order = o; t.saveState(); }
      } else {
        await patchSchema(dbId, { [ctx.name]: { formula: { expression: ex }, ...(nn !== ctx.name ? { name: nn } : {}) } });
      }
      toast("الفورميلا اتحفظت"); close(); reopenDb(dbId); ctx.after && ctx.after();
    } catch (e) { toast(e.message, true); saveBtn.disabled = false; }
  };
  const saveBtn = el("button", { class: "btn-blue", text: "Done", onclick: save });
  const resetBtn = isNew ? null : el("button", { class: "btn-plain", text: "رجّع فورميلا نوشن", title: "يرجّع الفورميلا زي ما هي في نوشن", onclick: async () => {
    if (!confirm("ترجّع الفورميلا الأصلية اللي جاية من نوشن؟")) return;
    try { await API.call("POST", "/hexa/formula/reset", { database: dbId, name: ctx.name }); API.schemas.delete(hexId(dbId)); toast("رجعت الأصلية"); close(); reopenDb(dbId); ctx.after && ctx.after(); } catch (e) { toast(e.message, true); }
  } });
  const box = el("div", { class: "fx-box" },
    el("div", { class: "fx-top" }, el("span", { class: "pico big", text: "Σ" }), nameIn, el("div", { style: { flex: 1 } }), resetBtn, el("button", { class: "btn-plain", text: "Cancel", onclick: close }), saveBtn),
    ta, status,
    el("div", { class: "fx-bottom" }, el("div", { class: "fx-side" }, q, list), help));
  back.addEventListener("mousedown", close);
  document.body.append(back, box);
  drawList(); check(); ta.focus();
}
