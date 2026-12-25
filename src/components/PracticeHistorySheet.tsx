import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Keyboard,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { useAppStore, type FavoriteReplyItem } from '../state/useAppStore';
import {
  conversationContent,
  findConversations,
  type ConversationRecord,
} from '../domain/practiceHistory';
import { radius, resolveTouchHitSlop } from '../theme/tokens';
import {
  BookmarkIcon,
  ChatIcon,
  ChevronIcon,
  LockIcon,
  SearchIcon,
  SoundWaveIcon,
  SparkIcon,
} from './Icons';
import { ContentReport } from './ContentReport';
import { SheetModal, useReduceMotion } from './ScreenShell';
import {
  computeHistoryCategoryCounts,
  formatCompactRowPreview,
  formatHistoryClock,
  formatHistoryWhenFull,
  groupRecordsByDay,
  parseRecordSubtitleMeta,
  type HistoryCategoryId,
} from './practiceHistoryViewLogic';
import { useAppTheme } from './useAppTheme';

const CATEGORIES: readonly { id: HistoryCategoryId; label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'voice', label: '语音' },
  { id: 'text', label: '文字' },
  { id: 'favorites', label: '收藏' },
];
const PAGE = 18;
const HISTORY_MOTION_CSS_ID = 'qingyu-practice-history-motion-css';

const WEB_NOWRAP_STYLE: TextStyle | undefined =
  Platform.OS === 'web'
    ? ({ whiteSpace: 'nowrap', flexShrink: 0 } as unknown as TextStyle)
    : undefined;

const WEB_NO_OUTLINE_STYLE: ViewStyle | undefined =
  Platform.OS === 'web'
    ? ({ outlineStyle: 'none' } as unknown as ViewStyle)
    : undefined;

const WEB_TABULAR_STYLE: TextStyle = { fontVariant: ['tabular-nums'] };

function ensureHistoryWebMotionCss(): void {
  if (Platform.OS !== 'web' || typeof document === 'undefined') return;
  if (document.getElementById(HISTORY_MOTION_CSS_ID)) return;
  const styleEl = document.createElement('style');
  styleEl.id = HISTORY_MOTION_CSS_ID;
  styleEl.textContent = `
@keyframes historyGroupReveal {
  0% { opacity: 0; transform: translateY(8px) scale(0.992); }
  100% { opacity: 1; transform: translateY(0) scale(1); }
}
@keyframes historyRowReveal {
  0% { opacity: 0; transform: translateY(6px); }
  100% { opacity: 1; transform: translateY(0); }
}
@keyframes historyDetailEnter {
  0% { opacity: 0; transform: translateX(16px); }
  100% { opacity: 1; transform: translateX(0); }
}
@keyframes historyListReturn {
  0% { opacity: 0.35; transform: translateX(-10px); }
  100% { opacity: 1; transform: translateX(0); }
}
@keyframes historyClearPop {
  0% { opacity: 0; transform: scale(0.72); }
  72% { opacity: 1; transform: scale(1.06); }
  100% { opacity: 1; transform: scale(1); }
}
[data-history-group="1"] {
  animation: historyGroupReveal 0.26s cubic-bezier(0.22, 1.16, 0.36, 1) both;
}
[data-history-item="1"] {
  animation: historyRowReveal 0.24s cubic-bezier(0.22, 1.14, 0.36, 1) both;
}
[data-history-detail="1"] {
  animation: historyDetailEnter 0.25s cubic-bezier(0.22, 1.14, 0.36, 1) both;
}
[data-history-list-return="1"] {
  animation: historyListReturn 0.22s cubic-bezier(0.22, 1, 0.36, 1) both;
}
[data-history-clear="1"] {
  animation: historyClearPop 0.20s cubic-bezier(0.22, 1.24, 0.36, 1) both;
}
[data-history-row] {
  transition: background-color 0.18s ease, transform 0.18s cubic-bezier(0.22, 1.24, 0.36, 1);
  cursor: pointer;
}
[data-history-row="day"]:hover {
  background-color: rgba(25, 94, 71, 0.048);
}
[data-history-row="dark"]:hover {
  background-color: rgba(71, 209, 158, 0.075);
}
[data-history-row]:active {
  transform: scale(0.988);
}
[data-history-chev="1"] {
  transition: transform 0.20s cubic-bezier(0.22, 1.28, 0.36, 1);
}
[data-history-row]:hover [data-history-chev="1"] {
  transform: translateX(2.5px);
}
[data-history-search="day"] {
  transition: background-color 0.2s ease, box-shadow 0.22s ease, border-color 0.2s ease;
}
[data-history-search="day"]:focus-within {
  background-color: rgba(255, 255, 255, 0.92);
  border-color: rgba(25, 94, 71, 0.32);
  box-shadow: 0 0 0 3px rgba(25, 94, 71, 0.09);
}
[data-history-search="dark"] {
  transition: background-color 0.2s ease, box-shadow 0.22s ease, border-color 0.2s ease;
}
[data-history-search="dark"]:focus-within {
  background-color: rgba(255, 255, 255, 0.10);
  border-color: rgba(71, 209, 158, 0.40);
  box-shadow: 0 0 0 3px rgba(71, 209, 158, 0.14);
}
[data-history-pill="1"] {
  transition: transform 0.18s cubic-bezier(0.22, 1.28, 0.36, 1), opacity 0.18s ease, box-shadow 0.2s ease;
  cursor: pointer;
}
[data-history-pill="1"]:hover {
  transform: translateY(-1px);
}
[data-history-pill="1"]:active {
  transform: scale(0.96);
}
@media (prefers-reduced-motion: reduce) {
  [data-history-group="1"],
  [data-history-item="1"],
  [data-history-detail="1"],
  [data-history-list-return="1"],
  [data-history-clear="1"] {
    animation: none !important;
  }
  [data-history-row],
  [data-history-chev="1"],
  [data-history-search],
  [data-history-pill="1"] {
    transition: none !important;
  }
}
`;
  document.head.appendChild(styleEl);
}

