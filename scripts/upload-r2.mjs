#!/usr/bin/env node
/**
 * 晴语（LumiTalk）零依赖 Cloudflare R2 并发安全上传脚本（AWS Signature V4）
 *
 * 用途：
 * - 将 `book-source-dist/` 下的 `covers/*`、`books/*.epub`、`covers.json` 与 `catalog.json` 并发上传至 Cloudflare R2 桶。
 * - 安全原子发布顺序：先并发上传全部 `covers/*` 与变更的 `books/*`，全部成功后**最后**再上传 `covers.json` 与 `catalog.json`。
 * - 精准变更检测：通过 ListObjectsV2 同时比对 `<Size>` 与 `<ETag>`（单段上传 MD5），修复同大小不同内容漏传；`covers.json` 与 `catalog.json` 始终上传最新版本。
 * - 严格从环境变量或本地 gitignored `.env.local` 读取凭证，绝不硬编码或打印任何 Secret！
 *
 * 所需环境变量（二选一，可在当前终端设置或写入项目根目录 `.env.local`，绝不提交到 Git）：
 *   方式 1（Cloudflare API Token，推荐）：
 *     CLOUDFLARE_ACCOUNT_ID=<account-id>
 *     CLOUDFLARE_API_TOKEN=<cfut_...>
 *     R2_BUCKET=lumitalk-private-books
 *   方式 2（R2 S3 兼容密钥）：
 *     R2_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com
 *     R2_BUCKET=lumitalk-private-books
 *     R2_ACCESS_KEY_ID=<your-access-key-id>
 *     R2_SECRET_ACCESS_KEY=<your-secret-access-key>
 *
 * 可选参数：
 *   --dir <path>         待上传目录（默认 ./book-source-dist）
 *   --concurrency <num>  并发数（默认 8，范围 1..16）
 *   --force              强制重新上传（跳过 Size + ETag/MD5 增量检测）
 *   --dry-run            仅列出待上传文件统计，不发起网络请求
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);

function loadDotEnvLocal(envFilePath) {
  if (!fs.existsSync(envFilePath)) return;
  const raw = fs.readFileSync(envFilePath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let val = trimmed.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (key && !(key in process.env)) {
      process.env[key] = val;
    }
  }
}

export function parseCliArgs(argv, cwd = process.cwd()) {
  const opts = {
    dir: path.resolve(cwd, 'book-source-dist'),
    concurrency: 8,
    force: false,
    dryRun: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dir' && argv[i + 1]) {
      opts.dir = path.resolve(cwd, argv[++i]);
    } else if (arg.startsWith('--dir=')) {
      opts.dir = path.resolve(cwd, arg.slice('--dir='.length));
    } else if (arg === '--concurrency' && argv[i + 1]) {
      const n = Number(argv[++i]);
      if (Number.isFinite(n) && n >= 1 && n <= 16) {
        opts.concurrency = Math.floor(n);
      }
    } else if (arg.startsWith('--concurrency=')) {
      const n = Number(arg.slice('--concurrency='.length));
      if (Number.isFinite(n) && n >= 1 && n <= 16) {
        opts.concurrency = Math.floor(n);
      }
    } else if (arg === '--force') {
      opts.force = true;
    } else if (arg === '--dry-run') {
      opts.dryRun = true;
    }
  }
  return opts;
}

function sha256Hex(data) {
  return crypto.createHash('sha256').update(data).digest('hex');
}

export function md5Hex(data) {
  return crypto.createHash('md5').update(data).digest('hex');
}

export function fileMd5Hex(absPath) {
  return md5Hex(fs.readFileSync(absPath));
}

function decodeXmlEntities(text) {
  return String(text ?? '')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&');
}

export function normalizeEtag(rawEtag) {
  if (typeof rawEtag !== 'string') return null;
  const cleaned = decodeXmlEntities(rawEtag)
    .trim()
    .replace(/^W\//i, '')
    .replace(/^"+|"+$/g, '')
    .toLowerCase();
  return cleaned.length > 0 ? cleaned : null;
}

export function parseS3ListObjectsXml(xml) {
  const objects = new Map();
  const itemRegex = /<Contents>([\s\S]*?)<\/Contents>/g;
  let m;
  while ((m = itemRegex.exec(xml)) !== null) {
    const block = m[1];
    const keyMatch = /<Key>([\s\S]*?)<\/Key>/.exec(block);
    const sizeMatch = /<Size>(\d+)<\/Size>/.exec(block);
    const etagMatch = /<ETag>([\s\S]*?)<\/ETag>/.exec(block);
    if (keyMatch && sizeMatch) {
      const key = decodeXmlEntities(keyMatch[1]);
      objects.set(key, {
        size: Number(sizeMatch[1]),
        etag: etagMatch ? normalizeEtag(etagMatch[1]) : null,
      });
    }
  }
  const truncated = /<IsTruncated>true<\/IsTruncated>/i.test(xml);
  const nextMatch = /<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/.exec(xml);
  const nextContinuationToken = truncated && nextMatch ? decodeXmlEntities(nextMatch[1]) : '';
  return { objects, truncated, nextContinuationToken };
}

function resolveCoverContentType(fileName) {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  return 'image/jpeg';
}

function hmacSha256(key, data) {
  return crypto.createHmac('sha256', key).update(data).digest();
}

function encodeRfc3986Path(objectKey) {
  return objectKey
    .split('/')
    .map((seg) =>
      encodeURIComponent(seg).replace(
        /[!'()*]/g,
        (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`
      )
    )
    .join('/');
}

function signS3Request({
  method,
  endpointUrl,
  bucket,
  key,
  queryParams,
  accessKeyId,
  secretAccessKey,
  payloadHash,
  contentType,
  cacheControl,
}) {
  const base = new URL(endpointUrl);
  const host = base.host;
  const canonicalUri = key
    ? `/${encodeRfc3986Path(bucket)}/${encodeRfc3986Path(key)}`
    : `/${encodeRfc3986Path(bucket)}`;
  const queryEntries = Object.entries(queryParams || {})
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => [encodeRfc3986Path(k), encodeRfc3986Path(String(v))])
    .sort((a, b) => (a[0] === b[0] ? a[1].localeCompare(b[1]) : a[0].localeCompare(b[0])));
  const canonicalQueryString = queryEntries.map(([k, v]) => `${k}=${v}`).join('&');
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const region = 'auto';
  const service = 's3';

  const headerEntries = [
    ['host', host],
    ['x-amz-content-sha256', payloadHash],
    ['x-amz-date', amzDate],
  ];
  if (contentType) headerEntries.push(['content-type', contentType]);
  if (cacheControl) headerEntries.push(['cache-control', cacheControl]);
  headerEntries.sort((a, b) => a[0].localeCompare(b[0]));

  const canonicalHeaders = headerEntries
    .map(([k, v]) => `${k}:${String(v).trim()}\n`)
    .join('');
  const signedHeaders = headerEntries.map(([k]) => k).join(';');

  const canonicalRequest = [
    method,
    canonicalUri,
    canonicalQueryString,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const kDate = hmacSha256(`AWS4${secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, service);
  const kSigning = hmacSha256(kService, 'aws4_request');
  const signature = crypto
    .createHmac('sha256', kSigning)
    .update(stringToSign)
    .digest('hex');

  const authorization = `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const fetchHeaders = {
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
    Authorization: authorization,
  };
  if (contentType) fetchHeaders['Content-Type'] = contentType;
  if (cacheControl) fetchHeaders['Cache-Control'] = cacheControl;

  return {
    url: canonicalQueryString
      ? `${base.origin}${canonicalUri}?${canonicalQueryString}`
      : `${base.origin}${canonicalUri}`,
    headers: fetchHeaders,
  };
}

async function listExistingObjectsS3(cfg) {
  const existing = new Map();
  let continuationToken = '';
  const emptyHash = sha256Hex('');
  while (true) {
    let xml = '';
    let lastErr = null;
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      try {
        const req = signS3Request({
          method: 'GET',
          endpointUrl: cfg.endpoint,
          bucket: cfg.bucket,
          key: '',
          queryParams: {
            'list-type': '2',
            'max-keys': '1000',
            'continuation-token': continuationToken || undefined,
          },
          accessKeyId: cfg.accessKeyId,
          secretAccessKey: cfg.secretAccessKey,
          payloadHash: emptyHash,
        });
        const res = await fetch(req.url, { method: 'GET', headers: req.headers });
        if (!res.ok) {
          throw new Error(`ListObjectsV2 返回 HTTP ${res.status}`);
        }
        xml = await res.text();
        lastErr = null;
        break;
      } catch (err) {
        lastErr = err instanceof Error ? err : new Error(String(err));
        if (attempt < 4) await new Promise((r) => setTimeout(r, 800 * attempt));
      }
    }
    if (lastErr) throw lastErr;

    const parsed = parseS3ListObjectsXml(xml);
    for (const [k, meta] of parsed.objects.entries()) {
      existing.set(k, meta);
    }
    if (!parsed.truncated || !parsed.nextContinuationToken) break;
    continuationToken = parsed.nextContinuationToken;
  }
  return existing;
}

export function collectFilesToUpload(distDir) {
  const catalogPath = path.join(distDir, 'catalog.json');
  const coversIndexPath = path.join(distDir, 'covers.json');
  const booksDir = path.join(distDir, 'books');
  const coversDir = path.join(distDir, 'covers');
  if (!fs.existsSync(catalogPath)) {
    throw new Error(`未找到 ${catalogPath}，请先运行 npm run book-source:pack。`);
  }
  if (!fs.existsSync(booksDir)) {
    throw new Error(`未找到 ${booksDir}，请先运行 npm run book-source:pack。`);
  }

  const files = [];

  // 1. 封面资产 covers/*（先于目录索引上传）
  if (fs.existsSync(coversDir) && fs.statSync(coversDir).isDirectory()) {
    const coverNames = fs
      .readdirSync(coversDir)
      .filter((name) => /^[A-Za-z0-9][A-Za-z0-9._-]*\.(?:jpg|jpeg|png|webp)$/i.test(name))
      .sort();

    for (const name of coverNames) {
      const absPath = path.join(coversDir, name);
      const stat = fs.statSync(absPath);
      if (!stat.isFile()) continue;
      files.push({
        key: `covers/${name}`,
        absPath,
        size: stat.size,
        contentType: resolveCoverContentType(name),
        cacheControl: 'public, max-age=31536000, immutable',
        phase: 'asset',
        alwaysUpload: false,
      });
    }
  }

  // 2. 电子书资产 books/*.epub（先于目录索引上传）
  const epubNames = fs
    .readdirSync(booksDir)
    .filter((name) => /^[A-Za-z0-9][A-Za-z0-9._-]*\.epub$/i.test(name))
    .sort();

  for (const name of epubNames) {
    const absPath = path.join(booksDir, name);
    const stat = fs.statSync(absPath);
    if (!stat.isFile()) continue;
    files.push({
      key: `books/${name}`,
      absPath,
      size: stat.size,
      contentType: 'application/epub+zip',
      cacheControl: 'private, max-age=86400',
      phase: 'asset',
      alwaysUpload: false,
    });
  }

  // 3. 原子切换清单：全部 covers/* 与 books/* 就绪后再上传 covers.json 与 catalog.json（始终上传最新内容）
  if (fs.existsSync(coversIndexPath) && fs.statSync(coversIndexPath).isFile()) {
    const coversIndexStat = fs.statSync(coversIndexPath);
    files.push({
      key: 'covers.json',
      absPath: coversIndexPath,
      size: coversIndexStat.size,
      contentType: 'application/json; charset=utf-8',
      cacheControl: 'private, max-age=300',
      phase: 'manifest',
      alwaysUpload: true,
    });
  }

  const catalogStat = fs.statSync(catalogPath);
  files.push({
    key: 'catalog.json',
    absPath: catalogPath,
    size: catalogStat.size,
    contentType: 'application/json; charset=utf-8',
    cacheControl: 'private, max-age=300',
    phase: 'manifest',
    alwaysUpload: true,
  });

  return files;
}

export function splitUploadPhases(files) {
  const assetFiles = files.filter((f) => f.phase !== 'manifest');
  const manifestFiles = files.filter((f) => f.phase === 'manifest');
  return { assetFiles, manifestFiles };
}

/**
 * 精准增量变更判定（修复同大小不同内容漏传）：
 * - manifest（catalog.json / covers.json）或 `--force` 时始终上传；
 * - 远端不存在、字节数不同、缺少合法 32 位十六进制 MD5 ETag（含分段上传 ETag）、或本地 MD5 与远端 ETag 不一致时重新上传。
 */
