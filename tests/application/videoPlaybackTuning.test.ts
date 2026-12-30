import { describe, expect, it } from 'vitest';
import {
  buildHlsTuningConfig,
  buildNativeBufferOptions,
  buildNativeSeekTolerance,
  computeHlsNetworkRecoveryDelayMs,
  computeLongPressBoostRate,
  computeScrubSecondsFromDelta,
  computeVideoSuggestionLayout,
  createPrefetchAwareHlsLoader,
  formatVideoQualityLabel,
  isEncryptedHlsFragmentContext,
  isEncryptedHlsLevelDetails,
  LONG_PRESS_BOOST_DELAY_MS,
  MAX_HLS_MANIFEST_RECOVERIES,
  MAX_HLS_MEDIA_RECOVERIES,
  MAX_HLS_NETWORK_RECOVERIES,
  NEXT_EPISODE_PREFETCH_RATIO,
  planHlsNetworkRecovery,
  resolveOverlaySafeInsets,
  resolveRotatedCanvasDimensions,
  resolveVideoLayoutMode,
  resolveVideoLoadingPresentation,
  shouldDisableProgressiveForHlsError,
  shouldShowAmbientPoster,
  VIDEO_BUFFERING_DEBOUNCE_MS,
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

  it('scales native VOD media time with speed while keeping the startup threshold and Android byte limit', () => {
    for (const [rate, expected] of [[0.5, 90], [1, 90], [1.25, 113], [2, 180], [3, 270], [NaN, 90]]) {
      const vod = buildNativeBufferOptions(false, 'https://a.test/movie.m3u8', { rate });
      expect(vod.preferredForwardBufferDuration).toBe(expected);
      expect(vod.minBufferForPlayback).toBe(0.5);
      expect(vod.waitsToMinimizeStalling).toBe(true);
      expect(vod.prioritizeTimeOverSizeThreshold).toBe(false);
      expect(vod.maxBufferBytes).toBe(96 * 1024 * 1024);
    }
  });

  it('gives sustained native stalls more playout time and backs off on memory warnings', () => {
    const url = 'https://a.test/movie.mp4';
    const recovering = buildNativeBufferOptions(false, url, { rate: 3, recovering: true });
    expect(recovering.minBufferForPlayback).toBe(2.5);
    expect(recovering.preferredForwardBufferDuration).toBe(270);
    expect(buildNativeBufferOptions(false, url, { rate: 1, recovering: true }).minBufferForPlayback)
      .toBe(recovering.minBufferForPlayback);
    const reduced = buildNativeBufferOptions(false, url, { rate: 3, lowMemory: true });
    expect(reduced.preferredForwardBufferDuration).toBe(35);
    expect(reduced.maxBufferBytes).toBe(32 * 1024 * 1024);
    expect(reduced.prioritizeTimeOverSizeThreshold).toBe(false);
  });

  it('preserves fast-start native short drama, local, live and seek options', () => {
    const fast = { rate: 3, recovering: true };
    const drama = buildNativeBufferOptions(false, 'https://a.test/drama.m3u8', { ...fast, shortDrama: true });
    expect(drama.minBufferForPlayback).toBe(0.5);
    expect(drama.preferredForwardBufferDuration).toBe(35);
    expect(drama.maxBufferBytes).toBe(64 * 1024 * 1024);

    // 本地已解密 file:// 短剧秒出首帧，无需等待长时间网络缓冲
    const localFileBuf = buildNativeBufferOptions(false, 'file:///data/cache/fqapi_plain_v2/123.mp4');
    expect(localFileBuf.minBufferForPlayback).toBeLessThanOrEqual(0.25);
    expect(localFileBuf.waitsToMinimizeStalling).toBe(false);
    expect(buildNativeBufferOptions(false, 'content://offline/123', fast)).toEqual(localFileBuf);

    const liveBuf = buildNativeBufferOptions(true, undefined, fast);
    expect(liveBuf.minBufferForPlayback).toBeLessThanOrEqual(0.8);
    expect(liveBuf.waitsToMinimizeStalling).toBe(false);
    expect(liveBuf.preferredForwardBufferDuration).toBe(10);

    const seek = buildNativeSeekTolerance();
    expect(seek.toleranceBefore).toBe(0.5);
    expect(seek.toleranceAfter).toBe(0.5);
  });

  it('always computes 3-column mobile & multi-column wide VideoSuggestions layout without overflowing', () => {
    for (const gridWidth of [280, 310, 330, 340, 360, 420]) {
      const m = computeVideoSuggestionLayout(gridWidth);
      expect(m.columns).toBe(3);
      expect(m.batchCount).toBe(6);
      expect(m.cellWidth * m.columns + m.gap * (m.columns - 1)).toBeLessThanOrEqual(gridWidth);
      expect(m.posterWidth).toBeLessThanOrEqual(m.cellWidth - 10);
    }

    const tablet = computeVideoSuggestionLayout(560);
    expect(tablet.columns).toBe(4);
    expect(tablet.batchCount).toBe(4);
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

  it('maps physical safe-area insets into rotated 90deg and real landscape coordinates cleanly', () => {
    // Non-fullscreen always zeroes overlay insets
    expect(
      resolveOverlaySafeInsets({
        fullScreen: false,
        rotated: true,
        safeInsets: { top: 44, bottom: 24, left: 0, right: 0 },
      }),
    ).toEqual({ top: 0, bottom: 0, left: 0, right: 0 });

    // Portrait Android/iOS rotated +90deg clockwise:
    // physical top (notch/camera 44) -> overlay left; physical bottom (gesture bar 24) -> overlay right;
    // physical left/right (0) -> overlay bottom/top (0, no huge gap above top bar or below bottom dock!)
    expect(
      resolveOverlaySafeInsets({
        fullScreen: true,
        rotated: true,
        safeInsets: { top: 44, bottom: 24, left: 0, right: 0 },
      }),
    ).toEqual({ top: 0, bottom: 0, left: 44, right: 24 });

    // Rotated +90deg with 3-button nav hidden (bottom=0): keeps 12dp rounded-corner cushion on right
    expect(
      resolveOverlaySafeInsets({
        fullScreen: true,
        rotated: true,
        safeInsets: { top: 38, bottom: 0, left: 0, right: 0 },
      }),
    ).toEqual({ top: 0, bottom: 0, left: 38, right: 12 });

    // Real hardware landscape with left notch (44) and bottom gesture bar (21)
    expect(
      resolveOverlaySafeInsets({
        fullScreen: true,
        rotated: false,
        safeInsets: { top: 0, bottom: 21, left: 44, right: 0 },
      }),
    ).toEqual({ top: 0, bottom: 21, left: 44, right: 12 });

    // Desktop / Web fullscreen with zero insets stays zero
    expect(
      resolveOverlaySafeInsets({
        fullScreen: true,
        rotated: false,
        safeInsets: { top: 0, bottom: 0, left: 0, right: 0 },
      }),
    ).toEqual({ top: 0, bottom: 0, left: 0, right: 0 });
  });

  it('prefers full-bleed stage layout dimensions for rotated Android fullscreen canvas', () => {
    // Android translucent Modal stage is taller (915) than windowHeight (840) -> uses exact 915x412
    expect(
      resolveRotatedCanvasDimensions({
        rotateCanvas: true,
        windowWidth: 412,
        windowHeight: 840,
        stageWidth: 412,
        stageHeight: 915,
      }),
    ).toEqual({ width: 915, height: 412 });

    // Before fullscreen onLayout settles (still holds portrait 16:9 stage 412x232) -> falls back to window dims
    expect(
      resolveRotatedCanvasDimensions({
        rotateCanvas: true,
        windowWidth: 412,
        windowHeight: 840,
        stageWidth: 412,
        stageHeight: 232,
      }),
    ).toEqual({ width: 840, height: 412 });
  });

  it('本地视频使用单行提示，首帧出现就退场，播放中的缓冲仅显示底边反馈', () => {
    const local = {
      isError: false, isLoading: true, hasFirstFrame: false, autoPlay: true, buffering: false, isLocal: true,
    };
    expect(resolveVideoLoadingPresentation(local)).toMatchObject({
      visible: true, variant: 'local', title: '正在打开本地视频', subtitle: null,
    });
    const ready = { ...local, hasFirstFrame: true, isLoading: false };
    expect(resolveVideoLoadingPresentation(ready).visible).toBe(false);
    expect(resolveVideoLoadingPresentation({ ...ready, buffering: true })).toMatchObject({
      visible: true, variant: 'buffering',
    });
    expect(resolveVideoLoadingPresentation({ ...local, checkingHd: true }).title).toBe('正在确认高清画质');
    expect(resolveVideoLoadingPresentation({ ...local, isError: true }).visible).toBe(false);
  });

  it('resolves unified video loading and buffering overlay states cleanly across lifecycle stages', () => {
    expect(VIDEO_BUFFERING_DEBOUNCE_MS).toBeGreaterThanOrEqual(200);
    expect(VIDEO_BUFFERING_DEBOUNCE_MS).toBeLessThanOrEqual(400);

    // Initial load: full A+B+C fused emerald initial overlay
    expect(
      resolveVideoLoadingPresentation({
        isError: false,
        isLoading: true,
        hasFirstFrame: false,
        autoPlay: true,
        buffering: false,
      }),
    ).toEqual({
      visible: true,
      variant: 'initial',
      tone: 'emerald',
      title: '正在加载视频',
      subtitle: '高清首帧',
    });

    // Metadata loaded (isLoading=false) but first video frame not yet decoded while autoPlaying -> keep initial overlay!
    expect(
      resolveVideoLoadingPresentation({
        isError: false,
        isLoading: false,
        hasFirstFrame: false,
        autoPlay: true,
        buffering: false,
      }),
    ).toMatchObject({ visible: true, variant: 'initial', tone: 'emerald' });

    // Proxy retry switches halo ring to warm amber
    expect(
      resolveVideoLoadingPresentation({
        isError: false,
        isLoading: true,
        hasFirstFrame: false,
        autoPlay: true,
        buffering: false,
        useProxy: true,
      }),
    ).toEqual({
      visible: true,
      variant: 'initial',
      tone: 'amber',
      title: '正在加速切线',
      subtitle: '本地代理拉流',
    });

    // Mid-playback network stall -> compact lightweight buffering capsule
    expect(
      resolveVideoLoadingPresentation({
        isError: false,
        isLoading: false,
        hasFirstFrame: true,
        autoPlay: true,
        buffering: true,
      }),
    ).toEqual({
      visible: true,
      variant: 'buffering',
      tone: 'emerald',
      title: '正在缓冲',
      subtitle: null,
    });

    // Playing steadily -> completely hidden
    expect(
      resolveVideoLoadingPresentation({
        isError: false,
        isLoading: false,
        hasFirstFrame: true,
        autoPlay: true,
        buffering: false,
      }).visible,
    ).toBe(false);

    // Error state -> loading hidden so error retry panel shows cleanly
    expect(
      resolveVideoLoadingPresentation({
        isError: true,
        isLoading: true,
        hasFirstFrame: false,
        autoPlay: true,
        buffering: true,
      }).visible,
    ).toBe(false);
  });

  it('normalizes cinema widescreen and portrait resolutions into standard quality labels', () => {
    expect(formatVideoQualityLabel({ width: 1920, height: 818 })).toBe('1080P');
    expect(formatVideoQualityLabel({ width: 1920, height: 804 })).toBe('1080P');
    expect(formatVideoQualityLabel({ width: 1920, height: 1080 })).toBe('1080P');
    expect(formatVideoQualityLabel({ width: 1080, height: 1920 })).toBe('1080P');
    expect(formatVideoQualityLabel({ width: 3840, height: 1600 })).toBe('4K');
    expect(formatVideoQualityLabel({ width: 2560, height: 1080 })).toBe('2K');
    expect(formatVideoQualityLabel({ width: 1280, height: 544 })).toBe('720P');
    expect(formatVideoQualityLabel({ width: 854, height: 480 })).toBe('480P');
    expect(formatVideoQualityLabel(null)).toBeNull();
  });

  it('disables progressive chunked loading cleanly for AES-128 encrypted HLS playlists and fragments', () => {
    expect(buildHlsTuningConfig(false, { progressive: false }).progressive).toBe(false);
    expect(buildHlsTuningConfig(false, { progressive: true }).progressive).toBe(true);

    expect(isEncryptedHlsLevelDetails(null)).toBe(false);
    expect(isEncryptedHlsLevelDetails({ encryptedFragments: [], fragments: [{ encrypted: false }] })).toBe(false);
    expect(
      isEncryptedHlsLevelDetails({
        encryptedFragments: [],
        fragments: [{ decryptdata: { method: 'NONE', encrypted: false } }],
      }),
    ).toBe(false);
    expect(isEncryptedHlsLevelDetails({ encryptedFragments: [{}] })).toBe(true);
    expect(isEncryptedHlsLevelDetails({ fragments: [{ encrypted: true }] })).toBe(true);
    expect(
      isEncryptedHlsLevelDetails({
        fragments: [{ levelkeys: { identity: { method: 'AES-128', encrypted: true } } }],
      }),
    ).toBe(true);

    expect(isEncryptedHlsFragmentContext({ frag: { encrypted: false } })).toBe(false);
    expect(isEncryptedHlsFragmentContext({ frag: { encrypted: true } })).toBe(true);
    expect(
      isEncryptedHlsFragmentContext({ frag: { decryptdata: { method: 'AES-128' } } }),
    ).toBe(true);

    // 针对 WebCrypto / 软解半截密文报错或解封装探测崩溃，立即触发无感降级
    expect(
      shouldDisableProgressiveForHlsError({
        type: 'mediaError',
        details: 'fragParsingError',
        fatal: false,
        reason: 'transmuxer-worker push error',
        error: { message: 'WebCrypto and softwareDecrypt: failed to decrypt data' },
      }),
    ).toBe(true);
    expect(
      shouldDisableProgressiveForHlsError({
        type: 'mediaError',
        details: 'fragParsingError',
        fatal: false,
        reason: 'Failed to find demuxer by probing fragment data',
      }),
    ).toBe(true);
    expect(
      shouldDisableProgressiveForHlsError({
        type: 'mediaError',
        details: 'fragDecryptError',
        fatal: false,
      }),
    ).toBe(true);
    expect(
      shouldDisableProgressiveForHlsError({
        type: 'networkError',
        details: 'fragLoadError',
        fatal: true,
      }),
    ).toBe(false);

    // PrefetchAwareHlsLoader 对加密切片自动将 highWaterMark 强制为 Infinity，明文切片保持流式 highWaterMark
    const seenHighWaterMarks: number[] = [];
    class FakeBaseLoader {
      stats = { loading: { start: 0, first: 0, end: 0 }, loaded: 0, total: 0 };
      context: unknown = null;
      abort() {}
      destroy() {}
      load(_ctx: unknown, cfg: { highWaterMark: number }) {
        seenHighWaterMarks.push(cfg.highWaterMark);
      }
    }
    const Wrapped = createPrefetchAwareHlsLoader(FakeBaseLoader as never);
    const loader = new (Wrapped as unknown as new () => {
      load: (ctx: unknown, cfg: unknown, cb: unknown) => void;
    })();
    loader.load(
      { url: 'https://cdn.example/plain.ts', responseType: 'arraybuffer', frag: { encrypted: false } },
      { highWaterMark: 131072 },
      {},
    );
    loader.load(
      { url: 'https://cdn.example/enc.ts', responseType: 'arraybuffer', frag: { encrypted: true } },
      { highWaterMark: 131072 },
      {},
    );
    expect(seenHighWaterMarks).toEqual([131072, Infinity]);
  });

  it('configures modern hls.js LoadPolicy with generous VOD fragment total transfer budget', () => {
    const vod = buildHlsTuningConfig(false);
    expect(vod.fragLoadPolicy?.default.maxTimeToFirstByteMs).toBeGreaterThanOrEqual(12_000);
    expect(vod.fragLoadPolicy?.default.maxLoadTimeMs).toBeGreaterThanOrEqual(45_000);
    expect(vod.fragLoadPolicy?.default.timeoutRetry?.retryDelayMs).toBeGreaterThan(0);
    expect(vod.manifestLoadPolicy?.default.maxLoadTimeMs).toBeGreaterThanOrEqual(20_000);
    expect(vod.playlistLoadPolicy?.default.maxLoadTimeMs).toBeGreaterThanOrEqual(20_000);

    const live = buildHlsTuningConfig(true);
    expect(live.fragLoadPolicy?.default.maxLoadTimeMs).toBeLessThan(
      vod.fragLoadPolicy!.default.maxLoadTimeMs,
    );
  });

  it('plans progressive backoff, manifest retry, route fallback, and 1 silent rebuild before failing', () => {
    const base = {
      supportsNativeHls: false,
      canProxy: true,
      useProxy: false,
      firstFrameSeen: true,
      hasLevels: true,
      slowSwitchFromDirect: false,
      networkRecoveries: 0,
      manifestRecoveries: 0,
      hasTriedProxyFallback: false,
      hasTriedDirectFallback: false,
      hasAutoRebuilt: false,
    };

    // 1. Direct CORS/0/403 switches immediately to local proxy
    expect(planHlsNetworkRecovery({ ...base, httpStatus: 0 })).toEqual({
      kind: 'switch_to_proxy',
      rememberHost: true,
    });
    expect(planHlsNetworkRecovery({ ...base, httpStatus: 403 })).toEqual({
      kind: 'switch_to_proxy',
      rememberHost: true,
    });

    // 2. Mid-playback 5xx/timeout/429 uses progressive backoff retries when levels exist
    expect(planHlsNetworkRecovery({ ...base, httpStatus: 502, networkRecoveries: 0 })).toEqual({
      kind: 'retry_load',
      delayMs: computeHlsNetworkRecoveryDelayMs(0),
      reloadManifest: false,
    });
    expect(planHlsNetworkRecovery({ ...base, httpStatus: 429, networkRecoveries: 1 })).toEqual({
      kind: 'retry_load',
      delayMs: computeHlsNetworkRecoveryDelayMs(1),
      reloadManifest: false,
    });

    // 3. Initial manifest hiccup (hasLevels=false) gets manifest reload retries instead of failing immediately
    expect(
      planHlsNetworkRecovery({ ...base, useProxy: true, hasLevels: false, httpStatus: 504, manifestRecoveries: 0 }),
    ).toEqual({
      kind: 'retry_load',
      delayMs: computeHlsNetworkRecoveryDelayMs(0),
      reloadManifest: true,
    });

    // 4. Exhausted proxy retries auto-fallback to direct before surfacing error
    expect(
      planHlsNetworkRecovery({
        ...base,
        useProxy: true,
        httpStatus: 502,
        networkRecoveries: MAX_HLS_NETWORK_RECOVERIES,
        manifestRecoveries: MAX_HLS_MANIFEST_RECOVERIES,
      }),
    ).toEqual({
      kind: 'switch_to_direct',
      forgetHost: true,
    });

    // 5. After both routes tried, performs one silent rebuild before failing
    expect(
      planHlsNetworkRecovery({
        ...base,
        httpStatus: 502,
        networkRecoveries: MAX_HLS_NETWORK_RECOVERIES,
        hasTriedProxyFallback: true,
        hasTriedDirectFallback: true,
        hasAutoRebuilt: false,
      }),
    ).toEqual({
      kind: 'silent_rebuild',
      delayMs: 900,
    });

    // 6. Only fails after every self-healing step is exhausted
    expect(
      planHlsNetworkRecovery({
        ...base,
        httpStatus: 502,
        networkRecoveries: MAX_HLS_NETWORK_RECOVERIES,
        hasTriedProxyFallback: true,
        hasTriedDirectFallback: true,
        hasAutoRebuilt: true,
      }),
    ).toEqual({
      kind: 'fail',
      message: '视频流加载失败，可能存在网络波动或跨域限制。',
      forgetProxyHost: false,
    });
  });
});
