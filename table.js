/* HEXA Workspace: a database shown as a Notion table (filters, sorts, search, inline editing, resize, hide) */
"use strict";
/* view settings that Notion's API does not expose; filled from the user's Notion screenshots (view id -> settings) */
const VIEW_EXTRA = {
  "aa8e2e46-1950-4515-b6f8-fc171f7f73af": { calcs: { Orders: "count", Price: "sum" }, bars: { "Plus End": 365 } }, // PS ORDERS · ALL ORDERS
  "e605988a-0319-4db4-b516-574b5fc3817d": { bars: { "Plus End": 365 } }, // PS ORDERS · Plus Orders
  "18981178-43f0-4936-b80c-0d5d3d65aa4f": { bars: { "Plus End": 365 } }, // PS ALL GAMES · 💎 Plus (a date: the bar = days left)
};

const OPS = {
  text: [["contains", "فيه"], ["does_not_contain", "مافيهوش"], ["equals", "هو"], ["does_not_equal", "مش هو"], ["starts_with", "بيبدأ بـ"], ["ends_with", "بيخلص بـ"], ["is_empty", "فاضي"], ["is_not_empty", "مش فاضي"]],
  number: [["equals", "="], ["does_not_equal", "≠"], ["greater_than", ">"], ["less_than", "<"], ["greater_than_or_equal_to", "≥"], ["less_than_or_equal_to", "≤"], ["is_empty", "فاضي"], ["is_not_empty", "مش فاضي"]],
  select: [["equals", "هو"], ["does_not_equal", "مش هو"], ["is_empty", "فاضي"], ["is_not_empty", "مش فاضي"]],
  multi: [["contains", "فيه"], ["does_not_contain", "مافيهوش"], ["is_empty", "فاضي"], ["is_not_empty", "مش فاضي"]],
  date: [["equals", "يوم"], ["before", "قبل"], ["after", "بعد"], ["on_or_before", "في أو قبل"], ["on_or_after", "في أو بعد"], ["is_empty", "فاضي"], ["is_not_empty", "مش فاضي"]],
  checkbox: [["equals", "هو"]],
  relation: [["is_empty", "فاضي"], ["is_not_empty", "مش فاضي"]],
};
const NOVALUE = new Set(["is_empty", "is_not_empty"]);

/* everything a cell shows, as text, so the table search finds it */
function searchText(v) {
  if (!v) return "";
  const x = v[v.type];
  switch (v.type) {
    case "title": case "rich_text": return plainText(x);
    case "number": return x == null ? "" : String(x);
    case "select": case "status": return x?.name || "";
    case "multi_select": return (x || []).map((o) => o.name).join(" ");
    case "date": return x ? [x.start, x.end, fmtDate(x.start)].filter(Boolean).join(" ") : "";
    case "checkbox": return "";
    case "url": case "email": case "phone_number": return x || "";
    case "relation": return (x || []).map((o) => API.titles.get(o.id)?.title || "").join(" ");
    case "people": case "created_by": case "last_edited_by": return Array.isArray(x) ? x.map((u) => u.name || "").join(" ") : (x?.name || "");
    case "unique_id": return x ? (x.prefix ? x.prefix + "-" : "") + x.number : "";
    case "formula": return x ? String(x.string ?? x.number ?? (x.date?.start || "") ?? "") : "";
    case "rollup": return x ? (x.type === "array" ? (x.array || []).map(searchText).join(" ") : String(x.number ?? x.date?.start ?? "")) : "";
    case "files": return (x || []).map((f) => f.name || "").join(" ");
  }
  return "";
}

