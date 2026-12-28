/**
 * 影视与短剧全链路预热调度器（零重型 UI 依赖，可独立单测）。
 *
 * 覆盖三个关键提速时机：
 * 1. 目录加载完成（warmVideoChannelCatalog）：预热 hls.js 模块、对首屏 CDN 做 DNS/TLS preconnect、
 *    提前冷启红果内置 Rust 引擎并预拉首推剧分集目录 JSON（数 KB，零大流量）；
 * 2. 点击影片瞬间（warmVideoPlaybackTarget）：不等 Modal 渲染与展开动画，立即复用在途去重池
 *    拉取目标集播放地址 / m3u8 与首片；
 * 3. 短剧空闲期（warmNextDramaCandidate）：当前集稳定播放后，轻量预热下一部剧第 1 集元数据，
 *    上滑切剧显著缩短等待。
 */

import { prepareLocalDramaVideo, selectLocalDramaVideo } from './localVideoStandby';
import { SharedRequestPool } from '../../infrastructure/video/sharedRequestPool';
import {
  getFanqieWriteProgress,
  isFanqiePlaybackPlaceholder,
  parseFanqiePlaceholder,
  peekResolvedFanqiePlaybackUrl,
  prepareFanqieEpisodeLocation,
  prefetchFanqieSeriesEpisodes,
  resolveFanqiePlaybackUrl,
  warmFanqieEngine,
} from '../../infrastructure/video/fanqieDramaSource';
import {
  HUANGGUO_ORIGIN,
  isHuangguoPlaybackPlaceholder,
  peekResolvedHuangguoPlaybackUrl,
  resolveHuangguoPlaybackUrl,
} from '../../infrastructure/video/huangguoDramaSource';
import {
  canUseHlsMediaSource,
  isHlsStreamLikeUrl,
  isMp4StreamLikeUrl,
  shouldLimitVideoPrefetch,
  hlsPlaylistLead,
  adjacentDramaDelay,
  prepareDramaContinuation,
  getWarmDramaStart,
  preconnectStreamOrigin,
  prefetchNextEpisodeManifest,
  preloadHlsModule,
  resolveWebPrefetchUrl,
} from './videoPlaybackTuning';

export interface WarmableVideoEpisode {
  contentType?: 'hls' | 'progressive';
  id: string;
  title: string;
  url: string;
}

export interface WarmableVideoLine {
  id: string;
  episodes: readonly WarmableVideoEpisode[];
}

export interface WarmableVideoItem {
  id: string;
  isLive?: boolean;
  lines: readonly WarmableVideoLine[];
}

export interface WarmableWatchRecord {
  lineId?: string;
  episodeId?: string;
  episodeTitle?: string;
  episodeIndex?: number;
}

export function pickTargetEpisodeForWarmup(
  video: WarmableVideoItem,
  watchRecord?: WarmableWatchRecord | null
): WarmableVideoEpisode | null {
  const lines = video.lines.filter((line) => line.episodes.length > 0);
  if (lines.length === 0) return null;
  const line = lines.find((entry) => entry.id === watchRecord?.lineId) ?? lines[0];
  if (!line || line.episodes.length === 0) return null;
  const byId = watchRecord?.episodeId
    ? line.episodes.find((ep) => ep.id === watchRecord.episodeId)
    : undefined;
  const byTitle =
    watchRecord?.episodeTitle && byId?.title !== watchRecord.episodeTitle
      ? line.episodes.find((ep) => ep.title === watchRecord.episodeTitle)
      : undefined;
  return (
    byTitle ??
    byId ??
    (typeof watchRecord?.episodeIndex === 'number' ? line.episodes[watchRecord.episodeIndex] : undefined) ??
    line.episodes[0] ??
    null
  );
}

/**
 * 目录刷新后执行的零打扰轻量预热：
 * - Web/桌面端预加载 hls.js chunk；
 * - 红果源提前初始化内置引擎 + 预拉首推剧分集目录 JSON；
 * - 普通源对前 3 部不重复的 CDN 域名提前建连（DNS + TLS）。
 */
