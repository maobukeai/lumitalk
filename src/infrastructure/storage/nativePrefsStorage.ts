import { tryLoadNativeSqliteDb } from '../../platform/nativeModules';

type PrefsStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

let storage: PrefsStorage | undefined;

export function getNativePrefsStorage(): PrefsStorage | null {
  if (storage) return storage;

  const db = tryLoadNativeSqliteDb('lumitalk_prefs.db');
  if (!db || !('execSync' in db)) return null;

  try {
    db.execSync(
      'PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; CREATE TABLE IF NOT EXISTS app_kv_prefs (key TEXT PRIMARY KEY, value TEXT NOT NULL);'
    );
  } catch {
    try {
      db.execSync(
        'CREATE TABLE IF NOT EXISTS app_kv_prefs (key TEXT PRIMARY KEY, value TEXT NOT NULL);'
      );
    } catch {
      return null;
    }
  }

  storage = {
    getItem(key) {
      const row = db.getFirstSync<{ value: string }>(
        'SELECT value FROM app_kv_prefs WHERE key = ?;',
        [key]
      );
      return row?.value ?? null;
    },
    setItem(key, value) {
      db.runSync(
        'INSERT INTO app_kv_prefs (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value;',
        [key, value]
      );
    },
    removeItem(key) {
      db.runSync('DELETE FROM app_kv_prefs WHERE key = ?;', [key]);
    },
  };
  return storage;
}
