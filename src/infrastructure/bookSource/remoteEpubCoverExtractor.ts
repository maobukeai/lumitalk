import { inflateRawBytes } from '../documents/documentParser';
import { isGitHubRawEpubUrl } from './githubEpubTreeParser';

const TAIL_PROBE_BYTES = 65_536;
const MAX_CD_BYTES = 512 * 1024;
const MAX_OPF_BYTES = 256 * 1024;
const MAX_COVER_BYTES = 5 * 1024 * 1024;
const MIN_COVER_BYTES = 1_024;
const REQUEST_TIMEOUT_MS = 10_000;
const MEMORY_CACHE_LIMIT = 180;
const STORAGE_CACHE_LIMIT = 36;
const STORAGE_MAX_URI_LEN = 220_000;
const STORAGE_KEY = 'lumitalk:remote_epub_covers_v1';

const ZIP_EOCD_SIG = 0x06054b50;
const ZIP_CD_SIG = 0x02014b50;
const ZIP_LOCAL_SIG = 0x04034b50;

export interface RemoteZipEntry {
  readonly name: string;
  readonly compressionMethod: number;
  readonly compressedSize: number;
  readonly uncompressedSize: number;
  readonly localHeaderOffset: number;
}

export type RemoteEpubFetchLike = (
  input: string,
  init?: RequestInit
) => Promise<Response>;

const coverMemoryCache = new Map<string, string | null>();
const coverInFlight = new Map<string, Promise<string | null>>();
let storageLoaded = false;

function ensureStorageLoaded(): void {
  if (storageLoaded) return;
  storageLoaded = true;
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') return;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Record<string, unknown> | null;
    if (!parsed || typeof parsed !== 'object') return;
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'string' && /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(v)) {
        coverMemoryCache.set(k, v);
      }
    }
  } catch {
    // ignore corrupted cache
  }
}

function persistCoverToStorage(url: string, dataUri: string): void {
  if (dataUri.length > STORAGE_MAX_URI_LEN) return;
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') return;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    const map: Record<string, string> = raw ? (JSON.parse(raw) as Record<string, string>) : {};
    delete map[url];
    map[url] = dataUri;
    const keys = Object.keys(map);
    if (keys.length > STORAGE_CACHE_LIMIT) {
      for (const oldKey of keys.slice(0, keys.length - STORAGE_CACHE_LIMIT)) {
        delete map[oldKey];
      }
    }
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore quota exceeded
  }
}

function setMemoryCache(url: string, value: string | null): void {
  if (coverMemoryCache.size >= MEMORY_CACHE_LIMIT && !coverMemoryCache.has(url)) {
    const oldest = coverMemoryCache.keys().next().value;
    if (oldest !== undefined) coverMemoryCache.delete(oldest);
  }
  coverMemoryCache.set(url, value);
}

export function getCachedRemoteEpubCover(url: string): string | null | undefined {
  ensureStorageLoaded();
  return coverMemoryCache.get(url);
}

export function isRemoteEpubCoverEligibleUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return false;
    return isGitHubRawEpubUrl(parsed);
  } catch {
    return false;
  }
}

function readUint16LE(bytes: Uint8Array, offset: number): number {
  return bytes[offset]! | (bytes[offset + 1]! << 8);
}

function readUint32LE(bytes: Uint8Array, offset: number): number {
  return (
    (bytes[offset]! |
      (bytes[offset + 1]! << 8) |
      (bytes[offset + 2]! << 16) |
      (bytes[offset + 3]! << 24)) >>>
    0
  );
}

export function findZipEocd(tail: Uint8Array): {
  cdSize: number;
  cdOffset: number;
  eocdPos: number;
} | null {
  if (tail.byteLength < 22) return null;
  const minPos = Math.max(0, tail.byteLength - 65_557);
  for (let i = tail.byteLength - 22; i >= minPos; i -= 1) {
    if (readUint32LE(tail, i) === ZIP_EOCD_SIG) {
      const commentLen = readUint16LE(tail, i + 20);
      if (i + 22 + commentLen <= tail.byteLength) {
        const cdSize = readUint32LE(tail, i + 12);
        const cdOffset = readUint32LE(tail, i + 16);
        // Reject ZIP64 sentinel (0xFFFFFFFF)
        if (cdSize === 0xffffffff || cdOffset === 0xffffffff) return null;
        return { cdSize, cdOffset, eocdPos: i };
      }
    }
  }
  return null;
}

