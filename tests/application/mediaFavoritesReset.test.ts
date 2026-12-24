import { IDBFactory } from 'fake-indexeddb';
import { it, expect, vi } from 'vitest';
import { createAppRuntime, resetAppRuntimeForTests, setAppRuntimeForTests } from '../../src/bootstrap';
import { isDramaFavorite, toggleDramaFavorite, resetDramaFavoritesForTest } from '../../src/components/video/shortDramaPlayerLogic';
import {
  clearAllComicWatchData, isComicFollowed, toggleComicFollow,
} from '../../src/infrastructure/bookSource/comicWatchHistory';
import { IndexedDbRepository } from '../../src/infrastructure/database/indexedDbRepository';
import { LocalEndpointConfigStore, MemorySecretStore, createMemoryKeyValueStorage } from '../../src/infrastructure/storage/secretStore';
import { resetAppStoreForTests, setAppPreferencesStorageForTests, useAppStore } from '../../src/state/useAppStore';

it('清除本机学习记录同时移除追漫和短剧收藏，存储删除失败时可重试', async () => {
  const memory = new Map<string, string>();
  let failDramaRemoval = true;
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => memory.get(k) ?? null,
    setItem: (k: string, v: string) => memory.set(k, v),
    removeItem: (k: string) => {
      if (k === 'lumitalk.drama.favorites.v1' && failDramaRemoval) throw new Error('存储繁忙');
      memory.delete(k);
    },
  });
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('禁止真实网络请求')));
  const storage = createMemoryKeyValueStorage();
  const runtime = createAppRuntime({
    platform: 'web', requireConnectedAI: true,
    repository: new IndexedDbRepository({ indexedDB: new IDBFactory(), dbName: 'reset-drama' }),
    endpointConfigStore: new LocalEndpointConfigStore({ storage }),
    secretStore: new MemorySecretStore(), defaultBookSource: null,
  });
  setAppRuntimeForTests(runtime);
  setAppPreferencesStorageForTests(storage);
  try {
    await useAppStore.getState().bootstrap();
    expect(toggleDramaFavorite('s', 'v')).toBe(true);
    expect(await useAppStore.getState().resetLearningData()).toBe('partial');
    expect(isDramaFavorite('s', 'v')).toBe(true);

    failDramaRemoval = false;
    toggleComicFollow({ sourceId: 's', bookId: 'b', title: '测试漫画', author: '' });
    expect(isComicFollowed('s', 'b')).toBe(true);
    expect(await useAppStore.getState().resetLearningData()).toBe('cleared');
    expect(memory.has('lumitalk.comic.watchHistory.v1')).toBe(false);
    expect(memory.has('lumitalk.drama.favorites.v1')).toBe(false);
    vi.stubGlobal('localStorage', undefined);
    expect(isDramaFavorite('s', 'v')).toBe(false);
    expect(isComicFollowed('s', 'b')).toBe(false);
  } finally {
    failDramaRemoval = false;
    clearAllComicWatchData();
    resetDramaFavoritesForTest();
    setAppPreferencesStorageForTests(null);
    resetAppStoreForTests();
    await resetAppRuntimeForTests();
    vi.unstubAllGlobals();
  }
});
