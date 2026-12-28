/* HEXA Workspace: popovers, how each property shows, and the editor for each property type */
"use strict";

/* ---------------------------------------------------------------- popovers */
const Pop = {
  stack: [],
  open(anchor, content, opts = {}) {
    const ov = el("div", { class: "overlay" }), box = el("div", { class: "pop" + (opts.editor ? " editor" : "") }, content);
    ov.addEventListener("mousedown", (e) => { if (e.target === ov) while (this.stack.includes(item)) this.close(); });
    if (opts.flyout) document.body.append(box); else document.body.append(ov, box);
    const r = anchor.getBoundingClientRect ? anchor.getBoundingClientRect() : anchor;
    const w = opts.width || Math.max(r.width, opts.minWidth || 240);
    box.style.width = w + "px";
    let left = opts.cover ? r.left : r.left, top = opts.cover ? r.top : r.bottom + 4;
    if (opts.flyout && left + w > innerWidth - 8 && opts.altLeft != null) left = opts.altLeft - w;
    box.style.left = Math.max(8, Math.min(left, innerWidth - w - 8)) + "px";
    box.style.top = top + "px";
    requestAnimationFrame(() => { const b = box.getBoundingClientRect(); if (b.bottom > innerHeight - 8) box.style.top = Math.max(8, (opts.cover ? r.bottom : r.top - 4) - b.height) + "px"; });
    const item = { ov, box, onClose: opts.onClose };
    this.stack.push(item);
    const f = box.querySelector("[autofocus], input, textarea"); if (f) setTimeout(() => f.focus(), 0);
    return item;
  },
  close() {
    const it = this.stack.pop(); if (!it) return;
    it.ov.remove(); Pop.fade(it.box);
    if (it.onClose) it.onClose();
  },
  fade(box) { box.classList.add("out"); setTimeout(() => box.remove(), 110); },
  closeAll() { while (this.stack.length) this.close(); },
  closeItem(it) { const i = this.stack.indexOf(it); if (i < 0) return; this.stack.splice(i, 1); it.ov.remove(); Pop.fade(it.box); if (it.onClose) it.onClose(); },
  menu(anchor, items, opts = {}) {
    const list = el("div");
    // submenus open on hover and close when the mouse leaves them, like Notion (one at a time)
    let fly = null, flyRow = null, t = 0;
    const closeFly = () => { clearTimeout(t); if (fly) { this.closeItem(fly); fly = null; flyRow?.classList.remove("sub-open"); flyRow = null; } };
    const later = () => { clearTimeout(t); t = setTimeout(closeFly, 250); };
    const openFly = (row, it) => {
      clearTimeout(t);
      if (flyRow === row && fly && this.stack.includes(fly)) return;
      closeFly();
      const r = row.getBoundingClientRect(), pb = row.closest(".pop")?.getBoundingClientRect() || r;
      fly = Pop.menu({ left: pb.right + 2, right: pb.right + 2, top: r.top - 6, bottom: r.top - 6, width: 0 }, typeof it.sub === "function" ? it.sub() : it.sub, { width: it.subWidth || 230, flyout: true, altLeft: pb.left - 2 });
      flyRow = row; row.classList.add("sub-open");
      fly.box.addEventListener("mouseenter", () => clearTimeout(t));
      fly.box.addEventListener("mouseleave", later);
    };
    for (const it of items) {
      if (it === "-") { list.append(el("div", { class: "menu-sep" })); continue; }
      if (it.label) { list.append(el("div", { class: "menu-label", text: it.label })); continue; }
      if (it.node) { list.append(it.node); continue; }
      const row = el("div", { class: "menu-item" + (it.danger ? " danger" : "") + (it.sub ? " has-sub" : ""), onclick: (e) => {
        if (it.sub) { e.stopPropagation(); openFly(row, it); return; }
        if (opts.flyout && !it.keep) { this.closeAll(); it.run && it.run(); return; }
        closeFly(); if (!it.keep) this.close(); it.run && it.run(); } },
        el("span", { class: "mi", text: it.icon || "" }), el("span", { style: { flex: 1 }, text: it.text }), it.check ? el("span", { class: "muted", text: "✓" }) : null, it.sub ? el("span", { class: "muted", text: "›" }) : null);
      if (it.sub) { row.addEventListener("mouseenter", () => openFly(row, it)); row.addEventListener("mouseleave", later); }
      else row.addEventListener("mouseenter", () => { if (fly) later(); });
      list.append(row);
    }
    const me = this.open(anchor, list, opts);
    const onClose = me.onClose; me.onClose = () => { closeFly(); onClose && onClose(); };
    return me;
  },
};
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && Pop.stack.length) { e.preventDefault(); Pop.close(); } });

