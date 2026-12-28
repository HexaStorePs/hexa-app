/* HEXA Workspace: talking to HEXA SERVER (Notion-compatible API + /hexa/ extras) */
"use strict";
// on this computer's test server (dev_proxy.py) the requests go through it; everywhere else straight to HEXA SERVER
const DEV = location.protocol === "http:" && /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
const SERVER = DEV ? location.origin + "/hx" : "https://lzakruhbmrugzrcgtwhl.supabase.co/functions/v1/hexa-server";
const TOKEN_KEY = "hexa.ws.token", USER_KEY = "hexa.ws.user";
// dark mode: chosen once per device, put on before anything is drawn
const Theme = {
  get() { return localStorage.getItem("hexa.ws.theme") || "light"; },
  apply() { document.documentElement.classList.toggle("dark", this.get() === "dark"); document.querySelector('meta[name="theme-color"]')?.setAttribute("content", this.get() === "dark" ? "#191919" : "#ffffff"); },
  // switch in one frame: no fading of thousands of cells (that was the slow, ugly part)
  toggle() {
    const h = document.documentElement; h.classList.add("still");
    localStorage.setItem("hexa.ws.theme", this.get() === "dark" ? "light" : "dark"); this.apply();
    void h.offsetHeight; requestAnimationFrame(() => requestAnimationFrame(() => { if (!document.hidden) h.classList.remove("still"); }));
  },
};
Theme.apply();
const stillIfHidden = () => document.documentElement.classList.toggle("still", document.hidden);
document.addEventListener("visibilitychange", stillIfHidden); stillIfHidden();

/* what was shown last time, kept on this device (IndexedDB): pages open at once and fresh data replaces it a moment later (like Notion) */
const Saved = {
  db: null,
  open() {
    if (!this.db) this.db = new Promise((ok) => { try { const r = indexedDB.open("hexa-cache", 1); r.onupgradeneeded = () => r.result.createObjectStore("kv"); r.onsuccess = () => ok(r.result); r.onerror = () => ok(null); } catch { ok(null); } });
    return this.db;
  },
  async get(k) { const d = await this.open(); if (!d) return undefined; return new Promise((ok) => { try { const q = d.transaction("kv").objectStore("kv").get(k); q.onsuccess = () => ok(q.result); q.onerror = () => ok(undefined); } catch { ok(undefined); } }); },
  async set(k, v) { const d = await this.open(); if (!d) return; try { d.transaction("kv", "readwrite").objectStore("kv").put(v, k); } catch {} },
  async clear() { const d = await this.open(); if (!d) return; try { d.transaction("kv", "readwrite").objectStore("kv").clear(); } catch {} },
};

