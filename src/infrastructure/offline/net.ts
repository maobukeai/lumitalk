import { buildDevProxyUrl, getWebDevProxyOrigin } from '../video/macCmsClient';
import { DownloadIssue, ensureActive } from './model';
import { MAX_ASSET_BYTES, publicMediaUrl, type ByteRange } from './hls';

const BLOCK = 4 * 1024 * 1024;
const incomplete = () => new DownloadIssue('文件不完整，已停止保存。请重试或切换线路。');
export type FetchMedia = (url: string, init: RequestInit) => Promise<Response>;

interface TransferOptions {
  range?: ByteRange;
  referer?: string;
  playlist?: boolean;
  allowData?: boolean;
}

function timeoutGuard(signal: AbortSignal) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const reset = (paused = false) => {
    clearTimeout(timer);
    if (!paused) timer = setTimeout(abort, 35000);
  };
  signal.addEventListener('abort', abort);
  reset();
  return {
    controller, reset,
    done() {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      controller.abort();
    },
  };
}

async function* blocks(res: Response, tick: (paused?: boolean) => void): AsyncGenerator<Uint8Array> {
  if (!res.body?.getReader) {
    yield new Uint8Array(await res.arrayBuffer());
    return;
  }
  const reader = res.body.getReader();
  try {
    while (true) {
      tick();
      const part = await reader.read();
      if (part.done) return;
      if (part.value?.length) yield part.value;
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

function lengthOf(res: Response) {
  if (res.headers.get('content-encoding') && res.headers.get('content-encoding') !== 'identity') return 0;
  return Number(res.headers.get('content-length')) || 0;
}

function validateRange(res: Response, requested?: ByteRange) {
  if (res.status !== 206) return null;
  const match = /^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i.exec(res.headers.get('content-range') ?? '');
  if (!requested || !match) throw incomplete();
  const start = Number(match[1]), end = Number(match[2]), total = Number(match[3]);
  if (start !== requested.start || !Number.isSafeInteger(end) || end < start ||
      end + 1 - start > requested.length || (Number.isFinite(total) && end >= total)) throw incomplete();
  return { length: end + 1 - start, total };
}

// 只检查 ISO BMFF 最外层的盒子边界，跨分块仅保留最多 16 字节的头部。
// 流正常结束也可能是被截断的 200 响应，缺少 moov 或 mdat 的视频不能入库。
class Mp4Index {
  private header = new Uint8Array(16);
  private filled = 0;
  private skip = 0;
  private movie = false;
  private data = false;
  private first = true;

  read(bytes: Uint8Array) {
    let cursor = 0;
    while (cursor < bytes.length) {
      if (this.skip > 0) {
        const length = Math.min(this.skip, bytes.length - cursor);
        cursor += length;
        this.skip -= length;
        continue;
      }
      const view = new DataView(this.header.buffer);
      const width = this.filled >= 8 && view.getUint32(0) === 1 ? 16 : 8;
      const length = Math.min(width - this.filled, bytes.length - cursor);
      this.header.set(bytes.subarray(cursor, cursor + length), this.filled);
      this.filled += length;
      cursor += length;
      if (this.filled < width) continue;
      const shortSize = view.getUint32(0);
      if (shortSize === 1 && width < 16) continue;
      const size = shortSize === 1 ? view.getUint32(8) * 0x100000000 + view.getUint32(12) : shortSize;
      const type = String.fromCharCode(...this.header.subarray(4, 8));
      if (this.first && !/^(?:ftyp|moov|mdat|wide|free|skip|styp|uuid|pnot)$/.test(type)) {
        throw new DownloadIssue('该线路未返回可播放的视频文件，请选择其他播放线路。');
      }
      if (shortSize !== 0 && (!Number.isSafeInteger(size) || size < width)) throw incomplete();
      this.movie ||= type === 'moov';
      this.data ||= type === 'mdat';
      this.first = false;
      this.skip = shortSize === 0 ? Infinity : size - width;
      this.filled = 0;
    }
  }

  finish() {
    if (!this.movie || !this.data || this.filled || (this.skip > 0 && this.skip !== Infinity)) throw incomplete();
  }
}

function defaultFetch(): FetchMedia {
  if (typeof navigator !== 'undefined' && navigator.product === 'ReactNative') {
    // RN 默认 fetch 会先把整个响应缓存在内存中，长视频必须用流式读取。
    const { fetch: nativeFetch } = require('expo/fetch') as typeof import('expo/fetch');
    return (url, init) => nativeFetch(url, init);
  }
  return (url, init) => fetch(url, init);
}

export class MediaTransfer {
  constructor(
    private signal: AbortSignal,
    private request: FetchMedia = defaultFetch(),
    private proxy = getWebDevProxyOrigin(),
  ) {}

  private async receive<T>(
    url: string, options: TransferOptions, consume: (res: Response, finalUrl: string, tick: (paused?: boolean) => void) => Promise<T>
  ) {
    ensureActive(this.signal);
    const raw = publicMediaUrl(url);
    const proxy = this.proxy;
    const path = proxy ? buildDevProxyUrl(proxy, raw) + (options.playlist ? '&rewrite=hls' : '') : raw;
    const { range, referer } = options;
    const headers: Record<string, string> = { Accept: options.playlist
      ? 'application/vnd.apple.mpegurl,application/x-mpegurl,text/plain,*/*'
      : '*/*' };
    if (range) headers.Range = 'bytes=' + range.start + '-' + (range.start + range.length - 1);
    if (referer && proxy) headers['X-Proxy-Referer'] = referer;
    else if (referer && typeof document === 'undefined') headers.Referer = referer;
    const timer = timeoutGuard(this.signal);
    try {
      const request = () => this.request(path, {
        signal: timer.controller.signal, headers: { ...headers }, credentials: 'omit', cache: 'no-store',
      });
      let response = await request();
      ensureActive(this.signal);
      // 某些 CDN 拒绝分段或未暴露 Content-Range。仅在尚未写入时退回一次完整的流式请求。
      if (range?.start === 0 && (response.status === 416 ||
          (response.status === 206 && !response.headers.get('content-range')))) {
        await response.body?.cancel().catch(() => {});
        delete headers.Range;
        ensureActive(this.signal);
        timer.reset();
        response = await request();
        if (response.status === 206) throw incomplete();
      }
      if (!response.ok) {
        throw new DownloadIssue('来源请求失败（HTTP ' + response.status + '），请重试或切换来源。');
      }
      if (response.status !== 200 && response.status !== 206) throw incomplete();
      if (/(?:text\/html|application\/(?:json|xhtml))/i.test(response.headers.get('content-type') ?? '')) {
        throw new DownloadIssue('来源返回了提示页，未获得可保存的媒体。');
      }
      const finalUrl = !proxy && response.url ? publicMediaUrl(response.url) : raw;
      return await consume(response, finalUrl, timer.reset);
    } catch (err) {
      ensureActive(this.signal);
      if (timer.controller.signal.aborted) throw new DownloadIssue('下载超时，请检查网络后重试。');
      throw err;
    } finally { timer.done(); }
  }

  async bytes(url: string, options: TransferOptions = {}) {
    const limit = options.playlist ? 4 * 1024 * 1024 : MAX_ASSET_BYTES;
    if (options.allowData && /^data:image\/(?:png|jpeg|webp|avif|gif|bmp);base64,/i.test(url)) {
      ensureActive(this.signal);
      if (url.length > limit * 4 / 3 + 64) throw new DownloadIssue('内嵌图片过大。');
      const raw = atob(url.slice(url.indexOf(',') + 1));
      const bytes = new Uint8Array(raw.length);
      for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
      return { url, bytes };
    }
    return this.receive(url, options, async (res, finalUrl, tick) => {
      const range = validateRange(res, options.range);
      const length = lengthOf(res);
      if (length > limit) throw new DownloadIssue('单个资源过大，请选择其他来源。');
      const chunks: Uint8Array[] = [];
      let size = 0;
      for await (const chunk of blocks(res, tick)) {
        size += chunk.length;
        if (size > limit) throw new DownloadIssue('单个资源过大，请选择其他来源。');
        chunks.push(chunk);
      }
      if (!size || (length && size !== length) || (range && range.length !== size)) throw incomplete();
      let bytes = new Uint8Array(size);
      let offset = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.length;
      }
      if (options.range) {
        if (!range) bytes = bytes.slice(options.range.start, options.range.start + options.range.length);
        if (bytes.length !== options.range.length) throw incomplete();
      }
      return { url: finalUrl, bytes };
    });
  }

  async playlist(url: string) {
    const result = await this.bytes(url, { playlist: true });
    const raw = new TextDecoder().decode(result.bytes);
    // 让现有代理在跟随重定向后按最终路径解析相对 URI，再取回实际媒体地址。
    // 这里只接受当前代理的封装。后续仍会逐个走公开地址校验和请求代理。
    const proxy = this.proxy;
    if (!proxy) return { url: result.url, text: raw };
    const unpack = (value: string) => {
      if (!(value.startsWith('/__dev_opds_proxy?') || value.startsWith(proxy + '/__dev_opds_proxy?'))) return value;
      const source = new URL(value, proxy).searchParams.get('url');
      return source ? publicMediaUrl(source) : value;
    };
    const text = raw.split(/\r?\n/).map(line => {
      const value = line.trim();
      if (!value.startsWith('#')) return unpack(value);
      if (!/^#EXT-X-(?:MEDIA|MAP):/i.test(value)) return line;
      return line.replace(/URI="([^"]+)"/gi, (_, link: string) => 'URI="' + unpack(link) + '"');
    }).join('\n');
    return { url: result.url, text };
  }

  /** Range 供大文件和桌面代理分段传输。遇到不支持 Range 的 200 响应仍然逐块写盘。 */
  async progressive(
    url: string, save: (chunk: Uint8Array, offset: number, total?: number) => Promise<void>,
    options: { webm?: boolean; requireLength?: boolean } = {},
  ) {
    const index = options.webm ? null : new Mp4Index();
    let written = 0;
    let expected: number | undefined;
    let etag: string | null = null;
    do {
      const range = { start: written, length: BLOCK };
      await this.receive(url, { range }, async (res, _, tick) => {
        const partial = validateRange(res, range);
        const declared = lengthOf(res);
        const total = partial?.total ?? (declared || undefined);
        if (options.requireLength && !total) throw new DownloadIssue('该频道没有提供视频长度，请选择点播影片。');
        const tag = res.headers.get('etag');
        if ((written > 0 && !partial) || (partial && !Number.isSafeInteger(total)) ||
            (expected && expected !== total) || (etag && tag && etag !== tag)) throw incomplete();
        etag = tag;
        expected = total;
        const target = partial?.length || declared;
        const buffer = new Uint8Array(Math.min(BLOCK, target || BLOCK));
        let buffered = 0;
        const flush = async () => {
          if (!buffered) return;
          ensureActive(this.signal);
          if (!written && options.webm && (buffered < 12 ||
              buffer[0] !== 0x1a || buffer[1] !== 0x45 || buffer[2] !== 0xdf || buffer[3] !== 0xa3)) {
            throw new DownloadIssue('该线路未返回可播放的视频文件，请选择其他播放线路。');
          }
          index?.read(buffer.subarray(0, buffered));
          // 暂停和本机写盘耗时不计入网络超时，用户取消仍会中止请求。
          tick(true);
          await save(buffer.subarray(0, buffered), written, total);
          written += buffered;
          buffered = 0;
          tick();
        };
        for await (const bytes of blocks(res, tick)) {
          let position = 0;
          while (position < bytes.length) {
            const n = Math.min(bytes.length - position, buffer.length - buffered);
            buffer.set(bytes.subarray(position, position + n), buffered);
            position += n;
            buffered += n;
            if (buffered === buffer.length) await flush();
          }
        }
        await flush();
        if (written <= range.start || (target && written - range.start !== target)) throw incomplete();
      });
    } while (expected && written < expected);
    if (!written || (expected && written !== expected)) throw incomplete();
    index?.finish();
    return written;
  }
}
