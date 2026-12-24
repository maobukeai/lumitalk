import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Keyboard, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useAppStore, type FavoriteReplyItem } from '../state/useAppStore';
import { conversationContent, findConversations, type ConversationRecord, type HistoryKind } from '../domain/practiceHistory';
import { resolveTouchHitSlop } from '../theme/tokens';
import { ChatIcon, ChevronIcon, SearchIcon, SoundWaveIcon, BookmarkIcon } from './Icons';
import { ContentReport } from './ContentReport';
import { SheetModal } from './ScreenShell';
import { useAppTheme } from './useAppTheme';

const categories = [['all', '全部'], ['voice', '语音'], ['text', '文字'], ['favorites', '收藏']] as const;
type Kind = HistoryKind | 'all' | 'favorites';
const PAGE = 18;

function when(iso: string) {
  const date = new Date(iso);
  const now = new Date();
  const day = date.toDateString() === now.toDateString() ? '今天' :
    (date.getFullYear() === now.getFullYear() ? '' : date.getFullYear() + '/') +
    (date.getMonth() + 1) + '/' + date.getDate();
  return day + ' ' + String(date.getHours()).padStart(2, '0') + ':' + String(date.getMinutes()).padStart(2, '0');
}

function ConversationDetail({ row }: { row: ConversationRecord }) {
  const { palette, isDark } = useAppTheme();
  const voice = useAppStore(s => s.viewingHistoryVoiceSession);
  const playing = useAppStore(s => s.playingAudioKey);
  const full = useAppStore(s => s.isPlayingFullSession);
  const current = useAppStore(s => s.fullSessionPlayingIndex);
  const play = useAppStore(s => s.togglePlayVoiceClip);
  const speak = useAppStore(s => s.toggleSpeakCoachReply);
  const replay = useAppStore(s => s.togglePlayFullSessionReplay);
  const read = row.kind === 'voice' && voice?.id === row.id ? voice : null;
  const lines = read ? read.transcript.map((entry, index) => ({
    role: entry.role, text: entry.text, audio: entry.audioUri, index,
  })).filter(e => e.role === 'assistant' || e.role === 'user') : row.messages.map((msg, index) => ({
    role: msg.role, text: conversationContent(msg), audio: undefined, index,
  }));
  const sounds = lines.filter(l => l.audio).length;
  const removeAudio = useAppStore(s => s.removeViewedCallAudio);
  const stop = useAppStore(s => s.stopHistoryPlayback);
  const busyCall = useAppStore(s => !!s.activeVoiceSessionId || s.voiceSubmitting ||
    s.interruptedVoiceSession?.sessionId === row.id);
  const [confirm, setConfirm] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [notice, setNotice] = useState('');
  const primaryBg = isDark ? '#18755A' : palette.pine;
  const dangerBg = isDark ? '#C24234' : '#AB392F';
  const dangerText = isDark ? '#FF9A85' : '#9A4236';

  const clear = async () => {
    if (!read || removing || !confirm || busyCall) return;
    setRemoving(true);
    try {
      const done = await removeAudio(read);
      setNotice(done ? '原声已移除，文字和复盘已保留。' : '记录有变动，请返回列表重新打开。');
    } catch {
      setNotice('移除未完成，请稍后再试。');
    } finally {
      setConfirm(false);
      setRemoving(false);
    }
  };
  return (
    <View style={s.stack}>
      <Text style={[s.title, { color: palette.ink }]}>{row.title}</Text>
      <Text style={[s.meta, { color: palette.muted }]}>{row.subtitle} · {when(row.updatedAt)}</Text>
      {read && sounds > 0 && !confirm && (
        <View style={[s.playback, { backgroundColor: palette.surfaceSubtle, borderColor: palette.hairline }]}>
          <Text style={[s.meta, s.flex, { color: palette.muted }]}>
            {sounds === lines.length ? `共 ${sounds} 条原声` : sounds + ' 句有原声，其余回复用本机音色朗读'}
          </Text>
          <Pressable accessibilityRole="button" onPress={() => void replay(read.transcript)}
            style={({ pressed }) => [
              s.solid,
              { backgroundColor: primaryBg, borderColor: isDark ? palette.pineBorder : 'transparent', borderWidth: isDark ? 1 : 0 },
              pressed && s.pressed,
            ]}>
            <SoundWaveIcon size={16} color="#FFFFFF" />
            <Text style={s.white}>{full ? '停止回放' : '连续回听'}</Text>
          </Pressable>
        </View>
      )}
      {read && sounds > 0 && !busyCall && read.status !== 'active' && (confirm ? (
        <View style={[
          s.warning,
          {
            backgroundColor: isDark ? 'rgba(255, 118, 92, 0.14)' : '#FFF1E7',
            borderColor: isDark ? 'rgba(255, 138, 112, 0.34)' : 'rgba(171, 57, 47, 0.22)',
          },
        ]}>
          <Text style={[s.strong, { color: dangerText }]}>移除这次通话的 {sounds} 条原声？</Text>
          <Text style={[s.body, { color: palette.ink }]}>移除后不能恢复。会保留对话文字、复盘和练习进度，不影响已导出的备份或外部文件。</Text>
          <View style={s.row}>
            <Pressable accessibilityRole="button" disabled={removing} onPress={() => setConfirm(false)}
              style={[s.back, s.flex, { backgroundColor: palette.surfaceSubtle, borderColor: palette.hairline }]}>
              <Text style={[s.strong, { color: palette.ink }]}>取消</Text>
            </Pressable>
            <Pressable accessibilityRole="button" disabled={removing} onPress={() => void clear()}
              style={[s.back, s.flex, { backgroundColor: dangerBg, borderColor: 'transparent' }]}>
              <Text style={s.white}>{removing ? '移除中…' : '确认移除原声'}</Text>
            </Pressable>
          </View>
        </View>
      ) : (
        <Pressable accessibilityRole="button" style={s.cleanLink} hitSlop={resolveTouchHitSlop(40)}
          onPress={() => { stop(); setNotice(''); setConfirm(true); }}>
          <Text style={[s.removeLabel, { color: dangerText }]}>移除本次通话原声</Text>
        </Pressable>
      ))}
      {notice ? <Text accessibilityLiveRegion="polite" style={[s.hint, { color: palette.muted }]}>{notice}</Text> : null}
      {read && !notice && sounds === 0 && (
        <Text style={[s.hint, { color: palette.muted }]}>这次只保存了文字，可以用本机音色朗读回复。</Text>
      )}
      {lines.map(line => {
        const mine = line.role === 'user';
        const key = 'hist-readonly-' + row.id + '-' + line.index;
        const active = playing === key;
        const currentLine = full && current === line.index;
        const label = active ? '停止' : line.audio ? '听原声' : '本机朗读';
        return (
          <View key={key} style={[
            s.bubble,
            mine
              ? [s.mine, { backgroundColor: palette.pineSoft, borderColor: palette.pineBorder }]
              : [s.theirs, { backgroundColor: palette.surfaceTranslucent, borderColor: palette.hairline }],
            (active || currentLine) && { borderColor: palette.pine, borderWidth: 1.5 },
          ]}>
            <View style={s.row}>
              <Text style={[s.meta, s.flex, { color: palette.muted }]}>
                {mine ? '我' : row.kind === 'text' && row.subtitle === '旧版本机记录' ? '本机回复' : '晴语'}
              </Text>
              {!!read && !confirm && (!!line.audio || (!mine && !!line.text.trim())) && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={label + '，第 ' + (line.index + 1) + ' 句'}
                  hitSlop={resolveTouchHitSlop(30)}
                  style={s.inline}
                  onPress={() => {
                    if (line.audio) void play(key, line.audio);
                    else speak(key, line.text);
                  }}>
                  <SoundWaveIcon size={14} color={palette.pine} />
                  <Text style={[s.small, { color: palette.pine }]}>{label}</Text>
                </Pressable>
              )}
            </View>
            <Text selectable style={[s.body, { color: palette.ink }]}>{line.text}</Text>
          </View>
        );
      })}
      {row.review && (
        <View style={[
          s.review,
          {
            backgroundColor: isDark ? palette.warmSoft : '#FFF3E4',
            borderColor: palette.warmBorder,
          },
        ]}>
          <Text style={[s.strong, { color: isDark ? palette.warm : '#94521D' }]}>练习复盘</Text>
          {row.review.highlights.map((h, i) => <Text key={i} selectable style={[s.body, { color: palette.ink }]}>{h}</Text>)}
          {row.review.rewrites.map((item, i) => (
            <View key={i} style={[s.rewrite, { borderColor: palette.warmBorder }]}>
              <Text selectable style={[s.meta, { color: palette.muted }]}>原句　{item.original}</Text>
              <Text selectable style={[s.body, { color: palette.ink }]}>试试　{item.improved}</Text>
              <Text selectable style={[s.meta, { color: palette.muted }]}>{item.reason}</Text>
            </View>
          ))}
        </View>
      )}
      {!busyCall && row.subtitle !== '旧版本机记录' && <ContentReport area={row.kind} tint={palette.muted} />}
    </View>
  );
}

