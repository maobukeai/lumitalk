import { describe, expect, it } from 'vitest';
import {
  extractReleaseHighlights,
  resolveUpdateBrandStyle,
  resolveUpdatePrimaryAction,
} from '../../src/components/appUpdateModalLogic';
import type { UiPreset } from '../../src/domain/types';

describe('appUpdateModalLogic 更新弹窗方案 A 纯函数逻辑', () => {
  it('resolveUpdateBrandStyle 完整支持全部 6 套内置品牌图标并与深浅色主题联动', () => {
    const allIcons: readonly UiPreset[] = [
      'iris',
      'classic',
      'mint',
      'sky',
      'coral',
      'twilight',
    ];
    const expectedNames: Record<UiPreset, string> = {
      iris: '星光翻页',
      classic: '书页朝阳',
      mint: '薄荷新叶',
      sky: '晴空书页',
      coral: '晚霞流光',
      twilight: '星夜之书',
    };

    for (const icon of allIcons) {
      const light = resolveUpdateBrandStyle(icon, false);
      const dark = resolveUpdateBrandStyle(icon, true);

      expect(light.icon).toBe(icon);
      expect(light.iconName).toBe(expectedNames[icon]);
      expect(dark.iconName).toBe(expectedNames[icon]);
      expect(light.hasSpark).toBe(icon !== 'classic' && icon !== 'mint');
      expect(light.eyeY).toBeGreaterThanOrEqual(95);
      expect(light.medallionBg).not.toBe(dark.medallionBg);
      expect(light.primaryAccent).not.toBe(dark.primaryAccent);
    }
  });

  it('extractReleaseHighlights 从完整 Markdown 自动提炼 3 条结构化要点并保留可展开完整明细', () => {
    const md = `# 晴语版本记录

## 5.20.0

2026-12-27 发布。Android 包名为 \`com.lumitalk.app\`，版本码为 \`52000\`。

### 响应式布局与全端交互动效升级

- **视口自适应与滑动指示器**：全面升级多标签页与滑动手感，支持 6 套主题图标联动。
- **共享请求池与播放预热**：大幅缩短首帧耗时，切剧不卡顿。
- **阅读器选区与磨砂质感**：精确选区几何对齐，支持离线 WebView 与网页一致排版。
- **额外细节修复**：修复若干边界条件问题。`;

    const parsed = extractReleaseHighlights(md, 3);
    expect(parsed.highlights).toHaveLength(3);
    expect(parsed.highlights[0]).toMatchObject({
      title: '视口自适应与滑动指示器',
      tone: 'primary',
    });
    expect(parsed.highlights[1]).toMatchObject({
      title: '共享请求池与播放预热',
      tone: 'warm',
    });
    expect(parsed.highlights[2]).toMatchObject({
      title: '阅读器选区与磨砂质感',
      tone: 'primary',
    });
    expect(parsed.hasExtraDetails).toBe(true);
    expect(parsed.fullNotes).toContain('额外细节修复');
  });

  it('extractReleaseHighlights 空文案时回退为友好默认要点', () => {
    const parsed = extractReleaseHighlights('   ');
    expect(parsed.highlights).toHaveLength(1);
    expect(parsed.highlights[0]?.title).toBe('功能优化与问题修复');
    expect(parsed.hasExtraDetails).toBe(false);
  });

  it('resolveUpdatePrimaryAction 覆盖空闲、下载中流体进度、SHA-256 校验就绪、权限拦截与异常全状态机', () => {
    // 1. 发现新版本（应用内可下载）
    const idle = resolveUpdatePrimaryAction({
      downloadStatus: 'idle',
      downloadProgress: null,
      isDesktop: false,
      targetPlatform: 'android',
      isInAppDownload: true,
      hasCachedPackage: false,
      checksumVerified: false,
      targetVersion: '5.20.0',
    });
    expect(idle.label).toBe('立即更新 v5.20.0');
    expect(idle.fillPercent).toBe(0);
    expect(idle.showCancel).toBe(false);
    expect(idle.medallionMode).toBe('idle');
    expect(idle.iconKind).toBe('download');

    // 2. 加速下载中（原地变形进度条）
    const downloading = resolveUpdatePrimaryAction({
      downloadStatus: 'downloading',
      downloadProgress: {
        bytesWritten: 26 * 1024 * 1024,
        totalBytes: 42 * 1024 * 1024,
        percent: 62,
        speedBps: 8.4 * 1024 * 1024,
        sourceLabel: 'gh-proxy 加速',
      },
      isDesktop: false,
      targetPlatform: 'android',
      isInAppDownload: true,
      hasCachedPackage: false,
      checksumVerified: false,
      targetVersion: '5.20.0',
    });
    expect(downloading.label).toBe('正在加速下载 62%');
    expect(downloading.fillPercent).toBe(62);
    expect(downloading.showCancel).toBe(true);
    expect(downloading.medallionMode).toBe('downloading');
    expect(downloading.liveMeta).toContain('8.4 MB/s');
    expect(downloading.liveMeta).toContain('gh-proxy 加速');

    // 3. Android 下载完成且通过 SHA-256 校验
    const readyAndroid = resolveUpdatePrimaryAction({
      downloadStatus: 'downloaded',
      downloadProgress: null,
      isDesktop: false,
      targetPlatform: 'android',
      isInAppDownload: true,
      hasCachedPackage: true,
      checksumVerified: true,
      targetVersion: '5.20.0',
    });
    expect(readyAndroid.label).toBe('SHA-256 已验 · 立即安装');
    expect(readyAndroid.medallionMode).toBe('ready');
    expect(readyAndroid.iconKind).toBe('check');

    // 4. Desktop 下载完成且通过 SHA-256 校验
    const readyDesktop = resolveUpdatePrimaryAction({
      downloadStatus: 'downloaded',
      downloadProgress: null,
      isDesktop: true,
      targetPlatform: 'desktop-windows',
      isInAppDownload: true,
      hasCachedPackage: true,
      checksumVerified: true,
      targetVersion: '5.20.0',
    });
    expect(readyDesktop.label).toBe('SHA-256 已验 · 安装并重启');
    expect(readyDesktop.medallionMode).toBe('ready');

    // 5. Android 缺少未知来源安装权限
    const perm = resolveUpdatePrimaryAction({
      downloadStatus: 'permission_required',
      downloadProgress: null,
      isDesktop: false,
      targetPlatform: 'android',
      isInAppDownload: true,
      hasCachedPackage: true,
      checksumVerified: true,
      targetVersion: '5.20.0',
    });
    expect(perm.label).toBe('去开启安装权限');
    expect(perm.medallionMode).toBe('error');
    expect(perm.iconKind).toBe('warn');

    // 6. Web 端仅跳转发布页
    const webExt = resolveUpdatePrimaryAction({
      downloadStatus: 'idle',
      downloadProgress: null,
      isDesktop: false,
      targetPlatform: 'web',
      isInAppDownload: false,
      hasCachedPackage: false,
      checksumVerified: false,
      targetVersion: '5.20.0',
    });
    expect(webExt.label).toBe('前往 GitHub 发布页');
    expect(webExt.iconKind).toBe('external');
  });
});
