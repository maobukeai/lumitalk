import { prepareSpokenReading } from '../../src/state/prepareSpokenReading';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useLocalSearchParams, useRouter, type Href } from 'expo-router';
import type { GenerateDynamicScenarioTurnResult } from '../../src/application';
import {
  Badge,
  CheckIcon,
  ChevronIcon,
  MicIcon,
  SheetModal,
  LinkBookIcon,
  PaperCard,
  PrimaryButton,
  ScreenShell,
  SecondaryButton,
  SparkIcon,
  SubpageBar,
  useAppTheme,
} from '../../src/components';
import {
  SCENARIOS,
  SCENARIO_MAP,
  SCENARIO_RECOMMENDED_KNOWLEDGE_IDS,
} from '../../src/content/scenarios';
import {
  advanceScenario,
  buildScenarioConversationHistory,
  computeScenarioReward,
  getCurrentScenarioNode,
} from '../../src/domain/curriculumEngine';
import {
  DIMENSION_META,
  type ScenarioOptionQuality,
  type ScenarioPack,
} from '../../src/domain/types';
import type { DialogueTurn } from '../../src/ports/coach';
import { useAppStore } from '../../src/state/useAppStore';
import {
  radius,
  resolveTouchHitSlop,
  typography,
  type AppSurfacePalette,
} from '../../src/theme/tokens';

interface DynamicTurnEntry {
  id: string;
  roundNumber: number;
  result: GenerateDynamicScenarioTurnResult;
  selectedOptionId: string | null;
}

function qualityMeta(quality: ScenarioOptionQuality): {
  label: string;
  tone: 'sage' | 'warm' | 'warn';
} {
  if (quality === 'optimal') return { label: '高情商示范', tone: 'sage' };
  if (quality === 'good') return { label: '稳妥安全', tone: 'warm' };
  return { label: '容易踩坑', tone: 'warn' };
}

