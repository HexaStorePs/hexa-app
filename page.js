/* HEXA Workspace: a page opened from a database (side peek or full page): icon, title, properties, content blocks */
"use strict";

const BLOCK_TYPES = [
  ["paragraph", "Text", "Aa"], ["heading_1", "Heading 1", "H1"], ["heading_2", "Heading 2", "H2"], ["heading_3", "Heading 3", "H3"],
  ["bulleted_list_item", "Bulleted list", "•"], ["numbered_list_item", "Numbered list", "1."], ["to_do", "To-do list", "☑"],
  ["quote", "Quote", "❝"], ["callout", "Callout", "💡"], ["code", "Code", "</>"], ["divider", "Divider", "—"],
];
const TEXT_TYPES = new Set(BLOCK_TYPES.map((b) => b[0]).filter((t) => t !== "divider"));

class PageView {
  constructor(id, nav, opts = {}) { this.id = id; this.nav = nav; this.full = !!opts.full; this.onChange = opts.onChange; }

  async open() {
    this.back = el("div", { class: "peek-back", onclick: () => this.close() });
    this.box = el("div", { class: "peek" + (this.full ? " full" : "") });
    this.body = el("div", { class: "peek-body" }, el("div", { class: "loading", text: "بيحمّل…" }));
    const top = el("div", { class: "peek-top" },
      el("button", { class: "icon-btn", title: "اقفل", text: "»", onclick: () => this.close() }),
      el("button", { class: "icon-btn", title: this.full ? "اعرض جنب الجدول" : "افتح صفحة كاملة", text: this.full ? "⇥" : "⤢", onclick: () => this.toggleFull() }),
      el("div", { style: { flex: 1 } }),
      this.saved = el("span", { class: "muted", style: { fontSize: "12px", marginRight: "8px" } }),
      Net.chip(),
      el("button", { class: "icon-btn", title: "سجل التعديلات بتاع الصفحة دي", text: "🕘", onclick: () => LogPanel.open({ page: this.id }) }),
      el("button", { class: "icon-btn", text: "•••", onclick: (e) => this.menu(e.currentTarget) }));
    this.box.append(top, this.body);
    if (!this.full) document.body.append(this.back);
    document.body.append(this.box);
    this.keys = (e) => { if (e.key === "Escape" && !e.defaultPrevented && !Pop.stack.length && !document.activeElement?.isContentEditable) this.close(); };
    document.addEventListener("keydown", this.keys);
    try {
      this.page = await API.page(this.id);
      const dbId = this.page.parent?.database_id;
      this.db = dbId ? await API.schema(dbId) : null;
      this.dbId = dbId;
      if (Invoice.isOrders(dbId)) top.insertBefore(el("button", { class: "top-btn", text: "🧾 فاتورة", title: "فاتورة للزبون", onclick: () => Invoice.open(this.page) }), top.lastChild);
      if (SellMaster.isMasters(dbId)) top.insertBefore(el("button", { class: "top-btn sm-open", text: "🛒 سجّله للبيع", title: "اشتريت على الماستر نفسه وعايز تبيعه", onclick: () => SellMaster.open(this) }), top.lastChild);
      this.nav.setPageHash(this.id);
      this.draw();
      this.loadBlocks();
    } catch (e) { this.body.replaceChildren(el("div", { class: "loading", text: e.message })); }
  }
  close() {
    document.removeEventListener("keydown", this.keys);
    const box = this.box, back = this.back;
    if (box && !box.classList.contains("out")) { box.classList.add("out"); if (back) back.style.opacity = "0"; setTimeout(() => { box.remove(); back?.remove(); }, 190); }
    else { box?.remove(); back?.remove(); }
    this.nav.pageClosed(this);
  }
  toggleFull() { this.full = !this.full; this.box.classList.toggle("full", this.full); if (this.full) this.back.remove(); else document.body.append(this.back); }
  menu(anchor) {
    Pop.menu(anchor, [
      { icon: "⧉", text: "انسخ اللينك", run: () => { navigator.clipboard.writeText(location.href.split("#")[0] + "#p=" + hexId(this.id)); toast("اتنسخ"); } },
      { icon: "⟳", text: "حمّل تاني", run: () => this.reload() },
      { icon: "🕘", text: "سجل التعديلات", run: () => LogPanel.open({ page: this.id }) },
      this.locked ? { icon: "🔓", text: "افتح قفل الصفحة", run: () => this.setLock(false) } : { icon: "🔒", text: "اقفل الصفحة", run: () => this.setLock(true) },
      ...(this.dbId ? [{ icon: "⧉", text: "اعمل نسخة من الصفحة", run: async () => { try { const p = await API.create(this.dbId, copyProps(this.page), this.page.icon ? { icon: this.page.icon } : {}); App.view?.rows?.push(p); App.view?.drawBody?.(); toast("اتعملت نسخة"); this.nav.openPage(p.id, this.dbId); } catch (e) { toast(e.message, true); } } }] : []),
      Favs.has(this.id) ? { icon: "☆", text: "شيل من المفضلة", run: () => { Favs.toggle({ id: this.id }); App.drawSide(); toast("اتشالت من المفضلة"); } }
        : { icon: "⭐", text: "ضيف للمفضلة", run: () => { Favs.toggle({ id: this.id, title: API.titles.get(this.page.id)?.title || "", icon: this.page.icon }); App.drawSide(); toast("اتضافت للمفضلة"); } },
      ...(Invoice.isOrders(this.dbId) ? [{ icon: "🧾", text: "فاتورة للزبون (PDF)", run: () => Invoice.open(this.page) }] : []),
      "-",
      { icon: "🗑", text: "امسح الصفحة", danger: true, run: async () => { try { const p = await API.update(this.id, { in_trash: true }); this.onChange && this.onChange(p); toast("اتنقلت للزبالة"); App.refreshCounts(); this.close(); } catch (e) { toast(e.message, true); } } },
    ]);
  }
  async reloadSchema() { API.schemas.delete(hexId(this.dbId)); this.db = await API.schema(this.dbId); this.page = await API.page(this.id); this.drawProps(); }
  async reload() { this.page = await API.page(this.id); this.draw(); this.loadBlocks(); }
  flash(t) { this.saved.textContent = t; clearTimeout(this.ft); this.ft = setTimeout(() => (this.saved.textContent = ""), 1500); }

