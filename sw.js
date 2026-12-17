const CACHE_NAME = "jaritnyang-pwa-v18";
const APP_SHELL = [
  "./",
  "./index.html",
  "./offline.html",
  "./styles.css?v=ui-10",
  "./doc.css?v=1",
  "./config.js?v=db-5",
  "./supabase-db.js?v=db-6",
  "./app.js?v=ui-10",
  "./manifest.webmanifest",
  "./assets/oscar.jpg",
  "./assets/oscar-face.jpg",
  "./icons/jaritnyang-cat-192.png",
  "./icons/jaritnyang-cat-512.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);

  if (request.method !== "GET") return;

  // API 응답은 캐시하지 않는다 (오류 응답이 캐시되면 고쳐도 계속 실패로 보인다)
  if (url.pathname.startsWith("/api/")) return;

  // 애드센스 스크립트·광고 요청은 서비스워커가 가로채지 않는다
  if (
    url.hostname.endsWith("googlesyndication.com") ||
    url.hostname.endsWith("doubleclick.net") ||
    url.hostname.endsWith("googleadservices.com")
  ) return;

  if (url.origin !== self.location.origin) {
    event.respondWith(fetch(request).catch(() => caches.match("./offline.html")));
    return;
  }

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          return response;
        })
        .catch(() => caches.match("./offline.html")),
    );
    return;
  }

  event.respondWith(
    caches.match(request).then((cached) => {
      return (
        cached ||
        fetch(request).then((response) => {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          return response;
        })
      );
    }),
  );
});
