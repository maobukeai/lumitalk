import {
  formatChapterHeading,
  normalizeHeadingForCompare,
  readingTitleCandidates,
  sectionReadingContent,
} from '../../domain/readingText';
import type { ReaderChapter, ReaderSection } from './readerBookData';

export type FoliateAdapterChapter = ReaderChapter;
export type FoliateAdapterSection = ReaderSection;

export interface FoliateAdapterBookInput {
  readonly id: string;
  readonly title: string;
  readonly author: string;
  readonly chapters: readonly FoliateAdapterChapter[];
  readonly sections: readonly FoliateAdapterSection[];
}

export interface FoliateTocNode {
  label: string;
  href: string;
  subitems: FoliateTocNode[] | null;
}

export interface FoliateVirtualSection {
  id: string;
  linear: 'yes';
  size: number;
  loadMarkup: () => string;
  load: () => Promise<string>;
  unload: () => void;
  createDocument: () => Promise<Document>;
}

export interface FoliateVirtualBook {
  dir: 'ltr';
  metadata: {
    title: string;
    author: string;
    language: string;
  };
  toc: FoliateTocNode[];
  sections: FoliateVirtualSection[];
  resolveHref: (
    href: string
  ) => { index: number; anchor: (doc: Document) => Element | Range | number | null } | null;
  splitTOCHref: (href?: string) => string[];
  getTOCFragment: (doc: Document, id: string) => Element | null;
  destroy: () => void;
}

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** 把搜索或进度的 UTF-16 坐标还原到正文，也支持节号等内联标签里的文字。 */
export function paragraphRange(paragraph: Element, start: number, length?: number): Range | null {
  const doc = paragraph.ownerDocument;
  if (!Number.isSafeInteger(start) || start < 0 || (length !== undefined && length <= 0)) return null;
  const walker = doc.createTreeWalker(paragraph, 4 /* SHOW_TEXT */);
  let range: Range | undefined;
  let offset = 0;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const value = node.nodeValue ?? '';
    const end = offset + value.length;
    if (!range && start < end) {
      range = doc.createRange();
      range.setStart(node, start - offset);
      length ??= (value.codePointAt(start - offset) ?? 0) > 0xffff ? 2 : 1;
    }
    if (range && length !== undefined && start + length <= end) {
      range.setEnd(node, start + length - offset);
      return range;
    }
    offset = end;
  }
  return null;
}

/**
 * 将单个 晴语 KnowledgeItem 章节/小节转为标准 EPUB XHTML 文档，
 * 保留 `id="p-N"` 与 `data-para-idx="N"`，使 foliate-js 排版引擎能够精准联动：
 * 1) AI 听书逐段高亮与跟随翻页；
 * 2) 全书搜索结果直达段落并闪烁提示；
 * 3) 已保存读书笔记的 SVG 波浪线/荧光高亮渲染与回点编辑。
 */
