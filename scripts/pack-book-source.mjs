#!/usr/bin/env node
/**
 * 晴语（LumiTalk）私有书库离线打包、真实书封索引与 EPUB 全量质检脚本
 *
 * 零新增第三方依赖（纯 Node.js ESM，推荐 Node v24+）：
 * 1. 递归扫描本地书库目录（8 大分类文件夹，只读输入，绝不修改原始书目）；
 * 2. 逐本调用项目真实 `src/infrastructure/documents/documentParser.ts` 执行解析质检；
 * 3. 计算真实 SHA-256 与文件字节数，默认以独立 `copy` 副本输出纯 ASCII 路径 `books/001.epub` ~ `books/NNN.epub`（杜绝 hardlink 误改导致 SHA-256 失配）；
 * 4. 扫描外部真实封面目录（默认 `./晴语书库配套资料/书籍封面`，缺失时可回退提取 EPUB 内嵌封面），输出 `covers/001.jpg` 与独立 `covers.json`；
 * 5. 生成严格符合「晴语书源协议 v1（含 v5.0 封面扩展）」的 `catalog.json`、`covers.json` 与中文质检报告 `quality-report.md`。
 *
 * 用法示例：
 *   node scripts/pack-book-source.mjs \
 *     --input "./晴语书库" \
 *     --covers-dir "./晴语书库配套资料/书籍封面" \
 *     --output "./book-source-dist" \
 *     --link-mode copy \
 *     --source-name "我的在线书架"
 */

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { inflateRawSync } from 'node:zlib';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

const BOOK_SOURCE_MAX_BOOK_BYTES = 30 * 1024 * 1024; // 30 MB（客户端默认下载上限）
const DEFAULT_THUMB_WIDTH = 360;
const DEFAULT_THUMB_QUALITY = 80;

const CATEGORY_MAP = new Map([
  ['01 口才表达', { id: '01-expression', label: '口才表达', dimension: 'expression', coverColor: '#2B6CB0' }],
  ['02 高情商沟通', { id: '02-empathy', label: '高情商沟通', dimension: 'empathy', coverColor: '#2F855A' }],
  ['03 心理学', { id: '03-psychology', label: '心理学', dimension: 'cognition', coverColor: '#5A67D8' }],
  ['04 认知思维', { id: '04-cognition', label: '认知思维', dimension: 'cognition', coverColor: '#6B46C1' }],
  ['05 社交魅力', { id: '05-charm', label: '社交魅力', dimension: 'charm', coverColor: '#C05621' }],
  ['06 亲密关系', { id: '06-care', label: '亲密关系', dimension: 'care', coverColor: '#B83280' }],
  ['07 个人成长', { id: '07-growth', label: '个人成长', dimension: 'sunshine', coverColor: '#B7791F' }],
  ['08 投资理财', { id: '08-investing', label: '投资理财', dimension: 'cognition', coverColor: '#1E6055' }],
]);

const ORDERED_CATEGORY_KEYS = [...CATEGORY_MAP.keys()];

function printHelp() {
  console.log(`晴语（LumiTalk）私有书库离线打包、真实书封与 EPUB 质检工具

用法:
  node scripts/pack-book-source.mjs [选项]

选项:
  --input <dir>          原始书库目录（只读，默认: ./晴语书库）
  --covers-dir <dir>     真实书籍封面目录（默认自动探测: ./晴语书库配套资料/书籍封面）
  --output <dir>         打包输出目录（默认: ./book-source-dist）
  --link-mode <mode>     书目输出模式: copy | hardlink | catalog-only（默认: copy）
  --source-name <name>   catalog.json 中的 sourceName（默认: 我的在线书架）
  --thumb-width <px>     封面缩略图最大宽度（像素，默认: 360；传 0 禁用缩放直接复制原图）
  --thumb-quality <1-100> 封面缩略图 JPEG 质量（默认: 80）
  --help, -h             显示帮助信息
`);
}

export function parseArgs(argv, cwd = process.cwd()) {
  const opts = {
    input: path.resolve(cwd, '晴语书库'),
    coversDir: null,
    coversDirExplicit: false,
    output: path.resolve(cwd, 'book-source-dist'),
    linkMode: 'copy',
    sourceName: '我的在线书架',
    thumbWidth: DEFAULT_THUMB_WIDTH,
    thumbQuality: DEFAULT_THUMB_QUALITY,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      printHelp();
      process.exit(0);
    } else if (arg === '--input' && argv[i + 1]) {
      opts.input = path.resolve(cwd, argv[++i]);
    } else if (arg.startsWith('--input=')) {
      opts.input = path.resolve(cwd, arg.slice('--input='.length));
    } else if (arg === '--covers-dir' && argv[i + 1]) {
      opts.coversDir = path.resolve(cwd, argv[++i]);
      opts.coversDirExplicit = true;
    } else if (arg.startsWith('--covers-dir=')) {
      opts.coversDir = path.resolve(cwd, arg.slice('--covers-dir='.length));
      opts.coversDirExplicit = true;
    } else if (arg === '--output' && argv[i + 1]) {
      opts.output = path.resolve(cwd, argv[++i]);
    } else if (arg.startsWith('--output=')) {
      opts.output = path.resolve(cwd, arg.slice('--output='.length));
    } else if (arg === '--link-mode' && argv[i + 1]) {
      opts.linkMode = argv[++i].trim().toLowerCase();
    } else if (arg.startsWith('--link-mode=')) {
      opts.linkMode = arg.slice('--link-mode='.length).trim().toLowerCase();
    } else if (arg === '--source-name' && argv[i + 1]) {
      opts.sourceName = argv[++i].trim();
    } else if (arg.startsWith('--source-name=')) {
      opts.sourceName = arg.slice('--source-name='.length).trim();
    } else if (arg === '--thumb-width' && argv[i + 1] !== undefined) {
      opts.thumbWidth = Number.parseInt(argv[++i], 10);
    } else if (arg.startsWith('--thumb-width=')) {
      opts.thumbWidth = Number.parseInt(arg.slice('--thumb-width='.length), 10);
    } else if (arg === '--thumb-quality' && argv[i + 1] !== undefined) {
      opts.thumbQuality = Number.parseInt(argv[++i], 10);
    } else if (arg.startsWith('--thumb-quality=')) {
      opts.thumbQuality = Number.parseInt(arg.slice('--thumb-quality='.length), 10);
    } else {
      throw new Error(`未知参数: ${arg}（使用 --help 查看用法）`);
    }
  }

  if (!opts.coversDirExplicit) {
    const cwdDefault = path.resolve(cwd, '晴语书库配套资料', '书籍封面');
    const siblingDefault = path.resolve(
      path.dirname(opts.input),
      '晴语书库配套资料',
      '书籍封面'
    );
    if (fs.existsSync(cwdDefault) && fs.statSync(cwdDefault).isDirectory()) {
      opts.coversDir = cwdDefault;
    } else if (
      fs.existsSync(siblingDefault) &&
      fs.statSync(siblingDefault).isDirectory()
    ) {
      opts.coversDir = siblingDefault;
    } else {
      opts.coversDir = cwdDefault;
    }
  }

  if (!['hardlink', 'copy', 'catalog-only'].includes(opts.linkMode)) {
    throw new Error(`--link-mode 仅支持 copy | hardlink | catalog-only，当前值: ${opts.linkMode}`);
  }
  if (!Number.isInteger(opts.thumbWidth) || opts.thumbWidth < 0 || opts.thumbWidth > 4096) {
    throw new Error(`--thumb-width 必须为 0..4096 的整数，当前值: ${opts.thumbWidth}`);
  }
  if (!Number.isInteger(opts.thumbQuality) || opts.thumbQuality < 1 || opts.thumbQuality > 100) {
    throw new Error(`--thumb-quality 必须为 1..100 的整数，当前值: ${opts.thumbQuality}`);
  }
  if (!opts.sourceName) {
    opts.sourceName = '我的在线书架';
  }
  return opts;
}

