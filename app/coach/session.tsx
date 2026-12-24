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
  useAppTheme,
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
import {
  radius,
  resolveTouchHitSlop,
  typography,
  type AppSurfacePalette,
} from '../../src/theme/tokens';

const NEAR_LIMIT_THRESHOLD = 1800;
const SHORTEN_SUGGEST_THRESHOLD = 120;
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

function TypingWaveDots({ dotColor }: { dotColor: string }): React.JSX.Element {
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
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 4, paddingHorizontal: 2 }}>
      {[dot1, dot2, dot3].map((anim, idx) => (
        <Animated.View
          key={idx}
          style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: dotColor, opacity: anim }}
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
  const { palette, isDark } = useAppTheme();
  const styles = useMemo(() => createStyles(palette, isDark), [palette, isDark]);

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
      <MicIcon size={17} color={palette.pine}/>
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
              backgroundImage: isDark
                ? 'radial-gradient(ellipse 88% 42% at 88% 6%, rgba(90,152,255,0.16) 0%, transparent 62%), radial-gradient(ellipse 86% 44% at 10% 8%, rgba(76,224,168,0.14) 0%, transparent 60%)'
                : 'radial-gradient(ellipse 88% 42% at 88% 6%, rgba(255,176,120,0.16) 0%, transparent 62%), radial-gradient(ellipse 86% 44% at 10% 8%, rgba(25,94,71,0.10) 0%, transparent 60%)',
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
                      hitSlop={resolveTouchHitSlop(28)}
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
                        size={12}
                        color={
                          originalDraft !== null
                            ? palette.pine
                            : (isDark ? palette.warm : palette.warmDeep)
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
                  placeholderTextColor={palette.subtle}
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
                  hitSlop={resolveTouchHitSlop(38)}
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
                    <SendPlaneIcon size={16} color="#FFFFFF" />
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
              hitSlop={resolveTouchHitSlop(36)}
              style={({ pressed }) => [
                styles.silkCircleBtn,
                pressed && styles.tactilePressed,
              ]}
            >
              <BackIcon size={16} color={palette.ink} />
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
                        ? palette.subtle
                        : palette.pine,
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
                hitSlop={resolveTouchHitSlop(34)}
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
              <ShieldIcon size={14} color={palette.pine} />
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
                <SparkIcon size={13} color={palette.pine} />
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
              <ShieldIcon size={14} color={palette.pine} />
              <Text style={styles.endpointLockText} numberOfLines={2}>
                {resolvedEndpointNotice}
              </Text>
            </View>
          ) : resolvedFallbackNotice && !showNoUtteranceCard ? (
            <View style={styles.endpointLockStrip}>
              <ShieldIcon size={14} color={palette.muted} />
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
                                backgroundImage: isDark
                                  ? 'linear-gradient(145deg, #1E7E60, #165B45)'
                                  : 'linear-gradient(145deg, #1E634C, #164838)',
                                boxShadow: isDark
                                  ? '0 8px 22px rgba(0, 0, 0, 0.34), inset 0 1px 0 rgba(76, 224, 168, 0.25)'
                                  : '0 6px 16px rgba(24,66,55,0.18)',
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
                            icon={<SparkIcon size={12} color={palette.pine} />}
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
                        hitSlop={resolveTouchHitSlop(28)}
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
                              ? (isDark ? palette.warm : palette.warmDeep)
                              : palette.muted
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
                            hitSlop={resolveTouchHitSlop(32)}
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
                              color={palette.pine}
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
                <TypingWaveDots dotColor={palette.pine} />
              </View>
            ) : null}
          </View>
        </View>
      )}
    </ScreenShell>
    </View>
  );
}

