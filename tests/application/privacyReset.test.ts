import { IDBFactory } from 'fake-indexeddb';
import { afterEach, expect, it } from 'vitest';
import { createAppRuntime, resetAppRuntimeForTests, setAppRuntimeForTests } from '../../src/bootstrap';
import { IndexedDbRepository } from '../../src/infrastructure/database/indexedDbRepository';
import { LocalEndpointConfigStore, MemorySecretStore, createMemoryKeyValueStorage } from '../../src/infrastructure/storage/secretStore';
import { clearWebClips } from '../../src/platform/clearLearningCache';
import { loadWebAudioClipFromIndexedDb, saveWebAudioClipToIndexedDb } from '../../src/platform/voiceClipRecorder.web';
import { resetAppStoreForTests, setAppPreferencesStorageForTests, useAppStore, USER_INTEREST_OPTIONS } from '../../src/state/useAppStore';

afterEach(async () => {
  setAppPreferencesStorageForTests(null);
  resetAppStoreForTests();
  await resetAppRuntimeForTests();
});

it('leaves the device credentials and original guides intact after clearing personal data and reopening', async () => {
  const storage = createMemoryKeyValueStorage();
  const runtime = createAppRuntime({
    platform: 'web', requireConnectedAI: true,
    repository: new IndexedDbRepository({ indexedDB: new IDBFactory(), dbName: 'reset' }),
    endpointConfigStore: new LocalEndpointConfigStore({storage}),
    secretStore: new MemorySecretStore(),
    defaultBookSource: null,
  });
  setAppRuntimeForTests(runtime);
  setAppPreferencesStorageForTests(storage);
  const state = useAppStore.getState;
  await state().bootstrap();
  await runtime.secretStore.setApiKey('endpoint-test', 'phone-credential-for-test');
  await state().submitThoughtRecord({
    fact: '工作太忙', feeling: '不安', assumption: '节奏太快', actionableStep: '安排出门时间',
  });
  const originalGuides = state().knowledgeItems.length;
  expect(originalGuides).toBeGreaterThan(0);
  await state().toggleUserInterest(USER_INTEREST_OPTIONS[0]!.id);
  await state().setKnowledgeQuery('某次搜索');
  const exported = (await state().exportBackup()).json;
  expect(exported).toContain('安排出门时间');
  expect(exported).not.toContain('phone-credential-for-test');
  expect(state().userInterests).toHaveLength(1);
  expect(await state().resetLearningData()).toBe('cleared');
  await state().bootstrap();
  expect(state().recentThoughts).toEqual([]);
  expect(state().knowledgeQuery).toBe('');
  expect(state().knowledgeItems.length).toBe(originalGuides);
  expect(state().userInterests).toEqual([]);
  expect((await state().exportBackup()).json).not.toContain('安排出门时间');
  expect(await runtime.secretStore.getApiKey('endpoint-test')).toBe('phone-credential-for-test');
  expect((await state().importBackup(exported)).ok).toBe(true);
  expect(state().recentThoughts[0]?.actionableStep).toBe('安排出门时间');
  expect(state().userInterests).toHaveLength(1);
});

it('only clears recordings in the current web origin', async () => {
  const factory = new IDBFactory();
  const record = {id:'private', bytes: new Uint8Array([1,2]), mimeType:'audio/ogg', durationSec:3, createdAt:new Date().toISOString()};
  await saveWebAudioClipToIndexedDb(factory, record);
  expect(await loadWebAudioClipFromIndexedDb(factory, record.id)).not.toBeNull();
  await clearWebClips(factory);
  expect(await loadWebAudioClipFromIndexedDb(factory, record.id)).toBeNull();
});
