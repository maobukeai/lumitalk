import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { isAdultCuratedSource } from '../../content/curatedBookSources';
import type { ComicChapterPreviewResult, ComicPreviewChapter } from '../../infrastructure/bookSource/comicPreviewClient';
import {
  formatBytes, partKey, readableIssue, rowFraction, savedVideoQuality, type DownloadQuality, type DownloadRow,
} from '../../infrastructure/offline/model';
import { DownloadQualityBar } from './DownloadQualityBar';
import { mediaDownloads, type MediaRequest } from '../../infrastructure/offline/queue';
import { allComicChapters, comicRequest, episodeRequest, type ComicTarget, type VideoTarget } from '../../infrastructure/offline/requests';
import { getAppPalette, type AppSurfacePalette } from '../../theme/tokens';
import { CheckIcon, ChevronIcon, DownloadIcon, RefreshIcon } from '../Icons';
import { useAppTheme } from '../useAppTheme';
import { useDownloads } from './useDownloads';

const PAGE = 12;
const locationHint = '在「书架 → 离线下载」中查看';

function stateText(row?: DownloadRow) {
  switch (row?.status) {
    case 'saved': return '已下载';
    case 'removing': return '移除中';
    case 'error': return '重试下载';
    case 'waiting': return '等待下载';
    case 'paused': return '继续下载';
    case 'running':
      return row.total || row.totalBytes ? '下载中 ' + Math.floor(rowFraction(row) * 100) + '%' : '下载中';
    default: return '';
  }
}

async function toggle(request: MediaRequest, row?: DownloadRow) {
  const key = partKey(request.part);
  if (row?.status === 'paused') {
    mediaDownloads.resume(key);
    return '已继续下载';
  }
  if (row?.status === 'waiting' || row?.status === 'running') {
    mediaDownloads.pause(key);
    return '已暂停下载';
  }
  if (row?.status === 'saved' || row?.status === 'removing') return locationHint;
  const count = await mediaDownloads.enqueue([request]);
  return count ? '已加入下载队列' : locationHint;
}

export function ComicDownloadButton({ target, chapter, index, color, notify }: {
  target: ComicTarget; chapter: ComicPreviewChapter; index: number; color: string; notify: (text: string) => void;
}) {
  const rows = useDownloads().rows;
  const request = comicRequest({ ...target, adult: isAdultCuratedSource(target.source) }, chapter, index);
  const row = rows.get(partKey(request.part));
  const Icon = row?.status === 'saved' ? CheckIcon : row?.status === 'error' ? RefreshIcon : DownloadIcon;
  return (
    <Pressable accessibilityRole="button" testID="comic-download-current"
      accessibilityLabel={stateText(row) || '下载本话'}
      onPress={() => void toggle(request, row).then(notify, err => notify(readableIssue(err)))}
      hitSlop={4} style={({ pressed }) => [s.icon, pressed && s.pressed]}>
      <Icon color={color} size={18} />
      {row?.status === 'running' || row?.status === 'waiting' || row?.status === 'paused' ? (
        <View style={[s.dot, { backgroundColor: color }]} />
      ) : null}
    </Pressable>
  );
}

export function ChapterDownloads({ target, preview, currentChapterId }: {
  target: ComicTarget; preview: ComicChapterPreviewResult; currentChapterId?: string;
}) {
  const { palette } = useAppTheme();
  const [complete, setComplete] = useState<ComicPreviewChapter[]>();
  const chapters = complete ?? preview.chapters;
  const current = Math.max(0, chapters.findIndex(c => c.id === currentChapterId));
  const requests = useMemo(() => chapters.map((c, i) => comicRequest(target, c, i)), [target, chapters]);
  return (
    <Picker requests={requests} current={current} palette={palette}
      loadFull={!complete && preview.hasMoreChapters
        ? async signal => setComplete(await allComicChapters(target, preview, signal)) : undefined}
    />
  );
}

