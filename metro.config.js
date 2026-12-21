const { once } = require('node:events');
const { getDefaultConfig } = require('expo/metro-config');

const DEV_OPDS_PROXY_PATH = '/__dev_opds_proxy';
const MAX_PROXY_BYTES = 200 * 1024 * 1024; // 200 MB 支持大型插图轻小说 EPUB、漫画 CBZ 卷与高清图片流式代理
const MAX_HLS_MANIFEST_BYTES = 4 * 1024 * 1024; // 4 MB HLS .m3u8 播放列表重写上限
const PROXY_TIMEOUT_MS = 180_000;
const RATE_LIMIT_HEADERS = ['Retry-After', 'X-RateLimit-Limit', 'X-RateLimit-Remaining', 'X-RateLimit-Retry-After'];
const PROXY_EXPOSED_HEADERS = ['Content-Length', 'Content-Range', 'Accept-Ranges', ...RATE_LIMIT_HEADERS].join(', ');

function isDisallowedProxyHost(hostname) {
  const host = String(hostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }
  // 拦截私有网段、CGNAT 与链路本地 IPv4（防本机 SSRF）
  if (
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^0\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
    /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(host)
  ) {
    return true;
  }
  // 拦截 IPv6 ULA / Link-Local / IPv4-mapped IPv6（如 ::ffff:127.0.0.1 / ::ffff:7f00:1）
  if (/^(?:fc|fd|fe[89ab]|::ffff:)/i.test(host)) {
    return true;
  }
  return false;
}

function validatePublicHttpsUrl(raw) {
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  if (parsed.username || parsed.password) return null;
  if (isDisallowedProxyHost(parsed.hostname)) return null;
  return parsed;
}

function toProxiedHlsUrl(rawUri, baseUrl, forceRewriteHls) {
  let resolved;
  try {
    resolved = new URL(rawUri, baseUrl);
  } catch {
    return null;
  }
  const safe = validatePublicHttpsUrl(resolved.toString());
  if (!safe) return null;
  const shouldRewrite = forceRewriteHls || /\.m3u8$/i.test(safe.pathname);
  return `${DEV_OPDS_PROXY_PATH}?url=${encodeURIComponent(safe.toString())}${
    shouldRewrite ? '&rewrite=hls' : ''
  }`;
}

function rewriteHlsManifest(manifestText, baseUrl) {
  const lines = manifestText.split(/\r?\n/);
  let nextUriIsPlaylist = false;
  const rewritten = lines.map((line) => {
    const trimmed = line.trim();
    if (!trimmed) return line;
    if (trimmed.startsWith('#')) {
      if (trimmed.startsWith('#EXT-X-STREAM-INF')) {
        nextUriIsPlaylist = true;
      }
      if (/URI="[^"]+"/i.test(line)) {
        const isNestedPlaylistTag =
          /^#EXT-X-(?:MEDIA|I-FRAME-STREAM-INF|SESSION-DATA)\b/i.test(trimmed);
        return line.replace(/URI="([^"]+)"/gi, (match, rawUri) => {
          const proxied = toProxiedHlsUrl(rawUri, baseUrl, isNestedPlaylistTag);
          return proxied ? `URI="${proxied}"` : match;
        });
      }
      return line;
    }
    const forceRewrite = nextUriIsPlaylist;
    nextUriIsPlaylist = false;
    const proxied = toProxiedHlsUrl(trimmed, baseUrl, forceRewrite);
    return proxied || line;
  });
  return rewritten.join('\n');
}

