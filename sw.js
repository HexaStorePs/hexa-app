/* HEXA app: keeps the app's own files on the device, so it opens at once and also without internet.
   The data isn't here: offline.js keeps it (and what was changed meanwhile) */
const CACHE = "hexa-app-v29", PICS = "hexa-pics-1";
const SHELL = ["./", "./index.html", "./style.css", "./flags.js", "./api.js", "./offline.js", "./ui.js", "./views.js", "./table.js", "./propmenu.js", "./blocks.js", "./page.js", "./invoice.js", "./sellmaster.js", "./app.js", "./pwa.js", "./app.webmanifest", "./icons/app192.png", "./icons/logo.png", "./icons/icon32.png"];
self.addEventListener("install", (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener("activate", (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE && k !== PICS).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
const kept = (req) => caches.match(req).then((r) => r || (req.mode === "navigate" ? caches.match("./") : undefined));
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET") return;
  // pictures and icons never change under the same address: from the device first
  if (/\/hexa\/file\//.test(u.pathname) || (u.hostname === "www.notion.so" && u.pathname.startsWith("/icons/"))) {
    e.respondWith(caches.open(PICS).then(async (c) => (await c.match(e.request)) || fetch(e.request).then((r) => { if (r.ok || r.type === "opaque") c.put(e.request, r.clone()); return r; })));
    return;
  }
  if (u.origin !== location.origin) return; // the server's answers are never kept here
  if (u.searchParams.has("v")) return; // «is there a new version?» always asks the site
  // the newest files when online (no-cache: GitHub keeps files 10 minutes otherwise), the kept ones when offline or when the internet hangs
  const net = fetch(u.href, { cache: "no-cache" }).then((r) => { if (r.ok) { const c = r.clone(); caches.open(CACHE).then((x) => x.put(e.request, c)); } return r; });
  const late = new Promise((ok) => setTimeout(ok, 5000)).then(() => kept(e.request)).then((r) => r || net);
  e.respondWith(Promise.race([net.catch(() => kept(e.request).then((r) => r || Response.error())), late]));
});
