import { describe, expect, it } from 'vitest';
import {
  parseDocument, splitDocumentTextIntoChapters, splitRawChaptersIntoCards,
} from '../../src/infrastructure/documents/documentParser';

const split = (content: string, limit = 200) =>
  splitRawChaptersIntoCards([{chapterTitle:'雨夜', content}], limit).chapters;

if (process.env.QY_SECTION_BENCH) {
  it('记录整本分章和长段分节中位数', () => {
    const long = '海边的邮局亮灯了。她写下一行字，又仔细读了一遍。'.repeat(70000);
    const letters = Array.from({ length: 1000 }, (_, i) => '海岸信箱 ' + i + '\n\n' +
      '第一封信和第二封信的邮票不同。'.repeat(5)).join('\n\n');
    const repeated = letters + '\n\n' + letters;
    const duplicate = Array.from({length:7000}, (_, i) => ({
      chapterIndex: 1, chapterTitle:'明信片 ' + i, content:'河边有很多红色的房子。'
    }));
    const punctuation = '！？'.repeat(5000);
    for (const [kind, run] of [
      ['unbroken', () => split(long, 1800)],
      ['repeated', () => splitDocumentTextIntoChapters('书信', repeated).chapters],
      ['index', () => splitRawChaptersIntoCards(duplicate).chapters],
      ['punctuation', () => split(punctuation, 1800)],
    ] as const) {
      let rows = run();
      const samples = Array.from({length:5}, () => {
        const then = performance.now();
        rows = run();
        return Number((performance.now() - then).toFixed(2));
      });
      const median = [...samples].sort((a, b) => a - b)[2];
      console.log(JSON.stringify({kind, median, samples, input:kind === 'unbroken' ? long.length :
        kind === 'repeated' ? repeated.length : kind === 'index' ? duplicate.length : punctuation.length,
        rows:rows.length}));
    }
  }, 60000);
}

describe('目录与原文', () => {
  it('只将围栏外的标题收入目录，保留代码示例与真正书名', async () => {
    const text = [
      '# 给远方的信', '', '## 信纸', '纸上有一道折痕。',
      '````md', '# 示例', '第一章 示例', '```', '第二章 示例', '## 样例标题', '````',
      '', '  ~~~text', '### 范文', '# 另一封信', '  ~~~~   ',
      '', '## 信封', '邮票贴在右上角。',
    ].join('\n');
    const parsed = await parseDocument({ fileName:'letters.md', text });
    expect(parsed.bookTitle).toBe('给远方的信');
    expect(parsed.chapters?.map(c => c.chapterTitle)).toEqual(['信纸', '信封']);
    expect(parsed.text).toBe(text);
    expect(parsed.chapters?.map(c => c.content)).toEqual(text.split('\n\n## 信封').map((s, i) =>
      i ? '## 信封' + s : s.trimEnd()));
  });
  it('未闭合围栏中的空行和重复短句不会被猜成标题', () => {
    const text = '示例\n\n~~~\n\n明信片\n\n这是一张明信片。\n\n明信片\n\n这是另一张明信片。';
    expect(splitDocumentTextIntoChapters('读信', text).totalRealChapters).toBe(1);
  });
  it('纯文本的前后序与全角、间隔数字章名保持原书次序与原字形', () => {
    const titles = ['前言', '第 ０１ 章：邮票', '第〇二章、纸船', '第三章 归途', '后记', '附录：来信'];
    const text = titles.map((title, i) => title + '\n\n第' + i + '封信，已寄出。').join('\n\n');
    const rows = splitDocumentTextIntoChapters('书信', text).chapters;
    expect(rows.map(c => c.chapterTitle)).toEqual(titles);
    expect(rows.map(c => c.content).join('\n\n')).toBe(text);
  });
  it('Markdown 同级目录可混合数字与普通章名，保留 C# 并排除下级小标题', () => {
    const text = [
      '# 读书笔记', '## 第1章 文字 ##', '章节一。', '', '### 引言', '题外话。', '',
      '## C#', '专题。', '', '## 第2章 句子', '章节二。', '', '## 后记', '补充。',
    ].join('\n');
    expect(splitDocumentTextIntoChapters('笔记', text).chapters.map(c => c.chapterTitle))
      .toEqual(['第1章 文字', 'C#', '第2章 句子', '后记']);
  });
  it('一个明确章名也能与前后记合并，普通叙述不拆章', () => {
    const text = '序章\n这是前奏。\n\n第一章 相遇\n邮局开门了。\n\n后记：我很喜欢这里。\n\n尾声\n天黑了。';
    expect(splitDocumentTextIntoChapters('笔记', text).chapters.map(c => c.chapterTitle))
      .toEqual(['序章','第一章 相遇','尾声']);
  });
});