  async setProp(name, val) {
    try {
      this.flash("بيحفظ…");
      this.page = await API.update(this.id, { properties: { [name]: val } });
      await API.resolveTitles(relIds(this.page.properties[name]));
      this.onChange && this.onChange(this.page);
      this.drawProps(); this.flash("اتحفظ");
    } catch (e) { toast(e.message, true); this.flash(""); }
  }

  draw() {
    const p = this.page, props = this.db?.properties || {};
    const titleName = Object.keys(props).find((n) => props[n].type === "title") || Object.keys(p.properties || {}).find((n) => p.properties[n]?.type === "title") || "title";
    const page = el("div", { class: "page" + (p.in_trash ? " in-trash" : "") });
    if (p.in_trash) this.body.parentElement?.querySelector(".trash-banner")?.remove();
    if (p.in_trash) this.box.insertBefore(el("div", { class: "trash-banner" }, el("span", { text: "الصفحة دي في الـ Trash." }),
      el("button", { text: "Restore page", onclick: async () => { try { this.page = await API.update(this.id, { in_trash: false }); this.onChange && this.onChange(this.page); App.refreshCounts(); toast("رجعت"); this.box.querySelector(".trash-banner")?.remove(); this.draw(); this.loadBlocks(); } catch (e) { toast(e.message, true); } } }),
      el("button", { text: "Delete from Trash", onclick: async () => { if (await App.deleteForever({ id: this.id, title: plainText(p.properties[titleName]?.title) })) { this.close(); if (location.hash === "#trash" || location.hash.startsWith("#trash")) App.showTrash(); } } })), this.body);
    if (p.icon) page.append(el("div", { class: "page-icon", onclick: (e) => this.pickIcon(e.currentTarget) }, iconEl(p.icon)));
    else page.append(el("div", { class: "page-add-icon" }, el("button", { class: "top-btn", text: "☺ Add icon", onclick: (e) => this.pickIcon(e.currentTarget) })));
    const title = el("div", { class: "page-title", contenteditable: "true", dir: "auto", "data-ph": "Untitled", spellcheck: "false" });
    title.textContent = plainText(p.properties[titleName]?.title);
    const saveTitle = () => { const t = title.textContent; if (t !== plainText(this.page.properties[titleName]?.title)) this.setProp(titleName, { title: richText(t) }); };
    title.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); title.blur(); this.focusFirstBlock(); } });
    title.addEventListener("blur", saveTitle);
    page.append(title);
    this.pinEl = el("div", { class: "pinned" });
    this.selfEl = el("div", { class: "sm-note", dir: "rtl", style: { display: "none" }, text: "👨‍💼 ده الماستر نفسه، متسجل هنا عشان يتباع بس. مش تشيلد ومش محسوب من الـ 4." });
    this.boughtEl = el("div", { class: "bought", style: { display: "none" } });
    this.propsEl = el("div", { class: "props" });
    this.commentsEl = el("div", { class: "comments" });
    page.append(this.selfEl, this.pinEl, this.boughtEl, this.propsEl, this.commentsEl, el("div", { class: "page-sep" }));
    this.loadComments();
    this.loadLock(page);
    this.blocksEl = el("div", { class: "blocks" }, el("div", { class: "muted", text: "…" }));
    page.append(this.blocksEl);
    this.body.replaceChildren(page);
    this.drawProps();
    const ids = Object.values(p.properties).flatMap(relIds);
    if (ids.length) API.resolveTitles(ids).then(() => this.drawProps());
  }
  drawProps() {
    const props = this.db?.properties || {}, p = this.page;
    // Notion's page layout of this database: pinned properties, order, "hide if empty"
    const lay = Views.of(this.dbId)?.layout?.main || [];
    const pinned = lay.find((x) => x.type === "title")?.pinnedProperties || [];
    const listed = lay.find((x) => x.type === "properties")?.properties || [];
    const hideEmpty = new Set(listed.filter((x) => x.visibility === "hide_if_empty").map((x) => x.property));
    const names = Object.keys(props);
    const custom = Views.of(this.dbId)?.order;
    let order = [...pinned, ...listed.map((x) => x.property).filter((n) => !pinned.includes(n)), ...names.filter((n) => !pinned.includes(n) && !listed.some((x) => x.property === n))];
    if (custom?.length) order = [...custom.filter((n) => names.includes(n)), ...order.filter((n) => !custom.includes(n))];
    this.order = order;
    const isEmpty = (v) => !v || valueNodes(v, null).length === 0;
    const makeVal = (n, sp) => {
      const v = p.properties[n], ro = READONLY.has(sp.type);
      const kids = n === "childs" && SellMaster.isMasters(this.dbId) ? SellMaster.kids(p) : null; // only what is shown: the editor still gets every link
      const nodes = valueNodes(kids ? { ...v, relation: kids.real.map((id) => ({ id })) } : v, sp, (id) => this.nav.openPage(id));
      const val = el("div", { class: "prop-val" + (ro ? "" : " edit") }, el("div", { class: "cell" + (nodes.length ? "" : " empty") }, ...(nodes.length ? nodes : [ro ? "" : "Empty"])));
      if (kids?.self.length) val.firstChild.append(SellMaster.selfLine(kids.self[0], (id) => this.nav.openPage(id)));
      if (n === "Game Childs" && SellMaster.isMasters(this.dbId)) val.querySelectorAll(".rel").forEach((x) => { if (SellMaster.same(x.querySelector(".t")?.textContent, SellMaster.titleOf(p))) x.append(el("span", { class: "sm-tag", text: "👨‍💼 ماستر" })); });
      const txt = copyText(v);
      if (txt) val.append(el("button", { class: "copy-btn", title: "Copy", text: "⧉", onclick: (e) => { e.stopPropagation(); navigator.clipboard.writeText(txt); toast("اتنسخ"); } }));
      if (sp.type === "rollup" && sp.rollup?.function === "show_original") { val.classList.add("ro-edit"); val.addEventListener("click", (e) => { if (e.target.closest(".rel, a, .copy-btn")) return; editRollup(val, props, this.page, n, async () => { this.page = await API.page(this.id); this.onChange && this.onChange(this.page); this.drawProps(); }, (id) => this.nav.openPage(id)); }); }
      if (!ro) val.addEventListener("click", (e) => { if (e.target.closest(".rel, a, .copy-btn")) return; openEditor(val, this.page, n, sp, (x) => this.setProp(n, x), (id) => this.nav.openPage(id)); });
      return val;
    };
    const nameEl = (n, sp) => el("div", { class: "prop-name", onclick: (e) => propertyMenu(e.currentTarget, { dbId: this.dbId, name: n, sp, after: () => this.reloadSchema() }) }, el("span", { class: "pico", text: PICO[sp.type] || "•" }), el("span", { class: "pname", dir: "auto", text: n }));
    // pinned properties: a row under the title, like Notion
    this.pinEl.replaceChildren();
    const pins = pinned.filter((n) => props[n] && props[n].type !== "title");
    for (const n of pins) this.pinEl.append(el("div", { class: "pin" }, nameEl(n, props[n]), makeVal(n, props[n])));
    this.pinEl.style.display = pins.length ? "" : "none";
    this.selfEl.style.display = SellMaster.isChilds(this.dbId) && SellMaster.isSelf(p) ? "" : "none";
    this.loadBought(p);
    this.propsEl.replaceChildren();
    if (pins.length) this.propsEl.append(el("div", { class: "props-label", text: "Properties" }));
    for (const n of order) {
      const sp = props[n]; if (!sp || sp.type === "title" || pins.includes(n)) continue;
      const v = p.properties[n];
      if (hideEmpty.has(n) && isEmpty(v)) continue;
      const val = makeVal(n, sp);
      const row = el("div", { class: "prop", "data-name": n, draggable: "true" }, nameEl(n, sp), val);
      // drag a property to put it where you want (saved for everyone, like Notion)
      row.addEventListener("dragstart", (e) => { if (e.target.closest(".prop-val")) { e.preventDefault(); return; } e.dataTransfer.setData("text/hexa-prop", n); row.classList.add("dragging"); });
      row.addEventListener("dragend", () => row.classList.remove("dragging"));
      row.addEventListener("dragover", (e) => { if ([...e.dataTransfer.types].includes("text/hexa-prop")) { e.preventDefault(); const r = row.getBoundingClientRect(); row.classList.toggle("drop-above", e.clientY < r.top + r.height / 2); row.classList.toggle("drop-below", e.clientY >= r.top + r.height / 2); } });
      row.addEventListener("dragleave", () => row.classList.remove("drop-above", "drop-below"));
      row.addEventListener("drop", (e) => {
        const from = e.dataTransfer.getData("text/hexa-prop"); if (!from || from === n) return;
        e.preventDefault(); const below = row.classList.contains("drop-below"); row.classList.remove("drop-above", "drop-below");
        const o = this.order.filter((x) => x !== from); o.splice(o.indexOf(n) + (below ? 1 : 0), 0, from);
        const v = Views.of(this.dbId); if (v) v.order = o; else Views.data[hexId(this.dbId)] = { order: o };
        this.drawProps();
        API.call("POST", "/hexa/layout/set", { database: this.dbId, order: o }).catch((err) => toast(err.message, true));
      });
      this.propsEl.append(row);
    }
  }
  pickIcon(anchor) {
    emojiPicker(anchor, async (icon) => {
      try { this.page = await API.update(this.id, { icon }); this.onChange && this.onChange(this.page); this.draw(); this.loadBlocks(); } catch (e) { toast(e.message, true); }
    });
  }

  /* ---------------------------------------------------------- lock page (Notion's): nobody edits it by mistake until it's unlocked */
  async loadLock(page) {
    try { const r = await API.call("GET", "/hexa/lock?page=" + hexId(this.id)); this.locked = r.locked; this.lockBy = r.by; } catch { this.locked = false; }
    this.showLock(page || this.box?.querySelector(".page"));
  }
  showLock(page) {
    if (!page) return;
    page.classList.toggle("locked", !!this.locked);
    page.querySelectorAll(".page-title").forEach((t) => { t.contentEditable = this.locked ? "false" : "true"; });
    page.querySelector(".lock-banner")?.remove();
    if (this.locked) page.prepend(el("div", { class: "lock-banner" }, el("span", { text: "🔒 الصفحة مقفولة" + (this.lockBy ? " (قفلها " + this.lockBy + ")" : "") + " — مفيش تعديل لحد ما تتفتح." }),
      el("button", { class: "top-btn", text: "افتح القفل", onclick: () => this.setLock(false) })));
  }
  async setLock(on) {
    try { const r = await API.call("POST", "/hexa/lock", { page: hexId(this.id), locked: on }); this.locked = r.locked; this.lockBy = r.by; this.showLock(this.box?.querySelector(".page")); toast(on ? "الصفحة اتقفلت" : "القفل اتفتح"); } catch (e) { toast(e.message, true); }
  }

  /* ---------------------------------------------------------- page history: who changed what, when */
  async history(anchor) {
    let rows = [];
    try { rows = (await API.call("GET", "/hexa/log?limit=200&page=" + hexId(this.id))).rows || []; } catch (e) { return toast(e.message, true); }
    await LogView.resolve(rows);
    const list = el("div", { class: "hist" });
    if (!rows.length) list.append(el("div", { class: "menu-label", text: "مفيش تعديلات متسجلة على الصفحة دي لسه (السجل بدأ من يوم ما اشتغل السيستم الجديد)." }));
    for (const r of LogView.group(rows)) list.append(LogView.item(r));
    Pop.open(anchor, el("div", {}, el("div", { class: "menu-label", text: "🕘 سجل التعديلات" }), list), { width: 380 });
  }

  /* ---------------------------------------------------------- comments (under the properties, like Notion) */
  // a child / master: which games it bought (its PS ALL GAMES accounts → their Game), shown under the title
  async loadBought(p) {
    const box = this.boughtEl; if (!box) return;
    let accs = (p.properties?.["PS ALL GAMES"]?.relation || []).map((x) => x.id);
    if (SellMaster.isMasters(this.dbId)) { // a master: only what was bought on the master itself, not on its childs
      const all = (p.properties["Game Childs"]?.relation || []).map((x) => x.id);
      await API.resolveTitles(all).catch(() => {});
      accs = all.filter((id) => SellMaster.same(API.titles.get(id)?.title, SellMaster.titleOf(p)));
    }
    if (!accs.length) { box.style.display = "none"; return; }
    const seq = (this._boughtSeq = (this._boughtSeq || 0) + 1);
    const items = [], gone = new Set(); // gone = in the trash
    for (const id of accs) {
      try { const a = await API.page(id); if (a.in_trash) { gone.add(id); continue; } for (const g of a.properties?.Game?.relation || []) items.push({ game: g.id, acc: id }); } catch {}
    }
    if (seq !== this._boughtSeq) return; accs = accs.filter((id) => !gone.has(id)); if (!accs.length) { box.style.display = "none"; return; }
    await API.resolveTitles([...items.map((x) => x.game), ...accs]).catch(() => {});
    const t = (id) => API.titles.get(id) || {};
    box.replaceChildren(el("div", { class: "bought-h", text: "🎮 مشتري عليه" + (items.length > 1 ? " (" + items.length + ")" : "") }),
      ...(items.length ? items : accs.map((acc) => ({ acc }))).map((x) => el("div", { class: "bought-i" },
        x.game ? el("span", { class: "bought-g", "data-href": "p=" + hexId(x.game), onclick: () => this.nav.openPage(x.game) }, t(x.game).icon ? el("span", { class: "pg-ico" }, iconEl(t(x.game).icon)) : null, el("span", { dir: "auto", text: t(x.game).title || "لعبة" }))
          : el("span", { class: "muted", text: "مفيش لعبة متسجلة على الأكونت ده" }),
        el("span", { class: "bought-a", "data-href": "p=" + hexId(x.acc), onclick: () => this.nav.openPage(x.acc), dir: "auto", text: SellMaster.isMasters(this.dbId) ? "على الماستر نفسه" : "على " + (t(x.acc).title || "الأكونت") }))));
    box.style.display = "";
  }
  async loadComments() {
    const box = this.commentsEl; if (!box) return;
    let list = [];
    try { list = (await API.call("GET", "/hexa/comments?page=" + hexId(this.id))).comments || []; } catch { return; }
    const ago = (t) => new Date(t).toLocaleString("en-GB", { timeZone: "Africa/Cairo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
    const item = (c) => el("div", { class: "cm" },
      c.avatar ? el("img", { class: "cm-av", src: c.avatar }) : el("div", { class: "cm-av", text: (c.nick || c.name || "?").slice(0, 1).toUpperCase() }),
      el("div", { class: "cm-body" },
        el("div", { class: "cm-head" }, el("b", { text: c.nick || c.name }), el("span", { class: "muted", text: ago(c.at) }),
          c.mine ? el("button", { class: "icon-btn cm-del", title: "امسح التعليق", text: "✕", onclick: async () => { try { await API.call("POST", "/hexa/comments", { delete: c.id }); this.loadComments(); } catch (e) { toast(e.message, true); } } }) : null),
        el("div", { class: "cm-text", dir: "auto", text: c.text })));
    const input = el("div", { class: "cm-in", contentEditable: "true", "data-ph": "ضيف تعليق…", dir: "auto" });
    const send = async () => { const text = input.innerText.trim(); if (!text) return; input.textContent = ""; try { await API.call("POST", "/hexa/comments", { page: hexId(this.id), text }); this.loadComments(); } catch (e) { toast(e.message, true); input.textContent = text; } };
    input.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } });
    box.replaceChildren(...list.map(item), el("div", { class: "cm cm-new" }, el("div", { class: "cm-av", text: (API.user?.nick || API.user?.name || "?").slice(0, 1).toUpperCase() }), input,
      el("button", { class: "icon-btn", title: "ابعت", text: "↑", onclick: send })));
  }

  /* ---------------------------------------------------------- content blocks */
  async loadBlocks() {
    const tree = async (id, depth) => {
      const list = await API.blocks(id);
      await Promise.all(list.filter((b) => b.has_children && depth < 8 && b.type !== "child_page" && b.type !== "child_database").map(async (b) => { b.children = await tree(b.id, depth + 1); }));
      return list;
    };
    try { this.blocks = await tree(this.id, 0); } catch (e) { this.blocks = []; toast(e.message, true); }
    // a page that is mostly tables (Mahmoud, Elgabor...): use the whole width, each table across the page (Notion "Full width")
    const ids = []; const scan = (l) => l.forEach((b) => { (b[b.type]?.rich_text || []).forEach((x) => { const m = x.mention; if (m?.page) ids.push(m.page.id); }); scan(b.children || []); });
    scan(this.blocks);
    this.drawBlocks();
  }
  ctx() {
    return { openPage: (id) => this.nav.openPage(id), drawInto: (box, list) => this.drawInto(box, list, null),
      headings: () => { const out = []; const scan = (l) => l.forEach((b) => { if (/^heading_/.test(b.type)) out.push(b); scan(b.children || []); }); scan(this.blocks); return out; } };
  }
  drawInto(box, list, parentId) {
    let num = 0;
    for (const b of list) {
      num = b.type === "numbered_list_item" ? num + 1 : 0;
      b._parent = parentId; b._list = list;
      box.append(this.blockEl(b, num));
    }
  }
  drawBlocks() {
    this.blocksEl.replaceChildren();
    this.drawInto(this.blocksEl, this.blocks, null);
    this.blocksEl.append(el("div", { class: "add-block", text: this.blocks.length ? "" : "اكتب أي حاجة، أو / للأوامر…", style: { minHeight: "60px" }, onclick: () => this.addBlock(this.blocks[this.blocks.length - 1]?.id, "paragraph", "", true) }));
  }
  blockEl(b, num) {
    const row = el("div", { class: "blk " + b.type + (b.type === "to_do" && b.to_do?.checked ? " done" : ""), "data-id": b.id });
    row.append(el("div", { class: "handle" },
      el("button", { title: "زوّد تحت", text: "+", onclick: () => this.addBlock(b.id, "paragraph", "", true) }),
      el("button", { title: "اختيارات", text: "⋮⋮", onclick: (e) => this.blockMenu(e.currentTarget, b) })));
    const d = b[b.type] || {};
    if (d.color && d.color !== "default") Object.assign(row.style, colorStyle(d.color));
    if (b.type === "divider") { row.append(el("hr")); return row; }
    if (VIEW_ONLY.has(b.type)) { row.append(el("div", { class: "bview" }, viewBlock(b, this.ctx()))); return row; }
    const toggle = b.type === "toggle" || (/^heading_/.test(b.type) && d.is_toggleable);
    const kids = b.children?.length || toggle ? el("div", { class: "bkids" }) : null;
    if (kids && b.children) this.drawInto(kids, b.children, b.id);
    if (toggle) {
      const openK = "hexa.ws.tg." + b.id; let open = localStorage.getItem(openK) === "1";
      const arrow = el("span", { class: "tg" + (open ? " open" : ""), text: "▶", onclick: () => { open = !open; localStorage.setItem(openK, open ? "1" : "0"); arrow.classList.toggle("open", open); kids.style.display = open ? "" : "none"; } });
      row.append(arrow);
      kids.style.display = open ? "" : "none";
      if (!b.children?.length) kids.append(el("div", { class: "muted", style: { padding: "3px 2px", fontSize: "14px" }, text: "Empty toggle" }));
    }
    if (b.type === "bulleted_list_item") row.append(el("span", { class: "bullet", text: "•" }));
    if (b.type === "numbered_list_item") row.append(el("span", { class: "numb", text: num + "." }));
    if (b.type === "to_do") row.append(el("span", { class: "cb" + (b.to_do?.checked ? " on" : ""), style: { marginTop: "3px" }, onclick: () => this.saveBlock(b, { checked: !b.to_do?.checked }) }));
    if (b.type === "callout") { row.append(el("span", { class: "cico" }, iconEl(b.callout?.icon, "💡"))); if (!d.color || d.color === "default") row.style.background = "rgb(241,241,239)"; }
    if (b.type === "code" && d.language) row.append(el("span", { class: "clang", text: d.language }));
    const txt = el("div", { class: "txt", contenteditable: "true", dir: "auto", spellcheck: "false", "data-ph": b.type.startsWith("heading") ? BLOCK_TYPES.find((x) => x[0] === b.type)[1] : "اكتب، أو / للأوامر" });
    txt.append(...richNodes(d.rich_text, (id) => this.nav.openPage(id)));
    let timer = 0;
    const cur = () => domToRich(txt);
    txt.addEventListener("input", () => {
      clearTimeout(timer); timer = setTimeout(() => this.saveBlock(b, { rich_text: cur() }), 700);
      if (txt.textContent === "/") this.slashMenu(txt, b);
    });
    txt.addEventListener("blur", () => { clearTimeout(timer); if (JSON.stringify(cur().map((x) => x.plain_text)) !== JSON.stringify((b[b.type]?.rich_text || []).map((x) => x.plain_text ?? x.text?.content))) this.saveBlock(b, { rich_text: cur() }); });
    txt.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey && b.type !== "code") {
        e.preventDefault();
        const cont = ["bulleted_list_item", "numbered_list_item", "to_do"].includes(b.type) && txt.textContent ? b.type : "paragraph";
        if (!txt.textContent && cont === "paragraph" && b.type !== "paragraph") return this.changeType(b, "paragraph");
        this.addBlock(b.id, cont, "", true);
      }
      if (e.key === "Backspace" && !txt.textContent) { e.preventDefault(); if (b.type !== "paragraph") this.changeType(b, "paragraph"); else this.removeBlock(b, true); }
      if (e.key === "ArrowUp" || e.key === "ArrowDown") { const sib = this.sibling(b, e.key === "ArrowUp" ? -1 : 1); if (sib && caretAtEdge(txt, e.key === "ArrowUp")) { e.preventDefault(); focusEnd(sib); } }
    });
    row.append(txt);
    if (!kids) return row;
    const wrap = el("div", { class: "bwrap" }, row, kids);
    return wrap;
  }
  sibling(b, d) { const l = b._list || this.blocks, i = l.findIndex((x) => x.id === b.id), s = l[i + d]; return s ? this.blocksEl.querySelector(`[data-id="${s.id}"] .txt`) : null; }
  findBlock(id) { let f = null; const scan = (l) => l.some((b) => (b.id === id ? (f = b) : scan(b.children || []))); scan(this.blocks); return f; }
  focusFirstBlock() { const t = this.blocksEl.querySelector(".txt"); if (t) focusEnd(t); else this.addBlock(null, "paragraph", "", true); }
  async saveBlock(b, data) {
    const next = { ...(b[b.type] || {}), ...data };
    b[b.type] = next;
    try { this.flash("بيحفظ…"); const r = await API.updateBlock(b.id, { [b.type]: next }); Object.assign(b, r); this.flash("اتحفظ"); if ("checked" in data) this.drawBlocks(); }
    catch (e) { toast(e.message, true); }
  }
  async changeType(b, type) {
    const data = type === "divider" ? {} : { rich_text: b[b.type]?.rich_text || [], ...(type === "to_do" ? { checked: false } : {}), ...(type === "callout" ? { icon: { type: "emoji", emoji: "💡" } } : {}) };
    try { const r = await API.updateBlock(b.id, { [type]: data }); const l = b._list || this.blocks, i = l.findIndex((x) => x.id === b.id); r.children = b.children; l[i] = r; this.drawBlocks(); const t = this.blocksEl.querySelector(`[data-id="${r.id}"] .txt`); if (t) focusEnd(t); }
    catch (e) { toast(e.message, true); }
  }
  async addBlock(afterId, type, text, focus) {
    const data = type === "divider" ? {} : { rich_text: richText(text), ...(type === "to_do" ? { checked: false } : {}) };
    try {
      const ref = afterId ? this.findBlock(afterId) : null, l = ref?._list || this.blocks;
      const r = await API.appendBlocks(ref?._parent || this.id, [{ object: "block", type, [type]: data }], afterId || undefined);
      const nb = r.results[0], i = afterId ? l.findIndex((x) => x.id === afterId) : l.length - 1;
      l.splice(i + 1, 0, nb); this.drawBlocks();
      if (focus) { const t = this.blocksEl.querySelector(`[data-id="${nb.id}"] .txt`); if (t) t.focus(); }
    } catch (e) { toast(e.message, true); }
  }
  async removeBlock(b, focusPrev) {
    const prev = this.sibling(b, -1);
    try { await API.deleteBlock(b.id); const l = b._list || this.blocks, i = l.findIndex((x) => x.id === b.id); if (i >= 0) l.splice(i, 1); this.drawBlocks(); if (focusPrev && prev) { const t = this.blocksEl.querySelector(`[data-id="${prev.closest(".blk").dataset.id}"] .txt`); if (t) focusEnd(t); } }
    catch (e) { toast(e.message, true); }
  }
  blockMenu(anchor, b) {
    Pop.menu(anchor, [
      { label: "حوّله لـ" },
      ...BLOCK_TYPES.map(([t, l, i]) => ({ icon: i, text: l, run: () => this.changeType(b, t) })),
      "-",
      { icon: "🗑", text: "امسح", danger: true, run: () => this.removeBlock(b) },
    ]);
  }
  slashMenu(txt, b) {
    Pop.menu(txt, [{ label: "بلوكات" }, ...BLOCK_TYPES.map(([t, l, i]) => ({ icon: i, text: l, run: () => { txt.textContent = ""; b[b.type] = { ...(b[b.type] || {}), rich_text: [] }; this.changeType(b, t); } }))], { width: 240 });
  }
}

