import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import {
  BackIcon,
  CheckIcon,
  ChevronIcon,
  ClockIcon,
  ExternalLinkIcon,
  SearchIcon,
} from '../Icons';
import { useResponsiveLayout } from '../ScreenShell';
import { VideoPlayer } from './VideoPlayer';
import type { VideoItemLike, VideoWatchHintLike } from './VideoPosterCard';

const CINEMA_BG = '#0B0F12';
const CINEMA_SURFACE = '#13191E';
const CINEMA_SURFACE_ALT = '#1A2228';
const CINEMA_BORDER = 'rgba(255, 255, 255, 0.09)';
const CINEMA_BORDER_STRONG = 'rgba(255, 255, 255, 0.16)';
const CINEMA_INK = '#F4F7F5';
const CINEMA_MUTED = 'rgba(229, 237, 233, 0.68)';
const CINEMA_SUBTLE = 'rgba(229, 237, 233, 0.48)';
const ACCENT_GREEN = '#2EA478';
const ACCENT_GREEN_SOFT = 'rgba(46, 164, 120, 0.18)';
const AMBER_ACCENT = '#E8A849';
const AMBER_SOFT = 'rgba(232, 168, 73, 0.16)';
const LIVE_CORAL = '#E8683C';
const ADULT_SOFT = 'rgba(217, 75, 61, 0.18)';

const PLAYBACK_RATES = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;
const SKIP_PRESET_SECONDS = [0, 30, 60, 90, 120] as const;
const EPISODE_PAGE_SIZE = 36;

type SleepTimerOption = 'off' | 'end_of_episode' | '30m' | '60m';
type ControlPopoverKind = 'rate' | 'skipIntro' | 'skipOutro' | 'sleep' | null;

export interface VideoSeriesPrefsPatch {
  skipIntroSec?: number;
  skipOutroSec?: number;
  playbackRate?: number;
}

export interface VideoWatchProgressPayload {
  sourceId: string;
  videoId: string;
  title: string;
  posterUrl: string | null;
  lineId: string;
  episodeId: string;
  episodeTitle: string;
  episodeIndex: number;
  positionSec: number;
  durationSec: number;
  rating: 'adult' | 'general' | 'unknown';
}

export interface VideoDetailSheetProps {
  visible: boolean;
  video: VideoItemLike | null;
  sourceName?: string;
  sourceId: string;
  enforceHd?: boolean;
  watchRecord?: (VideoWatchHintLike & {
    lineId?: string;
    episodeId?: string;
    skipIntroSec?: number;
    skipOutroSec?: number;
    playbackRate?: number;
    watchedEpisodeIds?: string[];
  }) | null;
  onClose: () => void;
  onSaveWatchProgress?: (record: VideoWatchProgressPayload) => void;
  onUpdateSeriesPrefs?: (prefs: VideoSeriesPrefsPatch) => void;
  onOpenFullScreen?: (video: VideoItemLike, lineId: string, episodeId: string) => void;
  testID?: string;
}

