// 서비스워커: ① 앱 파일을 저장해 인터넷 없이 열리게 ② 다른 앱에서 "공유"로 보낸 파일 받기
const VERSION = 'v15';
// 한글 엔진(29MB)은 앱을 고쳐도 다시 받지 않도록 따로 저장. 엔진 판이 바뀔 때만 이름을 바꾼다.
const ENGINE_CACHE = 'engine-rhwp-0.9.2';
const ENGINE = ['vendor/rhwp-core/rhwp.js', 'vendor/rhwp-core/rhwp_bg.wasm'];
const APP_CACHE = 'app-' + VERSION;
const SHELL = [
  './', 'index.html', 'style.css', 'app.js', 'extras.js', 'native.js', 'manifest.webmanifest',
  'icons/icon-192.png', 'icons/icon-512.png',
  'vendor/rhwp-editor/index.js', 'vendor/rhwp-editor/transport.js',
  'vendor/rhwp-editor/password-save-contract.js', 'vendor/rhwp-editor/document-agent-contract.js',
  'vendor/pdfjs/pdf.min.mjs', 'vendor/pdfjs/pdf.worker.min.mjs',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(APP_CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
// 설치 직후 뒤에서 한글 엔진 미리 받기(처음 한글 열 때 기다리지 않게)
async function prefetchEngine() {
  const c = await caches.open(ENGINE_CACHE);
  for (const f of ENGINE) if (!(await c.match(f))) { try { await c.add(f); } catch {} }
}
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) {
      if ((k.startsWith('app-') && k !== APP_CACHE) || (k.startsWith('engine-') && k !== ENGINE_CACHE)) await caches.delete(k);
    }
    await self.clients.claim();
    prefetchEngine();
  })());
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return;            // 한글 편집기(다른 주소)는 건드리지 않음

  // 공유로 받은 파일: 잠시 저장해 두고 앱 화면으로 넘김
  if (e.request.method === 'POST' && url.pathname.endsWith('/share-target')) {
    e.respondWith((async () => {
      const cache = await caches.open('shared-files');
      await cache.delete('shared-file'); await cache.delete('shared-diag');
      try {
        const form = await e.request.formData();
        let file = null; const seen = [];
        for (const [k, v] of form.entries()) {
          if (typeof v === 'string') seen.push(`${k}=글자(${v.slice(0, 60)})`);
          else { seen.push(`${k}=파일(${v.name || '이름없음'}, ${v.type || '형식없음'}, ${v.size}B)`); if (!file && v.size > 0) file = v; }
        }
        if (file) {
          await cache.put('shared-file', new Response(file, {
            headers: { 'x-file-name': encodeURIComponent(file.name || '공유문서'), 'content-type': file.type || 'application/octet-stream' },
          }));
        } else {
          await cache.put('shared-diag', new Response(seen.join(' / ') || '아무것도 안 옴'));
        }
      } catch (err) { await cache.put('shared-diag', new Response('받기 오류: ' + (err?.message || err))); }
      return Response.redirect('./?shared=1', 303);
    })());
    return;
  }

  if (e.request.method !== 'GET') return;
  // 앱 파일: 저장본 먼저, 없으면 받아서 저장(글꼴 지도 등 큰 파일은 처음 쓸 때 저장)
  e.respondWith((async () => {
    const cached = await caches.match(e.request, { ignoreSearch: true });
    if (cached) {
      if (url.pathname.endsWith('/') || url.pathname.endsWith('.html')) {
        fetch(url.origin + url.pathname, { cache: 'no-cache' }).then((r) => r.ok && caches.open(APP_CACHE).then((c) => c.put(e.request, r))).catch(() => {});
      }
      return cached;
    }
    // 새 판에서 처음 받을 때는 브라우저 임시 저장본 말고 서버 것을 확인(옛 부품이 섞이지 않게)
    const res = await fetch(e.request.mode === 'navigate' ? e.request : new Request(e.request, { cache: 'no-cache' }));
    if (res.ok) (await caches.open(url.pathname.includes('/vendor/rhwp-core/') ? ENGINE_CACHE : APP_CACHE)).put(e.request, res.clone());
    return res;
  })());
});
