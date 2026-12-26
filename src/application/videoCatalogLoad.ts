import { fetchMacCmsCategories, isMacCmsCatalogUrl, type MacCmsCatalogParams, type MacCmsCategory } from '../infrastructure/video/macCmsClient';
import { isFanqieOfficialManjuCatalogUrl } from '../infrastructure/video/fanqieDramaSource';
import { isHuangguoCatalogUrl } from '../infrastructure/video/huangguoDramaSource';
import { fetchVideoSourceCatalog } from '../infrastructure/video/m3uPlaylistClient';
import { isVideoCatalogSnapshotStale, loadVideoCatalogSnapshot, saveVideoCatalogSnapshot, videoCatalogGeneration, type VideoCatalogSnapshot } from '../infrastructure/video/videoCatalogCache';

type OpeningRequest = Pick<MacCmsCatalogParams, 'catalogUrl' | 'adultSource' | 'fetchImpl' | 'sortMode'> & { cacheKey: string };

export function videoPageCacheKey(sourceId: string, categoryId?: string | null, sortMode?: MacCmsCatalogParams['sortMode']) {
  const base = `${sourceId}::${categoryId ?? ''}`;
  return sortMode && sortMode !== 'hot' ? `${base}::${sortMode}` : base;
}

let opening: {
  request: OpeningRequest;
  generation: number;
  controller: AbortController;
  timeout: ReturnType<typeof setTimeout>;
  page: ReturnType<typeof fetchVideoSourceCatalog>;
} | undefined;

/** 直接打开书城或按下片源时先取首页。只保留一次交接，未选中前不写入片单缓存。 */
export function prepareOpeningVideoPage(request: OpeningRequest) {
  if (!isMacCmsCatalogUrl(request.catalogUrl) && !isHuangguoCatalogUrl(request.catalogUrl) &&
      !isFanqieOfficialManjuCatalogUrl(request.catalogUrl)) return;
  const cached = loadVideoCatalogSnapshot(request.cacheKey);
  if (cached?.catalogUrl === request.catalogUrl && !isVideoCatalogSnapshotStale(cached)) return;
  if (opening) {
    clearTimeout(opening.timeout);
    opening.controller.abort();
  }
  const controller = new AbortController();
  const discard = () => {
    if (opening?.controller !== controller) return;
    clearTimeout(opening.timeout);
    opening = undefined;
    controller.abort();
  };
  const page = fetchVideoSourceCatalog({ ...request, page: 1, skipCategoryHydrate: true, signal: controller.signal });
  opening = { request, page, generation: videoCatalogGeneration(), controller, timeout: setTimeout(discard, 1500) };
  void page.catch(discard);
  return discard;
}

function takeOpeningPage(cacheKey: string, params: MacCmsCatalogParams) {
  const ready = opening;
  if (!ready) return;
  opening = undefined;
  clearTimeout(ready.timeout);
  const { request, controller, page } = ready;
  if (ready.generation !== videoCatalogGeneration() || request.cacheKey !== cacheKey ||
      request.catalogUrl !== params.catalogUrl || Boolean(request.adultSource) !== Boolean(params.adultSource) ||
      request.fetchImpl !== params.fetchImpl || request.sortMode !== params.sortMode ||
      params.categoryId || params.query || params.timeoutMs) {
    controller.abort();
    return;
  }
  const abort = () => controller.abort();
  params.signal?.addEventListener('abort', abort, { once: true });
  return page.finally(() => params.signal?.removeEventListener('abort', abort));
}

export function requestVideoCategories(
  request: MacCmsCatalogParams,
  skipCategories: boolean,
): Promise<MacCmsCategory[] | null> | undefined {
  const { catalogUrl, signal, fetchImpl, adultSource } = request;
  if (skipCategories || signal?.aborted || request.categoryId || !isMacCmsCatalogUrl(catalogUrl)) return;
  return fetchMacCmsCategories({ catalogUrl, signal, fetchImpl }).then((result) => {
    if (signal?.aborted || !result?.length) return null;
    return adultSource ? result.map((cat) => ({ ...cat, adult: true })) : result;
  }).catch(() => null);
}

/** 分类可先于或晚于片单到达。首屏不等分类，分页后迟到的分类也不覆盖影片。 */
export async function loadVideoFirstPage(
  params: MacCmsCatalogParams & { cacheKey: string; skipCategories: boolean },
  onPage: (page: VideoCatalogSnapshot) => void,
  onCategories: (categories: MacCmsCategory[]) => void,
  onPreview?: (page: VideoCatalogSnapshot) => void,
): Promise<void> {
  const { cacheKey, skipCategories, ...request } = params;
  const { catalogUrl, signal } = request;
  if (signal?.aborted) return;
  const generation = videoCatalogGeneration();
  let categories: MacCmsCategory[] | undefined;
  let firstPage: VideoCatalogSnapshot | undefined;
  const detail = takeOpeningPage(cacheKey, request) ?? fetchVideoSourceCatalog(
    { ...request, page: 1, skipCategoryHydrate: true },
    onPreview && ((page) => {
      if (signal?.aborted) return;
      onPreview({
        cacheKey, catalogUrl, items: page.items, categories: page.categories ?? [],
        page: 1, nextPage: null, partial: true, loadedAt: Date.now(),
      });
    })
  );
  const optionalCategories = requestVideoCategories(request, skipCategories);
  let pendingCategories = Boolean(optionalCategories);
  void optionalCategories?.then((result) => {
    pendingCategories = false;
    if (signal?.aborted || !result) return;
    categories = result;
    if (firstPage) {
      saveVideoCatalogSnapshot({ ...firstPage, categories, pendingCategories: false }, generation);
      onCategories(categories);
    }
  });
  const page = await detail;
  if (signal?.aborted) return;
  firstPage = {
    cacheKey, catalogUrl, items: page.items, categories: categories ?? page.categories ?? [],
    pendingCategories,
    page: page.page, nextPage: page.nextPage, loadedAt: Date.now(),
    unavailableSections: page.unavailableSections, updatedHint: page.updatedHint,
  };
  saveVideoCatalogSnapshot(firstPage, generation);
  onPage(firstPage);
}

/** 浏览多个源和分类时只保留近期页面，历史首页仍可从快照恢复。 */
export function putVideoPage(
  pages: Record<string, VideoCatalogSnapshot>,
  page: VideoCatalogSnapshot,
  invalidatePrefix?: string,
): Record<string, VideoCatalogSnapshot> {
  const next = { ...pages };
  if (invalidatePrefix) {
    for (const key of Object.keys(next)) {
      if (key.startsWith(invalidatePrefix)) delete next[key];
    }
  }
  delete next[page.cacheKey];
  const keys = Object.keys(next);
  if (keys.length >= 16) delete next[keys[0]!];
  next[page.cacheKey] = page;
  return next;
}