function ConversationDetail({ row }: { row: ConversationRecord }) {
  const { palette, isDark } = useAppTheme();
  const reduceMotion = useReduceMotion();
  const voice = useAppStore((st) => st.viewingHistoryVoiceSession);
  const playing = useAppStore((st) => st.playingAudioKey);
  const full = useAppStore((st) => st.isPlayingFullSession);
  const current = useAppStore((st) => st.fullSessionPlayingIndex);
  const play = useAppStore((st) => st.togglePlayVoiceClip);
  const speak = useAppStore((st) => st.toggleSpeakCoachReply);
  const replay = useAppStore((st) => st.togglePlayFullSessionReplay);
  const read = row.kind === 'voice' && voice?.id === row.id ? voice : null;
  const lines = read
    ? read.transcript
        .map((entry, index) => ({
          role: entry.role,
          text: entry.text,
          audio: entry.audioUri,
          index,
        }))
        .filter((e) => e.role === 'assistant' || e.role === 'user')
    : row.messages.map((msg, index) => ({
        role: msg.role,
        text: conversationContent(msg),
        audio: undefined,
        index,
      }));
  const sounds = lines.filter((l) => l.audio).length;
  const removeAudio = useAppStore((st) => st.removeViewedCallAudio);
  const stop = useAppStore((st) => st.stopHistoryPlayback);
  const busyCall = useAppStore(
    (st) =>
      !!st.activeVoiceSessionId ||
      st.voiceSubmitting ||
      st.interruptedVoiceSession?.sessionId === row.id
  );
  const [confirm, setConfirm] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [notice, setNotice] = useState('');

  const isVoice = row.kind === 'voice';
  const pine = palette.pine;
  const pineBtnText = isDark ? '#071611' : '#FFFFFF';
  const warm = isDark ? '#FBBF24' : '#C26728';
  const warmSoft = isDark ? 'rgba(251, 191, 36, 0.15)' : 'rgba(194, 103, 40, 0.10)';
  const warmBorder = isDark ? 'rgba(251, 191, 36, 0.30)' : 'rgba(194, 103, 40, 0.24)';
  const dangerBg = isDark ? '#C24234' : '#AB392F';
  const dangerText = isDark ? '#FF9A85' : '#9A4236';

  const frostedPanelWeb: ViewStyle | null =
    Platform.OS === 'web'
      ? ({
          backdropFilter: 'blur(20px) saturate(155%)',
          WebkitBackdropFilter: 'blur(20px) saturate(155%)',
          boxShadow: isDark
            ? `0 8px 24px rgba(0, 0, 0, 0.32), inset 0 1px 0 ${palette.specularRim}`
            : '0 4px 16px rgba(24, 38, 32, 0.045), inset 0 1px 0 rgba(255, 255, 255, 0.96)',
        } as unknown as ViewStyle)
      : null;

  const detailAnimAttr =
    Platform.OS === 'web' && !reduceMotion
      ? ({ dataSet: { historyDetail: '1' } } as Record<string, unknown>)
      : {};
  const pillAttr =
    Platform.OS === 'web'
      ? ({ dataSet: { historyPill: '1' } } as Record<string, unknown>)
      : {};

  const clear = async () => {
    if (!read || removing || !confirm || busyCall) return;
    setRemoving(true);
    try {
      const done = await removeAudio(read);
      setNotice(
        done
          ? '原声已移除，文字和复盘已保留。'
          : '记录有变动，请返回列表重新打开。'
      );
    } catch {
      setNotice('移除未完成，请稍后再试。');
    } finally {
      setConfirm(false);
      setRemoving(false);
    }
  };

  const Icon = isVoice ? SoundWaveIcon : ChatIcon;

  return (
    <View testID="history-detail-view" {...detailAnimAttr} style={s.detailStack}>
      {/* Frosted Summary Header Card */}
      <View
        style={[
          s.detailSummaryCard,
          {
            backgroundColor: isDark
              ? 'rgba(255, 255, 255, 0.055)'
              : 'rgba(255, 255, 255, 0.80)',
            borderColor: isDark
              ? 'rgba(255, 255, 255, 0.095)'
              : 'rgba(25, 45, 36, 0.08)',
          },
          frostedPanelWeb,
        ]}
      >
        <View style={s.detailSummaryRow}>
          <View
            style={[
              s.circleIcon,
              {
                backgroundColor: isVoice ? palette.pineSoft : warmSoft,
              },
            ]}
          >
            <Icon size={16} color={isVoice ? pine : warm} />
          </View>
          <View style={s.flex}>
            <Text style={[s.detailTitle, { color: palette.ink }]} numberOfLines={2}>
              {row.title}
            </Text>
            <Text style={[s.meta, { color: palette.muted }]} numberOfLines={1}>
              {row.subtitle} · {formatHistoryWhenFull(row.updatedAt)}
            </Text>
          </View>
        </View>

        {read && sounds > 0 && !confirm ? (
          <View
            style={[
              s.playbackBar,
              {
                borderTopColor: isDark
                  ? 'rgba(255, 255, 255, 0.08)'
                  : 'rgba(25, 45, 36, 0.07)',
              },
            ]}
          >
            <Text style={[s.meta, s.flex, { color: palette.muted }]}>
              {sounds === lines.length
                ? `共 ${sounds} 条原声`
                : `${sounds} 句有原声，其余回复用本机音色朗读`}
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => void replay(read.transcript)}
              {...pillAttr}
              style={({ pressed }) => [
                s.solidPill,
                { backgroundColor: pine },
                WEB_NO_OUTLINE_STYLE,
                pressed && s.pressed,
              ]}
            >
              <SoundWaveIcon size={14} color={pineBtnText} />
              <Text style={[s.solidPillText, { color: pineBtnText }, WEB_NOWRAP_STYLE]}>
                {full ? '停止回放' : '连续回听'}
              </Text>
            </Pressable>
          </View>
        ) : null}
      </View>

      {read && sounds > 0 && !busyCall && read.status !== 'active' ? (
        confirm ? (
          <View
            style={[
              s.warningBox,
              {
                backgroundColor: isDark ? 'rgba(255, 118, 92, 0.14)' : '#FFF1E7',
                borderColor: isDark
                  ? 'rgba(255, 138, 112, 0.34)'
                  : 'rgba(171, 57, 47, 0.22)',
              },
            ]}
          >
            <Text style={[s.strong, { color: dangerText }]}>
              移除这次通话的 {sounds} 条原声？
            </Text>
            <Text style={[s.body, { color: palette.ink }]}>
              移除后不能恢复。会保留对话文字、复盘和练习进度，不影响已导出的备份或外部文件。
            </Text>
            <View style={s.row}>
              <Pressable
                accessibilityRole="button"
                disabled={removing}
                onPress={() => setConfirm(false)}
                style={[
                  s.actionBtn,
                  s.flex,
                  {
                    backgroundColor: palette.surfaceSubtle,
                    borderColor: palette.hairline,
                  },
                ]}
              >
                <Text style={[s.strong, { color: palette.ink }]}>取消</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                disabled={removing}
                onPress={() => void clear()}
                style={[
                  s.actionBtn,
                  s.flex,
                  { backgroundColor: dangerBg, borderColor: 'transparent' },
                ]}
              >
                <Text style={s.whiteText}>
                  {removing ? '移除中…' : '确认移除原声'}
                </Text>
              </Pressable>
            </View>
          </View>
        ) : (
          <Pressable
            accessibilityRole="button"
            style={s.cleanLink}
            hitSlop={resolveTouchHitSlop(40)}
            onPress={() => {
              stop();
              setNotice('');
              setConfirm(true);
            }}
          >
            <Text style={[s.removeLabel, { color: dangerText }]}>
              移除本次通话原声
            </Text>
          </Pressable>
        )
      ) : null}

      {notice ? (
        <Text accessibilityLiveRegion="polite" style={[s.hintLeft, { color: palette.muted }]}>
          {notice}
        </Text>
      ) : null}

      {read && !notice && sounds === 0 ? (
        <Text style={[s.hintLeft, { color: palette.muted }]}>
          这次只保存了文字，可以用本机音色朗读回复。
        </Text>
      ) : null}

      {/* Conversation Bubbles */}
      <View style={s.bubbleList}>
        {lines.map((line) => {
          const mine = line.role === 'user';
          const key = `hist-readonly-${row.id}-${line.index}`;
          const active = playing === key;
          const currentLine = full && current === line.index;
          const label = active ? '停止' : line.audio ? '听原声' : '本机朗读';
          return (
            <View
              key={key}
              style={[
                s.bubble,
                mine
                  ? [
                      s.mine,
                      {
                        backgroundColor: palette.pineSoft,
                        borderColor: palette.pineBorder,
                      },
                    ]
                  : [
                      s.theirs,
                      {
                        backgroundColor: isDark
                          ? 'rgba(255, 255, 255, 0.055)'
                          : 'rgba(255, 255, 255, 0.80)',
                        borderColor: isDark
                          ? 'rgba(255, 255, 255, 0.095)'
                          : 'rgba(25, 45, 36, 0.08)',
                      },
                    ],
                (active || currentLine) && {
                  borderColor: pine,
                  borderWidth: 1.5,
                },
              ]}
            >
              <View style={s.row}>
                <Text
                  style={[
                    s.bubbleSpeaker,
                    s.flex,
                    { color: mine ? pine : palette.muted },
                  ]}
                >
                  {mine
                    ? '我'
                    : row.kind === 'text' && row.subtitle === '旧版本机记录'
                      ? '本机回复'
                      : '晴语'}
                </Text>
                {!!read && !confirm && (!!line.audio || (!mine && !!line.text.trim())) ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`${label}，第 ${line.index + 1} 句`}
                    hitSlop={resolveTouchHitSlop(30)}
                    style={s.inlineAudioBtn}
                    onPress={() => {
                      if (line.audio) void play(key, line.audio);
                      else speak(key, line.text);
                    }}
                  >
                    <SoundWaveIcon size={13} color={pine} />
                    <Text style={[s.small, { color: pine }]}>{label}</Text>
                  </Pressable>
                ) : null}
              </View>
              <Text selectable style={[s.body, { color: palette.ink }]}>
                {line.text}
              </Text>
            </View>
          );
        })}
      </View>

      {row.review ? (
        <View
          style={[
            s.reviewCard,
            {
              backgroundColor: warmSoft,
              borderColor: warmBorder,
            },
          ]}
        >
          <View style={s.reviewHead}>
            <SparkIcon size={13} color={warm} />
            <Text style={[s.strong, { color: warm }]}>练习复盘</Text>
          </View>
          {row.review.highlights.map((h, i) => (
            <Text key={i} selectable style={[s.body, { color: palette.ink }]}>
              {h}
            </Text>
          ))}
          {row.review.rewrites.map((item, i) => (
            <View key={i} style={[s.rewriteBlock, { borderColor: warmBorder }]}>
              <Text selectable style={[s.meta, { color: palette.muted }]}>
                原句　{item.original}
              </Text>
              <Text selectable style={[s.body, { color: palette.ink }]}>
                试试　{item.improved}
              </Text>
              <Text selectable style={[s.meta, { color: palette.muted }]}>
                {item.reason}
              </Text>
            </View>
          ))}
        </View>
      ) : null}

      {!busyCall && row.subtitle !== '旧版本机记录' ? (
        <ContentReport area={row.kind} tint={palette.muted} />
      ) : null}
    </View>
  );
}

