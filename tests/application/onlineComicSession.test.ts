import { act, createElement, type ReactNode } from 'react';
import { createRequire } from 'node:module';
import { it, expect, vi } from 'vitest';
import {
  OnlineComicReader, type OnlineComicReaderProps, type OnlineComicProgressPayload,
} from '../../src/components/reader/OnlineComicReader';

const mockDetectComicPreviewProtocol = vi.fn((..._args: unknown[]) => 'comic_rss');
let mockRenderModalChildren = false;

// 让 React 执行实际组件和所有 effect，仅替代原生视图、图片和请求。
vi.mock('react-native', () => {
  class MockValue {
    value: number;
    constructor(v: number) { this.value = v; }
    setValue(v: number) { this.value = v; }
    stopAnimation() {}
    interpolate() { return 0; }
  }
  const mockAnim = () => ({ start: (cb?: (r: { finished: boolean }) => void) => cb?.({ finished: true }), stop: () => {} });
  return {
    AppState: { addEventListener: () => ({ remove: () => {} }) },
    ActivityIndicator: 'div',
    Animated: {
      Value: MockValue,
      View: 'div',
      Text: 'span',
      spring: mockAnim,
      timing: mockAnim,
      loop: mockAnim,
      sequence: mockAnim,
      parallel: mockAnim,
      stagger: (_ms: number, _anims: unknown[]) => mockAnim(),
      delay: mockAnim,
      multiply: () => 1,
    },
    Easing: { linear: (v: number) => v, quad: (v: number) => v, cubic: (v: number) => v, sin: (v: number) => v, in: (fn: unknown) => fn, out: (fn: unknown) => fn, inOut: (fn: unknown) => fn },
    Image: 'img', Modal: ({ visible, children }: { visible?: boolean; children?: ReactNode }) => (mockRenderModalChildren && visible ? children : null), Platform: { OS: 'android' },
    Pressable: ({ children, testID, accessibilityLabel }: { children?: ReactNode | ((s: { pressed: boolean }) => ReactNode); testID?: string; accessibilityLabel?: string }) =>
      createElement('button', { 'data-testid': testID, 'aria-label': accessibilityLabel }, typeof children === 'function' ? children({ pressed: false }) : children),
    ScrollView: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
    Text: ({ children }: { children?: ReactNode }) => createElement('span', null, children),
    TextInput: 'input',
    View: ({ children, testID }: { children?: ReactNode; testID?: string }) => createElement('div', testID ? { 'data-testid': testID } : null, children),
    StyleSheet: { create: (x: unknown) => x, absoluteFill: {}, hairlineWidth: 1 },
  };
});
vi.mock('react-native-safe-area-context', async () => ({
  SafeAreaInsetsContext: (await import('react')).createContext(null),
}));
vi.mock('react-native-svg', () => ({ default: 'svg', Circle: 'circle', Line: 'line', Rect: 'rect', Path: 'path' }));
vi.mock('../../src/components/Icons', () => ({
  BackIcon: 'i', CheckIcon: 'i', ChevronIcon: 'i', PlusIcon: 'i', RefreshIcon: 'i', SearchIcon: 'i',
}));
vi.mock('../../src/components/FrostedGlassBackdrop', async () => ({
  FrostedBlurTarget: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  FrostedGlassBackdrop: () => null,
  FrostedBlurTargetContext: (await import('react')).createContext(null),
}));
vi.mock('../../src/components/ScreenShell', () => ({
  useResponsiveLayout: () => ({ width: 360, height: 800 }),
  useReduceMotion: () => false,
}));
vi.mock('../../src/components/reader/ComicPageNavigator', () => ({ ComicPageNavigator: 'div' }));
vi.mock('../../src/infrastructure/storage/nativePrefsStorage', () => ({ getNativePrefsStorage: () => null }));
vi.mock('../../src/infrastructure/bookSource/manwaImageDecoder', () => ({
  decodeManwaImage: vi.fn(),
  decodeManwaImageAsync: vi.fn(),
}));
vi.mock('../../src/infrastructure/bookSource/comicPreviewClient', () => ({
  detectComicPreviewProtocol: (...args: unknown[]) => mockDetectComicPreviewProtocol(...args),
  fetchComicChapterPreviewList: async ({ book, offset = 0 }: { book: { id: string }; offset?: number }) => {
    if (book.id === 'B') throw new Error('第二本目录暂时加载失败');
    if (book.id === 'long') {
      return {
        chapters: Array.from({ length: Math.min(60, 1050 - offset) }, (_, i) => ({
          id: 'c' + (offset + i + 1), title: String(offset + i + 1), index: offset + i,
        })),
        totalCount: 1050, hasMoreChapters: offset + 60 < 1050, nextOffset: offset + 60,
      };
    }
    return { chapters: [{ id: 'A-1', title: 'A的第一话', index: 0 }] };
  },
  resolveOnlineComicChapterPages: async () => [{ index: 0 }, { index: 1 }],
}));

