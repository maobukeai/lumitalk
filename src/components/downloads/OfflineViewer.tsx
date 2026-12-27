import { lazy, Suspense, useMemo } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import type { SavedMedia } from '../../infrastructure/offline/model';
import { comicSession, videoSession } from '../../infrastructure/offline/playback';
import { getComicWatchRecord, saveComicWatchRecord } from '../../infrastructure/bookSource/comicWatchHistory';
import { getVideoWatchRecord, saveVideoWatchRecord, updateVideoSeriesPrefs } from '../../infrastructure/video/videoWatchHistory';

const Reader = lazy(() => import('../reader/OnlineComicReader').then(m => ({ default: m.OnlineComicReader })));
const Player = lazy(() => import('../video/VideoDetailSheet').then(m => ({ default: m.VideoDetailSheet })));

export interface OfflineSelection {
  items: SavedMedia[];
  selected?: SavedMedia;
}

export function OfflineViewer({ session, onClose }: { session: OfflineSelection; onClose: () => void }) {
  const { items, selected } = session;
  const first = items[0]!;
  const { sourceId, workId, sourceName, title } = first;
  const comic = useMemo(() => first.kind === 'comic' ? comicSession(items) : null, [items, first]);
  const video = useMemo(() => first.kind === 'video' ? videoSession(items) : null, [items, first]);
  const priorComic = useMemo(() => comic ? getComicWatchRecord(sourceId, workId) : null, [comic, sourceId, workId]);
  const priorVideo = useMemo(() => video ? getVideoWatchRecord(sourceId, workId) : null, [video, sourceId, workId]);
  const active = selected ?? items.find(part => part.kind === 'comic'
    ? part.partId === priorComic?.chapterId
    : part.partId === priorVideo?.episodeId && part.lineId === priorVideo?.lineId) ?? first;
  const resumeVideo = active.partId === priorVideo?.episodeId && active.lineId === priorVideo.lineId;
  return (
    <Suspense fallback={<View style={[StyleSheet.absoluteFill, { justifyContent: 'center', backgroundColor: '#0005' }]}><ActivityIndicator color="#fff" /></View>}>
      {comic ? (
        <Reader visible {...comic} onClose={onClose}
          initialChapterId={active.partId}
          initialPageIndex={active.partId === priorComic?.chapterId ? priorComic.pageIndex : 0}
          onSaveProgress={progress => {
            const part = items.find(p => p.partId === progress.chapterId);
            if (!part || !progress.totalPages) return;
            saveComicWatchRecord({
              ...progress, sourceId, bookId: workId, title, author: first.author ?? '', coverUrl: null,
              chapterIndex: part.index, protocol: first.protocol, comicReadingHint: first.readingHint,
            });
          }}
        />
      ) : video ? (
        <Player visible video={video} offlineParts={items} sourceName={sourceName} sourceId={sourceId}
          onClose={onClose}
          watchRecord={{
            ...priorVideo, episodeId: active.partId, lineId: active.lineId, episodeTitle: active.partTitle,
            episodeIndex: active.index, positionSec: resumeVideo ? priorVideo.positionSec : 0,
            durationSec: resumeVideo ? priorVideo.durationSec : 0,
          }}
          onSaveWatchProgress={record => saveVideoWatchRecord({ ...record, posterUrl: priorVideo?.posterUrl ?? null })}
          onUpdateSeriesPrefs={prefs => updateVideoSeriesPrefs(sourceId, workId, prefs, {
            title, lineId: active.lineId, episodeId: active.partId, episodeIndex: active.index,
            episodeTitle: active.partTitle, rating: active.rating,
          })}
        />
      ) : null}
    </Suspense>
  );
}