function createStyles(palette: AppSurfacePalette, isDark: boolean) {
  const warmAccentText = isDark ? palette.warm : palette.warmDeep;
  const primarySolid = isDark ? '#18755A' : palette.pine;
  const dangerText = isDark ? '#FF9A85' : '#A8351C';
  const glassShadow = Platform.OS === 'web'
    ? ({
        boxShadow: isDark
          ? '0 10px 26px rgba(0, 0, 0, 0.34), inset 0 1px 0 rgba(255, 255, 255, 0.14)'
          : '0 4px 16px rgba(25, 74, 59, 0.05), inset 0 1px 0 rgba(255, 255, 255, 0.86)',
      } as object)
    : null;

  return StyleSheet.create({
    pageRoot: {
      flex: 1,
      backgroundColor: palette.canvas,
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
      paddingTop: 4,
      paddingBottom: 12,
    },
    dawnTopLeft: {
      flex: 1,
      minWidth: 0,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
    },
    silkCircleBtn: {
      width: 36,
      height: 36,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: palette.hairline,
      backgroundColor: palette.surfaceTranslucent,
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
      ...glassShadow,
    },
    dawnTopTitleRow: {
      flex: 1,
      minWidth: 0,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    dawnTopTitle: {
      fontFamily: DAWN_TITLE_FONT,
      fontSize: 17,
      fontWeight: '700',
      color: palette.ink,
      flexShrink: 1,
    },
    channelChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: radius.pill,
      backgroundColor: palette.pineSoft,
      borderWidth: 1,
      borderColor: palette.pineBorder,
      flexShrink: 0,
    },
    channelChipDot: {
      width: 6,
      height: 6,
      borderRadius: 3,
    },
    channelChipText: {
      fontSize: 12,
      fontWeight: '600',
      color: palette.pine,
    },
    finishPillBtn: {
      minHeight: 34,
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: radius.pill,
      borderWidth: 1,
      borderColor: palette.warmBorder,
      backgroundColor: palette.warmSoft,
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
    },
    finishPillText: {
      fontSize: 12,
      fontWeight: '700',
      color: warmAccentText,
    },
    reviewedTopPill: {
      minHeight: 32,
      paddingHorizontal: 12,
      borderRadius: radius.pill,
      borderWidth: 1,
      borderColor: palette.pineBorder,
      backgroundColor: palette.pineSoft,
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
    },
    reviewedTopPillText: {
      fontSize: 12,
      fontWeight: '700',
      color: palette.pine,
    },
    emptyCard: {
      gap: 12,
      marginTop: 8,
      borderRadius: 22,
      backgroundColor: palette.surfaceTranslucent,
      borderColor: palette.hairline,
    },
    emptyTitle: {
      fontFamily: DAWN_TITLE_FONT,
      fontSize: 18,
      fontWeight: '700',
      color: palette.ink,
    },
    emptyDesc: {
      fontSize: 13,
      lineHeight: 20,
      color: palette.muted,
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
      borderRadius: 14,
      backgroundColor: palette.pineSoft,
      borderWidth: 1,
      borderColor: palette.pineBorder,
    },
    endpointLockText: {
      flex: 1,
      fontSize: 12,
      lineHeight: 18,
      color: palette.pine,
      fontWeight: '600',
    },
    endpointFallbackText: {
      flex: 1,
      fontSize: 12,
      lineHeight: 18,
      color: palette.muted,
    },
    noUtteranceCard: {
      gap: 12,
      marginTop: 8,
      borderRadius: 22,
      backgroundColor: palette.surfaceTranslucent,
      borderColor: palette.hairline,
    },
    noUtteranceHead: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    noUtteranceTitle: {
      fontFamily: DAWN_TITLE_FONT,
      fontSize: 17,
      fontWeight: '700',
      color: palette.ink,
    },
    noUtteranceDesc: {
      fontSize: 14,
      lineHeight: 22,
      color: palette.muted,
    },
    noUtteranceActions: {
      flexDirection: 'row',
      gap: 12,
      marginTop: 4,
    },
    noUtteranceActionBtn: {
      flex: 1,
    },
    voiceLink: {
      minHeight: 48,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingHorizontal: 14,
      backgroundColor: palette.pineSoft,
      borderWidth: 1,
      borderColor: palette.pineBorder,
      borderRadius: 16,
    },
    voiceText: { fontSize: 14, fontWeight: '700', color: palette.pine },
    voiceDetail: { fontSize: 12, color: palette.muted, flex: 1, textAlign: 'right' },
    contextPaper: {
      backgroundColor: palette.surfaceTranslucent,
      borderWidth: 1,
      borderColor: palette.hairline,
      borderRadius: 18,
      paddingHorizontal: 14,
      paddingVertical: 12,
      gap: 6,
      ...glassShadow,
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
      gap: 6,
    },
    goalKickerText: {
      fontSize: 12,
      fontWeight: '700',
      color: palette.pine,
    },
    goalToggleHint: {
      fontSize: 12,
      fontWeight: '600',
      color: palette.muted,
    },
    contextGoal: {
      fontSize: 13,
      lineHeight: 20,
      color: palette.muted,
    },
    chatStream: {
      gap: 12,
      paddingBottom: 28,
    },
    chatBubble: {
      maxWidth: '90%',
      paddingHorizontal: 14,
      paddingVertical: 12,
      borderRadius: 18,
    },
    chatBubbleAssistant: {
      alignSelf: 'flex-start',
      width: '92%',
      backgroundColor: palette.surfaceTranslucent,
      borderWidth: 1,
      borderColor: palette.hairline,
      borderBottomLeftRadius: 6,
      gap: 8,
      ...glassShadow,
    },
    chatBubbleUser: {
      alignSelf: 'flex-end',
      maxWidth: '84%',
      backgroundColor: primarySolid,
      borderWidth: isDark ? 1 : 0,
      borderColor: palette.pineBorder,
      borderBottomRightRadius: 6,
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
      paddingHorizontal: 10,
      paddingVertical: 4,
      minHeight: 28,
      borderRadius: radius.pill,
      backgroundColor: palette.surfaceSubtle,
      borderWidth: 1,
      borderColor: palette.hairline,
      flexShrink: 0,
    },
    favPillBtnActive: {
      backgroundColor: palette.warmSoft,
      borderColor: palette.warmBorder,
    },
    favPillBtnPressed: {
      opacity: 0.78,
    },
    favPillText: {
      fontSize: 12,
      fontWeight: '600',
      color: palette.muted,
    },
    favPillTextActive: {
      color: warmAccentText,
    },
    fallbackNotice: {
      backgroundColor: palette.surfaceSubtle,
      borderRadius: 10,
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderWidth: 1,
      borderColor: palette.hairline,
    },
    fallbackNoticeText: {
      fontSize: 12,
      lineHeight: 18,
      color: palette.muted,
    },
    citationBlock: {
      paddingTop: 8,
      borderTopWidth: 1,
      borderTopColor: palette.hairline,
      gap: 6,
    },
    citationLabel: {
      fontSize: 12,
      fontWeight: '600',
      color: palette.muted,
    },
    citationRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
    },
    citationPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 10,
      paddingVertical: 6,
      minHeight: 32,
      borderRadius: radius.pill,
      backgroundColor: palette.pineSoft,
      borderWidth: 1,
      borderColor: palette.pineBorder,
      maxWidth: '100%',
    },
    citationPillPressed: {
      opacity: 0.78,
    },
    citationPillText: {
      fontSize: 12,
      fontWeight: '600',
      color: palette.pine,
      flexShrink: 1,
    },
    chatBubbleText: {
      fontSize: 14,
      lineHeight: 22,
      color: palette.ink,
    },
    chatBubbleTextUser: {
      color: '#FFFFFF',
    },
    composerWrap: {
      width: '100%',
      maxWidth: 760,
      alignSelf: 'center',
      paddingHorizontal: 16,
      paddingTop: 8,
      paddingBottom: 12,
      gap: 8,
    },
    composerErrorBar: {
      backgroundColor: isDark ? 'rgba(255, 118, 92, 0.16)' : '#FDEEE9',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(255, 138, 112, 0.34)' : 'rgba(196, 65, 36, 0.28)',
      borderRadius: 12,
      paddingHorizontal: 12,
      paddingVertical: 8,
    },
    composerErrorText: {
      fontSize: 12,
      fontWeight: '600',
      color: dangerText,
      lineHeight: 18,
    },
    composerMetaRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
      minHeight: 24,
      paddingHorizontal: 2,
    },
    composerMetaLeft: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      flexShrink: 1,
    },
    composerHelperText: {
      fontSize: 12,
      color: palette.subtle,
    },
    shortenPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 10,
      paddingVertical: 4,
      minHeight: 28,
      borderRadius: radius.pill,
      backgroundColor: palette.warmSoft,
      borderWidth: 1,
      borderColor: palette.warmBorder,
    },
    shortenPillRestore: {
      backgroundColor: palette.pineSoft,
      borderColor: palette.pineBorder,
    },
    shortenPillPressed: {
      opacity: 0.78,
    },
    shortenPillText: {
      fontSize: 12,
      fontWeight: '700',
      color: warmAccentText,
    },
    shortenPillTextRestore: {
      color: palette.pine,
    },
    charCounterText: {
      fontSize: 12,
      fontWeight: '600',
      color: palette.subtle,
      fontVariant: ['tabular-nums'],
      flexShrink: 0,
    },
    charCounterWarn: {
      color: isDark ? palette.warm : '#B85A0E',
      fontWeight: '700',
    },
    charCounterDanger: {
      color: dangerText,
      fontWeight: '700',
    },
    composerPillBox: {
      flexDirection: 'row',
      alignItems: 'flex-end',
      gap: 8,
      width: '100%',
      backgroundColor: isDark ? palette.surfaceElevated : 'rgba(255, 255, 255, 0.96)',
      borderWidth: 1,
      borderColor: palette.hairlineStrong,
      borderRadius: 24,
      paddingLeft: 14,
      paddingRight: 6,
      paddingVertical: 6,
      ...glassShadow,
    },
    composerPillBoxError: {
      borderColor: dangerText,
    },
    composerInput: {
      flex: 1,
      minHeight: 38,
      maxHeight: 104,
      paddingVertical: 8,
      fontSize: 14,
      lineHeight: 20,
      color: palette.ink,
      ...(Platform.OS === 'web'
        ? ({ outlineStyle: 'none', scrollbarWidth: 'none' } as Record<string, unknown>)
        : {}),
    },
    sendCircleBtn: {
      width: 38,
      height: 38,
      borderRadius: 19,
      backgroundColor: palette.warm,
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
}