class TableView {
  constructor(dbId, host, nav, opts = {}) {
    this.dbId = dbId; this.host = host; this.nav = nav; this.opts = opts; // opts.view = one fixed Notion view, opts.inline = shown inside a page
    this.rows = []; this.q = ""; this.loadSeq = 0;
  }
  /* calculations under columns + number bars: Notion's API does not give these, so they live here (defaults from Notion screenshots) */
  calcOf(n) { return this.st.calcs?.[n] || null; }
  calcValue(fn, n, rows) {
    const vals = rows.map((r) => r.properties[n]);
    const empty = (v) => !v || valueNodes(v, this.props[n]).length === 0;
    const nums = vals.map((v) => !v ? null : v.type === "number" ? v.number : v.type === "formula" ? (v.formula?.type === "number" ? v.formula.number : null) : v.type === "rollup" ? (v.rollup?.type === "number" ? v.rollup.number : null) : null).filter((x) => x != null && Number.isFinite(Number(x))).map(Number);
    const ne = vals.filter((v) => !empty(v)).length, sorted = [...nums].sort((a, b) => a - b);
    const r2 = (x) => Math.round(x * 100) / 100;
    switch (fn) {
      case "count": return rows.length; case "count_values": return ne; case "count_empty": return rows.length - ne; case "count_not_empty": return ne;
      case "count_unique": return new Set(vals.filter((v) => !empty(v)).map((v) => JSON.stringify(v[v.type]))).size;
      case "percent_empty": return rows.length ? r2((rows.length - ne) / rows.length * 100) + "%" : "0%";
      case "percent_not_empty": return rows.length ? r2(ne / rows.length * 100) + "%" : "0%";
      case "sum": return r2(nums.reduce((a, b) => a + b, 0)); case "average": return nums.length ? r2(nums.reduce((a, b) => a + b, 0) / nums.length) : "";
      case "median": return nums.length ? (sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : r2((sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2)) : "";
      case "min": return nums.length ? sorted[0] : ""; case "max": return nums.length ? sorted[sorted.length - 1] : ""; case "range": return nums.length ? r2(sorted[sorted.length - 1] - sorted[0]) : "";
      case "checked": return vals.filter((v) => v?.checkbox || v?.formula?.boolean).length; case "unchecked": return vals.filter((v) => !(v?.checkbox || v?.formula?.boolean)).length;
    }
    return "";
  }
  calcMenu(anchor, n) {
    const numeric = ["number", "formula", "rollup"].includes(this.props[n]?.type), check = this.props[n]?.type === "checkbox";
    const opts = [["", "None"], ["count", "Count all"], ["count_values", "Count values"], ["count_unique", "Count unique values"], ["count_empty", "Count empty"], ["count_not_empty", "Count not empty"], ["percent_empty", "Percent empty"], ["percent_not_empty", "Percent not empty"],
      ...(numeric ? [["sum", "Sum"], ["average", "Average"], ["median", "Median"], ["min", "Min"], ["max", "Max"], ["range", "Range"]] : []), ...(check ? [["checked", "Checked"], ["unchecked", "Unchecked"]] : [])];
    Pop.menu(anchor, [{ label: "Calculate" }, ...opts.map(([k, l]) => ({ icon: this.calcOf(n) === k || (!k && !this.calcOf(n)) ? "✓" : "", text: l, run: () => { this.st.calcs = { ...(this.st.calcs || {}) }; if (k) this.st.calcs[n] = k; else delete this.st.calcs[n]; this.saveState(); this.drawBody(); } }))]);
  }
  pickView(i) {
    this.vi = Math.max(0, Math.min(this.views.length - 1, i));
    this.view = this.views[this.vi];
    if (!this.opts.view) localStorage.setItem("hexa.ws.vi." + hexId(this.dbId), String(this.vi));
    this.key = "hexa.ws.view." + hexId(this.dbId) + "." + (this.view.id || this.vi);
    const v = this.view, saved = JSON.parse(localStorage.getItem(this.key) || "null");
    const shown = (v.displayProperties || []).filter((n) => this.props[n]);
    const base = { order: shown.length ? [...shown, ...this.names.filter((n) => !shown.includes(n))] : null,
      hidden: shown.length ? this.names.filter((n) => !shown.includes(n)) : [], widths: { ...(v.columnWidths || {}) }, filters: [], sorts: [], wrap: false,
      calcs: { ...(VIEW_EXTRA[v.id]?.calcs || {}) }, bars: { ...(VIEW_EXTRA[v.id]?.bars || {}) } };
    this.st = Object.assign(base, saved || {});
    this.st.bars = { ...base.bars, ...(saved?.bars || {}) }; // a view's bars stay even when this device saved the view earlier (0 = turned off)
    if (!this.st.order) this.st.order = [this.titleName, ...this.names.filter((n) => n !== this.titleName)];
    this.st.order = [...this.st.order.filter((n) => this.props[n]), ...this.names.filter((n) => !this.st.order.includes(n))];
  }
  resetView() { localStorage.removeItem(this.key); this.pickView(this.vi); this.apply(); }
  saveState() { localStorage.setItem(this.key, JSON.stringify(this.st)); }

  async mount() {
    this.host.replaceChildren(el("div", { class: "loading", text: "بيحمّل…" }));
    this.db = await API.schema(this.dbId);
    this.props = this.db.properties;
    this.names = Object.keys(this.props);
    const title = this.names.find((n) => this.props[n].type === "title");
    this.titleName = title;
    this.isMasters = SellMaster.isMasters(this.dbId); this.isChilds = SellMaster.isChilds(this.dbId);
    await Views.load();
    this.nv = Views.of(this.dbId);
    this.views = this.opts.view ? [this.opts.view] : (this.nv?.views?.length ? this.nv.views : [{ name: "Default view", type: "table" }]);
    this.pickView(this.opts.view ? 0 : Number(localStorage.getItem("hexa.ws.vi." + hexId(this.dbId)) || 0));
    this.render();
    await this.load();
  }
  cols() { return this.st.order.filter((n) => !this.st.hidden.includes(n)); }

  apiQuery() {
    const conds = [];
    const vf = viewApiFilter(this.view, this.props); if (vf) conds.push(vf);
    for (const f of this.st.filters) { const c = this.filterToApi(f); if (c) conds.push(c); }
    const body = {};
    if (conds.length) body.filter = conds.length === 1 ? conds[0] : { and: conds };
    if (this.st.sorts.length) body.sorts = this.st.sorts.map((s) => s.prop === "__created" ? { timestamp: "created_time", direction: s.dir } : { property: s.prop, direction: s.dir });
    else if (this.view?.sorts?.length) body.sorts = this.view.sorts.filter((s) => this.props[s.property] && this.props[s.property].type !== "relation").map((s) => ({ property: s.property, direction: s.direction }));
    return body;
  }
  kindOf(name) {
    const sp = this.props[name]; if (!sp) return "text";
    switch (sp.type) {
      case "number": case "unique_id": return "number";
      case "select": case "status": return "select";
      case "multi_select": return "multi";
      case "date": case "created_time": case "last_edited_time": return "date";
      case "checkbox": return "checkbox";
      case "relation": return "relation";
      case "formula": { const s = this.rows.find((r) => r.properties[name]?.formula?.type)?.properties[name].formula.type; return s === "number" ? "number" : s === "boolean" ? "checkbox" : s === "date" ? "date" : "text"; }
      case "rollup": { const s = this.rows.find((r) => r.properties[name]?.rollup)?.properties[name].rollup.type; return s === "number" ? "number" : s === "date" ? "date" : "text"; }
    }
    return "text";
  }
  filterToApi(f) {
    const sp = this.props[f.prop]; if (!sp) return null;
    const kind = f.kind || this.kindOf(f.prop), op = f.op;
    let val = NOVALUE.has(op) ? true : f.value;
    if (!NOVALUE.has(op) && (val === "" || val == null)) return null;
    if (kind === "number" && !NOVALUE.has(op)) val = Number(val);
    if (kind === "checkbox") val = f.value === true || f.value === "true";
    const inner = { [op]: val };
    if (sp.type === "formula") return { property: f.prop, formula: { [kind === "number" ? "number" : kind === "checkbox" ? "checkbox" : kind === "date" ? "date" : "string"]: inner } };
    if (sp.type === "rollup") return kind === "number" ? { property: f.prop, rollup: { number: inner } } : kind === "date" ? { property: f.prop, rollup: { date: inner } } : { property: f.prop, rollup: { any: { rich_text: inner } } };
    if (sp.type === "created_time" || sp.type === "last_edited_time") return { timestamp: sp.type, [sp.type]: inner };
    return { property: f.prop, [sp.type === "unique_id" ? "unique_id" : sp.type]: inner };
  }

  async load() {
    const my = ++this.loadSeq, q = this.apiQuery(), ck = "rows." + hexId(this.dbId) + "." + JSON.stringify(q);
    this.status("بيحمّل…");
    if (this.isMasters) { // which masters have something bought on them
      await SellMaster.savedBought();
      SellMaster.loadBought().then((changed) => { if (changed && my === this.loadSeq && this.rows?.length) this.drawBody(); }).catch(() => {});
    }
    try {
      // the rows this device saw last time show at once; the fresh ones replace them when they arrive
      const old = await Saved.get(ck);
      if (my !== this.loadSeq) return;
      if (old && old.length) { this.rows = old; this.drawBody(); this.status(""); performance.mark("hexa-rows-saved"); }
      let drawn = !!(old && old.length);
      const rows = await API.queryAll(this.dbId, q, (part) => { if (my === this.loadSeq && !drawn) { drawn = true; this.rows = part; this.drawBody(); this.status(""); } });
      if (my !== this.loadSeq) return;
      this.rows = rows; performance.mark("hexa-rows-fresh");
      Saved.set(ck, rows);
      const ids = rows.flatMap((r) => this.cols().flatMap((n) => relIds(r.properties[n])));
      if (this.isChilds) ids.push(...rows.flatMap((r) => relIds(r.properties.Master))); // needed to know which row is the master itself, also when the column is hidden
      this.drawBody();
      if (ids.length) { await API.resolveTitles(ids); if (my === this.loadSeq) this.drawBody(); }
    } catch (e) { this.status(e.message); toast(e.message, true); }
  }
  status(t) { if (this.statusEl) { this.statusEl.textContent = t; this.statusEl.style.display = t ? "" : "none"; } }

  /* -------------------------------------------------- head + toolbar */
  render() {
    const info = API.dbInfo(this.dbId);
    const ttl = this.opts.title || this.nv?.title || plainText(this.db.title) || "Untitled", ico = notionIcon(this.nv?.icon) || info?.icon || this.db.icon;
    const head = this.opts.inline
      ? el("div", { class: "db-head inline" }, el("div", { class: "inline-title", onclick: () => this.nav.go("db", this.dbId) }, iconEl(ico, "🗂️"), el("span", { dir: "auto", text: ttl })))
      : el("div", { class: "db-head" }, el("div", { class: "db-icon" }, iconEl(ico, "🗂️")), el("div", { class: "db-title", dir: "auto", text: ttl }));
    this.searchIn = el("input", { class: "search-box", placeholder: "دوّر…", dir: "auto", oninput: () => { this.q = this.searchIn.value.trim().toLowerCase(); this.drawBody(); } });
    const fBtn = el("button", { class: "tool" + (this.st.filters.length ? " on" : ""), text: "Filter", onclick: (e) => this.filterMenu(e.currentTarget) });
    const sBtn = el("button", { class: "tool" + (this.st.sorts.length ? " on" : ""), text: "Sort", onclick: (e) => this.sortMenu(e.currentTarget) });
    const qBtn = el("button", { class: "tool", text: "⌕", title: "دوّر", onclick: () => { this.searchIn.classList.toggle("open"); this.searchIn.focus(); } });
    const mBtn = el("button", { class: "tool", text: "•••", title: "الأعمدة", onclick: (e) => this.propsMenu(e.currentTarget) });
    const newBtn = el("div", { class: "btn-new" }, el("button", { text: "New", onclick: () => this.newRow(null, "top") }));
    head.append(el("div", { class: "views" },
      el("div", { class: "view-tabs" }, ...this.views.map((v, i) => el("button", { class: "view-tab" + (i === this.vi ? " on" : ""), onclick: () => { if (i !== this.vi) { this.pickView(i); this.render(); this.drawBody(); this.load(); } } },
        viewIconEl(v.icon) || el("span", { class: "muted", text: v.type === "board" ? "▥" : v.type === "list" ? "☰" : "⊞" }), el("span", { dir: "auto", text: v.name || (v.type === "list" ? "List" : "Table") })))),
      fBtn, sBtn, qBtn, this.searchIn, mBtn, newBtn));
    const chips = el("div", { class: "chips" });
    for (const [i, s] of this.st.sorts.entries()) chips.append(el("button", { class: "chip", onclick: (e) => this.sortMenu(e.currentTarget) }, (s.dir === "ascending" ? "↑ " : "↓ ") + (s.prop === "__created" ? "Created" : s.prop)));
    for (const [i, f] of this.st.filters.entries()) {
      const lbl = (OPS[f.kind || this.kindOf(f.prop)] || OPS.text).find((o) => o[0] === f.op)?.[1] || f.op;
      chips.append(el("button", { class: "chip", onclick: (e) => this.filterMenu(e.currentTarget) }, `${f.prop}: ${lbl}${NOVALUE.has(f.op) ? "" : " " + (f.value === true ? "✓" : f.value === false ? "✗" : f.value)}`));
    }
    if (this.st.filters.length || this.st.sorts.length) { chips.append(el("button", { class: "chip add", text: "+ Filter", onclick: (e) => this.filterMenu(e.currentTarget) })); head.append(chips); }
    this.statusEl = el("div", { class: "loading", style: { padding: "12px 0 0" } });
    head.append(this.statusEl);
    this.wrapEl = el("div", { class: "table-wrap" + (this.opts.inline ? " inline" : "") });
    this.host.replaceChildren(head, this.wrapEl);
  }

  /* -------------------------------------------------- the table */
  width(n) { const phone = innerWidth <= 760; return this.st.widths[n] || (this.props[n]?.type === "title" ? (phone ? 190 : 280) : (phone ? 150 : 200)); }
  /* -------------------------------------------------- board (grouped cards) and list views */
  drawBoard() {
    const g = this.view.groupBy.property, sp = this.props[g], rows = this.visibleRows();
    const opts = [...(sp[sp.type]?.options || [])];
    const groups = [{ name: null, color: "default", label: "No " + g }, ...opts.map((o) => ({ name: o.name, color: o.color, label: o.name }))];
    const val = (r) => { const v = r.properties[g]; return v?.[sp.type]?.name ?? (Array.isArray(v?.multi_select) ? v.multi_select[0]?.name : null) ?? null; };
    const board = el("div", { style: { display: "flex", gap: "12px", alignItems: "flex-start", paddingTop: "12px" } });
    const shown = this.cols().filter((n) => n !== g);
    for (const grp of groups) {
      const items = rows.filter((r) => (val(r) ?? null) === grp.name);
      if (!items.length && this.view.groupBy.hideEmptyGroups) continue;
      const col = el("div", { style: { width: "260px", flex: "none" } },
        el("div", { style: { display: "flex", alignItems: "center", gap: "8px", height: "32px", padding: "0 2px" } }, grp.name ? tagEl(grp.label, grp.color) : el("span", { class: "muted", text: grp.label }), el("span", { class: "muted", text: items.length })));
      col.addEventListener("dragover", (e) => { e.preventDefault(); col.style.background = "var(--hover)"; });
      col.addEventListener("dragleave", () => (col.style.background = ""));
      col.addEventListener("drop", async (e) => {
        e.preventDefault(); col.style.background = "";
        const id = e.dataTransfer.getData("text/plain"), r = this.rows.find((x) => x.id === id); if (!r || val(r) === grp.name) return;
        try { const p = await API.update(id, { properties: { [g]: sp.type === "multi_select" ? { multi_select: grp.name ? [{ name: grp.name }] : [] } : { [sp.type]: grp.name ? { name: grp.name } : null } } }); this.replaceRow(p); } catch (err) { toast(err.message, true); }
      });
      for (const r of items) {
        const card = el("div", { draggable: "true", style: { background: "var(--bg)", borderRadius: "6px", boxShadow: "rgba(15,15,15,.1) 0 0 0 1px, rgba(15,15,15,.1) 0 2px 4px", padding: "8px 10px", marginBottom: "8px", cursor: "pointer" },
          onclick: () => this.nav.openPage(r.id, this.dbId) });
        card.addEventListener("dragstart", (e) => e.dataTransfer.setData("text/plain", r.id));
        for (const n of shown) {
          const v = r.properties[n], nodes = n === this.titleName ? [el("b", { dir: "auto", text: plainText(v?.title) || "Untitled" })] : valueNodes(v, this.props[n], (id) => this.nav.openPage(id));
          if (nodes.length) card.append(el("div", { style: { padding: "2px 0", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } }, ...nodes));
          const bought = n === this.titleName && this.isMasters && SellMaster.boughtLine(r, (id) => this.nav.openPage(id)); if (bought) card.append(bought);
        }
        col.append(card);
      }
      col.append(el("div", { class: "add-row", style: { border: 0, borderRadius: "4px" }, onclick: () => this.newRow(grp.name ? { [g]: sp.type === "multi_select" ? { multi_select: [{ name: grp.name }] } : { [sp.type]: { name: grp.name } } } : {}) }, "+ New"));
      board.append(col);
    }
    this.wrapEl.replaceChildren(board);
  }
  drawList() {
    const rows = this.visibleRows(), shown = this.cols().filter((n) => n !== this.titleName);
    const list = el("div", { style: { paddingTop: "6px" } });
    for (const r of rows) list.append(el("div", { class: "menu-item", style: { margin: 0, minHeight: "34px", borderBottom: "1px solid var(--line)", borderRadius: 0 }, onclick: () => this.nav.openPage(r.id, this.dbId) },
      el("span", { class: "mi" }, iconEl(r.icon)), el("span", { dir: "auto", style: { flex: 1, fontWeight: 500 }, text: plainText(r.properties[this.titleName]?.title) || "Untitled" }),
      ...shown.flatMap((n) => valueNodes(r.properties[n], this.props[n], (id) => this.nav.openPage(id)))));
    list.append(el("div", { class: "add-row", onclick: () => this.newRow() }, "+ New page"));
    this.wrapEl.replaceChildren(list);
  }
  visibleRows() {
    if (this.st.manual?.length && !this.st.sorts?.length) { // the order the rows were dragged into (new rows stay where they are, on top)
      const pos = new Map(this.st.manual.map((id, i) => [id, i]));
      this.rows.sort((a, b) => (pos.get(a.id) ?? -1) - (pos.get(b.id) ?? -1));
    }
    if (!this.q) return this.rows;
    // like Notion: the search looks in every column, the names of linked pages and the computed ones included
    const words = this.q.split(/\s+/).filter(Boolean);
    return this.rows.filter((r) => { const all = [...Object.values(r.properties).map(searchText), this.isMasters ? SellMaster.boughtText(r) : ""].join(" \u0001 ").toLowerCase(); return words.every((w) => all.includes(w)); });
  }
  drawBody() {
    if (!this.st) return; // still opening
    if (this.view?.type === "board" && this.view.groupBy?.property && this.props[this.view.groupBy.property]) return this.drawBoard();
    if (this.view?.type === "list") return this.drawList();
    const cols = this.cols(), rows = this.visibleRows();
    const total = cols.reduce((a, n) => a + this.width(n), 0) + 34;
    const table = el("table", { class: "tbl" + (this.st.wrap ? " wrap" : ""), style: { width: total + "px" } });
    const cg = el("colgroup"); for (const n of cols) cg.append(el("col", { style: { width: this.width(n) + "px" } })); cg.append(el("col", { style: { width: "34px" } }));
    const tr = el("tr");
    for (const n of cols) {
      const sp = this.props[n];
      const th = el("th", {}, el("div", { class: "th-in", onclick: (e) => propertyMenu(e.currentTarget, { dbId: this.dbId, name: n, sp, table: this }) }, el("span", { class: "pico", text: PICO[sp.type] || "•" }), el("span", { class: "pname", dir: "auto", text: n })));
      const rz = el("div", { class: "resizer" }); rz.addEventListener("mousedown", (e) => this.resize(e, n, rz)); th.append(rz);
      // drag a column header to move the column (like Notion)
      th.draggable = true;
      th.addEventListener("dragstart", (e) => { if (e.target.closest(".resizer")) { e.preventDefault(); return; } e.dataTransfer.setData("text/hexa-col", n); th.classList.add("dragging"); });
      th.addEventListener("dragend", () => th.classList.remove("dragging"));
      th.addEventListener("dragover", (e) => { if ([...e.dataTransfer.types].includes("text/hexa-col")) { e.preventDefault(); const r = th.getBoundingClientRect(); th.classList.toggle("drop-left", e.clientX < r.left + r.width / 2); th.classList.toggle("drop-right", e.clientX >= r.left + r.width / 2); } });
      th.addEventListener("dragleave", () => th.classList.remove("drop-left", "drop-right"));
      th.addEventListener("drop", (e) => {
        const from = e.dataTransfer.getData("text/hexa-col"); if (!from || from === n) return;
        e.preventDefault(); const right = th.classList.contains("drop-right");
        const o = this.st.order.filter((x) => x !== from); o.splice(o.indexOf(n) + (right ? 1 : 0), 0, from);
        this.st.order = o; this.saveState(); this.drawBody();
      });
      tr.append(th);
    }
    tr.append(el("th", {}, el("div", { class: "th-in", title: "عمود", onclick: (e) => this.propsMenu(e.currentTarget) }, el("span", { class: "pico", text: "+" }))));
    const thead = el("thead", {}, tr), tbody = el("tbody");
    if (this.st.group && this.props[this.st.group]) {
      const g = this.st.group, gsp = this.props[g];
      const keyOf = (r) => { const v = r.properties[g]; const ns = valueNodes(v, gsp); return ns.length ? (v?.select?.name ?? v?.status?.name ?? (v?.multi_select ? v.multi_select.map((x) => x.name).join(", ") : null) ?? ns.map((x) => (x.textContent ?? String(x))).join(" ")) : ""; };
      const order = [...(gsp[gsp.type]?.options || []).map((o) => o.name)];
      const groups = new Map(); for (const r of rows) {
        const ms = gsp.type === "multi_select" ? (r.properties[g]?.multi_select || []).map((x) => x.name) : null;
        for (const k of ms ? (ms.length ? ms : [""]) : [keyOf(r)]) { if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); }
      }
      const keys = [...groups.keys()].sort((a, b) => (a === "" ? 1 : b === "" ? -1 : (order.indexOf(a) + 1 || 999) - (order.indexOf(b) + 1 || 999) || String(a).localeCompare(String(b))));
      for (const k of keys) {
        const gk = "hexa.ws.grp." + hexId(this.dbId) + "." + k; let open = localStorage.getItem(gk) !== "0";
        const opt = (gsp[gsp.type]?.options || []).find((o) => o.name === k);
        const head = el("tr", { class: "grp-row" }, el("td", { colspan: String(cols.length + 1) }, el("div", { class: "grp-head", onclick: () => { open = !open; localStorage.setItem(gk, open ? "1" : "0"); this.drawBody(); } },
          el("span", { class: "tg" + (open ? " open" : ""), text: "▶" }), k === "" ? el("span", { class: "muted", text: "No " + g }) : opt ? tagEl(k, opt.color) : el("b", { dir: "auto", text: k }), el("span", { class: "muted", text: String(groups.get(k).length) }))));
        tbody.append(head);
        if (open) for (const r of groups.get(k)) tbody.append(this.rowEl(r, cols));
      }
    } else for (const r of rows) tbody.append(this.rowEl(r, cols));
    table.append(cg, thead, tbody);
    const add = el("div", { class: "add-row", style: { width: total + "px" }, onclick: () => this.newRow() }, el("span", { text: "+" }), "New page");
    const LBL = { count: "COUNT", count_values: "VALUES", count_unique: "UNIQUE", count_empty: "EMPTY", count_not_empty: "NOT EMPTY", percent_empty: "EMPTY", percent_not_empty: "NOT EMPTY", sum: "SUM", average: "AVERAGE", median: "MEDIAN", min: "MIN", max: "MAX", range: "RANGE", checked: "CHECKED", unchecked: "UNCHECKED" };
    const calc = el("div", { class: "calc-row", style: { width: total + "px" } }, ...cols.map((n) => {
      const fn = this.calcOf(n);
      const c = el("div", { class: "calc-cell" + (fn ? " on" : ""), style: { width: this.width(n) + "px" }, onclick: (e) => this.calcMenu(e.currentTarget, n) });
      if (fn) c.append(el("span", { class: "cl", text: LBL[fn] + " " }), el("span", { class: "cv", text: String(this.calcValue(fn, n, rows)) }));
      else c.append(el("span", { class: "cl hint", text: "Calculate ⌄" }));
      return c;
    }));
    this.wrapEl.replaceChildren(table, add, calc);
    if (this.sel?.size) { for (const id of [...this.sel]) if (!this.rows.some((x) => x.id === id)) this.sel.delete(id); this.drawSelBar(); }
    const fz = this.st.freeze ?? -1;
    if (fz >= 0) { // freeze columns up to this one (sticky on horizontal scroll)
      let left = 0; const lefts = cols.map((n) => { const l = left; left += this.width(n); return l; });
      table.querySelectorAll("tr").forEach((tr) => { if (tr.classList.contains("grp-row")) return; [...tr.children].forEach((c, i) => { if (i <= fz) { c.classList.add("frozen"); c.style.left = lefts[i] + "px"; if (i === fz) c.classList.add("frozen-last"); } }); });
    }
    if (!rows.length && !this.loadSeqBusy) this.wrapEl.insertBefore(el("div", { class: "empty-note", text: this.rows.length ? "مفيش نتايج للبحث ده" : "مفيش صفوف" }), add);
  }
  rowEl(r, cols) {
    const tr = el("tr", { "data-id": r.id, "data-href": "db=" + hexId(this.dbId) + "&p=" + hexId(r.id) });
    tr.addEventListener("contextmenu", (e) => { e.preventDefault(); this.rowMenu({ left: e.clientX, top: e.clientY, right: e.clientX, bottom: e.clientY, width: 0 }, r); });
    for (const n of cols) {
      const sp = this.props[n], v = r.properties[n];
      const cell = el("div", { class: "cell" + (isNumeric(v) ? " num" : "") + (READONLY.has(sp.type) ? " ro" : "") });
      if (sp.type === "title") {
        const t = plainText(v?.title);
        cell.append(el("div", { class: "title-cell" }, r.icon ? el("span", { class: "pg-ico" }, iconEl(r.icon)) : null, el("span", { class: "t", dir: "auto", text: t || "Untitled", style: t ? {} : { color: "var(--text3)" } }),
          Outbox.has(r.id) ? el("span", { class: "wait-mark", title: "لسه ما اتبعتش، هيتبعت لوحده لما النت يرجع", text: "⏳" }) : null,
          this.isChilds && SellMaster.isSelf(r) ? el("span", { class: "sm-tag", title: "ده الماستر نفسه، مش محسوب تشيلد", text: "👨‍💼 ماستر" }) : null));
        const bought = this.isMasters && SellMaster.boughtLine(r, (id) => this.nav.openPage(id)); if (bought) cell.append(bought);
      } else if (this.st.bars?.[n] && isNumeric(v)) {
        const x = Number(v.number ?? v.formula?.number ?? v.rollup?.number);
        if (Number.isFinite(x)) cell.append(el("div", { class: "nbar" }, el("span", { class: "nv", text: fmtNum(x) }), el("div", { class: "nb" }, el("div", { style: { width: Math.max(0, Math.min(100, x / this.st.bars[n] * 100)) + "%" } }))));
      } else if (this.st.bars?.[n] && v?.type === "formula" && v.formula?.type === "date" && v.formula.date?.start) { // a date: the bar shows the days left
        const left = Math.round((new Date(v.formula.date.start.slice(0, 10) + "T00:00:00") - new Date(new Date().toDateString())) / 86400000);
        const full = left - 1; // whole days, the same number «Plus End» shows in PS ORDERS
        cell.classList.add("dbar-cell");
        cell.append(el("div", { class: "nbar dbar", title: (left >= 0 ? "بيخلص يوم " : "خلص يوم ") + v.formula.date.start.slice(0, 10).split("-").reverse().join("/") }, el("span", { class: "nv" + (left < 0 ? " muted" : ""), dir: "rtl", text: left < 0 ? "خلص" : left === 0 ? "النهارده" : left === 1 ? "بكرة" : daysText(full) }),
          el("div", { class: "nb" + (left <= 7 ? " low" : "") }, el("div", { style: { width: Math.max(0, Math.min(100, left / this.st.bars[n] * 100)) + "%" } }))));
      } else cell.append(...valueNodes(n === "childs" && this.isMasters && v ? { ...v, relation: SellMaster.kids(r).real.map((id) => ({ id })) } : v, sp, (id) => this.nav.openPage(id)));
      if (this.st.wrapCols?.[n]) cell.classList.add("wrapc");
      const td = el("td", {}, cell);
      // OPEN on the first column (Notion shows it by the name you see first, e.g. «Orders» in PS ORDERS)
      if (n === cols[0]) td.append(el("button", { class: "open-btn", onclick: (e) => { e.stopPropagation(); this.nav.openPage(r.id, this.dbId); } }, "⤢ OPEN"));
      const ct = sp.type === "number" ? "" : copyText(v); // copy button on text cells (Password, ids...)
      if (ct) { td.classList.add("has-copy"); td.append(el("button", { class: "copy-btn", title: "Copy", text: "⧉", onclick: (e) => { e.stopPropagation(); navigator.clipboard.writeText(ct); toast("اتنسخ"); } })); }
      if (sp.type === "rollup" && sp.rollup?.function === "show_original") { td.classList.add("ro-edit"); td.addEventListener("click", (e) => {
        if (e.target.closest(".rel, a, .copy-btn")) return;
        editRollup(td, this.props, r, n, async () => { const p = await API.page(r.id); const i = this.rows.findIndex((x) => x.id === r.id); if (i >= 0) this.rows[i] = p; this.drawBody(); }, (id) => this.nav.openPage(id));
      }); }
      if (!READONLY.has(sp.type)) td.addEventListener("click", (e) => {
        if (e.target.closest(".rel, a, .copy-btn")) return;
        if (sp.type === "title" && innerWidth <= 760) return this.nav.openPage(r.id, this.dbId); // phone: tapping the name opens the page (Notion app)
        this.edit(td, r, n);
      });
      tr.append(td);
    }
    tr.append(el("td"));
    this.gutter(tr, r);
    return tr;
  }
  /* Notion's row handles on the left: «+» new row under it, «⋮⋮» drag to move it, ☐ select it */
  gutter(tr, r) {
    const first = tr.firstElementChild; if (!first || this.opts.inline && innerWidth <= 760) return;
    this.sel = this.sel || new Set();
    const on = this.sel.has(r.id);
    if (on) tr.classList.add("sel");
    const box = el("input", { type: "checkbox", class: "row-cb", title: "حدّد", checked: on, onclick: (e) => e.stopPropagation(), onchange: (e) => this.select(r.id, e.target.checked) });
    const grip = el("span", { class: "row-grip", title: "اسحب عشان تحرّك الصف", text: "⋮⋮" });
    grip.draggable = true;
    grip.addEventListener("dragstart", (e) => { e.stopPropagation(); e.dataTransfer.setData("text/hexa-row", r.id); e.dataTransfer.effectAllowed = "move"; tr.classList.add("dragging"); this.dragRow = r.id; });
    grip.addEventListener("dragend", () => { tr.classList.remove("dragging"); this.dragRow = null; this.wrapEl.querySelectorAll(".drop-above, .drop-below").forEach((x) => x.classList.remove("drop-above", "drop-below")); });
    tr.addEventListener("dragover", (e) => {
      if (!this.dragRow || this.dragRow === r.id) return;
      e.preventDefault(); const b = tr.getBoundingClientRect(), up = e.clientY < b.top + b.height / 2;
      this.wrapEl.querySelectorAll(".drop-above, .drop-below").forEach((x) => x.classList.remove("drop-above", "drop-below"));
      tr.classList.add(up ? "drop-above" : "drop-below");
    });
    tr.addEventListener("drop", (e) => {
      const from = this.dragRow; if (!from || from === r.id) return;
      e.preventDefault(); const below = tr.classList.contains("drop-below"); tr.classList.remove("drop-above", "drop-below");
      this.moveRow(from, r.id, below);
    });
    const add = el("span", { class: "row-add", title: "صفحة جديدة تحت الصف ده", text: "+", onclick: (e) => { e.stopPropagation(); this.newRow(null, { after: r.id }); } });
    first.append(el("div", { class: "row-gut", onclick: (e) => e.stopPropagation() }, add, grip, box));
  }
  select(id, on) {
    this.sel = this.sel || new Set();
    if (on) this.sel.add(id); else this.sel.delete(id);
    this.wrapEl.querySelector(`tr[data-id="${id}"]`)?.classList.toggle("sel", on);
    this.drawSelBar();
  }
  // the bar that shows when rows are selected: how many, delete, duplicate, clear
  drawSelBar() {
    const n = this.sel?.size || 0;
    this.wrapEl.classList.toggle("selecting", n > 0);
    let bar = this.wrapEl.querySelector(".sel-bar");
    if (!n) { bar?.remove(); return; }
    if (!bar) { bar = el("div", { class: "sel-bar" }); this.wrapEl.prepend(bar); }
    bar.replaceChildren(el("b", { text: n + " متحدد" }),
      el("button", { class: "btn-plain", text: "☑ حدّد الكل", onclick: () => { for (const r of this.visibleRows()) this.sel.add(r.id); this.drawBody(); } }),
      el("button", { class: "btn-plain", text: "❐ اعمل نسخة", onclick: () => this.bulkCopy() }),
      el("button", { class: "btn-plain danger", text: "🗑 امسح", onclick: () => this.bulkTrash() }),
      el("button", { class: "btn-plain", text: "✕ شيل التحديد", onclick: () => { this.sel.clear(); this.drawBody(); } }));
  }
  async bulkTrash() {
    const ids = [...this.sel]; if (!ids.length) return;
    let ok = 0;
    for (const id of ids) { try { await API.update(id, { in_trash: true }); ok++; } catch (e) { toast(e.message, true); } }
    this.rows = this.rows.filter((x) => !this.sel.has(x.id)); this.sel.clear(); this.drawBody(); App.refreshCounts();
    toast(ok + " صفحة اتنقلت للزبالة — Ctrl+Z يرجّع آخر واحدة، والباقي من Trash");
  }
  async bulkCopy() {
    const ids = [...this.sel]; let ok = 0;
    for (const id of ids) { const r = this.rows.find((x) => x.id === id); if (!r) continue; try { const p = await API.create(this.dbId, copyProps(r), r.icon ? { icon: r.icon } : {}); this.rows.splice(this.rows.indexOf(r) + 1, 0, p); ok++; } catch (e) { toast(e.message, true); } }
    this.sel.clear(); this.drawBody(); toast("اتعمل " + ok + " نسخة");
  }
  // drag a row: like Notion, only when the view isn't sorted (the order is then the view's own, kept for everyone on this device)
  moveRow(from, to, below) {
    if (this.st.sorts?.length) return toast("الجدول ده مترتب بـ Sort. شيل الـ Sort الأول عشان تقدر تحرّك الصفوف بإيدك.", true);
    const ids = this.rows.map((x) => x.id), i = ids.indexOf(from); if (i < 0) return;
    const [row] = this.rows.splice(i, 1);
    const j = this.rows.findIndex((x) => x.id === to); this.rows.splice(j + (below ? 1 : 0), 0, row);
    this.st.manual = this.rows.map((x) => x.id); this.saveState(); this.drawBody();
  }
  edit(td, r, n) {
    openEditor(td, r, n, this.props[n], async (val) => {
      try {
        const p = await API.update(r.id, { properties: { [n]: val } });
        const i = this.rows.findIndex((x) => x.id === r.id); if (i >= 0) this.rows[i] = p;
        await API.resolveTitles(relIds(p.properties[n]));
        this.drawBody();
      } catch (e) { toast(e.message, true); }
    }, (id) => this.nav.openPage(id));
  }
  replaceRow(p) { const i = this.rows.findIndex((x) => x.id === p.id); if (i >= 0) { if (p.archived) this.rows.splice(i, 1); else this.rows[i] = p; this.drawBody(); } }
  // like Notion: «New» at the top puts the page first, «+ New page» at the bottom puts it last
  async newRow(preset, where = "bottom") {
    try {
      const props = { ...(preset || {}) };
      for (const f of this.st.filters) { // new page inside a filtered view gets the filter's value, like Notion
        const sp = this.props[f.prop]; if (!sp || f.op !== "equals" && f.op !== "contains") continue;
        if (sp.type === "select") props[f.prop] = { select: { name: f.value } };
        if (sp.type === "multi_select") props[f.prop] = { multi_select: [{ name: f.value }] };
        if (sp.type === "checkbox") props[f.prop] = { checkbox: f.value === true || f.value === "true" };
      }
      const tpl = Templates.of(this.dbId);
      for (const [k, v] of Object.entries(tpl?.properties || {})) if (!(k in props) && this.props[k]) props[k] = v;
      const p = await API.create(this.dbId, props, tpl?.icon ? { icon: tpl.icon } : {});
      if (where === "top") this.rows.unshift(p);
      else if (where?.after) { const i = this.rows.findIndex((x) => x.id === where.after); this.rows.splice(i + 1, 0, p); }
      else this.rows.push(p);
      if (this.st.manual || where?.after && !this.st.sorts?.length) { this.st.manual = this.rows.map((x) => x.id); this.saveState(); }
      this.drawBody();
      if (where === "top") (this.host.closest?.(".scroller") || this.host).scrollTo?.({ top: 0 });
      this.nav.openPage(p.id, this.dbId);
    } catch (e) { toast(e.message, true); }
  }
  resize(e, n, rz) {
    e.preventDefault(); e.stopPropagation();
    const x0 = e.clientX, w0 = this.width(n); rz.classList.add("drag");
    const move = (ev) => { this.st.widths[n] = Math.max(60, w0 + ev.clientX - x0); this.drawBody(); };
    const up = () => { removeEventListener("mousemove", move); removeEventListener("mouseup", up); this.saveState(); };
    addEventListener("mousemove", move); addEventListener("mouseup", up);
  }

