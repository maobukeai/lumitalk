import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it, vi } from 'vitest';
import {
  createBookSourceUseCases,
  createSettingsUseCases,
  LEGACY_BACKUP_READING_STATE_WARNING,
  previewBackupImportSummary,
} from '../../src/application';
import type {
  BackupReadingState,
  BackupSnapshot,
  BookSourceCatalog,
  BookSourceConfig,
  KnowledgeItem,
} from '../../src/domain/types';
import {
  BACKUP_EXPORT_NOTICE,
  parseBackupSnapshotJson,
  serializeBackupSnapshot,
  validateBackupSnapshot,
} from '../../src/infrastructure/backup/backupSerializer';
import {
  buildBookSourceCatalogScopeFingerprint,
  buildBookSourceSecretId,
  encodeUtf8ToBase64,
  LocalBookSourceStore,
  type BookSourceFetchLike,
  type BookSourceStore,
} from '../../src/infrastructure/bookSource';
import {
  createNodeSqliteDriver,
  SqliteRepository,
} from '../../src/infrastructure/database/sqliteRepository';
import {
  createMemoryKeyValueStorage,
  LocalEndpointConfigStore,
  MemorySecretStore,
} from '../../src/infrastructure/storage/secretStore';

const NOW = '2026-12-18T10:00:00.000Z';
const LATER = '2026-12-18T12:30:00.000Z';

function makeKnowledgeCard(overrides: Partial<KnowledgeItem> = {}): KnowledgeItem {
  return {
    id: 'kb-nvc-1',
    title: '第一章 区分观察与评论',
    dimension: 'empathy',
    source: 'builtin',
    sourceLabel: '精选精读 · 非暴力沟通',
    summary: '先陈述可验证的客观事实，不夹带主观定性。',
    coreMechanism: '评判会激活对方防御，观察则保留对话安全感。',
    commonPitfall: '把猜测和标签当成事实。',
    mantra: '先讲镜头拍得到的事实。',
    exampleDialogue: '刚才我们约七点，现在七点二十了，我有点担心路上是否堵车。',
    userNote: '开会沟通前默念',
    mastery: 'learning',
    nextReviewAt: '2026-12-19',
    reviewCount: 1,
    bookmarked: true,
    createdAt: NOW,
    updatedAt: NOW,
    bookId: 'book-nvc',
    bookTitle: '非暴力沟通',
    bookAuthor: '晴语原创精读',
    bookCoverColor: '#C85A28',
    chapterId: 'book-nvc-ch-1',
    chapterIndex: 1,
    chapterTitle: '第一章 · 区分观察与评论',
    lifeCase: '同事迟到时避免说“你总是不守时”。',
    ...overrides,
  };
}

function makeSampleCatalog(sourceName: string, bookTitle: string): BookSourceCatalog {
  return {
    schemaVersion: 1,
    sourceName,
    updatedAt: NOW,
    basePath: './books/',
    categories: [{ id: 'cat-empathy', label: '共情情商', dimension: 'empathy' }],
    books: [
      {
        id: 'book-001',
        code: '001',
        title: bookTitle,
        author: '晴语作者',
        year: 2026,
        categoryId: 'cat-empathy',
        dimension: 'empathy',
        format: 'txt',
        path: '001.txt',
        sizeBytes: 128,
        description: '测试书目',
      },
    ],
  };
}

async function createSqliteBackupHarness() {
  const db = new DatabaseSync(':memory:');
  const repository = new SqliteRepository(createNodeSqliteDriver(db));
  await repository.initialize();
  const secretStore = new MemorySecretStore();
  const endpointConfigStore = new LocalEndpointConfigStore({
    storage: createMemoryKeyValueStorage(),
  });
  const settings = createSettingsUseCases({
    repository,
    secretStore,
    endpointConfigStore,
    clock: () => new Date(NOW),
  });
  return { db, repository, secretStore, endpointConfigStore, settings };
}

