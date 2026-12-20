import { describe, expect, it } from 'vitest';
import { contentReportDraft, feedbackAreas, feedbackReasons, type FeedbackArea, projectUrl } from '../../src/platform/contentReport';

describe('AI 内容反馈的公开草稿', () => {
  it('固定到项目的手动提交页，只预填功能、原因和版本', () => {
    for (const area of Object.keys(feedbackAreas) as FeedbackArea[]) {
      for (const reason of feedbackReasons) {
        const url = new URL(contentReportDraft(area, reason, '5.7.0'));
        expect(url.origin + url.pathname).toBe(projectUrl + '/issues/new');
        expect([...url.searchParams.keys()]).toEqual(['title', 'body']);
        expect(url.searchParams.get('title')).toContain(feedbackAreas[area] + ' · ' + reason);
        expect(url.searchParams.get('body')).toContain('晴语 v5.7.0');
        expect(url.searchParams.get('body')).toContain('这是公开反馈');
      }
    }
  });

  it('拒收自定义文本或可变路径，不将异常版本内容拼进链接', () => {
    expect(() => contentReportDraft('私有书名' as never, feedbackReasons[0], '')).toThrow();
    expect(() => contentReportDraft('constructor' as never, feedbackReasons[0], '')).toThrow();
    expect(() => contentReportDraft('voice', '私有对话' as never, '')).toThrow();
    const draft = contentReportDraft('book', feedbackReasons[3], '5.7.0&key=personal');
    expect(decodeURIComponent(draft)).not.toContain('personal');
  });
});
