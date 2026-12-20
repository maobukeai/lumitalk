import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type ViewStyle,
} from 'react-native';
import Svg, { Line as SvgLine, Polygon as SvgPolygon } from 'react-native-svg';
import { prepareSpokenReading } from '../../src/state/prepareSpokenReading';
import { voiceScenarioForPreset } from '../../src/content/spokenExercises';
import { useRouter, type Href } from 'expo-router';
import {
  BackIcon,
  MicIcon,
  Badge,
  BookmarkIcon,
  LinkBookIcon,
  PaperCard,
  PrimaryButton,
  ReviewCard,
  ScreenShell,
  SecondaryButton,
  ShieldIcon,
  SparkIcon,
} from '../../src/components';
import { COACH_PRESETS } from '../../src/content/coachPresets';
import type {
  CoachMessage,
  ContentGenerationSource,
  KnowledgeItem,
} from '../../src/domain/types';
import {
  ROLEPLAY_MESSAGE_MAX_LENGTH,
  useAppStore,
  validateRoleplayMessageInput,
} from '../../src/state/useAppStore';
import { colors, radius, typography } from '../../src/theme/tokens';

const NEAR_LIMIT_THRESHOLD = 1800;
const SHORTEN_SUGGEST_THRESHOLD = 120;
const PINE_GREEN = '#195E47';
const DAWN_ORANGE = '#E4692D';
const DAWN_INK = '#18211E';
const DAWN_SERIF_STACK =
  '"Songti SC", "STSong", "Source Han Serif SC", "Noto Serif SC", "NSimSun", "SimSun", Georgia, serif';
const DAWN_TITLE_FONT =
  Platform.OS === 'web' ? DAWN_SERIF_STACK : typography.fontFamily.serif;

