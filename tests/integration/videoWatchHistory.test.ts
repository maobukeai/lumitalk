import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ExpoSqliteSyncLike, SqlParam } from '../../src/infrastructure/database/sqliteRepository';
import { tryLoadNativeSqliteDb } from '../../src/platform/nativeModules';

vi.mock('../../src/platform/nativeModules', () => ({ tryLoadNativeSqliteDb: vi.fn() }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
  vi.resetAllMocks();
});

describe('native video watch history', () => {
  it('restores progress and settings when the JavaScript runtime is restarted', async () => {
    vi.stubGlobal('localStorage', undefined);
    const database = new DatabaseSync(':memory:');
    const driver: ExpoSqliteSyncLike = {
      execSync: (sql) => database.exec(sql),
      runSync: (sql, params) => ({ changes: Number(database.prepare(sql).run(...params).changes) }),
      getFirstSync: <T>(sql: string, params: SqlParam[]) =>
        (database.prepare(sql).get(...params) as T | undefined) ?? null,
      getAllSync: <T>(sql: string, params: SqlParam[]) =>
        database.prepare(sql).all(...params) as T[],
    };
    vi.mocked(tryLoadNativeSqliteDb).mockReturnValue(driver);

    try {
      const firstRun = await import('../../src/infrastructure/video/videoWatchHistory');
      firstRun.saveVideoWatchRecord({
        sourceId: 'source-a',
        videoId: 'video-a',
        title: '一部剧',
        posterUrl: null,
        lineId: 'line-2',
        episodeId: 'episode-7',
        episodeTitle: '第 7 集',
        episodeIndex: 6,
        positionSec: 125.5,
        durationSec: 2400,
        rating: 'general',
      });
      firstRun.updateVideoSeriesPrefs('source-a', 'video-a', { skipIntroSec: 48, playbackRate: 1.5 });

      vi.resetModules();
      const secondRun = await import('../../src/infrastructure/video/videoWatchHistory');
      expect(secondRun.getVideoWatchRecord('source-a', 'video-a')).toMatchObject({
        lineId: 'line-2',
        episodeId: 'episode-7',
        positionSec: 125.5,
        skipIntroSec: 48,
        playbackRate: 1.5,
      });
      secondRun.clearVideoWatchHistory();
      expect(secondRun.loadVideoWatchHistory()).toEqual([]);
    } finally {
      database.close();
    }
  });
});