  /* -------------------------------------------------- menus */
  rowMenu(anchor, r) {
    Pop.menu(anchor, [
      { icon: "⤢", text: "افتح", run: () => this.nav.openPage(r.id, this.dbId) },
      { icon: "⧉", text: "انسخ اللينك", run: () => { navigator.clipboard.writeText(location.href.split("#")[0] + "#p=" + hexId(r.id)); toast("اتنسخ"); } },
      { icon: "❐", text: "اعمل نسخة", run: () => this.duplicate(r) },
      ...(Invoice.isOrders(this.dbId) ? [{ icon: "🧾", text: "فاتورة للزبون (PDF)", run: () => Invoice.open(r) }] : []),
      "-",
      { icon: "🗑", text: "امسح", danger: true, run: () => this.trash(r) },
    ]);
  }
  async duplicate(r) {
    const props = copyProps(r);
    try { const p = await API.create(this.dbId, props); this.rows.push(p); this.drawBody(); toast("اتعملت نسخة"); } catch (e) { toast(e.message, true); }
  }
  async trash(r) {
    try { await API.update(r.id, { in_trash: true }); this.rows = this.rows.filter((x) => x.id !== r.id); this.drawBody(); toast("اتنقلت للزبالة"); App.refreshCounts(); }
    catch (e) { toast(e.message, true); }
  }
  headerMenu(anchor, n) {
    const sp = this.props[n];
    const items = [
      { label: n },
      { icon: "↑", text: "رتّب تصاعدي", run: () => { this.st.sorts = [{ prop: n, dir: "ascending" }]; this.apply(); } },
      { icon: "↓", text: "رتّب تنازلي", run: () => { this.st.sorts = [{ prop: n, dir: "descending" }]; this.apply(); } },
      { icon: "⚲", text: "فلتر", run: () => { this.st.filters.push({ prop: n, op: (OPS[this.kindOf(n)] || OPS.text)[0][0], value: "" }); this.saveState(); this.render(); this.drawBody(); this.filterMenu(this.host.querySelector(".tool")); } },
      { icon: "↔", text: "رجّع العرض الأصلي", run: () => { delete this.st.widths[n]; this.saveState(); this.drawBody(); } },
    ];
    if (["number", "formula", "rollup"].includes(sp.type)) items.push(this.st.bars?.[n] > 0
      ? { icon: "#", text: "اعرضه رقم بس", run: () => { this.st.bars[n] = 0; this.saveState(); this.drawBody(); } }
      : { icon: "▬", text: "اعرضه كشريط (Bar)", run: () => { const d = Number(prompt("الشريط يتملى لحد كام؟", "100")); if (d > 0) { this.st.bars = { ...(this.st.bars || {}), [n]: d }; this.saveState(); this.drawBody(); } } });
    if (sp.type !== "title") items.push({ icon: "⊘", text: "اخفي العمود", run: () => { this.st.hidden.push(n); this.saveState(); this.drawBody(); } });
    items.push("-", { icon: "◀", text: "حرّكه شمال", run: () => this.move(n, -1) }, { icon: "▶", text: "حرّكه يمين", run: () => this.move(n, 1) });
    Pop.menu(anchor, items);
  }
  move(n, d) { const o = this.st.order, i = o.indexOf(n), j = i + d; if (j < 0 || j >= o.length) return; [o[i], o[j]] = [o[j], o[i]]; this.saveState(); this.drawBody(); }
  propsMenu(anchor) {
    const list = el("div");
    const draw = () => {
      list.replaceChildren(el("div", { class: "menu-label", text: "الأعمدة اللي باينة" }));
      for (const n of this.st.order) {
        const sp = this.props[n], shown = !this.st.hidden.includes(n);
        list.append(el("div", { class: "menu-item", onclick: () => { if (sp.type === "title") return; this.st.hidden = shown ? [...this.st.hidden, n] : this.st.hidden.filter((x) => x !== n); this.saveState(); this.drawBody(); draw(); } },
          el("span", { class: "mi", text: PICO[sp.type] || "•" }), el("span", { dir: "auto", style: { flex: 1 }, text: n }), el("span", { class: "muted", text: shown ? "👁" : "—" })));
      }
      list.append(el("div", { class: "menu-sep" }),
        el("div", { class: "menu-item", onclick: () => { this.st.hidden = []; this.saveState(); this.drawBody(); draw(); } }, el("span", { class: "mi", text: "👁" }), "اظهر الكل"),
        el("div", { class: "menu-item", onclick: () => { this.st.hidden = this.st.order.filter((n) => this.props[n].type !== "title"); this.saveState(); this.drawBody(); draw(); } }, el("span", { class: "mi", text: "—" }), "اخفي الكل"),
        el("div", { class: "menu-item", onclick: () => { this.st.wrap = !this.st.wrap; this.saveState(); this.drawBody(); draw(); } }, el("span", { class: "mi", text: "↩" }), this.st.wrap ? "متلفّش الكلام" : "لفّ الكلام في الخانات"),
        el("div", { class: "menu-item", onclick: () => { Pop.close(); this.resetView(); } }, el("span", { class: "mi", text: "⟲" }), "رجّع الفيو زي نوشن"),
        el("div", { class: "menu-sep" }),
        el("div", { class: "menu-item", onclick: () => this.deletedProps(anchor) }, el("span", { class: "mi", text: "🗑" }), "Deleted properties"));
    };
    draw();
    Pop.open(anchor, list, { width: 290 });
  }
  async deletedProps(anchor) {
    try {
      const r = await API.call("POST", "/hexa/props/deleted", { database: this.dbId });
      const list = el("div", {}, el("div", { class: "menu-label", text: "Deleted properties" }));
      if (!r.deleted.length) list.append(el("div", { class: "muted", style: { padding: "6px 10px" }, text: "مفيش خصائص ممسوحة" }));
      for (const d of r.deleted) list.append(el("div", { class: "menu-item" }, el("span", { class: "mi", text: PICO[d.type === "text" ? "rich_text" : d.type] || "•" }), el("span", { dir: "auto", style: { flex: 1 }, text: d.name }),
        el("button", { class: "top-btn", text: "Restore", onclick: async () => { try { await API.call("POST", "/hexa/props/restore", { database: this.dbId, id: d.id }); Pop.closeAll(); toast("رجعت"); reopenDb(this.dbId); } catch (e) { toast(e.message, true); } } })));
      Pop.open(anchor, list, { width: 300 });
    } catch (e) { toast(e.message, true); }
  }
  apply() { this.saveState(); this.render(); this.drawBody(); this.load(); }
  filterMenu(anchor) {
    const box = el("div");
    const draw = () => {
      box.replaceChildren();
      if (!this.st.filters.length) box.append(el("div", { class: "menu-label", text: "مفيش فلاتر لسه" }));
      this.st.filters.forEach((f, i) => {
        const propSel = el("select", { class: "fsel", style: { maxWidth: "130px" } }, ...this.names.map((n) => el("option", { value: n, selected: n === f.prop }, n)));
        const kind = this.kindOf(f.prop), ops = OPS[kind] || OPS.text;
        const opSel = el("select", { class: "fsel" }, ...ops.map(([k, l]) => el("option", { value: k, selected: k === f.op }, l)));
        let valIn;
        if (NOVALUE.has(f.op)) valIn = el("span");
        else if (kind === "checkbox") valIn = el("select", { class: "fsel" }, el("option", { value: "true", selected: f.value === true || f.value === "true" }, "✓ متعلّم"), el("option", { value: "false", selected: f.value === false || f.value === "false" }, "✗ مش متعلّم"));
        else if (kind === "select" || kind === "multi") { const sp = this.props[f.prop]; valIn = el("select", { class: "fsel", style: { maxWidth: "140px" } }, el("option", { value: "" }, "—"), ...((sp[sp.type]?.options) || []).map((o) => el("option", { value: o.name, selected: o.name === f.value }, o.name))); }
        else valIn = el("input", { class: "fsel", type: kind === "date" ? "date" : kind === "number" ? "number" : "text", value: f.value ?? "", placeholder: "القيمة", dir: "auto", style: { width: "130px" } });
        propSel.onchange = () => { f.prop = propSel.value; f.kind = this.kindOf(f.prop); f.op = (OPS[f.kind] || OPS.text)[0][0]; f.value = f.kind === "checkbox" ? true : ""; draw(); };
        opSel.onchange = () => { f.op = opSel.value; draw(); };
        valIn.onchange = () => { f.value = kind === "checkbox" ? valIn.value === "true" : valIn.value; };
        if (valIn.tagName === "INPUT") valIn.addEventListener("keydown", (e) => { if (e.key === "Enter") { f.value = valIn.value; Pop.close(); } });
        box.append(el("div", { class: "filter-row" }, el("span", { class: "muted", style: { width: "34px" }, text: i ? "و" : "لو" }), propSel, opSel, valIn,
          el("button", { class: "icon-btn", text: "×", onclick: () => { this.st.filters.splice(i, 1); draw(); } })));
      });
      box.append(el("div", { class: "menu-sep" }), el("div", { class: "link-btn", onclick: () => { const n = this.titleName; this.st.filters.push({ prop: n, kind: "text", op: "contains", value: "" }); draw(); } }, "+ زوّد فلتر"));
      if (this.st.filters.length) box.append(el("div", { class: "link-btn", style: { color: "var(--red)" }, onclick: () => { this.st.filters = []; draw(); } }, "امسح كل الفلاتر"));
    };
    draw();
    const before = JSON.stringify(this.st.filters);
    Pop.open(anchor, box, { width: 560, onClose: () => {
      box.querySelectorAll("input").forEach(() => {});
      for (const f of this.st.filters) if (!f.kind) f.kind = this.kindOf(f.prop);
      if (JSON.stringify(this.st.filters) !== before) this.apply();
    } });
  }
  sortMenu(anchor) {
    const box = el("div");
    const opts = [["__created", "Created time"], ...this.names.filter((n) => !["relation"].includes(this.props[n].type)).map((n) => [n, n])];
    const draw = () => {
      box.replaceChildren();
      if (!this.st.sorts.length) box.append(el("div", { class: "menu-label", text: "مفيش ترتيب" }));
      this.st.sorts.forEach((s, i) => {
        const ps = el("select", { class: "fsel", style: { maxWidth: "200px" } }, ...opts.map(([k, l]) => el("option", { value: k, selected: k === s.prop }, l)));
        const ds = el("select", { class: "fsel" }, el("option", { value: "ascending", selected: s.dir === "ascending" }, "تصاعدي"), el("option", { value: "descending", selected: s.dir === "descending" }, "تنازلي"));
        ps.onchange = () => { s.prop = ps.value; }; ds.onchange = () => { s.dir = ds.value; };
        box.append(el("div", { class: "filter-row" }, ps, ds, el("button", { class: "icon-btn", text: "×", onclick: () => { this.st.sorts.splice(i, 1); draw(); } })));
      });
      box.append(el("div", { class: "menu-sep" }), el("div", { class: "link-btn", onclick: () => { this.st.sorts.push({ prop: this.titleName, dir: "ascending" }); draw(); } }, "+ زوّد ترتيب"));
    };
    draw();
    const before = JSON.stringify(this.st.sorts);
    Pop.open(anchor, box, { width: 380, onClose: () => { if (JSON.stringify(this.st.sorts) !== before) this.apply(); } });
  }
}

