/* HEXA app: works offline-first and can be installed (phone: Add to Home Screen, computer: Install app) */
"use strict";
if ("serviceWorker" in navigator && /^https?:$/.test(location.protocol) && !/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}