/* ---------------------------------------------------------------- colors */
const COLOR = (c) => `var(--c-${c || "default"})`;
function tagEl(name, color, onX) {
  const t = el("span", { class: "tag", style: { background: COLOR(color) }, dir: "auto" }, name);
  if (onX) t.append(el("span", { class: "x", text: "×", onclick: (e) => { e.stopPropagation(); onX(); } }));
  return t;
}
function optColor(sp, name) { const o = (sp?.select?.options || sp?.multi_select?.options || sp?.status?.options || []).find((x) => x.name === name); return o?.color || "default"; }

/* ---------------------------------------------------------------- showing a value */
function relEl(id, openPage) {
  const t = API.titles.get(id);
  const a = el("span", { class: "rel", "data-href": "p=" + hexId(id), onclick: (e) => { e.stopPropagation(); openPage && openPage(id); } },
    el("span", { class: "ri" }, iconEl(t?.icon)), el("span", { class: "t", dir: "auto", text: t ? (t.title || "Untitled") : "…" }));
  return a;
}
function formulaText(f) {
  if (!f) return "";
  switch (f.type) { case "number": return fmtNum(f.number); case "string": return f.string ?? ""; case "boolean": return f.boolean; case "date": return fmtDate(f.date?.start); }
  return "";
}
function itemNodes(item, sp, openPage) {
  // one entry of a rollup array -> nodes
  switch (item.type) {
    case "relation": return (item.relation || []).map((r) => relEl(r.id, openPage));
    case "select": return item.select ? [tagEl(item.select.name, item.select.color)] : [];
    case "multi_select": return (item.multi_select || []).map((o) => tagEl(o.name, o.color));
    case "formula": { const v = formulaText(item.formula); return v === "" || v == null ? [] : [el("span", { dir: "auto", text: String(v) })]; }
    case "date": return item.date ? [el("span", { text: fmtDate(item.date.start) })] : [];
    case "number": return item.number == null ? [] : [el("span", { text: fmtNum(item.number) })];
    case "title": case "rich_text": return [el("span", { dir: "auto", text: plainText(item[item.type]) })];
    case "checkbox": return [el("span", { class: "cb" + (item.checkbox ? " on" : "") })];
  }
  return [];
}
/** nodes for a property value (table cell or page property). */
function valueNodes(v, sp, openPage) {
  if (!v) return [];
  switch (v.type) {
    case "title": case "rich_text": { const s = plainText(v[v.type]); return s ? [el("span", { dir: "auto", text: s })] : []; }
    case "number": return v.number == null ? [] : [fmtNum(v.number)];
    case "checkbox": return [el("span", { class: "cb" + (v.checkbox ? " on" : "") })];
    case "select": case "status": return v[v.type] ? [tagEl(v[v.type].name, v[v.type].color || optColor(sp, v[v.type].name))] : [];
    case "multi_select": return (v.multi_select || []).map((o) => tagEl(o.name, o.color || optColor(sp, o.name)));
    case "date": return v.date ? [fmtDate(v.date.start) + (v.date.end ? " → " + fmtDate(v.date.end) : "")] : [];
    case "url": return v.url ? [el("a", { class: "url", href: v.url, target: "_blank", rel: "noreferrer", onclick: (e) => e.stopPropagation(), text: v.url })] : [];
    case "email": case "phone_number": return v[v.type] ? [el("span", { class: "url", text: v[v.type] })] : [];
    case "relation": return (v.relation || []).map((r) => relEl(r.id, openPage));
    case "formula": {
      if (v.formula?.type === "boolean") return [el("span", { class: "cb" + (v.formula.boolean ? " on" : "") })];
      const s = formulaText(v.formula); return s === "" || s == null ? [] : [el("span", { dir: "auto", text: String(s) })];
    }
    case "rollup": {
      const r = v.rollup || {};
      if (r.type === "number") return r.number == null ? [] : [fmtNum(r.number)];
      if (r.type === "date") return r.date ? [fmtDate(r.date.start)] : [];
      const out = []; for (const it of r.array || []) { const n = itemNodes(it, sp, openPage); if (out.length && n.length && it.type === "formula") out.push(", "); out.push(...n); }
      return out;
    }
    case "created_time": return [fmtDate(v.created_time)];
    case "last_edited_time": return [fmtDate(v.last_edited_time)];
    case "created_by": case "last_edited_by": { const u = userInfo(v[v.type]); return u?.name ? [personEl(u.name, u.avatar || "")] : []; }
    case "unique_id": return v.unique_id?.number == null ? [] : [(v.unique_id.prefix ? v.unique_id.prefix + "-" : "") + v.unique_id.number];
  }
  return [];
}
function isNumeric(v) { return v && (v.type === "number" || (v.type === "formula" && v.formula?.type === "number") || (v.type === "rollup" && v.rollup?.type === "number") || v.type === "unique_id"); }
/** relation ids inside a value (for resolving titles). */
function relIds(v) {
  if (!v) return [];
  if (v.type === "relation") return (v.relation || []).map((r) => r.id);
  if (v.type === "rollup" && v.rollup?.type === "array") return v.rollup.array.flatMap((it) => it.type === "relation" ? it.relation.map((r) => r.id) : []);
  return [];
}