export function ComicVolumeDownloads({ load }: {
  load: (signal: AbortSignal) => Promise<MediaRequest[]>;
}) {
  const { palette } = useAppTheme();
  const [requests, setRequests] = useState<MediaRequest[]>();
  const [status, setStatus] = useState<'idle' | 'loading' | 'error'>('idle');
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  if (requests) return <Picker requests={requests} current={0} palette={palette} initiallyOpen />;
  return (
    <Pressable accessibilityRole="button" testID="download-comic-volume" disabled={status === 'loading'}
      style={({ pressed }) => [s.info, { backgroundColor: palette.surface }, pressed && s.pressed]}
      onPress={() => {
        const controller = new AbortController();
        pending.current = controller;
        setStatus('loading');
        void load(controller.signal).then(list => {
          if (!controller.signal.aborted) setRequests(list);
        }, () => { if (!controller.signal.aborted) setStatus('error'); });
      }}>
      <DownloadIcon color={palette.pine} size={17} />
      <Text style={[s.primaryText, { color: palette.pine }]}>
        {status === 'error' ? '目录加载失败，点此重试' : status === 'loading' ? '正在加载目录…' : '选话下载到本机'}
      </Text>
    </Pressable>
  );
}

export function EpisodeDownloads({ target, current, dark, offlineOnly, local }: {
  target: VideoTarget; current: number; dark: boolean; offlineOnly: boolean; local: boolean;
}) {
  const { preset } = useAppTheme();
  const palette = getAppPalette(dark ? 'obsidian' : 'dawn', preset);
  const { video, line, sourceId, sourceName } = target;
  const [quality, setQuality] = useState<DownloadQuality>('best');
  const requests = useMemo(() => offlineOnly ? [] : line.episodes.map((_, i) =>
    episodeRequest({ video, line, sourceId, sourceName }, i, { quality })),
    [video, line, sourceId, sourceName, offlineOnly, quality]);
  if (offlineOnly) {
    return (
      <View style={[s.info, { backgroundColor: palette.pineSoftTint }]}>
        <CheckIcon size={16} color={palette.pine} />
        <Text style={[s.hint, { color: palette.muted, flex: 1 }]}>
          正在离线播放 · 仅显示已下载的选集
        </Text>
      </View>
    );
  }
  return <Picker requests={requests} current={current} palette={palette} local={local} checkLive={video.isLive}
    qualityChoice={!video.isLive && line.episodes.some(e => e.contentType === 'hls')
      ? { quality, onChange: setQuality } : undefined} />;
}

type Props = {
  requests: MediaRequest[];
  current: number;
  palette: AppSurfacePalette;
  local?: boolean;
  checkLive?: boolean;
  initiallyOpen?: boolean;
  qualityChoice?: { quality: DownloadQuality; onChange: (value: DownloadQuality) => void };
  loadFull?: (signal: AbortSignal) => Promise<void>;
};

