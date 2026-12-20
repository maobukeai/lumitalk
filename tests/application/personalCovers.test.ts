import { IDBFactory } from 'fake-indexeddb';
import { afterEach, expect, it } from 'vitest';
import { createAppRuntime, resetAppRuntimeForTests, setAppRuntimeForTests } from '../../src/bootstrap';
import { jacketFrames, suggestJacketColor } from '../../src/content/jacketLayout';
import { IndexedDbRepository } from '../../src/infrastructure/database/indexedDbRepository';
import { LocalEndpointConfigStore, MemorySecretStore, createMemoryKeyValueStorage } from '../../src/infrastructure/storage/secretStore';
import { resetAppStoreForTests, setAppPreferencesStorageForTests, useAppStore } from '../../src/state/useAppStore';

afterEach(async () => {
  setAppPreferencesStorageForTests(null);
  resetAppStoreForTests();
  await resetAppRuntimeForTests();
});

it('offers landscape and portrait framing without spilling beyond the picture', () => {
  for (const [w, h, labels] of [[1024,500,'偏左居中偏右'], [500,1901,'偏上居中偏下'], [360,500,'居中']] as const) {
    const options = jacketFrames(w, h);
    expect(options.map(frame => frame.label).join('')).toBe(labels);
    for (const {crop} of options) {
      expect(crop.originX).toBeGreaterThanOrEqual(0);
      expect(crop.originY).toBeGreaterThanOrEqual(0);
      expect(crop.originX + crop.width).toBeLessThanOrEqual(w);
      expect(crop.originY + crop.height).toBeLessThanOrEqual(h);
      expect(crop.width / crop.height).toBeCloseTo(.72, 2);
    }
  }
});

it('chooses underused colors and ignores real jackets', () => {
  const palette = ['#111', '#222', '#333'].map(coverColor => ({coverColor}));
  const shelves: {coverColor:string; coverUri?:string}[] = [{coverColor:'#222',coverUri:'embedded'}];
  for (let i = 0; i < 6; i++) {
    const color = suggestJacketColor(shelves, palette);
    expect(color).toEqual(palette[i % 3]!.coverColor);
    shelves.push({coverColor:color});
  }
});

it('restores original artwork after a cold start, backup round-trip and failed save', async () => {
  const storage = createMemoryKeyValueStorage();
  const runtime = createAppRuntime({
    platform: 'web',
    repository: new IndexedDbRepository({ indexedDB: new IDBFactory(), dbName: 'jacket' }),
    endpointConfigStore: new LocalEndpointConfigStore({storage}),
    secretStore: new MemorySecretStore(),
    defaultBookSource: null,
  });
  setAppRuntimeForTests(runtime);
  setAppPreferencesStorageForTests(storage);
  const current = useAppStore.getState;
  await current().bootstrap();
  const original = 'data:image/png;base64,iVBORw0KGgo=';
  const chosen = 'data:image/jpeg;base64,/9j/2Q==';
  const p = await runtime.services.knowledge.previewDocumentImport({
    fileName: '开口分享.txt', rawText: '第一章 讲述\n\n用一句话概括最近的见闻，选一个有趣的细节，讲给身边的朋友听。',
  });
  const added = await current().commitDocumentImport({
    cards:p.cards, bookTitle:p.bookTitle, bookId:p.bookId, bookCoverUri:original,
  });
  const id = added.bookId!;
  const get = () => current().bookShelf.find(b => b.id === id)!;
  expect(get().coverUri).toBe(original);
  await expect(current().setPersonalCover('missing', chosen)).rejects.toThrow();
  await expect(current().setPersonalCover(id, 'https://example.org/cover.jpg')).rejects.toThrow();
  await current().setPersonalCover(id, chosen);
  expect(get().coverUri).toBe(chosen);
  expect(get().sourceCoverUri).toBe(original);
  resetAppStoreForTests();
  setAppPreferencesStorageForTests(storage);
  await current().bootstrap();
  expect(get().coverUri).toBe(chosen);
  const exported = (await current().exportBackup()).json;
  const reading = JSON.parse(exported).readingState;
  expect(reading.bookCoversByBookId[id]).toBe(original);
  expect(reading.personalCoversByBookId[id]).toBe(chosen);
  await current().resetLearningData();
  expect(current().personalCoversByBookId).toEqual({});
  expect((await current().importBackup(exported)).ok).toBe(true);
  expect(get().coverUri).toBe(chosen);
  setAppPreferencesStorageForTests({ ...storage, setItem() { throw new Error('quota'); } });
  await expect(current().setPersonalCover(id, null)).rejects.toThrow('quota');
  expect(get().coverUri).toBe(chosen);
  setAppPreferencesStorageForTests(storage);
  await current().setPersonalCover(id, null);
  await current().refreshAll();
  expect(get().coverUri).toBe(original);
  expect((await current().exportBackup()).json).not.toContain(chosen);
});
