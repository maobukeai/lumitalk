const MANGADEX_CATALOG = 'https://api.mangadex.org/manga';

export const MANGADEX_MANHUA_CATALOG_URL = `${MANGADEX_CATALOG}?limit=100&contentRating[]=safe&contentRating[]=suggestive&originalLanguage[]=zh&originalLanguage[]=zh-hk&availableTranslatedLanguage[]=zh&availableTranslatedLanguage[]=zh-hk&order[followedCount]=desc`;
export const MANGADEX_KOREAN_ADULT_CATALOG_URL = `${MANGADEX_CATALOG}?limit=100&originalLanguage[]=ko&availableTranslatedLanguage[]=zh&contentRating[]=erotica&contentRating[]=pornographic&order[followedCount]=desc`;

const FORMER_STOCK_WORKS = [
  {
    catalogUrl: MANGADEX_MANHUA_CATALOG_URL,
    ids: [
      '6e5ddee5-eccb-48cc-b6bb-43488cc9791f',
      '37ca4917-8d4a-46e9-8396-47c556d4fb20',
      'de5b27de-30bb-4bd2-9b17-62b7d5dc71d9',
      '9e2c2f6f-8fc7-462c-adc6-b3f104b392bf',
      '9e1673f2-3122-4799-a60f-59f4c5952c6e',
      '64a8eb5b-aa6a-45d0-922a-daadb4904d68',
    ],
  },
  {
    catalogUrl: MANGADEX_KOREAN_ADULT_CATALOG_URL,
    ids: [
      'a4a670a6-f924-49f7-a63d-2ec87db46852',
      '41cbe80b-fcf6-44ad-8d49-dacd252743f1',
      '34b9a98e-bee2-40ca-9e75-46af9b8610f7',
      '8b05f953-a61f-4352-bb3b-de88dbc241fc',
    ],
  },
];

function queryKey(params: URLSearchParams): string {
  return [...params.entries()].map((entry) => JSON.stringify(entry)).sort().join('\n');
}

const catalogByQuery = new Map<string, string>();
for (const { catalogUrl, ids } of FORMER_STOCK_WORKS) {
  const url = new URL(catalogUrl);
  catalogByQuery.set(queryKey(url.searchParams), catalogUrl);
  for (const id of ids) url.searchParams.append('ids[]', id);
  catalogByQuery.set(queryKey(url.searchParams), catalogUrl);
}

/** Resolve an exact built-in catalog to its full listing while honoring custom work selections. */
export function resolveManagedMangaDexCatalogUrl(url: URL): string | undefined {
  if (url.origin !== 'https://api.mangadex.org' || !/^\/manga\/?$/.test(url.pathname) ||
    url.username || url.password || url.hash) return undefined;
  return catalogByQuery.get(queryKey(url.searchParams));
}