async function handleDevOpdsProxy(req, res) {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers': 'Accept, Authorization, Range',
      'Access-Control-Expose-Headers': PROXY_EXPOSED_HEADERS,
    });
    res.end();
    return;
  }
  if (req.method !== 'GET') {
    res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Method Not Allowed');
    return;
  }

  let targetRaw = '';
  let rewriteHls = false;
  try {
    const reqUrl = new URL(req.url, 'http://localhost');
    targetRaw = (reqUrl.searchParams.get('url') || '').trim();
    rewriteHls = reqUrl.searchParams.get('rewrite') === 'hls';
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Invalid proxy request');
    return;
  }

  const parsedTarget = validatePublicHttpsUrl(targetRaw);
  if (!parsedTarget) {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Only public HTTPS book source URLs are allowed in dev proxy');
    return;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROXY_TIMEOUT_MS);
  const onClientClose = () => {
    if (!res.writableFinished) controller.abort();
  };
  res.once('close', onClientClose);

  try {
    const upstreamHeaders = {
      'User-Agent': 'LumiTalk-Dev-BookSource/5.10.0',
    };
    if (typeof req.headers.accept === 'string' && req.headers.accept.trim()) {
      upstreamHeaders.Accept = req.headers.accept;
    }
    if (
      typeof req.headers.authorization === 'string' &&
      req.headers.authorization.trim()
    ) {
      upstreamHeaders.Authorization = req.headers.authorization;
    }
    if (
      !rewriteHls &&
      typeof req.headers.range === 'string' &&
      /^bytes=\d*-\d*(?:,\s*\d*-\d*)*$/i.test(req.headers.range.trim())
    ) {
      upstreamHeaders.Range = req.headers.range.trim();
      upstreamHeaders['Accept-Encoding'] = 'identity';
    }

    // 手动逐跳校验重定向落点（最多 5 跳），在发出请求前阻断指向本机/内网的盲 SSRF
    let currentUrl = parsedTarget.toString();
    let upstream = null;
    const MAX_REDIRECTS = 5;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      const resp = await fetch(currentUrl, {
        method: 'GET',
        headers: upstreamHeaders,
        redirect: 'manual',
        signal: controller.signal,
      });
      if (resp.status >= 300 && resp.status < 400) {
        const location = resp.headers.get('location');
        try {
          await resp.body?.cancel();
        } catch {}
        if (!location || hop === MAX_REDIRECTS) {
          res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Upstream redirect failed');
          return;
        }
        let nextResolved;
        try {
          nextResolved = new URL(location, currentUrl).toString();
        } catch {
          res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Redirect target blocked');
          return;
        }
        const safeNext = validatePublicHttpsUrl(nextResolved);
        if (!safeNext) {
          res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Redirect target blocked');
          return;
        }
        // 跨域跳转时自动剥离 Authorization，避免凭据外泄给第三方跳转域
        if (safeNext.origin !== new URL(currentUrl).origin) {
          delete upstreamHeaders.Authorization;
        }
        currentUrl = safeNext.toString();
        continue;
      }
      upstream = resp;
      break;
    }
    if (!upstream) {
      res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Upstream fetch failed');
      return;
    }

    // 重定向落点二次校验，防止跳转到本机/内网地址
    const effectiveUpstreamUrl = upstream.url || currentUrl;
    if (effectiveUpstreamUrl && !validatePublicHttpsUrl(effectiveUpstreamUrl)) {
      try {
        await upstream.body?.cancel();
      } catch {}
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Redirect target blocked');
      return;
    }

    const declaredLength = Number.parseInt(
      upstream.headers.get('content-length') || '',
      10
    );
    if (Number.isFinite(declaredLength) && declaredLength > MAX_PROXY_BYTES) {
      try {
        await upstream.body?.cancel();
      } catch {}
      res.writeHead(413, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Payload Too Large');
      return;
    }

    const contentType =
      upstream.headers.get('content-type') || 'application/octet-stream';
    const contentEncoding = upstream.headers.get('content-encoding')?.trim().toLowerCase();
    const decodedBody = Boolean(contentEncoding && contentEncoding !== 'identity');
    const respHeaders = {
      'Content-Type': contentType,
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Expose-Headers': PROXY_EXPOSED_HEADERS,
      'Cache-Control': /^image\//i.test(contentType)
        ? 'public, max-age=3600'
        : 'no-store',
    };
    const contentRange = upstream.headers.get('content-range');
    if (contentRange && !decodedBody) {
      respHeaders['Content-Range'] = contentRange;
    }
    const acceptRanges = upstream.headers.get('accept-ranges');
    if (acceptRanges && !decodedBody) {
      respHeaders['Accept-Ranges'] = acceptRanges;
    }
    // fetch emits decoded bytes, so a compressed response length cannot frame this response.
    if (!decodedBody && Number.isFinite(declaredLength) && declaredLength >= 0) {
      respHeaders['Content-Length'] = String(declaredLength);
    }
    for (const header of RATE_LIMIT_HEADERS) {
      const value = upstream.headers.get(header);
      if (value) respHeaders[header] = value;
    }

    if (!upstream.body) {
      res.writeHead(upstream.status, respHeaders);
      res.end();
      return;
    }

    const reader = upstream.body.getReader();
    let totalBytes = 0;
    try {
      if (rewriteHls && upstream.ok) {
        let firstChunk = null;
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value && value.byteLength > 0) {
            firstChunk = Buffer.from(value);
            break;
          }
        }
        if (!firstChunk) {
          res.writeHead(upstream.status, respHeaders);
          res.end();
          return;
        }
        const prefix = firstChunk
          .subarray(0, 32)
          .toString('utf8')
          .replace(/^\uFEFF/, '')
          .trimStart();
        if (prefix.startsWith('#EXTM3U')) {
          const chunks = [firstChunk];
          totalBytes = firstChunk.byteLength;
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (!value || value.byteLength === 0) continue;
            totalBytes += value.byteLength;
            if (totalBytes > MAX_HLS_MANIFEST_BYTES) {
              await reader.cancel();
              res.writeHead(413, { 'Content-Type': 'text/plain; charset=utf-8' });
              res.end('HLS manifest too large');
              return;
            }
            chunks.push(Buffer.from(value));
          }
          const manifestText = Buffer.concat(chunks).toString('utf8');
          const finalBaseUrl = upstream.url || parsedTarget.toString();
          const rewrittenText = rewriteHlsManifest(manifestText, finalBaseUrl);
          const outBuf = Buffer.from(rewrittenText, 'utf8');
          const hlsHeaders = {
            ...respHeaders,
            'Content-Type': /mpegurl/i.test(contentType)
              ? contentType
              : 'application/vnd.apple.mpegurl; charset=utf-8',
            'Content-Length': String(outBuf.byteLength),
          };
          delete hlsHeaders['Content-Range'];
          res.writeHead(upstream.status, hlsHeaders);
          res.end(outBuf);
          return;
        }
        // 非 #EXTM3U 内容，直接透传首块与剩余流
        res.writeHead(upstream.status, respHeaders);
        totalBytes = firstChunk.byteLength;
        if (totalBytes > MAX_PROXY_BYTES) {
          await reader.cancel();
          res.destroy();
          return;
        }
        if (!res.write(firstChunk)) await once(res, 'drain', { signal: controller.signal });
      } else {
        res.writeHead(upstream.status, respHeaders);
      }

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;
        totalBytes += value.byteLength;
        if (totalBytes > MAX_PROXY_BYTES) {
          await reader.cancel();
          res.destroy();
          return;
        }
        if (!res.write(Buffer.from(value))) await once(res, 'drain', { signal: controller.signal });
      }
      res.end();
    } finally {
      try {
        reader.releaseLock();
      } catch {}
    }
  } catch (err) {
    if (res.destroyed) return;
    if (!res.headersSent) {
      const isAbort = err && err.name === 'AbortError';
      res.writeHead(isAbort ? 504 : 502, {
        'Content-Type': 'text/plain; charset=utf-8',
      });
      res.end(isAbort ? 'Upstream timeout' : 'Upstream fetch failed');
    } else {
      res.destroy();
    }
  } finally {
    clearTimeout(timer);
    res.off('close', onClientClose);
  }
}

const config = getDefaultConfig(__dirname);
const prevEnhance = config.server?.enhanceMiddleware;

config.server = {
  ...(config.server || {}),
  enhanceMiddleware(metroMiddleware, server) {
    const baseMiddleware =
      typeof prevEnhance === 'function'
        ? prevEnhance(metroMiddleware, server)
        : metroMiddleware;
    return (req, res, next) => {
      if (
        typeof req.url === 'string' &&
        (req.url === DEV_OPDS_PROXY_PATH ||
          req.url.startsWith(`${DEV_OPDS_PROXY_PATH}?`))
      ) {
        void handleDevOpdsProxy(req, res);
        return;
      }
      return baseMiddleware(req, res, next);
    };
  },
};

module.exports = config;
