import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createAppRuntime,
  resetAppRuntimeForTests,
  setAppRuntimeForTests,
  type AppRuntime,
} from '../../src/bootstrap';
import {
  buildPermittedBookOutline,
  buildVoiceSystemInstruction,
  MAX_DOC_QUIZ_INSTRUCTION_LENGTH,
} from '../../src/domain/voiceSessionEngine';
import type { KnowledgeItem } from '../../src/domain/types';
import { buildKnowledgeCardPromptContext, generateReadingRecall, parseDynamicQuizId, searchKnowledge } from '../../src/domain/knowledgeEngine';
import { extractRelevantRawExcerptWithLocation, sanitizeKnowledgeItemForExternal } from '../../src/application/voiceUseCases';
import { onlineReference } from '../../src/application/textReference';
import { LocalOfflineCoach } from '../../src/infrastructure/ai/offlineCoach';
import type { LLMProvider } from '../../src/ports/coach';
import { LocalBookSourceStore } from '../../src/infrastructure/bookSource';
import {
  createNodeSqliteDriver,
  SqliteRepository,
} from '../../src/infrastructure/database/sqliteRepository';
import {
  createMemoryKeyValueStorage,
  LocalEndpointConfigStore,
  MemorySecretStore,
  type KeyValueStorage,
} from '../../src/infrastructure/storage/secretStore';
import {
  resetAppStoreForTests,
  setAppPreferencesStorageForTests,
  useAppStore,
} from '../../src/state/useAppStore';

const FIXED_NOW = '2026-12-22T10:00:00.000Z';
const TODAY = '2026-12-22';

function createCard(overrides: Partial<KnowledgeItem>): KnowledgeItem {
  return {
    id: 'card-default',
    title: '默认章节',
    dimension: 'expression',
    source: 'user',
    sourceLabel: '用户导入',
    summary: '默认摘要',
    coreMechanism: '默认机制',
    commonPitfall: '默认误区',
    mantra: '默认口诀',
    exampleDialogue: '默认对话',
    userNote: '',
    mastery: 'new',
    nextReviewAt: '2026-12-29',
    reviewCount: 0,
    bookmarked: false,
    createdAt: FIXED_NOW,
    updatedAt: FIXED_NOW,
    ...overrides,
  };
}

describe('练习、检索与预览使用同一份可读原文', () => {
  const body = '天亮前，远处传来汽笛声，渔船驶入海湾。';
  const comic = '  <!--LUMITALK_COMIC_V1-->\n{"pages":[{"url":"https://assets.invalid/markerxyz.png"}]}';
  const serialized = body + '\n\n---\n本次已抓取前 12 章（全书共 56 章），继续阅读 https://example.invalid/markerxyz';
  it.each([['漫画', comic, ''], ['连载章节', serialized, body]])('%s的原始数据保留在本地，图片清单和下载提示不参与查询', (_, rawSourceText, expected) => {
    const card = createCard({ rawSourceText, localOnly: false, userNote: '仅供自己参考' });
    expect(searchKnowledge([card], 'markerxyz')).toHaveLength(0);
    expect(extractRelevantRawExcerptWithLocation(rawSourceText, '海湾').rawExcerpt).toBe(expected);
    const external = sanitizeKnowledgeItemForExternal(card, { allowUserNote: false, isOnline: true });
    expect(external?.rawSourceText).toBe(expected);
    expect(external?.userNote).toBe('');
    const prompt = buildKnowledgeCardPromptContext(card);
    const instruction = buildVoiceSystemInstruction('doc_quiz', [card], false, { transport: 'gemini_live' });
    const reference = onlineReference(card);
    if (!expected) {
      expect(instruction).toContain('未提供画面');
      expect(instruction).not.toContain('默认机制');
      expect(reference.summary).toContain('未提供画面');
    }
    for (const value of [prompt, instruction, reference]) {
      expect(JSON.stringify(value)).not.toMatch(/markerxyz|LUMITALK_COMIC|本次已抓取前/);
      expect(JSON.stringify(value)).not.toContain('仅供自己参考');
      if (expected) expect(JSON.stringify(value)).toContain(expected);
    }
    expect(card.rawSourceText).toBe(rawSourceText);
    expect(sanitizeKnowledgeItemForExternal({ ...card, localOnly: true }, { allowUserNote: false, isOnline: true })).toBeNull();
  });

  it('漫画四种角度均为开放问题，题号也不能触发选择题评分', () => {
    const card = createCard({ rawSourceText: comic, chapterTitle: '灯塔', localOnly: true });
    for (const mode of ['explain', 'rewrite', 'scenario', 'discriminate'] as const) {
      const question = generateReadingRecall(card, 0, mode);
      expect(question).toMatchObject({ type: 'open', scenario: '灯塔', localOnlyBlockedOnline: true });
      expect(question.mode).not.toBe('discriminate');
      expect(parseDynamicQuizId(question.id)?.mode).toBe(question.mode);
      expect(JSON.stringify(question)).not.toMatch(/markerxyz|LUMITALK_COMIC/);
    }
  });
});

