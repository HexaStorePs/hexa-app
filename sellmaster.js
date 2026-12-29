/* HEXA Workspace: «🛒 سجّله للبيع» on a master page. PS ALL GAMES takes its password, region and security from the child, so
   selling a game bought on the master itself needs a child with the master's own email: this makes it (once) and adds the account. */
"use strict";

const SellMaster = {
  db(name) { return (API.ws?.databases || []).find((d) => d.title.trim().toLowerCase() === name); },
  isMasters(dbId) { return /^masters \(ps\)$/i.test((API.dbInfo(dbId)?.title || "").trim()); },
  isChilds(dbId) { return /^(all )?childs$/i.test((API.dbInfo(dbId)?.title || "").trim()); },
  same(a, b) { return String(a || "").trim().toLowerCase() === String(b || "").trim().toLowerCase(); },
  titleOf(p) { return plainText(Object.values(p?.properties || {}).find((x) => x.type === "title")?.title).trim(); },
  // a master's childs (what is in the trash is left out): the real ones, and apart from them the master itself, which is there only to be sold
  kids(master) {
    const me = this.titleOf(master), real = [], self = [];
    for (const r of master.properties?.childs?.relation || []) {
      const t = API.titles.get(r.id); if (t?.archived) continue;
      (me && this.same(t?.title, me) ? self : real).push(r.id);
    }
    return { real, self };
  },
  // is this row of All Childs the master itself?
  isSelf(child) { const me = this.titleOf(child); return !!me && (child.properties?.Master?.relation || []).some((r) => this.same(API.titles.get(r.id)?.title, me)); },
  selfLine(id, open) { return el("div", { class: "sm-self", dir: "rtl", title: "متسجل هنا عشان يتباع بس", "data-href": "p=" + hexId(id), onclick: (e) => { e.stopPropagation(); open(id); } }, "👨‍💼 الماستر نفسه · مش محسوب تشيلد"); },
  // what was bought on each master itself: its accounts in PS ALL GAMES that carry the master's own email. master id -> [{ acc, title, icon }]
  bought: new Map(),
  async savedBought() { if (!this.bought.size) { const old = await Saved.get("masters.bought"); if (old && !this.bought.size) this.bought = new Map(old); } }, // shows at once, the fresh one follows
  async loadBought() {
    const accDb = this.db("ps all games"); if (!accDb) return false;
    const accs = await API.queryAll(accDb.id, { filter: { property: "Master", relation: { is_not_empty: true } } }); // what is in the trash doesn't come back
    await API.resolveTitles(accs.flatMap((a) => [...relIds(a.properties.Master), ...relIds(a.properties.Game)]));
    const map = new Map(), t = (id) => API.titles.get(id) || {};
    for (const a of accs) for (const m of relIds(a.properties.Master)) {
      const email = this.titleOf(a); if (!email || !this.same(t(m).title, email)) continue; // bought on one of its childs, not on it
      const g = relIds(a.properties.Game)[0];
      map.set(m, [...(map.get(m) || []), { acc: a.id, title: g ? (t(g).title || "").trim() : "", icon: (g && t(g).icon) || null }]);
    }
    const changed = JSON.stringify([...map]) !== JSON.stringify([...this.bought]);
    this.bought = map; Saved.set("masters.bought", [...map]);
    return changed;
  },
  // the line under the master's name in the Masters table
  boughtLine(master, open) {
    const list = this.bought.get(master.id); if (!list?.length) return null;
    const name = (x) => x.title || "من غير لعبة";
    return el("div", { class: "sm-bought", title: "مشتري على الماستر نفسه: " + list.map(name).join("، ") },
      el("span", { class: "sm-bt", dir: "rtl", text: "مشتري عليه" + (list.length > 1 ? " (" + list.length + ")" : "") }),
      ...list.map((x) => el("span", { class: "sm-bg", "data-href": "p=" + hexId(x.acc), onclick: (e) => { e.stopPropagation(); open(x.acc); } }, x.icon ? iconEl(x.icon) : null, el("span", { dir: "auto", text: name(x) }))));
  },
  boughtText(master) { const list = this.bought.get(master.id); return list?.length ? "مشتري عليه " + list.map((x) => x.title).join(" ") : ""; }, // for the table's search
  duration(name) { const m = /(\d+)\s*month/i.exec(name); return !/^\s*plus\b/i.test(name) || !m ? null : m[1] === "1" ? "1 Month" : ["3", "6", "9", "12"].includes(m[1]) ? m[1] + " Months" : null; },

  // the child that is the master itself: linked to it, or left without any master
  async twin(master, email, childsDb) {
    const list = await API.queryAll(childsDb.id, { filter: { property: "ACC", title: { equals: email } } });
    const mine = list.filter((c) => (c.properties.Master?.relation || []).some((r) => hexId(r.id) === hexId(master.id)));
    if (mine.length) return mine.sort((a, b) => (b.properties["PS ALL GAMES"]?.relation?.length || 0) - (a.properties["PS ALL GAMES"]?.relation?.length || 0))[0];
    const free = list.find((c) => !(c.properties.Master?.relation || []).length);
    if (!free && list.length) throw new Error("في تشيلد بنفس الإيميل مربوط بماستر تاني. راجعه الأول.");
    return free || null;
  },

  async save(master, { game, amount, platform }) {
    const accDb = this.db("ps all games"), childsDb = this.db("all childs") || this.db("childs");
    if (!accDb || !childsDb) throw new Error("مش لاقي جدول PS ALL GAMES أو All Childs");
    const P = master.properties, email = this.titleOf(master), pass = plainText(P.Password?.rich_text).trim();
    if (!email) throw new Error("الماستر ده ملوش إيميل");
    const icon = { type: "emoji", emoji: "🎮" };
    let child = await this.twin(master, email, childsDb); const made = !child;
    const old = child ? plainText(child.properties["Custom Password"]?.rich_text).trim() : "";
    const props = { Master: { relation: [{ id: master.id }] } };
    if (pass && !old) props["Custom Password"] = { rich_text: richText(pass) };
    if (made) {
      props.ACC = { title: richText(email) };
      const oid = plainText(P["online id"]?.rich_text); if (oid) props["online id"] = { rich_text: richText(oid) };
      if (P.pkey?.select) props.pkey = { select: { name: P.pkey.select.name } }; // not «Registered by»: that would put it in the partner's page as one more child
      child = await API.create(childsDb.id, props, { icon });
    } else if (props["Custom Password"] || !(child.properties.Master?.relation || []).length) child = await API.update(child.id, { properties: props });
    const dur = this.duration(game.title);
    const acc = await API.create(accDb.id, {
      acco: { title: richText(email) }, ACC: { relation: [{ id: child.id }] }, Master: { relation: [{ id: master.id }] }, Game: { relation: [{ id: game.id }] },
      Platform: { multi_select: [{ name: platform }] }, "Deducted Funds": { number: amount },
      ...(dur ? { Duration: { select: { name: dur } }, DPLUS: { date: { start: new Date().toISOString() } } } : {}),
    }, { icon });
    return { made, child, acc, passDiffers: !!(old && pass && old !== pass) };
  },

  open(view) {
    const master = view.page, funds = master.properties.FUNDS?.formula?.number, prices = this.db("prices (ps)");
    let game = null, platform = "CROSSGEN", seq = 0, busy = false;
    const back = el("div", { class: "fx-back" }), close = () => { if (busy) return; back.remove(); box.remove(); document.removeEventListener("keydown", keys, true); };
    const keys = (e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); } };
    const list = el("div", { class: "sm-list" }), warn = el("div", { class: "sm-warn" });
    const q = el("input", { id: "sm-q", placeholder: "دوّر على اللعبة أو البلص", dir: "auto", autocomplete: "off", oninput: () => { game = null; check(); clearTimeout(q.t); q.t = setTimeout(find, 200); } });
    const amt = el("input", { id: "sm-a", type: "number", min: "0", step: "any", inputmode: "decimal", placeholder: "مثلًا 500", oninput: () => check() });
    const save = el("button", { class: "sm-pri", text: "سجّل" });
    const check = () => {
      const v = amt.value === "" ? NaN : Number(amt.value);
      save.disabled = busy || !game || !(v >= 0);
      warn.textContent = Number.isFinite(funds) && v > funds ? "المبلغ أكبر من الرصيد الفاضل على الماستر (" + fmtNum(funds) + ")" : "";
    };
    const find = async () => {
      const my = ++seq; let res = [];
      try { res = await API.find(q.value.trim(), prices?.id); } catch (e) { toast(e.message, true); }
      if (my !== seq) return;
      list.replaceChildren(...(res.length ? res.slice(0, 40).map((r) => el("button", { type: "button", class: "sm-g", onclick: (e) => { game = { id: r.id, title: r.title }; list.querySelectorAll(".on").forEach((x) => x.classList.remove("on")); e.currentTarget.classList.add("on"); check(); } }, r.icon ? el("span", { class: "pg-ico" }, iconEl(r.icon)) : null, el("span", { dir: "auto", text: r.title }))) : [el("div", { class: "muted", style: { padding: "10px" }, text: "مفيش حاجة بالاسم ده" })]));
    };
    const plats = el("div", { class: "sm-plats" }, ...[["CROSSGEN", "PS4 و PS5"], ["PS5 ONLY", "PS5 بس"], ["PS4 ONLY", "PS4 بس"]].map(([k, t]) => el("button", { type: "button", class: "sm-p" + (k === platform ? " on" : ""), text: t, onclick: (e) => { platform = k; plats.querySelectorAll(".on").forEach((x) => x.classList.remove("on")); e.currentTarget.classList.add("on"); } })));
    save.addEventListener("click", async () => {
      if (save.disabled) return;
      busy = true; check(); save.textContent = "بيسجّل…";
      try {
        const r = await this.save(master, { game, amount: Number(amt.value), platform });
        busy = false; close();
        toast("اتسجل للبيع ✓ ومش محسوب تشيلد");
        if (r.passDiffers) toast("خد بالك: باسورد التشيلد القديم غير باسورد الماستر", true);
        App.refreshCounts?.(); if (App.peek === view) await view.reload();
        view.onChange?.(view.page); // the table behind: the new balance, and the mark
        this.loadBought().then((c) => { if (c && App.view?.isMasters) App.view.drawBody(); }).catch(() => {});
      } catch (e) { busy = false; save.textContent = "سجّل"; check(); toast(e.message, true); }
    });
    const box = el("div", { class: "fx-box sm-box", dir: "rtl", role: "dialog", "aria-label": "سجّل الماستر للبيع" },
      el("div", { class: "sm-in" }, el("h3", { text: "🛒 سجّل الماستر للبيع" }), el("div", { class: "muted sm-mail" }, el("bdi", { text: this.titleOf(master) }), Number.isFinite(funds) ? " · الرصيد الفاضل " + fmtNum(funds) : null),
        el("div", { class: "sm-info", text: "هيتسجل للبيع بس، ومش هيتحسب من الـ 4 تشيلد." }),
        el("label", { for: "sm-q", text: "اشتريت عليه إيه؟" }), q, list,
        el("label", { text: "بيشتغل على إيه؟" }), plats,
        el("label", { for: "sm-a", text: "اتخصم كام من رصيد الماستر؟" }), amt, warn,
        el("div", { class: "sm-acts" }, save, el("button", { class: "sm-sec", text: "إلغاء", onclick: close }))));
    back.addEventListener("click", close); document.addEventListener("keydown", keys, true);
    document.body.append(back, box); check(); find(); q.focus();
  },
};