export function warmVideoChannelCatalog(
  items: readonly WarmableVideoItem[],
  options?: { isWeb?: boolean }
): void {
  if (!items.length || shouldLimitVideoPrefetch()) return;

  let needsHls = false;
  let fanqieWarmed = false;
  let huangguoPreconnected = false;
  const preconnectedCountLimit = 3;
  let directPreconnected = 0;

  for (let i = 0; i < Math.min(items.length, 4); i += 1) {
    const item = items[i];
    if (!item) continue;
    const firstEp = pickTargetEpisodeForWarmup(item);
    const url = firstEp?.url ?? '';
    if (!url) continue;

    if (isFanqiePlaybackPlaceholder(url)) {
      if (!fanqieWarmed) {
        fanqieWarmed = true;
        warmFanqieEngine();
        const parsed = parseFanqiePlaceholder(url);
        const seriesId = parsed?.kind === 'series' ? parsed.seriesId : item.id;
        prefetchFanqieSeriesEpisodes(seriesId);
      }
      continue;
    }

    if (options?.isWeb && !needsHls && !isMp4StreamLikeUrl(url)) needsHls = true;
    if (isHuangguoPlaybackPlaceholder(url)) {
      if (!huangguoPreconnected) {
        huangguoPreconnected = true;
        preconnectStreamOrigin(HUANGGUO_ORIGIN);
      }
      continue;
    }

    if (directPreconnected < preconnectedCountLimit) {
      preconnectStreamOrigin(url);
      directPreconnected += 1;
    }
  }
  if (needsHls && canUseHlsMediaSource()) void preloadHlsModule();
}

/**
 * 用户点击影片卡片的同一帧立刻触发：提前启动目标集解析 / 清单与首片预热，
 * 复用在途 Promise 去重池与 HTTP 缓存，与 Modal 展开动画完全并行。
 */
export function warmVideoPlaybackTarget(
  video: WarmableVideoItem,
  watchRecord?: WarmableWatchRecord | null,
  options?: { isWeb?: boolean }
): void {
  const url = pickTargetEpisodeForWarmup(video, watchRecord)?.url;
  if (!url) return;
  if (options?.isWeb && !isMp4StreamLikeUrl(url) && canUseHlsMediaSource()) void preloadHlsModule();
  if (video.isLive) preconnectStreamOrigin(url);
  else warmEpisode(url, options?.isWeb);
}

const episodeRequests = new SharedRequestPool<string>();
let clickIntent: AbortController | undefined;
let firstCardPlaylist: { parent: string; adopt: () => void } | undefined;
let firstCardOpening: { url: string; start: () => void } | undefined;

/** 点击和后台切集共用解析。点击先接管，再取消旧播放器的后台任务。 */
export function resolvePlaybackEpisode(url: string, signal?: AbortSignal): Promise<string> {
  const resolve = isFanqiePlaybackPlaceholder(url) ? resolveFanqiePlaybackUrl
    : isHuangguoPlaybackPlaceholder(url) ? resolveHuangguoPlaybackUrl : null;
  if (!resolve) return Promise.resolve(url);
  return episodeRequests.run(url, signal, (shared) => resolve(url, { signal: shared }));
}

export function warmEpisode(rawUrl: string, isWeb = true, forceProxy = false): void {
  if (!rawUrl) return;
  if (isWeb && firstCardPlaylist?.parent === rawUrl) firstCardPlaylist.adopt();
  const useMediaCache = isWeb && (typeof document === 'undefined' || canUseHlsMediaSource());
  const fanqie = isFanqiePlaybackPlaceholder(rawUrl);
  const huangguo = isHuangguoPlaybackPlaceholder(rawUrl);
  if (fanqie && isWeb) {
    const diskUrl = peekResolvedFanqiePlaybackUrl(rawUrl);
    if (diskUrl) selectLocalDramaVideo(diskUrl);
  }
  // 已解析的地址必须在当前点击栈内标记接管。即使只等一个微任务，旧面板也可能先取消预取。
  const cached = huangguo ? peekResolvedHuangguoPlaybackUrl(rawUrl) : null;
  if (fanqie || (huangguo && !cached)) {
    if (fanqie) warmFanqieEngine();
    const intent = new AbortController();
    const task = resolvePlaybackEpisode(rawUrl, intent.signal);
    clickIntent?.abort();
    clickIntent = intent;
    // 覆盖点击到弹层订阅之间的间隙。旧点击失效时不能把前台播放器一并取消。
    const timeout = setTimeout(() => intent.abort(), 2_000);
    void task
      .then((realUrl) => {
        if (!intent.signal.aborted && !fanqie && useMediaCache) {
          void prefetchNextEpisodeManifest(resolveWebPrefetchUrl(realUrl, forceProxy), { preconnectOnlySegments: true });
        }
      })
      .catch(() => {})
      .finally(() => {
        clearTimeout(timeout);
        if (clickIntent === intent) clickIntent = undefined;
      });
    return;
  }

  clickIntent?.abort();
  clickIntent = undefined;
  const url = cached ?? rawUrl;
  preconnectStreamOrigin(url);
  // 点击影片瞬间仅预热清单/子清单/密钥并提前建连切片 CDN，不抢先用 arrayBuffer() 阻塞首帧流式解码
  if (useMediaCache) void prefetchNextEpisodeManifest(resolveWebPrefetchUrl(url, forceProxy), { preconnectOnlySegments: true });
}

