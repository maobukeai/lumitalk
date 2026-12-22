/**
 * 晴语（LumiTalk）v3.0 零原生依赖纯 TypeScript 文档解析器
 *
 * 跨平台通用（Web / Node / React Native Hermes），支持：
 * - `.txt` / `.md` / `.markdown`：UTF-8 / UTF-16 BOM 自动解码
 * - `.docx`：纯 TS 解析 ZIP Central Directory / Local File Header，优先使用内建
 *   `DecompressionStream('deflate-raw')` 并内置 RFC 1951 纯 TS inflate 兜底，
 *   解压 `word/document.xml` 并完整提取 `<w:p>` / `<w:t>` 段落正文
 * - `.epub`：复用纯 TS ZIP/Deflate 解压，解析 `META-INF/container.xml`、`.opf` 元数据
 *   （`<dc:title>` / `<dc:creator>`）、`<manifest>`、`<spine>`、`toc.ncx` / `nav.xhtml`
 *   及各章 XHTML 正文，自动识别 `META-INF/encryption.xml` DRM 风险告警并保留真实章节结构
 * - `.pdf`：纯 TS 解析文本流与 FlateDecode 内容流（支持 literal `(text) Tj` / `TJ`、
 *   UTF-16BE Hex、基础 ToUnicode CMap），遇到加密或纯图片扫描版 PDF 时返回结构化
 *   `warning` 提示用户转存或粘贴，绝不静默丢字或崩溃。
 */

import type { ComicReadingHint } from '../../domain/types';
import type { ComicBinaryAssetInput } from '../storage/comicAssetStore';
import {
  parseCbzArchiveBytes,
  parseComicVolumeJsonBytes,
} from './cbzParser';

export type SupportedDocumentFormat =
  | 'txt'
  | 'md'
  | 'docx'
  | 'pdf'
  | 'epub'
  | 'cbz'
  | 'comic';

export type ParsedDocumentFormat = SupportedDocumentFormat;

export interface ParsedDocumentChapter {
  /** 真实 1-based 原书章节编号（长章拆为多张学习卡时，所有子卡共享同一 chapterIndex） */
  chapterIndex: number;
  /** 原书真实章节标题（绝不附加分节后缀） */
  chapterTitle: string;
  /** 当前卡片在本真实章节内的 1-based 小节序号（整章 1 卡时为 1） */
  subSectionIndex: number;
  /** 当前真实章节共拆出的卡片数（整章 1 卡时为 1） */
  subSectionTotal: number;
  /** 全书顺序卡片序号（1-based: 1, 2, 3...，兼容 KnowledgeItem.sectionIndex） */
  sectionIndex: number;
  /** 卡片展示标题：整章 1 卡时等于 chapterTitle；拆为多卡时为 `${chapterTitle} · 第 ${subSectionIndex}/${subSectionTotal} 节` */
  sectionTitle: string;
  /** 当前卡片对应的完整正文内容（零截断） */
  content: string;
  /** 兼容字段：与 content 一致，便于对接 KnowledgeItem.rawSourceText */
  rawSourceText: string;
  /** 当前卡片字数 */
  charCount: number;
}

export type DocumentChapter = ParsedDocumentChapter;

export interface RawRealChapterInput {
  chapterTitle: string;
  content: string;
  chapterIndex?: number;
}

export interface StructuredChapterSplitResult {
  chapters: ParsedDocumentChapter[];
  totalRealChapters: number;
}

export interface ParseDocumentInput {
  fileName: string;
  mimeType?: string;
  /** 二进制内容（Uint8Array 或 ArrayBuffer），适用于 .docx / .pdf / .epub / .txt / .md */
  bytes?: Uint8Array | ArrayBuffer;
  /** 直接传入的文本内容（适用于 .txt / .md） */
  text?: string;
  /** 可选单张知识卡最大字符数（默认 1800），长章节拆卡时严格保留原书 chapterIndex 与 chapterTitle */
  maxCharsPerSection?: number;
}

export interface ParsedDocumentResult {
  format: SupportedDocumentFormat;
  title: string;
  text: string;
  charCount: number;
  warnings: string[];
  /** 主警告文案（有警告时填充，便于 UI 直接展示） */
  warning?: string;
  /** 提取到的正文是否为空 */
  isEmpty: boolean;
  /** 解析出的原书书名（如 EPUB `<dc:title>`） */
  bookTitle?: string;
  /** 解析出的原书作者（如 EPUB `<dc:creator>`） */
  bookAuthor?: string;
  /** 提取的电子书内嵌封面 Data URI（`data:image/jpeg;base64,...` / `png` / `webp`，<= 450 KB；无封面或异常为 null） */
  coverImageUri?: string | null;
  /** 保留原书真实章节结构的知识卡列表 */
  chapters?: ParsedDocumentChapter[];
  /** 原文档真实章节总数（例如 2 章长文拆出 3 张卡时 totalRealChapters === 2, chapters.length === 3） */
  totalRealChapters?: number;
  /** 是否因触及嵌套对象展开或页数安全上限导致部分页面未完整解析 */
  isTruncated?: boolean;
  /** 未完整解析的页码列表（1-based） */
  truncatedPages?: number[];
  /** 是否触发了全流兜底扫描（未能解析标准页面树，可能包含历史修订旧稿） */
  usedFallbackStreamScan?: boolean;
  /** 是否存在暂不支持的编码滤镜、最新修订对象流解码失败或 DRM 加密风险，要求仅在本地核对原文档 */
  requiresLocalReview?: boolean;
  /** 本地 .cbz / 图片 EPUB 解析得到的二进制图片资产（待写入 comicAssetStore） */
  comicAssets?: ComicBinaryAssetInput[];
  /** 本地漫画资产临时命名空间 ID（入库时重绑到最终 bookId） */
  comicAssetNamespaceId?: string;
  /** 漫画推荐排版方向（webtoon / manga_rtl / comic_ltr） */
  comicLayoutHint?: ComicReadingHint;
}

// ---------------------------------------------------------------------------
// 1. 格式探测与文本解码辅助
// ---------------------------------------------------------------------------

export function detectDocumentFormat(
  fileName: string,
  mimeType?: string
): SupportedDocumentFormat {
  const lowerName = fileName.trim().toLowerCase();
  const lowerMime = (mimeType ?? '').trim().toLowerCase();

  if (
    lowerName.endsWith('.cbz') ||
    lowerMime === 'application/vnd.comicbook+zip' ||
    lowerMime === 'application/x-cbz' ||
    lowerMime === 'application/cbz'
  ) {
    return 'cbz';
  }
  if (
    lowerName.endsWith('.comic.json') ||
    lowerName.endsWith('.comic') ||
    lowerMime === 'application/vnd.lumitalk.comic+json'
  ) {
    return 'comic';
  }
  if (
    lowerName.endsWith('.epub') ||
    lowerMime === 'application/epub+zip' ||
    lowerMime.includes('epub+zip')
  ) {
    return 'epub';
  }
  if (
    lowerName.endsWith('.docx') ||
    lowerMime.includes('wordprocessingml.document')
  ) {
    return 'docx';
  }
  if (lowerName.endsWith('.pdf') || lowerMime === 'application/pdf') {
    return 'pdf';
  }
  if (
    lowerName.endsWith('.md') ||
    lowerName.endsWith('.markdown') ||
    lowerMime === 'text/markdown'
  ) {
    return 'md';
  }
  if (lowerName.endsWith('.txt') || lowerMime === 'text/plain') {
    return 'txt';
  }

  throw new Error(
    `暂不支持的文件格式：${fileName || mimeType || '未知格式'}。请上传 .txt、.md、.docx、.pdf、.epub 或 .cbz 文件。`
  );
}

function toUint8Array(data: Uint8Array | ArrayBuffer): Uint8Array {
  return data instanceof Uint8Array ? data : new Uint8Array(data);
}

function stripFileExtension(fileName: string): string {
  const base = fileName.trim().replace(/^.*[\\/]/, '');
  const stripped = base
    .replace(/\.(txt|md|markdown|docx|pdf|epub|cbz|comic\.json|comic)$/i, '')
    .trim();
  return stripped || '导入文档';
}

function decodeUtf8(bytes: Uint8Array): string {
  if (bytes.length === 0) return '';
  if (typeof TextDecoder !== 'undefined') {
    try {
      return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    } catch {
      // fall through to manual UTF-8 decoder
    }
  }
  let out = '';
  let i = 0;
  while (i < bytes.length) {
    const b0 = bytes[i++]!;
    if (b0 < 0x80) {
      out += String.fromCharCode(b0);
    } else if ((b0 & 0xe0) === 0xc0 && i < bytes.length) {
      const b1 = bytes[i++]!;
      out += String.fromCharCode(((b0 & 0x1f) << 6) | (b1 & 0x3f));
    } else if ((b0 & 0xf0) === 0xe0 && i + 1 < bytes.length) {
      const b1 = bytes[i++]!;
      const b2 = bytes[i++]!;
      out += String.fromCharCode(
        ((b0 & 0x0f) << 12) | ((b1 & 0x3f) << 6) | (b2 & 0x3f)
      );
    } else if ((b0 & 0xf8) === 0xf0 && i + 2 < bytes.length) {
      const b1 = bytes[i++]!;
      const b2 = bytes[i++]!;
      const b3 = bytes[i++]!;
      const cp =
        ((b0 & 0x07) << 18) |
        ((b1 & 0x3f) << 12) |
        ((b2 & 0x3f) << 6) |
        (b3 & 0x3f);
      const offset = cp - 0x10000;
      out += String.fromCharCode(
        0xd800 + (offset >> 10),
        0xdc00 + (offset & 0x3ff)
      );
    } else {
      out += '\uFFFD';
    }
  }
  return out;
}

function decodeUtf16Be(bytes: Uint8Array): string {
  let out = '';
  const start =
    bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff ? 2 : 0;
  for (let i = start; i + 1 < bytes.length; i += 2) {
    const code = (bytes[i]! << 8) | bytes[i + 1]!;
    out += String.fromCharCode(code);
  }
  return out;
}

function decodeUtf16Le(bytes: Uint8Array): string {
  let out = '';
  const start =
    bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe ? 2 : 0;
  for (let i = start; i + 1 < bytes.length; i += 2) {
    const code = bytes[i]! | (bytes[i + 1]! << 8);
    out += String.fromCharCode(code);
  }
  return out;
}

function decodeTextBytes(bytes: Uint8Array): string {
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return decodeUtf16Be(bytes);
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return decodeUtf16Le(bytes);
  }
  const hasUtf8Bom =
    bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  if (!hasUtf8Bom && typeof TextDecoder !== 'undefined') {
    try {
      const strictUtf8 = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      return strictUtf8.startsWith('\uFEFF') ? strictUtf8.slice(1) : strictUtf8;
    } catch {
      // 非合法 UTF-8（常见于国内 GBK / GB18030 编码 TXT 书源），尝试用 gb18030 自动解码
      try {
        const gbText = new TextDecoder('gb18030', { fatal: false }).decode(bytes);
        return gbText.startsWith('\uFEFF') ? gbText.slice(1) : gbText;
      } catch {
        // 运行环境不支持 gb18030 时回退宽松 UTF-8
      }
    }
  }
  const text = decodeUtf8(bytes);
  return text.startsWith('\uFEFF') ? text.slice(1) : text;
}

function normalizeNewlines(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\u0000/g, '');
}

// ---------------------------------------------------------------------------
// 2. 纯 TypeScript RFC 1951 Deflate-Raw 解压器（+ Web/Node DecompressionStream）
// ---------------------------------------------------------------------------

const LENGTH_BASE = [
  3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67,
  83, 99, 115, 131, 163, 195, 227, 258,
];
const LENGTH_EXTRA = [
  0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5,
  5, 5, 0,
];
const DIST_BASE = [
  1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513,
  769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577,
];
const DIST_EXTRA = [
  0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11,
  11, 12, 12, 13, 13,
];
const CODE_LENGTH_ORDER = [
  16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15,
];

interface HuffmanTable {
  maxBits: number;
  codes: Map<number, number>; // key = (len << 16) | code -> symbol
}

function buildHuffmanTable(lengths: number[]): HuffmanTable {
  let maxBits = 0;
  for (const len of lengths) {
    if (len > maxBits) maxBits = len;
  }
  const blCount = new Array<number>(maxBits + 1).fill(0);
  for (const len of lengths) {
    if (len > 0) blCount[len]! += 1;
  }

  const nextCode = new Array<number>(maxBits + 1).fill(0);
  let code = 0;
  for (let bits = 1; bits <= maxBits; bits += 1) {
    code = (code + blCount[bits - 1]!) << 1;
    nextCode[bits] = code;
  }

  const codes = new Map<number, number>();
  for (let sym = 0; sym < lengths.length; sym += 1) {
    const len = lengths[sym]!;
    if (len > 0) {
      const assigned = nextCode[len]!;
      nextCode[len] = assigned + 1;
      codes.set((len << 16) | assigned, sym);
    }
  }
  return { maxBits, codes };
}

function buildFixedLitLenTable(): HuffmanTable {
  const lengths = new Array<number>(288).fill(0);
  for (let i = 0; i <= 143; i += 1) lengths[i] = 8;
  for (let i = 144; i <= 255; i += 1) lengths[i] = 9;
  for (let i = 256; i <= 279; i += 1) lengths[i] = 7;
  for (let i = 280; i <= 287; i += 1) lengths[i] = 8;
  return buildHuffmanTable(lengths);
}

function buildFixedDistTable(): HuffmanTable {
  return buildHuffmanTable(new Array<number>(32).fill(5));
}

const FIXED_LIT_LEN_TABLE = buildFixedLitLenTable();
const FIXED_DIST_TABLE = buildFixedDistTable();

class BitReader {
  private bytePos = 0;
  private bitBuf = 0;
  private bitCount = 0;

  constructor(private readonly data: Uint8Array) {}

  readBits(n: number): number {
    while (this.bitCount < n) {
      if (this.bytePos >= this.data.length) {
        throw new Error('Deflate 数据流提前结束');
      }
      this.bitBuf |= this.data[this.bytePos++]! << this.bitCount;
      this.bitCount += 8;
    }
    const val = this.bitBuf & ((1 << n) - 1);
    this.bitBuf >>>= n;
    this.bitCount -= n;
    return val;
  }

  alignToByte(): void {
    const drop = this.bitCount & 7;
    if (drop > 0) {
      this.bitBuf >>>= drop;
      this.bitCount -= drop;
    }
  }

  readByteAligned(): number {
    this.alignToByte();
    if (this.bitCount >= 8) {
      const b = this.bitBuf & 0xff;
      this.bitBuf >>>= 8;
      this.bitCount -= 8;
      return b;
    }
    if (this.bytePos >= this.data.length) {
      throw new Error('Deflate 未压缩块越界');
    }
    return this.data[this.bytePos++]!;
  }

  readUint16LEAligned(): number {
    const lo = this.readByteAligned();
    const hi = this.readByteAligned();
    return lo | (hi << 8);
  }

  decodeSymbol(table: HuffmanTable): number {
    let code = 0;
    for (let len = 1; len <= table.maxBits; len += 1) {
      code = (code << 1) | this.readBits(1);
      const sym = table.codes.get((len << 16) | code);
      if (sym !== undefined) {
        return sym;
      }
    }
    throw new Error('无效的 Huffman 编码');
  }
}

const MAX_DEFLATE_OUTPUT_BYTES = 64 * 1024 * 1024; // 单条目解压硬上限 64 MB，防高压缩比 ZIP/PDF 炸弹 OOM

/** 纯 TypeScript RFC 1951 deflate-raw 解压（零原生依赖，支持 BTYPE 0/1/2） */
export function inflateRawPureTs(
  compressed: Uint8Array,
  maxOutputBytes: number = MAX_DEFLATE_OUTPUT_BYTES
): Uint8Array {
  const reader = new BitReader(compressed);
  const out: number[] = [];
  let isFinal = 0;

  while (!isFinal) {
    isFinal = reader.readBits(1);
    const btype = reader.readBits(2);

    if (btype === 0) {
      const len = reader.readUint16LEAligned();
      const nlen = reader.readUint16LEAligned();
      if ((len ^ 0xffff) !== nlen) {
        throw new Error('Deflate 未压缩块长度校验失败');
      }
      if (out.length + len > maxOutputBytes) {
        throw new Error('文档解压后体积超出安全上限，已中止解析。');
      }
      for (let i = 0; i < len; i += 1) {
        out.push(reader.readByteAligned());
      }
    } else if (btype === 1 || btype === 2) {
      let litLenTable: HuffmanTable;
      let distTable: HuffmanTable;

      if (btype === 1) {
        litLenTable = FIXED_LIT_LEN_TABLE;
        distTable = FIXED_DIST_TABLE;
      } else {
        const hlit = reader.readBits(5) + 257;
        const hdist = reader.readBits(5) + 1;
        const hclen = reader.readBits(4) + 4;

        const codeLenLengths = new Array<number>(19).fill(0);
        for (let i = 0; i < hclen; i += 1) {
          codeLenLengths[CODE_LENGTH_ORDER[i]!] = reader.readBits(3);
        }
        const codeLenTable = buildHuffmanTable(codeLenLengths);

        const combinedLengths: number[] = [];
        const total = hlit + hdist;
        while (combinedLengths.length < total) {
          const sym = reader.decodeSymbol(codeLenTable);
          if (sym <= 15) {
            combinedLengths.push(sym);
          } else if (sym === 16) {
            if (combinedLengths.length === 0) {
              throw new Error('Deflate 动态码表重复长度无效');
            }
            const repeat = reader.readBits(2) + 3;
            const prev = combinedLengths[combinedLengths.length - 1]!;
            for (let r = 0; r < repeat; r += 1) combinedLengths.push(prev);
          } else if (sym === 17) {
            const repeat = reader.readBits(3) + 3;
            for (let r = 0; r < repeat; r += 1) combinedLengths.push(0);
          } else if (sym === 18) {
            const repeat = reader.readBits(7) + 11;
            for (let r = 0; r < repeat; r += 1) combinedLengths.push(0);
          } else {
            throw new Error(`未知动态码表符号：${sym}`);
          }
        }

        litLenTable = buildHuffmanTable(combinedLengths.slice(0, hlit));
        distTable = buildHuffmanTable(combinedLengths.slice(hlit, total));
      }

      while (true) {
        const sym = reader.decodeSymbol(litLenTable);
        if (sym < 256) {
          if (out.length >= maxOutputBytes) {
            throw new Error('文档解压后体积超出安全上限，已中止解析。');
          }
          out.push(sym);
        } else if (sym === 256) {
          break;
        } else {
          const lenIdx = sym - 257;
          if (lenIdx < 0 || lenIdx >= LENGTH_BASE.length) {
            throw new Error(`无效长度编码：${sym}`);
          }
          const length =
            LENGTH_BASE[lenIdx]! + reader.readBits(LENGTH_EXTRA[lenIdx]!);
          const distSym = reader.decodeSymbol(distTable);
          if (distSym < 0 || distSym >= DIST_BASE.length) {
            throw new Error(`无效距离编码：${distSym}`);
          }
          const distance =
            DIST_BASE[distSym]! + reader.readBits(DIST_EXTRA[distSym]!);
          if (distance > out.length) {
            throw new Error('Deflate 回溯距离越界');
          }
          if (out.length + length > maxOutputBytes) {
            throw new Error('文档解压后体积超出安全上限，已中止解析。');
          }
          for (let i = 0; i < length; i += 1) {
            out.push(out[out.length - distance]!);
          }
        }
      }
    } else {
      throw new Error(`非法 Deflate 块类型：${btype}`);
    }
  }

  return new Uint8Array(out);
}

/** 优先尝试平台原生 DecompressionStream('deflate-raw')，不可用或失败时自动回退纯 TS inflate */
export async function inflateRawBytes(
  compressed: Uint8Array,
  maxOutputBytes: number = MAX_DEFLATE_OUTPUT_BYTES
): Promise<Uint8Array> {
  if (typeof DecompressionStream !== 'undefined') {
    let overflowError: Error | null = null;
    try {
      const ds = new DecompressionStream('deflate-raw');
      const writer = ds.writable.getWriter();
      const copy = new Uint8Array(compressed.byteLength);
      copy.set(compressed);
      const writePromise = writer
        .write(copy)
        .then(() => writer.close())
        .catch(() => undefined);
      const reader = ds.readable.getReader();
      const chunks: Uint8Array[] = [];
      let totalLen = 0;
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value) {
          totalLen += value.byteLength;
          if (totalLen > maxOutputBytes) {
            overflowError = new Error('文档解压后体积超出安全上限，已中止解析。');
            await reader.cancel().catch(() => undefined);
            break;
          }
          chunks.push(value);
        }
      }
      await writePromise;
      if (overflowError) {
        throw overflowError;
      }
      const merged = new Uint8Array(totalLen);
      let offset = 0;
      for (const chunk of chunks) {
        merged.set(chunk, offset);
        offset += chunk.byteLength;
      }
      return merged;
    } catch (err) {
      if (overflowError) throw overflowError;
      if (err instanceof Error && err.message.includes('超出安全上限')) throw err;
      // 回退至纯 TS 解压
    }
  }
  return inflateRawPureTs(compressed, maxOutputBytes);
}

async function inflateZlibBytes(zlibBytes: Uint8Array): Promise<Uint8Array> {
  if (zlibBytes.length < 2) {
    throw new Error('Zlib 数据长度不足');
  }
  const cmf = zlibBytes[0]!;
  const flg = zlibBytes[1]!;
  const isZlibHeader =
    (cmf & 0x0f) === 8 && ((cmf << 8) + flg) % 31 === 0;
  if (isZlibHeader) {
    const hasDict = (flg & 0x20) !== 0;
    const startOffset = hasDict ? 6 : 2;
    const rawSlice = zlibBytes.subarray(
      startOffset,
      Math.max(startOffset, zlibBytes.length - 4)
    );
    try {
      return await inflateRawBytes(rawSlice);
    } catch {
      return inflateRawPureTs(zlibBytes.subarray(startOffset));
    }
  }
  return inflateRawBytes(zlibBytes);
}

// ---------------------------------------------------------------------------
// 3. .docx 解析（纯 TS ZIP + word/document.xml 段落提取）
// ---------------------------------------------------------------------------

export interface ZipEntry {
  fileName: string;
  compressionMethod: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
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

export function parseZipEntries(bytes: Uint8Array): ZipEntry[] {
  const entries: ZipEntry[] = [];

  // 1. 优先从末尾定位 EOCD (0x06054b50) 并解析 Central Directory
  const minEocdPos = Math.max(0, bytes.length - 65557);
  let eocdPos = -1;
  for (let i = bytes.length - 22; i >= minEocdPos; i -= 1) {
    if (readUint32LE(bytes, i) === 0x06054b50) {
      eocdPos = i;
      break;
    }
  }

  if (eocdPos >= 0) {
    const cdSize = readUint32LE(bytes, eocdPos + 12);
    const cdOffset = readUint32LE(bytes, eocdPos + 16);
    let cursor = cdOffset;
    const cdEnd = Math.min(bytes.length, cdOffset + cdSize);

    while (cursor + 46 <= cdEnd) {
      if (readUint32LE(bytes, cursor) !== 0x02014b50) break;
      const compressionMethod = readUint16LE(bytes, cursor + 10);
      const compressedSize = readUint32LE(bytes, cursor + 20);
      const uncompressedSize = readUint32LE(bytes, cursor + 24);
      const fileNameLen = readUint16LE(bytes, cursor + 28);
      const extraLen = readUint16LE(bytes, cursor + 30);
      const commentLen = readUint16LE(bytes, cursor + 32);
      const localHeaderOffset = readUint32LE(bytes, cursor + 42);
      const nameStart = cursor + 46;
      const fileName = decodeUtf8(
        bytes.subarray(nameStart, nameStart + fileNameLen)
      );
      entries.push({
        fileName,
        compressionMethod,
        compressedSize,
        uncompressedSize,
        localHeaderOffset,
      });
      cursor = nameStart + fileNameLen + extraLen + commentLen;
    }
  }

  if (entries.length > 0) {
    return entries;
  }

  // 2. 兜底：顺序扫描 Local File Header (0x04034b50)
  let offset = 0;
  while (offset + 30 <= bytes.length) {
    if (readUint32LE(bytes, offset) !== 0x04034b50) break;
    const compressionMethod = readUint16LE(bytes, offset + 8);
    const compressedSize = readUint32LE(bytes, offset + 18);
    const uncompressedSize = readUint32LE(bytes, offset + 22);
    const fileNameLen = readUint16LE(bytes, offset + 26);
    const extraLen = readUint16LE(bytes, offset + 28);
    const nameStart = offset + 30;
    const fileName = decodeUtf8(
      bytes.subarray(nameStart, nameStart + fileNameLen)
    );
    const dataStart = nameStart + fileNameLen + extraLen;
    entries.push({
      fileName,
      compressionMethod,
      compressedSize,
      uncompressedSize,
      localHeaderOffset: offset,
    });
    if (compressedSize === 0 && uncompressedSize === 0) {
      offset = dataStart;
    } else {
      offset = dataStart + compressedSize;
    }
  }

  return entries;
}

export async function extractZipEntryBytes(
  bytes: Uint8Array,
  entry: ZipEntry
): Promise<Uint8Array> {
  const lhOffset = entry.localHeaderOffset;
  if (
    lhOffset + 30 > bytes.length ||
    readUint32LE(bytes, lhOffset) !== 0x04034b50
  ) {
    throw new Error(`ZIP 条目本地头损坏：${entry.fileName}`);
  }
  const nameLen = readUint16LE(bytes, lhOffset + 26);
  const extraLen = readUint16LE(bytes, lhOffset + 28);
  const dataStart = lhOffset + 30 + nameLen + extraLen;
  const dataEnd = Math.min(bytes.length, dataStart + entry.compressedSize);
  const rawPayload = bytes.subarray(dataStart, dataEnd);

  if (entry.compressionMethod === 0) {
    return rawPayload;
  }
  if (entry.compressionMethod === 8) {
    return inflateRawBytes(rawPayload);
  }
  throw new Error(
    `暂不支持的 ZIP 压缩算法（method=${entry.compressionMethod}）：${entry.fileName}`
  );
}

function safeFromCodePoint(cp: number): string {
  if (!Number.isInteger(cp) || cp < 0 || cp > 0x10ffff) return '';
  if (cp >= 0xd800 && cp <= 0xdfff) return '';
  try {
    return String.fromCodePoint(cp);
  } catch {
    return '';
  }
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) =>
      safeFromCodePoint(Number.parseInt(hex, 16))
    )
    .replace(/&#(\d+);/g, (_, dec: string) =>
      safeFromCodePoint(Number.parseInt(dec, 10))
    )
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function extractTextFromWordXml(xml: string): { text: string; bookTitle?: string } {
  let bookTitle: string | undefined;
  const paragraphs: string[] = [];
  const pRegex = /<w:p(?:\s[^>]*)?>([\s\S]*?)<\/w:p>/g;
  let pMatch: RegExpExecArray | null;

  while ((pMatch = pRegex.exec(xml)) !== null) {
    const pBody = pMatch[1] ?? '';

    // 探测 Word 标题样式，自动补全 Markdown 标题前缀以支持章节拆分
    let headingPrefix = '';
    const styleMatch = /<w:pStyle\b[^>]*w:val="([^"]+)"/i.exec(pBody);
    const styleVal = styleMatch?.[1] ?? '';
    if (/^(Heading1|标题\s*1|1)$/i.test(styleVal)) {
      headingPrefix = '# ';
    } else if (/^(Heading2|标题\s*2|2)$/i.test(styleVal)) {
      headingPrefix = '## ';
    } else if (/^(Heading3|标题\s*3|3)$/i.test(styleVal)) {
      headingPrefix = '### ';
    }

    const tokenRegex =
      /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:(br|cr|tab)(?:\s[^>]*)?\/>/g;
    let tMatch: RegExpExecArray | null;
    let buf = '';

    while ((tMatch = tokenRegex.exec(pBody)) !== null) {
      if (tMatch[1] !== undefined) {
        buf += decodeXmlEntities(tMatch[1]);
      } else if (tMatch[2] === 'tab') {
        buf += '\t';
      } else if (tMatch[2] === 'br' || tMatch[2] === 'cr') {
        buf += '\n';
      }
    }

    const cleaned = buf.trim();
    if (cleaned.length > 0) {
      if (!paragraphs.length && /^(Title|标题)$/i.test(styleVal) &&
          cleaned.length <= 96 && !cleaned.includes('\n')) {
        bookTitle = cleaned;
      }
      const alreadyHasHeading =
        /^\s*(#{1,6}\s+|第[零一二三四五六七八九十百千万0-9]+[章节回篇部分卷])/.test(
          cleaned
        );
      paragraphs.push(
        headingPrefix && !alreadyHasHeading
          ? `${headingPrefix}${cleaned}`
          : cleaned
      );
    }
  }

  return { text: normalizeNewlines(paragraphs.join('\n\n')), bookTitle };
}

export async function parseDocxBytes(
  bytes: Uint8Array
): Promise<{ text: string; warnings: string[]; bookTitle?: string }> {
  const warnings: string[] = [];
  if (bytes.length < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
    warnings.push(
      '该文件不是有效的 .docx（ZIP）格式，请确认文件未损坏或另存为 .txt/.md 后导入。'
    );
    return { text: '', warnings };
  }

  const entries = parseZipEntries(bytes);
  const docEntry = entries.find(
    (entry) => entry.fileName.toLowerCase() === 'word/document.xml'
  );

  if (!docEntry) {
    warnings.push(
      '未在 .docx 压缩包中找到 word/document.xml，可能是旧版 .doc 或已加密文档，建议另存为标准 .docx 或 .txt 后重试。'
    );
    return { text: '', warnings };
  }

  const xmlBytes = await extractZipEntryBytes(bytes, docEntry);
  const xml = decodeUtf8(xmlBytes);
  const { text, bookTitle } = extractTextFromWordXml(xml);

  if (text.trim().length === 0) {
    warnings.push(
      '未能从该 .docx 中提取到正文文字（文档可能仅包含图片或为空白），建议直接复制文字粘贴导入。'
    );
  }

  return { text, warnings, bookTitle };
}

// ---------------------------------------------------------------------------
// 4. .pdf 解析（纯 TS 文本流 + FlateDecode + 字体级 ToUnicode/Encoding + 乱码质量告警）
// ---------------------------------------------------------------------------

export const PDF_GARBLED_TEXT_WARNING =
  '检测到该 PDF 存在自定义字体编码，提取文本可能含乱码，导入前请仔细核对或改为粘贴正文';