/* ---------------------------------------------------------------- editing a value */
/**
 * Opens the right editor for a property. save(propValueForApi) is called with the Notion API input value.
 * anchor: the cell/property element the editor covers.
 */
function openEditor(anchor, page, name, sp, save, openPage) {
  const v = page.properties[name], type = sp.type;
  if (READONLY.has(type)) return;
  if (type === "checkbox") { save({ checkbox: !v?.checkbox }); return; }
  if (type === "title" || type === "rich_text" || type === "url" || type === "email" || type === "phone_number" || type === "number") {
    const cur = type === "number" ? (v?.number ?? "") : type === "title" || type === "rich_text" ? plainText(v?.[type]) : (v?.[type] ?? "");
    const ta = el(type === "number" ? "input" : "textarea", { class: "field", dir: "auto", rows: 1 });
    ta.value = cur;
    if (type !== "number") { const fit = () => { ta.style.height = "auto"; ta.style.height = Math.min(ta.scrollHeight, 400) + "px"; }; ta.addEventListener("input", fit); setTimeout(fit, 0); }
    let done = false;
    const commit = () => {
      if (done) return; done = true;
      const val = ta.value;
      if (String(val) === String(cur)) return;
      if (type === "number") { const n = val.trim() === "" ? null : Number(val.replace(/,/g, "")); if (n !== null && !Number.isFinite(n)) return toast("ده مش رقم", true); save({ number: n }); }
      else if (type === "title" || type === "rich_text") save({ [type]: richText(val) });
      else save({ [type]: val.trim() || null });
    };
    ta.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); Pop.close(); } });
    Pop.open(anchor, ta, { cover: true, editor: true, minWidth: Math.max(anchor.getBoundingClientRect().width, 240), onClose: commit });
    return;
  }
  if (type === "date") return dateEditor(anchor, v, save);
  if (type === "select" || type === "status" || type === "multi_select") return selectEditor(anchor, v, name, sp, save);
  if (type === "relation") return relationEditor(anchor, v, sp, save, openPage, page);
}