/** 慢源首卡在准备首片时顺带读取相邻清单，选择其他剧或退出列表时随首卡取消。 */
async function prepareFollowingPlaylists(
  item: WarmableVideoItem, episode: WarmableVideoEpisode, count: number, owner: AbortSignal,
  addressesOnly = false,
) {
  const list = item.lines.find((line) => line.episodes.includes(episode))?.episodes;
  if (!list || owner.aborted) return;
  const start = list.indexOf(episode) + 1;
  const neighbors = list.slice(start, start + count).filter((entry) => addressesOnly
    ? isHuangguoPlaybackPlaceholder(entry.url) : isHlsStreamLikeUrl(entry.url));
  if (!neighbors.length) return;
  const controller = new AbortController();
  const abort = () => controller.abort();
  const adopt = () => owner.removeEventListener('abort', abort);
  firstCardPlaylist = { parent: episode.url, adopt };
  owner.addEventListener('abort', abort, { once: true });
  try {
    await Promise.allSettled(neighbors.map(async (entry) => {
      const url = await resolvePlaybackEpisode(entry.url, controller.signal);
      if (addressesOnly || controller.signal.aborted || shouldLimitVideoPrefetch() ||
          (typeof document !== 'undefined' && document.hidden)) return;
      await prefetchNextEpisodeManifest(resolveWebPrefetchUrl(url), { signal: controller.signal, warmSegments: false });
    }));
  } finally {
    adopt();
    if (firstCardPlaylist?.adopt === adopt) firstCardPlaylist = undefined;
  }
}

/** 首卡停留、悬停或按下时准备目标集。续播和悬停只取清单，整集下载仍等实际点击。 */
export function scheduleDramaOpening(
  item: WarmableVideoItem,
  record?: (WarmableWatchRecord & { positionSec?: number; skipIntroSec?: number }) | null,
  intent: 'first' | 'hover' | 'press' = 'first',
) {
  if (item.isLive || shouldLimitVideoPrefetch()) return;
  const episode = pickTargetEpisodeForWarmup(item, record);
  if (!episode?.url) return;
  const { url } = episode;
  if (intent !== 'first' && firstCardOpening?.url === url) {
    if (intent === 'press') firstCardOpening.start();
    return;
  }
  const file = isFanqiePlaybackPlaceholder(url);
  const webCache = canUseHlsMediaSource();
  if (!file && !isHuangguoPlaybackPlaceholder(url) && (isMp4StreamLikeUrl(url) || !webCache)) return;
  const controller = new AbortController();
  const { signal } = controller;
  const canStart = () => !signal.aborted && !shouldLimitVideoPrefetch() &&
    (typeof document === 'undefined' || !document.hidden);
  let started = false;
  let neighborTimer: ReturnType<typeof setTimeout> | undefined;
  const start = () => {
    if (started || !canStart()) return;
    started = true;
    if (file) {
      void prepareFanqieEpisodeLocation(url, signal).catch(() => {});
      return;
    }
    void resolvePlaybackEpisode(url, signal).then((address) => {
      if (!webCache || !canStart()) return;
      const resume = (record?.positionSec ?? 0) > 3 || (record?.skipIntroSec ?? 0) > 0;
      const playlist = resolveWebPrefetchUrl(address);
      // 动态地址多一次往返。首份清单迟迟未到时，先准备邻集的地址，不下载媒体。
      if (intent === 'first' && !resume && isHuangguoPlaybackPlaceholder(url)) {
        neighborTimer = setTimeout(() => {
          if (!canStart()) return;
          void prepareFollowingPlaylists(item, episode, 2, signal, true).catch(() => {});
        }, 240);
      }
      return prefetchNextEpisodeManifest(playlist, {
        signal, segmentCount: 1, drama: 'opening', warmSegments: !resume && intent !== 'hover',
        onVodPlaylist: () => {
          clearTimeout(neighborTimer);
          const count = intent === 'first' && canStart() ? hlsPlaylistLead(playlist) : 0;
          if (count) {
            void prepareFollowingPlaylists(item, episode, count, signal).catch(() => {});
          }
        },
      }).finally(() => clearTimeout(neighborTimer));
    }).catch(() => {});
  };
  if (!canStart()) return;
  const info = (globalThis.navigator as { connection?: EventTarget } | undefined)?.connection;
  const timer = intent === 'first' ? setTimeout(start, 180) : undefined;
  if (timer) firstCardOpening = { url, start };
  const cancel = () => {
    if (firstCardOpening?.start === start) firstCardOpening = undefined;
    clearTimeout(neighborTimer);
    if (timer) clearTimeout(timer);
    globalThis.document?.removeEventListener?.('visibilitychange', onChange);
    info?.removeEventListener?.('change', onChange);
    controller.abort();
  };
  const onChange = () => { if (!canStart()) cancel(); };
  globalThis.document?.addEventListener?.('visibilitychange', onChange);
  info?.addEventListener?.('change', onChange);
  if (!timer) start();
  return cancel;
}

