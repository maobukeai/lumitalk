/**
 * 晴语（LumiTalk）全频道内置书源 / 漫源远程搜索模板统一解析器
 *
 * 解决「未加载目录的书源 / 漫源无法被识别支持远程搜索，导致全源聚合或未点开过的源漏搜」问题：
 * - 单一真相来源，供 `bookSourceUseCases.ts` 与 `app/(tabs)/store.tsx` 共用；
 * - 覆盖所有支持在线远程搜索的内置漫源（MangaDex / 再漫画 / 瓜子 / 包子 / 看漫 / 我爱漫画 / GoDa / 漫蛙 / 177 / 开心看 / 漫小肆 / HentaiClap / 喵趣）
 *   与内置书源（17K / 全量 publicWebnovelSources / Libgen / Archive.org / 爱丽丝书屋 / CBETA / OPDS 默认模板）。
 */

import type { BookSourceCatalog } from '../../domain/types';
import { ALICESW_SEARCH_TEMPLATE, isAliceswCatalogUrl } from './aliceswAdultSource';
import { ARCHIVE_ORG_SEARCH_URL_TEMPLATE, isArchiveOrgCatalogUrl } from './archiveOrgEpubSource';
import { BZMANGA_SEARCH_URL_TEMPLATE, isBzmangaCatalogUrl } from './bzmangaComicSource';
import { CBETA_SEARCH_URL_TEMPLATE, isCbetaBookCatalogUrl } from './cbetaCatalogParser';
import { buildMangaDexSearchUrlTemplate } from './comicSourceParser';
import { GODA_SEARCH_URL_TEMPLATE, isGodaCatalogUrl } from './godaComicSource';
import { GUAZIMANHUA_SEARCH_URL_TEMPLATE, isGuazimanhuaCatalogUrl } from './guazimanhuaComicSource';
import { HENTAICLAP_SEARCH_URL_TEMPLATE, isHentaiclapCatalogUrl } from './hentaiclapComicSource';
import { JJMHW_SEARCH_URL_TEMPLATE, isJjmhwCatalogUrl } from './jjmhwComicSource';
import { KANMAN_SEARCH_URL_TEMPLATE, isKanmanCatalogUrl } from './kanmanComicSource';
import { KXMANHUA_SEARCH_URL_TEMPLATE, isKxManhuaCatalogUrl } from './kxmanhuaComicSource';
import { LIBGEN_SEARCH_URL_TEMPLATE, isLibgenCatalogUrl } from './libgenEpubSource';
import { NOVEL_17K_SEARCH_URL_TEMPLATE, is17kCatalogUrl } from './mainlandNovelSources';
import { MANHUAUO_SEARCH_URL_TEMPLATE, isManhuauoCatalogUrl } from './manhuauoComicSource';
import { WMH1234_SEARCH_URL_TEMPLATE, isWmh1234CatalogUrl } from './wmh1234ComicSource';
import { WMANHUA_SEARCH_URL_TEMPLATE, isWmanhuaCatalogUrl } from './wmanhuaComicSource';
import { MANWA_SEARCH_URL_TEMPLATE, isManwaAdultCatalogUrl } from './manwaComicSource';
import { inferDefaultSearchTemplateForFeed } from './opdsParser';
import { getBuiltinWebnovelSearchTemplate } from './publicWebnovelSources';
import { WOIMH_SEARCH_URL_TEMPLATE, isWoimhCatalogUrl } from './woimhComicSource';
import { WORDPRESS_COMIC_SEARCH_URL_TEMPLATE, isWordPressComicCatalogUrl } from './wordpressComicSource';
import { ZAIMANHUA_SEARCH_URL_TEMPLATE, isZaimanhuaCatalogUrl } from './zaimanhuaComicSource';

/**
 * 仅依据 `catalogUrl` 静态推断内置书源 / 漫源的远程搜索模板（无需先加载目录缓存）。
 */
export function resolveBuiltinSearchUrlTemplate(catalogUrl: string): string | undefined {
  const trimmed = catalogUrl.trim();
  if (!trimmed) return undefined;

  const mangaDexTemplate = buildMangaDexSearchUrlTemplate(trimmed);
  if (mangaDexTemplate) return mangaDexTemplate;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return undefined;
  }

  // 1. 内置漫画源
  if (isZaimanhuaCatalogUrl(parsed)) return ZAIMANHUA_SEARCH_URL_TEMPLATE;
  if (isGuazimanhuaCatalogUrl(parsed)) return GUAZIMANHUA_SEARCH_URL_TEMPLATE;
  if (isBzmangaCatalogUrl(parsed)) return BZMANGA_SEARCH_URL_TEMPLATE;
  if (isKanmanCatalogUrl(parsed)) return KANMAN_SEARCH_URL_TEMPLATE;
  if (isWoimhCatalogUrl(parsed)) return WOIMH_SEARCH_URL_TEMPLATE;
  if (isGodaCatalogUrl(parsed)) return GODA_SEARCH_URL_TEMPLATE;
  if (isManwaAdultCatalogUrl(parsed)) return MANWA_SEARCH_URL_TEMPLATE;
  if (isWordPressComicCatalogUrl(parsed)) return WORDPRESS_COMIC_SEARCH_URL_TEMPLATE;
  if (isKxManhuaCatalogUrl(parsed)) return KXMANHUA_SEARCH_URL_TEMPLATE;
  if (isJjmhwCatalogUrl(parsed)) return JJMHW_SEARCH_URL_TEMPLATE;
  if (isHentaiclapCatalogUrl(parsed)) return HENTAICLAP_SEARCH_URL_TEMPLATE;
  if (isManhuauoCatalogUrl(parsed)) return MANHUAUO_SEARCH_URL_TEMPLATE;
  if (isWmh1234CatalogUrl(parsed)) return WMH1234_SEARCH_URL_TEMPLATE;
  if (isWmanhuaCatalogUrl(parsed)) return WMANHUA_SEARCH_URL_TEMPLATE;

  // 2. 内置图书 / 网文 / 电子书源
  if (is17kCatalogUrl(parsed)) return NOVEL_17K_SEARCH_URL_TEMPLATE;
  const webnovelTemplate = getBuiltinWebnovelSearchTemplate(trimmed);
  if (webnovelTemplate) return webnovelTemplate;
  if (isLibgenCatalogUrl(parsed)) return LIBGEN_SEARCH_URL_TEMPLATE;
  if (isArchiveOrgCatalogUrl(parsed)) return ARCHIVE_ORG_SEARCH_URL_TEMPLATE;
  if (isAliceswCatalogUrl(parsed)) return ALICESW_SEARCH_TEMPLATE;
  if (isCbetaBookCatalogUrl(parsed)) return CBETA_SEARCH_URL_TEMPLATE;

  // 3. 标准 OPDS 已知站点默认搜索模板（Gutenberg / 轻小说文库 / arXiv）
  return inferDefaultSearchTemplateForFeed(trimmed) ?? undefined;
}

/**
 * 综合已缓存目录声明的 `searchUrlTemplate` 与静态内置搜索模板，返回该源实际可用的远程搜索模板。
 */
export function resolveEffectiveSearchUrlTemplate(
  catalogUrl: string,
  cachedCatalog?: Pick<BookSourceCatalog, 'searchUrlTemplate'> | null
): string | undefined {
  const fromCatalog = cachedCatalog?.searchUrlTemplate?.trim();
  if (fromCatalog) return fromCatalog;
  return resolveBuiltinSearchUrlTemplate(catalogUrl);
}
