import { describe, expect, it } from 'vitest';
import {
  buildHlsTuningConfig,
  buildNativeBufferOptions,
  buildNativeSeekTolerance,
  computeLongPressBoostRate,
  computeScrubSecondsFromDelta,
  computeVideoSuggestionLayout,
  LONG_PRESS_BOOST_DELAY_MS,
  MAX_HLS_MEDIA_RECOVERIES,
  MAX_HLS_NETWORK_RECOVERIES,
  NEXT_EPISODE_PREFETCH_RATIO,
  resolveVideoLayoutMode,
  shouldShowAmbientPoster,
} from '../../src/components/video/videoPlaybackTuning';

describe('videoPlaybackTuning', () => {
  it('computes long-press speed boost cleanly across normal and already-fast speeds', () => {
    expect(LONG_PRESS_BOOST_DELAY_MS).toBeGreaterThanOrEqual(200);
    expect(LONG_PRESS_BOOST_DELAY_MS).toBeLessThanOrEqual(350);
    expect(computeLongPressBoostRate(0.5)).toBe(2);
    expect(computeLongPressBoostRate(1)).toBe(2);
    expect(computeLongPressBoostRate(1.25)).toBe(2);
    expect(computeLongPressBoostRate(1.5)).toBe(2);
    expect(computeLongPressBoostRate(2)).toBe(3);
    expect(computeLongPressBoostRate(2.5)).toBe(3);
    expect(computeLongPressBoostRate(Number.NaN)).toBe(2);
    expect(computeLongPressBoostRate(0)).toBe(2);
  });

  it('classifies portrait, phone landscape, and desktop wide layout modes without ambiguity', () => {
    expect(resolveVideoLayoutMode(390, 844)).toEqual({
      isDesktopWide: false,
      isPhoneLandscape: false,
    });
    expect(resolveVideoLayoutMode(844, 390)).toEqual({
      isDesktopWide: false,
      isPhoneLandscape: true,
    });
    expect(resolveVideoLayoutMode(667, 375)).toEqual({
      isDesktopWide: false,
      isPhoneLandscape: true,
    });
    expect(resolveVideoLayoutMode(1280, 800)).toEqual({
      isDesktopWide: true,
      isPhoneLandscape: false,
    });
    expect(resolveVideoLayoutMode(1024, 768)).toEqual({
      isDesktopWide: true,
      isPhoneLandscape: false,
    });
  });

  it('only keeps blurred ambient poster active while loading or for non-widescreen pillarboxed video', () => {
    expect(shouldShowAmbientPoster({ posterUrl: null, ready: false, resolution: null })).toBe(false);
    expect(shouldShowAmbientPoster({ posterUrl: 'https://a.test/p.jpg', ready: false, resolution: null })).toBe(true);
    // 16:9 widescreen playing -> disable full-screen blur to eliminate wasted GPU compositing
    expect(
      shouldShowAmbientPoster({
        posterUrl: 'https://a.test/p.jpg',
        ready: true,
        resolution: { width: 1920, height: 1080 },
      }),
    ).toBe(false);
    // Vertical short drama (9:16) -> keep blurred ambient pillarbox backdrop
    expect(
      shouldShowAmbientPoster({
        posterUrl: 'https://a.test/p.jpg',
        ready: true,
        resolution: { width: 720, height: 1280 },
      }),
    ).toBe(true);
    // Classic 4:3 anime -> keep blurred ambient backdrop
    expect(
      shouldShowAmbientPoster({
        posterUrl: 'https://a.test/p.jpg',
        ready: true,
        resolution: { width: 640, height: 480 },
      }),
    ).toBe(true);
  });

  it('builds high-throughput HLS.js VOD and Live configs with prefetch and hole tolerance', () => {
    const vod = buildHlsTuningConfig(false);
    expect(vod.enableWorker).toBe(true);
    expect(vod.lowLatencyMode).toBe(false);
    expect(vod.progressive).toBe(true);
    expect(vod.startFragPrefetch).toBe(true);
    expect(vod.abrEwmaDefaultEstimate).toBeGreaterThanOrEqual(2_500_000);
    expect(vod.maxBufferLength).toBeGreaterThanOrEqual(40);
    expect(vod.maxMaxBufferLength).toBeGreaterThanOrEqual(80);
    expect(vod.maxBufferHole).toBeGreaterThanOrEqual(0.5);
    expect(vod.fragLoadingMaxRetry).toBeGreaterThanOrEqual(3);

    const live = buildHlsTuningConfig(true);
    expect(live.lowLatencyMode).toBe(true);
    expect(live.maxBufferLength).toBeLessThan(vod.maxBufferLength!);

    expect(MAX_HLS_NETWORK_RECOVERIES).toBeGreaterThanOrEqual(3);
    expect(MAX_HLS_MEDIA_RECOVERIES).toBeGreaterThanOrEqual(3);
    expect(NEXT_EPISODE_PREFETCH_RATIO).toBeGreaterThan(0.4);
    expect(NEXT_EPISODE_PREFETCH_RATIO).toBeLessThan(0.9);
  });

  it('builds fast-start native ExoPlayer / AVPlayer buffer and seek tolerance options', () => {
    const vodBuf = buildNativeBufferOptions(false);
    expect(vodBuf.minBufferForPlayback).toBeLessThanOrEqual(0.6);
    expect(vodBuf.preferredForwardBufferDuration).toBeGreaterThanOrEqual(30);
    expect(vodBuf.prioritizeTimeOverSizeThreshold).toBe(true);
    expect(vodBuf.maxBufferBytes).toBe(64 * 1024 * 1024);

    // 本地已解密 file:// 短剧秒出首帧，无需等待长时间网络缓冲
    const localFileBuf = buildNativeBufferOptions(false, 'file:///data/cache/fqapi_plain_v2/123.mp4');
    expect(localFileBuf.minBufferForPlayback).toBeLessThanOrEqual(0.25);
    expect(localFileBuf.waitsToMinimizeStalling).toBe(false);

    const liveBuf = buildNativeBufferOptions(true);
    expect(liveBuf.minBufferForPlayback).toBeLessThanOrEqual(0.8);
    expect(liveBuf.waitsToMinimizeStalling).toBe(false);

    const seek = buildNativeSeekTolerance();
    expect(seek.toleranceBefore).toBe(0.5);
    expect(seek.toleranceAfter).toBe(0.5);
  });

  it('always computes multi-column VideoSuggestions layout without overflowing narrow mobile widths', () => {
    for (const gridWidth of [280, 310, 330, 340, 360, 420]) {
      const m = computeVideoSuggestionLayout(gridWidth);
      expect(m.columns).toBe(2);
      expect(m.batchCount).toBe(4);
      expect(m.cellWidth * m.columns + m.gap * (m.columns - 1)).toBeLessThanOrEqual(gridWidth);
      expect(m.posterWidth).toBeLessThanOrEqual(m.cellWidth - 14);
    }

    const tablet = computeVideoSuggestionLayout(560);
    expect(tablet.columns).toBe(4);
    expect(tablet.cellWidth * 4 + tablet.gap * 3).toBeLessThanOrEqual(560);

    const desktop = computeVideoSuggestionLayout(960);
    expect(desktop.columns).toBe(5);
    expect(desktop.batchCount).toBe(5);
    expect(desktop.cellWidth * 5 + desktop.gap * 4).toBeLessThanOrEqual(960);
  });

  it('computes timeline scrub seconds accurately in normal and 90deg-rotated fullscreen modes', () => {
    expect(
      computeScrubSecondsFromDelta({
        grantLocationX: 100,
        deltaX: 50,
        deltaY: 999,
        trackWidth: 300,
        maximum: 600,
        rotated: false,
      }),
    ).toBeCloseTo(300, 5);

    // Clamps cleanly at boundaries
    expect(
      computeScrubSecondsFromDelta({
        grantLocationX: 50,
        deltaX: -200,
        deltaY: 0,
        trackWidth: 300,
        maximum: 600,
      }),
    ).toBe(0);
    expect(
      computeScrubSecondsFromDelta({
        grantLocationX: 250,
        deltaX: 200,
        deltaY: 0,
        trackWidth: 300,
        maximum: 600,
      }),
    ).toBe(600);

    // Rotated 90deg clockwise fullscreen: vertical phone movement (+deltaY) drives timeline progress
    expect(
      computeScrubSecondsFromDelta({
        grantLocationX: 100,
        deltaX: 999,
        deltaY: 100,
        trackWidth: 400,
        maximum: 800,
        rotated: true,
      }),
    ).toBeCloseTo(400, 5);
  });
});