function selectEditor(anchor, v, name, sp, save) {
  const multi = sp.type === "multi_select", key = sp.type;
  let chosen = multi ? (v?.multi_select || []).map((o) => o.name) : (v?.[key]?.name ? [v[key].name] : []);
  const options = [...(sp[key]?.options || [])];
  const start = JSON.stringify(chosen);
  const box = el("div", { class: "tag-box" }), input = el("input", { placeholder: chosen.length ? "" : "اختار أو اكتب اختيار جديد", dir: "auto" });
  const list = el("div", { style: { padding: "6px 0" } });
  const draw = () => {
    box.replaceChildren(...chosen.map((n) => tagEl(n, optColor(sp, n), () => { chosen = chosen.filter((x) => x !== n); draw(); })), input);
    const q = input.value.trim().toLowerCase();
    const shown = options.filter((o) => !q || o.name.toLowerCase().includes(q));
    list.replaceChildren(el("div", { class: "menu-label", text: "اختار اختيار أو اعمل واحد جديد" }));
    for (const o of shown) list.append(el("div", { class: "menu-item", onclick: () => pick(o.name) }, tagEl(o.name, o.color), chosen.includes(o.name) ? el("span", { class: "muted", text: "✓" }) : null));
    if (q && !options.some((o) => o.name.toLowerCase() === q)) list.append(el("div", { class: "menu-item", onclick: () => pick(input.value.trim()) }, el("span", { class: "muted", text: "اعمل" }), tagEl(input.value.trim(), "default")));
  };
  const pick = (n) => {
    if (!options.some((o) => o.name === n)) options.push({ name: n, color: "default" });
    if (multi) { chosen = chosen.includes(n) ? chosen.filter((x) => x !== n) : [...chosen, n]; input.value = ""; draw(); input.focus(); }
    else { chosen = chosen[0] === n ? [] : [n]; Pop.close(); }
  };
  input.addEventListener("input", draw);
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); const q = input.value.trim(); if (!q) return Pop.close(); const m = options.find((o) => o.name.toLowerCase() === q.toLowerCase()); pick(m ? m.name : q); }
    if (e.key === "Backspace" && !input.value && chosen.length) { chosen.pop(); draw(); }
  });
  draw();
  Pop.open(anchor, el("div", {}, box, list), { cover: true, editor: true, minWidth: 280, onClose: () => {
    if (JSON.stringify(chosen) === start) return;
    if (multi) save({ multi_select: chosen.map((n) => ({ name: n })) }); else save({ [key]: chosen[0] ? { name: chosen[0] } : null });
  } });
}

function relationEditor(anchor, v, sp, save, openPage, page) {
  const target = sp.relation?.database_id;
  let chosen = (v?.relation || []).map((r) => r.id);
  const start = JSON.stringify(chosen), one = sp.relation?.single_property || false;
  const info = API.dbInfo(target);
  const self = page && SellMaster.isMasters(page.parent?.database_id) ? SellMaster.kids(page).self : []; // the master itself among its childs
  const input = el("input", { class: "search-in", placeholder: "دوّر على صفحة في " + (info?.title || "الجدول"), dir: "auto" });
  const cur = el("div"), list = el("div");
  let timer = 0, seq = 0;
  // like Notion: a click on a linked page opens it; unlinking needs the − button, so one stray click can't drop a link
  const row = (id, title, icon, isOn) => el("div", { class: "menu-item", title: isOn ? "افتح الصفحة" : "اربط", onclick: () => { if (isOn) { if (openPage) { Pop.close(); openPage(id); } } else toggle(id); } },
    el("span", { class: "mi" }, iconEl(icon)), el("span", { dir: "auto", style: { flex: 1, overflow: "hidden", textOverflow: "ellipsis" }, text: title || "Untitled" }), self.includes(id) ? el("span", { class: "sm-tag", text: "👨‍💼 ماستر" }) : null,
    isOn ? el("button", { class: "icon-btn rel-x", title: "شيل الربط", text: "−", onclick: (e) => { e.stopPropagation(); toggle(id); } }) : el("span", { class: "muted", text: "+" }));
  const drawCur = () => {
    cur.replaceChildren();
    if (chosen.length) { cur.append(el("div", { class: "menu-label", text: "مربوط" })); for (const id of chosen) { const t = API.titles.get(id); cur.append(row(id, t?.title, t?.icon, true)); } cur.append(el("div", { class: "menu-sep" })); }
  };
  const search = async () => {
    const my = ++seq, res = await API.find(input.value.trim(), target);
    if (my !== seq) return;
    list.replaceChildren(el("div", { class: "menu-label", text: input.value.trim() ? "نتايج" : "آخر حاجات اتعدلت" }));
    for (const r of res) { API.titles.set(r.id, { ...(API.titles.get(r.id) || {}), title: r.title, db: r.db }); if (!chosen.includes(r.id)) list.append(row(r.id, r.title, API.titles.get(r.id)?.icon, false)); }
    if (!res.length) list.append(el("div", { class: "menu-label", text: "مفيش نتايج" }));
  };
  const toggle = (id) => { chosen = chosen.includes(id) ? chosen.filter((x) => x !== id) : (one ? [id] : [...chosen, id]); drawCur(); search(); };
  input.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(search, 180); });
  drawCur(); search();
  Pop.open(anchor, el("div", {}, input, cur, list), { minWidth: 320, onClose: () => { if (JSON.stringify(chosen) !== start) save({ relation: chosen.map((id) => ({ id })) }); } });
}

