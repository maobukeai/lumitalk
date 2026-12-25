import type { BookSourceProtocol } from './types';

export const COMIC_LANGUAGE_TAG_PATTERN = /^[a-z]{2,3}(?:-[a-z0-9]{2,8}){0,3}$/i;

export function isMainlandComicProtocol(protocol: BookSourceProtocol | undefined): boolean {
  return protocol === 'bh3_html' ||
    protocol === 'manhuazhijia_html' ||
    protocol === 'manhuaku_html' ||
    protocol === 'zaimanhua_api' ||
    protocol === 'guazimanhua_html' ||
    protocol === 'bzmanga_html' ||
    protocol === 'kanman_api';
}

/**
 * 判定漫画源协议是否原生提供「高清原图 / 省流压缩图」双档画质：
 * - `mangadex_v5`：官方 at-home `/data/` 与 `/data-saver/` 双路径；
 * - `peppercarrot_json`：官方 `hi-res/` 与 `low-res/` 双路径；
 * 其余漫画源仅提供单一固定原图链接，切画质无实际压缩差异。
 */
export function supportsComicDataSaverQuality(
  protocol: BookSourceProtocol | undefined | null
): boolean {
  return protocol === 'mangadex_v5' || protocol === 'peppercarrot_json';
}

export function normalizeComicLanguageTag(value: string | undefined): string | undefined {
  const tag = value?.trim().replace(/_/g, '-').toLowerCase();
  return tag && COMIC_LANGUAGE_TAG_PATTERN.test(tag) ? tag : undefined;
}

const VERIFIED_COMIC_SOURCES: Readonly<Record<string, { languageTag: string; archived?: boolean }>> = {
  "rivercomic.blogspot.com/feeds/posts/default/-/River's 543": { languageTag: 'zh-tw', archived: true },
  'blog.mixflavor.com/feed': { languageTag: 'zh-tw' },
  '321comic.com/category/格式分類/四格漫畫/feed': { languageTag: 'zh-tw', archived: true },
  'xkcd.tw/feed': { languageTag: 'zh-tw', archived: true },
  'maruschai.wordpress.com/category/麻甩仔手記/feed': { languageTag: 'zh-tw', archived: true },
  'xkcd.com/atom.xml': { languageTag: 'en' },
  'www.peppercarrot.com/0_sources/episodes.json': { languageTag: 'zh-cn' },
};

/** Language metadata verified on exact public feed routes, including legacy cached catalogs. */
export function getKnownComicSourceMetadata(url: URL | null) {
  if (url?.protocol !== 'https:' || url.username || url.password) return undefined;
  try {
    const host = url.hostname.replace(/^www\.(?=xkcd\.com$)/, '');
    const path = decodeURIComponent(url.pathname).replace(/\/+$/, '');
    return VERIFIED_COMIC_SOURCES[`${host}${path}`];
  } catch {
    return undefined;
  }
}