interface Props {
  onClose: () => void;
  onReuse: (fav: FavoriteReplyItem) => void;
}

export function PracticeHistorySheet({ onClose, onReuse }: Props) {
  const { palette, isDark } = useAppTheme();
  const [kind, setKind] = useState<Kind>('all');
  const [query, setQuery] = useState('');
  const [data, setData] = useState<ConversationRecord[]>();
  const [error, setError] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  const [detail, setDetail] = useState<ConversationRecord>();
  const [opening, setOpening] = useState('');
  const [retry, setRetry] = useState(0);
  const tick = useRef(0);
  const open = useAppStore(s => s.openHistoryVoiceSession);
  const setVisible = useAppStore(s => s.setVoiceHistoryVisible);
  const onCall = useAppStore(s => !!s.activeVoiceSessionId);
  useEffect(() => {
    setVisible(true);
    return () => setVisible(false);
  }, [setVisible]);
  const close = useAppStore(s => s.closeHistoryVoiceSession);
  const load = useAppStore(s => s.readPracticeHistory);
  const favorites = useAppStore(s => s.favoriteReplies);
  const remove = useAppStore(s => s.removeFavoriteReply);
  const show = useAppStore(s => s.showToast);

  useEffect(() => {
    const id = ++tick.current;
    setError(false);
    void load().then(records => {
      if (id === tick.current) setData(records);
    }).catch(() => { if (id === tick.current) setError(true); });
    return () => { tick.current++; close(); };
  }, [load, close, retry]);

  const reset = useCallback(() => {
    tick.current++;
    Keyboard.dismiss();
    close();
    setDetail(undefined);
    setOpening('');
  }, [close]);

  const select = async (row: ConversationRecord) => {
    if (opening) return;
    Keyboard.dismiss();
    if (row.kind === 'text') { setDetail(row); return; }
    const id = ++tick.current;
    setOpening(row.id);
    try {
      const target = await open(row.id);
      if (target && tick.current === id) setDetail(row);
    } catch {
      if (id === tick.current) show('记录暂时无法打开，请重试。', 'warning');
    } finally {
      if (id === tick.current) setOpening('');
    }
  };
  const rows = useMemo(() => kind === 'favorites' ? [] : findConversations(data ?? [], kind, query), [data, kind, query]);
  const saved = useMemo(() => favorites.filter(f => (f.topicLabel + ' ' + f.text).toLowerCase()
    .includes(query.trim().toLowerCase())), [favorites, query]);
  const count = kind === 'favorites' ? saved.length : rows.length;
  const busy = kind !== 'favorites' && !data;
  const back = detail ? reset : onClose;
  const primaryBg = isDark ? '#18755A' : palette.pine;
  const cardLiftProps = Platform.OS === 'web' ? ({ dataSet: { cardLift: '1' } } as object) : null;
  const glassShadow = Platform.OS === 'web'
    ? ({
        boxShadow: isDark
          ? '0 10px 26px rgba(0, 0, 0, 0.34), inset 0 1px 0 rgba(255, 255, 255, 0.14)'
          : '0 4px 16px rgba(25, 74, 59, 0.05), inset 0 1px 0 rgba(255, 255, 255, 0.86)',
      } as object)
    : null;

  return (
    <SheetModal key={detail?.id ?? 'list'} visible title={detail ? '对话回顾' : '对话记录与收藏'}
      onClose={back} maxHeightRatio={0.91}
      subtitle={onCall ? '通话仍连接，麦克风已关。返回后点「取消静音」继续。' : undefined}
      footer={detail ? (
        <Pressable accessibilityRole="button"
          style={[s.back, { backgroundColor: palette.pineSoft, borderColor: palette.pineBorder }]}
          onPress={reset}>
          <Text style={[s.strong, { color: palette.pine }]}>返回对话记录</Text>
        </Pressable>
      ) : undefined}>
      {detail ? <ConversationDetail row={detail} /> : (
        <View style={s.stack}>
          <View style={[
            s.search,
            {
              backgroundColor: isDark ? 'rgba(14, 18, 26, 0.86)' : palette.surfaceSubtle,
              borderColor: palette.hairlineStrong,
            },
          ]}>
            <SearchIcon size={18} color={palette.muted} />
            <TextInput value={query} accessibilityLabel="搜索对话记录" maxLength={100}
              onChangeText={v => { setQuery(v); setLimit(PAGE); }}
              placeholder={kind === 'favorites' ? '搜索收藏好句' : '搜索书名、对话或复盘'}
              placeholderTextColor={palette.subtle}
              style={[s.input, { color: palette.ink }, Platform.OS === 'web' ? ({ outlineStyle: 'none' } as object) : null]}
              returnKeyType="search" />
            {query.length > 0 && (
              <Pressable accessibilityRole="button" onPress={() => setQuery('')} hitSlop={resolveTouchHitSlop(24)}>
                <Text style={[s.small, { color: palette.pine }]}>清空</Text>
              </Pressable>
            )}
          </View>
          <View style={[s.categories, { backgroundColor: palette.surfaceSubtle, borderColor: palette.hairline }]}>
            {categories.map(([id, name]) => {
              const active = id === kind;
              return (
                <Pressable accessibilityRole="tab" key={id}
                  accessibilityState={{ selected: active }} onPress={() => { setKind(id); setLimit(PAGE); }}
                  style={[
                    s.tab,
                    active && {
                      backgroundColor: primaryBg,
                      borderColor: isDark ? palette.pineBorder : primaryBg,
                      borderWidth: isDark ? 1 : 0,
                    },
                  ]}>
                  <Text style={active ? s.white : [s.strong, { color: palette.muted }]}>{name}</Text>
                </Pressable>
              );
            })}
          </View>
          {busy ? error ? (
            <Pressable accessibilityRole="button" onPress={() => setRetry(t => t + 1)}
              style={[s.back, { backgroundColor: palette.pineSoft, borderColor: palette.pineBorder }]}>
              <Text style={[s.strong, { color: palette.pine }]}>记录加载失败，点此重试</Text>
            </Pressable>
          ) : <ActivityIndicator color={palette.pine} /> : !count ? (
            <View style={s.empty}>
              {kind === 'favorites' ? <BookmarkIcon size={25} color={palette.pine} /> : <ChatIcon size={25} color={palette.pine} />}
              <Text style={[s.title, { color: palette.ink }]}>
                {query ? '没有匹配的内容' : kind === 'favorites' ? '还没收藏好句' :
                  kind === 'text' ? '还没有文字练习' : kind === 'voice' ? '还没有语音记录' : '还没有对话记录'}
              </Text>
              <Text style={[s.hint, { color: palette.muted }]}>
                {query ? '换个关键词，或清空搜索再试。' : kind === 'favorites'
                  ? '在对话或复盘中点收藏，喜欢的表达会留在这里。'
                  : '有过对话后，就能在这里回顾自己的表达。'}
              </Text>
            </View>
          ) : (
            <>
              <Text accessibilityLiveRegion="polite" style={[s.meta, { color: palette.muted }]}>共 {count} 条 · 仅在本机查看</Text>
              {kind === 'favorites' ? saved.slice(0, limit).map(f => (
                <View style={[s.card, { borderColor: palette.hairline, backgroundColor: palette.surfaceTranslucent }, glassShadow]} key={f.id}>
                  <View style={s.row}>
                    <Text style={[s.strong, s.flex, { color: palette.pine }]} numberOfLines={2}>{f.topicLabel}</Text>
                    <Text style={[s.meta, { color: palette.muted }]}>{when(f.savedAt)}</Text>
                  </View>
                  <Text selectable style={[s.body, { color: palette.ink }]}>{f.text}</Text>
                  <View style={s.row}>
                    <Pressable accessibilityRole="button" onPress={() => onReuse(f)}
                      style={[s.back, { backgroundColor: palette.pineSoft, borderColor: palette.pineBorder }]}>
                      <Text style={[s.strong, { color: palette.pine }]}>用这句再练</Text>
                    </Pressable>
                    <Pressable accessibilityRole="button" onPress={() => void remove(f.id)} hitSlop={resolveTouchHitSlop(28)}>
                      <Text style={[s.meta, { color: palette.muted }]}>取消收藏</Text>
                    </Pressable>
                  </View>
                </View>
              )) : rows.slice(0, limit).map(row => {
                const isVoice = row.kind === 'voice';
                const Icon = isVoice ? SoundWaveIcon : ChatIcon;
                return (
                  <Pressable key={row.kind + row.id} {...cardLiftProps} accessibilityRole="button"
                    accessibilityLabel={'回看' + row.subtitle + '，' + row.title + '，' + when(row.updatedAt)}
                    style={({ pressed }) => [
                      s.card,
                      { borderColor: palette.hairline, backgroundColor: palette.surfaceTranslucent },
                      glassShadow,
                      pressed && s.pressed,
                    ]}
                    disabled={!!opening} onPress={() => void select(row)}>
                    <View style={s.row}>
                      <View style={[
                        s.icon,
                        isVoice
                          ? { backgroundColor: palette.pineSoft, borderColor: palette.pineBorder }
                          : { backgroundColor: palette.warmSoft, borderColor: palette.warmBorder },
                      ]}>
                        <Icon size={18} color={isVoice ? palette.pine : palette.warm} />
                      </View>
                      <View style={s.flex}>
                        <Text numberOfLines={1} style={[s.strong, { color: palette.ink }]}>{row.title}</Text>
                        <Text numberOfLines={1} style={[s.meta, { color: palette.muted }]}>{row.subtitle}</Text>
                      </View>
                      <Text style={[s.meta, { color: palette.muted }]}>{when(row.updatedAt)}</Text>
                    </View>
                    <Text numberOfLines={2} style={[s.body, { color: palette.muted }]}>{row.preview || '回顾对话'}</Text>
                    <View style={s.row}>
                      <Text style={[s.meta, { color: palette.subtle }]}>{row.count} 句{row.review ? ' · 有复盘' : ''}</Text>
                      {opening === row.id ? <ActivityIndicator size="small" color={palette.pine} /> :
                        <ChevronIcon size={16} color={palette.pine} />}
                    </View>
                  </Pressable>
                );
              })}
              {count > limit && (
                <Pressable accessibilityRole="button"
                  style={[s.back, { backgroundColor: palette.pineSoft, borderColor: palette.pineBorder }]}
                  onPress={() => setLimit(n => n + PAGE)}>
                  <Text style={[s.strong, { color: palette.pine }]}>查看更多记录</Text>
                </Pressable>
              )}
            </>
          )}
        </View>
      )}
    </SheetModal>
  );
}