function SortOrderIcon({ order, color }: { order: 'asc' | 'desc'; color: string }): React.JSX.Element {
  return (
    <Svg width={13} height={13} viewBox="0 0 24 24" fill="none">
      <Path
        d={
          order === 'asc'
            ? 'M7 4v16m0 0-3.5-3.5M7 20l3.5-3.5M14 7h6M14 12h4M14 17h2'
            : 'M7 20V4m0 0L3.5 7.5M7 4l3.5 3.5M14 7h2M14 12h4M14 17h6'
        }
        stroke={color}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

function AspectFrameIcon({ mode, color }: { mode: 'contain' | 'cover'; color: string }): React.JSX.Element {
  return (
    <Svg width={13} height={13} viewBox="0 0 24 24" fill="none">
      <Path
        d={
          mode === 'cover'
            ? 'M4 9V5h4M20 9V5h-4M4 15v4h4M20 15v4h-4'
            : 'M9 4H5v4M15 4h4v4M9 20H5v-4M15 20h4v-4'
        }
        stroke={color}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

function SkipForwardIcon({ color }: { color: string }): React.JSX.Element {
  return (
    <Svg width={13} height={13} viewBox="0 0 24 24" fill="none">
      <Path
        d="M5 6.5 13 12l-8 5.5v-11ZM13 6.5 21 12l-8 5.5v-11Z"
        stroke={color}
        strokeWidth={1.85}
        strokeLinejoin="round"
      />
    </Svg>
  );
}

function formatSecClock(sec: number): string {
  const total = Math.max(0, Math.floor(sec));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

function formatShortSec(sec: number): string {
  if (sec <= 0) return '关';
  if (sec < 60) return `${sec}秒`;
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  return rem === 0 ? `${mins}分` : `${mins}:${String(rem).padStart(2, '0')}`;
}

function formatRateText(rate: number): string {
  return Number.isInteger(rate) ? `${rate}x` : `${rate}x`;
}

export function VideoDetailSheet({
  visible,
  video,
  sourceName,
  sourceId,
  enforceHd,
  watchRecord,
  onClose,
  onSaveWatchProgress,
  onUpdateSeriesPrefs,
  onOpenFullScreen,
  testID,
}: VideoDetailSheetProps): React.JSX.Element {
  const insets = useContext(SafeAreaInsetsContext);
  const { width } = useResponsiveLayout();
  const isWideTheater = width >= 960;

  const [selectedLineId, setSelectedLineId] = useState<string>('');
  const [selectedEpisodeId, setSelectedEpisodeId] = useState<string>('');
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [skipIntroSec, setSkipIntroSec] = useState<number>(0);
  const [skipOutroSec, setSkipOutroSec] = useState<number>(0);
  const [aspectMode, setAspectMode] = useState<'contain' | 'cover'>('contain');
  const [autoNext, setAutoNext] = useState<boolean>(true);
  const [sleepTimer, setSleepTimer] = useState<SleepTimerOption>('off');
  const [sleepDeadlineMs, setSleepDeadlineMs] = useState<number | null>(null);
  const [sleepRemainingMin, setSleepRemainingMin] = useState<number | null>(null);
  const [activePopover, setActivePopover] = useState<ControlPopoverKind>(null);
  const [episodeOrder, setEpisodeOrder] = useState<'asc' | 'desc'>('asc');
  const [episodeSearch, setEpisodeSearch] = useState<string>('');
  const [activeBucketIndex, setActiveBucketIndex] = useState<number>(0);
  const [mobileTab, setMobileTab] = useState<'episodes' | 'info'>('episodes');
  const [synopsisExpanded, setSynopsisExpanded] = useState<boolean>(false);
  const [resumeTargetEpisodeId, setResumeTargetEpisodeId] = useState<string | null>(null);
  const [resumePositionSec, setResumePositionSec] = useState<number>(0);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [localWatchedIds, setLocalWatchedIds] = useState<string[]>([]);

  const timeSnapshotRef = useRef<{ currentSec: number; durationSec: number }>({
    currentSec: 0,
    durationSec: 0,
  });
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const initVideoKeyRef = useRef<string>('');

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => {
      setToastMessage(null);
      toastTimerRef.current = null;
    }, 2600);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  // Initialize playback & series prefs whenever modal opens or switches to a different video
  useEffect(() => {
    if (!visible || !video) {
      initVideoKeyRef.current = '';
      setActivePopover(null);
      setSleepTimer('off');
      setSleepDeadlineMs(null);
      setSleepRemainingMin(null);
      return;
    }

    const videoKey = `${sourceId}::${video.id}`;
    if (initVideoKeyRef.current === videoKey) return;
    initVideoKeyRef.current = videoKey;

    setSynopsisExpanded(false);
    setEpisodeSearch('');
    setActivePopover(null);
    setMobileTab(video.isLive ? 'info' : 'episodes');
    setSkipIntroSec(
      typeof watchRecord?.skipIntroSec === 'number' && watchRecord.skipIntroSec > 0
        ? Math.floor(watchRecord.skipIntroSec)
        : 0
    );
    setSkipOutroSec(
      typeof watchRecord?.skipOutroSec === 'number' && watchRecord.skipOutroSec > 0
        ? Math.floor(watchRecord.skipOutroSec)
        : 0
    );
    setPlaybackRate(
      typeof watchRecord?.playbackRate === 'number' &&
        watchRecord.playbackRate >= 0.5 &&
        watchRecord.playbackRate <= 2
        ? watchRecord.playbackRate
        : 1
    );
    setLocalWatchedIds(
      Array.isArray(watchRecord?.watchedEpisodeIds) ? watchRecord.watchedEpisodeIds : []
    );

    const lines = video.lines;
    if (lines.length === 0) {
      setSelectedLineId('');
      setSelectedEpisodeId('');
      setResumeTargetEpisodeId(null);
      setResumePositionSec(0);
      setActiveBucketIndex(0);
      return;
    }

    const savedLine = watchRecord?.lineId
      ? lines.find((line) => line.id === watchRecord.lineId)
      : undefined;
    const chosenLine = savedLine ?? lines[0];
    if (!chosenLine) return;

    let chosenEpIndex = 0;
    if (watchRecord) {
      const byId = watchRecord.episodeId
        ? chosenLine.episodes.findIndex((ep) => ep.id === watchRecord.episodeId)
        : -1;
      if (byId >= 0) {
        chosenEpIndex = byId;
      } else if (
        typeof watchRecord.episodeIndex === 'number' &&
        watchRecord.episodeIndex >= 0 &&
        watchRecord.episodeIndex < chosenLine.episodes.length
      ) {
        chosenEpIndex = watchRecord.episodeIndex;
      }
    }

    const chosenEp = chosenLine.episodes[chosenEpIndex] ?? chosenLine.episodes[0];
    setSelectedLineId(chosenLine.id);
    setSelectedEpisodeId(chosenEp?.id ?? '');
    setActiveBucketIndex(Math.floor(chosenEpIndex / EPISODE_PAGE_SIZE));

    if (watchRecord && chosenEp && !video.isLive && watchRecord.positionSec > 3) {
      setResumeTargetEpisodeId(chosenEp.id);
      setResumePositionSec(Math.floor(watchRecord.positionSec));
    } else {
      setResumeTargetEpisodeId(null);
      setResumePositionSec(0);
    }
  }, [visible, video, sourceId, watchRecord]);

  // Keep watched IDs synced if parent updates watchRecord while open
  const watchedSet = useMemo(() => {
    const set = new Set<string>(localWatchedIds);
    if (Array.isArray(watchRecord?.watchedEpisodeIds)) {
      for (const id of watchRecord.watchedEpisodeIds) set.add(id);
    }
    if (watchRecord?.episodeId) set.add(watchRecord.episodeId);
    return set;
  }, [localWatchedIds, watchRecord?.watchedEpisodeIds, watchRecord?.episodeId]);

  // Timed sleep shutdown
  useEffect(() => {
    if (!visible || !sleepDeadlineMs) {
      setSleepRemainingMin(null);
      return;
    }
    const tick = () => {
      const diffMs = sleepDeadlineMs - Date.now();
      if (diffMs <= 0) {
        setSleepTimer('off');
        setSleepDeadlineMs(null);
        setSleepRemainingMin(null);
        onClose();
        return;
      }
      setSleepRemainingMin(Math.max(1, Math.ceil(diffMs / 60_000)));
    };
    tick();
    const timer = setInterval(tick, 15_000);
    return () => clearInterval(timer);
  }, [visible, sleepDeadlineMs, onClose]);

  const activeLine = useMemo(() => {
    if (!video || video.lines.length === 0) return null;
    return video.lines.find((l) => l.id === selectedLineId) ?? video.lines[0] ?? null;
  }, [video, selectedLineId]);

  const episodes = activeLine?.episodes ?? [];

  const activeEpisodeIndex = useMemo(() => {
    if (episodes.length === 0) return -1;
    const idx = episodes.findIndex((ep) => ep.id === selectedEpisodeId);
    return idx >= 0 ? idx : 0;
  }, [episodes, selectedEpisodeId]);

  const activeEpisode = activeEpisodeIndex >= 0 ? episodes[activeEpisodeIndex] ?? null : null;

  const hasPrevEpisode = !video?.isLive && activeEpisodeIndex > 0;
  const hasNextEpisode =
    !video?.isLive && activeEpisodeIndex >= 0 && activeEpisodeIndex < episodes.length - 1;

  const markEpisodeWatchedLocally = useCallback((epId: string) => {
    setLocalWatchedIds((prev) => (prev.includes(epId) ? prev : [...prev, epId]));
  }, []);

  const selectEpisodeByIndex = useCallback(
    (nextIndex: number) => {
      const ep = episodes[nextIndex];
      if (!ep) return;
      setSelectedEpisodeId(ep.id);
      setResumeTargetEpisodeId(null);
      setResumePositionSec(0);
      setActiveBucketIndex(Math.floor(nextIndex / EPISODE_PAGE_SIZE));
      timeSnapshotRef.current = { currentSec: 0, durationSec: 0 };
      markEpisodeWatchedLocally(ep.id);
    },
    [episodes, markEpisodeWatchedLocally]
  );

  const handleSelectLine = useCallback(
    (lineId: string) => {
      if (!video) return;
      const targetLine = video.lines.find((l) => l.id === lineId);
      if (!targetLine || targetLine.episodes.length === 0) return;
      const clampedIndex = Math.max(
        0,
        Math.min(Math.max(0, activeEpisodeIndex), targetLine.episodes.length - 1)
      );
      const matchedEp = targetLine.episodes[clampedIndex] ?? targetLine.episodes[0];
      setSelectedLineId(targetLine.id);
      if (matchedEp) {
        setSelectedEpisodeId(matchedEp.id);
        setActiveBucketIndex(Math.floor(clampedIndex / EPISODE_PAGE_SIZE));
      }
      setResumeTargetEpisodeId(null);
      setResumePositionSec(0);
      showToast(`已切换线路：${targetLine.label}`);
    },
    [video, activeEpisodeIndex, showToast]
  );

  const handleCycleLine = useCallback(() => {
    if (!video || video.lines.length <= 1) return;
    const currentIdx = video.lines.findIndex((l) => l.id === (activeLine?.id ?? ''));
    const nextIdx = (Math.max(0, currentIdx) + 1) % video.lines.length;
    const nextLine = video.lines[nextIdx];
    if (nextLine) handleSelectLine(nextLine.id);
  }, [video, activeLine, handleSelectLine]);

  const applyRate = useCallback(
    (rate: number) => {
      setPlaybackRate(rate);
      onUpdateSeriesPrefs?.({ playbackRate: rate });
      setActivePopover(null);
    },
    [onUpdateSeriesPrefs]
  );

  const applySkipIntro = useCallback(
    (sec: number) => {
      const clean = Math.max(0, Math.min(600, Math.floor(sec)));
      setSkipIntroSec(clean);
      onUpdateSeriesPrefs?.({ skipIntroSec: clean });
      setActivePopover(null);
      showToast(clean > 0 ? `已设片头跳过：${formatSecClock(clean)}` : '已关闭自动跳过片头');
    },
    [onUpdateSeriesPrefs, showToast]
  );

  const applySkipOutro = useCallback(
    (sec: number) => {
      const clean = Math.max(0, Math.min(600, Math.floor(sec)));
      setSkipOutroSec(clean);
      onUpdateSeriesPrefs?.({ skipOutroSec: clean });
      setActivePopover(null);
      showToast(clean > 0 ? `已设片尾跳过：剩余 ${formatSecClock(clean)}` : '已关闭自动跳过片尾');
    },
    [onUpdateSeriesPrefs, showToast]
  );

  const applySleepTimer = useCallback(
    (opt: SleepTimerOption) => {
      setSleepTimer(opt);
      setActivePopover(null);
      if (opt === 'off') {
        setSleepDeadlineMs(null);
        setSleepRemainingMin(null);
        showToast('已关闭定时关闭');
      } else if (opt === 'end_of_episode') {
        setSleepDeadlineMs(null);
        setSleepRemainingMin(null);
        showToast('播完本集后将自动停止');
      } else if (opt === '30m') {
        setSleepDeadlineMs(Date.now() + 30 * 60_000);
        showToast('已设 30 分钟后自动关闭');
      } else if (opt === '60m') {
        setSleepDeadlineMs(Date.now() + 60 * 60_000);
        showToast('已设 60 分钟后自动关闭');
      }
    },
    [showToast]
  );

  const handleTimeSnapshot = useCallback((currentSec: number, durationSec: number) => {
    timeSnapshotRef.current = { currentSec, durationSec };
  }, []);

  const handleProgress = useCallback(
    (currentSec: number, durationSec: number) => {
      timeSnapshotRef.current = { currentSec, durationSec };
      if (!video || !activeLine || !activeEpisode) return;
      if (currentSec > 3) markEpisodeWatchedLocally(activeEpisode.id);
      if (!onSaveWatchProgress) return;
      onSaveWatchProgress({
        sourceId,
        videoId: video.id,
        title: video.title,
        posterUrl: video.posterUrl,
        lineId: activeLine.id,
        episodeId: activeEpisode.id,
        episodeTitle: activeEpisode.title,
        episodeIndex: Math.max(0, activeEpisodeIndex),
        positionSec: Math.max(0, Math.floor(currentSec)),
        durationSec: Math.max(0, Math.floor(durationSec)),
        rating: video.rating,
      });
    },
    [
      video,
      activeLine,
      activeEpisode,
      activeEpisodeIndex,
      sourceId,
      onSaveWatchProgress,
      markEpisodeWatchedLocally,
    ]
  );

  const handleEnded = useCallback(() => {
    if (sleepTimer === 'end_of_episode') {
      setSleepTimer('off');
      showToast('本集已播完，定时关闭已生效');
      onClose();
      return;
    }
    if (autoNext && hasNextEpisode) {
      selectEpisodeByIndex(activeEpisodeIndex + 1);
    }
  }, [sleepTimer, autoNext, hasNextEpisode, activeEpisodeIndex, selectEpisodeByIndex, onClose, showToast]);

  // Escape key closes theater modal on Web (when not typing in search box)
  useEffect(() => {
    if (!visible || Platform.OS !== 'web') return;
    const win = globalThis as unknown as {
      addEventListener?: (t: string, fn: (e: KeyboardEvent) => void) => void;
      removeEventListener?: (t: string, fn: (e: KeyboardEvent) => void) => void;
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase() ?? '';
      if (tag === 'input' || tag === 'textarea' || target?.isContentEditable) return;
      if (activePopover) {
        setActivePopover(null);
      } else {
        onClose();
      }
    };
    win.addEventListener?.('keydown', handleKey);
    return () => {
      win.removeEventListener?.('keydown', handleKey);
    };
  }, [visible, activePopover, onClose]);

  const episodeBuckets = useMemo(() => {
    if (episodes.length <= EPISODE_PAGE_SIZE) return [];
    const buckets: { index: number; start: number; end: number; label: string }[] = [];
    for (let start = 0; start < episodes.length; start += EPISODE_PAGE_SIZE) {
      const end = Math.min(episodes.length - 1, start + EPISODE_PAGE_SIZE - 1);
      buckets.push({
        index: buckets.length,
        start,
        end,
        label: `${start + 1}–${end + 1}`,
      });
    }
    return buckets;
  }, [episodes.length]);

  const displayedBuckets = useMemo(
    () => (episodeOrder === 'desc' ? [...episodeBuckets].reverse() : episodeBuckets),
    [episodeBuckets, episodeOrder]
  );

  const safeBucketIndex =
    episodeBuckets.length > 0
      ? Math.max(0, Math.min(activeBucketIndex, episodeBuckets.length - 1))
      : 0;

  const normalizedEpQuery = episodeSearch.trim().toLowerCase();

  const visibleEpisodeEntries = useMemo(() => {
    if (episodes.length === 0) return [];
    if (normalizedEpQuery) {
      const matched: { episode: (typeof episodes)[number]; canonicalIndex: number }[] = [];
      for (let i = 0; i < episodes.length; i += 1) {
        const ep = episodes[i];
        if (!ep) continue;
        const numStr = String(i + 1);
        if (
          ep.title.toLowerCase().includes(normalizedEpQuery) ||
          numStr.includes(normalizedEpQuery)
        ) {
          matched.push({ episode: ep, canonicalIndex: i });
        }
      }
      return episodeOrder === 'desc' ? matched.reverse() : matched;
    }

    let sliceStart = 0;
    let sliceEnd = episodes.length - 1;
    if (episodeBuckets.length > 0) {
      const bucket = episodeBuckets[safeBucketIndex];
      if (bucket) {
        sliceStart = bucket.start;
        sliceEnd = bucket.end;
      }
    }
    const list: { episode: (typeof episodes)[number]; canonicalIndex: number }[] = [];
    for (let i = sliceStart; i <= sliceEnd; i += 1) {
      const ep = episodes[i];
      if (ep) list.push({ episode: ep, canonicalIndex: i });
    }
    return episodeOrder === 'desc' ? list.reverse() : list;
  }, [episodes, normalizedEpQuery, episodeBuckets, safeBucketIndex, episodeOrder]);

  const initialSeekSec =
    activeEpisode && resumeTargetEpisodeId === activeEpisode.id && !video?.isLive
      ? resumePositionSec
      : 0;

  const descriptionText = video?.description?.trim() ?? '';
  const isLongDescription = descriptionText.length > 110;
  const topSafePad = Platform.OS === 'web' ? 0 : insets?.top ?? 0;
  const bottomSafePad = Platform.OS === 'web' ? 0 : insets?.bottom ?? 0;

  const sleepLabel =
    sleepTimer === 'off'
      ? '定时'
      : sleepTimer === 'end_of_episode'
      ? '播完本集'
      : sleepRemainingMin
      ? `${sleepRemainingMin}分后关`
      : sleepTimer === '30m'
      ? '30分后关'
      : '60分后关';

  const renderControlsPopover = () => {
    if (!activePopover || !video) return null;
    if (activePopover === 'rate') {
      return (
        <View style={styles.popoverPanel}>
          <Text style={styles.popoverTitle}>播放倍速</Text>
          <View style={styles.popoverChipWrap}>
            {PLAYBACK_RATES.map((rate) => {
              const active = Math.abs(playbackRate - rate) < 0.01;
              return (
                <Pressable
                  key={String(rate)}
                  onPress={() => applyRate(rate)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  style={[styles.popoverChip, active && styles.popoverChipActive]}
                >
                  <Text style={[styles.popoverChipText, active && styles.popoverChipTextActive]}>
                    {formatRateText(rate)}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      );
    }

    if (activePopover === 'skipIntro') {
      return (
        <View style={styles.popoverPanel}>
          <Text style={styles.popoverTitle}>自动跳过片头（本剧生效）</Text>
          <View style={styles.popoverChipWrap}>
            {SKIP_PRESET_SECONDS.map((sec) => {
              const active = skipIntroSec === sec;
              return (
                <Pressable
                  key={`intro-${sec}`}
                  onPress={() => applySkipIntro(sec)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  style={[styles.popoverChip, active && styles.popoverChipActive]}
                >
                  <Text style={[styles.popoverChipText, active && styles.popoverChipTextActive]}>
                    {sec === 0 ? '关闭' : `${sec}秒`}
                  </Text>
                </Pressable>
              );
            })}
            <Pressable
              onPress={() => {
                const cur = Math.floor(timeSnapshotRef.current.currentSec);
                if (cur < 5) {
                  showToast('请先播放到片头结束位置再点击设置');
                  return;
                }
                applySkipIntro(cur);
              }}
              accessibilityRole="button"
              style={[styles.popoverChip, styles.popoverChipAccent]}
            >
              <Text style={styles.popoverChipAccentText}>
                设当前时间为片头
                {timeSnapshotRef.current.currentSec >= 5
                  ? ` (${formatSecClock(timeSnapshotRef.current.currentSec)})`
                  : ''}
              </Text>
            </Pressable>
          </View>
        </View>
      );
    }

    if (activePopover === 'skipOutro') {
      const remaining = Math.max(
        0,
        Math.floor(timeSnapshotRef.current.durationSec - timeSnapshotRef.current.currentSec)
      );
      return (
        <View style={styles.popoverPanel}>
          <Text style={styles.popoverTitle}>自动跳过片尾（剩余时间切下一集）</Text>
          <View style={styles.popoverChipWrap}>
            {SKIP_PRESET_SECONDS.map((sec) => {
              const active = skipOutroSec === sec;
              return (
                <Pressable
                  key={`outro-${sec}`}
                  onPress={() => applySkipOutro(sec)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  style={[styles.popoverChip, active && styles.popoverChipActive]}
                >
                  <Text style={[styles.popoverChipText, active && styles.popoverChipTextActive]}>
                    {sec === 0 ? '关闭' : `${sec}秒`}
                  </Text>
                </Pressable>
              );
            })}
            <Pressable
              onPress={() => {
                if (timeSnapshotRef.current.durationSec <= 60 || remaining < 5 || remaining > 600) {
                  showToast('请先播放至片尾开始处再点击设置');
                  return;
                }
                applySkipOutro(remaining);
              }}
              accessibilityRole="button"
              style={[styles.popoverChip, styles.popoverChipAccent]}
            >
              <Text style={styles.popoverChipAccentText}>
                设剩余时间为片尾
                {timeSnapshotRef.current.durationSec > 60 && remaining >= 5 && remaining <= 600
                  ? ` (${formatSecClock(remaining)})`
                  : ''}
              </Text>
            </Pressable>
          </View>
        </View>
      );
    }

    const sleepOpts: readonly { key: SleepTimerOption; label: string }[] = [
      { key: 'off', label: '关闭' },
      { key: 'end_of_episode', label: '播完本集' },
      { key: '30m', label: '30 分钟' },
      { key: '60m', label: '60 分钟' },
    ];
    return (
      <View style={styles.popoverPanel}>
        <Text style={styles.popoverTitle}>定时关闭</Text>
        <View style={styles.popoverChipWrap}>
          {sleepOpts.map((opt) => {
            const active = sleepTimer === opt.key;
            return (
              <Pressable
                key={opt.key}
                onPress={() => applySleepTimer(opt.key)}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                style={[styles.popoverChip, active && styles.popoverChipActive]}
              >
                <Text style={[styles.popoverChipText, active && styles.popoverChipTextActive]}>
                  {opt.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>
    );
  };

  const renderBingeControlStrip = () => {
    if (!video || !activeEpisode) return null;
    return (
      <View style={styles.controlsWrap}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.controlsRow}
        >
          {!video.isLive && episodes.length > 1 ? (
            <>
              <Pressable
                onPress={() => hasPrevEpisode && selectEpisodeByIndex(activeEpisodeIndex - 1)}
                disabled={!hasPrevEpisode}
                accessibilityRole="button"
                accessibilityLabel="上一集"
                style={({ pressed }) => [
                  styles.ctrlPill,
                  !hasPrevEpisode && styles.ctrlPillDisabled,
                  pressed && hasPrevEpisode && styles.ctrlPillPressed,
                ]}
              >
                <BackIcon
                  size={13}
                  color={hasPrevEpisode ? CINEMA_INK : CINEMA_SUBTLE}
                  strokeWidth={2.2}
                />
                <Text
                  style={[
                    styles.ctrlPillText,
                    !hasPrevEpisode && styles.ctrlPillTextDisabled,
                  ]}
                >
                  上一集
                </Text>
              </Pressable>

              <Pressable
                onPress={() => hasNextEpisode && selectEpisodeByIndex(activeEpisodeIndex + 1)}
                disabled={!hasNextEpisode}
                accessibilityRole="button"
                accessibilityLabel="下一集"
                style={({ pressed }) => [
                  styles.ctrlPill,
                  !hasNextEpisode && styles.ctrlPillDisabled,
                  pressed && hasNextEpisode && styles.ctrlPillPressed,
                ]}
              >
                <Text
                  style={[
                    styles.ctrlPillText,
                    !hasNextEpisode && styles.ctrlPillTextDisabled,
                  ]}
                >
                  下一集
                </Text>
                <ChevronIcon
                  size={13}
                  color={hasNextEpisode ? CINEMA_INK : CINEMA_SUBTLE}
                  strokeWidth={2.2}
                />
              </Pressable>
            </>
          ) : null}

          {!video.isLive ? (
            <Pressable
              onPress={() => setActivePopover((prev) => (prev === 'rate' ? null : 'rate'))}
              accessibilityRole="button"
              accessibilityLabel={`倍速设置，当前 ${formatRateText(playbackRate)}`}
              style={({ pressed }) => [
                styles.ctrlPill,
                (playbackRate !== 1 || activePopover === 'rate') && styles.ctrlPillActive,
                pressed && styles.ctrlPillPressed,
              ]}
            >
              <Text
                style={[
                  styles.ctrlPillText,
                  (playbackRate !== 1 || activePopover === 'rate') && styles.ctrlPillTextActive,
                ]}
              >
                倍速 {formatRateText(playbackRate)}
              </Text>
            </Pressable>
          ) : null}

          {!video.isLive ? (
            <Pressable
              onPress={() =>
                setActivePopover((prev) => (prev === 'skipIntro' ? null : 'skipIntro'))
              }
              accessibilityRole="button"
              accessibilityLabel="设置跳过片头"
              style={({ pressed }) => [
                styles.ctrlPill,
                (skipIntroSec > 0 || activePopover === 'skipIntro') && styles.ctrlPillActive,
                pressed && styles.ctrlPillPressed,
              ]}
            >
              <SkipForwardIcon
                color={skipIntroSec > 0 || activePopover === 'skipIntro' ? '#8BE5C1' : CINEMA_MUTED}
              />
              <Text
                style={[
                  styles.ctrlPillText,
                  (skipIntroSec > 0 || activePopover === 'skipIntro') && styles.ctrlPillTextActive,
                ]}
              >
                片头 {formatShortSec(skipIntroSec)}
              </Text>
            </Pressable>
          ) : null}

          {!video.isLive && episodes.length > 1 ? (
            <Pressable
              onPress={() =>
                setActivePopover((prev) => (prev === 'skipOutro' ? null : 'skipOutro'))
              }
              accessibilityRole="button"
              accessibilityLabel="设置跳过片尾"
              style={({ pressed }) => [
                styles.ctrlPill,
                (skipOutroSec > 0 || activePopover === 'skipOutro') && styles.ctrlPillActive,
                pressed && styles.ctrlPillPressed,
              ]}
            >
              <SkipForwardIcon
                color={skipOutroSec > 0 || activePopover === 'skipOutro' ? '#8BE5C1' : CINEMA_MUTED}
              />
              <Text
                style={[
                  styles.ctrlPillText,
                  (skipOutroSec > 0 || activePopover === 'skipOutro') && styles.ctrlPillTextActive,
                ]}
              >
                片尾 {formatShortSec(skipOutroSec)}
              </Text>
            </Pressable>
          ) : null}

          {!video.isLive && episodes.length > 1 ? (
            <Pressable
              onPress={() => setAutoNext((prev) => !prev)}
              accessibilityRole="button"
              accessibilityState={{ selected: autoNext }}
              style={({ pressed }) => [
                styles.ctrlPill,
                autoNext && styles.ctrlPillActive,
                pressed && styles.ctrlPillPressed,
              ]}
            >
              <Text style={[styles.ctrlPillText, autoNext && styles.ctrlPillTextActive]}>
                {autoNext ? '自动连播：开' : '自动连播：关'}
              </Text>
            </Pressable>
          ) : null}

          <Pressable
            onPress={() => setActivePopover((prev) => (prev === 'sleep' ? null : 'sleep'))}
            accessibilityRole="button"
            accessibilityLabel="定时关闭"
            style={({ pressed }) => [
              styles.ctrlPill,
              (sleepTimer !== 'off' || activePopover === 'sleep') && styles.ctrlPillActive,
              pressed && styles.ctrlPillPressed,
            ]}
          >
            <ClockIcon
              size={13}
              color={sleepTimer !== 'off' || activePopover === 'sleep' ? '#8BE5C1' : CINEMA_MUTED}
              strokeWidth={2}
            />
            <Text
              style={[
                styles.ctrlPillText,
                (sleepTimer !== 'off' || activePopover === 'sleep') && styles.ctrlPillTextActive,
              ]}
            >
              {sleepLabel}
            </Text>
          </Pressable>

          <Pressable
            onPress={() => setAspectMode((prev) => (prev === 'contain' ? 'cover' : 'contain'))}
            accessibilityRole="button"
            accessibilityLabel={`切换画面比例，当前${aspectMode === 'contain' ? '适应' : '铺满'}`}
            style={({ pressed }) => [
              styles.ctrlPill,
              aspectMode === 'cover' && styles.ctrlPillActive,
              pressed && styles.ctrlPillPressed,
            ]}
          >
            <AspectFrameIcon
              mode={aspectMode}
              color={aspectMode === 'cover' ? '#8BE5C1' : CINEMA_MUTED}
            />
            <Text
              style={[styles.ctrlPillText, aspectMode === 'cover' && styles.ctrlPillTextActive]}
            >
              画面：{aspectMode === 'contain' ? '适应' : '铺满'}
            </Text>
          </Pressable>
        </ScrollView>

        {renderControlsPopover()}
      </View>
    );
  };

  const renderSynopsisCard = () => {
    if (!video) return null;
    return (
      <View style={styles.infoCard}>
        <View style={styles.metaBadgeRow}>
          {sourceName ? (
            <View style={styles.metaPillAccent}>
              <Text style={styles.metaPillAccentText}>{sourceName}</Text>
            </View>
          ) : null}
          {video.category ? (
            <View style={styles.metaPill}>
              <Text style={styles.metaPillText}>{video.category}</Text>
            </View>
          ) : null}
          {video.year ? (
            <View style={styles.metaPill}>
              <Text style={styles.metaPillText}>{video.year}</Text>
            </View>
          ) : null}
          {video.area ? (
            <View style={styles.metaPill}>
              <Text style={styles.metaPillText}>{video.area}</Text>
            </View>
          ) : null}
          {video.language ? (
            <View style={styles.metaPill}>
              <Text style={styles.metaPillText}>{video.language}</Text>
            </View>
          ) : null}
          {video.remarks ? (
            <View style={styles.metaPill}>
              <Text style={styles.metaPillText}>{video.remarks}</Text>
            </View>
          ) : null}
          {video.updatedAt ? (
            <View style={styles.metaPill}>
              <Text style={styles.metaPillText}>更新 {video.updatedAt}</Text>
            </View>
          ) : null}
        </View>

        {video.director ? (
          <Text style={styles.creditLine} numberOfLines={1}>
            <Text style={styles.creditLabel}>导演：</Text>
            {video.director}
          </Text>
        ) : null}

        {video.actors ? (
          <Text style={styles.creditLine} numberOfLines={2}>
            <Text style={styles.creditLabel}>主演：</Text>
            {video.actors}
          </Text>
        ) : null}

        {descriptionText ? (
          <View style={styles.synopsisBlock}>
            <Text
              style={styles.synopsisText}
              numberOfLines={synopsisExpanded ? undefined : 3}
            >
              {descriptionText}
            </Text>
            {isLongDescription ? (
              <Pressable
                onPress={() => setSynopsisExpanded((prev) => !prev)}
                hitSlop={6}
                accessibilityRole="button"
                accessibilityLabel={synopsisExpanded ? '收起简介' : '展开简介'}
                style={styles.expandBtn}
              >
                <Text style={styles.expandBtnText}>
                  {synopsisExpanded ? '收起简介' : '展开全部简介'}
                </Text>
              </Pressable>
            ) : null}
          </View>
        ) : (
          <Text style={styles.synopsisEmpty}>暂无更多影片简介</Text>
        )}
      </View>
    );
  };

  const renderPlaylistPanel = () => {
    if (!video) return null;
    return (
      <View style={styles.playlistInner}>
        {/* Multi-line Switcher */}
        {video.lines.length > 1 ? (
          <View style={styles.playlistSection}>
            <Text style={styles.playlistHeading}>播放线路 ({video.lines.length})</Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.lineChipRow}
            >
              {video.lines.map((line) => {
                const isSelected = line.id === activeLine?.id;
                return (
                  <Pressable
                    key={line.id}
                    onPress={() => handleSelectLine(line.id)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: isSelected }}
                    style={({ pressed }) => [
                      styles.lineChip,
                      isSelected && styles.lineChipActive,
                      pressed && { opacity: 0.78 },
                    ]}
                  >
                    <Text
                      style={[
                        styles.lineChipText,
                        isSelected && styles.lineChipTextActive,
                      ]}
                    >
                      {line.label}
                      {line.episodes.length > 1 ? ` · ${line.episodes.length}` : ''}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>
        ) : null}

        {/* Episode Header + Actions */}
        {episodes.length > 0 && !video.isLive ? (
          <View style={styles.playlistSection}>
            <View style={styles.epHeaderRow}>
              <Text style={styles.playlistHeading}>选集（共 {episodes.length} 集）</Text>
              <View style={styles.epHeaderBtns}>
                {episodes.length > EPISODE_PAGE_SIZE ? (
                  <Pressable
                    onPress={() => {
                      setEpisodeSearch('');
                      setActiveBucketIndex(
                        Math.floor(Math.max(0, activeEpisodeIndex) / EPISODE_PAGE_SIZE)
                      );
                    }}
                    accessibilityRole="button"
                    accessibilityLabel="定位当前集"
                    style={({ pressed }) => [styles.miniDarkBtn, pressed && { opacity: 0.72 }]}
                  >
                    <Text style={styles.miniDarkBtnText}>定位当前</Text>
                  </Pressable>
                ) : null}
                {episodes.length > 1 ? (
                  <Pressable
                    onPress={() => setEpisodeOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'))}
                    accessibilityRole="button"
                    accessibilityLabel={episodeOrder === 'asc' ? '切换倒序' : '切换正序'}
                    style={({ pressed }) => [styles.miniDarkBtn, pressed && { opacity: 0.72 }]}
                  >
                    <SortOrderIcon order={episodeOrder} color={CINEMA_INK} />
                    <Text style={styles.miniDarkBtnText}>
                      {episodeOrder === 'asc' ? '正序' : '倒序'}
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            </View>

            {/* Quick Episode Number / Title Search when >= 12 episodes */}
            {episodes.length >= 12 ? (
              <View style={styles.epSearchBox}>
                <SearchIcon size={13} color={CINEMA_SUBTLE} strokeWidth={2} />
                <TextInput
                  value={episodeSearch}
                  onChangeText={setEpisodeSearch}
                  placeholder="搜集号或集名…"
                  placeholderTextColor={CINEMA_SUBTLE}
                  style={styles.epSearchInput}
                  autoCapitalize="none"
                  autoCorrect={false}
                />
                {episodeSearch.length > 0 ? (
                  <Pressable
                    onPress={() => setEpisodeSearch('')}
                    hitSlop={6}
                    accessibilityRole="button"
                    accessibilityLabel="清空集号搜索"
                  >
                    <Text style={styles.epSearchClear}>清空</Text>
                  </Pressable>
                ) : null}
              </View>
            ) : null}

            {/* 36-episode Range Tabs */}
            {!normalizedEpQuery && displayedBuckets.length > 0 ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.bucketRow}
              >
                {displayedBuckets.map((bucket) => {
                  const active = bucket.index === safeBucketIndex;
                  const containsCurrent =
                    activeEpisodeIndex >= bucket.start && activeEpisodeIndex <= bucket.end;
                  return (
                    <Pressable
                      key={bucket.label}
                      onPress={() => setActiveBucketIndex(bucket.index)}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      style={({ pressed }) => [
                        styles.bucketPill,
                        active && styles.bucketPillActive,
                        pressed && { opacity: 0.78 },
                      ]}
                    >
                      <Text
                        style={[
                          styles.bucketPillText,
                          active && styles.bucketPillTextActive,
                        ]}
                      >
                        {bucket.label}
                      </Text>
                      {containsCurrent ? (
                        <View
                          style={[
                            styles.bucketDot,
                            active && styles.bucketDotActive,
                          ]}
                        />
                      ) : null}
                    </Pressable>
                  );
                })}
              </ScrollView>
            ) : null}

            {/* Episode Pills Grid */}
            {visibleEpisodeEntries.length === 0 ? (
              <Text style={styles.emptyEpText}>未找到匹配的剧集</Text>
            ) : (
              <View style={styles.epGrid}>
                {visibleEpisodeEntries.map(({ episode, canonicalIndex }) => {
                  const isActive = canonicalIndex === activeEpisodeIndex;
                  const isWatched = !isActive && watchedSet.has(episode.id);
                  return (
                    <Pressable
                      key={`${episode.id}-${canonicalIndex}`}
                      onPress={() => selectEpisodeByIndex(canonicalIndex)}
                      accessibilityRole="button"
                      accessibilityState={{ selected: isActive }}
                      accessibilityLabel={`播放 ${episode.title}${isWatched ? '，已看' : ''}`}
                      style={({ pressed }) => [
                        styles.epPill,
                        isWideTheater && styles.epPillWide,
                        isActive && styles.epPillActive,
                        isWatched && styles.epPillWatched,
                        pressed && !isActive && styles.epPillPressed,
                      ]}
                    >
                      {isActive ? <View style={styles.playingDot} /> : null}
                      {isWatched ? (
                        <CheckIcon size={10} color="#69C9A5" strokeWidth={2.6} />
                      ) : null}
                      <Text
                        style={[
                          styles.epPillText,
                          isActive && styles.epPillTextActive,
                          isWatched && styles.epPillTextWatched,
                        ]}
                        numberOfLines={1}
                      >
                        {episode.title}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            )}
          </View>
        ) : video.isLive ? (
          <View style={styles.liveNoteBox}>
            <View style={styles.livePulseDot} />
            <Text style={styles.liveNoteText}>当前为实时直播流，如遇缓冲可点击播放器重试或切换线路。</Text>
          </View>
        ) : null}
      </View>
    );
  };

  return (
    <Modal
      visible={visible && Boolean(video)}
      animationType="fade"
      onRequestClose={onClose}
      statusBarTranslucent
    >
      {video ? (
        <View
          testID={testID}
          style={[
            styles.theaterRoot,
            {
              paddingTop: topSafePad,
              paddingBottom: bottomSafePad,
            },
          ]}
        >
          {/* Minimalist Top Bar */}
          <View style={styles.topBar}>
            <Pressable
              onPress={onClose}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="关闭影院播放"
              style={({ pressed }) => [styles.topIconBtn, pressed && { opacity: 0.72 }]}
            >
              <BackIcon size={18} color={CINEMA_INK} strokeWidth={2.2} />
            </Pressable>

            <View style={styles.topTitleGroup}>
              <Text style={styles.topTitle} numberOfLines={1}>
                {video.title}
              </Text>
              <View style={styles.topTagRow}>
                {activeEpisode && !video.isLive ? (
                  <View style={styles.epBadgePill}>
                    <Text style={styles.epBadgeText} numberOfLines={1}>
                      {activeEpisode.title}
                    </Text>
                  </View>
                ) : null}
                {video.isLive ? (
                  <View style={styles.liveBadgePill}>
                    <View style={styles.livePulseDot} />
                    <Text style={styles.liveBadgeText}>直播</Text>
                  </View>
                ) : null}
                {video.rating === 'adult' ? (
                  <View style={styles.adultBadgePill}>
                    <Text style={styles.adultBadgeText}>18+</Text>
                  </View>
                ) : video.rating === 'unknown' ? (
                  <View style={styles.unknownBadgePill}>
                    <Text style={styles.unknownBadgeText}>分级待确认</Text>
                  </View>
                ) : null}
              </View>
            </View>

            {onOpenFullScreen && activeLine && activeEpisode ? (
              <Pressable
                onPress={() => onOpenFullScreen(video, activeLine.id, activeEpisode.id)}
                accessibilityRole="button"
                accessibilityLabel="在独立播放页打开"
                style={({ pressed }) => [styles.topRightBtn, pressed && { opacity: 0.75 }]}
              >
                <ExternalLinkIcon size={14} color={CINEMA_INK} strokeWidth={2} />
                {isWideTheater ? <Text style={styles.topRightBtnText}>独立页</Text> : null}
              </Pressable>
            ) : null}
          </View>

          {toastMessage ? (
            <View pointerEvents="none" style={styles.toastBar}>
              <Text style={styles.toastText}>{toastMessage}</Text>
            </View>
          ) : null}

          {/* Main Theater Workspace */}
          {isWideTheater ? (
            <View style={styles.wideBody}>
              {/* Left 68%: Player + Minimalist Binge Strip + Synopsis */}
              <ScrollView
                style={styles.wideLeftPane}
                contentContainerStyle={styles.wideLeftContent}
                showsVerticalScrollIndicator={false}
              >
                {activeEpisode ? (
                  <View style={styles.playerStage}>
                    <VideoPlayer
                      mediaUrl={activeEpisode.url}
                      enforceHd={enforceHd}
                      type={activeEpisode.contentType}
                      title={
                        video.isLive
                          ? video.title
                          : `${video.title} · ${activeEpisode.title}`
                      }
                      posterUrl={video.posterUrl}
                      isLive={Boolean(video.isLive)}
                      initialPositionSec={initialSeekSec}
                      playbackRate={playbackRate}
                      skipIntroSec={skipIntroSec}
                      skipOutroSec={skipOutroSec}
                      aspectMode={aspectMode}
                      hasPrevEpisode={hasPrevEpisode}
                      hasNextEpisode={hasNextEpisode}
                      onPrevEpisode={
                        hasPrevEpisode
                          ? () => selectEpisodeByIndex(activeEpisodeIndex - 1)
                          : undefined
                      }
                      onNextEpisode={
                        hasNextEpisode
                          ? () => selectEpisodeByIndex(activeEpisodeIndex + 1)
                          : undefined
                      }
                      onPlaybackRateChange={applyRate}
                      onTimeSnapshot={handleTimeSnapshot}
                      onProgress={handleProgress}
                      onEnded={handleEnded}
                      onSwitchLine={video.lines.length > 1 ? handleCycleLine : undefined}
                      hasAlternateLines={video.lines.length > 1}
                    />
                  </View>
                ) : (
                  <View style={styles.noStreamStage}>
                    <Text style={styles.noStreamText}>当前片源未提供可播放的视频直链</Text>
                  </View>
                )}

                {watchRecord && watchRecord.positionSec > 3 && !video.isLive ? (
                  <View style={styles.resumeStrip}>
                    <ClockIcon size={13} color="#7CE0B9" strokeWidth={2} />
                    <Text style={styles.resumeStripText} numberOfLines={1}>
                      已自动续播 · {watchRecord.episodeTitle || `第 ${watchRecord.episodeIndex + 1} 集`}{' '}
                      {formatSecClock(watchRecord.positionSec)}
                    </Text>
                  </View>
                ) : null}

                {renderBingeControlStrip()}
                {renderSynopsisCard()}
              </ScrollView>

              {/* Right 32%: Docked Dark Playlist & Episode Drawer */}
              <View style={styles.wideRightDrawer}>
                <ScrollView
                  showsVerticalScrollIndicator={false}
                  keyboardShouldPersistTaps="handled"
                  contentContainerStyle={styles.wideRightContent}
                >
                  {renderPlaylistPanel()}
                </ScrollView>
              </View>
            </View>
          ) : (
            /* Narrow Mobile/Tablet Stacked Layout */
            <View style={styles.narrowBody}>
              {activeEpisode ? (
                <View style={styles.narrowPlayerWrap}>
                  <VideoPlayer
                    mediaUrl={activeEpisode.url}
                    enforceHd={enforceHd}
                    type={activeEpisode.contentType}
                    title={
                      video.isLive
                        ? video.title
                        : `${video.title} · ${activeEpisode.title}`
                    }
                    posterUrl={video.posterUrl}
                    isLive={Boolean(video.isLive)}
                    initialPositionSec={initialSeekSec}
                    playbackRate={playbackRate}
                    skipIntroSec={skipIntroSec}
                    skipOutroSec={skipOutroSec}
                    aspectMode={aspectMode}
                    hasPrevEpisode={hasPrevEpisode}
                    hasNextEpisode={hasNextEpisode}
                    onPrevEpisode={
                      hasPrevEpisode
                        ? () => selectEpisodeByIndex(activeEpisodeIndex - 1)
                        : undefined
                    }
                    onNextEpisode={
                      hasNextEpisode
                        ? () => selectEpisodeByIndex(activeEpisodeIndex + 1)
                        : undefined
                    }
                    onPlaybackRateChange={applyRate}
                    onTimeSnapshot={handleTimeSnapshot}
                    onProgress={handleProgress}
                    onEnded={handleEnded}
                    onSwitchLine={video.lines.length > 1 ? handleCycleLine : undefined}
                    hasAlternateLines={video.lines.length > 1}
                  />
                </View>
              ) : (
                <View style={styles.noStreamStage}>
                  <Text style={styles.noStreamText}>当前片源未提供可播放的视频直链</Text>
                </View>
              )}

              <ScrollView
                style={styles.narrowScroll}
                contentContainerStyle={styles.narrowScrollContent}
                showsVerticalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
              >
                {renderBingeControlStrip()}

                {/* Tabbed 选集列表 / 简介详情 */}
                <View style={styles.mobileTabBar}>
                  <Pressable
                    onPress={() => setMobileTab('episodes')}
                    accessibilityRole="button"
                    accessibilityState={{ selected: mobileTab === 'episodes' }}
                    style={[
                      styles.mobileTabBtn,
                      mobileTab === 'episodes' && styles.mobileTabBtnActive,
                    ]}
                  >
                    <Text
                      style={[
                        styles.mobileTabText,
                        mobileTab === 'episodes' && styles.mobileTabTextActive,
                      ]}
                    >
                      选集列表{episodes.length > 0 && !video.isLive ? ` (${episodes.length})` : ''}
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={() => setMobileTab('info')}
                    accessibilityRole="button"
                    accessibilityState={{ selected: mobileTab === 'info' }}
                    style={[
                      styles.mobileTabBtn,
                      mobileTab === 'info' && styles.mobileTabBtnActive,
                    ]}
                  >
                    <Text
                      style={[
                        styles.mobileTabText,
                        mobileTab === 'info' && styles.mobileTabTextActive,
                      ]}
                    >
                      简介详情
                    </Text>
                  </Pressable>
                </View>

                {mobileTab === 'episodes' ? renderPlaylistPanel() : renderSynopsisCard()}
              </ScrollView>
            </View>
          )}
        </View>
      ) : null}
    </Modal>
  );
}

const styles = StyleSheet.create({
  theaterRoot: {
    flex: 1,
    backgroundColor: CINEMA_BG,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: CINEMA_BORDER,
    backgroundColor: 'rgba(11, 15, 18, 0.96)',
  },
  topIconBtn: {
    width: 36,
    height: 36,
    borderRadius: 999,
    backgroundColor: CINEMA_SURFACE_ALT,
    borderWidth: 1,
    borderColor: CINEMA_BORDER,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  topTitleGroup: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'nowrap',
  },
  topTitle: {
    fontSize: 15.5,
    fontWeight: '700',
    color: CINEMA_INK,
    flexShrink: 1,
  },
  topTagRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  epBadgePill: {
    backgroundColor: ACCENT_GREEN_SOFT,
    borderRadius: 999,
    paddingHorizontal: 8.5,
    paddingVertical: 3,
    maxWidth: 120,
  },
  epBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#8BE5C1',
  },
  liveBadgePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(232, 104, 60, 0.22)',
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  livePulseDot: {
    width: 6,
    height: 6,
    borderRadius: 999,
    backgroundColor: LIVE_CORAL,
  },
  liveBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#FFAA8B',
  },
  adultBadgePill: {
    backgroundColor: ADULT_SOFT,
    borderRadius: 6,
    paddingHorizontal: 6.5,
    paddingVertical: 2.5,
  },
  adultBadgeText: {
    fontSize: 10.5,
    fontWeight: '800',
    color: '#FF8A7E',
  },
  unknownBadgePill: {
    backgroundColor: AMBER_SOFT,
    borderRadius: 6,
    paddingHorizontal: 6.5,
    paddingVertical: 2.5,
  },
  unknownBadgeText: {
    fontSize: 10.5,
    fontWeight: '700',
    color: AMBER_ACCENT,
  },
  topRightBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: 999,
    backgroundColor: CINEMA_SURFACE_ALT,
    borderWidth: 1,
    borderColor: CINEMA_BORDER,
    paddingHorizontal: 10,
    paddingVertical: 7,
    flexShrink: 0,
  },
  topRightBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: CINEMA_INK,
  },
  toastBar: {
    position: 'absolute',
    top: 62,
    alignSelf: 'center',
    zIndex: 40,
    backgroundColor: 'rgba(22, 31, 37, 0.96)',
    borderWidth: 1,
    borderColor: 'rgba(139, 229, 193, 0.30)',
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 7,
  },
  toastText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#D8F5E8',
  },

  // Wide Desktop Theater
  wideBody: {
    flex: 1,
    flexDirection: 'row',
    minHeight: 0,
  },
  wideLeftPane: {
    flex: 68,
    minWidth: 0,
  },
  wideLeftContent: {
    paddingHorizontal: 22,
    paddingVertical: 18,
    gap: 14,
  },
  wideRightDrawer: {
    flex: 32,
    minWidth: 300,
    maxWidth: 410,
    backgroundColor: CINEMA_SURFACE,
    borderLeftWidth: 1,
    borderLeftColor: CINEMA_BORDER,
  },
  wideRightContent: {
    padding: 16,
    paddingBottom: 32,
  },

  // Narrow Layout
  narrowBody: {
    flex: 1,
    minHeight: 0,
  },
  narrowPlayerWrap: {
    backgroundColor: '#000000',
  },
  narrowScroll: {
    flex: 1,
  },
  narrowScrollContent: {
    paddingHorizontal: 14,
    paddingTop: 12,
    paddingBottom: 28,
    gap: 14,
  },
  playerStage: {
    borderRadius: 14,
    overflow: 'hidden',
    backgroundColor: '#000000',
    borderWidth: 1,
    borderColor: CINEMA_BORDER,
  },
  noStreamStage: {
    aspectRatio: 16 / 9,
    borderRadius: 14,
    backgroundColor: CINEMA_SURFACE,
    borderWidth: 1,
    borderColor: CINEMA_BORDER,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  noStreamText: {
    fontSize: 13.5,
    color: CINEMA_MUTED,
  },
  resumeStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    alignSelf: 'flex-start',
    backgroundColor: ACCENT_GREEN_SOFT,
    borderRadius: 999,
    paddingHorizontal: 11,
    paddingVertical: 5,
  },
  resumeStripText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#8BE5C1',
  },

  // Minimalist Binge Controls
  controlsWrap: {
    gap: 10,
  },
  controlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingRight: 4,
  },
  ctrlPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: CINEMA_SURFACE_ALT,
    borderWidth: 1,
    borderColor: CINEMA_BORDER,
    borderRadius: 999,
    paddingHorizontal: 11,
    paddingVertical: 7,
  },
  ctrlPillActive: {
    backgroundColor: ACCENT_GREEN_SOFT,
    borderColor: 'rgba(46, 164, 120, 0.42)',
  },
  ctrlPillDisabled: {
    opacity: 0.42,
  },
  ctrlPillPressed: {
    opacity: 0.76,
  },
  ctrlPillText: {
    fontSize: 12,
    fontWeight: '600',
    color: CINEMA_INK,
  },
  ctrlPillTextActive: {
    color: '#8BE5C1',
    fontWeight: '700',
  },
  ctrlPillTextDisabled: {
    color: CINEMA_SUBTLE,
  },
  popoverPanel: {
    backgroundColor: CINEMA_SURFACE,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: CINEMA_BORDER_STRONG,
    padding: 12,
    gap: 9,
  },
  popoverTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: CINEMA_MUTED,
  },
  popoverChipWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  popoverChip: {
    borderRadius: 999,
    backgroundColor: CINEMA_SURFACE_ALT,
    borderWidth: 1,
    borderColor: CINEMA_BORDER,
    paddingHorizontal: 11,
    paddingVertical: 6,
  },
  popoverChipActive: {
    backgroundColor: ACCENT_GREEN,
    borderColor: ACCENT_GREEN,
  },
  popoverChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: CINEMA_INK,
  },
  popoverChipTextActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  popoverChipAccent: {
    backgroundColor: AMBER_SOFT,
    borderColor: 'rgba(232, 168, 73, 0.36)',
  },
  popoverChipAccentText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#F5CA82',
  },

  // Mobile Tab Bar
  mobileTabBar: {
    flexDirection: 'row',
    backgroundColor: CINEMA_SURFACE,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: CINEMA_BORDER,
    padding: 3,
    gap: 4,
  },
  mobileTabBtn: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
    borderRadius: 8,
  },
  mobileTabBtnActive: {
    backgroundColor: CINEMA_SURFACE_ALT,
  },
  mobileTabText: {
    fontSize: 13,
    fontWeight: '600',
    color: CINEMA_MUTED,
  },
  mobileTabTextActive: {
    color: CINEMA_INK,
    fontWeight: '700',
  },

  // Playlist / Episode Drawer
  playlistInner: {
    gap: 16,
  },
  playlistSection: {
    gap: 10,
  },
  playlistHeading: {
    fontSize: 13.5,
    fontWeight: '700',
    color: CINEMA_INK,
  },
  lineChipRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingRight: 4,
  },
  lineChip: {
    borderRadius: 9,
    borderWidth: 1,
    borderColor: CINEMA_BORDER,
    backgroundColor: CINEMA_SURFACE_ALT,
    paddingHorizontal: 11,
    paddingVertical: 6.5,
  },
  lineChipActive: {
    backgroundColor: ACCENT_GREEN_SOFT,
    borderColor: 'rgba(46, 164, 120, 0.45)',
  },
  lineChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: CINEMA_MUTED,
  },
  lineChipTextActive: {
    color: '#8BE5C1',
    fontWeight: '700',
  },
  epHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    flexWrap: 'wrap',
  },
  epHeaderBtns: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  miniDarkBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: 8,
    backgroundColor: CINEMA_SURFACE_ALT,
    borderWidth: 1,
    borderColor: CINEMA_BORDER,
    paddingHorizontal: 8,
    paddingVertical: 4.5,
  },
  miniDarkBtnText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: CINEMA_INK,
  },
  epSearchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    backgroundColor: CINEMA_SURFACE_ALT,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: CINEMA_BORDER,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  epSearchInput: {
    flex: 1,
    minWidth: 0,
    fontSize: 12.5,
    color: CINEMA_INK,
    padding: 0,
  },
  epSearchClear: {
    fontSize: 11.5,
    fontWeight: '600',
    color: CINEMA_MUTED,
  },
  bucketRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingRight: 4,
  },
  bucketPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: 999,
    backgroundColor: CINEMA_SURFACE_ALT,
    borderWidth: 1,
    borderColor: CINEMA_BORDER,
    paddingHorizontal: 10,
    paddingVertical: 4.5,
  },
  bucketPillActive: {
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    borderColor: 'rgba(255, 255, 255, 0.28)',
  },
  bucketPillText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: CINEMA_MUTED,
    fontVariant: ['tabular-nums'],
  },
  bucketPillTextActive: {
    color: CINEMA_INK,
    fontWeight: '700',
  },
  bucketDot: {
    width: 5,
    height: 5,
    borderRadius: 999,
    backgroundColor: ACCENT_GREEN,
  },
  bucketDotActive: {
    backgroundColor: AMBER_ACCENT,
  },
  epGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 7,
  },
  epPill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    minWidth: 72,
    maxWidth: '48%',
    flexGrow: 1,
    flexBasis: '22%',
    backgroundColor: CINEMA_SURFACE_ALT,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: CINEMA_BORDER,
    paddingHorizontal: 8,
    paddingVertical: 8,
  },
  epPillWide: {
    flexBasis: '30%',
  },
  epPillActive: {
    backgroundColor: ACCENT_GREEN,
    borderColor: ACCENT_GREEN,
  },
  epPillWatched: {
    borderColor: 'rgba(105, 201, 165, 0.25)',
    backgroundColor: 'rgba(46, 164, 120, 0.08)',
  },
  epPillPressed: {
    opacity: 0.78,
  },
  playingDot: {
    width: 5,
    height: 5,
    borderRadius: 999,
    backgroundColor: '#FFFFFF',
    flexShrink: 0,
  },
  epPillText: {
    fontSize: 12,
    fontWeight: '600',
    color: CINEMA_INK,
    flexShrink: 1,
  },
  epPillTextActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  epPillTextWatched: {
    color: CINEMA_MUTED,
  },
  emptyEpText: {
    fontSize: 12.5,
    color: CINEMA_SUBTLE,
    paddingVertical: 14,
    textAlign: 'center',
  },
  liveNoteBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: CINEMA_SURFACE_ALT,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: CINEMA_BORDER,
    padding: 12,
  },
  liveNoteText: {
    flex: 1,
    fontSize: 12.5,
    color: CINEMA_MUTED,
    lineHeight: 18,
  },

  // Synopsis & Cast Card
  infoCard: {
    backgroundColor: CINEMA_SURFACE,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: CINEMA_BORDER,
    padding: 14,
    gap: 8,
  },
  metaBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  metaPillAccent: {
    backgroundColor: ACCENT_GREEN_SOFT,
    borderRadius: 6,
    paddingHorizontal: 7,
    paddingVertical: 2.5,
  },
  metaPillAccentText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#8BE5C1',
  },
  metaPill: {
    backgroundColor: CINEMA_SURFACE_ALT,
    borderRadius: 6,
    paddingHorizontal: 7,
    paddingVertical: 2.5,
  },
  metaPillText: {
    fontSize: 11,
    fontWeight: '600',
    color: CINEMA_MUTED,
  },
  creditLine: {
    fontSize: 12.5,
    color: CINEMA_MUTED,
    lineHeight: 19,
  },
  creditLabel: {
    fontWeight: '700',
    color: CINEMA_INK,
  },
  synopsisBlock: {
    gap: 6,
    marginTop: 2,
  },
  synopsisText: {
    fontSize: 13,
    color: CINEMA_MUTED,
    lineHeight: 20,
  },
  synopsisEmpty: {
    fontSize: 12.5,
    color: CINEMA_SUBTLE,
  },
  expandBtn: {
    alignSelf: 'flex-start',
  },
  expandBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#7CE0B9',
  },
});