export function parseZipCentralDirectory(cdBytes: Uint8Array): RemoteZipEntry[] {
  const entries: RemoteZipEntry[] = [];
  const decoder = new TextDecoder('utf-8', { fatal: false });
  let offset = 0;
  while (offset + 46 <= cdBytes.byteLength && entries.length < 5_000) {
    if (readUint32LE(cdBytes, offset) !== ZIP_CD_SIG) break;
    const compressionMethod = readUint16LE(cdBytes, offset + 10);
    const compressedSize = readUint32LE(cdBytes, offset + 20);
    const uncompressedSize = readUint32LE(cdBytes, offset + 24);
    const nameLen = readUint16LE(cdBytes, offset + 28);
    const extraLen = readUint16LE(cdBytes, offset + 30);
    const commentLen = readUint16LE(cdBytes, offset + 32);
    const localHeaderOffset = readUint32LE(cdBytes, offset + 42);
    const nameEnd = offset + 46 + nameLen;
    const nextOffset = nameEnd + extraLen + commentLen;
    if (nextOffset > cdBytes.byteLength) break;
    const name = decoder.decode(cdBytes.subarray(offset + 46, nameEnd));
    entries.push({
      name,
      compressionMethod,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
    });
    offset = nextOffset;
  }
  return entries;
}

function isSupportedImagePath(name: string): boolean {
  return /\.(?:jpe?g|png|webp)$/i.test(name);
}

function isUsableCoverEntry(entry: RemoteZipEntry): boolean {
  if (!isSupportedImagePath(entry.name)) return false;
  if (entry.compressionMethod !== 0 && entry.compressionMethod !== 8) return false;
  const size = entry.uncompressedSize || entry.compressedSize;
  return size >= MIN_COVER_BYTES && size <= MAX_COVER_BYTES && entry.compressedSize <= MAX_COVER_BYTES;
}

function resolveRelativePath(baseFilePath: string, href: string): string {
  const cleanHref = href.split('#')[0]!.split('?')[0]!;
  let decoded = cleanHref;
  try {
    decoded = decodeURIComponent(cleanHref);
  } catch {
    // keep raw
  }
  const baseParts = baseFilePath.split('/').slice(0, -1);
  for (const seg of decoded.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') baseParts.pop();
    else baseParts.push(seg);
  }
  return baseParts.join('/');
}

export function extractCoverHrefFromOpf(opfXml: string): string | null {
  const manifestById = new Map<string, { href: string; mediaType: string; properties: string }>();
  const itemRegex = /<item\b([^>]+?)\/?>/gi;
  let match: RegExpExecArray | null;
  while ((match = itemRegex.exec(opfXml)) !== null) {
    const attrs = match[1] ?? '';
    const id = /\bid\s*=\s*["']([^"']+)["']/i.exec(attrs)?.[1]?.trim() ?? '';
    const href = /\bhref\s*=\s*["']([^"']+)["']/i.exec(attrs)?.[1]?.trim() ?? '';
    const mediaType = /\bmedia-type\s*=\s*["']([^"']+)["']/i.exec(attrs)?.[1]?.trim().toLowerCase() ?? '';
    const properties = /\bproperties\s*=\s*["']([^"']+)["']/i.exec(attrs)?.[1]?.trim().toLowerCase() ?? '';
    if (!href) continue;
    if (id) manifestById.set(id, { href, mediaType, properties });
    // Priority 1: EPUB 3 cover-image property
    if (properties.split(/\s+/).includes('cover-image') && (mediaType.startsWith('image/') || isSupportedImagePath(href))) {
      return href;
    }
  }

  // Priority 2: EPUB 2 <meta name="cover" content="..." />
  const metaRegex = /<meta\b([^>]+?)\/?>/gi;
  while ((match = metaRegex.exec(opfXml)) !== null) {
    const attrs = match[1] ?? '';
    const name = /\bname\s*=\s*["']([^"']+)["']/i.exec(attrs)?.[1]?.trim().toLowerCase();
    if (name !== 'cover') continue;
    const content = /\bcontent\s*=\s*["']([^"']+)["']/i.exec(attrs)?.[1]?.trim();
    if (!content) continue;
    const item = manifestById.get(content);
    if (item && (item.mediaType.startsWith('image/') || isSupportedImagePath(item.href))) {
      return item.href;
    }
    if (isSupportedImagePath(content)) return content;
  }

  // Priority 3: manifest item with cover in id or href
  for (const [id, item] of manifestById.entries()) {
    if ((item.mediaType.startsWith('image/') || isSupportedImagePath(item.href)) && /cover/i.test(`${id} ${item.href}`)) {
      return item.href;
    }
  }

  return null;
}

function detectImageMime(bytes: Uint8Array): 'image/jpeg' | 'image/png' | 'image/webp' | null {
  if (bytes.byteLength < 12) return null;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
  }
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.byteLength));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function parseContentRange(header: string | null): { start: number; end: number; total: number } | null {
  if (!header) return null;
  const match = /^bytes\s+(\d+)-(\d+)\/(\d+)$/i.exec(header.trim());
  if (!match) return null;
  const start = Number(match[1]);
  const end = Number(match[2]);
  const total = Number(match[3]);
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || !Number.isSafeInteger(total)) {
    return null;
  }
  return { start, end, total };
}