/** 安卓本地 MP4 已完整写入，准备相邻文件无需等待当前播放器的缓冲采样。 */
export function canPrepareNativeFile(uri: string, next?: string | null) {
  return uri.startsWith('file:///') && Boolean(next && isFanqiePlaybackPlaceholder(next));
}

/** 安卓动态分集文件只跟随紧邻的切集方向。播放器仍只创建一个候播位。 */
export class NativeDramaFiles {
  private readonly jobs = new Map<string, { controller: AbortController; done: Promise<string | undefined> }>();
  private expected?: string;
  private selectedAt = 0;
  private previous?: string;
  private hint?: AbortController;
  private tentative?: AbortController;
  private limited = false;

  constructor(
    private readonly peek = peekResolvedFanqiePlaybackUrl,
    private readonly prepare = resolvePlaybackEpisode,
    private readonly locate = prepareFanqieEpisodeLocation,
    private readonly progress = getFanqieWriteProgress,
  ) {}

  /** 回看时只调换候播内容，不为试探手势下载新文件。 */
  canPreviewDirection(previous: string | undefined, next: string | undefined, back: boolean) {
    if (this.limited || !previous || !next || previous === next || shouldLimitVideoPrefetch() ||
        !isFanqiePlaybackPlaceholder(previous) || !isFanqiePlaybackPlaceholder(next)) return false;
    return Boolean(this.peek(back ? previous : next)?.startsWith('file:///'));
  }

  /** 首帧后接续播放器正在准备的紧邻文件，第一次连滑也能看到实际进度。 */
  begin(selected: string, next: string) {
    if (!this.previous) this.advance(selected, next);
  }

  private request(url: string, wait?: Promise<string | undefined>) {
    const controller = new AbortController();
    const { signal } = controller;
    const load = () => this.prepare(url, signal);
    const done = wait ? wait.then(() => signal.aborted ? undefined : load()) : load();
    this.jobs.set(url, { controller, done });
    void done.catch(() => {}).finally(() => {
      if (this.jobs.get(url)?.controller === controller) this.jobs.delete(url);
    });
    return controller;
  }

  /** 上滑超过切集距离，趁松手前的时间补一份文件。撤回时只取消这次请求，不影响已确认的预载。 */
  anticipate(selected: string, next: string, following: string) {
    if (this.limited || this.tentative || selected !== this.previous || next !== this.expected ||
        following === selected || following === next || !isFanqiePlaybackPlaceholder(following) ||
        this.jobs.has(following) || this.peek(following) || shouldLimitVideoPrefetch() ||
        !this.peek(selected)?.startsWith('file:///')) return;
    // 当前还没有可接管的下一集时，只有刚接管后立即上滑才允许和紧邻的一集重叠。
    if (!this.peek(next) && (!this.jobs.has(next) || Date.now() - this.selectedAt > 450)) return;
    const controller = this.request(following);
    this.tentative = controller;
    return () => {
      if (this.tentative !== controller) return;
      this.tentative = undefined;
      if (this.jobs.get(following)?.controller === controller) this.jobs.delete(following);
      controller.abort();
    };
  }

  // 文件写入比单次手势慢，但能隔一集交错完成时，才有足够的带宽追上连滑。
  private writeAhead(now: number, interval: number) {
    const { latest, previous, free, waiting } = this.progress();
    if (!latest || waiting || free < 1 || latest.ms < 0 || latest.ms > 850 ||
        now < latest.at || now - latest.at > 490) return 0;
    const keepingUp = previous && previous.ms >= 0 && previous.ms <= 850 &&
      latest.at >= previous.at && latest.at - previous.at <= 460;
    // 预取两集能赶上手势时不再多取。给接管、解码和合成画面留出约两成时间。
    if (keepingUp && latest.ms >= 360 && latest.ms >= 1.65 * interval) return 3;
    return free >= 2 ? 2 : 0;
  }