it('长目录只有在确认目标 ID 后才会写入目标准确的章页，章节缺失时不写回', async () => {
  const { createRoot } = createRequire(import.meta.url)('react-dom/client') as {
    createRoot: (container: unknown) => { render(n: ReactNode): void; unmount(): void };
  };
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() });
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
  const root = createRoot({
    nodeType: 1, tagName: 'DIV', addEventListener: vi.fn(),
    ownerDocument: { nodeType: 9, addEventListener: vi.fn(), defaultView: window },
  });
  const written: OnlineComicProgressPayload[] = [];
  const render = (chapterId: string) => act(async () => {
    root.render(createElement(OnlineComicReader, {
      visible: true,
      book: { id: 'long', title: '长篇', code: '', path: '', dimension: 'sunshine', author: '',
        format: 'comic', categoryId: '', chapterCount: 1050, sizeBytes: 0 },
      source: { id: 's', name: '样例源', mediaKind: 'comic', catalogUrl: 'https://example.org/',
        authType: 'none', enabled: true, createdAt: '', updatedAt: '' },
      initialChapterId: chapterId, initialChapterIndex: 999, initialPageIndex: 1,
      onClose: vi.fn(), onSaveProgress: (p: OnlineComicProgressPayload) => written.push(p),
    } satisfies OnlineComicReaderProps));
  });
  try {
    await render('removed');
    expect(written).toEqual([]);
    await render('c1000');
    expect(written).toMatchObject([{ chapterId: 'c1000', chapterIndex: 999, pageIndex: 1 }]);
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('关掉 A 再打开 B，B 加载失败时不能保存 A 的章节和页码', async () => {
  const { createRoot } = createRequire(import.meta.url)('react-dom/client') as {
    createRoot: (container: unknown) => { render(n: ReactNode): void; unmount(): void };
  };
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() });
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
  const root = createRoot({
    nodeType: 1, tagName: 'DIV', addEventListener: vi.fn(),
    ownerDocument: { nodeType: 9, addEventListener: vi.fn(), defaultView: window },
  });

  const written: string[] = [];
  const render = (id: string | null) => act(async () => {
    root.render(createElement(OnlineComicReader, {
      visible: !!id, book: id ? { id, title: id } : null, source: id ? { id: 's' } : null,
      initialPageIndex: id === 'A' ? 1 : 0,
      onClose: vi.fn(),
      onSaveProgress: (p: OnlineComicProgressPayload) => written.push([id, p.chapterId, p.pageIndex].join('/')),
    } as OnlineComicReaderProps));
  });
  try {
    await render('A');
    expect(written).toEqual(['A/A-1/1']);
    await render(null);
    await render('B');
    expect(written).toEqual(['A/A-1/1']);
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('顶栏画质切换胶囊仅在支持双画质的源上渲染，单画质源隐藏该按钮', async () => {
  const { renderToStaticMarkup } = createRequire(import.meta.url)('react-dom/server') as {
    renderToStaticMarkup: (node: ReactNode) => string;
  };
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() });
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });

  const renderHtmlForProtocol = (protocol: string) => {
    mockDetectComicPreviewProtocol.mockReturnValue(protocol);
    return renderToStaticMarkup(createElement(OnlineComicReader, {
      visible: true,
      book: { id: `book-${protocol}`, title: '测试漫画' },
      source: { id: `src-${protocol}` },
      onClose: vi.fn(),
      onToggleFollow: vi.fn(),
    } as unknown as OnlineComicReaderProps));
  };

  try {
    mockRenderModalChildren = true;
    const zaimanhuaHtml = renderHtmlForProtocol('zaimanhua_api');
    expect(zaimanhuaHtml).not.toContain('comic-topbar-quality-pill');
    expect(zaimanhuaHtml).toContain('追漫');

    const mangaDexHtml = renderHtmlForProtocol('mangadex_v5');
    expect(mangaDexHtml).toContain('comic-topbar-quality-pill');
    expect(mangaDexHtml).toContain('高清');

    const pepperCarrotHtml = renderHtmlForProtocol('peppercarrot_json');
    expect(pepperCarrotHtml).toContain('comic-topbar-quality-pill');
  } finally {
    mockRenderModalChildren = false;
    mockDetectComicPreviewProtocol.mockReturnValue('comic_rss');
    vi.unstubAllGlobals();
  }
});
