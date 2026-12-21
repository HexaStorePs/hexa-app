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
  toggle() { localStorage.setItem("hexa.ws.theme", this.get() === "dark" ? "light" : "dark"); this.apply(); },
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

  async call(method, path, body) {
    const r = await fetch(SERVER + path, {
      method, headers: { "content-type": "application/json", "notion-version": "2022-06-28", ...(this.token ? { authorization: "Bearer " + this.token } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const j = await r.json().catch(() => ({}));
    if (r.status === 401 && !path.startsWith("/hexa/login") && !path.startsWith("/hexa/activate")) { this.signOut(); throw new Error(j.message || "الجلسة انتهت"); }
    if (!r.ok) throw new Error(j.message || "خطأ " + r.status);
    return j;
  },
  async login(name, password) { this.setSession(await this.call("POST", "/hexa/login", { name, password })); },
  async activate(name, code, password) { this.setSession(await this.call("POST", "/hexa/activate", { name, code, password })); },
  setSession(d) {
    this.token = d.token; this.user = { name: d.name, nick: d.nick, role: d.role, avatar: d.avatar };
    localStorage.setItem(TOKEN_KEY, d.token); localStorage.setItem(USER_KEY, JSON.stringify(this.user));
  },
  signOut() {
    Saved.clear();
    localStorage.removeItem(TOKEN_KEY); localStorage.removeItem(USER_KEY); this.token = ""; this.user = null;
    if (globalThis.App) App.start();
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
  async update(id, body) { const p = await this.call("PATCH", `/v1/pages/${id}`, body); this.remember(p); return p; },
  async create(dbId, properties = {}) { const p = await this.call("POST", "/v1/pages", { parent: { database_id: dbId }, properties }); this.remember(p); return p; },
  remember(p) {
    const t = Object.values(p.properties || {}).find((x) => x.type === "title");
    this.titles.set(p.id, { title: plainText(t?.title), icon: p.icon, db: p.parent?.database_id });
  },
  async resolveTitles(ids) {
    const need = [...new Set(ids)].filter((id) => !this.titles.has(id));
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
