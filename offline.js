/* HEXA Workspace: keeps working without internet, or while the server is down.
   Box     this device's own store (IndexedDB "hexa-offline")
   Match   the server's filters and sorts, on plain page objects
   Store   a copy of the tables that answers like the server: query, search, one page, edits
   Local   the Store of this device: filled while online, asked when the server can't be reached
   Mirror  fills it: every answer of the server, and all the tables every half hour
   Outbox  what was changed meanwhile, sent in order as soon as the server answers again
   Net     is the server there? and the sign in the top bar */
"use strict";

/* ---------------------------------------------------------------- the device's store */
const Box = {
  db: null, name: "hexa-offline",
  open() {
    if (!this.db) this.db = new Promise((ok) => {
      try {
        const r = indexedDB.open(this.name, 1);
        r.onupgradeneeded = () => { const d = r.result; d.createObjectStore("pages", { keyPath: "id" }).createIndex("db", "parent.database_id"); d.createObjectStore("kv"); d.createObjectStore("outbox", { keyPath: "k", autoIncrement: true }); };
        r.onsuccess = () => ok(r.result); r.onerror = () => ok(null);
      } catch { ok(null); }
    });
    return this.db;
  },
  // one transaction; the promise ends when everything is really written (not only asked for)
  async tx(names, mode, fn) {
    const d = await this.open(); if (!d) return undefined;
    return new Promise((ok, no) => {
      let out; const t = d.transaction(names, mode);
      t.oncomplete = () => ok(out instanceof IDBRequest ? out.result : out);
      t.onerror = t.onabort = () => no(t.error || new Error("مساحة الجهاز مش كفاية"));
      out = fn(...names.map((n) => t.objectStore(n)));
    });
  },
  get(k) { return this.tx(["kv"], "readonly", (s) => s.get(k)); },
  set(k, v) { return this.tx(["kv"], "readwrite", (s) => { s.put(v, k); }); },
  del(k) { return this.tx(["kv"], "readwrite", (s) => { s.delete(k); }); },
  all(store) { return this.tx([store], "readonly", (s) => s.getAll()); },
  async entries() { let ks, vs; await this.tx(["kv"], "readonly", (s) => { ks = s.getAllKeys(); vs = s.getAll(); }); return ks ? ks.result.map((k, i) => [k, vs.result[i]]) : []; },
  // signing out: the copy of the tables goes, what wasn't sent yet stays for the next time the same person signs in
  wipe() { return this.tx(["pages", "kv"], "readwrite", (p, k) => { p.clear(); k.clear(); }).catch(() => {}); },
};

const dashId = (s) => { const h = hexId(s); return h.length === 32 ? `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}` : String(s); };
const pageTitle = (p) => plainText(Object.values(p?.properties || {}).find((x) => x?.type === "title")?.title);

/* ---------------------------------------------------------------- filters and sorts, exactly like the server's (app.ts: cond, query). true / false / null, like SQL */
const Match = {
  one(c) { const k = Object.keys(c || {})[0]; return [k, c?.[k]]; },
  and(l) { let r = true; for (const x of l) { if (x === false) return false; if (x == null) r = null; } return r; },
  or(l) { let r = false; for (const x of l) { if (x === true) return true; if (x == null) r = null; } return r; },
  utcDay(s) { s = String(s); return s.length <= 10 ? s : new Date(s).toISOString().slice(0, 10); },
  cairoDay(s) { s = String(s); return s.includes("T") ? new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(s)) : s.slice(0, 10); },
  /** what the server's column holds for a value */
  raw(v) {
    const x = v?.[v.type];
    switch (v?.type) {
      case "title": case "rich_text": return plainText(x) || null;
      case "checkbox": return !!x;
      case "select": case "status": return x?.name ?? null;
      case "multi_select": return (x || []).map((o) => o.name);
      case "date": return x?.start ? this.cairoDay(x.start) : null;
      case "relation": return (x || []).map((r) => r.id);
      case "unique_id": return x?.number ?? null;
      case "formula": return x?.type === "date" ? x.date?.start ?? null : x?.[x.type] ?? null;
      case "rollup": return x?.type === "array" ? (x.array || []).flatMap((i) => this.raw(i)) : x?.type === "date" ? x.date?.start ?? null : x?.number ?? null;
      case "created_by": case "last_edited_by": return x?.name ?? null;
      case undefined: return null;
    }
    return x === "" ? null : x ?? null;
  },
  text(x, c) {
    const [k, v] = this.one(c), s = String(x ?? "").toLowerCase(), w = String(v).toLowerCase();
    switch (k) {
      case "equals": return s === w; case "does_not_equal": return s !== w;
      case "contains": return s.includes(w); case "does_not_contain": return !s.includes(w);
      case "starts_with": return s.startsWith(w); case "ends_with": return s.endsWith(w);
      case "is_empty": return s === ""; case "is_not_empty": return s !== "";
    }
    return true;
  },
  num(x, c) {
    const [k, v] = this.one(c), n = x == null || x === "" ? null : Number(x), w = Number(v);
    if (k === "is_empty") return n == null; if (k === "is_not_empty") return n != null;
    if (k === "does_not_equal") return n !== w;
    if (n == null) return null;
    switch (k) { case "equals": return n === w; case "greater_than": return n > w; case "less_than": return n < w; case "greater_than_or_equal_to": return n >= w; case "less_than_or_equal_to": return n <= w; }
    return true;
  },
  date(x, c) {
    const [k, v] = this.one(c);
    if (k === "is_empty") return x == null; if (k === "is_not_empty") return x != null;
    if (x == null) return null;
    const d = this.utcDay(x), s = String(v), at = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10), in_ = (a, b) => d >= at(a) && d <= at(b);
    switch (k) {
      case "equals": return d === s.slice(0, 10);
      case "past_week": return in_(-7, 0); case "past_month": return in_(-30, 0); case "past_year": return in_(-365, 0);
      case "next_week": return in_(0, 7); case "next_month": return in_(0, 30); case "next_year": return in_(0, 365);
      case "this_week": { const mon = (y) => { const t = new Date(y + "T00:00:00Z"); t.setUTCDate(t.getUTCDate() - (t.getUTCDay() + 6) % 7); return t.toISOString().slice(0, 10); }; return mon(d) === mon(at(0)); }
    }
    const day = s.length <= 10, a = day ? d : +new Date(String(x).length <= 10 ? x + "T00:00:00Z" : x), b = day ? s : +new Date(s);
    switch (k) { case "before": return a < b; case "after": return a > b; case "on_or_before": return a <= b; case "on_or_after": return a >= b; }
    return true;
  },
  has(list, c, eq = (a, b) => a === b) {
    const [k, v] = this.one(c), l = Array.isArray(list) ? list : list == null ? [] : [list];
    switch (k) { case "contains": return l.some((x) => eq(x, v)); case "does_not_contain": return !l.some((x) => eq(x, v)); case "is_empty": return !l.length; case "is_not_empty": return !!l.length; }
    return true;
  },
  /** one filter (Notion API form) on one page */
  page(f, p) {
    if (!f || typeof f !== "object") return true;
    if (Array.isArray(f.and)) return this.and(f.and.map((x) => this.page(x, p)));
    if (Array.isArray(f.or)) return f.or.length ? this.or(f.or.map((x) => this.page(x, p))) : true;
    if (f.timestamp) return this.date(f.timestamp === "last_edited_time" ? p.last_edited_time : p.created_time, f[f.timestamp]);
    const v = p.properties[f.property] || Object.values(p.properties).find((x) => x?.id === f.property);
    const kind = Object.keys(f).find((k) => k !== "property" && k !== "type"), c = f[kind] || {}, x = this.raw(v), id = (a, b) => hexId(a) === hexId(b);
    switch (kind) {
      case "title": case "rich_text": case "url": case "email": case "phone_number": return this.text(x, c);
      case "number": case "unique_id": return this.num(x, c);
      case "checkbox": return "equals" in c ? !!x === !!c.equals : !!x !== !!c.does_not_equal;
      case "select": case "status": { const [k, w] = this.one(c); return k === "equals" ? (x == null ? null : x === String(w)) : k === "does_not_equal" ? x !== String(w) : k === "is_empty" ? !x : !!x; }
      case "multi_select": return this.has(x, c, (a, b) => a === String(b));
      case "date": case "created_time": case "last_edited_time": return this.date(x, c);
      case "relation": return this.has(x, c, id);
      case "formula": {
        const [fk, fc] = this.one(c);
        if (fk === "string") return this.text(Array.isArray(x) ? x.join(", ") : x == null ? null : String(x), fc);
        if (fk === "number") return this.num(x, fc);
        if (fk === "checkbox") return (x === true || x === "true") === !!fc.equals;
        return this.date(x, fc);
      }
      case "rollup": {
        const [rk, rc] = this.one(c);
        if (rk === "number") return this.num(Array.isArray(x) ? x[0] : x, rc);
        if (rk === "date") return this.date(Array.isArray(x) ? x[0] ?? null : x, rc);
        const [inner, ic] = this.one(rc), y = Array.isArray(x) ? x.join(" ") : x;
        const r = inner === "number" ? this.num(Array.isArray(x) ? x[0] : x, ic) : inner === "date" ? this.date(Array.isArray(x) ? x[0] ?? null : x, ic) : inner === "relation" ? this.has(x, ic, id)
          : this.text(y, inner === "select" || inner === "multi_select" ? { contains: ic.equals ?? ic.contains ?? "" } : ic);
        return rk === "none" ? (r == null ? null : !r) : r;
      }
    }
    return true;
  },
  words: new Intl.Collator("en-US"),
  cmp(a, b) {
    if (Array.isArray(a) || Array.isArray(b)) { a = a || []; b = b || []; for (let i = 0; i < Math.min(a.length, b.length); i++) { const r = this.cmp(a[i], b[i]); if (r) return r; } return a.length - b.length; }
    if (typeof a === "string" && typeof b === "string") return this.words.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0);
    return a < b ? -1 : a > b ? 1 : 0;
  },
  sort(rows, sorts) {
    const by = (sorts || []).map((s) => {
      // a rolled-up select (Region) is one text on the server, empty = nothing, and nothing goes last; a rolled-up list that is empty goes first
      const item = rows.map((p) => p.properties[s.property]?.rollup?.array?.[0]?.type).find(Boolean), one = item === "multi_select" || item === "select";
      const m = new Map(), of = (p) => { if (!m.has(p.id)) { m.set(p.id, (s.timestamp ? p[s.timestamp === "last_edited_time" ? "last_edited_time" : "created_time"] : this.raw(p.properties[s.property])) ?? null); if (one && !m.get(p.id)?.length) m.set(p.id, null); } return m.get(p.id); };
      return { of, dir: s.direction === "descending" ? -1 : 1, skip: !s.timestamp && rows.some((p) => p.properties[s.property]?.type === "relation") };
    }).filter((s) => !s.skip);
    return rows.sort((a, b) => {
      for (const s of by) { const x = s.of(a), y = s.of(b); if (x == null && y == null) continue; if (x == null) return 1; if (y == null) return -1; const r = this.cmp(x, y); if (r) return r * s.dir; }
      return a.created_time !== b.created_time ? (a.created_time < b.created_time ? 1 : -1) : a.id < b.id ? -1 : 1;
    });
  },
};