  advance(selected: string, next?: string, following?: string, later?: string, distant?: string) {
    this.tentative = undefined;
    if (this.limited || !next || next === selected || !isFanqiePlaybackPlaceholder(selected) ||
        !isFanqiePlaybackPlaceholder(next) || shouldLimitVideoPrefetch()) return this.clear();
    const now = Date.now();
    const elapsed = now - this.selectedAt;
    const rapid = selected === this.expected && elapsed >= 0 && elapsed <= 700;
    const ready = Boolean(this.peek(selected)?.startsWith('file:///'));
    // 手指可领先下载一集。上一集可能在两次滑动之间才写完，按此刻的进度判断。
    const ahead = rapid && elapsed >= 150 && elapsed <= 450 ? this.writeAhead(now, elapsed) : 0;
    const catchingUp = !ready && rapid && elapsed <= 450 &&
      (ahead > 0 || Boolean(this.previous && this.peek(this.previous)?.startsWith('file:///')));
    const extend = ready || catchingUp;
    const waitForCurrent = !ahead && catchingUp && this.jobs.has(next) ? this.jobs.get(selected)?.done : undefined;
    // 第一次上滑可能比第二集写完早几毫秒。下一次手势仍要检查上一集有没有写完。
    this.expected = next;
    this.selectedAt = now;
    this.previous = selected;
    // 落后且没有新的完成记录时停发新请求，已在写的紧邻一集仍允许完成。
    const targets = new Set<string>();
    if (extend || (rapid && this.jobs.has(next))) targets.add(next);
    // 从冷启动追上来时只补紧邻一集，已有预载任务或当前文件就绪后再扩展。
    const pair = extend && rapid && (ahead > 0 || ready || this.jobs.has(selected)) &&
      following && following !== selected && following !== next &&
      isFanqiePlaybackPlaceholder(following);
    if (pair) targets.add(following);
    const extra = pair && ahead === 3 && later && later !== selected &&
      !targets.has(later) && isFanqiePlaybackPlaceholder(later);
    if (extra) targets.add(later);
    // 选中集已由 warmEpisode 同步接管。丢弃离开窗口的订阅不影响前台。
    for (const [key, { controller }] of this.jobs) {
      if (!targets.has(key) && !(key === selected && waitForCurrent)) {
        this.jobs.delete(key);
        controller.abort();
      }
    }
    for (const url of targets) {
      if (this.jobs.has(url) || this.peek(url)) continue;
      // 缺少近期进度并且已有两集在写入时，先等当前集完成。
      this.request(url, url !== next ? waitForCurrent : undefined);
    }
    this.hint?.abort();
    const hint = extra ? distant : later;
    // 窗口外只查一集地址，给下次滑动省一次往返。
    if (pair && hint && hint !== selected && !targets.has(hint) && isFanqiePlaybackPlaceholder(hint)) {
      this.hint = new AbortController();
      void this.locate(hint, this.hint.signal).catch(() => {});
    }
  }

  reduce() {
    this.limited = true;
    this.clear();
  }

  clear() {
    this.tentative = undefined;
    this.expected = undefined;
    this.previous = undefined;
    this.hint?.abort();
    this.hint = undefined;
    for (const job of this.jobs.values()) job.controller.abort();
    this.jobs.clear();
  }
}

interface DramaBufferState {
  selected?: string;
  fromBeginning?: boolean;
  canPrefetch: boolean;
  canResolve: boolean;
  isWeb: boolean;
  forceProxy: boolean;
}

/**
 * 短剧连滑保留重叠的下载。第 2、3 集中已经准备的第 3 集可以直接成为下一个目标。
 * 每集只取首片，原生端只提前解析短效地址，解码器仍由 VideoPlayer 单独管理。
 */
export class DramaEpisodeBuffer {
  private readonly jobs = new Map<string, {
    controller: AbortController;
    forceProxy: boolean;
    address: Promise<string>;
    media: boolean;
    done: boolean;
  }>();
  private pauseTimer?: ReturnType<typeof setTimeout>;
  private pauseAt = 0;
  private continueUntil = 0;
  private dynamicLeadUntil = 0;
  private fastUntil = 0;
  private quickSwitch?: { at: number; consecutive: boolean };
  private initial = true;

  private revision = 0;
  private openingTimer?: ReturnType<typeof setTimeout>;