function Picker({ requests, current, palette: p, local, loadFull, checkLive, initiallyOpen, qualityChoice }: Props) {
  const { rows, error } = useDownloads();
  const [open, setOpen] = useState(Boolean(initiallyOpen && requests.length > 1));
  const [selected, setSelected] = useState(new Set<string>());
  const [page, setPage] = useState(0);
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(false);
  const [problem, setProblem] = useState('');
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const active = requests[current];
  if (!active) return null;
  const comic = active.part.kind === 'comic';
  const unit = comic ? '话' : '集';
  const only = requests.length === 1 && !loadFull;
  const label = checkLive ? '检查并下载' : only && !comic ? '下载影片' : '下载本' + unit;
  const row = rows.get(partKey(active.part));
  const primary = stateText(row) || label;
  const secondary = row?.status === 'saved'
    ? (savedVideoQuality(row.saved) || (local ? '本机播放' : formatBytes(row.received)))
    : row?.status === 'running' || row?.status === 'waiting' ? '暂停'
    : row?.status === 'error' ? '' : checkLive ? '仅支持点播' : only ? (comic ? '离线阅读' : '离线观看') : active.part.partTitle;
  const Icon = row?.status === 'saved' ? CheckIcon : row?.status === 'error' ? RefreshIcon : DownloadIcon;
  const accent = { color: p.pine };
  const muted = { color: p.muted };
  const pageStart = Math.min(page * PAGE, Math.floor((requests.length - 1) / PAGE) * PAGE);
  const keys = requests.map(r => partKey(r.part));
  const canSelect = (key: string) => !rows.has(key) || rows.get(key)?.status === 'error';
  const available = keys.filter(canSelect);
  const chosen = requests.filter((_, i) => selected.has(keys[i]!) && canSelect(keys[i]!));
  const highlighted = available.length && chosen.length === available.length;
  const report = problem || error || (row?.status === 'error' ? row.message : '') || notice;
  const run = async (action: () => Promise<string>) => {
    setProblem('');
    try { setNotice(await action()); }
    catch (err) { setProblem(readableIssue(err)); }
  };
  const button = (label: string, onPress: () => void, disabled = false, testID?: string) => (
    <Pressable testID={testID} accessibilityRole="button" disabled={disabled} onPress={onPress}
      style={({ pressed }) => [s.link, { opacity: disabled ? 0.45 : pressed ? 0.62 : 1 }]}>
      <Text style={[s.linkText, accent]}>{label}</Text>
    </Pressable>
  );
  const loadRest = () => {
    if (!loadFull || loading) return;
    pending.current = new AbortController();
    const { signal } = pending.current;
    setLoading(true);
    setProblem('');
    void loadFull(signal).then(() => {
      if (!signal.aborted) setNotice('全部目录已加载');
    }, () => {
      if (!signal.aborted) setProblem('暂时无法加载后续目录，请重试。');
    }).finally(() => { if (!signal.aborted) setLoading(false); });
  };
  return (
    <View testID={comic ? 'comic-download-picker' : 'video-download-picker'} style={[
      s.card, { backgroundColor: p.surface, borderColor: p.hairlineStrong },
    ]}>
      <View style={s.main}>
        <Pressable testID="download-current" accessibilityRole="button"
          accessibilityLabel={primary + ' ' + active.part.partTitle + (secondary === '暂停' ? '，点击暂停' : '')}
          onPress={() => void run(async () => {
            const message = await toggle(active, row);
            return message === '已加入下载队列' || row?.status === 'saved' ? locationHint : '';
          })}
          style={({ pressed }) => [s.primary, pressed && s.pressed]}>
          <View style={[s.glyph, { backgroundColor: p.pineSoftTint }]}><Icon color={p.pine} size={17} /></View>
          <Text style={[s.primaryText, accent]}>{primary}</Text>
          <Text numberOfLines={1} style={[s.hint, muted, { flex: 1 }]}>{secondary}</Text>
        </Pressable>
        {!only ? (
          <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} testID="download-choose"
            onPress={() => { if (!open) setPage(Math.floor(current / PAGE)); setOpen(!open); }}
            style={({ pressed }) => [s.choose, pressed && s.pressed]}>
            <Text style={[s.linkText, { color: p.ink }]}>{open ? '收起' : '选' + unit + '下载'}</Text>
            <View style={{ transform: [{ rotate: open ? '-90deg' : '90deg' }] }}><ChevronIcon color={p.muted} size={14} /></View>
          </Pressable>
        ) : null}
      </View>
      {qualityChoice && available.length > 0 ? (
        <DownloadQualityBar {...qualityChoice} accent={p.pine} tint={p.pineSoftTint} muted={p.muted} />
      ) : null}
      {row?.status === 'running' || row?.status === 'paused' ? (
        <View style={[s.track, { backgroundColor: p.pineSoft }]}>
          <View style={{ width: (rowFraction(row) * 100 + '%') as `${number}%`, height: 3, backgroundColor: p.pine }} />
        </View>
      ) : null}
      {report ? <Text accessibilityLiveRegion="polite" style={[s.report, { color: problem || error || row?.status === 'error' ? p.warm : p.muted }]}>{report}</Text> : null}
      {open ? (
        <View style={[s.options, { borderColor: p.hairlineStrong }]}>
          <View style={s.between}>
            <Text style={[s.hint, muted, { flex: 1 }]} numberOfLines={1}>
              {loadFull ? '已加载 ' : '共 '}{requests.length} {unit}{comic ? '' : ' · ' + active.part.lineName}
            </Text>
            {loadFull ? button(loading ? '加载中…' : '加载全部', loadRest, loading, 'download-list-all') : null}
            {button(highlighted ? '取消全选' : loadFull ? '选已加载' : '全选', () =>
              setSelected(new Set(highlighted ? [] : available)), !available.length || loading, 'download-select-all')}
          </View>
          <View style={s.grid}>
            {requests.slice(pageStart, pageStart + PAGE).map(({ part }, idx) => {
              const key = keys[pageStart + idx]!;
              const existing = rows.get(key);
              const locked = !canSelect(key);
              const active = !locked && selected.has(key);
              const text = existing?.status === 'error' ? '重试' : locked ? stateText(existing) : '';
              return (
                <Pressable key={key} testID={'download-part-' + (pageStart + idx)}
                  accessibilityRole="checkbox" aria-checked={active} disabled={locked}
                  accessibilityLabel={part.partTitle + (text ? '，' + text : '')}
                  onPress={() => setSelected(before => {
                    const after = new Set(before);
                    if (after.has(key)) after.delete(key); else after.add(key);
                    return after;
                  })}
                  style={({ pressed }) => [s.option, {
                    backgroundColor: active ? p.pineSoft : p.surfaceSubtle, borderColor: active ? p.pine : 'transparent',
                  }, pressed && s.pressed]}>
                  <Text style={[s.choice, { color: active ? p.pine : locked ? p.muted : p.ink }]} numberOfLines={1}>
                    {part.partTitle || '第' + (part.index + 1) + unit}
                  </Text>
                  {active ? <CheckIcon size={14} color={p.pine} /> :
                    text ? <Text style={[s.status, muted]}>{text}</Text> : null}
                </Pressable>
              );
            })}
          </View>
          {requests.length > PAGE && (
            <View style={s.between}>
              {button('上一页', () => setPage(page - 1), !pageStart)}
              <Text style={[s.hint, muted]}>{page + 1} / {Math.ceil(requests.length / PAGE)}</Text>
              {button('下一页', () => setPage(page + 1), pageStart + PAGE >= requests.length)}
            </View>
          )}
          <Pressable accessibilityRole="button" testID="download-confirm" disabled={!chosen.length || loading}
            onPress={() => void run(async () => {
              const count = await mediaDownloads.enqueue(chosen);
              setOpen(false);
              setSelected(new Set());
              return '已添加 ' + count + ' ' + unit + '，' + locationHint;
            })}
            style={({ pressed }) => [s.confirm, {
              backgroundColor: p.primarySolid, opacity: !chosen.length || loading ? 0.45 : pressed ? 0.75 : 1,
            }]}>
            <Text style={s.confirmText}>{chosen.length ? '下载所选 ' + chosen.length + ' ' + unit : '请选择要下载的' + (comic ? '章节' : '剧集')}</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

const s = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: 18, paddingHorizontal: 12, marginVertical: 4 },
  info: { flexDirection: 'row', alignItems: 'center', gap: 6, padding: 12, borderRadius: 15 },
  main: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  primary: { flex: 1, minHeight: 50, flexDirection: 'row', alignItems: 'center', gap: 7 },
  glyph: { width: 29, height: 29, borderRadius: 11, justifyContent: 'center', alignItems: 'center' },
  primaryText: { fontSize: 14, fontWeight: '700' },
  choose: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 3 },
  hint: { fontSize: 12, lineHeight: 18 },
  report: { fontSize: 12, lineHeight: 18, paddingBottom: 9 },
  track: { height: 3, borderRadius: 3, overflow: 'hidden', marginBottom: 9 },
  options: { borderTopWidth: StyleSheet.hairlineWidth, paddingBottom: 12 },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  link: { minHeight: 40, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 3 },
  linkText: { fontSize: 13, fontWeight: '600' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 7 },
  option: { width: '49%', minHeight: 40, borderWidth: 1, borderRadius: 11, paddingHorizontal: 8, flexDirection: 'row', gap: 4, alignItems: 'center' },
  choice: { flex: 1, fontSize: 13 },
  status: { fontSize: 11 },
  confirm: { minHeight: 42, marginTop: 10, padding: 9, alignItems: 'center', justifyContent: 'center', borderRadius: 14 },
  confirmText: { color: '#FFF', fontSize: 14, fontWeight: '700' },
  icon: { height: 34, width: 31, alignItems: 'center', justifyContent: 'center', zIndex: 1 },
  dot: { position: 'absolute', top: 5, right: 2, width: 6, height: 6, borderRadius: 3 },
  pressed: { opacity: 0.62 },
});