describe('长文分节', () => {
  it('连续标点与引号一起留在该句末尾，超出上限则返回上一句', () => {
    const first = '文'.repeat(154) + '。';
    const second = '她说：“' + '真的吗'.repeat(11) + '！？'.repeat(5) + '”';
    const rows = split(first + second + '末'.repeat(180));
    expect(rows[0]!.content).toBe(first);
    expect(rows.map(c => c.content).join('')).toEqual(first + second + '末'.repeat(180));
    expect(split('！'.repeat(401)).map(c => c.charCount)).toEqual([200, 200, 1]);
  });
  it('无效分节长度回退到默认值，超大、无穷或非整数章节号按顺序分配', () => {
    const bad = [Infinity, NaN, 5.6, Number.MAX_SAFE_INTEGER, Number.MAX_VALUE];
    const raw = bad.map(chapterIndex => ({ chapterIndex, chapterTitle:'编号', content:'测试' }));
    expect(splitRawChaptersIntoCards(raw).chapters.map(c => c.chapterIndex)).toEqual([1,2,3,4,5]);
    for (const length of [NaN, Infinity]) {
      expect(split('海'.repeat(2001), length).map(c => c.charCount)).toEqual([1800, 201]);
    }
  });
  it('分散的重复编号按输入顺序取第一个未占用编号，保留合法的跳号', () => {
    const indices = [3, 1, 3, 2, 4, 12, 2, 0, 1, 11];
    const data = splitRawChaptersIntoCards(indices.map(chapterIndex =>
      ({ chapterIndex, content:'书信', chapterTitle:'邮局' })));
    expect(data.chapters.map(c => c.chapterIndex)).toEqual([3, 1, 4, 2, 5, 12, 6, 8, 7, 11]);
  });
  it('没有把连续段落中的每句拆成新段，保留段落内的空格和引号', () => {
    const text = '邮局亮灯了。路人说：“我还有一封  信！”她停了一下，又继续向前走。'.repeat(300);
    const rows = split(text);
    expect(rows.map(row => row.content).join('') === text).toBe(true);
    expect(rows.every(row => row.charCount <= 200 && !row.content.startsWith('”'))).toBe(true);
    expect(rows.length).toBeGreaterThan(10);
  });
  it.each(['𠮷', '🐳', 'e\u0301', '☕️', '🧑🏽‍🚀', '👨‍👩‍👧‍👦', '🇨🇳'])('卡片边界保留完整的 %s', glyph => {
    for (let n = 1; n < glyph.length; n++) {
      const text = '文'.repeat(200 - n) + glyph + '海'.repeat(213);
      const chunks = split(text);
      expect(chunks.map(c => c.content).join('')).toBe(text);
      expect(chunks.some(c => c.rawSourceText.includes(glyph))).toBe(true);
      expect(chunks.every(c => c.charCount <= 200)).toBe(true);
    }
  });
  it('超过标题长度也不产生孤立代理项', () => {
    const long = '长'.repeat(138) + '📮' + '邮局';
    const row = splitRawChaptersIntoCards([{ chapterTitle:long, content:'读信' }]).chapters[0]!;
    expect(row.chapterTitle).not.toMatch(/[\ud800-\udfff]/u);
    expect(row.chapterTitle.length).toBeLessThanOrEqual(140);
  });
});
