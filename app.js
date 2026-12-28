/* HEXA Workspace: the app shell (login, sidebar, navigation, quick find) */
"use strict";

const App = {
  view: null, peek: null, current: null,
  root: document.getElementById("app"),

  async start() {
    Pop.closeAll(); this.peek?.close?.(); this.view = this.current = null; // signed out and in again: nothing of the old screen is left
    if (!API.token) return this.loginScreen();
    await Net.begin();
    // open at once with what this device saw last time, then bring everything fresh in the background (all three together)
    const [ws, vs] = await Promise.all([Saved.get("ws"), Saved.get("views")]);
    People.load().then(() => this.view?.drawBody?.()); const fresh = Promise.all([API.workspace(true), Views.load(true), API.call("GET", "/hexa/me").then((u) => { API.user = u; localStorage.setItem(USER_KEY, JSON.stringify(u)); })]);
    if (ws && vs && API.user) {
      API.ws = ws; Views.data = vs; this.applyNotionLook(); this.shell(); this.route();
      fresh.then(() => { this.applyNotionLook(); this.drawSide(); }).catch(() => {});
      return;
    }
    try { await fresh; this.applyNotionLook(); } catch (e) { if (!API.token) return; return this.root.replaceChildren(el("div", { class: "login" }, el("p", { text: e.message }))); }
    this.shell();
    this.route();
  },

  /* ---------------------------------------------------------- login */
  loginScreen(first) {
    const name = el("input", { placeholder: "الاسم", autocomplete: "username", dir: "auto" });
    const code = el("input", { placeholder: "كود التفعيل" });
    const pw = el("input", { type: "password", placeholder: first ? "باسورد جديد (8 على الأقل)" : "الباسورد", autocomplete: first ? "new-password" : "current-password" });
    const err = el("div", { class: "err" });
    const go = el("button", { class: "go", text: first ? "فعّل وادخل" : "ادخل" });
    const submit = async () => {
      err.textContent = ""; go.disabled = true;
      try { if (first) await API.activate(name.value.trim(), code.value.trim(), pw.value); else await API.login(name.value.trim(), pw.value); this.start(); }
      catch (e) { err.textContent = e.message; } finally { go.disabled = false; }
    };
    go.onclick = submit;
    for (const i of [name, code, pw]) i.addEventListener("keydown", (e) => { if (e.key === "Enter") submit(); });
    this.root.replaceChildren(el("div", { class: "login" },
      el("img", { class: "ws-logo img", src: "icons/logo.png", alt: "", style: { width: "64px", height: "64px", margin: "0 auto 14px", display: "block" } }),
      el("h1", { text: "Hexa System" }), el("p", { text: "ادخل باسمك وباسوردك" }),
      el("div", { class: "tabs" }, el("button", { class: first ? "" : "on", text: "دخول", onclick: () => this.loginScreen(false) }), el("button", { class: first ? "on" : "", text: "أول مرة", onclick: () => this.loginScreen(true) })),
      name, first ? code : null, pw, go, err));
    name.focus();
  },

  /** database titles, icons and parent pages as Notion shows them */
  applyNotionLook() {
    for (const d of API.ws.databases) {
      const nv = Views.of(d.id); if (!nv) continue;
      d.title = nv.title || d.title; d.icon = notionIcon(nv.icon) || d.icon; d.parent = nv.parent || null;
    }
  },
  /* ---------------------------------------------------------- shell */
  shell() {
    const phone = matchMedia("(max-width: 760px)").matches; // on a phone the sidebar is a drawer, closed at start
    this.side = el("div", { class: "sidebar" + (phone || localStorage.getItem("hexa.ws.side") === "0" ? " closed" : "") });
    this.sideShade = el("div", { class: "side-shade", onclick: () => this.toggleSide(true) });
    this.main = el("div", { class: "main" });
    this.tabBar = el("div", { class: "tabbar" });
    this.root.replaceChildren(this.side, this.sideShade, el("div", { class: "main-col" }, this.tabBar, this.main));
    Tabs.init();
    this.drawSide();
  },
  drawSide() {
    const ws = API.ws, u = API.user || {};
    const list = el("div", { class: "side-scroll" });
    const favs = Favs.all();
    if (favs.length) { // Notion's "Favorites" section, above the workspace
      list.append(el("div", { class: "side-head", text: "Favorites" }));
      for (const f of favs) list.append(el("div", { class: "side-item" + (this.peek && hexId(this.peek.id) === hexId(f.id) ? " active" : ""), title: f.title, "data-href": (f.db ? "db=" : "p=") + hexId(f.id), style: { paddingLeft: "8px" },
        onclick: () => (f.db ? this.go("db", f.id) : this.openPage(f.id, { full: true })) },
        el("span", { class: "side-arrow" }), el("span", { class: "ico" }, iconEl(f.icon, f.db ? "🗂️" : "📄")), el("span", { class: "lbl", dir: "auto", text: f.title || "Untitled" }),
        el("span", { class: "fav-x", title: "شيل من المفضلة", text: "✕", onclick: (e) => { e.stopPropagation(); Favs.toggle(f); this.drawSide(); } })));
    }
    list.append(el("div", { class: "side-head", text: "Workspace" }));
    // the order you dragged things into (saved in this browser), like Notion's sidebar
    const order = JSON.parse(localStorage.getItem("hexa.ws.order") || "[]");
    const rank = (n) => { const i = order.indexOf(hexId(n.id)); return i < 0 ? 1e6 : i; };
    const dbs = [...ws.databases];
    // one tree like Notion's sidebar: workspace pages and databases, children under their parent page
    const pages = (ws.pages || []);
    const kidsOf = new Map(); const add = (pid, node) => { if (!kidsOf.has(pid)) kidsOf.set(pid, []); kidsOf.get(pid).push(node); };
    const pageIds = new Set(pages.map((p) => hexId(p.id)));
    for (const p of pages) add(p.parent_id && pageIds.has(hexId(p.parent_id)) ? hexId(p.parent_id) : "", { kind: "page", ...p });
    for (const d of dbs) add(d.parent && pageIds.has(hexId(d.parent.id)) ? hexId(d.parent.id) : d.parent ? "p:" + d.parent.id : "", { kind: "db", ...d });
    // a parent page we can't read yet still groups its databases
    for (const d of dbs) if (d.parent && !pageIds.has(hexId(d.parent.id)) && !kidsOf.has("seen:" + d.parent.id)) { kidsOf.set("seen:" + d.parent.id, []); add("", { kind: "page", id: d.parent.id, title: d.parent.title, icon: null, virtual: true }); }
    for (const arr of kidsOf.values()) arr.sort((a, b) => rank(a) - rank(b));
    let drag = null; // { key, parent }
    const clearMarks = () => list.querySelectorAll(".drop-above, .drop-below").forEach((x) => x.classList.remove("drop-above", "drop-below"));
    const node = (n, depth, parent = "") => {
      const key = n.kind === "page" ? (n.virtual ? "p:" + n.id : hexId(n.id)) : null;
      const kids = key ? kidsOf.get(key) || [] : [];
      const active = n.kind === "db" ? this.current && hexId(this.current) === hexId(n.id) : this.peek && hexId(this.peek.id) === hexId(n.id);
      const openK = "hexa.ws.open." + n.id; let open = localStorage.getItem(openK) === "1";
      const box = el("div");
      const kidBox = el("div", { class: "side-kids", style: { display: open ? "" : "none" } });
      const arrow = kids.length ? el("span", { class: "side-arrow" + (open ? " open" : ""), text: "▶", onclick: (e) => { e.stopPropagation(); open = !open; localStorage.setItem(openK, open ? "1" : "0"); kidBox.style.display = open ? "" : "none"; arrow.classList.toggle("open", open); } }) : el("span", { class: "side-arrow none" });
      const row = el("div", { class: "side-item" + (active ? " active" : ""), title: n.title, "data-href": n.virtual ? null : n.kind === "db" ? "db=" + hexId(n.id) : "p=" + hexId(n.id), style: { paddingLeft: 8 + depth * 14 + "px" },
        onclick: () => (n.kind === "db" ? this.go("db", n.id) : n.virtual ? arrow.click() : this.openPage(n.id, { full: true })) },
        arrow, el("span", { class: "ico" }, iconEl(n.icon, n.kind === "db" ? "🗂️" : "📄")), el("span", { class: "lbl", dir: "auto", text: n.title || "Untitled" }), n.kind === "db" ? el("span", { class: "cnt", text: n.count }) : null);
      // drag up or down among the items at the same level
      const me = hexId(n.id);
      row.draggable = true;
      row.addEventListener("dragstart", (e) => { drag = { key: me, parent }; e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", n.title || ""); row.classList.add("dragging"); });
      row.addEventListener("dragend", () => { drag = null; row.classList.remove("dragging"); clearMarks(); });
      row.addEventListener("dragover", (e) => {
        if (!drag || drag.parent !== parent || drag.key === me) return;
        e.preventDefault(); const r = row.getBoundingClientRect(), up = e.clientY < r.top + r.height / 2;
        clearMarks(); row.classList.add(up ? "drop-above" : "drop-below");
      });
      row.addEventListener("drop", (e) => {
        if (!drag || drag.parent !== parent || drag.key === me) return;
        e.preventDefault(); const below = row.classList.contains("drop-below"); clearMarks();
        const sib = (kidsOf.get(parent) || []).map((x) => hexId(x.id)).filter((k) => k !== drag.key);
        sib.splice(sib.indexOf(me) + (below ? 1 : 0), 0, drag.key);
        const next = [...order.filter((k) => !sib.includes(k)), ...sib];
        localStorage.setItem("hexa.ws.order", JSON.stringify(next));
        drag = null; this.drawSide();
      });
      box.append(row);
      if (kids.length) { for (const k of kids) kidBox.append(node(k, depth + 1, key)); box.append(kidBox); }
      return box;
    };
    for (const n of kidsOf.get("") || []) list.append(node(n, 0, ""));
    this.side.replaceChildren(
      el("div", { class: "ws-switch", onclick: (e) => this.accountMenu(e.currentTarget) },
        el("img", { class: "ws-logo img", src: "icons/logo.png", alt: "" }), el("div", { class: "ws-name", text: "Hexa System — " + (u.nick || u.name || "") }), el("span", { class: "muted", text: "⌄" })),
      el("div", { class: "side-item", onclick: () => this.quickFind() }, el("span", { class: "ico", text: "⌕" }), el("span", { class: "lbl", text: "Search" }), el("span", { class: "cnt", text: "Ctrl+K" })),
      el("div", { class: "side-item", onclick: () => this.go("home") }, el("span", { class: "ico", text: "⌂" }), el("span", { class: "lbl", text: "Home" })),
      list,
      el("div", { class: "side-foot" },
        el("div", { class: "side-item" + (location.hash === "#log" ? " active" : ""), "data-href": "log", onclick: () => { location.hash = "log"; } }, el("span", { class: "ico", text: "🕘" }), el("span", { class: "lbl", text: "سجل التعديلات" })),
        el("div", { class: "side-item", "data-href": "trash", onclick: () => this.go("trash") }, el("span", { class: "ico", text: "🗑" }), el("span", { class: "lbl", text: "Trash" }))));
  },
  async refreshCounts() { try { await API.workspace(true); this.applyNotionLook(); this.drawSide(); } catch {} },
  accountMenu(anchor) {
    const u = API.user || {};
    Pop.menu(anchor, [
      { label: `${u.name || ""} · ${({ admin: "ماسك السيستم", partner: "شريك", employee: "موظف" })[u.role] || ""}` },
      ...(window.HexaUpdate?.version ? [{ label: "نسخة البرنامج " + window.HexaUpdate.version }] : []),
      { icon: "⟳", text: "حمّل تاني", run: () => this.start() },
      { icon: "⇤", text: "اقفل/افتح الشريط الجانبي", run: () => this.toggleSide() },
      { icon: Theme.get() === "dark" ? "☀" : "☾", text: Theme.get() === "dark" ? "الوضع الفاتح" : "الوضع الغامق (Dark mode)", run: () => this.flipTheme() },
      ...(u.role === "admin" ? [{ icon: "➕", text: "دعوة شخص جديد", sub: [["partner", "شريك"], ["employee", "موظف"], ["admin", "ماسك السيستم"]].map(([r, l]) => ({ icon: "", text: l, run: () => this.invite(r, l) })) }] : []),
      "-",
      { icon: "⎋", text: "اخرج", danger: true, run: () => { if (Outbox.mine().length && !confirm("عندك " + Net.edits(Outbox.mine().length) + " لسه ما اتبعتتش. لو خرجت هتفضل محفوظة على الجهاز ده، وهتتبعت لما تدخل تاني بنفس الاسم. تخرج؟")) return; API.logout(); } },
    ], { width: 260 });
  },
  async invite(role, label) {
    try {
      const r = await API.call("POST", "/hexa/invite", { role });
      const box = el("div", { style: { padding: "14px 16px", width: "320px" } },
        el("div", { style: { fontWeight: 600, marginBottom: "6px" }, text: `كود تفعيل لـ ${label}` }),
        el("div", { style: { fontSize: "26px", fontFamily: "ui-monospace, Consolas, monospace", letterSpacing: "3px", margin: "8px 0", userSelect: "all" }, text: r.code }),
        el("div", { class: "muted", style: { fontSize: "13px", lineHeight: 1.6 }, text: "ابعته للشخص ده. يفتح أي برنامج من برامج HEXA ويختار «أول مرة»، ويكتب اسمه والكود وباسورد جديد. الكود بيشتغل مرة واحدة بس." }),
        el("div", { style: { display: "flex", gap: "8px", marginTop: "12px" } },
          el("button", { class: "btn-blue", text: "انسخ الكود", onclick: () => { navigator.clipboard.writeText(r.code); toast("اتنسخ"); } }),
          el("button", { class: "btn-plain", text: "تمام", onclick: () => Pop.close() })));
      Pop.open({ left: innerWidth / 2 - 160, top: 120, right: innerWidth / 2 + 160, bottom: 120, width: 320 }, box, { width: 320 });
    } catch (e) { toast(e.message, true); }
  },
  flipTheme() { Theme.toggle(); document.querySelectorAll(".theme-btn").forEach((b) => (b.textContent = Theme.get() === "dark" ? "☀" : "☾")); },
  toggleSide(close) {
    const phone = matchMedia("(max-width: 760px)").matches;
    this.side.classList.toggle("closed", close === true ? true : undefined);
    document.body.classList.toggle("side-open", phone && !this.side.classList.contains("closed"));
    if (!phone) localStorage.setItem("hexa.ws.side", this.side.classList.contains("closed") ? "0" : "1");
  },
  topbar(crumbs) {
    const bar = el("div", { class: "topbar" },
      el("button", { class: "icon-btn", text: "☰", title: "الشريط الجانبي", onclick: () => this.toggleSide() }),
      ...crumbs.flatMap((c, i) => [i ? el("span", { class: "crumb-sep", text: "/" }) : null, el("div", { class: "crumb", onclick: c.go || null }, c.icon ? iconEl(c.icon) : null, el("span", { dir: "auto", text: c.text }))]),
      el("div", { class: "spacer" }),
      Net.chip(),
      el("span", { class: "ver-chip", title: "نسخة البرنامج" }),
      el("button", { class: "upd-btn", onclick: () => window.HexaUpdate?.go() }),
      this.current ? el("button", { class: "top-btn", text: "🕘", title: "سجل التعديلات بتاع الجدول ده", onclick: () => LogPanel.open({ table: API.dbInfo(this.current)?.title || "" }) }) : null,
      el("button", { class: "top-btn theme-btn", text: Theme.get() === "dark" ? "☀" : "☾", title: "الوضع الغامق / الفاتح", onclick: () => this.flipTheme() }),
      el("button", { class: "top-btn", text: "⟳", title: "حمّل تاني", onclick: () => this.view?.load?.() }));
    paintUpdate(bar);
    return bar;
  },

  /* ---------------------------------------------------------- navigation */
  go(kind, id) {
    location.hash = kind === "db" ? "db=" + hexId(id) : kind === "trash" ? "trash" : "";
    if (kind === "home") this.route();
  },
  route() {
    if (matchMedia("(max-width: 760px)").matches && this.side && !this.side.classList.contains("closed")) this.toggleSide(true); // phone: picking a page closes the drawer
    const h = location.hash.slice(1), params = new URLSearchParams(h);
    const db = params.get("db"), p = params.get("p");
    if (h === "trash") this.showTrash();
    else if (h === "log") this.showLog();
    else if (db) this.showDb(db);
    else if (params.get("lv")) this.showLinked(params.get("lv"), params.get("in"), params.get("t") || "");
    else if (!this.view || !p) this.showHome();
    if (p && (!this.peek || hexId(this.peek.id) !== p)) this.openPage(p);
    if (!p && this.peek) this.peek.close();
    Tabs.here();
  },
  async showDb(id) {
    const info = API.dbInfo(id); if (!info) return this.showHome();
    if (this.view instanceof TableView && hexId(this.view.dbId) === hexId(info.id)) return;
    this.current = info.id; this.drawSide();
    const scroller = el("div", { class: "scroller" });
    this.main.replaceChildren(this.topbar([{ icon: info.icon, text: info.title }]), scroller);
    this.view = new TableView(info.id, scroller, this);
    document.title = info.title + " · Hexa System";
    try { await this.view.mount(); } catch (e) { scroller.replaceChildren(el("div", { class: "loading", text: e.message })); }
  },
  /* a linked database view opened as its own page (Notion: page / Masters) */
  async showLinked(bid, from, t) {
    if (this.view?.linkedId === bid) return;
    this.current = null; this.drawSide();
    await Views.load();
    const lk = Views.data?._linked?.[bid], dbId = lk ? lk.db : API.dbInfo(bid) ? bid : null;
    const icon = linkIcon(t, bid), pt = from ? (API.ws?.pages || []).find((x) => hexId(x.id) === from) || API.titles.get(from) || [...API.titles.entries()].find(([k]) => hexId(k) === from)?.[1] : null;
    if (from && !pt) API.resolveTitles([from]).then(() => { const x = API.titles.get(from) || [...API.titles.entries()].find(([k]) => hexId(k) === from)?.[1], c = this.main.querySelector(".topbar .crumb"); if (x && c && this.view?.linkedId === bid) c.replaceChildren(...(x.icon ? [iconEl(x.icon)] : []), el("span", { dir: "auto", text: x.title || "Untitled" })); }).catch(() => {});
    const crumbs = [...(from ? [{ icon: pt?.icon, text: pt?.title || "…", go: () => this.openPage(from, { full: true }) }] : []), { icon, text: t }];
    const host = el("div", { class: "lv-body" }), scroller = el("div", { class: "scroller" }, el("div", { class: "db-head lv-head" }, el("div", { class: "db-icon" }, iconEl(icon, "🗂️")), el("div", { class: "db-title", dir: "auto", text: t })), host);
    this.main.replaceChildren(this.topbar(crumbs), scroller);
    document.title = t + " · Hexa System";
    if (!dbId) { this.view = { linkedId: bid }; host.append(el("div", { class: "loading", text: "الجدول ده مش موجود" })); return; }
    this.view = new TableView(dbId, host, this, { view: lk?.view, inline: true });
    this.view.linkedId = bid;
    try { await this.view.mount(); } catch (e) { host.replaceChildren(el("div", { class: "loading", text: e.message })); }
  },
  async showHome() {
    this.current = null; this.view = null; this.drawSide();
    document.title = "Hexa System";
    const ws = API.ws, u = API.user || {};
    const grid = el("div", { class: "home-grid", style: { display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(200px, 1fr))", gap: "12px", marginTop: "20px" } });
    for (const d of ws.databases) grid.append(el("div", { class: "side-item", "data-href": "db=" + hexId(d.id), style: { height: "auto", padding: "14px", border: "1px solid var(--line)", borderRadius: "8px", margin: 0, display: "block" }, onclick: () => this.go("db", d.id) },
      el("div", { class: "home-ic" }, iconEl(d.icon, "🗂️")), el("div", { dir: "auto", style: { fontWeight: 600, color: "var(--text)", marginTop: "6px" }, text: d.title }), el("div", { class: "muted", style: { fontSize: "12px" }, text: d.count + " صفحة" })));
    const recent = el("div", { style: { marginTop: "30px" } }, el("div", { class: "menu-label", style: { padding: "0 0 6px" }, text: "آخر حاجات اتعدلت" }));
    this.main.replaceChildren(this.topbar([{ text: "Home" }]), el("div", { class: "scroller" }, el("div", { class: "db-head", style: { paddingBottom: "80px" } },
      el("div", { class: "db-title", style: { marginTop: "48px" }, text: `أهلاً ${u.nick || u.name || ""} 👋` }), grid, recent)));
    try {
      const res = await API.find("", null);
      for (const r of res) { const info = API.dbInfo(r.db); API.titles.set(r.id, { ...(API.titles.get(r.id) || {}), title: r.title, db: r.db });
        recent.append(el("div", { class: "menu-item", style: { margin: 0 }, onclick: () => this.openPage(r.id) }, el("span", { class: "mi" }, iconEl(info?.icon, "📄")), el("span", { dir: "auto", style: { flex: 1 }, text: r.title || "Untitled" }), el("span", { class: "muted", style: { fontSize: "12px" }, text: (info?.title || "") + " · " + fmtDate(r.last_edited_time) }))); }
    } catch {}
  },
  /* the whole log: everything anyone did, kept forever; search by account, person, or any word */
  async showLog() {
    this.current = null; this.view = null; this.drawSide();
    document.title = "سجل التعديلات · Hexa System";
    const search = el("input", { class: "search-in log-q", placeholder: "دوّر: إيميل أكونت، اسم شخص، أي كلمة…", dir: "auto" });
    const who = el("select", { class: "fsel log-who" }, el("option", { value: "", text: "كل الناس" }));
    const list = el("div", { class: "hist log-list" }), more = el("button", { class: "btn-plain log-more", text: "هات أقدم", style: { display: "none" } });
    let before = "", seq = 0, names = null;
    const load = async (reset) => {
      const my = ++seq; if (reset) { before = ""; list.replaceChildren(el("div", { class: "loading", text: "بيحمّل…" })); }
      let j; try { j = await API.call("GET", `/hexa/log?limit=100&q=${encodeURIComponent(search.value.trim())}&name=${encodeURIComponent(who.value)}&before=${encodeURIComponent(before)}`); } catch (e) { if (my === seq) list.replaceChildren(el("div", { class: "loading", text: e.message })); return; }
      if (my !== seq) return;
      if (!names) { names = j.names || []; for (const n of names) who.append(el("option", { value: n, text: n })); }
      const rows = j.rows || []; await LogView.resolve(rows); if (my !== seq) return;
      if (reset) list.replaceChildren();
      if (reset && !rows.length) list.append(el("div", { class: "menu-label", text: "مفيش حاجة بالكلام ده." }));
      let day = list.lastElementChild?.dataset?.day || "";
      for (const r of LogView.group(rows)) {
        const d = new Date(r.at).toLocaleDateString("en-GB", { timeZone: "Africa/Cairo", weekday: "long", day: "2-digit", month: "2-digit", year: "numeric" });
        if (d !== day) { day = d; list.append(el("div", { class: "log-day", "data-day": d, text: d })); }
        const it = LogView.item(r, { page: true }); it.dataset.day = d; list.append(it);
      }
      if (rows.length) before = rows[rows.length - 1].at;
      more.style.display = j.more ? "" : "none";
    };
    let t = 0; search.addEventListener("input", () => { clearTimeout(t); t = setTimeout(() => load(true), 300); });
    who.addEventListener("change", () => load(true)); more.onclick = () => load(false);
    const box = el("div", { class: "db-head log-page" },
      el("div", { class: "db-title", style: { marginTop: "48px" }, text: "🕘 سجل التعديلات" }),
      el("div", { class: "muted", style: { margin: "4px 0 14px" }, text: "كل حاجة اتعملت في السيستم متسجلة هنا للأبد، ومحدش يقدر يمسحها." }),
      el("div", { class: "log-bar" }, search, who), list, more);
    this.main.replaceChildren(this.topbar([{ text: "سجل التعديلات" }]), el("div", { class: "scroller" }, box));
    load(true); search.focus();
  },
  async showTrash() {
    this.current = null; this.view = null; this.drawSide();
    const q = el("input", { class: "search-in", placeholder: "Search pages in Trash", dir: "auto", style: { flex: 1 } });
    const dbSel = el("select", { class: "search-in", style: { width: "200px" } }, el("option", { value: "", text: "All databases" }), ...API.ws.databases.map((d) => el("option", { value: hexId(d.id), text: d.title })));
    const box = el("div", { class: "db-head" }, el("div", { class: "db-title", style: { marginTop: "48px" }, text: "🗑 Trash" }),
      el("div", { class: "muted", text: "افتح أي صفحة ممسوحة وشوف اللي جواها، ورجّعها أو امسحها نهائي." }),
      el("div", { style: { display: "flex", gap: "8px", marginTop: "16px" } }, q, dbSel));
    const list = el("div", { style: { marginTop: "10px" } }, el("div", { class: "loading", style: { padding: 0 }, text: "بيحمّل…" }));
    box.append(list);
    this.main.replaceChildren(this.topbar([{ text: "Trash" }]), el("div", { class: "scroller" }, box));
    let all = [];
    const draw = () => {
      const t = q.value.trim().toLowerCase(), d = dbSel.value;
      const rows = all.filter((x) => (!t || (x.title || "").toLowerCase().includes(t)) && (!d || hexId(x.db) === d));
      list.replaceChildren();
      if (!rows.length) list.append(el("div", { class: "muted", style: { padding: "10px 2px" }, text: all.length ? "مفيش نتايج" : "الـ Trash فاضي" }));
      for (const x of rows) {
        const info = API.dbInfo(x.db);
        const row = el("div", { class: "menu-item trash-row", style: { margin: 0 }, onclick: () => this.openPage(x.id) },
          el("span", { class: "mi" }, iconEl(x.icon || null, "📄")),
          el("div", { style: { flex: 1, minWidth: 0 } }, el("div", { dir: "auto", text: x.title || "Untitled" }), el("div", { class: "muted", style: { fontSize: "12px" }, text: (info?.title || "") + " · " + fmtDate(x.last_edited_time, true) })),
          el("button", { class: "icon-btn", title: "Restore", text: "↺", onclick: async (e) => { e.stopPropagation(); try { await API.update(x.id, { in_trash: false }); all = all.filter((y) => y.id !== x.id); draw(); toast("رجعت"); this.refreshCounts(); } catch (err) { toast(err.message, true); } } }),
          el("button", { class: "icon-btn", title: "Delete from Trash", text: "🗑", onclick: async (e) => { e.stopPropagation(); if (await this.deleteForever(x)) { all = all.filter((y) => y.id !== x.id); draw(); } } }));
        list.append(row);
      }
    };
    q.addEventListener("input", draw); dbSel.addEventListener("change", draw);
    try { const r = await API.call("POST", "/hexa/trash", {}); all = r.results; draw(); }
    catch (e) { list.replaceChildren(el("div", { class: "muted", text: e.message })); }
  },
  async deleteForever(x) {
    if (!confirm(`تمسح «${x.title || "Untitled"}» نهائي؟ مش هتقدر ترجعها تاني.`)) return false;
    try { await API.call("POST", "/hexa/trash/delete", { id: x.id }); toast("اتمسحت نهائي"); return true; } catch (e) { toast(e.message, true); return false; }
  },
  async openPage(id, o = {}) {
    if (this.peek) { const old = this.peek; this.peek = null; old.close(); }
    const full = o.full || localStorage.getItem("hexa.ws.full") === "1";
    const pv = new PageView(id, this, { full, onChange: (p) => { if (this.view instanceof TableView) this.view.replaceRow(p); } });
    this.peek = pv;
    await pv.open();
    Tabs.draw(); // the tab shows the page's name once it's known
  },
  setPageHash(id) { const params = new URLSearchParams(location.hash.slice(1)); params.set("p", hexId(id)); history.replaceState(null, "", "#" + params.toString()); },
  pageClosed(pv) {
    if (this.peek === pv) { this.peek = null; const params = new URLSearchParams(location.hash.slice(1)); params.delete("p"); history.replaceState(null, "", "#" + params.toString()); }
    localStorage.setItem("hexa.ws.full", pv.full ? "1" : "0");
  },

  /* ---------------------------------------------------------- quick find (Ctrl+K) */
  quickFind() {
    const input = el("input", { class: "search-in", placeholder: "دوّر في كل HEXA…", dir: "auto", style: { height: "40px", fontSize: "16px" } });
    const list = el("div", { style: { maxHeight: "60vh", overflow: "auto" } });
    let seq = 0, t = 0, hl = 0, items = [];
    // like Notion: results under the name of the table they live in, the table you are in first
    const here = hexId(new URLSearchParams(location.hash.slice(1)).get("db") || "");
    const draw = (all) => {
      // one result per account: a name that is in several tables shows once, as the account itself
      // (Masters, then All Childs, then the table you are in); the other rows with the same name are left out
      const MAIN = ["masters (ps)", "all childs"];
      const rank = (r) => { const t = (API.dbInfo(r.db)?.title || "").toLowerCase(); const i = MAIN.indexOf(t); return i >= 0 ? i : hexId(API.dbInfo(r.db)?.id || r.db || "") === here ? 2 : 3; };
      const best = new Map();
      for (const r of all) { const k = (r.title || "").trim().toLowerCase() || r.id; const b = best.get(k); if (!b || rank(r) < rank(b)) best.set(k, r); }
      const res = all.filter((r) => best.get((r.title || "").trim().toLowerCase() || r.id) === r);
      const groups = new Map();
      for (const r of res) { const k = hexId(API.dbInfo(r.db)?.id || r.db || ""); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); }
      const keys = [...groups.keys()].sort((a, b) => (b === here) - (a === here));
      items = keys.flatMap((k) => groups.get(k)); hl = 0; list.replaceChildren();
      if (!res.length) list.append(el("div", { class: "menu-label", text: "مفيش نتايج" }));
      let i = 0;
      for (const k of keys) {
        const info = API.dbInfo(k), rows = groups.get(k);
        list.append(el("div", { class: "qf-head" }, iconEl(info?.icon, "🗂️"), el("span", { dir: "auto", text: (info?.title || "صفحات") + (k === here ? " · هنا" : "") }), el("span", { class: "qf-n", text: String(rows.length) })));
        for (const r of rows) {
          const idx = i++;
          list.append(el("div", { class: "menu-item qf-item" + (idx === hl ? " hl" : ""), "data-href": (r.db ? "db=" + hexId(r.db) + "&" : "") + "p=" + hexId(r.id), onclick: () => { Pop.close(); this.openPage(r.id); } },
            el("span", { class: "mi" }, iconEl(r.icon || info?.icon, "📄")),
            el("div", { class: "qf-txt" }, el("div", { dir: "auto", class: "qf-t", text: r.title || "Untitled" }), el("div", { class: "qf-p", dir: "auto", text: info?.title || "" }))));
        }
      }
    };
    const search = async () => { const my = ++seq, res = await API.find(input.value.trim()); if (my === seq) draw(res); };
    input.addEventListener("input", () => { clearTimeout(t); t = setTimeout(search, 160); });
    input.addEventListener("keydown", (e) => {
      const rows = list.querySelectorAll(".menu-item");
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); rows[hl]?.classList.remove("hl"); hl = Math.max(0, Math.min(rows.length - 1, hl + (e.key === "ArrowDown" ? 1 : -1))); rows[hl]?.classList.add("hl"); rows[hl]?.scrollIntoView({ block: "nearest" }); }
      if (e.key === "Enter" && items[hl]) { Pop.close(); this.openPage(items[hl].id); }
    });
    search();
    Pop.open({ left: innerWidth / 2 - 310, top: 90, bottom: 90, width: 620, right: innerWidth / 2 + 310 }, el("div", {}, input, list), { width: 620 });
  },
};

addEventListener("hashchange", () => App.route());
// if anything pushes the whole frame sideways (an editor opening at the edge, focus...), put it back at once
addEventListener("scroll", () => { if (scrollX) scrollTo(0, scrollY); }, { passive: true });
document.addEventListener("scroll", (e) => { const x = e.target; if (x && (x.id === "app" || x.classList?.contains("main")) && x.scrollLeft) x.scrollLeft = 0; }, { capture: true, passive: true });
document.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && (e.key === "k" || e.key === "K" || e.key === "p" || e.key === "P")) { e.preventDefault(); if (API.token) App.quickFind(); }
  if ((e.ctrlKey || e.metaKey) && e.key === "\\") { e.preventDefault(); App.toggleSide(); }
});
App.start();


