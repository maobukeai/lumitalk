import { useEffect, useState, useSyncExternalStore } from 'react';
import { mediaDownloads } from '../../infrastructure/offline/queue';
import { getMediaDisk } from '../../infrastructure/offline/storage';
import { openSavedVideo } from '../../infrastructure/offline/playback';
import { DownloadIssue, type LocalUri, type SavedFile, type SavedMedia } from '../../infrastructure/offline/model';

export function useDownloads() {
  useEffect(() => { void mediaDownloads.load(); }, []);
  return useSyncExternalStore(mediaDownloads.subscribe, mediaDownloads.snapshot, mediaDownloads.snapshot);
}

export function useDownloadCount() {
  useEffect(() => { void mediaDownloads.load(); }, []);
  const getCount = () => {
    let count = 0;
    mediaDownloads.snapshot().rows.forEach(row => {
      if (row.status === 'waiting' || row.status === 'running') count++;
    });
    return count;
  };
  return useSyncExternalStore(mediaDownloads.subscribe, getCount, getCount);
}

/** 文件 URL 仅在控件使用时持有，切集、回收长条漫画图片、关闭弹层都会释放 Blob。 */
export function useLocalMedia(
  item: SavedMedia | { id: string; file: SavedFile } | undefined, retry = 0
) {
  const [value, setValue] = useState<{ key: string; url?: string; error?: string }>();
  const key = item ? item.id + ':' + ('file' in item ? item.file.name : 'video') + ':' + retry : '';
  useEffect(() => {
    if (!item) return;
    const controller = new AbortController();
    let ref: LocalUri | undefined;
    const open = async () => {
      const result = 'file' in item
        ? await getMediaDisk().open(item.id, item.file)
        : await openSavedVideo(item, controller.signal);
      if (controller.signal.aborted) result.release();
      else {
        ref = result;
        setValue({ key, url: result.url });
      }
    };
    void open().catch(error => {
      if (!controller.signal.aborted) {
        setValue({ key, error: error instanceof DownloadIssue ? error.message : '无法打开本机文件，请检查存储或重新下载。' });
      }
    });
    return () => { controller.abort(); ref?.release(); };
  }, [key, item]);
  return key && value?.key === key ? value : undefined;
}
