const CACHE = "dutodesk-shell-v34";
const SHELL = [
  "/",
  "/index.html",
  "/styles.css",
  "/app.js",
  "/splash.js",
  "/timetable.js",
  "/lessons.js",
  "/data.js",
  "/supabase-config.js",
  "/theme.js",
  "/boot.js",
  "/badge.jpg",
  "/badge-splash.webp",
  "/icon.png",
  "/icon-192.png",
  "/icon-512.webp",
  "/icon-512-maskable.webp",
  "/apple-touch-icon.png",
  "/favicon.ico",
  "/manifest.json",
  "/fonts/ubuntu-400.woff2",
  "/fonts/ubuntu-500.woff2",
  "/fonts/ubuntu-700.woff2",
  "/fonts/ubuntu-mono-400.woff2",
  "/fonts/lora-600.woff2"
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  if (url.origin !== location.origin) return;
  event.respondWith(
    fetch(event.request).then((res) => {
      const copy = res.clone();
      caches.open(CACHE).then((cache) => cache.put(event.request, copy));
      return res;
    }).catch(() => caches.match(event.request).then((hit) => hit || caches.match("/index.html")))
  );
});

function noticeUrl(data) {
  const fallback = self.location.origin + "/#/log";
  const raw = (data && data.url) || "/#/log";
  try {
    const next = new URL(raw, self.location.origin);
    if (next.origin !== self.location.origin) return fallback;
    return next.href;
  } catch (e) { return fallback; }
}

// ---- message alerts ----
self.addEventListener("push", (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch (e) {
    try { data = { body: event.data ? event.data.text() : "" }; } catch (e2) { data = {}; }
  }
  const title = data.title || "StaffDesk";
  const body = data.body || "New message";
  event.waitUntil(
    self.registration.showNotification(title, {
      body: body,
      icon: "/badge.jpg",
      badge: "/badge.jpg",
      tag: data.tag || "duty-desk",
      renotify: true,
      data: { url: data.url || "/#/log", kind: data.kind || "chat" }
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = noticeUrl(event.notification.data || {});
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      for (const c of list) {
        if ("focus" in c) {
          return Promise.resolve(c.focus()).then((focused) => {
            const win = focused || c;
            try { win.postMessage({ type: "p2-open", url: target }); } catch (e) {}
            if (win && "navigate" in win) {
              return win.navigate(target).catch(function () { return win; });
            }
            return win;
          });
        }
      }
      return self.clients.openWindow(target);
    })
  );
});
