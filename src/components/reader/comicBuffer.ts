import type { ComicPageRef } from './comicManifest';

/** 每次阅读独享。翻页不取消下一话，真正跳转到别处、刷新或退出才中止请求。 */
export class ComicChapterBuffer {
  private readonly entries = new Map<string, { pages: ComicPageRef[]; expires: number }>();
  private readonly pending = new Map<string, { controller: AbortController; result: Promise<ComicPageRef[]> }>();

  peek(key: string): ComicPageRef[] | undefined {
    const entry = this.entries.get(key);
    if (!entry) return;
    if (entry.expires <= Date.now()) {
      this.entries.delete(key);
      return;
    }
    return entry.pages;
  }

  get(
    key: string,
    start: (signal: AbortSignal) => Promise<ComicPageRef[]>,
    refresh = false,
  ): Promise<ComicPageRef[]> {
    if (refresh) {
      this.entries.delete(key);
      this.cancel(key);
    }
    const cached = this.peek(key);
    if (cached) return Promise.resolve(cached);
    const existing = this.pending.get(key);
    if (existing) return existing.result;

    const controller = new AbortController();
    const result = Promise.resolve().then(() => {
      if (controller.signal.aborted) throw new Error('已取消章节加载');
      return start(controller.signal);
    }).then((pages) => {
      if (!controller.signal.aborted && pages.length) {
        this.entries.set(key, { pages, expires: Date.now() + 10 * 60_000 });
        while (this.entries.size > 4) this.entries.delete(this.entries.keys().next().value!);
      }
      return pages;
    }).finally(() => {
      if (this.pending.get(key)?.controller === controller) this.pending.delete(key);
    });
    this.pending.set(key, { controller, result });
    return result;
  }

  private cancel(key: string) {
    const request = this.pending.get(key);
    this.pending.delete(key);
    request?.controller.abort();
  }

  retain(current?: string, upcoming?: string) {
    for (const key of this.pending.keys()) {
      if (key !== current && key !== upcoming) this.cancel(key);
    }
  }

  clear() {
    this.retain();
    this.entries.clear();
  }
}

export type ComicConnection = 'normal' | 'limited' | 'paused';

export function getComicConnection(): ComicConnection {
  if (typeof document !== 'undefined' && document.hidden) return 'paused';
  const info = (globalThis.navigator as { connection?: { saveData?: boolean; effectiveType?: string } } | undefined)?.connection;
  return info?.saveData || /^(?:slow-2g|2g|3g)$/.test(info?.effectiveType ?? '') ? 'limited' : 'normal';
}

export function shouldPrepareComicChapter(
  currentIndex: number, total: number, spread: boolean, connection: ComicConnection,
): boolean {
  if (connection !== 'normal' || !total) return false;
  // 留出清单和头几张图片的两次网络往返，短章节也不等到最后一屏。
  const remaining = total - currentIndex - 1;
  return remaining <= (spread ? 10 : 8) || (currentIndex + 1) / total >= 0.68;
}

/** 常规滚动按有序页顶坐标二分定位。布局尚未上报完整时略过空洞。 */
export function comicPageAtOffset(
  positions: readonly number[] | ((index: number) => number | undefined),
  count: number,
  y: number,
): number {
  const read = typeof positions === 'function' ? positions : (index: number) => positions[index];
  let low = 0;
  let high = (typeof positions === 'function' ? count : Math.min(count, positions.length)) - 1;
  let result = 0;
  while (low <= high) {
    const middle = (low + high) >>> 1;
    let index = middle;
    let top = read(index);
    while (index > low && !Number.isFinite(top)) top = read(--index);
    if (!Number.isFinite(top)) {
      low = middle + 1;
    } else if (top! <= y) {
      result = index;
      low = middle + 1;
    } else {
      high = index - 1;
    }
  }
  return result;
}

