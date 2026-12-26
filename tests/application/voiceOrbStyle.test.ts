import { IDBFactory } from 'fake-indexeddb';
import { afterEach, expect, it } from 'vitest';
import { createAppRuntime, resetAppRuntimeForTests, setAppRuntimeForTests } from '../../src/bootstrap';
import { IndexedDbRepository } from '../../src/infrastructure/database/indexedDbRepository';
import {
  LocalEndpointConfigStore,
  MemorySecretStore,
  createMemoryKeyValueStorage,
} from '../../src/infrastructure/storage/secretStore';
import { resetAppStoreForTests, setAppPreferencesStorageForTests, useAppStore } from '../../src/state/useAppStore';

const prefsKey = 'lumitalk.v4.reader_prefs.v1';
const state = useAppStore.getState;

async function open(prefs?: Record<string, unknown>) {
  const storage = createMemoryKeyValueStorage();
  if (prefs) await storage.setItem(prefsKey, JSON.stringify(prefs));
  setAppRuntimeForTests(createAppRuntime({
    platform: 'web',
    repository: new IndexedDbRepository({ indexedDB: new IDBFactory(), dbName: 'voice-orb-style' }),
    endpointConfigStore: new LocalEndpointConfigStore({ storage }),
    secretStore: new MemorySecretStore(),
    defaultBookSource: null,
  }));
  setAppPreferencesStorageForTests(storage);
  await state().bootstrap();
  expect(state().error).toBeNull();
  return storage;
}

afterEach(async () => {
  setAppPreferencesStorageForTests(null);
  resetAppStoreForTests();
  await resetAppRuntimeForTests();
});

it('defaults to tide for old or unknown styles and keeps the choice through other UI edits and restart', async () => {
  const storage = await open({ readerFontSize: 24, showGrowthWidgets: false });
  expect(state().voiceOrbStyle).toBe('tide');
  const voicePrefs = state().voicePreferences;
  const saving = state().setVoiceOrbStyle('sunset');
  expect(state().voiceOrbStyle).toBe('sunset');
  expect(state().voicePreferences).toBe(voicePrefs);
  await saving;
  await state().setReaderFontFamily('serif');
  await state().toggleReaderNightMode();

  resetAppStoreForTests();
  await state().bootstrap();
  expect(state()).toMatchObject({
    voiceOrbStyle: 'sunset', readerFontFamily: 'serif', readerNightMode: true,
    readerFontSize: 24, showGrowthWidgets: false,
  });
  await storage.setItem(prefsKey, JSON.stringify({ readerFontSize: 21, voiceOrbStyle: 'unknown' }));
  await state().refreshAll();
  expect(state()).toMatchObject({ voiceOrbStyle: 'tide', readerFontSize: 21 });
});

it('restores a chosen style, keeps the local style for pre-orb backups and tolerates unknown values', async () => {
  await open();
  expect(state().voiceOrbStyle).toBe('tide');
  await state().setVoiceOrbStyle('sunny');
  const backup = await state().exportBackup();
  const prefs = backup.snapshot.readingState!.readerPreferences!;
  expect(prefs.voiceOrbStyle).toBe('sunny');
  await state().setVoiceOrbStyle('sunset');
  expect((await state().importBackup(backup.json)).ok).toBe(true);
  resetAppStoreForTests();
  await state().bootstrap();
  expect(state().voiceOrbStyle).toBe('sunny');

  delete prefs.voiceOrbStyle;
  await state().setVoiceOrbStyle('sunset');
  expect((await state().importBackup(backup.snapshot)).ok).toBe(true);
  expect(state().voiceOrbStyle).toBe('sunset');
  Object.assign(prefs, { voiceOrbStyle: 'unrecognized' });
  expect((await state().importBackup(backup.snapshot)).ok).toBe(true);
  expect(state().voiceOrbStyle).toBe('tide');
});

it('applies fast selections in order and rolls back a failed save without blocking later choices', async () => {
  const storage = await open();
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  setAppPreferencesStorageForTests({
    ...storage,
    async setItem(key, value) {
      if (key === prefsKey && JSON.parse(value).voiceOrbStyle === 'sunset') await gate;
      await storage.setItem(key, value);
    },
  });
  const first = state().setVoiceOrbStyle('sunset');
  const next = state().setVoiceOrbStyle('sunny');
  expect(state().voiceOrbStyle).toBe('sunny');
  await Promise.resolve();
  release();
  await Promise.all([first, next]);
  await state().refreshAll();
  expect(state().voiceOrbStyle).toBe('sunny');

  setAppPreferencesStorageForTests({ ...storage, setItem() { throw new Error('quota'); } });
  await Promise.all([state().setVoiceOrbStyle('tide'), state().setVoiceOrbStyle('sunset')]);
  expect(state().voiceOrbStyle).toBe('sunny');
  expect(state().toast?.message).toContain('未能保存');
  setAppPreferencesStorageForTests(storage);
  await state().setVoiceOrbStyle('sunset');
  await state().refreshAll();
  expect(state().voiceOrbStyle).toBe('sunset');
});
