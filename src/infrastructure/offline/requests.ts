import type { BookSourceBookItem, BookSourceConfig, BookSourceProtocol } from '../../domain/types';
import { getComicImageHeaders, parseComicChapterManifest, type ComicPageRef } from '../../components/reader/comicManifest';
import { comicVariant } from '../../components/reader/comicClarity';
import { readImageDimensions } from '../documents/cbzParser';
import {
  resolveOnlineComicChapterPages, type ComicPreviewChapter, type ComicChapterPreviewResult,
  fetchComicChapterPreviewList, resolveMangaDexChapterPagesCached,
} from '../bookSource/comicPreviewClient';
import type { MacCmsPlaybackLine, MacCmsVideo } from '../video/macCmsClient';
import { isHuangguoPlaybackPlaceholder } from '../video/huangguoDramaSource';
import { planHls, type Segment } from './hls';
import type { DownloadVideoOptions } from './videoQuality';
import { MediaTransfer, type FetchMedia } from './net';
import { DownloadIssue, ensureActive, type MediaPart, type SavedFile } from './model';
import type { MediaRequest, TransferContext } from './queue';

interface TransferOptions {
  fetchMedia?: FetchMedia;
  proxy?: string | null;
}

export interface ComicTarget {
  book: BookSourceBookItem;
  source: Pick<BookSourceConfig, 'catalogUrl' | 'id' | 'name' | 'mediaKind'>;
  protocol: BookSourceProtocol;
  adult?: boolean;
}

export interface VideoTarget {
  video: MacCmsVideo;
  sourceId: string;
  sourceName?: string;
  line: MacCmsPlaybackLine;
}

export async function allComicChapters(
  target: ComicTarget, first: ComicChapterPreviewResult, signal: AbortSignal,
  fetchPage = fetchComicChapterPreviewList
) {
  const byId = new Map<string, ComicPreviewChapter>();
  let current = first;
  let offset = 0;
  while (true) {
    ensureActive(signal);
    for (const item of current.chapters) {
      const key = target.protocol === 'mangadex_v5' ? item.chapterNumber ?? item.id : item.id;
      if (!byId.has(key)) byId.set(key, item);
    }
    if (!current.hasMoreChapters) return [...byId.values()];
    const next = current.nextOffset;
    if (next == null || !Number.isSafeInteger(next) || next <= offset || next > 50000) {
      throw new DownloadIssue('后续目录暂不可用，可以先选择已加载的话数。');
    }
    offset = next;
    current = await fetchPage({
      book: target.book, source: target.source, catalog: { protocol: target.protocol, sourceName: target.source.name },
      offset, limit: 60, signal,
    });
  }
}

async function saveBatch<T>(
  items: readonly T[], ctx: TransferContext,
  download: (item: T, index: number) => Promise<SavedFile>
) {
  const files: SavedFile[] = [];
  let next = 0;
  let finished = 0;
  let failed = false;
  let problem: unknown;
  ctx.update({ total: items.length, finished: 0, message: undefined });
  const worker = async () => {
    try {
      while (!failed && next < items.length) {
        const index = next++;
        await ctx.checkpoint();
        if (failed) break;
        files[index] = await download(items[index]!, index);
        ctx.update({ finished: ++finished });
      }
    } catch (err) {
      if (!failed) problem = err;
      failed = true;
    }
  };
  // 限制并发，等待仍在写盘的同组请求全部退出后再回收临时目录。
  await Promise.all(Array.from({ length: Math.min(items.length, 3) }, worker));
  if (failed) throw problem;
  return files;
}