interface EnvOptions {
  llmGenerateStructured?: LLMProvider['generateStructured'];
  kvStorage?: KeyValueStorage;
  withOnlineEndpoint?: boolean;
}

async function setupEnv(options?: EnvOptions): Promise<{
  runtime: AppRuntime;
  repository: SqliteRepository;
  kvStorage: KeyValueStorage;
  endpointConfigStore: LocalEndpointConfigStore;
  secretStore: MemorySecretStore;
  generateStructuredMock: ReturnType<typeof vi.fn>;
}> {
  const db = new DatabaseSync(':memory:');
  const driver = createNodeSqliteDriver(db);
  const repository = new SqliteRepository(driver);
  const kvStorage = options?.kvStorage ?? createMemoryKeyValueStorage();
  const secretStore = new MemorySecretStore();
  const endpointConfigStore = new LocalEndpointConfigStore({
    storage: createMemoryKeyValueStorage(),
  });
  const bookSourceStore = new LocalBookSourceStore({
    storage: createMemoryKeyValueStorage(),
  });
  const offlineCoach = new LocalOfflineCoach();

  const generateStructuredMock = vi.fn(
    options?.llmGenerateStructured ??
      (async () => ({
        scenarios: [
          {
            tag: '复盘系统二',
            role: '急着拍板的产品总监',
            promptLine1: '周会上总监凭直觉想立刻砍掉一个核心实验。',
            promptLine2: '用本章「慢思考核查」稳住节奏，先对齐数据假设。',
            openingLine: '这个实验太慢了，我感觉没戏，今天干脆直接停了吧。',
            practiceGoal: '温和叫停直觉冲动，提出一个低成本验证步骤',
            sampleExpression:
              '练习示范（非原书引文）：「我理解您担心节奏被拖慢，不过这组样本还没跑满三天，咱们先看一眼核心留存再拍板行吗？」',
            difficulty: 'realistic' as const,
          },
          {
            tag: '识破锚定效应',
            role: '报出高价的外包供应商',
            promptLine1: '对方开场就抛出远超预算的参考报价。',
            promptLine2: '拆解对方的初始锚点，拉回项目真实工作量。',
            openingLine: '同类项目我们平时都是五十万起，给你们算四十万已经很实在了。',
            practiceGoal: '不被初始数字锚定，用分项成本重建谈判基准',
            sampleExpression:
              '练习示范（非原书引文）：「行业均价我们可以先放一边，咱们按这次实际需要的三个模块逐项核一下人天成本吧。」',
            difficulty: 'challenging' as const,
          },
          {
            tag: '克服损失厌恶',
            role: '犹豫不敢换岗的朋友',
            promptLine1: '朋友对新机会心动，却因为舍不得年终奖一直内耗。',
            promptLine2: '帮他把关注点从沉没损失拉回到未来三年增量。',
            openingLine: '新公司发展挺好，可现在走的话年底那笔奖金就白白丢了，好心疼。',
            practiceGoal: '共情损失感的同时，帮对方看清长期机会成本',
            sampleExpression:
              '练习示范（非原书引文）：「丢掉快到手的奖金确实肉疼，咱们如果把时间拉长到两年看，哪边让你更不想后悔？」',
            difficulty: 'gentle' as const,
          },
        ],
      }))
  );

  const mockProvider: LLMProvider = {
    id: 'mock-llm',
    chat: vi.fn(async () => 'ok'),
    generateStructured: generateStructuredMock as LLMProvider['generateStructured'],
    testConnection: vi.fn(async () => ({ ok: true, latencyMs: 12, message: 'ok' })),
  };

  if (options?.withOnlineEndpoint) {
    await endpointConfigStore.saveEndpoint({
      id: 'ep-test-gemini',
      providerId: 'gemini',
      name: '测试文字模型',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      model: 'gemini-3.5-flash-lite',
      requiresApiKey: true,
      isActive: true,
      updatedAt: FIXED_NOW,
    });
    await endpointConfigStore.setActiveEndpoint('ep-test-gemini');
    await secretStore.setApiKey('ep-test-gemini', 'test-key-123456');
  }

  const runtime = createAppRuntime({
    requireConnectedAI: false,
    platform: 'web',
    repository,
    secretStore,
    endpointConfigStore,
    bookSourceStore,
    offlineCoach,
    audioBridge: null,
    createLLMProvider: () => mockProvider,
    clock: () => new Date(FIXED_NOW),
  });

  setAppRuntimeForTests(runtime);
  setAppPreferencesStorageForTests(kvStorage);
  resetAppStoreForTests();

  return {
    runtime,
    repository,
    kvStorage,
    endpointConfigStore,
    secretStore,
    generateStructuredMock,
  };
}