const API = {
  token: localStorage.getItem(TOKEN_KEY) || (DEV ? "dev" : ""), // "dev": the test server puts the test session in
  user: JSON.parse(localStorage.getItem(USER_KEY) || "null"),
  schemas: new Map(),   // database id -> database object (with properties)
  titles: new Map(),    // page id -> {title, icon, db}
  ws: null,

  /** one request to the server. Not reaching it is marked (e.net); a refusal by the server itself isn't */
  async ask(method, path, body) {
    const quick = /^\/(v1\/|hexa\/(workspace|views|titles|find|me|people|notion-users|comments|lock|log|trash|blocks)\b)/.test(path), stop = new AbortController(); let r;
    // the Wi-Fi can be on with no internet behind it, and then nothing ever fails: after 5 silent seconds ask a small question, and no answer to that either means it's gone
    const wait = path === "/hexa/status" ? setTimeout(() => stop.abort(), 5000) : quick ? setTimeout(async () => { if (!(await Net.ping())) stop.abort(); }, 5000) : 0;
    try {
      r = await fetch(SERVER + path, {
        method, headers: { "content-type": "application/json", "notion-version": "2022-06-28", ...(this.token ? { authorization: "Bearer " + this.token } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body), signal: stop.signal,
      });
    } catch { throw Net.error("net"); } finally { clearTimeout(wait); }
    if (r.status >= 502 || r.status === 429 || r.status === 402) throw Net.error("server"); // down, too busy, or over the plan's limit
    const j = await r.json().catch(() => null);
    if (!j && (r.ok || r.status >= 500)) throw Net.error("net"); // not our server's answer (a hotel's Wi-Fi page...)
    if (r.status === 500 && (path === "/hexa/status" || !(await Net.ping()))) throw Net.error("server");
    if (r.status === 401 && !path.startsWith("/hexa/login") && !path.startsWith("/hexa/activate")) { this.signOut(); throw new Error(j?.message || "الجلسة انتهت"); }
    if (!r.ok) throw new Error(j?.message || "خطأ " + r.status);
    return j;
  },
  async call(method, path, body) {
    if (Net.state !== "up" && this.token && Local.can(method, path)) return Local.answer(method, path, body);
    const t = Date.now(); let j;
    try { j = await this.ask(method, path, body); }
    catch (e) {
      if (!e.net) throw e;
      Net.lost(e.net);
      if (this.token && Local.can(method, path)) return Local.answer(method, path, body, t); // t: it may have reached the server all the same
      throw new Error(/^\/hexa\/(login|activate)/.test(path) ? e.message + ". أول دخول على الجهاز لازم يكون فيه نت." : Net.NEEDS);
    }
    if (this.token) Mirror.learn(method, path, body, j);
    return j;
  },
  async login(name, password) { this.setSession(await this.call("POST", "/hexa/login", { name, password })); },
  async activate(name, code, password) { this.setSession(await this.call("POST", "/hexa/activate", { name, code, password })); },
  setSession(d) {
    this.token = d.token; this.user = { name: d.name, nick: d.nick, role: d.role, avatar: d.avatar };
    localStorage.setItem(TOKEN_KEY, d.token); localStorage.setItem(USER_KEY, JSON.stringify(this.user));
  },
  signOut() {
    Saved.clear(); Box.wipe(); Net.stop();
    localStorage.removeItem(TOKEN_KEY); localStorage.removeItem(USER_KEY); this.token = ""; this.user = null;
    if (typeof App !== "undefined") App.start();
  },
  async logout() { try { await this.call("POST", "/hexa/logout", {}); } catch {} this.signOut(); },

  async workspace(force) { if (!this.ws || force) { this.ws = await this.call("POST", "/hexa/workspace", {}); Saved.set("ws", this.ws); } return this.ws; },
  dbInfo(id) { const h = hexId(id); return (this.ws?.databases || []).find((d) => hexId(d.id) === h || hexId(d.data_source_id) === h); },
  async schema(dbId) {
    const k = hexId(dbId);
    if (!this.schemas.has(k)) {
      const fresh = this.call("GET", `/v1/databases/${dbId}`).then((d) => { this.schemas.set(k, d); Saved.set("schema." + k, d); return d; });
      const old = await Saved.get("schema." + k);
      if (old) { this.schemas.set(k, old); fresh.catch(() => {}); } else await fresh;
    }
    return this.schemas.get(k);
  },
  async queryAll(dbId, body = {}, onPage) {
    const out = []; let cursor = null;
    do {
      const j = await this.call("POST", `/v1/databases/${dbId}/query`, { ...body, page_size: 100, ...(cursor ? { start_cursor: cursor } : {}) });
      out.push(...j.results); cursor = j.has_more ? j.next_cursor : null;
      for (const p of j.results) this.remember(p);
      if (onPage) onPage(out);
    } while (cursor);
    return out;
  },
  async page(id) { const p = await this.call("GET", `/v1/pages/${id}`); this.remember(p); return p; },
  async update(id, body, o = {}) {
    const before = this.last.get(hexId(id));
    const p = await this.call("PATCH", `/v1/pages/${id}`, body); this.remember(p);
    // Ctrl+Z: remember what each changed property was before (not for an undo itself)
    if (!o.undo && before && body.properties) {
      const old = {}; for (const k of Object.keys(body.properties)) if (before.properties?.[k]) old[k] = before.properties[k];
      if (Object.keys(old).length) Undo.push({ id: p.id, properties: old, title: this.titles.get(p.id)?.title || "" });
    }
    if (!o.undo && before && "in_trash" in body && body.in_trash) Undo.push({ id: p.id, in_trash: false, title: this.titles.get(p.id)?.title || "" });
    return p;
  },
  last: new Map(),
  async create(dbId, properties = {}, extra = {}) { const p = await this.call("POST", "/v1/pages", { parent: { database_id: dbId }, properties, ...extra }); this.remember(p); return p; },
  remember(p) {
    if (p?.id) { this.last.set(hexId(p.id), p); if (this.last.size > 20000) this.last.delete(this.last.keys().next().value); }
    const t = Object.values(p.properties || {}).find((x) => x.type === "title");
    this.titles.set(p.id, { title: plainText(t?.title), icon: p.icon, db: p.parent?.database_id, archived: !!(p.in_trash || p.archived) });
  },
  async resolveTitles(ids) {
    // also the ones only known from a search (name without icon), so the icon shows like Notion's
    const need = [...new Set(ids)].filter((id) => !this.titles.has(id) || this.titles.get(id).icon === undefined);
    for (let i = 0; i < need.length; i += 400) {
      const j = await this.call("POST", "/hexa/titles", { ids: need.slice(i, i + 400) });
      for (const id of need.slice(i, i + 400)) this.titles.set(id, j.titles[id] || { title: "", missing: true });
    }
  },
  async find(q, database) { return (await this.call("POST", "/hexa/find", { q, database, limit: 50 })).results; },
  async blocks(id) {
    const out = []; let cursor = null;
    do { const j = await this.call("GET", `/v1/blocks/${id}/children?page_size=100${cursor ? "&start_cursor=" + cursor : ""}`); out.push(...j.results); cursor = j.has_more ? j.next_cursor : null; } while (cursor);
    return out;
  },
  appendBlocks(id, children, after) { return this.call("PATCH", `/v1/blocks/${id}/children`, { children, ...(after ? { after } : {}) }); },
  updateBlock(id, body) { return this.call("PATCH", `/v1/blocks/${id}`, body); },
  deleteBlock(id) { return this.call("DELETE", `/v1/blocks/${id}`); },
};

/* ---------------------------------------------------------------- small helpers */
function hexId(s) { return String(s || "").toLowerCase().replace(/[^0-9a-f]/g, ""); }
function plainText(rt) { return Array.isArray(rt) ? rt.map((x) => x.plain_text ?? x.text?.content ?? "").join("") : ""; }
function richText(s) { s = String(s ?? ""); const out = []; for (let i = 0; i < s.length; i += 2000) out.push({ type: "text", text: { content: s.slice(i, i + 2000) } }); return out; }
function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === "class") n.className = v; else if (k === "style" && typeof v === "object") Object.assign(n.style, v);
    else if (k.startsWith("on") && typeof v === "function") n.addEventListener(k.slice(2), v);
    else if (k === "text") n.textContent = v; else if (k === "html") n.innerHTML = v; else n.setAttribute(k, v === true ? "" : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) n.append(c instanceof Node ? c : String(c));
  return n;
}
function iconEl(icon, fallback = "📄") {
  if (icon?.type === "emoji") return el("span", { text: icon.emoji });
  // Notion's own icons ({type:"icon", icon:{name, color}}) are served by Notion as SVG files
  if (icon?.type === "icon" && icon.icon?.name) return el("img", { src: `https://www.notion.so/icons/${icon.icon.name}_${icon.icon.color || "gray"}.svg`, alt: "" });
  const url = icon?.external?.url || icon?.file?.url;
  if (url) return el("img", { src: url, alt: "" });
  return el("span", { text: fallback });
}
function toast(msg, err) {
  const t = el("div", { class: "toast" + (err ? " err" : ""), text: msg });
  document.body.append(t); setTimeout(() => { t.classList.add("out"); setTimeout(() => t.remove(), 220); }, err ? 5000 : 2200);
}
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
function fmtDate(s, withTime) {
  if (!s) return "";
  const hasTime = String(s).length > 10, d = new Date(hasTime ? s : s + "T00:00:00");
  if (isNaN(d)) return String(s);
  const p2 = (x) => String(x).padStart(2, "0");
  let out = `${p2(d.getDate())}/${p2(d.getMonth() + 1)}/${d.getFullYear()}`; // DD/MM/YYYY like the Notion date format used in HEXA
  if (hasTime && withTime !== false) { let h = d.getHours(), m = String(d.getMinutes()).padStart(2, "0"); const ap = h >= 12 ? "PM" : "AM"; h = h % 12 || 12; out += ` ${h}:${m} ${ap}`; }
  return out;
}
function fmtNum(n) { if (n == null || n === "") return ""; const x = Number(n); return Number.isFinite(x) ? String(Math.round(x * 1e8) / 1e8) : String(n); }
const PICO = { title: "Aa", rich_text: "≡", number: "#", select: "⌄", multi_select: "☰", status: "◌", date: "▦", checkbox: "☑", url: "🔗", email: "@", phone_number: "☏",
  relation: "↗", rollup: "⊕", formula: "Σ", created_time: "◷", last_edited_time: "◷", created_by: "◉", last_edited_by: "◉", unique_id: "№", people: "◉", files: "⎘" };
