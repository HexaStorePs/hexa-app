/* HEXA app: works offline-first and can be installed (phone: Add to Home Screen, computer: Install app) */
"use strict";
if ("serviceWorker" in navigator && /^https?:$/.test(location.protocol) && !/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) {
  navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).then((r) => r.update()).catch(() => {});
}

/* updates: the state the top bar shows (version number + «حدّث» / «مفيش تحديث»), no floating bars */
window.HexaUpdate = { version: "", site: false, desk: "", updating: false, inApp: !!window.chrome?.webview,
  changed() { window.dispatchEvent(new Event("hexa-update")); },
  go() {
    if (this.desk && this.inApp) { window.chrome.webview.postMessage("update"); return; }
    if (this.site) location.reload();
  } };
(() => {
  const U = window.HexaUpdate;
  if (!/^https?:$/.test(location.protocol) || /^(localhost|127\.0\.0\.1)$/.test(location.hostname)) return;
  const ver = () => fetch("sw.js?v=" + Date.now(), { cache: "no-store" }).then((r) => r.text()).then((t) => (t.match(/hexa-app-v\d+/) || [""])[0]).catch(() => "");
  let mine = "";
  ver().then((v) => { mine = v; });
  // in a browser (not the program): show the system's number from desktop.json
  if (!U.inApp) fetch("desktop.json?v=" + Date.now(), { cache: "no-store" }).then((r) => r.json()).then((j) => { U.version = j.version || ""; U.changed(); }).catch(() => {});
  const check = async () => {
    const v = await ver(); if (!v || !mine || v === mine) return;
    if (document.hidden && !U.desk) return location.reload(); // nobody is looking: take it quietly
    U.site = true; U.changed();
  };
  setInterval(check, 3 * 60 * 1000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) check(); });
})();

/* inside the Windows program (Hexa System.exe): its number, and whether a newer program is out */
(() => {
  const wv = window.chrome?.webview; if (!wv) return;
  window.HexaDesktop = { get version() { return window.HexaUpdate.version; }, get update() { return window.HexaUpdate.desk; }, go() { wv.postMessage("update"); } };
  wv.addEventListener("message", (e) => {
    let m; try { m = JSON.parse(e.data); } catch { return; }
    if (m?.type !== "desktop") return;
    Object.assign(window.HexaUpdate, { version: m.version || "", desk: m.update || "", updating: !!m.updating, progress: m.progress ?? -1, got: m.got || 0, total: m.total || 0 });
    window.HexaUpdate.changed();
  });
  wv.postMessage("hello");
})();