async function seedFullElevenTables(repository: SqliteRepository) {
  const card1 = makeKnowledgeCard({
    id: 'kb-nvc-1',
    bookId: 'book-nvc',
    chapterIndex: 1,
    chapterTitle: '第一章 · 区分观察与评论',
  });
  const card2 = makeKnowledgeCard({
    id: 'kb-nvc-2',
    title: '第二章 体会并表达感受',
    bookId: 'book-nvc',
    chapterId: 'book-nvc-ch-2',
    chapterIndex: 2,
    chapterTitle: '第二章 · 体会并表达感受',
    mastery: 'new',
    bookmarked: false,
  });
  const looseCard = makeKnowledgeCard({
    id: 'kb-user-loose-1',
    title: '零散读书随笔',
    source: 'user',
    bookId: null,
    sourceGroupId: null,
    bookTitle: '',
    chapterIndex: 1,
    chapterTitle: '随笔',
  });

  await repository.knowledgeRepo.upsertItem(card1);
  await repository.knowledgeRepo.upsertItem(card2);
  await repository.knowledgeRepo.upsertItem(looseCard);

  await repository.growthRepo.upsertCheckin({
    date: '2026-12-18',
    mood: 5,
    tasks: {
      energy: { completed: true, completedAt: NOW, dimension: 'sunshine' },
      action: {
        completed: false,
        actionId: 'act-1',
        dimension: 'charm',
      },
      gratitude: { completed: false, dimension: 'sunshine' },
      shownActionIds: ['act-1'],
    },
    goodThings: ['午后安静读完两章书'],
    updatedAt: NOW,
  });

  await repository.growthRepo.insertThoughtRecord({
    id: 'th-v41-1',
    date: '2026-12-18',
    fact: '消息两小时未回',
    feeling: '有点忐忑',
    assumption: '对方生我气了',
    actionableStep: '先专心读书，晚上再轻松问候',
    createdAt: NOW,
  });

  const checkinEventKey = JSON.stringify(['checkin', '2026-12-18', 'energy']);
  await repository.growthRepo.tryInsertRewardEvent({
    eventKey: checkinEventKey,
    sourceType: 'checkin',
    sourceId: '2026-12-18',
    createdAt: NOW,
  });
  await repository.growthRepo.insertXpLedgerEntries([
    {
      id: 'xp-v41-1',
      eventKey: checkinEventKey,
      dimension: 'sunshine',
      delta: 5,
    },
  ]);

  await repository.careRepo.upsertProfile({
    id: 'prof-v41-1',
    nickname: '小晴',
    relationship: '挚友',
    likes: '手冲耶加雪菲',
    dislikesTaboos: '香菜',
    careDetails: '加班后喜欢喝温水',
    recentEvents: '准备晋升答辩',
    importantDates: [
      { id: 'date-1', label: '生日', kind: 'annual', monthDay: '12-20' },
    ],
    archived: false,
    updatedAt: NOW,
  });

  await repository.careRepo.insertNote({
    id: 'cn-v41-1',
    profileId: 'prof-v41-1',
    noteType: 'detail',
    content: '记住她喜欢少冰微糖',
    createdAt: NOW,
  });

  await repository.knowledgeRepo.upsertCurriculumProgress({
    itemId: 'sc-empathy-1',
    itemType: 'scenario',
    status: 'in_progress',
    attempts: 1,
    activeAttemptId: 'att-1',
    lastChoicePath: ['n1:o1'],
    bookmarked: true,
    updatedAt: NOW,
  });

  await repository.coachRepo.upsertSession({
    id: 'cs-v41-1',
    mode: 'roleplay',
    presetId: 'preset-icebreak',
    title: '温和表达练习',
    profileId: 'prof-v41-1',
    isOffline: true,
    endpointId: null,
    context: { scene: '初次见面' },
    status: 'active',
    review: null,
    createdAt: NOW,
    updatedAt: NOW,
  });

  await repository.coachRepo.insertMessage({
    id: 'cm-v41-1',
    sessionId: 'cs-v41-1',
    turnId: 'turn-1',
    seq: 1,
    role: 'user',
    content: '你好呀，很高兴认识你。',
    structured: null,
    createdAt: NOW,
  });

  await repository.voiceRepo.upsertSession({
    id: 'vs-v41-1',
    voiceMode: 'kb_rag',
    transport: 'device_speech',
    endpointId: null,
    loadedKnowledgeIds: ['kb-nvc-1'],
    citedKnowledgeIds: ['kb-nvc-1'],
    durationSec: 65,
    prosody: {
      wordsPerMin: 165,
      pauseNote: '停顿自然',
      fillerCount: 1,
      relaxationScore: 4,
    },
    transcript: [{ role: 'user', text: '我先复述你的感受再提建议', timestamp: NOW }],
    review: null,
    status: 'active',
    isDemo: false,
    createdAt: NOW,
    updatedAt: NOW,
  });

  return { card1, card2, looseCard };
}

