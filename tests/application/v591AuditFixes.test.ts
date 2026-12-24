import { IDBFactory } from 'fake-indexeddb';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createAppRuntime,
  resetAppRuntimeForTests,
  setAppRuntimeForTests,
} from '../../src/bootstrap';
import { GOOGLE_CHAT_MODEL } from '../../src/content/googleModels';
import {
  CURATED_VIDEO_SOURCE_PRESETS,
  isAdultCuratedSource,
} from '../../src/content/curatedBookSources';
import { isMainlandComicProtocol } from '../../src/domain/comicSourceMetadata';
import { resolveGeminiLiveVoiceIdForScenario } from '../../src/domain/speechFormatting';
import {
  loadComicPageProgress,
  resolveComicImageUrlForWeb,
  saveComicPageProgress,
} from '../../src/components/reader/comicManifest';
import {
  loadComicWatchHistory,
  saveComicWatchRecord,
} from '../../src/infrastructure/bookSource/comicWatchHistory';
import { OpenAICompatibleProvider } from '../../src/infrastructure/ai/openaiProvider';
import { IndexedDbRepository } from '../../src/infrastructure/database/indexedDbRepository';
import {
  createMemoryKeyValueStorage,
  LocalEndpointConfigStore,
  MemorySecretStore,
} from '../../src/infrastructure/storage/secretStore';
import {
  getVideoWatchRecord,
  loadVideoWatchHistory,
  saveVideoWatchRecord,
  updateVideoSeriesPrefs,
} from '../../src/infrastructure/video/videoWatchHistory';
import { NativeAudioBridge } from '../../src/infrastructure/voice/nativeAudioBridge';
import {
  DEFAULT_TURN_AUDIO_MODEL,
  TurnAudioVoiceProvider,
} from '../../src/infrastructure/voice/turnAudioVoiceProvider';
import {
  checkForGitHubUpdate,
  downloadAndInstallAndroidApk,
  parseSha256SumsForAsset,
  pickApkAsset,
  type FileSystemDownloadAdapter,
  type ReleaseAssetInfo,
} from '../../src/platform/appUpdater';
import {
  resetAppStoreForTests,
  setAppPreferencesStorageForTests,
  useAppStore,
} from '../../src/state/useAppStore';

afterEach(async () => {
  setAppPreferencesStorageForTests(null);
  resetAppStoreForTests();
  await resetAppRuntimeForTests();
});

async function setupCleanStore(date = '2026-12-21') {
  const storage = createMemoryKeyValueStorage();
  const runtime = createAppRuntime({
    platform: 'web',
    requireConnectedAI: true,
    repository: new IndexedDbRepository({
      indexedDB: new IDBFactory(),
      dbName: `v591-audit-${Math.random().toString(36).slice(2)}`,
    }),
    endpointConfigStore: new LocalEndpointConfigStore({ storage }),
    secretStore: new MemorySecretStore(),
    defaultBookSource: null,
    clock: () => new Date(`${date}T10:00:00+08:00`),
  });
  setAppRuntimeForTests(runtime);
  setAppPreferencesStorageForTests(storage);
  await useAppStore.getState().bootstrap(date);
  return { runtime, storage };
}