/* ---------------------------------------------------------------- emoji picker (simple) */
const EMOJIS = "📄 📝 📌 📎 📦 🎁 🎮 🕹️ 💳 💵 💸 💰 🏷️ 🔁 🔄 📊 📈 📉 ✅ ⛔ 🚨 🔐 🔑 🔒 👨 👤 👥 🧾 🗂️ 📁 🗃️ ⭐ 🔥 💎 🚀 ⚡ 🛒 🧠 💡 🛠️ ⚙️ 🌍 🇪🇬 🇺🇸 🇬🇧 🇸🇦 🇦🇪 🇹🇷 🇯🇵 🇰🇷 🇭🇰 🇧🇷 🇮🇳 🐵 ✍️ 📅 ⏳ 🔔 💱 🎯 🏆 ❤️ 🟢 🟡 🔴 🔵".split(" ");
function emojiPicker(anchor, onPick) {
  const grid = el("div", { style: { display: "grid", gridTemplateColumns: "repeat(10, 1fr)", gap: "2px", padding: "8px" } });
  for (const e of EMOJIS) grid.append(el("button", { class: "icon-btn", style: { fontSize: "20px", width: "32px", height: "32px" }, onclick: () => { Pop.close(); onPick({ type: "emoji", emoji: e }); } }, e));
  Pop.open(anchor, el("div", {}, grid, el("div", { class: "menu-sep" }), el("div", { class: "link-btn", text: "شيل الأيقونة", onclick: () => { Pop.close(); onPick(null); } })), { width: 360 });
}

/* Notion user -> name ("notion_user-<id>" saved by the sync, or the id itself) */
/* people: Notion's (HEXA, bots like Zapier) and this system's (nick + photo), for «Created by» */
const People = {
  byId: {}, byName: {},
  async load() {
    try { const [n, h] = await Promise.all([API.call("GET", "/hexa/notion-users"), API.call("GET", "/hexa/people")]);
      this.byId = n.users || {}; this.byName = Object.fromEntries((h.people || []).map((x) => [x.name, { name: x.nick || x.name, avatar: x.avatar }])); } catch {}
  },
};
function userInfo(u) {
  if (!u) return null;
  const raw = String(u.name || ""), m = raw.match(/^(?:notion_user|bot)-([0-9a-f-]{32,36})$/);
  const id = hexId(m ? m[1] : raw ? "" : u.id || "");
  if (id && People.byId[id]) return People.byId[id];
  if (id && Views.data?._users?.[id]) return { name: Views.data._users[id] };
  if (m || !raw) return null;
  return People.byName[raw] || { name: raw };
}
function userName(u) { return userInfo(u)?.name || ""; }
function personEl(name, avatar) {
  if (avatar === undefined) avatar = Object.values(People.byName).find((x) => x.name === name)?.avatar || Object.values(People.byId).find((x) => x.name === name)?.avatar || "";
  return el("span", { class: "person" }, avatar ? el("img", { class: "avatar", src: avatar, alt: "" }) : el("span", { class: "avatar", text: (name.trim()[0] || "?").toUpperCase() }), el("span", { dir: "auto", text: name }));
}