function focusEnd(n) { n.focus(); const r = document.createRange(); r.selectNodeContents(n); r.collapse(false); const s = getSelection(); s.removeAllRanges(); s.addRange(r); }
function caretAtEdge(n, top) {
  const s = getSelection(); if (!s.rangeCount) return true;
  const r = s.getRangeAt(0).getBoundingClientRect(), b = n.getBoundingClientRect();
  if (!r.height) return true;
  return top ? r.top - b.top < 8 : b.bottom - r.bottom < 8;
}

/* the plain text of a value, for the copy button (text, url, email, phone, text formulas, numbers) */
function copyText(v) {
  if (!v) return "";
  switch (v.type) {
    case "rich_text": return plainText(v.rich_text);
    case "url": return v.url || ""; case "email": return v.email || ""; case "phone_number": return v.phone_number || "";
    case "number": return v.number == null ? "" : String(v.number);
    case "rollup": return (v.rollup?.array || []).map((x) => plainText(x?.rich_text || x?.title) || x?.formula?.string || "").filter(Boolean).join(", ");
    case "formula": return v.formula?.type === "string" ? v.formula.string || "" : v.formula?.type === "number" && v.formula.number != null ? String(v.formula.number) : "";
  }
  return "";
}


/* ---------------------------------------------------------- how one line of the log reads (page history + the log page) */
const LogView = {
  UUID: /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i,
  det(r) { if (typeof r.detail === "string") { try { r.detail = JSON.parse(r.detail); } catch { r.detail = {}; } } return r.detail || {}; },
  async resolve(rows) {
    const ids = [];
    for (const r of rows) { const d = this.det(r); if (d.id) ids.push(d.id); for (const c of Object.values(d.changes || {})) for (const v of [c.from, c.to]) String(v || "").split(/,\s*/).forEach((x) => this.UUID.test(x.trim()) && ids.push(x.trim())); }
    if (ids.length) { try { await API.resolveTitles(ids); } catch {} }
  },
  title(id) { return API.titles.get(id)?.title || API.titles.get(String(id).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5"))?.title || ""; },
  nice(v) { const t = String(v ?? "").trim(); if (!t) return "فاضي"; return t.split(/,\s*/).map((x) => this.UUID.test(x) ? (this.title(x) || "صفحة") : x).join("، "); },
  when(t) { return new Date(t).toLocaleString("en-GB", { timeZone: "Africa/Cairo", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }); },
  WHAT: { "إضافة": "عمل صفحة", "تعديل": "عدّل", "حذف": "مسح صفحة", "استرجاع": "رجّع صفحة من الزبالة", "تعليق": "كتب تعليق", "مسح تعليق": "مسح تعليق", "قفل الصفحة": "قفل صفحة", "فتح القفل": "فتح قفل صفحة", "دخول": "دخل السيستم", "خروج": "خرج من السيستم", "مستخدمين": "المستخدمين" },
  // each change as a plain sentence: «ضاف X في خانة Orders» / «شال X من خانة Orders» / «غيّر خانة Price من 900 لـ 950»
  sentence(k, c) {
    const parts = (v) => String(v ?? "").split(/,\s*/).map((x) => x.trim()).filter(Boolean);
    const q = (t) => el("b", { class: "hist-v", dir: "auto", text: t });
    const from = parts(c.from), to = parts(c.to), isList = [...from, ...to].some((x) => this.UUID.test(x));
    const field = el("span", { class: "hist-k", dir: "auto", text: k });
    if (isList) {
      const added = to.filter((x) => !from.includes(x)), gone = from.filter((x) => !to.includes(x)), out = [];
      if (added.length) out.push(el("div", { class: "hist-c" }, el("span", { class: "hist-tag add", text: "＋ ضاف" }), q(this.nice(added.join(","))), " في خانة ", field.cloneNode(true)));
      if (gone.length) out.push(el("div", { class: "hist-c" }, el("span", { class: "hist-tag del", text: "－ شال" }), q(this.nice(gone.join(","))), " من خانة ", field.cloneNode(true)));
      return out;
    }
    if (!from.length) return [el("div", { class: "hist-c" }, el("span", { class: "hist-tag add", text: "＋ كتب" }), q(this.nice(c.to)), " في خانة ", field)];
    if (!to.length) return [el("div", { class: "hist-c" }, el("span", { class: "hist-tag del", text: "－ مسح" }), q(this.nice(c.from)), " من خانة ", field)];
    return [el("div", { class: "hist-c" }, el("span", { class: "hist-tag", text: "✎ غيّر" }), "خانة ", field, " من ", el("s", { dir: "auto", text: this.nice(c.from) }), " لـ ", q(this.nice(c.to)))];
  },
  // one person working on one page for a few minutes = one card («عمل صفحة جديدة … من INSTA PAY:Khorb لـ HEXA، 1500 في تحويلات»)
  group(rows, gapMin = 10) {
    const out = []; let g = null;
    for (const r of rows) { // newest first
      const d = this.det(r), joinable = (r.action === "إضافة" || r.action === "تعديل") && d.id;
      if (g && joinable && g.name === r.name && g.id === d.id && new Date(g.last).getTime() - new Date(r.at).getTime() <= gapMin * 60000) { g.rows.push(r); g.last = r.at; continue; }
      g = joinable ? { name: r.name, id: d.id, last: r.at, rows: [r] } : null;
      out.push(g || { rows: [r] });
    }
    return out.map((x) => {
      if (x.rows.length === 1 && x.rows[0].action !== "إضافة") return x.rows[0];
      const old = [...x.rows].reverse(), first = old[0], newest = x.rows[0], changes = {};
      const made = old.some((r) => r.action === "إضافة");
      for (const r of old) {
        const d = this.det(r);
        if (r.action === "إضافة") for (const [k, v] of Object.entries(d.values || {})) changes[k] = { from: "", to: v };
        for (const [k, c] of Object.entries(d.changes || {})) changes[k] = changes[k] ? { from: changes[k].from, to: c.to } : { from: c.from, to: c.to };
      }
      for (const k of Object.keys(changes)) if (String(changes[k].from ?? "") === String(changes[k].to ?? "")) delete changes[k];
      const fd = this.det(first), title = [...x.rows].map((r) => this.det(r).title).find(Boolean) || "";
      return { at: newest.at, name: newest.name, nick: newest.nick, action: made ? "إضافة" : "تعديل", merged: x.rows.length,
        detail: { id: fd.id, table: fd.table, title, changes, back: !made && !Object.keys(changes).length } };
    });
  },
  // o.page: show which page (and table) it was, clickable
  item(r, o = {}) {
    const d = this.det(r), ch = Object.entries(d.changes || {});
    const pageName = d.title || (d.id ? this.title(d.id) : "") || (d.id ? "صفحة من غير اسم" : "");
    const where = o.page && (pageName || d.table) ? el("div", { class: "hist-where", "data-href": d.id ? "p=" + hexId(d.id) : null, onclick: d.id ? () => App.openPage(d.id) : null },
      pageName ? el("span", { class: "hist-p", dir: "auto", text: "📄 " + pageName }) : null) : null;
    return el("div", { class: "hist-i" },
      el("div", { class: "hist-h" }, el("b", { text: r.nick || r.name }), el("span", { class: "muted", text: r.action === "إضافة" ? "عمل صفحة جديدة" + (d.table ? " في " + d.table : "") : r.action === "تعديل" && d.table && o.page ? "عدّل في " + d.table : (r.action === "حذف" || r.action === "استرجاع") && d.table ? (this.WHAT[r.action] + " من " + d.table) : this.WHAT[r.action] || r.action }), el("span", { class: "muted hist-t", text: this.when(r.at) })),
      where,
      d.back ? el("div", { class: "hist-c muted", text: "غيّر حاجات وبعدين رجّعها زي ما كانت." }) : null,
      ...ch.flatMap(([k, c]) => this.sentence(k, c)),
      d.text ? el("div", { class: "hist-c", dir: "auto", text: "💬 " + d.text + (d.by && d.by !== r.name ? " (بتاع " + d.by + ")" : "") }) : null,
      !ch.length && d.do ? el("div", { class: "hist-c muted", dir: "auto", text: d.do }) : null,
      d.note ? el("div", { class: "hist-c muted", dir: "auto", text: "📝 " + d.note }) : null,
      this.canUndo(r) ? el("div", { class: "hist-undo" }, el("button", { class: "btn-plain", title: "رجّع اللي اتعمل في الكارت ده زي ما كان", text: "↶ رجّع التعديل ده", onclick: (e) => { e.stopPropagation(); this.undo(r, e.currentTarget); } })) : null);
  },
  canUndo(r) {
    const d = this.det(r); if (!d.id || d.back) return false;
    return r.action === "إضافة" || r.action === "حذف" || r.action === "استرجاع" || (r.action === "تعديل" && Object.keys(d.changes || {}).length > 0);
  },
  // the old text value back into the shape the field needs
  valueOf(cur, from, k, to) {
    const t = cur?.type, s = String(from ?? "").trim(), list = (v) => String(v ?? "").split(/,\s*/).map((x) => x.trim()).filter(Boolean);
    const txt = (v) => (v ? [{ type: "text", text: { content: v } }] : []);
    switch (t) {
      case "title": return { title: txt(s) };
      case "rich_text": return { rich_text: txt(s) };
      case "number": return { number: s === "" ? null : Number(s) };
      case "checkbox": return { checkbox: s === "✓" };
      case "select": return { select: s ? { name: s } : null };
      case "status": return s ? { status: { name: s } } : null;
      case "multi_select": return { multi_select: list(s).map((name) => ({ name })) };
      case "date": return { date: s ? { start: s, end: cur.date?.end && cur.date.start === to ? cur.date.end : null } : null };
      case "url": case "email": case "phone_number": return { [t]: s || null };
      case "relation": { // only undo what this card did: put back what was taken out, take out what was put in
        const was = list(from), now = list(to), have = (cur.relation || []).map((x) => x.id);
        const norm = (x) => x.replace(/-/g, "");
        const add = was.filter((x) => !now.includes(x)), del = now.filter((x) => !was.includes(x)).map(norm);
        const out = have.filter((x) => !del.includes(norm(x)));
        for (const x of add) if (!out.some((y) => norm(y) === norm(x))) out.push(x);
        return { relation: out.map((id) => ({ id })) };
      }
    }
    return undefined; // formulas / rollups / people: can't be set by hand
  },
  shown(cur) { // the field's value now, as the log writes it
    if (!cur) return ""; const x = cur[cur.type];
    switch (cur.type) {
      case "title": case "rich_text": return (x || []).map((t) => t.plain_text ?? t.text?.content ?? "").join("");
      case "number": return x == null ? "" : String(x);
      case "checkbox": return x ? "✓" : "";
      case "select": case "status": return x?.name || "";
      case "multi_select": return (x || []).map((o) => o.name).join(", ");
      case "date": return x?.start || "";
      case "url": case "email": case "phone_number": return x || "";
    }
    return null;
  },
  async undo(r, btn) {
    const d = this.det(r);
    btn.disabled = true; const label = btn.textContent; btn.textContent = "بيرجّع…";
    try {
      if (r.action === "إضافة" && !Object.keys(d.changes || {}).length || r.action === "استرجاع") {
        if (!confirm("الصفحة دي هتتنقل للزبالة (وتقدر ترجّعها من Trash). موافق؟")) throw 0;
        await API.update(d.id, { in_trash: true });
      } else if (r.action === "حذف") {
        await API.update(d.id, { in_trash: false });
      } else if (r.action === "إضافة") { // a grouped «عمل صفحة جديدة» card: undoing it = the page goes to the trash
        if (!confirm("الكارت ده هو عمل الصفحة نفسها. ترجيعه = الصفحة تتنقل للزبالة (وتقدر ترجّعها من Trash). موافق؟")) throw 0;
        await API.update(d.id, { in_trash: true });
      } else {
        const pg = await API.page(d.id), props = {}, later = [], skip = [];
        for (const [k, c] of Object.entries(d.changes || {})) {
          const cur = pg.properties?.[k]; if (!cur) { skip.push(k); continue; }
          const v = this.valueOf(cur, c.from, k, c.to); if (v === undefined) { skip.push(k); continue; }
          const now = this.shown(cur); if (now !== null && cur.type !== "relation" && now !== String(c.to ?? "")) later.push(k);
          if (v !== null) props[k] = v;
        }
        if (later.length && !confirm("خلي بالك: الخانات دي اتعدلت تاني بعد الكارت ده: " + later.join("، ") + "\nلو رجّعت، هترجع للقيمة القديمة اللي في الكارت. موافق؟")) throw 0;
        if (!Object.keys(props).length) { toast("مفيش حاجة تترجّع هنا" + (skip.length ? " (" + skip.join("، ") + " بتتحسب لوحدها)" : ""), true); throw 0; }
        await API.update(d.id, { properties: props });
        if (skip.length) toast("رجّعت كل حاجة ما عدا: " + skip.join("، "));
      }
      // the same button now cancels the undo (in case it was pressed by mistake)
      const inv = { name: r.name, at: r.at, action: r.action === "حذف" ? "استرجاع" : r.action === "تعديل" ? "تعديل" : "حذف", undone: !r.undone,
        detail: { id: d.id, table: d.table, title: d.title, changes: Object.fromEntries(Object.entries(d.changes || {}).map(([k, c]) => [k, { from: c.to, to: c.from }])) } };
      if (r.action === "إضافة" || r.action === "استرجاع") inv.detail.changes = {};
      const nb = el("button", { class: "btn-plain" + (inv.undone ? " undone" : ""), title: inv.undone ? "لو رجّعت بالغلط: يرجّع الحاجة زي ما كانت قبل ما تدوس" : "رجّع التعديل تاني",
        text: inv.undone ? "↷ إلغي الترجيع" : "↶ رجّع التعديل ده", onclick: (e) => { e.stopPropagation(); this.undo(inv, nb); } });
      btn.replaceWith(nb);
      if (!document.querySelector(".toast")) toast(inv.undone ? "اترجّع زي ما كان ✓ — لو بالغلط دوس «إلغي الترجيع»" : "اتلغى الترجيع ✓");
      try { App.view?.load?.(); } catch {}
    } catch (e) {
      btn.disabled = false; btn.textContent = label;
      if (e) toast(e.message || String(e), true);
    }
  },
};
