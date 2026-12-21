/**
 * 晴语（LumiTalk）纯 TypeScript 漫画归档（.cbz / .zip）与在线漫画清单（.comic.json）解析器
 *
 * 能力：
 * - 零原生依赖，Web / React Native Hermes / Node 通用；
 * - 复用 `documentParser.ts` 的纯 TS ZIP/Deflate 解压器，按自然数字顺序（1, 2, ..., 10）排序页面；
 * - 自动识别子文件夹分话结构，并解析 `ComicInfo.xml` 元数据（Title/Series/Writer/Summary/Manga=YesAndRightToLeft）；
 * - 纯 TS 读取 JPEG / PNG / GIF / WebP 像素宽高，自动识别横向双页跨页图与长条漫纵横比；
 * - 将本地图片二进制列表通过 `comicAssets` 返回给导入层持久化至 `comicAssetStore`，章节清单轻量化写入 `KnowledgeItem.rawSourceText`。
 */

import type { ComicReadingHint } from '../../domain/types';
import {
  serializeComicChapterManifest,
  type ComicChapterManifest,
  type ComicPageRef,
} from '../../components/reader/comicManifest';
import type { ComicBinaryAssetInput } from '../storage/comicAssetStore';
import type { ParsedDocumentChapter, ZipEntry } from './documentParser';

export interface ComicVolumeDownloadChapter {
  chapterIndex?: number;
  chapterTitle: string;
  layoutHint?: ComicReadingHint;
  remoteResolver?: ComicChapterManifest['remoteResolver'];
  pages: ComicPageRef[];
}

export interface ComicVolumeDownloadPayload {
  kind: 'lumitalk_comic_volume_v1';
  title: string;
  author?: string;
  description?: string;
  coverUrl?: string;
  layoutHint?: ComicReadingHint;
  chapters: ComicVolumeDownloadChapter[];
}

export interface ParsedComicArchiveResult {
  bookTitle?: string;
  bookAuthor?: string;
  coverImageUri: string | null;
  layoutHint: ComicReadingHint;
  chapters: ParsedDocumentChapter[];
  totalRealChapters: number;
  text: string;
  warnings: string[];
  /** 本地 .cbz 提取出的图片二进制资产（待写入 comicAssetStore） */
  comicAssets?: ComicBinaryAssetInput[];
  /** 临时资产命名空间 ID（入库时将重绑到最终 canonical bookId） */
  assetNamespaceId?: string;
}

const IMAGE_MIME_BY_EXT: Readonly<Record<string, string>> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
};

const MAX_CBZ_PAGES = 600;
const MAX_SINGLE_IMAGE_BYTES = 18 * 1024 * 1024;
const MAX_COVER_DATA_URI_BYTES = 450 * 1024;

const NATURAL_COLLATOR = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: 'base',
});

export function detectImageMimeFromName(fileName: string): string | null {
  const lower = fileName.trim().toLowerCase();
  const dot = lower.lastIndexOf('.');
  if (dot < 0) return null;
  const ext = lower.slice(dot);
  return IMAGE_MIME_BY_EXT[ext] ?? null;
}

function isIgnorableArchivePath(fileName: string): boolean {
  const normalized = fileName.replace(/\\/g, '/').trim();
  if (!normalized || normalized.endsWith('/')) return true;
  const parts = normalized.split('/');
  for (const part of parts) {
    if (!part) continue;
    if (part === '__MACOSX' || part.startsWith('.')) return true;
  }
  return false;
}

/**
 * 纯 TS 读取常见漫画图片格式（PNG / JPEG / GIF / WebP）的像素宽高，零 DOM 依赖。
 */