function SendPlaneIcon({
  size = 15,
  color = '#FFFFFF',
}: {
  size?: number;
  color?: string;
}): React.JSX.Element {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <SvgLine
        x1="22"
        y1="2"
        x2="11"
        y2="13"
        stroke={color}
        strokeWidth={2.1}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <SvgPolygon
        points="22 2 15 22 11 13 2 9 22 2"
        stroke={color}
        strokeWidth={2.1}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

function TypingWaveDots(): React.JSX.Element {
  const dot1 = useRef(new Animated.Value(0.35)).current;
  const dot2 = useRef(new Animated.Value(0.35)).current;
  const dot3 = useRef(new Animated.Value(0.35)).current;

  useEffect(() => {
    const makePulse = (val: Animated.Value, delay: number) =>
      Animated.loop(
        Animated.sequence([
          Animated.delay(delay),
          Animated.timing(val, {
            toValue: 1,
            duration: 360,
            easing: Easing.inOut(Easing.sin),
            useNativeDriver: Platform.OS !== 'web',
          }),
          Animated.timing(val, {
            toValue: 0.35,
            duration: 360,
            easing: Easing.inOut(Easing.sin),
            useNativeDriver: Platform.OS !== 'web',
          }),
          Animated.delay(Math.max(0, 360 - delay)),
        ])
      );
    const a1 = makePulse(dot1, 0);
    const a2 = makePulse(dot2, 160);
    const a3 = makePulse(dot3, 320);
    a1.start();
    a2.start();
    a3.start();
    return () => {
      a1.stop();
      a2.stop();
      a3.stop();
    };
  }, [dot1, dot2, dot3]);

  return (
    <View style={styles.typingDotsRow}>
      {[dot1, dot2, dot3].map((anim, idx) => (
        <Animated.View
          key={idx}
          style={[styles.typingDot, { opacity: anim }]}
        />
      ))}
    </View>
  );
}

function compressRoleplayDraft(raw: string): string {
  const normalized = raw
    .trim()
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n');
  if (!normalized) return '';

  const segments =
    normalized.match(/[^。！？!?；;\n]+[。！？!?；;\n]?/g) ?? [normalized];
  const seen = new Set<string>();
  const uniqueSegments: string[] = [];
  for (const seg of segments) {
    const trimmed = seg.trim();
    if (!trimmed) continue;
    const key = trimmed.replace(/[\s，,、。！？!?；;]+/g, '').toLowerCase();
    if (key && seen.has(key)) continue;
    if (key) seen.add(key);
    uniqueSegments.push(trimmed);
  }

  const deduped = uniqueSegments.join('').trim() || normalized;
  const targetMax =
    normalized.length > ROLEPLAY_MESSAGE_MAX_LENGTH
      ? Math.min(1600, ROLEPLAY_MESSAGE_MAX_LENGTH - 100)
      : Math.max(80, Math.min(120, Math.round(normalized.length * 0.58)));

  if (deduped.length <= targetMax && deduped.length < normalized.length) {
    return deduped;
  }

  if (uniqueSegments.length >= 2) {
    const first = uniqueSegments[0]!;
    const last = uniqueSegments[uniqueSegments.length - 1]!;
    if (first.length + last.length <= targetMax) {
      let acc = first;
      for (let i = 1; i < uniqueSegments.length - 1; i += 1) {
        const seg = uniqueSegments[i]!;
        if (acc.length + seg.length + last.length <= targetMax) {
          acc += seg;
        } else {
          break;
        }
      }
      const combined = `${acc}${last}`;
      if (combined.length < normalized.length) {
        return combined;
      }
    }
  }

  const safeLimit = Math.min(targetMax, ROLEPLAY_MESSAGE_MAX_LENGTH - 1);
  const sliced = deduped.slice(0, Math.max(1, safeLimit - 1)).trimEnd();
  return `${sliced}…`;
}

interface ParsedAssistantMessageMeta {
  source: ContentGenerationSource | null;
  citedKnowledgeIds: string[];
  fallbackReason: string | null;
}

function parseAssistantMessageMeta(
  structured: CoachMessage['structured']
): ParsedAssistantMessageMeta {
  if (!structured || typeof structured !== 'object') {
    return { source: null, citedKnowledgeIds: [], fallbackReason: null };
  }
  const record = structured as Record<string, unknown>;
  const rawSource = record.source;
  const source: ContentGenerationSource | null =
    rawSource === 'ai' || rawSource === 'offline_rule' ? rawSource : null;
  const rawCited = record.citedKnowledgeIds;
  const citedKnowledgeIds = Array.isArray(rawCited)
    ? rawCited.filter(
        (id): id is string => typeof id === 'string' && id.trim().length > 0
      )
    : [];
  const rawFallback = record.fallbackReason;
  const fallbackReason =
    typeof rawFallback === 'string' && rawFallback.trim().length > 0
      ? rawFallback.trim()
      : null;

  return { source, citedKnowledgeIds, fallbackReason };
}

export default function CoachSessionScreen(): React.JSX.Element {
  const router = useRouter();

  const activeRoleplaySession = useAppStore((s) => s.activeRoleplaySession);
  const roleplayMessages = useAppStore((s) => s.roleplayMessages);
  const roleplayLoading = useAppStore((s) => s.roleplayLoading);
  const coachInputError = useAppStore((s) => s.coachInputError);
  const lastRoleplayReview = useAppStore((s) => s.lastRoleplayReview);
  const roleplayEndpointNotice = useAppStore((s) => s.roleplayEndpointNotice);
  const roleplayFallbackNotice = useAppStore((s) => s.roleplayFallbackNotice);
  const knowledgeItems = useAppStore((s) => s.knowledgeItems);
  const favoriteReplies = useAppStore((s) => s.favoriteReplies);
  const activeEndpoint = useAppStore((s) => s.activeEndpoint);
  const activeEndpointHasApiKey = useAppStore((s) => s.activeEndpointHasApiKey);
  const channelDiagnostics = useAppStore((s) => s.channelDiagnostics);

  const startRoleplay = useAppStore((s) => s.startRoleplay);
  const sendRoleplayMessage = useAppStore((s) => s.sendRoleplayMessage);
  const clearCoachInputError = useAppStore((s) => s.clearCoachInputError);
  const finishRoleplay = useAppStore((s) => s.finishRoleplay);
  const selectKnowledge = useAppStore((s) => s.selectKnowledge);
  const toggleFavoriteReply = useAppStore((s) => s.toggleFavoriteReply);

  const [draft, setDraft] = useState('');
  const [originalDraft, setOriginalDraft] = useState<string | null>(null);
  const [goalExpanded, setGoalExpanded] = useState(true);
  const [localInputError, setLocalInputError] = useState<string | null>(null);
  const [noUtteranceCardVisible, setNoUtteranceCardVisible] = useState(false);
  const [endpointNoticeText, setEndpointNoticeText] = useState<string | null>(
    null
  );
  const composerInputRef = useRef<React.ComponentRef<typeof TextInput> | null>(
    null
  );

  const preset = useMemo(() => {
    if (!activeRoleplaySession?.presetId) return null;
    return (
      COACH_PRESETS.find((p) => p.id === activeRoleplaySession.presetId) ??
      null
    );
  }, [activeRoleplaySession?.presetId]);

  const focusId = typeof activeRoleplaySession?.context?.focusCardId === 'string'
    ? activeRoleplaySession.context.focusCardId : null;
  const focusedItem = knowledgeItems.find(item => item.id === focusId);

  const activeReview = lastRoleplayReview ?? activeRoleplaySession?.review ?? null;
  const isReviewed = Boolean(
    activeReview && activeRoleplaySession?.status === 'reviewed'
  );
  const userMessageCount = useMemo(
    () =>
      roleplayMessages.filter(
        (m) => m.role === 'user' && m.content.trim().length > 0
      ).length,
    [roleplayMessages]
  );
  const showNoUtteranceCard = Boolean(
    activeRoleplaySession &&
      !isReviewed &&
      noUtteranceCardVisible &&
      userMessageCount === 0
  );
  const resolvedEndpointNotice =
    endpointNoticeText ?? roleplayEndpointNotice ?? null;
  const resolvedFallbackNotice = !resolvedEndpointNotice
    ? roleplayFallbackNotice
    : null;

  const recommendedKnowledge = useMemo(() => {
    const recId =
      activeReview?.recommendedKnowledgeId ??
      focusId;
    if (!recId) return null;
    const found = knowledgeItems.find((k) => k.id === recId);
    return found
      ? { id: found.id, title: found.title, mastery: found.mastery }
      : null;
  }, [activeReview?.recommendedKnowledgeId, focusId, knowledgeItems]);

  const isOnlineReady = Boolean(
    channelDiagnostics
      ? channelDiagnostics.text.ready
      : activeEndpoint &&
          (!activeEndpoint.requiresApiKey || activeEndpointHasApiKey)
  );
  const isSessionOffline = Boolean(
    activeRoleplaySession?.isOffline || !isOnlineReady
  );

  const knowledgeById = useMemo(() => {
    const map = new Map<string, KnowledgeItem>();
    for (const item of knowledgeItems) {
      map.set(item.id, item);
    }
    return map;
  }, [knowledgeItems]);

  const handleBack = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.dismissTo('/(tabs)?channel=text' as Href);
    }
  };

  const draftCharCount = draft.trim().length;
  const excessCharCount = Math.max(
    0,
    draftCharCount - ROLEPLAY_MESSAGE_MAX_LENGTH
  );
  const remainingCharCount = Math.max(
    0,
    ROLEPLAY_MESSAGE_MAX_LENGTH - draftCharCount
  );
  const isNearLimit =
    draftCharCount >= NEAR_LIMIT_THRESHOLD && excessCharCount === 0;
  const isOverLimit = excessCharCount > 0;
  const showShortenAction =
    originalDraft !== null ||
    draftCharCount > SHORTEN_SUGGEST_THRESHOLD ||
    isOverLimit;
  const displayedInputError = isOverLimit
    ? `多了 ${excessCharCount} 个字，请先删减后再发送`
    : localInputError ?? coachInputError ?? null;

  const focusComposerInput = () => {
    setTimeout(() => {
      composerInputRef.current?.focus();
    }, 0);
  };

  const handleDraftChange = (nextText: string) => {
    setDraft(nextText);
    if (localInputError) {
      setLocalInputError(null);
    }
    if (coachInputError) {
      clearCoachInputError();
    }
  };

  const handleToggleShortenDraft = () => {
    if (originalDraft !== null) {
      setDraft(originalDraft);
      setOriginalDraft(null);
      setLocalInputError(null);
      if (coachInputError) clearCoachInputError();
      focusComposerInput();
      return;
    }
    const shortened = compressRoleplayDraft(draft);
    if (!shortened || shortened === draft.trim()) {
      return;
    }
    setOriginalDraft(draft);
    setDraft(shortened);
    setLocalInputError(null);
    if (coachInputError) clearCoachInputError();
    focusComposerInput();
  };

  const handleSend = async () => {
    if (roleplayLoading) return;
    const validation = validateRoleplayMessageInput(draft);
    if (!validation.ok) {
      if (validation.excessChars && validation.excessChars > 0) {
        setLocalInputError(
          `多了 ${validation.excessChars} 个字，请先删减后再发送`
        );
      } else {
        setLocalInputError(validation.error);
      }
      focusComposerInput();
      return;
    }

    setLocalInputError(null);
    setNoUtteranceCardVisible(false);
    const res = await sendRoleplayMessage(validation.cleaned);
    if (res !== null) {
      setDraft('');
      setOriginalDraft(null);
      setLocalInputError(null);
      if (res.endpointLockedNotice) {
        setEndpointNoticeText(res.endpointLockedNotice);
      }
    } else {
      // 发送失败或校验被拦截时完整保留草稿文本与输入焦点
      focusComposerInput();
    }
  };

  const handleFinish = async () => {
    if (roleplayLoading || !activeRoleplaySession) return;
    const res = await finishRoleplay();
    if (res?.endpointLockedNotice) {
      setEndpointNoticeText(res.endpointLockedNotice);
    }
    if (res?.noUserUtterance) {
      setNoUtteranceCardVisible(true);
    } else if (res) {
      setNoUtteranceCardVisible(false);
    }
  };

  const handleRestart = async () => {
    const targetPresetId = activeRoleplaySession?.presetId;
    if (focusId && focusedItem?.source !== 'builtin') {
      handleBack();
      return;
    }
    if (!targetPresetId) return;
    setDraft('');
    setOriginalDraft(null);
    setLocalInputError(null);
    clearCoachInputError();
    setNoUtteranceCardVisible(false);
    setEndpointNoticeText(null);
    await startRoleplay(targetPresetId, false, focusId);
  };

  const openVoice = async () => {
    if (roleplayLoading || !focusId) return;
    const target = await prepareSpokenReading(focusId, preset ? voiceScenarioForPreset(preset) : undefined);
    if (target) router.dismissTo(target as Href);
  };

  const goToVoice = focusId && !draft.trim() ? (
    <Pressable onPress={() => void openVoice()} accessibilityRole="button" accessibilityLabel="用本节发起语音练习"
      disabled={roleplayLoading}
      style={({pressed}) => [styles.voiceLink, pressed && {opacity:0.68}]}>
      <MicIcon size={17} color={PINE_GREEN}/>
      <Text style={styles.voiceText}>用本节练口语</Text>
      <Text style={styles.voiceDetail} numberOfLines={1}>新通话 · 不带入文字记录</Text>
    </Pressable>
  ) : null;

  const headerTitle =
    (activeRoleplaySession?.title ?? preset?.title ?? '文字角色扮演')
      .split('·')[0]
      ?.trim() ?? '文字角色扮演';

  return (
    <View style={styles.pageRoot}>
      {Platform.OS === 'web' ? (
        <View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            {
              backgroundImage:
                'radial-gradient(ellipse 88% 42% at 88% 6%, rgba(255,176,120,0.16) 0%, transparent 62%), radial-gradient(ellipse 86% 44% at 10% 8%, rgba(25,94,71,0.10) 0%, transparent 60%)',
            } as unknown as ViewStyle,
          ]}
        />
      ) : null}

      <ScreenShell
        maxWidthVariant="reading"
        style={styles.shellBg}
        footer={
          activeRoleplaySession && !isReviewed && !showNoUtteranceCard ? (
            <View style={styles.composerWrap}>
              {displayedInputError ? (
                <View
                  style={styles.composerErrorBar}
                  accessibilityRole="alert"
                  accessibilityLiveRegion="polite"
                >
                  <Text style={styles.composerErrorText}>
                    {displayedInputError}
                  </Text>
                </View>
              ) : null}

              <View style={styles.composerMetaRow}>
                <View style={styles.composerMetaLeft}>
                  {showShortenAction ? (
                    <Pressable
                      onPress={handleToggleShortenDraft}
                      disabled={roleplayLoading}
                      accessibilityRole="button"
                      accessibilityLabel={
                        originalDraft !== null
                          ? '恢复原稿'
                          : '试试精简版草稿'
                      }
                      style={({ pressed }) => [
                        styles.shortenPill,
                        originalDraft !== null && styles.shortenPillRestore,
                        pressed && styles.shortenPillPressed,
                      ]}
                    >
                      <SparkIcon
                        size={11}
                        color={
                          originalDraft !== null ? PINE_GREEN : '#C4521B'
                        }
                      />
                      <Text
                        style={[
                          styles.shortenPillText,
                          originalDraft !== null &&
                            styles.shortenPillTextRestore,
                        ]}
                      >
                        {originalDraft !== null ? '↩ 恢复原稿' : '试试精简版'}
                      </Text>
                    </Pressable>
                  ) : (
                    <Text style={styles.composerHelperText}>
                      发送失败自动保留原稿
                    </Text>
                  )}
                </View>

                <Text
                  style={[
                    styles.charCounterText,
                    isNearLimit && styles.charCounterWarn,
                    isOverLimit && styles.charCounterDanger,
                  ]}
                >
                  {isOverLimit
                    ? `${draftCharCount} / ${ROLEPLAY_MESSAGE_MAX_LENGTH}（超 ${excessCharCount} 字）`
                    : isNearLimit
                      ? `${draftCharCount} / ${ROLEPLAY_MESSAGE_MAX_LENGTH}（余 ${remainingCharCount} 字）`
                      : `${draftCharCount} / ${ROLEPLAY_MESSAGE_MAX_LENGTH}`}
                </Text>
              </View>

              <View
                style={[
                  styles.composerPillBox,
                  isOverLimit && styles.composerPillBoxError,
                ]}
              >
                <TextInput
                  ref={composerInputRef}
                  value={draft}
                  onChangeText={handleDraftChange}
                  placeholder="输入你的真实回复，练出松弛感…"
                  placeholderTextColor="#8B9691"
                  multiline
                  style={styles.composerInput}
                  returnKeyType="send"
                  onSubmitEditing={() => void handleSend()}
                  editable={!roleplayLoading}
                  accessibilityLabel="输入角色扮演回复"
                />
                <Pressable
                  onPress={() => void handleSend()}
                  disabled={roleplayLoading || draftCharCount === 0}
                  accessibilityRole="button"
                  accessibilityLabel="发送回复"
                  style={({ pressed }) => [
                    styles.sendCircleBtn,
                    Platform.OS === 'web'
                      ? ({
                          backgroundImage:
                            'linear-gradient(135deg, #F07F45, #E06226)',
                          boxShadow: '0 5px 14px rgba(228,105,45,0.30)',
                        } as unknown as ViewStyle)
                      : null,
                    (roleplayLoading || draftCharCount === 0) &&
                      styles.sendBtnDisabled,
                    isOverLimit && styles.sendBtnOverLimit,
                    pressed && styles.sendBtnPressed,
                  ]}
                >
                  {roleplayLoading ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <SendPlaneIcon size={15} color="#FFFFFF" />
                  )}
                </Pressable>
              </View>
            </View>
          ) : undefined
        }
      >
        {/* 1A / 6A 统一丝绸顶栏 */}
        <View style={styles.dawnTopBar}>
          <View style={styles.dawnTopLeft}>
            <Pressable
              onPress={handleBack}
              accessibilityRole="button"
              accessibilityLabel="返回对话"
              hitSlop={6}
              style={({ pressed }) => [
                styles.silkCircleBtn,
                pressed && styles.tactilePressed,
              ]}
            >
              <BackIcon size={16} color={DAWN_INK} />
            </Pressable>

            <View style={styles.dawnTopTitleRow}>
              <Text style={styles.dawnTopTitle} numberOfLines={1}>
                {headerTitle}
              </Text>
              <View style={styles.channelChip}>
                <View
                  style={[
                    styles.channelChipDot,
                    {
                      backgroundColor: isSessionOffline
                        ? '#6B7772'
                        : PINE_GREEN,
                    },
                  ]}
                />
                <Text style={styles.channelChipText}>
                  {isSessionOffline ? '本机' : '在线'}
                </Text>
              </View>
            </View>
          </View>

          {activeRoleplaySession ? (
            isReviewed ? (
              <View style={styles.reviewedTopPill}>
                <Text style={styles.reviewedTopPillText}>
                  {activeReview?.source === 'ai' ? 'AI 已复盘' : '已复盘'}
                </Text>
              </View>
            ) : showNoUtteranceCard ? (
              <View style={styles.reviewedTopPill}>
                <Text style={styles.reviewedTopPillText}>未计分</Text>
              </View>
            ) : (
              <Pressable
                onPress={() => void handleFinish()}
                disabled={roleplayLoading}
                accessibilityRole="button"
                accessibilityLabel="结束复盘"
                style={({ pressed }) => [
                  styles.finishPillBtn,
                  pressed && styles.tactilePressed,
                ]}
              >
                <Text style={styles.finishPillText}>结束复盘</Text>
              </Pressable>
            )
          ) : null}
        </View>

      {!activeRoleplaySession ? (
        <PaperCard style={styles.emptyCard}>
          <Text style={styles.emptyTitle}>选择一个场景开始文字对练</Text>
          <Text style={styles.emptyDesc}>
            从对话页选择一本书，或挑一个想练习的场景。
          </Text>
          <PrimaryButton
            label={
              preset ? `立即体验：${preset.title}` : '返回对话页选择场景'
            }
            loading={roleplayLoading}
            onPress={() => {
              if (preset) {
                void startRoleplay(preset.id);
              } else {
                router.dismissTo('/(tabs)?channel=text' as Href);
              }
            }}
          />
        </PaperCard>
      ) : isReviewed && activeReview ? (
        <View style={styles.sessionBody}>
          {resolvedEndpointNotice ? (
            <View style={styles.endpointLockStrip}>
              <ShieldIcon size={14} color="#2D7050" />
              <Text style={styles.endpointLockText} numberOfLines={2}>
                {resolvedEndpointNotice}
              </Text>
            </View>
          ) : null}
          <ReviewCard
            review={activeReview}
            badgeLabel="AI 对话复盘"
            recommendedKnowledge={recommendedKnowledge}
            onOpenKnowledge={(id) => {
              selectKnowledge(id);
              router.push(`/knowledge/${id}` as Href);
            }}
            onStartQuiz={(id) => {
              selectKnowledge(id);
              router.push({ pathname: '/quiz', params: { kbId: id } } as Href);
            }}
            onRestart={() => void handleRestart()}
            restartLabel={focusId && focusedItem?.source !== 'builtin' ? '返回选择练习' : '再来一轮'}
          />
          {goToVoice}
        </View>
      ) : showNoUtteranceCard ? (
        <PaperCard variant="subtle" style={styles.noUtteranceCard}>
          <View style={styles.noUtteranceHead}>
            <Badge label="未计分" tone="neutral" />
            <Text style={styles.noUtteranceTitle}>尚未发出有效发言</Text>
          </View>
          <Text style={styles.noUtteranceDesc}>
            你还没有发出有效发言，本次结束不计能力分、经验值与连胜。
          </Text>
          <View style={styles.noUtteranceActions}>
            <PrimaryButton
              label="继续练习"
              fullWidth={false}
              style={styles.noUtteranceActionBtn}
              onPress={() => setNoUtteranceCardVisible(false)}
            />
            <SecondaryButton
              label="返回对话页"
              fullWidth={false}
              style={styles.noUtteranceActionBtn}
              onPress={() => router.dismissTo('/(tabs)?channel=text' as Href)}
            />
          </View>
        </PaperCard>
      ) : (
        <View style={styles.sessionBody}>
          <Pressable
            onPress={() => setGoalExpanded((prev) => !prev)}
            accessibilityRole="button"
            accessibilityState={{ expanded: goalExpanded }}
            style={styles.contextPaper}
          >
            <View style={styles.contextHeaderRow}>
              <View style={styles.goalKickerRow}>
                <SparkIcon size={12} color={PINE_GREEN} />
                <Text style={styles.goalKickerText}>本场练习目标</Text>
              </View>
              <Text style={styles.goalToggleHint}>
                {goalExpanded ? '收起 ▴' : '展开 ▾'}
              </Text>
            </View>
            {goalExpanded ? (
              <Text style={styles.contextGoal}>
                {focusedItem ? `《${focusedItem.bookTitle ?? focusedItem.title}》 · ${focusedItem.chapterTitle ?? focusedItem.title}\n` : ''}
                {preset?.userGoal ?? (focusId ? '用自己的话讲一个原文中的细节，再谈谈你的理解。' : null) ??
                  (!isSessionOffline && activeEndpoint
                    ? `${activeEndpoint.name} · ${activeEndpoint.model}`
                    : '在低压力对话里自然表达，结束后点右上「结束复盘」获取评分。')}
              </Text>
            ) : null}
          </Pressable>
          {goToVoice}

          {resolvedEndpointNotice ? (
            <View style={styles.endpointLockStrip}>
              <ShieldIcon size={14} color="#2D7050" />
              <Text style={styles.endpointLockText} numberOfLines={2}>
                {resolvedEndpointNotice}
              </Text>
            </View>
          ) : resolvedFallbackNotice && !showNoUtteranceCard ? (
            <View style={styles.endpointLockStrip}>
              <ShieldIcon size={14} color={colors.text.secondary} />
              <Text style={styles.endpointFallbackText} numberOfLines={2}>
                {resolvedFallbackNotice}
              </Text>
            </View>
          ) : null}

          <View style={styles.chatStream}>
            {roleplayMessages.map((msg) => {
              const isUser = msg.role === 'user';
              const meta = !isUser
                ? parseAssistantMessageMeta(msg.structured)
                : null;
              const isOfflineReply = Boolean(
                !isUser &&
                  (meta?.source === 'offline_rule' ||
                    Boolean(meta?.fallbackReason) ||
                    (meta?.source === null && isSessionOffline))
              );
              const isAiReply = Boolean(!isUser && meta?.source === 'ai');
              const citedItems = !isUser && meta
                ? meta.citedKnowledgeIds
                    .map((id) => knowledgeById.get(id))
                    .filter((item): item is KnowledgeItem => Boolean(item))
                : [];
              const isFavorited =
                !isUser &&
                favoriteReplies.some(
                  (fav) =>
                    fav.source === 'roleplay' &&
                    fav.text === msg.content.trim()
                );

              return (
                <View
                  key={msg.id}
                  style={[
                    styles.chatBubble,
                    isUser
                      ? [
                          styles.chatBubbleUser,
                          Platform.OS === 'web'
                            ? ({
                                backgroundImage:
                                  'linear-gradient(145deg, #1E634C, #164838)',
                                boxShadow:
                                  '0 6px 16px rgba(24,66,55,0.18)',
                              } as unknown as ViewStyle)
                            : null,
                        ]
                      : styles.chatBubbleAssistant,
                  ]}
                >
                  {!isUser ? (
                    <View style={styles.msgHeaderRow}>
                      <View style={styles.msgSourceRow}>
                        {isAiReply ? (
                          <Badge
                            label="AI 模型回复"
                            tone="sage"
                            icon={<SparkIcon size={11} color="#2D7050" />}
                          />
                        ) : isOfflineReply ? (
                          <Badge
                            label="历史本地记录"
                            tone="neutral"
                          />
                        ) : (
                          <Badge label="晴语" tone="warm" />
                        )}
                      </View>
                      <Pressable
                        onPress={() =>
                          toggleFavoriteReply({
                            source: 'roleplay',
                            topicLabel: headerTitle,
                            text: msg.content,
                            cardId: citedItems[0]?.id,
                          })
                        }
                        accessibilityRole="button"
                        accessibilityLabel={
                          isFavorited ? '取消收藏这条教练回复' : '收藏这条教练回复'
                        }
                        accessibilityState={{ selected: isFavorited }}
                        style={({ pressed }) => [
                          styles.favPillBtn,
                          isFavorited && styles.favPillBtnActive,
                          pressed && styles.favPillBtnPressed,
                        ]}
                      >
                        <BookmarkIcon
                          size={12}
                          filled={isFavorited}
                          color={
                            isFavorited
                              ? '#DB570E'
                              : colors.text.secondary
                          }
                        />
                        <Text
                          style={[
                            styles.favPillText,
                            isFavorited && styles.favPillTextActive,
                          ]}
                        >
                          {isFavorited ? '已收藏' : '收藏'}
                        </Text>
                      </Pressable>
                    </View>
                  ) : null}

                  <Text
                    style={[
                      styles.chatBubbleText,
                      isUser && styles.chatBubbleTextUser,
                    ]}
                  >
                    {msg.content}
                  </Text>

                  {!isUser && meta?.fallbackReason ? (
                    <View style={styles.fallbackNotice}>
                      <Text style={styles.fallbackNoticeText}>
                        已回退本地规则：{meta.fallbackReason}
                      </Text>
                    </View>
                  ) : null}

                  {!isUser && citedItems.length > 0 ? (
                    <View style={styles.citationBlock}>
                      <Text style={styles.citationLabel}>参考知识卡</Text>
                      <View style={styles.citationRow}>
                        {citedItems.map((kb) => (
                          <Pressable
                            key={kb.id}
                            onPress={() => {
                              selectKnowledge(kb.id);
                              router.push(`/knowledge/${kb.id}` as Href);
                            }}
                            accessibilityRole="button"
                            accessibilityLabel={`查看知识卡 ${kb.title}`}
                            style={({ pressed }) => [
                              styles.citationPill,
                              pressed && styles.citationPillPressed,
                            ]}
                          >
                            <LinkBookIcon
                              size={12}
                              color={colors.brand.primaryDeep}
                            />
                            <Text
                              style={styles.citationPillText}
                              numberOfLines={1}
                            >
                              《{kb.title}》
                            </Text>
                          </Pressable>
                        ))}
                      </View>
                    </View>
                  ) : null}
                </View>
              );
            })}
            {roleplayLoading ? (
              <View style={[styles.chatBubble, styles.chatBubbleAssistant]}>
                <TypingWaveDots />
              </View>
            ) : null}
          </View>
        </View>
      )}
    </ScreenShell>
    </View>
  );
}

