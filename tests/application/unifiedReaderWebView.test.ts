import { describe, expect, it } from 'vitest';
import {
  READER_WEBVIEW_HTML,
  READER_WEBVIEW_HTML_HASH,
} from '../../src/components/reader/generated/readerWebViewHtml';

describe('unified mobile WebView foliate-js reader bundle', () => {
  it('ships a self-contained offline HTML document with foliate-js and bridge hooks', () => {
    expect(READER_WEBVIEW_HTML_HASH).toMatch(/^[0-9a-f]{12}$/);
    expect(READER_WEBVIEW_HTML.startsWith('<!doctype html>')).toBe(true);
    expect(READER_WEBVIEW_HTML.endsWith('</html>')).toBe(true);
    // Size sanity: bundled React + ReactDOM + foliate-js + WeReadFoliateReader stays well under 1.5 MB
    const byteLen = Buffer.byteLength(READER_WEBVIEW_HTML, 'utf8');
    expect(byteLen).toBeGreaterThan(150_000);
    expect(byteLen).toBeLessThan(1_500_000);

    // Core engine & UI markers
    expect(READER_WEBVIEW_HTML).toContain('foliate-view');
    expect(READER_WEBVIEW_HTML).toContain('__LUMITALK_FOLIATE_PRELOADED__');
    expect(READER_WEBVIEW_HTML).toContain('__LUMITALK_READER_BRIDGE__');
    expect(READER_WEBVIEW_HTML).toContain('hostPreset');
    expect(READER_WEBVIEW_HTML).toContain('lumitalk.reader.visualPrefs.v1');
    // 只传本书笔记及对应的样式，不再向一个 WebView 同步全书架的划线位置。
    expect(READER_WEBVIEW_HTML).toContain('updateHighlightNote');
    expect(READER_WEBVIEW_HTML).not.toContain('lumitalk.reader.noteHighlightStyles.v1');
    expect(READER_WEBVIEW_HTML).toContain('开口练');
    expect(READER_WEBVIEW_HTML).toContain('排版');
    expect(READER_WEBVIEW_HTML).toContain('上一节');
    expect(READER_WEBVIEW_HTML).toContain('下一节');
  });

  it('contains no personal build paths, dev server origins, or unescaped script closers', () => {
    expect(READER_WEBVIEW_HTML).not.toMatch(
      /(?:[A-Za-z]:[/\\]Users[/\\]|\/Users\/|\/home\/)[^/\\\x00]+[/\\](?:\.gradle|\.android|AppData|Desktop|Documents)[/\\]/
    );
    expect(READER_WEBVIEW_HTML).not.toContain('localhost:8081');
    expect(READER_WEBVIEW_HTML).not.toContain('127.0.0.1:18921');
    // Exactly one closing </script> tag (the outer document wrapper)
    const scriptCloseCount = (READER_WEBVIEW_HTML.match(/<\/script>/gi) ?? []).length;
    expect(scriptCloseCount).toBe(1);
  });
});