/* ---------------------------------------------------------------- a copy of the tables that answers like the server */
class Store {
  constructor() { this.pages = new Map(); this.schemas = new Map(); this.blocks = new Map(); this.kv = new Map(); this.full = new Set(); this.rev = new Map(); }
  dbOf(p) { return hexId(p?.parent?.database_id || ""); }
  ofDb(db) { const out = []; for (const p of this.pages.values()) if (this.dbOf(p) === db) out.push(p); return out; }
  props(db) { return this.schemas.get(db)?.properties || {}; }

  query(dbId, body) {
    const rows = this.ofDb(hexId(dbId)).filter((p) => !p.in_trash && Match.page(body?.filter, p) === true);
    const from = Number(String(body?.start_cursor || "").split(":")[1] || 0); // the server gave the first ones before it was lost
    return { object: "list", results: Match.sort(rows, body?.sorts).slice(from), has_more: false, next_cursor: null };
  }
  find(q, database, limit) {
    const w = String(q || "").trim().toLowerCase(), only = database ? hexId(database) : "", out = [];
    for (const p of this.pages.values()) {
      const db = this.dbOf(p); if (!db || p.in_trash || (only && db !== only)) continue;
      const title = pageTitle(p), l = title.toLowerCase(); if (w && !l.includes(w)) continue;
      out.push([!w ? 3 : l === w ? 0 : l.startsWith(w) ? 1 : 2, { id: p.id, title, db: p.parent.database_id, last_edited_time: p.last_edited_time }]);
    }
    return out.sort((a, b) => a[0] - b[0] || (a[1].last_edited_time < b[1].last_edited_time ? 1 : -1)).slice(0, limit || 20).map((x) => x[1]);
  }

  /* --------------- values, in the server's shape */
  rt(s) { const out = []; for (let i = 0; i < s.length; i += 2000) { const c = s.slice(i, i + 2000); out.push({ type: "text", text: { content: c, link: null }, annotations: { bold: false, italic: false, strikethrough: false, underline: false, code: false, color: "default" }, plain_text: c, href: null }); } return out; }
  value(sp, v) {
    const t = sp.type, x = v?.[t], base = { id: sp.id, type: t }, opt = (name) => { const o = (sp[t]?.options || []).find((y) => y.name === name); return { id: o?.id || "", name, color: o?.color || "default" }; };
    switch (t) {
      case "title": case "rich_text": return { ...base, [t]: this.rt(plainText(x)) };
      case "number": return { ...base, number: x == null || x === "" ? null : Number(x) };
      case "checkbox": return { ...base, checkbox: !!x };
      case "select": case "status": return { ...base, [t]: x?.name ? opt(x.name) : null };
      case "multi_select": return { ...base, multi_select: (x || []).map((o) => o.name).filter(Boolean).map(opt) };
      case "date": return { ...base, date: x?.start ? { start: x.start, end: x.end ?? null, time_zone: x.time_zone ?? null } : null };
      case "relation": return { ...base, relation: (x || []).map((r) => ({ id: dashId(r.id) })), has_more: false };
    }
    return { ...base, [t]: x ?? null };
  }
  blank(sp, like, now, who) {
    const b = { id: sp.id, type: sp.type }, t = sp.type;
    switch (t) {
      case "title": case "rich_text": case "multi_select": return { ...b, [t]: [] };
      case "relation": return { ...b, relation: [], has_more: false };
      case "checkbox": return { ...b, checkbox: false };
      case "created_time": case "last_edited_time": return { ...b, [t]: now };
      case "created_by": case "last_edited_by": return { ...b, [t]: { object: "user", id: "", name: who } };
      case "unique_id": return { ...b, unique_id: { prefix: null, number: null } };
      case "formula": { const k = like?.formula?.type || "string"; return { ...b, formula: { type: k, [k]: k === "boolean" ? false : null } }; }
      case "rollup": { const r = like?.rollup || { type: "number" }; return { ...b, rollup: { type: r.type, [r.type]: r.type === "array" ? [] : r.type === "number" ? 0 : null, function: r.function } }; }
    }
    return { ...b, [t]: null };
  }

