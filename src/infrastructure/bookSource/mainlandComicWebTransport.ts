import { isManhuakuPublicPageUrl } from './manhuakuComicSource';
import { isManhuazhijiaPublicPageUrl } from './manhuazhijiaComicSource';
import { isManwaPublicPageUrl } from './manwaComicSource';
import { isKxManhuaPublicPageUrl } from './kxmanhuaComicSource';
import { isZaimanhuaPublicUrl } from './zaimanhuaComicSource';
import { isGuazimanhuaPublicPageUrl } from './guazimanhuaComicSource';
import { isBzmangaPublicPageUrl } from './bzmangaComicSource';
import { isKanmanPublicUrl } from './kanmanComicSource';
import { isRehanmanPublicPageUrl } from './rehanmanComicSource';
import { isJjmhwPublicPageUrl } from './jjmhwComicSource';
import { isHentaiclapImageUrl, isHentaiclapPublicPageUrl } from './hentaiclapComicSource';
import { isWoimhImageUrl, isWoimhPublicPageUrl } from './woimhComicSource';
import { isGodaImageUrl, isGodaPublicPageUrl } from './godaComicSource';
import { isManhuauoPublicPageUrl } from './manhuauoComicSource';
import { isWmh1234PublicPageUrl } from './wmh1234ComicSource';
import { isWmanhuaPublicPageUrl } from './wmanhuaComicSource';
import {
  isWordPressComicCatalogUrl,
  isWordPressComicImageUrl,
  isWordPressComicPostApiUrl,
} from './wordpressComicSource';
import { isMainlandNovelPublicUrl } from './mainlandNovelSources';
import { isPublicWebnovelPage } from './publicWebnovelSources';

function isPublicMainlandComicUrl(url: URL): boolean {
  if (
    isManhuakuPublicPageUrl(url) ||
    isManhuazhijiaPublicPageUrl(url) ||
    isManwaPublicPageUrl(url) ||
    isKxManhuaPublicPageUrl(url) ||
    isZaimanhuaPublicUrl(url) ||
    isGuazimanhuaPublicPageUrl(url) ||
    isBzmangaPublicPageUrl(url) ||
    isKanmanPublicUrl(url) ||
    isRehanmanPublicPageUrl(url) ||
    isJjmhwPublicPageUrl(url) ||
    isHentaiclapPublicPageUrl(url) ||
    isHentaiclapImageUrl(url) ||
    isWoimhPublicPageUrl(url) ||
    isWoimhImageUrl(url) ||
    isGodaPublicPageUrl(url) ||
    isGodaImageUrl(url) ||
    isManhuauoPublicPageUrl(url) ||
    isWmh1234PublicPageUrl(url) ||
    isWmanhuaPublicPageUrl(url) ||
    isWordPressComicCatalogUrl(url) ||
    isWordPressComicPostApiUrl(url) ||
    isWordPressComicImageUrl(url) ||
    isMainlandNovelPublicUrl(url) ||
    isPublicWebnovelPage(url)
  ) return true;
  if (url.username || url.password || url.hash || url.search) return false;
  if (url.origin === 'https://comic.bh3.com') {
    return /^\/book(?:\/\d{1,8}(?:\/(?:\d{1,8}|get_chapter))?)?\/?$/.test(url.pathname);
  }
  return false;
}

/** The app's local Web preview relays public catalog and chapter HTML through Expo. */
export function resolveMainlandComicDevUrl(input: string, request?: RequestInit): string | undefined {
  if (typeof window === 'undefined' || typeof document === 'undefined') return undefined;
  if (typeof __DEV__ === 'undefined' || !__DEV__) return undefined;
  const location = window.location;
  if (!location || !/^(?:localhost|127\.0\.0\.1|\[::1\])$/i.test(location.hostname)) return undefined;
  let target: URL;
  try {
    target = new URL(input);
  } catch {
    return undefined;
  }
  const method = (request?.method ?? 'GET').toUpperCase();
  const isWmanhuaChaptersPost =
    method === 'POST' &&
    target.origin === 'https://www.wmanhua.com' &&
    /^\/comic\/\d{1,12}$/.test(target.pathname) &&
    !target.search;
  if ((method !== 'GET' && !isWmanhuaChaptersPost) || request?.credentials === 'include') return undefined;
  const headers = new Headers(request?.headers);
  if (headers.has('authorization') || headers.has('cookie')) return undefined;

  if (!isPublicMainlandComicUrl(target)) return undefined;
  return `${location.origin}/__dev_opds_proxy?url=${encodeURIComponent(target.href)}`;
}
