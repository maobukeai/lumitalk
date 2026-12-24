import { act, createElement, type ReactNode } from 'react';
import { createRequire } from 'node:module';
import { it, expect, vi } from 'vitest';
import {
  OnlineComicReader, type OnlineComicReaderProps, type OnlineComicProgressPayload,
} from '../../src/components/reader/OnlineComicReader';

// 让 React 执行实际组件和所有 effect，仅替代原生视图、图片和请求。
vi.mock('react-native', () => ({
  ActivityIndicator: 'div', Image: 'img', Modal: () => null, Platform: { OS: 'android' },
  Pressable: 'button', ScrollView: 'div', Text: 'span', TextInput: 'input', View: 'div',
  StyleSheet: { create: (x: unknown) => x, absoluteFill: {}, hairlineWidth: 1 },
}));
vi.mock('react-native-safe-area-context', async () => ({
  SafeAreaInsetsContext: (await import('react')).createContext(null),
}));
vi.mock('react-native-svg', () => ({ default: 'svg', Circle: 'circle', Line: 'line', Rect: 'rect', Path: 'path' }));
vi.mock('../../src/components/Icons', () => ({
  BackIcon: 'i', CheckIcon: 'i', ChevronIcon: 'i', PlusIcon: 'i', RefreshIcon: 'i', SearchIcon: 'i',
}));
vi.mock('../../src/components/FrostedGlassBackdrop', async () => ({
  FrostedBlurTarget: 'div', FrostedGlassBackdrop: 'div',
  FrostedBlurTargetContext: (await import('react')).createContext(null),
}));
vi.mock('../../src/components/ScreenShell', () => ({ useResponsiveLayout: () => ({ width: 360, height: 800 }) }));
vi.mock('../../src/components/reader/ComicPageNavigator', () => ({ ComicPageNavigator: 'div' }));
vi.mock('../../src/infrastructure/storage/nativePrefsStorage', () => ({ getNativePrefsStorage: () => null }));
vi.mock('../../src/infrastructure/bookSource/manwaImageDecoder', () => ({ decodeManwaImage: vi.fn() }));
vi.mock('../../src/infrastructure/bookSource/comicPreviewClient', () => ({
  detectComicPreviewProtocol: () => 'comic_rss',
  fetchComicChapterPreviewList: async ({ book }: { book: { id: string } }) => {
    if (book.id === 'B') throw new Error('第二本目录暂时加载失败');
    return { chapters: [{ id: 'A-1', title: 'A的第一话', index: 0 }] };
  },
  resolveOnlineComicChapterPages: async () => [{ index: 0 }, { index: 1 }],
}));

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
