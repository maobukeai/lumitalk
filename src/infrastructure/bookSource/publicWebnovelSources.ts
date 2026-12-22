import type { BookSourceCatalog } from '../../domain/types';
import type { MainlandNovelChapterRef } from './mainlandNovelSources';
import { bqqugeWebnovelSource } from './bqqugeWebnovelSource';
import { czbooksAdultWebnovelSource } from './czbooksAdultWebnovelSource';
import { jiuxiaoWebnovelSource } from './jiuxiaoWebnovelSource';
import { kaixinguoWebnovelSource } from './kaixinguoWebnovelSource';
import { litmemoWebnovelSource } from './litmemoWebnovelSource';
import { luobaWebnovelSource } from './luobaWebnovelSource';
import { lustInPagesWebnovelSource } from './lustInPagesWebnovelSource';
import { miaoshugeWebnovelSource } from './miaoshugeWebnovelSource';
import { penanaWebnovelSource } from './penanaWebnovelSource';
import { shuhaiWebnovelSource } from './shuhaiWebnovelSource';
import { xingchakeWebnovelSource } from './xingchakeWebnovelSource';
import { yuanqiWebnovelSource } from './yuanqiWebnovelSource';
import { zaobookWebnovelSource } from './zaobookWebnovelSource';

export interface PublicWebnovelBookDirectory {
  title: string;
  author: string;
  chapters: MainlandNovelChapterRef[];
  chapterCatalogUrl?: string;
  chapterCatalogPageBaseUrl?: string;
  lastChapterCatalogUrl?: string;
  chapterOffset?: number;
  totalChapters?: number;
}

interface PublicWebnovelSource {
  readonly label: string;
  readonly catalogAccept?: string;
  readonly completeBookInPage?: boolean;
  readonly supportsChapterContinuation?: boolean;
  readonly chapterFetchConcurrency?: number;
  readonly searchUrlTemplate?: string;
  resolveFetchUrl?(url: URL): string;
  matchesCatalogUrl(url: URL): boolean;
  matchesBookUrl(url: URL): boolean;
  matchesChapterUrl(url: URL): boolean;
  matchesChapterCatalogPageUrl?(url: URL, bookUrl?: URL): boolean;
  resolveChapterCatalogPageUrl?(bookUrl: URL, chapterIndex: number, directory: PublicWebnovelBookDirectory): URL | undefined;
  matchesChapterBodyUrl?(url: URL): boolean;
  parseCatalog(markup: string, url: URL): BookSourceCatalog;
  getCatalogBookVerifier?(catalogUrl: URL): ((markup: string, bookUrl: URL) => boolean) | undefined;
  parseBook(markup: string, url: URL): PublicWebnovelBookDirectory;
  parseChapterBody(markup: string): string;
  resolveChapterBodyUrl?(markup: string, url: URL): URL | undefined;
  parseNextChapterPageUrl?(markup: string, url: URL): URL | undefined;
}

const sources: readonly PublicWebnovelSource[] = [
  miaoshugeWebnovelSource,
  bqqugeWebnovelSource,
  jiuxiaoWebnovelSource,
  shuhaiWebnovelSource,
  yuanqiWebnovelSource,
  kaixinguoWebnovelSource,
  zaobookWebnovelSource,
  xingchakeWebnovelSource,
  litmemoWebnovelSource,
  luobaWebnovelSource,
  penanaWebnovelSource,
  czbooksAdultWebnovelSource,
  lustInPagesWebnovelSource,
];

export function getPublicWebnovelCatalogSource(url: URL): PublicWebnovelSource | undefined {
  return sources.find((source) => source.matchesCatalogUrl(url));
}

export function getPublicWebnovelBookSource(url: URL): PublicWebnovelSource | undefined {
  return sources.find((source) => source.matchesBookUrl(url));
}

export function isPublicWebnovelPage(url: URL): boolean {
  return sources.some((source) =>
    source.matchesCatalogUrl(url) ||
    (!url.search && source.matchesBookUrl(url)) ||
    source.matchesChapterCatalogPageUrl?.(url) ||
    source.matchesChapterUrl(url) ||
    source.matchesChapterBodyUrl?.(url)
  );
}

export function getBuiltinWebnovelSearchTemplate(rawUrl: string): string | undefined {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return undefined;
  }
  const matched = sources.find((source) => source.matchesCatalogUrl(parsed));
  return matched?.searchUrlTemplate;
}
