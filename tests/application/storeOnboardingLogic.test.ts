import { describe, expect, it } from 'vitest';
import {
  buildOnboardingPresetDisplay,
  getOnboardingChannelCopy,
  sanitizeOnboardingDescription,
} from '../../src/components/store/storeOnboardingLogic';

describe('storeOnboardingLogic 方案 A 频道空源引导逻辑', () => {
  it('为影视/短剧/漫画三频道返回正确的标题、副标与珊瑚橙强调色标识', () => {
    const video = getOnboardingChannelCopy('video');
    const drama = getOnboardingChannelCopy('drama');
    const comic = getOnboardingChannelCopy('comic');

    expect(video.title).toBe('开启在线影视');
    expect(video.isCoral).toBe(false);
    expect(video.extraActionLabel).toBeNull();

    expect(drama.title).toBe('开启在线短剧');
    expect(drama.isCoral).toBe(true);
    expect(drama.marketLabel).toBe('浏览全部精选剧源');

    expect(comic.title).toBe('开启在线追漫');
    expect(comic.isCoral).toBe(false);
    expect(comic.extraActionLabel).toBe('导入本地 CBZ 漫画');
  });

  it('将已知影视/短剧/漫画预设提炼为通俗易读的标题、场景短句、画质标签与语义图标', () => {
    const vod = buildOnboardingPresetDisplay(
      {
        id: '360zy-vod',
        name: '360 影视资源',
        description: '独立 CDN (maowushi)，抽查 3/5 达 1920×1080（0 标清，2 条超时）。',
        tags: ['中文影视', '采集接口'],
        videoProtocol: 'mac_cms',
        videoResolutions: ['1080p'],
        categoryId: 'video_cn_vod',
      },
      0,
      'video'
    );
    expect(vod.isPrimary).toBe(true);
    expect(vod.badge).toBe('首选推荐');
    expect(vod.icon).toBe('film');
    expect(vod.shortDesc).not.toMatch(/CDN|maowushi|超时|抽查/);
    expect(vod.tags).toEqual(['1080P 全高清', '院线 · 剧集']);

    const iptv = buildOnboardingPresetDisplay(
      {
        id: 'iptv-cn-public',
        name: 'IPTV-org 电视直播',
        description: '汇集中国/中文公共/台湾电视已核验的真 4K（贵州卫视 4K HEVC）/ 1080p 直播频道。',
        tags: ['中国电视', '真 4K'],
        videoProtocol: 'm3u_iptv',
        categoryId: 'video_live_tv',
      },
      2,
      'video'
    );
    expect(iptv.isPrimary).toBe(false);
    expect(iptv.name).toBe('IPTV 电视直播');
    expect(iptv.badge).toBe('4K 直播');
    expect(iptv.icon).toBe('tv');

    const comic = buildOnboardingPresetDisplay(
      {
        id: 'zaimanhua-guoman',
        name: '再漫画 内地国漫',
        description: '再漫画内地国漫分类（zone=2308），原图直连无防盗链。',
        tags: ['简体中文', '国漫'],
        categoryId: 'comic_mainland',
      },
      0,
      'comic'
    );
    expect(comic.badge).toBe('首选国漫');
    expect(comic.icon).toBe('book');
    expect(comic.shortDesc).not.toContain('zone=');
  });

  it('对未知未来预设自动清洗工程调试术语并回退至简洁可读短句与标签', () => {
    const cleaned = sanitizeOnboardingDescription(
      '独立 CDN (demo.example.com)，抽查 4/5 达 1080p；注：高峰期实测 45 KB/s。'
    );
    expect(cleaned).toBe('精选实测可用，一键启用即可浏览。');

    const custom = buildOnboardingPresetDisplay(
      {
        id: 'custom-drama-test',
        name: '新锐短剧源',
        description: '热门古装甜宠短剧合集（acao=*），全集免费直看。',
        tags: ['每日更新', '高峰偏慢', '竖屏'],
        videoProtocol: 'mac_cms',
        videoResolutions: ['1080p'],
        categoryId: 'drama_hot',
      },
      1,
      'drama'
    );
    expect(custom.isPrimary).toBe(false);
    expect(custom.badge).toBeNull();
    expect(custom.shortDesc).toBe('热门古装甜宠短剧合集，全集免费直看。');
    expect(custom.tags).toEqual(['1080P 竖屏', '每日更新']);
  });
});
