import { ContentReport } from '../../src/components/ContentReport';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Keyboard, Platform, Pressable, StyleSheet, Text, TextInput, View, type ViewStyle } from 'react-native';
import { useFocusEffect, useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { QuizMaterialChangedError, type SubmitKnowledgeQuizResult } from '../../src/application';
import {
  Badge, BookIcon, CheckIcon, ChevronIcon, LockIcon, MasteryBadge, MicIcon, PrimaryButton,
  RefreshIcon, ScreenShell, SecondaryButton, SheetModal, SparkIcon, SubpageBar,
} from '../../src/components';
import { useAppTheme } from '../../src/components/useAppTheme';
import { useReadingReview } from '../../src/components/ReadingReviewDateSheet';
import { CalendarIcon } from '../../src/components/Icons';
import { isComicManifestText, readingComparisonExcerpt, sectionExcerpt } from '../../src/domain/readingText';
import { isBoilerplateContentCard } from '../../src/domain/bookMatter';
import { bookOwnerId, shelfGroupId } from '../../src/domain/libraryEngine';
import { parseDynamicQuizId, type DynamicQuizQuestion } from '../../src/domain/knowledgeEngine';
import { prepareSpokenReading } from '../../src/state/prepareSpokenReading';
import { useAppStore } from '../../src/state/useAppStore';
import type { AppSurfacePalette } from '../../src/theme/tokens';

type OnlineAction = 'generate' | 'evaluate';
type Busy = 'load' | 'local' | 'voice' | OnlineAction;
const shortParam = (p?: string | string[]) => Array.isArray(p) ? p[0] : p;

export default function QuizScreen() {
  const params = useLocalSearchParams<{ kbId?: string; quizId?: string }>();
  const entryQuiz = shortParam(params.quizId);
  const entryId = shortParam(params.kbId);
  return <QuizSession key={JSON.stringify([entryId, entryQuiz])} entryId={entryId} entryQuiz={entryQuiz}/>;
}

function QuizSession({ entryId, entryQuiz }: { entryId?: string; entryQuiz?: string }) {
  const router = useRouter();
  const { palette, isDark } = useAppTheme();
  const green = isDark ? palette.pine : '#10634E';
  const s = useMemo(() => createStyles(palette, isDark), [palette, isDark]);
  const initialized = useAppStore(s => s.initialized);
  const loading = useAppStore(s => s.loading);
  const bootstrap = useAppStore(s => s.bootstrap);
  const items = useAppStore(s => s.knowledgeItems);
  const shelf = useAppStore(s => s.bookShelf);
  const today = useAppStore(s => s.dailyStudyQueue);
  const service = useAppStore(s => s.activeEndpoint);
  const hasKey = useAppStore(s => s.activeEndpointHasApiKey);
  const generate = useAppStore(s => s.getDynamicQuizQuestion);
  const submit = useAppStore(s => s.submitKnowledgeQuiz);
  const [selected, setSelected] = useState<string | undefined>(entryId);
  const [round, setRound] = useState(0);
  const firstAttempt = useMemo(() => {
    const saved = entryQuiz ? parseDynamicQuizId(entryQuiz) : null;
    return saved && saved.knowledgeId === selected ? saved.attemptIndex : 0;
  }, [entryQuiz, selected]);
  const attemptIndex = firstAttempt + round;
  const [question, setQuestion] = useState<DynamicQuizQuestion | null>(null);
  const [busy, setBusy] = useState<Busy | null>(null);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<OnlineAction | null>(null);
  const [choice, setChoice] = useState<string>();
  const [answer, setAnswer] = useState('');
  const [switchPrompt, setSwitchPrompt] = useState(false);
  const [fullText, setFullText] = useState(false);
  const [hint, setHint] = useState(false);
  const [result, setResult] = useState<SubmitKnowledgeQuizResult | null>(null);
  const request = useRef<AbortController | null>(null);
  const canConnect = service && (!service.requiresApiKey || hasKey);
  const card = useMemo(() => items.find(k => k.id === selected), [items, selected]);
  const originalMaterial = useRef<typeof card>(undefined);
  const review = useReadingReview(card);
  const personal = card?.source === 'user' && Boolean(card.rawSourceText);
  const isComic = isComicManifestText(card?.rawSourceText);
  const practiceText = useMemo(() => choice === 'compare' && card
    ? sectionExcerpt(card, card.rawSourceText?.length ?? 0) : '', [choice, card]);
  const excerpt = useMemo(() => readingComparisonExcerpt(practiceText, question?.scenario ?? ''),
    [practiceText, question?.scenario]);
  const evaluation = result?.evaluation;
  const locked = !!card?.localOnly;
  const next = useMemo(() => {
    if (!card) return null;
    const bookId = shelfGroupId(card);
    const group = shelf.find(book => book.id === bookId);
    let found = false;
    for (const chapter of group?.chapters ?? []) {
      for (const section of chapter.cards) {
        if (!found) found = section.id === card.id;
        else if (!isBoilerplateContentCard(section)) return section;
      }
    }
    return null;
  }, [card, shelf]);

  useEffect(() => {
    if (!initialized && !loading) void bootstrap();
    if (initialized && !selected) setSelected(entryId || today[0]?.item.id || items[0]?.id);
  }, [entryId, initialized, loading, bootstrap, today, items, selected]);

  const resetAnswer = () => {
    setError('');
    setHint(false);
    setSwitchPrompt(false);
    setFullText(false);
    review.close();
    setAnswer('');
    setChoice(undefined);
    setResult(null);
    setPreview(null);
  };

  useFocusEffect(useCallback(() => () => {
    request.current?.abort();
    request.current = null;
    setBusy(null);
  }, []));

  // No network request on entry or rotation. A retry never overwrites a prior answer.
  useEffect(() => {
    if (!initialized || !card?.id) return;
    resetAnswer();
    setQuestion(null);
    const job = new AbortController();
    originalMaterial.current = card;
    setBusy('load');
    void generate({
      knowledgeId: card.id, quizId: round === 0 && card.id === entryId ? entryQuiz : undefined,
      attemptIndex, preferOffline: true, signal: job.signal, expectedMaterial: card,
    }).then(q => {
      if (!job.signal.aborted) setQuestion(q);
    }).catch(() => {
      if (!job.signal.aborted) setError('这节内容暂时打不开，请返回原文重新选择。');
    }).finally(() => { if (!job.signal.aborted) setBusy(null); });
    return () => {
      job.abort();
      request.current?.abort();
      request.current = null;
    };
  }, [initialized, card?.id, entryId, entryQuiz, generate, round, attemptIndex]);

  const back = () => router.canGoBack() ? router.back() : router.replace('/(tabs)/knowledge');
  const openReading = () => {
    if (!card) return;
    const owner = bookOwnerId(card);
    const path = owner ? `/book/${encodeURIComponent(owner)}?cardId=${encodeURIComponent(card.id)}`
      : `/knowledge/${encodeURIComponent(card.id)}`;
    router.push(path as Href);
  };
  const voice = async () => {
    if (!card || busy || request.current) return;
    const task = new AbortController();
    request.current = task;
    setBusy('voice');
    try {
      const target = await prepareSpokenReading(card.id);
      if (target && !task.signal.aborted) router.dismissTo(target);
    } finally {
      if (request.current === task) {
        request.current = null;
        setBusy(null);
      }
    }
  };
  const startOnline = (action: OnlineAction) => {
    Keyboard.dismiss();
    if (busy || locked) return;
    if (!canConnect) {
      router.push('/settings?section=text' as Href);
      return;
    }
    setPreview(action);
  };

  const run = async (action: 'local' | OnlineAction, option?: string) => {
    if (request.current || !question || !card || busy) return;
    if (action !== 'local' && (!canConnect || locked)) return;
    if (action !== 'generate' && !option && !answer.trim()) return;
    const task = new AbortController();
    request.current = task;
    const signal = task.signal;
    const expectedMaterial = originalMaterial.current;
    setPreview(null);
    setError('');
    setBusy(action);
    Keyboard.dismiss();
    const confirmedService = action === 'local' || !service ? undefined : {
      id: service.id, model: service.model, baseUrl: service.baseUrl,
    };
    try {
      if (action === 'generate') {
        const updated = await generate({
          knowledgeId: card.id, mode: question.mode, attemptIndex, expectedMaterial,
          preferOffline: false, confirmedService, signal,
        });
        if (signal.aborted) return;
        if (updated.source !== 'ai') throw new Error('missing online question');
        resetAnswer();
        setQuestion(updated);
      } else {
        const outcome = await submit({
          knowledgeId: card.id, quizId: question.id, question, expectedMaterial,
          ...(option ? {selectedOptionId: option} : {userAnswer: answer.trim()}),
          preferOffline: action === 'local', confirmedService, signal,
        }, 'inline');
        if (signal.aborted) return;
        setChoice(option);
        setResult(outcome);
      }
    } catch (cause) {
      if (!signal.aborted) setError(cause instanceof QuizMaterialChangedError ? cause.message
        : action === 'generate' ? 'AI 未能生成题目。原题已保留，请检查服务设置或额度。'
        : action === 'evaluate' ? '没有收到有效的 AI 点评。作答已保留，稍后可以再次提交。'
          : '本次作答未能保存，请重试。');
    } finally {
      if (request.current === task) {
        setBusy(null);
        request.current = null;
      }
    }
  };

  const cancel = () => {
    request.current?.abort();
    request.current = null;
    setBusy(null);
    setError('已停止等待，原有内容保留在本机。');
  };
  const userExcerpt = personal && question?.source === 'offline_rule';
  const autoContext = question?.source === 'offline_rule' && !personal &&
    (question?.scenario.startsWith('围绕《') || question?.mode === 'explain');
  const correctChoice = question?.options?.find(o => o.isCorrect);
  const host = (() => {
    try { return service ? new URL(service.baseUrl).host : ''; }
    catch { return service?.name ?? ''; }
  })();
  const voiceAction = (
    <Pressable disabled={!!busy} accessibilityRole="button" accessibilityLabel="用这节做语音问答"
      onPress={() => void voice()} style={({pressed}) => [s.voice, pressed && s.pressed]}>
      <MicIcon size={15} color={green} />
      <Text style={s.link}>语音问答</Text>
    </Pressable>
  );
  return (
    <ScreenShell key={`${selected}-${round}-${result ? 'review' : 'task'}`} maxWidthVariant="reading"
      safeEdges={['top','left','right','bottom']}>
      <SubpageBar title="文字自测" onBack={back} right={card ? voiceAction : undefined}/>
      {!card ? (initialized ?
        <View style={s.paper}>
          <Text style={s.title}>还没有可用于自测的章节</Text>
          <Text style={s.body}>先到书架导入本地电子书，或在书城添加书源并下载图书，即可针对任意章节生成自测题。</Text>
          <SecondaryButton label="返回书架" onPress={() => router.dismissTo('/(tabs)/knowledge')} />
        </View> : <ActivityIndicator color={green} />) : (
        <>
          <Pressable accessibilityRole="button" accessibilityLabel={`回到原文，${card.title}`}
            disabled={!!busy} onPress={openReading} style={({pressed}) => [s.source, pressed && s.pressed]}>
            <View style={s.icon}><BookIcon color={green} size={20} /></View>
            <View style={s.flex}>
              <Text style={s.tiny} numberOfLines={1}>{card.bookTitle || '我的笔记'}</Text>
              <Text style={s.book} numberOfLines={1}>{card.title}</Text>
            </View>
            {locked && <LockIcon size={15} color={green} />}
            <ChevronIcon size={16} color={palette.muted} />
          </Pressable>
          {busy === 'load' ? <ActivityIndicator color={green} /> : null}
          {question && (
            <View style={s.stack}>
              <View style={s.paper}>
                <View style={s.row}>
                  <Text style={s.kicker}>{userExcerpt ? (isComic ? '看图练习' : '原文练习') : question.source === 'ai' ? 'AI 出题' : '本机题库'} · 第 {attemptIndex + 1} 轮</Text>
                  <Badge label={question.tag} tone="sage"/>
                </View>
                {question.scenario && !autoContext && !(isComic && question.scenario === card.title) ?
                  <View style={s.excerpt}>
                    <Text selectable style={s.body}>{question.scenario}</Text>
                  </View> : null}
                <Text style={s.title} selectable>{question.question}</Text>
                {!result && (
                  <View style={s.actions}>
                    <Pressable disabled={!!busy} accessibilityRole="button" accessibilityLabel="换个角度出题"
                      onPress={() => {
                        Keyboard.dismiss();
                        if (answer.trim() && choice !== 'compare') setSwitchPrompt(true);
                        else setRound(r => r + 1);
                      }} style={({pressed}) => [s.chip, pressed && s.pressed]}>
                      <RefreshIcon color={green} size={14} />
                      <Text style={s.link}>换角度</Text>
                    </Pressable>
                    {locked ? <Text style={s.tiny}>仅限本机</Text> :
                      <Pressable disabled={!!busy || !!answer.trim()} accessibilityRole="button"
                        accessibilityLabel={canConnect ? '让 AI 出题' : '设置文字 AI'}
                        onPress={() => startOnline('generate')}
                        style={({pressed}) => [s.chip, !!answer.trim() && s.faded, pressed && s.pressed]}>
                        <SparkIcon size={15} color={green} />
                        <Text style={s.link}>{canConnect ? 'AI 出题' : '设置文字 AI'}</Text>
                      </Pressable>}
                  </View>
                )}
              </View>
              {busy === 'generate' || busy === 'evaluate' ? (
                <View style={s.source} accessibilityLiveRegion="polite">
                  <ActivityIndicator size="small" color={green}/>
                  <Text style={[s.body,s.flex]}>{busy === 'generate' ? '正在出题…' : '正在阅读你的回答…'}</Text>
                  <Pressable accessibilityRole="button" accessibilityLabel="停止等待" onPress={cancel} style={s.chip}>
                    <Text style={s.link}>停止</Text>
                  </Pressable>
                </View>
              ) : null}
              {question.type === 'choice' ? (
                question.options?.map((option, i) => {
                  const picked = choice === option.id;
                  const correct = !!result && option.isCorrect;
                  const letter = String.fromCharCode(65 + i);
                  return (
                    <Pressable key={option.id} disabled={!!busy || !!result} accessibilityRole="button"
                      accessibilityLabel={`${letter}，${option.label}`} accessibilityState={{selected:picked}}
                      onPress={() => void run('local',option.id)}
                      style={({pressed}) => [s.option, pressed && s.pressed, correct ? s.good : picked && s.bad]}>
                      <View style={[s.letter, correct && s.solid]}>
                        {correct ? <CheckIcon size={16} color="white"/> : <Text style={s.link}>{letter}</Text>}
                      </View>
                      <Text style={[s.body, s.flex]}>{option.label}</Text>
                    </Pressable>
                  );
                })
              ) : result ? (
                <View style={s.paper}>
                  <Text style={s.kicker}>你的回答</Text>
                  <Text style={s.body} selectable>{answer}</Text>
                </View>
              ) : (
                <View style={s.paper}>
                  <View style={s.row}>
                    <Text style={s.book}>你的回答</Text>
                    <Pressable onPress={() => setHint(x => !x)} accessibilityRole="button"
                      aria-expanded={hint} style={s.chip}>
                      <Text style={s.link}>{hint ? '收起提示' : '给我提示'}</Text>
                    </Pressable>
                  </View>
                  {hint && <Text style={s.muted}>{question.reason}</Text>}
                  <TextInput accessibilityLabel="你的真实回复" textAlignVertical="top" multiline
                    placeholder="试着用你平时说话的方式写下来…" placeholderTextColor={palette.subtle}
                    maxLength={1800} value={answer} onChangeText={value => {setAnswer(value);setChoice(undefined);setError('');}}
                    editable={!busy} style={s.input}/>
                  <View style={s.answerActions}>
                    {personal ?
                      <SecondaryButton label="自己对照" disabled={!!busy || !answer.trim()}
                        fullWidth={false} style={s.flex} onPress={() => { Keyboard.dismiss(); setHint(true); setChoice('compare'); }} />
                      : <SecondaryButton label="本机自测" disabled={!!busy || !answer.trim()} loading={busy==='local'}
                          fullWidth={false} style={s.flex} onPress={() => void run('local')}/>}
                    {!locked && <PrimaryButton
                      disabled={Boolean(busy) || (Boolean(canConnect) && !answer.trim())} loading={busy === 'evaluate'} fullWidth={false}
                      label={canConnect ? 'AI 点评' : '连接 AI 点评'} style={[s.solid, s.flex]}
                      onPress={() => startOnline('evaluate')}/>}
                  </View>
                  {choice === 'compare' ? (
                    <>
                      <View style={s.row}>
                        <Text style={s.kicker}>{isComic ? '回看画面' : '对照原文'} · 不计分</Text>
                        {excerpt !== practiceText && <Pressable accessibilityRole="button" style={s.chip}
                          onPress={() => setFullText(true)}><Text style={s.link}>查看本节全文</Text></Pressable>}
                      </View>
                      {!!excerpt && <View style={s.excerpt}><Text selectable style={s.body}>{excerpt}</Text></View>}
                      <Text style={s.muted}>{isComic
                        ? '画面里哪些动作或表情支持你的判断？回到漫画里找一处细节。'
                        : '再读一遍，看看有没有漏掉关键条件，哪些词可以换成更自然的说法。'}</Text>
                      {review.plan && (
                        <Pressable accessibilityRole="button" disabled={!!busy || review.saving}
                          accessibilityLabel={review.plan.date ? '调整复习日期，当前为 ' + review.plan.date : '将本节加入复习'}
                          onPress={() => void review.open()} style={({ pressed }) => [s.plan, pressed && s.pressed]}>
                          <CalendarIcon size={18} color={green}/>
                          <View style={s.flex}>
                            <Text style={s.tiny}>{review.plan.date ? '下次复习' : '本节尚未安排'}</Text>
                            <Text style={s.book}>{review.plan.date || '明天再练'}</Text>
                          </View>
                          <Text style={s.link}>{review.saving ? '记录中' : review.plan.date ? '调整日期' : '加入复习'}</Text>
                          <ChevronIcon size={14} color={green}/>
                        </Pressable>
                      )}
                    </>
                  ) : locked && personal ? <Text style={s.tiny}>{isComic
                    ? '自己对照不会上传画面或回答。'
                    : '对照原文不会上传答案。在线练习可在阅读器里单独授权本节。'}</Text> : null}
                </View>
              )}
              {result && evaluation && (
                <View accessibilityLiveRegion="polite" style={s.paper}>
                  <View style={s.row}>
                    <Text style={s.kicker}>{evaluation.source === 'ai' ? 'AI 点评' : question.type === 'choice' ? '选项核对' : '本机规则核对'}</Text>
                    <MasteryBadge mastery={result.item.mastery} />
                  </View>
                  <Text style={s.title}>{evaluation.inconclusive ? '这次暂不计分' :
                    evaluation.passed ? '抓住重点了' : '再想一想'}</Text>
                  <Text selectable style={s.body}>{evaluation.highlight}</Text>
                  {evaluation.matchedPoints.map((point, i) => (
                    <Text key={i} style={s.muted}>✓ {point}</Text>
                  ))}
                  {question.type === 'choice' && !evaluation.passed && correctChoice ? (
                    <Text style={s.muted}>参考答案为 {correctChoice.label}</Text>
                  ) : evaluation.improved ? (
                    <View style={s.excerpt}>
                      <Text style={s.kicker}>再试一句</Text>
                      <Text selectable style={s.body}>{evaluation.improved}</Text>
                    </View>
                  ) : null}
                  <Text style={s.tiny}>
                    {result.alreadyAdvancedToday ? '今日已记录进度' :
                      result.reward.awarded ? `+${result.reward.totalXp} XP` :
                      evaluation.inconclusive ? '复习进度不变' : '未获得额外积分'}
                    {result.item.nextReviewAt ? `  ·  ${result.item.nextReviewAt} 复习` : ''}
                  </Text>
                </View>
              )}
              {result || choice === 'compare' ? (
                <View style={s.answerActions}>
                  <SecondaryButton fullWidth={false} style={s.flex} label="再试一题"
                    onPress={() => setRound(r => r + 1)}/>
                  <PrimaryButton fullWidth={false} style={[s.solid,s.flex]} label={next ? '练下一节' : '回到原文'}
                    onPress={() => {
                      if (!next) openReading();
                      else router.replace({ pathname: '/quiz', params: { kbId: next.id } } as Href);
                    }}/>
                </View>
              ) : null}
            </View>
          )}
          {(question?.source === 'ai' || evaluation?.source === 'ai') && <ContentReport area="quiz"/>}
          {!!error && <Text accessibilityRole="alert" style={s.error}>{error}</Text>}
          {review.sheet}
          <SheetModal visible={fullText} title={card.title} onClose={() => setFullText(false)}>
            <Text style={s.body} selectable>{practiceText}</Text>
          </SheetModal>
          <SheetModal visible={switchPrompt} title="换一道题？" onClose={() => setSwitchPrompt(false)}>
            <View style={s.stack}>
              <Text style={s.body}>你还没有提交回答。换题后，这段文字会被清空。</Text>
              <PrimaryButton style={s.solid} label="继续作答" onPress={() => setSwitchPrompt(false)}/>
              <SecondaryButton label="清空回答并换题" onPress={() => {
                setSwitchPrompt(false);
                setRound(r => r + 1);
              }}/>
            </View>
          </SheetModal>
          <SheetModal visible={!!preview} title={preview === 'evaluate' ? '发送给 AI 点评？' : '让 AI 重新出题？'}
            subtitle={`${host} · ${service?.model ?? ''}`} onClose={() => setPreview(null)}>
            <View style={s.stack}>
              <Text style={s.body}>{isComic ? (preview === 'evaluate'
                ? '将发送章节标题、题目和你的回答。AI 只点评表达，不会收到漫画图片。'
                : '将发送章节标题，不会发送漫画图片。生成成功后，新题会替换当前题目。') : preview === 'evaluate'
                ? '将发送本节材料、题目和你的回答。' : '将发送本节材料。生成成功后，新题会替换当前题目。'}
                仅调用一次，服务商可能收费。个人批注不会发送。</Text>
              <PrimaryButton style={s.solid} label="确认发送" disabled={!preview || !!busy}
                onPress={() => { if (preview) void run(preview); }}/>
            </View>
          </SheetModal>
        </>
      )}
    </ScreenShell>
  );
}

function createStyles(palette: AppSurfacePalette, isDark: boolean) {
  const green = isDark ? palette.pine : '#10634E';
  const solidGreen = isDark ? '#18755A' : '#10634E';
  const glassShadow: ViewStyle =
    isDark && Platform.OS === 'web'
      ? ({
          backdropFilter: 'blur(22px) saturate(160%)',
          WebkitBackdropFilter: 'blur(22px) saturate(160%)',
          boxShadow:
            '0 12px 30px rgba(0, 0, 0, 0.36), inset 0 1px 0 rgba(255, 255, 255, 0.14)',
        } as unknown as ViewStyle)
      : ({
          boxShadow: '0 5px 15px rgba(34,58,43,.04)',
        } as unknown as ViewStyle);

  return StyleSheet.create({
    flex: { flex: 1, minWidth: 0 },
    stack: { gap: 12, paddingBottom: 12 },
    voice: {
      alignItems: 'center',
      justifyContent: 'center',
      flexDirection: 'row',
      gap: 6,
      borderRadius: 22,
      backgroundColor: palette.pineSoft,
      borderWidth: 1,
      borderColor: isDark ? palette.pineBorder : 'transparent',
      paddingHorizontal: 14,
      minHeight: 44,
    },
    link: { fontSize: 13, fontWeight: '700', color: green },
    source: { alignItems: 'center', flexDirection: 'row', gap: 12, paddingHorizontal: 4, marginBottom: 16 },
    icon: {
      width: 44,
      height: 48,
      borderRadius: 12,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: palette.pineSoft,
    },
    book: { color: palette.ink, fontSize: 16, lineHeight: 23, fontWeight: '700' },
    paper: {
      gap: 12,
      backgroundColor: isDark ? palette.surfaceTranslucent : '#FFFEFC',
      borderWidth: 1,
      borderColor: isDark ? palette.hairline : '#E7E5DC',
      padding: 16,
      borderRadius: 20,
      ...glassShadow,
    },
    kicker: { color: green, fontWeight: '600', fontSize: 13, lineHeight: 20, flexShrink: 1 },
    tiny: { color: palette.muted, fontSize: 12, lineHeight: 19 },
    muted: { color: palette.muted, fontSize: 14, lineHeight: 22 },
    body: { color: palette.ink, fontSize: 15, lineHeight: 24 },
    title: { color: palette.ink, fontSize: 19, lineHeight: 29, fontWeight: '700' },
    excerpt: {
      paddingVertical: 12,
      paddingHorizontal: 14,
      backgroundColor: isDark ? palette.surfaceSubtle : '#F4F3E9',
      borderWidth: isDark ? 1 : 0,
      borderColor: palette.hairline,
      gap: 6,
      borderRadius: 14,
    },
    row: { flexDirection: 'row', alignItems: 'center', gap: 10, justifyContent: 'space-between', flexWrap: 'wrap' },
    plan: {
      flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: 12, minHeight: 54,
      borderTopWidth: 1, borderTopColor: palette.hairline,
    },
    actions: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      justifyContent: 'space-between',
      borderTopColor: palette.hairline,
      borderTopWidth: 1,
      paddingTop: 6,
      marginBottom: -8,
    },
    chip: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44, paddingHorizontal: 6 },
    answerActions: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    input: {
      color: palette.ink,
      fontSize: 16,
      lineHeight: 25,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: palette.hairline,
      backgroundColor: isDark ? palette.surfaceSubtle : '#F6F5F0',
      padding: 14,
      minHeight: 122,
    },
    option: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 12,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: isDark ? palette.hairline : '#E7E5DC',
      backgroundColor: isDark ? palette.surfaceTranslucent : '#FFFFFF',
      padding: 16,
    },
    letter: {
      width: 28,
      height: 28,
      borderRadius: 14,
      backgroundColor: palette.pineSoft,
      alignItems: 'center',
      justifyContent: 'center',
    },
    good: {
      backgroundColor: isDark ? 'rgba(76, 224, 168, 0.16)' : '#E4F4E9',
      borderColor: isDark ? palette.pineBorder : '#509B77',
    },
    bad: {
      backgroundColor: isDark ? palette.warmSoft : '#FFF1E5',
      borderColor: isDark ? palette.warmBorder : '#E5A16D',
    },
    solid: { backgroundColor: solidGreen },
    faded: { opacity: 0.42 },
    pressed: { opacity: 0.72, transform: [{ scale: 0.99 }] },
    error: {
      backgroundColor: isDark ? palette.warmSoft : '#FFEEDA',
      color: isDark ? palette.warm : '#8E391B',
      borderRadius: 16,
      fontSize: 14,
      lineHeight: 22,
      padding: 14,
    },
  });
}
