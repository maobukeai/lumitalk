/**
 * 晴语（LumiTalk）私有书源 Cloudflare Worker + R2 代理模板
 *
 * 安全特性：
 * - 强制要求 `env.BOOK_SOURCE_TOKEN` 已通过 `wrangler secret put BOOK_SOURCE_TOKEN` 配置（未配置时 fail-closed 返回 500）
 * - 使用 SHA-256 摘要 + 恒定时间逐字节比较校验 `Authorization: Bearer <token>`，防止时序攻击
 * - 严格路径白名单：仅放行 `/catalog.json`、`/covers.json`、`/books/<ascii>.epub` 与 `/covers/<ascii>.(jpg|jpeg|png|webp)`，杜绝路径穿越
 * - 完整支持 CORS 预检（`OPTIONS` -> `204`）、`HEAD` 与 HTTP `Range` 分片下载
 */

const ALLOWED_EPUB_ROUTE = /^\/books\/([A-Za-z0-9][A-Za-z0-9._-]{0,63}\.epub)$/;
const ALLOWED_COVER_ROUTE = /^\/covers\/([A-Za-z0-9][A-Za-z0-9._-]{0,63}\.(?:jpg|jpeg|png|webp))$/i;

function resolveCoverContentType(fileName) {
  const lower = String(fileName || '').toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  return 'image/jpeg';
}

const CORS_HEADERS = {
  'Vary': 'Authorization',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type, Range',
  'Access-Control-Expose-Headers': 'Content-Length, Content-Range, Accept-Ranges, ETag',
  'Access-Control-Max-Age': '86400',
};

function jsonResponse(status, payload, extraHeaders = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      ...CORS_HEADERS,
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
  });
}

async function constantTimeEqual(a, b) {
  const encoder = new TextEncoder();
  const [hashA, hashB] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(String(a))),
    crypto.subtle.digest('SHA-256', encoder.encode(String(b))),
  ]);
  const bytesA = new Uint8Array(hashA);
  const bytesB = new Uint8Array(hashB);
  let diff = 0;
  for (let i = 0; i < bytesA.length; i += 1) {
    diff |= bytesA[i] ^ bytesB[i];
  }
  return diff === 0;
}

export function resolveObjectRoute(rawUrl) {
  const raw = String(rawUrl || '');
  if (
    raw.includes('..') ||
    raw.includes('\\') ||
    /%2e|%2f|%5c/i.test(raw)
  ) {
    return null;
  }

  let url;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }

  const pathname = url.pathname;
  if (pathname.includes('..') || pathname.includes('\\')) {
    return null;
  }

  if (pathname === '/catalog.json') {
    return {
      key: 'catalog.json',
      contentType: 'application/json; charset=utf-8',
      cacheControl: 'private, max-age=300',
    };
  }

  if (pathname === '/covers.json') {
    return {
      key: 'covers.json',
      contentType: 'application/json; charset=utf-8',
      cacheControl: 'private, max-age=300',
    };
  }

  const epubMatch = ALLOWED_EPUB_ROUTE.exec(pathname);
  if (epubMatch) {
    const safeFileName = epubMatch[1];
    if (!safeFileName.includes('..')) {
      return {
        key: `books/${safeFileName}`,
        contentType: 'application/epub+zip',
        cacheControl: 'private, max-age=86400',
      };
    }
  }

  const coverMatch = ALLOWED_COVER_ROUTE.exec(pathname);
  if (coverMatch) {
    const safeFileName = coverMatch[1];
    if (!safeFileName.includes('..')) {
      return {
        key: `covers/${safeFileName}`,
        contentType: resolveCoverContentType(safeFileName),
        cacheControl: 'private, max-age=86400',
      };
    }
  }

  return null;
}

export default {
  async fetch(request, env) {
    const method = request.method.toUpperCase();

    if (method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    if (method !== 'GET' && method !== 'HEAD') {
      return jsonResponse(405, { error: 'Method Not Allowed' });
    }

    const expectedToken = typeof env.BOOK_SOURCE_TOKEN === 'string'
      ? env.BOOK_SOURCE_TOKEN.trim()
      : '';
    if (!expectedToken) {
      return jsonResponse(500, {
        error: 'Server misconfigured: BOOK_SOURCE_TOKEN secret is missing',
      });
    }

    if (!env.BOOK_BUCKET) {
      return jsonResponse(500, {
        error: 'Server misconfigured: BOOK_BUCKET R2 binding is missing',
      });
    }

    const authHeader = request.headers.get('Authorization') || '';
    const bearerMatch = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
    if (!bearerMatch) {
      return jsonResponse(
        401,
        { error: 'Unauthorized: missing Bearer token' },
        { 'WWW-Authenticate': 'Bearer realm="LumiTalk Book Source"' }
      );
    }

    const providedToken = bearerMatch[1].trim();
    const isValid = providedToken.length > 0 && (await constantTimeEqual(providedToken, expectedToken));
    if (!isValid) {
      return jsonResponse(
        401,
        { error: 'Unauthorized: invalid Bearer token' },
        { 'WWW-Authenticate': 'Bearer realm="LumiTalk Book Source"' }
      );
    }

    const route = resolveObjectRoute(request.url);
    if (!route) {
      return jsonResponse(404, { error: 'Not Found' });
    }

    if (method === 'HEAD') {
      const headObj = await env.BOOK_BUCKET.head(route.key);
      if (!headObj) {
        return jsonResponse(404, { error: 'Object not found in R2' });
      }
      const headers = new Headers(CORS_HEADERS);
      headers.set('Content-Type', route.contentType);
      headers.set('Cache-Control', route.cacheControl);
      headers.set('Content-Length', String(headObj.size));
      headers.set('Accept-Ranges', 'bytes');
      headers.set('X-Content-Type-Options', 'nosniff');
      if (headObj.httpEtag) {
        headers.set('ETag', headObj.httpEtag);
      }
      return new Response(null, { status: 200, headers });
    }

    const rangeHeader = request.headers.get('Range');
    const object = rangeHeader
      ? await env.BOOK_BUCKET.get(route.key, { range: request.headers })
      : await env.BOOK_BUCKET.get(route.key);

    if (!object) {
      return jsonResponse(404, { error: 'Object not found in R2' });
    }

    const headers = new Headers(CORS_HEADERS);
    headers.set('Content-Type', route.contentType);
    headers.set('Cache-Control', route.cacheControl);
    headers.set('Accept-Ranges', 'bytes');
    headers.set('X-Content-Type-Options', 'nosniff');
    if (object.httpEtag) {
      headers.set('ETag', object.httpEtag);
    }

    if (object.range) {
      let start = -1;
      let length = -1;
      if (typeof object.range.offset === 'number' && typeof object.range.length === 'number') {
        start = object.range.offset;
        length = object.range.length;
      } else if (typeof object.range.suffix === 'number' && object.range.suffix > 0) {
        const clampedSuffix = Math.min(object.range.suffix, object.size);
        start = Math.max(0, object.size - clampedSuffix);
        length = clampedSuffix;
      }
      if (start >= 0 && length > 0) {
        const end = start + length - 1;
        headers.set('Content-Length', String(length));
        headers.set('Content-Range', `bytes ${start}-${end}/${object.size}`);
        return new Response(object.body, { status: 206, headers });
      }
    }

    headers.set('Content-Length', String(object.size));
    return new Response(object.body, { status: 200, headers });
  },
};
