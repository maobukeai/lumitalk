import { describe, expect, it, vi } from 'vitest';
import { findNoteRange } from '../../src/components/reader/noteRange';
import { NoteHighlights } from '../../src/components/reader/noteHighlights';

function textDocument(...values: string[]) {
  const nodes = values.map(nodeValue => ({ nodeValue, nodeType: 3 }));
  const createTreeWalker = vi.fn(() => {
    let index = 0;
    return { nextNode: () => nodes[index++] ?? null };
  });
  const doc = {
    body: {}, createTreeWalker,
    getElementById: (id: string) => {
      const child = nodes[Number(id.slice(2))];
      return child ? { firstChild: child, lastChild: child } : null;
    },
    createRange: () => {
      let begin = 0;
      let end = 0;
      const position = (node: typeof nodes[number], offset: number) =>
        values.slice(0, nodes.indexOf(node)).join('').length + offset;
      return {
        startContainer: nodes[0], startOffset: 0, endContainer: nodes[0], endOffset: 0,
        setStart(node: typeof nodes[number], offset: number) {
          this.startContainer = node;
          this.startOffset = offset;
          begin = position(node, offset);
        },
        setEnd(node: typeof nodes[number], offset: number) {
          this.endContainer = node;
          this.endOffset = offset;
          end = position(node, offset);
        },
        toString: () => values.join('').slice(begin, end),
      };
    },
  } as unknown as Document;
  return { doc, createTreeWalker };
}

const invalid = { resolveCFI: () => { throw new Error('旧的存档'); } };

describe('笔记原文定位', () => {
  it('整节只遍历一次。跨节点、换行、表情与段落中间的短句保持正确偏移', () => {
    const { doc, createTreeWalker } = textDocument('   🙂木门', '响了\n　', '  零点🙂Hello!', '收尾');
    expect(findNoteRange(invalid, doc, 0, '门响了 零点🙂', 'bad')?.toString())
      .toBe('门响了\n　  零点🙂');
    expect(findNoteRange(invalid, doc, 0, '🙂木门')?.toString()).toBe('🙂木门');
    expect(findNoteRange(invalid, doc, 0, 'Hello!收尾')?.toString()).toBe('Hello!收尾');
    expect(findNoteRange(invalid, doc, 0, ' \n ')).toBeNull();
    expect(createTreeWalker).toHaveBeenCalledTimes(1);
  });

  it('优先使用保存的准确位置，不把重复原文跳到第一个匹配', () => {
    const { doc, createTreeWalker } = textDocument('下班。', '下班。');
    const later = { toString: () => '下班。' } as Range;
    const view = { resolveCFI: () => ({ index: 3, anchor: () => later }) };
    expect(findNoteRange(view, doc, 3, '下班。', 'second')).toBe(later);
    expect(createTreeWalker).not.toHaveBeenCalled();
    expect(findNoteRange(view, doc, 2, '下班。', 'wrong-section')).not.toBe(later);
    expect(createTreeWalker).toHaveBeenCalledTimes(1);
  });

  it('单段位置直接提取，校验章节、原文和边界，错误位置退回完整解析', () => {
    const { doc, createTreeWalker } = textDocument('见面', '🙂见面');
    const view = { resolveCFI: vi.fn(invalid.resolveCFI) };
    const cfi = 'epubcfi(/6/4!/4/8[p-1],/1:2,/1:4)';
    expect(findNoteRange(view, doc, 1, '见面', cfi)?.startOffset).toBe(2);
    expect(view.resolveCFI).not.toHaveBeenCalled();
    expect(createTreeWalker).not.toHaveBeenCalled();
    expect(findNoteRange(view, doc, 0, '见面', cfi)?.startOffset).toBe(0);
    expect(findNoteRange(view, doc, 1, '见面', cfi.replace(':4)', ':5)'))?.startOffset).toBe(0);
    expect(findNoteRange(view, doc, 1, '再见', cfi)).toBeNull();
    expect(view.resolveCFI).toHaveBeenCalledTimes(3);
  });

  it('位置已过期时只匹配整句，不截取前缀冒充原文', () => {
    const prefix = '它有一扇木门，上面悬挂着一幅很陈旧的';
    const { doc } = textDocument(prefix + '地图。', '另一段。');
    const view = { resolveCFI: () => ({ index: 0, anchor: () => ({ toString: () => '另一段。' } as Range) }) };
    expect(findNoteRange(view, doc, 0, prefix + '风景画。', 'outdated')).toBeNull();
    expect(findNoteRange(view, doc, 0, '地图。', 'outdated')?.toString()).toBe('地图。');
    expect(findNoteRange(view, doc, 0, '')).toBeNull();
  });
});

