import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it, vi } from 'vitest';
import {
  buildOfflineVoiceReview,
  classifyUserUtteranceIntent,
  createAppServices,
  type AppServices,
  type BoundPracticePassage,
} from '../../src/application';
import {
  buildVoiceSystemInstruction,
  resolveDailyStudyQueue,
  resolveDailyStudyQueueWithDeckState,
} from '../../src/domain';
import { KnowledgeItemSchema } from '../../src/domain/schemas';
import type { KnowledgeItem, RadarScores } from '../../src/domain/types';
import { LocalOfflineCoach } from '../../src/infrastructure/ai/offlineCoach';
import {
  createNodeSqliteDriver,
  SqliteRepository,
} from '../../src/infrastructure/database/sqliteRepository';
import {
  createMemoryKeyValueStorage,
  LocalEndpointConfigStore,
  MemorySecretStore,
} from '../../src/infrastructure/storage/secretStore';
import {
  DeviceSpeechVoiceProvider,
  type DeviceSpeechSessionHandle,
} from '../../src/infrastructure/voice/deviceSpeechVoiceProvider';

function createFixedClock(iso = '2026-12-18T14:00:00.000Z'): () => Date {
  return () => new Date(iso);
}

async function createV51TestHarness(): Promise<{
  repository: SqliteRepository;
  services: AppServices;
}> {
  const db = new DatabaseSync(':memory:');
  const repository = new SqliteRepository(createNodeSqliteDriver(db));
  await repository.initialize();

  const secretStore = new MemorySecretStore();
  const endpointConfigStore = new LocalEndpointConfigStore({
    storage: createMemoryKeyValueStorage(),
  });
  const offlineCoach = new LocalOfflineCoach();

  let seq = 0;
  const services = createAppServices({
    repository,
    secretStore,
    endpointConfigStore,
    offlineCoach,
    clock: createFixedClock(),
    idGenerator: (prefix: string) => {
      seq += 1;
      return `${prefix}-${seq}`;
    },
    resolveVoiceProvider: async () => ({
      provider: new DeviceSpeechVoiceProvider({
        offlineCoach,
        speechAdapter: { speak: () => undefined, stop: () => undefined },
      }),
      endpointId: null,
    }),
  });

  return { repository, services };
}

function makeCard(
  overrides: Partial<KnowledgeItem> & {
    id: string;
    title: string;
  }
): KnowledgeItem {
  const nowIso = '2026-12-18T14:00:00.000Z';
  return KnowledgeItemSchema.parse({
    dimension: 'empathy',
    source: 'user',
    sourceLabel: overrides.bookTitle ?? '非暴力沟通',
    summary: '用具体可观察的事实替代概括性评判与指责，再表达内心感受与具体请求。',
    coreMechanism:
      '非暴力沟通四要素包含观察、感受、需要和请求；把评论剥离出观察，能显著降低对方的防御反应。',
    commonPitfall: '把「你总是/你每次/不靠谱」这类评论当成事实直接抛出。',
    mantra: '先说镜头拍到的事实，再说心里的感受与具体请求。',
    exampleDialogue:
      '昨天和今天早会你都在开始十多分钟后进门，我有点着急，下次赶不上能提前五分钟在群里说一声吗？',
    rawSourceText:
      '观察与评论混淆时，对方听到的往往是批评和指责。比如把“你每次开会都不守时”改成“这周两次早会你在九点十五分进门”。',
    userNote: '',
    mastery: 'new',
    nextReviewAt: null,
    reviewCount: 0,
    bookmarked: false,
    localOnly: false,
    createdAt: nowIso,
    updatedAt: nowIso,
    ...overrides,
  });
}

