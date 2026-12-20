#!/usr/bin/env node
/**
 * 晴语（LumiTalk）零依赖本地私有鉴权书源服务
 *
 * 适用于：
 * - 本机预览和 HTTPS 反向代理后的私有书源托管
 * - 本地开发与 E2E 联调测试
 *
 * 特性：
 * - 零第三方依赖（纯 Node.js `node:http` / `node:fs` / `node:crypto`）
 * - 支持 `Authorization: Bearer <token>` 与 `Authorization: Basic <base64>` 恒定时间鉴权
 * - 完整 CORS 预检（`OPTIONS` 返回 `204`）与流式下载 / HTTP `Range` 断点续传
 * - 严格路径白名单：仅放行 `/catalog.json`、`/covers.json`、`/books/<ascii>.epub` 与 `/covers/<ascii>.(jpg|jpeg|png|webp)`，杜绝路径穿越
 * - 日志严格脱敏：绝不打印明文 Token、密码或 Authorization 头
 */

import { createHash, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);

const ALLOWED_EPUB_ROUTE = /^\/books\/([A-Za-z0-9][A-Za-z0-9._-]{0,63}\.epub)$/;
const ALLOWED_COVER_ROUTE =
  /^\/covers\/([A-Za-z0-9][A-Za-z0-9._-]{0,63}\.(?:jpg|jpeg|png|webp))$/i;

function resolveCoverContentType(fileName) {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  return 'image/jpeg';
}

function printHelp() {
  console.log(`晴语（LumiTalk）本地私有鉴权书源服务

用法:
  node scripts/serve-book-source.mjs [选项]

选项:
  --dir <distDir>     book-source-dist 目录路径（默认: ./book-source-dist）
  --port <num>        监听端口（默认: 8788）
  --host <addr>       绑定地址（默认: 127.0.0.1；共享时需要访问凭证）
  --token <secret>    Bearer Token（也可通过环境变量 BOOK_SOURCE_TOKEN 传入）
  --user <username>   Basic Auth 用户名（也可通过 BOOK_SOURCE_USER 传入）
  --pass <password>   Basic Auth 密码（也可通过 BOOK_SOURCE_PASS 传入）
  --help, -h          显示帮助信息
`);
}

export function parseArgs(argv) {
  const opts = {
    dir: path.resolve(process.cwd(), 'book-source-dist'),
    port: 8788,
    host: '127.0.0.1',
    token: process.env.BOOK_SOURCE_TOKEN ?? '',
    user: process.env.BOOK_SOURCE_USER ?? '',
    pass: process.env.BOOK_SOURCE_PASS ?? '',
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      printHelp();
      process.exit(0);
    } else if (arg === '--dir' && argv[i + 1]) {
      opts.dir = path.resolve(argv[++i]);
    } else if (arg.startsWith('--dir=')) {
      opts.dir = path.resolve(arg.slice('--dir='.length));
    } else if (arg === '--port' && argv[i + 1]) {
      opts.port = Number.parseInt(argv[++i], 10);
    } else if (arg.startsWith('--port=')) {
      opts.port = Number.parseInt(arg.slice('--port='.length), 10);
    } else if (arg === '--host' && argv[i + 1]) {
      opts.host = argv[++i].trim();
    } else if (arg.startsWith('--host=')) {
      opts.host = arg.slice('--host='.length).trim();
    } else if (arg === '--token' && argv[i + 1]) {
      opts.token = argv[++i];
    } else if (arg.startsWith('--token=')) {
      opts.token = arg.slice('--token='.length);
    } else if (arg === '--user' && argv[i + 1]) {
      opts.user = argv[++i];
    } else if (arg.startsWith('--user=')) {
      opts.user = arg.slice('--user='.length);
    } else if (arg === '--pass' && argv[i + 1]) {
      opts.pass = argv[++i];
    } else if (arg.startsWith('--pass=')) {
      opts.pass = arg.slice('--pass='.length);
    } else {
      throw new Error(`未知参数: ${arg}（使用 --help 查看用法）`);
    }
  }

  if (!Number.isInteger(opts.port) || opts.port < 0 || opts.port > 65535) {
    throw new Error(`非法端口: ${opts.port}`);
  }
  return opts;
}

