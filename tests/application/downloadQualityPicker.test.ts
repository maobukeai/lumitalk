import { createRequire } from 'node:module';
import { act, createElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { EpisodeDownloads } from '../../src/components/downloads/DownloadPicker';
import type { VideoTarget } from '../../src/infrastructure/offline/requests';

const press = new Map<string, () => void>();
const selection = new Map<string, boolean>();
const enqueue = vi.fn(async (_requests: unknown[]) => 1);
vi.mock('react-native', () => ({
  StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
  View: ({ children }: { children: ReactNode }) => children,
  Text: () => null,
  Pressable: ({ testID, onPress, accessibilityState }: {
    testID?: string; onPress: () => void; accessibilityState?: { checked?: boolean };
  }) => {
    if (testID) {
      press.set(testID, onPress);
      selection.set(testID, !!accessibilityState?.checked);
    }
    return null;
  },
}));
vi.mock('../../src/components/Icons', () => ({
  CheckIcon: () => null, ChevronIcon: () => null, DownloadIcon: () => null, RefreshIcon: () => null,
}));
vi.mock('../../src/components/useAppTheme', () => ({ useAppTheme: () => ({}) }));
vi.mock('../../src/theme/tokens', () => ({ getAppPalette: () => ({}) }));
vi.mock('../../src/components/downloads/useDownloads', () => ({ useDownloads: () => ({ rows: new Map() }) }));
vi.mock('../../src/infrastructure/offline/queue', () => ({
  mediaDownloads: { enqueue: (requests: unknown[]) => enqueue(requests) },
}));
vi.mock('../../src/infrastructure/offline/requests', () => ({
  episodeRequest: (_target: unknown, index: number, options: unknown) => ({
    part: { kind: 'video', partId: String(index) }, options,
  }),
}));

it('切换下载偏好会传给下一次提交的任务，单文件与纯离线不提供选档', async () => {
  const { createRoot } = createRequire(import.meta.url)('react-dom/client') as {
    createRoot: (container: unknown) => { render(node: ReactNode): void; unmount(): void };
  };
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
  const root = createRoot({ nodeType: 1, tagName: 'DIV', addEventListener: vi.fn(),
    ownerDocument: { nodeType: 9, addEventListener: vi.fn(), defaultView: window } });
  const render = (contentType: 'hls' | 'progressive', offlineOnly = false) => act(async () => {
    press.clear();
    const line = { id: 'one', label: '线路 1', episodes: [{ id: '1', title: '第一集', contentType, url: '' }] };
    const target: VideoTarget = { line, sourceId: 'demo', video: {
      id: 'sample', title: '样片', lines: [line], rating: 'general', category: null, posterUrl: null,
      description: null, remarks: null, year: null, updatedAt: null,
    } };
    root.render(createElement(EpisodeDownloads, { target, current: 0, dark: false, offlineOnly, local: false }));
  });
  try {
    await render('hls');
    expect(selection.get('download-quality-best')).toBe(true);
    await act(async () => press.get('download-quality-720')!());
    expect(selection.get('download-quality-720')).toBe(true);
    await act(async () => press.get('download-current')!());
    expect(enqueue).toHaveBeenCalledWith([expect.objectContaining({ options: { quality: '720' } })]);
    await render('progressive');
    expect(press.has('download-quality-best')).toBe(false);
    await render('hls', true);
    expect(press.has('download-quality-best')).toBe(false);
    expect(press.has('download-current')).toBe(false);
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
