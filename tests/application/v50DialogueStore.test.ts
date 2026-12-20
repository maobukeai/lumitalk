import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createAppRuntime,
  resetAppRuntimeForTests,
  setAppRuntimeForTests,
  type AppRuntime,
} from '../../src/bootstrap';
import type {
  BookSourceBookItem,
  BookSourceCatalog,
  BookSourceCoversIndex,
  KnowledgeItem,
} from '../../src/domain/types';
import { LocalOfflineCoach } from '../../src/infrastructure/ai/offlineCoach';
import {
  computeSha256Hex,
  LocalBookSourceStore,
  type BookSourceFetchLike,
} from '../../src/infrastructure/bookSource';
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
  DIALOGUE_SCENARIOS,
  getScenariosForBook,
  getScenariosForCategory,
  rankBooksByInterests,
  resetAppStoreForTests,
  resolveBookCoverUrl,
  setAppPreferencesStorageForTests,
  useAppStore,
  USER_INTEREST_OPTIONS,
} from '../../src/state/useAppStore';
import { seedSampleKnowledgeItems } from '../helpers/sampleBooks';

const FIXED_NOW = '2026-12-18T10:00:00.000Z';
const TODAY = '2026-12-18';

function createFixedClock(iso = FIXED_NOW): () => Date {
  return () => new Date(iso);
}

interface TestEnv {
  runtime: AppRuntime;
  repository: SqliteRepository;
  kvStorage: KeyValueStorage;
  db: DatabaseSync;
}

function createTestCard(overrides: Partial<KnowledgeItem>): KnowledgeItem {
  return {
    id: 'card-default',
    title: '默认章节',
    dimension: 'empathy',
    source: 'user',
    sourceLabel: '测试图书',
    summary: '默认摘要',
    coreMechanism: '默认机制',
    commonPitfall: '默认误区',
    mantra: '默认口诀',
    exampleDialogue: '默认对话',
    userNote: '',
    mastery: 'new',
    nextReviewAt: '2026-12-25',
    reviewCount: 0,
    bookmarked: false,
    createdAt: FIXED_NOW,
    updatedAt: FIXED_NOW,
    ...overrides,
  };
}

function setupStoreEnv(options?: {
  bookSourceFetch?: BookSourceFetchLike;
  kvStorage?: KeyValueStorage;
}): TestEnv {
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

  const runtime = createAppRuntime({
    requireConnectedAI: false, // Legacy offline-provider compatibility fixture.
    platform: 'web',
    repository,
    secretStore,
    endpointConfigStore,
    bookSourceStore,
    offlineCoach,
    audioBridge: null,
    bookSourceFetch: options?.bookSourceFetch,
    clock: createFixedClock(),
  });

  setAppRuntimeForTests(runtime);
  setAppPreferencesStorageForTests(kvStorage);
  resetAppStoreForTests();

  return { runtime, repository, kvStorage, db };
}

afterEach(() => {
  resetAppStoreForTests();
  setAppPreferencesStorageForTests(null);
  resetAppRuntimeForTests();
  vi.restoreAllMocks();
});