export function readImageDimensions(
  bytes: Uint8Array,
  mimeType?: string
): { width: number; height: number } | null {
  if (bytes.byteLength < 12) return null;

  // PNG: 89 50 4E 47 0D 0A 1A 0A, IHDR width@16, height@20 (big-endian uint32)
  if (
    bytes.byteLength >= 24 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const width = view.getUint32(16, false);
    const height = view.getUint32(20, false);
    if (width > 0 && height > 0 && width < 50_000 && height < 50_000) {
      return { width, height };
    }
    return null;
  }

  // GIF: GIF87a / GIF89a, width@6, height@8 (little-endian uint16)
  if (
    bytes.byteLength >= 10 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46
  ) {
    const width = bytes[6]! | (bytes[7]! << 8);
    const height = bytes[8]! | (bytes[9]! << 8);
    if (width > 0 && height > 0) return { width, height };
    return null;
  }

  // WebP: RIFF....WEBP
  if (
    bytes.byteLength >= 30 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    const chunk = String.fromCharCode(
      bytes[12]!,
      bytes[13]!,
      bytes[14]!,
      bytes[15]!
    );
    if (chunk === 'VP8X' && bytes.byteLength >= 30) {
      const width = 1 + (bytes[24]! | (bytes[25]! << 8) | (bytes[26]! << 16));
      const height = 1 + (bytes[27]! | (bytes[28]! << 8) | (bytes[29]! << 16));
      if (width > 0 && height > 0) return { width, height };
    } else if (chunk === 'VP8 ' && bytes.byteLength >= 30) {
      const width = (bytes[26]! | (bytes[27]! << 8)) & 0x3fff;
      const height = (bytes[28]! | (bytes[29]! << 8)) & 0x3fff;
      if (width > 0 && height > 0) return { width, height };
    } else if (chunk === 'VP8L' && bytes.byteLength >= 25) {
      const bits =
        bytes[21]! |
        (bytes[22]! << 8) |
        (bytes[23]! << 16) |
        (bytes[24]! << 24);
      const width = (bits & 0x3fff) + 1;
      const height = ((bits >> 14) & 0x3fff) + 1;
      if (width > 0 && height > 0) return { width, height };
    }
    return null;
  }

  // JPEG: FF D8 ... SOF0(C0) / SOF1(C1) / SOF2(C2)
  if (
    (bytes[0] === 0xff && bytes[1] === 0xd8) ||
    mimeType === 'image/jpeg'
  ) {
    let offset = 2;
    const limit = Math.min(bytes.byteLength, 256 * 1024);
    while (offset + 9 < limit) {
      if (bytes[offset] !== 0xff) {
        offset += 1;
        continue;
      }
      while (offset < limit && bytes[offset] === 0xff) {
        offset += 1;
      }
      if (offset >= limit) break;
      const marker = bytes[offset]!;
      offset += 1;
      if (marker === 0xd8 || marker === 0xd9 || marker === 0x01) {
        continue;
      }
      if (offset + 2 > limit) break;
      const segLen = (bytes[offset]! << 8) | bytes[offset + 1]!;
      if (segLen < 2) break;
      if (
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf)
      ) {
        if (offset + 7 <= limit) {
          const height = (bytes[offset + 3]! << 8) | bytes[offset + 4]!;
          const width = (bytes[offset + 5]! << 8) | bytes[offset + 6]!;
          if (width > 0 && height > 0) return { width, height };
        }
        break;
      }
      offset += segLen;
    }
  }

  return null;
}

function bytesToBase64(bytes: Uint8Array): string {
  const alphabet =
    'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i]!;
    const hasB1 = i + 1 < bytes.length;
    const hasB2 = i + 2 < bytes.length;
    const b1 = hasB1 ? bytes[i + 1]! : 0;
    const b2 = hasB2 ? bytes[i + 2]! : 0;
    const triplet = (b0 << 16) | (b1 << 8) | b2;
    out += alphabet[(triplet >> 18) & 0x3f];
    out += alphabet[(triplet >> 12) & 0x3f];
    out += hasB1 ? alphabet[(triplet >> 6) & 0x3f] : '=';
    out += hasB2 ? alphabet[triplet & 0x3f] : '=';
  }
  return out;
}

function extractXmlTagText(xml: string, tagName: string): string | undefined {
  const re = new RegExp(`<${tagName}\\b[^>]*>([\\s\\S]*?)<\\/${tagName}>`, 'i');
  const m = xml.match(re);
  if (!m?.[1]) return undefined;
  const cleaned = m[1]
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .trim();
  return cleaned || undefined;
}

interface ParsedComicInfoMeta {
  title?: string;
  series?: string;
  writer?: string;
  mangaHint?: ComicReadingHint;
}

