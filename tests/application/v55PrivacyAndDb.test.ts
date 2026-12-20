/**
 * 晴语（LumiTalk）v5.5.0 Wave 1A 专项测试：
 * - P0-1：私人批注授权物理隔离存储（DEFAULT_VOICE_PRIVACY_KEY）与局部 patch（防多标签页静音覆盖撤权）
 * - P0-3：双端仓储（SqliteRepository + IndexedDbRepository）书级原子事务 deleteItems
 */

import { DatabaseSync } from 'node:sqlite';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, describe, expect, it } from 'vitest';
import { createSettingsUseCases } from '../../src/application/settingsUseCases';
import type {
  CareProfile,
  CurriculumProgress,
  DailyCheckin,
  EndpointConfig,
  KnowledgeItem,
  VoicePreferences,
} from '../../src/domain/types';
import { IndexedDbRepository } from '../../src/infrastructure/database/indexedDbRepository';
import {
  createNodeSqliteDriver,
  SqliteRepository,
} from '../../src/infrastructure/database/sqliteRepository';
import {
  createMemoryKeyValueStorage,
  DEFAULT_VOICE_PRIVACY_KEY,
  LocalEndpointConfigStore,
  MemorySecretStore,
  type KeyValueStorage,
} from '../../src/infrastructure/storage/secretStore';
import type { AppRepository } from '../../src/ports/repository';
import type { EndpointConfigStore } from '../../src/ports/secretStore';

const NOW = '2026-12-19T08:30:00.000Z';
const LATER = '2026-12-19T09:00:00.000Z';
const VOICE_PREFS_KEY = 'lumitalk.v2.voice_preferences';

interface TrackedKeyValueStorage extends KeyValueStorage {
  readonly writeLog: Array<{ key: string; value: string }>;
  clearWriteLog(): void;
}

function createTrackedKeyValueStorage(): TrackedKeyValueStorage {
  const inner = createMemoryKeyValueStorage();
  const writeLog: Array<{ key: string; value: string }> = [];
  return {
    writeLog,
    clearWriteLog() {
      writeLog.length = 0;
    },
    getItem(key: string) {
      return inner.getItem(key);
    },
    setItem(key: string, value: string) {
      writeLog.push({ key, value });
      return inner.setItem(key, value);
    },
    removeItem(key: string) {
      return inner.removeItem(key);
    },
  };
}

function makeKnowledgeItem(overrides: Partial<KnowledgeItem> = {}): KnowledgeItem {
  return {
    id: 'kb-default',
    title: '测试知识卡',
    dimension: 'empathy',
    source: 'user',
    sourceLabel: '测试书源',
    summary: '简洁摘要',
    coreMechanism: '核心机制',
    commonPitfall: '常见误区',
    mantra: '一句口诀',
    exampleDialogue: '示例对话',
    userNote: '个人批注',
    mastery: 'learning',
    nextReviewAt: '2026-12-20',
    reviewCount: 1,
    bookmarked: false,
    createdAt: NOW,
    updatedAt: NOW,
    bookId: 'book-a',
    bookTitle: '沟通的艺术',
    ...overrides,
  };
}

function makeCheckin(overrides: Partial<DailyCheckin> = {}): DailyCheckin {
  return {
    date: '2026-12-19',
    mood: 4,
    tasks: {
      energy: { completed: true, dimension: 'sunshine' },
      action: { completed: false, actionId: 'act-1', dimension: 'charm' },
      gratitude: { completed: false, dimension: 'sunshine' },
      shownActionIds: ['act-1'],
    },
    goodThings: ['保持耐心倾听'],
    updatedAt: NOW,
    ...overrides,
  };
}

function makeProfile(overrides: Partial<CareProfile> = {}): CareProfile {
  return {
    id: 'prof-v55',
    nickname: '小晴',
    relationship: '好友',
    likes: '热乌龙茶',
    dislikesTaboos: '不吃辣',
    careDetails: '最近加班较多',
    recentEvents: '准备分享会',
    importantDates: [],
    archived: false,
    updatedAt: NOW,
    ...overrides,
  };
}

function makeCurriculumProgress(
  overrides: Partial<CurriculumProgress> = {}
): CurriculumProgress {
  return {
    itemId: 'sc-v55-1',
    itemType: 'scenario',
    status: 'in_progress',
    attempts: 2,
    activeAttemptId: 'att-v55',
    lastChoicePath: ['n1:o2'],
    bookmarked: true,
    updatedAt: NOW,
    ...overrides,
  };
}