describe('v5.0 Wave 2 — useAppStore 核心回归测试', () => {
  it('场景 1：A 书 → 全库 → 切回限当前书，原子恢复 lastScopedBookTarget 且检索 B 书独有词 0 命中（兼顾 Fail-Closed）', async () => {
    const env = setupStoreEnv();
    await useAppStore.getState().bootstrap(TODAY);

    // 1. 未选任何书时切 book_only：Fail-Closed，绝不放开为 all
    useAppStore.getState().setVoiceBookScope('book_only');
    expect(useAppStore.getState().voiceBookScope).toBe('book_only');
    expect(useAppStore.getState().voiceBookId).toBeNull();
    expect(useAppStore.getState().lastScopedBookTarget).toBeNull();

    // 2. 写入 A 书与 B 书的独有词卡片
    await env.repository.knowledgeRepo.upsertItem(
      createTestCard({
        id: 'card-book-a-1',
        bookId: 'book-alpha',
        bookTitle: '阿尔法沟通术',
        chapterId: 'book-alpha-ch-1',
        chapterTitle: '第一章 · 阿尔法倾听',
        title: '阿尔法倾听法',
        summary: '阿尔法独有秘诀：星辰回声倾听法。',
        rawSourceText: '星辰回声倾听法的核心是先复述对方的情绪再回应事实。',
      })
    );
    await env.repository.knowledgeRepo.upsertItem(
      createTestCard({
        id: 'card-book-b-1',
        bookId: 'book-beta',
        bookTitle: '贝塔谈判术',
        chapterId: 'book-beta-ch-1',
        chapterTitle: '第一章 · 贝塔锚定',
        title: '贝塔锚定法',
        summary: '贝塔独有秘诀：黑曜石报价锚定法。',
        rawSourceText: '黑曜石报价锚定法用于在加薪谈判中先稳住价值基线。',
      })
    );
    await useAppStore.getState().reloadKnowledge();

    // 3. 选中 A 书并启动离线语音会话
    await useAppStore.getState().selectDialogueBookTarget(
      {
        bookId: 'book-alpha',
        bookTitle: '阿尔法沟通术',
        chapterId: 'book-alpha-ch-1',
        chapterTitle: '第一章 · 阿尔法倾听',
        cardId: 'card-book-a-1',
      },
      'book_only'
    );
    expect(useAppStore.getState().voiceBookScope).toBe('book_only');
    expect(useAppStore.getState().voiceBookId).toBe('book-alpha');
    expect(useAppStore.getState().lastScopedBookTarget?.bookId).toBe('book-alpha');

    await useAppStore.getState().startVoiceSession({
      voiceMode: 'doc_quiz',
      bookId: 'book-alpha',
      bookTitle: '阿尔法沟通术',
      chapterId: 'book-alpha-ch-1',
      chapterTitle: '第一章 · 阿尔法倾听',
      bookScope: 'book_only',
      transport: 'device_speech',
    });
    const sid = useAppStore.getState().activeVoiceSessionId!;
    expect(sid).toBeTruthy();

    // 4. 切换到全库模式（all）— lastScopedBookTarget 绝不能被清空！
    useAppStore.getState().setVoiceBookScope('all');
    expect(useAppStore.getState().voiceBookScope).toBe('all');
    expect(useAppStore.getState().lastScopedBookTarget?.bookId).toBe('book-alpha');

    // 模拟全库模式或切模式把当前 voiceBookId 清空后，再切回限当前书
    useAppStore.setState({ voiceBookId: null, voiceBookTitle: null });
    useAppStore.getState().setVoiceBookScope('book_only');

    expect(useAppStore.getState().voiceBookScope).toBe('book_only');
    expect(useAppStore.getState().voiceBookId).toBe('book-alpha');
    expect(useAppStore.getState().voiceBookTitle).toBe('阿尔法沟通术');

    // 5. 切回限当前书后，检索 B 书独有词「黑曜石报价锚定法」必须 0 命中
    const groundingBeta = await env.runtime.services.voice.resolveTurnGrounding({
      sessionId: sid,
      userUtterance: '请解释黑曜石报价锚定法',
      bookScope: useAppStore.getState().voiceBookScope,
      scopedBookId: useAppStore.getState().voiceBookId,
      scopedChapterId: useAppStore.getState().voiceChapterId,
      isOffline: true,
    });
    expect(groundingBeta.citations).toHaveLength(0);
    expect(groundingBeta.status).toBe('not_found_in_scope');
  });

  it('场景 2：统一选段绑定 activePracticePassage 透传至语音启动，且换书自动清理杜绝跨书污染', async () => {
    const env = setupStoreEnv();
    await useAppStore.getState().bootstrap(TODAY);

    const startSpy = vi.spyOn(
      env.runtime.services.voice,
      'startVoiceCoachSession'
    );

    await useAppStore.getState().selectDialogueBookTarget({
      bookId: 'book-nvc',
      bookTitle: '非暴力沟通',
      chapterId: 'book-nvc-ch-1',
      chapterTitle: '第一章 · 区分观察与评论',
      cardId: 'kb-nvc-1',
    });

    useAppStore.getState().setPendingPracticePassage({
      passage: '先陈述镜头拍得到的事实，不要贴标签。尾句锚点_A书专属词',
      bookId: 'book-nvc',
      bookTitle: '非暴力沟通',
      chapterId: 'book-nvc-ch-1',
      chapterTitle: '第一章 · 区分观察与评论',
      cardId: 'kb-nvc-1',
      localOnly: false,
    });

    expect(useAppStore.getState().activePracticePassage?.passage).toContain(
      '尾句锚点_A书专属词'
    );
    expect(useAppStore.getState().pendingPracticePassage?.passage).toContain(
      '尾句锚点_A书专属词'
    );

    await useAppStore.getState().startVoiceSession({
      voiceMode: 'doc_quiz',
      bookId: 'book-nvc',
      bookTitle: '非暴力沟通',
      chapterId: 'book-nvc-ch-1',
      chapterTitle: '第一章 · 区分观察与评论',
      bookScope: 'book_only',
      transport: 'device_speech',
    });

    expect(startSpy).toHaveBeenCalledTimes(1);
    const firstCallArgs = startSpy.mock.calls[0]![0];
    expect(firstCallArgs.boundPassage?.passage).toContain('尾句锚点_A书专属词');
    expect(firstCallArgs.boundPassage?.bookId).toBe('book-nvc');

    // 换书到 B 书：自动清空旧书选段
    await useAppStore.getState().selectDialogueBookTarget({
      bookId: 'book-crucial',
      bookTitle: '关键对话',
      chapterId: null,
      chapterTitle: null,
      cardId: null,
    });

    expect(useAppStore.getState().activePracticePassage).toBeNull();
    expect(useAppStore.getState().pendingPracticePassage).toBeNull();

    // 在 B 书启动新会话：boundPassage 必须为 null，绝不残留 A 书旧句
    await useAppStore.getState().startVoiceSession({
      voiceMode: 'doc_quiz',
      bookId: 'book-crucial',
      bookTitle: '关键对话',
      bookScope: 'book_only',
      transport: 'device_speech',
    });
    expect(startSpy).toHaveBeenCalledTimes(2);
    expect(startSpy.mock.calls[1]![0].boundPassage).toBeNull();
  });

  it('场景 3：逐轮独立引用 — 第 1 轮命中卡片 A，第 2 轮无关提问 citations 必须为空且绝不回填第 1 轮引用', async () => {
    const env = setupStoreEnv();
    await useAppStore.getState().bootstrap(TODAY);

    await env.repository.knowledgeRepo.upsertItem(
      createTestCard({
        id: 'card-turn-a',
        bookId: 'book-turn-test',
        bookTitle: '测试专著',
        chapterId: 'book-turn-test-ch-1',
        chapterTitle: '第一章 · 镜面倾听',
        title: '镜面倾听法则',
        summary: '当对方情绪激动时使用翡翠镜面复述法来降温。',
        rawSourceText: '翡翠镜面复述法：用温和语气复述对方的核心感受与诉求。',
      })
    );
    await useAppStore.getState().reloadKnowledge();

    await useAppStore.getState().startVoiceSession({
      voiceMode: 'doc_quiz',
      bookId: 'book-turn-test',
      bookTitle: '测试专著',
      chapterId: 'book-turn-test-ch-1',
      chapterTitle: '第一章 · 镜面倾听',
      bookScope: 'book_only',
      transport: 'device_speech',
    });

    // 第 1 轮：命中卡片 A
    await useAppStore.getState().sendVoiceText('帮我练一下翡翠镜面复述法');
    const afterTurn1 = useAppStore.getState();
    const assistantAfter1 = afterTurn1.voiceTranscript.filter(
      (e) => e.role === 'assistant'
    );
    const turn1Assistant = assistantAfter1.at(-1);
    expect(turn1Assistant?.turnGrounding?.status).toBe('grounded');
    expect(turn1Assistant?.turnGrounding?.citations.length).toBeGreaterThan(0);
    expect(turn1Assistant?.turnGrounding?.citations[0]?.cardId).toBe(
      'card-turn-a'
    );
    expect(afterTurn1.lastTurnGrounding?.citations[0]?.cardId).toBe(
      'card-turn-a'
    );

    // 第 2 轮：提问完全无关的内容
    await useAppStore
      .getState()
      .sendVoiceText('火星殖民地核聚变推进器轨道参数XYZ999');
    const afterTurn2 = useAppStore.getState();
    const assistantAfter2 = afterTurn2.voiceTranscript.filter(
      (e) => e.role === 'assistant'
    );
    const turn2Assistant = assistantAfter2.at(-1);

    // 铁律：第 2 轮 citations 必须为空数组，绝不回填第 1 轮引用
    expect(turn2Assistant?.turnGrounding?.citations).toEqual([]);
    expect(turn2Assistant?.turnGrounding?.status).toBe('not_found_in_scope');
    expect(afterTurn2.lastTurnGrounding?.citations).toEqual([]);
    // 且第 1 轮自身保存的独立引用仍然完整保留
    expect(assistantAfter2[assistantAfter2.length - 2]?.turnGrounding?.citations[0]?.cardId).toBe(
      'card-turn-a'
    );
  });

  it('场景 4：换场景不换书（连续 3 次同 bookId 且场景 ID 不重复）& 到期复习卡连续 2 次换题均真正切换展示卡', async () => {
    const env = setupStoreEnv();
    await useAppStore.getState().bootstrap(TODAY);

    // 4A：换场景不换书
    await useAppStore.getState().selectDialogueBookTarget({
      bookId: 'book-nvc',
      bookTitle: '非暴力沟通',
      chapterId: null,
      chapterTitle: null,
      cardId: null,
    });
    const pickedScenarioIds: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      const next = useAppStore.getState().shuffleDialogueScenario();
      pickedScenarioIds.push(next.id);
      expect(useAppStore.getState().voiceBookId).toBe('book-nvc');
      expect(useAppStore.getState().lastScopedBookTarget?.bookId).toBe(
        'book-nvc'
      );
    }
    expect(new Set(pickedScenarioIds).size).toBe(3);

    // 4B：存在到期复习卡时连续 2 次换题均真正改变当前展示卡片（dailyStudyQueue[0]）
    await seedSampleKnowledgeItems(env.repository);
    await env.repository.knowledgeRepo.upsertItem(
      createTestCard({
        id: 'due-review-1',
        title: '到期复习卡一',
        mastery: 'learning',
        nextReviewAt: '2026-12-17',
        reviewCount: 2,
      })
    );
    await env.repository.knowledgeRepo.upsertItem(
      createTestCard({
        id: 'due-review-2',
        title: '到期复习卡二',
        mastery: 'learning',
        nextReviewAt: '2026-12-18',
        reviewCount: 1,
      })
    );
    await useAppStore.getState().refreshAll(TODAY);

    const pickDisplayed = (
      queue: ReturnType<typeof useAppStore.getState>['dailyStudyQueue']
    ) =>
      queue.find((r) => r.kind === 'review') ??
      queue.find((r) => r.kind === 'new') ??
      queue[0];

    const initialDisplayed = pickDisplayed(
      useAppStore.getState().dailyStudyQueue
    );
    expect(initialDisplayed).toBeDefined();
    expect(initialDisplayed?.kind).toBe('review');

    const queueAfter1 = await useAppStore.getState().shuffleTodayStudyCard();
    const displayedAfter1 = pickDisplayed(queueAfter1);
    expect(displayedAfter1).toBeDefined();
    expect(displayedAfter1?.item.id).not.toBe(initialDisplayed?.item.id);

    const queueAfter2 = await useAppStore.getState().shuffleTodayStudyCard();
    const displayedAfter2 = pickDisplayed(queueAfter2);
    expect(displayedAfter2).toBeDefined();
    expect(displayedAfter2?.item.id).not.toBe(displayedAfter1?.item.id);
    expect(displayedAfter2?.item.id).not.toBe(initialDisplayed?.item.id);
  });

  it('场景 5：兴趣推荐不影响当前对话书 + 兴趣与真实封面随备份完整导出与恢复（旧版备份清空封面防残留）', async () => {
    const env = setupStoreEnv();
    await useAppStore.getState().bootstrap(TODAY);
    await seedSampleKnowledgeItems(env.repository);
    await useAppStore.getState().refreshAll(TODAY);

    await useAppStore.getState().selectDialogueBookTarget({
      bookId: 'book-nvc',
      bookTitle: '非暴力沟通',
      chapterId: null,
      chapterTitle: null,
      cardId: null,
    });

    // 修改用户兴趣：绝不改变当前对话书
    await useAppStore.getState().setUserInterests(['workplace', 'negotiation']);
    expect(useAppStore.getState().userInterests).toEqual([
      'workplace',
      'negotiation',
    ]);
    expect(useAppStore.getState().hasCompletedInterestOnboarding).toBe(true);
    expect(useAppStore.getState().voiceBookId).toBe('book-nvc');
    expect(useAppStore.getState().lastScopedBookTarget?.bookId).toBe('book-nvc');

    // 设置真实封面并验证书架 bookShelf 透出 coverUri
    const sampleCover = 'https://cdn.example.com/covers/001.jpg';
    await useAppStore.getState().setBookCoverUri('book-nvc', sampleCover);
    expect(useAppStore.getState().bookCoversByBookId['book-nvc']).toBe(
      sampleCover
    );
    expect(useAppStore.getState().getBookById('book-nvc')?.coverUri).toBe(
      sampleCover
    );

    // 导出备份 -> 切换全新空白环境 -> 恢复备份 -> 100% 还原兴趣与封面
    const exported = await useAppStore.getState().exportBackup();
    expect(exported.snapshot.readingState?.userInterests).toEqual([
      'workplace',
      'negotiation',
    ]);
    expect(
      exported.snapshot.readingState?.bookCoversByBookId?.['book-nvc']
    ).toBe(sampleCover);

    setupStoreEnv();
    await useAppStore.getState().bootstrap(TODAY);
    expect(useAppStore.getState().userInterests).toEqual([]);
    expect(useAppStore.getState().bookCoversByBookId).toEqual({});

    const restored = await useAppStore.getState().importBackup(exported.json);
    expect(restored.ok).toBe(true);
    expect(useAppStore.getState().userInterests).toEqual([
      'workplace',
      'negotiation',
    ]);
    expect(useAppStore.getState().bookCoversByBookId['book-nvc']).toBe(
      sampleCover
    );
    expect(useAppStore.getState().getBookById('book-nvc')?.coverUri).toBe(
      sampleCover
    );

    // 旧版无 readingState 备份：清空 bookCoversByBookId 防止跨数据集残留
    const legacySnapshot = { ...exported.snapshot };
    delete (legacySnapshot as { readingState?: unknown }).readingState;
    const legacyRestored = await useAppStore
      .getState()
      .importBackup(JSON.stringify(legacySnapshot));
    expect(legacyRestored.ok).toBe(true);
    expect(useAppStore.getState().bookCoversByBookId).toEqual({});
  });

  it('场景 6：一键 ensureCatalogBookReadyForDialogue 自动下载→解析→入架→保存封面→锁定首个非版权页正文节，且验证 Re-exports', async () => {
    const bookText = [
      '版权信息',
      '本书版权归测试出版社所有。',
      '',
      '第一章 情绪稳定的底层逻辑',
      '当我们感到焦虑时，先停下来识别情绪背后的真实需求，而不是急于反驳对方。这是一段足够用于离线拆解和情景练习的正文内容。',
    ].join('\n');
    const bookBytes = new TextEncoder().encode(bookText);
    const bookSha256 = await computeSha256Hex(bookBytes);

    const catalogBook: BookSourceBookItem = {
      id: 'cat-book-emotion-1',
      code: '018',
      title: '情绪稳态指南',
      author: '林澈',
      categoryId: 'cat-emotion',
      dimension: 'sunshine',
      format: 'txt',
      path: './books/018-emotion.txt',
      sizeBytes: bookBytes.byteLength,
      sha256: bookSha256,
      coverPath: '018.jpg',
    };

    const catalog: BookSourceCatalog = {
      schemaVersion: 1,
      sourceName: '测试书源',
      updatedAt: FIXED_NOW,
      basePath: './books/',
      coversBasePath: './covers/',
      coversIndexPath: './covers.json',
      categories: [
        { id: 'cat-emotion', label: '情绪管理', dimension: 'sunshine' },
      ],
      books: [catalogBook],
    };

    const coversIndex: BookSourceCoversIndex = {
      schemaVersion: 1,
      updatedAt: FIXED_NOW,
      basePath: './covers/',
      covers: {
        '018': { path: '018.jpg', sizeBytes: 12000 },
      },
    };

    let bookDownloadCalls = 0;
    const mockFetch: BookSourceFetchLike = async (url) => {
      if (url.endsWith('catalog.json')) {
        return new Response(JSON.stringify(catalog), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.endsWith('covers.json')) {
        return new Response(JSON.stringify(coversIndex), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.endsWith('018-emotion.txt')) {
        bookDownloadCalls += 1;
        return new Response(bookBytes, {
          status: 200,
          headers: { 'content-type': 'text/plain; charset=utf-8' },
        });
      }
      return new Response('not found', { status: 404 });
    };

    setupStoreEnv({ bookSourceFetch: mockFetch });
    await useAppStore.getState().bootstrap(TODAY);

    const saved = await useAppStore.getState().saveBookSource({
      name: '测试书源',
      catalogUrl: 'https://books.example.com/catalog.json',
      authType: 'none',
    });
    expect(saved).not.toBeNull();
    const sourceId = saved!.id;

    const loadedCatalog = await useAppStore
      .getState()
      .loadBookSourceCatalog(sourceId);
    expect(loadedCatalog?.books).toHaveLength(1);
    expect(
      useAppStore.getState().bookSourceCoversBySourceId[sourceId]?.covers['018']
        ?.path
    ).toBe('018.jpg');
    expect(
      useAppStore.getState().getCoverUriForCatalogBook(sourceId, catalogBook)
    ).toBe('https://books.example.com/covers/018.jpg');

    // 首次一键「用这本对话」：下载并入架、保存封面、锁定首个非版权页正文节
    const ready1 = await useAppStore
      .getState()
      .ensureCatalogBookReadyForDialogue(sourceId, catalogBook);
    expect(ready1.ok).toBe(true);
    expect(ready1.bookId).toBe(`booksource:${sourceId}:${catalogBook.id}`);
    expect(bookDownloadCalls).toBe(1);
    expect(useAppStore.getState().voiceBookId).toBe(ready1.bookId);
    expect(useAppStore.getState().lastScopedBookTarget?.bookId).toBe(
      ready1.bookId
    );
    expect(
      useAppStore.getState().bookCoversByBookId[ready1.bookId!]
    ).toBe('https://books.example.com/covers/018.jpg');
    expect(
      useAppStore.getState().getBookById(ready1.bookId!)?.coverUri
    ).toBe('https://books.example.com/covers/018.jpg');

    // 再次调用：直接复用已导入原书，不再重复下载
    const ready2 = await useAppStore
      .getState()
      .ensureCatalogBookReadyForDialogue(sourceId, catalogBook);
    expect(ready2.ok).toBe(true);
    expect(ready2.bookId).toBe(ready1.bookId);
    expect(bookDownloadCalls).toBe(1);

    // 验证 Re-exports 完整可用
    expect(USER_INTEREST_OPTIONS.length).toBe(7);
    expect(DIALOGUE_SCENARIOS.length).toBeGreaterThanOrEqual(50);
    expect(
      getScenariosForBook({ title: '非暴力沟通', dimension: 'empathy' }).length
    ).toBeGreaterThan(0);
    expect(getScenariosForCategory('empathy', 3).length).toBeGreaterThan(0);
    expect(
      rankBooksByInterests(
        [{ title: '非暴力沟通', dimension: 'empathy' }],
        ['empathy']
      )
    ).toHaveLength(1);
    expect(
      resolveBookCoverUrl(
        'https://books.example.com/catalog.json',
        catalogBook,
        catalog,
        coversIndex
      )
    ).toBe('https://books.example.com/covers/018.jpg');
  });
});
