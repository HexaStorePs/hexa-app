/* HEXA Workspace: a customer invoice from a PS ORDERS page — preview, then print or save as PDF */
"use strict";

const Invoice = {
  isOrders(dbId) { return /^ps orders$/i.test((API.dbInfo(dbId)?.title || "").trim()); },

  // everything the invoice shows, read from the order's properties (names as in Notion)
  async data(page) {
    const P = page.properties || {}, txt = (n) => searchText(P[n]).trim();
    const relIdsOf = (v) => !v ? [] : v.type === "relation" ? v.relation.map((r) => r.id) : v.type === "rollup" ? (v.rollup.array || []).flatMap(relIdsOf) : [];
    const games = relIdsOf(P.Game), accounts = relIdsOf(P.Orders), wallets = relIdsOf(P.WALLETS);
    await API.resolveTitles([...games, ...accounts, ...wallets]);
    const name = (ids) => ids.map((id) => API.titles.get(id)?.title || "").filter(Boolean).join("، ");
    const price = P.Price?.number ?? P["Counted Price"]?.formula?.number ?? null;
    const duration = (P.Duration?.rollup?.array || []).map((x) => x.select?.name).filter(Boolean).join("، ");
    const plusEnd = P["Plus End Date"]?.formula?.date?.start || "";
    return {
      no: txt("Reference Code") || hexId(page.id).slice(0, 8).toUpperCase(),
      date: page.created_time,
      customer: txt("Customer Name") || txt("Notes"),
      game: name(games) || "—",
      type: P["TYPE SOLD"]?.select?.name || txt("Active Type") || "",
      duration, plusEnd,
      account: name(accounts),
      wallet: name(wallets).split("،").map((w) => w.split(":")[0].trim()).filter(Boolean).join("، "), // the method only (INSTA PAY), not the inside name of the wallet
      price, returned: /مرتجع|ملغي|return|cancel/i.test(P.Status?.select?.name || "") || !!txt("Ret Tag"),
    };
  },

  html(d, opts) {
    const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
    const money = (n) => n == null ? "—" : Number(n).toLocaleString("en-US") + " جنيه";
    const logo = new URL("icons/logo.png", location.href).href;
    const rows = [
      ["اللعبة / الخدمة", d.game],
      d.type ? ["نوع الأكونت", d.type] : null,
      d.duration ? ["المدة", d.duration] : null,
      d.plusEnd ? ["ينتهي في", fmtDate(d.plusEnd)] : null,
      opts.account && d.account ? ["الأكونت", d.account] : null,
      d.wallet ? ["طريقة الدفع", d.wallet] : null,
    ].filter(Boolean);
    return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>فاتورة ${esc(d.no)}</title><style>
@page { size: A5; margin: 12mm; }
* { box-sizing: border-box; }
body { margin: 0; font-family: "Segoe UI", Tahoma, Arial, sans-serif; color: #1f1f1f; background: #fff; }
.inv { max-width: 560px; margin: 0 auto; padding: 26px 28px; border: 1px solid #e6e6e6; border-radius: 14px; position: relative; overflow: hidden; }
.top { display: flex; align-items: center; gap: 14px; border-bottom: 2px solid #111; padding-bottom: 14px; }
.top img { width: 64px; height: 64px; border-radius: 50%; }
.top h1 { margin: 0; font-size: 24px; letter-spacing: 1px; }
.top small { color: #777; }
.top .no { margin-inline-start: auto; text-align: left; font-size: 13px; color: #555; line-height: 1.7; }
.who { margin: 18px 0 6px; font-size: 14px; color: #666; }
.who b { display: block; font-size: 18px; color: #111; margin-top: 2px; }
table { width: 100%; border-collapse: collapse; margin-top: 14px; font-size: 14px; }
td { padding: 10px 4px; border-bottom: 1px solid #eee; vertical-align: top; }
td:first-child { color: #777; width: 38%; }
td:last-child { font-weight: 600; word-break: break-word; }
.total { margin-top: 18px; display: flex; justify-content: space-between; align-items: center; background: #111; color: #fff; border-radius: 10px; padding: 14px 18px; font-size: 16px; }
.total b { font-size: 22px; }
.foot { margin-top: 18px; text-align: center; color: #888; font-size: 12px; line-height: 1.8; }
.stamp { position: absolute; top: 40%; left: 50%; transform: translate(-50%, -50%) rotate(-18deg); font-size: 64px; font-weight: 800; color: rgba(220, 40, 40, .18); border: 6px solid rgba(220, 40, 40, .18); padding: 4px 22px; border-radius: 12px; pointer-events: none; }
</style></head><body><div class="inv">
${d.returned ? `<div class="stamp">مرتجع</div>` : ""}
<div class="top"><img src="${esc(logo)}" alt=""><div><h1>HEXA STORE</h1><small>فاتورة</small></div>
<div class="no">الرقم المرجعي: <b dir="ltr">${esc(d.no)}</b><br>التاريخ: <b dir="ltr">${esc(new Date(d.date).toLocaleDateString("en-GB", { timeZone: "Africa/Cairo" }))}</b></div></div>
<div class="who">العميل<b>${esc(d.customer || "—")}</b></div>
<table>${rows.map(([k, v]) => `<tr><td>${esc(k)}</td><td dir="auto">${esc(v)}</td></tr>`).join("")}</table>
<div class="total"><span>الإجمالي</span><b>${esc(money(d.price))}</b></div>
<div class="foot">شكراً لتعاملك مع HEXA STORE 💜<br>${esc(opts.note || "")}</div>
</div></body></html>`;
  },

  // preview with options, then the system print window (choose «Save as PDF» to get the file)
  async open(page) {
    let d;
    try { d = await this.data(page); } catch (e) { return toast(e.message, true); }
    const opts = { account: true, note: localStorage.getItem("hexa.ws.invNote") || "" };
    const frame = el("iframe", { class: "inv-frame" });
    const draw = () => { frame.srcdoc = this.html(d, opts); };
    const acc = el("label", { class: "inv-opt" }, el("input", { type: "checkbox", checked: true, onchange: (e) => { opts.account = e.target.checked; draw(); } }), el("span", { text: "اكتب إيميل الأكونت في الفاتورة" }));
    const note = el("input", { class: "inv-note", placeholder: "سطر تحت الفاتورة (رقم واتساب، صفحة الفيسبوك…)", value: opts.note, dir: "auto",
      oninput: (e) => { opts.note = e.target.value; localStorage.setItem("hexa.ws.invNote", opts.note); draw(); } });
    const back = el("div", { class: "fx-back", onclick: () => close() });
    const box = el("div", { class: "fx-box inv-box" },
      el("div", { class: "fx-top" }, el("b", { text: "🧾 فاتورة للزبون" }), el("div", { style: { flex: 1 } }), el("button", { class: "icon-btn", text: "✕", onclick: () => close() })),
      frame, acc, note,
      el("div", { class: "fx-bottom" },
        el("span", { class: "muted", style: { fontSize: "12px", flex: 1 }, text: "في شباك الطباعة اختار «Save as PDF» عشان تطلع ملف تبعته للزبون." }),
        el("button", { class: "btn-blue", text: "اطبع / احفظ PDF", onclick: () => frame.contentWindow.print() })));
    const close = () => { back.remove(); box.remove(); };
    document.body.append(back, box);
    draw();
  },
};