export function shouldUploadAssetFile(file, remoteMeta, force = false) {
  if (force || file.alwaysUpload) return true;
  if (!remoteMeta) return true;
  if (remoteMeta.size !== file.size) return true;

  const remoteEtag = normalizeEtag(remoteMeta.etag);
  if (!remoteEtag || !/^[a-f0-9]{32}$/.test(remoteEtag)) {
    return true;
  }

  const localMd5 = (file.md5 ?? fileMd5Hex(file.absPath)).toLowerCase();
  return localMd5 !== remoteEtag;
}

async function headObjectSize(cfg, key) {
  const emptyHash = sha256Hex('');
  const req = signS3Request({
    method: 'HEAD',
    endpointUrl: cfg.endpoint,
    bucket: cfg.bucket,
    key,
    accessKeyId: cfg.accessKeyId,
    secretAccessKey: cfg.secretAccessKey,
    payloadHash: emptyHash,
  });
  const res = await fetch(req.url, { method: 'HEAD', headers: req.headers });
  if (res.status === 404) return null;
  if (!res.ok) {
    throw new Error(`HEAD ${key} 返回 HTTP ${res.status}`);
  }
  const len = Number(res.headers.get('content-length'));
  return Number.isFinite(len) ? len : -1;
}

async function putObjectWithRetry(cfg, file, maxAttempts = 5) {
  const body = fs.readFileSync(file.absPath);
  const payloadHash = sha256Hex(body);
  let lastErr = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const req = signS3Request({
        method: 'PUT',
        endpointUrl: cfg.endpoint,
        bucket: cfg.bucket,
        key: file.key,
        accessKeyId: cfg.accessKeyId,
        secretAccessKey: cfg.secretAccessKey,
        payloadHash,
        contentType: file.contentType,
        cacheControl: file.cacheControl,
      });
      const res = await fetch(req.url, {
        method: 'PUT',
        headers: req.headers,
        body,
      });
      if (res.ok) return;
      const errSnippet = (await res.text().catch(() => '')).slice(0, 200);
      lastErr = new Error(`PUT ${file.key} 失败 (HTTP ${res.status}): ${errSnippet}`);
      if (res.status < 500 && res.status !== 429) {
        lastErr.nonRetryable = true;
        throw lastErr;
      }
    } catch (err) {
      if (err && err.nonRetryable) {
        throw err;
      }
      lastErr = err instanceof Error ? err : new Error(String(err));
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 800 * attempt));
      }
    }
  }
  throw lastErr ?? new Error(`PUT ${file.key} 上传失败`);
}

