import { afterEach, describe, expect, it } from 'vitest';
import {
  clearStoreSourceSelectionPrefs,
  loadStoreSourceSelectionPrefs,
  saveStoreSourceSelectionPrefs,
} from '../../src/application/storeSourcePrefs';

const prevStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');

function installMockLocalStorage() {
  const map = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => {
        map.set(k, String(v));
      },
      removeItem: (k: string) => {
        map.delete(k);
      },
    },
  });
  return map;
}

afterEach(() => {
  clearStoreSourceSelectionPrefs();
  if (prevStorage) {
    Object.defineProperty(globalThis, 'localStorage', prevStorage);
  } else {
    delete (globalThis as { localStorage?: unknown }).localStorage;
  }
});

describe('storeSourcePrefs', () => {
  it('returns sensible defaults when nothing is saved', () => {
    installMockLocalStorage();
    expect(loadStoreSourceSelectionPrefs()).toEqual({
      activeChannel: 'book',
      hasSavedChannel: false,
      sourceIdByChannel: {
        book: null,
        comic: null,
        video: null,
        drama: null,
      },
      videoSourceIdByMode: {},
      bookBrowseAllSources: true,
    });
  });

  it('persists channel, independent source IDs per channel, video mode, and all-site toggle across reloads', () => {
    installMockLocalStorage();

    saveStoreSourceSelectionPrefs({
      activeChannel: 'comic',
      sourceIdByChannel: { comic: 'src-hentaiclap' },
    });
    saveStoreSourceSelectionPrefs({
      activeChannel: 'book',
      sourceIdByChannel: { book: 'src-zlibrary' },
      bookBrowseAllSources: false,
    });
    saveStoreSourceSelectionPrefs({
      activeChannel: 'drama',
      sourceIdByChannel: { drama: 'src-hongguo-drama' },
    });
    saveStoreSourceSelectionPrefs({
      activeChannel: 'video',
      sourceIdByChannel: { video: 'src-live-iptv' },
      videoSourceIdByMode: { live: 'src-live-iptv', vod: 'src-vod-main' },
    });

    const loaded = loadStoreSourceSelectionPrefs();
    expect(loaded.activeChannel).toBe('video');
    expect(loaded.hasSavedChannel).toBe(true);
    expect(loaded.sourceIdByChannel).toEqual({
      book: 'src-zlibrary',
      comic: 'src-hentaiclap',
      video: 'src-live-iptv',
      drama: 'src-hongguo-drama',
    });
    expect(loaded.videoSourceIdByMode).toEqual({
      live: 'src-live-iptv',
      vod: 'src-vod-main',
    });
    expect(loaded.bookBrowseAllSources).toBe(false);
  });

  it('falls back gracefully on malformed stored JSON', () => {
    const map = installMockLocalStorage();
    map.set('lumitalk.store.sourceSelection.v1', '{broken-json');
    expect(loadStoreSourceSelectionPrefs().activeChannel).toBe('book');
    expect(loadStoreSourceSelectionPrefs().hasSavedChannel).toBe(false);
    expect(loadStoreSourceSelectionPrefs().bookBrowseAllSources).toBe(true);
  });
});