function imageFormat(body: Uint8Array): [string, string] {
  const magic = String.fromCharCode(...body.slice(0, 16));
  if (body.length < 12) throw new DownloadIssue('来源返回了不完整的图片。');
  const tail = String.fromCharCode(...body.subarray(Math.max(0, body.length - 2048)));
  if (body[0] === 255 && body[1] === 216 && body[2] === 255 && tail.includes('\xff\xd9')) return ['jpg', 'image/jpeg'];
  if (magic.startsWith('\x89PNG\r\n\x1a\n') && tail.includes('IEND')) return ['png', 'image/png'];
  if (magic.startsWith('GIF8') && body.length >= 20 && tail.includes(';')) return ['gif', 'image/gif'];
  if (magic.startsWith('RIFF') && magic.slice(8, 12) === 'WEBP' &&
      new DataView(body.buffer, body.byteOffset).getUint32(4, true) + 8 <= body.length) return ['webp', 'image/webp'];
  if (/^ftypavi[fs]$/.test(magic.slice(4, 12))) return ['avif', 'image/avif'];
  if (magic.startsWith('BM')) return ['bmp', 'image/bmp'];
  throw new DownloadIssue('来源返回的内容不是可阅读的图片。');
}

async function savePage(
  page: ComicPageRef, index: number, transfer: MediaTransfer, ctx: TransferContext
): Promise<SavedFile> {
  const urls = [...new Set([page.src, page.fallbackSrc].filter((link): link is string => Boolean(link)))];
  let output: { file: SavedFile; bytes: Uint8Array } | undefined;
  for (const url of urls) {
    await ctx.checkpoint();
    try {
      const { bytes } = await transfer.bytes(url, { referer: getComicImageHeaders(url)?.Referer, allowData: true });
      // 需要源格式转换的页保留原始文件，仍由现有阅读器在显示时处理。
      const [extension, mime] = page.contentTransform ? ['bin', 'application/octet-stream'] as const : imageFormat(bytes);
      const fallback = url !== page.src;
      const dimensions = !page.contentTransform ? readImageDimensions(bytes, mime) : null;
      const size = page.width && page.height ? page : dimensions;
      output = {
        file: { name: 'p' + index + '.' + extension, size: bytes.length, mime,
          width: size?.width, height: size?.height, comicVariant: comicVariant(page, fallback),
          comicPixels: dimensions ?? undefined,
          contentTransform: page.contentTransform },
        bytes,
      };
      break;
    } catch (error) {
      ensureActive(ctx.signal);
      if (url === urls[urls.length - 1]) {
        throw new DownloadIssue('第 ' + (index + 1) + ' 页未保存。' +
          (error instanceof DownloadIssue ? error.message : '请检查网络后重试。'));
      }
    }
  }
  if (!output) throw new DownloadIssue('第 ' + (index + 1) + ' 页没有可用的图片。');
  await ctx.save(output.file, output.bytes);
  return output.file;
}

export function comicRequest(
  target: ComicTarget, chapter: ComicPreviewChapter, index: number,
  options: TransferOptions & { resolve?: typeof resolveOnlineComicChapterPages } = {}
): MediaRequest {
  const { book, source, protocol } = target;
  const part: MediaPart = {
    kind: 'comic', sourceId: source.id, sourceName: source.name, workId: book.id, title: book.title,
    author: book.author, readingHint: book.comicReadingHint, protocol, index,
    partId: chapter.id, partTitle: chapter.title, credit: chapter.scanlationCredit,
    rating: target.adult ? 'adult' : 'general',
  };
  let tried = false;
  return {
    part,
    async run(ctx) {
      ctx.update({ message: '解析本话' });
      const transfer = new MediaTransfer(ctx.signal, options.fetchMedia, options.proxy);
      const resolve = options.resolve ?? resolveOnlineComicChapterPages;
      const forceRefresh = tried;
      tried = true;
      const pages = await resolve({ book, source, protocol, chapter, dataSaver: false,
        signal: ctx.signal, forceRefresh });
      ensureActive(ctx.signal);
      if (!pages.length) throw new DownloadIssue('本话没有可下载的图片。');
      const files = await saveBatch(pages, ctx, (page, i) => savePage(page, i, transfer, ctx));
      return { format: 'comic', files };
    },
  };
}