export const PDF_FONT_SCOPE_AMBIGUOUS_WARNING =
  '检测到该 PDF 部分内容流无法确定页面级字体作用域（多页复用同名局部字体或缺少页面资源映射），提取文本可能与原文存在偏差，请仔细核对原文或另存为 .txt/.md 后导入。';

export const PDF_FALLBACK_STREAM_SCAN_WARNING =
  '未能解析该 PDF 的标准页面树结构，已启用兜底全流扫描提取正文，内容顺序或历史修订文本可能与最终页面存在偏差，导入前请仔细核对原文。';

export const PDF_EMPTY_ACTIVE_PAGES_WARNING =
  '该 PDF 当前生效页面不含可提取文字，可能为空白页、已清空正文或纯图片扫描件，请核对原文档或改用 .txt/.md / 粘贴正文导入。';

export const PDF_PARTIAL_EXTRACTION_WARNING =
  '部分页面未完整解析（PDF_PARTIAL_EXTRACTION_WARNING）：因触及对象展开或页数安全上限，部分页面正文可能缺失，请核对原文后再导入';

export const PDF_UNSUPPORTED_ENCODING_WARNING =
  '部分内容使用暂不支持的编码滤镜或最新修订对象流解压失败（PDF_UNSUPPORTED_ENCODING_WARNING）：当前提取结果可能缺失或含旧稿风险，请仅在本地核对原文档后再导入';

function formatTruncatedPagesLabel(pages: readonly number[]): string {
  if (pages.length === 0) return '';
  if (pages.length <= 12) {
    return pages.join('、');
  }
  const ranges: string[] = [];
  let start = pages[0]!;
  let prev = start;
  for (let i = 1; i < pages.length; i += 1) {
    const cur = pages[i]!;
    if (cur === prev + 1) {
      prev = cur;
    } else {
      ranges.push(start === prev ? `${start}` : `${start}-${prev}`);
      start = cur;
      prev = cur;
    }
  }
  ranges.push(start === prev ? `${start}` : `${start}-${prev}`);
  return ranges.join('、');
}

export function buildPdfPartialExtractionWarning(
  truncatedPages: readonly number[]
): string {
  const label = formatTruncatedPagesLabel(truncatedPages);
  return label
    ? `${PDF_PARTIAL_EXTRACTION_WARNING}（未完整解析页码：第 ${label} 页）。`
    : `${PDF_PARTIAL_EXTRACTION_WARNING}。`;
}

export function buildPdfUnsupportedEncodingWarning(
  affectedPages: readonly number[],
  unsupportedFilters: readonly string[] = [],
  hasRevisionRisk = false
): string {
  const details: string[] = [];
  const pagesLabel = formatTruncatedPagesLabel(affectedPages);
  if (pagesLabel) {
    details.push(`受影响页码：第 ${pagesLabel} 页`);
  }
  if (unsupportedFilters.length > 0) {
    details.push(`涉及滤镜：${unsupportedFilters.join(' / ')}`);
  }
  if (hasRevisionRisk) {
    details.push('最新修订对象流或交叉引用未能完整解压，可能含旧稿风险');
  }
  return details.length > 0
    ? `${PDF_UNSUPPORTED_ENCODING_WARNING}（${details.join('；')}）。`
    : `${PDF_UNSUPPORTED_ENCODING_WARNING}。`;
}

function isPdfWhitespaceByte(byte: number): boolean {
  return (
    byte === 0x00 ||
    byte === 0x09 ||
    byte === 0x0a ||
    byte === 0x0c ||
    byte === 0x0d ||
    byte === 0x20
  );
}

/**
 * 纯 TS PDF `/ASCIIHexDecode`（`/AHx`）解码器：
 * 忽略 PDF 空白字符，遇 `>` 结束符停止；若有效十六进制字符为奇数，末位按规范补 0。
 */
export function decodeAsciiHex(bytes: Uint8Array): Uint8Array | null {
  const out: number[] = [];
  let highNibble = -1;

  for (let i = 0; i < bytes.length; i += 1) {
    const b = bytes[i]!;
    if (isPdfWhitespaceByte(b)) {
      continue;
    }
    if (b === 0x3e) {
      // '>' EOD marker
      break;
    }
    let nibble = -1;
    if (b >= 0x30 && b <= 0x39) {
      nibble = b - 0x30;
    } else if (b >= 0x41 && b <= 0x46) {
      nibble = b - 0x41 + 10;
    } else if (b >= 0x61 && b <= 0x66) {
      nibble = b - 0x61 + 10;
    } else {
      return null;
    }

    if (highNibble < 0) {
      highNibble = nibble;
    } else {
      out.push((highNibble << 4) | nibble);
      highNibble = -1;
    }
  }

  if (highNibble >= 0) {
    out.push(highNibble << 4);
  }

  return new Uint8Array(out);
}

/**
 * 纯 TS PDF `/ASCII85Decode`（`/A85`）解码器：
 * 支持可选 `<~` 前缀、`~>` 结束符、`z` 全零 4 字节压缩、空白忽略与 2..4 字符尾块补齐。
 */
export function decodeAscii85(bytes: Uint8Array): Uint8Array | null {
  const out: number[] = [];
  let i = 0;

  while (i < bytes.length && isPdfWhitespaceByte(bytes[i]!)) {
    i += 1;
  }
  if (i + 1 < bytes.length && bytes[i] === 0x3c && bytes[i + 1] === 0x7e) {
    // Optional '<~' prefix
    i += 2;
  }

  const tuple = [0, 0, 0, 0, 0];
  let tupleCount = 0;

  for (; i < bytes.length; i += 1) {
    const b = bytes[i]!;
    if (isPdfWhitespaceByte(b)) {
      continue;
    }
    if (b === 0x7e) {
      // '~>' EOD marker (tolerate whitespace before '>')
      let j = i + 1;
      while (j < bytes.length && isPdfWhitespaceByte(bytes[j]!)) {
        j += 1;
      }
      if (j < bytes.length && bytes[j] === 0x3e) {
        break;
      }
      return null;
    }
    if (b === 0x7a) {
      // 'z' shorthand for 0x00000000, only valid on 5-char boundary
      if (tupleCount !== 0) {
        return null;
      }
      out.push(0, 0, 0, 0);
      continue;
    }
    if (b < 0x21 || b > 0x75) {
      // Must be in '!' (33) .. 'u' (117)
      return null;
    }
    tuple[tupleCount] = b - 0x21;
    tupleCount += 1;
    if (tupleCount === 5) {
      const val =
        (((tuple[0]! * 85 + tuple[1]!) * 85 + tuple[2]!) * 85 + tuple[3]!) *
          85 +
        tuple[4]!;
      if (val > 0xffffffff) {
        return null;
      }
      out.push(
        (val >>> 24) & 0xff,
        (val >>> 16) & 0xff,
        (val >>> 8) & 0xff,
        val & 0xff
      );
      tupleCount = 0;
    }
  }

  if (tupleCount === 1) {
    return null;
  }
  if (tupleCount > 1) {
    for (let k = tupleCount; k < 5; k += 1) {
      tuple[k] = 84; // pad with 'u' (84)
    }
    const val =
      (((tuple[0]! * 85 + tuple[1]!) * 85 + tuple[2]!) * 85 + tuple[3]!) * 85 +
      tuple[4]!;
    if (val > 0xffffffff) {
      return null;
    }
    const emitCount = tupleCount - 1;
    if (emitCount >= 1) out.push((val >>> 24) & 0xff);
    if (emitCount >= 2) out.push((val >>> 16) & 0xff);
    if (emitCount >= 3) out.push((val >>> 8) & 0xff);
  }

  return new Uint8Array(out);
}

export interface ExtractedTextQualityReport {
  isLikelyGarbled: boolean;
  reasons: string[];
  readableRatio: number;
  suspiciousRatio: number;
}

const WIN_ANSI_HIGH_MAP: Readonly<Record<number, string>> = {
  0x80: '€',
  0x82: '‚',
  0x83: 'ƒ',
  0x84: '„',
  0x85: '…',
  0x86: '†',
  0x87: '‡',
  0x88: 'ˆ',
  0x89: '‰',
  0x8a: 'Š',
  0x8b: '‹',
  0x8c: 'Œ',
  0x8e: 'Ž',
  0x91: '‘',
  0x92: '’',
  0x93: '“',
  0x94: '”',
  0x95: '•',
  0x96: '–',
  0x97: '—',
  0x98: '˜',
  0x99: '™',
  0x9a: 'š',
  0x9b: '›',
  0x9c: 'œ',
  0x9e: 'ž',
  0x9f: 'Ÿ',
};

const MAC_ROMAN_HIGH_MAP: Readonly<Record<number, string>> = {
  0x80: 'Ä',
  0x81: 'Å',
  0x82: 'Ç',
  0x83: 'É',
  0x84: 'Ñ',
  0x85: 'Ö',
  0x86: 'Ü',
  0x87: 'á',
  0x88: 'à',
  0x89: 'â',
  0x8a: 'ä',
  0x8b: 'ã',
  0x8c: 'å',
  0x8d: 'ç',
  0x8e: 'é',
  0x8f: 'è',
  0x90: 'ê',
  0x91: 'ë',
  0x92: 'í',
  0x93: 'ì',
  0x94: 'î',
  0x95: 'ï',
  0x96: 'ñ',
  0x97: 'ó',
  0x98: 'ò',
  0x99: 'ô',
  0x9a: 'ö',
  0x9b: 'õ',
  0x9c: 'ú',
  0x9d: 'ù',
  0x9e: 'û',
  0x9f: 'ü',
  0xa0: '†',
  0xa1: '°',
  0xa2: '¢',
  0xa3: '£',
  0xa4: '§',
  0xa5: '•',
  0xa6: '¶',
  0xa7: 'ß',
  0xa8: '®',
  0xa9: '©',
  0xaa: '™',
  0xc7: '«',
  0xc8: '»',
  0xc9: '…',
  0xca: ' ',
  0xd0: '–',
  0xd1: '—',
  0xd2: '“',
  0xd3: '”',
  0xd4: '‘',
  0xd5: '’',
};

const COMMON_PDF_GLYPH_NAMES: Readonly<Record<string, string>> = {
  space: ' ',
  nbspace: ' ',
  exclam: '!',
  quotedbl: '"',
  numbersign: '#',
  dollar: '$',
  percent: '%',
  ampersand: '&',
  quotesingle: "'",
  parenleft: '(',
  parenright: ')',
  asterisk: '*',
  plus: '+',
  comma: ',',
  hyphen: '-',
  minus: '-',
  period: '.',
  slash: '/',
  zero: '0',
  one: '1',
  two: '2',
  three: '3',
  four: '4',
  five: '5',
  six: '6',
  seven: '7',
  eight: '8',
  nine: '9',
  colon: ':',
  semicolon: ';',
  less: '<',
  equal: '=',
  greater: '>',
  question: '?',
  at: '@',
  bracketleft: '[',
  backslash: '\\',
  bracketright: ']',
  asciicircum: '^',
  underscore: '_',
  grave: '`',
  braceleft: '{',
  bar: '|',
  braceright: '}',
  asciitilde: '~',
  bullet: '•',
  ellipsis: '…',
  endash: '–',
  emdash: '—',
  quoteleft: '‘',
  quoteright: '’',
  quotedblleft: '“',
  quotedblright: '”',
  fi: 'fi',
  fl: 'fl',
  ff: 'ff',
  ffi: 'ffi',
  ffl: 'ffl',
  Euro: '€',
};

function resolvePdfGlyphName(glyphName: string): string | null {
  if (!glyphName) return null;
  if (glyphName.length === 1) {
    return glyphName;
  }
  const direct = COMMON_PDF_GLYPH_NAMES[glyphName];
  if (direct !== undefined) {
    return direct;
  }
  const uniMatch = /^uni([0-9A-Fa-f]{4,8})$/.exec(glyphName);
  if (uniMatch?.[1]) {
    const hex = uniMatch[1];
    let out = '';
    for (let i = 0; i + 4 <= hex.length; i += 4) {
      const cp = Number.parseInt(hex.slice(i, i + 4), 16);
      if (Number.isFinite(cp) && cp > 0) {
        out += String.fromCodePoint(cp);
      }
    }
    if (out.length > 0) return out;
  }
  const uMatch = /^u([0-9A-Fa-f]{4,6})$/.exec(glyphName);
  if (uMatch?.[1]) {
    const cp = Number.parseInt(uMatch[1], 16);
    if (Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff) {
      return String.fromCodePoint(cp);
    }
  }
  return null;
}

function buildEncodingByteMap(
  baseEncoding: string | undefined,
  differencesBody?: string
): Map<number, string> {
  const map = new Map<number, string>();
  if (baseEncoding === 'WinAnsiEncoding') {
    for (const [k, v] of Object.entries(WIN_ANSI_HIGH_MAP)) {
      map.set(Number(k), v);
    }
  } else if (baseEncoding === 'MacRomanEncoding') {
    for (const [k, v] of Object.entries(MAC_ROMAN_HIGH_MAP)) {
      map.set(Number(k), v);
    }
  }

  if (differencesBody) {
    const tokenRegex = /(\d+)|\/([^\s/\[\]()<>]+)/g;
    let m: RegExpExecArray | null;
    let currentCode = -1;
    while ((m = tokenRegex.exec(differencesBody)) !== null) {
      if (m[1] !== undefined) {
        currentCode = Number.parseInt(m[1], 10);
      } else if (m[2] !== undefined && currentCode >= 0 && currentCode <= 255) {
        const resolved = resolvePdfGlyphName(m[2]);
        if (resolved !== null) {
          map.set(currentCode, resolved);
        }
        currentCode += 1;
      }
    }
  }
  return map;
}

interface PdfFontMaps {
  globalCMap: Map<string, string>;
  fontCMaps: Map<string, Map<string, string>>;
  fontByteMaps: Map<string, Map<number, string>>;
}

function bytesToLatin1(bytes: Uint8Array): string {
  const chunks: string[] = [];
  const step = 16384;
  for (let i = 0; i < bytes.length; i += step) {
    const slice = bytes.subarray(i, Math.min(bytes.length, i + step));
    let s = '';
    for (let j = 0; j < slice.length; j += 1) {
      s += String.fromCharCode(slice[j]!);
    }
    chunks.push(s);
  }
  return chunks.join('');
}

function decodeHexToUnicode(hex: string, preferUtf16Be = false): string {
  const clean = hex.replace(/\s+/g, '');
  if (clean.length === 0) return '';
  const padded = clean.length % 2 === 1 ? `${clean}0` : clean;
  const raw = new Uint8Array(padded.length / 2);
  for (let i = 0; i < raw.length; i += 1) {
    raw[i] = Number.parseInt(padded.slice(i * 2, i * 2 + 2), 16);
  }
  if (raw.length >= 2 && raw[0] === 0xfe && raw[1] === 0xff) {
    return decodeUtf16Be(raw);
  }

  if (raw.length >= 2 && raw.length % 2 === 0) {
    let allPrintableAscii = true;
    let hasZeroHighByte = false;
    for (let i = 0; i < raw.length; i += 1) {
      const b = raw[i]!;
      if (!(b === 0x09 || b === 0x0a || b === 0x0d || (b >= 0x20 && b <= 0x7e))) {
        allPrintableAscii = false;
      }
      if (i % 2 === 0 && b === 0x00) {
        hasZeroHighByte = true;
      }
    }

    if (preferUtf16Be || hasZeroHighByte || !allPrintableAscii) {
      let out = '';
      for (let i = 0; i < raw.length; i += 2) {
        const code = (raw[i]! << 8) | raw[i + 1]!;
        // 处理 UTF-16BE 代理对
        if (
          code >= 0xd800 &&
          code <= 0xdbff &&
          i + 3 < raw.length
        ) {
          const low = (raw[i + 2]! << 8) | raw[i + 3]!;
          if (low >= 0xdc00 && low <= 0xdfff) {
            const cp = ((code - 0xd800) << 10) + (low - 0xdc00) + 0x10000;
            out += String.fromCodePoint(cp);
            i += 2;
            continue;
          }
        }
        if (code >= 0x20 && code !== 0x7f) {
          out += String.fromCharCode(code);
        }
      }
      if (out.length > 0) return out;
    }
  }

  return decodeUtf8(raw);
}

function incrementUtf16BeHex(dstHex: string, step: number): string {
  if (step === 0) {
    return decodeHexToUnicode(dstHex, true);
  }
  const clean = dstHex.replace(/\s+/g, '');
  if (clean.length <= 4) {
    const baseCode = Number.parseInt(clean, 16);
    if (Number.isFinite(baseCode) && baseCode + step <= 0x10ffff) {
      return String.fromCodePoint(baseCode + step);
    }
    return '';
  }
  // 多码元目标：递增末尾 16-bit 码元
  const prefixHex = clean.slice(0, clean.length - 4);
  const tailCode = Number.parseInt(clean.slice(clean.length - 4), 16);
  const nextTail = (tailCode + step) & 0xffff;
  return decodeHexToUnicode(
    `${prefixHex}${nextTail.toString(16).padStart(4, '0')}`,
    true
  );
}

function parseToUnicodeCMap(
  streamText: string,
  cmap: Map<string, string>
): void {
  if (!streamText.includes('beginbfchar') && !streamText.includes('beginbfrange')) {
    return;
  }

  const bfCharBlock = /beginbfchar([\s\S]*?)endbfchar/g;
  let m: RegExpExecArray | null;
  while ((m = bfCharBlock.exec(streamText)) !== null) {
    const pairRegex = /<([0-9a-fA-F\s]+)>\s*<([0-9a-fA-F\s]+)>/g;
    let p: RegExpExecArray | null;
    while ((p = pairRegex.exec(m[1]!)) !== null) {
      const src = p[1]!.replace(/\s+/g, '').toUpperCase();
      const dst = decodeHexToUnicode(p[2]!, true);
      if (src && dst) cmap.set(src, dst);
    }
  }

  const bfRangeBlock = /beginbfrange([\s\S]*?)endbfrange/g;
  while ((m = bfRangeBlock.exec(streamText)) !== null) {
    const blockBody = m[1]!;
    // 形式 A：<start> <end> [<dst1> <dst2> ...]
    const arrayRangeRegex =
      /<([0-9a-fA-F\s]+)>\s*<([0-9a-fA-F\s]+)>\s*\[([\s\S]*?)\]/g;
    let ar: RegExpExecArray | null;
    while ((ar = arrayRangeRegex.exec(blockBody)) !== null) {
      const startHex = ar[1]!.replace(/\s+/g, '');
      const endHex = ar[2]!.replace(/\s+/g, '');
      const start = Number.parseInt(startHex, 16);
      const end = Number.parseInt(endHex, 16);
      const hexLen = startHex.length;
      const dstHexMatches = Array.from(ar[3]!.matchAll(/<([0-9a-fA-F\s]+)>/g));
      const maxSpan = Math.min(end - start, dstHexMatches.length - 1, 512);
      for (let step = 0; step <= maxSpan; step += 1) {
        const key = (start + step)
          .toString(16)
          .toUpperCase()
          .padStart(hexLen, '0');
        const dst = decodeHexToUnicode(dstHexMatches[step]![1]!, true);
        if (dst) cmap.set(key, dst);
      }
    }

    // 形式 B：<start> <end> <dstStart>
    const scalarRangeRegex =
      /<([0-9a-fA-F\s]+)>\s*<([0-9a-fA-F\s]+)>\s*<([0-9a-fA-F\s]+)>/g;
    let r: RegExpExecArray | null;
    while ((r = scalarRangeRegex.exec(blockBody)) !== null) {
      const startHex = r[1]!.replace(/\s+/g, '');
      const endHex = r[2]!.replace(/\s+/g, '');
      const dstHex = r[3]!.replace(/\s+/g, '');
      const start = Number.parseInt(startHex, 16);
      const end = Number.parseInt(endHex, 16);
      const hexLen = startHex.length;
      const maxSpan = Math.min(end - start, 512);
      for (let step = 0; step <= maxSpan; step += 1) {
        const key = (start + step)
          .toString(16)
          .toUpperCase()
          .padStart(hexLen, '0');
        const dst = incrementUtf16BeHex(dstHex, step);
        if (dst) cmap.set(key, dst);
      }
    }
  }
}

function decodePdfLiteralBytes(raw: string): Uint8Array {
  const bytes: number[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i]!;
    if (ch === '\\' && i + 1 < raw.length) {
      const next = raw[++i]!;
      switch (next) {
        case 'n':
          bytes.push(0x0a);
          break;
        case 'r':
          bytes.push(0x0d);
          break;
        case 't':
          bytes.push(0x09);
          break;
        case 'b':
          bytes.push(0x08);
          break;
        case 'f':
          bytes.push(0x0c);
          break;
        case '(':
        case ')':
        case '\\':
          bytes.push(next.charCodeAt(0));
          break;
        case '\r':
          if (raw[i + 1] === '\n') i += 1;
          break;
        case '\n':
          break;
        default: {
          if (next >= '0' && next <= '7') {
            let oct = next;
            if (raw[i + 1] && raw[i + 1]! >= '0' && raw[i + 1]! <= '7') {
              oct += raw[++i]!;
            }
            if (raw[i + 1] && raw[i + 1]! >= '0' && raw[i + 1]! <= '7') {
              oct += raw[++i]!;
            }
            bytes.push(Number.parseInt(oct, 8) & 0xff);
          } else {
            bytes.push(next.charCodeAt(0) & 0xff);
          }
        }
      }
    } else {
      bytes.push(ch.charCodeAt(0) & 0xff);
    }
  }
  return new Uint8Array(bytes);
}

function decodePdfLiteralString(
  raw: string,
  activeCMap?: Map<string, string>,
  activeByteMap?: Map<number, string>
): string {
  const arr = decodePdfLiteralBytes(raw);
  if (arr.length >= 2 && arr[0] === 0xfe && arr[1] === 0xff) {
    return decodeUtf16Be(arr);
  }

  // 若当前字体具备 1 字节 ToUnicode CMap，优先尝试逐字节映射
  if (activeCMap && activeCMap.size > 0 && arr.length > 0) {
    let mapped = '';
    let hits = 0;
    for (let i = 0; i < arr.length; i += 1) {
      const hex2 = arr[i]!.toString(16).toUpperCase().padStart(2, '0');
      const val = activeCMap.get(hex2);
      if (val !== undefined) {
        mapped += val;
        hits += 1;
      } else {
        mapped += String.fromCharCode(arr[i]!);
      }
    }
    if (hits > 0 && hits / arr.length >= 0.4) {
      return mapped;
    }
  }

  // 若当前字体具备 Encoding / Differences 映射表，逐字节应用
  if (activeByteMap && activeByteMap.size > 0 && arr.length > 0) {
    let out = '';
    let hasMapped = false;
    for (let i = 0; i < arr.length; i += 1) {
      const b = arr[i]!;
      const mapped = activeByteMap.get(b);
      if (mapped !== undefined) {
        out += mapped;
        hasMapped = true;
      } else {
        out += String.fromCharCode(b);
      }
    }
    if (hasMapped) {
      return out;
    }
  }

  return decodeUtf8(arr);
}

function decodeHexUsingMap(
  cleanHex: string,
  cmap: Map<string, string>
): { text: string; hitCount: number; totalUnits: number } {
  if (cmap.size === 0 || cleanHex.length === 0) {
    return { text: '', hitCount: 0, totalUnits: 0 };
  }

  // 统计 CMap 中常见码长（支持 4 位 2 字节、2 位 1 字节及 8 位 4 字节）
  let has4 = false;
  let has2 = false;
  let has8 = false;
  for (const key of cmap.keys()) {
    if (key.length === 4) has4 = true;
    else if (key.length === 2) has2 = true;
    else if (key.length === 8) has8 = true;
  }

  const candidateWidths: number[] = [];
  if (has8) candidateWidths.push(8);
  if (has4) candidateWidths.push(4);
  if (has2) candidateWidths.push(2);
  if (candidateWidths.length === 0) {
    return { text: '', hitCount: 0, totalUnits: 0 };
  }

  let mapped = '';
  let hitCount = 0;
  let totalUnits = 0;
  let i = 0;
  while (i < cleanHex.length) {
    let matched = false;
    for (const width of candidateWidths) {
      if (i + width <= cleanHex.length) {
        const key = cleanHex.slice(i, i + width);
        const val = cmap.get(key);
        if (val !== undefined) {
          mapped += val;
          hitCount += 1;
          totalUnits += 1;
          i += width;
          matched = true;
          break;
        }
      }
    }
    if (!matched) {
      const step = has4 && !has2 && i + 4 <= cleanHex.length ? 4 : 2;
      const chunk = cleanHex.slice(i, Math.min(cleanHex.length, i + step));
      const fallbackChar = decodeHexToUnicode(chunk, false);
      mapped += fallbackChar;
      totalUnits += 1;
      i += step;
    }
  }

  return { text: mapped, hitCount, totalUnits };
}

function decodePdfHexWithCMap(
  hex: string,
  activeCMap?: Map<string, string>,
  globalCMap?: Map<string, string>,
  activeByteMap?: Map<number, string>
): string {
  const clean = hex.replace(/\s+/g, '').toUpperCase();
  if (clean.length === 0) return '';

  if (clean.startsWith('FEFF')) {
    return decodeHexToUnicode(clean, true);
  }

  if (activeCMap && activeCMap.size > 0) {
    const res = decodeHexUsingMap(clean, activeCMap);
    if (res.hitCount > 0) return res.text;
  }

  if (globalCMap && globalCMap.size > 0) {
    const res = decodeHexUsingMap(clean, globalCMap);
    if (res.hitCount > 0) return res.text;
  }

  if (activeByteMap && activeByteMap.size > 0 && clean.length % 2 === 0) {
    let out = '';
    let hasMapped = false;
    for (let i = 0; i < clean.length; i += 2) {
      const byteVal = Number.parseInt(clean.slice(i, i + 2), 16);
      const mapped = activeByteMap.get(byteVal);
      if (mapped !== undefined) {
        out += mapped;
        hasMapped = true;
      } else {
        out += String.fromCharCode(byteVal);
      }
    }
    if (hasMapped) return out;
  }

  return decodeHexToUnicode(clean, false);
}

function isPdfDelimiterOrWhitespace(ch: string | undefined): boolean {
  if (ch === undefined) return true;
  return /[\s()<>[\]{}/%]/.test(ch);
}

function findMatchingPdfEt(
  content: string,
  startIdx: number
): { body: string; nextIdx: number } | null {
  let i = startIdx;
  while (i < content.length) {
    const ch = content[i]!;
    if (ch === '%') {
      const nl = content.indexOf('\n', i);
      i = nl >= 0 ? nl + 1 : content.length;
      continue;
    }
    if (ch === '(') {
      i = skipPdfLiteralString(content, i);
      continue;
    }
    if (ch === '<' && content[i + 1] === '<') {
      const dict = extractBalancedPdfDict(content, i);
      i = dict ? dict.endIdx : i + 2;
      continue;
    }
    if (ch === '<') {
      const closeIdx = content.indexOf('>', i + 1);
      i = closeIdx >= 0 ? closeIdx + 1 : i + 1;
      continue;
    }
    if (
      ch === 'E' &&
      content[i + 1] === 'T' &&
      isPdfDelimiterOrWhitespace(content[i - 1]) &&
      isPdfDelimiterOrWhitespace(content[i + 2])
    ) {
      return { body: content.slice(startIdx, i), nextIdx: i + 2 };
    }
    i += 1;
  }
  return null;
}