function resolveRangeFetchUrl(rawUrl: string): string {
  if (
    typeof window !== 'undefined' &&
    window.location?.origin &&
    /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)(:\d+)?$/i.test(window.location.origin) &&
    /^https:\/\//i.test(rawUrl)
  ) {
    return `${window.location.origin}/__dev_opds_proxy?url=${encodeURIComponent(rawUrl)}&redirect=error`;
  }
  return rawUrl;
}

async function fetchRangeBytes(
  url: string,
  rangeHeader: string,
  fetchFn: RemoteEpubFetchLike,
  signal?: AbortSignal,
  maxBytes = MAX_COVER_BYTES,
  useLocalProxy = false
): Promise<{
  bytes: Uint8Array;
  contentRange: { start: number; end: number; total: number } | null;
  status: number;
} | null> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  const onOuterAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) {
      clearTimeout(timeout);
      return null;
    }
    signal.addEventListener('abort', onOuterAbort, { once: true });
  }
  try {
    const targetUrl = useLocalProxy ? resolveRangeFetchUrl(url) : url;
    const res = await fetchFn(targetUrl, {
      method: 'GET',
      headers: { Range: rangeHeader },
      credentials: 'omit',
      redirect: 'error',
      signal: controller.signal,
    });
    if (res.status === 416) {
      return { bytes: new Uint8Array(0), contentRange: null, status: 416 };
    }
    if (res.status !== 206 && res.status !== 200) return null;
    const contentRange = res.status === 206 ? parseContentRange(res.headers.get('content-range')) : null;
    const declaredLen = Number(res.headers.get('content-length') ?? '0');
    if (declaredLen > maxBytes + 4096) return null;
    const buf = await res.arrayBuffer();
    if (buf.byteLength > maxBytes + 4096) return null;
    return { bytes: new Uint8Array(buf), contentRange, status: res.status };
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', onOuterAbort);
  }
}