/* a database block inside a page that Notion shows as a link (not inline): clicking opens it as its own page */
const LINK_ICONS = { Masters: "👨‍💼", Childs: "🧒" };
function linkDb(b, ctx) {
  const t = (b.child_database || {}).title || "Untitled", bid = hexId(b.id), from = App.peek?.id ? hexId(App.peek.id) : "";
  const icon = LINK_ICONS[t.trim()] ? { type: "emoji", emoji: LINK_ICONS[t.trim()] } : API.dbInfo(b.id)?.icon;
  const href = "lv=" + bid + (from ? "&in=" + from : "") + "&t=" + encodeURIComponent(t);
  return el("div", { class: "bchild", "data-href": href, onclick: async () => {
    await Views.load();
    if (!Views.data?._linked?.[bid] && API.dbInfo(b.id)) return App.go("db", b.id); // the database itself -> its own page
    location.hash = href;
  } }, el("span", { class: "pg-ico" }, iconEl(icon, "🗂️")), el("u", { dir: "auto", text: t }));
}
function linkIcon(t, bid) { return LINK_ICONS[(t || "").trim()] ? { type: "emoji", emoji: LINK_ICONS[t.trim()] } : API.dbInfo(bid)?.icon; }

/* a database block inside a page (Notion "linked view"): the saved view of that block, or the database itself */
function inlineDb(b, ctx) {
  const d = b.child_database || {};
  const host = el("div", { class: "inline-db" }, el("div", { class: "loading", style: { padding: "8px 0" }, text: "بيحمّل…" }));
  (async () => {
    await Views.load();
    const lk = Views.data?._linked?.[hexId(b.id)];
    const dbId = lk ? lk.db : API.dbInfo(b.id) ? b.id : null;
    if (!dbId) { host.replaceChildren(el("div", { class: "bchild" }, el("span", { text: "🗂️" }), el("u", { dir: "auto", text: d.title || "Untitled" }))); return; }
    const tv = new TableView(dbId, host, App, { view: lk?.view, inline: true, title: d.title });
    try { await tv.mount(); } catch (e) { host.replaceChildren(el("div", { class: "muted", text: e.message })); }
  })();
  return host;
}

/* 1 -> يوم واحد, 2 -> يومين, 3..10 -> أيام, 11+ -> يوم */
function daysText(n) { return n === 1 ? "يوم واحد" : n === 2 ? "يومين" : n + (n <= 10 ? " أيام" : " يوم"); }

/* a page's values as a new page would take them ("Duplicate") */
function copyProps(r) {
    const props = {};
    for (const [n, v] of Object.entries(r.properties)) {
    if (READONLY.has(v.type)) continue;
    if (v.type === "title") props[n] = { title: richText(plainText(v.title) + " (نسخة)") };
    else if (v.type === "rich_text") props[n] = { rich_text: richText(plainText(v.rich_text)) };
    else if (v.type === "relation") props[n] = { relation: v.relation.map((x) => ({ id: x.id })) };
    else if (v.type === "select" || v.type === "status") props[n] = { [v.type]: v[v.type] ? { name: v[v.type].name } : null };
    else if (v.type === "multi_select") props[n] = { multi_select: v.multi_select.map((o) => ({ name: o.name })) };
    else if (v.type === "date") props[n] = { date: v.date ? { start: v.date.start, end: v.date.end || null } : null };
    else props[n] = { [v.type]: v[v.type] };
  }
  return props;
}