function makeAttemptId(scenarioId: string): string {
  return `att-${scenarioId}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function buildScenarioHistoryTurns(
  pack: ScenarioPack,
  committedPath: readonly string[],
  currentSelectedOptionId: string | null,
  dynamicTurns: readonly DynamicTurnEntry[]
): DialogueTurn[] {
  const builtinTurns = buildScenarioConversationHistory(pack, committedPath, {
    currentSelectedOptionId,
    includeSpeakerPrefix: true,
  });

  const turns: DialogueTurn[] = builtinTurns.map((turn) => ({
    turnId: turn.turnId,
    role: turn.role,
    content: turn.content,
  }));

  let turnSeq = turns.length;
  const nextTurnId = (prefix: string) => `${prefix}-${++turnSeq}`;

  for (const entry of dynamicTurns) {
    turns.push({
      turnId: nextTurnId(`${entry.id}-a`),
      role: 'assistant',
      content: `${entry.result.turn.speaker}：${entry.result.turn.prompt}`,
    });
    if (entry.selectedOptionId) {
      const picked = entry.result.turn.options.find(
        (opt) => opt.id === entry.selectedOptionId
      );
      if (picked) {
        turns.push({
          turnId: nextTurnId(`${entry.id}-u`),
          role: 'user',
          content: picked.label,
        });
      }
    }
  }

  return turns;
}

export default function ScenarioScreen(): React.JSX.Element {
  const router = useRouter();
  const { palette, isDark } = useAppTheme();
  const styles = useMemo(() => createStyles(palette, isDark), [palette, isDark]);
  const accentWarmColor = isDark ? palette.warm : palette.warmDeep;
  const primarySolidBg = isDark ? '#18755A' : palette.pine;
  const cardLiftProps =
    Platform.OS === 'web' ? ({ dataSet: { cardLift: '1' } } as object) : null;
  const params = useLocalSearchParams<{ id?: string | string[] }>();
  const rawId = Array.isArray(params.id) ? params.id[0] : params.id;

  const initialized = useAppStore((s) => s.initialized);
  const loading = useAppStore((s) => s.loading);
  const bootstrap = useAppStore((s) => s.bootstrap);
  const knowledgeItems = useAppStore((s) => s.knowledgeItems);
  const curriculumProgress = useAppStore((s) => s.curriculumProgress);
  const completeScenarioAttempt = useAppStore(
    (s) => s.completeScenarioAttempt
  );
  const generateDynamicScenarioTurn = useAppStore(
    (s) => s.generateDynamicScenarioTurn
  );
  const showToast = useAppStore((s) => s.showToast);
  const currentCardId = useAppStore((s) => s.lastScopedBookTarget?.cardId);
  const service = useAppStore(s => s.activeEndpoint);
  const hasKey = useAppStore(s => s.activeEndpointHasApiKey);
  const ready = !!service && (!service.requiresApiKey || hasKey);
  const [sourceId, setSourceId] = useState('');
  const [sheet, setSheet] = useState<'source' | 'send' | null>(null);
  const [voiceBusy, setVoiceBusy] = useState(false);
  const job = useRef<AbortController | null>(null);
  useFocusEffect(useCallback(() => () => {
    job.current?.abort();
    job.current = null;
    setGeneratingDynamic(false);
  }, []));

  useEffect(() => {
    if (!initialized && !loading) {
      void bootstrap();
    }
  }, [initialized, loading, bootstrap]);

  const pack = useMemo(() => {
    if (rawId && SCENARIO_MAP[rawId]) {
      return SCENARIO_MAP[rawId];
    }
    return SCENARIOS[0]!;
  }, [rawId]);

  const [committedPath, setCommittedPath] = useState<string[]>([]);
  const [selectedOptionId, setSelectedOptionId] = useState<string | null>(null);
  const [attemptId, setAttemptId] = useState<string>(() =>
    makeAttemptId(pack.id)
  );
  const [settling, setSettling] = useState(false);
  const [finished, setFinished] = useState(false);
  const [settledXp, setSettledXp] = useState<{
    awardedXp: number;
    isFirstCompletion: boolean;
  } | null>(null);

  // AI 动态进阶回合状态
  const [dynamicTurns, setDynamicTurns] = useState<DynamicTurnEntry[]>([]);
  const [generatingDynamic, setGeneratingDynamic] = useState(false);

  useEffect(() => {
    job.current?.abort();
    job.current = null;
    setCommittedPath([]);
    setSelectedOptionId(null);
    setAttemptId(makeAttemptId(pack.id));
    setSettling(false);
    setFinished(false);
    setSettledXp(null);
    setDynamicTurns([]);
    setGeneratingDynamic(false);
  }, [pack.id]);

  const priorAttempts = useMemo(() => {
    const found = curriculumProgress.find(
      (p) => p.itemType === 'scenario' && p.itemId === pack.id
    );
    return found?.attempts ?? 0;
  }, [curriculumProgress, pack.id]);

  const playback = useMemo(
    () => getCurrentScenarioNode(pack, committedPath),
    [pack, committedPath]
  );

  const currentNode = playback.currentNode;
  const stepPreview = useMemo(() => {
    if (!currentNode || !selectedOptionId) return null;
    try {
      return advanceScenario(pack, committedPath, selectedOptionId);
    } catch {
      return null;
    }
  }, [pack, committedPath, currentNode, selectedOptionId]);

  const knowledgeMap = useMemo(() => {
    const map = new Map(knowledgeItems.map((item) => [item.id, item]));
    return map;
  }, [knowledgeItems]);

  const recommendedKnowledge = useMemo(() => {
    const ids = SCENARIO_RECOMMENDED_KNOWLEDGE_IDS[pack.id] ?? [];
    return ids
      .map((id) => knowledgeMap.get(id))
      .filter((item): item is NonNullable<typeof item> => Boolean(item));
  }, [pack.id, knowledgeMap]);

  const activeDynamicTurn =
    dynamicTurns.length > 0 ? dynamicTurns[dynamicTurns.length - 1]! : null;

  const sources = useMemo(() => {
    const selected = currentCardId && knowledgeMap.get(currentCardId);
    const base =
      selected && !recommendedKnowledge.some((card) => card.id === selected.id)
        ? [...recommendedKnowledge, selected]
        : recommendedKnowledge;
    if (base.length > 0) return base;
    const fallbackOnline = knowledgeItems.filter((item) => !item.localOnly);
    const pool = fallbackOnline.length > 0 ? fallbackOnline : knowledgeItems;
    return pool.slice(0, 12);
  }, [currentCardId, knowledgeItems, knowledgeMap, recommendedKnowledge]);
  const boundId = activeDynamicTurn?.result.retrievedSnippets[0]?.id;
  const reference = boundId
    ? knowledgeMap.get(boundId)
    : sources.find(card => card.id === sourceId) ?? sources[0];
  const openVoiceScene = async () => {
    const line = activeDynamicTurn?.result.turn ?? currentNode ?? pack.nodes[0];
    if (!reference || !line || voiceBusy || generatingDynamic) return;
    const best = line.options.find(o => o.quality === 'optimal');
    setVoiceBusy(true);
    try {
      const target = await prepareSpokenReading(reference.id, {
        id: `practice-${pack.id}-${activeDynamicTurn?.id || currentNode?.id || 'start'}`,
        dimension: pack.dimension, difficulty: 'realistic', interestIds: [],
        tag: pack.title, role: line.speaker.replace(/（.*?）/g, '').trim() || '对话伙伴',
        promptLine1: pack.context, promptLine2: pack.subtitle, practiceGoal: pack.subtitle,
        openingLine: line.prompt.replace(/^[“「]+|[”」]+$/g, ''),
        sampleExpression: best?.betterExample || best?.label || '',
      });
      if (target) router.dismissTo(target);
    } finally {
      setVoiceBusy(false);
    }
  };

  const handleBack = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/(tabs)/knowledge');
    }
  };

  const handleAdvanceOrFinish = async () => {
    if (!stepPreview) return;

    if (!stepPreview.completed) {
      setCommittedPath(stepPreview.nextChoicePath);
      setSelectedOptionId(null);
      return;
    }

    setSettling(true);
    try {
      const rewardPreview = computeScenarioReward(
        pack,
        stepPreview.nextChoicePath,
        priorAttempts
      );
      await completeScenarioAttempt({
        scenarioId: pack.id,
        choicePath: stepPreview.nextChoicePath,
        attemptId,
      });
      setSettledXp({
        awardedXp: rewardPreview.awardedXp,
        isFirstCompletion: rewardPreview.isFirstCompletion,
      });
      setFinished(true);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '通关结算失败，请重试',
        'error'
      );
    } finally {
      setSettling(false);
    }
  };

  const handleGenerateDynamicTurn = async () => {
    if (generatingDynamic || job.current || !service || !ready || !reference || reference.localOnly) return;
    setSheet(null);
    const controller = new AbortController();
    job.current = controller;
    setGeneratingDynamic(true);
    try {
      const historyTurns = buildScenarioHistoryTurns(
        pack,
        committedPath,
        selectedOptionId,
        dynamicTurns
      );
      const nextRoundIndex = committedPath.length + dynamicTurns.length + 2;
      const res = await generateDynamicScenarioTurn({
        scenarioId: pack.id,
        scenarioTitle: pack.title,
        customContext: pack.context,
        historyTurns,
        dimension: pack.dimension,
        nextRoundIndex,
        topK: 1,
        sourceCardId: reference.id,
        confirmedService: {id: service.id, baseUrl: service.baseUrl, model: service.model},
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      setDynamicTurns((prev) => [
        ...prev,
        {
          id: `dyn-turn-${Date.now()}-${prev.length + 1}`,
          roundNumber: prev.length + 1,
          result: res,
          selectedOptionId: null,
        },
      ]);
      showToast('已生成下一轮对话', 'success');
    } catch {
      if (!controller.signal.aborted) showToast('AI 没有生成下一轮。已保留本轮进度，请检查连接或额度。', 'error');
    } finally {
      if (job.current === controller) {
        setGeneratingDynamic(false);
        job.current = null;
      }
    }
  };

  const handleSelectDynamicOption = (turnId: string, optionId: string) => {
    setDynamicTurns((prev) =>
      prev.map((entry) =>
        entry.id === turnId ? { ...entry, selectedOptionId: optionId } : entry
      )
    );
  };

  const handleRestart = () => {
    job.current?.abort();
    job.current = null;
    setGeneratingDynamic(false);
    setCommittedPath([]);
    setSelectedOptionId(null);
    setAttemptId(makeAttemptId(pack.id));
    setFinished(false);
    setSettledXp(null);
    setDynamicTurns([]);
  };

  const roundNumber = committedPath.length + 1;

  const activeDynamicCitedCards = useMemo(() => {
    if (!activeDynamicTurn) return [];
    const seen = new Set<string>();
    const list: { id: string; title: string }[] = [];

    for (const kbId of activeDynamicTurn.result.turn.citedKnowledgeIds) {
      if (seen.has(kbId)) continue;
      seen.add(kbId);
      const item = knowledgeMap.get(kbId);
      if (item) {
        list.push({ id: item.id, title: item.title });
      }
    }
    return list;
  }, [activeDynamicTurn, knowledgeMap]);

  const activeDynamicSelectedOption = useMemo(() => {
    if (!activeDynamicTurn?.selectedOptionId) return null;
    return (
      activeDynamicTurn.result.turn.options.find(
        (opt) => opt.id === activeDynamicTurn.selectedOptionId
      ) ?? null
    );
  }, [activeDynamicTurn]);

  return (
    <View style={styles.root}>
      <ScreenShell key={activeDynamicTurn?.id ?? roundNumber} maxWidthVariant="reading"
        safeEdges={['top','left','right','bottom']}>
        <SubpageBar
          title="情景练习"
          onBack={handleBack}
          right={
            <Badge
              label={
                activeDynamicTurn
                  ? `进阶第 ${activeDynamicTurn.roundNumber} 轮`
                  : `第 ${roundNumber} 轮`
              }
              tone={activeDynamicTurn ? 'warm' : 'neutral'}
            />
          }
        />

        <View style={styles.contextPaper}>
          <Text style={styles.sceneTitle}>{pack.title}</Text>
          <Text style={styles.contextText}>{pack.context}</Text>
          {reference && (
            <Pressable disabled={!!boundId || generatingDynamic || voiceBusy} accessibilityRole="button"
              accessibilityLabel={boundId ? '本轮参考小节' : '选择参考小节'} onPress={() => setSheet('source')}
              style={({ pressed }) => [styles.reference, pressed && styles.pressed]}>
              <LinkBookIcon size={16} color={palette.pine} />
              <Text numberOfLines={2} style={[styles.refLabel, { flex: 1 }]}>
                {reference.bookTitle || '我的笔记'} · {reference.title}
              </Text>
              {!boundId && <ChevronIcon size={15} color={palette.pine} />}
            </Pressable>
          )}
          <PrimaryButton label="用语音练这一轮"
            onPress={() => void openVoiceScene()} icon={<MicIcon size={18} color="#FFFFFF" />}
            loading={voiceBusy} disabled={!reference || generatingDynamic || settling}
            style={{
              backgroundColor: primarySolidBg,
              borderWidth: isDark ? 1 : 0,
              borderColor: palette.pineBorder,
            }} />
          {generatingDynamic && <SecondaryButton label="停止生成" onPress={() => job.current?.abort()}/>}
        </View>

        {activeDynamicTurn ? (
          <View style={styles.dynamicStack}>
            {/* 来源与引用知识卡头栏 */}
            <PaperCard variant="warm" style={styles.dynamicMetaCard}>
              <View style={styles.dynamicMetaHead}>
                <Badge
                  label="AI 进阶练习"
                  tone="sage"
                  icon={<SparkIcon size={12} color={palette.pine} />}
                />
                <Pressable
                  onPress={() => setDynamicTurns([])}
                  hitSlop={resolveTouchHitSlop(32)}
                  accessibilityRole="button"
                  style={({ pressed }) => [styles.inlineLinkBtn, pressed && styles.pressed]}
                >
                  <Text style={styles.backToBuiltinLink}>回到原练习</Text>
                </Pressable>
              </View>

              {activeDynamicTurn.result.fallbackReason ? (
                <Text style={styles.fallbackHint}>
                  说明：{activeDynamicTurn.result.fallbackReason}
                </Text>
              ) : null}

              {activeDynamicCitedCards.length > 0 ? (
                <View style={styles.citedBlock}>
                  <Text style={styles.citedLabel}>AI 本轮引用的内容</Text>
                  <View style={styles.recPills}>
                    {activeDynamicCitedCards.map((kb) => (
                      <Pressable
                        key={kb.id}
                        onPress={() => router.push(`/knowledge/${kb.id}`)}
                        hitSlop={resolveTouchHitSlop(36)}
                        accessibilityRole="button"
                        accessibilityLabel={`查看引用知识卡：${kb.title}`}
                        style={({ pressed }) => [
                          styles.recPill,
                          pressed && styles.pressed,
                        ]}
                      >
                        <LinkBookIcon
                          size={13}
                          color={accentWarmColor}
                        />
                        <Text style={styles.recPillText} numberOfLines={1}>《{kb.title}》</Text>
                      </Pressable>
                    ))}
                  </View>
                </View>
              ) : null}
            </PaperCard>

            {/* 动态情景对方气泡 */}
            <PaperCard style={styles.dialogueBubble}>
              <Text style={styles.speakerText}>
                {activeDynamicTurn.result.turn.speaker}
              </Text>
              <Text style={styles.promptText}>
                {activeDynamicTurn.result.turn.prompt}
              </Text>
            </PaperCard>

            <Text style={styles.eyebrow}>你会怎么回应？（进阶演练）</Text>

            <View style={styles.optionsList} accessibilityRole="radiogroup" accessibilityLabel="进阶演练回应">
              {activeDynamicTurn.result.turn.options.map((opt) => {
                const isSelected =
                  activeDynamicTurn.selectedOptionId === opt.id;
                return (
                  <Pressable
                    key={opt.id}
                    {...cardLiftProps}
                    disabled={generatingDynamic}
                    onPress={() =>
                      handleSelectDynamicOption(activeDynamicTurn.id, opt.id)
                    }
                    accessibilityRole="radio"
                    aria-checked={isSelected}
                    style={({ pressed }) => [
                      styles.optionBtn,
                      isSelected &&
                        (opt.quality === 'optimal'
                          ? styles.optionOptimal
                          : opt.quality === 'good'
                            ? styles.optionGood
                            : styles.optionRisky),
                      pressed && styles.pressed,
                    ]}
                  >
                    <Text style={styles.optionText}>{opt.label}</Text>
                  </Pressable>
                );
              })}
            </View>

            {activeDynamicSelectedOption ? (
              <PaperCard style={styles.annotationCard}>
                <View style={styles.annotationHead}>
                  <Badge
                    label={qualityMeta(activeDynamicSelectedOption.quality).label}
                    tone={qualityMeta(activeDynamicSelectedOption.quality).tone}
                  />
                  <Text style={styles.roundXp}>进阶批注</Text>
                </View>

                <View style={styles.annotationBlock}>
                  <Text style={styles.annotationLabel}>对方当下心理反应</Text>
                  <Text style={styles.annotationValue}>
                    {activeDynamicSelectedOption.otherPartyFeeling}
                  </Text>
                </View>

                <View style={styles.annotationBlock}>
                  <Text style={styles.annotationLabel}>心理学与沟通原理</Text>
                  <Text style={styles.annotationValue}>
                    {activeDynamicSelectedOption.psychologyPrinciple}
                  </Text>
                </View>

                <View style={styles.annotationBlock}>
                  <Text style={styles.annotationLabel}>更优示范表达</Text>
                  <Text style={styles.betterValue}>
                    {activeDynamicSelectedOption.betterExample}
                  </Text>
                </View>
              </PaperCard>
            ) : null}

            <View style={styles.dynamicActions}>
              <PrimaryButton
                label={ready ? '让 AI 接着出题' : '连接 AI 继续练习'}
                icon={<SparkIcon size={16} color="#FFFFFF" />}
                loading={generatingDynamic}
                onPress={() => setSheet('send')}
              />
              <SecondaryButton
                label="回到原练习 / 重新开始"
                disabled={generatingDynamic}
                onPress={handleRestart}
              />
            </View>
          </View>
        ) : currentNode ? (
          <>
            {/* 对方对话气泡 */}
            <PaperCard style={styles.dialogueBubble}>
              <Text style={styles.speakerText}>{currentNode.speaker}</Text>
              <Text style={styles.promptText}>{currentNode.prompt}</Text>
            </PaperCard>

            <Text style={styles.eyebrow}>你会怎么回应？</Text>

            <View style={styles.optionsList} accessibilityRole="radiogroup" accessibilityLabel="情景回应">
              {currentNode.options.map((opt) => {
                const isSelected = selectedOptionId === opt.id;
                return (
                  <Pressable
                    key={opt.id}
                    {...cardLiftProps}
                    disabled={finished || settling}
                    onPress={() => setSelectedOptionId(opt.id)}
                    accessibilityRole="radio"
                    aria-checked={isSelected}
                    style={({ pressed }) => [
                      styles.optionBtn,
                      isSelected &&
                        (opt.quality === 'optimal'
                          ? styles.optionOptimal
                          : opt.quality === 'good'
                            ? styles.optionGood
                            : styles.optionRisky),
                      pressed && !finished && styles.pressed,
                    ]}
                  >
                    <Text style={styles.optionText}>{opt.label}</Text>
                  </Pressable>
                );
              })}
            </View>

            {/* 每回合均提供 AI 结合个人知识库生成进阶回合入口 */}
            {!stepPreview ? (
              <View style={styles.roundDynamicCta}>
                <SecondaryButton
                  label={ready ? '让 AI 接着出题' : '连接 AI 继续练习'}
                  icon={<SparkIcon size={15} color={accentWarmColor} />}
                  loading={generatingDynamic}
                  onPress={() => setSheet('send')}
                />
              </View>
            ) : null}

            {stepPreview ? (
              <View style={styles.feedbackStack}>
                {/* 左绿竖线杂志批注反馈卡 */}
                <PaperCard style={styles.annotationCard}>
                  <View style={styles.annotationHead}>
                    <Badge
                      label={qualityMeta(stepPreview.feedback.quality).label}
                      tone={qualityMeta(stepPreview.feedback.quality).tone}
                    />
                    <Text style={styles.roundXp}>
                      本轮 +{stepPreview.feedback.xpReward} XP
                    </Text>
                  </View>

                  <View style={styles.annotationBlock}>
                    <Text style={styles.annotationLabel}>对方当下心理反应</Text>
                    <Text style={styles.annotationValue}>
                      {stepPreview.feedback.otherPartyFeeling}
                    </Text>
                  </View>

                  <View style={styles.annotationBlock}>
                    <Text style={styles.annotationLabel}>心理学与沟通原理</Text>
                    <Text style={styles.annotationValue}>
                      {stepPreview.feedback.psychologyPrinciple}
                    </Text>
                  </View>

                  <View style={styles.annotationBlock}>
                    <Text style={styles.annotationLabel}>更优示范表达</Text>
                    <Text style={styles.betterValue}>
                      {stepPreview.feedback.betterExample}
                    </Text>
                  </View>
                </PaperCard>

                {finished ? (
                  <PaperCard variant="sage" style={styles.completeCard}>
                    <Badge label="本关已完成" tone="sage" />
                    <Text style={styles.completeTitle}>
                      已结算 {DIMENSION_META[pack.dimension].label} 成长值
                      {settledXp ? ` (+${settledXp.awardedXp} XP)` : ''}
                    </Text>
                    <Text style={styles.completeSub}>
                      {settledXp?.isFirstCompletion
                        ? '首次通关已全额发放成长值，欢迎继续挑战 AI 知识库进阶回合或复练不同分支。'
                        : '复练同样有收获（按 30% 发放巩固成长值），把松弛感变成自然反应。'}
                    </Text>

                    {recommendedKnowledge.length > 0 ? (
                      <View style={styles.recBox}>
                        <Text style={styles.recLabel}>关联知识卡片</Text>
                        <View style={styles.recPills}>
                          {recommendedKnowledge.map((kb) => (
                            <Pressable
                              key={kb.id}
                              hitSlop={resolveTouchHitSlop(36)}
                              onPress={() => router.push(`/knowledge/${kb.id}`)}
                              style={({ pressed }) => [
                                styles.recPill,
                                pressed && styles.pressed,
                              ]}
                            >
                              <LinkBookIcon
                                size={13}
                                color={accentWarmColor}
                              />
                              <Text style={styles.recPillText} numberOfLines={1}>
                                《{kb.title}》
                              </Text>
                            </Pressable>
                          ))}
                        </View>
                      </View>
                    ) : null}

                    <View style={styles.completeActions}>
                      <PrimaryButton
                        label={ready ? '让 AI 接着出题' : '连接 AI 继续练习'}
                        icon={<SparkIcon size={16} color="#FFFFFF" />}
                        loading={generatingDynamic}
                        onPress={() => setSheet('send')}
                      />
                      <SecondaryButton
                        label="回到书架"
                        disabled={generatingDynamic}
                        onPress={() => router.dismissTo('/(tabs)/knowledge')}
                      />
                      <SecondaryButton
                        label="再练一遍（换条分支试试）"
                        disabled={generatingDynamic}
                        onPress={handleRestart}
                      />
                    </View>
                  </PaperCard>
                ) : (
                  <View style={styles.stepActions}>
                    <PrimaryButton
                      label={
                        stepPreview.completed
                          ? '完成本关并结算成长值'
                          : '进入下一轮对话'
                      }
                      loading={settling}
                      disabled={generatingDynamic}
                      onPress={() => void handleAdvanceOrFinish()}
                    />
                    <SecondaryButton
                      label={ready ? '让 AI 接着出题' : '连接 AI 继续练习'}
                      icon={
                        <SparkIcon size={15} color={accentWarmColor} />
                      }
                      loading={generatingDynamic}
                      disabled={settling}
                      onPress={() => setSheet('send')}
                    />
                  </View>
                )}
              </View>
            ) : null}
          </>
        ) : null}
      </ScreenShell>
      <SheetModal visible={sheet === 'source'} title="选择参考小节"
        subtitle="语音对话和 AI 续题会参考同一节。可在对话首页选择其他图书。"
        onClose={() => setSheet(null)}>
        <View style={{ gap: 8, paddingBottom: 12 }}>
          {sources.map(card => (
            <Pressable key={card.id} {...cardLiftProps} accessibilityRole="radio"
              accessibilityLabel={`参考${card.title}`} aria-checked={card.id === reference?.id}
              style={[styles.refOption, card.id === reference?.id && styles.refActive]}
              onPress={() => { setSourceId(card.id); setSheet(null); }}>
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={styles.contextText}>{card.bookTitle || '我的笔记'}{card.localOnly ? ' · 仅本机' : ''}</Text>
                <Text style={styles.refLabel}>{card.title}</Text>
              </View>
              {card.id === reference?.id && <CheckIcon size={16} color={palette.pine} />}
            </Pressable>
          ))}
        </View>
      </SheetModal>
      <SheetModal visible={sheet === 'send'} title="让 AI 接着出题"
        subtitle={reference ? `${reference.bookTitle || '我的笔记'} · ${reference.title}` : '请选择参考小节'}
        onClose={() => setSheet(null)}>
        <View style={{gap:16,paddingBottom:12}}>
          <Text style={styles.contextText}>
            {!reference
              ? sources.length === 0
                ? '书架暂无可参考的知识卡片或章节。请先前往书城或书架添加资料后再使用 AI 续题。'
                : '请先选择一个参考小节后再使用 AI 续题。'
              : reference.localOnly
                ? '本节仅限本机。请先选择允许在线使用的小节。'
                : ready ? `本次会将以上小节的内容、场景和已选回答发送至 ${service?.name}（${service?.model}）。不发送个人批注，服务商可能收费。`
                : '先连接文字 AI。设置完成后，回到这里确认发送。'}
          </Text>
          <PrimaryButton
            label={
              !reference
                ? sources.length === 0
                  ? '前往书架添加资料'
                  : '选择参考小节'
                : reference.localOnly
                  ? '选择参考小节'
                  : ready
                    ? '确认发送'
                    : '设置文字 AI'
            }
            onPress={() => {
              if (!reference) {
                if (sources.length === 0) {
                  setSheet(null);
                  router.push('/(tabs)/knowledge' as Href);
                } else {
                  setSheet('source');
                }
              } else if (reference.localOnly) setSheet('source');
              else if (ready) void handleGenerateDynamicTurn();
              else {setSheet(null);router.push('/settings?section=text' as Href);}
            }}
          />
        </View>
      </SheetModal>
    </View>
  );
}

function createStyles(palette: AppSurfacePalette, isDark: boolean) {
  const warmAccentText = isDark ? palette.warm : palette.warmDeep;
  const glassShadow =
    Platform.OS === 'web'
      ? ({
          boxShadow: isDark
            ? '0 10px 26px rgba(0, 0, 0, 0.34), inset 0 1px 0 rgba(255, 255, 255, 0.14)'
            : '0 4px 16px rgba(25, 74, 59, 0.05), inset 0 1px 0 rgba(255, 255, 255, 0.86)',
        } as object)
      : null;

  return StyleSheet.create({
    root: {
      flex: 1,
      backgroundColor: palette.canvas,
    },
    sceneTitle: {
      fontSize: 20,
      fontWeight: '700',
      color: palette.ink,
      lineHeight: 28,
    },
    reference: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      minHeight: 44,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 14,
      backgroundColor: palette.pineSoft,
      borderWidth: 1,
      borderColor: palette.pineBorder,
    },
    refLabel: {
      fontSize: 14,
      lineHeight: 20,
      fontWeight: '600',
      color: palette.pine,
    },
    refOption: {
      borderRadius: 16,
      borderColor: palette.hairline,
      borderWidth: 1,
      backgroundColor: palette.surfaceTranslucent,
      flexDirection: 'row',
      gap: 12,
      alignItems: 'center',
      minHeight: 56,
      padding: 14,
      ...glassShadow,
    },
    refActive: {
      backgroundColor: palette.pineSoft,
      borderColor: palette.pineBorder,
    },
    contextPaper: {
      gap: 12,
      backgroundColor: palette.surfaceTranslucent,
      borderWidth: 1,
      borderColor: palette.hairline,
      borderRadius: 20,
      paddingHorizontal: 16,
      paddingVertical: 16,
      marginBottom: 16,
      ...glassShadow,
    },
    contextText: {
      fontSize: 14,
      color: palette.muted,
      lineHeight: 22,
    },
    dynamicStack: {
      gap: 12,
    },
    dynamicMetaCard: {
      gap: 10,
    },
    dynamicMetaHead: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      flexWrap: 'wrap',
      gap: 8,
    },
    inlineLinkBtn: {
      minHeight: 32,
      justifyContent: 'center',
      paddingHorizontal: 4,
    },
    backToBuiltinLink: {
      fontSize: 13,
      fontWeight: '700',
      color: warmAccentText,
    },
    fallbackHint: {
      fontSize: 12,
      color: palette.muted,
      lineHeight: 18,
    },
    citedBlock: {
      gap: 8,
      paddingTop: 8,
      borderTopWidth: 1,
      borderTopColor: palette.warmBorder,
    },
    citedLabel: {
      fontSize: 12,
      fontWeight: '600',
      color: palette.muted,
    },
    dialogueBubble: {
      borderTopLeftRadius: 20,
      borderTopRightRadius: 20,
      borderBottomRightRadius: 20,
      borderBottomLeftRadius: 6,
      marginBottom: 16,
    },
    speakerText: {
      fontSize: 12,
      fontWeight: '700',
      color: warmAccentText,
      marginBottom: 6,
    },
    promptText: {
      fontSize: 16,
      color: palette.ink,
      lineHeight: 26,
    },
    eyebrow: {
      fontSize: 12,
      fontWeight: '600',
      letterSpacing: 0.6,
      color: palette.muted,
      marginTop: 4,
      marginBottom: 10,
      paddingHorizontal: 2,
    },
    optionsList: {
      gap: 12,
    },
    optionBtn: {
      width: '100%',
      minHeight: 52,
      justifyContent: 'center',
      paddingHorizontal: 16,
      paddingVertical: 14,
      borderRadius: radius.control,
      backgroundColor: palette.surfaceTranslucent,
      borderWidth: 1,
      borderColor: palette.hairline,
      ...glassShadow,
    },
    optionOptimal: {
      borderColor: palette.pine,
      backgroundColor: palette.pineSoft,
    },
    optionGood: {
      borderColor: palette.warm,
      backgroundColor: palette.warmSoft,
    },
    optionRisky: {
      borderColor: isDark ? 'rgba(255, 168, 76, 0.52)' : '#D9822B',
      backgroundColor: isDark ? 'rgba(255, 168, 76, 0.16)' : '#FDF3E6',
    },
    optionText: {
      fontSize: 15,
      color: palette.ink,
      lineHeight: 24,
    },
    pressed: {
      opacity: 0.8,
    },
    roundDynamicCta: {
      marginTop: 16,
    },
    feedbackStack: {
      marginTop: 16,
      gap: 16,
    },
    stepActions: {
      gap: 12,
    },
    dynamicActions: {
      gap: 12,
      marginTop: 4,
    },
    annotationCard: {
      borderLeftWidth: 3.5,
      borderLeftColor: palette.pine,
      gap: 12,
    },
    annotationHead: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    roundXp: {
      fontSize: 13,
      color: palette.muted,
      fontWeight: '600',
    },
    annotationBlock: {
      gap: 4,
    },
    annotationLabel: {
      fontSize: 12,
      fontWeight: '600',
      color: palette.muted,
      letterSpacing: 0.3,
    },
    annotationValue: {
      fontSize: 14,
      color: palette.ink,
      lineHeight: 22,
    },
    betterValue: {
      fontSize: 14,
      fontWeight: '600',
      color: palette.pine,
      lineHeight: 22,
    },
    completeCard: {
      alignItems: 'center',
      borderColor: palette.pineBorder,
      gap: 8,
    },
    completeTitle: {
      fontFamily: typography.fontFamily.serif,
      fontSize: 18,
      fontWeight: '700',
      color: palette.ink,
      textAlign: 'center',
      marginTop: 4,
    },
    completeSub: {
      fontSize: 13,
      color: palette.muted,
      textAlign: 'center',
      lineHeight: 20,
    },
    recBox: {
      width: '100%',
      marginTop: 8,
      paddingTop: 12,
      borderTopWidth: 1,
      borderTopColor: palette.pineBorder,
      gap: 8,
    },
    recLabel: {
      fontSize: 12,
      fontWeight: '600',
      color: palette.muted,
      textAlign: 'center',
    },
    recPills: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
    },
    recPill: {
      flexDirection: 'row',
      alignItems: 'center',
      maxWidth: '100%',
      gap: 6,
      minHeight: 36,
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: radius.pill,
      backgroundColor: palette.warmSoft,
      borderWidth: 1,
      borderColor: palette.warmBorder,
    },
    recPillText: {
      fontSize: 13,
      color: warmAccentText,
      fontWeight: '600',
      flexShrink: 1,
    },
    completeActions: {
      width: '100%',
      gap: 12,
      marginTop: 12,
    },
  });
}