async function readZipEntryBytes(
  url: string,
  entry: RemoteZipEntry,
  fetchFn: RemoteEpubFetchLike,
  signal?: AbortSignal,
  maxBytes = MAX_COVER_BYTES,
  useLocalProxy = false
): Promise<Uint8Array | null> {
  if (entry.compressedSize > maxBytes || entry.uncompressedSize > maxBytes) return null;
  // Local header is 30 bytes + filename + extra field (typically <= 512 bytes)
  const nameBytesLen = new TextEncoder().encode(entry.name).byteLength;
  const fetchEnd = entry.localHeaderOffset + 30 + nameBytesLen + 512 + entry.compressedSize - 1;
  const fetched = await fetchRangeBytes(
    url,
    `bytes=${entry.localHeaderOffset}-${fetchEnd}`,
    fetchFn,
    signal,
    maxBytes + 4096,
    useLocalProxy
  );
  if (!fetched || fetched.bytes.byteLength < 30) return null;
  if (readUint32LE(fetched.bytes, 0) !== ZIP_LOCAL_SIG) return null;
  const localNameLen = readUint16LE(fetched.bytes, 26);
  const localExtraLen = readUint16LE(fetched.bytes, 28);
  const dataStart = 30 + localNameLen + localExtraLen;
  const dataEnd = dataStart + entry.compressedSize;
  if (dataEnd > fetched.bytes.byteLength) return null;
  const payload = fetched.bytes.subarray(dataStart, dataEnd);
  if (entry.compressionMethod === 0) return payload;
  if (entry.compressionMethod === 8) {
    try {
      return await inflateRawBytes(payload, maxBytes);
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * 通过 HTTP Range 局部读取远端 EPUB（ZIP）的中央目录与封面条目，
 * 无需下载整本数十 MB 的电子书即可快速提取真实内嵌封面（通常仅消耗 30~150 KB 流量）。
 */
export async function extractRemoteEpubCover(
  rawUrl: string,
  options?: {
    fetchImpl?: RemoteEpubFetchLike;
    signal?: AbortSignal;
    skipCache?: boolean;
  }
): Promise<string | null> {
  const url = rawUrl.trim();
  if (!isRemoteEpubCoverEligibleUrl(url)) return null;

  const useCache = !options?.fetchImpl && !options?.skipCache;
  if (useCache) {
    const cached = getCachedRemoteEpubCover(url);
    if (cached !== undefined) return cached;
    const active = coverInFlight.get(url);
    if (active) return active;
  }

  const fetchFn: RemoteEpubFetchLike =
    options?.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  const useLocalProxy = !options?.fetchImpl;

  const task = (async (): Promise<string | null> => {
    try {
      let tailRes = await fetchRangeBytes(
        url,
        `bytes=-${TAIL_PROBE_BYTES}`,
        fetchFn,
        options?.signal,
        TAIL_PROBE_BYTES + 1024,
        useLocalProxy
      );
      if (tailRes?.status === 416) {
        // File is smaller than TAIL_PROBE_BYTES (< 64KB): fetch from byte 0
        tailRes = await fetchRangeBytes(
          url,
          `bytes=0-${TAIL_PROBE_BYTES - 1}`,
          fetchFn,
          options?.signal,
          TAIL_PROBE_BYTES + 1024,
          useLocalProxy
        );
      }
      if (!tailRes || tailRes.bytes.byteLength < 22) return null;

      const eocd = findZipEocd(tailRes.bytes);
      if (!eocd || eocd.cdSize <= 0 || eocd.cdSize > MAX_CD_BYTES) return null;

      let cdBytes: Uint8Array;
      const tailStart = tailRes.contentRange
        ? tailRes.contentRange.start
        : 0;
      const cdRelativeStart = eocd.cdOffset - tailStart;
      if (cdRelativeStart >= 0 && cdRelativeStart + eocd.cdSize <= tailRes.bytes.byteLength) {
        cdBytes = tailRes.bytes.subarray(cdRelativeStart, cdRelativeStart + eocd.cdSize);
      } else {
        const cdRes = await fetchRangeBytes(
          url,
          `bytes=${eocd.cdOffset}-${eocd.cdOffset + eocd.cdSize - 1}`,
          fetchFn,
          options?.signal,
          MAX_CD_BYTES,
          useLocalProxy
        );
        if (!cdRes || cdRes.bytes.byteLength < eocd.cdSize) return null;
        cdBytes = cdRes.bytes.subarray(0, eocd.cdSize);
      }

      const entries = parseZipCentralDirectory(cdBytes);
      if (entries.length === 0) return null;

      const entryByLowerName = new Map<string, RemoteZipEntry>();
      for (const e of entries) {
        entryByLowerName.set(e.name.toLowerCase(), e);
      }

      // 1. 直接命中常见封面文件名（零 OPF 额外往返）
      let coverEntry: RemoteZipEntry | undefined = entries.find(
        (e) =>
          isUsableCoverEntry(e) &&
          /(?:^|\/)(?:cover|front[-_]?cover|book[-_]?cover|title[-_]?page)\.(?:jpe?g|png|webp)$/i.test(e.name)
      );

      // 2. 读取 .opf 清单精准定位 <meta name="cover"> / properties="cover-image"
      if (!coverEntry) {
        const opfEntry = entries.find(
          (e) =>
            /\.opf$/i.test(e.name) &&
            (e.compressionMethod === 0 || e.compressionMethod === 8) &&
            e.compressedSize > 0 &&
            e.compressedSize <= MAX_OPF_BYTES &&
            e.uncompressedSize <= MAX_OPF_BYTES
        );
        if (opfEntry) {
          const opfBytes = await readZipEntryBytes(
            url,
            opfEntry,
            fetchFn,
            options?.signal,
            MAX_OPF_BYTES,
            useLocalProxy
          );
          if (opfBytes) {
            const opfXml = new TextDecoder('utf-8', { fatal: false }).decode(opfBytes);
            const coverHref = extractCoverHrefFromOpf(opfXml);
            if (coverHref) {
              const resolved = resolveRelativePath(opfEntry.name, coverHref);
              const candidate =
                entryByLowerName.get(resolved.toLowerCase()) ??
                entryByLowerName.get(coverHref.replace(/^\/+/, '').toLowerCase());
              if (candidate && isUsableCoverEntry(candidate)) {
                coverEntry = candidate;
              }
            }
          }
        }
      }

      // 3. 兜底：若文件名包含 cover 字样（如 cover_01.jpg）
      if (!coverEntry) {
        coverEntry = entries.find(
          (e) => isUsableCoverEntry(e) && /cover/i.test(e.name)
        );
      }

      if (!coverEntry) return null;

      const coverBytes = await readZipEntryBytes(
        url,
        coverEntry,
        fetchFn,
        options?.signal,
        MAX_COVER_BYTES,
        useLocalProxy
      );
      if (!coverBytes || coverBytes.byteLength < MIN_COVER_BYTES) return null;

      const mime = detectImageMime(coverBytes);
      if (!mime) return null;

      const dataUri = `data:${mime};base64,${bytesToBase64(coverBytes)}`;
      if (useCache) {
        setMemoryCache(url, dataUri);
        persistCoverToStorage(url, dataUri);
      }
      return dataUri;
    } catch {
      return null;
    }
  })();

  if (useCache) {
    coverInFlight.set(url, task);
    void task.then((result) => {
      coverInFlight.delete(url);
      if (result === null && !options?.signal?.aborted) {
        setMemoryCache(url, null);
      }
    });
  }

  return task;
}