async function listExistingObjectsCfApi(cfg) {
  const existing = new Map();
  let cursor = '';
  while (true) {
    const qs = new URLSearchParams({ limit: '1000' });
    if (cursor) qs.set('cursor', cursor);
    const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(cfg.accountId)}/r2/buckets/${encodeURIComponent(cfg.bucket)}/objects?${qs.toString()}`;
    const res = await fetch(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${cfg.apiToken}` },
    });
    if (!res.ok) {
      throw new Error(`列举 R2 对象失败 (HTTP ${res.status})`);
    }
    const json = await res.json();
    const list = Array.isArray(json.result) ? json.result : [];
    for (const item of list) {
      if (item && typeof item.key === 'string') {
        existing.set(item.key, {
          size: Number(item.size),
          etag: typeof item.etag === 'string' ? normalizeEtag(item.etag) : null,
        });
      }
    }
    const nextCursor = json.result_info?.cursor;
    if (!json.result_info?.is_truncated || !nextCursor) {
      break;
    }
    cursor = String(nextCursor);
  }
  return existing;
}

async function putObjectCfApiWithRetry(cfg, file, maxAttempts = 4) {
  const body = fs.readFileSync(file.absPath);
  const encodedKey = encodeRfc3986Path(file.key);
  const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(cfg.accountId)}/r2/buckets/${encodeURIComponent(cfg.bucket)}/objects/${encodedKey}`;
  let lastErr = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const res = await fetch(url, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${cfg.apiToken}`,
          'Content-Type': file.contentType,
          'Cache-Control': file.cacheControl,
        },
        body,
      });
      if (res.ok) return;
      const errSnippet = (await res.text().catch(() => '')).slice(0, 200);
      lastErr = new Error(`CF R2 PUT ${file.key} 失败 (HTTP ${res.status}): ${errSnippet}`);
      if (res.status < 500 && res.status !== 429) {
        lastErr.nonRetryable = true;
        throw lastErr;
      }
    } catch (err) {
      if (err && err.nonRetryable) {
        throw err;
      }
      lastErr = err instanceof Error ? err : new Error(String(err));
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 1000 * attempt));
      }
    }
  }
  throw lastErr ?? new Error(`CF R2 PUT ${file.key} 上传失败`);
}