function sha256Buffer(value) {
  return createHash('sha256').update(String(value), 'utf8').digest();
}

function safeEqualString(a, b) {
  // 对双方先做定长 SHA-256 再 timingSafeEqual，消除长度与字符时序侧信道
  return timingSafeEqual(sha256Buffer(a), sha256Buffer(b));
}

export function verifyAuthorization(authHeader, opts) {
  const hasBearer = Boolean(opts.token);
  const hasBasic = Boolean(opts.user?.trim() && opts.pass?.trim());
  if ((opts.user || opts.pass) && !hasBasic) return false;
  if (!hasBearer && !hasBasic) {
    return true;
  }

  if (typeof authHeader !== 'string' || !authHeader.trim()) {
    return false;
  }

  const trimmed = authHeader.trim();
  if (hasBearer && /^Bearer\s+/i.test(trimmed)) {
    const providedToken = trimmed.replace(/^Bearer\s+/i, '').trim();
    if (providedToken.length > 0 && safeEqualString(providedToken, opts.token)) {
      return true;
    }
  }

  if (hasBasic && /^Basic\s+/i.test(trimmed)) {
    const encoded = trimmed.replace(/^Basic\s+/i, '').trim();
    try {
      const decoded = Buffer.from(encoded, 'base64').toString('utf8');
      const colonIdx = decoded.indexOf(':');
      if (colonIdx >= 0) {
        const providedUser = decoded.slice(0, colonIdx);
        const providedPass = decoded.slice(colonIdx + 1);
        const userOk = safeEqualString(providedUser, opts.user);
        const passOk = safeEqualString(providedPass, opts.pass);
        if (userOk && passOk) {
          return true;
        }
      }
    } catch {
      return false;
    }
  }

  return false;
}

function setCorsHeaders(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, Range');
  res.setHeader(
    'Access-Control-Expose-Headers',
    'Content-Length, Content-Range, Accept-Ranges, ETag'
  );
  res.setHeader('Access-Control-Max-Age', '86400');
}

function sendJsonError(res, statusCode, message, extraHeaders = {}) {
  const body = JSON.stringify({ error: message });
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body, 'utf8'),
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}

/**
 * 严格路由映射：仅允许 `/catalog.json`、`/covers.json`、`/books/<ascii>.epub` 与 `/covers/<ascii>.(jpg|jpeg|png|webp)`，
 * 并做 resolve 边界二次确认，杜绝路径穿越。
 */
export function resolveAllowedFile(distDir, rawUrlPath) {
  const raw = rawUrlPath || '/';
  // 在 URL 规范化前先拒绝任何 `..`、反斜杠或编码穿越特征
  if (
    raw.includes('..') ||
    raw.includes('\\') ||
    /%2e|%2f|%5c/i.test(raw)
  ) {
    return null;
  }

  let pathname;
  try {
    const parsed = new URL(raw, 'http://localhost');
    pathname = parsed.pathname;
  } catch {
    return null;
  }

  if (pathname.includes('..') || pathname.includes('\\')) {
    return null;
  }

  let relPath = null;
  let contentType = 'application/octet-stream';
  let cacheControl = 'private, max-age=300';

  if (pathname === '/catalog.json') {
    relPath = 'catalog.json';
    contentType = 'application/json; charset=utf-8';
    cacheControl = 'private, max-age=60';
  } else if (pathname === '/covers.json') {
    relPath = 'covers.json';
    contentType = 'application/json; charset=utf-8';
    cacheControl = 'private, max-age=60';
  } else {
    const epubMatch = ALLOWED_EPUB_ROUTE.exec(pathname);
    if (epubMatch) {
      const safeName = epubMatch[1];
      if (!safeName.includes('..')) {
        relPath = path.join('books', safeName);
        contentType = 'application/epub+zip';
        cacheControl = 'private, max-age=86400';
      }
    } else {
      const coverMatch = ALLOWED_COVER_ROUTE.exec(pathname);
      if (coverMatch) {
        const safeName = coverMatch[1];
        if (!safeName.includes('..')) {
          relPath = path.join('covers', safeName);
          contentType = resolveCoverContentType(safeName);
          cacheControl = 'private, max-age=86400';
        }
      }
    }
  }

  if (!relPath) {
    return null;
  }

  const rootResolved = path.resolve(distDir);
  const fullPath = path.resolve(rootResolved, relPath);
  if (
    fullPath !== rootResolved &&
    !fullPath.startsWith(`${rootResolved}${path.sep}`)
  ) {
    return null;
  }

  return { fullPath, contentType, cacheControl, pathname };
}

