import { ContentReport } from './ContentReport';
import React, { useMemo } from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Svg, { Polygon, Rect } from 'react-native-svg';
import type {
  KnowledgeItem,
  ProsodyMetrics,
  RoleplayReview,
  VoiceTranscriptEntry,
} from '../domain/types';
import { radius, typography, type AppSurfacePalette } from '../theme/tokens';
import { MicIcon, SoundWaveIcon, SparkIcon, SunIcon } from './Icons';
import {
  Badge,
  GhostButton,
  MasteryBadge,
  PaperCard,
  SecondaryButton,
} from './ScreenShell';
import { useAppTheme } from './useAppTheme';

export type RecommendedKnowledgePreview = Pick<
  KnowledgeItem,
  'id' | 'title' | 'mastery'
>;

export interface ReviewCardProps {
  review: RoleplayReview;
  badgeLabel?: string;
  /** 可选自定义 XP 汇总文案；未传时按共情/表达 4 维分值自动计算 */
  xpSummary?: string;
  /** 可选语音节律指标（用于语音练习复盘） */
  prosody?: ProsodyMetrics | null;
  /** 课后知识补强推荐条目 */
  recommendedKnowledge?: RecommendedKnowledgePreview | null;
  /** 可选：本场完整对话与原声记录（用于逐句原声对照与整场连续回放） */
  transcript?: readonly VoiceTranscriptEntry[];
  /** The voice summary already has its own report control. */
  showReport?: boolean;
  /** 可选：当前正在播放的单条语音 Key */
  playingAudioKey?: string | null;
  /** 可选：是否正在进行本场全程连续回放 */
  isPlayingFullSession?: boolean;
  /** 可选：全程连续回放当前播到的轮次索引（0-based） */
  fullSessionPlayingIndex?: number | null;
  /** 可选：播放/暂停单段录音原声 */
  onTogglePlayClip?: (key: string, audioUri: string) => void;
  /** 可选：朗读/停止示范文本或无录音的教练回复 */
  onToggleSpeakText?: (key: string, text: string) => void;
  /** 可选：一键开始/停止本场全程连续回放 */
  onTogglePlayFullSession?: () => void;
  onOpenKnowledge?: (knowledgeId: string) => void;
  onStartQuiz?: (knowledgeId: string) => void;
  onRestart?: () => void;
  restartLabel?: string;
  style?: StyleProp<ViewStyle>;
}

interface ScoreTileMeta {
  readonly label: string;
  readonly score: number;
  readonly accent?: boolean;
}

const MINI_WAVE_HEIGHTS = [5, 10, 7, 12, 8, 11, 6] as const;

function PlaySvgIcon({
  size = 11,
  color = '#FFFFFF',
}: {
  size?: number;
  color?: string;
}): React.JSX.Element {
  return (
    <Svg width={size} height={size} viewBox="0 0 16 16" fill="none">
      <Polygon points="4,2.5 14,8 4,13.5" fill={color} />
    </Svg>
  );
}

function PauseSvgIcon({
  size = 11,
  color = '#FFFFFF',
}: {
  size?: number;
  color?: string;
}): React.JSX.Element {
  return (
    <Svg width={size} height={size} viewBox="0 0 16 16" fill="none">
      <Rect x="3.5" y="2.5" width="3.2" height="11" rx="1" fill={color} />
      <Rect x="9.3" y="2.5" width="3.2" height="11" rx="1" fill={color} />
    </Svg>
  );
}

function MiniAudioWave({
  active,
  tone,
}: {
  active: boolean;
  tone: 'sage' | 'warm';
}): React.JSX.Element {
  const { palette, isDark } = useAppTheme();
  const activePrimary = tone === 'warm' ? (isDark ? palette.warm : '#D96426') : (isDark ? palette.pine : '#2D7050');
  const activeSecondary = tone === 'warm' ? '#F09A59' : (isDark ? '#6FF2C1' : '#58A37D');
  const idleColor = tone === 'warm' ? (isDark ? 'rgba(255, 138, 76, 0.40)' : '#E5BE9E') : (isDark ? 'rgba(76, 224, 168, 0.36)' : '#B7CFBE');
  return (
    <View style={miniWaveStyles.miniWaveRow} pointerEvents="none">
      {MINI_WAVE_HEIGHTS.map((height, idx) => (
        <View
          key={`mw-${idx}`}
          style={[
            miniWaveStyles.miniWaveBar,
            {
              height,
              backgroundColor: active
                ? idx % 2 === 0
                  ? activePrimary
                  : activeSecondary
                : idleColor,
            },
          ]}
        />
      ))}
    </View>
  );
}

