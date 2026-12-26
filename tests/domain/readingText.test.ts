import { describe, expect, it } from 'vitest';
import { buildDisplayRawParagraphs, matchingParagraphs, sectionReadingContent } from '../../src/domain/readingText';

describe('reader and playback paragraph order', () => {
  const guide = {
    title: '第一章 观察', summary: '情景练习', lifeCase: '分享会上的例子',
    coreMechanism: '先谈事实\n\n再说感受', commonPitfall: '笼统地批评', exampleDialogue: '我的开场白',
    mantra: '听完再说',
  };

  it('locates an imported paragraph after removing duplicate headings, ignoring generated summaries', () => {
    const rawSourceText = '1\n\n# 第一章 观察\n\n第一句话\n\n## 开场与结尾\n\n与人交流';
    const content = sectionReadingContent({ ...guide, rawSourceText }, [guide.title]);
    expect(content.paragraphs).toEqual(['第一句话', '开场与结尾', '与人交流']);
    expect([...matchingParagraphs(content.paragraphs, '与人')][0]!.index).toBe(2);
    expect([...matchingParagraphs(content.paragraphs, guide.summary)]).toHaveLength(0);
  });

  it('keeps the counterexample and positive example on separate spoken lines', () => {
    const { paragraphs } = sectionReadingContent(guide, []);
    expect(paragraphs).toHaveLength(8);
    expect(paragraphs[5]).toBe('常见踩坑：笼统地批评');
    expect(paragraphs[6]).toBe('正确示范：我的开场白');
    expect(paragraphs[7]).toBe('记忆口诀：听完再说');
    expect([...matchingParagraphs(paragraphs, '开场白')][0]!.index).toBe(6);
  });

  it('matches user input literally, once per paragraph, without splitting emoji', () => {
    const rows = ['TEST [a+b]? and [A+b]?', 'TEST ab', '🙂' + '文'.repeat(25) + '[a+b]?' + '字'.repeat(44) + '🙂'];
    const hits = [...matchingParagraphs(rows, ' [a+b]? ')];
    expect(hits.map(hit => hit.index)).toEqual([0, 2]);
    expect(hits[1]!.before.startsWith('🙂')).toBe(true);
    expect(hits[1]!.after.endsWith('🙂')).toBe(true);
    expect([...matchingParagraphs(rows, '   ')]).toHaveLength(0);
  });

  it('removes a page number only if the next lines match the entire chapter title', () => {
    const title = '模块一 语音基础训练';
    const result = buildDisplayRawParagraphs(
      ['3', '模块一', '语音基础训练', '## 学习目标', '加强表达'], [title],
    );
    expect(result.map(p => p.text)).toEqual(['学习目标', '加强表达']);
    expect(result[0]).toMatchObject({ isHeading: true, headingLevel: 2, rawText: '## 学习目标' });
    const lines = ['3', '模块一', '不同的内容'];
    expect(buildDisplayRawParagraphs(lines, [title]).map(p => p.text)).toEqual(lines);
  });

  it('retains a book title that differs from the filename', () => {
    const rows = ['晴语练习手册', '# 第一章 先说重点', '在会议上，我们要先交代目标。'];
    expect(buildDisplayRawParagraphs(rows, ['练习', '第一章 先说重点']).map(p => p.text))
      .toEqual([rows[0], rows[2]]);
  });

  it('keeps an unrecognized book title but reads its Markdown chapter heading only once', () => {
    const rows = ['# 讨论课的开场白', '## 开场', '用一句话说清楚主题。'];
    expect(buildDisplayRawParagraphs(rows, ['下载内容', '开场']).map(r => r.text))
      .toEqual(['讨论课的开场白', '用一句话说清楚主题。']);
    expect(buildDisplayRawParagraphs(rows, ['讨论课的开场白', '开场']).map(r => r.text))
      .toEqual(['用一句话说清楚主题。']);
  });

  it('leaves unique numbers, short documents and repeated body text readable', () => {
    expect(buildDisplayRawParagraphs(['# 声音'], ['声音'])).toHaveLength(1);
    expect(buildDisplayRawParagraphs(['10', '9', '8'], ['10'])).toHaveLength(3);
    const result = buildDisplayRawParagraphs(['# 声音', '第一章：呼吸', '深呼吸', '声音'], ['声音', '第一章 呼吸']);
    expect(result.map(p => p.text)).toEqual(['深呼吸', '声音']);
  });

  it('strips a duplicate chapter heading glued to the first paragraph with a single newline', () => {
    const raw = [
      '第一章 校准问题笔记\n这是我个人手写的《掌控谈话》两章精炼笔记，测试与书城 #130 原书共存。',
      '第二段继续说明校准问题。',
    ];
    const result = buildDisplayRawParagraphs(raw, ['掌控谈话', '第一章 校准问题笔记']);
    expect(result.map(p => p.text)).toEqual([
      '这是我个人手写的《掌控谈话》两章精炼笔记，测试与书城 #130 原书共存。',
      '第二段继续说明校准问题。',
    ]);
  });
});