/* ---------------------------------------------------------- tabs, like Notion's desktop app
   each tab remembers where it is (the address after #); wheel click or Ctrl+click opens a new one */
const Tabs = {
  list: [], i: 0,
  key() { return "hexa.ws.tabs." + (API.user?.name || ""); },
  init() {
    try { const s = JSON.parse(localStorage.getItem(this.key()) || "null"); if (s?.list?.length) { this.list = s.list; this.i = Math.min(s.i || 0, s.list.length - 1); } } catch {}
    if (!this.list.length) this.list = [{ hash: location.hash.slice(1) }];
    else this.list[this.i].hash = location.hash.slice(1) || this.list[this.i].hash;
    if (location.hash.slice(1) !== this.list[this.i].hash) history.replaceState(null, "", "#" + this.list[this.i].hash);
    this.draw();
  },
  save() { localStorage.setItem(this.key(), JSON.stringify({ list: this.list.map((t) => ({ hash: t.hash })), i: this.i })); },
  here() { if (!this.list.length) return; this.list[this.i].hash = location.hash.slice(1); this.save(); this.draw(); },
  label(hash) {
    const q = new URLSearchParams(hash), p = q.get("p"), db = q.get("db");
    if (p) { const t = API.titles.get(p) || [...API.titles.entries()].find(([k]) => hexId(k) === p)?.[1]; if (t) return { text: t.title || "Untitled", icon: t.icon }; }
    if (hash === "trash") return { text: "Trash", icon: { type: "emoji", emoji: "🗑" } };
    if (hash === "log") return { text: "سجل التعديلات", icon: { type: "emoji", emoji: "🕘" } };
    if (db) { const d = API.dbInfo(db); if (d) return { text: d.title, icon: d.icon }; }
    if (q.get("lv")) return { text: q.get("t") || "…", icon: linkIcon(q.get("t"), q.get("lv")) };
    return p ? { text: "…" } : { text: "Home", icon: { type: "emoji", emoji: "🏠" } };
  },
  draw() {
    const bar = App.tabBar; if (!bar) return;
    bar.replaceChildren(...this.list.map((t, j) => {
      const l = this.label(t.hash);
      const tab = el("div", { class: "tab" + (j === this.i ? " on" : ""), title: l.text, onclick: () => this.go(j),
        onauxclick: (e) => { if (e.button === 1) { e.preventDefault(); this.close(j); } } },
        el("span", { class: "tab-ic" }, iconEl(l.icon, "📄")), el("span", { class: "tab-t", dir: "auto", text: l.text }),
        el("span", { class: "tab-x", title: "اقفل التاب", text: "✕", onclick: (e) => { e.stopPropagation(); this.close(j); } }));
      tab.addEventListener("mousedown", (e) => { if (e.button === 1) e.preventDefault(); });
      return tab;
    }), el("button", { class: "tab-add", title: "تاب جديد (Ctrl+T)", text: "+", onclick: () => this.open("") }));
    bar.querySelector(".tab.on")?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  },
  go(j) {
    if (j === this.i && location.hash.slice(1) === this.list[j].hash) return;
    this.i = j; this.save();
    const h = this.list[j].hash;
    if (location.hash.slice(1) === h) App.route(); else location.hash = h; // hashchange -> route
    this.draw();
  },
  open(hash) { this.list.splice(this.i + 1, 0, { hash }); this.go(this.i + 1); if (!hash) App.route(); },
  close(j) {
    this.list.splice(j, 1);
    if (!this.list.length) this.list = [{ hash: "" }];
    if (j < this.i) this.i--;
    this.i = Math.max(0, Math.min(this.i, this.list.length - 1));
    const h = this.list[this.i].hash; this.save();
    if (location.hash.slice(1) === h) { App.route(); this.draw(); } else location.hash = h;
  },
};
// wheel click / Ctrl+click on anything that opens a page or a table -> new tab (the page stays where it is)
const newTabTarget = (e) => e.target.closest?.("[data-href]")?.getAttribute("data-href");
document.addEventListener("mousedown", (e) => { if (e.button === 1 && newTabTarget(e)) e.preventDefault(); }, true); // no auto-scroll circle
document.addEventListener("auxclick", (e) => { if (e.button !== 1) return; const h = newTabTarget(e); if (!h || e.target.closest(".tab")) return; e.preventDefault(); e.stopPropagation(); Pop.close?.(); Tabs.open(h); }, true);
document.addEventListener("click", (e) => { if (!(e.ctrlKey || e.metaKey)) return; const h = newTabTarget(e); if (!h) return; e.preventDefault(); e.stopPropagation(); Pop.close?.(); Tabs.open(h); }, true);
document.addEventListener("keydown", (e) => {
  if (!(e.ctrlKey || e.metaKey) || !App.tabBar) return;
  const k = e.key.toLowerCase();
  if (k === "t") { e.preventDefault(); Tabs.open(""); }
  else if (k === "w" && Tabs.list.length > 1) { e.preventDefault(); Tabs.close(Tabs.i); }
  else if (e.key === "Tab") { e.preventDefault(); Tabs.go((Tabs.i + (e.shiftKey ? -1 : 1) + Tabs.list.length) % Tabs.list.length); }
});