/* ---------------------------------------------------------- date picker like Notion's: month calendar, end date, time */
const CAIRO = "Africa/Cairo";
function cairoOffset(d) { // "+02:00" or "+03:00" (summer time) for that moment in Cairo
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: CAIRO, timeZoneName: "longOffset" }).formatToParts(d);
  const o = (parts.find((x) => x.type === "timeZoneName")?.value || "GMT+02:00").replace("GMT", "");
  return o === "" ? "+00:00" : o.length === 3 ? o + ":00" : o;
}
function dateEditor(anchor, v, save) {
  const cur = v?.date || null;
  const split = (iso) => { if (!iso) return { d: "", t: "" }; const d = new Date(iso); if (iso.length <= 10) return { d: iso.slice(0, 10), t: "" };
    const f = new Intl.DateTimeFormat("en-CA", { timeZone: CAIRO, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(d);
    const g = (k) => f.find((x) => x.type === k)?.value; return { d: `${g("year")}-${g("month")}-${g("day")}`, t: `${g("hour")}:${g("minute")}` }; };
  const st = { start: split(cur?.start), end: split(cur?.end), hasEnd: !!cur?.end, time: !!(cur?.start && cur.start.length > 10), editing: "start" };
  const today = split(new Date().toISOString()).d;
  let view = (st.start.d || today).slice(0, 7); // YYYY-MM shown
  const iso = (x) => !x.d ? null : st.time ? `${x.d}T${x.t || "00:00"}:00.000${cairoOffset(new Date(x.d + "T12:00:00Z"))}` : x.d;
  const show = (x) => !x.d ? "" : x.d.split("-").reverse().join("/") + (st.time && x.t ? " " + x.t : "");
  const parse = (txt) => { const m = String(txt).trim().match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})(?:\s+(\d{1,2}):(\d{2}))?$/); if (!m) return null; return { d: `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`, t: m[4] ? `${m[4].padStart(2, "0")}:${m[5]}` : "" }; };
  const box = el("div", { class: "dp" });
  const startIn = el("input", { class: "dp-in", placeholder: "يوم/شهر/سنة", dir: "ltr" }), endIn = el("input", { class: "dp-in", placeholder: "يوم/شهر/سنة", dir: "ltr" });
  const timeIn = el("input", { type: "time", class: "dp-time" }), endTimeIn = el("input", { type: "time", class: "dp-time" });
  const grid = el("div", { class: "dp-grid" }), head = el("div", { class: "dp-head" });
  const sw = (label, on, flip) => el("div", { class: "menu-item dp-sw", onclick: flip }, el("span", { dir: "auto", style: { flex: 1 }, text: label }), el("span", { class: "dp-toggle" + (on ? " on" : "") }));
  const toggles = el("div");
  const draw = () => {
    startIn.value = show(st.start); endIn.value = show(st.end);
    timeIn.value = st.start.t; endTimeIn.value = st.end.t;
    startIn.classList.toggle("on", st.editing === "start"); endIn.classList.toggle("on", st.editing === "end");
    endIn.parentElement.style.display = st.hasEnd ? "" : "none";
    timeIn.style.display = st.time ? "" : "none"; endTimeIn.style.display = st.time && st.hasEnd ? "" : "none";
    const [y, m] = view.split("-").map(Number), first = new Date(Date.UTC(y, m - 1, 1)), days = new Date(Date.UTC(y, m, 0)).getUTCDate();
    head.replaceChildren(el("button", { class: "icon-btn", text: "‹", onclick: () => { const d = new Date(Date.UTC(y, m - 2, 1)); view = d.toISOString().slice(0, 7); draw(); } }),
      el("b", { text: first.toLocaleDateString("ar-EG", { month: "long", year: "numeric", timeZone: "UTC" }) }),
      el("button", { class: "link-btn", text: "النهارده", onclick: () => { view = today.slice(0, 7); pick(today); } }),
      el("button", { class: "icon-btn", text: "›", onclick: () => { const d = new Date(Date.UTC(y, m, 1)); view = d.toISOString().slice(0, 7); draw(); } }));
    grid.replaceChildren(...["ح", "ن", "ث", "ر", "خ", "ج", "س"].map((t) => el("div", { class: "dp-wd", text: t })));
    for (let i = 0; i < first.getUTCDay(); i++) grid.append(el("div"));
    for (let d = 1; d <= days; d++) {
      const ds = `${view}-${String(d).padStart(2, "0")}`;
      const inRange = st.hasEnd && st.start.d && st.end.d && ds > st.start.d && ds < st.end.d;
      grid.append(el("div", { class: "dp-day" + (ds === today ? " today" : "") + (ds === st.start.d || (st.hasEnd && ds === st.end.d) ? " sel" : "") + (inRange ? " range" : ""), text: String(d), onclick: () => pick(ds) }));
    }
    toggles.replaceChildren(sw("تاريخ نهاية", st.hasEnd, () => { st.hasEnd = !st.hasEnd; if (!st.hasEnd) st.end = { d: "", t: "" }; else { st.end = { ...st.start }; st.editing = "end"; } draw(); }),
      sw("ضيف الساعة", st.time, () => { st.time = !st.time; if (st.time && !st.start.t) st.start.t = "12:00"; draw(); }));
  };
  const pick = (ds) => { const k = st.hasEnd ? st.editing : "start"; st[k] = { d: ds, t: st[k].t }; if (st.hasEnd && k === "start") st.editing = "end"; else if (st.hasEnd) st.editing = "start";
    if (st.hasEnd && st.start.d && st.end.d && st.end.d < st.start.d) [st.start, st.end] = [st.end, st.start]; draw(); };
  const typed = (inp, k) => inp.addEventListener("change", () => { const x = parse(inp.value); if (x) { st[k] = { d: x.d, t: x.t || st[k].t }; if (x.t) st.time = true; view = x.d.slice(0, 7); } draw(); });
  typed(startIn, "start"); typed(endIn, "end");
  startIn.addEventListener("focus", () => { st.editing = "start"; draw(); }); endIn.addEventListener("focus", () => { st.editing = "end"; draw(); });
  timeIn.addEventListener("change", () => { st.start.t = timeIn.value; }); endTimeIn.addEventListener("change", () => { st.end.t = endTimeIn.value; });
  box.append(el("div", { class: "dp-ins" }, el("div", { class: "dp-row" }, startIn, timeIn), el("div", { class: "dp-row" }, endIn, endTimeIn)), head, grid, el("div", { class: "menu-sep" }), toggles,
    el("div", { class: "menu-sep" }), el("div", { class: "menu-item", onclick: () => { st.start = { d: "", t: "" }; st.end = { d: "", t: "" }; st.hasEnd = false; Pop.close(); } }, el("span", { class: "mi", text: "✕" }), el("span", { text: "مسح التاريخ" })));
  const before = JSON.stringify(cur ? { start: cur.start, end: cur.end || null } : null);
  draw();
  Pop.open(anchor, box, { width: 280, onClose: () => {
    const out = st.start.d ? { start: iso(st.start), end: st.hasEnd && st.end.d ? iso(st.end) : null } : null;
    if (JSON.stringify(out) !== before) save({ date: out });
  } });
}