function normalizeForAudioMatch(text: string): string {
  return text
    .toLowerCase()
    .replace(
      /[\s\u3000-\u303F\uFF00-\uFFEF!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~“”‘’—…·]+/g,
      ''
    );
}

function computeBigramOverlap(a: string, b: string): number {
  if (a.length < 2 || b.length < 2) return 0;
  const setA = new Set<string>();
  for (let i = 0; i < a.length - 1; i += 1) {
    setA.add(a.slice(i, i + 2));
  }
  let overlap = 0;
  const setB = new Set<string>();
  for (let i = 0; i < b.length - 1; i += 1) {
    const gram = b.slice(i, i + 2);
    if (!setB.has(gram)) {
      setB.add(gram);
      if (setA.has(gram)) overlap += 1;
    }
  }
  const denom = Math.min(setA.size, setB.size);
  return denom > 0 ? overlap / denom : 0;
}

function matchUserAudioEntryForRewrite(
  originalText: string,
  transcript?: readonly VoiceTranscriptEntry[]
): VoiceTranscriptEntry | null {
  if (!transcript || transcript.length === 0) return null;
  const target = normalizeForAudioMatch(originalText);
  if (target.length === 0) return null;

  let bestEntry: VoiceTranscriptEntry | null = null;
  let bestScore = 0;

  for (const entry of transcript) {
    if (entry.role !== 'user' || !entry.audioUri?.trim()) continue;
    const candidate = normalizeForAudioMatch(entry.text);
    if (candidate.length === 0) continue;

    let score = 0;
    if (candidate === target) {
      score = 1;
    } else if (
      Math.min(candidate.length, target.length) >= 2 &&
      (candidate.includes(target) || target.includes(candidate))
    ) {
      const ratio =
        Math.min(candidate.length, target.length) /
        Math.max(candidate.length, target.length);
      score = 0.75 + ratio * 0.2;
    } else if (candidate.length >= 4 && target.length >= 4) {
      const overlap = computeBigramOverlap(candidate, target);
      if (overlap >= 0.5) {
        score = 0.5 + overlap * 0.24;
      }
    }

    if (score > bestScore) {
      bestScore = score;
      bestEntry = entry;
    }
  }

  return bestEntry;
}

