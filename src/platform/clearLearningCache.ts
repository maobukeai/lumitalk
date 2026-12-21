import { IDB_AUDIO_CLIPS_DB_NAME, IDB_AUDIO_CLIPS_STORE_NAME } from './voiceClipRecorderShared';

/** Clear this app's own recording store without touching other databases on the origin. */
export async function clearWebClips(factory?: IDBFactory): Promise<void> {
  if (!factory) return;
  await new Promise<void>((resolve, reject) => {
    const req = factory.open(IDB_AUDIO_CLIPS_DB_NAME, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(IDB_AUDIO_CLIPS_STORE_NAME, { keyPath: 'id' });
    };
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const db = req.result;
      try {
        const tx = db.transaction(IDB_AUDIO_CLIPS_STORE_NAME, 'readwrite');
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onabort = () => { db.close(); reject(tx.error); };
        tx.objectStore(IDB_AUDIO_CLIPS_STORE_NAME).clear();
      } catch (e) {
        db.close();
        reject(e);
      }
    };
  });
}

/** Only delete app-created copies inside the sandbox. Never follow paths from a backup. */
export async function clearLearningCache(platform: 'web' | 'android' | 'ios') {
  if (platform === 'web') return clearWebClips(globalThis.indexedDB);
  const { File, Directory, Paths } = require('expo-file-system') as typeof import('expo-file-system');
  for (const entry of Paths.cache.list()) {
    if (
      entry instanceof File &&
      (/^qingyu-voice-\d+-\d+\.(?:wav|mp3|webm|ogg|m4a|aac)$/i.test(entry.name) ||
        /^LumiTalk-[^/\\]*\.apk$/i.test(entry.name))
    ) {
      entry.delete();
    }
  }
  for (const folder of ['Audio', 'ExpoAudio', 'DocumentPicker']) {
    const directory = new Directory(Paths.cache, folder);
    if (!directory.exists) continue;
    for (const file of directory.list()) {
      if (!(file instanceof File)) continue;
      if (folder === 'DocumentPicker' || /^recording-[\da-f-]+\.[a-z0-9]+$/i.test(file.name)) {
        file.delete();
      }
    }
  }
}
