// Keeps the whole app on the phone, so it opens with no internet at all.
// Files come from the phone first; when there is internet, newer copies are saved for next time.
const CACHE = "kaixo-morse-1";
const FILES = ["./", "app.js", "core.js", "texts.js", "defaultMessages.txt", "manifest.webmanifest",
  "icon-180.png", "icon-192.png", "icon-512.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE)
    .then((cache) => cache.addAll(FILES.map((f) => new Request(f, { cache: "reload" }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys
      .filter((k) => k.startsWith("kaixo-morse-") && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET" || new URL(request.url).origin !== location.origin) return;
  const key = request.mode === "navigate" ? "./" : request;
  const saved = caches.open(CACHE).then((cache) => cache.match(key, { ignoreSearch: true }));
  event.respondWith(saved.then((r) => r ?? fetch(request)));
  if (request.mode === "navigate") event.waitUntil(refresh());
});

// Updates every file together, or none, so old and new versions never mix.
async function refresh() {
  try {
    const cache = await caches.open(CACHE);
    const fresh = await Promise.all(FILES.map(async (f) => {
      const r = await fetch(f, { cache: "no-cache" });
      if (!r.ok || r.redirected) throw new Error(f);
      return [f, r];
    }));
    await Promise.all(fresh.map(([f, r]) => cache.put(f, r)));
  } catch { /* no internet: keep what we have */ }
}