async function main() {
  loadDotEnvLocal(path.resolve(process.cwd(), '.env.local'));
  const opts = parseCliArgs(process.argv.slice(2));
  const files = collectFilesToUpload(opts.dir);
  const totalBytes = files.reduce((sum, f) => sum + f.size, 0);

  const { assetFiles, manifestFiles } = splitUploadPhases(files);
  const coverCount = assetFiles.filter((f) => f.key.startsWith('covers/')).length;
  const bookCount = assetFiles.filter((f) => f.key.startsWith('books/')).length;

  console.log(
    `[upload-r2] 待同步文件: ${files.length} 个（封面 ${coverCount}，书籍 ${bookCount}，目录清单 ${manifestFiles.map((m) => m.key).join(' + ')}；总大小 ${(totalBytes / 1024 / 1024).toFixed(2)} MB）`
  );

  if (opts.dryRun) {
    console.log('[upload-r2] dry-run 模式结束，未发起网络请求。');
    return;
  }

  const bucket = (process.env.R2_BUCKET || '').trim();
  const cfToken = (process.env.CLOUDFLARE_API_TOKEN || '').trim();
  const cfAccountId = (process.env.CLOUDFLARE_ACCOUNT_ID || '').trim();
  const endpoint = (process.env.R2_ENDPOINT || '').trim();
  const accessKeyId = (process.env.R2_ACCESS_KEY_ID || '').trim();
  const secretAccessKey = (process.env.R2_SECRET_ACCESS_KEY || '').trim();

  const useCfApi = Boolean(cfToken && cfAccountId && bucket);
  const useS3Api = Boolean(!useCfApi && endpoint && bucket && accessKeyId && secretAccessKey);

  if (!useCfApi && !useS3Api) {
    console.error(
      '[upload-r2] 缺少 R2 环境变量：请配置 (CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_API_TOKEN + R2_BUCKET) 或 (R2_ENDPOINT + R2_BUCKET + R2_ACCESS_KEY_ID + R2_SECRET_ACCESS_KEY)。'
    );
    process.exit(1);
  }

  const cfg = useCfApi
    ? { mode: 'cf', accountId: cfAccountId, apiToken: cfToken, bucket }
    : { mode: 's3', endpoint, bucket, accessKeyId, secretAccessKey };

  const existingObjects = opts.force
    ? null
    : cfg.mode === 'cf'
      ? await listExistingObjectsCfApi(cfg)
      : await listExistingObjectsS3(cfg);

  if (existingObjects) {
    console.log(
      `[upload-r2] 远端已存在对象 ${existingObjects.size} 个，将比对字节数与 MD5(ETag) 精准跳过未变更资产。`
    );
  }

  let uploaded = 0;
  let skipped = 0;
  let failed = 0;
  let done = 0;
  let nextIdx = 0;
  const failedItems = [];
  const startedAt = Date.now();

  const runWorker = async () => {
    while (true) {
      const idx = nextIdx;
      nextIdx += 1;
      if (idx >= assetFiles.length) return;
      const file = assetFiles[idx];
      try {
        const remoteMeta = existingObjects?.get(file.key) ?? null;
        const shouldUpload = shouldUploadAssetFile(file, remoteMeta, opts.force);
        if (!shouldUpload) {
          skipped += 1;
        } else {
          if (cfg.mode === 'cf') {
            await putObjectCfApiWithRetry(cfg, file);
          } else {
            await putObjectWithRetry(cfg, file);
          }
          uploaded += 1;
        }
      } catch (err) {
        failed += 1;
        failedItems.push({
          key: file.key,
          message: err instanceof Error ? err.message : String(err),
        });
      } finally {
        done += 1;
        if (done % 25 === 0 || done === assetFiles.length) {
          const sec = ((Date.now() - startedAt) / 1000).toFixed(1);
          console.log(
            `[upload-r2] 资产进度 ${done}/${assetFiles.length}（新传 ${uploaded}，跳过 ${skipped}，失败 ${failed}，用时 ${sec}s）`
          );
        }
      }
    }
  };

  console.log(
    `[upload-r2] 开始通过 ${cfg.mode === 'cf' ? 'Cloudflare R2 REST API' : 'S3 SigV4 API'} 同步至桶「${bucket}」（并发 ${opts.concurrency}）...`
  );
  await Promise.all(Array.from({ length: opts.concurrency }, () => runWorker()));

  if (failed > 0) {
    console.error(
      `[upload-r2] 有 ${failed} 个资产上传失败，已中止发布，暂不更新 ${manifestFiles.map((m) => m.key).join(' / ')}：`
    );
    for (const item of failedItems.slice(0, 10)) {
      console.error(`  - ${item.key}: ${item.message}`);
    }
    process.exit(1);
  }

  // 全部 covers/* 与 books/* 成功后，原子顺序发布 covers.json -> catalog.json（始终上传最新内容）
  for (const manifestFile of manifestFiles) {
    if (cfg.mode === 'cf') {
      await putObjectCfApiWithRetry(cfg, manifestFile);
    } else {
      await putObjectWithRetry(cfg, manifestFile);
    }
    uploaded += 1;
  }

  const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(1);
  console.log(
    `[upload-r2] 全部完成！新传 ${uploaded} 个（含 ${manifestFiles.map((m) => m.key).join('、')}），跳过 ${skipped} 个，失败 0 个，总耗时 ${elapsedSec}s。`
  );
}

const isDirectCli =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === path.resolve(__filename);

if (isDirectCli) {
  main().catch((err) => {
    console.error(
      `[upload-r2] 执行异常：${err instanceof Error ? err.message : String(err)}`
    );
    process.exit(1);
  });
}
