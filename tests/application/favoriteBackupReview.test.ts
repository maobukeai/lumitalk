import { DatabaseSync } from 'node:sqlite';
import { afterEach, expect, it, vi } from 'vitest';
import { createAppRuntime, resetAppRuntimeForTests, setAppRuntimeForTests } from '../../src/bootstrap';
import { LocalOfflineCoach } from '../../src/infrastructure/ai/offlineCoach';
import { LocalBookSourceStore } from '../../src/infrastructure/bookSource';
import { createNodeSqliteDriver, SqliteRepository } from '../../src/infrastructure/database/sqliteRepository';
import {
  createMemoryKeyValueStorage,
  LocalEndpointConfigStore,
  MemorySecretStore,
} from '../../src/infrastructure/storage/secretStore';
import {
  resetAppStoreForTests,
  setAppPreferencesStorageForTests,
  useAppStore,
} from '../../src/state/useAppStore';

afterEach(async () => {
  resetAppStoreForTests();
  setAppPreferencesStorageForTests(null);
  await resetAppRuntimeForTests();
  vi.unstubAllGlobals();
});

it('文字对练中可以持久化的长回复被收藏后，仍应能导出备份', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('禁止测试联网'); }));
  const db = new DatabaseSync(':memory:');
  const repository = new SqliteRepository(createNodeSqliteDriver(db));
  const kv = createMemoryKeyValueStorage();
  const coach = new LocalOfflineCoach();
  vi.spyOn(coach, 'replyRoleplay').mockResolvedValue('这是一段文字对练回复。'.repeat(400));
  const runtime = createAppRuntime({
    requireConnectedAI: false,
    platform: 'web',
    repository,
    secretStore: new MemorySecretStore(),
    endpointConfigStore: new LocalEndpointConfigStore({ storage: kv }),
    bookSourceStore: new LocalBookSourceStore({ storage: kv }),
    offlineCoach: coach,
    defaultBookSource: null,
    audioBridge: null,
  });
  setAppRuntimeForTests(runtime);
  setAppPreferencesStorageForTests(kv);
  const get = useAppStore.getState;
  await get().bootstrap('2026-12-23');
  await get().startRoleplay('preset-icebreak', true);
  await get().sendRoleplayMessage('帮我练习自我介绍。');
  const text = get().roleplayMessages.at(-1)?.content ?? '';
  expect(text.length).toBeGreaterThan(4000);
  expect(text.length).toBeLessThanOrEqual(8000);
  expect((await get().exportBackup()).json).toBeTruthy();
  expect(get().toggleFavoriteReply({ source: 'roleplay', topicLabel: '自我介绍', text })).toBe(true);
  const maxLength = '文'.repeat(8000);
  expect(get().toggleFavoriteReply({ source: 'roleplay', topicLabel: '边界', text: maxLength })).toBe(true);
  expect(get().toggleFavoriteReply({ source: 'roleplay', topicLabel: '超长', text: maxLength + '字' })).toBe(false);
  const { json } = await get().exportBackup();
  setAppPreferencesStorageForTests(createMemoryKeyValueStorage());
  expect((await get().importBackup(json)).ok).toBe(true);
  expect(get().favoriteReplies.map(reply => reply.text)).toEqual([maxLength, text]);
});