  /* --------------- edits: the change the server would make. Computed columns stay as they were until the server counts them again */
  patch(id, body) {
    const old = this.pages.get(id); if (!old) throw new Error("الصفحة دي مش متخزنة على الجهاز ده، محتاجة نت.");
    const p = structuredClone(old), db = this.dbOf(p), touched = [];
    for (const [name, v] of Object.entries(body.properties || {})) {
      const sp = this.props(db)[name] || p.properties[name]; if (!sp || READONLY.has(sp.type)) continue;
      const was = (p.properties[name]?.relation || []).map((r) => r.id);
      p.properties[name] = this.value(sp, v);
      if (sp.type === "relation") touched.push([name, was, p.properties[name].relation.map((r) => r.id)]);
    }
    if ("in_trash" in body || "archived" in body) p.in_trash = p.archived = !!(body.in_trash ?? body.archived);
    for (const k of ["icon", "cover"]) if (k in body) p[k] = body[k];
    p.last_edited_time = new Date().toISOString();
    this.pages.set(id, p);
    const others = touched.flatMap(([name, was, now]) => this.link(db, name, id, was, now));
    return { page: this.pages.get(id), changed: [this.pages.get(id), ...others] };
  }
  create(dbId, body, who, id) {
    const db = hexId(dbId), s = this.schemas.get(db); if (!s) throw new Error("الجدول ده لسه ما اتخزنش على الجهاز ده.");
    const like = this.ofDb(db)[0], now = new Date().toISOString(), user = { object: "user", id: "00000000-0000-4000-8000-000000000001" };
    const properties = Object.fromEntries(Object.entries(s.properties).map(([n, sp]) => [n, this.blank(sp, like?.properties?.[n], now, who)]));
    this.pages.set(id, { object: "page", id, created_time: now, last_edited_time: now, created_by: user, last_edited_by: user, cover: body.cover || null, icon: body.icon || null,
      parent: { type: "database_id", database_id: s.id }, archived: false, in_trash: false, is_locked: false, properties, url: "", public_url: null });
    return this.patch(id, { properties: body.properties || {} });
  }
  // the other side of a link follows it (a child put on a master shows in the master's childs)
  link(db, name, id, was, now) {
    const back = this.reverse(db, name), out = []; if (!back) return out;
    for (const x of new Set([...was, ...now])) {
      const on = now.includes(x), o = this.pages.get(x); if (was.includes(x) === on || !o?.properties?.[back]) continue;
      const q = structuredClone(o), v = q.properties[back];
      v.relation = on ? [...(v.relation || []).filter((r) => r.id !== id), { id }] : (v.relation || []).filter((r) => r.id !== id);
      this.pages.set(x, q); out.push(q);
    }
    return out;
  }
  // which column is that other side? found from the data itself: pages that are linked from here and point back
  reverse(db, name) {
    const k = db + "|" + name; if (this.rev.has(k)) return this.rev.get(k);
    const to = hexId(this.props(db)[name]?.relation?.database_id), cols = Object.entries(this.props(to)).filter(([n, sp]) => sp.type === "relation" && hexId(sp.relation?.database_id) === db && !(to === db && n === name)).map(([n]) => n);
    let best = null, top = 0, any = false;
    for (const n of cols) {
      let seen = 0, hit = 0;
      for (const p of this.ofDb(db)) { for (const r of p.properties[name]?.relation || []) { const o = this.pages.get(r.id); if (!o || o.in_trash || p.in_trash) continue; seen++; if ((o.properties[n]?.relation || []).some((y) => y.id === p.id)) hit++; } if (seen > 80) break; }
      if (seen) any = true; if (seen && hit / seen > .85 && hit > top) { top = hit; best = n; }
    }
    if (!best && !any && cols.length === 1) best = cols[0];
    this.rev.set(k, best); return best;
  }

  /* --------------- the text inside pages */
  rich(list) { return (list || []).map((x) => { if (x?.type === "mention" || x?.type === "equation") return x; const c = String(x?.text?.content ?? x?.plain_text ?? ""), link = x?.text?.link?.url || x?.href || null; return { type: "text", text: { content: c, link: link ? { url: link } : null }, annotations: { bold: false, italic: false, strikethrough: false, underline: false, code: false, color: "default", ...(x?.annotations || {}) }, plain_text: c, href: link }; }); }
  body(type, data) { const d = { ...(data || {}) }; if (Array.isArray(d.rich_text)) d.rich_text = this.rich(d.rich_text); return d; }
  append(parent, children, after, ids) {
    const k = hexId(parent), list = [...(this.blocks.get(k) || [])], now = new Date().toISOString();
    const made = (children || []).map((c, i) => { const type = c.type || Object.keys(c).find((x) => x !== "object" && x !== "type"); return { object: "block", id: ids[i], parent: { type: "page_id", page_id: dashId(parent) }, created_time: now, last_edited_time: now, has_children: false, archived: false, in_trash: false, type, [type]: this.body(type, c[type]) }; });
    const at = after ? list.findIndex((b) => hexId(b.id) === hexId(after)) : -1;
    list.splice(at < 0 ? list.length : at + 1, 0, ...made); this.blocks.set(k, list);
    return { key: k, made };
  }
  where(id) { for (const [k, l] of this.blocks) { const i = l.findIndex((b) => hexId(b.id) === hexId(id)); if (i >= 0) return [k, l, i]; } return null; }
  setBlock(id, body) {
    const w = this.where(id), type = Object.keys(body || {}).find((k) => !["archived", "in_trash", "type"].includes(k)); if (!w) throw new Error("الحتة دي مش متخزنة على الجهاز ده، محتاجة نت.");
    const [key, list, i] = w, b = { ...list[i] }; delete b[b.type]; b.type = type || b.type; b[b.type] = this.body(b.type, body[type]); b.last_edited_time = new Date().toISOString();
    this.blocks.set(key, list.map((x, j) => (j === i ? b : x))); return { key, block: b };
  }
  delBlock(id) { const w = this.where(id); if (!w) return null; this.blocks.set(w[0], w[1].filter((_, j) => j !== w[2])); return { key: w[0], block: w[1][w[2]] }; }
}

/** one text for a value (stored, or as an edit sends it), to see if two are the same */
const normVal = (t, v) => {
  const x = v?.[t], d = (s) => (s && String(s).includes("T") ? String(+new Date(s)) : s || "");
  switch (t) {
    case "title": case "rich_text": return plainText(x);
    case "number": return x == null || x === "" ? "" : String(Number(x));
    case "checkbox": return x ? "1" : "";
    case "select": case "status": return x?.name || "";
    case "multi_select": return (x || []).map((o) => o.name).sort().join("\u0001");
    case "date": return x?.start ? d(x.start) + "|" + d(x.end) : "";
    case "relation": return (x || []).map((r) => hexId(r.id)).sort().join(",");
  }
  return x == null ? "" : String(x);
};
const relOf = (props) => Object.values(props || {}).flatMap((v) => (v?.relation || []).map((r) => r.id));