/** 旋转屏幕时保留视口 35% 处的阅读行。图片宽度改变后，按页内比例换算新坐标。 */
export function reflowStrip(
  from: { offsets: readonly number[]; height: number; padding: number },
  to: { offsets: readonly number[]; height: number; padding: number },
  scrollY: number,
) {
  if (!(scrollY > 0) || from.offsets.length < 2 || from.offsets.length !== to.offsets.length) return;
  const line = scrollY + from.height * 0.35 - from.padding;
  const pageIndex = comicPageAtOffset(from.offsets, from.offsets.length - 1, line);
  const oldTop = from.offsets[pageIndex]!;
  const oldHeight = from.offsets[pageIndex + 1]! - oldTop;
  if (!(oldHeight > 0)) return;
  const fraction = Math.max(0, Math.min(1, (line - oldTop) / oldHeight));
  const newTop = to.offsets[pageIndex]!;
  const newHeight = to.offsets[pageIndex + 1]! - newTop;
  const offset = Math.max(0, Math.round(newTop + newHeight * fraction + to.padding - to.height * 0.35));
  return { pageIndex, offset, withinPage: offset - newTop };
}

export interface ComicSlot {
  key: string;
  index: number;
  visible: boolean;
  upcoming: boolean;
  /** 大图先保留浏览器已发出的请求，进入显示范围后再绘制。 */
  fileOnly?: boolean;
  /** 文件已就绪，成为紧邻的下一页时允许额外解码一张大图。 */
  decodeAhead?: boolean;
}

export function stripPageHeight(containerWidth: number, viewportHeight: number, ratio: number) {
  if (!(containerWidth > 0)) return Math.round(viewportHeight * 0.9);
  // 真实条漫可能长于 25 倍页宽。仅限制异常清单造成的极端布局尺寸。
  const safeRatio = ratio > 0 && Number.isFinite(ratio) ? ratio : 0.7;
  return Math.max(1, Math.min(131072, Math.round(containerWidth / safeRatio)));
}

/** 末项是整章高度，始终保有未挂载页的逻辑位置，可直接跳到远处。 */
export function getStripOffsets(pages: readonly ComicPageRef[], width: number, viewportHeight: number): number[] {
  const offsets = [0];
  for (const page of pages) {
    const ratio = page.width && page.height ? page.width / page.height : 0.7;
    offsets.push(offsets[offsets.length - 1]! + stripPageHeight(width, viewportHeight, ratio));
  }
  return offsets;
}

type StripRow = { key: string; slot: ComicSlot } | { key: string; height: number };

export function buildStripRows(slots: readonly ComicSlot[], offsets: readonly number[]): StripRow[] {
  const rows: StripRow[] = [];
  if (offsets.length < 2) return rows;
  let cursor = 0;
  const gap = (end: number) => {
    if (end > cursor) rows.push({ key: 'gap-' + cursor, height: offsets[end]! - offsets[cursor]! });
  };
  for (const slot of slots.filter((s) => !s.upcoming).sort((a, b) => a.index - b.index)) {
    gap(slot.index);
    rows.push({ key: slot.key, slot });
    cursor = slot.index + 1;
  }
  gap(offsets.length - 1);
  for (const slot of slots) if (slot.upcoming) rows.push({ key: slot.key, slot });
  return rows;
}

/** 只延续同一话内连续向前翻页的实测尺寸。跳转、回翻或停顿后不再沿用旧尺寸。 */
export interface ComicTurn {
  index: number;
  at: number;
  bytes: number;
  rapid: boolean;
}

export function advanceComicPage(previous: ComicTurn, index: number, at = 0, measured = 0): ComicTurn {
  if (!at) return { index, at: 0, bytes: 0, rapid: false };
  const rapid = previous.index + 1 === index && previous.at > 0 && at >= previous.at && at - previous.at <= 220;
  return { index, at, rapid, bytes: rapid ? Math.max(previous.bytes, measured) : measured };
}

export const WEB_COMIC_DECODE_BYTES = 30 * 1024 * 1024;
const WEB_LARGE_PAGE_BYTES = 48 * 1024 * 1024;
export const NATIVE_COMIC_BUDGET = 36 * 1024 * 1024;