export function ReviewCard({
  review,
  badgeLabel = '对练复盘报告',
  xpSummary,
  prosody,
  recommendedKnowledge,
  transcript,
  showReport = true,
  playingAudioKey = null,
  isPlayingFullSession = false,
  fullSessionPlayingIndex = null,
  onTogglePlayClip,
  onToggleSpeakText,
  onTogglePlayFullSession,
  onOpenKnowledge,
  onStartQuiz,
  onRestart,
  restartLabel = '再来一轮新对练',
  style,
}: ReviewCardProps): React.JSX.Element {
  const { palette, isDark } = useAppTheme();
  const styles = useMemo(() => createStyles(palette, isDark), [palette, isDark]);
  const {
    scores,
    highlights,
    rewrites,
    recommendedReason,
    source,
    fallbackReason,
  } = review;
  const empathyXp = scores.empathy + scores.boundary;
  const expressionXp = scores.clarity + scores.relaxation;
  const resolvedXpSummary =
    xpSummary ?? `共情 +${empathyXp} · 表达 +${expressionXp} XP`;

  const isAiGenerated = source === 'ai';
  const isOfflineRule =
    source === 'offline_rule' || (!isAiGenerated && Boolean(fallbackReason));
  const trimmedFallbackReason = fallbackReason?.trim() ?? '';

  const scoreTiles: readonly ScoreTileMeta[] = [
    { label: '共情承接', score: scores.empathy },
    { label: '松弛感', score: scores.relaxation, accent: true },
    { label: '表达清晰度', score: scores.clarity },
    { label: '分寸与边界', score: scores.boundary },
  ];

  const rewriteAudioMatches = useMemo(() => {
    return rewrites.map((rw) =>
      matchUserAudioEntryForRewrite(rw.original, transcript)
    );
  }, [rewrites, transcript]);

  const recordedClipCount = useMemo(() => {
    if (!transcript) return 0;
    return transcript.filter((entry) => Boolean(entry.audioUri?.trim())).length;
  }, [transcript]);

  const userTurnCount = useMemo(() => {
    if (!transcript) return 0;
    return transcript.filter(
      (entry) => entry.role === 'user' && entry.text.trim().length > 0
    ).length;
  }, [transcript]);

  const recordedUserTurnCount = useMemo(() => {
    if (!transcript) return 0;
    return transcript.filter(
      (entry) =>
        entry.role === 'user' &&
        entry.text.trim().length > 0 &&
        Boolean(entry.audioUri?.trim()) &&
        typeof entry.audioDurationSec === 'number' &&
        entry.audioDurationSec > 0
    ).length;
  }, [transcript]);

  const showMeasuredProsody = Boolean(
    prosody && (!transcript || recordedUserTurnCount > 0)
  );
  const showTypedOnlyProsodyNotice = Boolean(
    transcript && userTurnCount > 0 && recordedUserTurnCount === 0
  );

  const showFullReplaySection = Boolean(
    transcript && transcript.length > 0 && onTogglePlayFullSession
  );

  const activeFullReplayNumber =
    isPlayingFullSession &&
    fullSessionPlayingIndex !== null &&
    fullSessionPlayingIndex >= 0
      ? fullSessionPlayingIndex + 1
      : null;

  return (
    <View style={style}>
      {/* 主复盘卡片 */}
      <PaperCard>
        <View style={styles.metaRow}>
          <View style={styles.metaBadges}>
            <Badge label={badgeLabel} tone="sage" />
            {isAiGenerated ? (
              <Badge
                label="AI 模型生成"
                tone="warm"
                icon={<SparkIcon size={12} color={isDark ? palette.warm : palette.warmDeep} />}
              />
            ) : isOfflineRule ? (
              <Badge label="历史本地记录" tone="neutral" />
            ) : null}
          </View>
          <Text style={styles.xpSummary}>{resolvedXpSummary}</Text>
        </View>

        {trimmedFallbackReason ? (
          <View style={styles.fallbackStrip}>
            <Text style={styles.fallbackText} numberOfLines={2}>
              本次未连接在线模型，已使用本地规则参考（{trimmedFallbackReason}）
            </Text>
          </View>
        ) : null}

        {/* 4 维评分 2×2 网格 */}
        <View style={styles.scoreGrid}>
          {scoreTiles.map((tile) => (
            <View key={tile.label} style={styles.scoreBox}>
              <Text style={styles.scoreName}>{tile.label}</Text>
              <View style={styles.scoreNumRow}>
                <Text
                  style={[
                    styles.scoreNum,
                    tile.accent && styles.scoreNumAccent,
                  ]}
                >
                  {tile.score}
                </Text>
                <Text style={styles.scoreMax}> / 5</Text>
              </View>
            </View>
          ))}
        </View>

        {/* 可选：语音节律小条（仅基于真实录音轮次展示，纯键盘会话隐藏假数值并明确标注） */}
        {showMeasuredProsody && prosody ? (
          <View style={styles.prosodyStrip}>
            <View style={styles.prosodyCell}>
              <Text style={styles.prosodyLabel}>平均语速</Text>
              <Text style={styles.prosodyVal}>{prosody.wordsPerMin} 字/分</Text>
            </View>
            <View style={styles.prosodyDivider} />
            <View style={styles.prosodyCell}>
              <Text style={styles.prosodyLabel}>停顿节奏</Text>
              <Text
                style={[styles.prosodyVal, styles.prosodyValSage]}
                numberOfLines={1}
              >
                {prosody.pauseNote}
              </Text>
            </View>
            <View style={styles.prosodyDivider} />
            <View style={styles.prosodyCell}>
              <Text style={styles.prosodyLabel}>口头禅</Text>
              <Text style={styles.prosodyVal}>{prosody.fillerCount} 次</Text>
            </View>
          </View>
        ) : showTypedOnlyProsodyNotice ? (
          <View style={styles.typedOnlyProsodyStrip}>
            <Text style={styles.typedOnlyProsodyText}>
              纯文字练习 · 无声学测算（录音后测算语速与停顿）
            </Text>
          </View>
        ) : null}

        {/* 本场高光表现 */}
        {highlights.length > 0 ? (
          <View style={styles.sectionBlock}>
            <Text style={styles.sectionLabel}>本场高光表现</Text>
            <View style={styles.bulletList}>
              {highlights.map((item, idx) => (
                <View key={`hl-${idx}`} style={styles.bulletRow}>
                  <Text style={styles.bulletDot}>•</Text>
                  <Text style={styles.sectionValue}>{item}</Text>
                </View>
              ))}
            </View>
          </View>
        ) : null}

        {/* 逐句升级示范（支持绑定原声对照与示范朗读） */}
        {rewrites.length > 0 ? (
          <View style={[styles.sectionBlock, styles.sectionSpaced]}>
            <Text style={styles.sectionLabel}>逐句升级示范</Text>
            {rewrites.map((rw, idx) => {
              const matchedUserEntry = rewriteAudioMatches[idx] ?? null;
              const origAudioKey = `review-rewrite-orig-${idx}`;
              const demoAudioKey = `review-rewrite-demo-${idx}`;
              const isPlayingOrig = playingAudioKey === origAudioKey;
              const isPlayingDemo = playingAudioKey === demoAudioKey;

              return (
                <View key={`rw-${idx}`} style={styles.rewriteCard}>
                  <View style={styles.rewriteFieldBlock}>
                    <View style={styles.rewriteHeaderRow}>
                      <Text style={styles.rewriteTagMuted}>原句</Text>
                      {matchedUserEntry?.audioUri && onTogglePlayClip ? (
                        <Pressable
                          onPress={() =>
                            onTogglePlayClip(
                              origAudioKey,
                              matchedUserEntry.audioUri!
                            )
                          }
                          accessibilityRole="button"
                          accessibilityLabel={
                            isPlayingOrig
                              ? '暂停播放我当时的原声'
                              : '听我当时怎么说的'
                          }
                          style={({ pressed }) => [
                            styles.rewriteAudioPill,
                            styles.rewriteAudioPillSage,
                            isPlayingOrig && styles.rewriteAudioPillSageActive,
                            pressed && styles.btnPressed,
                          ]}
                        >
                          {isPlayingOrig ? (
                            <PauseSvgIcon size={10} color="#FFFFFF" />
                          ) : (
                            <PlaySvgIcon size={10} color="#2D7050" />
                          )}
                          <Text
                            style={[
                              styles.rewriteAudioPillText,
                              styles.rewriteAudioPillTextSage,
                              isPlayingOrig && styles.rewriteAudioPillTextActive,
                            ]}
                          >
                            {isPlayingOrig ? '暂停原声' : '听我当时怎么说的'}
                          </Text>
                        </Pressable>
                      ) : null}
                    </View>
                    <Text style={styles.rewriteOld}>{rw.original}</Text>
                  </View>

                  <View style={styles.rewriteFieldBlock}>
                    <View style={styles.rewriteHeaderRow}>
                      <Text style={styles.rewriteTagWarm}>更自然的说法</Text>
                      {onToggleSpeakText ? (
                        <Pressable
                          onPress={() =>
                            onToggleSpeakText(demoAudioKey, rw.improved)
                          }
                          accessibilityRole="button"
                          accessibilityLabel={
                            isPlayingDemo ? '停止示范朗读' : '听示范朗读'
                          }
                          style={({ pressed }) => [
                            styles.rewriteAudioPill,
                            styles.rewriteAudioPillWarm,
                            isPlayingDemo && styles.rewriteAudioPillWarmActive,
                            pressed && styles.btnPressed,
                          ]}
                        >
                          <SoundWaveIcon
                            size={11}
                            color={
                              isPlayingDemo
                                ? '#FFFFFF'
                                : isDark
                                  ? palette.warm
                                  : palette.warmDeep
                            }
                          />
                          <Text
                            style={[
                              styles.rewriteAudioPillText,
                              styles.rewriteAudioPillTextWarm,
                              isPlayingDemo && styles.rewriteAudioPillTextActive,
                            ]}
                          >
                            {isPlayingDemo ? '停止示范' : '听示范'}
                          </Text>
                        </Pressable>
                      ) : null}
                    </View>
                    <Text style={styles.rewriteNew}>{rw.improved}</Text>
                  </View>

                  <Text style={styles.rewriteReason}>理由：{rw.reason}</Text>
                </View>
              );
            })}
          </View>
        ) : null}
      </PaperCard>

      {/* 课后知识补强闭环卡 */}
      {recommendedKnowledge ? (
        <PaperCard variant="warm" style={styles.reinforceCard}>
          <View style={styles.metaRow}>
            <Badge
              label={isAiGenerated ? 'AI 课后知识补强' : '课后知识补强推荐'}
              tone="warm"
              icon={<SparkIcon size={13} color={isDark ? palette.warm : palette.warmDeep} />}
            />
            <MasteryBadge mastery={recommendedKnowledge.mastery} />
          </View>

          <Text style={styles.reinforceTitle}>
            《{recommendedKnowledge.title}》
          </Text>

          {recommendedReason ? (
            <Text style={styles.reinforceReason}>{recommendedReason}</Text>
          ) : null}

          <View style={styles.reinforceActions}>
            {onOpenKnowledge ? (
              <GhostButton
                label="精读补强"
                tone="warm"
                onPress={() => onOpenKnowledge(recommendedKnowledge.id)}
              />
            ) : null}
            {onStartQuiz ? (
              <GhostButton
                label="接受 1 题抽查"
                tone="sage"
                onPress={() => onStartQuiz(recommendedKnowledge.id)}
              />
            ) : null}
          </View>
        </PaperCard>
      ) : null}

      {/* 本场录音与对话回放时间线区块 */}
      {showFullReplaySection && transcript ? (
        <PaperCard style={styles.replaySectionCard}>
          <View style={styles.replayHeaderRow}>
            <View style={styles.replayHeaderCopy}>
              <Text style={styles.replaySectionTitle}>本场录音与对话回放</Text>
              <Text style={styles.replaySectionSub} numberOfLines={1}>
                {isPlayingFullSession
                  ? activeFullReplayNumber !== null
                    ? `全程连续回放中 · 当前第 ${activeFullReplayNumber} / ${transcript.length} 句`
                    : `正在准备全程回放（共 ${transcript.length} 句）`
                  : recordedClipCount > 0
                    ? `共 ${transcript.length} 句对话 · 含 ${recordedClipCount} 段原声录音`
                    : `共 ${transcript.length} 句对话 · 支持语音连播`}
              </Text>
            </View>

            <Pressable
              onPress={onTogglePlayFullSession}
              accessibilityRole="button"
              accessibilityLabel={
                isPlayingFullSession ? '停止全程连续回放' : '开始全程连续回放'
              }
              accessibilityState={{ selected: isPlayingFullSession }}
              style={({ pressed }) => [
                styles.fullReplayBtn,
                isPlayingFullSession && styles.fullReplayBtnActive,
                pressed && styles.btnPressed,
              ]}
            >
              {isPlayingFullSession ? (
                <PauseSvgIcon size={11} color="#FFFFFF" />
              ) : (
                <PlaySvgIcon size={11} color="#FFFFFF" />
              )}
              <Text style={styles.fullReplayBtnText}>
                {isPlayingFullSession ? '停止回放' : '全程连续回放'}
              </Text>
            </Pressable>
          </View>

          <View style={styles.replayTimelineList}>
            {transcript.map((entry, idx) => {
              const isUser = entry.role === 'user';
              const hasAudio = Boolean(entry.audioUri?.trim());
              const clipDuration = entry.audioDurationSec ?? 1;
              const turnAudioKey = `review-turn-${isUser ? 'user' : 'ai'}-${idx}`;
              const isFullRowActive = Boolean(
                isPlayingFullSession && fullSessionPlayingIndex === idx
              );
              const isTurnPlaying =
                playingAudioKey === turnAudioKey || isFullRowActive;
              const tipText = !isUser ? entry.coachingTip?.trim() : '';

              return (
                <View
                  key={`rv-turn-${idx}`}
                  style={[
                    styles.replayTurnRow,
                    idx > 0 && styles.replayTurnRowBorder,
                    isTurnPlaying && styles.replayTurnRowActive,
                  ]}
                >
                  <View style={styles.replayTurnHeader}>
                    <View style={styles.replayTurnSpeakerWrap}>
                      {isUser ? (
                        <MicIcon size={13} color="#397658" />
                      ) : (
                        <SunIcon size={13} color="#B35218" />
                      )}
                      <Text
                        style={[
                          styles.replayTurnSpeaker,
                          isUser && styles.replayTurnSpeakerUser,
                        ]}
                      >
                        {isUser ? '你' : '晴语教练'}
                      </Text>
                      <Text style={styles.replayTurnIndex}>
                        第 {idx + 1} 句
                      </Text>
                    </View>

                    {isTurnPlaying ? (
                      <View style={styles.playingNowPill}>
                        <SoundWaveIcon size={11} color="#B35218" />
                        <Text style={styles.playingNowText}>播放中</Text>
                      </View>
                    ) : !isUser && !hasAudio && onToggleSpeakText ? (
                      <Pressable
                        onPress={() =>
                          onToggleSpeakText(turnAudioKey, entry.text)
                        }
                        accessibilityRole="button"
                        accessibilityLabel="重听此句教练回复"
                        style={({ pressed }) => [
                          styles.turnTtsPill,
                          pressed && styles.btnPressed,
                        ]}
                      >
                        <SoundWaveIcon size={11} color="#B35218" />
                        <Text style={styles.turnTtsPillText}>重听</Text>
                      </Pressable>
                    ) : null}
                  </View>

                  <Text style={styles.replayTurnText}>{entry.text}</Text>

                  {hasAudio && onTogglePlayClip ? (
                    <Pressable
                      onPress={() =>
                        onTogglePlayClip(turnAudioKey, entry.audioUri!)
                      }
                      accessibilityRole="button"
                      accessibilityLabel={
                        isUser
                          ? isTurnPlaying
                            ? '暂停回放我的原声'
                            : `回放我的原声，${clipDuration} 秒`
                          : isTurnPlaying
                            ? '暂停播放 AI 原声'
                            : `听 AI 原声，${clipDuration} 秒`
                      }
                      style={({ pressed }) => [
                        styles.turnAudioBar,
                        isUser
                          ? styles.turnAudioBarSage
                          : styles.turnAudioBarWarm,
                        isTurnPlaying &&
                          (isUser
                            ? styles.turnAudioBarSageActive
                            : styles.turnAudioBarWarmActive),
                        pressed && styles.btnPressed,
                      ]}
                    >
                      <View
                        style={[
                          styles.turnPlayCircle,
                          isUser
                            ? styles.turnPlayCircleSage
                            : styles.turnPlayCircleWarm,
                        ]}
                      >
                        {isTurnPlaying ? (
                          <PauseSvgIcon size={9} color="#FFFFFF" />
                        ) : (
                          <PlaySvgIcon size={9} color="#FFFFFF" />
                        )}
                      </View>
                      <MiniAudioWave
                        active={isTurnPlaying}
                        tone={isUser ? 'sage' : 'warm'}
                      />
                      <Text
                        style={[
                          styles.turnAudioLabel,
                          isUser
                            ? styles.turnAudioLabelSage
                            : styles.turnAudioLabelWarm,
                        ]}
                        numberOfLines={1}
                      >
                        {isUser
                          ? isTurnPlaying
                            ? `正在播放我的原声 · ${clipDuration}"`
                            : `回放我的原声 · ${clipDuration}"`
                          : isTurnPlaying
                            ? `正在播放 AI 原声 · ${clipDuration}"`
                            : `听 AI 原声 · ${clipDuration}"`}
                      </Text>
                    </Pressable>
                  ) : !isUser && isTurnPlaying && onToggleSpeakText ? (
                    <Pressable
                      onPress={() =>
                        onToggleSpeakText(turnAudioKey, entry.text)
                      }
                      accessibilityRole="button"
                      accessibilityLabel="停止重听此句教练回复"
                      style={({ pressed }) => [
                        styles.turnTtsPill,
                        styles.turnTtsPillActive,
                        styles.turnTtsPillInline,
                        pressed && styles.btnPressed,
                      ]}
                    >
                      <PauseSvgIcon size={10} color="#FFFFFF" />
                      <Text style={styles.turnTtsPillTextActive}>停止重听</Text>
                    </Pressable>
                  ) : null}

                  {tipText ? (
                    <View style={styles.replayCoachingTipBox}>
                      <Text style={styles.replayCoachingTipLabel}>
                        教练提示
                      </Text>
                      <Text style={styles.replayCoachingTipText}>
                        {tipText}
                      </Text>
                    </View>
                  ) : null}
                </View>
              );
            })}
          </View>
        </PaperCard>
      ) : null}

      {showReport && isAiGenerated && <ContentReport area="review"/>}
      {onRestart ? (
        <SecondaryButton label={restartLabel} onPress={onRestart} />
      ) : null}
    </View>
  );
}