/* ---------------------------------------------------------------- this device answers in place of the server */
const Local = {
  s: null, wait: null,
  // read into memory only while it's needed
  ready() {
    if (!this.wait) this.wait = (async () => {
      const s = new Store(), pages = await Box.all("pages"), kv = await Box.entries();
      for (const p of pages || []) s.pages.set(p.id, p);
      for (const [k, v] of kv) {
        const m = /^(db|blocks|full)\.([0-9a-f]{32})$/.exec(k);
        if (!m) s.kv.set(k, v); else if (m[1] === "db") s.schemas.set(m[2], v); else if (m[1] === "blocks") s.blocks.set(m[2], v); else s.full.add(m[2]);
      }
      return (this.s = s);
    })();
    return this.wait;
  },
  forget() { this.s = this.wait = null; },

  can(method, path) {
    const p = path.split("?")[0];
    if (/^\/v1\/databases\/[^/]+$/.test(p)) return method === "GET";
    if (/^\/v1\/(databases\/[^/]+\/query|pages(\/[^/]+)?|blocks\/.+)$/.test(p)) return true;
    return /^\/hexa\/(workspace|views|titles|find|me|people|notion-users|comments|lock|log|trash)$/.test(p) && !(p === "/hexa/lock" && method === "POST");
  },
  async answer(method, path, body, tried) {
    const s = await this.ready(), p = path.split("?")[0], q = new URLSearchParams(path.split("?")[1] || ""); let m;
    try {
      if ((m = p.match(/^\/v1\/databases\/([^/]+)\/query$/))) { if (!s.full.has(hexId(m[1]))) throw new Error("الجدول ده لسه ما اتخزنش على الجهاز ده. افتح السيستم دقيقة والنت شغال وهيتخزن لوحده."); return s.query(m[1], body); }
      if ((m = p.match(/^\/v1\/databases\/([^/]+)$/))) { const d = s.schemas.get(hexId(m[1])); if (d) return d; throw new Error("الجدول ده لسه ما اتخزنش على الجهاز ده."); }
      if (p === "/v1/pages") return await this.create(s, body, tried);
      if ((m = p.match(/^\/v1\/pages\/([^/]+)$/))) {
        const id = dashId(m[1]); if (method === "PATCH") return await this.patch(s, id, body);
        const pg = s.pages.get(id); if (pg) return structuredClone(pg); throw new Error("الصفحة دي لسه ما اتخزنتش على الجهاز ده.");
      }
      if ((m = p.match(/^\/v1\/blocks\/([^/]+)\/children$/))) return method === "PATCH" ? await this.append(s, m[1], body, tried) : { object: "list", results: structuredClone(s.blocks.get(hexId(m[1])) || []), has_more: false, next_cursor: null };
      if ((m = p.match(/^\/v1\/blocks\/([^/]+)$/))) return await this.block(s, dashId(m[1]), method === "DELETE" ? null : body);
    } catch (e) { if (e.name !== "Error") { this.forget(); await Outbox.load(); } throw e; } // couldn't be written: back to what is really stored
    const kept = s.kv.get("a:" + (method === "GET" ? path : p));
    switch (p) {
      case "/hexa/workspace": {
        if (!kept) throw new Error("أول مرة تفتح السيستم على الجهاز ده لازم يكون فيه نت.");
        const n = new Map(); for (const x of s.pages.values()) if (!x.in_trash) n.set(s.dbOf(x), (n.get(s.dbOf(x)) || 0) + 1);
        return { ...kept, databases: kept.databases.map((d) => ({ ...d, count: s.full.has(hexId(d.id)) ? n.get(hexId(d.id)) || 0 : d.count })) };
      }
      case "/hexa/titles": {
        const titles = {}, loose = new Map((s.kv.get("a:/hexa/workspace")?.pages || []).map((x) => [x.id, x]));
        for (const i of body?.ids || []) { const id = dashId(i), x = s.pages.get(id), l = loose.get(id); if (x) titles[id] = { title: pageTitle(x) || l?.title || "", db: x.parent?.database_id || null, icon: x.icon ?? l?.icon ?? null, archived: !!x.in_trash }; else if (l) titles[id] = { title: l.title, db: null, icon: l.icon, archived: false }; }
        return { titles };
      }
      case "/hexa/find": return { results: s.find(body?.q, body?.database, body?.limit) };
      case "/hexa/me": return kept || API.user;
      case "/hexa/comments": return method === "POST" ? await this.comment(s, body, tried) : kept || { comments: [] };
      case "/hexa/trash": { const here = [...s.pages.values()].filter((x) => x.in_trash && s.dbOf(x)).map((x) => ({ id: x.id, title: pageTitle(x), db: x.parent.database_id, last_edited_time: x.last_edited_time, icon: x.icon })); const ids = new Set(s.pages.keys()); return { results: [...here, ...(kept?.results || []).filter((x) => !ids.has(x.id))] }; }
    }
    if (kept) return kept;
    if (p === "/hexa/lock") return { locked: false, by: "" };
    if (p === "/hexa/people") return { people: [] };
    if (p === "/hexa/notion-users") return { users: {} };
    throw new Error(p === "/hexa/log" ? "سجل التعديلات محتاج نت." : Net.NEEDS);
  },

  /* --------------- edits: on the device's copy, and in the outbox */
  async patch(s, id, body) {
    const old = s.pages.get(id), r = s.patch(id, body);
    const page = await Outbox.patch(s, id, body, old, r.changed);
    return structuredClone(page || r.page);
  },
  async create(s, body, tried) {
    const id = crypto.randomUUID(), db = body?.parent?.database_id || body?.parent?.data_source_id, r = s.create(db, body, API.user?.name || "", id), kv = [];
    if (body.children?.length) { const b = s.append(id, body.children, null, body.children.map(() => crypto.randomUUID())); kv.push(["blocks." + b.key, s.blocks.get(b.key)]); }
    await Outbox.add({ type: "create", page: id, db: hexId(db), title: pageTitle(r.page), body, ...(tried ? { tried } : {}) }, r.changed, kv);
    return structuredClone(r.page);
  },
  titleNear(s, id) { return pageTitle(s.pages.get(dashId(id))) || (s.kv.get("a:/hexa/workspace")?.pages || []).find((x) => x.id === dashId(id))?.title || ""; },
  async append(s, parent, body, tried) {
    const ids = (body.children || []).map(() => crypto.randomUUID()), r = s.append(parent, body.children, body.after, ids);
    await Outbox.add({ type: "append", page: dashId(parent), after: body.after || null, children: body.children, ids, title: this.titleNear(s, parent), ...(tried ? { tried } : {}) }, [], [["blocks." + r.key, s.blocks.get(r.key)]]);
    return { object: "list", results: structuredClone(r.made), has_more: false, next_cursor: null };
  },
  async block(s, id, body) { // body null: delete it
    const r = body ? s.setBlock(id, body) : s.delBlock(id); if (!r) return { object: "block", id, in_trash: true };
    await Outbox.block(id, body, r.key, this.titleNear(s, r.key), [["blocks." + r.key, s.blocks.get(r.key)]]);
    return structuredClone(r.block);
  },
  async comment(s, body, tried) {
    const page = body.page, k = Object.keys(Object.fromEntries(s.kv)).find((x) => x.startsWith("a:/hexa/comments?page=") && (page ? x.endsWith(hexId(page)) : (s.kv.get(x).comments || []).some((c) => c.id === body.delete))) || "a:/hexa/comments?page=" + hexId(page);
    const list = [...(s.kv.get(k)?.comments || [])];
    if (body.delete) { s.kv.set(k, { comments: list.filter((c) => c.id !== body.delete) }); const op = Outbox.list.find((o) => o.type === "comment" && o.temp === body.delete && o !== Outbox.sending); if (op) await Outbox.drop(op, [], [[k, s.kv.get(k)]]); else await Outbox.add({ type: "uncomment", id: body.delete, page: dashId(k.slice(-32)), title: this.titleNear(s, k.slice(-32)) }, [], [[k, s.kv.get(k)]]); return { ok: true }; }
    const u = API.user || {}, c = { id: "t" + Date.now(), at: new Date().toISOString(), name: u.name, nick: u.nick || "", avatar: u.avatar || "", text: String(body.text || "").trim(), mine: true };
    s.kv.set(k, { comments: [...list, c] });
    await Outbox.add({ type: "comment", page: dashId(page), text: c.text, temp: c.id, title: this.titleNear(s, page), ...(tried ? { tried } : {}) }, [], [[k, s.kv.get(k)]]);
    return c;
  },
};