function parseByteRange(rangeHeader, totalSize) {
  if (typeof rangeHeader !== 'string') return null;
  const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
  if (!match) return { invalid: true };

  const startStr = match[1];
  const endStr = match[2];
  let start;
  let end;

  if (startStr === '' && endStr === '') {
    return { invalid: true };
  }
  if (startStr === '') {
    const suffixLen = Number.parseInt(endStr, 10);
    if (!Number.isFinite(suffixLen) || suffixLen <= 0) return { invalid: true };
    start = Math.max(0, totalSize - suffixLen);
    end = totalSize - 1;
  } else {
    start = Number.parseInt(startStr, 10);
    end = endStr === '' ? totalSize - 1 : Number.parseInt(endStr, 10);
  }

  if (
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    start < 0 ||
    end < start ||
    start >= totalSize
  ) {
    return { invalid: true };
  }

  return {
    invalid: false,
    start,
    end: Math.min(end, totalSize - 1),
  };
}

// Without a secret the local developer server is usable only from the
// loopback interface and local browser origins. A proxy must use auth.
const isLocalHost = host => ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(host?.toLowerCase());
function isLocalPreview(req) {
  const peer = req.socket.remoteAddress;
  if (!isLocalHost(peer) && peer !== '::ffff:127.0.0.1') return false;
  if (!/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(req.headers.host || '')) return false;
  if (req.headers.origin == null) return true;
  try {
    const origin = new URL(req.headers.origin);
    return (origin.protocol === 'http:' || origin.protocol === 'https:') && isLocalHost(origin.hostname);
  } catch {
    return false;
  }
}