const s = StyleSheet.create({
  stack: { gap: 12, paddingBottom: 8 },
  flex: { flex: 1, minWidth: 0 },
  row: { flexDirection: 'row', gap: 10, alignItems: 'center', justifyContent: 'space-between' },
  inline: { flexDirection: 'row', gap: 4, alignItems: 'center', minHeight: 30 },
  search: { flexDirection: 'row', gap: 10, alignItems: 'center', paddingHorizontal: 14, borderRadius: 16, borderWidth: 1 },
  input: { flex: 1, minWidth: 0, paddingVertical: 10, fontSize: 15, minHeight: 46 },
  categories: { flexDirection: 'row', gap: 4, padding: 4, borderRadius: 24, borderWidth: 1 },
  tab: { flex: 1, alignItems: 'center', justifyContent: 'center', borderRadius: 20, minHeight: 40 },
  card: { padding: 16, gap: 10, borderRadius: 20, borderWidth: 1 },
  icon: { height: 38, width: 38, borderRadius: 12, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 18, lineHeight: 26, fontWeight: '700' },
  strong: { fontSize: 14, lineHeight: 20, fontWeight: '700' },
  small: { fontSize: 13, lineHeight: 20, fontWeight: '600' },
  meta: { fontSize: 12, lineHeight: 18 },
  body: { fontSize: 15, lineHeight: 24 },
  white: { color: '#FFFFFF', fontSize: 14, lineHeight: 20, fontWeight: '700' },
  empty: { paddingVertical: 36, paddingHorizontal: 12, gap: 10, alignItems: 'center' },
  hint: { fontSize: 14, lineHeight: 22, textAlign: 'center' },
  back: { minHeight: 44, paddingHorizontal: 16, alignItems: 'center', justifyContent: 'center', borderRadius: 22, borderWidth: 1 },
  bubble: { width: '92%', gap: 6, padding: 14, borderRadius: 18, borderWidth: 1 },
  mine: { alignSelf: 'flex-end', borderTopRightRadius: 6 },
  theirs: { alignSelf: 'flex-start', borderTopLeftRadius: 6 },
  cleanLink: { alignSelf: 'flex-start', minHeight: 40, justifyContent: 'center', marginTop: -4, paddingHorizontal: 2 },
  removeLabel: { fontSize: 13, fontWeight: '600' },
  warning: { gap: 10, borderRadius: 18, borderWidth: 1, padding: 16 },
  playback: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderRadius: 16, borderWidth: 1 },
  solid: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44, paddingHorizontal: 14, borderRadius: 22 },
  pressed: { opacity: 0.75 },
  review: { borderRadius: 18, borderWidth: 1, padding: 16, gap: 8 },
  rewrite: { borderTopWidth: 1, paddingTop: 10, gap: 6 },
});