export function buildSectionXhtml(
  section: FoliateAdapterSection,
  totalSections: number,
  bookTitle = ''
): string {
  const { card, chapter, globalIndex } = section;
  const titleCandidates = readingTitleCandidates(bookTitle, card.title, chapter);
  const reading = sectionReadingContent(card, titleCandidates, false);
  const hasRawSource = reading.displayed.length > 0;
  const chapterLine = formatChapterHeading(chapter);
  const titleBase = card.title.split(/\s*·\s*第\s*\d+\s*\//)[0] ?? '';
  const chapterKey = normalizeHeadingForCompare(chapter.chapterTitle);
  const titleMatchesChapter = normalizeHeadingForCompare(titleBase) === chapterKey ||
    normalizeHeadingForCompare(card.title) === chapterKey;
  const eyebrowText = titleMatchesChapter
    ? `${hasRawSource ? '原文' : '精读'} · 第 ${globalIndex + 1} / ${Math.max(1, totalSections)} 节`
    : `${chapterLine} · 第 ${globalIndex + 1} / ${Math.max(1, totalSections)} 节`;
  // Keep the imported section counter together without changing the selected text.
  const heading = escapeXml(card.title.trim() || chapter.chapterTitle).replace(
    /·\s*第\s*\d{1,6}\s*\/\s*\d{1,6}\s*节$/u,
    '<span class="lt-section-number">$&</span>'
  );

  const bodyParts: string[] = [
    `<div class="lt-kicker">${escapeXml(eyebrowText)}</div>`,
    `<h1 class="lt-title"${!hasRawSource && card.title.trim() ? ' id="p-0" data-para-idx="0"' : ''}>${heading}</h1>`,
  ];

  if (hasRawSource) {
    reading.displayed.forEach((para, idx) => {
      if (para.isHeading) {
        const tag = para.headingLevel <= 2 ? 'h2' : 'h3';
        bodyParts.push(
          `<${tag} id="p-${idx}" class="lt-subheading" data-para-idx="${idx}">${escapeXml(para.text)}</${tag}>`
        );
      } else {
        bodyParts.push(
          `<p id="p-${idx}" class="lt-para" data-para-idx="${idx}">${escapeXml(para.text)}</p>`
        );
      }
    });
  } else {
    let paraIdx = card.title.trim() ? 1 : 0;
    if (card.summary?.trim()) {
      bodyParts.push(
        `<blockquote id="p-${paraIdx}" class="lt-lead" data-para-idx="${paraIdx}">${escapeXml(card.summary.trim())}</blockquote>`
      );
      paraIdx += 1;
    }
    if (reading.core.length > 0) {
      bodyParts.push('<h3 class="lt-subheading">核心原理</h3>');
      for (const para of reading.core) {
        bodyParts.push(
          `<p id="p-${paraIdx}" class="lt-para" data-para-idx="${paraIdx}">${escapeXml(para)}</p>`
        );
        paraIdx += 1;
      }
    }
    if (card.lifeCase?.trim()) {
      bodyParts.push('<h3 class="lt-subheading">生活案例</h3>');
      bodyParts.push(
        `<p id="p-${paraIdx}" class="lt-para" data-para-idx="${paraIdx}">${escapeXml(card.lifeCase.trim())}</p>`
      );
      paraIdx += 1;
    }
    if (card.commonPitfall?.trim()) {
      bodyParts.push('<h3 class="lt-subheading">常见踩坑</h3>');
      bodyParts.push(
        `<p id="p-${paraIdx}" class="lt-para lt-box-warn" data-para-idx="${paraIdx}">${escapeXml(card.commonPitfall.trim())}</p>`
      );
      paraIdx += 1;
    }
    if (card.exampleDialogue?.trim()) {
      bodyParts.push('<h3 class="lt-subheading">高情商示范</h3>');
      bodyParts.push(
        `<p id="p-${paraIdx}" class="lt-para lt-box-good" data-para-idx="${paraIdx}">${escapeXml(card.exampleDialogue.trim())}</p>`
      );
      paraIdx += 1;
    }
    if (card.mantra?.trim()) {
      bodyParts.push('<h3 class="lt-subheading">记忆口诀</h3>');
      bodyParts.push(
        `<blockquote id="p-${paraIdx}" class="lt-lead" data-para-idx="${paraIdx}">${escapeXml(card.mantra.trim())}</blockquote>`
      );
    }
  }

  return `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <title>${escapeXml(card.title)}</title>
  <style>
    body { margin: 0; padding: 0; }
    .lt-title, .lt-subheading, .lt-kicker {
      overflow-wrap: anywhere;
      text-wrap: balance;
      line-break: strict;
    }
    .lt-section-number {
      display: inline-block;
      white-space: nowrap;
      font-size: 0.72em;
      font-weight: 600;
      letter-spacing: 0;
    }
    .lt-kicker {
      font-size: 0.72em;
      font-weight: 700;
      letter-spacing: 0.08em;
      margin: 0 0 0.55em;
      text-indent: 0 !important;
      opacity: 0.88;
    }
    .lt-title {
      font-size: 1.38em;
      line-height: 1.36;
      font-weight: 700;
      margin: 0 0 1.1em;
      padding-bottom: 0.65em;
      border-bottom: 1px solid rgba(128, 128, 128, 0.22);
      text-indent: 0 !important;
      letter-spacing: 0.02em;
    }
    .lt-subheading {
      font-size: 1.08em;
      line-height: 1.45;
      font-weight: 700;
      margin: 1.3em 0 0.58em;
      text-indent: 0 !important;
      break-after: avoid-column;
    }
    .lt-para {
      margin: 0 0 0.92em;
      text-align: justify;
      border-radius: 6px;
      transition: background-color 0.22s ease;
    }
    .lt-lead {
      margin: 0 0 1.05em;
      padding: 0.72em 0.95em;
      border-left: 3px solid currentColor;
      border-radius: 0 8px 8px 0;
      background: rgba(128, 128, 128, 0.08);
      text-indent: 0 !important;
    }
    .lt-box-warn, .lt-box-good {
      padding: 0.72em 0.9em;
      border-radius: 8px;
      background: rgba(128, 128, 128, 0.07);
      text-indent: 0 !important;
    }
  </style>
</head>
<body>
${bodyParts.join('\n')}
</body>
</html>`;
}

// 保留近期阅读的小节。长章节按转义后 XHTML 的 UTF-16 码元数另设总预算。
const MAX_XHTML_CACHE_ENTRIES = 8;
const MAX_XHTML_CACHE_CHARS = 512 * 1024;

/**
 * 构建零 ZIP 开销的 foliate-js 虚拟电子书对象，可直接传入 `foliateView.open(book)`。
 */
export function buildVirtualFoliateBook(
  input: FoliateAdapterBookInput
): FoliateVirtualBook {
  const totalSections = input.sections.length;
  const blobUrls = new Map<string, string>();
  const xhtmlCache = new Map<string, string>();
  const sectionIndexById = new Map<string, number>();
  let cachedChars = 0;

  const dropXhtml = (id: string): void => {
    const cached = xhtmlCache.get(id);
    if (cached === undefined) return;
    cachedChars -= cached.length;
    xhtmlCache.delete(id);
  };

  const getXhtml = (sec: FoliateAdapterSection): string => {
    const id = sec.card.id;
    const cached = xhtmlCache.get(id);
    if (cached !== undefined) {
      xhtmlCache.delete(id);
      xhtmlCache.set(id, cached);
      return cached;
    }
    const built = buildSectionXhtml(sec, totalSections, input.title);
    if (built.length > MAX_XHTML_CACHE_CHARS) return built;
    while (
      xhtmlCache.size >= MAX_XHTML_CACHE_ENTRIES ||
      cachedChars + built.length > MAX_XHTML_CACHE_CHARS
    ) {
      const oldest = xhtmlCache.keys().next();
      if (oldest.done) break;
      dropXhtml(oldest.value);
    }
    xhtmlCache.set(id, built);
    cachedChars += built.length;
    return built;
  };

  const sections: FoliateVirtualSection[] = input.sections.map((sec, idx) => {
    sectionIndexById.set(sec.card.id, idx);
    // O(1) 轻量字数估算：打开长篇千章网文/精读大书时不再全书循环跑 sectionReadingContent 正则清洗，
    // 真正翻到该章节时 loadMarkup() 再按需构建完整 XHTML 并缓存。
    const estChars =
      (sec.card.rawSourceText?.length ?? 0) ||
      (sec.card.summary?.length ?? 0) +
        (sec.card.coreMechanism?.length ?? 0) +
        (sec.card.lifeCase?.length ?? 0) +
        (sec.card.exampleDialogue?.length ?? 0) ||
      200;
    const rawLen = Math.max(240, estChars * 3);
    return {
      id: sec.card.id,
      linear: 'yes',
      size: rawLen,
      loadMarkup: () => getXhtml(sec),
      async load(): Promise<string> {
        const existing = blobUrls.get(sec.card.id);
        if (existing) return existing;
        const xhtml = getXhtml(sec);
        const blob = new Blob([xhtml], { type: 'application/xhtml+xml;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        blobUrls.set(sec.card.id, url);
        return url;
      },
      unload(): void {
        dropXhtml(sec.card.id);
        const existing = blobUrls.get(sec.card.id);
        if (existing) {
          URL.revokeObjectURL(existing);
          blobUrls.delete(sec.card.id);
        }
      },
      async createDocument(): Promise<Document> {
        const xhtml = getXhtml(sec);
        const parser = new DOMParser();
        return parser.parseFromString(xhtml, 'application/xhtml+xml');
      },
    };
  });

  const toc: FoliateTocNode[] = input.chapters
    .filter((ch) => ch.cards.length > 0)
    .map((ch) => ({
      label: formatChapterHeading(ch),
      href: ch.cards[0]!.id,
      subitems:
        ch.cards.length > 1
          ? ch.cards.map((c) => ({
              label: c.title,
              href: c.id,
              subitems: null,
            }))
          : null,
    }));

  return {
    dir: 'ltr',
    metadata: {
      title: input.title,
      author: input.author,
      language: 'zh-CN',
    },
    toc,
    sections,
    resolveHref(href: string) {
      if (!href) return null;
      const hashIdx = href.indexOf('#');
      const idPart = hashIdx >= 0 ? href.slice(0, hashIdx) : href;
      const fragPart = hashIdx >= 0 ? href.slice(hashIdx + 1) : '';
      const index = sectionIndexById.get(idPart);
      if (index === undefined) return null;
      return {
        index,
        anchor: (doc: Document) => {
          if (!fragPart) return 0;
          const match = /^(p-\d+):(\d+)$/.exec(fragPart);
          const paragraph = doc.getElementById(match?.[1] ?? fragPart);
          const offset = Number(match?.[2] ?? 0);
          if (!offset || !paragraph) return paragraph ?? 0;
          return paragraphRange(paragraph, offset) ?? paragraph;
        },
      };
    },
    splitTOCHref(href?: string): string[] {
      if (!href) return [];
      const idx = href.indexOf('#');
      if (idx < 0) return [href];
      return [href.slice(0, idx), href.slice(idx + 1)];
    },
    getTOCFragment(doc: Document, id: string): Element | null {
      return id ? doc.getElementById(id) : null;
    },
    destroy(): void {
      for (const url of blobUrls.values()) {
        try {
          URL.revokeObjectURL(url);
        } catch {
          // ignore
        }
      }
      blobUrls.clear();
      xhtmlCache.clear();
      cachedChars = 0;
    },
  };
}
