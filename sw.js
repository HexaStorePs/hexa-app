/* HEXA app: keeps the app's own files on the device so it opens instantly; data always comes fresh from HEXA SERVER */
const CACHE = "hexa-app-v27";
const SHELL = ["./", "./index.html", "./style.css", "./flags.js", "./api.js", "./ui.js", "./views.js", "./table.js", "./propmenu.js", "./blocks.js", "./page.js", "./invoice.js", "./sellmaster.js", "./app.js", "./icons/app192.png"];
self.addEventListener("install", (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener("activate", (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin) return; // server calls are never cached
  // the newest files when online, the saved copy when offline
  // no-cache: ask the site every time (GitHub keeps files 10 minutes otherwise), so an update shows on the next open
  e.respondWith(fetch(u.href, { cache: "no-cache" }).then((r) => { const c = r.clone(); caches.open(CACHE).then((x) => x.put(e.request, c)); return r; }).catch(() => caches.match(e.request)));
});
