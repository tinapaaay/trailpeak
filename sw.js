// TrailPeak service worker (TP-064, ADR-018). It sits between the pages and the network so the
// installed app still opens with no signal, for example at the jump-off.
//
// Network first: every request goes to the live site, and the saved copy is used only when the
// network fails or takes longer than NETWORK_WAIT. So an installed app never gets stuck on an
// old version. It saves only the site's own files and the pinned Supabase library. It never saves
// Supabase data (bookings, accounts): the offline joiner list lives in one localStorage key that
// the pages control and sign-out clears (auth.js, clearLocalAccount).
const CACHE = "trailpeak-pages-v1";
const NETWORK_WAIT = 5000;
const SUPABASE_LIB = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.4/dist/umd/supabase.js";
// What the dashboard needs to open offline, saved at install so it works even if the
// organizer installed the app from another page.
const PRECACHE = ["dashboard.html", "styles.css", "config.js", "auth.js", "api.js", "trips.js", "cards.js",
  "fonts/bricolage-grotesque-700.woff2", "fonts/source-sans-3-400.woff2", "fonts/source-sans-3-700.woff2",
  "manifest.webmanifest", "icons/icon-192.png"];

self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // One by one, so a missing optional file doesn't stop the install.
    await Promise.all(PRECACHE.map(f => cache.add(f).catch(() => {})));
    await cache.add(new Request(SUPABASE_LIB, { mode: "no-cors" })).catch(() => {});
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key.startsWith("trailpeak-") && key !== CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});

function saveable(request) {
  if (request.method !== "GET") return false;
  const url = new URL(request.url);
  if (url.href === SUPABASE_LIB) return true;
  // Only this site's own files, inside the app's folder. Never another origin's data.
  return url.origin === self.location.origin && url.pathname.startsWith(new URL("./", self.location).pathname);
}

self.addEventListener("fetch", event => {
  if (!saveable(event.request)) return;   // the browser handles it as usual
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const network = fetch(event.request).then(res => {
      if (res.ok || res.type === "opaque") cache.put(event.request, res.clone()).catch(() => {});
      return res;
    });
    const timeout = new Promise(resolve => setTimeout(resolve, NETWORK_WAIT, null));
    try {
      const res = await Promise.race([network, timeout]);
      if (res) return res;
    } catch { /* offline: use the saved copy */ }
    const saved = await cache.match(event.request, { ignoreSearch: true });
    if (saved) return saved;
    return network;   // nothing saved: wait for the network after all (or fail like a normal page)
  })());
});