function parseComicInfoXml(xml: string): ParsedComicInfoMeta {
  const title = extractXmlTagText(xml, 'Title');
  const series = extractXmlTagText(xml, 'Series');
  const writer =
    extractXmlTagText(xml, 'Writer') ?? extractXmlTagText(xml, 'Penciller');
  const mangaRaw = extractXmlTagText(xml, 'Manga')?.toLowerCase();
  let mangaHint: ComicReadingHint | undefined;
  if (mangaRaw === 'yesandrighttoleft' || mangaRaw === 'yes') {
    mangaHint = 'manga_rtl';
  } else if (mangaRaw === 'no') {
    mangaHint = 'comic_ltr';
  }
  return { title, series, writer, mangaHint };
}

function inferLayoutHintFromDimensions(
  dims: readonly ({ width: number; height: number } | null)[]
): ComicReadingHint {
  const ratios: number[] = [];
  for (const d of dims) {
    if (d && d.width > 0 && d.height > 0) {
      ratios.push(d.height / d.width);
    }
  }
  if (ratios.length === 0) return 'manga_rtl';
  ratios.sort((a, b) => a - b);
  const median = ratios[Math.floor(ratios.length / 2)]!;
  // 典型韩漫/国漫竖向条漫单图高度远超宽度（高宽比 >= 2.1）
  if (median >= 2.1) return 'webtoon';
  return 'manga_rtl';
}

function normalizeFolderChapterTitle(dirPath: string, fallbackIndex: number): string {
  const clean = dirPath.replace(/^\/+|\/+$/g, '').trim();
  if (!clean) return `第 ${fallbackIndex} 话`;
  const parts = clean.split('/').filter(Boolean);
  return parts[parts.length - 1] || `第 ${fallbackIndex} 话`;
}

interface ComicZipHelpers {
  parseZipEntries: (data: Uint8Array) => ZipEntry[];
  extractZipEntryBytes: (data: Uint8Array, entry: ZipEntry) => Promise<Uint8Array>;
}

function listComicImageEntries(entries: ZipEntry[]): ZipEntry[] {
  return entries.filter((entry) => !isIgnorableArchivePath(entry.fileName) && detectImageMimeFromName(entry.fileName))
    .sort((a, b) => NATURAL_COLLATOR.compare(a.fileName.replace(/\\/g, '/'), b.fileName.replace(/\\/g, '/')));
}

export async function extractCbzPreview(bytes: Uint8Array, zipHelpers: ComicZipHelpers): Promise<{
  bytes: Uint8Array;
  mimeType: string;
  totalPages: number;
}> {
  const entries = listComicImageEntries(zipHelpers.parseZipEntries(bytes));
  for (const entry of entries.slice(0, MAX_CBZ_PAGES)) {
    if (entry.uncompressedSize > MAX_SINGLE_IMAGE_BYTES) continue;
    const mimeType = detectImageMimeFromName(entry.fileName)!;
    let image: Uint8Array;
    try {
      image = await zipHelpers.extractZipEntryBytes(bytes, entry);
    } catch {
      continue;
    }
    const valid = readImageDimensions(image, mimeType) ?? (
      mimeType === 'image/bmp' ? image[0] === 0x42 && image[1] === 0x4d :
      mimeType === 'image/avif' && image[4] === 0x66 && image[5] === 0x74 && image[6] === 0x79 && image[7] === 0x70
    );
    if (valid) return { bytes: image, mimeType, totalPages: entries.length };
  }
  throw new Error('CBZ 文件中没有可预览的图片页。');
}

/**
 * 解析 `.cbz` / `.zip` 漫画归档字节流。
 */