/* a rollup that only shows one linked page's value (Duration in PS ORDERS = the game's Duration):
   clicking it edits that value on the linked page, so it feels like choosing it right here */
const ROLLUP_EDIT = new Set(["select", "multi_select", "status", "number", "rich_text", "date", "checkbox", "url"]);
async function rollupSource(props, page, name) {
  const sp = props[name]?.rollup; if (!sp) return null;
  if (sp.function && sp.function !== "show_original") return null;
  // which linked page holds the value: the rollup's own relation, or (when unknown) a relation whose table has a field of that name
  const rels = sp.relation_property_name ? [sp.relation_property_name] : Object.keys(props).filter((k) => props[k].type === "relation");
  for (const relName of rels) {
    const rel = props[relName], ids = (page.properties?.[relName]?.relation || []).map((x) => x.id);
    if (!rel || rel.type !== "relation" || ids.length !== 1) continue;
    const sch = await API.schema(rel.relation.database_id);
    const tname = sp.rollup_property_name || name, target = sch?.properties?.[tname];
    if (!target || !ROLLUP_EDIT.has(target.type)) continue;
    const src = await API.page(ids[0]);
    return { id: ids[0], page: src, name: tname, sp: target };
  }
  return null;
}
async function editRollup(anchor, props, page, name, after, openPage) {
  let s; try { s = await rollupSource(props, page, name); } catch { s = null; }
  if (!s) return false;
  openEditor(anchor, s.page, s.name, s.sp, async (val) => {
    try { await API.update(s.id, { properties: { [s.name]: val } }); after && (await after()); toast("اتغيّرت في «" + (API.titles.get(s.id)?.title || "الصفحة المربوطة") + "»"); } catch (e) { toast(e.message, true); }
  }, openPage);
  return true;
}