  update(urls: readonly string[], options: DramaBufferState) {
    this.schedule(urls, options, false);
  }

  private schedule(urls: readonly string[], options: DramaBufferState, stagger: boolean) {
    const revision = ++this.revision;
    if (this.openingTimer) clearTimeout(this.openingTimer);
    this.openingTimer = undefined;
    const { canPrefetch, canResolve, isWeb, forceProxy } = options;
    if (shouldLimitVideoPrefetch() || (typeof document !== 'undefined' && document.hidden)) {
      this.clear();
      return;
    }
    const promoted = options.selected ? this.jobs.get(options.selected) : undefined;
    const selected = isWeb ? options.selected : undefined;
    const active = selected && isHuangguoPlaybackPlaceholder(selected)
      ? peekResolvedHuangguoPlaybackUrl(selected) : selected;
    const now = Date.now();
    // 仅对实测慢清单或快速连切的动态点播额外查清单，第三集不下载视频数据。
    const playlist = active && resolveWebPrefetchUrl(active, forceProxy);
    const lead = playlist ? hlsPlaylistLead(playlist) : 0;
    const slow = lead > 0;
    // 实际开播地址确定后即可并行取邻集清单。未命中本集首片时，仍等待可播余量再取视频。
    const opening = this.initial && options.fromBeginning && playlist && isHlsStreamLikeUrl(playlist) && canUseHlsMediaSource();
    const start = playlist && (canResolve || canPrefetch || opening)
      ? getWarmDramaStart(playlist, (canPrefetch || canResolve) && options.fromBeginning) : undefined;
    const openedWarm = stagger || Boolean(opening && slow && start);
    // 清单响应快而视频本体传得慢时，只排紧邻首片，避免预取多集反过来阻塞正在播放的内容。
    const busy = start && start.elapsedMs > 500;
    if (active || canResolve || canPrefetch) this.initial = false;
    if (canPrefetch) {
      this.continueUntil = slow && !busy ? now + 1100 : 0;
      // 清单虽快，用户连按时，等下一次首帧回调再补位也可能错过下一集。
      // 只沿用已测得的小首片和最近一次充足缓冲，正常观看仍只准备两集。
      this.fastUntil = !slow && options.fromBeginning && start?.origin && start.elapsedMs <= 180 ? now + 1100 : 0;
    }
    // 刚收到充足缓冲的信号时，连续接管中的首片可以马上补位。
    const fast = options.fromBeginning && now < this.fastUntil && !busy;
    const sliding = selected && promoted?.media && promoted.forceProxy === forceProxy &&
      (now < this.continueUntil || fast) && isHlsStreamLikeUrl(selected);
    const dynamic = selected && isHuangguoPlaybackPlaceholder(selected);
    // 接管时本集首片可能还在路上。短时间沿用上次慢清单、小首片的实测结果，
    // 避免滑动后把已能并行准备的第四份清单推迟一集。视频首片仍只给前两个目标。
    if (!dynamic || busy || (promoted && promoted.forceProxy !== forceProxy) ||
        (canResolve && !options.fromBeginning)) {
      this.dynamicLeadUntil = 0;
    } else if (canPrefetch) {
      this.dynamicLeadUntil = options.fromBeginning && lead === 2 && start?.origin ? this.continueUntil : 0;
    }
    // 动态地址还差一次往返。接管预载时可多查一份清单，极短时间内再次切换再加一份。
    // 未解析出前台地址时也要保留已经发出的清单，不能每次松手都撤销重发。
    if (!dynamic || busy || (promoted && promoted.forceProxy !== forceProxy) ||
        (canResolve && !options.fromBeginning) || (canPrefetch && !fast)) {
      this.quickSwitch = undefined;
    } else if (sliding && fast) {
      this.quickSwitch = { at: now, consecutive: Boolean(this.quickSwitch && now - this.quickSwitch.at <= 220) };
    }
    const since = this.quickSwitch ? now - this.quickSwitch.at : Infinity;
    const extraPlaylist = (slow || now < this.continueUntil || since < 1100) &&
      urls[2] && isHlsStreamLikeUrl(urls[2]);
    const dynamicLead = extraPlaylist && dynamic && !busy &&
      ((lead === 2 && start?.origin) || now < this.dynamicLeadUntil || (this.quickSwitch?.consecutive && since < 650)) &&
      urls[3] && isHuangguoPlaybackPlaceholder(urls[3]);
    const targets = new Set(urls.slice(0, dynamicLead ? 4 : extraPlaylist ? 3 : 2).filter((url) =>
      url && (isWeb || isHuangguoPlaybackPlaceholder(url) || isFanqiePlaybackPlaceholder(url))));
    for (const [url, job] of this.jobs) {
      if (!targets.has(url) || ((canResolve || canPrefetch) && job.forceProxy !== forceProxy)) {
        this.jobs.delete(url);
        job.controller.abort();
      }
    }
    if (!canPrefetch) {
      // 仍有画面但缓冲刚降到阈值以下时，允许慢源上唯一的邻集请求收尾。
      // 停滞、切集会重新收紧期限，隐藏和退出仍立即清理。
      // 冷开时唯一的低优先级请求可能排在首片之后，首帧前先留一次排队时间。
      const grace = stagger ? 3400 : canResolve && busy ? Math.min(2400, start.elapsedMs * 2 + 200) : 400;
      if (this.pauseTimer && (sliding || now + grace < this.pauseAt)) {
        clearTimeout(this.pauseTimer);
        this.pauseTimer = undefined;
      }
      if (!this.pauseTimer && (this.jobs.size || sliding || openedWarm)) {
        this.pauseAt = now + grace;
        this.pauseTimer = setTimeout(() => {
          this.pauseTimer = undefined;
          for (const [url, job] of this.jobs) {
            if (job.media && !job.done) {
              this.jobs.delete(url);
              job.controller.abort();
            }
          }
        }, grace);
      }
      if (!canResolve && !promoted && !opening && !stagger) return;
    } else {
      if (this.pauseTimer) clearTimeout(this.pauseTimer);
      this.pauseTimer = undefined;
    }
    for (const url of targets) {
      if (opening && !canResolve && !canPrefetch && !isHlsStreamLikeUrl(url)) continue;
      const file = isFanqiePlaybackPlaceholder(url);
      // 先前的快速上滑可能已为这一集启动完整文件。查地址的任务无需再查一次，
      // 也不应成为阻止该下载取消的新订阅者。
      if (file && !isWeb && episodeRequests.has(url)) continue;
      if (!this.jobs.has(url)) {
        const controller = new AbortController();
        const { signal } = controller;
        const address = file
          ? prepareFanqieEpisodeLocation(url, signal).then(() => url)
          : resolvePlaybackEpisode(url, signal);
        this.jobs.set(url, { controller, forceProxy, address, media: false, done: false });
        void address.then(async (resolved) => {
          if (file || signal.aborted || !isWeb || shouldLimitVideoPrefetch() || this.jobs.get(url)?.media) return;
          const target = resolveWebPrefetchUrl(resolved, forceProxy);
          await prefetchNextEpisodeManifest(target, { signal, warmSegments: false });
          if (!opening || start || !playlist || forceProxy || url !== urls[0] || signal.aborted || revision !== this.revision) return;
          const delay = adjacentDramaDelay(playlist, target);
          if (delay === undefined) return;
          this.openingTimer = setTimeout(() => {
            if (!signal.aborted && revision === this.revision && adjacentDramaDelay(playlist, target) === 0) {
              prepareDramaContinuation(playlist, signal);
              this.schedule(urls, options, true);
            }
          }, delay);
        }).catch(() => {
          if (this.jobs.get(url)?.controller === controller) this.jobs.delete(url);
        });
      }
      const job = this.jobs.get(url)!;
      // 两集可准备首片，只有紧邻的一集可以开始生成完整文件。
      if (!isWeb || job.media || (url !== urls[0] && (file || busy || url !== urls[1]))) continue;
      const early = sliding || (openedWarm && url === urls[0]);
      if (!canPrefetch && !(early && isHlsStreamLikeUrl(url))) continue;
      job.media = true;
      const { signal } = job.controller;
      void job.address.then(async (resolved) => {
        if (signal.aborted || shouldLimitVideoPrefetch() ||
            (typeof document !== 'undefined' && document.hidden)) return;
        if (file) {
          const localUrl = await resolvePlaybackEpisode(url, signal);
          prepareLocalDramaVideo(localUrl, signal);
          return;
        }
        await prefetchNextEpisodeManifest(resolveWebPrefetchUrl(resolved, forceProxy), {
          signal, segmentCount: 1, previousStart: busy ? start : undefined,
          drama: stagger && playlist ? { previousPlaylist: playlist } : undefined,
        });
      }).catch(() => {}).finally(() => { job.done = true; });
    }
  }