function extractTextFromBtBlock(
  body: string,
  fontMaps: PdfFontMaps,
  initialActiveFont: string | null
): { text: string; activeFontName: string | null } {
  const lineChunks: string[] = [];
  let activeFontName = initialActiveFont;

  // 扫描字体切换 /F1 12 Tf、字面量 (str) Tj/TJ、十六进制 <hex> Tj/TJ 以及数组 [...] TJ
  let i = 0;
  while (i < body.length) {
    const ch = body[i]!;
    const activeCMap = activeFontName
      ? fontMaps.fontCMaps.get(activeFontName)
      : undefined;
    const activeByteMap = activeFontName
      ? fontMaps.fontByteMaps.get(activeFontName)
      : undefined;

    if (ch === '%') {
      const nl = body.indexOf('\n', i);
      i = nl >= 0 ? nl + 1 : body.length;
    } else if (ch === '/') {
      const tfMatch = /^\/([A-Za-z0-9_.+:#-]+)\s+[-+]?\d*\.?\d+\s+Tf\b/.exec(
        body.slice(i, i + 80)
      );
      if (tfMatch?.[1]) {
        activeFontName = tfMatch[1];
        i += tfMatch[0].length;
        continue;
      }
      i += 1;
    } else if (ch === '(') {
      let depth = 1;
      let j = i + 1;
      while (j < body.length && depth > 0) {
        if (body[j] === '\\') {
          j += 2;
          continue;
        }
        if (body[j] === '(') depth += 1;
        else if (body[j] === ')') depth -= 1;
        j += 1;
      }
      const literal = body.slice(i + 1, j - 1);
      const rest = body.slice(j, j + 16);
      if (/^\s*(Tj|'|"|TJ)/.test(rest)) {
        lineChunks.push(
          decodePdfLiteralString(literal, activeCMap, activeByteMap)
        );
      }
      i = j;
    } else if (ch === '<' && body[i + 1] !== '<') {
      const end = body.indexOf('>', i + 1);
      if (end < 0) break;
      const hex = body.slice(i + 1, end);
      const rest = body.slice(end + 1, end + 16);
      if (/^\s*(Tj|'|"|TJ)/.test(rest)) {
        lineChunks.push(
          decodePdfHexWithCMap(
            hex,
            activeCMap,
            fontMaps.globalCMap,
            activeByteMap
          )
        );
      }
      i = end + 1;
    } else if (ch === '[') {
      // 解析 [...] TJ
      let j = i + 1;
      const arrayPieces: string[] = [];
      while (j < body.length && body[j] !== ']') {
        if (body[j] === '(') {
          let depth = 1;
          let k = j + 1;
          while (k < body.length && depth > 0) {
            if (body[k] === '\\') {
              k += 2;
              continue;
            }
            if (body[k] === '(') depth += 1;
            else if (body[k] === ')') depth -= 1;
            k += 1;
          }
          arrayPieces.push(
            decodePdfLiteralString(
              body.slice(j + 1, k - 1),
              activeCMap,
              activeByteMap
            )
          );
          j = k;
        } else if (body[j] === '<' && body[j + 1] !== '<') {
          const end = body.indexOf('>', j + 1);
          if (end < 0) break;
          arrayPieces.push(
            decodePdfHexWithCMap(
              body.slice(j + 1, end),
              activeCMap,
              fontMaps.globalCMap,
              activeByteMap
            )
          );
          j = end + 1;
        } else {
          // 识别大负值字距偏移（<= -120 通常代表词间空格）
          const numMatch = /^(-?\d+(?:\.\d+)?)/.exec(body.slice(j, j + 16));
          if (numMatch?.[1]) {
            const kern = Number(numMatch[1]);
            if (
              Number.isFinite(kern) &&
              kern <= -120 &&
              arrayPieces.length > 0 &&
              !arrayPieces[arrayPieces.length - 1]!.endsWith(' ')
            ) {
              arrayPieces.push(' ');
            }
            j += numMatch[0].length;
          } else {
            j += 1;
          }
        }
      }
      const afterBracket = body.slice(j + 1, j + 12);
      if (/^\s*TJ/.test(afterBracket) && arrayPieces.length > 0) {
        lineChunks.push(arrayPieces.join(''));
      }
      i = j + 1;
    } else if (
      (ch === 'T' &&
        (body[i + 1] === '*' || body[i + 1] === 'd' || body[i + 1] === 'D')) &&
      (i === 0 || /\s/.test(body[i - 1]!))
    ) {
      if (
        lineChunks.length > 0 &&
        !lineChunks[lineChunks.length - 1]!.endsWith('\n')
      ) {
        lineChunks.push('\n');
      }
      i += 2;
    } else {
      i += 1;
    }
  }

  return { text: lineChunks.join('').trim(), activeFontName };
}

function extractTextFromPdfContentStream(
  content: string,
  fontMaps: PdfFontMaps,
  options?: { onInvokeXObject?: (xObjectName: string) => string }
): string {
  const parts: string[] = [];
  let activeFontName: string | null = null;
  let i = 0;

  while (i < content.length) {
    const ch = content[i]!;

    if (ch === '%') {
      const nl = content.indexOf('\n', i);
      i = nl >= 0 ? nl + 1 : content.length;
      continue;
    }

    if (ch === '(') {
      i = skipPdfLiteralString(content, i);
      continue;
    }

    if (ch === '<' && content[i + 1] === '<') {
      const dict = extractBalancedPdfDict(content, i);
      i = dict ? dict.endIdx : i + 2;
      continue;
    }

    if (ch === '<') {
      const closeIdx = content.indexOf('>', i + 1);
      i = closeIdx >= 0 ? closeIdx + 1 : i + 1;
      continue;
    }

    if (
      ch === 'B' &&
      content[i + 1] === 'T' &&
      isPdfDelimiterOrWhitespace(content[i - 1]) &&
      isPdfDelimiterOrWhitespace(content[i + 2])
    ) {
      const matched = findMatchingPdfEt(content, i + 2);
      if (matched) {
        const res = extractTextFromBtBlock(
          matched.body,
          fontMaps,
          activeFontName
        );
        activeFontName = res.activeFontName;
        if (res.text.length > 0) {
          parts.push(res.text);
        }
        i = matched.nextIdx;
        continue;
      }
      i += 2;
      continue;
    }

    if (ch === '/') {
      const tfMatch = /^\/([A-Za-z0-9_.+:#-]+)\s+[-+]?\d*\.?\d+\s+Tf(?=$|[\s()<>[\]{}/%])/.exec(
        content.slice(i, i + 80)
      );
      if (tfMatch?.[1]) {
        activeFontName = tfMatch[1];
        i += tfMatch[0].length;
        continue;
      }

      let nameEnd = i + 1;
      while (nameEnd < content.length && isPdfNameChar(content[nameEnd])) {
        nameEnd += 1;
      }
      const resName = content.slice(i + 1, nameEnd);
      let afterName = nameEnd;
      while (afterName < content.length && /\s/.test(content[afterName]!)) {
        afterName += 1;
      }

      if (
        resName.length > 0 &&
        content[afterName] === 'D' &&
        content[afterName + 1] === 'o' &&
        isPdfDelimiterOrWhitespace(content[afterName + 2])
      ) {
        if (options?.onInvokeXObject) {
          const xobjText = options.onInvokeXObject(resName);
          if (xobjText.length > 0) {
            parts.push(xobjText);
          }
        }
        i = afterName + 2;
        continue;
      }

      i = nameEnd;
      continue;
    }

    i += 1;
  }

  return parts.join('\n');
}

function hasReadableText(text: string): boolean {
  const readable = text.match(/[\u4e00-\u9fffA-Za-z0-9]/g) ?? [];
  return readable.length >= 2;
}

/**
 * 启发式评估提取文本的可读性质量，用于识别 PDF 自定义字体编码缺失导致的乱码。
 */
export function assessExtractedTextQuality(
  text: string
): ExtractedTextQualityReport {
  const nonSpace = text.replace(/\s+/g, '');
  const total = nonSpace.length;
  if (total === 0) {
    return {
      isLikelyGarbled: false,
      reasons: [],
      readableRatio: 0,
      suspiciousRatio: 0,
    };
  }

  const reasons: string[] = [];

  const controlMatches =
    text.match(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g) ?? [];
  const puaOrReplacementMatches =
    nonSpace.match(/[\uFFFD\uE000-\uF8FF\uFFF0-\uFFFF]/g) ?? [];
  const c1AndWeirdSymbolMatches =
    nonSpace.match(/[\u0080-\u009F#$%&*+/<=>@\\^_`{|}~]/g) ?? [];
  const cjkMatches = nonSpace.match(/[\u4e00-\u9fff]/g) ?? [];
  const letterMatches = nonSpace.match(/[A-Za-z]/g) ?? [];
  const digitMatches = nonSpace.match(/[0-9]/g) ?? [];

  const readableCore =
    cjkMatches.length + letterMatches.length + digitMatches.length;
  const readableRatio = readableCore / total;
  const suspiciousCount =
    controlMatches.length +
    puaOrReplacementMatches.length +
    c1AndWeirdSymbolMatches.length;
  const suspiciousRatio = suspiciousCount / total;

  // 1. 异常控制字符或替身符/私用区字符
  if (
    controlMatches.length >= 3 ||
    (total >= 8 && controlMatches.length / total >= 0.03)
  ) {
    reasons.push('包含异常控制字符');
  }
  if (
    puaOrReplacementMatches.length >= 2 ||
    (total >= 8 && puaOrReplacementMatches.length / total >= 0.02)
  ) {
    reasons.push('包含私用区或替换符（U+FFFD）');
  }

  // 2. 异常非字母符号比例过高（常见于未映射字形偏移，如 GENERAL MARKET NOTICES 变 4&/&3"- ."3,&5）
  if (total >= 10 && c1AndWeirdSymbolMatches.length / total >= 0.14) {
    reasons.push('异常符号占比过高');
  }

  // 3. 整体可读文字（汉字/字母/数字）占比过低
  if (total >= 12 && readableRatio < 0.45) {
    reasons.push('可读文字比例过低');
  }

  // 4. 非中文为主文本的低可读词率检测（排除正常英文单词与正常数字）
  const cjkRatio = cjkMatches.length / total;
  if (total >= 16 && cjkRatio < 0.15) {
    const tokens = text
      .trim()
      .split(/\s+/)
      .filter((t) => t.length > 0);
    if (tokens.length >= 3) {
      const cleanWords = tokens.filter((tok) => {
        const stripped = tok.replace(/^["'([{]+|["')\]}.,!?;:]+$/g, '');
        return (
          /^[A-Za-z]{2,}(?:[-'][A-Za-z]+)*$/.test(stripped) ||
          /^\d+(?:[.,:/-]\d+)*%?$/.test(stripped)
        );
      });
      if (cleanWords.length / tokens.length < 0.35) {
        reasons.push('非中文文本可读词率过低');
      }

      // 连续 4+ 字母但几乎完全不含元音的移位乱码检测（如 XQZPKV MNBVXZ）
      const longAlphaWords = tokens
        .map((tok) => tok.replace(/[^A-Za-z]/g, ''))
        .filter((w) => w.length >= 4);
      if (longAlphaWords.length >= 3) {
        const vowellessCount = longAlphaWords.filter(
          (w) => !/[aeiouyAEIOUY]/.test(w)
        ).length;
        if (vowellessCount / longAlphaWords.length >= 0.6) {
          reasons.push('字母组合疑似编码偏移乱码');
        }
      }
    }
  }

  return {
    isLikelyGarbled: reasons.length > 0,
    reasons,
    readableRatio: Math.round(readableRatio * 1000) / 1000,
    suspiciousRatio: Math.round(suspiciousRatio * 1000) / 1000,
  };
}

type PdfDictEntryValue =
  | { kind: 'dict'; body: string }
  | { kind: 'array'; body: string }
  | { kind: 'ref'; objId: number }
  | { kind: 'name'; name: string }
  | { kind: 'number'; value: number };

interface ParsedFontBinding {
  fontName: string;
  objId?: number;
  inlineDictBody?: string;
}

interface ScopedPdfPage {
  pageObjId: number;
  contentObjIds: number[];
  fontBindings: Map<string, ParsedFontBinding>;
  fontMaps: PdfFontMaps;
  definedFonts: Set<string>;
  xObjectBindings: Map<string, number>;
}

function isPdfNameChar(ch: string | undefined): boolean {
  return ch !== undefined && /[A-Za-z0-9_.+:#-]/.test(ch);
}

function skipPdfLiteralString(text: string, openParenIdx: number): number {
  let depth = 1;
  let i = openParenIdx + 1;
  while (i < text.length && depth > 0) {
    const ch = text[i]!;
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '(') depth += 1;
    else if (ch === ')') depth -= 1;
    i += 1;
  }
  return i;
}

function extractBalancedPdfDict(
  text: string,
  openIdx: number
): { body: string; endIdx: number } | null {
  if (text[openIdx] !== '<' || text[openIdx + 1] !== '<') return null;
  let depth = 1;
  let i = openIdx + 2;
  while (i < text.length && depth > 0) {
    const ch = text[i]!;
    if (ch === '%') {
      const nl = text.indexOf('\n', i);
      i = nl >= 0 ? nl + 1 : text.length;
      continue;
    }
    if (ch === '(') {
      i = skipPdfLiteralString(text, i);
      continue;
    }
    if (ch === '<' && text[i + 1] === '<') {
      depth += 1;
      i += 2;
      continue;
    }
    if (ch === '>' && text[i + 1] === '>') {
      depth -= 1;
      i += 2;
      if (depth === 0) {
        return { body: text.slice(openIdx + 2, i - 2), endIdx: i };
      }
      continue;
    }
    i += 1;
  }
  return null;
}

function extractBalancedPdfArray(
  text: string,
  openIdx: number
): { body: string; endIdx: number } | null {
  if (text[openIdx] !== '[') return null;
  let depth = 1;
  let i = openIdx + 1;
  while (i < text.length && depth > 0) {
    const ch = text[i]!;
    if (ch === '%') {
      const nl = text.indexOf('\n', i);
      i = nl >= 0 ? nl + 1 : text.length;
      continue;
    }
    if (ch === '(') {
      i = skipPdfLiteralString(text, i);
      continue;
    }
    if (ch === '[') {
      depth += 1;
      i += 1;
      continue;
    }
    if (ch === ']') {
      depth -= 1;
      i += 1;
      if (depth === 0) {
        return { body: text.slice(openIdx + 1, i - 1), endIdx: i };
      }
      continue;
    }
    i += 1;
  }
  return null;
}

function getPdfTopDictBody(rawDictText: string): string | null {
  const openIdx = rawDictText.indexOf('<<');
  if (openIdx < 0) return null;
  const extracted = extractBalancedPdfDict(rawDictText, openIdx);
  return extracted ? extracted.body : null;
}

function getPdfDictEntry(
  dictBody: string,
  targetKey: string
): PdfDictEntryValue | null {
  let i = 0;
  let dictDepth = 0;
  let arrDepth = 0;

  while (i < dictBody.length) {
    const ch = dictBody[i]!;
    if (ch === '%') {
      const nl = dictBody.indexOf('\n', i);
      i = nl >= 0 ? nl + 1 : dictBody.length;
      continue;
    }
    if (ch === '(') {
      i = skipPdfLiteralString(dictBody, i);
      continue;
    }
    if (ch === '<' && dictBody[i + 1] === '<') {
      dictDepth += 1;
      i += 2;
      continue;
    }
    if (ch === '>' && dictBody[i + 1] === '>') {
      dictDepth = Math.max(0, dictDepth - 1);
      i += 2;
      continue;
    }
    if (ch === '[') {
      arrDepth += 1;
      i += 1;
      continue;
    }
    if (ch === ']') {
      arrDepth = Math.max(0, arrDepth - 1);
      i += 1;
      continue;
    }

    if (dictDepth === 0 && arrDepth === 0 && ch === '/') {
      let nameEnd = i + 1;
      while (nameEnd < dictBody.length && isPdfNameChar(dictBody[nameEnd])) {
        nameEnd += 1;
      }
      const keyName = dictBody.slice(i + 1, nameEnd);
      i = nameEnd;

      if (keyName === targetKey) {
        while (i < dictBody.length && /\s/.test(dictBody[i]!)) {
          i += 1;
        }
        if (dictBody[i] === '<' && dictBody[i + 1] === '<') {
          const nested = extractBalancedPdfDict(dictBody, i);
          return nested ? { kind: 'dict', body: nested.body } : null;
        }
        if (dictBody[i] === '[') {
          const arr = extractBalancedPdfArray(dictBody, i);
          return arr ? { kind: 'array', body: arr.body } : null;
        }
        const refMatch = /^(\d+)\s+\d+\s+R\b/.exec(dictBody.slice(i, i + 32));
        if (refMatch?.[1]) {
          return { kind: 'ref', objId: Number.parseInt(refMatch[1], 10) };
        }
        if (dictBody[i] === '/') {
          let valEnd = i + 1;
          while (valEnd < dictBody.length && isPdfNameChar(dictBody[valEnd])) {
            valEnd += 1;
          }
          return { kind: 'name', name: dictBody.slice(i + 1, valEnd) };
        }
        const numMatch = /^([-+]?\d+(?:\.\d+)?)(?=$|[\s()<>[\]{}/%])/.exec(
          dictBody.slice(i, i + 32)
        );
        if (numMatch?.[1]) {
          const value = Number(numMatch[1]);
          if (Number.isFinite(value)) {
            return { kind: 'number', value };
          }
        }
        return null;
      }
      continue;
    }

    i += 1;
  }

  return null;
}

function parsePdfFontBindingsFromDictBody(
  fontDictBody: string
): ParsedFontBinding[] {
  const bindings: ParsedFontBinding[] = [];
  let i = 0;

  while (i < fontDictBody.length) {
    const ch = fontDictBody[i]!;
    if (ch === '%') {
      const nl = fontDictBody.indexOf('\n', i);
      i = nl >= 0 ? nl + 1 : fontDictBody.length;
      continue;
    }
    if (ch === '(') {
      i = skipPdfLiteralString(fontDictBody, i);
      continue;
    }
    if (ch === '<' && fontDictBody[i + 1] === '<') {
      const nested = extractBalancedPdfDict(fontDictBody, i);
      i = nested ? nested.endIdx : i + 2;
      continue;
    }
    if (ch === '/') {
      let nameEnd = i + 1;
      while (
        nameEnd < fontDictBody.length &&
        isPdfNameChar(fontDictBody[nameEnd])
      ) {
        nameEnd += 1;
      }
      const fontName = fontDictBody.slice(i + 1, nameEnd);
      i = nameEnd;
      while (i < fontDictBody.length && /\s/.test(fontDictBody[i]!)) {
        i += 1;
      }
      const refMatch = /^(\d+)\s+\d+\s+R\b/.exec(fontDictBody.slice(i, i + 32));
      if (fontName && refMatch?.[1]) {
        const objId = Number.parseInt(refMatch[1], 10);
        if (Number.isFinite(objId)) {
          bindings.push({ fontName, objId });
        }
        i += refMatch[0].length;
        continue;
      }
      if (fontName && fontDictBody[i] === '<' && fontDictBody[i + 1] === '<') {
        const inlineDict = extractBalancedPdfDict(fontDictBody, i);
        if (inlineDict) {
          bindings.push({ fontName, inlineDictBody: inlineDict.body });
          i = inlineDict.endIdx;
          continue;
        }
      }
      continue;
    }
    i += 1;
  }

  return bindings;
}

function extractIndirectRefsFromText(text: string): number[] {
  const ids: number[] = [];
  const regex = /(\d+)\s+\d+\s+R\b/g;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(text)) !== null) {
    const objId = Number.parseInt(m[1]!, 10);
    if (Number.isFinite(objId)) {
      ids.push(objId);
    }
  }
  return ids;
}

function buildSingleFontDecoder(
  fontDictText: string,
  objectDicts: Map<number, string>,
  objectStreams: Map<number, string>,
  cmapObjIds: Set<number>
): { cmap: Map<string, string>; byteMap: Map<number, string> | null } {
  const cmap = new Map<string, string>();
  let byteMap: Map<number, string> | null = null;
  if (!fontDictText) {
    return { cmap, byteMap };
  }

  const dictBody = getPdfTopDictBody(fontDictText) ?? fontDictText;

  // 1. 解析 /ToUnicode CMap
  const toUnicodeEntry = getPdfDictEntry(dictBody, 'ToUnicode');
  if (toUnicodeEntry?.kind === 'ref') {
    cmapObjIds.add(toUnicodeEntry.objId);
    const cmapStream = objectStreams.get(toUnicodeEntry.objId);
    if (cmapStream) {
      parseToUnicodeCMap(cmapStream, cmap);
    }
  }

  // 2. 兼容 Type0 /DescendantFonts
  const descEntry = getPdfDictEntry(dictBody, 'DescendantFonts');
  let descRefs: number[] = [];
  if (descEntry?.kind === 'array') {
    descRefs = extractIndirectRefsFromText(descEntry.body);
  } else if (descEntry?.kind === 'ref') {
    const arrObj = objectDicts.get(descEntry.objId) ?? '';
    descRefs = extractIndirectRefsFromText(arrObj);
  }
  for (const descObjId of descRefs) {
    const descRaw = objectDicts.get(descObjId) ?? '';
    const descBody = getPdfTopDictBody(descRaw) ?? descRaw;
    const descToUni = getPdfDictEntry(descBody, 'ToUnicode');
    if (descToUni?.kind === 'ref') {
      cmapObjIds.add(descToUni.objId);
      const cmapStream = objectStreams.get(descToUni.objId);
      if (cmapStream) {
        parseToUnicodeCMap(cmapStream, cmap);
      }
    }
  }

  // 3. 解析 /Encoding（间接对象 / 内联字典 / 名称）
  const encEntry = getPdfDictEntry(dictBody, 'Encoding');
  if (encEntry?.kind === 'ref') {
    const encRaw = objectDicts.get(encEntry.objId) ?? '';
    const encBody = getPdfTopDictBody(encRaw) ?? encRaw;
    const baseEnc = getPdfDictEntry(encBody, 'BaseEncoding');
    const diffEntry = getPdfDictEntry(encBody, 'Differences');
    const built = buildEncodingByteMap(
      baseEnc?.kind === 'name' ? baseEnc.name : undefined,
      diffEntry?.kind === 'array' ? diffEntry.body : undefined
    );
    if (built.size > 0) byteMap = built;
  } else if (encEntry?.kind === 'dict') {
    const baseEnc = getPdfDictEntry(encEntry.body, 'BaseEncoding');
    const diffEntry = getPdfDictEntry(encEntry.body, 'Differences');
    const built = buildEncodingByteMap(
      baseEnc?.kind === 'name' ? baseEnc.name : undefined,
      diffEntry?.kind === 'array' ? diffEntry.body : undefined
    );
    if (built.size > 0) byteMap = built;
  } else if (encEntry?.kind === 'name') {
    const built = buildEncodingByteMap(encEntry.name);
    if (built.size > 0) byteMap = built;
  }

  return { cmap, byteMap };
}

function buildFontMapsFromBindings(
  bindings: Map<string, ParsedFontBinding>,
  objectDicts: Map<number, string>,
  objectStreams: Map<number, string>,
  cmapObjIds: Set<number>,
  fallbackGlobalCMap: Map<string, string>
): PdfFontMaps {
  const fontCMaps = new Map<string, Map<string, string>>();
  const fontByteMaps = new Map<string, Map<number, string>>();

  for (const [fontName, binding] of bindings.entries()) {
    const fontDictText =
      binding.inlineDictBody !== undefined
        ? `<< ${binding.inlineDictBody} >>`
        : binding.objId !== undefined
          ? (objectDicts.get(binding.objId) ?? '')
          : '';
    if (!fontDictText) continue;

    const { cmap, byteMap } = buildSingleFontDecoder(
      fontDictText,
      objectDicts,
      objectStreams,
      cmapObjIds
    );
    if (cmap.size > 0) {
      fontCMaps.set(fontName, cmap);
    }
    if (byteMap && byteMap.size > 0) {
      fontByteMaps.set(fontName, byteMap);
    }
  }

  return { globalCMap: fallbackGlobalCMap, fontCMaps, fontByteMaps };
}

function extractFontBindingsFromResourceEntry(
  resourcesEntry: PdfDictEntryValue | null,
  objectDicts: Map<number, string>
): ParsedFontBinding[] {
  if (!resourcesEntry) return [];
  let resDictBody: string | null = null;
  if (resourcesEntry.kind === 'dict') {
    resDictBody = resourcesEntry.body;
  } else if (resourcesEntry.kind === 'ref') {
    const raw = objectDicts.get(resourcesEntry.objId);
    if (raw) {
      resDictBody = getPdfTopDictBody(raw) ?? raw;
    }
  }
  if (!resDictBody) return [];

  const fontEntry = getPdfDictEntry(resDictBody, 'Font');
  if (!fontEntry) return [];

  let fontDictBody: string | null = null;
  if (fontEntry.kind === 'dict') {
    fontDictBody = fontEntry.body;
  } else if (fontEntry.kind === 'ref') {
    const raw = objectDicts.get(fontEntry.objId);
    if (raw) {
      fontDictBody = getPdfTopDictBody(raw) ?? raw;
    }
  }
  if (!fontDictBody) return [];

  return parsePdfFontBindingsFromDictBody(fontDictBody);
}

function resolvePageFontBindingsWithInheritance(
  pageObjId: number,
  objectDicts: Map<number, string>
): Map<string, ParsedFontBinding> {
  // 沿 /Parent 向上收集祖先链，再自顶向下合并（子页面局部字体覆盖父级继承字体）
  const chain: number[] = [];
  const visited = new Set<number>();
  let currentId: number | null = pageObjId;

  while (currentId !== null && !visited.has(currentId)) {
    visited.add(currentId);
    chain.push(currentId);
    const raw = objectDicts.get(currentId);
    if (!raw) break;
    const body = getPdfTopDictBody(raw);
    if (!body) break;
    const parentEntry = getPdfDictEntry(body, 'Parent');
    currentId = parentEntry?.kind === 'ref' ? parentEntry.objId : null;
  }

  const merged = new Map<string, ParsedFontBinding>();
  for (let idx = chain.length - 1; idx >= 0; idx -= 1) {
    const nodeRaw = objectDicts.get(chain[idx]!);
    if (!nodeRaw) continue;
    const nodeBody = getPdfTopDictBody(nodeRaw);
    if (!nodeBody) continue;
    const resourcesEntry = getPdfDictEntry(nodeBody, 'Resources');
    for (const binding of extractFontBindingsFromResourceEntry(
      resourcesEntry,
      objectDicts
    )) {
      merged.set(binding.fontName, binding);
    }
  }

  return merged;
}

function parsePdfXObjectBindingsFromDictBody(
  xobjDictBody: string
): Map<string, number> {
  const bindings = new Map<string, number>();
  let i = 0;

  while (i < xobjDictBody.length) {
    const ch = xobjDictBody[i]!;
    if (ch === '%') {
      const nl = xobjDictBody.indexOf('\n', i);
      i = nl >= 0 ? nl + 1 : xobjDictBody.length;
      continue;
    }
    if (ch === '(') {
      i = skipPdfLiteralString(xobjDictBody, i);
      continue;
    }
    if (ch === '<' && xobjDictBody[i + 1] === '<') {
      const nested = extractBalancedPdfDict(xobjDictBody, i);
      i = nested ? nested.endIdx : i + 2;
      continue;
    }
    if (ch === '[') {
      const arr = extractBalancedPdfArray(xobjDictBody, i);
      i = arr ? arr.endIdx : i + 1;
      continue;
    }
    if (ch === '/') {
      let nameEnd = i + 1;
      while (
        nameEnd < xobjDictBody.length &&
        isPdfNameChar(xobjDictBody[nameEnd])
      ) {
        nameEnd += 1;
      }
      const xobjName = xobjDictBody.slice(i + 1, nameEnd);
      i = nameEnd;
      while (i < xobjDictBody.length && /\s/.test(xobjDictBody[i]!)) {
        i += 1;
      }
      const refMatch = /^(\d+)\s+\d+\s+R\b/.exec(xobjDictBody.slice(i, i + 32));
      if (xobjName && refMatch?.[1]) {
        const objId = Number.parseInt(refMatch[1], 10);
        if (Number.isFinite(objId)) {
          bindings.set(xobjName, objId);
        }
        i += refMatch[0].length;
        continue;
      }
      continue;
    }
    i += 1;
  }

  return bindings;
}

function extractXObjectBindingsFromResourceEntry(
  resourcesEntry: PdfDictEntryValue | null,
  objectDicts: Map<number, string>
): Map<string, number> {
  if (!resourcesEntry) return new Map();
  let resDictBody: string | null = null;
  if (resourcesEntry.kind === 'dict') {
    resDictBody = resourcesEntry.body;
  } else if (resourcesEntry.kind === 'ref') {
    const raw = objectDicts.get(resourcesEntry.objId);
    if (raw) {
      resDictBody = getPdfTopDictBody(raw) ?? raw;
    }
  }
  if (!resDictBody) return new Map();

  const xobjEntry = getPdfDictEntry(resDictBody, 'XObject');
  if (!xobjEntry) return new Map();

  let xobjDictBody: string | null = null;
  if (xobjEntry.kind === 'dict') {
    xobjDictBody = xobjEntry.body;
  } else if (xobjEntry.kind === 'ref') {
    const raw = objectDicts.get(xobjEntry.objId);
    if (raw) {
      xobjDictBody = getPdfTopDictBody(raw) ?? raw;
    }
  }
  if (!xobjDictBody) return new Map();

  return parsePdfXObjectBindingsFromDictBody(xobjDictBody);
}

function resolvePageXObjectBindingsWithInheritance(
  pageObjId: number,
  objectDicts: Map<number, string>
): Map<string, number> {
  const chain: number[] = [];
  const visited = new Set<number>();
  let currentId: number | null = pageObjId;

  while (currentId !== null && !visited.has(currentId)) {
    visited.add(currentId);
    chain.push(currentId);
    const raw = objectDicts.get(currentId);
    if (!raw) break;
    const body = getPdfTopDictBody(raw);
    if (!body) break;
    const parentEntry = getPdfDictEntry(body, 'Parent');
    currentId = parentEntry?.kind === 'ref' ? parentEntry.objId : null;
  }

  const merged = new Map<string, number>();
  for (let idx = chain.length - 1; idx >= 0; idx -= 1) {
    const nodeRaw = objectDicts.get(chain[idx]!);
    if (!nodeRaw) continue;
    const nodeBody = getPdfTopDictBody(nodeRaw);
    if (!nodeBody) continue;
    const resourcesEntry = getPdfDictEntry(nodeBody, 'Resources');
    for (const [name, objId] of extractXObjectBindingsFromResourceEntry(
      resourcesEntry,
      objectDicts
    ).entries()) {
      merged.set(name, objId);
    }
  }

  return merged;
}

function resolvePageContentObjIds(
  pageBody: string,
  objectDicts: Map<number, string>,
  objectStreams: Map<number, string>
): number[] {
  const contentsEntry = getPdfDictEntry(pageBody, 'Contents');
  if (!contentsEntry) return [];

  if (contentsEntry.kind === 'ref') {
    if (objectStreams.has(contentsEntry.objId)) {
      return [contentsEntry.objId];
    }
    const targetRaw = (objectDicts.get(contentsEntry.objId) ?? '').trimStart();
    // 仅当目标对象本身是 PDF 数组对象（以 '[' 开头，而非 '<< ... >>' 流字典）时才按间接内容数组展开，
    // 严禁把失败流字典内部的 '/Filter [/RunLengthDecode]' 等方括号误当成内容数组导致静默漏页！
    if (targetRaw.startsWith('[')) {
      const arr = extractBalancedPdfArray(targetRaw, 0);
      if (arr) {
        return extractIndirectRefsFromText(arr.body);
      }
    }
    return [contentsEntry.objId];
  }

  if (contentsEntry.kind === 'array') {
    return extractIndirectRefsFromText(contentsEntry.body);
  }

  return [];
}

function resolvePdfDictInt(
  dictBody: string,
  key: string,
  objectDicts?: Map<number, string>
): number | null {
  const entry = getPdfDictEntry(dictBody, key);
  if (!entry) return null;
  if (entry.kind === 'number') {
    return Math.trunc(entry.value);
  }
  if (entry.kind === 'ref' && objectDicts) {
    const raw = objectDicts.get(entry.objId);
    if (raw) {
      const m = /^\s*([-+]?\d+)/.exec(raw);
      if (m?.[1]) {
        const parsed = Number.parseInt(m[1], 10);
        if (Number.isFinite(parsed)) return parsed;
      }
    }
  }
  return null;
}

function parsePdfIntArray(arrayBody: string): number[] {
  const nums: number[] = [];
  const regex = /-?\d+/g;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(arrayBody)) !== null) {
    const parsed = Number.parseInt(m[0], 10);
    if (Number.isFinite(parsed)) {
      nums.push(parsed);
    }
  }
  return nums;
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function extractDecodeParmsDictBody(
  topDictBody: string | null,
  objectDicts: Map<number, string>
): string | null {
  if (!topDictBody) return null;
  const entry = getPdfDictEntry(topDictBody, 'DecodeParms');
  if (!entry) return null;
  if (entry.kind === 'dict') return entry.body;
  if (entry.kind === 'ref') {
    const raw = objectDicts.get(entry.objId);
    return raw ? getPdfTopDictBody(raw) : null;
  }
  if (entry.kind === 'array') {
    const openIdx = entry.body.indexOf('<<');
    if (openIdx >= 0) {
      const nested = extractBalancedPdfDict(entry.body, openIdx);
      if (nested) return nested.body;
    }
    const refs = extractIndirectRefsFromText(entry.body);
    for (const refId of refs) {
      const raw = objectDicts.get(refId);
      const body = raw ? getPdfTopDictBody(raw) : null;
      if (body) return body;
    }
  }
  return null;
}

function extractDecodeParmsForFilterIndex(
  topDictBody: string | null,
  filterIndex: number,
  objectDicts: Map<number, string>
): string | null {
  if (!topDictBody) return null;
  const entry = getPdfDictEntry(topDictBody, 'DecodeParms');
  if (!entry) return null;
  if (entry.kind === 'dict') return entry.body;
  if (entry.kind === 'ref') {
    const raw = objectDicts.get(entry.objId);
    return raw ? getPdfTopDictBody(raw) : null;
  }
  if (entry.kind === 'array') {
    const items: Array<string | null> = [];
    const body = entry.body;
    let pos = 0;
    while (pos < body.length) {
      while (pos < body.length && /\s/.test(body[pos]!)) {
        pos += 1;
      }
      if (pos >= body.length) break;
      if (body.startsWith('<<', pos)) {
        const nested = extractBalancedPdfDict(body, pos);
        if (!nested) break;
        items.push(nested.body);
        pos = nested.endIdx;
      } else if (body.startsWith('null', pos)) {
        items.push(null);
        pos += 4;
      } else {
        const refMatch = /^(\d+)\s+\d+\s+R\b/.exec(body.slice(pos));
        if (refMatch) {
          const refId = Number.parseInt(refMatch[1]!, 10);
          const raw = objectDicts.get(refId);
          items.push(raw ? getPdfTopDictBody(raw) : null);
          pos += refMatch[0].length;
        } else {
          pos += 1;
        }
      }
    }
    if (filterIndex >= 0 && filterIndex < items.length) {
      return items[filterIndex] ?? null;
    }
    return extractDecodeParmsDictBody(topDictBody, objectDicts);
  }
  return null;
}

function applyPdfStreamPredictor(
  data: Uint8Array,
  topDictBody: string | null,
  objectDicts: Map<number, string>,
  filterIndex?: number
): Uint8Array {
  const parmsBody =
    filterIndex !== undefined
      ? extractDecodeParmsForFilterIndex(topDictBody, filterIndex, objectDicts)
      : extractDecodeParmsDictBody(topDictBody, objectDicts);
  if (!parmsBody) return data;

  const predictor = resolvePdfDictInt(parmsBody, 'Predictor', objectDicts) ?? 1;
  if (predictor <= 1) return data;

  const columns = Math.max(
    1,
    resolvePdfDictInt(parmsBody, 'Columns', objectDicts) ?? 1
  );
  const colors = Math.max(
    1,
    resolvePdfDictInt(parmsBody, 'Colors', objectDicts) ?? 1
  );
  const bpc = Math.max(
    1,
    resolvePdfDictInt(parmsBody, 'BitsPerComponent', objectDicts) ?? 8
  );

  // TIFF Predictor 2（常见 8-bit 水平差分）
  if (predictor === 2 && bpc === 8) {
    const rowBytes = columns * colors;
    if (rowBytes <= 0 || data.length < rowBytes) return data;
    const out = new Uint8Array(data);
    const rowCount = Math.floor(out.length / rowBytes);
    for (let r = 0; r < rowCount; r += 1) {
      const base = r * rowBytes;
      for (let i = colors; i < rowBytes; i += 1) {
        out[base + i] = (out[base + i]! + out[base + i - colors]!) & 0xff;
      }
    }
    return out;
  }

  // PNG Predictors 10..15（PDF 1.5+ /Type /XRef 流极常见 /Predictor 12）
  if (predictor >= 10 && predictor <= 15) {
    const bpp = Math.max(1, Math.ceil((colors * bpc) / 8));
    const rowBytes = Math.ceil((columns * colors * bpc) / 8);
    const stride = rowBytes + 1;
    if (rowBytes <= 0 || data.length < stride) return data;

    const rowCount = Math.floor(data.length / stride);
    const out = new Uint8Array(rowCount * rowBytes);
    const prevRow = new Uint8Array(rowBytes);
    const curRow = new Uint8Array(rowBytes);

    for (let r = 0; r < rowCount; r += 1) {
      const rowStart = r * stride;
      const filterType = data[rowStart]!;
      for (let j = 0; j < rowBytes; j += 1) {
        const raw = data[rowStart + 1 + j]!;
        const left = j >= bpp ? curRow[j - bpp]! : 0;
        const up = prevRow[j]!;
        const upLeft = j >= bpp ? prevRow[j - bpp]! : 0;
        let recon = raw;
        if (filterType === 1) {
          recon = (raw + left) & 0xff;
        } else if (filterType === 2) {
          recon = (raw + up) & 0xff;
        } else if (filterType === 3) {
          recon = (raw + ((left + up) >> 1)) & 0xff;
        } else if (filterType === 4) {
          recon = (raw + paethPredictor(left, up, upLeft)) & 0xff;
        }
        curRow[j] = recon;
      }
      out.set(curRow, r * rowBytes);
      prevRow.set(curRow);
    }

    return out;
  }

  return data;
}

interface ParsedObjStmEntry {
  objId: number;
  body: string;
  indexInStm: number;
}

function parseObjectStreamEntries(
  topDictBody: string,
  decodedBytes: Uint8Array,
  objectDicts: Map<number, string>
): ParsedObjStmEntry[] {
  const count = resolvePdfDictInt(topDictBody, 'N', objectDicts);
  const first = resolvePdfDictInt(topDictBody, 'First', objectDicts);
  if (
    count === null ||
    first === null ||
    count <= 0 ||
    first < 0 ||
    first > decodedBytes.length
  ) {
    return [];
  }

  const decodedText = bytesToLatin1(decodedBytes);
  const headerText = decodedText.slice(0, first);
  const numTokens = headerText.match(/\d+/g);
  if (!numTokens || numTokens.length < count * 2) {
    return [];
  }

  const rawItems: Array<{
    objId: number;
    absStart: number;
    indexInStm: number;
  }> = [];
  for (let idx = 0; idx < count; idx += 1) {
    const objId = Number.parseInt(numTokens[idx * 2]!, 10);
    const relOffset = Number.parseInt(numTokens[idx * 2 + 1]!, 10);
    if (
      !Number.isFinite(objId) ||
      !Number.isFinite(relOffset) ||
      relOffset < 0
    ) {
      continue;
    }
    const absStart = first + relOffset;
    if (absStart >= decodedText.length) continue;
    rawItems.push({ objId, absStart, indexInStm: idx });
  }

  if (rawItems.length === 0) return [];

  const sortedByStart = [...rawItems].sort((a, b) => a.absStart - b.absStart);
  const endByIndex = new Map<number, number>();
  for (let i = 0; i < sortedByStart.length; i += 1) {
    const cur = sortedByStart[i]!;
    let endPos = decodedText.length;
    for (let j = i + 1; j < sortedByStart.length; j += 1) {
      if (sortedByStart[j]!.absStart > cur.absStart) {
        endPos = sortedByStart[j]!.absStart;
        break;
      }
    }
    endByIndex.set(cur.indexInStm, endPos);
  }

  const results: ParsedObjStmEntry[] = [];
  for (const item of rawItems) {
    const absEnd = endByIndex.get(item.indexInStm) ?? decodedText.length;
    const body = decodedText.slice(item.absStart, absEnd).trim();
    if (body.length > 0) {
      results.push({
        objId: item.objId,
        body,
        indexInStm: item.indexInStm,
      });
    }
  }

  return results;
}

type ParsedXrefEntry =
  | { type: 0 }
  | { type: 1; offset: number }
  | { type: 2; objStmId: number; indexInStm: number };

interface RecordedIndirectObj {
  objId: number;
  offset: number;
  dictText: string;
  streamStr: string | null;
  streamBytes: Uint8Array | null;
  isCMap: boolean;
  isObjStm: boolean;
  isXRef: boolean;
  decodeFailureKind?: 'unsupported_filter' | 'decode_failed';
  failedFilters?: string[];
}

function readBigEndianUint(
  buf: Uint8Array,
  pos: number,
  width: number
): number {
  let value = 0;
  for (let b = 0; b < width; b += 1) {
    value = value * 256 + buf[pos + b]!;
  }
  return value;
}

function extractRootRefFromTrailerAtOffset(
  latin: string,
  offset: number
): number | null {
  let pos = offset;
  while (pos < latin.length && /\s/.test(latin[pos]!)) {
    pos += 1;
  }
  if (latin.startsWith('xref', pos) && /[\s\r\n]/.test(latin[pos + 4] ?? ' ')) {
    const trailerIdx = latin.indexOf('trailer', pos + 4);
    if (trailerIdx < 0) return null;
    const dictStart = latin.indexOf('<<', trailerIdx + 7);
    if (dictStart < 0) return null;
    const dict = extractBalancedPdfDict(latin, dictStart);
    if (!dict) return null;
    const rootEntry = getPdfDictEntry(dict.body, 'Root');
    return rootEntry?.kind === 'ref' ? rootEntry.objId : null;
  }

  const objMatch = /^\d+\s+\d+\s+obj\b/.exec(latin.slice(pos, pos + 48));
  if (objMatch) {
    const dictStart = latin.indexOf('<<', pos + objMatch[0].length);
    if (dictStart < 0) return null;
    const dict = extractBalancedPdfDict(latin, dictStart);
    if (!dict) return null;
    const rootEntry = getPdfDictEntry(dict.body, 'Root');
    return rootEntry?.kind === 'ref' ? rootEntry.objId : null;
  }

  return null;
}

function resolveLatestRootObjId(
  latin: string,
  objectDicts: Map<number, string>,
  objLatestOffset: Map<number, number>,
  preferredRootObjId?: number | null
): number | null {
  if (
    preferredRootObjId !== null &&
    preferredRootObjId !== undefined &&
    objectDicts.has(preferredRootObjId)
  ) {
    return preferredRootObjId;
  }

  // 1. 优先遵循 PDF 增量更新规范：沿最后一个 startxref 定位最新 trailer / XRef 流的 /Root
  const startXrefRegex = /startxref\s+(\d+)/g;
  const startXrefOffsets: number[] = [];
  let sxMatch: RegExpExecArray | null;
  while ((sxMatch = startXrefRegex.exec(latin)) !== null) {
    const parsedOffset = Number.parseInt(sxMatch[1]!, 10);
    if (Number.isFinite(parsedOffset) && parsedOffset >= 0 && parsedOffset < latin.length) {
      startXrefOffsets.push(parsedOffset);
    }
  }
  for (let i = startXrefOffsets.length - 1; i >= 0; i -= 1) {
    const offset = startXrefOffsets[i]!;
    const rootId = extractRootRefFromTrailerAtOffset(latin, offset);
    if (rootId !== null && objectDicts.has(rootId)) {
      return rootId;
    }
  }

  // 2. 兜底扫描最后一个 trailer << ... >> 中的 /Root
  const trailerDictBodies: string[] = [];
  const trailerRegex = /trailer\s*<</g;
  let trMatch: RegExpExecArray | null;
  while ((trMatch = trailerRegex.exec(latin)) !== null) {
    const openIdx = trMatch.index + trMatch[0].length - 2;
    const dict = extractBalancedPdfDict(latin, openIdx);
    if (dict) {
      trailerDictBodies.push(dict.body);
      trailerRegex.lastIndex = dict.endIdx;
    }
  }
  for (let i = trailerDictBodies.length - 1; i >= 0; i -= 1) {
    const rootEntry = getPdfDictEntry(trailerDictBodies[i]!, 'Root');
    if (rootEntry?.kind === 'ref' && objectDicts.has(rootEntry.objId)) {
      return rootEntry.objId;
    }
  }

  // 3. 兜底扫描最新 /Type /XRef 字典中的 /Root
  const sortedObjIdsDesc = Array.from(objectDicts.keys()).sort(
    (a, b) => (objLatestOffset.get(b) ?? -1) - (objLatestOffset.get(a) ?? -1)
  );
  for (const objId of sortedObjIdsDesc) {
    const raw = objectDicts.get(objId);
    if (!raw) continue;
    const body = getPdfTopDictBody(raw);
    if (!body) continue;
    const typeEntry = getPdfDictEntry(body, 'Type');
    if (typeEntry?.kind === 'name' && typeEntry.name === 'XRef') {
      const rootEntry = getPdfDictEntry(body, 'Root');
      if (rootEntry?.kind === 'ref' && objectDicts.has(rootEntry.objId)) {
        return rootEntry.objId;
      }
    }
  }

  // 4. 若无 trailer / XRef，回退到文件中最后出现的 /Type /Catalog 对象
  for (const objId of sortedObjIdsDesc) {
    const raw = objectDicts.get(objId);
    if (!raw) continue;
    const body = getPdfTopDictBody(raw);
    if (!body) continue;
    const typeEntry = getPdfDictEntry(body, 'Type');
    if (typeEntry?.kind === 'name' && typeEntry.name === 'Catalog') {
      return objId;
    }
  }

  return null;
}

function collectOrderedPageIds(
  latin: string,
  objectDicts: Map<number, string>,
  objLatestOffset: Map<number, number>,
  preferredRootObjId?: number | null,
  failedCompressedObjIds?: ReadonlySet<number>
): {
  pageIds: number[];
  pageTreeResolved: boolean;
  declaredPageCount: number | null;
} {
  const pageObjIds = new Set<number>();
  const pagesNodeIds: number[] = [];

  for (const [objId, raw] of objectDicts.entries()) {
    const body = getPdfTopDictBody(raw);
    if (!body) continue;
    const typeEntry = getPdfDictEntry(body, 'Type');
    if (typeEntry?.kind !== 'name') continue;

    if (typeEntry.name === 'Page') {
      pageObjIds.add(objId);
    } else if (typeEntry.name === 'Pages') {
      pagesNodeIds.push(objId);
    }
  }

  const ordered: number[] = [];
  const visitedNodes = new Set<number>();

  const isPagesOrPageNode = (nodeId: number): boolean => {
    if (failedCompressedObjIds?.has(nodeId)) return false;
    const raw = objectDicts.get(nodeId);
    if (!raw) return false;
    const body = getPdfTopDictBody(raw);
    if (!body) return false;
    const typeEntry = getPdfDictEntry(body, 'Type');
    if (
      typeEntry?.kind === 'name' &&
      (typeEntry.name === 'Pages' || typeEntry.name === 'Page')
    ) {
      return true;
    }
    return Boolean(getPdfDictEntry(body, 'Kids'));
  };

  const walkPagesTree = (nodeId: number) => {
    if (visitedNodes.has(nodeId)) return;
    visitedNodes.add(nodeId);
    if (failedCompressedObjIds?.has(nodeId)) {
      ordered.push(nodeId);
      return;
    }
    const raw = objectDicts.get(nodeId);
    if (!raw) return;
    const body = getPdfTopDictBody(raw);
    if (!body) return;
    const typeEntry = getPdfDictEntry(body, 'Type');
    if (typeEntry?.kind === 'name' && typeEntry.name === 'Page') {
      ordered.push(nodeId);
      return;
    }
    const kidsEntry = getPdfDictEntry(body, 'Kids');
    let kidIds: number[] = [];
    if (kidsEntry?.kind === 'array') {
      kidIds = extractIndirectRefsFromText(kidsEntry.body);
    } else if (kidsEntry?.kind === 'ref') {
      const targetRaw = objectDicts.get(kidsEntry.objId) ?? '';
      const arrOpen = targetRaw.indexOf('[');
      if (arrOpen >= 0) {
        const arr = extractBalancedPdfArray(targetRaw, arrOpen);
        if (arr) {
          kidIds = extractIndirectRefsFromText(arr.body);
        }
      }
    }
    for (const kidId of kidIds) {
      walkPagesTree(kidId);
    }
  };

  const readDeclaredCount = (pagesNodeId: number): number | null => {
    const raw = objectDicts.get(pagesNodeId);
    const body = raw ? getPdfTopDictBody(raw) : null;
    if (!body) return null;
    const count = resolvePdfDictInt(body, 'Count', objectDicts);
    return count !== null && count >= 0 ? count : null;
  };

  // 1. 优先沿最新 /Root Catalog -> /Pages 树收集当前生效页面（严禁补入已从页面树移除的旧 /Page 对象）
  const latestRootId = resolveLatestRootObjId(
    latin,
    objectDicts,
    objLatestOffset,
    preferredRootObjId
  );
  if (latestRootId !== null) {
    const rootRaw = objectDicts.get(latestRootId);
    const rootBody = rootRaw ? getPdfTopDictBody(rootRaw) : null;
    const pagesRef = rootBody ? getPdfDictEntry(rootBody, 'Pages') : null;
    if (pagesRef?.kind === 'ref' && isPagesOrPageNode(pagesRef.objId)) {
      walkPagesTree(pagesRef.objId);
      return {
        pageIds: ordered,
        pageTreeResolved: true,
        declaredPageCount: readDeclaredCount(pagesRef.objId),
      };
    }
  }

  // 2. 若无 /Catalog，沿最新顶层 /Type /Pages（无 /Parent）节点遍历页面树
  const rootPagesCandidates = pagesNodeIds
    .filter((id) => {
      const raw = objectDicts.get(id);
      const body = raw ? getPdfTopDictBody(raw) : null;
      return Boolean(body && !getPdfDictEntry(body, 'Parent'));
    })
    .sort(
      (a, b) => (objLatestOffset.get(b) ?? -1) - (objLatestOffset.get(a) ?? -1)
    );

  if (rootPagesCandidates.length > 0) {
    walkPagesTree(rootPagesCandidates[0]!);
    return {
      pageIds: ordered,
      pageTreeResolved: true,
      declaredPageCount: readDeclaredCount(rootPagesCandidates[0]!),
    };
  }

  // 3. 完全无 /Catalog 与 /Pages 页面树结构（例如仅含裸 /Type /Page 或裸流 PDF）
  if (pageObjIds.size === 0) {
    return { pageIds: [], pageTreeResolved: false, declaredPageCount: null };
  }
  return {
    pageIds: Array.from(pageObjIds).sort((a, b) => a - b),
    pageTreeResolved: false,
    declaredPageCount: null,
  };
}

function collectAllDocumentFontObjIds(
  latin: string,
  objectDicts: Map<number, string>
): { fontNameToObjIds: Map<string, number[]>; hasFontNameConflict: boolean } {
  const fontNameToObjIds = new Map<string, number[]>();
  const recordBinding = (binding: ParsedFontBinding) => {
    if (binding.objId === undefined) return;
    const list = fontNameToObjIds.get(binding.fontName) ?? [];
    if (!list.includes(binding.objId)) list.push(binding.objId);
    fontNameToObjIds.set(binding.fontName, list);
  };

  for (const raw of objectDicts.values()) {
    const body = getPdfTopDictBody(raw);
    if (!body) continue;
    const resEntry = getPdfDictEntry(body, 'Resources');
    for (const binding of extractFontBindingsFromResourceEntry(
      resEntry,
      objectDicts
    )) {
      recordBinding(binding);
    }
    const directFontEntry = getPdfDictEntry(body, 'Font');
    if (directFontEntry?.kind === 'dict') {
      for (const binding of parsePdfFontBindingsFromDictBody(
        directFontEntry.body
      )) {
        recordBinding(binding);
      }
    }
  }

  // 兼容未包裹在标准对象内的内联 /Font << ... >>
  if (fontNameToObjIds.size === 0) {
    const inlineFontRegex = /\/Font\s*<</g;
    let m: RegExpExecArray | null;
    while ((m = inlineFontRegex.exec(latin)) !== null) {
      const openIdx = m.index + m[0].length - 2;
      const extracted = extractBalancedPdfDict(latin, openIdx);
      if (extracted) {
        for (const binding of parsePdfFontBindingsFromDictBody(extracted.body)) {
          recordBinding(binding);
        }
        inlineFontRegex.lastIndex = extracted.endIdx;
      }
    }
  }

  let hasFontNameConflict = false;
  for (const ids of fontNameToObjIds.values()) {
    if (ids.length > 1) {
      hasFontNameConflict = true;
      break;
    }
  }

  return { fontNameToObjIds, hasFontNameConflict };
}

function buildFallbackDocumentFontMaps(
  fontNameToObjIds: Map<string, number[]>,
  objectDicts: Map<number, string>,
  objectStreams: Map<number, string>,
  cmapObjIds: Set<number>,
  globalCMap: Map<string, string>
): PdfFontMaps {
  const fontCMaps = new Map<string, Map<string, string>>();
  const fontByteMaps = new Map<string, Map<number, string>>();

  for (const [fontName, objIds] of fontNameToObjIds.entries()) {
    const cmap = new Map<string, string>();
    let byteMap: Map<number, string> | null = null;
    for (const fontObjId of objIds) {
      const fontDict = objectDicts.get(fontObjId) ?? '';
      if (!fontDict) continue;
      const decoded = buildSingleFontDecoder(
        fontDict,
        objectDicts,
        objectStreams,
        cmapObjIds
      );
      for (const [k, v] of decoded.cmap.entries()) {
        cmap.set(k, v);
      }
      if (decoded.byteMap && decoded.byteMap.size > 0) {
        byteMap = decoded.byteMap;
      }
    }
    if (cmap.size > 0) fontCMaps.set(fontName, cmap);
    if (byteMap && byteMap.size > 0) fontByteMaps.set(fontName, byteMap);
  }

  return { globalCMap, fontCMaps, fontByteMaps };
}

function extractReferencedFontNames(content: string): Set<string> {
  const names = new Set<string>();
  const tfRegex = /\/([A-Za-z0-9_.+:#-]+)\s+[-+]?\d*\.?\d+\s+Tf\b/g;
  const btEtRegex = /BT([\s\S]*?)ET/g;
  let block: RegExpExecArray | null;
  while ((block = btEtRegex.exec(content)) !== null) {
    const body = block[1] ?? '';
    tfRegex.lastIndex = 0;
    let tf: RegExpExecArray | null;
    while ((tf = tfRegex.exec(body)) !== null) {
      if (tf[1]) names.add(tf[1]);
    }
  }
  return names;
}

export async function parsePdfBytes(bytes: Uint8Array): Promise<{
  text: string;
  warnings: string[];
  isTruncated?: boolean;
  truncatedPages?: number[];
  usedFallbackStreamScan?: boolean;
  requiresLocalReview?: boolean;
}> {
  const warnings: string[] = [];
  const latin = bytesToLatin1(bytes);

  if (!latin.slice(0, 1024).includes('%PDF-')) {
    warnings.push(
      '该文件不是有效的 PDF 文件头，建议确认文件格式或另存为 .txt/.md 后导入。'
    );
    return {
      text: '',
      warnings,
      isTruncated: false,
      truncatedPages: [],
      usedFallbackStreamScan: false,
      requiresLocalReview: false,
    };
  }

  if (/\/Encrypt\b/.test(latin)) {
    warnings.push(
      '检测到该 PDF 已加密保护，暂无法直接离线提取正文，请先解除密码、另存为 .txt/.md 或复制正文粘贴导入。'
    );
    return {
      text: '',
      warnings,
      isTruncated: false,
      truncatedPages: [],
      usedFallbackStreamScan: false,
      requiresLocalReview: false,
    };
  }

  const latestStreamEntries = new Map<
    number,
    { objId: number; content: string; order: number }
  >();
  let streamOrderSeq = 0;
  const bareStreams: Array<{ objId: null; content: string }> = [];
  const globalCMap = new Map<string, string>();
  const objectDicts = new Map<number, string>();
  const objectStreams = new Map<number, string>();
  const objLatestOffset = new Map<number, number>();
  const cmapObjIds = new Set<number>();

  // PDF 1.5+ /ObjStm 与 /XRef 索引结构 + 解码失败/不支持滤镜追踪
  const recordedByOffset = new Map<number, RecordedIndirectObj>();
  const objStmByOffset = new Map<number, ParsedObjStmEntry[]>();
  const objStmById = new Map<number, ParsedObjStmEntry[]>();
  const xrefRecords: RecordedIndirectObj[] = [];

  type StreamFailureInfo = {
    kind: 'unsupported_filter' | 'decode_failed';
    filters: string[];
  };
  type StreamDecodeResult =
    | { ok: true; bytes: Uint8Array }
    | { ok: false; kind: 'skipped_image' }
    | {
        ok: false;
        kind: 'unsupported_filter' | 'decode_failed';
        filters: string[];
      };

  const failedStreamObjIds = new Map<number, StreamFailureInfo>();
  const failedObjStmByOffset = new Map<number, StreamFailureInfo>();
  const failedObjStmById = new Map<number, StreamFailureInfo>();
  const failedCompressedObjIds = new Set<number>();
  const unsupportedFiltersSet = new Set<string>();
  const encodingFailedPagesSet = new Set<number>();
  let hasLatestRevisionDecodeFailure = false;
  let hasEncodingFailure = false;

  // Pass 0：轻量预扫描所有间接对象字典/值体，确保前向引用的 /Filter 12 0 R、/Length 13 0 R、/DecodeParms 14 0 R 均可被首遍流解码准确解析
  const preScannedObjectDicts = new Map<number, string>();
  {
    const preScanRegex = /(?:^|[\r\n])\s*(\d+)\s+\d+\s+obj\b/g;
    let preMatch: RegExpExecArray | null;
    while ((preMatch = preScanRegex.exec(latin)) !== null) {
      const preObjId = Number.parseInt(preMatch[1]!, 10);
      const preBodyStart = preMatch.index + preMatch[0].length;
      const preEndObjIdx = latin.indexOf('endobj', preBodyStart);
      const preStreamRegex = /stream\r?\n/g;
      preStreamRegex.lastIndex = preBodyStart;
      const preStreamTag = preStreamRegex.exec(latin);
      const preHasStream =
        preStreamTag !== null &&
        (preEndObjIdx < 0 || preStreamTag.index < preEndObjIdx);
      if (preHasStream) {
        preScannedObjectDicts.set(
          preObjId,
          latin.slice(preBodyStart, preStreamTag.index)
        );
        const preEndStream = latin.indexOf(
          'endstream',
          preStreamTag.index + preStreamTag[0].length
        );
        if (preEndStream < 0) break;
        const realEndObj = latin.indexOf('endobj', preEndStream + 9);
        preScanRegex.lastIndex =
          realEndObj >= 0 ? realEndObj + 6 : preEndStream + 9;
      } else {
        if (preEndObjIdx < 0) break;
        preScannedObjectDicts.set(
          preObjId,
          latin.slice(preBodyStart, preEndObjIdx)
        );
        preScanRegex.lastIndex = preEndObjIdx + 6;
      }
    }
  }

  const getMergedLookupDicts = (): Map<number, string> => {
    const merged = new Map<number, string>(preScannedObjectDicts);
    for (const [k, v] of objectDicts.entries()) {
      merged.set(k, v);
    }
    return merged;
  };

  const lookupIndirectRaw = (objId: number): string | undefined =>
    objectDicts.get(objId) ?? preScannedObjectDicts.get(objId);

  const extractFilterInfo = (
    topDictBody: string | null,
    dictText: string
  ): { filters: string[]; unresolvedRef: boolean; hasIndirectRef: boolean } => {
    let unresolvedRef = false;
    let hasIndirectRef = false;

    const resolveFromRawValue = (
      rawInput: string,
      visited: Set<number>
    ): string[] => {
      const raw = rawInput.trim();
      if (!raw) {
        unresolvedRef = true;
        return [];
      }
      if (raw.startsWith('[')) {
        const arr = extractBalancedPdfArray(raw, 0);
        return arr ? parseFilterArrayBody(arr.body, visited) : [];
      }
      const refMatch = /^(\d+)\s+\d+\s+R\b/.exec(raw);
      if (refMatch?.[1]) {
        hasIndirectRef = true;
        const nextId = Number.parseInt(refMatch[1], 10);
        if (!Number.isFinite(nextId) || visited.has(nextId)) {
          unresolvedRef = true;
          return [];
        }
        visited.add(nextId);
        const target = lookupIndirectRaw(nextId);
        if (target === undefined) {
          unresolvedRef = true;
          return [];
        }
        return resolveFromRawValue(target, visited);
      }
      const single = /^\/([A-Za-z0-9_.+:#-]+)/.exec(raw);
      if (single?.[1]) return [single[1]];
      if (raw === 'null') return [];
      unresolvedRef = true;
      return [];
    };

    const parseFilterArrayBody = (
      body: string,
      visited: Set<number>
    ): string[] => {
      const names: string[] = [];
      let pos = 0;
      while (pos < body.length) {
        while (pos < body.length && /\s/.test(body[pos]!)) {
          pos += 1;
        }
        if (pos >= body.length) break;
        if (body[pos] === '/') {
          let end = pos + 1;
          while (end < body.length && isPdfNameChar(body[end])) {
            end += 1;
          }
          const name = body.slice(pos + 1, end);
          if (name) names.push(name);
          pos = end;
          continue;
        }
        const refMatch = /^(\d+)\s+\d+\s+R\b/.exec(body.slice(pos));
        if (refMatch?.[1]) {
          hasIndirectRef = true;
          const refId = Number.parseInt(refMatch[1], 10);
          pos += refMatch[0].length;
          if (!Number.isFinite(refId) || visited.has(refId)) {
            unresolvedRef = true;
            continue;
          }
          const nextVisited = new Set(visited);
          nextVisited.add(refId);
          const target = lookupIndirectRaw(refId);
          if (target === undefined) {
            unresolvedRef = true;
            continue;
          }
          names.push(...resolveFromRawValue(target, nextVisited));
          continue;
        }
        pos += 1;
      }
      return names;
    };

    if (topDictBody !== null) {
      const filterEntry = getPdfDictEntry(topDictBody, 'Filter');
      if (!filterEntry) {
        return { filters: [], unresolvedRef: false, hasIndirectRef: false };
      }
      if (filterEntry.kind === 'name') {
        return {
          filters: [filterEntry.name],
          unresolvedRef: false,
          hasIndirectRef: false,
        };
      }
      if (filterEntry.kind === 'array') {
        const filters = parseFilterArrayBody(filterEntry.body, new Set());
        return { filters, unresolvedRef, hasIndirectRef };
      }
      if (filterEntry.kind === 'ref') {
        hasIndirectRef = true;
        const target = lookupIndirectRaw(filterEntry.objId);
        if (target === undefined) {
          return { filters: [], unresolvedRef: true, hasIndirectRef: true };
        }
        const visited = new Set<number>([filterEntry.objId]);
        const filters = resolveFromRawValue(target, visited);
        return { filters, unresolvedRef, hasIndirectRef };
      }
      return { filters: [], unresolvedRef: false, hasIndirectRef: false };
    }

    const arrMatch = /\/Filter\s*\[([\s\S]*?)\]/.exec(dictText);
    if (arrMatch?.[1]) {
      const filters = parseFilterArrayBody(arrMatch[1], new Set());
      return { filters, unresolvedRef, hasIndirectRef };
    }
    const refMatch = /\/Filter\s+(\d+)\s+\d+\s+R\b/.exec(dictText);
    if (refMatch?.[1]) {
      hasIndirectRef = true;
      const refId = Number.parseInt(refMatch[1], 10);
      const target = lookupIndirectRaw(refId);
      if (target === undefined) {
        return { filters: [], unresolvedRef: true, hasIndirectRef: true };
      }
      const filters = resolveFromRawValue(target, new Set([refId]));
      return { filters, unresolvedRef, hasIndirectRef };
    }
    const singleMatch = /\/Filter\s*\/([A-Za-z0-9_.+:#-]+)/.exec(dictText);
    if (singleMatch?.[1]) {
      return {
        filters: [singleMatch[1]],
        unresolvedRef: false,
        hasIndirectRef: false,
      };
    }
    return { filters: [], unresolvedRef: false, hasIndirectRef: false };
  };

  const IMAGE_FILTER_REGEX =
    /^(DCTDecode|DCT|JPXDecode|CCITTFaxDecode|CCF|JBIG2Decode)$/;

  const decompressStreamSliceBytes = async (
    dictText: string,
    streamStart: number,
    endIdx: number,
    exactLength = false
  ): Promise<StreamDecodeResult> => {
    // 跳过图片/二进制编码流（仅检查顶层 /Subtype 与 /Filter，避免误伤 /Resources 中含 /Image 键名的 Form XObject）
    const topDictBody = getPdfTopDictBody(dictText);
    if (topDictBody !== null) {
      const subtypeEntry = getPdfDictEntry(topDictBody, 'Subtype');
      if (subtypeEntry?.kind === 'name' && subtypeEntry.name === 'Image') {
        return { ok: false, kind: 'skipped_image' };
      }
    } else if (/\/Subtype\s*\/Image\b/.test(dictText)) {
      return { ok: false, kind: 'skipped_image' };
    }

    const filterInfo = extractFilterInfo(topDictBody, dictText);
    if (filterInfo.unresolvedRef) {
      return {
        ok: false,
        kind: 'unsupported_filter',
        filters:
          filterInfo.filters.length > 0
            ? filterInfo.filters
            : ['UnresolvedFilterRef'],
      };
    }
    const filterNames = filterInfo.filters;
    if (filterNames.some((name) => IMAGE_FILTER_REGEX.test(name))) {
      return { ok: false, kind: 'skipped_image' };
    }

    let payloadEnd = endIdx;
    if (!exactLength) {
      while (
        payloadEnd > streamStart &&
        (bytes[payloadEnd - 1] === 0x0a || bytes[payloadEnd - 1] === 0x0d)
      ) {
        payloadEnd -= 1;
      }
    }
    const rawSlice = bytes.subarray(streamStart, payloadEnd);
    let currentBytes: Uint8Array = rawSlice;
    const mergedLookupDicts = getMergedLookupDicts();

    if (filterNames.length === 0) {
      return {
        ok: true,
        bytes:
          currentBytes.length > 0
            ? applyPdfStreamPredictor(
                currentBytes,
                topDictBody,
                mergedLookupDicts
              )
            : currentBytes,
      };
    }

    for (let idx = 0; idx < filterNames.length; idx += 1) {
      const filterName = filterNames[idx]!;
      if (filterName === 'ASCIIHexDecode' || filterName === 'AHx') {
        const decoded = decodeAsciiHex(currentBytes);
        if (decoded === null) {
          return { ok: false, kind: 'decode_failed', filters: [filterName] };
        }
        currentBytes = decoded;
      } else if (filterName === 'ASCII85Decode' || filterName === 'A85') {
        const decoded = decodeAscii85(currentBytes);
        if (decoded === null) {
          return { ok: false, kind: 'decode_failed', filters: [filterName] };
        }
        currentBytes = decoded;
      } else if (filterName === 'FlateDecode' || filterName === 'Fl') {
        try {
          currentBytes = await inflateZlibBytes(currentBytes);
        } catch {
          return { ok: false, kind: 'decode_failed', filters: [filterName] };
        }
        if (currentBytes.length > 0) {
          currentBytes = applyPdfStreamPredictor(
            currentBytes,
            topDictBody,
            mergedLookupDicts,
            idx
          );
        }
      } else {
        return {
          ok: false,
          kind: 'unsupported_filter',
          filters: [filterName],
        };
      }
    }

    return { ok: true, bytes: currentBytes };
  };

  // 记录含间接 /Filter 引用的非 ObjStm/XRef 流，待 XRef + ObjStm 全量展开后再复核一次（支持位于 /ObjStm 内的间接 Filter）
  const indirectFilterStreamSlices: Array<{
    objId: number;
    offset: number;
    dictText: string;
    streamStart: number;
    endStreamIdx: number;
    usedExactLen: boolean;
  }> = [];

  // 1. 索引所有间接对象字典并精准关联其所属 stream（按文件字节顺序展开 /Type /ObjStm，增量更新中后出现的修订版覆盖旧修订版）
  const objHeaderRegex = /(?:^|[\r\n])\s*(\d+)\s+\d+\s+obj\b/g;
  let objMatch: RegExpExecArray | null;
  while ((objMatch = objHeaderRegex.exec(latin)) !== null) {
    const objId = Number.parseInt(objMatch[1]!, 10);
    const leadingDigitsIdx = objMatch[0].indexOf(objMatch[1]!);
    const objStartOffset = objMatch.index + Math.max(0, leadingDigitsIdx);
    const bodyStart = objMatch.index + objMatch[0].length;
    const nextEndObjIdx = latin.indexOf('endobj', bodyStart);

    const streamTagRegex = /stream\r?\n/g;
    streamTagRegex.lastIndex = bodyStart;
    const streamTag = streamTagRegex.exec(latin);

    const hasStreamInThisObj =
      streamTag !== null &&
      (nextEndObjIdx < 0 || streamTag.index < nextEndObjIdx);

    objLatestOffset.set(objId, objStartOffset);

    if (hasStreamInThisObj) {
      const dictText = latin.slice(bodyStart, streamTag.index);
      objectDicts.set(objId, dictText);

      const topDictBody = getPdfTopDictBody(dictText);
      const typeEntry = topDictBody ? getPdfDictEntry(topDictBody, 'Type') : null;
      const isObjStm = typeEntry?.kind === 'name' && typeEntry.name === 'ObjStm';
      const isXRef = typeEntry?.kind === 'name' && typeEntry.name === 'XRef';

      const streamStart = streamTag.index + streamTag[0].length;
      const declaredLen = topDictBody
        ? resolvePdfDictInt(topDictBody, 'Length', getMergedLookupDicts())
        : null;
      let endStreamIdx = -1;
      let usedExactLen = false;
      if (
        declaredLen !== null &&
        declaredLen >= 0 &&
        streamStart + declaredLen <= latin.length
      ) {
        const afterDeclared = latin.slice(
          streamStart + declaredLen,
          Math.min(latin.length, streamStart + declaredLen + 16)
        );
        if (/^\r?\n?endstream\b/.test(afterDeclared)) {
          endStreamIdx = streamStart + declaredLen;
          usedExactLen = true;
        }
      }
      if (endStreamIdx < 0) {
        endStreamIdx = latin.indexOf('endstream', streamStart);
      }
      if (endStreamIdx < 0) break;

      const filterMeta = extractFilterInfo(topDictBody, dictText);
      if (filterMeta.hasIndirectRef && !isObjStm && !isXRef) {
        indirectFilterStreamSlices.push({
          objId,
          offset: objStartOffset,
          dictText,
          streamStart,
          endStreamIdx,
          usedExactLen,
        });
      }

      const decodeResult = await decompressStreamSliceBytes(
        dictText,
        streamStart,
        endStreamIdx,
        usedExactLen
      );
      const streamBytes =
        decodeResult.ok && decodeResult.bytes.length > 0
          ? decodeResult.bytes
          : null;
      const decodeFailureKind =
        !decodeResult.ok && decodeResult.kind !== 'skipped_image'
          ? decodeResult.kind
          : undefined;
      const failedFilters =
        !decodeResult.ok && decodeResult.kind !== 'skipped_image'
          ? decodeResult.filters
          : undefined;

      if (isObjStm) {
        objectStreams.delete(objId);
        latestStreamEntries.delete(objId);
        cmapObjIds.delete(objId);
        failedStreamObjIds.delete(objId);
        if (decodeFailureKind) {
          const failureInfo: StreamFailureInfo = {
            kind: decodeFailureKind,
            filters: failedFilters ?? [],
          };
          failedObjStmByOffset.set(objStartOffset, failureInfo);
          failedObjStmById.set(objId, failureInfo);
          objStmByOffset.delete(objStartOffset);
          objStmById.delete(objId);
        } else if (topDictBody && streamBytes && streamBytes.length > 0) {
          const embeddedEntries = parseObjectStreamEntries(
            topDictBody,
            streamBytes,
            objectDicts
          );
          if (embeddedEntries.length > 0) {
            failedObjStmByOffset.delete(objStartOffset);
            failedObjStmById.delete(objId);
            objStmByOffset.set(objStartOffset, embeddedEntries);
            objStmById.set(objId, embeddedEntries);
            for (const entry of embeddedEntries) {
              objectDicts.set(entry.objId, entry.body);
              objLatestOffset.set(entry.objId, objStartOffset);
              objectStreams.delete(entry.objId);
              latestStreamEntries.delete(entry.objId);
              cmapObjIds.delete(entry.objId);
              failedStreamObjIds.delete(entry.objId);
            }
          } else {
            const failureInfo: StreamFailureInfo = {
              kind: 'decode_failed',
              filters: [],
            };
            failedObjStmByOffset.set(objStartOffset, failureInfo);
            failedObjStmById.set(objId, failureInfo);
          }
        }
        recordedByOffset.set(objStartOffset, {
          objId,
          offset: objStartOffset,
          dictText,
          streamStr: null,
          streamBytes,
          isCMap: false,
          isObjStm: true,
          isXRef: false,
          decodeFailureKind,
          failedFilters,
        });
      } else if (isXRef) {
        objectStreams.delete(objId);
        latestStreamEntries.delete(objId);
        cmapObjIds.delete(objId);
        failedStreamObjIds.delete(objId);
        const xrefRec: RecordedIndirectObj = {
          objId,
          offset: objStartOffset,
          dictText,
          streamStr: null,
          streamBytes,
          isCMap: false,
          isObjStm: false,
          isXRef: true,
          decodeFailureKind,
          failedFilters,
        };
        recordedByOffset.set(objStartOffset, xrefRec);
        xrefRecords.push(xrefRec);
      } else {
        const streamStr =
          streamBytes && streamBytes.length > 0
            ? bytesToLatin1(streamBytes)
            : '';
        let isCMap = false;
        if (decodeFailureKind) {
          failedStreamObjIds.set(objId, {
            kind: decodeFailureKind,
            filters: failedFilters ?? [],
          });
          objectStreams.delete(objId);
          latestStreamEntries.delete(objId);
          cmapObjIds.delete(objId);
        } else if (streamStr.length > 0) {
          failedStreamObjIds.delete(objId);
          if (/begincmap\b/.test(streamStr)) {
            parseToUnicodeCMap(streamStr, globalCMap);
            cmapObjIds.add(objId);
            isCMap = true;
          } else {
            cmapObjIds.delete(objId);
          }
          objectStreams.set(objId, streamStr);
          streamOrderSeq += 1;
          latestStreamEntries.set(objId, {
            objId,
            content: streamStr,
            order: streamOrderSeq,
          });
        } else {
          failedStreamObjIds.delete(objId);
          objectStreams.delete(objId);
          latestStreamEntries.delete(objId);
          cmapObjIds.delete(objId);
        }
        recordedByOffset.set(objStartOffset, {
          objId,
          offset: objStartOffset,
          dictText,
          streamStr: streamStr.length > 0 ? streamStr : null,
          streamBytes,
          isCMap,
          isObjStm: false,
          isXRef: false,
          decodeFailureKind,
          failedFilters,
        });
      }

      const endStreamTokenIdx = latin.indexOf('endstream', endStreamIdx);
      const afterEndStream =
        endStreamTokenIdx >= 0 ? endStreamTokenIdx + 9 : endStreamIdx + 9;
      const realEndObjIdx = latin.indexOf('endobj', afterEndStream);
      objHeaderRegex.lastIndex =
        realEndObjIdx >= 0 ? realEndObjIdx + 6 : afterEndStream;
    } else {
      if (nextEndObjIdx < 0) break;
      const dictText = latin.slice(bodyStart, nextEndObjIdx);
      objectDicts.set(objId, dictText);
      objectStreams.delete(objId);
      latestStreamEntries.delete(objId);
      cmapObjIds.delete(objId);
      failedStreamObjIds.delete(objId);
      recordedByOffset.set(objStartOffset, {
        objId,
        offset: objStartOffset,
        dictText,
        streamStr: null,
        streamBytes: null,
        isCMap: false,
        isObjStm: false,
        isXRef: false,
      });
      objHeaderRegex.lastIndex = nextEndObjIdx + 6;
    }
  }

  // 1.5 遵循 PDF 1.5+ /Type /XRef 与传统 xref 链（沿最新 startxref 逆序追踪 /Prev）：
  // 精准还原压缩对象（type=2 -> /ObjStm）与活跃对象（type=1），并剔除已删除/释放（type=0 / f）的旧对象
  const findRecordedObjAtOffset = (
    offset: number
  ): RecordedIndirectObj | undefined => {
    const exact = recordedByOffset.get(offset);
    if (exact) return exact;
    let pos = offset;
    const limit = Math.min(latin.length, offset + 8);
    while (pos < limit && /\s/.test(latin[pos]!)) {
      pos += 1;
    }
    return recordedByOffset.get(pos);
  };

  const findObjStmEntriesAtOffset = (
    offset: number
  ): ParsedObjStmEntry[] | undefined => {
    const exact = objStmByOffset.get(offset);
    if (exact) return exact;
    let pos = offset;
    const limit = Math.min(latin.length, offset + 8);
    while (pos < limit && /\s/.test(latin[pos]!)) {
      pos += 1;
    }
    return objStmByOffset.get(pos);
  };

  const findFailedObjStmAtOffset = (
    offset: number
  ): StreamFailureInfo | undefined => {
    const exact = failedObjStmByOffset.get(offset);
    if (exact) return exact;
    let pos = offset;
    const limit = Math.min(latin.length, offset + 8);
    while (pos < limit && /\s/.test(latin[pos]!)) {
      pos += 1;
    }
    return failedObjStmByOffset.get(pos);
  };

  const resolvedXrefEntries = new Map<number, ParsedXrefEntry>();
  let latestRootFromXref: number | null = null;
  const visitedXrefOffsets = new Set<number>();

  const parseXrefStreamRecord = (
    rec: RecordedIndirectObj,
    allowPrevChain: boolean
  ): number | null => {
    if (!rec.isXRef) {
      return null;
    }
    const dictBody = getPdfTopDictBody(rec.dictText);
    if (dictBody && latestRootFromXref === null) {
      const rootEntry = getPdfDictEntry(dictBody, 'Root');
      if (rootEntry?.kind === 'ref') {
        latestRootFromXref = rootEntry.objId;
      }
    }
    if (rec.decodeFailureKind || !rec.streamBytes || rec.streamBytes.length === 0) {
      hasLatestRevisionDecodeFailure = true;
      for (const f of rec.failedFilters ?? []) {
        unsupportedFiltersSet.add(f);
      }
      return null;
    }
    if (!dictBody) return null;

    const wEntry = getPdfDictEntry(dictBody, 'W');
    if (wEntry?.kind === 'array') {
      const widths = parsePdfIntArray(wEntry.body);
      if (widths.length >= 3) {
        const w0 = Math.max(0, widths[0]!);
        const w1 = Math.max(0, widths[1]!);
        const w2 = Math.max(0, widths[2]!);
        const entrySize = w0 + w1 + w2;
        if (entrySize > 0) {
          const sizeVal = resolvePdfDictInt(dictBody, 'Size', objectDicts) ?? 0;
          const indexEntry = getPdfDictEntry(dictBody, 'Index');
          const indexPairs =
            indexEntry?.kind === 'array'
              ? parsePdfIntArray(indexEntry.body)
              : [0, sizeVal];

          let cursor = 0;
          const buf = rec.streamBytes;
          for (let p = 0; p + 1 < indexPairs.length; p += 2) {
            const firstObj = indexPairs[p]!;
            const count = indexPairs[p + 1]!;
            if (firstObj < 0 || count <= 0) continue;
            for (let k = 0; k < count; k += 1) {
              if (cursor + entrySize > buf.length) break;
              const field0 =
                w0 === 0 ? 1 : readBigEndianUint(buf, cursor, w0);
              const field1 =
                w1 === 0 ? 0 : readBigEndianUint(buf, cursor + w0, w1);
              const field2 =
                w2 === 0 ? 0 : readBigEndianUint(buf, cursor + w0 + w1, w2);
              cursor += entrySize;

              const objNum = firstObj + k;
              if (resolvedXrefEntries.has(objNum)) continue;
              if (field0 === 0) {
                resolvedXrefEntries.set(objNum, { type: 0 });
              } else if (field0 === 1) {
                resolvedXrefEntries.set(objNum, { type: 1, offset: field1 });
              } else if (field0 === 2) {
                resolvedXrefEntries.set(objNum, {
                  type: 2,
                  objStmId: field1,
                  indexInStm: field2,
                });
              }
            }
          }
        }
      }
    }

    if (!allowPrevChain) return null;
    const prevOffset = resolvePdfDictInt(dictBody, 'Prev', objectDicts);
    return prevOffset !== null && prevOffset >= 0 && prevOffset < latin.length
      ? prevOffset
      : null;
  };

  const walkXrefChainFromOffset = (startOffset: number): void => {
    let curOffset: number | null = startOffset;
    let steps = 0;
    while (
      curOffset !== null &&
      curOffset >= 0 &&
      curOffset < latin.length &&
      !visitedXrefOffsets.has(curOffset) &&
      steps < 64
    ) {
      visitedXrefOffsets.add(curOffset);
      steps += 1;

      let pos = curOffset;
      while (pos < latin.length && /\s/.test(latin[pos]!)) {
        pos += 1;
      }

      if (
        latin.startsWith('xref', pos) &&
        /[\s\r\n]/.test(latin[pos + 4] ?? ' ')
      ) {
        const trailerIdx = latin.indexOf('trailer', pos + 4);
        if (trailerIdx < 0) break;

        // 解析传统 xref 子表
        const tableLines = latin
          .slice(pos + 4, trailerIdx)
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter((line) => line.length > 0);
        let lineIdx = 0;
        while (lineIdx < tableLines.length) {
          const headerMatch = /^(\d+)\s+(\d+)$/.exec(tableLines[lineIdx]!);
          if (!headerMatch) {
            lineIdx += 1;
            continue;
          }
          const firstObj = Number.parseInt(headerMatch[1]!, 10);
          const count = Number.parseInt(headerMatch[2]!, 10);
          lineIdx += 1;
          for (
            let k = 0;
            k < count && lineIdx < tableLines.length;
            k += 1, lineIdx += 1
          ) {
            const rowMatch = /^(\d+)\s+\d+\s+([nf])\b/.exec(
              tableLines[lineIdx]!
            );
            if (!rowMatch) continue;
            const objNum = firstObj + k;
            if (resolvedXrefEntries.has(objNum)) continue;
            if (rowMatch[2] === 'f') {
              resolvedXrefEntries.set(objNum, { type: 0 });
            } else {
              resolvedXrefEntries.set(objNum, {
                type: 1,
                offset: Number.parseInt(rowMatch[1]!, 10),
              });
            }
          }
        }

        const dictStart = latin.indexOf('<<', trailerIdx + 7);
        if (dictStart < 0) break;
        const trailerDict = extractBalancedPdfDict(latin, dictStart);
        if (!trailerDict) break;

        if (latestRootFromXref === null) {
          const rootEntry = getPdfDictEntry(trailerDict.body, 'Root');
          if (rootEntry?.kind === 'ref') {
            latestRootFromXref = rootEntry.objId;
          }
        }

        // 支持混合交叉引用（传统 trailer + /XRefStm）
        const xrefStmOffset = resolvePdfDictInt(
          trailerDict.body,
          'XRefStm',
          objectDicts
        );
        if (
          xrefStmOffset !== null &&
          xrefStmOffset >= 0 &&
          xrefStmOffset < latin.length
        ) {
          const hybridRec = findRecordedObjAtOffset(xrefStmOffset);
          if (hybridRec?.isXRef) {
            parseXrefStreamRecord(hybridRec, false);
          }
        }

        const prevOffset = resolvePdfDictInt(
          trailerDict.body,
          'Prev',
          objectDicts
        );
        curOffset =
          prevOffset !== null && prevOffset >= 0 && prevOffset < latin.length
            ? prevOffset
            : null;
      } else {
        const rec = findRecordedObjAtOffset(pos);
        if (!rec?.isXRef) break;
        curOffset = parseXrefStreamRecord(rec, true);
      }
    }
  };

  const allStartXrefOffsets: number[] = [];
  const startXrefScanRegex = /startxref\s+(\d+)/g;
  let sxScanMatch: RegExpExecArray | null;
  while ((sxScanMatch = startXrefScanRegex.exec(latin)) !== null) {
    const parsedOffset = Number.parseInt(sxScanMatch[1]!, 10);
    if (
      Number.isFinite(parsedOffset) &&
      parsedOffset >= 0 &&
      parsedOffset < latin.length
    ) {
      allStartXrefOffsets.push(parsedOffset);
    }
  }
  for (let i = allStartXrefOffsets.length - 1; i >= 0; i -= 1) {
    walkXrefChainFromOffset(allStartXrefOffsets[i]!);
    if (
      resolvedXrefEntries.size > 0 ||
      latestRootFromXref !== null ||
      hasLatestRevisionDecodeFailure
    ) {
      break;
    }
  }
  // 兜底：若文件含 /Type /XRef 流但缺失有效 startxref，从最后出现的 /Type /XRef 对象逆序追踪
  if (
    resolvedXrefEntries.size === 0 &&
    !hasLatestRevisionDecodeFailure &&
    xrefRecords.length > 0
  ) {
    const latestXrefRec = xrefRecords[xrefRecords.length - 1]!;
    walkXrefChainFromOffset(latestXrefRec.offset);
  }

  if (resolvedXrefEntries.size > 0) {
    // Pass 1：剔除在最新交叉引用中标记为 free/deleted (type=0) 的已删旧对象
    for (const [objNum, entry] of resolvedXrefEntries.entries()) {
      if (objNum === 0 || entry.type !== 0) continue;
      objectDicts.delete(objNum);
      objectStreams.delete(objNum);
      latestStreamEntries.delete(objNum);
      cmapObjIds.delete(objNum);
      objLatestOffset.delete(objNum);
      failedStreamObjIds.delete(objNum);
    }

    // Pass 2：按权威偏移校准活跃非压缩对象 (type=1)
    for (const [objNum, entry] of resolvedXrefEntries.entries()) {
      if (objNum === 0 || entry.type !== 1) continue;
      const rec = findRecordedObjAtOffset(entry.offset);
      if (!rec || rec.objId !== objNum) continue;
      objectDicts.set(objNum, rec.dictText);
      objLatestOffset.set(objNum, rec.offset);
      if (rec.decodeFailureKind && !rec.isObjStm && !rec.isXRef) {
        failedStreamObjIds.set(objNum, {
          kind: rec.decodeFailureKind,
          filters: rec.failedFilters ?? [],
        });
        objectStreams.delete(objNum);
        latestStreamEntries.delete(objNum);
        cmapObjIds.delete(objNum);
      } else if (rec.streamStr && !rec.isObjStm && !rec.isXRef) {
        failedStreamObjIds.delete(objNum);
        objectStreams.set(objNum, rec.streamStr);
        if (rec.isCMap) {
          cmapObjIds.add(objNum);
        } else {
          cmapObjIds.delete(objNum);
        }
        const existing = latestStreamEntries.get(objNum);
        if (existing) {
          existing.content = rec.streamStr;
        } else {
          streamOrderSeq += 1;
          latestStreamEntries.set(objNum, {
            objId: objNum,
            content: rec.streamStr,
            order: streamOrderSeq,
          });
        }
      } else {
        if (!rec.isObjStm && !rec.isXRef) {
          failedStreamObjIds.delete(objNum);
        }
        objectStreams.delete(objNum);
        latestStreamEntries.delete(objNum);
        cmapObjIds.delete(objNum);
      }
    }

    // Pass 3：按最新 /XRef 声明将压缩对象流中的活跃对象 (type=2) 精准覆盖到对象表
    // 若对应 /ObjStm 解码失败，绝不静默退回旧修订对象！清除旧对象并标记失败对象 ID 触发告警
    for (const [objNum, entry] of resolvedXrefEntries.entries()) {
      if (objNum === 0 || entry.type !== 2) continue;
      const stmXref = resolvedXrefEntries.get(entry.objStmId);
      const entries =
        stmXref?.type === 1
          ? (findObjStmEntriesAtOffset(stmXref.offset) ??
            objStmById.get(entry.objStmId))
          : objStmById.get(entry.objStmId);
      if (!entries || entries.length === 0) {
        failedCompressedObjIds.add(objNum);
        hasLatestRevisionDecodeFailure = true;
        const failInfo =
          stmXref?.type === 1
            ? (findFailedObjStmAtOffset(stmXref.offset) ??
              failedObjStmById.get(entry.objStmId))
            : failedObjStmById.get(entry.objStmId);
        for (const f of failInfo?.filters ?? []) {
          unsupportedFiltersSet.add(f);
        }
        objectDicts.delete(objNum);
        objectStreams.delete(objNum);
        latestStreamEntries.delete(objNum);
        cmapObjIds.delete(objNum);
        continue;
      }

      const byIndex = entries[entry.indexInStm];
      const matched =
        byIndex && byIndex.objId === objNum
          ? byIndex
          : entries.find((item) => item.objId === objNum);
      if (!matched) {
        failedCompressedObjIds.add(objNum);
        hasLatestRevisionDecodeFailure = true;
        objectDicts.delete(objNum);
        objectStreams.delete(objNum);
        latestStreamEntries.delete(objNum);
        cmapObjIds.delete(objNum);
        continue;
      }

      failedCompressedObjIds.delete(objNum);
      failedStreamObjIds.delete(objNum);
      objectDicts.set(objNum, matched.body);
      if (stmXref?.type === 1) {
        objLatestOffset.set(objNum, stmXref.offset);
      }
      objectStreams.delete(objNum);
      latestStreamEntries.delete(objNum);
      cmapObjIds.delete(objNum);
    }
  }

  // 若存在仍处于活跃状态（未被最新 XRef 删除）但解码失败的 /ObjStm，同样显式标记最新修订不完整
  for (const [objStmId, failInfo] of failedObjStmById.entries()) {
    const stmXref = resolvedXrefEntries.get(objStmId);
    const isStillActive =
      resolvedXrefEntries.size === 0 ||
      stmXref === undefined ||
      stmXref.type === 1;
    if (isStillActive) {
      hasLatestRevisionDecodeFailure = true;
      for (const f of failInfo.filters) {
        unsupportedFiltersSet.add(f);
      }
    }
  }

  // Pass 1.8：若存在使用间接 /Filter 引用（如 /Filter 12 0 R）且目标位于 /ObjStm 中的流，在 ObjStm 展开后重新解码校验
  for (const slice of indirectFilterStreamSlices) {
    if (objLatestOffset.get(slice.objId) !== slice.offset) continue;
    const reDecoded = await decompressStreamSliceBytes(
      slice.dictText,
      slice.streamStart,
      slice.endStreamIdx,
      slice.usedExactLen
    );
    if (!reDecoded.ok && reDecoded.kind !== 'skipped_image') {
      failedStreamObjIds.set(slice.objId, {
        kind: reDecoded.kind,
        filters: reDecoded.filters,
      });
      objectStreams.delete(slice.objId);
      latestStreamEntries.delete(slice.objId);
      cmapObjIds.delete(slice.objId);
    } else if (reDecoded.ok && reDecoded.bytes.length > 0) {
      const reStr = bytesToLatin1(reDecoded.bytes);
      failedStreamObjIds.delete(slice.objId);
      if (/begincmap\b/.test(reStr)) {
        parseToUnicodeCMap(reStr, globalCMap);
        cmapObjIds.add(slice.objId);
      }
      objectStreams.set(slice.objId, reStr);
      const existingEntry = latestStreamEntries.get(slice.objId);
      if (existingEntry) {
        existingEntry.content = reStr;
      } else {
        streamOrderSeq += 1;
        latestStreamEntries.set(slice.objId, {
          objId: slice.objId,
          content: reStr,
          order: streamOrderSeq,
        });
      }
    }
  }

  const orderedStreams: Array<{ objId: number | null; content: string }> =
    Array.from(latestStreamEntries.values())
      .sort((a, b) => a.order - b.order)
      .map(({ objId, content }) => ({ objId, content }));

  // 兜底：若存在未包裹在 obj ... endobj 中的裸 stream
  if (orderedStreams.length === 0) {
    const bareStreamRegex = /stream\r?\n/g;
    let match: RegExpExecArray | null;
    while ((match = bareStreamRegex.exec(latin)) !== null) {
      const streamStart = match.index + match[0].length;
      const endIdx = latin.indexOf('endstream', streamStart);
      if (endIdx < 0) break;
      const dictLookback = latin.slice(
        Math.max(0, match.index - 500),
        match.index
      );
      if (/\/Type\s*\/(?:ObjStm|XRef)\b/.test(dictLookback)) {
        bareStreamRegex.lastIndex = endIdx + 9;
        continue;
      }
      const bareDecodeResult = await decompressStreamSliceBytes(
        dictLookback,
        streamStart,
        endIdx,
        false
      );
      if (!bareDecodeResult.ok && bareDecodeResult.kind !== 'skipped_image') {
        hasEncodingFailure = true;
        for (const f of bareDecodeResult.filters) {
          unsupportedFiltersSet.add(f);
        }
      }
      const streamStr =
        bareDecodeResult.ok && bareDecodeResult.bytes.length > 0
          ? bytesToLatin1(bareDecodeResult.bytes)
          : '';
      if (streamStr.length > 0) {
        if (/begincmap\b/.test(streamStr)) {
          parseToUnicodeCMap(streamStr, globalCMap);
        }
        bareStreams.push({ objId: null, content: streamStr });
      }
      bareStreamRegex.lastIndex = endIdx + 9;
    }
    orderedStreams.push(...bareStreams);
  }

  // 2. 构建页面级 /Resources /Font 与 /XObject 独立作用域映射（按最新 /Root -> /Pages 树追踪，含 /Parent 继承）
  const {
    pageIds: orderedPageIds,
    pageTreeResolved,
    declaredPageCount,
  } = collectOrderedPageIds(
    latin,
    objectDicts,
    objLatestOffset,
    latestRootFromXref,
    failedCompressedObjIds
  );
  const { fontNameToObjIds, hasFontNameConflict } =
    collectAllDocumentFontObjIds(latin, objectDicts);

  const scopedPages: ScopedPdfPage[] = [];
  for (const pageObjId of orderedPageIds) {
    const rawPage = objectDicts.get(pageObjId) ?? '';
    const pageBody = getPdfTopDictBody(rawPage) ?? rawPage;
    const pageBindings = resolvePageFontBindingsWithInheritance(
      pageObjId,
      objectDicts
    );
    const pageXObjects = resolvePageXObjectBindingsWithInheritance(
      pageObjId,
      objectDicts
    );
    // 页面级作用域禁止混入跨页 globalCMap，彻底杜绝多页同名 /F1 串扰
    const pageFontMaps = buildFontMapsFromBindings(
      pageBindings,
      objectDicts,
      objectStreams,
      cmapObjIds,
      new Map<string, string>()
    );
    const contentObjIds = resolvePageContentObjIds(
      pageBody,
      objectDicts,
      objectStreams
    );
    scopedPages.push({
      pageObjId,
      contentObjIds,
      fontBindings: pageBindings,
      fontMaps: pageFontMaps,
      definedFonts: new Set(pageBindings.keys()),
      xObjectBindings: pageXObjects,
    });
  }

  const fallbackFontMaps = buildFallbackDocumentFontMaps(
    fontNameToObjIds,
    objectDicts,
    objectStreams,
    cmapObjIds,
    globalCMap
  );

  const extractedParts: string[] = [];
  const consumedStreamObjIds = new Set<number>();
  let hasAmbiguousFontScope = false;
  let usedFallbackFullStreamScan = false;

  // 按页独立分配 Form XObject 展开额度 + 全文档大安全阈值，彻底消除 72+ 页长 PDF 跨页配额耗尽静默丢页
  const MAX_FORM_XOBJECT_DEPTH = 16;
  const MAX_FORM_EXPANSIONS_PER_PAGE = 64;
  const MAX_TOTAL_FORM_EXPANSIONS = 20_000;
  let totalFormExpansionCount = 0;
  const truncatedPagesSet = new Set<number>();

  const decodeContentStreamWithXObjects = (
    content: string,
    fontBindings: Map<string, ParsedFontBinding>,
    fontMaps: PdfFontMaps,
    definedFonts: Set<string>,
    xObjectBindings: Map<string, number>,
    ancestorFormObjIds: Set<number>,
    depth: number,
    pageBudget: { pageNumber: number; expandedCount: number }
  ): string => {
    // 若内容流引用了未在当前作用域声明、但在其他页面定义过的局部字体名，发出明确作用域告警
    const usedFonts = extractReferencedFontNames(content);
    for (const fn of usedFonts) {
      if (!definedFonts.has(fn) && fontNameToObjIds.has(fn)) {
        hasAmbiguousFontScope = true;
      }
    }

    return extractTextFromPdfContentStream(content, fontMaps, {
      onInvokeXObject: (xObjectName: string): string => {
        const targetObjId = xObjectBindings.get(xObjectName);
        if (targetObjId === undefined) return '';
        if (ancestorFormObjIds.has(targetObjId)) return '';

        const rawXObj = objectDicts.get(targetObjId);
        if (!rawXObj) return '';
        const xObjBody = getPdfTopDictBody(rawXObj);
        if (!xObjBody) return '';
        const subtypeEntry = getPdfDictEntry(xObjBody, 'Subtype');
        if (subtypeEntry?.kind !== 'name' || subtypeEntry.name !== 'Form') {
          return '';
        }

        const xObjFailure = failedStreamObjIds.get(targetObjId);
        if (xObjFailure) {
          encodingFailedPagesSet.add(pageBudget.pageNumber);
          truncatedPagesSet.add(pageBudget.pageNumber);
          hasEncodingFailure = true;
          for (const f of xObjFailure.filters) {
            unsupportedFiltersSet.add(f);
          }
          return '';
        }

        const xObjStream = objectStreams.get(targetObjId);
        if (!xObjStream || xObjStream.length === 0) return '';

        if (
          depth >= MAX_FORM_XOBJECT_DEPTH ||
          pageBudget.expandedCount >= MAX_FORM_EXPANSIONS_PER_PAGE ||
          totalFormExpansionCount >= MAX_TOTAL_FORM_EXPANSIONS
        ) {
          truncatedPagesSet.add(pageBudget.pageNumber);
          return '';
        }

        consumedStreamObjIds.add(targetObjId);
        pageBudget.expandedCount += 1;
        totalFormExpansionCount += 1;

        const resEntry = getPdfDictEntry(xObjBody, 'Resources');
        const ownFontBindings = extractFontBindingsFromResourceEntry(
          resEntry,
          objectDicts
        );
        const ownXObjBindings = extractXObjectBindingsFromResourceEntry(
          resEntry,
          objectDicts
        );

        // 优先使用 Form XObject 自身 /Resources /Font，缺省继承父级字体映射
        let nextFontBindings = fontBindings;
        let nextFontMaps = fontMaps;
        let nextDefinedFonts = definedFonts;
        if (ownFontBindings.length > 0) {
          nextFontBindings = new Map(fontBindings);
          for (const binding of ownFontBindings) {
            nextFontBindings.set(binding.fontName, binding);
          }
          nextFontMaps = buildFontMapsFromBindings(
            nextFontBindings,
            objectDicts,
            objectStreams,
            cmapObjIds,
            new Map<string, string>()
          );
          nextDefinedFonts = new Set(nextFontBindings.keys());
        }

        // 优先使用 Form XObject 自身 /Resources /XObject，缺省继承父级 XObject 映射
        let nextXObjBindings = xObjectBindings;
        if (ownXObjBindings.size > 0) {
          nextXObjBindings = new Map(xObjectBindings);
          for (const [k, v] of ownXObjBindings.entries()) {
            nextXObjBindings.set(k, v);
          }
        }

        const nextAncestors = new Set(ancestorFormObjIds);
        nextAncestors.add(targetObjId);

        return decodeContentStreamWithXObjects(
          xObjStream,
          nextFontBindings,
          nextFontMaps,
          nextDefinedFonts,
          nextXObjBindings,
          nextAncestors,
          depth + 1,
          pageBudget
        );
      },
    });
  };

  // 3. 优先按当前有效页面树逐页解码每个 /Page 引用的 /Contents 流（并递归展开 /Subtype /Form XObject）
  for (let pageIdx = 0; pageIdx < scopedPages.length; pageIdx += 1) {
    const page = scopedPages[pageIdx]!;
    const pageNumber = pageIdx + 1;

    if (failedCompressedObjIds.has(page.pageObjId)) {
      encodingFailedPagesSet.add(pageNumber);
      hasEncodingFailure = true;
      continue;
    }

    // 检查页面字体是否引用了解码失败的 /ToUnicode CMap 流
    for (const binding of page.fontBindings.values()) {
      const fontRaw =
        binding.inlineDictBody ??
        (binding.objId !== undefined ? objectDicts.get(binding.objId) : undefined);
      const fontBody = fontRaw ? (getPdfTopDictBody(fontRaw) ?? fontRaw) : null;
      const toUnicodeEntry = fontBody
        ? getPdfDictEntry(fontBody, 'ToUnicode')
        : null;
      if (
        toUnicodeEntry?.kind === 'ref' &&
        failedStreamObjIds.has(toUnicodeEntry.objId)
      ) {
        const failInfo = failedStreamObjIds.get(toUnicodeEntry.objId)!;
        encodingFailedPagesSet.add(pageNumber);
        hasEncodingFailure = true;
        for (const f of failInfo.filters) {
          unsupportedFiltersSet.add(f);
        }
      }
    }

    if (page.contentObjIds.length === 0) continue;

    const pageChunks: string[] = [];
    for (const contentId of page.contentObjIds) {
      const contentFailure = failedStreamObjIds.get(contentId);
      if (contentFailure) {
        encodingFailedPagesSet.add(pageNumber);
        hasEncodingFailure = true;
        for (const f of contentFailure.filters) {
          unsupportedFiltersSet.add(f);
        }
        continue;
      }
      const contentStr = objectStreams.get(contentId);
      if (contentStr && contentStr.length > 0) {
        consumedStreamObjIds.add(contentId);
        pageChunks.push(contentStr);
      } else if (!objectDicts.has(contentId)) {
        // 页面声明了 /Contents 引用但对应流对象缺失/损坏，不得静默漏页
        encodingFailedPagesSet.add(pageNumber);
        hasEncodingFailure = true;
      }
    }

    if (pageChunks.length === 0) continue;
    const combinedPageContent = pageChunks.join('\n');
    const pageBudget = { pageNumber, expandedCount: 0 };

    const piece = decodeContentStreamWithXObjects(
      combinedPageContent,
      page.fontBindings,
      page.fontMaps,
      page.definedFonts,
      page.xObjectBindings,
      new Set<number>(),
      0,
      pageBudget
    );
    if (piece.length > 0) {
      extractedParts.push(piece);
    }
  }

  // 页面树声明页数多于实际可展开页数时，将缺失页码计入 truncatedPages 并标记需要本地核对
  if (
    pageTreeResolved &&
    declaredPageCount !== null &&
    declaredPageCount > scopedPages.length
  ) {
    hasEncodingFailure = true;
    for (
      let missingPage = scopedPages.length + 1;
      missingPage <= declaredPageCount;
      missingPage += 1
    ) {
      encodingFailedPagesSet.add(missingPage);
    }
  }

  // 严格区分「成功解析当前生效页面树（含有效空白/已清空页面）」与「完全无法解析页面树结构」：
  // 1. pageTreeResolved === true：严禁回退扫描未被当前页引用的孤立旧修订流！
  // 2. hasLatestRevisionDecodeFailure === true：严禁回退扫描旧修订流，避免静默泄出旧稿！
  // 3. pageTreeResolved === false：当完全无 /Page、或存在损坏的 Catalog/Pages/trailer/startxref/XRef 结构、
  //    或存在多于 1 个裸 /Page 或多条孤立文本流时，绝不能当作干净正文返回，必须标记 usedFallbackStreamScan=true、
  //    requiresLocalReview=true 并附带 PDF_FALLBACK_STREAM_SCAN_WARNING。
  const hasBrokenPageTreeClues =
    /\/Type\s*\/(?:Catalog|Pages|XRef)\b/.test(latin) ||
    /\b(?:trailer|startxref)\b/.test(latin);
  const hasResolvedDirectPageContents =
    scopedPages.length > 0 && consumedStreamObjIds.size > 0;
  if (
    !pageTreeResolved &&
    hasResolvedDirectPageContents &&
    (hasBrokenPageTreeClues || scopedPages.length > 1)
  ) {
    usedFallbackFullStreamScan = true;
  }
  const shouldAllowFallbackStreamScan =
    !pageTreeResolved &&
    !hasResolvedDirectPageContents &&
    !hasLatestRevisionDecodeFailure;

  // 4. 仅在无法解析 PDF 页面树结构时，才启用兜底流扫描
  if (shouldAllowFallbackStreamScan) {
    const unconsumedTextStreams = orderedStreams.filter((entry) => {
      if (entry.objId !== null) {
        if (consumedStreamObjIds.has(entry.objId)) return false;
        if (cmapObjIds.has(entry.objId)) return false;
      }
      return /BT[\s\S]*?ET/.test(entry.content);
    });

    if (unconsumedTextStreams.length > 0) {
      const canUnambiguouslyUseSinglePageScope =
        scopedPages.length === 1 && !hasFontNameConflict;
      const canUnambiguouslyUseDocScope =
        scopedPages.length === 0 && !hasFontNameConflict;

      if (
        scopedPages.length === 0 ||
        hasBrokenPageTreeClues ||
        scopedPages.length > 1 ||
        unconsumedTextStreams.length > 1
      ) {
        usedFallbackFullStreamScan = true;
      }

      const chosenMaps = canUnambiguouslyUseSinglePageScope
        ? scopedPages[0]!.fontMaps
        : fallbackFontMaps;

      for (const entry of unconsumedTextStreams) {
        const usedFonts = extractReferencedFontNames(entry.content);
        if (
          !canUnambiguouslyUseSinglePageScope &&
          !canUnambiguouslyUseDocScope &&
          (hasFontNameConflict ||
            (usedFonts.size > 0 && scopedPages.length > 0))
        ) {
          hasAmbiguousFontScope = true;
        }
        const piece = extractTextFromPdfContentStream(entry.content, chosenMaps);
        if (piece.length > 0) {
          extractedParts.push(piece);
        }
      }
    }

    // 若文档流之外直接存在裸 BT...ET，也做一次兜底扫描
    if (extractedParts.length === 0) {
      if (hasFontNameConflict) {
        hasAmbiguousFontScope = true;
      }
      const direct = extractTextFromPdfContentStream(latin, fallbackFontMaps);
      if (direct.length > 0) {
        extractedParts.push(direct);
        usedFallbackFullStreamScan = true;
      }
    }
  }

  const text = normalizeNewlines(extractedParts.join('\n\n')).trim();
  const formQuotaTruncatedPages = Array.from(truncatedPagesSet)
    .filter((p) => !encodingFailedPagesSet.has(p))
    .sort((a, b) => a - b);
  const encodingFailedPages = Array.from(encodingFailedPagesSet).sort(
    (a, b) => a - b
  );
  const truncatedPages = Array.from(
    new Set<number>([...truncatedPagesSet, ...encodingFailedPagesSet])
  ).sort((a, b) => a - b);
  const hasUnsupportedOrDecodeFailure =
    hasEncodingFailure || hasLatestRevisionDecodeFailure;
  const requiresLocalReview =
    hasUnsupportedOrDecodeFailure || usedFallbackFullStreamScan;
  const isTruncated =
    truncatedPages.length > 0 || hasUnsupportedOrDecodeFailure;

  if (hasUnsupportedOrDecodeFailure) {
    warnings.push(
      buildPdfUnsupportedEncodingWarning(
        encodingFailedPages,
        Array.from(unsupportedFiltersSet),
        hasLatestRevisionDecodeFailure
      )
    );
  }

  if (hasAmbiguousFontScope) {
    warnings.push(PDF_FONT_SCOPE_AMBIGUOUS_WARNING);
  }

  if (formQuotaTruncatedPages.length > 0) {
    warnings.push(buildPdfPartialExtractionWarning(formQuotaTruncatedPages));
  }

  if (!hasReadableText(text)) {
    if (!requiresLocalReview) {
      warnings.push(
        pageTreeResolved
          ? PDF_EMPTY_ACTIVE_PAGES_WARNING
          : '未能从该 PDF 提取到有效文字内容（可能为纯图片扫描版或使用自定义字形编码），建议转存为 .txt/.md 或复制正文粘贴导入。'
      );
    }
    return {
      text: '',
      warnings,
      isTruncated,
      truncatedPages,
      usedFallbackStreamScan: usedFallbackFullStreamScan,
      requiresLocalReview,
    };
  }

  const quality = assessExtractedTextQuality(text);
  if (quality.isLikelyGarbled) {
    warnings.push(PDF_GARBLED_TEXT_WARNING);
  }

  if (usedFallbackFullStreamScan) {
    warnings.push(PDF_FALLBACK_STREAM_SCAN_WARNING);
  }

  return {
    text,
    warnings,
    isTruncated,
    truncatedPages,
    usedFallbackStreamScan: usedFallbackFullStreamScan,
    requiresLocalReview,
  };
}

// ---------------------------------------------------------------------------
// 5. .epub 电子书纯 TS 解析（复用 ZIP / Deflate，支持 OPF / Spine / TOC / DRM 检测）
// ---------------------------------------------------------------------------

export const EPUB_DRM_WARNING =
  '检测到该 EPUB 包含加密或 DRM 保护（META-INF/encryption.xml），部分或全部章节可能无法在本地解密读取，请核对内容或改用无加密 EPUB / .txt / .md 后导入（EPUB_DRM_WARNING）。';

export const EPUB_MISSING_CHAPTER_WARNING =
  '检测到部分 EPUB 目录或 spine 引用的章节文件缺失或无法解压读取，导入内容可能不完整，请核对原书完整性后再导入（EPUB_MISSING_CHAPTER_WARNING）。';

export const EPUB_EMPTY_CHAPTER_WARNING =
  '检测到部分 EPUB 正文章节仅含图片或无可提取文字，相关空章节已跳过，请核对原书后再继续（EPUB_EMPTY_CHAPTER_WARNING）。';

export interface EpubRawChapter {
  chapterIndex: number;
  chapterTitle: string;
  text: string;
  href?: string;
}

export interface ParsedEpubResult {
  bookTitle?: string;
  bookAuthor?: string;
  /** 提取的内嵌封面 Data URI（合法 JPEG/PNG/WebP 且 <= 370 KB，Base64 编码后严格 <= 512,000 字符；缺失或解析失败为 null） */
  coverImageUri?: string | null;
  text: string;
  rawChapters: EpubRawChapter[];
  warnings: string[];
  requiresLocalReview?: boolean;
  hasDrm?: boolean;
}

/**
 * EPUB 内嵌封面原始字节上限：370 KB（378,880 bytes）。
 * 经 Base64 编码加 `data:image/jpeg;base64,` 前缀后最长 505,199 字符，严格对齐 `SafeBookCoverUriSchema` 的 512,000 字符上限，
 * 避免出现「预览可见、入架时被 Schema 丢弃」的不一致现象。
 */
export const MAX_EPUB_COVER_IMAGE_BYTES = 370 * 1024;

const BASE64_ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function encodeUint8ArrayToBase64(bytes: Uint8Array): string {
  if (bytes.length === 0) return '';
  const chunks: string[] = [];
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i]!;
    const hasB1 = i + 1 < bytes.length;
    const hasB2 = i + 2 < bytes.length;
    const b1 = hasB1 ? bytes[i + 1]! : 0;
    const b2 = hasB2 ? bytes[i + 2]! : 0;
    const triple = (b0 << 16) | (b1 << 8) | b2;
    chunks.push(
      BASE64_ALPHABET[(triple >>> 18) & 0x3f]!,
      BASE64_ALPHABET[(triple >>> 12) & 0x3f]!,
      hasB1 ? BASE64_ALPHABET[(triple >>> 6) & 0x3f]! : '=',
      hasB2 ? BASE64_ALPHABET[triple & 0x3f]! : '='
    );
  }
  return chunks.join('');
}

function detectSupportedCoverImageMime(
  bytes: Uint8Array
): 'image/jpeg' | 'image/png' | 'image/webp' | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (
    bytes.length >= 12 &&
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

function isSupportedCoverImageManifestItem(item: EpubManifestItem): boolean {
  const mt = item.mediaType.trim().toLowerCase();
  if (
    mt === 'image/jpeg' ||
    mt === 'image/jpg' ||
    mt === 'image/png' ||
    mt === 'image/webp'
  ) {
    return true;
  }
  if (mt.startsWith('image/') && !mt.includes('svg')) {
    return true;
  }
  const cleanHref = item.href.replace(/[?#][\s\S]*$/, '').toLowerCase();
  return /\.(jpe?g|png|webp)$/i.test(cleanHref);
}

function findEpubCoverManifestItem(
  metadataScope: string,
  manifestById: ReadonlyMap<string, EpubManifestItem>,
  manifestOrdered: readonly EpubManifestItem[]
): EpubManifestItem | null {
  // 1. EPUB 3 标准：<item properties="cover-image" ... />
  const epub3Cover = manifestOrdered.find(
    (item) =>
      item.properties.includes('cover-image') &&
      isSupportedCoverImageManifestItem(item)
  );
  if (epub3Cover) return epub3Cover;

  // 2. EPUB 2 标准：<meta name="cover" content="cover-img-id" />
  const metaRegex = /<(?:[a-zA-Z0-9_-]+:)?meta\b([^>]*?)\/?>/gi;
  let metaMatch: RegExpExecArray | null;
  while ((metaMatch = metaRegex.exec(metadataScope)) !== null) {
    const attrs = parseXmlAttributes(metaMatch[1] ?? '');
    if ((attrs.name ?? '').trim().toLowerCase() !== 'cover') continue;
    const coverRef = (attrs.content ?? '').trim();
    if (!coverRef) continue;
    const byId = manifestById.get(coverRef);
    if (byId && isSupportedCoverImageManifestItem(byId)) {
      return byId;
    }
    const lowerRef = coverRef.toLowerCase();
    const byFallback = manifestOrdered.find(
      (item) =>
        isSupportedCoverImageManifestItem(item) &&
        (item.id.toLowerCase() === lowerRef ||
          item.href.toLowerCase() === lowerRef ||
          item.href.toLowerCase().endsWith(`/${lowerRef}`))
    );
    if (byFallback) {
      return byFallback;
    }
  }

  // 3. 常见约定：manifest 中 id 或 href 含 cover 的合法图片项
  const byIdHint = manifestOrdered.find(
    (item) =>
      isSupportedCoverImageManifestItem(item) && /cover/i.test(item.id)
  );
  if (byIdHint) return byIdHint;

  const byHrefHint = manifestOrdered.find(
    (item) =>
      isSupportedCoverImageManifestItem(item) && /cover/i.test(item.href)
  );
  return byHrefHint ?? null;
}

const HTML_NAMED_ENTITIES: Record<string, string> = {
  nbsp: ' ',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  mdash: '—',
  ndash: '–',
  hellip: '…',
  ldquo: '“',
  rdquo: '”',
  lsquo: '‘',
  rsquo: '’',
  middot: '·',
  bull: '•',
  copy: '©',
  reg: '®',
  trade: '™',
  ensp: ' ',
  emsp: ' ',
  thinsp: ' ',
  times: '×',
  divide: '÷',
  plusmn: '±',
  laquo: '«',
  raquo: '»',
};

function decodeHtmlEntities(text: string): string {
  return text.replace(
    /&(?:#[xX]([0-9a-fA-F]+)|#(\d+)|([a-zA-Z]+));/g,
    (full, hex?: string, dec?: string, named?: string) => {
      if (hex !== undefined) {
        const cp = Number.parseInt(hex, 16);
        if (Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff) {
          return String.fromCodePoint(cp);
        }
        return '';
      }
      if (dec !== undefined) {
        const cp = Number.parseInt(dec, 10);
        if (Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff) {
          return String.fromCodePoint(cp);
        }
        return '';
      }
      if (named !== undefined) {
        const mapped = HTML_NAMED_ENTITIES[named.toLowerCase()];
        if (mapped !== undefined) return mapped;
      }
      return full;
    }
  );
}

function parseXmlAttributes(rawAttrs: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRegex = /([a-zA-Z0-9_:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let match: RegExpExecArray | null;
  while ((match = attrRegex.exec(rawAttrs)) !== null) {
    const key = (match[1] ?? '').toLowerCase();
    const val = match[2] ?? match[3] ?? '';
    attrs[key] = decodeHtmlEntities(val);
  }
  return attrs;
}

function safeDecodeUriComponent(str: string): string {
  try {
    return decodeURIComponent(str);
  } catch {
    return str;
  }
}

function normalizeZipPath(path: string, decodePercent = true): string {
  const stripped = path
    .replace(/[?#][\s\S]*$/, '')
    .replace(/\\/g, '/');
  const decoded = decodePercent ? safeDecodeUriComponent(stripped) : stripped;
  const parts = decoded.split('/');
  const resolved: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (resolved.length > 0) resolved.pop();
    } else {
      resolved.push(part);
    }
  }
  return resolved.join('/');
}

function getZipParentDir(filePath: string): string {
  const normalized = normalizeZipPath(filePath, false);
  const lastSlash = normalized.lastIndexOf('/');
  return lastSlash >= 0 ? normalized.slice(0, lastSlash + 1) : '';
}

function resolveEpubRelativePath(
  baseDir: string,
  href: string,
  decodePercent = true
): string {
  const cleanedHref = href.trim().replace(/[?#][\s\S]*$/, '');
  if (!cleanedHref) return '';
  if (cleanedHref.startsWith('/')) {
    return normalizeZipPath(cleanedHref.slice(1), decodePercent);
  }
  return normalizeZipPath(`${baseDir}${cleanedHref}`, decodePercent);
}

function cleanInlineHtmlText(fragment: string): string {
  const noTags = fragment.replace(/<[^>]+>/g, ' ');
  return decodeHtmlEntities(noTags)
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isGenericHtmlTitle(title: string, bookTitle?: string): boolean {
  const lower = title.trim().toLowerCase();
  if (!lower) return true;
  if (
    /^(unknown|untitled|index|cover|toc|nav|contents|table of contents|目录|封面|扉页|版权页|未知|无标题|未命名)$/.test(
      lower
    )
  ) {
    return true;
  }
  if (bookTitle && lower === bookTitle.trim().toLowerCase()) {
    return true;
  }
  return false;
}

function extractTextFromHtmlFragment(html: string): string {
  const withBlocks = html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<hr\s*\/?>/gi, '\n\n')
    .replace(
      /<\/?(?:p|div|h[1-6]|li|blockquote|section|article|header|footer|aside|main|tr|dt|dd|pre)\b[^>]*>/gi,
      '\n\n'
    )
    .replace(/<\/(?:td|th)>/gi, ' ')
    .replace(/<[^>]+>/g, '');

  const decoded = normalizeNewlines(decodeHtmlEntities(withBlocks)).replace(
    /\u00a0/g,
    ' '
  );

  const lines = decoded.split('\n').map((line) =>
    line.replace(/[ \t\f\v]+/g, ' ').trim()
  );

  const paragraphs: string[] = [];
  let pendingBlank = false;
  for (const line of lines) {
    if (line.length === 0) {
      pendingBlank = paragraphs.length > 0;
      continue;
    }
    if (pendingBlank) {
      paragraphs.push('');
      pendingBlank = false;
    }
    paragraphs.push(line);
  }

  return paragraphs
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractChapterFromXhtml(
  xhtml: string,
  options: {
    tocTitle?: string;
    bookTitle?: string;
    fallbackChapterNumber: number;
  }
): {
  chapterTitle: string;
  bodyText: string;
  nonNavTextLength: number;
  hasNavElement: boolean;
} {
  const withoutComments = xhtml
    .replace(/<\?xml[\s\S]*?\?>/gi, '')
    .replace(/<!DOCTYPE[\s\S]*?>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '');

  const headTitleMatch = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(
    withoutComments
  );
  const headTitle = headTitleMatch?.[1]
    ? cleanInlineHtmlText(headTitleMatch[1])
    : '';

  const cleaned = withoutComments
    .replace(/<head\b[^>]*>[\s\S]*?<\/head>/gi, '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, '')
    .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, '');

  const bodyMatch = /<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(cleaned);
  const bodyHtml = bodyMatch?.[1] ?? cleaned;

  const h1Match = /<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(bodyHtml);
  const h1Text = h1Match?.[1] ? cleanInlineHtmlText(h1Match[1]) : '';

  const h2Match = /<h2\b[^>]*>([\s\S]*?)<\/h2>/i.exec(bodyHtml);
  const h2Text = h2Match?.[1] ? cleanInlineHtmlText(h2Match[1]) : '';

  const h3Match = /<h3\b[^>]*>([\s\S]*?)<\/h3>/i.exec(bodyHtml);
  const h3Text = h3Match?.[1] ? cleanInlineHtmlText(h3Match[1]) : '';

  const hasNavElement = /<nav\b/i.test(bodyHtml);
  const bodyWithoutNav = hasNavElement
    ? bodyHtml.replace(/<nav\b[^>]*>[\s\S]*?<\/nav>/gi, '')
    : bodyHtml;

  const bodyText = extractTextFromHtmlFragment(bodyHtml);
  const nonNavText = hasNavElement
    ? extractTextFromHtmlFragment(bodyWithoutNav)
    : bodyText;

  let chapterTitle = '';
  const trimmedTocTitle = options.tocTitle?.trim() ?? '';
  if (trimmedTocTitle.length > 0 && !isGenericHtmlTitle(trimmedTocTitle)) {
    chapterTitle = trimmedTocTitle;
  } else if (h1Text.length > 0 && h1Text.length <= 120) {
    chapterTitle = h1Text;
  } else if (h2Text.length > 0 && h2Text.length <= 120) {
    chapterTitle = h2Text;
  } else if (h3Text.length > 0 && h3Text.length <= 120) {
    chapterTitle = h3Text;
  } else if (
    headTitle.length > 0 &&
    headTitle.length <= 120 &&
    !isGenericHtmlTitle(headTitle, options.bookTitle)
  ) {
    chapterTitle = headTitle;
  } else {
    chapterTitle = `第 ${options.fallbackChapterNumber} 章`;
  }

  return {
    chapterTitle,
    bodyText,
    nonNavTextLength: nonNavText.length,
    hasNavElement,
  };
}

interface EpubTocAnchorEntry {
  fragment: string;
  label: string;
}

interface EpubTocParseResult {
  titles: Map<string, string>;
  anchorsByFile: Map<string, EpubTocAnchorEntry[]>;
}

function extractUrlFragment(href: string): string {
  const hashIdx = href.indexOf('#');
  if (hashIdx < 0) return '';
  const rawFrag = href.slice(hashIdx + 1).trim();
  if (!rawFrag) return '';
  return safeDecodeUriComponent(rawFrag);
}

function addTocAnchor(
  anchorsByFile: Map<string, EpubTocAnchorEntry[]>,
  fileKey: string,
  fragment: string,
  label: string
): void {
  if (!fileKey || !fragment || !label) return;
  let list = anchorsByFile.get(fileKey);
  if (!list) {
    list = [];
    anchorsByFile.set(fileKey, list);
  }
  if (!list.some((item) => item.fragment === fragment)) {
    list.push({ fragment, label });
  }
}

const EPUB_INTERNAL_ANCHOR_LINK_REGEX =
  /<a\b[^>]*href\s*=\s*(?:"[^"]*#[^"]*"|'[^']*#[^']*')[^>]*>[\s\S]*?<\/a>/gi;

const EPUB_NAV_CONTAINER_ATTR_REGEX =
  /\b(?:class|id|role|epub:type)\s*=\s*(?:"[^"]*(?:^|[\s_-])(?:toc|nav|navigation|contents|table-of-contents|menu|breadcrumb|jump)(?:$|[\s_-])[^"]*"|'[^']*(?:^|[\s_-])(?:toc|nav|navigation|contents|table-of-contents|menu|breadcrumb|jump)(?:$|[\s_-])[^']*')/i;

function isPureNavTextRemainder(text: string): boolean {
  const cleaned = text.trim();
  if (!cleaned) return true;
  return !/[A-Za-z0-9\u4e00-\u9fff]/.test(cleaned);
}

function isPureTocHeadingText(text: string): boolean {
  const lower = text.trim().toLowerCase();
  if (!lower) return true;
  return /^(?:toc|nav|navigation|contents|table of contents|目录|目\s*录|导航|索引|章节目录|本书目录)$/.test(
    lower
  );
}

function stripPreAnchorNavigationBlocks(rawPreHtml: string): string {
  // 1. 移除标准 <nav>...</nav> 导航栏
  let html = rawPreHtml.replace(/<nav\b[^>]*>[\s\S]*?<\/nav>/gi, '');

  // 2. 移除仅由页内跳转链接构成的 <ul>/<ol> 目录列表（保留正文列表与段落内联链接文字）
  html = html.replace(
    /<(ul|ol)\b([^>]*)>([\s\S]*?)<\/\1>/gi,
    (fullMatch, _tag: string, attrs: string, inner: string) => {
      EPUB_INTERNAL_ANCHOR_LINK_REGEX.lastIndex = 0;
      if (!EPUB_INTERNAL_ANCHOR_LINK_REGEX.test(inner)) {
        return fullMatch;
      }
      EPUB_INTERNAL_ANCHOR_LINK_REGEX.lastIndex = 0;
      const remainderText = extractTextFromHtmlFragment(
        inner.replace(EPUB_INTERNAL_ANCHOR_LINK_REGEX, '')
      );
      if (
        isPureNavTextRemainder(remainderText) ||
        (EPUB_NAV_CONTAINER_ATTR_REGEX.test(attrs) &&
          isPureTocHeadingText(remainderText))
      ) {
        return '';
      }
      return fullMatch;
    }
  );

  // 3. 多轮由内向外清理纯页内跳转 <p> 导航行与纯 toc/nav <div> 容器，绝不误删正文段落中的内联 <a> 文字
  for (let pass = 0; pass < 3; pass += 1) {
    const before = html;

    // 3a. 独立 <p> 导航行：含页内 # 链接且移除链接后无任何实质文字
    html = html.replace(
      /<p\b([^>]*)>((?:(?!<\/?p\b)[\s\S])*)<\/p>/gi,
      (fullMatch, attrs: string, inner: string) => {
        EPUB_INTERNAL_ANCHOR_LINK_REGEX.lastIndex = 0;
        const hasInternalLink = EPUB_INTERNAL_ANCHOR_LINK_REGEX.test(inner);
        EPUB_INTERNAL_ANCHOR_LINK_REGEX.lastIndex = 0;
        if (!hasInternalLink) {
          return fullMatch;
        }
        const remainderText = extractTextFromHtmlFragment(
          inner.replace(EPUB_INTERNAL_ANCHOR_LINK_REGEX, '')
        );
        if (
          isPureNavTextRemainder(remainderText) ||
          (EPUB_NAV_CONTAINER_ATTR_REGEX.test(attrs) &&
            isPureTocHeadingText(remainderText))
        ) {
          return '';
        }
        return fullMatch;
      }
    );

    // 3b. 独立 <div> 导航/目录容器：仅含页内跳转链接或显式标为 toc/nav 且仅剩空/「目录」标题
    html = html.replace(
      /<div\b([^>]*)>((?:(?!<\/?div\b)[\s\S])*)<\/div>/gi,
      (fullMatch, attrs: string, inner: string) => {
        EPUB_INTERNAL_ANCHOR_LINK_REGEX.lastIndex = 0;
        const hasInternalLink = EPUB_INTERNAL_ANCHOR_LINK_REGEX.test(inner);
        EPUB_INTERNAL_ANCHOR_LINK_REGEX.lastIndex = 0;
        const isNavContainer = EPUB_NAV_CONTAINER_ATTR_REGEX.test(attrs);

        if (hasInternalLink) {
          const remainderText = extractTextFromHtmlFragment(
            inner.replace(EPUB_INTERNAL_ANCHOR_LINK_REGEX, '')
          );
          if (
            isPureNavTextRemainder(remainderText) ||
            (isNavContainer && isPureTocHeadingText(remainderText))
          ) {
            return '';
          }
          return fullMatch;
        }

        if (isNavContainer) {
          const plain = extractTextFromHtmlFragment(inner);
          if (isPureTocHeadingText(plain)) {
            return '';
          }
        }
        return fullMatch;
      }
    );

    if (html === before) break;
  }

  return html;
}

function splitXhtmlByTocAnchors(
  xhtml: string,
  anchors: readonly EpubTocAnchorEntry[],
  options: {
    baseTocTitle?: string;
    bookTitle?: string;
    startChapterNumber: number;
  }
): Array<{ chapterTitle: string; bodyText: string }> | null {
  if (anchors.length < 2) return null;

  const withoutComments = xhtml
    .replace(/<\?xml[\s\S]*?\?>/gi, '')
    .replace(/<!DOCTYPE[\s\S]*?>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '');

  const cleaned = withoutComments
    .replace(/<head\b[^>]*>[\s\S]*?<\/head>/gi, '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, '')
    .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, '');

  const bodyMatch = /<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(cleaned);
  const bodyHtml = bodyMatch?.[1] ?? cleaned;

  // 单遍扫描建立 body 内所有元素 id/name -> 起始偏移索引（O(N) 复杂度，绝不误匹配 href="#..."）
  const idOffsetMap = new Map<string, number>();
  const tagAttrRegex =
    /<[a-zA-Z][a-zA-Z0-9:_-]*\b[^>]*?\b(?:id|name)\s*=\s*(?:"([^"]+)"|'([^']+)')[^>]*>/gi;
  let tagMatch: RegExpExecArray | null;
  while ((tagMatch = tagAttrRegex.exec(bodyHtml)) !== null) {
    const rawId = decodeHtmlEntities(tagMatch[1] ?? tagMatch[2] ?? '').trim();
    if (rawId && !idOffsetMap.has(rawId)) {
      idOffsetMap.set(rawId, tagMatch.index);
    }
  }

  const matchedPositions: Array<{ offset: number; label: string }> = [];
  const seenOffsets = new Set<number>();
  for (const anchor of anchors) {
    const offset = idOffsetMap.get(anchor.fragment);
    if (offset !== undefined && !seenOffsets.has(offset)) {
      seenOffsets.add(offset);
      matchedPositions.push({ offset, label: anchor.label });
    }
  }

  if (matchedPositions.length < 2) {
    return null;
  }

  matchedPositions.sort((a, b) => a.offset - b.offset);

  const slices: Array<{ chapterTitle: string; bodyText: string }> = [];
  let nextNum = options.startChapterNumber;
  let pendingPreText = '';

  const firstOffset = matchedPositions[0]!.offset;
  if (firstOffset > 0) {
    const rawPreHtml = bodyHtml.slice(0, firstOffset);
    // 仅过滤确认属于页内目录/导航的块（<nav>、纯链接 <ul>/<ol>/<div>/<p>），保留正文段落内联 <a href="...">文字</a>
    const preHtmlWithoutNav = stripPreAnchorNavigationBlocks(rawPreHtml);
    const meaningfulPreText = extractTextFromHtmlFragment(preHtmlWithoutNav);
    const hasMeaningfulPreContent = /[A-Za-z0-9\u4e00-\u9fff]/.test(
      meaningfulPreText
    );
    if (hasMeaningfulPreContent) {
      const firstAnchorLabel = matchedPositions[0]!.label.trim();
      const hasDistinctBaseTocTitle = Boolean(
        options.baseTocTitle &&
          !isGenericHtmlTitle(options.baseTocTitle, options.bookTitle) &&
          options.baseTocTitle.trim() !== firstAnchorLabel
      );
      const preHeadingMatch = /<h[1-3]\b[^>]*>([\s\S]*?)<\/h[1-3]>/i.exec(
        preHtmlWithoutNav
      );
      const preHeadingText = preHeadingMatch?.[1]
        ? cleanInlineHtmlText(preHeadingMatch[1])
        : '';

      // 去除标题文本自身后再统计实质正文长度，避免 4 字标题行/空引文因 hasDistinctBaseTocTitle 被硬切出碎节
      let preBodyAfterTitle = meaningfulPreText.trim();
      for (const titleCandidate of [preHeadingText, options.baseTocTitle]) {
        const cleanCand = titleCandidate?.trim();
        if (!cleanCand) continue;
        if (preBodyAfterTitle === cleanCand) {
          preBodyAfterTitle = '';
          break;
        }
        if (preBodyAfterTitle.startsWith(cleanCand)) {
          preBodyAfterTitle = preBodyAfterTitle.slice(cleanCand.length).trim();
        }
      }
      const preBodyCompactLength = preBodyAfterTitle.replace(/\s+/g, '').length;

      const shouldSliceStandalonePreChapter =
        preBodyCompactLength >= 40 ||
        (hasDistinctBaseTocTitle && preBodyCompactLength >= 25);

      if (shouldSliceStandalonePreChapter) {
        const preTitle = hasDistinctBaseTocTitle
          ? options.baseTocTitle!.trim()
          : preHeadingText.length > 0 &&
              preHeadingText.length <= 120 &&
              !isGenericHtmlTitle(preHeadingText, options.bookTitle)
            ? preHeadingText
            : `第 ${nextNum} 章`;
        slices.push({ chapterTitle: preTitle, bodyText: meaningfulPreText });
        nextNum += 1;
      } else {
        // 首锚点前仅为短标题行/4字引文或极短序言：并入第 1 个锚点章节开头，绝不丢字，也不凭空制造碎节
        pendingPreText = meaningfulPreText;
      }
    }
  }

  for (let i = 0; i < matchedPositions.length; i += 1) {
    const start = matchedPositions[i]!.offset;
    const end =
      i + 1 < matchedPositions.length
        ? matchedPositions[i + 1]!.offset
        : bodyHtml.length;
    const chunkHtml = bodyHtml.slice(start, end);
    let bodyText = extractTextFromHtmlFragment(chunkHtml);
    if (bodyText.length === 0) continue;

    if (pendingPreText.length > 0) {
      bodyText = `${pendingPreText}\n\n${bodyText}`;
      pendingPreText = '';
    }

    const rawLabel = matchedPositions[i]!.label.trim();
    let chapterTitle = '';
    if (rawLabel && !isGenericHtmlTitle(rawLabel)) {
      chapterTitle = rawLabel;
    } else {
      const hMatch = /<h[1-3]\b[^>]*>([\s\S]*?)<\/h[1-3]>/i.exec(chunkHtml);
      const hText = hMatch?.[1] ? cleanInlineHtmlText(hMatch[1]) : '';
      chapterTitle =
        hText.length > 0 && hText.length <= 120
          ? hText
          : `第 ${nextNum} 章`;
    }

    slices.push({ chapterTitle, bodyText });
    nextNum += 1;
  }

  return slices.length >= 2 ? slices : null;
}

interface EpubManifestItem {
  id: string;
  href: string;
  resolvedPath: string;
  rawResolvedPath: string;
  mediaType: string;
  properties: string[];
}

interface EpubSpineRef {
  idref: string;
  linear: string;
}

function isEpubContentDocument(item: EpubManifestItem): boolean {
  const mt = item.mediaType.toLowerCase();
  const hrefLower = item.href.toLowerCase();
  if (
    mt === 'application/xhtml+xml' ||
    mt === 'text/html' ||
    mt === 'application/x-dtbook+xml' ||
    mt.includes('html')
  ) {
    return true;
  }
  if (/\.(xhtml|html|htm)$/i.test(hrefLower.replace(/[?#][\s\S]*$/, ''))) {
    return true;
  }
  return false;
}

function isLikelyNavOrCoverItem(
  item: EpubManifestItem,
  linear: string,
  extracted: {
    bodyText: string;
    nonNavTextLength: number;
    hasNavElement: boolean;
  }
): boolean {
  const isNavProp = item.properties.includes('nav');
  if (isNavProp && extracted.nonNavTextLength < 80) {
    return true;
  }

  const nameHint = `${item.id} ${item.href}`.toLowerCase();
  const matchesFrontMatterName =
    /(^|[/_\-.\s])(nav|toc|cover|frontcover|titlepage|contents|copyright|colophon)([/_\-.\s]|$)/i.test(
      nameHint
    );

  if (matchesFrontMatterName) {
    if (extracted.bodyText.length < 120) return true;
    if (extracted.hasNavElement && extracted.nonNavTextLength < 80) return true;
  }

  if (linear === 'no' && extracted.bodyText.length < 120) {
    return true;
  }

  return false;
}

function parseEncryptionXmlEncryptedUris(encryptionXml: string): {
  encryptedUris: Set<string>;
  hasOnlyFontObfuscation: boolean;
} {
  const encryptedUris = new Set<string>();
  let totalEncryptedDataBlocks = 0;
  let recognizedFontObfuscationBlocks = 0;
  const dataRegex =
    /<(?:[a-zA-Z0-9_-]+:)?EncryptedData\b[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?EncryptedData>/gi;
  let match: RegExpExecArray | null;
  while ((match = dataRegex.exec(encryptionXml)) !== null) {
    totalEncryptedDataBlocks += 1;
    const block = match[1] ?? '';
    const algoMatch =
      /<(?:[a-zA-Z0-9_-]+:)?EncryptionMethod\b([^>]*?)\/?>/i.exec(block);
    const algo = algoMatch
      ? (parseXmlAttributes(algoMatch[1] ?? '').algorithm ?? '').toLowerCase()
      : '';
    // 字体混淆（IDPF / Adobe font mangling）不影响章节 XHTML 正文
    const isFontObfuscation =
      algo.includes('idpf.org/2008/embedding') ||
      algo.includes('ns.adobe.com/pdf/enc#rc');

    const refMatch =
      /<(?:[a-zA-Z0-9_-]+:)?CipherReference\b([^>]*?)\/?>/i.exec(block);
    if (!refMatch) continue;
    const uri = parseXmlAttributes(refMatch[1] ?? '').uri ?? '';
    if (!uri) continue;
    const normalized = normalizeZipPath(uri, true).toLowerCase();
    const isFontFile = /\.(ttf|otf|woff|woff2)$/i.test(normalized);
    if (isFontObfuscation && isFontFile) {
      recognizedFontObfuscationBlocks += 1;
    } else {
      encryptedUris.add(normalized);
      encryptedUris.add(normalizeZipPath(uri, false).toLowerCase());
    }
  }
  const hasOnlyFontObfuscation =
    totalEncryptedDataBlocks > 0 &&
    recognizedFontObfuscationBlocks === totalEncryptedDataBlocks &&
    encryptedUris.size === 0;
  return { encryptedUris, hasOnlyFontObfuscation };
}

function parseNavXhtmlToc(navXhtml: string, navDir: string): EpubTocParseResult {
  const titles = new Map<string, string>();
  const anchorsByFile = new Map<string, EpubTocAnchorEntry[]>();
  const tocNavMatch =
    /<nav\b[^>]*epub:type\s*=\s*(?:"[^"]*\btoc\b[^"]*"|'[^']*\btoc\b[^']*')[^>]*>([\s\S]*?)<\/nav>/i.exec(
      navXhtml
    ) ?? /<nav\b[^>]*>([\s\S]*?)<\/nav>/i.exec(navXhtml);
  const scope = tocNavMatch?.[1] ?? navXhtml;
  const linkRegex = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  let match: RegExpExecArray | null;
  while ((match = linkRegex.exec(scope)) !== null) {
    const attrs = parseXmlAttributes(match[1] ?? '');
    const href = attrs.href ?? '';
    if (!href) continue;
    const label = cleanInlineHtmlText(match[2] ?? '');
    if (!label) continue;
    const resolved = resolveEpubRelativePath(navDir, href, true).toLowerCase();
    const rawResolved = resolveEpubRelativePath(
      navDir,
      href,
      false
    ).toLowerCase();
    const fragment = extractUrlFragment(href);
    if (resolved && !titles.has(resolved) && !isGenericHtmlTitle(label)) {
      titles.set(resolved, label);
    }
    if (rawResolved && !titles.has(rawResolved) && !isGenericHtmlTitle(label)) {
      titles.set(rawResolved, label);
    }
    if (fragment) {
      addTocAnchor(anchorsByFile, resolved, fragment, label);
      if (rawResolved && rawResolved !== resolved) {
        addTocAnchor(anchorsByFile, rawResolved, fragment, label);
      }
    }
  }
  return { titles, anchorsByFile };
}

function parseNcxToc(ncxXml: string, ncxDir: string): EpubTocParseResult {
  const titles = new Map<string, string>();
  const anchorsByFile = new Map<string, EpubTocAnchorEntry[]>();
  const pointRegex =
    /<(?:[a-zA-Z0-9_-]+:)?navLabel\b[^>]*>[\s\S]*?<(?:[a-zA-Z0-9_-]+:)?text\b[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?text>[\s\S]*?<\/(?:[a-zA-Z0-9_-]+:)?navLabel>\s*<(?:[a-zA-Z0-9_-]+:)?content\b([^>]*?)\/?>/gi;
  let match: RegExpExecArray | null;
  while ((match = pointRegex.exec(ncxXml)) !== null) {
    const label = cleanInlineHtmlText(match[1] ?? '');
    const attrs = parseXmlAttributes(match[2] ?? '');
    const src = attrs.src ?? '';
    if (!label || !src) continue;
    const resolved = resolveEpubRelativePath(ncxDir, src, true).toLowerCase();
    const rawResolved = resolveEpubRelativePath(
      ncxDir,
      src,
      false
    ).toLowerCase();
    const fragment = extractUrlFragment(src);
    if (resolved && !titles.has(resolved) && !isGenericHtmlTitle(label)) {
      titles.set(resolved, label);
    }
    if (rawResolved && !titles.has(rawResolved) && !isGenericHtmlTitle(label)) {
      titles.set(rawResolved, label);
    }
    if (fragment) {
      addTocAnchor(anchorsByFile, resolved, fragment, label);
      if (rawResolved && rawResolved !== resolved) {
        addTocAnchor(anchorsByFile, rawResolved, fragment, label);
      }
    }
  }
  return { titles, anchorsByFile };
}

/**
 * 纯 TypeScript EPUB 电子书解析器：
 * 复用内建 ZIP / RFC 1951 Inflate，提取书名/作者、按 `<spine>` 顺序读取真实章节，
 * 并在遇到损坏 ZIP、缺章、无正文或 `META-INF/encryption.xml` DRM 保护时给出清晰中文告警。
 */
export async function parseEpubBytes(
  bytes: Uint8Array,
  fileName = '导入电子书.epub'
): Promise<ParsedEpubResult> {
  const warnings: string[] = [];
  if (bytes.length < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
    warnings.push(
      `「${fileName}」不是有效的 .epub（ZIP）格式，请确认文件未损坏或改用无加密 EPUB / .txt / .md 导入。`
    );
    return {
      text: '',
      rawChapters: [],
      warnings,
      requiresLocalReview: true,
    };
  }

  let entries: ZipEntry[];
  try {
    entries = parseZipEntries(bytes);
  } catch {
    warnings.push(
      `「${fileName}」的 EPUB 压缩包结构损坏，无法读取目录条目，请确认文件完整后重试。`
    );
    return {
      text: '',
      rawChapters: [],
      warnings,
      requiresLocalReview: true,
    };
  }

  if (entries.length === 0) {
    warnings.push(
      `「${fileName}」的 EPUB 压缩包为空或结构损坏，未能解析到任何文件条目。`
    );
    return {
      text: '',
      rawChapters: [],
      warnings,
      requiresLocalReview: true,
    };
  }

  const entryByNormalizedPath = new Map<string, ZipEntry>();
  for (const entry of entries) {
    const decodedNorm = normalizeZipPath(entry.fileName, true).toLowerCase();
    const rawNorm = normalizeZipPath(entry.fileName, false).toLowerCase();
    if (decodedNorm && !entryByNormalizedPath.has(decodedNorm)) {
      entryByNormalizedPath.set(decodedNorm, entry);
    }
    if (rawNorm && !entryByNormalizedPath.has(rawNorm)) {
      entryByNormalizedPath.set(rawNorm, entry);
    }
  }

  const lookupEntry = (
    resolvedPath: string,
    rawResolvedPath?: string
  ): ZipEntry | undefined => {
    return (
      entryByNormalizedPath.get(resolvedPath.toLowerCase()) ??
      (rawResolvedPath
        ? entryByNormalizedPath.get(rawResolvedPath.toLowerCase())
        : undefined)
    );
  };

  // 1. 检测加密 / DRM 保护（META-INF/encryption.xml）；纯 IDPF/Adobe 字体混淆不误报为 DRM
  let hasDrm = false;
  let requiresLocalReview = false;
  let encryptedContentPaths = new Set<string>();
  const encryptionEntry = lookupEntry('META-INF/encryption.xml');
  if (encryptionEntry) {
    try {
      const encBytes = await extractZipEntryBytes(bytes, encryptionEntry);
      const encXml = decodeTextBytes(encBytes);
      const parsedEnc = parseEncryptionXmlEncryptedUris(encXml);
      encryptedContentPaths = parsedEnc.encryptedUris;
      if (!parsedEnc.hasOnlyFontObfuscation) {
        hasDrm = true;
        requiresLocalReview = true;
        warnings.push(EPUB_DRM_WARNING);
      }
    } catch {
      // encryption.xml 读取失败时仍保留 DRM 告警，绝不崩溃
      hasDrm = true;
      requiresLocalReview = true;
      warnings.push(EPUB_DRM_WARNING);
    }
  }

  // 2. 读取 META-INF/container.xml 定位 .opf 包描述文件（缺失时兜底扫描 .opf）
  let opfEntry: ZipEntry | undefined;
  const containerEntry = lookupEntry('META-INF/container.xml');
  if (containerEntry) {
    try {
      const containerBytes = await extractZipEntryBytes(bytes, containerEntry);
      const containerXml = decodeTextBytes(containerBytes);
      const rootfileRegex =
        /<(?:[a-zA-Z0-9_-]+:)?rootfile\b([^>]*?)\/?>/gi;
      let rfMatch: RegExpExecArray | null;
      while ((rfMatch = rootfileRegex.exec(containerXml)) !== null) {
        const attrs = parseXmlAttributes(rfMatch[1] ?? '');
        const fullPath = attrs['full-path'] ?? '';
        if (fullPath) {
          const candidate = lookupEntry(
            normalizeZipPath(fullPath, true),
            normalizeZipPath(fullPath, false)
          );
          if (candidate) {
            opfEntry = candidate;
            break;
          }
        }
      }
    } catch {
      // container.xml 损坏时继续兜底扫描 .opf
    }
  }

  if (!opfEntry) {
    const opfCandidates = entries
      .filter((e) => /\.opf$/i.test(e.fileName))
      .sort((a, b) => a.fileName.length - b.fileName.length);
    opfEntry = opfCandidates[0];
  }

  if (!opfEntry) {
    warnings.push(
      `未在「${fileName}」中找到 EPUB 包描述文件（.opf），该文件可能已损坏或非标准 EPUB 格式。`
    );
    return {
      text: '',
      rawChapters: [],
      warnings,
      requiresLocalReview: true,
      hasDrm,
    };
  }

  let opfXml = '';
  try {
    const opfBytes = await extractZipEntryBytes(bytes, opfEntry);
    opfXml = decodeTextBytes(opfBytes);
  } catch {
    warnings.push(
      `无法解压「${fileName}」中的包描述文件（${opfEntry.fileName}），EPUB 压缩数据可能损坏。`
    );
    return {
      text: '',
      rawChapters: [],
      warnings,
      requiresLocalReview: true,
      hasDrm,
    };
  }

  // 3. 解析 .opf 元数据（书名/作者）、manifest 与 spine
  const opfDir = getZipParentDir(opfEntry.fileName);
  const metadataMatch =
    /<(?:[a-zA-Z0-9_-]+:)?metadata\b[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?metadata>/i.exec(
      opfXml
    );
  const metadataScope = metadataMatch?.[1] ?? opfXml;

  const dcTitleMatch =
    /<dc:title\b[^>]*>([\s\S]*?)<\/dc:title>/i.exec(metadataScope) ??
    /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(metadataScope);
  const bookTitleRaw = dcTitleMatch?.[1]
    ? cleanInlineHtmlText(dcTitleMatch[1])
    : '';
  const bookTitle = bookTitleRaw.length > 0 ? bookTitleRaw : undefined;

  const creatorRegex =
    /<(?:dc:)?creator\b[^>]*>([\s\S]*?)<\/(?:dc:)?creator>/gi;
  const creators: string[] = [];
  let creatorMatch: RegExpExecArray | null;
  while ((creatorMatch = creatorRegex.exec(metadataScope)) !== null) {
    const name = cleanInlineHtmlText(creatorMatch[1] ?? '');
    if (name && !creators.includes(name)) {
      creators.push(name);
    }
  }
  const bookAuthor = creators.length > 0 ? creators.join('、') : undefined;

  const manifestScopeMatch =
    /<(?:[a-zA-Z0-9_-]+:)?manifest\b[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?manifest>/i.exec(
      opfXml
    );
  const manifestScope = manifestScopeMatch?.[1] ?? opfXml;
  const manifestById = new Map<string, EpubManifestItem>();
  const manifestOrdered: EpubManifestItem[] = [];
  const itemRegex = /<(?:[a-zA-Z0-9_-]+:)?item\b([^>]*?)\/?>/gi;
  let itemMatch: RegExpExecArray | null;
  while ((itemMatch = itemRegex.exec(manifestScope)) !== null) {
    const attrs = parseXmlAttributes(itemMatch[1] ?? '');
    const id = attrs.id ?? '';
    const href = attrs.href ?? '';
    if (!id || !href) continue;
    const item: EpubManifestItem = {
      id,
      href,
      resolvedPath: resolveEpubRelativePath(opfDir, href, true),
      rawResolvedPath: resolveEpubRelativePath(opfDir, href, false),
      mediaType: attrs['media-type'] ?? '',
      properties: (attrs.properties ?? '')
        .split(/\s+/)
        .map((token) => token.trim().toLowerCase())
        .filter((token) => token.length > 0),
    };
    manifestById.set(id, item);
    manifestOrdered.push(item);
  }

  const spineOpenMatch = /<(?:[a-zA-Z0-9_-]+:)?spine\b([^>]*)>/i.exec(opfXml);
  const spineTocId = spineOpenMatch
    ? (parseXmlAttributes(spineOpenMatch[1] ?? '').toc ?? '')
    : '';
  const spineScopeMatch =
    /<(?:[a-zA-Z0-9_-]+:)?spine\b[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?spine>/i.exec(
      opfXml
    );
  const spineScope = spineScopeMatch?.[1] ?? '';

  const spineRefs: EpubSpineRef[] = [];
  const itemrefRegex = /<(?:[a-zA-Z0-9_-]+:)?itemref\b([^>]*?)\/?>/gi;
  let refMatch: RegExpExecArray | null;
  while ((refMatch = itemrefRegex.exec(spineScope)) !== null) {
    const attrs = parseXmlAttributes(refMatch[1] ?? '');
    const idref = attrs.idref ?? '';
    if (!idref) continue;
    spineRefs.push({
      idref,
      linear: (attrs.linear ?? 'yes').toLowerCase(),
    });
  }

  // 3.5 可选提取 EPUB 内嵌封面（JPEG/PNG/WebP 且 <= 450 KB；任何缺失或异常静默返回 null，绝不影响正文提取）
  let coverImageUri: string | null = null;
  try {
    let coverTarget: { resolvedPath: string; rawResolvedPath: string } | null =
      findEpubCoverManifestItem(metadataScope, manifestById, manifestOrdered);
    // 4. Fallback: 扫描 spine 前 2 页纯图/极少文字的封面页（兼容省略 meta[name="cover"] 的 Calibre / 多看 EPUB）
    if (!coverTarget) {
      for (const ref of spineRefs.slice(0, 2)) {
        const htmlItem = manifestById.get(ref.idref);
        if (!htmlItem) continue;
        const lowerHref = htmlItem.href.replace(/[?#][\s\S]*$/, '').toLowerCase();
        const isHtml =
          /html/i.test(htmlItem.mediaType) ||
          /\.(?:xhtml|html|htm)$/i.test(lowerHref);
        if (!isHtml) continue;
        const htmlEntry = lookupEntry(
          htmlItem.resolvedPath,
          htmlItem.rawResolvedPath
        );
        if (!htmlEntry || htmlEntry.uncompressedSize > 512 * 1024) continue;
        const htmlBytes = await extractZipEntryBytes(bytes, htmlEntry);
        const html = new TextDecoder('utf-8').decode(htmlBytes);
        const plainText = html
          .replace(/<!--[\s\S]*?-->/g, ' ')
          .replace(/<(?:script|style)\b[^>]*>[\s\S]*?<\/(?:script|style)>/gi, ' ')
          .replace(/<[^>]+>/g, ' ')
          .replace(/&(?:nbsp|#160|#xA0);/gi, ' ')
          .replace(/\s+/g, '');
        if (plainText.length > 80) continue;
        const imgMatch =
          /<img\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/i.exec(html) ??
          /<(?:[a-zA-Z0-9_-]+:)?image\b[^>]*\b(?:xlink:)?href\s*=\s*["']([^"']+)["']/i.exec(html);
        if (!imgMatch) continue;
        const rawSrc = (imgMatch[1] ?? '').trim();
        if (!rawSrc || /^data:/i.test(rawSrc) || /^https?:/i.test(rawSrc)) {
          continue;
        }
        const htmlDir = htmlItem.resolvedPath.includes('/')
          ? htmlItem.resolvedPath.slice(
              0,
              htmlItem.resolvedPath.lastIndexOf('/') + 1
            )
          : '';
        const rawHtmlDir = htmlItem.rawResolvedPath.includes('/')
          ? htmlItem.rawResolvedPath.slice(
              0,
              htmlItem.rawResolvedPath.lastIndexOf('/') + 1
            )
          : '';
        const candidateResolved = resolveEpubRelativePath(htmlDir, rawSrc, true);
        const candidateRaw = resolveEpubRelativePath(rawHtmlDir, rawSrc, false);
        const candidateEntry = lookupEntry(candidateResolved, candidateRaw);
        if (candidateEntry) {
          coverTarget = {
            resolvedPath: candidateResolved,
            rawResolvedPath: candidateRaw,
          };
          break;
        }
      }
    }
    if (coverTarget) {
      const coverNormPath = coverTarget.resolvedPath.toLowerCase();
      const coverRawPath = coverTarget.rawResolvedPath.toLowerCase();
      const isEncryptedCover =
        encryptedContentPaths.has(coverNormPath) ||
        encryptedContentPaths.has(coverRawPath);
      if (!isEncryptedCover) {
        const coverEntry = lookupEntry(
          coverTarget.resolvedPath,
          coverTarget.rawResolvedPath
        );
        if (
          coverEntry &&
          (coverEntry.uncompressedSize === 0 ||
            coverEntry.uncompressedSize <= MAX_EPUB_COVER_IMAGE_BYTES)
        ) {
          const coverBytes = await extractZipEntryBytes(bytes, coverEntry);
          if (
            coverBytes.byteLength > 0 &&
            coverBytes.byteLength <= MAX_EPUB_COVER_IMAGE_BYTES
          ) {
            const validMime = detectSupportedCoverImageMime(coverBytes);
            if (validMime) {
              coverImageUri = `data:${validMime};base64,${encodeUint8ArrayToBase64(
                coverBytes
              )}`;
            }
          }
        }
      }
    }
  } catch {
    coverImageUri = null;
  }

  // 4. 可选解析 nav.xhtml / toc.ncx 目录标题映射与单文件多章锚点列表
  const tocTitles = new Map<string, string>();
  const tocAnchorsByFile = new Map<string, EpubTocAnchorEntry[]>();
  const mergeTocResult = (parsed: EpubTocParseResult) => {
    for (const [k, v] of parsed.titles.entries()) {
      if (!tocTitles.has(k)) tocTitles.set(k, v);
    }
    for (const [k, list] of parsed.anchorsByFile.entries()) {
      const existing = tocAnchorsByFile.get(k);
      if (!existing || list.length > existing.length) {
        tocAnchorsByFile.set(k, list);
      }
    }
  };

  const navManifestItem = manifestOrdered.find((item) =>
    item.properties.includes('nav')
  );
  if (navManifestItem) {
    const navEntry = lookupEntry(
      navManifestItem.resolvedPath,
      navManifestItem.rawResolvedPath
    );
    if (navEntry) {
      try {
        const navBytes = await extractZipEntryBytes(bytes, navEntry);
        const navHtml = decodeTextBytes(navBytes);
        mergeTocResult(
          parseNavXhtmlToc(navHtml, getZipParentDir(navEntry.fileName))
        );
      } catch {
        // 目录文件解析失败不影响正文解析
      }
    }
  }

  const ncxManifestItem =
    (spineTocId ? manifestById.get(spineTocId) : undefined) ??
    manifestOrdered.find(
      (item) =>
        item.mediaType.toLowerCase() === 'application/x-dtbncx+xml' ||
        /\.ncx$/i.test(item.href)
    );
  if (ncxManifestItem) {
    const ncxEntry = lookupEntry(
      ncxManifestItem.resolvedPath,
      ncxManifestItem.rawResolvedPath
    );
    if (ncxEntry) {
      try {
        const ncxBytes = await extractZipEntryBytes(bytes, ncxEntry);
        const ncxXml = decodeTextBytes(ncxBytes);
        mergeTocResult(
          parseNcxToc(ncxXml, getZipParentDir(ncxEntry.fileName))
        );
      } catch {
        // NCX 目录解析失败不影响正文解析
      }
    }
  }

  // 5. 按 spine 顺序读取每个章节 XHTML（若 spine 缺失则兜底取 manifest 中的 HTML/XHTML）
  const orderedChapterItems: Array<{ item: EpubManifestItem; linear: string }> =
    [];
  let missingChapterCount = 0;
  let failedChapterCount = 0;
  let emptyChapterCount = 0;

  if (spineRefs.length > 0) {
    for (const ref of spineRefs) {
      const item = manifestById.get(ref.idref);
      if (!item) {
        missingChapterCount += 1;
        requiresLocalReview = true;
        continue;
      }
      if (isEpubContentDocument(item)) {
        orderedChapterItems.push({ item, linear: ref.linear });
      }
    }
  } else {
    for (const item of manifestOrdered) {
      if (isEpubContentDocument(item)) {
        orderedChapterItems.push({ item, linear: 'yes' });
      }
    }
  }

  const rawChapters: EpubRawChapter[] = [];

  for (const { item, linear } of orderedChapterItems) {
    const normPathLower = item.resolvedPath.toLowerCase();
    const rawPathLower = item.rawResolvedPath.toLowerCase();

    if (
      encryptedContentPaths.has(normPathLower) ||
      encryptedContentPaths.has(rawPathLower)
    ) {
      failedChapterCount += 1;
      requiresLocalReview = true;
      continue;
    }

    const chapterEntry = lookupEntry(item.resolvedPath, item.rawResolvedPath);
    if (!chapterEntry) {
      missingChapterCount += 1;
      requiresLocalReview = true;
      continue;
    }

    try {
      const entryBytes = await extractZipEntryBytes(bytes, chapterEntry);
      const xhtml = decodeTextBytes(entryBytes);
      const tocTitle =
        tocTitles.get(normPathLower) ?? tocTitles.get(rawPathLower);
      const fileAnchors =
        tocAnchorsByFile.get(normPathLower) ??
        tocAnchorsByFile.get(rawPathLower);

      const extracted = extractChapterFromXhtml(xhtml, {
        tocTitle,
        bookTitle,
        fallbackChapterNumber: rawChapters.length + 1,
      });

      if (isLikelyNavOrCoverItem(item, linear, extracted)) {
        continue;
      }

      if (extracted.bodyText.length === 0) {
        emptyChapterCount += 1;
        continue;
      }

      // 单文件多章 EPUB：若目录为本 XHTML 提供了 >=2 个有效 #fragment 锚点，按锚点拆出真实章节
      if (fileAnchors && fileAnchors.length >= 2) {
        const anchorSlices = splitXhtmlByTocAnchors(xhtml, fileAnchors, {
          baseTocTitle: tocTitle,
          bookTitle,
          startChapterNumber: rawChapters.length + 1,
        });
        if (anchorSlices && anchorSlices.length >= 2) {
          for (const slice of anchorSlices) {
            rawChapters.push({
              chapterIndex: rawChapters.length + 1,
              chapterTitle: slice.chapterTitle,
              text: slice.bodyText,
              href: item.href,
            });
          }
          continue;
        }
      }

      rawChapters.push({
        chapterIndex: rawChapters.length + 1,
        chapterTitle: extracted.chapterTitle,
        text: extracted.bodyText,
        href: item.href,
      });
    } catch {
      failedChapterCount += 1;
      requiresLocalReview = true;
    }
  }

  if ((missingChapterCount > 0 || failedChapterCount > 0) && !hasDrm) {
    warnings.push(EPUB_MISSING_CHAPTER_WARNING);
  }

  if (emptyChapterCount > 0 && !hasDrm) {
    warnings.push(EPUB_EMPTY_CHAPTER_WARNING);
  }

  if (rawChapters.length === 0) {
    if (!hasDrm) {
      warnings.push(
        `未能从「${fileName}」中提取到有效章节正文（电子书可能仅包含图片、为空白或结构异常），建议改用无加密 EPUB 或 .txt / .md 导入。`
      );
    }
    return {
      bookTitle,
      bookAuthor,
      coverImageUri,
      text: '',
      rawChapters: [],
      warnings,
      requiresLocalReview: true,
      hasDrm,
    };
  }

  const combinedText = normalizeNewlines(
    rawChapters
      .map((ch) => {
        const firstLine = ch.text.split('\n')[0]?.trim() ?? '';
        if (
          firstLine === ch.chapterTitle ||
          firstLine.replace(/^#+\s*/, '') === ch.chapterTitle
        ) {
          return ch.text;
        }
        return `${ch.chapterTitle}\n\n${ch.text}`;
      })
      .join('\n\n')
  ).trim();

  return {
    bookTitle,
    bookAuthor,
    coverImageUri,
    text: combinedText,
    rawChapters,
    warnings,
    requiresLocalReview: requiresLocalReview ? true : undefined,
    hasDrm: hasDrm ? true : undefined,
  };
}

// ---------------------------------------------------------------------------
// 6. 保留原书真实章节结构的长章拆卡引擎（解决长章拆卡丢失真实章数问题）
// ---------------------------------------------------------------------------

const CHAPTER_CN_EXPLICIT_REGEX =
  /^\s*(?:#{1,3}\s+)?(第[零一二三四五六七八九十百千万0-9]+[章回篇部卷](?:[：:·\s\-—].{0,80})?)\s*$/;
const CHAPTER_EN_EXPLICIT_REGEX =
  /^\s*(?:#{1,3}\s+)?((?:Chapter|Part)\s+(?:\d+|[IVXLCDM]+)(?:[：:·\s\-—].{0,80})?)\s*$/i;
const CHAPTER_CN_SECTION_REGEX =
  /^\s*(?:#{1,3}\s+)?(第[零一二三四五六七八九十百千万0-9]+节(?:[：:·\s\-—].{0,80})?)\s*$/;
const CHAPTER_MD_H1_REGEX = /^\s{0,3}#\s+(.+?)\s*#*\s*$/;
const CHAPTER_MD_H2_REGEX = /^\s{0,3}##\s+(.+?)\s*#*\s*$/;
const CHAPTER_MD_H3_REGEX = /^\s{0,3}###\s+(.+?)\s*#*\s*$/;
const CHAPTER_CN_NUMERAL_REGEX =
  /^\s*([一二三四五六七八九十]+、\s*\S.{0,48})\s*$/;
const CHAPTER_ARABIC_SECTION_REGEX =
  /^\s*(\d{1,2}\.\s+[^\s].{0,48})\s*$/;
const CHAPTER_SPECIAL_HEADING_REGEX =
  /^\s*(?:#{1,3}\s+)?((?:引言|引子|前言|序言|序章|自序|导言|导读|绪论|楔子|总序|译者序|推荐序|再版序|中文版序|序|后记|尾声|结语|终章|附录|附注|致谢|鸣谢|番外|跋|参考文献|Prologue|Preface|Foreword|Introduction|Appendix|Epilogue|Conclusion|Afterword|Acknowledgments?)(?:[：:·\s\-—][^\n]{0,40})?)\s*$/i;
const SENTENCE_ENDING_PUNCT_REGEX = /[。！？!?；;，,]$/;

/** A single opening H1 is a useful book title. Repeated H1s are chapter
 * markers. Preserve the full original text in either case. */
function firstDocumentTitle(text: string): string | undefined {
  const lines = text.split('\n');
  const candidate = lines[0]?.match(CHAPTER_MD_H1_REGEX)?.[1]?.trim();
  if (!candidate || candidate.length > 96 || CHAPTER_CN_EXPLICIT_REGEX.test(candidate) ||
      CHAPTER_EN_EXPLICIT_REGEX.test(candidate) || CHAPTER_CN_SECTION_REGEX.test(candidate) ||
      CHAPTER_SPECIAL_HEADING_REGEX.test(candidate) || /^\d+$/.test(candidate)) return;
  if (lines.slice(1).some(line => CHAPTER_MD_H1_REGEX.test(line))) return;
  return candidate;
}

function truncateChapterTitle(text: string, maxLen: number): string {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, Math.max(1, maxLen - 1))}…`;
}

function splitParagraphIntoSentences(para: string): string[] {
  const sentences: string[] = [];
  let start = 0;
  for (let i = 0; i < para.length; i += 1) {
    const ch = para[i]!;
    if (
      ch === '。' ||
      ch === '！' ||
      ch === '？' ||
      ch === '；' ||
      ch === '!' ||
      ch === '?'
    ) {
      const piece = para.slice(start, i + 1).trim();
      if (piece.length > 0) sentences.push(piece);
      start = i + 1;
    }
  }
  if (start < para.length) {
    const tail = para.slice(start).trim();
    if (tail.length > 0) sentences.push(tail);
  }
  return sentences.length > 0 ? sentences : [para];
}

function splitLongChapterContentPreservingAll(
  text: string,
  maxChars: number
): string[] {
  const trimmed = normalizeNewlines(text).trim();
  if (trimmed.length === 0) return [];
  if (trimmed.length <= maxChars) return [trimmed];

  const rawParagraphs = trimmed.includes('\n\n')
    ? trimmed.split(/\n{2,}/)
    : trimmed.split(/\n/);

  const units: string[] = [];
  for (const para of rawParagraphs) {
    const cleanPara = para.trim();
    if (!cleanPara) continue;
    if (cleanPara.length <= maxChars) {
      units.push(cleanPara);
    } else {
      const sentences = splitParagraphIntoSentences(cleanPara);
      for (const sentence of sentences) {
        if (sentence.length <= maxChars) {
          units.push(sentence);
        } else {
          for (let i = 0; i < sentence.length; i += maxChars) {
            units.push(sentence.slice(i, i + maxChars));
          }
        }
      }
    }
  }

  const chunks: string[] = [];
  let current = '';
  for (const unit of units) {
    if (!current) {
      current = unit;
    } else if (current.length + 2 + unit.length <= maxChars) {
      current = `${current}\n\n${unit}`;
    } else {
      chunks.push(current);
      current = unit;
    }
  }
  if (current) {
    chunks.push(current);
  }
  return chunks;
}

/**
 * 将已识别出的原书真实章节列表拆分为适合学习的知识卡片，
 * 长章拆成多张卡时严格保留原书 1-based `chapterIndex` 与原章名 `chapterTitle`，
 * 并以 `subSectionIndex / subSectionTotal` 与全书 1-based `sectionIndex` 清晰区分。
 */
export function splitRawChaptersIntoCards(
  rawChapters: readonly RawRealChapterInput[],
  maxCharsPerSection = 1800
): StructuredChapterSplitResult {
  const safeMax = Math.max(200, Math.floor(maxCharsPerSection));
  const validChapters = rawChapters
    .map((ch) => ({
      chapterIndex: ch.chapterIndex,
      chapterTitle: truncateChapterTitle(ch.chapterTitle || '未命名章节', 140),
      content: normalizeNewlines(ch.content).trim(),
    }))
    .filter((ch) => ch.content.length > 0);

  const chapters: ParsedDocumentChapter[] = [];
  const usedChapterIndices = new Set<number>();
  let realChapterCounter = 0;

  for (const rawCh of validChapters) {
    realChapterCounter += 1;
    const requestedIndex =
      typeof rawCh.chapterIndex === 'number' &&
      Number.isInteger(rawCh.chapterIndex) &&
      rawCh.chapterIndex >= 1
        ? rawCh.chapterIndex
        : realChapterCounter;
    let chapterIndex = requestedIndex;
    while (usedChapterIndices.has(chapterIndex)) {
      chapterIndex += 1;
    }
    usedChapterIndices.add(chapterIndex);
    const chapterTitle = rawCh.chapterTitle || `第 ${chapterIndex} 章`;
    const pieces = splitLongChapterContentPreservingAll(rawCh.content, safeMax);
    const subSectionTotal = pieces.length;

    pieces.forEach((piece, pieceIdx) => {
      const subSectionIndex = pieceIdx + 1;
      const sectionIndex = chapters.length + 1;
      const sectionTitle =
        subSectionTotal > 1
          ? truncateChapterTitle(
              `${chapterTitle} · 第 ${subSectionIndex}/${subSectionTotal} 节`,
              180
            )
          : chapterTitle;

      chapters.push({
        chapterIndex,
        chapterTitle,
        subSectionIndex,
        subSectionTotal,
        sectionIndex,
        sectionTitle,
        content: piece,
        rawSourceText: piece,
        charCount: piece.length,
      });
    });
  }

  return {
    chapters,
    totalRealChapters: validChapters.length,
  };
}

/**
 * 从纯文本 / Markdown / DOCX / PDF 正文中识别原书真实章节边界并拆分为知识卡：
 * - 优先按真实章标题（第X章/回/篇/部/卷、Chapter/Part N）或同级 Markdown 标题（# / ## / ###）分章；
 * - 单章超长时自动拆为多张子卡，所有子卡共享同一 `chapterIndex` 与原章名 `chapterTitle`；
 * - 返回精确的 `totalRealChapters`（真实章节总数，而非拆卡总数）。
 */
export function splitDocumentTextIntoChapters(
  title: string,
  rawText: string,
  maxCharsPerSection = 1800
): StructuredChapterSplitResult {
  const normalized = normalizeNewlines(rawText).trim();
  if (normalized.length === 0) {
    return { chapters: [], totalRealChapters: 0 };
  }

  const safeMax = Math.max(200, Math.floor(maxCharsPerSection));
  const lines = normalized.split('\n');
  const firstNonEmptyLine =
    lines.find((line) => line.trim().length > 0)?.replace(/^#+\s*/, '').trim() ??
    '导入文档';
  const baseTitle = truncateChapterTitle(
    title.trim() || firstNonEmptyLine,
    120
  );

  interface HeadingMarker {
    lineIdx: number;
    heading: string;
  }

  const explicitChapterMarkers: HeadingMarker[] = [];
  const cnSectionMarkers: HeadingMarker[] = [];
  const h1Markers: HeadingMarker[] = [];
  const h2Markers: HeadingMarker[] = [];
  const h3Markers: HeadingMarker[] = [];
  const specialHeadingMarkers: HeadingMarker[] = [];
  const secondaryMarkers: HeadingMarker[] = [];

  const isPrecededByBoundary = (idx: number): boolean =>
    idx === 0 || (lines[idx - 1]?.trim().length ?? 0) === 0;
  const hasBodyFollowing = (idx: number): boolean => {
    for (let j = idx + 1; j < lines.length; j += 1) {
      if ((lines[j]?.trim().length ?? 0) > 0) return true;
    }
    return false;
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    const cnChap = CHAPTER_CN_EXPLICIT_REGEX.exec(line);
    if (cnChap?.[1]) {
      explicitChapterMarkers.push({ lineIdx: i, heading: cnChap[1].trim() });
      continue;
    }
    const enChap = CHAPTER_EN_EXPLICIT_REGEX.exec(line);
    if (enChap?.[1]) {
      explicitChapterMarkers.push({ lineIdx: i, heading: enChap[1].trim() });
      continue;
    }
    const cnSec = CHAPTER_CN_SECTION_REGEX.exec(line);
    if (cnSec?.[1]) {
      cnSectionMarkers.push({ lineIdx: i, heading: cnSec[1].trim() });
      continue;
    }
    const h1 = CHAPTER_MD_H1_REGEX.exec(line);
    if (h1?.[1]) {
      h1Markers.push({ lineIdx: i, heading: h1[1].trim() });
      continue;
    }
    const h2 = CHAPTER_MD_H2_REGEX.exec(line);
    if (h2?.[1]) {
      h2Markers.push({ lineIdx: i, heading: h2[1].trim() });
      continue;
    }
    const h3 = CHAPTER_MD_H3_REGEX.exec(line);
    if (h3?.[1]) {
      h3Markers.push({ lineIdx: i, heading: h3[1].trim() });
      continue;
    }
    const specialHeading = CHAPTER_SPECIAL_HEADING_REGEX.exec(line);
    if (
      specialHeading?.[1] &&
      isPrecededByBoundary(i) &&
      hasBodyFollowing(i) &&
      !SENTENCE_ENDING_PUNCT_REGEX.test(specialHeading[1].trim())
    ) {
      specialHeadingMarkers.push({
        lineIdx: i,
        heading: specialHeading[1].trim(),
      });
      continue;
    }
    const cnNum = CHAPTER_CN_NUMERAL_REGEX.exec(line);
    if (cnNum?.[1]) {
      secondaryMarkers.push({ lineIdx: i, heading: cnNum[1].trim() });
      continue;
    }
    const arabic = CHAPTER_ARABIC_SECTION_REGEX.exec(line);
    if (arabic?.[1]) {
      secondaryMarkers.push({ lineIdx: i, heading: arabic[1].trim() });
    }
  }

  // 检测重复出现的独立非数字短标题行（例如两章同名“特别篇”或从 EPUB 转纯文本后的同名非数字章名）
  const repeatedStandaloneHeadingMarkers: HeadingMarker[] = [];
  const standaloneLineIndicesByText = new Map<string, number[]>();
  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i]!.trim();
    if (
      trimmed.length < 2 ||
      trimmed.length > 36 ||
      SENTENCE_ENDING_PUNCT_REGEX.test(trimmed) ||
      /[:：]$/.test(trimmed) ||
      /^[-*•]\s+/.test(trimmed)
    ) {
      continue;
    }
    const nextIsBlank = i + 1 < lines.length && lines[i + 1]!.trim().length === 0;
    if (isPrecededByBoundary(i) && nextIsBlank && hasBodyFollowing(i + 1)) {
      const list = standaloneLineIndicesByText.get(trimmed) ?? [];
      list.push(i);
      standaloneLineIndicesByText.set(trimmed, list);
    }
  }
  for (const [headingText, indices] of standaloneLineIndicesByText.entries()) {
    if (indices.length < 2) continue;
    let hasSubstantialBody = true;
    for (let k = 0; k < indices.length; k += 1) {
      const startLine = indices[k]! + 1;
      const endLine = k + 1 < indices.length ? indices[k + 1]! : lines.length;
      const bodyBetween = lines.slice(startLine, endLine).join('\n').trim();
      if (bodyBetween.length < 6) {
        hasSubstantialBody = false;
        break;
      }
    }
    if (hasSubstantialBody) {
      for (const idx of indices) {
        repeatedStandaloneHeadingMarkers.push({
          lineIdx: idx,
          heading: headingText,
        });
      }
    }
  }
  repeatedStandaloneHeadingMarkers.sort((a, b) => a.lineIdx - b.lineIdx);

  let splitMarkers: HeadingMarker[] = [];
  if (explicitChapterMarkers.length >= 2) {
    splitMarkers = explicitChapterMarkers;
  } else if (cnSectionMarkers.length >= 2) {
    splitMarkers = cnSectionMarkers;
  } else if (h1Markers.length >= 2) {
    splitMarkers = h1Markers;
  } else if (h2Markers.length >= 2) {
    splitMarkers = h2Markers;
  } else if (h3Markers.length >= 2) {
    splitMarkers = h3Markers;
  } else if (specialHeadingMarkers.length >= 2) {
    splitMarkers = specialHeadingMarkers;
  } else if (
    explicitChapterMarkers.length + specialHeadingMarkers.length >=
    2
  ) {
    splitMarkers = [...explicitChapterMarkers, ...specialHeadingMarkers].sort(
      (a, b) => a.lineIdx - b.lineIdx
    );
  } else if (repeatedStandaloneHeadingMarkers.length >= 2) {
    splitMarkers = repeatedStandaloneHeadingMarkers;
  } else if (
    secondaryMarkers.length >= 2 &&
    (normalized.length > safeMax ||
      normalized.length / secondaryMarkers.length >= 120)
  ) {
    splitMarkers = secondaryMarkers;
  }

  const rawBuckets: RawRealChapterInput[] = [];

  if (splitMarkers.length >= 2) {
    const firstMarker = splitMarkers[0]!;
    const preamble =
      firstMarker.lineIdx > 0
        ? lines.slice(0, firstMarker.lineIdx).join('\n').trim()
        : '';

    if (preamble.length > 80) {
      rawBuckets.push({
        chapterTitle: `${baseTitle} · 导语`,
        content: preamble,
      });
    }

    for (let m = 0; m < splitMarkers.length; m += 1) {
      const start =
        m === 0 && preamble.length > 0 && preamble.length <= 80
          ? 0
          : splitMarkers[m]!.lineIdx;
      const end =
        m + 1 < splitMarkers.length
          ? splitMarkers[m + 1]!.lineIdx
          : lines.length;
      const block = lines.slice(start, end).join('\n').trim();
      if (block.length > 0) {
        rawBuckets.push({
          chapterTitle: splitMarkers[m]!.heading,
          content: block,
        });
      }
    }
  } else {
    const singleTitle =
      explicitChapterMarkers[0]?.heading ??
      cnSectionMarkers[0]?.heading ??
      h1Markers[0]?.heading ??
      h2Markers[0]?.heading ??
      baseTitle;
    rawBuckets.push({
      chapterTitle: singleTitle,
      content: normalized,
    });
  }

  return splitRawChaptersIntoCards(rawBuckets, safeMax);
}

// ---------------------------------------------------------------------------
// 7. 统一文档解析入口
// ---------------------------------------------------------------------------

export async function parseDocument(
  input: ParseDocumentInput
): Promise<ParsedDocumentResult> {
  const format = detectDocumentFormat(input.fileName, input.mimeType);
  const title = stripFileExtension(input.fileName);
  const maxCharsPerSection = input.maxCharsPerSection ?? 1800;

  if (format === 'txt' || format === 'md') {
    let rawText = '';
    if (typeof input.text === 'string') {
      rawText = input.text;
    } else if (input.bytes) {
      rawText = decodeTextBytes(toUint8Array(input.bytes));
    } else {
      throw new Error('请提供文档文本内容或二进制字节数据。');
    }

    const normalized = normalizeNewlines(rawText).trim();
    const bookTitle = format === 'md' ? firstDocumentTitle(normalized) : undefined;
    const warnings =
      normalized.length === 0
        ? ['文件内容为空，请检查所选文档是否包含正文。']
        : [];
    const structured =
      normalized.length > 0
        ? splitDocumentTextIntoChapters(bookTitle || title, normalized, maxCharsPerSection)
        : { chapters: [], totalRealChapters: 0 };
    return {
      format,
      title: bookTitle || title,
      bookTitle,
      text: normalized,
      charCount: normalized.length,
      warnings,
      warning: warnings[0],
      isEmpty: normalized.length === 0,
      chapters: structured.chapters,
      totalRealChapters: structured.totalRealChapters,
    };
  }

  if (!input.bytes) {
    throw new Error(`解析 .${format} 文件需要提供二进制字节数据（bytes）。`);
  }

  const bytes = toUint8Array(input.bytes);
  if (format === 'cbz') {
    const parsedComic = await parseCbzArchiveBytes(bytes, input.fileName, {
      parseZipEntries,
      extractZipEntryBytes,
    });
    return {
      format: 'cbz',
      title: parsedComic.bookTitle || title,
      bookTitle: parsedComic.bookTitle,
      bookAuthor: parsedComic.bookAuthor,
      coverImageUri: parsedComic.coverImageUri,
      text: parsedComic.text,
      charCount: parsedComic.text.length,
      warnings: parsedComic.warnings,
      warning: parsedComic.warnings[0],
      isEmpty: parsedComic.chapters.length === 0,
      chapters: parsedComic.chapters,
      totalRealChapters: parsedComic.totalRealChapters,
      comicAssets: parsedComic.comicAssets,
      comicAssetNamespaceId: parsedComic.assetNamespaceId,
      comicLayoutHint: parsedComic.layoutHint,
    };
  }

  if (format === 'comic') {
    const parsedComic = parseComicVolumeJsonBytes(bytes, input.fileName);
    return {
      format: 'comic',
      title: parsedComic.bookTitle || title,
      bookTitle: parsedComic.bookTitle,
      bookAuthor: parsedComic.bookAuthor,
      coverImageUri: parsedComic.coverImageUri,
      text: parsedComic.text,
      charCount: parsedComic.text.length,
      warnings: parsedComic.warnings,
      warning: parsedComic.warnings[0],
      isEmpty: parsedComic.chapters.length === 0,
      chapters: parsedComic.chapters,
      totalRealChapters: parsedComic.totalRealChapters,
      comicLayoutHint: parsedComic.layoutHint,
    };
  }

  if (format === 'epub') {
    const parsed = await parseEpubBytes(bytes, input.fileName);
    const normalized = normalizeNewlines(parsed.text).trim();
    // 若 EPUB 正文为空且非 DRM 加密（常见于纯图片漫画/绘本 EPUB），自动尝试以漫画图包解析避免误报空书
    const isDrmProtected = parsed.warnings.some((w) =>
      w.includes('EPUB_DRM_PROTECTED')
    );
    if (normalized.length === 0 && !isDrmProtected) {
      try {
        const imageComic = await parseCbzArchiveBytes(bytes, input.fileName, {
          parseZipEntries,
          extractZipEntryBytes,
        });
        if (imageComic.chapters.length > 0) {
          return {
            format: 'epub',
            title: parsed.bookTitle || imageComic.bookTitle || title,
            bookTitle: parsed.bookTitle || imageComic.bookTitle,
            bookAuthor: parsed.bookAuthor || imageComic.bookAuthor,
            coverImageUri: parsed.coverImageUri ?? imageComic.coverImageUri,
            text: imageComic.text,
            charCount: imageComic.text.length,
            warnings: [...parsed.warnings, ...imageComic.warnings],
            warning: parsed.warnings[0] ?? imageComic.warnings[0],
            isEmpty: false,
            chapters: imageComic.chapters,
            totalRealChapters: imageComic.totalRealChapters,
            comicAssets: imageComic.comicAssets,
            comicAssetNamespaceId: imageComic.assetNamespaceId,
            comicLayoutHint: imageComic.layoutHint,
          };
        }
      } catch {
        // 非图片型 EPUB，继续返回原始结果
      }
    }
    const resolvedTitle = parsed.bookTitle || title;
    const structured =
      parsed.rawChapters.length > 0
        ? splitRawChaptersIntoCards(
            parsed.rawChapters.map((ch) => ({
              chapterIndex: ch.chapterIndex,
              chapterTitle: ch.chapterTitle,
              content: ch.text,
            })),
            maxCharsPerSection
          )
        : { chapters: [], totalRealChapters: 0 };
    return {
      format,
      title: resolvedTitle,
      bookTitle: parsed.bookTitle,
      bookAuthor: parsed.bookAuthor,
      coverImageUri: parsed.coverImageUri ?? null,
      text: normalized,
      charCount: normalized.length,
      warnings: parsed.warnings,
      warning: parsed.warnings[0],
      isEmpty: normalized.length === 0,
      chapters: structured.chapters,
      totalRealChapters: structured.totalRealChapters,
      requiresLocalReview: parsed.requiresLocalReview,
    };
  }

  if (format === 'docx') {
    const parsed = await parseDocxBytes(bytes);
    const bookTitle = parsed.bookTitle;
    const normalized = normalizeNewlines(parsed.text).trim();
    const structured =
      normalized.length > 0
        ? splitDocumentTextIntoChapters(bookTitle || title, normalized, maxCharsPerSection)
        : { chapters: [], totalRealChapters: 0 };
    return {
      format,
      title: bookTitle || title,
      bookTitle,
      text: normalized,
      charCount: normalized.length,
      warnings: parsed.warnings,
      warning: parsed.warnings[0],
      isEmpty: normalized.length === 0,
      chapters: structured.chapters,
      totalRealChapters: structured.totalRealChapters,
    };
  }

  const parsed = await parsePdfBytes(bytes);
  const normalized = normalizeNewlines(parsed.text).trim();
  const structured =
    normalized.length > 0
      ? splitDocumentTextIntoChapters(title, normalized, maxCharsPerSection)
      : { chapters: [], totalRealChapters: 0 };
  return {
    format,
    title,
    text: normalized,
    charCount: normalized.length,
    warnings: parsed.warnings,
    warning: parsed.warnings[0],
    isEmpty: normalized.length === 0,
    chapters: structured.chapters,
    totalRealChapters: structured.totalRealChapters,
    isTruncated: parsed.isTruncated,
    truncatedPages: parsed.truncatedPages,
    usedFallbackStreamScan: parsed.usedFallbackStreamScan,
    requiresLocalReview: parsed.requiresLocalReview,
  };
}
