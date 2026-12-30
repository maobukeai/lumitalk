/**
 * 晴语（LumiTalk）v2.0 双端存储契约集成测试
 *
 * 对 SqliteRepository（Node 内置真实 node:sqlite）与 IndexedDbRepository（fake-indexeddb）
 * 运行完全同一套契约测试：
 * - 11 张业务表全量 CRUD / 过滤 / 排序 / 约束校验
 * - 同日三槽（energy / action / gratitude）双击幂等
 * - 并发发奖防重（Promise.all 竞争同一 eventKey）
 * - 中途抛错整事务回滚与重试一致
 * - 11 表导出导入回环（含跨引擎互导、拒绝损坏/未知版本/孤立外键/遗漏奖励事件，确保密钥绝不导出）
 * - NativeSecureSecretStore / MemorySecretStore / LocalEndpointConfigStore 版本轮换与安全边界
 */

import { mkdtempSync, rmdirSync, unlinkSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildBookShelf,
  computeLibraryStats,
  filterBookShelfByTopic,
  LIBRARY_TOPICS,
  LOOSE_NOTES_BOOK_ID,
  resolveContinueLearning,
} from '../../src/domain/libraryEngine';
import {
  BackupSnapshotSchema,
  LATEST_BACKUP_SCHEMA_VERSION,
  SUPPORTED_BACKUP_SCHEMA_VERSIONS,
} from '../../src/domain/schemas';
import type {
  BackupSnapshot,
  BackupTables,
  BookCatalogMeta,
  CareNote,
  CareProfile,
  CheckinTaskSlot,
  CoachMessage,
  CoachSession,
  CurriculumProgress,
  DailyCheckin,
  Dimension,
  EndpointConfig,
  KnowledgeItem,
  RewardEvent,
  ThoughtRecord,
  VoiceSession,
  XpLedgerEntry,
} from '../../src/domain/types';
import { archiveAbandonedCalls } from '../../src/application/archiveVoice';
import type { AppRepository } from '../../src/ports/repository';
import {
  assertValidBackupSnapshot,
  BACKUP_SCHEMA_VERSION,
  BackupValidationError,
  findSecretFieldPaths,
  parseAndValidateBackup,
  parseBackupSnapshotJson,
  serializeBackupSnapshot,
  SUPPORTED_BACKUP_SCHEMA_VERSIONS as SERIALIZER_SUPPORTED_BACKUP_SCHEMA_VERSIONS,
  validateBackupPayload,
  validateBackupSnapshot,
} from '../../src/infrastructure/backup/backupSerializer';
import {
  MIGRATION_V1_STATEMENTS,
  MIGRATION_V2_COLUMNS,
  MIGRATION_V2_INDEX_STATEMENTS,
  MIGRATION_V3_COLUMNS,
  MIGRATION_V4_COLUMNS,
  MIGRATION_V5_COLUMNS,
  MIGRATION_V6_COLUMNS,
  MIGRATION_V7_CLIPS,
  runSqliteMigrations,
  SQLITE_SCHEMA_VERSION,
} from '../../src/infrastructure/database/migrations';
import {
  INDEXED_DB_VERSION,
  IndexedDbRepository,
} from '../../src/infrastructure/database/indexedDbRepository';
import {
  createExpoSqliteDriver,
  createNodeSqliteDriver,
  SqliteRepository,
  type ExpoSqliteAsyncLike,
  type ExpoSqliteSyncLike,
  type SqlParam,
} from '../../src/infrastructure/database/sqliteRepository';
import {
  buildSecureStoreKey,
  createMemoryKeyValueStorage,
  LocalEndpointConfigStore,
  MemorySecretStore,
  NativeSecureSecretStore,
  type ExpoSecureStoreLike,
} from '../../src/infrastructure/storage/secretStore';

const NOW = '2026-12-15T10:00:00.000Z';
const LATER = '2026-12-15T12:30:00.000Z';

// ---------------------------------------------------------------------------
// 测试夹具构造器
// ---------------------------------------------------------------------------

function makeCheckin(overrides: Partial<DailyCheckin> = {}): DailyCheckin {
  return {
    date: '2026-12-15',
    mood: 4,
    tasks: {
      energy: { completed: false, dimension: 'sunshine' },
      action: { completed: false, actionId: 'act-1', dimension: 'charm' },
      gratitude: { completed: false, dimension: 'sunshine' },
      shownActionIds: ['act-1'],
    },
    goodThings: ['午后晒了十分钟太阳'],
    updatedAt: NOW,
    ...overrides,
  };
}

function makeThought(overrides: Partial<ThoughtRecord> = {}): ThoughtRecord {
  return {
    id: 'th-1',
    date: '2026-12-15',
    fact: '对方两小时未回消息',
    feeling: '有点紧张',
    assumption: '是不是我说错话了',
    actionableStep: '先专心做自己的事，晚点再看',
    createdAt: NOW,
    ...overrides,
  };
}

function makeProfile(overrides: Partial<CareProfile> = {}): CareProfile {
  return {
    id: 'prof-1',
    nickname: '林微',
    relationship: '挚友',
    likes: '浅烘手冲咖啡',
    dislikesTaboos: '不吃香菜',
    careDetails: '空调房容易手冷',
    recentEvents: '下周有重要汇报',
    importantDates: [
      { id: 'd1', label: '生日', kind: 'annual', monthDay: '12-18' },
      { id: 'd2', label: '汇报日', kind: 'once', date: '2026-12-23' },
    ],
    archived: false,
    updatedAt: NOW,
    ...overrides,
  };
}

function makeCareNote(overrides: Partial<CareNote> = {}): CareNote {
  return {
    id: 'note-1',
    profileId: 'prof-1',
    noteType: 'action',
    content: '降温前提醒带外套并准备了姜茶',
    createdAt: NOW,
    ...overrides,
  };
}