/* ---------------------------------------------------------------- filling the device's copy while the server answers */
const Mirror = {
  at: 0, busy: false, own: new Map(), noContent: false,
  EVERY: 30 * 60e3,
  start() {
    if (this.on) return; this.on = true;
    const first = () => (API.ws ? this.refresh() : setTimeout(first, 1500));
    Box.get("at").then((t) => { this.at = t || 0; setTimeout(first, 3000); }).catch(() => {});
    setInterval(() => this.refresh(), 5 * 60e3);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) this.refresh(); });
    navigator.storage?.persist?.().catch(() => {}); // ask the browser not to throw it away when the disk is full
  },
  keep(k, v) { if (Local.s) { const m = /^(db|blocks|full)\.([0-9a-f]{32})$/.exec(k); if (!m) Local.s.kv.set(k, v); else if (m[1] === "db") Local.s.schemas.set(m[2], v); else if (m[1] === "blocks") Local.s.blocks.set(m[2], v); else Local.s.full.add(m[2]); } return Box.set(k, v).catch(() => {}); },
  // pages as the server just gave them. Not over a change that is still waiting here, and not over a newer answer
  async put(pages, own) {
    const ok = pages.filter((p) => p?.object === "page" && !Outbox.has(p.id) && !(this.own.get(p.id) > p.last_edited_time));
    if (own) for (const p of ok) this.own.set(p.id, p.last_edited_time);
    if (Local.s) for (const p of ok) Local.s.pages.set(p.id, p);
    if (ok.length) await Box.tx(["pages"], "readwrite", (s) => { for (const p of ok) s.put(p); }).catch(() => {});
  },
  // every answer the app gets is also kept
  learn(method, path, body, j) {
    const p = path.split("?")[0]; let m;
    if (j?.object === "page") return this.put([j], method !== "GET");
    if (/\/query$/.test(p)) return this.put(j.results || []);
    if ((m = p.match(/^\/v1\/databases\/([^/]+)$/)) && j?.object === "database") return this.keep("db." + hexId(m[1]), j);
    if ((m = p.match(/^\/v1\/blocks\/([^/]+)(\/children)?$/))) {
      if (method === "GET") return m[2] && !j.has_more && !path.includes("start_cursor") ? this.keep("blocks." + hexId(m[1]), j.results) : null;
      return this.content(method, hexId(m[1]), !!m[2], body, j);
    }
    if (/^\/hexa\/(workspace|views|me|people|notion-users|trash)$/.test(p)) return this.keep("a:" + p, j);
    if (method === "GET" && /^\/hexa\/(comments|lock|log)$/.test(p)) return this.keep("a:" + path, j);
  },
  // the text inside a page changed online: the same change on the kept copy
  async content(method, id, kids, body, j) {
    const s = new Store();
    if (kids) { s.blocks.set(id, (await Box.get("blocks." + id).catch(() => null)) || []); const l = s.blocks.get(id), at = body?.after ? l.findIndex((b) => hexId(b.id) === hexId(body.after)) : -1; l.splice(at < 0 ? l.length : at + 1, 0, ...(j.results || [])); return this.keep("blocks." + id, l); }
    const par = hexId(j?.parent?.page_id || j?.parent?.block_id || ""); if (!par) return;
    const l = await Box.get("blocks." + par).catch(() => null); if (!l) return;
    return this.keep("blocks." + par, method === "DELETE" ? l.filter((b) => hexId(b.id) !== id) : l.map((b) => (hexId(b.id) === id ? j : b)));
  },

  /* --------------- all the tables: half an hour old at most, so everything opens without internet (not only what was opened) */
  async refresh(force) {
    if (this.busy || Net.state !== "up" || !API.token || !API.ws) return;
    if (!force && (document.hidden || Date.now() - this.at < this.EVERY)) return;
    this.busy = true;
    try {
      this.cols = Date.now() - ((await Box.get("schemas")) || 0) > 6 * 3600e3;
      const dbs = [...API.ws.databases], one = async () => { let d; while ((d = dbs.shift())) await this.table(d.id); };
      await Promise.all([one(), one()]);
      if (this.cols) await this.keep("schemas", Date.now());
      await this.texts();
      this.at = Date.now(); await this.keep("at", this.at);
      Net.paint();
    } catch (e) { if (e.net) Net.lost(e.net); } finally { this.busy = false; }
  },
  async table(id) {
    const db = hexId(id), rows = []; let cur = null;
    do { const j = await API.ask("POST", `/v1/databases/${id}/query`, { page_size: 100, ...(cur ? { start_cursor: cur } : {}) }); rows.push(...j.results); cur = j.has_more ? j.next_cursor : null; } while (cur);
    if (this.cols || !(await Box.get("db." + db))) await this.keep("db." + db, await API.ask("GET", `/v1/databases/${id}`));
    const live = new Set(rows.map((p) => p.id)), dbId = dashId(id);
    await this.put(rows);
    // what is no longer there goes, except what was made on this device and is still waiting
    await Box.tx(["pages"], "readwrite", (s) => { const r = s.index("db").getAllKeys(dbId); r.onsuccess = () => { for (const k of r.result) if (!live.has(k) && !Outbox.has(k) && !this.own.has(k)) { s.delete(k); Local.s?.pages.delete(k); } }; }).catch(() => {});
    await this.keep("full." + db, Date.now());
  },
  // the text inside pages, all of it in one answer (/hexa/blocks; from an older server only the sidebar's pages), and the sidebar's pages themselves
  async texts() {
    let all = false;
    if (!this.noContent) {
      try {
        const j = await API.ask("GET", "/hexa/blocks"), now = Object.entries(j.blocks || {}), keep = new Set(now.map(([k]) => "blocks." + hexId(k)));
        await Box.tx(["kv"], "readwrite", (s) => { const r = s.getAllKeys(); r.onsuccess = () => { for (const k of r.result) if (String(k).startsWith("blocks.") && !keep.has(k)) s.delete(k); for (const [k, v] of now) s.put(v, "blocks." + hexId(k)); }; });
        all = true;
      } catch (e) { if (e.net) throw e; this.noContent = true; }
    }
    if (Date.now() - ((await Box.get("loose")) || 0) < 12 * 3600e3) return;
    const kids = async (id, depth) => { const j = await API.ask("GET", `/v1/blocks/${id}/children?page_size=100`); await this.keep("blocks." + hexId(id), j.results); if (depth < 4) for (const b of j.results) if (b.has_children && !/^child_/.test(b.type)) await kids(b.id, depth + 1); };
    for (const p of API.ws.pages || []) { await this.put([await API.ask("GET", `/v1/pages/${p.id}`)]); if (!all) await kids(p.id, 0); }
    await this.keep("loose", Date.now());
  },
};

