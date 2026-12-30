type TextRun = { node: Node; offset: number; start: number };
type PassageIndex = { text: string; runs: TextRun[] };
export type CfiReader = {
  resolveCFI(cfi: string): { index: number; anchor(doc: Document): Range };
};

// 章节正文只读。划线浮层、查找高亮和翻页都不会修改原文节点。
// 整节的笔记共享一个文本索引，章节 iframe 释放时索引也可以一并回收。
const indexes = new WeakMap<Document, PassageIndex>();

function passageIndex(doc: Document): PassageIndex {
  const existing = indexes.get(doc);
  if (existing) return existing;
  const walker = doc.createTreeWalker(doc.body, 4 /* SHOW_TEXT */);
  const runs: TextRun[] = [];
  const text: string[] = [];
  let length = 0;
  let space = false;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const value = node.nodeValue ?? '';
    for (const token of value.matchAll(/\s+|\S+/gu)) {
      if (/^\s/u.test(token[0])) {
        space = true;
        continue;
      }
      if (space && length) {
        text.push(' ');
        length++;
      }
      space = false;
      runs.push({ node, offset: token.index, start: length });
      text.push(token[0]);
      length += token[0].length;
    }
  }
  const indexed = { text: text.join(''), runs };
  indexes.set(doc, indexed);
  return indexed;
}

function runAt(runs: readonly TextRun[], position: number) {
  let lo = 0;
  let hi = runs.length;
  while (lo < hi) {
    const middle = Math.floor((lo + hi) / 2);
    if (runs[middle]!.start <= position) lo = middle + 1;
    else hi = middle;
  }
  return runs[lo - 1];
}

function collapseWhitespace(text: string) {
  return text.replace(/\s+/gu, ' ').trim();
}

// 本项目生成的单文本节点段落可通过 p-N 直接取到。复杂选区交给完整的 EPUB CFI 解析器。
function paragraphSelection(doc: Document, section: number, cfi: string, quote: string): Range | null {
  const parts = /^epubcfi\(\/6\/(\d+)!\/4\/\d+\[(p-\d+)\],\/1:(\d+),\/1:(\d+)\)$/u.exec(cfi);
  if (!parts || Number(parts[1]) !== (section + 1) * 2) return null;
  const paragraph = doc.getElementById(parts[2]!);
  const text = paragraph?.firstChild;
  if (!text || text.nodeType !== 3 || text !== paragraph?.lastChild) return null;
  const start = Number(parts[3]);
  const end = Number(parts[4]);
  const content = text.nodeValue ?? '';
  if (end > content.length || start >= end || collapseWhitespace(content.slice(start, end)) !== quote) return null;
  const range = doc.createRange();
  range.setStart(text, start);
  range.setEnd(text, end);
  return range;
}

/** 优先使用划线时记录的位置，重排后只接受完整引文，避免把相同开头的另一句标成原文。 */
export function findNoteRange(
  view: CfiReader, doc: Document, sectionIndex: number, passage: string, cfi?: string,
): Range | null {
  const clean = collapseWhitespace(passage);
  if (!clean || !doc.body) return null;
  if (cfi) {
    try {
      const exact = paragraphSelection(doc, sectionIndex, cfi, clean);
      if (exact) return exact;
      const location = view.resolveCFI(cfi);
      const range = location.index === sectionIndex ? location.anchor(doc) : null;
      if (range && collapseWhitespace(range.toString()) === clean) return range;
    } catch {
      // 原书重新导入或版式变化时，旧的 CFI 可能已经失效。
    }
  }
  const { text, runs } = passageIndex(doc);
  const start = text.indexOf(clean);
  if (start < 0) return null;
  const end = start + clean.length;
  const first = runAt(runs, start);
  const last = runAt(runs, end - 1);
  if (!first || !last) return null;
  try {
    const range = doc.createRange();
    range.setStart(first.node, first.offset + start - first.start);
    range.setEnd(last.node, last.offset + end - last.start);
    return range;
  } catch {
    return null;
  }
}