describe('v5.9.1 audit regression fixes', () => {
  it('P1-1: exportBackup & importBackup succeed after deleting a learned book', async () => {
    await setupCleanStore();
    const getState = useAppStore.getState;

    const preview = await getState().previewDocumentImport({
      title: '测试书籍',
      bookTitle: '测试书籍',
      rawText: '第一章 清晰表达\n\n先讲结论，再用一个具体事例支撑观点，最后给出可执行的下一步建议。',
      dimension: 'expression',
      localOnly: true,
    });
    const commit = await getState().commitDocumentImport({
      cards: preview.cards,
      sourceGroupId: preview.sourceGroupId,
      bookId: preview.bookId,
      bookTitle: preview.bookTitle,
      bookAuthor: preview.bookAuthor,
      localOnly: true,
    });
    expect(commit.createdItems.length).toBeGreaterThan(0);

    const card = commit.createdItems[0]!;
    await getState().markKnowledgeUnderstood(card.id);
    expect(getState().xpTotals.expression).toBeGreaterThan(0);

    // 删除该书后，导出与导入备份不能因悬空 knowledge reward_events 崩溃
    const deleted = await getState().deleteBookFromShelf(preview.bookId);
    expect(deleted.deletedCardCount).toBeGreaterThan(0);

    const exported = await getState().exportBackup();
    expect(getState().previewBackup(exported.json).ok).toBe(true);
    const imported = await getState().importBackup(exported.json);
    expect(imported.ok).toBe(true);
  });

  it('P1-2: swapDailyMicroAction keeps dimension consistent after completing action slot today', async () => {
    await setupCleanStore();
    const getState = useAppStore.getState;

    await getState().completeCheckinSlot('action');
    const rewardedDim = getState().todayCheckin?.tasks.action.dimension;
    expect(rewardedDim).toBeTruthy();

    await getState().swapDailyMicroAction();
    expect(getState().todayCheckin?.tasks.action.dimension).toBe(rewardedDim);

    const exported = await getState().exportBackup();
    expect(getState().previewBackup(exported.json).ok).toBe(true);
    expect((await getState().importBackup(exported.json)).ok).toBe(true);
  });

  it('P1-3 & P2-18: resetLearningData clears comic/video history and clean backup import clears customCheckinTasks', async () => {
    await setupCleanStore();
    const getState = useAppStore.getState;

    const cleanBackup = await getState().exportBackup();

    await getState().addCustomCheckinTask({
      title: '每日朗读五分钟',
      dimension: 'expression',
      schedule: 'daily',
    });
    expect(getState().customCheckinTasks).toHaveLength(1);

    // 恢复不含自定义打卡项的备份后，不能残留旧数据集的自定义任务
    const importRes = await getState().importBackup(cleanBackup.json);
    expect(importRes.ok).toBe(true);
    expect(getState().customCheckinTasks).toHaveLength(0);

    // 写入视频与漫画历史及页码进度后执行 resetLearningData
    saveVideoWatchRecord({
      sourceId: 'src-v1',
      videoId: 'vid-1',
      title: '测试影片',
      posterUrl: null,
      lineId: 'line-1',
      episodeId: 'ep-1',
      episodeTitle: '第1集',
      episodeIndex: 0,
      positionSec: 120,
      durationSec: 1800,
      rating: 'general',
    });
    saveComicWatchRecord({
      sourceId: 'src-c1',
      bookId: 'comic-1',
      title: '测试漫画',
      author: '作者',
      coverUrl: null,
      chapterId: 'ch-1',
      chapterTitle: '第1话',
      chapterIndex: 0,
      pageIndex: 3,
      totalPages: 20,
    });
    saveComicPageProgress('comic-book-1', 'card-1', 5, 20);

    expect(loadVideoWatchHistory().length).toBeGreaterThan(0);
    expect(loadComicWatchHistory().length).toBeGreaterThan(0);
    expect(loadComicPageProgress('comic-book-1', 'card-1')?.pageIndex).toBe(5);

    expect(await getState().resetLearningData()).toBe('cleared');
    expect(loadVideoWatchHistory()).toHaveLength(0);
    expect(loadComicWatchHistory()).toHaveLength(0);
    expect(loadComicPageProgress('comic-book-1', 'card-1')).toBeNull();
  });

  it('P2-16: updateVideoSeriesPrefs seeds an initial record when no prior watch record exists', () => {
    const updated = updateVideoSeriesPrefs(
      'src-seed',
      'vid-seed-1',
      { skipIntroSec: 85, skipOutroSec: 110, playbackRate: 1.5 },
      { title: '首集未满3秒的番剧', rating: 'general' }
    );
    expect(updated).not.toBeNull();
    expect(updated?.skipIntroSec).toBe(85);
    expect(updated?.skipOutroSec).toBe(110);
    expect(updated?.playbackRate).toBe(1.5);
    expect(getVideoWatchRecord('src-seed', 'vid-seed-1')?.skipIntroSec).toBe(85);
  });

  it('P1-7 & P3-10: TurnAudio uses x-goog-api-key header + HTTPS guard + GOOGLE_CHAT_MODEL; OpenAI rejects non-local http with apiKey', async () => {
    expect(DEFAULT_TURN_AUDIO_MODEL).toBe(GOOGLE_CHAT_MODEL);

    const calls: Array<{ url: string; headers: Record<string, string> }> = [];
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({
        url: String(input),
        headers: (init?.headers ?? {}) as Record<string, string>,
      });
      return {
        ok: true,
        status: 200,
        json: async () => ({
          candidates: [
            { content: { parts: [{ text: '收到，我们可以一步步练习。' }] } },
          ],
        }),
      } as unknown as Response;
    });

    const provider = new TurnAudioVoiceProvider({
      apiKey: 'AIzaHeaderOnlySecret',
      providerId: 'gemini-live',
      fetchImpl: mockFetch as unknown as typeof fetch,
      tts: { speak: () => {}, stop: () => {} },
    });
    const handle = await provider.connect({
      systemInstruction: 'test',
      tools: [],
      onAudioOut: () => {},
      onTranscript: () => {},
      onToolCall: () => {},
      onError: () => {},
    });
    await handle.sendTextTurn?.('你好');
    await handle.close();

    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).not.toContain('key=');
    expect(calls[0]!.url).not.toContain('AIzaHeaderOnlySecret');
    expect(calls[0]!.headers['x-goog-api-key']).toBe('AIzaHeaderOnlySecret');

    // 明文 HTTP + 非本机 + 密钥必须被拒绝
    const insecureTurn = new TurnAudioVoiceProvider({
      apiKey: 'secret-key',
      baseUrl: 'http://relay.example.com',
      fetchImpl: mockFetch as unknown as typeof fetch,
    });
    await expect(
      insecureTurn.connect({
        systemInstruction: 'test',
        tools: [],
        onAudioOut: () => {},
        onTranscript: () => {},
        onToolCall: () => {},
        onError: () => {},
      })
    ).rejects.toThrow();

    const openaiFetch = vi.fn();
    const insecureOpenAi = new OpenAICompatibleProvider({
      id: 'ep-insecure-test',
      baseUrl: 'http://remote.example.com/v1',
      model: 'gpt-4o-mini',
      apiKey: 'sk-test-secret',
      fetchImpl: openaiFetch as unknown as typeof fetch,
    });
    await expect(
      insecureOpenAi.chat([{ role: 'user', content: 'hi' }])
    ).rejects.toThrow(/HTTPS/);
    expect(openaiFetch).not.toHaveBeenCalled();
  });

  it('P2-20 & P3-3: appUpdater filters unsigned APKs, verifies SHA-256 sums, and falls back on 403/429', async () => {
    const unsignedOnly = [
      {
        name: 'LumiTalk-5.9.1-universal-unsigned.apk',
        browser_download_url:
          'https://github.com/maobukeai/lumitalk/releases/download/v5.9.1/LumiTalk-5.9.1-universal-unsigned.apk',
        size: 50_000_000,
      },
    ];
    expect(pickApkAsset(unsignedOnly)).toBeNull();

    const goodHash = 'a'.repeat(64);
    const badHash = 'b'.repeat(64);
    expect(
      parseSha256SumsForAsset(
        `${goodHash}  LumiTalk-5.9.1-universal.apk\n`,
        'LumiTalk-5.9.1-universal.apk'
      )
    ).toBe(goodHash);

    const deletedSpy = vi.fn();
    const previewSpy = vi.fn(async () => {});
    const asset: ReleaseAssetInfo = {
      name: 'LumiTalk-5.9.1-universal.apk',
      downloadUrl:
        'https://github.com/maobukeai/lumitalk/releases/download/v5.9.1/LumiTalk-5.9.1-universal.apk',
      sizeBytes: 50_000_000,
      contentType: 'application/vnd.android.package-archive',
    };
    const checksumAsset: ReleaseAssetInfo = {
      name: 'SHA256SUMS.txt',
      downloadUrl:
        'https://github.com/maobukeai/lumitalk/releases/download/v5.9.1/SHA256SUMS.txt',
      sizeBytes: 120,
      contentType: 'text/plain',
    };
    const adapter: FileSystemDownloadAdapter = {
      async downloadToCache() {
        return {
          uri: 'file:///cache/LumiTalk-5.9.1-universal.apk',
          sha256: badHash,
          delete: deletedSpy,
          preview: previewSpy,
        };
      },
    };
    const checksumFail = await downloadAndInstallAndroidApk({
      asset,
      checksumAsset,
      fileSystemAdapter: adapter,
      fetchImpl: (async () => ({
        ok: true,
        status: 200,
        text: async () => `${goodHash}  LumiTalk-5.9.1-universal.apk\n`,
      })) as unknown as typeof fetch,
    });
    expect(checksumFail.status).toBe('error');
    expect(deletedSpy).toHaveBeenCalled();
    expect(previewSpy).not.toHaveBeenCalled();

    // 403 限流时尝试 releases/latest 重定向回退
    const rateFallback = await checkForGitHubUpdate({
      currentVersion: '5.9.0',
      fetchImpl: (async (url: string) => {
        if (url.includes('latest.json')) {
          return { ok: false, status: 404, json: async () => ({}) };
        }
        if (url.includes('api.github.com')) {
          return { ok: false, status: 403, json: async () => ({}) };
        }
        return {
          ok: true,
          status: 200,
          url: 'https://github.com/maobukeai/lumitalk/releases/tag/v5.9.1',
          headers: new Headers(),
        };
      }) as unknown as typeof fetch,
    });
    expect(rateFallback.status).toBe('available');
    if (rateFallback.status === 'available') {
      expect(rateFallback.release.version).toBe('5.9.1');
    }
  });

  it('P1-9, P2-4 & P3-8: production __DEV__=false avoids dev proxy; custom voice id preserved; manhuaku & adult video endpoint fallback', () => {
    const g = globalThis as { __DEV__?: boolean; window?: unknown };
    const prevDev = g.__DEV__;
    const prevWin = g.window;
    try {
      g.__DEV__ = false;
      g.window = {
        location: {
          hostname: 'localhost',
          origin: 'http://localhost:4173',
          protocol: 'http:',
        },
      };
      expect(
        resolveComicImageUrlForWeb('https://images.example.com/p1.jpg', { forceProxy: true })
      ).toBe('https://images.example.com/p1.jpg');
    } finally {
      g.__DEV__ = prevDev;
      g.window = prevWin;
    }

    expect(
      resolveGeminiLiveVoiceIdForScenario({
        preferredVoiceName: 'Aoede',
        customVoiceId: 'Zephyr',
        autoMatchRoleVoice: true,
        scenarioRole: '普通对话者',
      })
    ).toBe('Zephyr');

    expect(isMainlandComicProtocol('manhuaku_html')).toBe(true);

    const adultPreset = CURATED_VIDEO_SOURCE_PRESETS.find((p) => p.adult);
    if (adultPreset) {
      const base = adultPreset.catalogUrl.split('?')[0]!;
      expect(
        isAdultCuratedSource({
          catalogUrl: `${base}?ac=list&t=99`,
          mediaKind: 'video',
        })
      ).toBe(true);
    }
  });

  it('P1-5: NativeAudioBridge queues fallback audio chunks sequentially and removes players after finish', () => {
    const players: Array<{
      play: ReturnType<typeof vi.fn>;
      pause: ReturnType<typeof vi.fn>;
      remove: ReturnType<typeof vi.fn>;
      emitFinish: () => void;
    }> = [];

    const bridge = new NativeAudioBridge({
      pcmModule: null,
      audioModule: {
        requestRecordingPermissionsAsync: async () => ({ granted: true }),
        createAudioPlayer: () => {
          let cb: ((status: { didJustFinish?: boolean }) => void) | null = null;
          const player = {
            play: vi.fn(),
            pause: vi.fn(),
            remove: vi.fn(),
            addListener: (
              _evt: string,
              fn: (status: { didJustFinish?: boolean }) => void
            ) => {
              cb = fn;
              return { remove: vi.fn() };
            },
            emitFinish: () => cb?.({ didJustFinish: true }),
          };
          players.push(player);
          return player;
        },
      },
    });

    const pcmChunk = Buffer.from(new Uint8Array(960)).toString('base64');
    bridge.playAudioChunk(pcmChunk);
    bridge.playAudioChunk(pcmChunk);
    bridge.playAudioChunk(pcmChunk);

    // 同时只允许播放 1 个 chunk，防止并发爆音和泄漏
    expect(players).toHaveLength(1);
    expect(players[0]!.play).toHaveBeenCalledTimes(1);

    players[0]!.emitFinish();
    expect(players[0]!.remove).toHaveBeenCalledTimes(1);
    expect(players).toHaveLength(2);

    bridge.interruptPlayback();
    expect(players[1]!.remove).toHaveBeenCalledTimes(1);
  });
});