describe('v5.1 Wave 1A: 先检索后回复、系统指令预算保护、上下文保留、到期卡轮换与可操作复盘', () => {
  it('1. 离题提问不假夸不伪造引用：开会迟到情景第 1 轮说责备句，第 2 轮问「这一节怎样解释量子纠缠？」诚实未命中且与 resolveTurnGrounding 一致', async () => {
    // 意图分类纯函数边界校验
    expect(classifyUserUtteranceIntent('这一节怎样解释量子纠缠？')).toBe(
      'asking_book_question'
    );
    expect(classifyUserUtteranceIntent('这本书有没有提到观察与评论？')).toBe(
      'asking_book_question'
    );
    expect(classifyUserUtteranceIntent('你为什么迟到？')).toBe(
      'practicing_response'
    );
    expect(classifyUserUtteranceIntent('下次可以提前告诉我吗？')).toBe(
      'practicing_response'
    );
    expect(classifyUserUtteranceIntent('你每次开会都不守时，真不靠谱')).toBe(
      'practicing_response'
    );

    const { repository, services } = await createV51TestHarness();
    try {
      const nvcCard = makeCard({
        id: 'kb-nvc-ch1-s1',
        title: '区分观察与评论',
        bookId: 'book-nvc',
        bookTitle: '非暴力沟通',
        chapterId: 'book-nvc-ch-1',
        chapterIndex: 1,
        chapterTitle: '第一章 · 区分观察与评论',
      });
      await repository.knowledgeRepo.upsertItem(nvcCard);

      const started = await services.voice.startVoiceCoachSession({
        voiceMode: 'doc_quiz',
        bookId: nvcCard.bookId,
        bookTitle: nvcCard.bookTitle,
        chapterId: nvcCard.chapterId,
        chapterTitle: nvcCard.chapterTitle,
        loadedKnowledgeIds: [nvcCard.id],
        bookScope: 'section_only',
        scopedCardId: nvcCard.id,
        scenarioRole: '开会迟到的同事',
        scenarioPrompt: '同事连续两次例会迟到，请你用非暴力沟通方式开场沟通。',
        transport: 'device_speech',
        enableLiveCoachingTips: true,
        callbacks: {
          onAudioOut: vi.fn(),
          onTranscript: vi.fn(),
          onError: vi.fn(),
        },
      });

      const deviceHandle = started.handle as DeviceSpeechSessionHandle;

      // 第 1 轮：说责备句 -> 明确指出触发防御的原因与练习示范，不盲目夸奖
      const turn1Reply = await deviceHandle.submitSpokenText(
        '你每次开会都不守时，真不靠谱！'
      );
      expect(turn1Reply).toContain('防御');
      expect(turn1Reply).toContain('示范说法（练习编写，非原书引文）');
      expect(turn1Reply).not.toContain('听起来舒服多了');

      // 第 2 轮：离题向当前节提问「这一节怎样解释量子纠缠？」
      const offTopicQuestion = '这一节怎样解释量子纠缠？';
      const turn2Reply = await deviceHandle.submitSpokenText(offTopicQuestion);

      expect(turn2Reply).toContain('这一节暂未提到');
      expect(turn2Reply).toContain('量子纠缠');
      expect(turn2Reply).not.toContain('舒服多了');
      expect(turn2Reply).not.toContain('进步');
      expect(turn2Reply).not.toContain('亮点');
      expect(turn2Reply).not.toContain('表达挺自然的');
      expect(turn2Reply).not.toContain('📖 关联知识：《非暴力沟通》');

      // resolveTurnGrounding 与离线回复 100% 一致：not_found_in_scope 且 citations=[]
      const grounding = await services.voice.resolveTurnGrounding({
        sessionId: started.session.id,
        userUtterance: offTopicQuestion,
        bookScope: 'section_only',
        scopedBookId: nvcCard.bookId,
        scopedChapterId: nvcCard.chapterId,
        scopedCardId: nvcCard.id,
        isOffline: true,
      });
      expect(grounding.status).toBe('not_found_in_scope');
      expect(grounding.citations).toEqual([]);
      expect(grounding.notice).toContain('这一节暂未提到该内容');

      // 反向正例：询问本节真实包含的概念「这一节怎么解释观察与评论？」-> 真实命中并带真实出处
      const inScopeReply = await deviceHandle.submitSpokenText(
        '这一节怎么解释观察与评论？'
      );
      expect(inScopeReply).toContain('区分观察与评论');
      expect(inScopeReply).toContain('📖 关联知识：《非暴力沟通》');

      await deviceHandle.close();
    } finally {
      await repository.close?.();
    }
  });

  it('2. 长摘要下系统指令保留完整选段：500 字摘要 + 600 字核心机制 + 含末尾唯一词「琥珀星轨」绑定选段不被截断跳过', () => {
    const longSummary =
      '在高质量的深度倾听与非暴力沟通训练中，我们需要先辨别可观察事实与主观评判之间的边界。'.repeat(
        13
      );
    const longCoreMechanism =
      '核心心理学机制表明，当说话人把概括性标签剥离、转而描述客观行为与自身真实感受时，听话人的杏仁核防御激活水平会显著下降。'.repeat(
        11
      );
    expect(longSummary.length).toBeGreaterThanOrEqual(500);
    expect(longCoreMechanism.length).toBeGreaterThanOrEqual(600);

    const uniqueTailToken = '琥珀星轨';
    const passageBody =
      '这一段选段示范了如何在会议迟到冲突里把指责转化为温和具体的协商开场，最终形成稳固的合作节奏，暗号锚点：' +
      uniqueTailToken;

    const longCard = makeCard({
      id: 'kb-long-budget-guard',
      title: '长摘要预算保护测试卡',
      bookId: 'book-nvc',
      bookTitle: '非暴力沟通',
      chapterId: 'book-nvc-ch-1',
      chapterTitle: '第一章 · 区分观察与评论',
      summary: longSummary.slice(0, 400),
      coreMechanism: longCoreMechanism,
      commonPitfall: '把猜测与概括词混入开场句导致对方进入防御状态。'.repeat(6),
      exampleDialogue:
        '昨天和今天早会你都在开始十分钟后进门，我担心影响进度，下次方便提前说一声吗？'.repeat(
          4
        ),
    });

    // 显式测试原始超过 500 字 summary 与 600 字 coreMechanism 的 KnowledgeItem 对象（模拟超长输入）
    const oversizedDoc: KnowledgeItem = {
      ...longCard,
      summary: longSummary,
      coreMechanism: longCoreMechanism,
    };

    const boundPassage: BoundPracticePassage = {
      passage: passageBody,
      bookId: 'book-nvc',
      bookTitle: '非暴力沟通',
      chapterId: 'book-nvc-ch-1',
      chapterTitle: '第一章 · 区分观察与评论',
      cardId: oversizedDoc.id,
      localOnly: false,
    };

    const instruction = buildVoiceSystemInstruction(
      'doc_quiz',
      oversizedDoc,
      false,
      {
        transport: 'device_speech',
        bookTitle: '非暴力沟通',
        chapterTitle: '第一章 · 区分观察与评论',
        practiceScenario:
          '同事连续两次项目例会迟到十五分钟，大家都在会议室等他对齐本周上线风险。',
        scenarioRole: '开会迟到的同事',
        scenarioPrompt:
          '请代入连续两次例会迟到的同事，等待用户用观察+感受+请求的方式开启沟通。',
        bookScope: 'section_only',
        scopedCardId: oversizedDoc.id,
        boundPassage,
        enableLiveCoachingTips: true,
      }
    );

    expect(instruction).toContain(uniqueTailToken);
    expect(instruction).toContain('【当前选段原文（最高优先围绕本段对话）】');
    expect(instruction).toContain('扮演角色：开会迟到的同事');
    expect(instruction).toContain('【严格范围约束：仅限当前小节】');
  });

  it('3. 切换「边聊边指正」保留完整上下文：更新 enableLiveCoachingTips 重建系统指令仍保留原角色、范围限制与绑定选段', async () => {
    const { repository, services } = await createV51TestHarness();
    try {
      const card = makeCard({
        id: 'kb-ctx-preserve-1',
        title: '清晰表达请求',
        bookId: 'book-nvc',
        bookTitle: '非暴力沟通',
        chapterId: 'book-nvc-ch-2',
        chapterTitle: '第二章 · 提出具体请求',
      });
      await repository.knowledgeRepo.upsertItem(card);

      const boundPassage: BoundPracticePassage = {
        passage:
          '请求越具体、越偏向正向可行动表述，对方就越容易准确回应——选段唯一标记：青松回响。',
        bookId: card.bookId ?? null,
        bookTitle: card.bookTitle ?? null,
        chapterId: card.chapterId ?? null,
        chapterTitle: card.chapterTitle ?? null,
        cardId: card.id,
        localOnly: false,
      };

      const started = await services.voice.startVoiceCoachSession({
        voiceMode: 'doc_quiz',
        bookId: card.bookId,
        bookTitle: card.bookTitle,
        chapterId: card.chapterId,
        chapterTitle: card.chapterTitle,
        loadedKnowledgeIds: [card.id],
        bookScope: 'section_only',
        scopedCardId: card.id,
        scenarioRole: '总在临下班提需求的产品经理',
        scenarioPrompt: '用具体正向请求对齐下班前的新需求节奏。',
        boundPassage,
        enableLiveCoachingTips: true,
        transport: 'device_speech',
        callbacks: {
          onAudioOut: vi.fn(),
          onTranscript: vi.fn(),
          onError: vi.fn(),
        },
      });

      expect(started.systemInstruction).toContain('总在临下班提需求的产品经理');
      expect(started.systemInstruction).toContain('【严格范围约束：仅限当前小节】');
      expect(started.systemInstruction).toContain('青松回响');

      // 关闭「边聊边指正」
      const turnedOff = await services.voice.updateVoiceSessionSettings(
        started.session.id,
        { enableLiveCoachingTips: false }
      );
      expect(turnedOff.contextUpdated).toBe(true);
      expect(turnedOff.enableLiveCoachingTips).toBe(false);
      expect(turnedOff.systemInstruction).not.toContain('[教练提示：');
      expect(turnedOff.systemInstruction).toContain('总在临下班提需求的产品经理');
      expect(turnedOff.systemInstruction).toContain(
        '【严格范围约束：仅限当前小节】'
      );
      expect(turnedOff.systemInstruction).toContain('青松回响');

      // 再次开启「边聊边指正」
      const turnedOn = await services.voice.updateVoiceSessionSettings(
        started.session.id,
        { enableLiveCoachingTips: true }
      );
      expect(turnedOn.contextUpdated).toBe(true);
      expect(turnedOn.enableLiveCoachingTips).toBe(true);
      expect(turnedOn.systemInstruction).toContain('[教练提示：');
      expect(turnedOn.systemInstruction).toContain('总在临下班提需求的产品经理');
      expect(turnedOn.systemInstruction).toContain(
        '【严格范围约束：仅限当前小节】'
      );
      expect(turnedOn.systemInstruction).toContain('青松回响');

      await started.handle.close();
    } finally {
      await repository.close?.();
    }
  });

  it('4. 3 张到期卡无新卡连续换题：依次返回 A → B → C → A，绝不原地死循环卡在 A', () => {
    const today = '2026-12-18';
    const radar: RadarScores = {
      sunshine: 50,
      expression: 50,
      empathy: 50,
      cognition: 50,
      charm: 50,
      care: 50,
    };

    const cardA = makeCard({
      id: 'due-card-a',
      title: '到期卡 A',
      mastery: 'review',
      nextReviewAt: '2026-12-15', // 最早到期（超期 3 天）
      reviewCount: 1,
    });
    const cardB = makeCard({
      id: 'due-card-b',
      title: '到期卡 B',
      mastery: 'review',
      nextReviewAt: '2026-12-16', // 超期 2 天
      reviewCount: 1,
    });
    const cardC = makeCard({
      id: 'due-card-c',
      title: '到期卡 C',
      mastery: 'learning',
      nextReviewAt: '2026-12-17', // 超期 1 天
      reviewCount: 1,
    });

    const items = [cardA, cardB, cardC]; // 0 新卡，3 张到期卡

    // 连续换题（累积排除已展示的到期卡）：A -> B -> C -> A -> B
    const seenDueIds: string[] = [];
    const sequence: string[] = [];
    for (let step = 0; step < 5; step += 1) {
      const res = resolveDailyStudyQueue({
        items,
        radarScores: radar,
        todayDate: today,
        excludeDueIds: seenDueIds,
      });
      expect(res.queue).toHaveLength(1);
      expect(res.queue[0]?.kind).toBe('review');
      const pickedId = res.queue[0]!.item.id;
      sequence.push(pickedId);
      seenDueIds.push(pickedId);
    }

    expect(sequence).toEqual([
      'due-card-a',
      'due-card-b',
      'due-card-c',
      'due-card-a',
      'due-card-b',
    ]);

    // 仅 1 张到期卡且无新卡时，安全返回该唯一卡不报错
    const singleDueRes = resolveDailyStudyQueueWithDeckState({
      items: [cardA],
      radarScores: radar,
      todayDate: today,
      excludeDueIds: ['due-card-a'],
    });
    expect(singleDueRes.queue).toHaveLength(1);
    expect(singleDueRes.queue[0]?.item.id).toBe('due-card-a');
  });

  it('5. 可操作复盘：说出「你每次开会都不守时，真不靠谱」后离线复盘明确引用原句、指出概括指责词并给出标注练习示范；纯离题提问不虚构进步亮点', async () => {
    // 5a. 直接单测 buildOfflineVoiceReview
    const directReview = buildOfflineVoiceReview({
      userTurns: ['你每次开会都不守时，真不靠谱'],
      scenarioRole: '开会迟到的同事',
      scenarioPrompt: '同事连续两次开会迟到，尝试温和沟通。',
      bookTitle: '非暴力沟通',
      chapterTitle: '第一章 · 区分观察与评论',
    });

    expect(directReview.source).toBe('offline_rule');
    expect(directReview.rewrites.length).toBeGreaterThanOrEqual(1);
    const firstRewrite = directReview.rewrites[0]!;
    expect(firstRewrite.original).toContain('你每次开会都不守时，真不靠谱');
    expect(firstRewrite.reason).toMatch(/每次|你每次/);
    expect(firstRewrite.reason).toContain('不靠谱');
    expect(firstRewrite.reason).toContain('防御');
    expect(firstRewrite.improved).toContain('练习编写，非原书引文');
    expect(firstRewrite.improved).not.toContain('你按自己舒服的节奏来就好');

    // 5b. 通过完整 finishVoiceSession 端到端链路验证离线复盘落库
    const { repository, services } = await createV51TestHarness();
    try {
      const nvcCard = makeCard({
        id: 'kb-nvc-review-1',
        title: '区分观察与评论',
        bookId: 'book-nvc',
        bookTitle: '非暴力沟通',
        chapterId: 'book-nvc-ch-1',
        chapterTitle: '第一章 · 区分观察与评论',
      });
      await repository.knowledgeRepo.upsertItem(nvcCard);

      const started = await services.voice.startVoiceCoachSession({
        voiceMode: 'doc_quiz',
        bookId: nvcCard.bookId,
        bookTitle: nvcCard.bookTitle,
        chapterId: nvcCard.chapterId,
        chapterTitle: nvcCard.chapterTitle,
        loadedKnowledgeIds: [nvcCard.id],
        bookScope: 'section_only',
        scopedCardId: nvcCard.id,
        scenarioRole: '开会迟到的同事',
        scenarioPrompt: '同事连续两次例会迟到，练习非暴力沟通。',
        transport: 'device_speech',
        callbacks: {
          onAudioOut: vi.fn(),
          onTranscript: vi.fn(),
          onError: vi.fn(),
        },
      });

      const finished = await services.voice.finishVoiceSession({
        sessionId: started.session.id,
        durationSec: 40,
        transcript: [
          {
            role: 'user',
            text: '你每次开会都不守时，真不靠谱',
          },
          {
            role: 'assistant',
            text: '我们试着把概括评判换成具体观察事实和温和请求。',
          },
        ],
      });

      expect(finished.review).not.toBeNull();
      expect(finished.review?.rewrites[0]?.original).toBe(
        '你每次开会都不守时，真不靠谱'
      );
      expect(finished.review?.rewrites[0]?.reason).toMatch(/每次|你每次/);
      expect(finished.review?.rewrites[0]?.reason).toContain('不靠谱');
      expect(finished.review?.rewrites[0]?.improved).toContain(
        '练习编写，非原书引文'
      );
      expect(finished.review?.highlights.join('')).not.toContain('听起来舒服多了');
    } finally {
      await repository.close?.();
    }

    // 5c. 仅提出离题问题（无有效情景试说）-> 诚实说明，不虚构进步亮点
    const questionOnlyReview = buildOfflineVoiceReview({
      userTurns: ['这一节怎样解释量子纠缠？'],
      scenarioRole: '开会迟到的同事',
      bookTitle: '非暴力沟通',
    });
    expect(questionOnlyReview.highlights.join('')).toContain(
      '本轮主要是提问/试探，尚未完成完整情景试说'
    );
    expect(questionOnlyReview.rewrites).toEqual([]);
  });
});