const miniWaveStyles = StyleSheet.create({
  miniWaveRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    height: 13,
  },
  miniWaveBar: {
    width: 2,
    borderRadius: 1.5,
  },
});

function createStyles(palette: AppSurfacePalette, isDark: boolean) {
  const warmAccent = isDark ? palette.warm : palette.warmDeep;
  const pineAccent = isDark ? palette.pine : '#2D7050';
  return StyleSheet.create({
    btnPressed: {
      opacity: 0.82,
      transform: [{ scale: 0.98 }],
    },
    metaRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      flexWrap: 'wrap',
      gap: 8,
      marginBottom: 8,
    },
    metaBadges: {
      flexDirection: 'row',
      alignItems: 'center',
      flexWrap: 'wrap',
      gap: 6,
    },
    xpSummary: {
      fontSize: 12,
      color: palette.muted,
      fontVariant: ['tabular-nums'],
    },
    fallbackStrip: {
      backgroundColor: palette.surfaceSubtle,
      borderWidth: 1,
      borderColor: palette.hairline,
      borderRadius: 12,
      paddingHorizontal: 12,
      paddingVertical: 8,
      marginBottom: 12,
    },
    fallbackText: {
      fontSize: 12,
      lineHeight: 18,
      color: palette.muted,
    },
    scoreGrid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 10,
      marginTop: 6,
      marginBottom: 16,
    },
    scoreBox: {
      flexBasis: '47%',
      flexGrow: 1,
      backgroundColor: isDark ? palette.surfaceSubtle : palette.canvas,
      borderWidth: 1,
      borderColor: palette.hairline,
      borderRadius: 14,
      padding: 12,
    },
    scoreName: {
      fontSize: 12,
      color: palette.muted,
    },
    scoreNumRow: {
      flexDirection: 'row',
      alignItems: 'baseline',
      marginTop: 4,
    },
    scoreNum: {
      fontSize: 21,
      fontWeight: '700',
      color: palette.ink,
      fontVariant: ['tabular-nums'],
    },
    scoreNumAccent: {
      color: warmAccent,
    },
    scoreMax: {
      fontSize: 12,
      color: palette.muted,
    },
    prosodyStrip: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: isDark ? palette.surfaceSubtle : palette.canvas,
      borderWidth: 1,
      borderColor: palette.hairline,
      borderRadius: 14,
      paddingVertical: 12,
      paddingHorizontal: 8,
      marginBottom: 16,
    },
    prosodyCell: {
      flex: 1,
      alignItems: 'center',
      paddingHorizontal: 4,
    },
    prosodyDivider: {
      width: 1,
      height: 24,
      backgroundColor: palette.hairline,
    },
    prosodyLabel: {
      fontSize: 12,
      color: palette.muted,
    },
    prosodyVal: {
      fontSize: 13.5,
      fontWeight: '600',
      color: palette.ink,
      marginTop: 2,
      fontVariant: ['tabular-nums'],
    },
    prosodyValSage: {
      color: pineAccent,
    },
    typedOnlyProsodyStrip: {
      backgroundColor: palette.surfaceSubtle,
      borderWidth: 1,
      borderColor: palette.hairline,
      borderRadius: 12,
      paddingVertical: 10,
      paddingHorizontal: 12,
      marginBottom: 16,
      alignItems: 'center',
    },
    typedOnlyProsodyText: {
      fontSize: 12,
      color: palette.muted,
      textAlign: 'center',
    },
    sectionBlock: {
      marginTop: 2,
    },
    sectionSpaced: {
      marginTop: 16,
    },
    sectionLabel: {
      fontSize: 12,
      fontWeight: '600',
      color: palette.muted,
      letterSpacing: 0.4,
      marginBottom: 6,
    },
    bulletList: {
      gap: 6,
    },
    bulletRow: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 6,
    },
    bulletDot: {
      fontSize: 14,
      lineHeight: 22,
      color: palette.warm,
      fontWeight: '700',
    },
    sectionValue: {
      flex: 1,
      fontSize: 13.5,
      color: palette.ink,
      lineHeight: 21,
    },
    rewriteCard: {
      backgroundColor: isDark ? palette.surfaceSubtle : palette.canvas,
      borderWidth: 1,
      borderColor: palette.hairline,
      borderRadius: 14,
      padding: 14,
      marginTop: 8,
      gap: 10,
    },
    rewriteFieldBlock: {
      gap: 4,
    },
    rewriteHeaderRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      flexWrap: 'wrap',
      gap: 6,
    },
    rewriteTagMuted: {
      fontSize: 12,
      fontWeight: '600',
      color: palette.muted,
    },
    rewriteTagWarm: {
      fontSize: 12,
      fontWeight: '700',
      color: warmAccent,
    },
    rewriteAudioPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      minHeight: 32,
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: radius.pill,
      borderWidth: 1,
    },
    rewriteAudioPillSage: {
      backgroundColor: palette.pineSoft,
      borderColor: palette.pineBorder,
    },
    rewriteAudioPillSageActive: {
      backgroundColor: isDark ? '#18755A' : '#397658',
      borderColor: palette.pineBorder,
    },
    rewriteAudioPillWarm: {
      backgroundColor: palette.warmSoft,
      borderColor: palette.warmBorder,
    },
    rewriteAudioPillWarmActive: {
      backgroundColor: isDark ? palette.warmDeep : '#E8732A',
      borderColor: palette.warmBorder,
    },
    rewriteAudioPillText: {
      fontSize: 12,
      fontWeight: '600',
    },
    rewriteAudioPillTextSage: {
      color: pineAccent,
    },
    rewriteAudioPillTextWarm: {
      color: warmAccent,
    },
    rewriteAudioPillTextActive: {
      color: '#FFFFFF',
    },
    rewriteOld: {
      fontSize: 13,
      lineHeight: 20,
      color: palette.muted,
      textDecorationLine: 'line-through',
    },
    rewriteNew: {
      fontSize: 13.5,
      lineHeight: 21,
      color: palette.ink,
      fontWeight: '500',
    },
    rewriteReason: {
      fontSize: 12,
      lineHeight: 18,
      color: pineAccent,
    },
    reinforceCard: {
      borderRadius: radius.cardLarge,
    },
    reinforceTitle: {
      fontSize: 16,
      fontWeight: '700',
      color: palette.ink,
      lineHeight: 23,
    },
    reinforceReason: {
      fontSize: 12.5,
      color: palette.muted,
      lineHeight: 19,
      marginTop: 4,
    },
    reinforceActions: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
      marginTop: 12,
    },
    replaySectionCard: {
      backgroundColor: isDark ? palette.surfaceTranslucent : '#FFFDF8',
      gap: 12,
    },
    replayHeaderRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      flexWrap: 'wrap',
      gap: 10,
    },
    replayHeaderCopy: {
      flex: 1,
      minWidth: 160,
      gap: 2,
    },
    replaySectionTitle: {
      fontFamily: typography.fontFamily.serif,
      fontSize: 16,
      fontWeight: '600',
      color: palette.ink,
    },
    replaySectionSub: {
      fontSize: 12,
      color: palette.muted,
      fontVariant: ['tabular-nums'],
    },
    fullReplayBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      minHeight: 40,
      paddingHorizontal: 14,
      paddingVertical: 8,
      borderRadius: radius.pill,
      backgroundColor: isDark ? palette.warm : '#E8732A',
      flexShrink: 0,
    },
    fullReplayBtnActive: {
      backgroundColor: '#C44D36',
    },
    fullReplayBtnText: {
      fontSize: 12.5,
      fontWeight: '700',
      color: '#FFFFFF',
    },
    replayTimelineList: {
      gap: 4,
    },
    replayTurnRow: {
      paddingVertical: 10,
      paddingHorizontal: 10,
      borderRadius: 12,
      gap: 6,
    },
    replayTurnRowBorder: {
      borderTopWidth: 1,
      borderTopColor: palette.hairline,
    },
    replayTurnRowActive: {
      backgroundColor: isDark ? palette.warmSoft : '#FFF5E8',
      borderWidth: 1,
      borderColor: palette.warmBorder,
      borderTopColor: palette.warmBorder,
    },
    replayTurnHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    replayTurnSpeakerWrap: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },
    replayTurnSpeaker: {
      fontSize: 12.5,
      fontWeight: '700',
      color: warmAccent,
    },
    replayTurnSpeakerUser: {
      color: pineAccent,
    },
    replayTurnIndex: {
      fontSize: 12,
      color: palette.subtle,
      fontVariant: ['tabular-nums'],
    },
    playingNowPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: radius.pill,
      backgroundColor: palette.warmSoft,
    },
    playingNowText: {
      fontSize: 12,
      fontWeight: '700',
      color: warmAccent,
    },
    replayTurnText: {
      fontSize: 13.5,
      lineHeight: 21,
      color: palette.ink,
      paddingLeft: 18,
    },
    turnAudioBar: {
      marginLeft: 18,
      alignSelf: 'flex-start',
      maxWidth: '92%',
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      minHeight: 36,
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: radius.pill,
      borderWidth: 1,
    },
    turnAudioBarSage: {
      backgroundColor: palette.pineSoft,
      borderColor: palette.pineBorder,
    },
    turnAudioBarSageActive: {
      backgroundColor: isDark ? 'rgba(76, 224, 168, 0.24)' : '#E3F2E8',
      borderColor: palette.pine,
    },
    turnAudioBarWarm: {
      backgroundColor: palette.warmSoft,
      borderColor: palette.warmBorder,
    },
    turnAudioBarWarmActive: {
      backgroundColor: isDark ? 'rgba(255, 138, 76, 0.26)' : '#FDE8D4',
      borderColor: palette.warm,
    },
    turnPlayCircle: {
      width: 22,
      height: 22,
      borderRadius: 11,
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
    },
    turnPlayCircleSage: {
      backgroundColor: isDark ? '#18755A' : '#397658',
    },
    turnPlayCircleWarm: {
      backgroundColor: isDark ? palette.warm : '#E8732A',
    },
    turnAudioLabel: {
      fontSize: 12,
      fontWeight: '600',
      fontVariant: ['tabular-nums'],
      flexShrink: 1,
    },
    turnAudioLabelSage: {
      color: pineAccent,
    },
    turnAudioLabelWarm: {
      color: warmAccent,
    },
    turnTtsPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      minHeight: 32,
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: radius.pill,
      backgroundColor: palette.warmSoft,
      flexShrink: 0,
    },
    turnTtsPillActive: {
      backgroundColor: isDark ? palette.warm : '#E8732A',
    },
    turnTtsPillInline: {
      alignSelf: 'flex-start',
      marginLeft: 18,
    },
    turnTtsPillText: {
      fontSize: 12,
      fontWeight: '600',
      color: warmAccent,
    },
    turnTtsPillTextActive: {
      fontSize: 12,
      fontWeight: '600',
      color: '#FFFFFF',
    },
    replayCoachingTipBox: {
      marginLeft: 18,
      marginTop: 2,
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 10,
      backgroundColor: palette.pineSoft,
      borderLeftWidth: 3,
      borderLeftColor: palette.pine,
      gap: 2,
    },
    replayCoachingTipLabel: {
      fontSize: 12,
      fontWeight: '700',
      color: pineAccent,
    },
    replayCoachingTipText: {
      fontSize: 12,
      lineHeight: 18,
      color: isDark ? palette.ink : '#2D5942',
    },
  });
}
