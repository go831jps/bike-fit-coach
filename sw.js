/* 바이크 핏 코치 서비스 워커
   - 정적 파일만 다룹니다(영상·관절 좌표는 서비스 워커를 거치지 않음).
   - 네트워크 우선 + 캐시 폴백: 업데이트는 항상 즉시 반영되고, 오프라인에서도 화면이 뜹니다. */

const CACHE = "bike-fit-coach-v1";

self.addEventListener("install", function () {
  self.skipWaiting();
});

self.addEventListener("activate", function (event) {
  event.waitUntil((async function () {
    const keys = await caches.keys();
    await Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) {
      return caches.delete(k);
    }));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", function (event) {
  const req = event.request;
  if (req.method !== "GET") return;

  let url;
  try { url = new URL(req.url); } catch (e) { return; }
  if (url.origin !== self.location.origin) return; /* CDN·모델 파일은 브라우저에 맡김 */

  event.respondWith((async function () {
    try {
      const fresh = await fetch(req, { cache: "no-store" });
      if (fresh && fresh.ok) {
        const cache = await caches.open(CACHE);
        cache.put(req, fresh.clone());
      }
      return fresh;
    } catch (err) {
      const cached = await caches.match(req);
      if (cached) return cached;
      throw err;
    }
  })());
});