export function createBookSourceServer(opts) {
  const basic = Boolean(opts.user?.trim() && opts.pass?.trim());
  if (((opts.user || opts.pass) && !basic) || opts.user?.includes(':')) {
    throw new Error('请同时配置 Basic 用户名和密码，用户名不能含冒号。');
  }
  if (opts.token && /\s/.test(opts.token)) throw new Error('访问令牌不能包含空白。');
  const localPreview = !opts.token && !basic;
  if (localPreview && !isLocalHost(opts.host ?? '127.0.0.1')) {
    throw new Error('免鉴权模式仅支持本机预览。请用 BOOK_SOURCE_TOKEN 保护共享书源。');
  }
  return http.createServer((req, res) => {
    if (localPreview && !isLocalPreview(req)) {
      sendJsonError(res, 403, '未设置访问凭证，仅限本机预览。');
      return;
    }
    setCorsHeaders(res);
    res.setHeader('Vary', localPreview ? 'Origin' : 'Authorization');

    const method = (req.method || 'GET').toUpperCase();
    const requestUrl = req.url || '/';

    if (method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    if (method !== 'GET' && method !== 'HEAD') {
      sendJsonError(res, 405, '仅支持 GET / HEAD / OPTIONS 请求');
      return;
    }

    if (!verifyAuthorization(req.headers.authorization, opts)) {
      const challenge = opts.token ? 'Bearer realm="LumiTalk Book Source"' : 'Basic realm="LumiTalk Book Source"';
      sendJsonError(res, 401, '未授权访问：请检查书源访问凭证（Bearer Token 或 Basic 账号密码）', {
        'WWW-Authenticate': challenge,
      });
      console.log(`[serve-book-source] 401 ${method} ${requestUrl.split('?')[0]}`);
      return;
    }

    const target = resolveAllowedFile(opts.dir, requestUrl);
    if (!target) {
      sendJsonError(
        res,
        404,
        '仅允许访问 /catalog.json、/covers.json、/books/<ascii>.epub 与 /covers/<ascii>.(jpg|jpeg|png|webp)'
      );
      console.log(`[serve-book-source] 404 ${method} ${requestUrl.split('?')[0]}`);
      return;
    }

    let stat;
    try {
      const root = fs.realpathSync(opts.dir);
      const real = fs.realpathSync(target.fullPath);
      const rel = path.relative(root, real);
      if (path.isAbsolute(rel) || rel === '..' || rel.startsWith('..' + path.sep)) {
        sendJsonError(res, 404, '目标文件不存在');
        return;
      }
      stat = fs.statSync(real);
      if (!stat.isFile()) {
        sendJsonError(res, 404, '目标文件不存在');
        return;
      }
    } catch {
      sendJsonError(res, 404, '目标文件不存在');
      console.log(`[serve-book-source] 404 ${method} ${target.pathname}`);
      return;
    }

    const totalSize = stat.size;
    const etag = `W/"${totalSize}-${Math.floor(stat.mtimeMs)}"`;
    const baseHeaders = {
      'Content-Type': target.contentType,
      'Cache-Control': target.cacheControl,
      'Accept-Ranges': 'bytes',
      ETag: etag,
      'X-Content-Type-Options': 'nosniff',
    };

    const rangeHeader = req.headers.range;
    if (rangeHeader) {
      const parsedRange = parseByteRange(rangeHeader, totalSize);
      if (parsedRange?.invalid) {
        res.writeHead(416, {
          ...baseHeaders,
          'Content-Range': `bytes */${totalSize}`,
        });
        res.end();
        return;
      }

      const { start, end } = parsedRange;
      const chunkLen = end - start + 1;
      res.writeHead(206, {
        ...baseHeaders,
        'Content-Length': chunkLen,
        'Content-Range': `bytes ${start}-${end}/${totalSize}`,
      });
      console.log(`[serve-book-source] 206 ${method} ${target.pathname} (${start}-${end}/${totalSize})`);
      if (method === 'HEAD') {
        res.end();
        return;
      }
      const stream = fs.createReadStream(target.fullPath, { start, end });
      stream.on('error', () => {
        if (!res.headersSent) {
          sendJsonError(res, 500, '读取文件失败');
        } else {
          res.destroy();
        }
      });
      stream.pipe(res);
      return;
    }

    res.writeHead(200, {
      ...baseHeaders,
      'Content-Length': totalSize,
    });
    console.log(`[serve-book-source] 200 ${method} ${target.pathname} (${totalSize} bytes)`);

    if (method === 'HEAD') {
      res.end();
      return;
    }

    const stream = fs.createReadStream(target.fullPath);
    stream.on('error', () => {
      if (!res.headersSent) {
        sendJsonError(res, 500, '读取文件失败');
      } else {
        res.destroy();
      }
    });
    stream.pipe(res);
  });
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!fs.existsSync(opts.dir) || !fs.statSync(opts.dir).isDirectory()) {
    throw new Error(`书源输出目录不存在: ${opts.dir}（请先运行 npm run book-source:pack 生成 catalog.json）`);
  }

  const catalogFile = path.join(opts.dir, 'catalog.json');
  if (!fs.existsSync(catalogFile)) {
    console.warn(`[serve-book-source] 提醒：${catalogFile} 尚未存在，请求 /catalog.json 将返回 404。`);
  }

  const authModes = [];
  if (opts.token) authModes.push('Bearer Token（已启用，日志绝不回显明文）');
  if (opts.user || opts.pass) authModes.push('Basic Auth（已启用，日志绝不回显明文）');

  const server = createBookSourceServer(opts);
  server.listen(opts.port, opts.host, () => {
    const addr = server.address();
    const actualPort = typeof addr === 'object' && addr ? addr.port : opts.port;
    const displayHost = opts.host === '0.0.0.0' ? '127.0.0.1' : opts.host;
    console.log(`[serve-book-source] 晴语私有书源服务已启动`);
    console.log(`  目录: ${opts.dir}`);
    console.log(`  地址: http://${displayHost}:${actualPort}/catalog.json`);
    if (authModes.length > 0) {
      console.log(`  鉴权: ${authModes.join(' + ')}`);
    } else {
      console.warn(
        '  免鉴权预览仅限本机。对外共享请设置 BOOK_SOURCE_TOKEN 并配置 HTTPS 代理。'
      );
    }
  });

  const shutdown = () => {
    console.log('\n[serve-book-source] 正在优雅关闭服务...');
    server.close(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

const isDirectCli =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === path.resolve(__filename);

if (isDirectCli) {
  main();
}