/* a side panel with the log of one table (all its pages) or one page, with search, like Notion's "Updates" */
const LogPanel = {
  open(o) {
    this.close();
    const label = o.page ? "سجل الصفحة دي" : "سجل تعديلات " + (o.table || "");
    const search = el("input", { class: "search-in log-q", placeholder: "دوّر: إيميل أكونت، اسم شخص، أي كلمة…", dir: "auto" });
    const list = el("div", { class: "hist log-list" }), more = el("button", { class: "btn-plain log-more", text: "هات أقدم", style: { display: "none" } });
    let before = "", seq = 0;
    const load = async (reset) => {
      const my = ++seq; if (reset) { before = ""; list.replaceChildren(el("div", { class: "loading", text: "بيحمّل…" })); }
      const qs = o.page ? `page=${hexId(o.page)}&limit=300` : `table=${encodeURIComponent(o.table || "")}&limit=100&q=${encodeURIComponent(search.value.trim())}&before=${encodeURIComponent(before)}`;
      let j; try { j = await API.call("GET", "/hexa/log?" + qs); } catch (e) { if (my === seq) list.replaceChildren(el("div", { class: "loading", text: e.message })); return; }
      if (my !== seq) return;
      let rows = j.rows || [];
      if (o.page && search.value.trim()) { const w = search.value.trim().toLowerCase(); await LogView.resolve(rows); rows = rows.filter((r) => LogView.item(r).innerText.toLowerCase().includes(w)); }
      await LogView.resolve(rows); if (my !== seq) return;
      if (reset) list.replaceChildren();
      if (reset && !rows.length) list.append(el("div", { class: "menu-label", text: search.value.trim() ? "مفيش حاجة بالكلام ده." : "مفيش تعديلات متسجلة هنا لسه." }));
      let day = list.lastElementChild?.dataset?.day || "";
      for (const r of LogView.group(rows)) {
        const d = new Date(r.at).toLocaleDateString("en-GB", { timeZone: "Africa/Cairo", weekday: "long", day: "2-digit", month: "2-digit", year: "numeric" });
        if (d !== day) { day = d; list.append(el("div", { class: "log-day", "data-day": d, text: d })); }
        const it = LogView.item(r, { page: !o.page }); it.dataset.day = d; list.append(it);
      }
      if (rows.length) before = rows[rows.length - 1].at;
      more.style.display = !o.page && j.more ? "" : "none";
    };
    let t = 0; search.addEventListener("input", () => { clearTimeout(t); t = setTimeout(() => load(true), 300); });
    more.onclick = () => load(false);
    this.back = el("div", { class: "peek-back", onclick: () => this.close() });
    this.box = el("div", { class: "log-panel" },
      el("div", { class: "log-panel-top" }, el("b", { text: "🕘 " + label }), el("div", { style: { flex: 1 } }), el("button", { class: "icon-btn", title: "اقفل", text: "✕", onclick: () => this.close() })),
      el("div", { class: "log-panel-body" }, search, list, more));
    this.keys = (e) => { if (e.key === "Escape") this.close(); };
    document.addEventListener("keydown", this.keys);
    document.body.append(this.back, this.box);
    load(true); search.focus();
  },
  close() { this.box?.remove(); this.back?.remove(); this.box = this.back = null; if (this.keys) document.removeEventListener("keydown", this.keys); },
};


