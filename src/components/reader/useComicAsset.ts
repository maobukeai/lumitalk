import { useEffect, useState } from 'react';
import { getComicAssetUrl } from '../../infrastructure/storage/comicAssetStore';

/** 每个已挂载页单独就绪，离开阅读窗口后释放临时 URL。undefined 为加载中，null 为缺页。 */
export function useComicAsset(bookId?: string, assetKey?: string, retry = 0) {
  const [entry, setEntry] = useState<{
    bookId: string; assetKey: string; retry: number; url: string | null;
  }>();
  useEffect(() => {
    if (!bookId || !assetKey) return;
    const controller = new AbortController();
    void getComicAssetUrl(bookId, assetKey, controller.signal).catch(() => null).then((url) => {
      if (!controller.signal.aborted) setEntry({ bookId, assetKey, retry, url });
    });
    return () => controller.abort();
  }, [bookId, assetKey, retry]);
  if (!assetKey) return;
  if (!bookId) return null;
  return entry?.bookId === bookId && entry.assetKey === assetKey && entry.retry === retry ? entry.url : undefined;
}
