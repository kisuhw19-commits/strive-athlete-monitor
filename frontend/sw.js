// Strive · 선수 PWA Service Worker
// 캐싱 전략: static precache + cache-first fallback.
// 업데이트 시 CACHE_NAME 버전 올리면 활성화 때 자동으로 구 캐시 purge.

const CACHE_NAME = "strive-player-v1";
const PRECACHE = [
  "./player-form.html",
  "./manifest.webmanifest",
  "./icon.svg",
  "./data/sample-overview.json",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(
        names
          .filter((n) => n !== CACHE_NAME && n.startsWith("strive-player-"))
          .map((n) => caches.delete(n)),
      );
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  // same-origin GET 만 캐시
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;

  event.respondWith(
    (async () => {
      const cached = await caches.match(req);
      if (cached) {
        // stale-while-revalidate: 백그라운드에서 최신화 시도 (오프라인이면 조용히 실패)
        event.waitUntil(
          fetch(req)
            .then(async (resp) => {
              if (resp && resp.ok) {
                const cache = await caches.open(CACHE_NAME);
                await cache.put(req, resp.clone());
              }
            })
            .catch(() => undefined),
        );
        return cached;
      }
      try {
        const resp = await fetch(req);
        if (resp && resp.ok) {
          const cache = await caches.open(CACHE_NAME);
          cache.put(req, resp.clone()).catch(() => undefined);
        }
        return resp;
      } catch (_err) {
        // offline + miss → player-form.html 로 폴백 (navigation 요청 한정)
        if (req.mode === "navigate") {
          const fallback = await caches.match("./player-form.html");
          if (fallback) return fallback;
        }
        throw _err;
      }
    })(),
  );
});