  clear() {
    this.revision++;
    if (this.openingTimer) clearTimeout(this.openingTimer);
    this.openingTimer = undefined;
    this.continueUntil = 0;
    this.dynamicLeadUntil = 0;
    this.fastUntil = 0;
    this.quickSwitch = undefined;
    if (this.pauseTimer) clearTimeout(this.pauseTimer);
    this.pauseTimer = undefined;
    for (const job of this.jobs.values()) job.controller.abort();
    this.jobs.clear();
  }
}

/** 同一播放器只安排一个后台队列。首帧、缓冲和切集都由上层控制。 */
export function schedulePlaybackWarmup(options: {
  episodes: readonly WarmableVideoEpisode[];
  currentIndex: number;
  nextDrama?: WarmableVideoItem | null;
  nextDramaEpisode?: WarmableVideoEpisode;
  isWeb: boolean;
  forceProxy: boolean;
}): (() => void) | undefined {
  const { episodes, currentIndex, isWeb, forceProxy } = options;
  // 原生端由 VideoPlayer 直接准备可接管的播放器实例。
  if (!isWeb || currentIndex < 0 || shouldLimitVideoPrefetch()) return;
  const nextUrl = episodes[currentIndex + 1]?.url;
  // 连续切集时只准备同剧内容，避免下部剧的分集请求反复被取消。
  const nextDrama = currentIndex === episodes.length - 1 ? options.nextDrama : null;
  if (!nextUrl && !nextDrama) return;
  const controller = new AbortController();
  const { signal } = controller;
  const run = async () => {
    if (nextUrl) {
      try {
        const resolved = await resolvePlaybackEpisode(nextUrl, signal);
        if (signal.aborted) return;
        await prefetchNextEpisodeManifest(resolveWebPrefetchUrl(resolved, forceProxy), { signal });
      } catch {
        // 下一集解析失败不影响当前播放。
      }
    }
    if (signal.aborted) return;
    if (nextDrama) warmNextDramaCandidate(nextDrama, {
      signal, forceProxy, isWeb, warmSegments: true,
      episode: options.nextDramaEpisode,
    });
    const second = episodes[currentIndex + 2]?.url;
    if (second && !isFanqiePlaybackPlaceholder(second) && !isHuangguoPlaybackPlaceholder(second)) {
      void prefetchNextEpisodeManifest(resolveWebPrefetchUrl(second, forceProxy), { signal, warmSegments: false });
    }
  };
  const timer = setTimeout(() => { void run(); }, 250);
  return () => {
    clearTimeout(timer);
    controller.abort();
  };
}