async function createSqliteRepo(): Promise<AppRepository> {
  const db = new DatabaseSync(':memory:');
  const repo = new SqliteRepository(createNodeSqliteDriver(db));
  await repo.initialize();
  return repo;
}

async function createIndexedDbRepo(nameSuffix: string): Promise<AppRepository> {
  const repo = new IndexedDbRepository({
    dbName: `lumitalk_v55_test_${nameSuffix}_${Date.now()}_${Math.random()
      .toString(36)
      .slice(2, 8)}`,
    indexedDB: new IDBFactory(),
  });
  await repo.initialize();
  return repo;
}

describe('v5.5 P0-1: 私人批注授权物理隔离存储与局部 Patch', () => {
  const reposToClose: AppRepository[] = [];

  afterEach(async () => {
    while (reposToClose.length > 0) {
      const repo = reposToClose.pop();
      await repo?.close?.();
    }
  });

  it('双客户端共享 KeyValueStorage：A 端撤权后，B 端修改静音/语速/音色/语音端点绝不覆盖撤权且零触碰隐私键', async () => {
    const sharedStorage = createTrackedKeyValueStorage();
    const storeA = new LocalEndpointConfigStore({ storage: sharedStorage });
    const storeB = new LocalEndpointConfigStore({ storage: sharedStorage });

    const repoA = await createSqliteRepo();
    const repoB = await createSqliteRepo();
    reposToClose.push(repoA, repoB);

    const settingsA = createSettingsUseCases({
      repository: repoA,
      secretStore: new MemorySecretStore(),
      endpointConfigStore: storeA,
    });
    const settingsB = createSettingsUseCases({
      repository: repoB,
      secretStore: new MemorySecretStore(),
      endpointConfigStore: storeB,
    });

    // 1. 初始状态：A 端开启私人批注授权（version = 1）
    const initPrefs = await settingsA.saveVoicePreferences({
      channel: 'gemini_live',
      allowUserNoteInVoiceTools: true,
      autoSpeakReplies: true,
      ttsRate: 1.0,
    });
    expect(initPrefs.allowUserNoteInVoiceTools).toBe(true);
    expect(await storeA.getVoicePrivacyVersion()).toEqual({
      allowUserNoteInVoiceTools: true,
      version: 1,
    });

    // B 端先缓存一份旧内存偏好（认为 allowUserNoteInVoiceTools === true）
    const staleMemoryB = await storeB.getVoicePreferences();
    expect(staleMemoryB.allowUserNoteInVoiceTools).toBe(true);

    // 2. A 端关闭私人批注授权（撤权，version 递增为 2）
    const revokedPrefs = await settingsA.saveVoicePreferences({
      allowUserNoteInVoiceTools: false,
    });
    expect(revokedPrefs.allowUserNoteInVoiceTools).toBe(false);
    expect(await storeA.getVoicePrivacyVersion()).toEqual({
      allowUserNoteInVoiceTools: false,
      version: 2,
    });

    // 清空写入日志，验证 B 端后续非隐私操作对隐私键物理零触碰
    sharedStorage.clearWriteLog();

    // 3. B 端连续执行静音、语速、音色、语音端点保存等非隐私修改
    const afterMute = await storeB.patchVoicePreferences({
      autoSpeakReplies: false,
    });
    expect(afterMute.autoSpeakReplies).toBe(false);
    expect(afterMute.allowUserNoteInVoiceTools).toBe(false);

    const afterRate = await settingsB.saveVoicePreferences({
      ttsRate: 1.3,
    });
    expect(afterRate.ttsRate).toBe(1.3);
    expect(afterRate.allowUserNoteInVoiceTools).toBe(false);

    const afterVoiceName = await settingsB.saveVoicePreferences({
      geminiVoiceName: 'Charon',
    });
    expect(afterVoiceName.geminiVoiceName).toBe('Charon');
    expect(afterVoiceName.allowUserNoteInVoiceTools).toBe(false);

    const savedVoiceEp = await settingsB.saveVoiceEndpointConfig({
      providerId: 'gemini-live',
      name: 'Gemini Live 测试',
      baseUrl: 'https://generativelanguage.googleapis.com',
      wsBaseUrl:
        'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent',
      model: 'gemini-live-2.5-flash',
      requiresApiKey: true,
      capabilities: ['text', 'gemini_live', 'turn_audio'],
      targetChannel: 'gemini_live',
      apiKey: 'AIza-test-v55',
    });
    expect(savedVoiceEp.voicePreferences.allowUserNoteInVoiceTools).toBe(false);

    // 4. 验证：隐私键物理零写入、版本号严格保持 2、两端读取均为 false
    const privacyWrites = sharedStorage.writeLog.filter(
      (entry) => entry.key === DEFAULT_VOICE_PRIVACY_KEY
    );
    expect(privacyWrites).toHaveLength(0);

    expect(await storeA.getVoicePrivacyVersion()).toEqual({
      allowUserNoteInVoiceTools: false,
      version: 2,
    });
    expect(await storeB.getVoicePrivacyVersion()).toEqual({
      allowUserNoteInVoiceTools: false,
      version: 2,
    });

    const finalPrefsA = await storeA.getVoicePreferences();
    const finalPrefsB = await storeB.getVoicePreferences();
    expect(finalPrefsA.allowUserNoteInVoiceTools).toBe(false);
    expect(finalPrefsB.allowUserNoteInVoiceTools).toBe(false);
    expect(finalPrefsA.autoSpeakReplies).toBe(false);
    expect(finalPrefsA.ttsRate).toBe(1.3);
    expect(finalPrefsA.geminiVoiceName).toBe('Charon');
    expect(finalPrefsA.voiceEndpointId).toBe(savedVoiceEp.config.id);

    // 5. 验证 voicePrefsKey 落盘内容绝对不含 allowUserNoteInVoiceTools
    const rawVoicePrefs = await sharedStorage.getItem(VOICE_PREFS_KEY);
    expect(rawVoicePrefs).toBeTruthy();
    const parsedVoicePrefs = JSON.parse(rawVoicePrefs!) as Record<
      string,
      unknown
    >;
    expect('allowUserNoteInVoiceTools' in parsedVoicePrefs).toBe(false);

    // 6. 验证删除/重绑语音端点同样零触碰隐私键
    sharedStorage.clearWriteLog();
    await storeB.deleteEndpoint(savedVoiceEp.config.id);
    expect(
      sharedStorage.writeLog.filter((e) => e.key === DEFAULT_VOICE_PRIVACY_KEY)
    ).toHaveLength(0);
    expect(await storeB.getVoicePrivacyVersion()).toEqual({
      allowUserNoteInVoiceTools: false,
      version: 2,
    });
  });

  it('旧格式兼容迁移：仅旧 voicePrefsKey 含 allowUserNoteInVoiceTools=true 时正常读出；写入隐私键后隐私键为唯一真相', async () => {
    const sharedStorage = createTrackedKeyValueStorage();
    const store = new LocalEndpointConfigStore({ storage: sharedStorage });

    // 模拟旧版本遗留数据（仅 voicePrefsKey 有 allowUserNoteInVoiceTools: true，隐私键未写入）
    await sharedStorage.setItem(
      VOICE_PREFS_KEY,
      JSON.stringify({
        channel: 'gemini_live',
        allowUserNoteInVoiceTools: true,
        ttsRate: 1.1,
      })
    );

    const migratedRead = await store.getVoicePreferences();
    expect(migratedRead.allowUserNoteInVoiceTools).toBe(true);
    expect(migratedRead.channel).toBe('gemini_live');
    expect(migratedRead.ttsRate).toBe(1.1);
    expect(await store.getVoicePrivacyVersion()).toEqual({
      allowUserNoteInVoiceTools: true,
      version: 0,
    });

    // A 端写入 false 到独立隐私键（仅修改隐私字段，旧键仍保留原始残留 true）
    await store.patchVoicePreferences({ allowUserNoteInVoiceTools: false });

    // 确认旧键此时依然残留 allowUserNoteInVoiceTools: true
    const legacyRaw = JSON.parse(
      (await sharedStorage.getItem(VOICE_PREFS_KEY))!
    ) as Record<string, unknown>;
    expect(legacyRaw.allowUserNoteInVoiceTools).toBe(true);

    // 独立隐私键作为唯一真相，严格返回 false 且版本为 1
    const afterRevoke = await store.getVoicePreferences();
    expect(afterRevoke.allowUserNoteInVoiceTools).toBe(false);
    expect(await store.getVoicePrivacyVersion()).toEqual({
      allowUserNoteInVoiceTools: false,
      version: 1,
    });

    // 隐私键落盘结构符合 { allowUserNoteInVoiceTools, version, updatedAt }
    const privacyRaw = JSON.parse(
      (await sharedStorage.getItem(DEFAULT_VOICE_PRIVACY_KEY))!
    ) as Record<string, unknown>;
    expect(privacyRaw.allowUserNoteInVoiceTools).toBe(false);
    expect(privacyRaw.version).toBe(1);
    expect(typeof privacyRaw.updatedAt).toBe('string');

    // 当后续非隐私 patch 写入 voicePrefsKey 时，同步清除旧键残留字段
    await store.patchVoicePreferences({ ttsRate: 1.25 });
    const cleanedRaw = JSON.parse(
      (await sharedStorage.getItem(VOICE_PREFS_KEY))!
    ) as Record<string, unknown>;
    expect('allowUserNoteInVoiceTools' in cleanedRaw).toBe(false);
    expect(cleanedRaw.ttsRate).toBe(1.25);
    expect((await store.getVoicePreferences()).allowUserNoteInVoiceTools).toBe(
      false
    );
  });

  it('隐私键自定义键名、损坏 fail-closed、严格拒绝敏感密钥与非 patchable store 回退安全', async () => {
    const kv = createMemoryKeyValueStorage();
    const customPrivacyKey = 'lumitalk.custom.privacy.test';
    const store = new LocalEndpointConfigStore({
      storage: kv,
      voicePrivacyKey: customPrivacyKey,
    });

    await store.patchVoicePreferences({ allowUserNoteInVoiceTools: true });
    expect(await kv.getItem(customPrivacyKey)).toBeTruthy();
    expect(await kv.getItem(DEFAULT_VOICE_PRIVACY_KEY)).toBeNull();

    // 拒绝混入敏感密钥字段
    await expect(
      store.patchVoicePreferences({
        ttsRate: 1.2,
        apiKey: 'sk-leak',
      } as unknown as Partial<VoicePreferences>)
    ).rejects.toThrow(/严禁含敏感密钥/);

    // 若隐私键损坏，fail-closed 返回 false，严禁回退旧键的 true
    await kv.setItem(
      VOICE_PREFS_KEY,
      JSON.stringify({ channel: 'auto', allowUserNoteInVoiceTools: true })
    );
    await kv.setItem(customPrivacyKey, '{broken-json');
    expect((await store.getVoicePreferences()).allowUserNoteInVoiceTools).toBe(
      false
    );
    expect(await store.getVoicePrivacyVersion()).toEqual({
      allowUserNoteInVoiceTools: false,
      version: 0,
    });

    // 非 patchable 自定义 EndpointConfigStore 在 settingsUseCases 回退路径中实时重读磁盘，不覆写撤权
    let diskPrefs: VoicePreferences = {
      channel: 'auto',
      allowUserNoteInVoiceTools: false,
      ttsRate: 1.0,
    };
    const fallbackStore: EndpointConfigStore = {
      listEndpoints: async () => [],
      getEndpoint: async () => null,
      getActiveEndpoint: async () => null,
      saveEndpoint: async (_config: EndpointConfig) => {},
      setActiveEndpoint: async () => {},
      deleteEndpoint: async () => {},
      getActiveVoiceEndpoint: async () => null,
      setActiveVoiceEndpoint: async () => {},
      getRecentRecommendedHistory: async () => ({}),
      saveRecentRecommendedHistory: async () => {},
      getVoicePreferences: async () => ({ ...diskPrefs }),
      saveVoicePreferences: async (prefs: VoicePreferences) => {
        diskPrefs = { ...prefs };
      },
    };
    const repo = await createSqliteRepo();
    reposToClose.push(repo);
    const settings = createSettingsUseCases({
      repository: repo,
      secretStore: new MemorySecretStore(),
      endpointConfigStore: fallbackStore,
    });

    const updated = await settings.saveVoicePreferences({ ttsRate: 1.4 });
    expect(updated.ttsRate).toBe(1.4);
    expect(updated.allowUserNoteInVoiceTools).toBe(false);
    expect(diskPrefs.allowUserNoteInVoiceTools).toBe(false);
  });
});