export async function parseCbzArchiveBytes(
  bytes: Uint8Array,
  fileName: string,
  zipHelpers: ComicZipHelpers,
): Promise<ParsedComicArchiveResult> {
  const warnings: string[] = [];
  const entries = zipHelpers.parseZipEntries(bytes);
  if (entries.length === 0) {
    throw new Error('未能解析 CBZ 漫画压缩包：文件为空或 ZIP 结构损坏。');
  }

  let comicInfo: ParsedComicInfoMeta = {};
  const comicInfoEntry = entries.find((e) =>
    /(?:^|\/)comicinfo\.xml$/i.test(e.fileName.replace(/\\/g, '/'))
  );
  if (comicInfoEntry) {
    try {
      const xmlBytes = await zipHelpers.extractZipEntryBytes(bytes, comicInfoEntry);
      const xmlText = new TextDecoder('utf-8', { fatal: false }).decode(xmlBytes);
      comicInfo = parseComicInfoXml(xmlText);
    } catch {
      // ComicInfo.xml 读取失败不影响图片页提取
    }
  }

  const imageEntries = listComicImageEntries(entries);

  if (imageEntries.length === 0) {
    throw new Error('CBZ 压缩包中未发现可显示的图片页（支持 JPG / PNG / WebP / GIF）。');
  }

  let effectiveEntries = imageEntries;
  if (imageEntries.length > MAX_CBZ_PAGES) {
    warnings.push(
      `漫画页数较多（共 ${imageEntries.length} 页），已优先导入前 ${MAX_CBZ_PAGES} 页以保障流畅阅读。`
    );
    effectiveEntries = imageEntries.slice(0, MAX_CBZ_PAGES);
  }

  // 按所在目录分组（若全部处于同一根目录下，则归为单卷 1 话；若有多个子目录，则每个子目录自动拆为独立话/章）
  const grouped = new Map<string, ZipEntry[]>();
  for (const entry of effectiveEntries) {
    const normalized = entry.fileName.replace(/\\/g, '/');
    const lastSlash = normalized.lastIndexOf('/');
    const dir = lastSlash > 0 ? normalized.slice(0, lastSlash) : '';
    const list = grouped.get(dir);
    if (list) {
      list.push(entry);
    } else {
      grouped.set(dir, [entry]);
    }
  }

  const dirKeys = Array.from(grouped.keys()).sort((a, b) =>
    NATURAL_COLLATOR.compare(a, b)
  );
  const multiDir = dirKeys.length > 1;

  const assetNamespaceId = `cbz-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const comicAssets: ComicBinaryAssetInput[] = [];
  const sampledDims: ({ width: number; height: number } | null)[] = [];
  let coverImageUri: string | null = null;
  let globalPageCounter = 0;

  const chaptersRaw: {
    chapterTitle: string;
    pages: ComicPageRef[];
  }[] = [];

  for (let cIdx = 0; cIdx < dirKeys.length; cIdx += 1) {
    const dir = dirKeys[cIdx]!;
    const dirEntries = grouped.get(dir) ?? [];
    const pages: ComicPageRef[] = [];

    for (const entry of dirEntries) {
      const mimeType = detectImageMimeFromName(entry.fileName) ?? 'image/jpeg';
      if (entry.uncompressedSize > MAX_SINGLE_IMAGE_BYTES) {
        warnings.push(`单页图片过大已跳过：${entry.fileName}`);
        continue;
      }
      try {
        const imgBytes = await zipHelpers.extractZipEntryBytes(bytes, entry);
        if (imgBytes.byteLength === 0) continue;
        const dims = readImageDimensions(imgBytes, mimeType);
        if (sampledDims.length < 12) sampledDims.push(dims);

        globalPageCounter += 1;
        const assetKey = `p${String(globalPageCounter).padStart(4, '0')}`;
        comicAssets.push({
          assetKey,
          mimeType,
          bytes: imgBytes,
          ...(dims ? { width: dims.width, height: dims.height } : {}),
        });

        if (!coverImageUri && imgBytes.byteLength <= MAX_COVER_DATA_URI_BYTES) {
          coverImageUri = `data:${mimeType};base64,${bytesToBase64(imgBytes)}`;
        }

        pages.push({
          index: pages.length,
          assetKey,
          mimeType,
          ...(dims ? { width: dims.width, height: dims.height } : {}),
        });
      } catch {
        warnings.push(`单页解压失败已跳过：${entry.fileName}`);
      }
    }

    if (pages.length > 0) {
      const chapterTitle = multiDir
        ? normalizeFolderChapterTitle(dir, cIdx + 1)
        : comicInfo.title || `第 1 卷（共 ${pages.length} 页）`;
      chaptersRaw.push({ chapterTitle, pages });
    }
  }

  if (chaptersRaw.length === 0) {
    throw new Error('CBZ 漫画图片页均无法解压，请检查压缩包是否使用了加密或非标准压缩方式。');
  }

  const layoutHint: ComicReadingHint =
    comicInfo.mangaHint ?? inferLayoutHintFromDimensions(sampledDims);

  const baseTitle = fileName
    .trim()
    .replace(/^.*[\\/]/, '')
    .replace(/\.(cbz|zip)$/i, '')
    .trim();
  const bookTitle = comicInfo.series || comicInfo.title || baseTitle || '导入漫画';

  const chapters: ParsedDocumentChapter[] = chaptersRaw.map((ch, idx) => {
    const manifestText = serializeComicChapterManifest({
      v: 1,
      layoutHint,
      chapterTitle: ch.chapterTitle,
      assetBookId: assetNamespaceId,
      pages: ch.pages,
    });
    return {
      chapterIndex: idx + 1,
      chapterTitle: ch.chapterTitle,
      subSectionIndex: 1,
      subSectionTotal: 1,
      sectionIndex: idx + 1,
      sectionTitle: ch.chapterTitle,
      content: manifestText,
      rawSourceText: manifestText,
      charCount: manifestText.length,
    };
  });

  const combinedText = chapters.map((c) => c.content).join('\n\n');

  return {
    bookTitle,
    bookAuthor: comicInfo.writer,
    coverImageUri,
    layoutHint,
    chapters,
    totalRealChapters: chapters.length,
    text: combinedText,
    warnings,
    comicAssets,
    assetNamespaceId,
  };
}

/**
 * 解析在线漫画源下载的 `ComicVolumeDownloadPayload` JSON 字节流。
 */
export function parseComicVolumeJsonBytes(
  bytes: Uint8Array,
  fileName: string
): ParsedComicArchiveResult {
  const rawText = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  let payload: ComicVolumeDownloadPayload;
  try {
    payload = JSON.parse(rawText) as ComicVolumeDownloadPayload;
  } catch {
    throw new Error('在线漫画清单 JSON 解析失败，请检查漫画源返回格式。');
  }
  if (
    !payload ||
    payload.kind !== 'lumitalk_comic_volume_v1' ||
    !Array.isArray(payload.chapters) ||
    payload.chapters.length === 0
  ) {
    throw new Error('该漫画暂无可阅读的已发布章节或页面清单为空。');
  }

  const layoutHint: ComicReadingHint = payload.layoutHint ?? 'webtoon';
  const baseTitle = fileName
    .trim()
    .replace(/^.*[\\/]/, '')
    .replace(/\.(comic\.json|comic|json)$/i, '')
    .trim();
  const bookTitle = payload.title?.trim() || baseTitle || '在线漫画';

  const chapters: ParsedDocumentChapter[] = payload.chapters.map((ch, idx) => {
    const chapterTitle = ch.chapterTitle?.trim() || `第 ${idx + 1} 话`;
    const manifestText = serializeComicChapterManifest({
      v: 1,
      layoutHint: ch.layoutHint ?? layoutHint,
      chapterTitle,
      ...(ch.remoteResolver ? { remoteResolver: ch.remoteResolver } : {}),
      pages: Array.isArray(ch.pages) ? ch.pages : [],
    });
    return {
      chapterIndex:
        typeof ch.chapterIndex === 'number' && ch.chapterIndex > 0
          ? Math.floor(ch.chapterIndex)
          : idx + 1,
      chapterTitle,
      subSectionIndex: 1,
      subSectionTotal: 1,
      sectionIndex: idx + 1,
      sectionTitle: chapterTitle,
      content: manifestText,
      rawSourceText: manifestText,
      charCount: manifestText.length,
    };
  });

  return {
    bookTitle,
    bookAuthor: payload.author?.trim() || undefined,
    coverImageUri:
      payload.coverUrl && /^https?:\/\//i.test(payload.coverUrl)
        ? payload.coverUrl
        : null,
    layoutHint,
    chapters,
    totalRealChapters: chapters.length,
    text: chapters.map((c) => c.content).join('\n\n'),
    warnings: [],
  };
}