interface Props {
  onClose: () => void;
  onReuse: (fav: FavoriteReplyItem) => void;
}

export function PracticeHistorySheet({ onClose, onReuse }: Props) {
  const { palette, isDark } = useAppTheme();
  const reduceMotion = useReduceMotion();
  const [kind, setKind] = useState<HistoryCategoryId>('all');
  const [query, setQuery] = useState('');
  const [data, setData] = useState<ConversationRecord[]>();
  const [error, setError] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  const [detail, setDetail] = useState<ConversationRecord>();
  const [returnedFromDetail, setReturnedFromDetail] = useState(false);
  const [opening, setOpening] = useState('');
  const [retry, setRetry] = useState(0);
  const [segWidth, setSegWidth] = useState(0);
  const tick = useRef(0);
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const nativeThumbX = useRef(new Animated.Value(0)).current;

  const open = useAppStore((st) => st.openHistoryVoiceSession);
  const setVisible = useAppStore((st) => st.setVoiceHistoryVisible);
  const onCall = useAppStore((st) => !!st.activeVoiceSessionId);
  const close = useAppStore((st) => st.closeHistoryVoiceSession);
  const load = useAppStore((st) => st.readPracticeHistory);
  const favorites = useAppStore((st) => st.favoriteReplies);
  const remove = useAppStore((st) => st.removeFavoriteReply);
  const show = useAppStore((st) => st.showToast);

  useEffect(() => {
    ensureHistoryWebMotionCss();
  }, []);

  useEffect(() => {
    setVisible(true);
    return () => setVisible(false);
  }, [setVisible]);

  useEffect(() => {
    const id = ++tick.current;
    setError(false);
    void load()
      .then((records) => {
        if (id === tick.current) setData(records);
      })
      .catch(() => {
        if (id === tick.current) setError(true);
      });
    return () => {
      tick.current++;
      close();
    };
  }, [load, close, retry]);

  const activeTabIndex = useMemo(
    () => Math.max(0, CATEGORIES.findIndex((c) => c.id === kind)),
    [kind]
  );

  // Smooth sliding segmented thumb on Native (Web uses GPU CSS transform transition)
  useEffect(() => {
    if (Platform.OS === 'web' || segWidth <= 0) return;
    const inner = Math.max(0, segWidth - 6);
    const slot = inner / CATEGORIES.length;
    const targetX = activeTabIndex * slot;
    if (reduceMotion) {
      nativeThumbX.setValue(targetX);
      return;
    }
    Animated.spring(nativeThumbX, {
      toValue: targetX,
      tension: 290,
      friction: 26,
      useNativeDriver: true,
    }).start();
  }, [activeTabIndex, segWidth, reduceMotion, nativeThumbX]);

  const reset = useCallback(() => {
    tick.current++;
    Keyboard.dismiss();
    close();
    setDetail(undefined);
    setReturnedFromDetail(true);
    setOpening('');
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  }, [close]);

  const select = async (row: ConversationRecord) => {
    if (opening) return;
    Keyboard.dismiss();
    if (row.kind === 'text') {
      setReturnedFromDetail(false);
      setDetail(row);
      scrollRef.current?.scrollTo({ y: 0, animated: false });
      return;
    }
    const id = ++tick.current;
    setOpening(row.id);
    try {
      const target = await open(row.id);
      if (target && tick.current === id) {
        setReturnedFromDetail(false);
        setDetail(row);
        scrollRef.current?.scrollTo({ y: 0, animated: false });
      }
    } catch {
      if (id === tick.current) show('记录暂时无法打开，请重试。', 'warning');
    } finally {
      if (id === tick.current) setOpening('');
    }
  };

  const rows = useMemo(
    () => (kind === 'favorites' ? [] : findConversations(data ?? [], kind, query)),
    [data, kind, query]
  );
  const saved = useMemo(
    () =>
      favorites.filter((f) =>
        `${f.topicLabel} ${f.text}`.toLowerCase().includes(query.trim().toLowerCase())
      ),
    [favorites, query]
  );
  const categoryCounts = useMemo(
    () => computeHistoryCategoryCounts(data ?? [], favorites.length),
    [data, favorites.length]
  );
  const dayGroups = useMemo(
    () => groupRecordsByDay(rows.slice(0, limit), (row) => row.updatedAt),
    [rows, limit]
  );
  const savedGroups = useMemo(
    () => groupRecordsByDay(saved.slice(0, limit), (fav) => fav.savedAt),
    [saved, limit]
  );

  const count = kind === 'favorites' ? saved.length : rows.length;
  const busy = kind !== 'favorites' && !data;
  const back = detail ? reset : onClose;

  const pine = palette.pine;
  const pineBtnText = isDark ? '#071611' : '#FFFFFF';
  const warm = isDark ? '#FBBF24' : '#C26728';
  const warmSoft = isDark ? 'rgba(251, 191, 36, 0.16)' : 'rgba(194, 103, 40, 0.11)';
  const softSlotBg = isDark ? 'rgba(255, 255, 255, 0.065)' : 'rgba(25, 45, 36, 0.055)';
  const panelBg = isDark ? 'rgba(255, 255, 255, 0.055)' : 'rgba(255, 255, 255, 0.80)';
  const panelBorder = isDark ? 'rgba(255, 255, 255, 0.095)' : 'rgba(25, 45, 36, 0.08)';
  const dividerColor = isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(25, 45, 36, 0.075)';

  const frostedPanelWeb: ViewStyle | null =
    Platform.OS === 'web'
      ? ({
          backdropFilter: 'blur(20px) saturate(155%)',
          WebkitBackdropFilter: 'blur(20px) saturate(155%)',
          boxShadow: isDark
            ? `0 8px 24px rgba(0, 0, 0, 0.30), inset 0 1px 0 ${palette.specularRim}`
            : '0 4px 16px rgba(24, 38, 32, 0.045), inset 0 1px 0 rgba(255, 255, 255, 0.96)',
        } as unknown as ViewStyle)
      : null;

  const segThumbWebStyle: ViewStyle | null =
    Platform.OS === 'web'
      ? ({
          width: '25%',
          transform: `translateX(${activeTabIndex * 100}%)`,
          transition: reduceMotion
            ? 'none'
            : 'transform 280ms cubic-bezier(0.22, 1.18, 0.36, 1), background-color 200ms ease',
          boxShadow: isDark
            ? '0 2px 10px rgba(71, 209, 158, 0.16), inset 0 1px 0 rgba(71, 209, 158, 0.28)'
            : '0 2px 8px rgba(24, 38, 32, 0.09), 0 0.5px 1px rgba(24, 38, 32, 0.05)',
        } as unknown as ViewStyle)
      : null;

  const nativeSlotWidth = segWidth > 6 ? (segWidth - 6) / CATEGORIES.length : 0;

  const webSearchAttr =
    Platform.OS === 'web'
      ? ({ dataSet: { historySearch: isDark ? 'dark' : 'day' } } as Record<string, unknown>)
      : {};
  const webGroupAttr =
    Platform.OS === 'web' && !reduceMotion
      ? ({ dataSet: { historyGroup: '1' } } as Record<string, unknown>)
      : {};
  const webRowAttr =
    Platform.OS === 'web'
      ? ({
          dataSet: {
            historyRow: isDark ? 'dark' : 'day',
            ...(reduceMotion ? {} : { historyItem: '1' }),
          },
        } as Record<string, unknown>)
      : {};
  const webChevAttr =
    Platform.OS === 'web'
      ? ({ dataSet: { historyChev: '1' } } as Record<string, unknown>)
      : {};
  const webPillAttr =
    Platform.OS === 'web'
      ? ({ dataSet: { historyPill: '1' } } as Record<string, unknown>)
      : {};
  const webClearAttr =
    Platform.OS === 'web' && !reduceMotion
      ? ({ dataSet: { historyClear: '1' } } as Record<string, unknown>)
      : {};
  const webListReturnAttr =
    Platform.OS === 'web' && !reduceMotion && returnedFromDetail
      ? ({ dataSet: { historyListReturn: '1' } } as Record<string, unknown>)
      : {};

  const listToolbar = !detail ? (
    <View testID="history-scheme-c-toolbar" style={s.toolbarWrap}>
      {/* Compact Apple-style Embedded Frosted Search */}
      <View
        {...webSearchAttr}
        style={[
          s.searchSlot,
          {
            backgroundColor: softSlotBg,
            borderColor: 'transparent',
          },
        ]}
      >
        <SearchIcon size={16} color={palette.subtle} />
        <TextInput
          testID="history-search-input"
          value={query}
          accessibilityLabel="搜索对话记录"
          maxLength={100}
          onChangeText={(v) => {
            setQuery(v);
            setLimit(PAGE);
          }}
          placeholder={
            kind === 'favorites' ? '搜索收藏好句' : '搜索书名、对话或复盘'
          }
          placeholderTextColor={palette.subtle}
          style={[s.searchInput, { color: palette.ink }, WEB_NO_OUTLINE_STYLE]}
          returnKeyType="search"
        />
        {query.length > 0 ? (
          <Pressable
            testID="history-search-clear"
            accessibilityRole="button"
            accessibilityLabel="清空搜索"
            onPress={() => setQuery('')}
            hitSlop={resolveTouchHitSlop(28)}
            {...webClearAttr}
            style={[
              s.clearPill,
              { backgroundColor: isDark ? 'rgba(255,255,255,0.12)' : 'rgba(25,45,36,0.09)' },
            ]}
          >
            <Text style={[s.clearPillText, { color: palette.ink }]}>清空</Text>
          </Pressable>
        ) : (
          <View style={s.privacyHintInline}>
            <LockIcon size={11} color={palette.subtle} strokeWidth={2.1} />
            <Text style={[s.privacyHintText, { color: palette.subtle }, WEB_NOWRAP_STYLE, WEB_TABULAR_STYLE]}>
              仅本机 · {count}条
            </Text>
          </View>
        )}
      </View>

      {/* Single-Layer Gliding Frosted Segmented Control (No Double Border!) */}
      <View
        testID="history-segmented-bar"
        accessibilityRole="tablist"
        onLayout={(e) => setSegWidth(e.nativeEvent.layout.width)}
        style={[s.segmentedTrack, { backgroundColor: softSlotBg }]}
      >
        <View style={s.segmentedInner}>
          {Platform.OS === 'web' ? (
            <View
              testID="history-segmented-thumb"
              pointerEvents="none"
              style={[
                s.segmentedThumb,
                {
                  backgroundColor: isDark
                    ? 'rgba(71, 209, 158, 0.20)'
                    : '#FFFFFF',
                  borderColor: isDark
                    ? 'rgba(71, 209, 158, 0.34)'
                    : 'rgba(25, 45, 36, 0.05)',
                },
                segThumbWebStyle,
              ]}
            />
          ) : nativeSlotWidth > 0 ? (
            <Animated.View
              testID="history-segmented-thumb"
              pointerEvents="none"
              style={[
                s.segmentedThumb,
                {
                  width: nativeSlotWidth,
                  backgroundColor: isDark
                    ? 'rgba(71, 209, 158, 0.20)'
                    : '#FFFFFF',
                  borderColor: isDark
                    ? 'rgba(71, 209, 158, 0.34)'
                    : 'rgba(25, 45, 36, 0.05)',
                  transform: [{ translateX: nativeThumbX }],
                },
              ]}
            />
          ) : null}

          {CATEGORIES.map((cat) => {
            const active = cat.id === kind;
            const catCount = categoryCounts[cat.id];
            return (
              <Pressable
                key={cat.id}
                testID={`history-tab-${cat.id}`}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                accessibilityLabel={`${cat.label}，共 ${catCount} 条`}
                onPress={() => {
                  if (cat.id === kind) return;
                  setKind(cat.id);
                  setLimit(PAGE);
                  scrollRef.current?.scrollTo({ y: 0, animated: false });
                }}
                style={[s.segmentedTab, WEB_NO_OUTLINE_STYLE]}
              >
                <Text
                  style={[
                    s.segmentedTabLabel,
                    {
                      color: active
                        ? isDark
                          ? pine
                          : palette.ink
                        : palette.muted,
                      fontWeight: active ? '700' : '600',
                    },
                    WEB_NOWRAP_STYLE,
                  ]}
                >
                  {cat.label}
                </Text>
                {catCount > 0 ? (
                  <Text
                    style={[
                      s.segmentedTabCount,
                      {
                        color: active
                          ? isDark
                            ? pine
                            : palette.pine
                          : palette.subtle,
                      },
                      WEB_TABULAR_STYLE,
                    ]}
                  >
                    {catCount}
                  </Text>
                ) : null}
              </Pressable>
            );
          })}
        </View>
      </View>
    </View>
  ) : undefined;

  return (
    <SheetModal
      testID="practice-history-sheet"
      visible
      title={detail ? '对话回顾' : '对话记录与收藏'}
      onClose={back}
      maxHeightRatio={0.91}
      keepHeightOnFilter
      scrollRef={scrollRef}
      toolbar={listToolbar}
      subtitle={
        onCall
          ? '通话仍连接，麦克风已关。返回后点「取消静音」继续。'
          : undefined
      }
      footer={
        detail ? (
          <Pressable
            testID="history-detail-back-btn"
            accessibilityRole="button"
            onPress={reset}
            {...webPillAttr}
            style={({ pressed }) => [
              s.footerBackBtn,
              {
                backgroundColor: palette.pineSoft,
                borderColor: palette.pineBorder,
              },
              WEB_NO_OUTLINE_STYLE,
              pressed && s.pressed,
            ]}
          >
            <Text style={[s.strong, { color: pine }]}>返回对话记录</Text>
          </Pressable>
        ) : undefined
      }
    >
      {detail ? (
        <ConversationDetail row={detail} />
      ) : (
        <View
          key={`list-${kind}`}
          testID="history-scheme-c-list"
          {...webListReturnAttr}
          style={s.listRoot}
        >
          {busy ? (
            error ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => setRetry((t) => t + 1)}
                style={[
                  s.footerBackBtn,
                  {
                    backgroundColor: palette.pineSoft,
                    borderColor: palette.pineBorder,
                  },
                ]}
              >
                <Text style={[s.strong, { color: pine }]}>
                  记录加载失败，点此重试
                </Text>
              </Pressable>
            ) : (
              <View style={s.loadingWrap}>
                <ActivityIndicator color={pine} />
              </View>
            )
          ) : !count ? (
            <View testID="history-empty-state" style={s.empty}>
              <View
                style={[
                  s.emptyIconCircle,
                  {
                    backgroundColor:
                      kind === 'favorites' ? warmSoft : palette.pineSoft,
                  },
                ]}
              >
                {kind === 'favorites' ? (
                  <BookmarkIcon size={22} color={warm} />
                ) : (
                  <ChatIcon size={22} color={pine} />
                )}
              </View>
              <Text style={[s.emptyTitle, { color: palette.ink }]}>
                {query
                  ? '没有匹配的内容'
                  : kind === 'favorites'
                    ? '还没收藏好句'
                    : kind === 'text'
                      ? '还没有文字练习'
                      : kind === 'voice'
                        ? '还没有语音记录'
                        : '还没有对话记录'}
              </Text>
              <Text style={[s.hint, { color: palette.muted }]}>
                {query
                  ? '换个关键词，或点搜索框右侧清空再试。'
                  : kind === 'favorites'
                    ? '在对话或复盘中点收藏，喜欢的表达会留在这里。'
                    : '有过对话后，就能在这里回顾自己的表达。'}
              </Text>
            </View>
          ) : kind === 'favorites' ? (
            <>
              <Text
                accessibilityLiveRegion="polite"
                style={s.srOnly}
              >
                共 {count} 条收藏，仅在本机查看
              </Text>
              {savedGroups.map((group, groupIdx) => (
                <View
                  key={group.dayKey}
                  {...webGroupAttr}
                  style={[
                    s.daySection,
                    Platform.OS === 'web'
                      ? ({
                          animationDelay: `${Math.min(groupIdx, 4) * 45}ms`,
                        } as unknown as ViewStyle)
                      : null,
                  ]}
                >
                  <View style={s.dayHeaderRow}>
                    <Text style={[s.dayHeaderText, { color: palette.subtle }]}>
                      {group.dayLabel}
                    </Text>
                    <Text style={[s.dayHeaderCount, { color: palette.subtle }, WEB_TABULAR_STYLE]}>
                      {group.items.length} 条
                    </Text>
                  </View>

                  <View
                    style={[
                      s.frostedGroupBox,
                      { backgroundColor: panelBg, borderColor: panelBorder },
                      frostedPanelWeb,
                    ]}
                  >
                    {group.items.map((fav, itemIdx) => (
                      <View
                        key={fav.id}
                        testID={`history-favorite-${fav.id}`}
                        style={[
                          s.favoriteItem,
                          itemIdx > 0 && {
                            borderTopWidth: StyleSheet.hairlineWidth,
                            borderTopColor: dividerColor,
                          },
                        ]}
                      >
                        <View style={s.favoriteHeadRow}>
                          <View style={s.favoriteTopicBadge}>
                            <BookmarkIcon size={12} color={warm} />
                            <Text
                              style={[s.favoriteTopicText, { color: warm }]}
                              numberOfLines={1}
                            >
                              {fav.topicLabel}
                            </Text>
                          </View>
                          <Text
                            style={[
                              s.rowClock,
                              { color: palette.subtle },
                              WEB_TABULAR_STYLE,
                            ]}
                          >
                            {formatHistoryClock(fav.savedAt) ||
                              formatHistoryWhenFull(fav.savedAt)}
                          </Text>
                        </View>

                        <View
                          style={[
                            s.favoriteQuoteBox,
                            { borderLeftColor: warm },
                          ]}
                        >
                          <Text selectable style={[s.favoriteQuoteText, { color: palette.ink }]}>
                            {fav.text}
                          </Text>
                        </View>

                        <View style={s.favoriteActionsRow}>
                          <Pressable
                            testID={`history-favorite-reuse-${fav.id}`}
                            accessibilityRole="button"
                            onPress={() => onReuse(fav)}
                            {...webPillAttr}
                            style={({ pressed }) => [
                              s.reuseBtn,
                              { backgroundColor: pine },
                              WEB_NO_OUTLINE_STYLE,
                              pressed && s.pressed,
                            ]}
                          >
                            <Text style={[s.reuseBtnText, { color: pineBtnText }, WEB_NOWRAP_STYLE]}>
                              用这句再练
                            </Text>
                          </Pressable>
                          <Pressable
                            accessibilityRole="button"
                            onPress={() => void remove(fav.id)}
                            hitSlop={resolveTouchHitSlop(28)}
                            style={WEB_NO_OUTLINE_STYLE}
                          >
                            <Text style={[s.meta, { color: palette.subtle }]}>
                              取消收藏
                            </Text>
                          </Pressable>
                        </View>
                      </View>
                    ))}
                  </View>
                </View>
              ))}
            </>
          ) : (
            <>
              <Text accessibilityLiveRegion="polite" style={s.srOnly}>
                共 {count} 条对话记录，仅在本机查看
              </Text>
              {dayGroups.map((group, groupIdx) => (
                <View
                  key={group.dayKey}
                  testID={`history-day-group-${group.dayKey}`}
                  {...webGroupAttr}
                  style={[
                    s.daySection,
                    Platform.OS === 'web'
                      ? ({
                          animationDelay: `${Math.min(groupIdx, 4) * 45}ms`,
                        } as unknown as ViewStyle)
                      : null,
                  ]}
                >
                  <View style={s.dayHeaderRow}>
                    <Text style={[s.dayHeaderText, { color: palette.subtle }]}>
                      {group.dayLabel}
                    </Text>
                    <Text
                      style={[
                        s.dayHeaderCount,
                        { color: palette.subtle },
                        WEB_TABULAR_STYLE,
                      ]}
                    >
                      {group.items.length} 条
                    </Text>
                  </View>

                  <View
                    style={[
                      s.frostedGroupBox,
                      { backgroundColor: panelBg, borderColor: panelBorder },
                      frostedPanelWeb,
                    ]}
                  >
                    {group.items.map((row, itemIdx) => {
                      const isVoice = row.kind === 'voice';
                      const Icon = isVoice ? SoundWaveIcon : ChatIcon;
                      const meta = parseRecordSubtitleMeta(row);
                      const previewLine = formatCompactRowPreview(row);
                      const clock = formatHistoryClock(row.updatedAt);
                      const isOpeningThis = opening === row.id;

                      return (
                        <View key={`${row.kind}-${row.id}`}>
                          {itemIdx > 0 ? (
                            <View
                              style={[
                                s.insetDivider,
                                { backgroundColor: dividerColor },
                              ]}
                            />
                          ) : null}
                          <Pressable
                            testID={`history-row-${row.id}`}
                            accessibilityRole="button"
                            accessibilityLabel={`回看${row.subtitle}，${row.title}，${formatHistoryWhenFull(row.updatedAt)}`}
                            disabled={!!opening}
                            onPress={() => void select(row)}
                            {...webRowAttr}
                            style={({ pressed }) => [
                              s.compactRow,
                              Platform.OS === 'web'
                                ? ({
                                    animationDelay: `${Math.min(itemIdx, 7) * 32}ms`,
                                  } as unknown as ViewStyle)
                                : null,
                              WEB_NO_OUTLINE_STYLE,
                              pressed && {
                                backgroundColor: isDark
                                  ? 'rgba(71, 209, 158, 0.08)'
                                  : 'rgba(25, 94, 71, 0.055)',
                              },
                            ]}
                          >
                            <View
                              style={[
                                s.circleIcon,
                                {
                                  backgroundColor: isVoice
                                    ? palette.pineSoft
                                    : warmSoft,
                                },
                              ]}
                            >
                              <Icon size={15} color={isVoice ? pine : warm} />
                            </View>

                            <View style={s.rowBody}>
                              <View style={s.rowTitleLine}>
                                <Text
                                  numberOfLines={1}
                                  style={[s.rowTitle, { color: palette.ink }]}
                                >
                                  {row.title}
                                </Text>
                                {meta.duration ? (
                                  <Text
                                    style={[
                                      s.rowDuration,
                                      { color: palette.subtle },
                                      WEB_NOWRAP_STYLE,
                                      WEB_TABULAR_STYLE,
                                    ]}
                                  >
                                    {meta.duration}
                                  </Text>
                                ) : null}
                                {row.review ? (
                                  <View
                                    style={[
                                      s.reviewPill,
                                      { backgroundColor: warmSoft },
                                    ]}
                                  >
                                    <Text
                                      style={[
                                        s.reviewPillText,
                                        { color: warm },
                                        WEB_NOWRAP_STYLE,
                                      ]}
                                    >
                                      复盘
                                    </Text>
                                  </View>
                                ) : null}
                              </View>

                              <Text
                                numberOfLines={1}
                                style={[s.rowPreview, { color: palette.muted }]}
                              >
                                {previewLine}
                              </Text>
                            </View>

                            <View style={s.rowTrailing}>
                              <Text
                                style={[
                                  s.rowClock,
                                  { color: palette.subtle },
                                  WEB_NOWRAP_STYLE,
                                  WEB_TABULAR_STYLE,
                                ]}
                              >
                                {clock}
                              </Text>
                              <View style={s.rowCountLine}>
                                <Text
                                  style={[
                                    s.rowCountText,
                                    { color: palette.subtle },
                                    WEB_NOWRAP_STYLE,
                                    WEB_TABULAR_STYLE,
                                  ]}
                                >
                                  {row.count}句
                                </Text>
                                {isOpeningThis ? (
                                  <ActivityIndicator size="small" color={pine} />
                                ) : (
                                  <View {...webChevAttr}>
                                    <ChevronIcon size={12} color={palette.subtle} />
                                  </View>
                                )}
                              </View>
                            </View>
                          </Pressable>
                        </View>
                      );
                    })}
                  </View>
                </View>
              ))}

              {count > limit ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setLimit((n) => n + PAGE)}
                  {...webPillAttr}
                  style={({ pressed }) => [
                    s.footerBackBtn,
                    {
                      backgroundColor: palette.pineSoft,
                      borderColor: palette.pineBorder,
                    },
                    WEB_NO_OUTLINE_STYLE,
                    pressed && s.pressed,
                  ]}
                >
                  <Text style={[s.strong, { color: pine }]}>
                    查看更多记录（剩余 {count - limit} 条）
                  </Text>
                </Pressable>
              ) : null}
            </>
          )}
        </View>
      )}
    </SheetModal>
  );
}