describe('划线图层增量刷新', () => {
  const defaults = { color: 'amber', style: 'squiggly' } as const;
  const first = { id: 'first', cardId: 'a', passage: '第一句' };
  const second = { id: 'second', cardId: 'a', passage: '第二句' };
  const overlay = () => ({
    add: vi.fn((_key: string, _range: Range) => {}),
    remove: vi.fn((_key: string) => {}),
  });
  const draw = vi.fn(() => () => ({} as SVGElement));

  it('原文不变则跳过定位和绘制，改样式、删笔记只动目标划线', async () => {
    const cache = new NoteHighlights();
    const entry = { doc: textDocument('第一句 第二句').doc, index: 0, overlayer: overlay() };
    const ranges = vi.spyOn(entry.doc, 'createRange');
    const list = [first, second, { ...first, cardId: 'b', id: 'other' }];
    await cache.sync(invalid, entry, 'a', list, defaults, draw, () => true);
    await cache.sync(invalid, entry, 'a', [...list], defaults, draw, () => true);
    const { add, remove } = entry.overlayer;
    expect(add).toHaveBeenCalledTimes(2);
    expect(ranges).toHaveBeenCalledTimes(2);
    expect(remove).not.toHaveBeenCalled();
    const recolored = { ...second, highlight: { ...defaults, style: 'underline' as const } };
    await cache.sync(invalid, entry, 'a', [recolored], defaults, draw, () => true);
    expect(add).toHaveBeenCalledTimes(3);
    expect(draw).toHaveBeenLastCalledWith(recolored.highlight);
    expect(ranges).toHaveBeenCalledTimes(2);
    const [firstKey, firstRange] = add.mock.calls[0]!;
    const [secondKey, secondRange] = add.mock.calls[1]!;
    expect(remove).toHaveBeenCalledWith(firstKey);
    expect(cache.noteId(entry.doc, firstRange)).toBeUndefined();
    expect(cache.noteId(entry.doc, secondRange)).toBe('second');
    expect(cache.noteId(entry.doc, secondKey)).toBe('second');
  });

  it('同处多条笔记归到最新记录，切换浮层后重新绘制', async () => {
    const cache = new NoteHighlights();
    const entry = { doc: textDocument('第一句').doc, index: 0, overlayer: overlay() };
    await cache.sync(invalid, entry, 'a', [{ ...first, id: 'new' }, first], defaults, draw, () => true);
    const key = entry.overlayer.add.mock.calls[0]![0];
    expect(cache.noteId(entry.doc, key)).toBe('new');
    await cache.sync(invalid, entry, 'a', [first], defaults, draw, () => true);
    expect(cache.noteId(entry.doc, key)).toBe('first');
    expect(entry.overlayer.add).toHaveBeenCalledTimes(1);
    const replacement = overlay();
    await cache.sync(invalid, { ...entry, overlayer: replacement }, 'a', [first], defaults, draw, () => true);
    expect(replacement.add).toHaveBeenCalledTimes(1);
    expect(cache.noteId(textDocument('第一句').doc, key)).toBeUndefined();
  });

  it('绘制失败或翻页中断不会把未完成的标注写进缓存', async () => {
    const cache = new NoteHighlights();
    const entry = { doc: textDocument('第一句 第二句').doc, index: 0, overlayer: overlay() };
    const add = entry.overlayer.add;
    await cache.sync(invalid, entry, 'a', [first, second], defaults, draw, () => false);
    expect(add).not.toHaveBeenCalled();
    add.mockImplementationOnce(() => { throw new Error('过期'); });
    await cache.sync(invalid, entry, 'a', [first, second], defaults, draw, () => true);
    const firstKey = add.mock.calls[0]![0];
    const secondKey = add.mock.calls[1]![0];
    expect(cache.noteId(entry.doc, firstKey)).toBeUndefined();
    expect(cache.noteId(entry.doc, secondKey)).toBe('second');
    await cache.sync(invalid, entry, 'a', [first, second], defaults, draw, () => true);
    expect(cache.noteId(entry.doc, firstKey)).toBe('first');
    expect(add).toHaveBeenCalledTimes(3);
  });
});