/**
 * 零依赖加载项目真实的 TypeScript 文档解析器 `src/infrastructure/documents/documentParser.ts`。
 * 优先尝试 Node 原生直接 import；遇到 parameter property 等需转换语法时，使用 Node 24 内建
 * `module.stripTypeScriptTypes(..., { mode: 'transform' })` 动态加载，无需任何额外依赖或 CLI 参数。
 */
async function loadDocumentParser() {
  const parserPath = path.resolve(REPO_ROOT, 'src/infrastructure/documents/documentParser.ts');
  if (!fs.existsSync(parserPath)) {
    throw new Error(`未找到项目文档解析器: ${parserPath}`);
  }

  try {
    return await import(pathToFileURL(parserPath).href);
  } catch {
    const tsSource = fs.readFileSync(parserPath, 'utf8');
    if (typeof stripTypeScriptTypes === 'function') {
      const jsCode = stripTypeScriptTypes(tsSource, {
        mode: 'transform',
        sourceUrl: parserPath,
      });
      const dataUrl = `data:text/javascript;base64,${Buffer.from(jsCode, 'utf8').toString('base64')}`;
      return await import(dataUrl);
    }
    throw new Error('当前 Node.js 版本不支持加载 TypeScript 模块，请升级至 Node v24+。');
  }
}

/**
 * 解析标准化文件名：
 * - `001 - 开口就是机会 - Olga姐姐（2026）.epub`
 * - 兼容缺年份、半角/全角括号、多段书名连字符等变体
 */
export function parseBookFileName(fileName, fallbackSeq) {
  const baseName = fileName.replace(/\.epub$/i, '').trim();

  // 1. 提取开头编号
  let code = String(fallbackSeq).padStart(3, '0');
  let remainder = baseName;
  const codeMatch = /^(\d{1,5})\s*[-–—]\s*(.+)$/.exec(baseName);
  if (codeMatch) {
    code = codeMatch[1].padStart(3, '0');
    remainder = codeMatch[2].trim();
  }

  // 2. 提取末尾括号年份（兼容全角（2024）与半角(2024)）
  let year = null;
  const yearMatch = /\s*[（(]\s*(\d{4})\s*[）)]\s*$/.exec(remainder);
  if (yearMatch) {
    const parsedYear = Number.parseInt(yearMatch[1], 10);
    if (parsedYear >= 1800 && parsedYear <= 2100) {
      year = parsedYear;
    }
    remainder = remainder.slice(0, yearMatch.index).trim();
  }

  // 3. 拆分书名与作者（取最后一个 ` - `，允许书名本身包含连字符）
  let title = remainder;
  let author = '佚名';
  const lastSepIdx = remainder.lastIndexOf(' - ');
  if (lastSepIdx > 0) {
    title = remainder.slice(0, lastSepIdx).trim();
    const candidateAuthor = remainder.slice(lastSepIdx + 3).trim();
    if (candidateAuthor) {
      author = candidateAuthor;
    }
  } else {
    const fallbackSep = remainder.lastIndexOf('-');
    if (fallbackSep > 0) {
      const candidateTitle = remainder.slice(0, fallbackSep).trim();
      const candidateAuthor = remainder.slice(fallbackSep + 1).trim();
      if (candidateTitle && candidateAuthor) {
        title = candidateTitle;
        author = candidateAuthor;
      }
    }
  }

  return {
    code,
    title: title || baseName,
    author: author || '佚名',
    year,
  };
}

const COVER_IMAGE_EXT_REGEX = /\.(jpe?g|png|webp)$/i;
const MAX_EMBEDDED_COVER_BYTES = 20 * 1024 * 1024;

export function normalizeCoverExt(rawExt) {
  const clean = String(rawExt ?? '')
    .replace(/^\./, '')
    .trim()
    .toLowerCase();
  if (clean === 'jpeg' || clean === 'jpg') return 'jpg';
  if (clean === 'png') return 'png';
  if (clean === 'webp') return 'webp';
  return null;
}

export function detectImageExtFromBytes(buf) {
  if (!buf || buf.length < 12) return null;
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'jpg';
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47
  ) {
    return 'png';
  }
  // WebP: RIFF....WEBP
  if (
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return 'webp';
  }
  return null;
}

/**
 * 从封面文件名提取书籍编号（如 `001 - 开口就是机会.jpg`、`001.png`、`12_cover.webp` -> `"001"` / `"012"`）。
 */
export function extractCoverCodeFromFileName(fileName) {
  if (!COVER_IMAGE_EXT_REGEX.test(fileName)) return null;
  const base = fileName.replace(COVER_IMAGE_EXT_REGEX, '').trim();
  const match = /^(\d{1,5})(?:\s*[-–—_\s].*)?$/.exec(base);
  if (!match) return null;
  return match[1].padStart(3, '0');
}

/**
 * 递归扫描外部封面目录，按书籍编号 code 映射为 `{ fullPath, fileName, ext }`。
 */
export function collectCoverFiles(coversDir) {
  const coverMap = new Map();
  let totalScanned = 0;

  if (!coversDir || !fs.existsSync(coversDir) || !fs.statSync(coversDir).isDirectory()) {
    return { coverMap, totalScanned };
  }

  const walk = (dirPath) => {
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
    for (const entry of entries) {
      const fullPath = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (entry.isFile() && COVER_IMAGE_EXT_REGEX.test(entry.name)) {
        totalScanned += 1;
        const code = extractCoverCodeFromFileName(entry.name);
        const ext = normalizeCoverExt(path.extname(entry.name));
        if (code && ext && !coverMap.has(code)) {
          coverMap.set(code, { fullPath, fileName: entry.name, ext });
        }
      }
    }
  };

  walk(coversDir);
  return { coverMap, totalScanned };
}