/* ---------------------------------------------------------------- what was changed without the server, in order */
const Outbox = {
  list: [], pages: new Set(), clashes: [], sending: null, busy: false, done: 0, taken: new Set(),
  chan: "BroadcastChannel" in window ? new BroadcastChannel("hexa-offline") : null,
  async load() {
    this.list = (await Box.all("outbox").catch(() => null)) || []; this.clashes = (await Box.get("clashes").catch(() => null)) || []; this.index();
  },
  index() { this.pages = new Set(this.list.map((o) => o.page)); Net.paint(); },
  has(id) { return this.pages.has(id); },
  mine() { return this.list.filter((o) => !o.stuck && o.user === (API.user?.name || "")); },

  // the change and the pages it touched are written together: both or nothing
  async write(op, pages = [], kv = [], gone = []) {
    const isNew = op && op.k == null;
    const k = await Box.tx(["pages", "outbox", "kv"], "readwrite", (ps, os, ks) => { for (const g of gone) g.id ? ps.delete(g.id) : os.delete(g.k); for (const p of pages) ps.put(p); for (const [a, b] of kv) ks.put(b, a); return op ? os.put(op) : os.count(); });
    if (k === undefined) throw Object.assign(new Error("الجهاز ده مش بيسمح بالتخزين، فالتعديل محتاج نت."), { name: "NoStore" });
    if (isNew) { op.k = k; this.list.push(op); }
    for (const g of gone) if (!g.id) this.list = this.list.filter((o) => o.k !== g.k);
    this.index(); this.chan?.postMessage("changed");
    if (Net.state === "up") Net.kick(); // it came in just as the server came back
  },
  add(op, pages, kv) { return this.write({ ...op, at: Date.now(), user: API.user?.name || "" }, pages, kv); },
  save(op) { return Box.tx(["outbox"], "readwrite", (s) => { s.put(op); }); },
  drop(op, pages, kv) { return this.write(null, pages, kv, [{ k: op.k }]); },

  // pages made here after this change can't be mentioned in it: they'd be sent before they exist
  fits(op, props) { const i = this.list.indexOf(op), later = new Set(this.list.slice(i + 1).filter((o) => o.type === "create").map((o) => o.page)); return !relOf(props).some((id) => later.has(id)); },
  /** an edit of one page. It joins the one still waiting for the same page; going back to the old value cancels it */
  async patch(s, id, body, old, pages) {
    const props = body.properties || {}, extra = {};
    for (const k of ["icon", "cover"]) if (k in body) extra[k] = body[k];
    if ("in_trash" in body || "archived" in body) extra.in_trash = !!(body.in_trash ?? body.archived);
    const free = (o) => o.page === id && o !== this.sending && !o.stuck, title = pageTitle(pages[0]) || pageTitle(old);
    const made = this.list.find((o) => o.type === "create" && free(o) && !o.tried);
    if (made && extra.in_trash) { // made here and thrown away before anyone else saw it
      const mine = this.list.filter((o) => o.page === id), others = this.list.filter((o) => o.page !== id && JSON.stringify(o).includes(id));
      if (!others.length) {
        const rest = []; for (const p of s.pages.values()) if (p.id !== id && Object.values(p.properties).some((v) => v?.relation?.some((r) => r.id === id))) { const q = structuredClone(p); for (const v of Object.values(q.properties)) if (v?.relation) v.relation = v.relation.filter((r) => r.id !== id); s.pages.set(q.id, q); rest.push(q); }
        const page = s.pages.get(id); s.pages.delete(id); await this.write(null, rest, [], [...mine.map((o) => ({ k: o.k })), { id }]); return page;
      }
    }
    if (made && !("in_trash" in extra) && this.fits(made, props)) { Object.assign(made.body, extra); made.body.properties = { ...(made.body.properties || {}), ...props }; made.title = title; return void (await this.write(made, pages)); }
    const was = (n) => { const v = old.properties[n]; return v ? { type: v.type, [v.type]: v[v.type] } : null; };
    const op = [...this.list].reverse().find((o) => o.type === "patch" && free(o));
    if (op && this.fits(op, props)) {
      for (const [n, v] of Object.entries(props)) { if (!(n in op.base)) op.base[n] = was(n); op.properties[n] = v; const t = op.base[n]?.type; if (t && normVal(t, op.base[n]) === normVal(t, v)) { delete op.properties[n]; delete op.base[n]; } }
      for (const [k, v] of Object.entries(extra)) { if (!(k in op.was)) op.was[k] = old[k] ?? null; op.extra[k] = v; if (JSON.stringify(op.was[k]) === JSON.stringify(v)) { delete op.extra[k]; delete op.was[k]; } }
      op.title = title;
      if (!Object.keys(op.properties).length && !Object.keys(op.extra).length) return void (await this.drop(op, pages));
      return void (await this.write(op, pages));
    }
    await this.add({ type: "patch", page: id, db: s.dbOf(old), title, properties: { ...props }, extra, base: Object.fromEntries(Object.keys(props).map((n) => [n, was(n)])), was: Object.fromEntries(Object.keys(extra).map((k) => [k, old[k] ?? null])) }, pages);
  },
  /** a line of text inside a page (body null: deleted) */
  async block(id, body, page, title, kv) {
    const made = this.list.find((o) => o.type === "append" && o.ids.includes(id) && o !== this.sending && !o.tried), i = made?.ids.indexOf(id);
    if (made && body) { const t = Object.keys(body).find((k) => !["archived", "in_trash", "type"].includes(k)); made.children[i] = { object: "block", type: t, [t]: body[t] }; return this.write(made, [], kv); }
    if (made) { made.ids.splice(i, 1); made.children.splice(i, 1); return made.ids.length ? this.write(made, [], kv) : this.drop(made, [], kv); }
    const op = this.list.find((o) => o.type === "block" && o.id === id && o !== this.sending && !o.stuck);
    if (op) { op.body = body; return this.write(op, [], kv); }
    return this.add({ type: "block", id, body, page: dashId(page), title }, [], kv);
  },

  /* --------------- sending */
  /** true when everything that can be sent was sent; false when the server is gone again (or the session ended) */
  async flush() {
    if (this.busy) return false; this.busy = true;
    const run = async () => {
      await this.load(); await Local.ready();
      Net.of = this.mine().length; Net.sent = 0;
      let op;
      while ((op = this.mine()[0])) {
        Net.paint(); this.sending = op;
        try {
          const fresh = await this.send(op); this.sending = null;
          await this.drop(op); this.done++; Net.sent++;
          if (fresh?.length) await Mirror.put(fresh, true);
        } catch (e) {
          this.sending = null;
          if (e.net) { await this.save(op); return false; }
          if (!API.token) return false; // the session ended: they wait for the next time this person signs in
          op.stuck = e.message || "؟"; await this.save(op); this.index();
        }
      }
      return true;
    };
    try { return navigator.locks ? await navigator.locks.request("hexa-outbox", run) : await run(); } // one window at a time
    finally { this.busy = false; this.sending = null; Net.paint(); }
  },
  async tryOnce(op) { if (!op.tried) { op.tried = Date.now(); await this.save(op); } },
  async send(op) {
    switch (op.type) {
      case "create": {
        let p = op.tried ? await this.made(op) : null;
        if (!p) { await this.tryOnce(op); p = await API.ask("POST", "/v1/pages", op.body); }
        this.taken.add(p.id); await this.renamed(op.page, p.id, p); return [p];
      }
      case "patch": {
        const id = op.page, extra = op.extra || {}, names = Object.keys(op.properties || {}), props = {};
        if (names.length) {
          const now = await API.ask("GET", "/v1/pages/" + id);
          if (now.in_trash && extra.in_trash !== false) { await this.clash({ op, trash: true }); return [now]; }
          for (const n of names) {
            const cur = now.properties?.[n], v = op.properties[n], was = op.base[n]; if (!cur) { await this.clash({ op, name: n, gone: true, mine: v }); continue; }
            const t = cur.type, N = normVal(t, cur);
            if (N === normVal(t, v)) continue;                                                   // it already says so
            if (N === normVal(t, was)) props[n] = v;                                             // nobody touched it meanwhile
            else if (t === "relation" || t === "multi_select") props[n] = this.both(t, was, cur, v); // others added or removed too: keep theirs and mine
            else await this.clash({ op, name: n, mine: v, theirs: { type: t, [t]: cur[t] } });
          }
          if (!Object.keys(props).length && !Object.keys(extra).length) return [now];
        }
        return [await API.ask("PATCH", "/v1/pages/" + id, { ...extra, ...(Object.keys(props).length ? { properties: props } : {}) })];
      }
      case "append": {
        let r = op.tried ? await this.madeText(op) : null;
        if (!r) { await this.tryOnce(op); r = (await API.ask("PATCH", `/v1/blocks/${op.page}/children`, { children: op.children, ...(op.after ? { after: op.after } : {}) })).results; }
        for (let i = 0; i < op.ids.length; i++) if (r[i]) await this.renamed(op.ids[i], r[i].id, null);
        return null;
      }
      case "block": { try { await API.ask(op.body ? "PATCH" : "DELETE", `/v1/blocks/${op.id}`, op.body || undefined); } catch (e) { if (e.net || op.body) throw e; } return null; }
      case "comment": {
        if (op.tried) { const l = (await API.ask("GET", "/hexa/comments?page=" + hexId(op.page))).comments || []; if (l.some((c) => c.name === op.user && c.text === op.text && +new Date(c.at) > op.tried + Net.skew - 120000)) return null; }
        await this.tryOnce(op); await API.ask("POST", "/hexa/comments", { page: hexId(op.page), text: op.text }); return null;
      }
      case "uncomment": { try { await API.ask("POST", "/hexa/comments", { delete: op.id }); } catch (e) { if (e.net) throw e; } return null; }
    }
    return null;
  },
  both(t, was, cur, mine) {
    const k = t === "relation" ? (x) => hexId(x.id) : (x) => x.name, L = (v) => v?.[t] || [], w = new Set(L(was).map(k)), m = new Set(L(mine).map(k)), c = new Set(L(cur).map(k));
    const out = [...L(cur).filter((x) => m.has(k(x)) || !w.has(k(x))), ...L(mine).filter((x) => !w.has(k(x)) && !c.has(k(x)))];
    return { [t]: out.map((x) => (t === "relation" ? { id: x.id } : { name: x.name })) };
  },
  // the answer to «new page» was lost on the way: was it made or not? (so it's never made twice)
  async made(op) {
    const r = await API.ask("POST", `/v1/databases/${dashId(op.db)}/query`, { filter: { timestamp: "created_time", created_time: { on_or_after: new Date(op.tried + Net.skew - 120000).toISOString() } }, page_size: 100 });
    return r.results.find((p) => !this.taken.has(p.id) && Object.entries(op.body.properties || {}).every(([n, v]) => !p.properties[n] || normVal(p.properties[n].type, p.properties[n]) === normVal(p.properties[n].type, v))) || null;
  },
  async madeText(op) {
    const l = (await API.ask("GET", `/v1/blocks/${op.page}/children?page_size=100`)).results || [], tx = (b, t = b.type) => t + "|" + plainText(b[t]?.rich_text), want = op.children.map((c) => tx(c, c.type || Object.keys(c).find((k) => k !== "object")));
    for (let i = 0; i + want.length <= l.length; i++) if (want.every((w, j) => tx(l[i + j]) === w && !this.taken.has(l[i + j].id) && +new Date(l[i + j].created_time) > op.tried + Net.skew - 120000)) { const r = l.slice(i, i + want.length); r.forEach((b) => this.taken.add(b.id)); return r; }
    return null;
  },
  /** what was made here got its real number from the server: put it everywhere the old one was */
  async renamed(a, b, page) {
    if (a === b) return;
    const ha = hexId(a), hb = hexId(b), swap = (x) => JSON.parse(JSON.stringify(x).split(a).join(b).split(ha).join(hb)), ops = [], pages = [], kv = [], s = await Local.ready();
    for (const o of this.list) if (o !== this.sending && JSON.stringify(o).includes(a)) { const n = swap(o); for (const k of Object.keys(o)) delete o[k]; Object.assign(o, n); ops.push(o); }
    for (const p of [...s.pages.values()]) if (p.id === a) s.pages.delete(a); else if (Object.values(p.properties).some((v) => v?.relation?.some((r) => r.id === a))) { const q = swap(p); s.pages.set(q.id, q); pages.push(q); }
    if (page) { s.pages.set(b, page); pages.push(page); }
    for (const [k, l] of [...s.blocks]) { if (k === ha) { s.blocks.delete(k); s.blocks.set(hb, l); kv.push(["blocks." + hb, l]); } else if (l.some((x) => x.id === a)) { const n = swap(l); s.blocks.set(k, n); kv.push(["blocks." + k, n]); } }
    await Box.tx(["pages", "outbox", "kv"], "readwrite", (ps, os, ks) => { ps.delete(a); for (const p of pages) ps.put(p); for (const o of ops) os.put(o); for (const [k, v] of kv) ks.put(v, k); ks.delete("blocks." + ha); });
    this.index();
    // what is on the screen
    for (const u of [...Undo.stack, ...Undo.redo]) if (u.id === a) u.id = b;
    if (page) API.remember(page);
    const v = App.view, i = v?.rows?.findIndex?.((r) => r.id === a) ?? -1; if (i >= 0 && page) v.rows[i] = page;
    const pk = App.peek; if (pk && hexId(pk.id) === ha) { pk.id = b; if (page) pk.page = page; }
    const bl = pk?.findBlock?.(a); if (bl) { bl.id = b; pk.blocksEl.querySelector(`[data-id="${a}"]`)?.setAttribute("data-id", b); }
    if (typeof Tabs !== "undefined") { for (const t of Tabs.list) t.hash = t.hash.split(ha).join(hb); Tabs.save(); if (location.hash.includes(ha)) history.replaceState(null, "", location.hash.split(ha).join(hb)); }
  },

  /* --------------- two people changed the same cell: nobody's work is thrown away silently */
  async clash({ op, name, mine, theirs, trash, gone }) {
    this.clashes.push({ id: op.page + "|" + (name || "") + "|" + Date.now(), page: op.page, db: op.db, title: op.title, name, mine, theirs, trash, gone, props: trash ? op.properties : undefined, at: op.at });
    await Box.set("clashes", this.clashes); Net.paint();
  },
  async settle(c, keepMine) {
    if (keepMine) { if (c.trash) await API.update(c.page, { in_trash: false }); await API.update(c.page, { properties: c.trash ? c.props : { [c.name]: c.mine } }); }
    this.clashes = this.clashes.filter((x) => x !== c); await Box.set("clashes", this.clashes); Net.paint();
    if (keepMine) Net.fresh();
  },
  /** don't send this one: the page goes back to what it was */
  async cancel(op) {
    const s = await Local.ready();
    if (op.type === "create") {
      if (this.list.some((o) => o.page !== op.page && JSON.stringify(o).includes(op.page))) throw new Error("في تعديل تاني مربوط بالصفحة دي. الغيه الأول.");
      return void (await this.patch(s, op.page, { in_trash: true }, s.pages.get(op.page), [s.pages.get(op.page)]));
    }
    if (op.type === "patch") {
      const back = Object.fromEntries(Object.entries(op.base).filter(([, v]) => v).map(([n, v]) => [n, { [v.type]: v[v.type] }])), r = s.patch(op.page, { properties: back, ...op.was }), at = r.page;
      return this.drop(op, r.changed.length ? r.changed : [at]);
    }
    if (op.type === "comment") return void (await Local.comment(s, { delete: op.temp }));
    return this.drop(op); // text inside a page: it comes back as it was with the next refresh
  },
};
Outbox.chan?.addEventListener("message", () => { if (Outbox.busy) return; Outbox.load(); if (Net.state !== "up") Local.forget(); });

