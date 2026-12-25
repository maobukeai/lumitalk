import { describe, expect, it } from 'vitest';
import {
  buildReadingBreakdownItems,
  buildReadingBreakdownSummary,
  resolveBackupAudioSummary,
} from '../../src/components/settingsDataVaultLogic';

describe('settingsDataVaultLogic 方案 A 朝霞冰透数据金库纯逻辑', () => {
  it('按优先级生成紧凑单行明细摘要与完整 6 项明细表', () => {
    const stats = {
      books: 3,
      bookmarks: 1,
      notes: 1,
      favorites: 1,
      interests: 1,
      covers: 3,
    };
    expect(buildReadingBreakdownSummary(stats)).toBe(
      '含 3 本在读 · 1 笔记 · 1 收藏 · 3 封面'
    );
    expect(buildReadingBreakdownItems(stats)).toEqual([
      { id: 'books', label: '阅读进度', value: '3 本' },
      { id: 'bookmarks', label: '章节书签', value: '1 处' },
      { id: 'notes', label: '划线笔记', value: '1 条' },
      { id: 'favorites', label: '收藏回复', value: '1 条' },
      { id: 'interests', label: '兴趣偏好', value: '1 项' },
      { id: 'covers', label: '已保存封面', value: '3 本' },
    ]);

    expect(
      buildReadingBreakdownSummary({
        books: 0,
        bookmarks: 0,
        notes: 0,
        favorites: 0,
        interests: 0,
        covers: 0,
      })
    ).toBe('阅读进度、笔记、收藏等 6 项明细');
  });

  it('录音为 0 时自动隐藏录音区块，有录音时清晰提示迁移与轻量切换', () => {
    expect(
      resolveBackupAudioSummary(
        { embeddedAudioCount: 0, localOnlyAudioCount: 0, preferLight: false },
        true,
        null,
        ''
      )
    ).toEqual({
      hasAudio: false,
      totalAudioCount: 0,
      title: '',
      subtitle: '',
      useWarmAccent: false,
    });

    const withAudio = resolveBackupAudioSummary(
      { embeddedAudioCount: 3, localOnlyAudioCount: 1, preferLight: false },
      true,
      true,
      '约 4.2 MB'
    );
    expect(withAudio).toMatchObject({
      hasAudio: true,
      totalAudioCount: 4,
      title: '备份包含 4 条通话录音',
      useWarmAccent: true,
    });
    expect(withAudio.subtitle).toContain('3 条随文件迁移');
    expect(withAudio.subtitle).toContain('1 条仅原设备可用');

    const lightMode = resolveBackupAudioSummary(
      { embeddedAudioCount: 3, localOnlyAudioCount: 0, preferLight: true },
      false,
      null,
      ''
    );
    expect(lightMode.useWarmAccent).toBe(false);
    expect(lightMode.subtitle).toContain('已默认选轻量备份');
  });
});