/* the two fixed buttons in the top bar: «نسخة 1.6» and «⬆ حدّث (1.7)» / «✓ مفيش تحديث» */
function paintUpdate(root = document) {
  const U = window.HexaUpdate || {};
  root.querySelectorAll(".ver-chip").forEach((c) => { c.textContent = U.version ? "نسخة " + U.version : ""; c.style.display = U.version ? "" : "none"; });
  root.querySelectorAll(".upd-btn").forEach((b) => {
    const has = !!(U.desk || U.site);
    b.classList.toggle("has", has || !!U.updating);
    b.disabled = !has || !!U.updating;
    const pc = U.updating && U.progress >= 0 ? Math.min(100, Math.max(1, U.progress)) : -1;
    b.classList.toggle("prog", pc >= 0);
    if (pc >= 0) { // the download bar: fills from 1% to 100%
      b.replaceChildren(el("span", { class: "upd-fill", style: { width: pc + "%" } }),
        el("span", { class: "upd-txt", text: pc >= 100 ? "✓ نزل · بيتسطب وهيفتح لوحده" : "بينزّل التحديث " + pc + "%" + (U.total ? " · " + Math.round(U.got) + " من " + Math.round(U.total) + " ميجا" : "") }));
    } else b.textContent = U.updating ? "⏳ بيتحدّث…" : U.desk ? "⬆ حدّث (" + U.desk + ")" : U.site ? "⬆ حدّث" : "✓ مفيش تحديث";
    b.title = U.updating ? "البرنامج هيقفل ويفتح لوحده" : has ? "اضغط عشان تاخد آخر نسخة" : "إنت على آخر نسخة";
  });
}
window.addEventListener("hexa-update", () => paintUpdate());
