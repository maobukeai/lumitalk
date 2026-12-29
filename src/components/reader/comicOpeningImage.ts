import { Image, Platform } from 'react-native';
import { NATIVE_COMIC_BUDGET } from './comicBuffer';
import { comicCrossOrigin } from './comicClarity';
import { getComicImageHeaders, resolveComicImageUrlForWeb, type ComicPageRef } from './comicManifest';

// 带请求头的原生尺寸查询无法取消。跨阅读器限制总量，旧任务退出后再给新页面扩展。
const headerJobs = new Map<string, AbortSignal>();
const HEADER_JOB_LIMIT = 4;
const headerWaiters = new Set<() => void>();

// 双页一次跨过两张。快翻时在已有请求结束时立即补位，避免等整跨加载或下次翻页才重试。
function waitForHeaderSlot(signal: AbortSignal) {
  return new Promise<void>(resolve => {
    const wake = () => {
      signal.removeEventListener('abort', wake);
      headerWaiters.delete(wake);
      resolve();
    };
    headerWaiters.add(wake);
    signal.addEventListener('abort', wake, { once: true });
  });
}

export function openingSource(page?: ComicPageRef) {
  const src = page?.src ?? page?.fallbackSrc;
  if (!src || page?.assetKey || page?.offlineFile || page?.contentTransform || !/^https?:\/\//i.test(src)) return;
  try {
    const url = new URL(src);
    if (!url.username && !url.password) return src;
  } catch {
    // 不让无效的备用地址干扰开读。
  }
}

function openingKind(page?: ComicPageRef) {
  const src = openingSource(page);
  if (src) return getComicImageHeaders(src) ? 'headers' : 'ordinary';
}

/** 详情页的图片走阅读器使用的加载器，开读后可接管未完成的请求。 */
export async function prepareOpeningImage(
  page: ComicPageRef | undefined, signal: AbortSignal, mode?: 'openingPair' | 'rapid' | 'rapidSpread',
) {
  if (signal.aborted) return;
  const src = openingSource(page);
  if (!src) return;
  if (Platform.OS === 'web') {
    if (typeof document === 'undefined') return;
    const link = document.createElement('link');
    link.rel = 'preload';
    link.as = 'image';
    link.fetchPriority = 'low';
    const url = resolveComicImageUrlForWeb(src);
    const cors = comicCrossOrigin(url);
    if (cors) link.crossOrigin = cors;
    link.href = url;
    const release = () => {
      link.remove();
      signal.removeEventListener('abort', release);
    };
    link.onload = link.onerror = release;
    signal.addEventListener('abort', release, { once: true });
    document.head.appendChild(link);
    return true;
  }
  const headers = getComicImageHeaders(src);
  if (headers) {
    // Android 的 getSizeWithHeaders 会通过 Fresco 读取编码图片，阅读器可复用其缓存。
    // 快翻时，两张图片可能已经从预取进入屏内但尚未结束。给后面的图留出位置，
    // 不让它们等下一次翻页才开始。普通阅读、详情页和被取消的任务仍有原来的限制。
    if (Platform.OS !== 'android') return;
    const limit = HEADER_JOB_LIMIT + (mode === 'openingPair' ? 1 : mode ? 2 : 0);
    while (headerJobs.size >= limit || [...headerJobs.values()].some(job => job.aborted)) {
      if (mode !== 'rapidSpread' || signal.aborted || headerJobs.has(src)) return;
      await waitForHeaderSlot(signal);
    }
    if (signal.aborted || headerJobs.has(src)) return;
    headerJobs.set(src, signal);
    try {
      await Image.getSizeWithHeaders(src, headers);
      return true;
    } finally {
      headerJobs.delete(src);
      for (const wake of headerWaiters) wake();
    }
  }
  if (Platform.OS === 'android') {
    // Android 运行时会同步给出可取消的请求编号，跨平台声明只有一个入参。
    const prefetch = Image.prefetch as (uri: string, onRequest: (id: number) => void) => Promise<boolean>;
    // Fresco 关闭预取后不一定再发送完成事件，取消时也要让调用方退出等待。
    let requestId: number | undefined;
    let cancel: () => void;
    const task = new Promise<boolean>((resolve, reject) => {
      cancel = () => {
        if (requestId !== undefined && 'abortPrefetch' in Image) Image.abortPrefetch(requestId);
        resolve(false);
      };
      signal.addEventListener('abort', cancel, { once: true });
      prefetch(src, (id) => { requestId = id; }).then(resolve, reject);
    });
    return task.finally(() => signal.removeEventListener('abort', cancel));
  }
  return Image.prefetch(src);
}

/** 按开读图片的加载方式分批准备，不跨过需要特殊处理的页面。 */
export async function prepareAndroidOpening(
  pages: readonly ComicPageRef[], index: number, signal: AbortSignal,
  canPrepare: () => boolean, onExtended: () => void, spread = false,
) {
  const start = pages.slice(index, index + 5);
  const kind = openingKind(start[0]);
  if (!kind || signal.aborted || !canPrepare()) return;
  const stop = start.findIndex(page => openingKind(page) !== kind);
  const candidates = stop === -1 ? start : start.slice(0, stop);
  const load = (page: ComicPageRef) => prepareOpeningImage(page, signal).catch(() => {});
  const first = Promise.all(candidates.slice(0, 2).map(load));
  if (!candidates[2]) {
    await first;
    return;
  }

  // 前两张一起加载，尽量把带宽留给首屏。先完成时不必等满 125 毫秒。
  let third: ReturnType<typeof load> | undefined;
  const startThird = () => {
    if (!signal.aborted && canPrepare()) third ??= load(candidates[2]!);
  };
  const next = setTimeout(startThird, 125);
  let extra: Promise<unknown> | undefined;
  const loadMore = async () => {
    if (signal.aborted || !canPrepare()) return;
    onExtended();
    const fourth = load(candidates[3]!);
    // 平板双页同时准备封面后的完整两跨。单页和条漫仍等首批空出位置。
    if (kind === 'headers' && !spread) await first;
    if (signal.aborted || !canPrepare()) return fourth;
    const fifth = spread && kind === 'headers'
      ? prepareOpeningImage(candidates[4], signal, 'openingPair').catch(() => {})
      : load(candidates[4]!);
    await Promise.all([fourth, fifth]);
  };
  const extend = candidates.length === 5 ? setTimeout(() => { extra = loadMore(); }, 450) : undefined;
  await first;
  clearTimeout(next);
  startThird();
  await third;
  clearTimeout(extend);
  await extra;
}

/** 只预取编码文件。进入解码窗口后保留在途请求，交给同一图片加载器。 */
export class AndroidComicFiles {
  // 测出宽高后页面对象会更新。相同地址的请求仍然有效。
  private readonly jobs = new Map<string, AbortController>();

  private chapter?: string;
  private lastIndex = -1;
  private expectedIndex = -1;
  private lastAt = 0;
  private forwardInterval = Infinity;
  private rapid = false;
  private opening = false;
  private timer?: ReturnType<typeof setTimeout>;
  private transferring = false;
  private paced = false;

  constructor(private readonly onPacing?: (paced: boolean) => void) {}

  // Fresco 只报告相对进度。首图仍在传输时，不要用远处的图片挤占传输带宽。
  onProgress = ({ nativeEvent: { loaded, total } }: { nativeEvent: { loaded: number; total: number } }) => {
    if (this.timer !== undefined && loaded > 0 && loaded < total * 0.8) this.transferring = true;
  };

  update(pages: readonly ComicPageRef[], index: number, options: {
    full: boolean;
    chapter?: string;
    upcoming?: { pages: readonly ComicPageRef[]; mounted: readonly number[] };
    extended?: boolean;
    strip?: boolean;
    spread?: { count: number; mounted: readonly number[] };
    direct?: boolean;
    measuredBytes?: number;
  }) {
    const { full, extended, strip = false, direct = false, spread } = options;
    if (!pages.length) return this.clear();
    if (this.chapter !== options.chapter) {
      // 切话重置翻页速度和开读定时器，窗口里的同一地址仍能接管。
      this.resetOpening();
      this.chapter = options.chapter;
    }
    const start = this.lastIndex < 0;
    const now = Date.now();
    const continuing = this.opening && index === this.expectedIndex && now - this.lastAt <= 1800;
    if (full || extended || index !== this.lastIndex) this.stopOpening();
    if (index !== this.lastIndex) {
      this.forwardInterval = index === this.expectedIndex && this.lastAt > 0 ? now - this.lastAt : Infinity;
      this.rapid = this.forwardInterval <= (spread ? 420 : strip ? 350 : 220);
      this.lastAt = now;
      this.lastIndex = index;
      this.opening = false;
    }
    this.expectedIndex = index + (spread?.count ?? 1);
    if (extended) this.opening = true;
    // 条漫反向滑动或校正图片高度时，让最远的在途文件再保留三页。
    // 这里仅延长已启动任务的保留范围，仍不会向前请求第七张。
    const nearby = pages.slice(index, index + (spread ? spread.count + 6 : strip ? 10 : 7));
    const left = pages.length - index;
    const upcoming = options.upcoming;
    const limit = (spread?.count ?? 1) + 5;
    // 向回翻一两页时保留已启动的下一话请求。下面的 depth 仍限制新请求的距离。
    const next = upcoming && left <= limit + 2 ? upcoming.pages.slice(0, 4) : [];
    for (const [url, controller] of this.jobs) {
      const matches = (page: ComicPageRef) => (page.src ?? page.fallbackSrc) === url;
      if (!nearby.some(matches) && !next.some(matches)) {
        this.jobs.delete(url);
        controller.abort();
      }
    }
    if (this.paced) return;
    if (upcoming && next.length && (this.rapid || options.measuredBytes)) {
      // 大图可能在话尾耗尽解码预算，继续按原有的前方距离准备文件。
      // 连翻时让窗口越过话尾，已经挂载的页交给阅读器下载。
      const depth = this.rapid ? limit : spread ? spread.count + 3 : 3;
      // 大图连续单页前翻时，到最后一页即可补齐下一话第 3 张。无需扩大本话窗口或解码预算。
      // 安卓可能先把原图缩小再回报尺寸，以实际可放进预算的页数判断。
      const bridge = !spread && !strip && this.forwardInterval <= 350 &&
        (options.measuredBytes ?? 0) >= NATIVE_COMIC_BUDGET / 4;
      const count = this.rapid ? next.length : Math.min(bridge ? 3 : 2, next.length);
      for (let i = 0; i < count && i + left <= depth; i++) {
        if (!upcoming.mounted.includes(i)) this.prepare(next[i], Boolean(spread));
      }
    }
    if (spread) {
      // 双页通常每次跨过两张。保留现有的解码窗口，只在磁盘上补到两跨，快翻时最多三跨。
      const extra = this.rapid || extended || continuing;
      if (extra || options.measuredBytes) {
        const end = spread.count + (extra ? 6 : 4);
        for (let i = spread.count; i < end; i++) {
          if (!spread.mounted.includes(index + i)) this.prepare(nearby[i], true);
        }
      }
      return;
    }
    // 大图提前把解码预算用完时，后面的页面只进文件缓存。正常阅读多留一张，
    // 连续前翻时最多补三张，最远仍是当前页之后第六张。
    const decoded = options.measuredBytes ? Math.ceil(NATIVE_COMIC_BUDGET / options.measuredBytes) : Infinity;
    if (!full && decoded > 0 && decoded <= 5) {
      this.stopOpening();
      const end = Math.min(6, decoded + (this.rapid ? 2 : 0));
      for (let offset = decoded; offset <= end; offset++) this.prepare(nearby[offset]);
      return;
    }
    if (start && !extended && !full && openingSource(nearby[0])) {
      // 跳过详情时，让首图先于原生布局发出。阅读器挂载后直接接管该请求。
      if (direct) this.prepare(nearby[0]);
      if (nearby[2] && openingSource(nearby[1])) this.prepareFirstScreen(nearby, direct);
    }
    // 带来源请求头时，详情页可能还在等首批任务空出位置。优先补第 5 张，已在途的地址会被去重。
    if (extended && !full && openingKind(nearby[4]) === 'headers') this.prepare(nearby[4]);
    // 条漫通常会露出下一张，快速向前滚动时再多备一张，最远不超过当前页之后的第 6 张。
    if (extended || (full && strip)) this.prepare(nearby[5]);
    if (extended || continuing || (full && (!strip || this.opening || this.rapid))) this.prepare(nearby[6]);
  }

  private prepareFirstScreen(pages: readonly ComicPageRef[], direct: boolean) {
    // 逐批排队。即使开读时主线程繁忙，也不会把已到期的三批请求挤在同一帧。
    const finish = () => {
      this.timer = undefined;
      if (this.paced) this.prepare(pages[3]);
      else {
        this.opening = true;
        this.prepare(pages[5]);
        this.prepare(pages[6]);
      }
    };
    const expand = () => {
      if (this.transferring) {
        this.paced = true;
        this.onPacing?.(true);
        this.prepare(pages[2]);
      } else {
        this.prepare(pages[3]);
        this.prepare(pages[4]);
      }
      this.timer = setTimeout(finish, 180);
    };
    this.timer = setTimeout(() => {
      if (!direct || !this.transferring) this.prepare(pages[2]);
      this.timer = setTimeout(expand, direct ? 240 : 145);
    }, direct ? 250 : 65);
  }

  private stopOpening() {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.transferring = false;
  }

  private resetOpening() {
    this.stopOpening();
    if (this.paced) {
      this.paced = false;
      this.onPacing?.(false);
    }
    this.lastIndex = this.expectedIndex = -1;
    this.lastAt = 0;
    this.forwardInterval = Infinity;
    this.rapid = false;
    this.opening = false;
  }

  clear() {
    this.resetOpening();
    this.chapter = undefined;
    for (const job of this.jobs.values()) job.abort();
    this.jobs.clear();
  }

  private prepare(page?: ComicPageRef, spread = false) {
    const url = page?.src ?? page?.fallbackSrc;
    if (!url || this.jobs.has(url) || !openingSource(page)) return;
    const controller = new AbortController();
    this.jobs.set(url, controller);
    const mode = this.rapid ? spread ? 'rapidSpread' : 'rapid' : undefined;
    void prepareOpeningImage(page, controller.signal, mode).then(started => {
      // 请求头配额已满时没有真正发起。后续窗口更新时可再试。
      if (!started && this.jobs.get(url) === controller) this.jobs.delete(url);
    }).catch(() => {});
  }
}
