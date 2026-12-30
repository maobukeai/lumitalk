import { createRequire } from 'node:module';
import { createElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { VideoQualityPanel } from '../../src/components/video/VideoQualityPanel';
import { nativeQualityChoices, webQualityChoices } from '../../src/components/video/videoQuality';

const { renderToStaticMarkup } = createRequire(import.meta.url)('react-dom/server') as {
  renderToStaticMarkup: (node: ReactNode) => string;
};
const state = vi.hoisted(() => ({ platform: { OS: 'web' }, enhanced: false }));
const handlers = new Map<string, () => void>();
vi.mock('react-native', () => ({
  Platform: state.platform,
  StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
  Text: ({ children }: { children: ReactNode }) => createElement('span', null, children),
  View: ({ children }: { children: ReactNode }) => createElement('div', null, children),
  Pressable: ({ testID, children, onPress }: { testID: string; children: ReactNode; onPress: () => void }) => {
    handlers.set(testID, onPress);
    return createElement('button', { 'data-testid': testID }, children);
  },
}));
vi.mock('../../src/components/SwitchIndicator', () => ({ SwitchControl: () => null }));
vi.mock('../../src/components/video/useVideoEnhancement', () => ({
  canEnhanceVideo: () => true,
  useVideoEnhancement: () => [state.enhanced, vi.fn()],
  useAnimeUpscale: () => [false, vi.fn()],
}));

const levels = [{ width: 1920, height: 804, bitrate: 6_000_000 }, { width: 1280, height: 544, bitrate: 2_000_000 }];

it('单档仅显示真实宽高并提供已下载与在线之间的切换', () => {
  const onSwitchSource = vi.fn();
  const html = renderToStaticMarkup(createElement(VideoQualityPanel, {
    controls: { ready: true, resolution: levels[0], mediaFormat: 'progressive' },
    local: true, onSwitchSource, preference: 'auto', onSelect: vi.fn(),
  }));
  expect(html).toContain('1920 × 804');
  expect(html).not.toContain('1080P');
  expect(html).not.toContain('video-quality-highest');
  expect(html).toContain('切到在线');
  handlers.get('video-switch-saved-source')?.();
  expect(onSwitchSource).toHaveBeenCalledOnce();
});

it('网页选最高档后仍展示正在播放的分辨率，只有启用增强后才出现动漫超分', () => {
  state.platform.OS = 'web';
  const onSelect = vi.fn();
  const render = () => renderToStaticMarkup(createElement(VideoQualityPanel, {
    controls: { ready: true, resolution: levels[1], mediaFormat: 'hls',
      enhancementStatus: '细节增强 · 输出 944 × 531',
      quality: { mode: 'level', choices: webQualityChoices(levels), bitrate: 2_000_000 } },
    preference: 'highest', onSelect,
  }));
  state.enhanced = false;
  expect(render()).not.toContain('动漫超分');
  expect(render()).toContain('已关闭 · 使用原画');
  expect(render()).not.toContain('自动暂停');
  state.enhanced = true;
  const html = render();
  expect(html).toContain('动漫超分');
  expect(html).toContain('1280 × 544');
  expect(html).toContain('输出 944 × 531');
  expect(html).toContain('标称 2 Mbps');
  handlers.get('video-quality-highest')?.();
  handlers.get('video-quality-auto')?.();
  expect(onSelect.mock.calls).toEqual([['highest'], ['auto']]);
});

it('原生端展示分辨率上限，弱网提示保留，隐藏网页专属开关', () => {
  state.platform.OS = 'android';
  state.enhanced = true;
  const html = renderToStaticMarkup(createElement(VideoQualityPanel, {
    controls: { ready: true, resolution: levels[0], mediaFormat: 'hls',
      quality: { mode: 'limit', choices: nativeQualityChoices(levels.map(size => ({ size })), false) } },
    preference: 'auto', onSelect: vi.fn(),
  }));
  expect(html).toContain('分辨率上限');
  expect(html).toContain('网络慢时仍可降档');
  expect(html).toContain('播放稳定后按需增强');
  expect(html).not.toContain('动漫超分');
});
