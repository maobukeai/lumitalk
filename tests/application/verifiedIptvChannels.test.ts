import { describe, expect, it } from 'vitest';
import { CURATED_VIDEO_SOURCE_PRESETS, getCuratedPresetsByMediaKind } from '../../src/content/curatedBookSources';
import { parseM3uPlaylist } from '../../src/infrastructure/video/m3uPlaylistClient';
import { getVerifiedIptvChannels } from '../../src/infrastructure/video/verifiedIptvChannels';

const taiwan = new URL('https://iptv-org.github.io/iptv/countries/tw.m3u');

describe('verified curated IPTV quality', () => {
  it('projects only the exact reviewed channel and labels it from the measured track', () => {
    const [tvgId, url] = getVerifiedIptvChannels(taiwan)!.find((track) => track[3] === 720)!;
    const playlist = [
      '#EXTM3U',
      `#EXTINF:-1 tvg-id="${tvgId}" group-title="Replacement",Same ID (4K)`,
      'https://new-stream.example.com/watch.m3u8',
      '#EXTINF:-1 tvg-id="wrong-id" group-title="Imitation",Same URL (1080p)',
      url,
      `#EXTINF:-1 tvg-id="${tvgId}" group-title="General",Verified Station 4K (2160p)`,
      url,
    ].join('\n');

    const catalog = parseM3uPlaylist(playlist, taiwan, { query: '720p' });
    expect(catalog.total).toBe(1);
    expect(catalog.categories?.map((category) => category.label)).toEqual(['General']);
    expect(catalog.items[0]).toMatchObject({ title: 'Verified Station', remarks: '直播 · 720p' });
    expect(catalog.items[0]?.lines[0]?.episodes[0]?.url).toBe(url);
    expect(parseM3uPlaylist(playlist, taiwan, { page: 2 }).items).toEqual([]);
    expect(parseM3uPlaylist(playlist, taiwan, { query: '2160p' }).items).toEqual([]);
    expect(parseM3uPlaylist(playlist, taiwan, { query: '4K' }).items).toEqual([]);

    const custom = parseM3uPlaylist(playlist, new URL('https://user.example.com/private.m3u'));
    expect(custom.total).toBe(2);
    expect(custom.items[0]).toMatchObject({ title: 'Same ID (4K)', remarks: '直播 · 4K' });
  });

  it('keeps each curated public IPTV preset tied to enough measured HD channels', () => {
    const presets = CURATED_VIDEO_SOURCE_PRESETS.filter((preset) =>
      preset.videoProtocol === 'm3u_iptv' && preset.adapterStatus === 'ready');
    expect(presets.length).toBeGreaterThan(0);
    for (const preset of presets) {
      const channels = getVerifiedIptvChannels(new URL(preset.catalogUrl)) ?? [];
      expect(channels.length, preset.id).toBeGreaterThanOrEqual(3);
      expect(preset.videoQuality, preset.id).toMatch(/^(hd|premium)$/);
      for (const [, stream, width, height] of channels) {
        const premium = preset.videoQuality === 'premium';
        expect(new URL(stream).protocol).toBe('https:');
        expect(Math.max(width, height)).toBeGreaterThanOrEqual(premium ? 1920 : 1280);
        expect(Math.min(width, height)).toBeGreaterThanOrEqual(premium ? 1080 : 720);
      }
    }
  });

  it('exposes 4K only for market playlists with a 2160p track and keeps retired lists out of discovery', () => {
    const discovery = getCuratedPresetsByMediaKind('video');
    const uhd = discovery.filter((preset) => preset.videoResolutions?.includes('4K'));
    expect(uhd.map((preset) => preset.id)).toEqual(['iptv-cn-public']);
    const china = new URL(uhd[0]!.catalogUrl);
    const [id, stream] = getVerifiedIptvChannels(china)!.find(([, , w, h]) => w >= 3840 && h >= 2160)!;
    const text = `#EXTM3U\n#EXTINF:-1 tvg-id="${id}",Guizhou TV (720p)\n${stream}`;
    const catalog = parseM3uPlaylist(text, china, { query: '2160p' });
    expect(catalog.items[0]).toMatchObject({ title: '贵州卫视', verifiedLiveResolution: '4K', remarks: '直播 · 4K · HEVC' });
    expect(parseM3uPlaylist(text, china, { query: '720p' }).items).toHaveLength(0);
    expect(discovery.some((preset) => preset.id === 'iptv-animation' || preset.id === 'iptv-tw-public')).toBe(false);
  });
});
