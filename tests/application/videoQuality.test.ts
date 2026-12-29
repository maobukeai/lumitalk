import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseHlsVideoLevel, selectBestHlsLevel, selectHdHlsLevels } from '../../src/infrastructure/video/videoResolution';
import { planHls } from '../../src/infrastructure/offline/hls';
import { savedVideoQuality, type SavedMedia } from '../../src/infrastructure/offline/model';
import { prefetchNextEpisodeManifest, clearPrefetchCacheForTest } from '../../src/components/video/videoPlaybackTuning';

const root = 'https://media.example.org/';
const master = [
  '#EXTM3U',
  '#EXT-X-STREAM-INF:RESOLUTION=720x1280,BANDWIDTH=1500000,CODECS="avc1.4d401f,mp4a.40.2"',
  'low.m3u8',
  '#EXT-X-STREAM-INF:RESOLUTION=1080x1920,BANDWIDTH=4900000,AVERAGE-BANDWIDTH=1900000,CODECS="avc1.640028"',
  'peaky.m3u8',
  '#EXT-X-STREAM-INF:RESOLUTION=1080x1920,BANDWIDTH=4100000,AVERAGE-BANDWIDTH=3000000,CODECS="mp4a.40.2,avc1.640028"',
  'high.m3u8',
  '#EXT-X-STREAM-INF:BANDWIDTH=8600000,RESOLUTION=2160x3840,CODECS="mp4a.40.2,hvc1.1.6.L153.B0",FRAME-RATE=59.94',
  'ultra.m3u8',
].join('\n');
const mediaPlaylist = '#EXTM3U\n#EXT-X-TARGETDURATION:1\n#EXTINF:1,\nclip.ts\n#EXT-X-ENDLIST\n';
const levels = master.split('\n').filter(line => line.startsWith('#EXT-X-')).map(parseHlsVideoLevel);

function source(data = master) {
  return vi.fn(async (url: string) => ({ url, text: url === root + 'master.m3u8' ? data : mediaPlaylist }));
}

afterEach(() => {
  clearPrefetchCacheForTest();
  vi.unstubAllGlobals();
});

describe('HLS 画质与设备能力', () => {
  it('识别音频排在前面的 HEVC，剔除不可解码档，保留更高平均码率的 1080p', () => {
    expect(levels[3]).toMatchObject({ width: 2160, height: 3840, videoCodec: 'hvc1.1.6.L153.B0', frameRate: 59.94 });
    expect(selectBestHlsLevel(levels)).toBe(3);
    vi.stubGlobal('MediaSource', { isTypeSupported: (mime: string) => mime.includes('avc1') });
    expect(selectBestHlsLevel(levels)).toBe(2);
    expect(selectHdHlsLevels(levels)).toEqual({ remove: [3], start: 2 });
    expect(selectBestHlsLevel([{ width: 0, height: 0 }, { width: NaN, height: 300 }])).toBeNull();
  });

  it('自动模式在省流与弱网下保留降级，高画质和离线不受临时网络状态影响', () => {
    const ladder = [
      { width: 360, height: 640, bitrate: 400000 },
      { width: 480, height: 854, bitrate: 900000 },
      ...levels,
    ];
    vi.stubGlobal('navigator', { connection: { effectiveType: '3g' } });
    expect(selectBestHlsLevel(ladder)).toBe(1);
    vi.stubGlobal('navigator', { connection: { saveData: true } });
    expect(selectBestHlsLevel(ladder)).toBe(0);
    expect(selectBestHlsLevel(ladder, { limited: false })).toBe(5);
    expect(selectBestHlsLevel(ladder, { limited: false, targetHeight: 720 })).toBe(2);
    expect(selectBestHlsLevel(ladder, { limited: false, targetHeight: 240 })).toBe(0);
  });

  it('下一集预热使用与播放相同的高码率可播档', async () => {
    vi.stubGlobal('MediaSource', { isTypeSupported: (mime: string) => mime.includes('avc1') });
    const fetch = vi.fn(async (url: string) => new Response(url.endsWith('master.m3u8') ? master : mediaPlaylist));
    vi.stubGlobal('fetch', fetch);
    await prefetchNextEpisodeManifest(root + 'master.m3u8', { preconnectOnlySegments: true });
    expect(fetch.mock.calls.map(call => call[0])).toEqual([root + 'master.m3u8', root + 'high.m3u8']);
  });

  it.each([
    ['best', 'ultra.m3u8', '2160×3840 · HEVC'],
    ['compatible', 'high.m3u8', '1080×1920 · AVC'],
    ['1080', 'high.m3u8', '1080×1920 · AVC'],
    ['720', 'low.m3u8', '720×1280 · AVC'],
  ] as const)('保存 %s 档，仅保存实际选择的尺寸与编码', async (quality, url, expected) => {
    vi.stubGlobal('navigator', { connection: { saveData: true } });
    const load = source();
    const plan = await planHls(root + 'master.m3u8', load, { quality, supports: async () => true });
    expect(load.mock.calls.map(call => call[0])).toEqual([root + 'master.m3u8', root + url]);
    expect(savedVideoQuality({ videoQuality: plan.videoQuality } as SavedMedia)).toBe(expected);
    expect(JSON.stringify(plan.videoQuality)).not.toContain('m3u8');
    expect(savedVideoQuality()).toBe('');
  });

  it('未确认硬件支持时，不会保存只有音频在前的 4K AV1 版本', async () => {
    const av1 = master.replace('hvc1.1.6.L153.B0', 'av01.0.13M.08');
    const load = source(av1);
    const plan = await planHls(root + 'master.m3u8', load);
    expect(plan.videoQuality).toEqual({ width: 1080, height: 1920, codec: 'AVC', bitrate: 3000000 });
    const one = source('#EXTM3U\n' + av1.split('\n').slice(-2).join('\n'));
    await expect(planHls(root + 'master.m3u8', one)).rejects.toThrow('未确认本机');
    expect(one).toHaveBeenCalledOnce();
  });

  it('浏览器同时检查封装、尺寸、帧率和流畅度，单档清单不伪造分辨率', async () => {
    const decodingInfo = vi.fn(async ({ video }) => ({ supported: true, smooth: video.framerate < 50 }));
    vi.stubGlobal('document', {});
    vi.stubGlobal('navigator', { mediaCapabilities: { decodingInfo } });
    vi.stubGlobal('MediaSource', { isTypeSupported: () => true });
    const plan = await planHls(root + 'master.m3u8', source());
    expect(decodingInfo).toHaveBeenCalledWith(expect.objectContaining({
      type: 'media-source', video: expect.objectContaining({ framerate: 59.94, height: 3840 }),
    }));
    expect(plan.videoQuality?.codec).toBe('AVC');
    const single = await planHls(root + 'main.m3u8', source());
    expect(single.videoQuality).toBeUndefined();
  });
});