const READONLY = new Set(["formula", "rollup", "created_time", "last_edited_time", "created_by", "last_edited_by", "unique_id"]);


/* default templates, copied from Notion's ("New page" in Masters, Wage): a new page starts with these */
const Templates = {
  list: {
    "masters (ps)": { icon: { type: "emoji", emoji: "👨" }, properties: { pkey: { select: { name: "⏳ لسه" } }, "✅ Done": { checkbox: false } } },
    "wage": { icon: { type: "emoji", emoji: "💸" }, properties: {} },
  },
  of(dbId) { return this.list[(API.dbInfo(dbId)?.title || "").trim().toLowerCase()] || null; },
};

/* Favorites (per person, kept on this device), like Notion's */
const Favs = {
  key() { return "hexa.ws.favs." + (API.user?.name || ""); },
  all() { try { return JSON.parse(localStorage.getItem(this.key()) || "[]"); } catch { return []; } },
  has(id) { return this.all().some((f) => hexId(f.id) === hexId(id)); },
  toggle(f) { const a = this.all(), i = a.findIndex((x) => hexId(x.id) === hexId(f.id)); if (i >= 0) a.splice(i, 1); else a.push(f); localStorage.setItem(this.key(), JSON.stringify(a)); },
};

/* Ctrl+Z / Ctrl+Shift+Z for page edits, like Notion (this session) */
const WRITABLE = new Set(["title", "rich_text", "number", "select", "status", "multi_select", "date", "checkbox", "url", "email", "phone_number", "relation", "people", "files"]);
const Undo = {
  stack: [], redo: [],
  push(x) { this.stack.push(x); if (this.stack.length > 100) this.stack.shift(); this.redo = []; },
  clean(props) { const out = {}; for (const [k, v] of Object.entries(props || {})) if (WRITABLE.has(v?.type)) out[k] = { [v.type]: v[v.type] }; return out; },
  async step(back) {
    const from = back ? this.stack : this.redo, to = back ? this.redo : this.stack;
    const x = from.pop(); if (!x) return toast(back ? "مفيش حاجة ترجعها" : "مفيش حاجة تعيدها");
    try {
      const cur = API.last.get(hexId(x.id));
      const body = x.properties ? { properties: this.clean(x.properties) } : { in_trash: x.in_trash };
      const p = await API.update(x.id, body, { undo: true });
      to.push(x.properties ? { id: x.id, title: x.title, properties: cur ? Object.fromEntries(Object.keys(x.properties).map((k) => [k, cur.properties?.[k]]).filter((e) => e[1])) : {} } : { id: x.id, title: x.title, in_trash: !x.in_trash });
      App.view?.replaceRow ? (x.in_trash === false ? App.view.load?.() : App.view.replaceRow(p)) : null;
      if (App.peek && hexId(App.peek.id) === hexId(x.id)) App.peek.reload?.();
      toast((back ? "اترجع: " : "اتعاد: ") + (x.title || "الصفحة"));
      if ("in_trash" in body) App.refreshCounts?.();
    } catch (e) { from.push(x); toast(e.message, true); }
  },
};
document.addEventListener("keydown", (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== "z" && e.key.toLowerCase() !== "y") return;
  const a = document.activeElement; if (a && (a.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName))) return; // typing: the browser's own undo
  e.preventDefault(); Undo.step(!(e.shiftKey || e.key.toLowerCase() === "y"));
});