/** 自定义 .comic.json 中的页图和延迟解析章节也要实际写入本机。 */
export async function comicVolumeRequests(
  target: ComicTarget, bytes: Uint8Array, options: TransferOptions = {},
) {
  const { parseComicVolumeJsonBytes } = await import('../documents/cbzParser');
  const volume = parseComicVolumeJsonBytes(bytes, target.book.title);
  return volume.chapters.map((entry, index) => {
    const manifest = parseComicChapterManifest(entry.rawSourceText);
    const remote = manifest?.remoteResolver;
    const chapter = {
      id: remote?.chapterId || 'volume-' + index, index, title: entry.chapterTitle || '第 ' + (index + 1) + ' 话',
    };
    const comic = { ...target, book: { ...target.book, comicReadingHint: manifest?.layoutHint ?? volume.layoutHint } };
    return comicRequest(comic, chapter, index, { ...options, resolve: async ({ signal, forceRefresh }) => {
      if (manifest?.pages.length) return manifest.pages;
      if (remote) return resolveMangaDexChapterPagesCached({ chapterId: remote.chapterId, dataSaver: false, signal, forceRefresh });
      return [];
    } });
  });
}

function checkSegment(bytes: Uint8Array) {
  const signature = String.fromCharCode(...bytes.subarray(0, 12));
  // 校验容器特征，拦截重定向占位图、全零截断文件和返回 200 的拦截提示页。
  const mp4 = /^(?:ftyp|styp|moof|sidx|emsg|prft|mdat|free|moov|uuid)$/.test(signature.slice(4, 8));
  const audio = signature.startsWith('ID3') || (bytes[0] === 0xff && (bytes[1]! & 0xe0) === 0xe0);
  const ts = bytes.length >= 188 && bytes[0] === 0x47 && (bytes.length === 188 || bytes[188] === 0x47);
  if (bytes.length < 12 || (!mp4 && !audio && !ts)) {
    throw new DownloadIssue('来源未返回有效的视频分段，请切换线路。');
  }
}

export function episodeRequest(target: VideoTarget, index: number, options: TransferOptions & DownloadVideoOptions = {}): MediaRequest {
  const { video, line, sourceId, sourceName } = target;
  const episode = line.episodes[index];
  if (!episode) throw new DownloadIssue('没有可下载的选集。');
  const part: MediaPart = {
    kind: 'video', sourceId, sourceName: sourceName ?? '影视', workId: video.id, title: video.title,
    index, lineId: line.id, lineName: line.label, partId: episode.id,
    partTitle: video.isLive ? '点播视频' : episode.title, rating: video.rating,
  };
  return {
    part,
    async run(ctx) {
      // M3U 目录用同一标志标注所有频道（包括点播）。检测实际清单或文件长度。
      const transfer = new MediaTransfer(ctx.signal, options.fetchMedia, options.proxy);
      const url = isHuangguoPlaybackPlaceholder(episode.url)
        ? await (await import('../../components/video/videoPlaybackWarmup')).resolvePlaybackEpisode(episode.url, ctx.signal)
        : episode.url;
      ensureActive(ctx.signal);
      if (episode.contentType !== 'hls' && !/\.m3u8(?:$|\?)/i.test(url)) {
        const extension = /\.(webm|mov|m4v)(?:$|\?)/i.exec(url)?.[1]?.toLowerCase() ?? 'mp4';
        const mime = extension === 'webm' ? 'video/webm' : extension === 'mov' ? 'video/quicktime' : 'video/mp4';
        const file = { name: 'video.' + extension, mime, size: 0 };
        file.size = await transfer.progressive(url, async (chunk, offset, totalBytes) => {
          ctx.update({ totalBytes });
          await ctx.save(file, chunk, offset);
        }, { webm: extension === 'webm', requireLength: video.isLive });
        return { format: 'progressive', files: [file] };
      }
      ctx.update({ message: '解析点播线路' });
      const plan = await planHls(url, link => transfer.playlist(link), options);
      const files = await saveBatch(plan.segments, ctx, async ({ url: link, name, range, mime }: Segment) => {
        const { bytes } = await transfer.bytes(link, { range });
        checkSegment(bytes);
        const file = { name, size: bytes.length, mime };
        await ctx.save(file, bytes);
        return file;
      });
      for (const playlist of plan.playlists) {
        const bytes = new TextEncoder().encode(playlist.text);
        const file = { name: playlist.name, size: bytes.length, mime: 'application/vnd.apple.mpegurl' };
        await ctx.save(file, bytes);
        files.push(file);
      }
      return { format: 'hls', files, playlists: plan.playlists, videoQuality: plan.videoQuality };
    },
  };
}