/** 窗口内的图片节点可以直接晋升到前台，即便图片服务器禁止 HTTP 缓存也不需要再发请求。 */
export function planComicWindow(options: {
  chapterKey: string;
  total: number;
  displayIndices: readonly number[];
  nextKey?: string;
  nextCount?: number;
  strip: boolean;
  /** 原生条漫回滑时优先保留上一屏。 */
  reverse?: boolean;
  /** 网络双页阅读每次会前进两张，封面单独显示时也需要为下一跨页留位。 */
  spread?: boolean;
  /** 只对无需转换的在线网页图片保留未解码节点。 */
  canKeepFile?: (index: number, upcoming: boolean) => boolean;
  /** 首屏已有至少两张由详情页提前发起的浏览器请求。 */
  hinted?: boolean;
  /** 安卓首屏检测到图片持续传输时，限制同时下载的页数。 */
  paced?: boolean;
  native: boolean;
  /** 浏览器报告的近似内存。不支持时沿用常规解码限制。 */
  deviceMemory?: number;
  connection: ComicConnection;
  /** 单页快速前进时最近一次连续翻页中实测的图片大小。 */
  rapidBytes?: number;
  /** 已完成的图片及按分辨率估算的解码字节，零表示未取得尺寸。 */
  settled: ReadonlyMap<string, number>;
}): ComicSlot[] {
  const { chapterKey, total, displayIndices, nextKey, nextCount, strip, native, connection, settled } = options;
  if (!total || !displayIndices.length) return [];
  const full = connection === 'normal';
  const first = Math.min(...displayIndices);
  const last = Math.max(...displayIndices);
  let ahead = full ? (native ? 4 : 6) : connection === 'limited' ? 1 : 0;
  let behind = full ? (native ? 1 : 2) : 0;
  let budget = native ? NATIVE_COMIC_BUDGET : 60 * 1024 * 1024;
  let maxPending = full ? (native ? 2 : options.hinted ? 5 : 3) : 1;
  let estimate = 5 * 1024 * 1024;
  if (full) {
    // 首屏和跳页优先加载屏内图。尺寸已知后，在途图片也按较大的一张计，避免补位后又撤销。
    const measured = displayIndices.some((index) => settled.get(chapterKey + ':' + index)) ||
      settled.get(chapterKey + ':' + (first - 1));
    const recent = !strip && displayIndices.length === 1 ? options.rapidBytes ?? 0 : 0;
    if (measured || recent) {
      estimate = Math.max(estimate, recent, ...settled.values());
      // 宽屏双页最多准备四组跨页，同时留住刚看过的一组。大图沿用原有窗口。
      if (!native && !strip && options.spread && estimate * 9 < budget) {
        budget = 72 * 1024 * 1024;
        // 后两跨都已就绪时，优先留下刚读过的两跨。向前仍有三跨，回翻一跨无需再下载更早的图片。
        const ready = (index: number) => (settled.get(chapterKey + ':' + index) ?? 0) > 0;
        if (first >= 4 && estimate * 11 < budget && ready(first - 4) && ready(first - 3) &&
            ready(last + 1) && ready(last + 2) && ready(last + 3) && ready(last + 4)) {
          behind = 4;
        } else {
          ahead = 8;
        }
      }
      // 条漫相邻屏会重叠，在途数量已包括所有未完成的屏内页。
      const available = Math.floor(budget / estimate) - (strip ? 1 : displayIndices.length);
      // 读到实际尺寸后再填充前方窗口。
      maxPending = Math.min(ahead, Math.max(2, available));
      // 第一页无需回看。快速前翻时把上一页的位置让给前方，总数仍不超过六张。
      if (native && !strip && (first === 0 || recent > 0) && displayIndices.length === 1 && total - first > 5 && estimate * 5 < budget) {
        ahead = 5;
        behind = 0;
        maxPending = 6;
      }
    }
  }
  if (native && options.paced) maxPending = Math.min(maxPending, 3);
  const slots: ComicSlot[] = [];
  const currentBytes = settled.get(chapterKey + ':' + first) ?? 0;
  const singleWeb = !native && full && !strip && !options.spread && displayIndices.length === 1 &&
    (options.deviceMemory ?? 0) >= 4;
  const prepareLarge = singleWeb && currentBytes > 0 && currentBytes <= WEB_LARGE_PAGE_BYTES;
  // 已看到相邻大图后可以多备一张，连续快翻再多备一张。下一话最多保留五张普通单页文件。
  const extraFile = singleWeb && currentBytes > WEB_COMIC_DECODE_BYTES &&
    ((settled.get(chapterKey + ':' + (first - 1)) ?? 0) > 0 || (settled.get(chapterKey + ':' + (last + 1)) ?? 0) > 0);
  const spreadFiles = options.spread && !strip;
  const fileLimit = spreadFiles || (extraFile && options.rapidBytes) ? 6 : extraFile ? 5 : 4;
  const nextLimit = native ? 2 : Math.min(spreadFiles ? 7 : 5, Math.max(fileLimit, maxPending));
  let pending = 0;
  let bytes = 0;
  const add = (index: number, visible: boolean, upcoming = false) => {
    const key = (upcoming ? nextKey : chapterKey) + ':' + index;
    const cost = settled.get(key);
    // 跨话时保留同一个请求节点。下一话前三页之外只准备在线图片文件，
    // 避免第一屏翻完才等第四页返回，开头几页仍然优先解码。
    if (!visible && (bytes >= budget || (!native && upcoming && index >= 3))) {
      // 预算外可保留前方四至六页的原始请求，双页可提前到三跨。已发出的首屏请求不会因为
      // 第一张图刚量出尺寸就被卸载，禁止 HTTP 缓存的站点也能复用同一节点。
      const distance = (upcoming ? total : 0) + index - last;
      if (native || !full || !options.canKeepFile?.(index, upcoming)) return;
      // 回看只保留已加载的普通图片，不能因为跳页而重新下载前面的图。
      const retain = !upcoming && index < first && (cost ?? 0) > 0;
      const limit = upcoming ? Math.max(fileLimit, maxPending) : fileLimit;
      if (!retain && (distance <= 0 || distance > limit)) return;
      if (cost === undefined && pending >= limit) return;
      if (cost === undefined) pending++;
      slots.push({ key, index, visible, upcoming, fileOnly: true });
      return;
    }
    if (!visible && cost === undefined && pending >= maxPending) return;
    if (cost === undefined) pending++;
    bytes += cost || estimate;
    const slot: ComicSlot = { key, index, visible, upcoming };
    // 大图下载完成时可能仍是 fileOnly，翻页后不会再次触发 load。只给下一页解码机会，
    // 要求当前页也已加载、两张实测都不超过 48 MiB，不扩大下载窗口。
    if (prepareLarge && !visible && (upcoming ? total : 0) + index === last + 1 &&
        cost !== undefined && cost > WEB_COMIC_DECODE_BYTES && cost <= WEB_LARGE_PAGE_BYTES &&
        options.canKeepFile?.(index, upcoming)) slot.decodeAhead = true;
    slots.push(slot);
  };
  for (const i of displayIndices) if (i >= 0 && i < total) add(i, true);
  const remaining = total - last - 1;
  const reversing = full && native && strip && options.reverse && first > 0;
  const addBehind = () => {
    for (let i = 1; i <= Math.min(first, behind); i++) add(first - i, false);
  };
  // 条漫的下一页常已露出一部分，不能被低优先级预取挤掉。
  if (strip && remaining > 0 && ahead > 0) add(last + 1, true);
  if (reversing) {
    // 将最远的一张换成前一屏的图片，沿用同样的内存和并发上限。
    ahead--;
    behind++;
    addBehind();
  }
  for (let i = strip ? 2 : 1; i <= Math.min(remaining, ahead); i++) add(last + i, false);
  if (full && nextKey && nextCount && remaining < ahead) {
    for (let i = 0; i < Math.min(ahead - remaining, nextCount, nextLimit); i++) add(i, false, true);
  }
  if (!reversing) addBehind();
  return slots;
}