const s = StyleSheet.create({
  toolbarWrap: {
    gap: 9,
    paddingBottom: 4,
  },
  searchSlot: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 40,
    paddingHorizontal: 12,
    borderRadius: 13,
    borderWidth: 1,
  },
  searchInput: {
    flex: 1,
    minWidth: 0,
    fontSize: 13.5,
    paddingVertical: 0,
    height: 38,
  },
  clearPill: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: radius.pill,
  },
  clearPillText: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  privacyHintInline: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    flexShrink: 0,
  },
  privacyHintText: {
    fontSize: 11.5,
    fontWeight: '500',
  },
  segmentedTrack: {
    borderRadius: 12,
    padding: 3,
  },
  segmentedInner: {
    position: 'relative',
    flexDirection: 'row',
    alignItems: 'center',
    height: 32,
  },
  segmentedThumb: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    borderRadius: 9,
    borderWidth: 0.75,
  },
  segmentedTab: {
    flex: 1,
    height: 32,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    zIndex: 1,
  },
  segmentedTabLabel: {
    fontSize: 12.5,
    lineHeight: 16,
  },
  segmentedTabCount: {
    fontSize: 11,
    fontWeight: '600',
    lineHeight: 14,
  },
  listRoot: {
    gap: 14,
    paddingTop: 4,
    paddingBottom: 10,
  },
  srOnly: {
    position: 'absolute',
    width: 1,
    height: 1,
    opacity: 0,
    overflow: 'hidden',
  },
  loadingWrap: {
    paddingVertical: 36,
    alignItems: 'center',
  },
  daySection: {
    gap: 7,
  },
  dayHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 4,
  },
  dayHeaderText: {
    fontSize: 12,
    fontWeight: '600',
    letterSpacing: 0.2,
  },
  dayHeaderCount: {
    fontSize: 11.5,
    fontWeight: '500',
  },
  frostedGroupBox: {
    borderRadius: 18,
    borderWidth: 1,
    overflow: 'hidden',
  },
  insetDivider: {
    height: StyleSheet.hairlineWidth,
    marginLeft: 56,
  },
  compactRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    paddingHorizontal: 13,
    paddingVertical: 11,
    minHeight: 62,
  },
  circleIcon: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  rowBody: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  rowTitleLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minWidth: 0,
  },
  rowTitle: {
    fontSize: 14,
    lineHeight: 19,
    fontWeight: '700',
    flexShrink: 1,
  },
  rowDuration: {
    fontSize: 11.5,
    lineHeight: 16,
    fontWeight: '500',
  },
  reviewPill: {
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 6,
    flexShrink: 0,
  },
  reviewPillText: {
    fontSize: 10.5,
    lineHeight: 13,
    fontWeight: '700',
  },
  rowPreview: {
    fontSize: 12.5,
    lineHeight: 18,
  },
  rowTrailing: {
    alignItems: 'flex-end',
    justifyContent: 'center',
    gap: 3,
    flexShrink: 0,
  },
  rowClock: {
    fontSize: 11.5,
    lineHeight: 15,
    fontWeight: '500',
  },
  rowCountLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  rowCountText: {
    fontSize: 11.5,
    lineHeight: 15,
  },
  favoriteItem: {
    paddingHorizontal: 14,
    paddingVertical: 13,
    gap: 9,
  },
  favoriteHeadRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  favoriteTopicBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    flex: 1,
    minWidth: 0,
  },
  favoriteTopicText: {
    fontSize: 12.5,
    fontWeight: '700',
    flexShrink: 1,
  },
  favoriteQuoteBox: {
    borderLeftWidth: 2,
    paddingLeft: 10,
  },
  favoriteQuoteText: {
    fontSize: 14,
    lineHeight: 22,
  },
  favoriteActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingTop: 2,
  },
  reuseBtn: {
    height: 32,
    paddingHorizontal: 14,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  reuseBtnText: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  empty: {
    paddingVertical: 40,
    paddingHorizontal: 16,
    gap: 10,
    alignItems: 'center',
  },
  emptyIconCircle: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 2,
  },
  emptyTitle: {
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '700',
  },
  hint: {
    fontSize: 13,
    lineHeight: 20,
    textAlign: 'center',
  },
  hintLeft: {
    fontSize: 12.5,
    lineHeight: 19,
  },
  detailStack: {
    gap: 12,
    paddingTop: 2,
    paddingBottom: 10,
  },
  detailSummaryCard: {
    borderRadius: 18,
    borderWidth: 1,
    padding: 13,
    gap: 11,
  },
  detailSummaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
  },
  detailTitle: {
    fontSize: 15.5,
    lineHeight: 21,
    fontWeight: '700',
  },
  playbackBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  solidPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    minHeight: 36,
    paddingHorizontal: 13,
    borderRadius: radius.pill,
  },
  solidPillText: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  bubbleList: {
    gap: 10,
  },
  bubble: {
    width: '92%',
    gap: 5,
    paddingHorizontal: 13,
    paddingVertical: 11,
    borderRadius: 17,
    borderWidth: 1,
  },
  mine: {
    alignSelf: 'flex-end',
    borderTopRightRadius: 6,
  },
  theirs: {
    alignSelf: 'flex-start',
    borderTopLeftRadius: 6,
  },
  bubbleSpeaker: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  inlineAudioBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: 26,
  },
  reviewCard: {
    borderRadius: 18,
    borderWidth: 1,
    padding: 14,
    gap: 8,
  },
  reviewHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  rewriteBlock: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 9,
    gap: 5,
  },
  warningBox: {
    gap: 10,
    borderRadius: 18,
    borderWidth: 1,
    padding: 14,
  },
  cleanLink: {
    alignSelf: 'flex-start',
    minHeight: 34,
    justifyContent: 'center',
    paddingHorizontal: 2,
  },
  removeLabel: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  footerBackBtn: {
    minHeight: 42,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  actionBtn: {
    minHeight: 40,
    paddingHorizontal: 14,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  flex: { flex: 1, minWidth: 0 },
  row: {
    flexDirection: 'row',
    gap: 10,
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  strong: { fontSize: 13.5, lineHeight: 19, fontWeight: '700' },
  small: { fontSize: 12, lineHeight: 17, fontWeight: '600' },
  meta: { fontSize: 12, lineHeight: 17 },
  body: { fontSize: 14, lineHeight: 22 },
  whiteText: { color: '#FFFFFF', fontSize: 13.5, lineHeight: 19, fontWeight: '700' },
  pressed: { opacity: 0.78 },
});