function makeKnowledgeItem(overrides: Partial<KnowledgeItem> = {}): KnowledgeItem {
  return {
    id: 'kb-1',
    title: '非暴力沟通四步法',
    dimension: 'empathy',
    source: 'builtin',
    sourceLabel: '内置精华 · 非暴力沟通',
    summary: '先陈述客观观察，再表达感受与需要，最后给出具体请求。',
    coreMechanism: '将评判替换为可验证的观察，降低对方防御心。',
    commonPitfall: '把猜测当观察，把命令当请求。',
    mantra: '先讲事实再谈感受，最后给具体请求。',
    exampleDialogue: '刚才我们约七点，现在七点二十了，我有点担心，下次迟到提前说一声好吗？',
    userNote: '开会沟通前默念一遍',
    mastery: 'learning',
    nextReviewAt: '2026-12-16',
    reviewCount: 1,
    bookmarked: true,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function makeCurriculumProgress(
  overrides: Partial<CurriculumProgress> = {}
): CurriculumProgress {
  return {
    itemId: 'sc-charm-1',
    itemType: 'scenario',
    status: 'in_progress',
    attempts: 1,
    activeAttemptId: 'att-1',
    lastChoicePath: ['n1:o1'],
    bookmarked: false,
    updatedAt: NOW,
    ...overrides,
  };
}

function makeCoachSession(overrides: Partial<CoachSession> = {}): CoachSession {
  return {
    id: 'cs-1',
    mode: 'roleplay',
    presetId: 'preset-icebreak',
    title: '微信破冰练习',
    profileId: 'prof-1',
    isOffline: false,
    endpointId: 'ep_gemini_v1',
    context: { scene: '聚会后首次联系' },
    status: 'reviewed',
    review: {
      scores: { empathy: 4, relaxation: 4, clarity: 5, boundary: 4 },
      highlights: ['开场轻松自然，没有压迫感'],
      rewrites: [
        {
          original: '你在干嘛',
          improved: '刚路过那家手冲店想起你，最近忙完汇报了吗？',
          reason: '带具体情境锚点更容易接话',
        },
      ],
      recommendedKnowledgeId: 'kb-1',
      recommendedReason: '继续巩固非暴力表达',
    },
    createdAt: NOW,
    updatedAt: LATER,
    ...overrides,
  };
}

function makeCoachMessage(overrides: Partial<CoachMessage> = {}): CoachMessage {
  return {
    id: 'msg-1',
    sessionId: 'cs-1',
    turnId: 'turn-1',
    seq: 1,
    role: 'assistant',
    content: '你好呀，刚才聚会聊得挺开心的。',
    structured: null,
    createdAt: NOW,
    ...overrides,
  };
}

function makeVoiceSession(overrides: Partial<VoiceSession> = {}): VoiceSession {
  return {
    id: 'vs-1',
    voiceMode: 'kb_rag',
    transport: 'gemini_live',
    endpointId: 'ep_gemini_v1',
    loadedKnowledgeIds: ['kb-1'],
    citedKnowledgeIds: ['kb-1'],
    durationSec: 125,
    prosody: {
      wordsPerMin: 185,
      pauseNote: '句间停顿自然',
      fillerCount: 2,
      relaxationScore: 4.5,
    },
    transcript: [
      {
        role: 'user',
        text: '我想练习一下怎么温和地提出需求。',
        timestamp: NOW,
      },
      {
        role: 'assistant',
        text: '我们先结合你知识库里的非暴力沟通四步法来演练。',
        timestamp: LATER,
        toolCall: {
          id: 'tc-1',
          name: 'search_knowledge_base',
          args: { query: '非暴力沟通', limit: 3 },
          summary: '命中非暴力沟通四步法',
          citedKnowledgeIds: ['kb-1'],
        },
      },
    ],
    review: {
      scores: { empathy: 4, relaxation: 5, clarity: 4, boundary: 4 },
      highlights: ['语气平稳且能区分事实与情绪'],
      rewrites: [],
      recommendedKnowledgeId: 'kb-1',
      recommendedReason: '3天后复查口诀',
    },
    status: 'reviewed',
    createdAt: NOW,
    updatedAt: LATER,
    ...overrides,
  };
}

async function seedAllElevenTables(repo: AppRepository): Promise<void> {
  await repo.runInTransaction(async (tx) => {
    // 1. daily_checkins
    const checkin = makeCheckin({
      tasks: {
        energy: { completed: true, completedAt: NOW, dimension: 'sunshine' },
        action: {
          completed: true,
          completedAt: LATER,
          actionId: 'act-1',
          title: '夸赞同事一个具体细节',
          dimension: 'charm',
        },
        gratitude: { completed: false, dimension: 'sunshine' },
        shownActionIds: ['act-1'],
      },
    });
    await tx.growthRepo.upsertCheckin(checkin);

    // 2. thought_records
    await tx.growthRepo.insertThoughtRecord(makeThought());

    // 5. curriculum_progress
    await tx.knowledgeRepo.upsertCurriculumProgress(makeCurriculumProgress());

    // 6. care_profiles (含活跃 + 归档)
    await tx.careRepo.upsertProfile(makeProfile());
    await tx.careRepo.upsertProfile(
      makeProfile({
        id: 'prof-2',
        nickname: '陈墨',
        relationship: '前同事',
        archived: true,
        updatedAt: LATER,
      })
    );

    // 7. care_notes
    await tx.careRepo.insertNote(makeCareNote());

    // 8. coach_sessions + 9. coach_messages
    await tx.coachRepo.upsertSession(makeCoachSession());
    await tx.coachRepo.insertMessage(makeCoachMessage());
    await tx.coachRepo.insertMessage(
      makeCoachMessage({
        id: 'msg-2',
        turnId: 'turn-1',
        seq: 2,
        role: 'user',
        content: '我也是，刚刚回家的路上还在想你推荐的咖啡馆。',
        createdAt: LATER,
      })
    );

    // 10. knowledge_items
    await tx.knowledgeRepo.upsertItems([
      makeKnowledgeItem(),
      makeKnowledgeItem({
        id: 'kb-user-1',
        title: '冷读中的轻假设技巧',
        dimension: 'charm',
        source: 'user',
        sourceLabel: '我的笔记 · 社交观察',
        summary: '用开放式轻假设替代查户口式提问。',
        mantra: '轻猜不定义，留白给对方接球。',
        mastery: 'new',
        nextReviewAt: null,
        reviewCount: 0,
        bookmarked: false,
        createdAt: LATER,
        updatedAt: LATER,
      }),
    ]);

    // 11. voice_sessions
    await tx.voiceRepo.upsertSession(makeVoiceSession());

    // 3. reward_events + 4. xp_ledger
    const rewardEvents: RewardEvent[] = [
      {
        eventKey: JSON.stringify(['checkin', '2026-12-15', 'energy']),
        sourceType: 'checkin',
        sourceId: '2026-12-15',
        createdAt: NOW,
      },
      {
        eventKey: JSON.stringify(['thought', 'th-1']),
        sourceType: 'thought',
        sourceId: 'th-1',
        createdAt: NOW,
      },
      {
        eventKey: JSON.stringify(['knowledge', 'kb-1', 'first_learn']),
        sourceType: 'knowledge',
        sourceId: 'kb-1',
        createdAt: NOW,
      },
      {
        eventKey: JSON.stringify(['care_log', 'note-1']),
        sourceType: 'care_log',
        sourceId: 'note-1',
        createdAt: NOW,
      },
      {
        eventKey: JSON.stringify(['roleplay', 'cs-1']),
        sourceType: 'roleplay',
        sourceId: 'cs-1',
        createdAt: LATER,
      },
      {
        eventKey: JSON.stringify(['voice', 'vs-1']),
        sourceType: 'voice_session',
        sourceId: 'vs-1',
        createdAt: LATER,
      },
    ];

    for (const ev of rewardEvents) {
      const claimed = await tx.growthRepo.tryInsertRewardEvent(ev);
      expect(claimed).toBe(true);
    }

    const ledgerEntries: XpLedgerEntry[] = [
      {
        id: 'xp-1',
        eventKey: rewardEvents[0]!.eventKey,
        dimension: 'sunshine',
        delta: 5,
      },
      {
        id: 'xp-2',
        eventKey: rewardEvents[1]!.eventKey,
        dimension: 'cognition',
        delta: 5,
      },
      {
        id: 'xp-3',
        eventKey: rewardEvents[2]!.eventKey,
        dimension: 'empathy',
        delta: 8,
      },
      {
        id: 'xp-4',
        eventKey: rewardEvents[3]!.eventKey,
        dimension: 'care',
        delta: 5,
      },
      {
        id: 'xp-5',
        eventKey: rewardEvents[4]!.eventKey,
        dimension: 'empathy',
        delta: 8,
      },
      {
        id: 'xp-6',
        eventKey: rewardEvents[4]!.eventKey,
        dimension: 'expression',
        delta: 9,
      },
      {
        id: 'xp-7',
        eventKey: rewardEvents[5]!.eventKey,
        dimension: 'expression',
        delta: 9,
      },
    ];

    await tx.growthRepo.insertXpLedgerEntries(ledgerEntries);
  });
}

// ---------------------------------------------------------------------------
// 双端工厂定义（同一套契约跑在真实 SQLite 3 与 fake-indexeddb）
// ---------------------------------------------------------------------------

interface RepoFactory {
  readonly label: string;
  create(): Promise<AppRepository>;
}

let dbCounter = 0;

const REPO_FACTORIES: readonly RepoFactory[] = [
  {
    label: 'SqliteRepository (node:sqlite)',
    async create(): Promise<AppRepository> {
      const rawDb = new DatabaseSync(':memory:');
      const driver = createNodeSqliteDriver(rawDb);
      const repo = new SqliteRepository(driver);
      await repo.initialize();
      return repo;
    },
  },
  {
    label: 'IndexedDbRepository (fake-indexeddb)',
    async create(): Promise<AppRepository> {
      dbCounter += 1;
      const factory = new IDBFactory();
      const repo = new IndexedDbRepository({
        dbName: `lumitalk_test_${dbCounter}`,
        indexedDB: factory,
      });
      await repo.initialize();
      return repo;
    },
  },
];

// ---------------------------------------------------------------------------
// 1. 双端统一契约测试套件
// ---------------------------------------------------------------------------

it('IndexedDB 后续批次遇到不可复制的数据时回滚先前请求，下一次写入仍可完成', async () => {
  const repo = new IndexedDbRepository({dbName:'batch-rollback', indexedDB:new IDBFactory()});
  try {
    await repo.initialize();
    const original = makeKnowledgeItem({id:'existing'});
    await repo.knowledgeRepo.upsertItem(original);
    const rows = Array.from({length:275}, (_, i) => makeKnowledgeItem({id:'before-error-' + i}));
    const invalid = {...makeKnowledgeItem(), unsupported: () => undefined};
    await expect(repo.knowledgeRepo.upsertItems([
      {...original, title:'不应保留'}, ...rows, invalid,
    ])).rejects.toMatchObject({name:'DataCloneError'});
    expect(await repo.knowledgeRepo.listItems()).toMatchObject([original]);
    await repo.knowledgeRepo.upsertItems(rows);
    expect(await repo.knowledgeRepo.listItems()).toHaveLength(rows.length + 1);
  } finally {
    await repo.close();
  }
});

it('SQLite 大书批量操作限制往返次数和每条语句的绑定数量', async () => {
  const driver = createNodeSqliteDriver(new DatabaseSync(':memory:'));
  const repo = new SqliteRepository(driver);
  const run = driver.run.bind(driver);
  let writes = 0, deletes = 0, maxParams = 0;
  driver.run = (sql, params) => {
    if (sql.includes('INSERT INTO knowledge_items')) writes++;
    if (sql.includes('DELETE FROM knowledge_items')) deletes++;
    maxParams = Math.max(maxParams, params?.length ?? 0);
    return run(sql, params);
  };
  try {
    await repo.initialize();
    const count = process.env.QY_KNOWLEDGE_BATCH ? 3000 : 600;
    const items = Array.from({length:count}, (_, i) => makeKnowledgeItem({
      id: 'key-' + i, rawSourceText: ('信件 ' + i + '，船已经离岸。').repeat(20),
    }));
    const ids = items.map(item => item.id);
    const runs = process.env.QY_KNOWLEDGE_BATCH ? 5 : 1;
    for (let round = 0; round < runs; round++) {
      writes = deletes = maxParams = 0;
      const begin = performance.now();
      await repo.knowledgeRepo.upsertItems(items);
      const saved = performance.now();
      await repo.knowledgeRepo.deleteItems!(ids);
      const end = performance.now();
      if (process.env.QY_KNOWLEDGE_BATCH) console.log('QY_KNOWLEDGE_BATCH', JSON.stringify({
        count, writes, deletes, maxParams,
        saveMs:Number((saved-begin).toFixed(2)), deleteMs:Number((end-saved).toFixed(2)),
      }));
    }
    expect(writes).toBeGreaterThan(0);
    expect(deletes).toBeGreaterThan(0);
    expect(writes).toBeLessThanOrEqual(Math.ceil(count / 20));
    expect(deletes).toBeLessThanOrEqual(Math.ceil(count / 128));
    expect(maxParams).toBeLessThanOrEqual(999);
  } finally {
    await repo.close();
  }
}, 30000);

describe.each(REPO_FACTORIES)('AppRepository 双端契约测试: $label', (factory) => {
  const openRepos: AppRepository[] = [];

  async function createTrackedRepo(): Promise<AppRepository> {
    const repo = await factory.create();
    openRepos.push(repo);
    return repo;
  }

  afterEach(async () => {
    while (openRepos.length > 0) {
      const repo = openRepos.pop()!;
      await repo.close?.();
    }
  });

  it('整书分批写入、覆盖、同事务读取和跨批次删除保持原顺序与全部字段', async () => {
    const repo = await createTrackedRepo();
    const rows = Array.from({length: 535}, (_, i) => makeKnowledgeItem({
      id: "batch-'" + i,
      title: '小节 ? ' + i,
      chapterIndex: i + 1, sectionIndex: i + 1,
      bookId: '书', chapterId: 'chapter-' + i,
      bookTitle: '风向笔记', bookAuthor: '纸船', bookCoverColor: '#458678',
      chapterTitle: '第' + (i + 1) + '章', lifeCase: '信箱',
      rawSourceText: '这是一封信。\n' + i + '📮', sectionTitle: '信件', contentHash: 'h-' + i,
      sourceGroupId: 'g', localOnly: i % 2 === 0,
      aiRefinedAt: NOW, lastReviewedDate: '2026-12-12',
    }));
    const lastVersion = {...rows[0]!, title:'最后一版', localOnly:false, bookmarked:false};
    await repo.runInTransaction(async tx => {
      await tx.knowledgeRepo.upsertItems([]);
      await tx.knowledgeRepo.upsertItems([rows[0]!, ...rows, lastVersion]);
      expect(await tx.knowledgeRepo.getItem(rows[0]!.id)).toMatchObject(lastVersion);
      for (const i of [1, 29, 30, 127, 128, 255, 256, 534]) {
        expect(await tx.knowledgeRepo.getItem(rows[i]!.id)).toMatchObject(rows[i]!);
      }
    });
    expect(await repo.knowledgeRepo.listItems()).toHaveLength(rows.length);
    await repo.knowledgeRepo.deleteItems!([]);
    await repo.knowledgeRepo.deleteItems!([...rows.slice(1).map(row => row.id), 'missing', rows[4]!.id]);
    expect(await repo.knowledgeRepo.listItems()).toMatchObject([lastVersion]);
  });

  it('末批校验失败不保留前面的新章节，写入和删除后发生异常整笔回滚', async () => {
    const repo = await createTrackedRepo();
    const before = makeKnowledgeItem({id:'keep'});
    await repo.knowledgeRepo.upsertItem(before);
    const rows = Array.from({length: 321}, (_, i) => makeKnowledgeItem({id:'bk-' + i}));
    await expect(repo.knowledgeRepo.upsertItems([
      {...before, title:'临时覆盖'}, ...rows, makeKnowledgeItem({reviewCount:-1}),
    ])).rejects.toThrow();
    expect(await repo.knowledgeRepo.listItems()).toMatchObject([before]);
    await expect(repo.runInTransaction(async tx => {
      await tx.knowledgeRepo.upsertItems(rows);
      await tx.knowledgeRepo.deleteItems!([before.id, ...rows.slice(0, 280).map(row => row.id)]);
      throw new Error('主动回滚');
    })).rejects.toThrow('主动回滚');
    expect(await repo.knowledgeRepo.listItems()).toMatchObject([before]);
  });

  it('重启只归档上个进程中的通话，保留上次落盘的语音、时间和复盘', async () => {
    const repo = await createTrackedRepo();
    const call = makeVoiceSession({ id: 'last-call', status: 'active', review: null });
    const done = makeVoiceSession({ id: 'done' });
    const interruptedReview = { ...done, id: 'with-review', status: 'active' as const };
    for (const row of [call, done, interruptedReview]) await repo.voiceRepo.upsertSession(row);
    expect(await repo.voiceRepo.listSessions({ status: 'active', summary: true })).toHaveLength(2);
    await archiveAbandonedCalls(repo);
    await archiveAbandonedCalls(repo);
    expect(await repo.voiceRepo.getSession(call.id)).toMatchObject({ ...call, status: 'pending_review' });
    expect(await repo.voiceRepo.getSession(done.id)).toMatchObject(done);
    expect(await repo.voiceRepo.getSession(interruptedReview.id)).toMatchObject({
      ...interruptedReview, status: done.review ? 'reviewed' : 'pending_review',
    });
    for (const summary of [false, true]) {
      expect(await repo.voiceRepo.listSessions({ status: 'active', summary })).toHaveLength(0);
      expect(await repo.voiceRepo.listSessions({ summary })).toHaveLength(3);
    }
  });

  it('只清理未开始的空通话，正本和列表一致，绝不覆盖已保存的内容', async () => {
    const repo = await createTrackedRepo();
    const attempt = makeVoiceSession({
      id: 'never-connected', durationSec: 0, transcript: [], prosody: null,
      review: null, status: 'active', loadedKnowledgeIds: [], citedKnowledgeIds: [],
    });
    const protectedItems = [
      { ...attempt, id: 'active-audio', transcript: makeVoiceSession().transcript },
      { ...attempt, id: 'lasting', durationSec: 15 },
      { ...attempt, id: 'pending', status: 'pending_review' as const },
      makeVoiceSession({ id: 'finished' }),
    ];
    for (const session of [attempt, ...protectedItems]) {
      await repo.voiceRepo.upsertSession(session);
      await repo.voiceRepo.discardEmptyAttempt(session.id);
    }
    expect(await repo.voiceRepo.getSession(attempt.id)).toBeNull();
    for (const summary of [false, true]) {
      const rows = await repo.voiceRepo.listSessions({ summary });
      expect(rows.map(row => row.id).sort()).toEqual(protectedItems.map(row => row.id).sort());
    }
  });

  it('语音列表只读文本与录音统计，详情和备份保留完整音频，替换备份同步清除旧索引', async () => {
    const repo = await createTrackedRepo();
    await seedAllElevenTables(repo);
    const session = makeVoiceSession();
    const audio = 'data:audio/wav;base64,' + 'TUVE'.repeat(220_000);
    session.transcript[0]!.audioUri = audio;
    session.transcript[1]!.audioUri = 'idb-clip://clip-20261214';
    await repo.voiceRepo.upsertSession(session);
    const list = await repo.voiceRepo.listSessions({ summary: true, voiceMode: session.voiceMode, limit: 1 });
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ clipCounts: {embeddedAudioCount: 1, localOnlyAudioCount: 1, encodedBytes: audio.length} });
    expect(list[0]?.transcript.map(t => t.text)).toEqual(session.transcript.map(t => t.text));
    expect(JSON.stringify(list).length).toBeLessThan(2500);
    expect(list[0]?.transcript.every(t => !t.audioUri)).toBe(true);
    await expect(repo.voiceRepo.upsertSession(list[0]!)).rejects.toThrow('完整记录');
    expect((await repo.voiceRepo.getSession(session.id))?.transcript[0]?.audioUri).toBe(audio);
    const snapshot = await repo.exportSnapshot();
    const compact = await repo.exportSnapshot({ omitAudio: true });
    const stripped = compact.tables.voice_sessions[0]!;
    expect(stripped).not.toHaveProperty('clipCounts');
    expect(stripped.transcript.map(t => t.text)).toEqual(session.transcript.map(t => t.text));
    expect(JSON.stringify(compact)).not.toMatch(/idb-clip:|audioUri|audioMimeType|data:audio|audioDurationSec/);
    const compactRepo = await createTrackedRepo();
    await compactRepo.importSnapshot(compact);
    expect(await compactRepo.voiceRepo.getSession(session.id)).toMatchObject(stripped);
    expect((await repo.voiceRepo.getSession(session.id))?.transcript[0]?.audioUri).toBe(audio);
    expect(snapshot.tables.voice_sessions[0]).not.toHaveProperty('clipCounts');
    expect(snapshot.tables.voice_sessions[0]?.transcript).toEqual(session.transcript);
    const second = await createTrackedRepo();
    await second.voiceRepo.upsertSession(makeVoiceSession({ id: 'old-id' }));
    await second.importSnapshot(snapshot);
    const read = await second.voiceRepo.listSessions({summary: true});
    expect(read.map(s => s.id)).toEqual([session.id]);
    expect((await second.voiceRepo.getSession(session.id))?.transcript).toEqual(session.transcript);
    const messages = await second.coachRepo.listMessages();
    expect(messages).toEqual(await second.coachRepo.listMessages('cs-1'));
  });

  it('支持幂等 initialize() 多次调用无副作用', async () => {
    const repo = await createTrackedRepo();
    await expect(repo.initialize()).resolves.toBeUndefined();
    const totals = await repo.growthRepo.getXpTotalsByDimension();
    expect(totals).toEqual({
      sunshine: 0,
      expression: 0,
      empathy: 0,
      cognition: 0,
      charm: 0,
      care: 0,
    });
  });

  it('完整支持全部 11 张业务表的 CRUD、过滤、检索与约束校验', async () => {
    const repo = await createTrackedRepo();
    await seedAllElevenTables(repo);

    // 1. daily_checkins
    const checkin = await repo.growthRepo.getCheckin('2026-12-15');
    expect(checkin?.mood).toBe(4);
    expect(checkin?.tasks.energy.completed).toBe(true);
    expect(
      (await repo.growthRepo.listCheckins({ from: '2026-12-01', to: '2026-12-15' }))
        .length
    ).toBe(1);
    expect(
      (await repo.growthRepo.listCheckins({ from: '2026-12-16' })).length
    ).toBe(0);

    // 2. thought_records
    const thought = await repo.growthRepo.getThoughtRecord('th-1');
    expect(thought?.fact).toBe('对方两小时未回消息');
    expect((await repo.growthRepo.listThoughtRecords(1)).length).toBe(1);

    // 3 & 4. reward_events & xp_ledger
    const xpTotals = await repo.growthRepo.getXpTotalsByDimension();
    expect(xpTotals).toEqual({
      sunshine: 5,
      expression: 18,
      empathy: 16,
      cognition: 5,
      charm: 0,
      care: 5,
    });
    expect((await repo.growthRepo.listRewardEvents()).length).toBe(6);
    expect((await repo.growthRepo.listXpLedger()).length).toBe(7);

    // 5. curriculum_progress
    const progress = await repo.knowledgeRepo.getCurriculumProgress('sc-charm-1');
    expect(progress?.status).toBe('in_progress');
    expect(
      (await repo.knowledgeRepo.listCurriculumProgress('scenario')).length
    ).toBe(1);
    expect(
      (await repo.knowledgeRepo.listCurriculumProgress('card')).length
    ).toBe(0);

    // 6. care_profiles（默认过滤归档，支持 archiveProfile）
    const activeProfiles = await repo.careRepo.listProfiles();
    expect(activeProfiles.map((p) => p.id)).toEqual(['prof-1']);
    const allProfiles = await repo.careRepo.listProfiles({ includeArchived: true });
    expect(allProfiles.length).toBe(2);

    await repo.careRepo.archiveProfile('prof-1', true, '2026-12-16T00:00:00.000Z');
    expect((await repo.careRepo.listProfiles()).length).toBe(0);
    await expect(
      repo.careRepo.archiveProfile('prof-missing', true, LATER)
    ).rejects.toThrow(/找不到/);

    // 7. care_notes
    expect((await repo.careRepo.getNote('note-1'))?.noteType).toBe('action');
    expect((await repo.careRepo.listNotesByProfile('prof-1')).length).toBe(1);
    expect((await repo.careRepo.listAllNotes()).length).toBe(1);

    // 8 & 9. coach_sessions & coach_messages
    const session = await repo.coachRepo.getSession('cs-1');
    expect(session?.review?.scores.clarity).toBe(5);
    expect((await repo.coachRepo.listSessions('roleplay')).length).toBe(1);
    expect((await repo.coachRepo.listSessions('advisor')).length).toBe(0);
    const messages = await repo.coachRepo.listMessages('cs-1');
    expect(messages.map((m) => m.seq)).toEqual([1, 2]);

    // 10. knowledge_items（多条件筛选 + 关键词检索）
    expect(
      (await repo.knowledgeRepo.listItems({ source: 'user', dimension: 'charm' }))
        .map((k) => k.id)
    ).toEqual(['kb-user-1']);
    expect(
      (await repo.knowledgeRepo.listItems({ bookmarked: true })).map((k) => k.id)
    ).toEqual(['kb-1']);
    const hits = await repo.knowledgeRepo.searchByKeyword!('非暴力沟通', 5);
    expect(hits[0]?.id).toBe('kb-1');

    // 11. voice_sessions
    const vs = await repo.voiceRepo.getSession('vs-1');
    expect(vs?.prosody?.wordsPerMin).toBe(185);
    expect(vs?.transcript[1]?.toolCall?.name).toBe('search_knowledge_base');
    expect(
      (await repo.voiceRepo.listSessions({ voiceMode: 'kb_rag', limit: 1 })).length
    ).toBe(1);

    // 约束校验：孤立外键与重复组合唯一键必须拒绝
    await expect(
      repo.careRepo.insertNote(makeCareNote({ id: 'note-bad', profileId: 'ghost' }))
    ).rejects.toThrow();

    await expect(
      repo.coachRepo.insertMessage(
        makeCoachMessage({ id: 'msg-dup-seq', turnId: 'turn-99', seq: 1 })
      )
    ).rejects.toThrow();

    await expect(
      repo.coachRepo.insertMessage(
        makeCoachMessage({
          id: 'msg-dup-turn',
          turnId: 'turn-1',
          role: 'assistant',
          seq: 99,
        })
      )
    ).rejects.toThrow();

    await expect(
      repo.growthRepo.insertXpLedgerEntries([
        {
          id: 'xp-orphan',
          eventKey: JSON.stringify(['nonexistent', '1']),
          dimension: 'sunshine',
          delta: 5,
        },
      ])
    ).rejects.toThrow();

    await expect(
      repo.growthRepo.insertXpLedgerEntries([
        {
          id: 'xp-zero',
          eventKey: JSON.stringify(['checkin', '2026-12-15', 'energy']),
          dimension: 'care',
          delta: 0,
        },
      ])
    ).rejects.toThrow();
  });

  it('同日三槽（energy / action / gratitude）双击与重入严格幂等', async () => {
    const repo = await createTrackedRepo();
    const date = '2026-12-15';

    async function completeSlot(
      slot: CheckinTaskSlot,
      dimension: Dimension,
      attemptId: string
    ): Promise<boolean> {
      const eventKey = JSON.stringify(['checkin', date, slot]);
      return repo.runInTransaction(async (tx) => {
        const existing = (await tx.growthRepo.getCheckin(date)) ?? makeCheckin({ date });
        const claimed = await tx.growthRepo.tryInsertRewardEvent({
          eventKey,
          sourceType: 'checkin',
          sourceId: date,
          createdAt: NOW,
        });
        if (!claimed) {
          return false;
        }
        const updated: DailyCheckin = {
          ...existing,
          tasks: {
            ...existing.tasks,
            [slot]: {
              ...existing.tasks[slot],
              completed: true,
              completedAt: NOW,
              dimension,
            },
          },
          updatedAt: LATER,
        };
        await tx.growthRepo.upsertCheckin(updated);
        await tx.growthRepo.insertXpLedgerEntries([
          {
            id: `xp-${slot}-${attemptId}`,
            eventKey,
            dimension,
            delta: 5,
          },
        ]);
        return true;
      });
    }

    // 每个槽位连续“双击”（含并行双击与串行重入）
    const [e1, e2] = await Promise.all([
      completeSlot('energy', 'sunshine', '1'),
      completeSlot('energy', 'sunshine', '2'),
    ]);
    expect([e1, e2].filter(Boolean).length).toBe(1);

    const a1 = await completeSlot('action', 'charm', '1');
    const a2 = await completeSlot('action', 'charm', '2');
    expect(a1).toBe(true);
    expect(a2).toBe(false);

    const [g1, g2, g3] = await Promise.all([
      completeSlot('gratitude', 'sunshine', '1'),
      completeSlot('gratitude', 'sunshine', '2'),
      completeSlot('gratitude', 'sunshine', '3'),
    ]);
    expect([g1, g2, g3].filter(Boolean).length).toBe(1);

    const finalCheckin = await repo.growthRepo.getCheckin(date);
    expect(finalCheckin?.tasks.energy.completed).toBe(true);
    expect(finalCheckin?.tasks.action.completed).toBe(true);
    expect(finalCheckin?.tasks.gratitude.completed).toBe(true);

    const totals = await repo.growthRepo.getXpTotalsByDimension();
    expect(totals.sunshine).toBe(10); // energy(5) + gratitude(5)
    expect(totals.charm).toBe(5); // action(5)
    expect((await repo.growthRepo.listRewardEvents()).length).toBe(3);
    expect((await repo.growthRepo.listXpLedger()).length).toBe(3);
  });

  it('高并发发奖（6 路 Promise.all 竞争同一事件键）仅发放一次 XP', async () => {
    const repo = await createTrackedRepo();
    await repo.voiceRepo.upsertSession(makeVoiceSession({ id: 'vs-race' }));

    const eventKey = JSON.stringify(['voice', 'vs-race']);
    const racers = Array.from({ length: 6 }, (_, index) =>
      repo.runInTransaction(async (tx) => {
        const claimed = await tx.growthRepo.tryInsertRewardEvent({
          eventKey,
          sourceType: 'voice_session',
          sourceId: 'vs-race',
          createdAt: NOW,
        });
        if (!claimed) {
          return false;
        }
        await tx.growthRepo.insertXpLedgerEntries([
          {
            id: `xp-race-emp-${index}`,
            eventKey,
            dimension: 'empathy',
            delta: 7,
          },
          {
            id: `xp-race-exp-${index}`,
            eventKey,
            dimension: 'expression',
            delta: 8,
          },
        ]);
        return true;
      })
    );

    const results = await Promise.all(racers);
    expect(results.filter(Boolean).length).toBe(1);
    expect((await repo.growthRepo.listRewardEvents()).length).toBe(1);
    expect((await repo.growthRepo.listXpLedger()).length).toBe(2);

    const totals = await repo.growthRepo.getXpTotalsByDimension();
    expect(totals.empathy).toBe(7);
    expect(totals.expression).toBe(8);
  });

  it('事务中途抛错时整笔回滚，随后重试可完整成功提交', async () => {
    const repo = await createTrackedRepo();
    const eventKey = JSON.stringify(['thought', 'th-rollback']);

    await expect(
      repo.runInTransaction(async (tx) => {
        await tx.growthRepo.upsertCheckin(makeCheckin({ date: '2026-12-20' }));
        await tx.growthRepo.insertThoughtRecord(
          makeThought({ id: 'th-rollback', date: '2026-12-20' })
        );
        const claimed = await tx.growthRepo.tryInsertRewardEvent({
          eventKey,
          sourceType: 'thought',
          sourceId: 'th-rollback',
          createdAt: NOW,
        });
        expect(claimed).toBe(true);
        await tx.growthRepo.insertXpLedgerEntries([
          {
            id: 'xp-rollback',
            eventKey,
            dimension: 'cognition',
            delta: 5,
          },
        ]);
        await tx.voiceRepo.upsertSession(makeVoiceSession({ id: 'vs-rollback' }));
        throw new Error('模拟中途写入中断');
      })
    ).rejects.toThrow('模拟中途写入中断');

    // 验证所有 5 项写入均已完整回滚
    expect(await repo.growthRepo.getCheckin('2026-12-20')).toBeNull();
    expect(await repo.growthRepo.getThoughtRecord('th-rollback')).toBeNull();
    expect(await repo.growthRepo.getRewardEvent(eventKey)).toBeNull();
    expect((await repo.growthRepo.listXpLedger()).length).toBe(0);
    expect(await repo.voiceRepo.getSession('vs-rollback')).toBeNull();

    // 使用完全相同的事件键重试必须成功
    await repo.runInTransaction(async (tx) => {
      await tx.growthRepo.insertThoughtRecord(
        makeThought({ id: 'th-rollback', date: '2026-12-20' })
      );
      const claimed = await tx.growthRepo.tryInsertRewardEvent({
        eventKey,
        sourceType: 'thought',
        sourceId: 'th-rollback',
        createdAt: NOW,
      });
      expect(claimed).toBe(true);
      await tx.growthRepo.insertXpLedgerEntries([
        {
          id: 'xp-rollback',
          eventKey,
          dimension: 'cognition',
          delta: 5,
        },
      ]);
    });

    expect(await repo.growthRepo.getThoughtRecord('th-rollback')).not.toBeNull();
    expect((await repo.growthRepo.getXpTotalsByDimension()).cognition).toBe(5);
  });

  it('11 表导出导入回环完全一致，且严格剥离敏感密钥字段', async () => {
    const sourceRepo = await createTrackedRepo();
    await seedAllElevenTables(sourceRepo);

    // 在动态 JSON 字段中故意混入敏感键名，验证导出时被严格剥离
    await sourceRepo.coachRepo.upsertSession(
      makeCoachSession({
        id: 'cs-with-accidental-key',
        profileId: null,
        context: {
          scene: '模拟误带敏感字段',
          apiKey: 'sk-must-never-export',
          nested: { authorization: 'Bearer secret', safeNote: '保留此安全备注' },
        },
      })
    );

    const exported = await sourceRepo.exportSnapshot();
    const jsonText = serializeBackupSnapshot(exported);
    expect(jsonText).not.toContain('sk-must-never-export');
    expect(jsonText).not.toContain('Bearer secret');
    expect(jsonText).toContain('保留此安全备注');
    expect(findSecretFieldPaths(exported)).toEqual([]);

    const parsed = parseBackupSnapshotJson(jsonText);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) {
      throw new Error(parsed.message);
    }

    // 导入到一个带有旧脏数据的目标库，验证整库原子替换
    const targetRepo = await createTrackedRepo();
    await targetRepo.growthRepo.upsertCheckin(makeCheckin({ date: '2025-01-01' }));

    await targetRepo.importSnapshot(parsed.snapshot);

    // 旧数据已被清除
    expect(await targetRepo.growthRepo.getCheckin('2025-01-01')).toBeNull();

    // 再次导出比对全部 11 张表数据完全一致
    const roundTripped = await targetRepo.exportSnapshot();
    expect(roundTripped.tables).toEqual(parsed.snapshot.tables);
    expect(roundTripped.tables.daily_checkins.length).toBe(1);
    expect(roundTripped.tables.thought_records.length).toBe(1);
    expect(roundTripped.tables.reward_events.length).toBe(6);
    expect(roundTripped.tables.xp_ledger.length).toBe(7);
    expect(roundTripped.tables.curriculum_progress.length).toBe(1);
    expect(roundTripped.tables.care_profiles.length).toBe(2);
    expect(roundTripped.tables.care_notes.length).toBe(1);
    expect(roundTripped.tables.coach_sessions.length).toBe(2);
    expect(roundTripped.tables.coach_messages.length).toBe(2);
    expect(roundTripped.tables.knowledge_items.length).toBe(2);
    expect(roundTripped.tables.voice_sessions.length).toBe(1);
  });

  it('导入前拒绝损坏/未知版本/孤立外键/遗漏奖励事件/含密钥快照，且绝不触碰原库', async () => {
    const repo = await createTrackedRepo();
    await seedAllElevenTables(repo);
    const originalSnapshot = await repo.exportSnapshot();

    // 1. JSON 损坏
    const badJson = parseBackupSnapshotJson('{not-valid-json');
    expect(badJson.ok).toBe(false);
    if (!badJson.ok) {
      expect(badJson.message).toContain('损坏');
    }

    // 2. 未知 exportVersion / schemaVersion
    const badExportVersion = {
      ...structuredClone(originalSnapshot),
      exportVersion: 99,
    } as unknown as BackupSnapshot;
    await expect(repo.importSnapshot(badExportVersion)).rejects.toThrow(
      BackupValidationError
    );

    const badSchemaVersion = {
      ...structuredClone(originalSnapshot),
      schemaVersion: 5,
    } as unknown as BackupSnapshot;
    await expect(repo.importSnapshot(badSchemaVersion)).rejects.toThrow(
      BackupValidationError
    );

    // 3. 孤立外键（care_notes 引用不存在的 care_profiles）
    const orphanFk = structuredClone(originalSnapshot);
    orphanFk.tables.care_notes[0]!.profileId = 'prof-nonexistent';
    await expect(repo.importSnapshot(orphanFk)).rejects.toThrow(
      BackupValidationError
    );

    // 4. 遗漏奖励事件（xp_ledger 引用的 reward_events 被删掉）
    const missingRewardEvent = structuredClone(originalSnapshot);
    missingRewardEvent.tables.reward_events =
      missingRewardEvent.tables.reward_events.filter(
        (ev) => ev.sourceType !== 'thought'
      );
    const missingRewardCheck = validateBackupSnapshot(missingRewardEvent);
    expect(missingRewardCheck.ok).toBe(false);
    await expect(repo.importSnapshot(missingRewardEvent)).rejects.toThrow(
      BackupValidationError
    );

    // 5. 奖励事件引用了不存在的业务记录（删掉了 voice_sessions）
    const danglingRewardSource = structuredClone(originalSnapshot);
    danglingRewardSource.tables.voice_sessions = [];
    await expect(repo.importSnapshot(danglingRewardSource)).rejects.toThrow(
      BackupValidationError
    );

    // 6. 快照夹带敏感密钥字段被直接拒绝
    const leakedSecret = structuredClone(originalSnapshot);
    leakedSecret.tables.coach_sessions[0]!.context = { apiKey: 'sk-leak-123' };
    await expect(repo.importSnapshot(leakedSecret)).rejects.toThrow(
      /敏感密钥/
    );

    // 确认以上所有失败导入均未触碰原库任何数据
    const afterAllRejections = await repo.exportSnapshot();
    expect(afterAllRejections.tables).toEqual(originalSnapshot.tables);
  });

  it('完整读写知识卡 v2 6 个新字段与 VoiceSession.isDemo，并兼容导入 v1 旧备份自动补齐默认值', async () => {
    const repo = await createTrackedRepo();

    const longRawText = `${'第一章：情绪识别与事实分离。'.repeat(120)}\n完整未截断原文保留测试。`;
    const v2Item = makeKnowledgeItem({
      id: 'kb-v2-ch1',
      source: 'user',
      rawSourceText: longRawText,
      sourceGroupId: 'grp-book-nvc',
      sectionTitle: '第一章 · 区分观察与评论',
      sectionIndex: 1,
      contentHash: 'sha256:abcdef1234567890',
      lastReviewedDate: '2026-12-15',
    });
    const minimalItem = makeKnowledgeItem({ id: 'kb-v2-default' });

    await repo.knowledgeRepo.upsertItems([v2Item, minimalItem]);
    await repo.voiceRepo.upsertSession(
      makeVoiceSession({ id: 'vs-demo-1', isDemo: true })
    );

    const loadedV2 = await repo.knowledgeRepo.getItem('kb-v2-ch1');
    expect(loadedV2?.rawSourceText).toBe(longRawText);
    expect(loadedV2?.sourceGroupId).toBe('grp-book-nvc');
    expect(loadedV2?.sectionTitle).toBe('第一章 · 区分观察与评论');
    expect(loadedV2?.sectionIndex).toBe(1);
    expect(loadedV2?.contentHash).toBe('sha256:abcdef1234567890');
    expect(loadedV2?.lastReviewedDate).toBe('2026-12-15');

    const loadedDefault = await repo.knowledgeRepo.getItem('kb-v2-default');
    expect(loadedDefault?.rawSourceText).toBe('');
    expect(loadedDefault?.sourceGroupId).toBeNull();
    expect(loadedDefault?.sectionTitle).toBe('');
    expect(loadedDefault?.sectionIndex).toBe(0);
    expect(loadedDefault?.contentHash).toBeNull();
    expect(loadedDefault?.lastReviewedDate).toBeNull();
    expect(loadedDefault?.localOnly).toBe(false);

    const loadedDemoVs = await repo.voiceRepo.getSession('vs-demo-1');
    expect(loadedDemoVs?.isDemo).toBe(true);

    // 导出快照应为 schemaVersion: 4 并保留全部新字段
    const v4Snapshot = await repo.exportSnapshot();
    expect(v4Snapshot.schemaVersion).toBe(4);
    const exportedV2Kb = v4Snapshot.tables.knowledge_items.find(
      (k) => k.id === 'kb-v2-ch1'
    );
    expect(exportedV2Kb?.rawSourceText).toBe(longRawText);
    expect(exportedV2Kb?.sourceGroupId).toBe('grp-book-nvc');
    expect(exportedV2Kb?.sectionIndex).toBe(1);
    expect(exportedV2Kb?.localOnly).toBe(false);
    expect(exportedV2Kb?.bookId).toBeNull();
    expect(exportedV2Kb?.chapterIndex).toBe(0);
    expect(exportedV2Kb?.lifeCase).toBe('');

    // 构造一个严格的 v1 旧备份（schemaVersion: 1，knowledge_items 不含 6 个新字段，voice_sessions 不含 isDemo）
    const legacyV1Kb = {
      id: 'kb-legacy-1',
      title: '老版本知识卡',
      dimension: 'cognition' as const,
      source: 'user' as const,
      sourceLabel: '我的笔记 · v1',
      summary: 'v1 备份兼容测试。',
      coreMechanism: '核心机制。',
      commonPitfall: '常见误区。',
      mantra: '一句口诀。',
      exampleDialogue: '示范对话。',
      userNote: '个人批注',
      mastery: 'learning' as const,
      nextReviewAt: '2026-12-20',
      reviewCount: 2,
      bookmarked: false,
      createdAt: NOW,
      updatedAt: NOW,
    };
    const legacyV1Vs = {
      id: 'vs-legacy-1',
      voiceMode: 'kb_rag' as const,
      transport: 'device_speech' as const,
      endpointId: null,
      loadedKnowledgeIds: ['kb-legacy-1'],
      citedKnowledgeIds: [],
      durationSec: 45,
      prosody: null,
      transcript: [{ role: 'user' as const, text: '测试 v1 语音会话', timestamp: NOW }],
      review: null,
      status: 'reviewed' as const,
      createdAt: NOW,
      updatedAt: NOW,
    };
    const legacyV1Json = JSON.stringify({
      exportVersion: 1,
      schemaVersion: 1,
      exportedAt: NOW,
      tables: {
        daily_checkins: [],
        thought_records: [],
        reward_events: [],
        xp_ledger: [],
        curriculum_progress: [],
        care_profiles: [],
        care_notes: [],
        coach_sessions: [],
        coach_messages: [],
        knowledge_items: [legacyV1Kb],
        voice_sessions: [legacyV1Vs],
      },
    });

    const parsedV1 = parseBackupSnapshotJson(legacyV1Json);
    expect(parsedV1.ok).toBe(true);
    if (!parsedV1.ok) throw new Error(parsedV1.message);
    expect(parsedV1.snapshot.schemaVersion).toBe(1);
    expect(parsedV1.snapshot.tables.knowledge_items[0]).toMatchObject({
      id: 'kb-legacy-1',
      rawSourceText: '',
      sourceGroupId: null,
      sectionTitle: '',
      sectionIndex: 0,
      contentHash: null,
      lastReviewedDate: null,
      localOnly: false,
    });
    expect(parsedV1.snapshot.tables.voice_sessions[0]?.isDemo).toBe(false);

    await repo.importSnapshot(parsedV1.snapshot);
    const importedLegacy = await repo.knowledgeRepo.getItem('kb-legacy-1');
    expect(importedLegacy?.rawSourceText).toBe('');
    expect(importedLegacy?.sourceGroupId).toBeNull();
    expect(importedLegacy?.sectionTitle).toBe('');
    expect(importedLegacy?.sectionIndex).toBe(0);
    expect(importedLegacy?.contentHash).toBeNull();
    expect(importedLegacy?.lastReviewedDate).toBeNull();
    expect(importedLegacy?.localOnly).toBe(false);

    const importedLegacyVs = await repo.voiceRepo.getSession('vs-legacy-1');
    expect(importedLegacyVs?.isDemo).toBe(false);
  });

  it('完整读写知识卡 localOnly 标记，导出 schemaVersion=3，并向后兼容导入 v2 备份自动补齐 localOnly=false', async () => {
    const repo = await createTrackedRepo();

    const privateCard = makeKnowledgeItem({
      id: 'kb-local-only',
      title: '私密复盘卡片',
      source: 'user',
      localOnly: true,
    });
    const shareableCard = makeKnowledgeItem({
      id: 'kb-cloud-ok',
      title: '普通公开卡片',
      source: 'user',
      localOnly: false,
    });
    const omittedFlagCard = makeKnowledgeItem({
      id: 'kb-default-flag',
      title: '未传 localOnly 字段卡片',
      source: 'user',
    });

    await repo.knowledgeRepo.upsertItems([
      privateCard,
      shareableCard,
      omittedFlagCard,
    ]);

    expect((await repo.knowledgeRepo.getItem('kb-local-only'))?.localOnly).toBe(
      true
    );
    expect((await repo.knowledgeRepo.getItem('kb-cloud-ok'))?.localOnly).toBe(
      false
    );
    expect(
      (await repo.knowledgeRepo.getItem('kb-default-flag'))?.localOnly
    ).toBe(false);

    // 切换 localOnly 标记并回读确认持久化
    await repo.knowledgeRepo.upsertItem({
      ...shareableCard,
      localOnly: true,
      updatedAt: LATER,
    });
    expect((await repo.knowledgeRepo.getItem('kb-cloud-ok'))?.localOnly).toBe(
      true
    );

    // 导出 v4 快照并回环导入另一新库验证无损保留 localOnly
    const v4Snapshot = await repo.exportSnapshot();
    expect(v4Snapshot.schemaVersion).toBe(4);
    const v4Json = serializeBackupSnapshot(v4Snapshot);
    const parsedV4 = parseBackupSnapshotJson(v4Json);
    expect(parsedV4.ok).toBe(true);
    if (!parsedV4.ok) throw new Error(parsedV4.message);
    expect(
      parsedV4.snapshot.tables.knowledge_items.find(
        (k) => k.id === 'kb-local-only'
      )?.localOnly
    ).toBe(true);
    expect(
      parsedV4.snapshot.tables.knowledge_items.find(
        (k) => k.id === 'kb-default-flag'
      )?.localOnly
    ).toBe(false);

    const targetRepo = await createTrackedRepo();
    await targetRepo.importSnapshot(parsedV4.snapshot);
    expect(
      (await targetRepo.knowledgeRepo.getItem('kb-local-only'))?.localOnly
    ).toBe(true);
    expect(
      (await targetRepo.knowledgeRepo.getItem('kb-default-flag'))?.localOnly
    ).toBe(false);

    // 构造严格 v2 老备份（schemaVersion: 2，含 v2 6 字段但不含 localOnly）
    const legacyV2Json = JSON.stringify({
      exportVersion: 1,
      schemaVersion: 2,
      exportedAt: NOW,
      tables: {
        daily_checkins: [],
        thought_records: [],
        reward_events: [],
        xp_ledger: [],
        curriculum_progress: [],
        care_profiles: [],
        care_notes: [],
        coach_sessions: [],
        coach_messages: [],
        knowledge_items: [
          {
            id: 'kb-legacy-v2',
            title: 'v2 备份卡片',
            dimension: 'empathy',
            source: 'user',
            sourceLabel: '我的笔记 · v2',
            summary: 'v2 摘要',
            coreMechanism: 'v2 核心机制',
            commonPitfall: 'v2 误区',
            mantra: 'v2 口诀',
            exampleDialogue: 'v2 示范',
            userNote: 'v2 批注',
            mastery: 'review',
            nextReviewAt: '2026-12-20',
            reviewCount: 3,
            bookmarked: true,
            createdAt: NOW,
            updatedAt: LATER,
            rawSourceText: '完整 v2 原文',
            sourceGroupId: 'grp-v2',
            sectionTitle: '第一章',
            sectionIndex: 1,
            contentHash: 'hash-v2',
            lastReviewedDate: '2026-12-15',
          },
        ],
        voice_sessions: [],
      },
    });

    const parsedV2 = parseBackupSnapshotJson(legacyV2Json);
    expect(parsedV2.ok).toBe(true);
    if (!parsedV2.ok) throw new Error(parsedV2.message);
    expect(parsedV2.snapshot.schemaVersion).toBe(2);
    expect(parsedV2.snapshot.tables.knowledge_items[0]?.localOnly).toBe(false);

    await targetRepo.importSnapshot(parsedV2.snapshot);
    const importedV2 = await targetRepo.knowledgeRepo.getItem('kb-legacy-v2');
    expect(importedV2?.localOnly).toBe(false);
    expect(importedV2?.rawSourceText).toBe('完整 v2 原文');
    expect(importedV2?.bookId).toBeNull();
    expect(importedV2?.chapterIndex).toBe(0);
    expect(importedV2?.lifeCase).toBe('');
  });

  it('完整读写知识卡 v4 8 个图书四层结构字段，导出 schemaVersion=4，并平滑兼容导入 v3 旧备份自动补齐默认值', async () => {
    const repo = await createTrackedRepo();

    const bookCard1 = makeKnowledgeItem({
      id: 'kb-v4-book-1',
      title: '区分观察与评论',
      dimension: 'empathy',
      source: 'builtin',
      sourceLabel: '精选精读 · 非暴力沟通',
      bookId: 'book-nvc',
      bookTitle: '非暴力沟通',
      bookAuthor: '晴语原创精读 · 致敬马歇尔·卢森堡',
      bookCoverColor: '#C85A28',
      chapterId: 'book-nvc-ch-1',
      chapterIndex: 1,
      chapterTitle: '第一章 · 区分观察与评论',
      sectionTitle: '第一章 · 区分观察与评论',
      sectionIndex: 1,
      lifeCase: '周末约朋友下午三点喝咖啡，对方三点二十五分才到且没提前发消息，直接指责“你总是迟到”会让气氛瞬间僵住。',
      localOnly: false,
      createdAt: NOW,
      updatedAt: LATER,
    });
    const bookCardDefault = makeKnowledgeItem({
      id: 'kb-v4-omitted',
      title: '未传 v4 字段的旧结构卡片',
      source: 'user',
    });

    await repo.knowledgeRepo.upsertItems([bookCard1, bookCardDefault]);

    const loadedBookCard = await repo.knowledgeRepo.getItem('kb-v4-book-1');
    expect(loadedBookCard).toMatchObject({
      id: 'kb-v4-book-1',
      bookId: 'book-nvc',
      bookTitle: '非暴力沟通',
      bookAuthor: '晴语原创精读 · 致敬马歇尔·卢森堡',
      bookCoverColor: '#C85A28',
      chapterId: 'book-nvc-ch-1',
      chapterIndex: 1,
      chapterTitle: '第一章 · 区分观察与评论',
      lifeCase:
        '周末约朋友下午三点喝咖啡，对方三点二十五分才到且没提前发消息，直接指责“你总是迟到”会让气氛瞬间僵住。',
    });

    const loadedOmitted = await repo.knowledgeRepo.getItem('kb-v4-omitted');
    expect(loadedOmitted).toMatchObject({
      bookId: null,
      bookTitle: '',
      bookAuthor: '',
      bookCoverColor: '',
      chapterId: null,
      chapterIndex: 0,
      chapterTitle: '',
      lifeCase: '',
    });

    // 导出 v4 快照并序列化 -> 解析 -> 导入新库逐字段无损往返
    const v4Snapshot = await repo.exportSnapshot();
    expect(v4Snapshot.schemaVersion).toBe(4);
    const v4Json = serializeBackupSnapshot(v4Snapshot);
    const parsedV4 = parseBackupSnapshotJson(v4Json);
    expect(parsedV4.ok).toBe(true);
    if (!parsedV4.ok) throw new Error(parsedV4.message);

    const targetRepo = await createTrackedRepo();
    await targetRepo.importSnapshot(parsedV4.snapshot);
    const roundTripped = await targetRepo.knowledgeRepo.getItem('kb-v4-book-1');
    expect(roundTripped).toEqual(loadedBookCard);

    // 构造严格 v3 旧备份（schemaVersion: 3，含 localOnly 但不含 v4 8 个图书字段）
    const legacyV3Json = JSON.stringify({
      exportVersion: 1,
      schemaVersion: 3,
      exportedAt: NOW,
      tables: {
        daily_checkins: [],
        thought_records: [],
        reward_events: [],
        xp_ledger: [],
        curriculum_progress: [],
        care_profiles: [],
        care_notes: [],
        coach_sessions: [],
        coach_messages: [],
        knowledge_items: [
          {
            id: 'kb-legacy-v3',
            title: 'v3 旧版私密卡片',
            dimension: 'expression',
            source: 'user',
            sourceLabel: '我的笔记 · v3',
            summary: 'v3 摘要',
            coreMechanism: 'v3 机制',
            commonPitfall: 'v3 误区',
            mantra: 'v3 口诀',
            exampleDialogue: 'v3 示范',
            userNote: 'v3 批注',
            mastery: 'learning',
            nextReviewAt: '2026-12-20',
            reviewCount: 1,
            bookmarked: true,
            createdAt: NOW,
            updatedAt: LATER,
            rawSourceText: 'v3 原始文本',
            sourceGroupId: 'grp-v3-doc',
            sectionTitle: '第一节',
            sectionIndex: 1,
            contentHash: 'hash-v3',
            lastReviewedDate: '2026-12-15',
            localOnly: true,
          },
        ],
        voice_sessions: [],
      },
    });

    const parsedV3 = parseBackupSnapshotJson(legacyV3Json);
    expect(parsedV3.ok).toBe(true);
    if (!parsedV3.ok) throw new Error(parsedV3.message);
    expect(parsedV3.snapshot.schemaVersion).toBe(3);
    expect(parsedV3.snapshot.tables.knowledge_items[0]).toMatchObject({
      id: 'kb-legacy-v3',
      localOnly: true,
      bookId: null,
      bookTitle: '',
      bookAuthor: '',
      bookCoverColor: '',
      chapterId: null,
      chapterIndex: 0,
      chapterTitle: '',
      lifeCase: '',
    });

    await targetRepo.importSnapshot(parsedV3.snapshot);
    const importedV3 = await targetRepo.knowledgeRepo.getItem('kb-legacy-v3');
    expect(importedV3).toMatchObject({
      id: 'kb-legacy-v3',
      localOnly: true,
      sourceGroupId: 'grp-v3-doc',
      bookId: null,
      bookTitle: '',
      bookAuthor: '',
      bookCoverColor: '',
      chapterId: null,
      chapterIndex: 0,
      chapterTitle: '',
      lifeCase: '',
    });

    // 再从该库导出时自动升级为 schemaVersion: 4
    const upgradedExport = await targetRepo.exportSnapshot();
    expect(upgradedExport.schemaVersion).toBe(4);
    expect(upgradedExport.tables.knowledge_items[0]?.bookId).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// 2. 跨引擎互导测试（SQLite <-> IndexedDB）与 expo-sqlite 驱动适配测试
// ---------------------------------------------------------------------------

describe('跨引擎 11 表互导与 expo-sqlite 驱动适配', () => {
  it('SQLite v8 升级保留旧会话与录音并支持存储 OpenAI Realtime 会话', async () => {
    const rawDb = new DatabaseSync(':memory:');
    const driver = createNodeSqliteDriver(rawDb);
    const repository = new SqliteRepository(driver);
    rawDb.exec('PRAGMA foreign_keys = ON;');
    for (const stmt of MIGRATION_V1_STATEMENTS) rawDb.exec(stmt);
    for (const { ddl } of [
      ...MIGRATION_V2_COLUMNS, ...MIGRATION_V3_COLUMNS,
      ...MIGRATION_V5_COLUMNS, ...MIGRATION_V6_COLUMNS,
    ]) rawDb.exec(ddl);
    rawDb.exec(MIGRATION_V7_CLIPS);
    rawDb.exec('PRAGMA user_version = 7;');

    const legacy = makeVoiceSession({
      id: 'gemini-before-upgrade', transport: 'gemini_live', isDemo: true,
      transcript: [{ role: 'user', text: '以前的录音', audioUri: 'data:audio/wav;base64,QUJD' }],
    });
    await repository.voiceRepo.upsertSession(legacy);
    const originalClip = rawDb.prepare('SELECT * FROM voice_clips').get();
    const openAI = makeVoiceSession({ id: 'openai-after-upgrade', transport: 'openai_realtime' });
    expect(originalClip?.session_id).toBe(legacy.id);
    await expect(repository.voiceRepo.upsertSession(openAI)).rejects.toThrow(/CHECK constraint/);

    await repository.initialize();
    expect(await repository.voiceRepo.getSession(legacy.id)).toMatchObject({
      isDemo: true, transport: 'gemini_live', transcript: legacy.transcript,
    });
    expect(rawDb.prepare('SELECT * FROM voice_clips').get()).toEqual(originalClip);
    expect(rawDb.prepare('PRAGMA foreign_key_check;').all()).toEqual([]);
    await repository.voiceRepo.upsertSession(openAI);
    expect(await repository.voiceRepo.getSession(openAI.id)).toMatchObject({ transport: 'openai_realtime' });
    await repository.close();
  });

  it('SQLite v7 按句追加原声，回滚与恢复时不复用已失效的录音', async () => {
    const db = new DatabaseSync(':memory:');
    const repository = new SqliteRepository(createNodeSqliteDriver(db));
    const voice = repository.voiceRepo;
    const uri = (v: string) => 'data:audio/wav;base64,' + v.repeat(131072);
    const call = makeVoiceSession({
      id: 'long', status: 'active', review: null, loadedKnowledgeIds: [], citedKnowledgeIds: [],
      transcript: [{role:'user', text:'第一句', audioUri: uri('A')}],
    });
    await repository.initialize();
    const blank = await repository.exportSnapshot();
    await voice.upsertSession(call);
    const ids = () => db.prepare('SELECT clip_id FROM voice_clips ORDER BY seq').all().map(r => r.clip_id);
    const firstId = ids()[0];
    expect(firstId).toBeTruthy();
    const next = {...call, transcript: [...call.transcript, {role:'assistant' as const, text:'第二句', audioUri: uri('B')}]};
    await voice.upsertSession(next);
    expect(ids()).toHaveLength(2);
    expect(ids()[0]).toBe(firstId);
    expect(String(db.prepare('SELECT transcript_json FROM voice_sessions').get()?.transcript_json).length).toBeLessThan(500);
    await expect(repository.runInTransaction(async tx => {
      await tx.voiceRepo.upsertSession({...call, transcript:[{role:'user', text:'错误',audioUri:uri('C')}]});
      throw new Error('cancel');
    })).rejects.toThrow('cancel');
    expect((await voice.getSession(call.id))?.transcript).toEqual(next.transcript);
    expect((await repository.exportSnapshot()).tables.voice_sessions[0]?.transcript).toEqual(next.transcript);
    await repository.importSnapshot(blank);
    expect(ids()).toHaveLength(0);
    await voice.upsertSession({...call, transcript: [{role:'user', text:'新录音', audioUri:uri('D')}]});
    expect((await voice.getSession(call.id))?.transcript[0]?.audioUri).toBe(uri('D'));
    await repository.close();
  });

  it('SQLite v6 内嵌音频无损升级，旧录音在下次写入时才转存', async () => {
    const db = new DatabaseSync(':memory:');
    const repository = new SqliteRepository(createNodeSqliteDriver(db));
    await repository.initialize();
    const call = makeVoiceSession({status:'pending_review',review:null});
    await repository.voiceRepo.upsertSession(call);
    call.transcript[0]!.audioUri = 'data:audio/wav;base64,QUJD';
    db.prepare('UPDATE voice_sessions SET transcript_json=?, overview_json=NULL').run(JSON.stringify(call.transcript));
    db.exec('DROP TABLE voice_clips; PRAGMA user_version = 6;');
    await repository.initialize();
    const upgraded = await repository.voiceRepo.getSession(call.id);
    expect(upgraded?.transcript).toEqual(call.transcript);
    expect(db.prepare('SELECT count(*) AS n FROM voice_clips').get()?.n).toBe(0);
    await repository.voiceRepo.upsertSession(upgraded!);
    expect(db.prepare('SELECT count(*) AS n FROM voice_clips').get()?.n).toBe(1);
    expect((await repository.voiceRepo.getSession(call.id))?.transcript).toEqual(call.transcript);
    await repository.close();
  });

  it('SQLite 导出可无损导入 IndexedDB，反之亦然', async () => {
    const rawDb1 = new DatabaseSync(':memory:');
    const sqliteRepo1 = new SqliteRepository(createNodeSqliteDriver(rawDb1));
    await sqliteRepo1.initialize();
    await seedAllElevenTables(sqliteRepo1);

    const fromSqliteJson = serializeBackupSnapshot(
      await sqliteRepo1.exportSnapshot()
    );
    const parsedFromSqlite = parseBackupSnapshotJson(fromSqliteJson);
    expect(parsedFromSqlite.ok).toBe(true);
    if (!parsedFromSqlite.ok) throw new Error(parsedFromSqlite.message);

    const idbRepo = new IndexedDbRepository({
      dbName: 'lumitalk_cross_engine',
      indexedDB: new IDBFactory(),
    });
    await idbRepo.initialize();
    await idbRepo.importSnapshot(parsedFromSqlite.snapshot);

    const fromIdbJson = serializeBackupSnapshot(await idbRepo.exportSnapshot());
    const parsedFromIdb = parseBackupSnapshotJson(fromIdbJson);
    expect(parsedFromIdb.ok).toBe(true);
    if (!parsedFromIdb.ok) throw new Error(parsedFromIdb.message);

    const rawDb2 = new DatabaseSync(':memory:');
    const sqliteRepo2 = new SqliteRepository(createNodeSqliteDriver(rawDb2));
    await sqliteRepo2.initialize();
    await sqliteRepo2.importSnapshot(parsedFromIdb.snapshot);

    const finalTables = (await sqliteRepo2.exportSnapshot()).tables;
    expect(finalTables).toEqual(parsedFromSqlite.snapshot.tables);

    await sqliteRepo1.close();
    await idbRepo.close();
    await sqliteRepo2.close();
  });

  it('createExpoSqliteDriver 同时兼容 expo-sqlite 异步与同步 API', async () => {
    // 异步接口适配验证
    const asyncBacking = new DatabaseSync(':memory:');
    const expoAsyncDb: ExpoSqliteAsyncLike = {
      async execAsync(source: string) {
        asyncBacking.exec(source);
      },
      async runAsync(source: string, params: SqlParam[]) {
        const res = asyncBacking.prepare(source).run(...params);
        return {
          changes: Number(res.changes),
          lastInsertRowId: Number(res.lastInsertRowid),
        };
      },
      async getFirstAsync<T>(source: string, params: SqlParam[]) {
        const row = asyncBacking.prepare(source).get(...params) as T | undefined;
        return row ?? null;
      },
      async getAllAsync<T>(source: string, params: SqlParam[]) {
        return asyncBacking.prepare(source).all(...params) as T[];
      },
      async closeAsync() {
        asyncBacking.close();
      },
    };
    const asyncRepo = new SqliteRepository(createExpoSqliteDriver(expoAsyncDb));
    await asyncRepo.initialize();
    await asyncRepo.growthRepo.upsertCheckin(makeCheckin());
    expect((await asyncRepo.growthRepo.getCheckin('2026-12-15'))?.mood).toBe(4);
    await asyncRepo.close();

    // 同步接口适配验证
    const syncBacking = new DatabaseSync(':memory:');
    const expoSyncDb: ExpoSqliteSyncLike = {
      execSync(source: string) {
        syncBacking.exec(source);
      },
      runSync(source: string, params: SqlParam[]) {
        const res = syncBacking.prepare(source).run(...params);
        return {
          changes: Number(res.changes),
          lastInsertRowId: Number(res.lastInsertRowid),
        };
      },
      getFirstSync<T>(source: string, params: SqlParam[]) {
        const row = syncBacking.prepare(source).get(...params) as T | undefined;
        return row ?? null;
      },
      getAllSync<T>(source: string, params: SqlParam[]) {
        return syncBacking.prepare(source).all(...params) as T[];
      },
      closeSync() {
        syncBacking.close();
      },
    };
    const syncRepo = new SqliteRepository(createExpoSqliteDriver(expoSyncDb));
    await syncRepo.initialize();
    await syncRepo.knowledgeRepo.upsertItem(makeKnowledgeItem());
    expect((await syncRepo.knowledgeRepo.getItem('kb-1'))?.title).toBe(
      '非暴力沟通四步法'
    );
    await syncRepo.close();
  });

  it('SQLite v1 老库平滑幂等升级至 v3，保留旧数据并补齐 v2/v3 字段与 is_demo', async () => {
    const rawDb = new DatabaseSync(':memory:');
    // 1. 模拟构建一个真实 v1 数据库（PRAGMA user_version = 1）并写入 v1 旧行
    rawDb.exec('PRAGMA foreign_keys = ON;');
    for (const stmt of MIGRATION_V1_STATEMENTS) {
      rawDb.exec(stmt);
    }
    rawDb.exec('PRAGMA user_version = 1;');
    rawDb
      .prepare(
        `INSERT INTO knowledge_items (
           id, title, dimension, source, source_label, summary, core_mechanism,
           common_pitfall, mantra, example_dialogue, user_note, mastery,
           next_review_at, review_count, bookmarked, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`
      )
      .run(
        'kb-v1-row',
        '旧版知识卡片',
        'empathy',
        'user',
        '我的笔记 · v1',
        '摘要',
        '机制',
        '误区',
        '口诀',
        '示范',
        '个人批注',
        'review',
        '2026-12-20',
        2,
        1,
        NOW,
        NOW
      );
    rawDb
      .prepare(
        `INSERT INTO voice_sessions (
           id, voice_mode, transport, endpoint_id, loaded_knowledge_ids_json,
           cited_knowledge_ids_json, duration_sec, prosody_json, transcript_json,
           review_json, status, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`
      )
      .run(
        'vs-v1-row',
        'kb_rag',
        'gemini_live',
        null,
        '["kb-v1-row"]',
        '[]',
        60,
        null,
        '[]',
        null,
        'reviewed',
        NOW,
        NOW
      );

    // 2. 通过 SqliteRepository.initialize() 自动执行 v1 -> v2 -> v3 迁移
    const driver = createNodeSqliteDriver(rawDb);
    const repo = new SqliteRepository(driver);
    await repo.initialize();

    const versionRow = await driver.get<{ user_version: number }>(
      'PRAGMA user_version;'
    );
    expect(Number(versionRow?.user_version)).toBe(SQLITE_SCHEMA_VERSION);
    expect(SQLITE_SCHEMA_VERSION).toBe(8);

    // 3. 验证老数据完整保留且 v2 6 字段、v3 localOnly、v4 8 字段与 isDemo 自动回落默认值
    const migratedKb = await repo.knowledgeRepo.getItem('kb-v1-row');
    expect(migratedKb?.title).toBe('旧版知识卡片');
    expect(migratedKb?.rawSourceText).toBe('');
    expect(migratedKb?.sourceGroupId).toBeNull();
    expect(migratedKb?.sectionTitle).toBe('');
    expect(migratedKb?.sectionIndex).toBe(0);
    expect(migratedKb?.contentHash).toBeNull();
    expect(migratedKb?.lastReviewedDate).toBeNull();
    expect(migratedKb?.localOnly).toBe(false);
    expect(migratedKb?.bookId).toBeNull();
    expect(migratedKb?.bookTitle).toBe('');
    expect(migratedKb?.chapterIndex).toBe(0);
    expect(migratedKb?.lifeCase).toBe('');
    expect(migratedKb?.aiRefinedAt).toBeUndefined();

    const migratedVs = await repo.voiceRepo.getSession('vs-v1-row');
    expect(migratedVs?.isDemo).toBe(false);
    expect((await repo.voiceRepo.listSessions({summary:true}))[0]?.id).toBe(migratedVs?.id);

    // 4. 更新写入 v2/v3 新字段并读回
    await repo.knowledgeRepo.upsertItem({
      ...migratedKb!,
      rawSourceText: '升级后补充的完整原文',
      sourceGroupId: 'grp-migrated',
      sectionTitle: '第二节',
      sectionIndex: 2,
      contentHash: 'hash-v2-ok',
      aiRefinedAt: NOW,
      lastReviewedDate: '2026-12-16',
      localOnly: true,
    });
    const updatedKb = await repo.knowledgeRepo.getItem('kb-v1-row');
    expect(updatedKb?.rawSourceText).toBe('升级后补充的完整原文');
    expect(updatedKb?.sourceGroupId).toBe('grp-migrated');
    expect(updatedKb?.sectionTitle).toBe('第二节');
    expect(updatedKb?.sectionIndex).toBe(2);
    expect(updatedKb?.contentHash).toBe('hash-v2-ok');
    expect(updatedKb?.aiRefinedAt).toBe(NOW);
    expect(updatedKb?.lastReviewedDate).toBe('2026-12-16');
    expect(updatedKb?.localOnly).toBe(true);

    // 5. 模拟 user_version 被重置为 1（列已存在场景）再次迁移仍严格幂等跳过
    rawDb.exec('PRAGMA user_version = 1;');
    await expect(runSqliteMigrations(driver)).resolves.toBe(SQLITE_SCHEMA_VERSION);

    await repo.close();
  });

  it('SQLite v2 老库平滑幂等升级至 v4，自动补齐 v3/v4 字段且支持读写', async () => {
    const rawDb = new DatabaseSync(':memory:');
    rawDb.exec('PRAGMA foreign_keys = ON;');
    for (const stmt of MIGRATION_V1_STATEMENTS) {
      rawDb.exec(stmt);
    }
    for (const col of MIGRATION_V2_COLUMNS) {
      rawDb.exec(col.ddl);
    }
    for (const idx of MIGRATION_V2_INDEX_STATEMENTS) {
      rawDb.exec(idx);
    }
    rawDb.exec('PRAGMA user_version = 2;');

    rawDb
      .prepare(
        `INSERT INTO knowledge_items (
           id, title, dimension, source, source_label, summary, core_mechanism,
           common_pitfall, mantra, example_dialogue, user_note, mastery,
           next_review_at, review_count, bookmarked, created_at, updated_at,
           raw_source_text, source_group_id, section_title, section_index,
           content_hash, last_reviewed_date
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`
      )
      .run(
        'kb-v2-row',
        'v2 已有知识卡',
        'cognition',
        'user',
        '我的笔记 · v2',
        '摘要',
        '机制',
        '误区',
        '口诀',
        '示范',
        '私人备注',
        'learning',
        '2026-12-20',
        1,
        0,
        NOW,
        NOW,
        'v2 原始全文',
        'grp-v2',
        '第一章',
        1,
        'hash-v2-row',
        '2026-12-15'
      );

    const driver = createNodeSqliteDriver(rawDb);
    const repo = new SqliteRepository(driver);
    await repo.initialize();

    const versionRow = await driver.get<{ user_version: number }>(
      'PRAGMA user_version;'
    );
    expect(Number(versionRow?.user_version)).toBe(SQLITE_SCHEMA_VERSION);

    const tableCols = await driver.all<{ name: string }>(
      'PRAGMA table_info(knowledge_items);'
    );
    expect(tableCols.some((c) => c.name === 'local_only')).toBe(true);
    expect(tableCols.some((c) => c.name === 'book_id')).toBe(true);
    expect(tableCols.some((c) => c.name === 'life_case')).toBe(true);

    const migrated = await repo.knowledgeRepo.getItem('kb-v2-row');
    expect(migrated?.title).toBe('v2 已有知识卡');
    expect(migrated?.rawSourceText).toBe('v2 原始全文');
    expect(migrated?.localOnly).toBe(false);
    expect(migrated?.bookId).toBeNull();
    expect(migrated?.chapterIndex).toBe(0);

    await repo.knowledgeRepo.upsertItem({
      ...migrated!,
      localOnly: true,
      bookId: 'book-user-migrated',
      bookTitle: 'v2 升级书单',
      chapterId: 'book-user-migrated-ch-1',
      chapterIndex: 1,
      chapterTitle: '第一章',
      lifeCase: '升级后补充的生活案例',
      updatedAt: LATER,
    });
    const updatedV2Row = await repo.knowledgeRepo.getItem('kb-v2-row');
    expect(updatedV2Row?.localOnly).toBe(true);
    expect(updatedV2Row?.bookId).toBe('book-user-migrated');
    expect(updatedV2Row?.lifeCase).toBe('升级后补充的生活案例');

    // 模拟 user_version 被重置为 2（v3/v4 列已存在）再次迁移仍严格幂等零报错
    rawDb.exec('PRAGMA user_version = 2;');
    await expect(runSqliteMigrations(driver)).resolves.toBe(SQLITE_SCHEMA_VERSION);
    expect((await repo.knowledgeRepo.getItem('kb-v2-row'))?.localOnly).toBe(true);

    await repo.close();
  });

  it('SQLite 真实 v3 老库（无 v4 8 列）平滑幂等升级至 v4，执行 ALTER TABLE 并建 idx_knowledge_items_book_id 索引', async () => {
    const rawDb = new DatabaseSync(':memory:');
    rawDb.exec('PRAGMA foreign_keys = ON;');
    // 精确构建真实 v3 knowledge_items 表结构（不含 v4 8 个图书字段）
    rawDb.exec(`
      CREATE TABLE knowledge_items (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        dimension TEXT NOT NULL CHECK (
          dimension IN ('sunshine', 'expression', 'empathy', 'cognition', 'charm', 'care')
        ),
        source TEXT NOT NULL CHECK (source IN ('builtin', 'user')),
        source_label TEXT NOT NULL,
        summary TEXT NOT NULL,
        core_mechanism TEXT NOT NULL,
        common_pitfall TEXT NOT NULL,
        mantra TEXT NOT NULL,
        example_dialogue TEXT NOT NULL,
        user_note TEXT NOT NULL DEFAULT '',
        mastery TEXT NOT NULL CHECK (mastery IN ('new', 'learning', 'review', 'mastered')),
        next_review_at TEXT,
        review_count INTEGER NOT NULL DEFAULT 0 CHECK (review_count >= 0),
        bookmarked INTEGER NOT NULL DEFAULT 0 CHECK (bookmarked IN (0, 1)),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);
    for (const stmt of MIGRATION_V1_STATEMENTS) {
      if (stmt.includes('CREATE TABLE IF NOT EXISTS knowledge_items')) {
        continue;
      }
      if (stmt.includes('idx_knowledge_items_book_id')) {
        continue;
      }
      rawDb.exec(stmt);
    }
    for (const col of [...MIGRATION_V2_COLUMNS, ...MIGRATION_V3_COLUMNS]) {
      rawDb.exec(col.ddl);
    }
    for (const idx of MIGRATION_V2_INDEX_STATEMENTS) {
      rawDb.exec(idx);
    }
    rawDb.exec('PRAGMA user_version = 3;');

    rawDb
      .prepare(
        `INSERT INTO knowledge_items (
           id, title, dimension, source, source_label, summary, core_mechanism,
           common_pitfall, mantra, example_dialogue, user_note, mastery,
           next_review_at, review_count, bookmarked, created_at, updated_at,
           raw_source_text, source_group_id, section_title, section_index,
           content_hash, last_reviewed_date, local_only
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`
      )
      .run(
        'kb-true-v3',
        '真实 v3 老库卡片',
        'empathy',
        'user',
        '我的笔记 · v3',
        '摘要',
        '机制',
        '误区',
        '口诀',
        '示范',
        '批注',
        'learning',
        '2026-12-20',
        1,
        1,
        NOW,
        NOW,
        'v3 原始正文',
        'grp-true-v3',
        '第一章',
        1,
        'hash-true-v3',
        '2026-12-15',
        1
      );

    // 确认升级前确实不含任何 v4 8 列
    const beforeCols = rawDb
      .prepare('PRAGMA table_info(knowledge_items);')
      .all() as Array<{ name: string }>;
    for (const v4Col of MIGRATION_V4_COLUMNS) {
      expect(beforeCols.some((c) => c.name === v4Col.column)).toBe(false);
    }

    const driver = createNodeSqliteDriver(rawDb);
    const repo = new SqliteRepository(driver);
    await repo.initialize();

    const versionRow = await driver.get<{ user_version: number }>(
      'PRAGMA user_version;'
    );
    expect(Number(versionRow?.user_version)).toBe(SQLITE_SCHEMA_VERSION);

    // 升级后全部 8 列与 idx_knowledge_items_book_id 索引必须就位
    const afterCols = await driver.all<{ name: string }>(
      'PRAGMA table_info(knowledge_items);'
    );
    for (const v4Col of MIGRATION_V4_COLUMNS) {
      expect(afterCols.some((c) => c.name === v4Col.column)).toBe(true);
    }
    const indexes = await driver.all<{ name: string }>(
      'PRAGMA index_list(knowledge_items);'
    );
    expect(indexes.some((idx) => idx.name === 'idx_knowledge_items_book_id')).toBe(
      true
    );

    // 老行完整保留且自动回落安全默认值
    const migrated = await repo.knowledgeRepo.getItem('kb-true-v3');
    expect(migrated).toMatchObject({
      id: 'kb-true-v3',
      localOnly: true,
      bookId: null,
      bookTitle: '',
      bookAuthor: '',
      bookCoverColor: '',
      chapterId: null,
      chapterIndex: 0,
      chapterTitle: '',
      lifeCase: '',
    });

    // 写入全部 8 个 v4 字段并回读
    await repo.knowledgeRepo.upsertItem({
      ...migrated!,
      bookId: 'book-user-v4',
      bookTitle: '高效沟通实战',
      bookAuthor: '自建书单',
      bookCoverColor: '#2A6F68',
      chapterId: 'book-user-v4-ch-1',
      chapterIndex: 1,
      chapterTitle: '第一章 · 倾听',
      lifeCase: '开会复盘时先复述对方核心诉求再提方案。',
      updatedAt: LATER,
    });
    expect(await repo.knowledgeRepo.getItem('kb-true-v3')).toMatchObject({
      bookId: 'book-user-v4',
      bookTitle: '高效沟通实战',
      bookAuthor: '自建书单',
      bookCoverColor: '#2A6F68',
      chapterId: 'book-user-v4-ch-1',
      chapterIndex: 1,
      chapterTitle: '第一章 · 倾听',
      lifeCase: '开会复盘时先复述对方核心诉求再提方案。',
    });

    // 重置 user_version = 3 再次迁移仍严格幂等零报错
    rawDb.exec('PRAGMA user_version = 3;');
    await expect(runSqliteMigrations(driver)).resolves.toBe(SQLITE_SCHEMA_VERSION);
    expect((await repo.knowledgeRepo.getItem('kb-true-v3'))?.bookId).toBe(
      'book-user-v4'
    );

    await repo.close();
  });

  it('IndexedDB v1/v2/v3 老库平滑升级至 v4，老行自动补齐默认值并建立新索引', async () => {
    const idbFactory = new IDBFactory();
    const dbName = 'lumitalk_idb_v1_upgrade_test';

    // 1. 先创建 v1 版本 IndexedDB 并写入不含 6 个新字段的老记录
    await new Promise<void>((resolve, reject) => {
      const openReq = idbFactory.open(dbName, 1);
      openReq.onupgradeneeded = () => {
        const db = openReq.result;
        const store = db.createObjectStore('knowledge_items', { keyPath: 'id' });
        store.createIndex('idx_knowledge_dimension', 'dimension', { unique: false });
        store.createIndex('idx_knowledge_source', 'source', { unique: false });
        store.createIndex('idx_knowledge_mastery', 'mastery', { unique: false });
        db.createObjectStore('voice_sessions', { keyPath: 'id' });
      };
      openReq.onerror = () => reject(openReq.error);
      openReq.onsuccess = () => {
        const db = openReq.result;
        const tx = db.transaction(['knowledge_items', 'voice_sessions'], 'readwrite');
        tx.objectStore('knowledge_items').put({
          id: 'kb-idb-v1',
          title: 'IDB v1 卡片',
          dimension: 'charm',
          source: 'user',
          sourceLabel: '我的笔记',
          summary: '摘要',
          coreMechanism: '机制',
          commonPitfall: '误区',
          mantra: '口诀',
          exampleDialogue: '对话',
          userNote: '',
          mastery: 'new',
          nextReviewAt: null,
          reviewCount: 0,
          bookmarked: false,
          createdAt: NOW,
          updatedAt: NOW,
        });
        tx.objectStore('voice_sessions').put({
          id: 'vs-idb-v1',
          voiceMode: 'free_talk',
          transport: 'device_speech',
          endpointId: null,
          loadedKnowledgeIds: [],
          citedKnowledgeIds: [],
          durationSec: 30,
          prosody: null,
          transcript: [],
          review: null,
          status: 'reviewed',
          createdAt: NOW,
          updatedAt: NOW,
        });
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => reject(tx.error);
      };
    });

    // 2. 使用 IndexedDbRepository（v4）打开并自动升级
    expect(INDEXED_DB_VERSION).toBe(5);
    const repo = new IndexedDbRepository({ dbName, indexedDB: idbFactory });
    await repo.initialize();

    const loadedKb = await repo.knowledgeRepo.getItem('kb-idb-v1');
    expect(loadedKb?.title).toBe('IDB v1 卡片');
    expect(loadedKb?.rawSourceText).toBe('');
    expect(loadedKb?.sourceGroupId).toBeNull();
    expect(loadedKb?.sectionTitle).toBe('');
    expect(loadedKb?.sectionIndex).toBe(0);
    expect(loadedKb?.contentHash).toBeNull();
    expect(loadedKb?.lastReviewedDate).toBeNull();
    expect(loadedKb?.localOnly).toBe(false);
    expect(loadedKb?.bookId).toBeNull();
    expect(loadedKb?.bookTitle).toBe('');
    expect(loadedKb?.bookAuthor).toBe('');
    expect(loadedKb?.bookCoverColor).toBe('');
    expect(loadedKb?.chapterId).toBeNull();
    expect(loadedKb?.chapterIndex).toBe(0);
    expect(loadedKb?.chapterTitle).toBe('');
    expect(loadedKb?.lifeCase).toBe('');

    const loadedVs = await repo.voiceRepo.getSession('vs-idb-v1');
    expect(loadedVs?.isDemo).toBe(false);
    expect((await repo.voiceRepo.listSessions({summary:true}))[0]?.id).toBe(loadedVs?.id);

    await repo.close();
  });

  it('v4 备份全链路往返：11 表含图书结构/localOnly=true 知识卡与 idb-clip:// 语音会话，经 settings 同源校验导入全新空库并重新打开逐表 100% 一致', async () => {
    // 1. 校验备份版本集合单一事实源（schemas <-> backupSerializer 完全一致）
    expect(SUPPORTED_BACKUP_SCHEMA_VERSIONS).toEqual([1, 2, 3, 4]);
    expect(LATEST_BACKUP_SCHEMA_VERSION).toBe(4);
    expect(BACKUP_SCHEMA_VERSION).toBe(LATEST_BACKUP_SCHEMA_VERSION);
    expect(SERIALIZER_SUPPORTED_BACKUP_SCHEMA_VERSIONS).toBe(
      SUPPORTED_BACKUP_SCHEMA_VERSIONS
    );

    const ALL_ELEVEN_TABLE_NAMES: readonly (keyof BackupTables)[] = [
      'daily_checkins',
      'thought_records',
      'reward_events',
      'xp_ledger',
      'curriculum_progress',
      'care_profiles',
      'care_notes',
      'coach_sessions',
      'coach_messages',
      'knowledge_items',
      'voice_sessions',
    ];

    async function seedFullV3Dataset(repo: AppRepository): Promise<void> {
      await seedAllElevenTables(repo);

      // 写入含 localOnly: true 的私密知识卡（含全部 v2/v3 字段）
      await repo.knowledgeRepo.upsertItem(
        makeKnowledgeItem({
          id: 'kb-v3-local-only',
          title: '仅限本机私密复盘卡',
          dimension: 'cognition',
          source: 'user',
          sourceLabel: '我的私密日记 · v3',
          summary: '仅在本机保存，绝不发往在线模型。',
          userNote: '这是私密个人复盘批注。',
          rawSourceText: '完整本机私密原始文本，用于验证 v3 往返无损保留。',
          sourceGroupId: 'grp-private-v3',
          sectionTitle: '第一章 · 边界保护',
          sectionIndex: 1,
          contentHash: 'sha256:v3-local-only-hash',
          lastReviewedDate: '2026-12-15',
          localOnly: true,
          createdAt: NOW,
          updatedAt: LATER,
        })
      );

      // 写入带 idb-clip:// 本机长录音引用的语音会话
      await repo.voiceRepo.upsertSession(
        makeVoiceSession({
          id: 'vs-v3-idb-clip',
          voiceMode: 'free_talk',
          transport: 'turn_audio',
          endpointId: 'ep_gemini_v1',
          loadedKnowledgeIds: ['kb-1'],
          citedKnowledgeIds: ['kb-1'],
          durationSec: 215,
          transcript: [
            {
              role: 'user',
              text: '这是超过 512KB 的本机长录音转写正文，用于验证 JSON 备份保留转写与引用。',
              timestamp: NOW,
              audioUri: 'idb-clip://clip-long-v3-roundtrip-001',
              audioDurationSec: 68,
              audioMimeType: 'audio/webm',
            },
            {
              role: 'assistant',
              text: '你的节奏非常稳健，停顿位置恰到好处。',
              timestamp: LATER,
              coachingTip: '结尾可以再放慢半拍，给对方回应空间。',
            },
          ],
          status: 'reviewed',
          isDemo: false,
          createdAt: NOW,
          updatedAt: LATER,
        })
      );
    }

    function validateWithSettingsEquivalent(rawJson: string): BackupSnapshot {
      const parsed: unknown = JSON.parse(rawJson);
      expect(parsed).toBeTypeOf('object');
      expect(parsed).not.toBeNull();
      const obj = parsed as Record<string, unknown>;
      expect(obj.exportVersion).toBe(1);
      expect(
        (SUPPORTED_BACKUP_SCHEMA_VERSIONS as readonly number[]).includes(
          obj.schemaVersion as number
        )
      ).toBe(true);

      const schemaResult = BackupSnapshotSchema.safeParse(parsed);
      expect(schemaResult.success).toBe(true);
      if (!schemaResult.success) {
        throw new Error(JSON.stringify(schemaResult.error.issues));
      }
      return schemaResult.data;
    }

    async function assertRoundtripAndReopen(
      createSource: () => Promise<AppRepository>,
      createTargetAndReopen: () => Promise<{
        target: AppRepository;
        reopen: () => Promise<AppRepository>;
        cleanup: () => void;
      }>
    ): Promise<void> {
      const sourceRepo = await createSource();
      const targetHandle = await createTargetAndReopen();
      let reopenedRepo: AppRepository | null = null;
      try {
        await seedFullV3Dataset(sourceRepo);

        // 导出 v3 JSON
        const sourceSnapshot = await sourceRepo.exportSnapshot();
        expect(sourceSnapshot.exportVersion).toBe(1);
        expect(sourceSnapshot.schemaVersion).toBe(LATEST_BACKUP_SCHEMA_VERSION);

        const v3Json = serializeBackupSnapshot(sourceSnapshot);
        // 经 app/settings.tsx 同源的 SUPPORTED_BACKUP_SCHEMA_VERSIONS 与 BackupSnapshotSchema 校验
        const validatedBySettingsSchema =
          validateWithSettingsEquivalent(v3Json);
        expect(validatedBySettingsSchema.schemaVersion).toBe(4);

        // 同时经 backupSerializer 两步校验器通过
        const serializerCheck = parseBackupSnapshotJson(v3Json);
        expect(serializerCheck.ok).toBe(true);
        if (!serializerCheck.ok) {
          throw new Error(serializerCheck.message);
        }

        // 导入另一全新空库并关闭后重新打开
        await targetHandle.target.importSnapshot(validatedBySettingsSchema);
        await targetHandle.target.close?.();

        reopenedRepo = await targetHandle.reopen();
        const reopenedSnapshot = await reopenedRepo.exportSnapshot();
        expect(reopenedSnapshot.schemaVersion).toBe(
          LATEST_BACKUP_SCHEMA_VERSION
        );

        // 逐表核对全部 11 张业务表数据 100% 一致且均非空
        for (const tableName of ALL_ELEVEN_TABLE_NAMES) {
          expect(reopenedSnapshot.tables[tableName].length).toBeGreaterThan(0);
          expect(reopenedSnapshot.tables[tableName]).toEqual(
            sourceSnapshot.tables[tableName]
          );
        }

        // 专项断言 localOnly: true 知识卡与 idb-clip:// 语音会话在重开后无损保留
        const reopenedPrivateKb =
          await reopenedRepo.knowledgeRepo.getItem('kb-v3-local-only');
        expect(reopenedPrivateKb?.localOnly).toBe(true);
        expect(reopenedPrivateKb?.rawSourceText).toBe(
          '完整本机私密原始文本，用于验证 v3 往返无损保留。'
        );

        const reopenedVoice =
          await reopenedRepo.voiceRepo.getSession('vs-v3-idb-clip');
        expect(reopenedVoice?.transcript[0]?.audioUri).toBe(
          'idb-clip://clip-long-v3-roundtrip-001'
        );
        expect(reopenedVoice?.transcript[0]?.audioDurationSec).toBe(68);
        expect(reopenedVoice?.transcript[0]?.audioMimeType).toBe('audio/webm');
        expect(reopenedVoice?.transcript[1]?.coachingTip).toBe(
          '结尾可以再放慢半拍，给对方回应空间。'
        );
      } finally {
        await sourceRepo.close?.();
        await reopenedRepo?.close?.();
        targetHandle.cleanup();
      }
    }

    // 引擎 A：真实文件型 SQLite（关闭句柄后从磁盘重新打开验证持久层落盘）
    await assertRoundtripAndReopen(
      async () => {
        const repo = new SqliteRepository(
          createNodeSqliteDriver(new DatabaseSync(':memory:'))
        );
        await repo.initialize();
        return repo;
      },
      async () => {
        const tempDir = mkdtempSync(join(tmpdir(), 'lumitalk-v3-roundtrip-'));
        const dbFilePath = join(tempDir, 'reopen-target.sqlite');
        const target = new SqliteRepository(
          createNodeSqliteDriver(new DatabaseSync(dbFilePath))
        );
        await target.initialize();
        return {
          target,
          async reopen() {
            const next = new SqliteRepository(
              createNodeSqliteDriver(new DatabaseSync(dbFilePath))
            );
            await next.initialize();
            return next;
          },
          cleanup() {
            for (const suffix of ['', '-wal', '-shm']) {
              const candidate = `${dbFilePath}${suffix}`;
              if (existsSync(candidate)) {
                unlinkSync(candidate);
              }
            }
            if (existsSync(tempDir)) {
              rmdirSync(tempDir);
            }
          },
        };
      }
    );

    // 引擎 B：IndexedDB（同 IDBFactory 关闭后重新打开同名库验证持久层落盘）
    await assertRoundtripAndReopen(
      async () => {
        const repo = new IndexedDbRepository({
          dbName: 'lumitalk_v3_roundtrip_source',
          indexedDB: new IDBFactory(),
        });
        await repo.initialize();
        return repo;
      },
      async () => {
        const sharedFactory = new IDBFactory();
        const dbName = 'lumitalk_v3_roundtrip_target_reopen';
        const target = new IndexedDbRepository({
          dbName,
          indexedDB: sharedFactory,
        });
        await target.initialize();
        return {
          target,
          async reopen() {
            const next = new IndexedDbRepository({
              dbName,
              indexedDB: sharedFactory,
            });
            await next.initialize();
            return next;
          },
          cleanup() {
            // fake-indexeddb 内存实例随作用域回收
          },
        };
      }
    );

    // 额外确认：SUPPORTED_BACKUP_SCHEMA_VERSIONS 同步兼容 v1 / v2 / v3 / v4 并拒绝 v5
    expect(
      (SUPPORTED_BACKUP_SCHEMA_VERSIONS as readonly number[]).includes(1)
    ).toBe(true);
    expect(
      (SUPPORTED_BACKUP_SCHEMA_VERSIONS as readonly number[]).includes(2)
    ).toBe(true);
    expect(
      (SUPPORTED_BACKUP_SCHEMA_VERSIONS as readonly number[]).includes(3)
    ).toBe(true);
    expect(
      (SUPPORTED_BACKUP_SCHEMA_VERSIONS as readonly number[]).includes(4)
    ).toBe(true);
    expect(
      (SUPPORTED_BACKUP_SCHEMA_VERSIONS as readonly number[]).includes(5)
    ).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// 3. SecretStore 与 LocalEndpointConfigStore 安全与版本轮换测试
// ---------------------------------------------------------------------------

describe('SecretStore 与 LocalEndpointConfigStore 安全隔离测试', () => {
  it('NativeSecureSecretStore 按端点 ID 隔离存储、编码安全键名并脱敏异常', async () => {
    const backing = new Map<string, string>();
    const receivedAccessibility: Array<number | undefined> = [];

    const mockDriver: ExpoSecureStoreLike = {
      WHEN_UNLOCKED_THIS_DEVICE_ONLY: 5,
      async getItemAsync(key) {
        return backing.get(key) ?? null;
      },
      async setItemAsync(key, value, options) {
        expect(key).toMatch(/^[A-Za-z0-9._-]+$/);
        receivedAccessibility.push(options?.keychainAccessible);
        backing.set(key, value);
      },
      async deleteItemAsync(key) {
        backing.delete(key);
      },
    };

    const store = new NativeSecureSecretStore({ driver: mockDriver });
    const ep1 = 'ep/gemini:live#1';
    const ep2 = 'ep-openai-v2';

    expect(buildSecureStoreKey(ep1)).toMatch(/^[A-Za-z0-9._-]+$/);

    await store.setApiKey(ep1, 'sk-secret-one');
    await store.setApiKey(ep2, 'sk-secret-two');

    expect(receivedAccessibility).toEqual([5, 5]);
    expect(await store.getApiKey(ep1)).toBe('sk-secret-one');
    expect(await store.getApiKey(ep2)).toBe('sk-secret-two');
    expect(await store.hasApiKey(ep1)).toBe(true);

    await store.deleteApiKey(ep1);
    expect(await store.hasApiKey(ep1)).toBe(false);
    expect(await store.getApiKey(ep2)).toBe('sk-secret-two');

    await store.clearAll();
    expect(await store.hasApiKey(ep2)).toBe(false);

    // 校验空密钥拒绝与错误脱敏
    await expect(store.setApiKey(ep1, '   ')).rejects.toThrow(/不能为空/);

    const failingStore = new NativeSecureSecretStore({
      driver: {
        async getItemAsync() {
          throw new Error('Keychain locked');
        },
        async setItemAsync() {
          throw new Error('Keychain write denied');
        },
        async deleteItemAsync() {
          throw new Error('Keychain delete denied');
        },
      },
    });
    await expect(
      failingStore.setApiKey('ep-fail', 'sk-super-secret-value')
    ).rejects.toSatisfy((err: unknown) => {
      const msg = err instanceof Error ? err.message : String(err);
      return msg.includes('保存 API Key') && !msg.includes('sk-super-secret-value');
    });
  });

  it('MemorySecretStore 仅存进程内存，不触碰外部持久化', async () => {
    const store = new MemorySecretStore();
    expect(await store.hasApiKey('ep-web')).toBe(false);

    await store.setApiKey('ep-web', 'sk-web-ephemeral');
    expect(await store.getApiKey('ep-web')).toBe('sk-web-ephemeral');
    expect(await store.hasApiKey('ep-web')).toBe(true);

    await store.clearAll();
    expect(await store.getApiKey('ep-web')).toBeNull();
  });

  it('LocalEndpointConfigStore 拒绝含 apiKey 配置，并在更换 baseUrl/model/auth 时生成新 endpoint_id', async () => {
    const kv = createMemoryKeyValueStorage();
    let seq = 0;
    const store = new LocalEndpointConfigStore({
      storage: kv,
      idGenerator: (provider) => {
        seq += 1;
        return `ep_${provider}_gen_${seq}`;
      },
    });

    const baseEndpoint: EndpointConfig = {
      id: 'ep_gemini_initial',
      providerId: 'gemini-live',
      name: 'Google Gemini Live',
      baseUrl: 'https://generativelanguage.googleapis.com',
      wsBaseUrl: 'wss://generativelanguage.googleapis.com',
      model: 'gemini-live-2.5-flash',
      requiresApiKey: true,
      isActive: true,
      updatedAt: NOW,
    };

    // 拒绝任何试图夹带 apiKey 的端点配置
    await expect(
      store.saveEndpoint({
        ...baseEndpoint,
        apiKey: 'sk-forbidden',
      } as unknown as EndpointConfig)
    ).rejects.toThrow(/校验未通过/);

    // 首次保存
    const first = await store.saveEndpointWithVersioning(baseEndpoint);
    expect(first.rotated).toBe(false);
    expect(first.config.id).toBe('ep_gemini_initial');
    expect((await store.getActiveEndpoint())?.id).toBe('ep_gemini_initial');

    // 仅修改显示名称 -> 原地更新，不轮换 ID
    const renamed = await store.saveEndpointWithVersioning({
      ...baseEndpoint,
      name: 'Gemini Live（主力）',
      updatedAt: LATER,
    });
    expect(renamed.rotated).toBe(false);
    expect(renamed.config.id).toBe('ep_gemini_initial');

    // 更换 model -> 生成新的 endpoint_id，旧版本保留但置为非激活
    const modelChanged = await store.saveEndpointWithVersioning({
      ...renamed.config,
      model: 'gemini-live-2.5-pro',
      updatedAt: '2026-12-16T01:00:00.000Z',
    });
    expect(modelChanged.rotated).toBe(true);
    expect(modelChanged.previousEndpointId).toBe('ep_gemini_initial');
    expect(modelChanged.config.id).toBe('ep_gemini-live_gen_1');
    expect((await store.getActiveEndpoint())?.id).toBe('ep_gemini-live_gen_1');
    expect((await store.getEndpoint('ep_gemini_initial'))?.isActive).toBe(false);

    // 更换 baseUrl -> 再次生成新的 endpoint_id
    const baseUrlChanged = await store.saveEndpointWithVersioning({
      ...modelChanged.config,
      baseUrl: 'https://proxy.example.com/v1',
      updatedAt: '2026-12-16T02:00:00.000Z',
    });
    expect(baseUrlChanged.rotated).toBe(true);
    expect(baseUrlChanged.config.id).toBe('ep_gemini-live_gen_2');

    // 更换 requiresApiKey（鉴权方式变化）-> 再次生成新的 endpoint_id
    const authChanged = await store.saveEndpointWithVersioning({
      ...baseUrlChanged.config,
      requiresApiKey: false,
      updatedAt: '2026-12-16T03:00:00.000Z',
    });
    expect(authChanged.rotated).toBe(true);
    expect(authChanged.config.id).toBe('ep_gemini-live_gen_3');

    // 语音通道偏好读写与校验
    expect(await store.getVoicePreferences()).toEqual({ channel: 'auto' });
    await store.saveVoicePreferences({ channel: 'gemini_live' });
    expect(await store.getVoicePreferences()).toEqual({ channel: 'gemini_live' });
    await expect(
      store.saveVoicePreferences({ channel: 'invalid' as never })
    ).rejects.toThrow(/无效的语音通道偏好/);
  });

  it('LocalEndpointConfigStore 严格隔离文字端点与独立语音端点，并持久化每日推荐去重历史', async () => {
    const kv = createMemoryKeyValueStorage();
    const store = new LocalEndpointConfigStore({ storage: kv });

    const deepseekTextEndpoint: EndpointConfig = {
      id: 'ep_deepseek_text',
      providerId: 'deepseek',
      name: 'DeepSeek 文字教练',
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-chat',
      requiresApiKey: true,
      isActive: true,
      capabilities: ['text'],
      updatedAt: NOW,
    };

    const geminiVoiceEndpoint: EndpointConfig = {
      id: 'ep_gemini_voice',
      providerId: 'gemini-live',
      name: 'Gemini Live 独立语音',
      baseUrl: 'https://generativelanguage.googleapis.com',
      wsBaseUrl:
        'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent',
      model: 'gemini-live-2.5-flash',
      requiresApiKey: true,
      isActive: false,
      capabilities: ['text', 'gemini_live', 'turn_audio'],
      updatedAt: LATER,
    };

    await store.saveEndpoint(deepseekTextEndpoint);
    await store.saveEndpoint(geminiVoiceEndpoint);

    // 仅激活文字端点时，独立语音端点必须为 null，严禁默认复用非 Gemini 文字端点
    expect((await store.getActiveEndpoint())?.id).toBe('ep_deepseek_text');
    expect((await store.getActiveEndpoint())?.capabilities).toEqual(['text']);
    expect(await store.getActiveVoiceEndpoint()).toBeNull();

    // 绑定不存在的语音端点必须报错
    await expect(store.setActiveVoiceEndpoint('ep_missing')).rejects.toThrow(
      /找不到指定的语音端点/
    );

    // 独立绑定 Gemini 语音端点，且不影响文字激活端点
    await store.setActiveVoiceEndpoint('ep_gemini_voice');
    expect((await store.getActiveEndpoint())?.id).toBe('ep_deepseek_text');
    const activeVoice = await store.getActiveVoiceEndpoint();
    expect(activeVoice?.id).toBe('ep_gemini_voice');
    expect(activeVoice?.capabilities).toEqual([
      'text',
      'gemini_live',
      'turn_audio',
    ]);

    // 单独修改语音通道偏好时保留已绑定的 voiceEndpointId；且允许显式配置 allowUserNoteInVoiceTools
    await store.saveVoicePreferences({ channel: 'turn_audio' });
    expect(await store.getVoicePreferences()).toEqual({
      channel: 'turn_audio',
      voiceEndpointId: 'ep_gemini_voice',
    });

    await store.saveVoicePreferences({
      channel: 'gemini_live',
      allowUserNoteInVoiceTools: true,
    });
    expect(await store.getVoicePreferences()).toEqual({
      channel: 'gemini_live',
      voiceEndpointId: 'ep_gemini_voice',
      allowUserNoteInVoiceTools: true,
    });

    // 语音偏好严禁混入 apiKey
    await expect(
      store.saveVoicePreferences({
        channel: 'gemini_live',
        apiKey: 'sk-leak',
      } as unknown as { channel: 'gemini_live' })
    ).rejects.toThrow(/严禁含敏感密钥/);

    // 显式解绑语音端点
    await store.setActiveVoiceEndpoint(null);
    expect(await store.getActiveVoiceEndpoint()).toBeNull();

    // 重新绑定后删除端点，应自动解绑避免悬空引用
    await store.setActiveVoiceEndpoint('ep_gemini_voice');
    await store.deleteEndpoint('ep_gemini_voice');
    expect(await store.getActiveVoiceEndpoint()).toBeNull();

    // 每日推荐去重历史读写与日期格式校验
    expect(await store.getRecentRecommendedHistory()).toEqual({});
    await store.saveRecentRecommendedHistory({
      '2026-12-13': ['kb-1', 'kb-2'],
      '2026-12-14': ['kb-3'],
      '2026-12-15': ['kb-4'],
    });
    expect(await store.getRecentRecommendedHistory()).toEqual({
      '2026-12-13': ['kb-1', 'kb-2'],
      '2026-12-14': ['kb-3'],
      '2026-12-15': ['kb-4'],
    });
    await expect(
      store.saveRecentRecommendedHistory({
        'not-a-date': ['kb-1'],
      })
    ).rejects.toThrow(/校验未通过/);
  });
});

// ---------------------------------------------------------------------------
// v2.8 回归：备份恢复严格校验 xp_ledger 流水金额防篡改
// ---------------------------------------------------------------------------

describe('v2.8 backup xp_ledger anti-tampering validation', () => {
  it('rejects backup snapshots when xp_ledger.delta is tampered to +99 or exceeds per-event sourceType cap, while accepting legitimate XP backups', async () => {
    const db = new DatabaseSync(':memory:');
    const repo = new SqliteRepository(createNodeSqliteDriver(db));
    await repo.initialize();

    try {
      await seedAllElevenTables(repo);
      const legitimateSnapshot = await repo.exportSnapshot();

      // 1. 合法备份应顺利通过校验
      const validResult = validateBackupSnapshot(legitimateSnapshot);
      expect(validResult.ok).toBe(true);

      // 2. 将普通打卡事件的 xp_ledger.delta 从 5 篡改为 99 -> 必须拒绝导入并返回清晰中文错误
      const tamperedCheckin = structuredClone(legitimateSnapshot);
      const checkinEvent = tamperedCheckin.tables.reward_events.find(
        (e) => e.sourceType === 'checkin'
      );
      expect(checkinEvent).toBeDefined();
      const checkinXp = tamperedCheckin.tables.xp_ledger.find(
        (x) => x.eventKey === checkinEvent!.eventKey
      );
      expect(checkinXp).toBeDefined();
      checkinXp!.delta = 99;

      const tamperedCheckinRes = validateBackupSnapshot(tamperedCheckin);
      expect(tamperedCheckinRes.ok).toBe(false);
      if (!tamperedCheckinRes.ok) {
        expect(tamperedCheckinRes.message).toContain('checkin');
        expect(tamperedCheckinRes.message).toContain('99');
        expect(tamperedCheckinRes.message).toMatch(/上限|篡改/);
      }
      expect(() => assertValidBackupSnapshot(tamperedCheckin)).toThrow(
        BackupValidationError
      );

      // 3. 将认知排雷事件（thought）的 xp_ledger.delta 篡改为 99 -> 同样拒绝
      const tamperedThought = structuredClone(legitimateSnapshot);
      const thoughtEvent = tamperedThought.tables.reward_events.find(
        (e) => e.sourceType === 'thought'
      );
      expect(thoughtEvent).toBeDefined();
      const thoughtXp = tamperedThought.tables.xp_ledger.find(
        (x) => x.eventKey === thoughtEvent!.eventKey
      );
      expect(thoughtXp).toBeDefined();
      thoughtXp!.delta = 99;

      const tamperedThoughtRes = validateBackupSnapshot(tamperedThought);
      expect(tamperedThoughtRes.ok).toBe(false);
      if (!tamperedThoughtRes.ok) {
        expect(tamperedThoughtRes.message).toContain('thought');
        expect(tamperedThoughtRes.message).toContain('99');
      }

      // 4. 拆分维度绕过单条上限（单次 checkin 拆成 2 条 10+10=20 > 15）-> 累计上限同样拦截
      const splitBypass = structuredClone(legitimateSnapshot);
      const splitTarget = splitBypass.tables.xp_ledger.find(
        (x) => x.eventKey === checkinEvent!.eventKey
      )!;
      splitTarget.delta = 10;
      splitBypass.tables.xp_ledger.push({
        id: 'xp-tampered-split-extra',
        eventKey: checkinEvent!.eventKey,
        dimension: splitTarget.dimension === 'sunshine' ? 'empathy' : 'sunshine',
        delta: 10,
      });

      const splitRes = validateBackupSnapshot(splitBypass);
      expect(splitRes.ok).toBe(false);
      if (!splitRes.ok) {
        expect(splitRes.message).toContain('累计 XP');
        expect(splitRes.message).toContain('5');
      }

      // 5. 通过仓储导入接口验证篡改备份被拒绝且不会破坏原库数据
      await expect(repo.importSnapshot(tamperedCheckin)).rejects.toThrow(
        BackupValidationError
      );

      const afterRejectXp = await repo.growthRepo.getXpTotalsByDimension();
      const originalTotals = await repo.exportSnapshot();
      expect(originalTotals.tables.xp_ledger).toEqual(
        legitimateSnapshot.tables.xp_ledger
      );
      expect(afterRejectXp.sunshine).toBeGreaterThan(0);
    } finally {
      await repo.close();
    }
  });
});

// ---------------------------------------------------------------------------
// v2.9 回归：reward_events <-> xp_ledger 双向 1:1 严格对账与预览/提交同源校验
// ---------------------------------------------------------------------------

describe('v2.9 backup bidirectional reward_events <-> xp_ledger consistency validation', () => {
  it('rejects deleted xp_ledger with dangling reward_event, 5->15 delta tamper, and illegal dimension swap while passing legitimate full roundtrip', async () => {
    const db = new DatabaseSync(':memory:');
    const repo = new SqliteRepository(createNodeSqliteDriver(db));
    await repo.initialize();

    try {
      await seedAllElevenTables(repo);
      // 额外补充一个 action 槽位微行动打卡事件（act-1 在 MICRO_ACTIONS_POOL 中属于 sunshine 维度，delta: 5）验证微行动维度防篡改
      await repo.runInTransaction(async (tx) => {
        const actionEventKey = JSON.stringify(['checkin', '2026-12-15', 'action']);
        await tx.growthRepo.tryInsertRewardEvent({
          eventKey: actionEventKey,
          sourceType: 'checkin',
          sourceId: '2026-12-15',
          createdAt: LATER,
        });
        await tx.growthRepo.insertXpLedgerEntries([
          {
            id: 'xp-action-sunshine',
            eventKey: actionEventKey,
            dimension: 'sunshine',
            delta: 5,
          },
        ]);
      });

      const legitimateSnapshot = await repo.exportSnapshot();
      const legitimateJson = serializeBackupSnapshot(legitimateSnapshot);

      // 0. 正常全量备份经 parseAndValidateBackup / validateBackupPayload / parseBackupSnapshotJson 全部一致通过
      expect(validateBackupSnapshot(legitimateSnapshot).ok).toBe(true);
      expect(parseAndValidateBackup(legitimateJson).ok).toBe(true);
      expect(validateBackupPayload(legitimateJson).ok).toBe(true);
      expect(parseBackupSnapshotJson(legitimateJson).ok).toBe(true);

      // 1. 删除一笔 xp_ledger 流水但保留对应 reward_events -> 预览与导入提交必须双向拦截！
      const missingLedger = structuredClone(legitimateSnapshot);
      const energyEventKey = JSON.stringify(['checkin', '2026-12-15', 'energy']);
      missingLedger.tables.xp_ledger = missingLedger.tables.xp_ledger.filter(
        (entry) => entry.eventKey !== energyEventKey
      );
      const missingLedgerJson = JSON.stringify(missingLedger);

      const missingRes = validateBackupSnapshot(missingLedger);
      const missingPreviewRes = parseAndValidateBackup(missingLedgerJson);
      const missingPayloadRes = validateBackupPayload(missingLedgerJson);
      expect(missingRes.ok).toBe(false);
      expect(missingPreviewRes.ok).toBe(false);
      expect(missingPayloadRes.ok).toBe(false);
      if (!missingRes.ok && !missingPreviewRes.ok) {
        expect(missingRes.message).toContain('缺少对应的经验流水');
        expect(missingPreviewRes.issues).toEqual(missingRes.issues);
      }
      await expect(repo.importSnapshot(missingLedger)).rejects.toThrow(
        BackupValidationError
      );

      // 2. 将每日任务单笔 5 XP 篡改为 15 XP -> 必须拒绝！
      const fiveToFifteen = structuredClone(legitimateSnapshot);
      const energyLedger = fiveToFifteen.tables.xp_ledger.find(
        (entry) => entry.eventKey === energyEventKey
      )!;
      energyLedger.delta = 15;
      const fiveToFifteenJson = JSON.stringify(fiveToFifteen);

      const deltaRes = validateBackupSnapshot(fiveToFifteen);
      const deltaPreviewRes = validateBackupPayload(fiveToFifteenJson);
      expect(deltaRes.ok).toBe(false);
      expect(deltaPreviewRes.ok).toBe(false);
      if (!deltaRes.ok) {
        expect(deltaRes.message).toContain('checkin');
        expect(deltaRes.message).toContain('15');
      }
      await expect(repo.importSnapshot(fiveToFifteen)).rejects.toThrow(
        BackupValidationError
      );

      // 3. 将 energy 打卡维度 sunshine 替换为非法维度 cognition -> 必须拒绝！
      const badEnergyDim = structuredClone(legitimateSnapshot);
      const badEnergyLedger = badEnergyDim.tables.xp_ledger.find(
        (entry) => entry.eventKey === energyEventKey
      )!;
      badEnergyLedger.dimension = 'cognition';
      const badEnergyDimRes = validateBackupPayload(JSON.stringify(badEnergyDim));
      expect(badEnergyDimRes.ok).toBe(false);
      if (!badEnergyDimRes.ok) {
        expect(badEnergyDimRes.message).toContain('sunshine');
        expect(badEnergyDimRes.message).toContain('cognition');
      }

      // 4. 将微行动 action 维度 sunshine 替换为与当日微行动不匹配的 care -> 必须拒绝！
      const badActionDim = structuredClone(legitimateSnapshot);
      const actionEventKey = JSON.stringify(['checkin', '2026-12-15', 'action']);
      const badActionLedger = badActionDim.tables.xp_ledger.find(
        (entry) => entry.eventKey === actionEventKey
      )!;
      badActionLedger.dimension = 'care';
      const badActionDimRes = validateBackupPayload(JSON.stringify(badActionDim));
      expect(badActionDimRes.ok).toBe(false);
      if (!badActionDimRes.ok) {
        expect(badActionDimRes.message).toContain('sunshine');
        expect(badActionDimRes.message).toContain('care');
      }

      // 5. 将 thought 维度 cognition 替换为非法维度 empathy -> 必须拒绝！
      const badThoughtDim = structuredClone(legitimateSnapshot);
      const thoughtEventKey = JSON.stringify(['thought', 'th-1']);
      const badThoughtLedger = badThoughtDim.tables.xp_ledger.find(
        (entry) => entry.eventKey === thoughtEventKey
      )!;
      badThoughtLedger.dimension = 'empathy';
      expect(validateBackupSnapshot(badThoughtDim).ok).toBe(false);

      // 6. 将 roleplay 流水维度替换为 care -> 必须拒绝！
      const badRoleplayDim = structuredClone(legitimateSnapshot);
      const roleplayEventKey = JSON.stringify(['roleplay', 'cs-1']);
      const badRoleplayLedger = badRoleplayDim.tables.xp_ledger.find(
        (entry) => entry.eventKey === roleplayEventKey
      )!;
      badRoleplayLedger.dimension = 'care';
      expect(validateBackupSnapshot(badRoleplayDim).ok).toBe(false);

      // 7. 篡改 roleplay 流水金额与复盘评分不符（empathy 8 -> 10）-> 必须拒绝！
      const badRoleplayScore = structuredClone(legitimateSnapshot);
      const badRoleplayScoreLedger = badRoleplayScore.tables.xp_ledger.find(
        (entry) =>
          entry.eventKey === roleplayEventKey && entry.dimension === 'empathy'
      )!;
      badRoleplayScoreLedger.delta = 10;
      expect(validateBackupSnapshot(badRoleplayScore).ok).toBe(false);

      // 8. 正常全量备份导入到全新空库 100% 往返一致
      const freshRepo = new SqliteRepository(
        createNodeSqliteDriver(new DatabaseSync(':memory:'))
      );
      await freshRepo.initialize();
      try {
        const parsed = parseAndValidateBackup(legitimateJson);
        expect(parsed.ok).toBe(true);
        if (!parsed.ok) throw new Error(parsed.message);
        await freshRepo.importSnapshot(parsed.snapshot);
        const reopened = await freshRepo.exportSnapshot();
        expect(reopened.tables).toEqual(legitimateSnapshot.tables);
      } finally {
        await freshRepo.close();
      }
    } finally {
      await repo.close();
    }
  });
});

// ---------------------------------------------------------------------------
// v3.0 回归：成长图书馆领域引擎（书架归组、长章节同章合并、继续学习与统计）
// ---------------------------------------------------------------------------

describe('v3.0 libraryEngine bookshelf, chapter merging, continue learning & stats', () => {
  it('merges split cards of a long chapter into one real chapter, preserves loose user notes, and resolves continue learning accurately', () => {
    expect(LIBRARY_TOPICS).toHaveLength(6);
    expect(LIBRARY_TOPICS.map((t) => `${t.key}:${t.label}`)).toEqual([
      'empathy:高情商沟通',
      'expression:口才表达',
      'cognition:心理学',
      'sunshine:阳光与自信',
      'charm:社交魅力',
      'care:亲密关系',
    ]);

    const builtinCatalog: BookCatalogMeta[] = [
      {
        id: 'book-nvc',
        title: '非暴力沟通',
        author: '晴语原创精读 · 致敬马歇尔·卢森堡',
        subtitle: '用观察与需要替代指责，温和说出真实边界',
        dimension: 'empathy',
        categoryLabel: '高情商沟通',
        coverColor: '#C85A28',
        coverAccent: '#FCE8D5',
        recommendedOrder: 1,
        chapters: [
          {
            id: 'book-nvc-ch-1',
            index: 1,
            title: '第一章 · 区分观察与评论',
            summary: '先陈述镜头能拍到的客观事实，降低对方防御。',
            practiceScenario: '朋友连续两次临时爽约，你准备温和表达真实感受。',
          },
          {
            id: 'book-nvc-ch-2',
            index: 2,
            title: '第二章 · 表达真实感受与需要',
            summary: '拆穿“我觉得你不在乎我”式伪感受。',
            practiceScenario: '伴侣回家一直看手机，你想温柔表达需要陪伴。',
          },
        ],
      },
    ];

    const items: KnowledgeItem[] = [
      // 1. 内置精选图书《非暴力沟通》：第 1 章已学 1/1，第 2 章未学 0/1 -> 进度 50%
      makeKnowledgeItem({
        id: 'kb-1',
        bookId: 'book-nvc',
        bookTitle: '非暴力沟通',
        chapterId: 'book-nvc-ch-1',
        chapterIndex: 1,
        chapterTitle: '第一章 · 区分观察与评论',
        sectionIndex: 1,
        mastery: 'mastered',
        nextReviewAt: '2026-12-20',
        bookmarked: true,
        updatedAt: NOW,
      }),
      makeKnowledgeItem({
        id: 'book-nvc-2',
        title: '拆穿伪感受',
        bookId: 'book-nvc',
        bookTitle: '非暴力沟通',
        chapterId: 'book-nvc-ch-2',
        chapterIndex: 2,
        chapterTitle: '第二章 · 表达真实感受与需要',
        sectionIndex: 2,
        mastery: 'new',
        nextReviewAt: null,
        bookmarked: false,
        updatedAt: NOW,
      }),
      // 2. 用户导入的 2 章长文档：第 1 章拆成 2 张卡 + 第 2 章 1 张卡 = 3 卡，必须归并为真实 2 章！
      makeKnowledgeItem({
        id: 'kb-user-doc-1',
        title: '倾听三原则（上）',
        dimension: 'expression',
        source: 'user',
        sourceLabel: '导入文档 · 职场深度沟通手册',
        bookId: 'book-user-work',
        bookTitle: '职场深度沟通手册',
        bookAuthor: '自建书单',
        chapterId: 'book-user-work-ch-1',
        chapterIndex: 1,
        chapterTitle: '第一章 · 深度倾听',
        sectionTitle: '第一章 · 深度倾听（1/2）',
        sectionIndex: 1,
        mastery: 'learning',
        nextReviewAt: '2026-12-14', // 到期复习
        localOnly: true,
        bookmarked: false,
        updatedAt: LATER,
      }),
      makeKnowledgeItem({
        id: 'kb-user-doc-2',
        title: '倾听三原则（下）',
        dimension: 'expression',
        source: 'user',
        sourceLabel: '导入文档 · 职场深度沟通手册',
        bookId: 'book-user-work',
        bookTitle: '职场深度沟通手册',
        bookAuthor: '自建书单',
        chapterId: 'book-user-work-ch-1',
        chapterIndex: 1,
        chapterTitle: '第一章 · 深度倾听',
        sectionTitle: '第一章 · 深度倾听（2/2）',
        sectionIndex: 2,
        mastery: 'new',
        nextReviewAt: null,
        localOnly: true,
        bookmarked: false,
        updatedAt: LATER,
      }),
      makeKnowledgeItem({
        id: 'kb-user-doc-3',
        title: '结构化汇报开场',
        dimension: 'expression',
        source: 'user',
        sourceLabel: '导入文档 · 职场深度沟通手册',
        bookId: 'book-user-work',
        bookTitle: '职场深度沟通手册',
        bookAuthor: '自建书单',
        chapterId: 'book-user-work-ch-2',
        chapterIndex: 2,
        chapterTitle: '第二章 · 结构化汇报',
        sectionTitle: '第二章 · 结构化汇报',
        sectionIndex: 3,
        mastery: 'new',
        nextReviewAt: null,
        localOnly: true,
        bookmarked: false,
        updatedAt: LATER,
      }),
      // 3. 用户独立零散笔记（无 bookId / sourceGroupId）-> 归入「我的零散笔记」
      makeKnowledgeItem({
        id: 'kb-user-loose-1',
        title: '饭局破冰小技巧',
        dimension: 'charm',
        source: 'user',
        sourceLabel: '我的笔记',
        bookId: null,
        sourceGroupId: null,
        mastery: 'new',
        nextReviewAt: null,
        bookmarked: true,
        updatedAt: NOW,
      }),
    ];

    const shelf = buildBookShelf(items, builtinCatalog);
    expect(shelf).toHaveLength(3);
    expect(shelf.map((b) => b.id)).toEqual([
      'book-nvc',
      'book-user-work',
      LOOSE_NOTES_BOOK_ID,
    ]);

    // 校验用户导入 2 章 3 卡精确合并为 2 章
    const userBook = shelf.find((b) => b.id === 'book-user-work')!;
    expect(userBook.chapters).toHaveLength(2);
    expect(userBook.totalCards).toBe(3);
    expect(userBook.learnedCards).toBe(1);
    expect(userBook.progressPercent).toBe(33);
    expect(userBook.localOnly).toBe(true);
    expect(userBook.chapters[0]?.chapterIndex).toBe(1);
    expect(userBook.chapters[0]?.cards.map((c) => c.id)).toEqual([
      'kb-user-doc-1',
      'kb-user-doc-2',
    ]);
    expect(userBook.chapters[1]?.chapterIndex).toBe(2);
    expect(userBook.chapters[1]?.cards.map((c) => c.id)).toEqual([
      'kb-user-doc-3',
    ]);
    expect(userBook.continueCard?.id).toBe('kb-user-doc-2');

    // 校验零散笔记不丢失
    const looseBook = shelf.find((b) => b.id === LOOSE_NOTES_BOOK_ID)!;
    expect(looseBook.title).toBe('我的零散笔记');
    expect(looseBook.totalCards).toBe(1);

    // 校验继续学习：优先最近更新且进行中的图书；传入 recentCardId 时优先该书
    const continueDefault = resolveContinueLearning(shelf);
    expect(continueDefault?.book.id).toBe('book-user-work');
    expect(continueDefault?.card?.id).toBe('kb-user-doc-2');

    const continueRecent = resolveContinueLearning(shelf, 'kb-1');
    expect(continueRecent?.book.id).toBe('book-nvc');
    expect(continueRecent?.chapter?.chapterId).toBe('book-nvc-ch-2');
    expect(continueRecent?.card?.id).toBe('book-nvc-2');
    expect(continueRecent?.progressPercent).toBe(50);

    // 校验专题筛选与顶部统计
    expect(filterBookShelfByTopic(shelf, 'all')).toHaveLength(3);
    expect(filterBookShelfByTopic(shelf, 'empathy').map((b) => b.id)).toEqual([
      'book-nvc',
    ]);
    expect(filterBookShelfByTopic(shelf, 'expression').map((b) => b.id)).toEqual([
      'book-user-work',
    ]);

    const stats = computeLibraryStats(items, '2026-12-15');
    expect(stats).toEqual({
      totalCards: 6,
      dueReviewCount: 1,
      bookmarkedCount: 2,
      totalBooks: 3,
      learnedCards: 2,
    });
    expect(computeLibraryStats(items, '2026-12-15', 5).bookmarkedCount).toBe(5);
  });
});

// ---------------------------------------------------------------------------
// v4.0 回归：语音与角色扮演二次复盘评分升级（幂等不重发奖）兼容整库 11 表备份导出与导入校验
// ---------------------------------------------------------------------------

describe('v4.0 backup validation after voice/roleplay re-review score upgrade', () => {
  it('passes full 11-table backup export/validate/import roundtrip when voice (and roleplay) review upgrades from all-3 (12 XP) to all-4 without re-granting XP, while still blocking tampering', async () => {
    const db = new DatabaseSync(':memory:');
    const repo = new SqliteRepository(createNodeSqliteDriver(db));
    await repo.initialize();

    try {
      await seedAllElevenTables(repo);

      // 1. 模拟语音会话首次复盘四维均 3 分（结算 empathy +6, expression +6 = 12 XP），
      //    随后二次复盘提升至四维均 4 分（16 XP 口径）但 reward_events 幂等未重复发奖
      const voiceEventKey = JSON.stringify(['voice', 'vs-rereview-upgrade']);
      const roleplayEventKey = JSON.stringify(['roleplay', 'cs-rereview-upgrade']);

      await repo.runInTransaction(async (tx) => {
        await tx.voiceRepo.upsertSession(
          makeVoiceSession({
            id: 'vs-rereview-upgrade',
            review: {
              scores: { empathy: 4, relaxation: 4, clarity: 4, boundary: 4 },
              highlights: ['二次在线复盘：表达更松弛自然'],
              rewrites: [],
              recommendedKnowledgeId: 'kb-1',
              recommendedReason: '继续巩固非暴力沟通',
              source: 'ai',
              fallbackReason: null,
            },
          })
        );
        const voiceClaimed = await tx.growthRepo.tryInsertRewardEvent({
          eventKey: voiceEventKey,
          sourceType: 'voice_session',
          sourceId: 'vs-rereview-upgrade',
          createdAt: NOW,
        });
        expect(voiceClaimed).toBe(true);
        await tx.growthRepo.insertXpLedgerEntries([
          {
            id: 'xp-voice-upgrade-emp',
            eventKey: voiceEventKey,
            dimension: 'empathy',
            delta: 6,
          },
          {
            id: 'xp-voice-upgrade-exp',
            eventKey: voiceEventKey,
            dimension: 'expression',
            delta: 6,
          },
        ]);

        // 同样覆盖 roleplay 二次复盘 3 分 (12 XP) -> 4 分升级场景
        await tx.coachRepo.upsertSession(
          makeCoachSession({
            id: 'cs-rereview-upgrade',
            review: {
              scores: { empathy: 4, relaxation: 4, clarity: 4, boundary: 4 },
              highlights: ['二次复盘升级'],
              rewrites: [],
              recommendedKnowledgeId: 'kb-1',
              recommendedReason: '巩固表达',
            },
          })
        );
        const roleplayClaimed = await tx.growthRepo.tryInsertRewardEvent({
          eventKey: roleplayEventKey,
          sourceType: 'roleplay',
          sourceId: 'cs-rereview-upgrade',
          createdAt: NOW,
        });
        expect(roleplayClaimed).toBe(true);
        await tx.growthRepo.insertXpLedgerEntries([
          {
            id: 'xp-rp-upgrade-emp',
            eventKey: roleplayEventKey,
            dimension: 'empathy',
            delta: 6,
          },
          {
            id: 'xp-rp-upgrade-exp',
            eventKey: roleplayEventKey,
            dimension: 'expression',
            delta: 6,
          },
        ]);
      });

      // 2. 整库 11 表导出、序列化、校验与新库导入必须 100% 通过！
      const exported = await repo.exportSnapshot();
      const serialized = serializeBackupSnapshot(exported);
      const validated = parseAndValidateBackup(serialized);
      expect(validated.ok).toBe(true);
      if (!validated.ok) throw new Error(validated.message);

      const freshRepo = new SqliteRepository(
        createNodeSqliteDriver(new DatabaseSync(':memory:'))
      );
      await freshRepo.initialize();
      try {
        await freshRepo.importSnapshot(validated.snapshot);
        const reExported = await freshRepo.exportSnapshot();
        expect(reExported.tables).toEqual(exported.tables);
      } finally {
        await freshRepo.close();
      }

      // 3. 反作弊底线继续严格生效：
      // 3a. 篡改语音流水金额为 +99 -> 必须拒绝
      const tampered99 = structuredClone(exported);
      tampered99.tables.xp_ledger.find(
        (x) => x.id === 'xp-voice-upgrade-emp'
      )!.delta = 99;
      expect(validateBackupSnapshot(tampered99).ok).toBe(false);

      // 3b. 篡改语音流水超过当前最新复盘单维上限（当前 4+4=8，改到 10）-> 必须拒绝
      const tamperedOverCap = structuredClone(exported);
      tamperedOverCap.tables.xp_ledger.find(
        (x) => x.id === 'xp-voice-upgrade-emp'
      )!.delta = 10;
      expect(validateBackupSnapshot(tamperedOverCap).ok).toBe(false);

      // 3c. 篡改语音流水维度为非法维度 care -> 必须拒绝
      const tamperedDim = structuredClone(exported);
      tamperedDim.tables.xp_ledger.find(
        (x) => x.id === 'xp-voice-upgrade-emp'
      )!.dimension = 'care';
      expect(validateBackupSnapshot(tamperedDim).ok).toBe(false);

      // 3d. 同一语音复盘事件塞入两条重复维度 empathy -> 必须拒绝
      const duplicatedDim = structuredClone(exported);
      duplicatedDim.tables.xp_ledger.find(
        (x) => x.id === 'xp-voice-upgrade-exp'
      )!.dimension = 'empathy';
      expect(validateBackupSnapshot(duplicatedDim).ok).toBe(false);

      // 3e. 删流水留事件 -> 必须拒绝
      const danglingEvent = structuredClone(exported);
      danglingEvent.tables.xp_ledger = danglingEvent.tables.xp_ledger.filter(
        (x) => x.eventKey !== voiceEventKey
      );
      expect(validateBackupSnapshot(danglingEvent).ok).toBe(false);
    } finally {
      await repo.close();
    }
  });
});