describe.each([
  { name: 'SqliteRepository', factory: () => createSqliteRepo() },
  {
    name: 'IndexedDbRepository',
    factory: () => createIndexedDbRepo('atomic_delete'),
  },
])('v5.5 P0-3: $name 书级原子事务 deleteItems', ({ factory }) => {
  const reposToClose: AppRepository[] = [];

  afterEach(async () => {
    while (reposToClose.length > 0) {
      const repo = reposToClose.pop();
      await repo?.close?.();
    }
  });

  it('runInTransaction 内 deleteItems(bookAOldIds) + upsertItems(bookANewIds) 绝不删除/覆盖同期 Book B 与其他业务表数据', async () => {
    const repo = await factory();
    reposToClose.push(repo);

    // 1. 预置 Book A 旧卡片、Book B 卡片以及其他 3 张业务表记录
    const bookAOld = [
      makeKnowledgeItem({
        id: 'bookA-old-1',
        bookId: 'book-a',
        title: 'A 旧卡 1',
      }),
      makeKnowledgeItem({
        id: 'bookA-old-2',
        bookId: 'book-a',
        title: 'A 旧卡 2',
      }),
    ];
    const bookBInitial = [
      makeKnowledgeItem({
        id: 'bookB-1',
        bookId: 'book-b',
        bookTitle: '情绪急救',
        title: 'B 卡 1',
      }),
      makeKnowledgeItem({
        id: 'bookB-2',
        bookId: 'book-b',
        bookTitle: '情绪急救',
        title: 'B 卡 2',
      }),
    ];
    await repo.knowledgeRepo.upsertItems([...bookAOld, ...bookBInitial]);
    await repo.growthRepo.upsertCheckin(makeCheckin());
    await repo.careRepo.upsertProfile(makeProfile());
    await repo.knowledgeRepo.upsertCurriculumProgress(makeCurriculumProgress());

    // 2. 并发执行：Book A 书级原子事务替换 + 同期写入 Book B 新卡片
    const bookANew = [
      makeKnowledgeItem({
        id: 'bookA-new-1',
        bookId: 'book-a',
        title: 'A 新卡 1',
        updatedAt: LATER,
      }),
      makeKnowledgeItem({
        id: 'bookA-new-2',
        bookId: 'book-a',
        title: 'A 新卡 2',
        updatedAt: LATER,
      }),
    ];
    const bookBConcurrent = makeKnowledgeItem({
      id: 'bookB-3',
      bookId: 'book-b',
      bookTitle: '情绪急救',
      title: 'B 同期新卡 3',
      updatedAt: LATER,
    });

    await Promise.all([
      repo.runInTransaction(async (tx) => {
        await tx.knowledgeRepo.deleteItems!(['bookA-old-1', 'bookA-old-2']);
        await tx.knowledgeRepo.upsertItems(bookANew);
      }),
      repo.knowledgeRepo.upsertItem(bookBConcurrent),
    ]);

    // 3. 核验 Book A 已精准替换，Book B 与其他表毫发无损
    const allItems = await repo.knowledgeRepo.listItems();
    const ids = allItems.map((item) => item.id).sort();
    expect(ids).toEqual([
      'bookA-new-1',
      'bookA-new-2',
      'bookB-1',
      'bookB-2',
      'bookB-3',
    ]);

    expect(await repo.knowledgeRepo.getItem('bookA-old-1')).toBeNull();
    expect(await repo.knowledgeRepo.getItem('bookA-old-2')).toBeNull();
    expect((await repo.growthRepo.getCheckin('2026-12-19'))?.mood).toBe(4);
    expect((await repo.careRepo.getProfile('prof-v55'))?.nickname).toBe('小晴');
    expect(
      (await repo.knowledgeRepo.getCurriculumProgress('sc-v55-1'))?.attempts
    ).toBe(2);

    // 4. 事务回滚保护：deleteItems 后同事务内抛错，已删记录必须完整回滚
    await expect(
      repo.runInTransaction(async (tx) => {
        await tx.knowledgeRepo.deleteItems!(['bookA-new-1', 'bookA-new-2']);
        throw new Error('模拟重导中途失败');
      })
    ).rejects.toThrow(/模拟重导中途失败/);

    expect(await repo.knowledgeRepo.getItem('bookA-new-1')).not.toBeNull();
    expect(await repo.knowledgeRepo.getItem('bookA-new-2')).not.toBeNull();

    // 5. 顶层 deleteItems：空数组 no-op + 单条精准删除
    await repo.knowledgeRepo.deleteItems!([]);
    expect((await repo.knowledgeRepo.listItems()).length).toBe(5);

    await repo.knowledgeRepo.deleteItems!(['bookB-2']);
    expect(await repo.knowledgeRepo.getItem('bookB-2')).toBeNull();
    expect((await repo.knowledgeRepo.listItems()).map((i) => i.id).sort()).toEqual(
      ['bookA-new-1', 'bookA-new-2', 'bookB-1', 'bookB-3']
    );
  });
});
