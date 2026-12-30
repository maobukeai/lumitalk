/* global build, self, caches */
const prefix = 'qingyu-app-shell-';
const name = prefix + build.version;
const assets = new Set(build.assets);

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(name);
    await cache.addAll(build.assets.map(path => new Request(path, { cache: 'reload', credentials: 'omit' })));
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith(prefix) && key !== name) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET' || request.headers.has('Range')) return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  const path = url.pathname;
  // 页面始终优先使用线上新版本。断网时使用上一次完整安装的应用，路由继续解析原地址。
  if (request.mode === 'navigate' && /^\/(?:index\.html|downloads|knowledge|quiz|care|store|settings|appearance|speak|(?:book|knowledge)\/[^/]+)?\/?$/.test(path)) {
    event.respondWith((async () => {
      let response;
      try {
        response = await fetch(request);
        if (response.status < 500) return response;
      } catch { /* 断网时只使用已完整安装的静态应用。 */ }
      const cached = await (await caches.open(name)).match('/index.html');
      return cached || response || Response.error();
    })());
    return;
  }
  // 静态白名单之外的请求（含源站、代理、播放、鉴权）完全不接管。
  if (!assets.has(path) || path === '/index.html') return;
  if (url.search && path !== '/qingyu.svg' &&
      !(path.startsWith('/vendor/foliate-js/') && /^\?v=\d+$/.test(url.search))) return;
  event.respondWith((async () => {
    const cached = await (await caches.open(name)).match(path);
    return cached || fetch(request);
  })());
});
