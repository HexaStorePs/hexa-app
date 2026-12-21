/* HEXA app: works offline-first and can be installed (phone: Add to Home Screen, computer: Install app) */
"use strict";
if ("serviceWorker" in navigator && /^https?:$/.test(location.protocol) && !/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}

/* new version on the site? reload by itself while the window is hidden (tray), or offer a button while it's open */
(() => {
  if (!/^https?:$/.test(location.protocol) || /^(localhost|127\.0\.0\.1)$/.test(location.hostname)) return;
  const ver = () => fetch("sw.js?v=" + Date.now(), { cache: "no-store" }).then((r) => r.text()).then((t) => (t.match(/hexa-app-v\d+/) || [""])[0]).catch(() => "");
  let mine = "", offered = false;
  ver().then((v) => { mine = v; });
  const check = async () => {
    const v = await ver(); if (!v || !mine || v === mine) return;
    if (document.hidden) return location.reload();
    if (offered) return; offered = true;
    const b = document.createElement("div");
    b.className = "update-bar"; b.textContent = "فيه تحديث جديد للسيستم — اضغط هنا عشان تاخده";
    b.onclick = () => location.reload();
    document.body.append(b);
  };
  setInterval(check, 3 * 60 * 1000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) check(); });
})();

/* inside the Windows program (Hexa System.exe): its number, and a button when a newer program is out */
(() => {
  const wv = window.chrome?.webview; if (!wv) return;
  window.HexaDesktop = { version: "", update: "", updating: false, go() { wv.postMessage("update"); } };
  let bar = null;
  wv.addEventListener("message", (e) => {
    let m; try { m = JSON.parse(e.data); } catch { return; }
    if (m?.type !== "desktop") return;
    Object.assign(window.HexaDesktop, { version: m.version, update: m.update || "", updating: !!m.updating });
    if (!m.update) { bar?.remove(); bar = null; return; }
    if (!bar) { bar = document.createElement("div"); bar.className = "update-bar desk"; bar.onclick = () => { if (!window.HexaDesktop.updating) window.HexaDesktop.go(); }; document.body.append(bar); }
    bar.textContent = m.updating ? "⏳ بينزّل النسخة " + m.update + "… البرنامج هيقفل ويفتح لوحده" : "⬆ فيه نسخة جديدة من البرنامج (" + m.update + ") — اضغط هنا عشان يتحدّث";
  });
  wv.postMessage("hello");
})();