const styles = StyleSheet.create({
  pageRoot: {
    flex: 1,
    backgroundColor: '#FAF8F4',
  },
  shellBg: {
    backgroundColor: 'transparent',
  },
  tactilePressed: {
    opacity: 0.78,
  },
  dawnTopBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingTop: 2,
    paddingBottom: 10,
  },
  dawnTopLeft: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
  },
  silkCircleBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'rgba(24, 66, 55, 0.09)',
    backgroundColor: 'rgba(255, 255, 255, 0.90)',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    shadowColor: '#18211E',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.05,
    shadowRadius: 8,
    elevation: 2,
  },
  dawnTopTitleRow: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  dawnTopTitle: {
    fontFamily: DAWN_TITLE_FONT,
    fontSize: 16.5,
    fontWeight: '700',
    color: DAWN_INK,
    flexShrink: 1,
  },
  channelChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 2.5,
    borderRadius: radius.pill,
    backgroundColor: '#E8F4EF',
    flexShrink: 0,
  },
  channelChipDot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
  },
  channelChipText: {
    fontSize: 10,
    fontWeight: '600',
    color: PINE_GREEN,
  },
  finishPillBtn: {
    height: 30,
    paddingHorizontal: 11,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: 'rgba(228, 105, 45, 0.28)',
    backgroundColor: '#FFF1E7',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  finishPillText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#C4521B',
  },
  reviewedTopPill: {
    height: 28,
    paddingHorizontal: 10,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: 'rgba(25, 94, 71, 0.20)',
    backgroundColor: '#E8F4EF',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  reviewedTopPillText: {
    fontSize: 11,
    fontWeight: '700',
    color: PINE_GREEN,
  },
  emptyCard: {
    gap: 12,
    marginTop: 8,
    borderRadius: 22,
    backgroundColor: 'rgba(255, 255, 255, 0.92)',
    borderColor: 'rgba(24, 66, 55, 0.08)',
  },
  emptyTitle: {
    fontFamily: DAWN_TITLE_FONT,
    fontSize: 18,
    fontWeight: '700',
    color: DAWN_INK,
  },
  emptyDesc: {
    fontSize: 13,
    lineHeight: 20,
    color: '#5A6762',
    marginBottom: 4,
  },
  sessionBody: {
    gap: 12,
  },
  endpointLockStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 13,
    backgroundColor: '#E8F4EF',
    borderWidth: 1,
    borderColor: 'rgba(25, 94, 71, 0.18)',
  },
  endpointLockText: {
    flex: 1,
    fontSize: 11.5,
    lineHeight: 17,
    color: PINE_GREEN,
    fontWeight: '500',
  },
  endpointFallbackText: {
    flex: 1,
    fontSize: 11.5,
    lineHeight: 17,
    color: '#5A6762',
  },
  noUtteranceCard: {
    gap: 12,
    marginTop: 8,
    borderRadius: 22,
    backgroundColor: 'rgba(255, 255, 255, 0.92)',
  },
  noUtteranceHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  noUtteranceTitle: {
    fontFamily: DAWN_TITLE_FONT,
    fontSize: 16.5,
    fontWeight: '700',
    color: DAWN_INK,
  },
  noUtteranceDesc: {
    fontSize: 13.5,
    lineHeight: 21,
    color: '#5A6762',
  },
  noUtteranceActions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 4,
  },
  noUtteranceActionBtn: {
    flex: 1,
  },
  voiceLink:{minHeight:47, flexDirection:'row',alignItems:'center',gap:7,paddingHorizontal:14,backgroundColor:'#E6F1E9',borderRadius:16},
  voiceText:{fontSize:14,fontWeight:'600',color:PINE_GREEN},
  voiceDetail:{fontSize:12,color:'#4C695D',flex:1,textAlign:'right'},
  contextPaper: {
    backgroundColor: 'rgba(255, 255, 255, 0.88)',
    borderWidth: 1,
    borderColor: 'rgba(24, 66, 55, 0.08)',
    borderRadius: 16,
    paddingHorizontal: 13,
    paddingVertical: 10,
    gap: 5,
    shadowColor: '#18211E',
    shadowOffset: { width: 0, height: 5 },
    shadowOpacity: 0.04,
    shadowRadius: 14,
    elevation: 2,
  },
  contextHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  goalKickerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  goalKickerText: {
    fontSize: 11,
    fontWeight: '700',
    color: PINE_GREEN,
  },
  goalToggleHint: {
    fontSize: 10.5,
    fontWeight: '600',
    color: '#7A8580',
  },
  contextGoal: {
    fontSize: 12,
    lineHeight: 19,
    color: '#46524D',
  },
  chatStream: {
    gap: 11,
    paddingBottom: 28,
  },
  chatBubble: {
    maxWidth: '90%',
    paddingHorizontal: 13,
    paddingVertical: 11,
    borderRadius: 18,
  },
  chatBubbleAssistant: {
    alignSelf: 'flex-start',
    width: '92%',
    backgroundColor: 'rgba(255, 255, 255, 0.94)',
    borderWidth: 1,
    borderColor: 'rgba(24, 66, 55, 0.08)',
    borderBottomLeftRadius: 5,
    gap: 8,
    shadowColor: '#18211E',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.05,
    shadowRadius: 16,
    elevation: 2,
  },
  chatBubbleUser: {
    alignSelf: 'flex-end',
    maxWidth: '84%',
    backgroundColor: PINE_GREEN,
    borderBottomRightRadius: 5,
    shadowColor: '#184237',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.16,
    shadowRadius: 14,
    elevation: 3,
  },
  msgHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  msgSourceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    flex: 1,
    minWidth: 0,
  },
  favPillBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3.5,
    borderRadius: radius.pill,
    backgroundColor: '#F6F3EC',
    borderWidth: 1,
    borderColor: 'rgba(24, 66, 55, 0.09)',
    flexShrink: 0,
  },
  favPillBtnActive: {
    backgroundColor: '#FFF1E7',
    borderColor: 'rgba(228, 105, 45, 0.30)',
  },
  favPillBtnPressed: {
    opacity: 0.78,
  },
  favPillText: {
    fontSize: 10.5,
    fontWeight: '600',
    color: '#5E6A65',
  },
  favPillTextActive: {
    color: '#D1571E',
  },
  fallbackNotice: {
    backgroundColor: '#F4F1EA',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: 'rgba(24, 66, 55, 0.08)',
  },
  fallbackNoticeText: {
    fontSize: 11,
    lineHeight: 16,
    color: '#5A6762',
  },
  citationBlock: {
    paddingTop: 7,
    borderTopWidth: 1,
    borderTopColor: 'rgba(24, 66, 55, 0.06)',
    gap: 6,
  },
  citationLabel: {
    fontSize: 10.5,
    fontWeight: '600',
    color: '#7A8580',
  },
  citationRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  citationPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: radius.pill,
    backgroundColor: '#F3F8F5',
    borderWidth: 1,
    borderColor: 'rgba(25, 94, 71, 0.16)',
    maxWidth: '100%',
  },
  citationPillPressed: {
    backgroundColor: '#E8F4EF',
  },
  citationPillText: {
    fontSize: 11,
    fontWeight: '600',
    color: PINE_GREEN,
    flexShrink: 1,
  },
  chatBubbleText: {
    fontSize: 13.5,
    lineHeight: 21,
    color: '#1F2825',
  },
  chatBubbleTextUser: {
    color: '#FFFFFF',
  },
  typingDotsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingVertical: 4,
    paddingHorizontal: 2,
  },
  typingDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: PINE_GREEN,
  },
  composerWrap: {
    width: '100%',
    maxWidth: 760,
    alignSelf: 'center',
    paddingHorizontal: 14,
    paddingTop: 6,
    paddingBottom: 12,
    gap: 6,
  },
  composerErrorBar: {
    backgroundColor: '#FDEEE9',
    borderWidth: 1,
    borderColor: 'rgba(196, 65, 36, 0.28)',
    borderRadius: 11,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  composerErrorText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: '#A8351C',
    lineHeight: 17,
  },
  composerMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    minHeight: 22,
    paddingHorizontal: 2,
  },
  composerMetaLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 1,
  },
  composerHelperText: {
    fontSize: 10.5,
    color: '#84908B',
  },
  shortenPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 3.5,
    borderRadius: radius.pill,
    backgroundColor: '#FFF1E7',
    borderWidth: 1,
    borderColor: 'rgba(228, 105, 45, 0.28)',
  },
  shortenPillRestore: {
    backgroundColor: '#E8F4EF',
    borderColor: 'rgba(25, 94, 71, 0.25)',
  },
  shortenPillPressed: {
    opacity: 0.78,
  },
  shortenPillText: {
    fontSize: 10.5,
    fontWeight: '700',
    color: '#C4521B',
  },
  shortenPillTextRestore: {
    color: PINE_GREEN,
  },
  charCounterText: {
    fontSize: 10.5,
    fontWeight: '600',
    color: '#7E8A85',
    fontVariant: ['tabular-nums'],
    flexShrink: 0,
  },
  charCounterWarn: {
    color: '#B85A0E',
    fontWeight: '700',
  },
  charCounterDanger: {
    color: '#C23A22',
    fontWeight: '700',
  },
  composerPillBox: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
    width: '100%',
    backgroundColor: 'rgba(255, 255, 255, 0.96)',
    borderWidth: 1,
    borderColor: 'rgba(24, 66, 55, 0.12)',
    borderRadius: 22,
    paddingLeft: 13,
    paddingRight: 6,
    paddingVertical: 5,
    shadowColor: '#18211E',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.06,
    shadowRadius: 20,
    elevation: 4,
  },
  composerPillBoxError: {
    borderColor: '#D2492A',
    backgroundColor: '#FFFDFC',
  },
  composerInput: {
    flex: 1,
    minHeight: 34,
    maxHeight: 96,
    paddingVertical: 7,
    fontSize: 13,
    lineHeight: 19,
    color: DAWN_INK,
    ...(Platform.OS === 'web'
      ? ({ outlineStyle: 'none', scrollbarWidth: 'none' } as Record<string, unknown>)
      : {}),
  },
  sendCircleBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: DAWN_ORANGE,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  sendBtnDisabled: {
    opacity: 0.42,
  },
  sendBtnOverLimit: {
    backgroundColor: '#B85B38',
    opacity: 0.85,
  },
  sendBtnPressed: {
    opacity: 0.82,
  },
});
