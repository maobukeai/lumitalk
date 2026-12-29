import { IDBFactory } from 'fake-indexeddb';
import { afterEach, expect, it, vi } from 'vitest';
import { createAppRuntime, resetAppRuntimeForTests, setAppRuntimeForTests } from '../../src/bootstrap';
import { IndexedDbRepository } from '../../src/infrastructure/database/indexedDbRepository';
import { createMemoryKeyValueStorage, LocalEndpointConfigStore, MemorySecretStore } from '../../src/infrastructure/storage/secretStore';
import { resetAppStoreForTests, setAppPreferencesStorageForTests, useAppStore } from '../../src/state/useAppStore';
import { seedSampleKnowledgeItems } from '../helpers/sampleBooks';

const state = useAppStore.getState;

async function open() {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('No network in audit probes')));
  const storage = createMemoryKeyValueStorage();
  const prefs = new LocalEndpointConfigStore({ storage, voicePrefsKey: 'audit.voice' });
  const runtime = createAppRuntime({
    platform: 'web',
    requireConnectedAI: true,
    repository: new IndexedDbRepository({ indexedDB: new IDBFactory(), dbName: 'audit-voice' }),
    endpointConfigStore: prefs,
    secretStore: new MemorySecretStore(),
    audioBridge: null,
    defaultBookSource: null,
  });
  setAppRuntimeForTests(runtime);
  setAppPreferencesStorageForTests(storage);
  await state().bootstrap();
  return { storage, prefs, runtime };
}

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  setAppPreferencesStorageForTests(null);
  resetAppStoreForTests();
  await resetAppRuntimeForTests();
});

it('对照组 · 依次保存原声和角色音色时两个设置都应生效', async () => {
  const { prefs } = await open();
  await state().saveVoicePreferences({ saveCallAudio: true });
  await state().saveVoicePreferences({ saveCallAudio: false });
  await state().saveVoicePreferences({ autoMatchRoleVoice: true });
  expect(await prefs.getVoicePreferences()).toMatchObject({ saveCallAudio: false, autoMatchRoleVoice: true });
});

it('并发保存角色音色时应保留刚关闭的原声开关', async () => {
  const { prefs } = await open();
  await state().saveVoicePreferences({ saveCallAudio: true });
  await Promise.all([
    state().saveVoicePreferences({ saveCallAudio: false }),
    state().saveVoicePreferences({ autoMatchRoleVoice: true }),
  ]);
  const expected = { saveCallAudio: false, autoMatchRoleVoice: true };
  expect.soft(await prefs.getVoicePreferences()).toMatchObject(expected);
  expect(state().voicePreferences).toMatchObject(expected);
});

it('读取偏好第一次失败时，改音色也不能覆盖已禁用的原声设置', async () => {
  const { storage, prefs } = await open();
  await state().saveVoicePreferences({ saveCallAudio: false, ttsRate: 1.1 });
  expect((await prefs.getVoicePreferences()).saveCallAudio).toBe(false);
  const read = storage.getItem.bind(storage);
  let didFail = false;
  vi.spyOn(storage, 'getItem').mockImplementation(key => {
    if (key === 'audit.voice' && !didFail) {
      didFail = true;
      throw new Error('simulated transient read error');
    }
    return read(key);
  });
  // 可以拒绝这次改动，也可以重试，原先关闭的开关都应保留。
  await state().saveVoicePreferences({ autoMatchRoleVoice: true }).catch(() => undefined);
  expect(didFail).toBe(true);
  expect(await prefs.getVoicePreferences()).toMatchObject({ saveCallAudio: false, ttsRate: 1.1 });
});

it('切换到书 B 后，书 A 迟到的生成结果不应替换 B 的练习场景', async () => {
  const { runtime } = await open();
  await seedSampleKnowledgeItems(runtime.repository);
  await state().refreshAll();
  const targets = state().bookShelf.slice(0, 2).map(book => {
    const chapter = book.chapters[0]!;
    return {
      bookId: book.id, bookTitle: book.title, chapterId: chapter.chapterId,
      chapterTitle: chapter.chapterTitle, cardId: chapter.cards[0]!.id,
    };
  });
  expect(targets).toHaveLength(2);
  await state().selectDialogueBookTarget(targets[0]!, 'section_only');
  const scenarioA = { ...state().activeDialogueScenario!, id: 'sc-ai-audit-book-a' };
  let release!: () => void;
  const waitForResponse = new Promise<void>(resolve => { release = resolve; });
  const service = vi.spyOn(runtime.services.knowledge, 'generateChapterScenarios')
    .mockImplementationOnce(async () => {
      await waitForResponse;
      return { scenarios: [scenarioA], usedOnlineModel: true, contentSignature: 'sample-A' };
    });
  const pending = state().generateChapterScenarios({ ...targets[0]!, force: true });
  expect(service).toHaveBeenCalledWith(expect.objectContaining({ bookId: targets[0]!.bookId }));
  await state().selectDialogueBookTarget(targets[1]!, 'section_only');
  const scenarioB = state().activeDialogueScenario?.id;
  expect(scenarioB).toBeTruthy();
  release();
  await pending;
  expect(state().voiceBookId).toBe(targets[1]!.bookId);
  expect(state().activeDialogueScenario?.id).toBe(scenarioB);
});