function readZipCentralEntries(zipBuf) {
  const entries = new Map();
  if (!zipBuf || zipBuf.length < 22) return entries;

  const minEocdOffset = Math.max(0, zipBuf.length - 65557);
  let eocdOffset = -1;
  for (let i = zipBuf.length - 22; i >= minEocdOffset; i -= 1) {
    if (zipBuf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) return entries;

  const cdSize = zipBuf.readUInt32LE(eocdOffset + 12);
  const cdOffset = zipBuf.readUInt32LE(eocdOffset + 16);
  const cdEnd = Math.min(zipBuf.length, cdOffset + cdSize);

  let pos = cdOffset;
  while (pos + 46 <= cdEnd) {
    if (zipBuf.readUInt32LE(pos) !== 0x02014b50) break;
    const method = zipBuf.readUInt16LE(pos + 10);
    const compSize = zipBuf.readUInt32LE(pos + 20);
    const uncompSize = zipBuf.readUInt32LE(pos + 24);
    const nameLen = zipBuf.readUInt16LE(pos + 28);
    const extraLen = zipBuf.readUInt16LE(pos + 30);
    const commentLen = zipBuf.readUInt16LE(pos + 32);
    const localHeaderOffset = zipBuf.readUInt32LE(pos + 42);
    const name = zipBuf.subarray(pos + 46, pos + 46 + nameLen).toString('utf8');
    entries.set(name, {
      name,
      method,
      compSize,
      uncompSize,
      localHeaderOffset,
    });
    pos += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

function extractZipEntryBuffer(zipBuf, entry) {
  if (!entry || entry.uncompSize > MAX_EMBEDDED_COVER_BYTES) return null;
  const lh = entry.localHeaderOffset;
  if (lh + 30 > zipBuf.length || zipBuf.readUInt32LE(lh) !== 0x04034b50) {
    return null;
  }
  const nameLen = zipBuf.readUInt16LE(lh + 26);
  const extraLen = zipBuf.readUInt16LE(lh + 28);
  const dataStart = lh + 30 + nameLen + extraLen;
  const dataEnd = dataStart + entry.compSize;
  if (dataEnd > zipBuf.length) return null;
  const compSlice = zipBuf.subarray(dataStart, dataEnd);
  if (entry.method === 0) {
    return Buffer.from(compSlice);
  }
  if (entry.method === 8) {
    return inflateRawSync(compSlice);
  }
  return null;
}

/**
 * 零依赖回退：当外部封面目录缺失某书封面时，尝试从 EPUB ZIP 提取内嵌封面图。
 */
export function extractEmbeddedEpubCover(epubBuf) {
  try {
    const entries = readZipCentralEntries(epubBuf);
    if (entries.size === 0) return null;

    const findEntryCaseInsensitive = (targetPath) => {
      const normalized = targetPath.replace(/^\/+/, '');
      if (entries.has(normalized)) return entries.get(normalized);
      const lower = normalized.toLowerCase();
      for (const [k, v] of entries.entries()) {
        if (k.toLowerCase() === lower) return v;
      }
      return null;
    };

    let candidateEntry = null;
    const containerEntry = findEntryCaseInsensitive('META-INF/container.xml');
    if (containerEntry) {
      const containerXml = extractZipEntryBuffer(epubBuf, containerEntry)?.toString('utf8') ?? '';
      const rootfileMatch = /full-path\s*=\s*["']([^"']+)["']/i.exec(containerXml);
      if (rootfileMatch) {
        const opfPath = rootfileMatch[1];
        const opfEntry = findEntryCaseInsensitive(opfPath);
        if (opfEntry) {
          const opfXml = extractZipEntryBuffer(epubBuf, opfEntry)?.toString('utf8') ?? '';
          const opfDir = path.posix.dirname(opfPath);
          const resolveOpfHref = (href) => {
            const decoded = decodeURIComponent(href.split('#')[0]);
            return opfDir === '.' ? decoded : path.posix.normalize(path.posix.join(opfDir, decoded));
          };

          // 1) EPUB 3: properties="...cover-image..."
          const itemTagRegex = /<item\b[^>]*>/gi;
          let tagMatch;
          let coverId = null;
          const metaRegex = /<meta\b[^>]*>/gi;
          let metaMatch;
          while ((metaMatch = metaRegex.exec(opfXml)) !== null) {
            const tag = metaMatch[0];
            if (/\bname\s*=\s*["']cover["']/i.test(tag)) {
              const contentM = /\bcontent\s*=\s*["']([^"']+)["']/i.exec(tag);
              if (contentM) {
                coverId = contentM[1];
                break;
              }
            }
          }

          let epub2CoverHref = null;
          const manifestById = new Map();
          while ((tagMatch = itemTagRegex.exec(opfXml)) !== null) {
            const tag = tagMatch[0];
            const hrefM = /\bhref\s*=\s*["']([^"']+)["']/i.exec(tag);
            const idM = /\bid\s*=\s*["']([^"']+)["']/i.exec(tag);
            if (idM && hrefM) {
              manifestById.set(idM[1], {
                href: hrefM[1],
                mediaType: /\bmedia-type\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1] ?? '',
              });
            }
            if (!hrefM) continue;
            if (/\bproperties\s*=\s*["'][^"']*\bcover-image\b[^"']*["']/i.test(tag)) {
              candidateEntry = findEntryCaseInsensitive(resolveOpfHref(hrefM[1]));
              if (candidateEntry) break;
            }
            if (coverId && !epub2CoverHref) {
              if (idM && idM[1] === coverId) {
                epub2CoverHref = hrefM[1];
              }
            }
          }

          if (!candidateEntry && epub2CoverHref) {
            candidateEntry = findEntryCaseInsensitive(resolveOpfHref(epub2CoverHref));
          }

          // 3) Fallback: 扫描 spine 前 2 页纯图/极少文字的封面页（兼容 Calibre / 多看等省略 meta[name="cover"] 的 EPUB）
          if (!candidateEntry) {
            const spineMatch = /<(?:[a-zA-Z0-9_-]+:)?spine\b[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?spine>/i.exec(opfXml);
            if (spineMatch) {
              const itemrefRegex = /<(?:[a-zA-Z0-9_-]+:)?itemref\b[^>]*\bidref\s*=\s*["']([^"']+)["'][^>]*>/gi;
              const firstRefs = [];
              let refM;
              while ((refM = itemrefRegex.exec(spineMatch[1])) !== null && firstRefs.length < 2) {
                firstRefs.push(refM[1]);
              }
              for (const idref of firstRefs) {
                const refItem = manifestById.get(idref);
                if (!refItem) continue;
                const lowerHref = refItem.href.split('#')[0].toLowerCase();
                const isHtml =
                  /html/i.test(refItem.mediaType) ||
                  /\.(?:xhtml|html|htm)$/i.test(lowerHref);
                if (!isHtml) continue;
                const htmlPath = resolveOpfHref(refItem.href);
                const htmlEntry = findEntryCaseInsensitive(htmlPath);
                if (!htmlEntry || htmlEntry.uncompSize > 512 * 1024) continue;
                const htmlBuf = extractZipEntryBuffer(epubBuf, htmlEntry);
                if (!htmlBuf) continue;
                const html = htmlBuf.toString('utf8');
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
                const rawSrc = imgMatch[1].trim();
                if (!rawSrc || /^data:/i.test(rawSrc) || /^https?:/i.test(rawSrc)) continue;
                let decodedSrc = rawSrc.split('#')[0].split('?')[0];
                try {
                  decodedSrc = decodeURIComponent(decodedSrc);
                } catch {
                  // keep raw
                }
                const htmlDir = path.posix.dirname(htmlPath);
                const imgPath =
                  htmlDir === '.'
                    ? path.posix.normalize(decodedSrc)
                    : path.posix.normalize(path.posix.join(htmlDir, decodedSrc));
                const imgEntry = findEntryCaseInsensitive(imgPath);
                if (imgEntry) {
                  const testBuf = extractZipEntryBuffer(epubBuf, imgEntry);
                  if (testBuf && testBuf.length > 0 && detectImageExtFromBytes(testBuf)) {
                    candidateEntry = imgEntry;
                    break;
                  }
                }
              }
            }
          }
        }
      }
    }

    if (!candidateEntry) {
      for (const entry of entries.values()) {
        if (/(?:^|\/)[^/]*cover[^/]*\.(?:jpe?g|png|webp)$/i.test(entry.name)) {
          candidateEntry = entry;
          break;
        }
      }
    }

    if (!candidateEntry) return null;
    const rawImg = extractZipEntryBuffer(epubBuf, candidateEntry);
    if (!rawImg || rawImg.length === 0) return null;
    const detectedExt =
      detectImageExtFromBytes(rawImg) ??
      normalizeCoverExt(path.extname(candidateEntry.name));
    if (!detectedExt) return null;

    return { buffer: rawImg, ext: detectedExt };
  } catch {
    return null;
  }
}

function resolveCategoryMeta(folderName) {
  const trimmed = folderName.trim();
  const exact = CATEGORY_MAP.get(trimmed);
  if (exact) return exact;

  // 兼容额外目录名的安全回退
  const normalizedSlug = trimmed
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const prefixNum = /^(\d{1,2})/.exec(trimmed)?.[1] ?? '99';
  return {
    id: `${prefixNum.padStart(2, '0')}-${normalizedSlug || 'custom'}`,
    label: trimmed.replace(/^\d+\s*/, '').trim() || trimmed,
    dimension: 'sunshine',
    coverColor: '#4A5568',
  };
}

function collectEpubFiles(inputDir) {
  if (!fs.existsSync(inputDir) || !fs.statSync(inputDir).isDirectory()) {
    throw new Error(`输入书库目录不存在或不是目录: ${inputDir}`);
  }

  const topEntries = fs.readdirSync(inputDir, { withFileTypes: true });
  const subDirs = topEntries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b, 'zh-CN'));

  const records = [];
  const usedCategories = new Map();

  const walkDir = (dirPath, categoryMeta, folderName) => {
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
    for (const entry of entries) {
      const fullPath = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        walkDir(fullPath, categoryMeta, folderName);
      } else if (entry.isFile() && /\.epub$/i.test(entry.name)) {
        records.push({
          fullPath,
          fileName: entry.name,
          folderName,
          categoryMeta,
        });
      }
    }
  };

  for (const dirName of subDirs) {
    const meta = resolveCategoryMeta(dirName);
    const beforeCount = records.length;
    walkDir(path.join(inputDir, dirName), meta, dirName);
    if (records.length > beforeCount) {
      usedCategories.set(meta.id, meta);
    }
  }

  // 同时兼容根目录下直接放置的 .epub
  const rootEpubs = topEntries
    .filter((entry) => entry.isFile() && /\.epub$/i.test(entry.name))
    .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
  if (rootEpubs.length > 0) {
    const defaultMeta = CATEGORY_MAP.get('07 个人成长');
    usedCategories.set(defaultMeta.id, defaultMeta);
    for (const entry of rootEpubs) {
      records.push({
        fullPath: path.join(inputDir, entry.name),
        fileName: entry.name,
        folderName: '.',
        categoryMeta: defaultMeta,
      });
    }
  }

  // 按标准 8 大分类顺序输出 categories（仅输出实际存在或标准顺序）
  const orderedCategories = [];
  const addedIds = new Set();
  for (const key of ORDERED_CATEGORY_KEYS) {
    const meta = CATEGORY_MAP.get(key);
    if (usedCategories.has(meta.id)) {
      orderedCategories.push({
        id: meta.id,
        label: meta.label,
        dimension: meta.dimension,
      });
      addedIds.add(meta.id);
    }
  }
  for (const [id, meta] of usedCategories.entries()) {
    if (!addedIds.has(id)) {
      orderedCategories.push({
        id: meta.id,
        label: meta.label,
        dimension: meta.dimension,
      });
    }
  }

  return { records, orderedCategories };
}

function safeUnlinkIfExists(targetPath) {
  try {
    const stat = fs.lstatSync(targetPath);
    if (stat.isFile() || stat.isSymbolicLink()) {
      fs.unlinkSync(targetPath);
    }
  } catch (err) {
    if (err && err.code !== 'ENOENT') {
      throw err;
    }
  }
}

function placeBookFile(srcPath, destPath, linkMode) {
  if (linkMode === 'catalog-only') {
    return { modeUsed: 'catalog-only', fallbackCopy: false };
  }

  // 绝不原地覆盖已有 hardlink 目标，先安全解除旧目标再建立新链接/副本
  safeUnlinkIfExists(destPath);

  if (linkMode === 'hardlink') {
    try {
      fs.linkSync(srcPath, destPath);
      return { modeUsed: 'hardlink', fallbackCopy: false };
    } catch (err) {
      if (err && (err.code === 'EXDEV' || err.code === 'EPERM' || err.code === 'ENOTSUP')) {
        fs.copyFileSync(srcPath, destPath);
        return { modeUsed: 'copy', fallbackCopy: true };
      }
      throw err;
    }
  }

  fs.copyFileSync(srcPath, destPath);
  return { modeUsed: 'copy', fallbackCopy: false };
}

/**
 * Windows 零依赖批量封面缩略图生成器：
 * - 单次调用 PowerShell + System.Drawing，一次性将所有宽度超过 `thumbWidth` 的封面等比缩放为高质 JPEG；
 * - 宽度本身 <= `thumbWidth` 或无法解码（如非标准图片/WebP）的条目返回跳过/失败状态，由调用方优雅回退原图复制；
 * - 非 Windows 平台或 PowerShell 执行异常时直接返回空结果，绝不中断打包。
 */
export function generateCoverThumbnailsBatchWindows(
  pendingCovers,
  coversOutDir,
  { thumbWidth = DEFAULT_THUMB_WIDTH, thumbQuality = DEFAULT_THUMB_QUALITY } = {}
) {
  const statusByCode = new Map();
  if (
    process.platform !== 'win32' ||
    !Array.isArray(pendingCovers) ||
    pendingCovers.length === 0 ||
    !Number.isInteger(thumbWidth) ||
    thumbWidth <= 0
  ) {
    return statusByCode;
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lumitalk-thumbs-'));
  try {
    const jobs = [];
    for (const item of pendingCovers) {
      let srcPath = item.sourcePath;
      if (!srcPath || !fs.existsSync(srcPath)) {
        srcPath = path.join(tmpDir, `${item.code}.${item.rawExt}`);
        fs.writeFileSync(srcPath, item.rawBuf);
      }
      const dstPath = path.join(coversOutDir, `${item.code}.jpg`);
      jobs.push({
        code: item.code,
        src: srcPath,
        dst: dstPath,
      });
    }

    const jobsPath = path.join(tmpDir, 'jobs.json');
    const resultPath = path.join(tmpDir, 'results.json');
    const scriptPath = path.join(tmpDir, 'resize.ps1');

    fs.writeFileSync(
      jobsPath,
      JSON.stringify({ thumbWidth, thumbQuality, jobs }),
      'utf8'
    );

    const psScript = [
      'param(',
      '  [Parameter(Mandatory=$true)][string]$JobsPath,',
      '  [Parameter(Mandatory=$true)][string]$ResultPath',
      ')',
      '$ErrorActionPreference = "Stop"',
      'Add-Type -AssemblyName System.Drawing',
      '$utf8NoBom = New-Object System.Text.UTF8Encoding($false)',
      '$manifest = [System.IO.File]::ReadAllText($JobsPath, [System.Text.Encoding]::UTF8) | ConvertFrom-Json',
      '$thumbWidth = [int]$manifest.thumbWidth',
      '$thumbQuality = [long]$manifest.thumbQuality',
      '$jpegCodec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq "image/jpeg" } | Select-Object -First 1',
      '$encParams = New-Object System.Drawing.Imaging.EncoderParameters(1)',
      '$encParams.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, $thumbQuality)',
      '$results = @{}',
      'foreach ($job in @($manifest.jobs)) {',
      '  $code = [string]$job.code',
      '  $img = $null',
      '  $bmp = $null',
      '  $gfx = $null',
      '  try {',
      '    $img = [System.Drawing.Image]::FromFile([string]$job.src)',
      '    if ($img.Width -le $thumbWidth) {',
      '      $results[$code] = "skipped_small"',
      '    } else {',
      '      $newW = $thumbWidth',
      '      $newH = [Math]::Max(1, [int][Math]::Round($img.Height * ($thumbWidth / [double]$img.Width)))',
      '      $bmp = New-Object System.Drawing.Bitmap($newW, $newH)',
      '      $gfx = [System.Drawing.Graphics]::FromImage($bmp)',
      '      $gfx.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality',
      '      $gfx.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic',
      '      $gfx.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality',
      '      $gfx.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality',
      '      $gfx.Clear([System.Drawing.Color]::White)',
      '      $gfx.DrawImage($img, 0, 0, $newW, $newH)',
      '      $dstPath = [string]$job.dst',
      '      if ([System.IO.File]::Exists($dstPath)) { [System.IO.File]::Delete($dstPath) }',
      '      $bmp.Save($dstPath, $jpegCodec, $encParams)',
      '      $results[$code] = "resized"',
      '    }',
      '  } catch {',
      '    $results[$code] = "error"',
      '  } finally {',
      '    if ($null -ne $gfx) { $gfx.Dispose() }',
      '    if ($null -ne $bmp) { $bmp.Dispose() }',
      '    if ($null -ne $img) { $img.Dispose() }',
      '  }',
      '}',
      '$encParams.Dispose()',
      '$jsonOut = $results | ConvertTo-Json -Compress',
      'if (-not $jsonOut) { $jsonOut = "{}" }',
      '[System.IO.File]::WriteAllText($ResultPath, $jsonOut, $utf8NoBom)',
    ].join('\r\n');

    fs.writeFileSync(scriptPath, psScript, 'utf8');

    execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        scriptPath,
        '-JobsPath',
        jobsPath,
        '-ResultPath',
        resultPath,
      ],
      {
        stdio: 'pipe',
        windowsHide: true,
        timeout: 180_000,
      }
    );

    if (fs.existsSync(resultPath)) {
      const parsed = JSON.parse(fs.readFileSync(resultPath, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        for (const [code, status] of Object.entries(parsed)) {
          if (typeof status === 'string') {
            statusByCode.set(code, status);
          }
        }
      }
    }
  } catch {
    // 任意 PowerShell 异常优雅降级为复制原图，绝不阻断打包流程
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup error
    }
  }

  return statusByCode;
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function escapeMdCell(text) {
  return String(text ?? '')
    .replace(/\|/g, '\\|')
    .replace(/\r?\n/g, ' ')
    .trim();
}

function buildQualityReportMarkdown({
  sourceName,
  inputDir,
  coversDir,
  outputDir,
  linkMode,
  updatedAt,
  elapsedMs,
  categories,
  qaRows,
  catalogBytes,
  coversIndexBytes,
  coverStats,
  fallbackCopyCount,
}) {
  const total = qaRows.length;
  const counts = { ok: 0, warning: 0, drm: 0, failed: 0 };
  let totalBytes = 0;
  let totalChars = 0;
  let totalChapters = 0;
  let over30MbCount = 0;

  for (const row of qaRows) {
    counts[row.parseStatus] += 1;
    totalBytes += row.sizeBytes;
    totalChars += row.extractedChars;
    totalChapters += row.chapterCount;
    if (row.sizeBytes > BOOK_SOURCE_MAX_BOOK_BYTES) {
      over30MbCount += 1;
    }
  }

  const usableCount = counts.ok + counts.warning;
  const okRate = total > 0 ? ((counts.ok / total) * 100).toFixed(2) : '0.00';
  const usableRate = total > 0 ? ((usableCount / total) * 100).toFixed(2) : '0.00';
  const coverCoverageRate =
    total > 0 ? ((coverStats.matchedTotal / total) * 100).toFixed(2) : '0.00';

  const lines = [
    `# 晴语（LumiTalk）私有书库 EPUB 与真实书封全量质检报告`,
    '',
    `- **书源名称**：${sourceName}`,
    `- **生成时间（UTC）**：${updatedAt}`,
    `- **输入目录（只读）**：\`${inputDir}\``,
    `- **真实书封目录**：\`${coversDir ?? '未提供'}\``,
    `- **输出目录**：\`${outputDir}\``,
    `- **输出模式**：\`${linkMode}\`${fallbackCopyCount > 0 ? `（跨盘回退 copy：${fallbackCopyCount} 本）` : ''}`,
    `- **总耗时**：${(elapsedMs / 1000).toFixed(2)} s`,
    `- **catalog.json 体积**：${formatBytes(catalogBytes)}（${catalogBytes} bytes）`,
    `- **covers.json 体积**：${formatBytes(coversIndexBytes)}（${coversIndexBytes} bytes）`,
    '',
    '## 一、总体质检统计',
    '',
    '| 指标 | 数值 |',
    '| --- | ---: |',
    `| 扫描 EPUB 总数 | ${total} 本 |`,
    `| 完全通过（\`ok\`） | ${counts.ok} 本（${okRate}%） |`,
    `| 可读但含告警（\`warning\`） | ${counts.warning} 本 |`,
    `| 可导入可用总计（\`ok + warning\`） | ${usableCount} 本（${usableRate}%） |`,
    `| DRM 加密保护（\`drm\`） | ${counts.drm} 本 |`,
    `| 解析失败/空正文（\`failed\`） | ${counts.failed} 本 |`,
    `| 书库文件总大小 | ${formatBytes(totalBytes)}（${totalBytes.toLocaleString('en-US')} bytes） |`,
    `| 超过 30 MB 客户端上限书目 | ${over30MbCount} 本 |`,
    `| 累计提取章节数 | ${totalChapters.toLocaleString('en-US')} 章 |`,
    `| 累计提取正文总字数 | ${totalChars.toLocaleString('en-US')} 字 |`,
    '',
    '## 二、真实书封匹配统计',
    '',
    '| 封面指标 | 数值 |',
    '| --- | ---: |',
    `| 封面覆盖总数 | ${coverStats.matchedTotal} / ${total} 本（${coverCoverageRate}%） |`,
    `| 外部书封目录命中 | ${coverStats.externalMatched} 本（目录扫描共 ${coverStats.externalScanned} 张） |`,
    `| EPUB 内嵌封面回退 | ${coverStats.embeddedMatched} 本 |`,
    `| 轻量缩略图生成（JPEG） | ${coverStats.resizedCount ?? 0} 本 |`,
    `| 缺失封面（前端优雅降级精装文字封面） | ${coverStats.missingCodes.length} 本 |`,
    `| 书封文件总大小 | ${formatBytes(coverStats.totalCoverBytes)}（${coverStats.totalCoverBytes.toLocaleString('en-US')} bytes） |`,
    '',
    '## 三、按 8 大分类汇总',
    '',
    '| 分类 ID | 分类名称 | 晴语维度 | 总数 | ok | warning | drm | failed | 封面覆盖 | 通过率（ok） | 总大小 |',
    '| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
  ];

  for (const cat of categories) {
    const catRows = qaRows.filter((r) => r.categoryId === cat.id);
    const cOk = catRows.filter((r) => r.parseStatus === 'ok').length;
    const cWarn = catRows.filter((r) => r.parseStatus === 'warning').length;
    const cDrm = catRows.filter((r) => r.parseStatus === 'drm').length;
    const cFail = catRows.filter((r) => r.parseStatus === 'failed').length;
    const cCover = catRows.filter((r) => r.hasCover).length;
    const cBytes = catRows.reduce((sum, r) => sum + r.sizeBytes, 0);
    const rate = catRows.length > 0 ? ((cOk / catRows.length) * 100).toFixed(1) : '0.0';
    lines.push(
      `| \`${cat.id}\` | ${cat.label} | \`${cat.dimension}\` | ${catRows.length} | ${cOk} | ${cWarn} | ${cDrm} | ${cFail} | ${cCover}/${catRows.length} | ${rate}% | ${formatBytes(cBytes)} |`
    );
  }

  const issueRows = qaRows.filter((r) => r.parseStatus !== 'ok');
  lines.push('', `## 四、异常与告警书目明细（共 ${issueRows.length} 本）`, '');

  if (issueRows.length === 0) {
    lines.push('全部书目均以 `ok` 状态无告警通过真实 `documentParser.ts` 解析质检！');
  } else {
    lines.push(
      '| 编号 | 状态 | 分类 | 书名 | 大小 | 章节数 | 提取字数 | 告警/错误原因 |',
      '| --- | --- | --- | --- | ---: | ---: | ---: | --- |'
    );
    for (const row of issueRows) {
      const reason = row.error
        ? `ERROR: ${row.error}`
        : row.warnings.join('；') || '未知原因';
      lines.push(
        `| \`${row.code}\` | \`${row.parseStatus}\` | ${escapeMdCell(row.categoryLabel)} | ${escapeMdCell(row.title)} | ${formatBytes(row.sizeBytes)} | ${row.chapterCount} | ${row.extractedChars} | ${escapeMdCell(reason)} |`
      );
    }
  }

  if (coverStats.missingCodes.length > 0) {
    lines.push(
      '',
      `## 五、缺失真实封面书目清单（共 ${coverStats.missingCodes.length} 本）`,
      '',
      coverStats.missingCodes.map((c) => `\`${c}\``).join('、')
    );
  }

  const largeRows = qaRows.filter((r) => r.sizeBytes > BOOK_SOURCE_MAX_BOOK_BYTES);
  if (largeRows.length > 0) {
    lines.push('', `## 六、超过 30 MB 客户端单本上限提示（共 ${largeRows.length} 本）`, '');
    lines.push('| 编号 | 分类 | 书名 | 大小 | 路径 |', '| --- | --- | --- | ---: | --- |');
    for (const row of largeRows) {
      lines.push(
        `| \`${row.code}\` | ${escapeMdCell(row.categoryLabel)} | ${escapeMdCell(row.title)} | ${formatBytes(row.sizeBytes)} | \`books/${row.path}\` |`
      );
    }
  }

  lines.push('');
  return lines.join('\n');
}

export async function packBookSource(opts) {
  const startedAt = Date.now();

  if (
    opts.coversDirExplicit &&
    opts.coversDir &&
    (!fs.existsSync(opts.coversDir) || !fs.statSync(opts.coversDir).isDirectory())
  ) {
    throw new Error(`指定的真实封面目录不存在或不是目录: ${opts.coversDir}`);
  }

  console.log(`[pack-book-source] 加载项目文档解析器...`);
  const parser = await loadDocumentParser();
  const { parseDocument, EPUB_DRM_WARNING } = parser;
  if (typeof parseDocument !== 'function') {
    throw new Error('未能从 documentParser.ts 加载 parseDocument 函数');
  }

  console.log(`[pack-book-source] 扫描本地书库: ${opts.input}`);
  const { records, orderedCategories } = collectEpubFiles(opts.input);
  if (records.length === 0) {
    throw new Error(`未在 ${opts.input} 下找到任何 .epub 文件`);
  }

  const { coverMap, totalScanned: externalScanned } = collectCoverFiles(opts.coversDir);
  if (externalScanned > 0) {
    console.log(
      `[pack-book-source] 扫描真实书封目录: ${opts.coversDir}（发现 ${externalScanned} 张，可映射 ${coverMap.size} 个编号）`
    );
  } else {
    console.log(
      `[pack-book-source] 未发现外部书封目录文件（${opts.coversDir ?? '未配置'}），将按需尝试从 EPUB 内嵌封面回退`
    );
  }

  fs.mkdirSync(opts.output, { recursive: true });
  const booksOutDir = path.join(opts.output, 'books');
  const coversOutDir = path.join(opts.output, 'covers');
  if (opts.linkMode !== 'catalog-only') {
    fs.mkdirSync(booksOutDir, { recursive: true });
    fs.mkdirSync(coversOutDir, { recursive: true });
  }

  // 解析文件名并按 code 排序确保稳定输出顺序
  const prepared = records.map((rec, idx) => {
    const parsedName = parseBookFileName(rec.fileName, idx + 1);
    return {
      ...rec,
      ...parsedName,
    };
  });
  prepared.sort((a, b) => a.code.localeCompare(b.code, 'en', { numeric: true }));

  // 处理极罕见的重复编号
  const seenCodes = new Set();
  for (const item of prepared) {
    let candidate = item.code;
    let suffix = 2;
    while (seenCodes.has(candidate)) {
      candidate = `${item.code}-${suffix++}`;
    }
    seenCodes.add(candidate);
    item.baseCode = item.code;
    item.code = candidate;
  }

  console.log(
    `[pack-book-source] 共发现 ${prepared.length} 本 EPUB（${orderedCategories.length} 个分类），开始真实解析质检与打包（mode=${opts.linkMode}）...`
  );

  const catalogBooks = [];
  const coversEntries = {};
  const qaRows = [];
  const pendingCovers = [];
  let fallbackCopyCount = 0;
  const coverStats = {
    externalScanned,
    externalMatched: 0,
    embeddedMatched: 0,
    resizedCount: 0,
    matchedTotal: 0,
    totalCoverBytes: 0,
    missingCodes: [],
  };

  for (let i = 0; i < prepared.length; i += 1) {
    const item = prepared[i];
    const asciiFileName = `${item.code}.epub`;
    const destPath = path.join(booksOutDir, asciiFileName);

    const fileBuf = fs.readFileSync(item.fullPath);
    const bytes = new Uint8Array(fileBuf.buffer, fileBuf.byteOffset, fileBuf.byteLength);
    const sizeBytes = fileBuf.byteLength;
    const sha256 = createHash('sha256').update(fileBuf).digest('hex');

    const placement = placeBookFile(item.fullPath, destPath, opts.linkMode);
    if (placement.fallbackCopy) {
      fallbackCopyCount += 1;
    }

    // 真实书封匹配：优先外部封面目录，缺失时尝试 EPUB 内嵌封面回退（先登记待批量缩略图处理）
    let coverBuf = null;
    let coverExt = null;
    let coverOrigin = null;
    let coverSourcePath = null;
    const externalCover = coverMap.get(item.code) ?? coverMap.get(item.baseCode);
    if (externalCover) {
      coverBuf = fs.readFileSync(externalCover.fullPath);
      coverExt = detectImageExtFromBytes(coverBuf) ?? externalCover.ext;
      coverOrigin = 'external';
      coverSourcePath = externalCover.fullPath;
    } else {
      const embedded = extractEmbeddedEpubCover(fileBuf);
      if (embedded) {
        coverBuf = embedded.buffer;
        coverExt = embedded.ext;
        coverOrigin = 'embedded';
      }
    }

    const hasMatchedCover = Boolean(coverBuf && coverBuf.byteLength > 0 && coverExt);
    if (hasMatchedCover) {
      pendingCovers.push({
        bookIndex: catalogBooks.length,
        code: item.code,
        origin: coverOrigin,
        sourcePath: coverSourcePath,
        rawBuf: coverBuf,
        rawExt: coverExt,
      });
      coverStats.matchedTotal += 1;
      if (coverOrigin === 'external') {
        coverStats.externalMatched += 1;
      } else {
        coverStats.embeddedMatched += 1;
      }
    } else {
      coverStats.missingCodes.push(item.code);
    }

    let chapterCount = 0;
    let extractedChars = 0;
    let warnings = [];
    let parseStatus = 'ok';
    let errorMessage = '';
    let resolvedAuthor = item.author;

    try {
      const parsed = await parseDocument({
        fileName: item.fileName,
        mimeType: 'application/epub+zip',
        bytes,
      });

      chapterCount = parsed.totalRealChapters ?? parsed.chapters?.length ?? 0;
      extractedChars = parsed.charCount ?? 0;
      warnings = Array.isArray(parsed.warnings) ? parsed.warnings : [];

      if (resolvedAuthor === '佚名' && parsed.bookAuthor) {
        resolvedAuthor = parsed.bookAuthor;
      }

      const hasDrmWarning = warnings.some(
        (w) =>
          (typeof EPUB_DRM_WARNING === 'string' && w === EPUB_DRM_WARNING) ||
          w.includes('EPUB_DRM_WARNING') ||
          w.includes('DRM')
      );

      if (hasDrmWarning) {
        parseStatus = 'drm';
      } else if (parsed.isEmpty || extractedChars === 0 || chapterCount === 0) {
        parseStatus = 'failed';
      } else if (warnings.length > 0 || parsed.requiresLocalReview) {
        parseStatus = 'warning';
      } else {
        parseStatus = 'ok';
      }
    } catch (err) {
      parseStatus = 'failed';
      errorMessage = err instanceof Error ? err.message : String(err);
      warnings = [errorMessage];
    }

    const bookEntry = {
      id: `book-${item.code}`,
      code: item.code,
      title: item.title,
      author: resolvedAuthor,
      year: item.year,
      categoryId: item.categoryMeta.id,
      dimension: item.categoryMeta.dimension,
      format: 'epub',
      path: asciiFileName,
      sizeBytes,
      chapterCount,
      sha256,
      parseStatus,
      coverColor: item.categoryMeta.coverColor,
    };

    catalogBooks.push(bookEntry);
    qaRows.push({
      code: item.code,
      title: item.title,
      categoryId: item.categoryMeta.id,
      categoryLabel: item.categoryMeta.label,
      path: asciiFileName,
      sizeBytes,
      chapterCount,
      extractedChars,
      parseStatus,
      hasCover: hasMatchedCover,
      warnings,
      error: errorMessage,
      originalPath: item.fullPath,
    });

    if ((i + 1) % 50 === 0 || i + 1 === prepared.length) {
      const okSoFar = qaRows.filter((r) => r.parseStatus === 'ok').length;
      const warnSoFar = qaRows.filter((r) => r.parseStatus === 'warning').length;
      const drmSoFar = qaRows.filter((r) => r.parseStatus === 'drm').length;
      const failSoFar = qaRows.filter((r) => r.parseStatus === 'failed').length;
      console.log(
        `[pack-book-source] 进度 ${i + 1}/${prepared.length} | ok=${okSoFar} warning=${warnSoFar} drm=${drmSoFar} failed=${failSoFar} | covers=${coverStats.matchedTotal}`
      );
    }
  }

  // 批量生成轻量封面缩略图（Windows 下单次 PowerShell System.Drawing；非 Windows 或 --thumb-width=0 或原图已 <= 宽度则优雅复制原图）
  const thumbWidth = opts.thumbWidth ?? DEFAULT_THUMB_WIDTH;
  const thumbQuality = opts.thumbQuality ?? DEFAULT_THUMB_QUALITY;
  let thumbStatusByCode = new Map();
  if (
    opts.linkMode !== 'catalog-only' &&
    pendingCovers.length > 0 &&
    thumbWidth > 0 &&
    process.platform === 'win32'
  ) {
    console.log(
      `[pack-book-source] 批量生成轻量封面缩略图（${pendingCovers.length} 张，最大宽 ${thumbWidth}px，JPEG 质量 ${thumbQuality}）...`
    );
    thumbStatusByCode = generateCoverThumbnailsBatchWindows(
      pendingCovers,
      coversOutDir,
      { thumbWidth, thumbQuality }
    );
  }

  for (const pending of pendingCovers) {
    const thumbStatus = thumbStatusByCode.get(pending.code);
    const thumbDestPath = path.join(coversOutDir, `${pending.code}.jpg`);
    let finalBuf;
    let asciiCoverName;

    if (
      opts.linkMode !== 'catalog-only' &&
      thumbStatus === 'resized' &&
      fs.existsSync(thumbDestPath)
    ) {
      finalBuf = fs.readFileSync(thumbDestPath);
      asciiCoverName = `${pending.code}.jpg`;
      coverStats.resizedCount += 1;
    } else {
      finalBuf = pending.rawBuf;
      asciiCoverName = `${pending.code}.${pending.rawExt}`;
      if (opts.linkMode !== 'catalog-only') {
        const destCoverPath = path.join(coversOutDir, asciiCoverName);
        safeUnlinkIfExists(destCoverPath);
        fs.writeFileSync(destCoverPath, finalBuf);
      }
    }

    const coverSha256 = createHash('sha256').update(finalBuf).digest('hex');
    const targetBook = catalogBooks[pending.bookIndex];
    targetBook.coverPath = asciiCoverName;
    targetBook.coverSha256 = coverSha256;

    coversEntries[pending.code] = {
      path: asciiCoverName,
      sha256: coverSha256,
      sizeBytes: finalBuf.byteLength,
    };
    coverStats.totalCoverBytes += finalBuf.byteLength;
  }

  const updatedAt = new Date().toISOString();
  const catalog = {
    schemaVersion: 1,
    sourceName: opts.sourceName,
    updatedAt,
    basePath: './books/',
    coversBasePath: './covers/',
    coversIndexPath: './covers.json',
    categories: orderedCategories,
    books: catalogBooks,
  };

  const coversIndex = {
    schemaVersion: 1,
    updatedAt,
    basePath: './covers/',
    covers: coversEntries,
  };

  const catalogJson = `${JSON.stringify(catalog, null, 2)}\n`;
  const catalogPath = path.join(opts.output, 'catalog.json');
  fs.writeFileSync(catalogPath, catalogJson, 'utf8');
  const catalogBytes = Buffer.byteLength(catalogJson, 'utf8');

  const coversIndexJson = `${JSON.stringify(coversIndex, null, 2)}\n`;
  const coversIndexPath = path.join(opts.output, 'covers.json');
  fs.writeFileSync(coversIndexPath, coversIndexJson, 'utf8');
  const coversIndexBytes = Buffer.byteLength(coversIndexJson, 'utf8');

  const elapsedMs = Date.now() - startedAt;
  const reportMd = buildQualityReportMarkdown({
    sourceName: opts.sourceName,
    inputDir: opts.input,
    coversDir: opts.coversDir,
    outputDir: opts.output,
    linkMode: opts.linkMode,
    updatedAt,
    elapsedMs,
    categories: orderedCategories,
    qaRows,
    catalogBytes,
    coversIndexBytes,
    coverStats,
    fallbackCopyCount,
  });
  const reportPath = path.join(opts.output, 'quality-report.md');
  fs.writeFileSync(reportPath, reportMd, 'utf8');

  const okCount = qaRows.filter((r) => r.parseStatus === 'ok').length;
  const warnCount = qaRows.filter((r) => r.parseStatus === 'warning').length;
  const drmCount = qaRows.filter((r) => r.parseStatus === 'drm').length;
  const failCount = qaRows.filter((r) => r.parseStatus === 'failed').length;

  console.log('');
  console.log('[pack-book-source] 完成！汇总如下：');
  console.log(`  总数: ${qaRows.length} | ok: ${okCount} | warning: ${warnCount} | drm: ${drmCount} | failed: ${failCount}`);
  console.log(
    `  封面: ${coverStats.matchedTotal}/${qaRows.length}（外部 ${coverStats.externalMatched}，内嵌回退 ${coverStats.embeddedMatched}，缺失 ${coverStats.missingCodes.length}）`
  );
  console.log(`  catalog.json: ${catalogPath} (${formatBytes(catalogBytes)}, ${catalogBytes} bytes)`);
  console.log(`  covers.json: ${coversIndexPath} (${formatBytes(coversIndexBytes)}, ${coversIndexBytes} bytes)`);
  console.log(`  quality-report.md: ${reportPath}`);
  console.log(`  耗时: ${(elapsedMs / 1000).toFixed(2)} s`);

  return {
    catalog,
    coversIndex,
    coverStats,
    catalogPath,
    coversIndexPath,
    reportPath,
  };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  await packBookSource(opts);
}

const isDirectCli =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === path.resolve(__filename);

if (isDirectCli) {
  main().catch((err) => {
    console.error('[pack-book-source] 执行失败:', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