afterEach(() => {
  resetAppStoreForTests();
  setAppPreferencesStorageForTests(null);
  resetAppRuntimeForTests();
  vi.restoreAllMocks();
});

describe('v5.10 书/章权限、全书目录提纲与按章 AI 场景升级', () => {
  it('1. setBookLocalOnly 可原子批量解锁/重锁整本书，且不波及其他书目', async () => {
    const env = await setupEnv();
    await useAppStore.getState().bootstrap(TODAY);

    await env.repository.knowledgeRepo.upsertItems([
      createCard({
        id: 'book-a-ch1',
        bookId: 'book-a',
        bookTitle: '思考，快与慢',
        chapterId: 'book-a::ch1',
        chapterTitle: '第一章 · 系统一与系统二',
        chapterIndex: 1,
        sectionIndex: 1,
        localOnly: true,
        rawSourceText: '系统一运行快且直觉化，系统二负责慢思考与复核。',
      }),
      createCard({
        id: 'book-a-ch2',
        bookId: 'book-a',
        bookTitle: '思考，快与慢',
        chapterId: 'book-a::ch2',
        chapterTitle: '第二章 · 锚定效应',
        chapterIndex: 2,
        sectionIndex: 1,
        localOnly: true,
        rawSourceText: '人们在做数字判断时极易受到最初参考值的影响。',
      }),
      createCard({
        id: 'book-b-ch1',
        bookId: 'book-b',
        sourceGroupId: 'book-a',
        bookTitle: '另一本隐私书',
        chapterId: 'book-b::ch1',
        chapterTitle: '第一章 · 隐私笔记',
        chapterIndex: 1,
        sectionIndex: 1,
        localOnly: true,
        rawSourceText: '这是另一本书的隐私笔记。',
      }),
    ]);
    await useAppStore.getState().refreshAll(TODAY);

    const unlockRes = await useAppStore.getState().setBookLocalOnly('book-a', false);
    expect(unlockRes.updatedCount).toBe(2);
    expect(unlockRes.localOnly).toBe(false);

    const afterUnlock = await env.repository.knowledgeRepo.listItems();
    expect(afterUnlock.find((i) => i.id === 'book-a-ch1')?.localOnly).toBe(false);
    expect(afterUnlock.find((i) => i.id === 'book-a-ch2')?.localOnly).toBe(false);
    expect(afterUnlock.find((i) => i.id === 'book-b-ch1')?.localOnly).toBe(true);

    const relockRes = await useAppStore.getState().setBookLocalOnly('book-a', true);
    expect(relockRes.updatedCount).toBe(2);
    const afterRelock = await env.repository.knowledgeRepo.listItems();
    expect(afterRelock.find((i) => i.id === 'book-a-ch1')?.localOnly).toBe(true);
    expect(afterRelock.find((i) => i.id === 'book-a-ch2')?.localOnly).toBe(true);
  });

  it('2. buildPermittedBookOutline 严过滤 localOnly 章节，且 book_only 指令注入目录仍保持 doc_quiz <= 1500 字', () => {
    const cards: KnowledgeItem[] = [
      createCard({
        id: 'c1',
        bookId: 'book-a',
        bookTitle: '思考，快与慢',
        chapterId: 'ch1',
        chapterTitle: '第一章 · 系统一与系统二',
        chapterIndex: 1,
        localOnly: false,
      }),
      createCard({
        id: 'c2',
        bookId: 'book-a',
        bookTitle: '思考，快与慢',
        chapterId: 'ch2',
        chapterTitle: '第二章 · 私密未授权草稿',
        chapterIndex: 2,
        localOnly: true,
      }),
      createCard({
        id: 'c3',
        bookId: 'book-a',
        bookTitle: '思考，快与慢',
        chapterId: 'ch3',
        chapterTitle: '第三章 · 损失厌恶与前景理论',
        chapterIndex: 3,
        localOnly: false,
      }),
    ];

    const onlineOutline = buildPermittedBookOutline(cards, true);
    expect(onlineOutline).toContain('第一章 · 系统一与系统二');
    expect(onlineOutline).toContain('第三章 · 损失厌恶与前景理论');
    expect(onlineOutline).not.toContain('私密未授权草稿');

    const instruction = buildVoiceSystemInstruction('doc_quiz', [cards[0]!], true, {
      bookScope: 'book_only',
      bookTitle: '思考，快与慢',
      chapterTitle: '第一章 · 系统一与系统二',
      bookOutline: onlineOutline,
    });
    expect(instruction).toContain('本书可检索章节目录');
    expect(instruction).toContain('第三章 · 损失厌恶与前景理论');
    expect(instruction).not.toContain('私密未授权草稿');
    expect(instruction.length).toBeLessThanOrEqual(MAX_DOC_QUIZ_INSTRUCTION_LENGTH);
  });

  it('3. generateChapterScenarios 严格拦截 localOnly（0 外发），授权后生成并持久化缓存，切章与换场景优先命中且 resetLearningData 清空', async () => {
    const env = await setupEnv({ withOnlineEndpoint: true });
    await useAppStore.getState().bootstrap(TODAY);

    await env.repository.knowledgeRepo.upsertItems([
      createCard({
        id: 'book-think-ch1',
        bookId: 'book-think',
        bookTitle: '思考，快与慢',
        chapterId: 'book-think::ch1',
        chapterTitle: '第一章 · 慢思考与锚定',
        chapterIndex: 1,
        sectionIndex: 1,
        localOnly: true,
        rawSourceText: '系统一依赖直觉，系统二负责慢思考、核查锚定效应和损失厌恶。',
      }),
    ]);
    await useAppStore.getState().refreshAll(TODAY);
    await useAppStore.getState().selectDialogueBookTarget(
      {
        bookId: 'book-think',
        bookTitle: '思考，快与慢',
        chapterId: 'book-think::ch1',
        chapterTitle: '第一章 · 慢思考与锚定',
        cardId: 'book-think-ch1',
      },
      'section_only'
    );

    // localOnly 时绝不调用在线模型
    const blockedRes = await useAppStore.getState().generateChapterScenarios();
    expect(blockedRes.ok).toBe(false);
    expect(blockedRes.blockedByLocalOnly).toBe(true);
    expect(env.generateStructuredMock).toHaveBeenCalledTimes(0);

    // 解锁整本书后再生成
    await useAppStore.getState().setBookLocalOnly('book-think', false);
    const genRes = await useAppStore.getState().generateChapterScenarios();
    expect(genRes.ok).toBe(true);
    expect(genRes.fromCache).toBe(false);
    expect(genRes.scenarios.length).toBe(3);
    expect(genRes.scenarios[0]!.id.startsWith('sc-ai-')).toBe(true);
    expect(env.generateStructuredMock).toHaveBeenCalledTimes(1);
    expect(useAppStore.getState().activeDialogueScenario?.id).toBe(
      genRes.scenarios[0]!.id
    );

    // 再次非 force 调用直接走本机缓存，0 新增模型调用
    const cachedRes = await useAppStore.getState().generateChapterScenarios();
    expect(cachedRes.ok).toBe(true);
    expect(cachedRes.fromCache).toBe(true);
    expect(env.generateStructuredMock).toHaveBeenCalledTimes(1);

    // 换场景优先在本章 3 个定制场景之间轮换，且绝不换书
    const s1 = useAppStore.getState().shuffleDialogueScenario();
    const s2 = useAppStore.getState().shuffleDialogueScenario();
    expect(s1.id).toBe(genRes.scenarios[1]!.id);
    expect(s2.id).toBe(genRes.scenarios[2]!.id);
    expect(useAppStore.getState().voiceBookId).toBe('book-think');

    // 重置 Store 内存态后重新 refreshAll，应从持久化缓存恢复并在选章时自动命中
    resetAppStoreForTests();
    await useAppStore.getState().refreshAll(TODAY);
    await useAppStore.getState().selectDialogueBookTarget(
      {
        bookId: 'book-think',
        bookTitle: '思考，快与慢',
        chapterId: 'book-think::ch1',
        chapterTitle: '第一章 · 慢思考与锚定',
        cardId: 'book-think-ch1',
      },
      'section_only'
    );
    expect(useAppStore.getState().activeDialogueScenario?.id.startsWith('sc-ai-')).toBe(
      true
    );

    // resetLearningData 彻底清空定制场景缓存
    const resetStatus = await useAppStore.getState().resetLearningData();
    expect(resetStatus).toBe('cleared');
    expect(Object.keys(useAppStore.getState().chapterScenariosCache)).toHaveLength(0);
  });

  it('指定长书末章时只装入该章内容，保留聚焦节的顺序', async () => {
    const env = await setupEnv();
    await env.runtime.initialize();
    const size = process.env.QY_LIBRARY_BENCH ? 10000 : 120;
    const cards = Array.from({ length: size }, (_, index) => {
      const chapter = Math.floor(index / 4) + 1;
      return createCard({
        id: 'c-' + index,
        bookId: 'test-long',
        bookTitle: '练习集',
        title: '和同事沟通的场景 ' + index,
        chapterId: 'ch-' + chapter,
        chapterIndex: chapter,
        chapterTitle: '第' + chapter + '章 表达',
        sectionIndex: index % 4 + 1,
        rawSourceText: '先听取对方意见，充分表达各自的需求，再达成共识。'.repeat(15),
        localOnly: true,
      });
    });
    vi.spyOn(env.repository.knowledgeRepo, 'listItems').mockResolvedValue(cards);
    const timings: number[] = [];
    for (let i = 0; i < (process.env.QY_LIBRARY_BENCH ? 7 : 1); i++) {
      const before = performance.now();
      const started = await env.runtime.services.voice.startVoiceCoachSession({
        voiceMode: 'doc_quiz',
        loadedKnowledgeIds: [cards[size - 1]!.id],
        bookScope: 'book_only',
        bookId: 'test-long',
        chapterId: 'ch-' + size / 4,
        transport: 'device_speech',
        callbacks: {
          onAudioOut: () => undefined,
          onTranscript: () => undefined,
          onError: () => undefined,
        },
      });
      timings.push(Math.round((performance.now() - before) * 100) / 100);
      expect(started.session.loadedKnowledgeIds).toEqual([
        cards[size - 1]!.id, ...cards.slice(-4, -1).map(c => c.id),
      ]);
    }
    if (process.env.QY_LIBRARY_BENCH) console.log(JSON.stringify({ size, timings }));
  });

  it('从跨书收窄到本书并调整提示时，不再把旧范围的卡片放回指令', async () => {
    const env = await setupEnv();
    await env.runtime.initialize();
    const { voice } = env.runtime.services;
    await env.repository.knowledgeRepo.upsertItems([
      createCard({ id: 'ctx-a', bookId: 'ctx-1', bookTitle: '练习', title: '保留材料', localOnly: true }),
      createCard({ id: 'ctx-b', bookId: 'ctx-2', bookTitle: '练习', title: '其他版本材料', localOnly: true }),
    ]);
    const started = await voice.startVoiceCoachSession({
      voiceMode: 'doc_quiz',
      loadedKnowledgeIds: ['ctx-b', 'ctx-a'],
      bookId: 'ctx-1',
      bookScope: 'all',
      transport: 'device_speech',
      callbacks: { onAudioOut: () => undefined, onTranscript: () => undefined, onError: () => undefined },
    });
    expect(started.systemInstruction).toContain('其他版本材料');
    const sessionId = started.session.id;
    const getItem = vi.spyOn(env.repository.knowledgeRepo, 'getItem');
    const listItems = vi.spyOn(env.repository.knowledgeRepo, 'listItems');
    await voice.updateSessionBookScope(sessionId, { bookScope: 'book_only', scopedBookId: 'ctx-1' });
    expect(voice.getActiveSystemInstruction(sessionId)).toContain('保留材料');
    expect(voice.getActiveSystemInstruction(sessionId)).not.toContain('其他版本材料');
    await voice.updateVoiceSessionSettings(sessionId, { enableLiveCoachingTips: false });
    expect(voice.getActiveSystemInstruction(sessionId)).not.toContain('其他版本材料');
    expect(listItems).toHaveBeenCalledTimes(2);
    expect(getItem).not.toHaveBeenCalled();
  });

  it('同源书籍和重复章节号不会扩大生成场景、精炼的选区', async () => {
    const env = await setupEnv({ withOnlineEndpoint: true });
    await env.runtime.initialize();
    const common = {
      bookTitle: '夜晚',
      chapterTitle: '月光',
      chapterId: 'same',
      sourceGroupId: 'moons',
      rawSourceText: '仰望夜空，观察月亮在不同日期的光亮和轮廓，记下自己的发现。',
    };
    await env.repository.knowledgeRepo.upsertItems([
      createCard({ ...common, id: 'moon-a', bookId: 'moons', localOnly: true }),
      createCard({ ...common, id: 'moon-old', localOnly: true }),
      createCard({ ...common, id: 'moon-b', bookId: 'other', localOnly: false }),
    ]);
    const { knowledge } = env.runtime.services;
    const scope = { bookId: 'moons', chapterId: 'same' };
    for (const input of [
      scope,
      { bookId: '', chapterId: 'same', cardId: 'moon-a' },
      { bookId: 'moons', chapterId: 'missing', cardId: 'moon-b' },
    ]) {
      const result = await knowledge.generateChapterScenarios(input);
      expect(result.usedOnlineModel).toBe(false);
      expect(env.generateStructuredMock).not.toHaveBeenCalled();
    }
    const distilled = await knowledge.distillSingleChapter(scope);
    expect(distilled.fallbackReason).toContain('仅本机');
    expect(env.generateStructuredMock).not.toHaveBeenCalled();
    const unlocked = await knowledge.setBookLocalOnly('moons', false);
    expect(unlocked.updatedIds.sort()).toEqual(['moon-a', 'moon-old']);
  });

  it('4. 仅本书（book_only）解锁整本书后，开聊系统指令含全书目录且可跨章检索本书其他章节（不串到 B 书）', async () => {
    const env = await setupEnv();
    await env.runtime.initialize();
    await env.repository.knowledgeRepo.upsertItems([
      createCard({
        id: 'think-1',
        bookId: 'book-think',
        bookTitle: '思考，快与慢',
        chapterId: 'think-ch-1',
        chapterTitle: '第一章 · 双系统思维',
        chapterIndex: 1,
        sectionIndex: 1,
        localOnly: true,
        rawSourceText: '双系统思维区分快直觉和慢分析。',
      }),
      createCard({
        id: 'think-2',
        sourceGroupId: 'book-think',
        bookTitle: '思考，快与慢',
        chapterId: 'think-ch-2',
        chapterTitle: '第二章 · 峰终定律记忆',
        chapterIndex: 2,
        sectionIndex: 1,
        localOnly: true,
        rawSourceText: '峰终定律指出人们对一段体验的记忆主要由高峰和结尾决定。',
      }),
      createCard({
        id: 'other-1',
        bookId: 'book-other',
        sourceGroupId: 'book-think',
        bookTitle: '思考，快与慢',
        chapterId: 'think-ch-1',
        chapterTitle: '第一章 · 峰终定律伪干扰',
        chapterIndex: 1,
        sectionIndex: 1,
        localOnly: false,
        rawSourceText: '无关书里也提到了峰终定律，但绝不应该在仅本书模式下被检索出来。',
      }),
    ]);

    await env.runtime.services.knowledge.setBookLocalOnly('book-think', false);

    const started = await env.runtime.services.voice.startVoiceCoachSession({
      voiceMode: 'doc_quiz',
      loadedKnowledgeIds: ['think-1', 'other-1'],
      bookScope: 'book_only',
      bookId: 'book-think',
      bookTitle: '思考，快与慢',
      chapterId: 'think-ch-1',
      chapterTitle: '第一章 · 双系统思维',
      transport: 'device_speech',
      callbacks: {
        onAudioOut: () => undefined,
        onTranscript: () => undefined,
        onError: () => undefined,
      },
    });

    expect(started.systemInstruction).toContain('第二章 · 峰终定律记忆');
    expect(started.systemInstruction).not.toContain('伪干扰');
    expect(started.session.loadedKnowledgeIds).toEqual(['think-1']);

    const toolRes = await env.runtime.services.voice.handleVoiceToolCall(
      {
        id: 'tc-book-only-other-ch',
        name: 'search_knowledge_base',
        args: { query: '峰终定律', limit: 5 },
      },
      {
        sessionId: started.session.id,
        bookScope: 'book_only',
        scopedBookId: 'book-think',
      }
    );
    expect(toolRes.ok).toBe(true);
    expect(toolRes.citedKnowledgeIds).toContain('think-2');
    expect(toolRes.citedKnowledgeIds).not.toContain('other-1');

    const section = await env.runtime.services.voice.handleVoiceToolCall(
      {
        id: 'tc-section-only-same-ch',
        name: 'search_knowledge_base',
        args: { query: '峰终定律', limit: 5 },
      },
      {
        sessionId: started.session.id,
        bookScope: 'section_only',
        scopedBookId: 'book-think',
        scopedChapterId: 'think-ch-1',
        scopedCardId: null,
      }
    );
    expect(section.citedKnowledgeIds).not.toContain('other-1');
    expect(section.citedKnowledgeIds).not.toContain('think-2');

    await env.repository.knowledgeRepo.upsertItems([
      createCard({
        id: 'think-1b',
        title: '同章其他节',
        bookId: 'book-think',
        chapterId: 'think-ch-1',
        sectionIndex: 2,
      }),
    ]);
    const narrow = await env.runtime.services.voice.startVoiceCoachSession({
      voiceMode: 'doc_quiz',
      loadedKnowledgeIds: ['think-1', 'think-1b', 'other-1'],
      bookScope: 'section_only',
      bookId: 'book-think',
      chapterId: 'think-ch-1',
      scopedCardId: 'think-1',
      transport: 'device_speech',
      callbacks: { onAudioOut: () => undefined, onTranscript: () => undefined, onError: () => undefined },
    });
    expect(narrow.session.loadedKnowledgeIds).toEqual(['think-1']);
    expect(narrow.systemInstruction).not.toContain('同章其他节');
  });

  it('5. 容错解析（LLM 漏写 sampleExpression 或 tag 超长仍成功）且冷启动 bootstrap 优先恢复缓存的本章 AI 场景', async () => {
    const sharedKv = createMemoryKeyValueStorage();
    const env = await setupEnv({
      withOnlineEndpoint: true,
      kvStorage: sharedKv,
      llmGenerateStructured: (async (_messages, schema) => {
        const raw = {
          scenarios: [
            {
              tag: '这是一个非常非常非常长的标签超过二十四个字符',
              role: '喜欢打断别人并急着给结论的部门主管',
              promptLine1: '周会上主管打断你直接拍板。',
              openingLine: '不用再测了，我觉得直接上线就行。',
              // 故意缺省 promptLine2 / practiceGoal / sampleExpression 模拟真实模型漏字段
              difficulty: 'realistic',
            },
          ],
        };
        return schema.parse(raw);
      }) as LLMProvider['generateStructured'],
    });
    await useAppStore.getState().bootstrap(TODAY);
    await env.repository.knowledgeRepo.upsertItems([
      createCard({
        id: 'think-resilient-1',
        bookId: 'book-resilient',
        bookTitle: '思考，快与慢',
        chapterId: 'book-resilient::ch2',
        chapterTitle: '第2章 注意力与努力',
        chapterIndex: 2,
        sectionIndex: 1,
        localOnly: false,
        rawSourceText: '系统二需要付出注意力与心理努力，高负荷心算会让人停下脚步。',
      }),
    ]);
    await useAppStore.getState().refreshAll(TODAY);
    await useAppStore.getState().selectDialogueBookTarget(
      {
        bookId: 'book-resilient',
        bookTitle: '思考，快与慢',
        chapterId: 'book-resilient::ch2',
        chapterTitle: '第2章 注意力与努力',
        cardId: 'think-resilient-1',
      },
      'book_only'
    );

    const genRes = await useAppStore.getState().generateChapterScenarios();
    expect(genRes.ok).toBe(true);
    expect(genRes.scenarios).toHaveLength(1);
    expect(genRes.scenarios[0]!.tag.length).toBeLessThanOrEqual(20);
    expect(genRes.scenarios[0]!.sampleExpression.length).toBeGreaterThan(0);

    // 模拟记住上次阅读位置并冷重启 bootstrap：必须恢复缓存的 sc-ai-* 场景，而非退回内置模板
    await sharedKv.setItem(
      'lumitalk.v57.dialogue_resume.v1',
      JSON.stringify({
        bookId: 'book-resilient',
        cardId: 'think-resilient-1',
        recent: [genRes.scenarios[0]!.id],
        scope: 'book_only',
      })
    );
    resetAppStoreForTests();
    await useAppStore.getState().bootstrap(TODAY);
    expect(useAppStore.getState().activeDialogueScenario?.id).toBe(
      genRes.scenarios[0]!.id
    );
  });

  it('6. 在线用户书 doc_quiz + book_only + 情景设定 + 全书目录同时开启时，指令严格 <= 1500 字且同时保留目录与原文节选', () => {
    const userCard = createCard({
      id: 'u-1',
      source: 'user',
      bookId: 'book-long',
      bookTitle: '思考，快与慢（第二版）',
      chapterId: 'ch-2',
      chapterTitle: '第2章 注意力与努力',
      localOnly: false,
      rawSourceText: '系统二需要付出注意力与心理努力。'.repeat(80),
    });
    const outline =
      '第1章 故事中的角色、第2章 注意力与努力、第3章 惰性控制器、第4章 联想的神奇力量、第5章 认知放松、第11章 锚定效应（共 49 章已授权）';
    const instruction = buildVoiceSystemInstruction('doc_quiz', [userCard], true, {
      transport: 'gemini_live',
      bookScope: 'book_only',
      bookTitle: '思考，快与慢（第二版）',
      chapterTitle: '第2章 注意力与努力',
      scenarioRole: '急着拍板的产品总监',
      scenarioPrompt: '周会上总监凭直觉想立刻砍掉核心实验，请你稳住节奏并用本章慢思考方法核查数据。',
      bookOutline: outline,
    });
    expect(instruction.length).toBeLessThanOrEqual(MAX_DOC_QUIZ_INSTRUCTION_LENGTH);
    expect(instruction).toContain('本书可检索章节目录');
    expect(instruction).toContain('【本节原文节选】');
    expect(instruction).toContain('系统二需要付出注意力与心理努力');
  });
});
