import type { BookSourceBookItem, BookSourceConfig } from '../../domain/types';
import type { ComicChapterPreviewResult } from '../bookSource/comicPreviewClient';
import type { MacCmsVideo } from '../video/macCmsClient';
import type { ComicPageRef } from '../../components/reader/comicManifest';
import { DownloadIssue, ensureActive, type LocalUri, type SavedMedia } from './model';
import { assertPath, blobUri, getMediaDisk, type MediaDisk } from './storage';

export function offlinePages(saved: SavedMedia): ComicPageRef[] {
  if (saved.format !== 'comic') throw new DownloadIssue('未找到本话的离线页。');
  return saved.files.map((file, index) => ({
    index, width: file.width, height: file.height, mimeType: file.mime,
    contentTransform: file.contentTransform,
    offlineFile: { id: saved.id, file },
  }));
}

export function comicSession(items: SavedMedia[]) {
  const first = items[0]!;
  const book: BookSourceBookItem = {
    id: first.workId, title: first.title, author: first.author ?? '', comicReadingHint: first.readingHint,
    format: 'comic', path: '', dimension: 'sunshine', code: '', categoryId: '',
    chapterCount: items.length, sizeBytes: items.reduce((sum, part) => sum + part.bytes, 0),
  };
  // 离线目录独立于远程源，移除书源后仍能阅读已保存的章节。
  const source: BookSourceConfig = {
    id: first.sourceId, name: first.sourceName, catalogUrl: '', mediaKind: 'comic',
    authType: 'none', enabled: false, createdAt: '', updatedAt: '',
  };
  const initialChapterPreview: ComicChapterPreviewResult = {
    chapters: items.map(item => ({
      id: item.partId, title: item.partTitle, index: item.index,
      pagesCount: item.files.length, scanlationCredit: item.credit,
    })),
    totalCount: items.length, isOnlineStream: false, hasMoreChapters: false,
  };
  return { book, source, initialChapterPreview, offlineParts: items };
}

export function videoSession(items: SavedMedia[]): MacCmsVideo {
  const first = items[0]!;
  const lines = new Map<string, MacCmsVideo['lines'][number]>();
  for (const part of items) {
    if (part.format === 'comic' || !part.lineId) continue;
    const line = lines.get(part.lineId) ?? { id: part.lineId, label: part.lineName || '离线', episodes: [] };
    line.episodes.push({ id: part.partId, title: part.partTitle, url: '', contentType: part.format });
    lines.set(line.id, line);
  }
  return {
    id: first.workId, title: first.title, lines: [...lines.values()], category: '离线下载',
    rating: first.rating ?? 'unknown', posterUrl: null, description: null, updatedAt: null,
    remarks: '已下载', year: null,
  };
}

export async function openSavedVideo(
  entry: SavedMedia, signal: AbortSignal, disk = getMediaDisk(),
): Promise<LocalUri> {
  ensureActive(signal);
  if (entry.format === 'progressive') return openFile(entry, entry.files[0]!, signal, disk);
  const index = entry.files.find(file => file.name === 'index.m3u8');
  if (!index || !entry.playlists?.length) throw new DownloadIssue('离线播放列表不完整，请重新下载。');
  const local = await openFile(entry, index, signal, disk);
  if (local.url.startsWith('file:')) {
    if ((require('react-native') as typeof import('react-native')).Platform.OS === 'ios') {
      return openIOSPlaylist(entry);
    }
    return local;
  }
  local.release();
  return openBlobPlaylist(entry, signal, disk);
}

async function openFile(entry: SavedMedia, file: SavedMedia['files'][number], signal: AbortSignal, disk: MediaDisk) {
  const local = await disk.open(entry.id, file);
  if (signal.aborted) {
    local.release();
    ensureActive(signal);
  }
  return local;
}

async function openIOSPlaylist(entry: SavedMedia): Promise<LocalUri> {
  const { requireOptionalNativeModule } = require('expo') as typeof import('expo');
  const server = requireOptionalNativeModule<{
    openAsync: (id: string) => Promise<string>;
    closeAsync: (url: string) => Promise<void>;
  }>('QingyuOffline');
  if (!server) throw new DownloadIssue('请安装包含离线播放组件的新版 iOS 客户端后再播放这集。');
  assertPath(entry.id);
  const url = await server.openAsync(entry.id);
  return { url, release: () => { void server.closeAsync(url).catch(() => {}); } };
}

async function openBlobPlaylist(entry: SavedMedia, signal: AbortSignal, disk: MediaDisk) {
  const handles = new Map<string, LocalUri>();
  const release = () => {
    handles.forEach(uri => uri.release());
    handles.clear();
  };
  try {
    // IndexedDB 保存的是 Blob，组合本地 URL 不需要把整部影片展开为 JS 字节数组。
    const parts = entry.files.filter(f => !f.name.endsWith('.m3u8'));
    const names = [...parts, ...entry.playlists ?? []].map(file => file.name);
    if (new Set(names).size !== names.length) throw new DownloadIssue('离线播放列表包含重复文件，请重新下载。');
    const perBatch = disk.readBlobs ? 96 : 24;
    for (let offset = 0; offset < parts.length; offset += perBatch) {
      ensureActive(signal);
      const files = parts.slice(offset, offset + perBatch);
      if (disk.readBlobs) {
        const blobs = await disk.readBlobs(entry.id, files);
        ensureActive(signal);
        files.forEach((file, i) => handles.set(file.name, blobUri(blobs[i]!)));
        continue;
      }
      const batch = await Promise.allSettled(files.map(async file => {
        handles.set(file.name, await disk.open(entry.id, file));
      }));
      const error = batch.find(v => v.status === 'rejected');
      if (error?.status === 'rejected') throw error.reason;
    }
    ensureActive(signal);
    const resolve = (key: string) => {
      const ref = handles.get(key);
      if (!ref) throw new DownloadIssue('离线播放列表缺少分段，请重新下载。');
      return ref.url;
    };
    for (const track of entry.playlists ?? []) {
      const content = track.text.split('\n').map(line => {
        if (!line) return line;
        if (!line.startsWith('#')) return resolve(line);
        if (line.includes('://') || /#EXT-X-(?:SESSION-)?KEY:/i.test(line)) {
          throw new DownloadIssue('离线播放列表无效，请重新下载。');
        }
        return line.replace(/URI="([^"]+)"/g, (_, file: string) => 'URI="' + resolve(file) + '"');
      }).join('\n');
      handles.set(track.name, blobUri(new Blob([content], { type: 'application/vnd.apple.mpegurl' })));
    }
    return { url: resolve('index.m3u8'), release };
  } catch (error) {
    release();
    throw error;
  }
}