describe('v4.1 Wave 1A: 完整阅读数据备份恢复 + 私有书源凭据与缓存严格隔离', () => {
  describe('1. 完整阅读数据纳入 BackupSnapshot', () => {
    it('1) 完整导出/导入回环保留 11 表 + 阅读进度(scrollOffset=780)/书签/划线笔记/收藏回复/阅读偏好，且夹带 apiKey/token 时会被剥离或拦截', async () => {
      const sourceHarness = await createSqliteBackupHarness();
      const targetHarness = await createSqliteBackupHarness();

      try {
        await seedFullElevenTables(sourceHarness.repository);

        const readingState: BackupReadingState = {
          readingProgressByBook: {
            'book-nvc': {
              bookId: 'book-nvc',
              cardId: 'kb-nvc-2',
              chapterIndex: 2,
              chapterTitle: '第二章 · 体会并表达感受',
              scrollOffset: 780,
              completedCardIds: ['kb-nvc-1'],
              bookmarkedCardIds: ['kb-nvc-1', 'kb-nvc-2'],
              updatedAt: LATER,
            },
            'book-user-loose-notes': {
              bookId: 'book-user-loose-notes',
              cardId: '',
              chapterIndex: 0,
              chapterTitle: '',
              scrollOffset: 0,
              completedCardIds: [],
              bookmarkedCardIds: ['kb-user-loose-1'],
              updatedAt: '1970-01-01T00:00:00.000Z',
            },
          },
          readingNotes: [
            {
              id: 'rnote-1',
              bookId: 'book-nvc',
              bookTitle: '非暴力沟通',
              chapterIndex: 1,
              chapterTitle: '第一章 · 区分观察与评论',
              cardId: 'kb-nvc-1',
              passage: '先陈述可验证的客观事实，不夹带主观定性。',
              note: '下次沟通前先把结论换成具体时间地点。',
              createdAt: NOW,
            },
            {
              id: 'rnote-2',
              bookId: 'book-nvc',
              bookTitle: '非暴力沟通',
              chapterIndex: 2,
              chapterTitle: '第二章 · 体会并表达感受',
              cardId: 'kb-nvc-2',
              passage: '表达感受而不是想法。',
              note: '说“我有点担心”比“你不在乎”更容易被接住。',
              createdAt: LATER,
            },
          ],
          favoriteReplies: [
            {
              id: 'fav-1',
              text: '听起来你这周扛了不少事，先喘口气，我们一起慢慢理顺。',
              source: 'advisor',
              savedAt: NOW,
              topicLabel: '情绪接住',
              cardId: 'kb-nvc-1',
            },
            {
              id: 'fav-2',
              text: '我特别欣赏你刚才把方案利弊都提前写清楚了。',
              source: 'voice',
              savedAt: LATER,
            },
          ],
          readerPreferences: {
            readerFontSize: 22,
            readerNightMode: true,
            showGrowthWidgets: false,
            readerLineHeight: 'relaxed',
            readerFontFamily: 'serif',
          },
        };

        // 验证 BACKUP_EXPORT_NOTICE 明确覆盖阅读数据且声明不含 API 密钥/书源凭证
        expect(BACKUP_EXPORT_NOTICE).toContain('11 项成长记录');
        expect(BACKUP_EXPORT_NOTICE).toContain('阅读进度');
        expect(BACKUP_EXPORT_NOTICE).toContain('书签');
        expect(BACKUP_EXPORT_NOTICE).toContain('划线笔记');
        expect(BACKUP_EXPORT_NOTICE).toContain('收藏回复');
        expect(BACKUP_EXPORT_NOTICE).toContain('书源凭证');

        // 导出包含 readingState
        const exported = await sourceHarness.settings.exportAppBackup({
          readingState,
        });
        expect(exported.notice).toBe(BACKUP_EXPORT_NOTICE);
        expect(exported.snapshot.readingState).toEqual(readingState);

        // 预览摘要（不落库）准确反映 11 表和阅读记录数量
        const preview = previewBackupImportSummary(exported.json);
        expect(preview.ok).toBe(true);
        expect(preview.hasReadingState).toBe(true);
        expect(preview.legacyWarning).toBeUndefined();
        expect(preview.tableCounts?.knowledge_items).toBe(3);
        expect(preview.readingCounts).toEqual({
          books: 2,
          bookmarks: 3,
          notes: 2,
          favorites: 2,
        });

        // 校验解析返回 hasReadingState: true
        const validated = parseBackupSnapshotJson(exported.json);
        expect(validated.ok).toBe(true);
        if (validated.ok) {
          expect(validated.hasReadingState).toBe(true);
          expect(validated.snapshot.readingState).toEqual(readingState);
        }

        // 导入到全新的目标库，核验 11 表 + 完整 readingState 100% 一致
        const imported = await targetHarness.settings.importAppBackup(
          exported.json
        );
        expect(imported.ok).toBe(true);
        if (imported.ok) {
          expect(imported.hasReadingState).toBe(true);
          expect(imported.readingState).toEqual(readingState);
          expect(
            imported.readingState?.readingProgressByBook['book-nvc']
              ?.scrollOffset
          ).toBe(780);
          expect(
            imported.readingState?.readingProgressByBook['book-nvc']
              ?.completedCardIds
          ).toEqual(['kb-nvc-1']);
          expect(
            imported.readingState?.readingProgressByBook['book-nvc']
              ?.bookmarkedCardIds
          ).toEqual(['kb-nvc-1', 'kb-nvc-2']);
          expect(imported.readingState?.readingNotes).toHaveLength(2);
          expect(imported.readingState?.favoriteReplies).toHaveLength(2);
          expect(imported.readingState?.readerPreferences).toEqual({
            readerFontSize: 22,
            readerNightMode: true,
            showGrowthWidgets: false,
            readerLineHeight: 'relaxed',
            readerFontFamily: 'serif',
          });
        }
        const restoredKnowledge =
          await targetHarness.repository.knowledgeRepo.listItems();
        expect(restoredKnowledge).toHaveLength(3);

        // 安全防线 1：序列化时若 readingState 夹带 apiKey/token 字段，自动剥离且绝不落入输出 JSON
        const dirtySnapshot = {
          ...exported.snapshot,
          readingState: {
            ...readingState,
            apiKey: 'sk-should-be-stripped-999',
            readingNotes: [
              {
                ...readingState.readingNotes[0]!,
                token: 'bearer-should-be-stripped-888',
              },
            ],
          },
        } as unknown as BackupSnapshot;
        const sanitizedJson = serializeBackupSnapshot(dirtySnapshot);
        expect(sanitizedJson).not.toContain('sk-should-be-stripped-999');
        expect(sanitizedJson).not.toContain('bearer-should-be-stripped-888');
        expect(sanitizedJson).not.toContain('"apiKey"');
        expect(sanitizedJson).not.toContain('"token"');

        // 安全防线 2：导入 JSON 中若手工夹带 apiKey/token，必须被 validateBackupSnapshot / importAppBackup 严格拦截
        const injectedRaw = JSON.parse(exported.json) as Record<string, unknown>;
        (injectedRaw.readingState as Record<string, unknown>).apiKey =
          'sk-injected-evil-key';
        const rejectedSecret = await targetHarness.settings.importAppBackup(
          JSON.stringify(injectedRaw)
        );
        expect(rejectedSecret.ok).toBe(false);
        if (!rejectedSecret.ok) {
          expect(rejectedSecret.message).toContain('敏感密钥字段');
        }

        const injectedNested = JSON.parse(exported.json) as {
          readingState: { favoriteReplies: Array<Record<string, unknown>> };
        };
        injectedNested.readingState.favoriteReplies[0]!.token =
          'tok-injected-nested';
        const rejectedNested = validateBackupSnapshot(injectedNested);
        expect(rejectedNested.ok).toBe(false);
        if (!rejectedNested.ok) {
          expect(rejectedNested.message).toContain('敏感密钥字段');
        }
      } finally {
        await sourceHarness.repository.close();
        await targetHarness.repository.close();
      }
    });

    it('2) 指向不存在 cardId / 重复笔记 ID / 越界字号的损坏 readingState 被 validateBackupSnapshot 严格拒绝', async () => {
      const harness = await createSqliteBackupHarness();
      try {
        await seedFullElevenTables(harness.repository);
        const baseSnapshot = await harness.repository.exportSnapshot();

        // A. readingNotes[].cardId 指向不存在的孤儿卡片
        const badNoteCard: BackupSnapshot = {
          ...baseSnapshot,
          readingState: {
            readingProgressByBook: {},
            readingNotes: [
              {
                id: 'rnote-orphan',
                bookId: 'book-nvc',
                bookTitle: '非暴力沟通',
                chapterIndex: 1,
                chapterTitle: '第一章',
                cardId: 'kb-does-not-exist',
                passage: '原文片段',
                note: '孤儿笔记',
                createdAt: NOW,
              },
            ],
            favoriteReplies: [],
          },
        };
        const resNote = validateBackupSnapshot(badNoteCard);
        expect(resNote.ok).toBe(false);
        if (!resNote.ok) {
          expect(resNote.message).toContain('kb-does-not-exist');
        }

        // B. readingProgressByBook[bookId].cardId 指向不存在的卡片
        const badProgressCard: BackupSnapshot = {
          ...baseSnapshot,
          readingState: {
            readingProgressByBook: {
              'book-nvc': {
                bookId: 'book-nvc',
                cardId: 'kb-ghost-pos',
                chapterIndex: 1,
                chapterTitle: '第一章',
                scrollOffset: 100,
                completedCardIds: [],
                bookmarkedCardIds: [],
                updatedAt: NOW,
              },
            },
            readingNotes: [],
            favoriteReplies: [],
          },
        };
        const resPos = validateBackupSnapshot(badProgressCard);
        expect(resPos.ok).toBe(false);
        if (!resPos.ok) {
          expect(resPos.message).toContain('kb-ghost-pos');
        }

        // C. completedCardIds / bookmarkedCardIds 指向不存在的卡片
        const badBookmarkCard: BackupSnapshot = {
          ...baseSnapshot,
          readingState: {
            readingProgressByBook: {
              'book-nvc': {
                bookId: 'book-nvc',
                cardId: 'kb-nvc-1',
                chapterIndex: 1,
                chapterTitle: '第一章',
                scrollOffset: 0,
                completedCardIds: ['kb-nvc-1', 'kb-ghost-completed'],
                bookmarkedCardIds: ['kb-ghost-bookmark'],
                updatedAt: NOW,
              },
            },
            readingNotes: [],
            favoriteReplies: [],
          },
        };
        const resBookmarks = validateBackupSnapshot(badBookmarkCard);
        expect(resBookmarks.ok).toBe(false);
        if (!resBookmarks.ok) {
          expect(resBookmarks.message).toContain('kb-ghost-completed');
          expect(resBookmarks.message).toContain('kb-ghost-bookmark');
        }

        // D. readingNotes 重复 ID
        const duplicateNoteIds: BackupSnapshot = {
          ...baseSnapshot,
          readingState: {
            readingProgressByBook: {},
            readingNotes: [
              {
                id: 'dup-note-1',
                bookId: 'book-nvc',
                bookTitle: '非暴力沟通',
                chapterIndex: 1,
                chapterTitle: '第一章',
                cardId: 'kb-nvc-1',
                passage: '摘录 1',
                note: '批注 1',
                createdAt: NOW,
              },
              {
                id: 'dup-note-1',
                bookId: 'book-nvc',
                bookTitle: '非暴力沟通',
                chapterIndex: 2,
                chapterTitle: '第二章',
                cardId: 'kb-nvc-2',
                passage: '摘录 2',
                note: '批注 2',
                createdAt: LATER,
              },
            ],
            favoriteReplies: [],
          },
        };
        const resDup = validateBackupSnapshot(duplicateNoteIds);
        expect(resDup.ok).toBe(false);
        if (!resDup.ok) {
          expect(resDup.message).toContain('重复的笔记 id');
        }

        // E. 越界字号 (16..30) 与负数 scrollOffset 被 Schema 拦截
        const badPrefs: BackupSnapshot = {
          ...baseSnapshot,
          readingState: {
            readingProgressByBook: {
              'book-nvc': {
                bookId: 'book-nvc',
                cardId: 'kb-nvc-1',
                chapterIndex: 1,
                chapterTitle: '第一章',
                scrollOffset: -10,
                completedCardIds: [],
                bookmarkedCardIds: [],
                updatedAt: NOW,
              },
            },
            readingNotes: [],
            favoriteReplies: [],
            readerPreferences: {
              readerFontSize: 42,
              readerNightMode: false,
              showGrowthWidgets: true,
            },
          },
        };
        expect(validateBackupSnapshot(badPrefs).ok).toBe(false);
      } finally {
        await harness.repository.close();
      }
    });

    it('3) 不含 readingState 的旧版 v1/v2/v3 备份仍可通过校验并返回 hasReadingState: false 及丢失告警', async () => {
      const harness = await createSqliteBackupHarness();
      try {
        await seedFullElevenTables(harness.repository);
        const exported = await harness.settings.exportAppBackup();
        expect(exported.snapshot.readingState).toBeUndefined();

        for (const schemaVersion of [1, 2, 3] as const) {
          const legacySnapshot: BackupSnapshot = {
            ...exported.snapshot,
            schemaVersion,
          };
          const legacyJson = JSON.stringify(legacySnapshot);

          const validation = validateBackupSnapshot(legacySnapshot);
          expect(validation.ok).toBe(true);
          if (validation.ok) {
            expect(validation.hasReadingState).toBe(false);
            expect(validation.snapshot.readingState).toBeUndefined();
          }

          const preview = previewBackupImportSummary(legacyJson);
          expect(preview.ok).toBe(true);
          expect(preview.hasReadingState).toBe(false);
          expect(preview.readingCounts).toBeUndefined();
          expect(preview.legacyWarning).toBe(LEGACY_BACKUP_READING_STATE_WARNING);
        }

        const importRes = await harness.settings.importAppBackup(exported.json);
        expect(importRes.ok).toBe(true);
        if (importRes.ok) {
          expect(importRes.hasReadingState).toBe(false);
          expect(importRes.readingState).toBeNull();
        }
      } finally {
        await harness.repository.close();
      }
    });
  });

  describe('2. 私有书源凭据与目录缓存严格隔离', () => {
    it('4) 换站保存中途 clearCachedCatalog 抛错时，旧凭据 token-A 先被销毁且绝不会发给源 B（含防御纵深隔离）', async () => {
      const seenRequests: Array<{ url: string; auth?: string }> = [];
      const catalogA = makeSampleCatalog('站点 A 书库', 'A 站书籍');
      const catalogB = makeSampleCatalog('站点 B 书库', 'B 站书籍');

      const fetchImpl: BookSourceFetchLike = async (url, init) => {
        const headers = (init?.headers ?? {}) as Record<string, string>;
        seenRequests.push({ url, auth: headers.Authorization });
        if (url === 'https://site-a.example/catalog.json') {
          if (headers.Authorization !== 'Bearer token-A') {
            return new Response('Unauthorized', { status: 401 });
          }
          return new Response(JSON.stringify(catalogA), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        if (url === 'https://site-b.example/catalog.json') {
          return new Response(JSON.stringify(catalogB), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        return new Response('Not Found', { status: 404 });
      };

      const storage = createMemoryKeyValueStorage();
      const store = new LocalBookSourceStore({ storage });
      const secretStore = new MemorySecretStore();
      const db = new DatabaseSync(':memory:');
      const repository = new SqliteRepository(createNodeSqliteDriver(db));
      await repository.initialize();

      try {
        let tick = 0;
        const useCases = createBookSourceUseCases({
          store,
          secretStore,
          repository,
          fetchImpl,
          clock: () =>
            new Date(Date.parse('2026-12-18T10:00:00.000Z') + tick++ * 1000),
        });

        // 1. 先保存源 A（Bearer token-A）并拉取缓存目录
        const savedA = await useCases.saveBookSource({
          id: 'src-switch-fail',
          name: '站点 A',
          catalogUrl: 'https://site-a.example/catalog.json',
          authType: 'bearer',
          secret: 'token-A',
        });
        expect(savedA.hasSecret).toBe(true);

        const loadedA = await useCases.loadCatalog('src-switch-fail');
        expect(loadedA.catalog.sourceName).toBe('站点 A 书库');
        expect(seenRequests[seenRequests.length - 1]).toEqual({
          url: 'https://site-a.example/catalog.json',
          auth: 'Bearer token-A',
        });

        // 2. 模拟换站为源 B（无新密钥）中途 clearCachedCatalog 抛错
        const clearSpy = vi
          .spyOn(store, 'clearCachedCatalog')
          .mockRejectedValueOnce(new Error('模拟磁盘异常：清理目录缓存失败'));

        await expect(
          useCases.saveBookSource({
            id: 'src-switch-fail',
            name: '站点 B',
            catalogUrl: 'https://site-b.example/catalog.json',
            authType: 'bearer',
          })
        ).rejects.toThrow('清理目录缓存失败');

        // 关键断言：即便清缓存抛错中断保存，旧站点 token-A 也已在保存/清缓存之前被彻底删除！
        expect(
          await secretStore.getApiKey(buildBookSourceSecretId('src-switch-fail'))
        ).toBeNull();
        expect(
          await secretStore.getApiKey(
            buildBookSourceSecretId('src-switch-fail', savedA)
          )
        ).toBeNull();

        clearSpy.mockRestore();

        // 3. 再次保存源 B（Bearer 且无新密钥）后强刷：因旧凭据已销毁，本地直接拒绝发请求，源 B 绝不会收到 token-A
        const savedB = await useCases.saveBookSource({
          id: 'src-switch-fail',
          name: '站点 B',
          catalogUrl: 'https://site-b.example/catalog.json',
          authType: 'bearer',
        });
        expect(savedB.hasSecret).toBe(false);

        const reqCountBeforeB = seenRequests.length;
        await expect(
          useCases.loadCatalog('src-switch-fail', {
            forceRefresh: true,
          })
        ).rejects.toThrow(/请先填写访问 Token/);
        expect(seenRequests.length).toBe(reqCountBeforeB);
        expect(
          seenRequests.some((r) => r.url.includes('site-b.example'))
        ).toBe(false);

        // 4. 极端故障模拟（防御纵深）：即便外部异常把 token-A 残留在旧键或源 A 作用域键中，源 B 也绝不回退读取
        await secretStore.setApiKey(
          buildBookSourceSecretId('src-switch-fail'),
          'token-A'
        );
        await secretStore.setApiKey(
          buildBookSourceSecretId('src-switch-fail', savedA),
          'token-A'
        );
        const listAfterLeakAttempt = await useCases.listBookSources();
        expect(
          listAfterLeakAttempt.find((s) => s.id === 'src-switch-fail')?.hasSecret
        ).toBe(false);

        await expect(
          useCases.loadCatalog('src-switch-fail', { forceRefresh: true })
        ).rejects.toThrow(/请先填写访问 Token/);
        expect(
          seenRequests.some(
            (r) =>
              r.url.includes('site-b.example') &&
              r.auth === 'Bearer token-A'
          )
        ).toBe(false);

        // 5. 再次验证 saveSource 内部清理抛错（源 B 已写入 storage 后才抛错）：
        //    5a) 源 A(Bearer token-A) -> 源 B(Bearer 无新密钥)：源 B 落盘后强刷仍绝不发送 token-A
        await useCases.saveBookSource({
          id: 'src-inner-fail',
          name: '源 A2',
          catalogUrl: 'https://site-a.example/catalog.json',
          authType: 'bearer',
          secret: 'token-A',
        });
        await useCases.loadCatalog('src-inner-fail');
        // 第一次 clearCachedCatalog（useCase 前置清缓存）放行，第二次（store.saveSource 内部清缓存）抛错
        vi.spyOn(store, 'clearCachedCatalog')
          .mockResolvedValueOnce(undefined)
          .mockRejectedValueOnce(new Error('saveSource 后置清缓存抛错'));

        await expect(
          useCases.saveBookSource({
            id: 'src-inner-fail',
            name: '源 B2',
            catalogUrl: 'https://site-b.example/catalog.json',
            authType: 'bearer',
          })
        ).rejects.toThrow('saveSource 后置清缓存抛错');

        // 此时源 B2 已落盘到 store，立即读取/强刷也绝不能带上 token-A
        const persistedB2 = await store.getSource('src-inner-fail');
        expect(persistedB2?.catalogUrl).toBe('https://site-b.example/catalog.json');
        await expect(
          useCases.loadCatalog('src-inner-fail', { forceRefresh: true })
        ).rejects.toThrow(/请先填写访问 Token/);
        expect(
          seenRequests.some(
            (r) =>
              r.url.includes('site-b.example') &&
              r.auth === 'Bearer token-A'
          )
        ).toBe(false);

        //    5b) 源 A(Bearer token-A) -> 源 B(authType='none') 且后置清缓存抛错：请求源 B 时 Authorization 为 undefined，绝不携带 token-A
        await useCases.saveBookSource({
          id: 'src-inner-fail-none',
          name: '源 A3',
          catalogUrl: 'https://site-a.example/catalog.json',
          authType: 'bearer',
          secret: 'token-A',
        });
        await useCases.loadCatalog('src-inner-fail-none');
        vi.spyOn(store, 'clearCachedCatalog')
          .mockResolvedValueOnce(undefined)
          .mockRejectedValueOnce(new Error('saveSource 后置清缓存抛错-none'));

        await expect(
          useCases.saveBookSource({
            id: 'src-inner-fail-none',
            name: '源 B3',
            catalogUrl: 'https://site-b.example/catalog.json',
            authType: 'none',
          })
        ).rejects.toThrow('saveSource 后置清缓存抛错-none');

        const loadedB3 = await useCases.loadCatalog('src-inner-fail-none', {
          forceRefresh: true,
        });
        expect(loadedB3.catalog.sourceName).toBe('站点 B 书库');
        expect(seenRequests[seenRequests.length - 1]).toEqual({
          url: 'https://site-b.example/catalog.json',
          auth: undefined,
        });
      } finally {
        await repository.close();
      }
    });

    it('5) 同 URL 切换 Basic 账号(user-a -> user-b)：普通 loadCatalog 绝不返回 user-a 缓存，即使 clearCachedCatalog 失败也因 scopeFingerprint 不匹配强制重拉', async () => {
      const authA = `Basic ${encodeUtf8ToBase64('user-a:pass-a')}`;
      const authB = `Basic ${encodeUtf8ToBase64('user-b:pass-b')}`;
      const authBNewPass = `Basic ${encodeUtf8ToBase64('user-b:pass-b-v2')}`;

      const catalogUserA = makeSampleCatalog('账号 A 私有书库', 'A 专属书');
      const catalogUserB = makeSampleCatalog('账号 B 私有书库', 'B 专属书');
      const catalogUserBV2 = makeSampleCatalog('账号 B 新密书库', 'B 换密新书');

      const seenAuthHeaders: Array<string | undefined> = [];

      const fetchImpl: BookSourceFetchLike = async (_url, init) => {
        const headers = (init?.headers ?? {}) as Record<string, string>;
        seenAuthHeaders.push(headers.Authorization);
        if (headers.Authorization === authA) {
          return new Response(JSON.stringify(catalogUserA), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        if (headers.Authorization === authB) {
          return new Response(JSON.stringify(catalogUserB), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        if (headers.Authorization === authBNewPass) {
          return new Response(JSON.stringify(catalogUserBV2), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        return new Response('Unauthorized', { status: 401 });
      };

      const storage = createMemoryKeyValueStorage();
      const baseStore = new LocalBookSourceStore({ storage });
      const secretStore = new MemorySecretStore();
      const db = new DatabaseSync(':memory:');
      const repository = new SqliteRepository(createNodeSqliteDriver(db));
      await repository.initialize();

      try {
        let tick = 0;
        const useCases = createBookSourceUseCases({
          store: baseStore,
          secretStore,
          repository,
          fetchImpl,
          clock: () =>
            new Date(Date.parse('2026-12-18T11:00:00.000Z') + tick++ * 1000),
        });

        // A. 正常切换 user-a -> user-b（同一 URL）
        const savedA = await useCases.saveBookSource({
          id: 'src-basic-same-url',
          name: '共享地址书库',
          catalogUrl: 'https://private-basic.example/catalog.json',
          authType: 'basic',
          username: 'user-a',
          secret: 'pass-a',
        });
        const firstLoad = await useCases.loadCatalog('src-basic-same-url');
        expect(firstLoad.fromCache).toBe(false);
        expect(firstLoad.catalog.sourceName).toBe('账号 A 私有书库');

        // 确认缓存已命中且带有 scopeFingerprint
        const secondLoadHit = await useCases.loadCatalog('src-basic-same-url');
        expect(secondLoadHit.fromCache).toBe(true);
        expect(secondLoadHit.catalog.sourceName).toBe('账号 A 私有书库');
        const cachedA = await baseStore.getCachedCatalog('src-basic-same-url');
        expect(cachedA?.scopeFingerprint).toBe(
          buildBookSourceCatalogScopeFingerprint(savedA)
        );

        // 同 URL 切到 user-b
        const savedB = await useCases.saveBookSource({
          id: 'src-basic-same-url',
          name: '共享地址书库',
          catalogUrl: 'https://private-basic.example/catalog.json',
          authType: 'basic',
          username: 'user-b',
          secret: 'pass-b',
        });
        expect(savedB.credentialRevision).toBeGreaterThan(
          savedA.credentialRevision ?? 0
        );
        expect(
          await baseStore.getCachedCatalog('src-basic-same-url')
        ).toBeNull();

        // 普通 loadCatalog（非 forceRefresh）必须用 user-b 重新拉取，绝不返回 user-a 目录
        const loadAfterSwitch = await useCases.loadCatalog('src-basic-same-url');
        expect(loadAfterSwitch.fromCache).toBe(false);
        expect(loadAfterSwitch.catalog.sourceName).toBe('账号 B 私有书库');
        expect(seenAuthHeaders[seenAuthHeaders.length - 1]).toBe(authB);

        // 同 URL 同账号换密码：同样递增 credentialRevision 并失效旧缓存
        const savedBNewPass = await useCases.saveBookSource({
          id: 'src-basic-same-url',
          name: '共享地址书库',
          catalogUrl: 'https://private-basic.example/catalog.json',
          authType: 'basic',
          username: 'user-b',
          secret: 'pass-b-v2',
        });
        expect(savedBNewPass.credentialRevision).toBeGreaterThan(
          savedB.credentialRevision ?? 0
        );
        const loadAfterNewPass = await useCases.loadCatalog('src-basic-same-url');
        expect(loadAfterNewPass.fromCache).toBe(false);
        expect(loadAfterNewPass.catalog.sourceName).toBe('账号 B 新密书库');
        expect(seenAuthHeaders[seenAuthHeaders.length - 1]).toBe(authBNewPass);

        // B. 即使 clearCachedCatalog 彻底失效（未能删除旧缓存），scopeFingerprint 不匹配仍强制拒绝复用 user-a 缓存！
        const stickyStorage = createMemoryKeyValueStorage();
        const innerStore = new LocalBookSourceStore({ storage: stickyStorage });
        let failClearCache = false;
        const flakyStore: BookSourceStore = {
          listSources: () => innerStore.listSources(),
          getSource: (id) => innerStore.getSource(id),
          saveSource: async (cfg: BookSourceConfig) => {
            // 模拟配置落盘成功，但清缓存步骤失败导致旧缓存仍残留在存储中
            const spy = failClearCache
              ? vi
                  .spyOn(innerStore, 'clearCachedCatalog')
                  .mockResolvedValueOnce(undefined)
              : null;
            try {
              await innerStore.saveSource(cfg);
            } finally {
              spy?.mockRestore();
            }
          },
          deleteSource: (id) => innerStore.deleteSource(id),
          getCachedCatalog: (id, expectedFingerprint) =>
            innerStore.getCachedCatalog(id, expectedFingerprint),
          saveCachedCatalog: (entry) => innerStore.saveCachedCatalog(entry),
          clearCachedCatalog: async (id) => {
            if (failClearCache) {
              // 模拟存储删除失效（未删掉 user-a 的缓存条目）
              return;
            }
            await innerStore.clearCachedCatalog(id);
          },
        };

        const flakyUseCases = createBookSourceUseCases({
          store: flakyStore,
          secretStore: new MemorySecretStore(),
          repository,
          fetchImpl,
          clock: () =>
            new Date(Date.parse('2026-12-18T12:00:00.000Z') + tick++ * 1000),
        });

        await flakyUseCases.saveBookSource({
          id: 'src-sticky-cache',
          name: '粘性缓存测试源',
          catalogUrl: 'https://private-basic.example/catalog.json',
          authType: 'basic',
          username: 'user-a',
          secret: 'pass-a',
        });
        const cachedUserARes = await flakyUseCases.loadCatalog('src-sticky-cache');
        expect(cachedUserARes.catalog.sourceName).toBe('账号 A 私有书库');

        // 开启清缓存失效模拟，再切换到 user-b
        failClearCache = true;
        const switchedFlakyB = await flakyUseCases.saveBookSource({
          id: 'src-sticky-cache',
          name: '粘性缓存测试源',
          catalogUrl: 'https://private-basic.example/catalog.json',
          authType: 'basic',
          username: 'user-b',
          secret: 'pass-b',
        });

        // 确认底层存储里确实还残留着 user-a 的旧缓存（不传指纹时可见）
        const rawLingeringCache =
          await innerStore.getCachedCatalog('src-sticky-cache');
        expect(rawLingeringCache?.catalog.sourceName).toBe('账号 A 私有书库');

        // 传入 user-b 的期望指纹时，getCachedCatalog 必须视为未命中返回 null
        expect(
          await innerStore.getCachedCatalog(
            'src-sticky-cache',
            buildBookSourceCatalogScopeFingerprint(switchedFlakyB)
          )
        ).toBeNull();

        // 普通 loadCatalog（非 forceRefresh）绝不返回残留的 user-a 缓存，必须用 user-b 重新请求！
        const loadedFlakyB = await flakyUseCases.loadCatalog('src-sticky-cache');
        expect(loadedFlakyB.fromCache).toBe(false);
        expect(loadedFlakyB.catalog.sourceName).toBe('账号 B 私有书库');
        expect(seenAuthHeaders[seenAuthHeaders.length - 1]).toBe(authB);
      } finally {
        await repository.close();
      }
    });
  });
});