/* ---------------------------------------------------------------- is the server there? and what the person sees of all this */
const Net = {
  state: "up",  // up: the server answers · down: this device answers · sending: it's back, the waiting changes go first
  why: "net", since: 0, tries: 0, timer: 0, of: 0, sent: 0, skew: 0, looking: false,
  NEEDS: "الحاجة دي محتاجة نت. جرّبها تاني لما يرجع.",
  error(why) { return Object.assign(new Error(why === "server" ? "السيرفر مش بيرد" : "مفيش نت"), { net: why }); },

  async begin() { // before anything is drawn
    if (!this.on) {
      this.on = true;
      addEventListener("offline", () => this.lost("net"));
      addEventListener("online", () => this.look());
      document.addEventListener("visibilitychange", () => { if (!document.hidden) this.look(); });
    }
    await Outbox.load();
    if (this.state === "up" && (navigator.onLine === false || Outbox.mine().length)) {
      this.state = "down"; this.why = "net"; this.since = Date.now();
      if (await Box.get("a:/hexa/workspace").catch(() => null)) setTimeout(() => this.look(), 30); else await this.look(); // signed in again with changes still waiting: they go before anything is shown
    }
    Mirror.start();
  },
  lost(why) {
    if (!API.token) return;
    if (this.state === "up") {
      this.since = Date.now(); this.tries = 0;
      setTimeout(() => { if (this.state === "down") toast((this.why === "server" ? "السيرفر مش بيرد دلوقتي." : "النت قطع.") + " كمّل شغلك عادي، وأي تعديل هيتبعت لوحده لما يرجع."); }, 2500); // not for a blink
    }
    this.why = why || "net"; this.state = "down"; this.paint(); this.again();
  },
  again() { clearTimeout(this.timer); this.timer = setTimeout(() => this.look(), this.tries < 1 ? 1500 : this.tries < 8 ? 5000 : 15000); this.tries++; },
  async ping() { try { const j = await API.ask("GET", "/hexa/status"); if (j?.time) this.skew = +new Date(j.time) - Date.now(); return true; } catch (e) { if (e.net) this.why = e.net; return !e.net; } },
  async look() {
    if (this.state !== "down" || this.looking) return;
    clearTimeout(this.timer); this.looking = true;
    try { if (await this.ping()) await this.back(); else { this.paint(); this.again(); } } finally { this.looking = false; }
  },
  async back() {
    await Outbox.load();
    while (Outbox.mine().length) { // what was changed here goes first, then everything is read from the server again
      this.state = "sending"; this.paint();
      if (!(await Outbox.flush())) { if (!API.token) return; this.state = "down"; this.paint(); return this.again(); }
    }
    const n = Outbox.done, long = Date.now() - this.since > 6000; Outbox.done = 0; this.tries = 0;
    this.state = "up"; Local.forget(); this.paint();
    const who = this.why === "server" ? "السيرفر رجع" : "النت رجع";
    if (n) toast("✓ " + who + (n === 1 ? " والتعديل اتبعت" : " واتبعت " + this.edits(n))); else if (long && this.since) toast("✓ " + who);
    this.fresh(); Mirror.refresh(n > 0 || Date.now() - this.since > 60e3);
  },
  kick() { if (this.state === "up") { this.state = "down"; this.since = Date.now(); this.look(); } },
  stop() { clearTimeout(this.timer); this.state = "up"; this.since = 0; Local.forget(); Mirror.own.clear(); this.paint(); },
  // show the server's answer on what is open now, but never under someone's hands
  fresh() {
    clearTimeout(this.ft); const a = document.activeElement;
    if (Pop.stack.length || document.querySelector(".fx-box") || a?.isContentEditable || /^(INPUT|TEXTAREA)$/.test(a?.tagName || "")) { this.ft = setTimeout(() => this.fresh(), 1500); return; }
    App.view?.load?.(); App.refreshCounts?.(); if (App.peek?.page) App.peek.reload?.();
  },

  edits(n) { return n === 1 ? "تعديل واحد" : n === 2 ? "تعديلين" : n <= 10 ? n + " تعديلات" : n + " تعديل"; },
  waiting(n) { return this.edits(n) + (n === 1 ? " مستني" : n === 2 ? " مستنيين" : n <= 10 ? " مستنية" : " مستني"); },
  // the server's own words, in the user's language
  said(t) { return /find page|not_found|object_not/i.test(t) ? "الصفحة دي مابقتش موجودة على السيرفر." : /not a property|property that exists/i.test(t) ? "الخانة دي اتشالت من الجدول." : /find block/i.test(t) ? "السطر ده اتمسح من الصفحة." : t; },
  look_() { // what the sign says now: [kind, text] or null for nothing
    const bad = Outbox.clashes.length + Outbox.list.filter((o) => o.stuck).length, n = Outbox.mine().length;
    if (this.state === "sending") return ["send", "بيبعت " + Math.min(this.sent + 1, this.of || 1) + " من " + (this.of || 1)];
    if (this.state === "down") return ["off", (this.why === "server" ? "السيرفر مش بيرد" : "مفيش نت") + (n ? " · " + this.waiting(n) : "")];
    if (bad) return ["bad", "محتاج قرارك (" + bad + ")"];
    return null;
  },
  chip() { const b = el("button", { class: "net-chip", dir: "rtl", onclick: (e) => this.panel(e.currentTarget) }); this.dress(b); return b; },
  dress(b) { const x = this.look_(); b.className = "net-chip" + (x ? " " + x[0] : ""); b.style.display = x ? "" : "none"; b.textContent = x ? x[1] : ""; b.title = x ? "دوس تشوف التفاصيل" : ""; },
  paint() { document.querySelectorAll(".net-chip").forEach((b) => this.dress(b)); this.redraw?.(); },

  /* --------------- the list behind the sign */
  val(v) {
    if (!v) return "فاضي"; const t = v.type || Object.keys(v)[0], x = v[t]; let s = "";
    if (t === "relation") s = (x || []).map((r) => API.titles.get(r.id)?.title || pageTitle(Local.s?.pages.get(r.id)) || "صفحة").join("، ");
    else if (t === "checkbox") return x ? "✓" : "مش متعلّم";
    else if (t === "date") s = x?.start ? fmtDate(x.start) : ""; else if (t === "multi_select") s = (x || []).map((o) => o.name).join("، ");
    else if (t === "select" || t === "status") s = x?.name || ""; else if (t === "title" || t === "rich_text") s = plainText(x); else s = x == null ? "" : String(x);
    return s.length > 60 ? s.slice(0, 60) + "…" : s || "فاضي";
  },
  clock(t) { const f = (o) => new Date(t).toLocaleString("en-GB", { timeZone: "Africa/Cairo", ...o }), day = (x) => new Date(x).toLocaleDateString("en-GB", { timeZone: "Africa/Cairo" }); return (day(t) === day(Date.now()) ? "الساعة " : "يوم " + f({ day: "2-digit", month: "2-digit" }) + " الساعة ") + f({ hour: "2-digit", minute: "2-digit" }); },
  table(db) { return API.dbInfo(db)?.title || ""; },
  lines(op) {
    const b = (s) => el("b", { dir: "auto", text: s }), name = op.title || "صفحة من غير اسم";
    switch (op.type) {
      case "create": return [el("div", {}, "صفحة جديدة في ", b(this.table(op.db)), ": ", b(name))];
      case "patch": return [
        ...("in_trash" in (op.extra || {}) ? [el("div", {}, op.extra.in_trash ? "مسح " : "رجّع ", b(name))] : []), ...("icon" in (op.extra || {}) ? [el("div", {}, "غيّر أيقونة ", b(name))] : []),
        ...Object.entries(op.properties || {}).map(([n, v]) => el("div", {}, b(name), " · ", b(n), ": ", el("span", { class: "np-was", dir: "auto", text: this.val(op.base[n]) }), " ← ", b(this.val(v))))];
      case "comment": return [el("div", {}, "تعليق على ", b(name), ": ", b(op.text))];
      case "uncomment": return [el("div", {}, "مسح تعليق من ", b(name))];
    }
    return [el("div", {}, "تعديل في الكلام اللي جوه ", b(name))];
  },
  panel(anchor) {
    const box = el("div", { class: "net-panel", dir: "rtl" });
    const act = (t, cls, run) => el("button", { class: cls, text: t, onclick: async (e) => { e.currentTarget.disabled = true; try { await run(); } catch (x) { toast(x.message, true); } this.redraw?.(); } });
    this.redraw = () => {
      if (!box.isConnected && box.dataset.on) { this.redraw = null; return; } box.dataset.on = "1";
      const off = this.state === "down", wait = Outbox.mine(), stuck = Outbox.list.filter((o) => o.stuck);
      box.replaceChildren(...[
        el("div", { class: "np-h", text: off ? (this.why === "server" ? "السيرفر مش بيرد دلوقتي" : "مفيش نت دلوقتي") : this.state === "sending" ? "النت رجع وبيبعت التعديلات…" : "النت شغال" }),
        off ? el("div", { class: "np-t", text: "كمّل شغلك عادي على النسخة اللي على جهازك" + (Mirror.at ? " (آخر تحديث ليها " + this.clock(Mirror.at) + ")" : "") + ". أي تعديل هيتبعت لوحده لما يرجع، والحسابات زي الأرصدة هتتظبط ساعتها." }) : null,
        off ? act("جرّب دلوقتي", "np-b", () => this.look()) : null,
        ...Outbox.clashes.map((c) => el("div", { class: "np-i bad" },
          el("div", {}, el("b", { dir: "auto", text: c.title || "صفحة" }), c.trash ? " اتمسحت وانت من غير نت، وانت كنت معدّل فيها." : c.gone ? " · خانة " + c.name + " اتشالت من الجدول، فتعديلك ماتحطش." : " · خانة " + c.name + ": حد تاني عدّلها وانت من غير نت."),
          c.trash || c.gone ? null : el("div", { class: "np-two" }, el("div", {}, el("small", { text: "إنت كتبت" }), el("b", { dir: "auto", text: this.val(c.mine) })), el("div", {}, el("small", { text: "المكتوب دلوقتي" }), el("b", { dir: "auto", text: this.val(c.theirs) }))),
          el("div", { class: "np-acts" }, c.gone ? null : act(c.trash ? "رجّعها بتعديلي" : "خلي بتاعي", "np-b", () => Outbox.settle(c, true)), act(c.gone ? "تمام" : c.trash ? "سيبها ممسوحة" : "سيب المكتوب", "np-l", () => Outbox.settle(c, false))))),
        ...stuck.map((o) => el("div", { class: "np-i bad" }, ...this.lines(o), el("div", { class: "np-t", text: "ماتبعتش: " + this.said(o.stuck) }), el("div", { class: "np-acts" }, act("جرّب تاني", "np-b", async () => { delete o.stuck; await Outbox.save(o); this.kick(); }), act("شيله", "np-l", () => Outbox.drop(o).then(() => this.fresh()))))),
        wait.length ? el("div", { class: "np-s", text: "مستنية تتبعت (" + wait.length + ")" }) : null,
        ...wait.slice(0, 60).map((o) => el("div", { class: "np-i np-row" }, el("div", { class: "np-what" }, ...this.lines(o)), off ? act("الغيه", "np-l", async () => { await Outbox.cancel(o); this.fresh(); App.view?.load?.(); }) : null)),
      ].filter(Boolean));
    };
    this.redraw(); Pop.open(anchor, box, { width: Math.min(400, innerWidth - 16), onClose: () => { this.redraw = null; } });
  },
};