/**
 * 在最后一集提前准备下一部的首片，其余时间只取首集元数据。
 */
export function warmNextDramaCandidate(
  nextDrama: WarmableVideoItem | null | undefined,
  options?: {
    signal?: AbortSignal;
    forceProxy?: boolean;
    isWeb?: boolean;
    warmSegments?: boolean;
    episode?: WarmableVideoEpisode;
  }
): void {
  if (!nextDrama || nextDrama.isLive || options?.signal?.aborted) return;
  const firstEp = options?.episode ?? pickTargetEpisodeForWarmup(nextDrama);
  const rawUrl = firstEp?.url ?? '';
  if (!rawUrl) return;

  if (isFanqiePlaybackPlaceholder(rawUrl)) {
    if (options?.isWeb && options.warmSegments) {
      // 末集且当前缓冲充足时才准备下一部的实际播放地址。桌面端解析后已生成本地文件。
      void resolvePlaybackEpisode(rawUrl, options.signal).catch(() => {});
      return;
    }
    const parsed = parseFanqiePlaceholder(rawUrl);
    const seriesId = parsed?.kind === 'series' ? parsed.seriesId : nextDrama.id;
    prefetchFanqieSeriesEpisodes(seriesId, { signal: options?.signal });
    return;
  }

  if (isHuangguoPlaybackPlaceholder(rawUrl)) {
    // 短效地址留到末集再解析，避免每次切集取消又重发同一请求。
    if (!options?.isWeb || !options.warmSegments) {
      preconnectStreamOrigin(HUANGGUO_ORIGIN);
      return;
    }
    void resolvePlaybackEpisode(rawUrl, options.signal).then((url) =>
      prefetchNextEpisodeManifest(resolveWebPrefetchUrl(url, options.forceProxy), { signal: options.signal })
    ).catch(() => {});
    return;
  }

  if (options?.isWeb === false) return;
  const targetUrl = resolveWebPrefetchUrl(rawUrl, Boolean(options?.forceProxy));
  void prefetchNextEpisodeManifest(targetUrl, { signal: options?.signal, warmSegments: Boolean(options?.warmSegments) });
}
