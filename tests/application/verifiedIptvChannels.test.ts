import { afterEach, describe, expect, it, vi } from 'vitest';
import { CURATED_VIDEO_SOURCE_PRESETS, getCuratedPresetsByMediaKind } from '../../src/content/curatedBookSources';
import {
  clearM3uPlaylistCache,
  fetchM3uCatalog,
  IPTV_UNIFIED_CATALOG_URL,
  IPTV_UNIFIED_SECTIONS,
  parseM3uPlaylist,
} from '../../src/infrastructure/video/m3uPlaylistClient';
import { getVerifiedIptvChannels } from '../../src/infrastructure/video/verifiedIptvChannels';

const taiwan = new URL('https://iptv-org.github.io/iptv/countries/tw.m3u');

afterEach(() => {
  clearM3uPlaylistCache();
  vi.useRealTimers();
});

function singleVerifiedChannel(catalogUrl: string) {
  const [id, stream] = getVerifiedIptvChannels(new URL(catalogUrl))![0]!;
  return new Response(`#EXTM3U\n#EXTINF:-1 tvg-id="${id}",${id}\n${stream}`);
}

describe('verified curated IPTV quality', () => {
  it('returns working groups before the overall timeout and retries only a missing section on refresh', async () => {
    vi.useFakeTimers();
    const [slowUrl, slowLabel] = IPTV_UNIFIED_SECTIONS[1]!;
    let recovered = false;
    let timedOutSignal: AbortSignal | null | undefined;
    const fetchImpl = vi.fn(async (url: string, options?: RequestInit) => {
      if (url === slowUrl && !recovered) {
        timedOutSignal = options?.signal;
        // Some transports ignore abort. The section deadline must still settle.
        return new Promise<Response>(() => {});
      }
      if (url === IPTV_UNIFIED_CATALOG_URL || url === slowUrl) return singleVerifiedChannel(url);
      return new Response('#EXTM3U\n');
    });

    const partial = fetchM3uCatalog({ catalogUrl: IPTV_UNIFIED_CATALOG_URL, fetchImpl });
    let returned = false;
    void partial.then(() => { returned = true; });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(returned).toBe(true);
    const partialCatalog = await partial;
    expect(partialCatalog.categories?.map((category) => category.label)).toEqual(['中国电视']);
    expect(partialCatalog.unavailableSections).toEqual([slowLabel]);
    expect(partialCatalog.nextPage).toBeNull();
    expect(timedOutSignal?.aborted).toBe(true);

    recovered = true;
    const refreshed = await fetchM3uCatalog({ catalogUrl: IPTV_UNIFIED_CATALOG_URL, fetchImpl });
    expect(refreshed.categories?.map((category) => category.label)).toEqual(['中国电视', slowLabel]);
    expect(refreshed.total).toBe(2);
    expect(refreshed.unavailableSections).toBeUndefined();
    expect(fetchImpl.mock.calls.filter(([url]) => url === IPTV_UNIFIED_CATALOG_URL)).toHaveLength(1);
    expect(fetchImpl.mock.calls.filter(([url]) => url === slowUrl)).toHaveLength(2);
  });

  it('propagates caller cancellation to every pending unified section', async () => {
    const caller = new AbortController();
    const signals: AbortSignal[] = [];
    const fetchImpl = vi.fn(async (_url: string, options?: RequestInit) => {
      if (options?.signal) signals.push(options.signal);
      return new Promise<Response>(() => {});
    });
    const pending = fetchM3uCatalog({
      catalogUrl: IPTV_UNIFIED_CATALOG_URL,
      fetchImpl,
      signal: caller.signal,
    });
    const cancelled = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    caller.abort();
    await cancelled;
    expect(signals).toHaveLength(IPTV_UNIFIED_SECTIONS.length);
    expect(signals.every((signal) => signal.aborted)).toBe(true);
  });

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
    expect(custom.unavailableSections).toBeUndefined();
    expect(custom.items[0]).toMatchObject({ title: 'Same ID (4K)', remarks: '直播 · 4K' });
  });

  it('keeps each curated public IPTV preset tied to enough measured HD channels', () => {
    const presets = CURATED_VIDEO_SOURCE_PRESETS.filter((preset) =>
      preset.videoProtocol === 'm3u_iptv' && preset.adapterStatus === 'ready');
    expect(presets.length).toBeGreaterThan(0);
    for (const preset of presets) {
      const channels = getVerifiedIptvChannels(new URL(preset.catalogUrl)) ?? [];
      expect(channels.length, preset.id).toBeGreaterThanOrEqual(2);
      expect(preset.videoQuality, preset.id).toMatch(/^(hd|premium)$/);
      for (const [, stream, width, height] of channels) {
        const premium = preset.videoQuality === 'premium';
        expect(new URL(stream).protocol).toBe('https:');
        expect(Math.max(width, height)).toBeGreaterThanOrEqual(premium ? 1920 : 1280);
        expect(Math.min(width, height)).toBeGreaterThanOrEqual(premium ? 1080 : 720);
      }
    }
  });

  it('keeps unverified 4K channels and retired lists out of discovery', () => {
    const discovery = getCuratedPresetsByMediaKind('video');
    const chinese = discovery.find((preset) => preset.id === 'iptv-cn-public')!;
    expect(chinese.videoResolutions).toEqual(['4K', '1080p', '720p']);
    expect(discovery.some((preset) => preset.videoResolutions?.includes('4K'))).toBe(true);
    expect(IPTV_UNIFIED_SECTIONS.map(([url]) => new URL(url).pathname)).toEqual([
      '/iptv/countries/cn.m3u',
      '/iptv/languages/zho.m3u',
      '/iptv/countries/tw.m3u',
    ]);
    const china = new URL(chinese.catalogUrl);
    const text = '#EXTM3U\n#EXTINF:-1 tvg-id="GuizhouTV.cn@SD",Guizhou TV (2160p)\nhttps://public.example.com/live.m3u8';
    expect(parseM3uPlaylist(text, china).items).toHaveLength(0);
    expect(discovery.some((preset) => preset.id === 'iptv-animation' || preset.id === 'iptv-tw-public')).toBe(false);
    expect(CURATED_VIDEO_SOURCE_PRESETS.find((preset) => preset.id === 'iptv-animation')?.adapterStatus).toBe('preview_only');
  });
});
