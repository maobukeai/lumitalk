import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createAppRuntime,
  getAppRuntime,
  resetAppRuntimeForTests,
  setAppRuntimeForTests,
  type CreateAppRuntimeOptions,
} from '../../src/bootstrap';
import { LocalOfflineCoach } from '../../src/infrastructure/ai/offlineCoach';
import {
  LocalBookSourceStore,
  type BookSourceFetchLike,
} from '../../src/infrastructure/bookSource';
import {
  createNodeSqliteDriver,
  SqliteRepository,
} from '../../src/infrastructure/database/sqliteRepository';
import {
  createMemoryKeyValueStorage,
  LocalEndpointConfigStore,
  MemorySecretStore,
  type KeyValueStorage,
} from '../../src/infrastructure/storage/secretStore';
import { DeviceSpeechVoiceProvider } from '../../src/infrastructure/voice/deviceSpeechVoiceProvider';
import type { AudioBridge } from '../../src/infrastructure/voice/webAudioBridge';
import type {
  VoiceConnectConfig,
  VoiceProvider,
  VoiceSessionHandle,
} from '../../src/ports/voiceProvider';
import {
  LEGACY_BACKUP_READING_STATE_WARNING,
  previewBackupImportSummary,
  resetAppStoreForTests,
  setAppPreferencesStorageForTests,
  useAppStore,
  type BookSourceBookItem,
  type BookSourceCatalog,
} from '../../src/state/useAppStore';
import { seedSampleKnowledgeItems } from '../helpers/sampleBooks';

function createFixedClock(iso = '2026-12-18T10:00:00.000Z'): () => Date {
  return () => new Date(iso);
}

interface TestRuntimeBundle {
  db: DatabaseSync;
  repository: SqliteRepository;
  kvStorage: KeyValueStorage;
  secretStore: MemorySecretStore;
  endpointConfigStore: LocalEndpointConfigStore;
  bookSourceStore: LocalBookSourceStore;
  offlineCoach: LocalOfflineCoach;
}

function setupStoreRuntime(options?: {
  db?: DatabaseSync;
  kvStorage?: KeyValueStorage;
  bookSourceStore?: LocalBookSourceStore;
  bookSourceFetch?: BookSourceFetchLike;
  audioBridge?: AudioBridge | null;
  resolveVoiceProvider?: CreateAppRuntimeOptions['resolveVoiceProvider'];
}): TestRuntimeBundle {
  const db = options?.db ?? new DatabaseSync(':memory:');
  const repository = new SqliteRepository(createNodeSqliteDriver(db));
  const kvStorage = options?.kvStorage ?? createMemoryKeyValueStorage();
  const secretStore = new MemorySecretStore();
  const endpointConfigStore = new LocalEndpointConfigStore({
    storage: kvStorage,
  });
  const bookSourceStore =
    options?.bookSourceStore ??
    new LocalBookSourceStore({
      storage: kvStorage,
    });
  const offlineCoach = new LocalOfflineCoach();

  let seq = 0;
  const runtime = createAppRuntime({
    requireConnectedAI: false, // Legacy offline-provider compatibility fixture.
    platform: 'ios',
    repository,
    secretStore,
    endpointConfigStore,
    bookSourceStore,
    bookSourceFetch: options?.bookSourceFetch,
    defaultBookSource: null,
    offlineCoach,
    audioBridge: options?.audioBridge ?? null,
    clock: createFixedClock(),
    idGenerator: (prefix: string) => {
      seq += 1;
      return `${prefix}-${seq}`;
    },
    resolveVoiceProvider:
      options?.resolveVoiceProvider ??
      (async () => ({
        provider: new DeviceSpeechVoiceProvider({
          offlineCoach,
          speechAdapter: {
            speak: () => undefined,
            stop: () => undefined,
          },
        }),
        endpointId: null,
      })),
  });

  const origInit = runtime.initialize.bind(runtime);
  const patchedRuntime = {
    ...runtime,
    async initialize() {
      await origInit();
      if (!options?.db) {
        const existing = await repository.knowledgeRepo.listItems();
        if (existing.length === 0) {
          await seedSampleKnowledgeItems(repository);
        }
      }
    },
  };

  setAppRuntimeForTests(patchedRuntime);
  return {
    db,
    repository,
    kvStorage,
    secretStore,
    endpointConfigStore,
    bookSourceStore,
    offlineCoach,
  };
}

function createSampleCatalog(
  sourceName: string,
  books: BookSourceBookItem[]
): BookSourceCatalog {
  return {
    schemaVersion: 1,
    sourceName,
    updatedAt: '2026-12-18T08:00:00.000Z',
    basePath: '/books',
    categories: [
      {
        id: 'cat-empathy',
        label: '高情商沟通',
        dimension: 'empathy',
      },
    ],
    books,
  };
}

afterEach(async () => {
  setAppPreferencesStorageForTests(null);
  resetAppStoreForTests();
  await resetAppRuntimeForTests();
});

describe('v4.1 useAppStore 可靠性回归（完整备份恢复、纯滚动防重建、语音一致、选段传递、书源缓存清理）', () => {
  it('1. 先写阅读数据与排版偏好再备份恢复：划线笔记/书签/进度+偏移780/收藏回复/排版 100% 完整恢复并持久化', async () => {
    const bundle = setupStoreRuntime();
    await useAppStore.getState().bootstrap('2026-12-18');

    const book = useAppStore.getState().bookShelf.find((b) => b.totalCards >= 4)!;
    const allCards = book.chapters.flatMap((ch) => ch.cards);
    const firstCard = allCards[0]!;
    const thirdCard = allCards[2]!;
    const thirdChapter = book.chapters.find((ch) =>
      ch.cards.some((c) => c.id === thirdCard.id)
    )!;

    // 写入划线笔记、书签、阅读进度(scrollOffset=780, markRead=true)、收藏回复与 5 项排版偏好
    const addedNote = await useAppStore.getState().addReadingNote({
      bookId: book.id,
      bookTitle: book.title,
      chapterIndex: thirdChapter.chapterIndex,
      chapterTitle: thirdChapter.chapterTitle,
      cardId: thirdCard.id,
      passage: '区分观察与评论，能显著降低对方的防御心理。',
      note: '周会同步项目延期时，先列时间线和阻塞点，不贴能力标签。',
    });
    const bookmarked = await useAppStore
      .getState()
      .toggleBookCardBookmark(book.id, firstCard.id);
    expect(bookmarked).toBe(true);
    await useAppStore.getState().saveBookReadingPosition({
      bookId: book.id,
      cardId: thirdCard.id,
      chapterIndex: thirdChapter.chapterIndex,
      chapterTitle: thirdChapter.chapterTitle,
      scrollOffset: 780,
      markRead: true,
    });
    const favAdded = useAppStore.getState().toggleFavoriteReply({
      source: 'voice',
      topicLabel: '温和拒绝',
      text: '这个方向我很认可，不过这周交付较满，我们下周二下午一起细化好吗？',
      cardId: thirdCard.id,
      rawExcerpt: '委婉排期拒绝模板',
    });
    expect(favAdded).toBe(true);

    await useAppStore.getState().setReaderFontSize(24);
    await useAppStore.getState().toggleReaderNightMode();
    await useAppStore.getState().setReaderLineHeight('relaxed');
    await useAppStore.getState().setReaderFontFamily('serif');
    await useAppStore.getState().setShowGrowthWidgets(false);

    // 导出备份并校验 previewBackupImportSummary
    const exported = await useAppStore.getState().exportBackup();
    const preview = previewBackupImportSummary(exported.json);
    expect(preview.ok).toBe(true);
    expect(preview.hasReadingState).toBe(true);
    expect(preview.readingCounts).toEqual({
      books: 1,
      bookmarks: 1,
      notes: 1,
      favorites: 1,
    });

    // 篡改并清空当前状态与排版偏好
    await useAppStore.getState().deleteReadingNote(addedNote.id);
    await useAppStore.getState().toggleBookCardBookmark(book.id, firstCard.id);
    await useAppStore.getState().saveBookReadingPosition({
      bookId: book.id,
      cardId: firstCard.id,
      chapterIndex: 0,
      chapterTitle: book.chapters[0]!.chapterTitle,
      scrollOffset: 15,
    });
    for (const fav of [...useAppStore.getState().favoriteReplies]) {
      useAppStore.getState().removeFavoriteReply(fav.id);
    }
    await useAppStore.getState().setReaderFontSize(16);
    await useAppStore.getState().toggleReaderNightMode(); // back to false
    await useAppStore.getState().setReaderLineHeight('compact');
    await useAppStore.getState().setReaderFontFamily('sans');
    await useAppStore.getState().setShowGrowthWidgets(true);

    expect(useAppStore.getState().readingNotes).toHaveLength(0);
    expect(useAppStore.getState().favoriteReplies).toHaveLength(0);
    expect(useAppStore.getState().readingProgressByBook[book.id]?.scrollOffset).toBe(15);
    expect(useAppStore.getState().readerFontSize).toBe(16);
    expect(useAppStore.getState().readerNightMode).toBe(false);
    expect(useAppStore.getState().readerLineHeight).toBe('compact');
    expect(useAppStore.getState().readerFontFamily).toBe('sans');
    expect(useAppStore.getState().showGrowthWidgets).toBe(true);

    // 恢复备份
    const restoreRes = await useAppStore.getState().importBackup(exported.json);
    expect(restoreRes.ok).toBe(true);
    if (restoreRes.ok) {
      expect(restoreRes.hasReadingState).toBe(true);
    }

    const restored = useAppStore.getState();
    expect(restored.toast?.message).toBe(
      '已恢复备份中的学习和阅读记录'
    );
    expect(restored.readingNotes).toHaveLength(1);
    expect(restored.readingNotes[0]!.id).toBe(addedNote.id);
    expect(restored.readingNotes[0]!.note).toContain('不贴能力标签');
    expect(restored.readingProgressByBook[book.id]?.cardId).toBe(thirdCard.id);
    expect(restored.readingProgressByBook[book.id]?.scrollOffset).toBe(780);
    expect(restored.readingProgressByBook[book.id]?.bookmarkedCardIds).toEqual([
      firstCard.id,
    ]);
    expect(restored.readingProgressByBook[book.id]?.completedCardIds).toEqual([
      thirdCard.id,
    ]);
    expect(restored.favoriteReplies).toHaveLength(1);
    expect(restored.favoriteReplies[0]!.text).toContain('下周二下午一起细化');
    expect(restored.readerFontSize).toBe(24);
    expect(restored.readerNightMode).toBe(true);
    expect(restored.readerLineHeight).toBe('relaxed');
    expect(restored.readerFontFamily).toBe('serif');
    expect(restored.showGrowthWidgets).toBe(false);
    expect(restored.continueLearning?.book.id).toBe(book.id);
    expect(restored.continueLearning?.card?.id).toBe(thirdCard.id);

    // 模拟页面刷新重建 Store，验证 KV Storage 持久化一致
    resetAppStoreForTests();
    setupStoreRuntime({ db: bundle.db, kvStorage: bundle.kvStorage });
    await useAppStore.getState().bootstrap('2026-12-18');

    const reloaded = useAppStore.getState();
    expect(reloaded.readingNotes).toHaveLength(1);
    expect(reloaded.readingProgressByBook[book.id]?.scrollOffset).toBe(780);
    expect(reloaded.readingProgressByBook[book.id]?.bookmarkedCardIds).toEqual([
      firstCard.id,
    ]);
    expect(reloaded.favoriteReplies).toHaveLength(1);
    expect(reloaded.readerFontSize).toBe(24);
    expect(reloaded.readerNightMode).toBe(true);
    expect(reloaded.readerLineHeight).toBe('relaxed');
    expect(reloaded.readerFontFamily).toBe('serif');
    expect(reloaded.showGrowthWidgets).toBe(false);
  });

  it('2. 旧版无 readingState 备份恢复：返回 hasReadingState=false、给出旧版提示并彻底清空旧数据集阅读残留', async () => {
    const bundle = setupStoreRuntime();
    await useAppStore.getState().bootstrap('2026-12-18');

    const book = useAppStore.getState().bookShelf[0]!;
    const card = book.chapters[0]!.cards[0]!;

    // 构造不含 readingState 的旧版备份 JSON
    const exported = await useAppStore.getState().exportBackup();
    const legacySnapshotObj = JSON.parse(exported.json) as Record<string, unknown>;
    delete legacySnapshotObj.readingState;
    const legacyJson = JSON.stringify(legacySnapshotObj);

    const preview = previewBackupImportSummary(legacyJson);
    expect(preview.ok).toBe(true);
    expect(preview.hasReadingState).toBe(false);
    expect(preview.legacyWarning).toBe(LEGACY_BACKUP_READING_STATE_WARNING);

    // 写入当前设备的阅读进度、书签、笔记与收藏
    await useAppStore.getState().saveBookReadingPosition({
      bookId: book.id,
      cardId: card.id,
      chapterIndex: 1,
      chapterTitle: book.chapters[0]!.chapterTitle,
      scrollOffset: 300,
      markRead: true,
    });
    await useAppStore.getState().toggleBookCardBookmark(book.id, card.id);
    await useAppStore.getState().addReadingNote({
      bookId: book.id,
      bookTitle: book.title,
      chapterIndex: 1,
      chapterTitle: book.chapters[0]!.chapterTitle,
      cardId: card.id,
      passage: '旧残留段落',
      note: '旧残留批注',
    });
    useAppStore.getState().toggleFavoriteReply({
      source: 'advisor',
      topicLabel: '旧残留',
      text: '恢复旧版备份后应被清空',
    });

    const restoreRes = await useAppStore.getState().importBackup(legacyJson);
    expect(restoreRes.ok).toBe(true);
    if (restoreRes.ok) {
      expect(restoreRes.hasReadingState).toBe(false);
      expect(restoreRes.readingState).toBeNull();
    }

    const after = useAppStore.getState();
    expect(after.toast?.message).toBe(
      '旧版备份不含阅读进度/书签/笔记/收藏，11 项成长记录已恢复'
    );
    expect(after.readingProgressByBook).toEqual({});
    expect(after.readingNotes).toEqual([]);
    expect(after.favoriteReplies).toEqual([]);

    // 刷新重建确认 KV Storage 同样无残留
    resetAppStoreForTests();
    setupStoreRuntime({ db: bundle.db, kvStorage: bundle.kvStorage });
    await useAppStore.getState().bootstrap('2026-12-18');
    expect(useAppStore.getState().readingProgressByBook).toEqual({});
    expect(useAppStore.getState().readingNotes).toEqual([]);
    expect(useAppStore.getState().favoriteReplies).toEqual([]);
  });

  it('3. 纯滚动保存不重建 bookShelf 对象引用且不自动标已读，仅显式 markBookCardRead / markRead:true 计入已读', async () => {
    setupStoreRuntime();
    await useAppStore.getState().bootstrap('2026-12-18');

    const book = useAppStore.getState().bookShelf.find((b) => b.totalCards >= 3)!;
    const allCards = book.chapters.flatMap((ch) => ch.cards);
    const card1 = allCards[0]!;
    const card2 = allCards[1]!;
    const ch1 = book.chapters.find((ch) => ch.cards.some((c) => c.id === card1.id))!;
    const ch2 = book.chapters.find((ch) => ch.cards.some((c) => c.id === card2.id))!;

    // 首次打开第 1 节（不传 markRead）
    await useAppStore.getState().saveBookReadingPosition({
      bookId: book.id,
      cardId: card1.id,
      chapterIndex: ch1.chapterIndex,
      chapterTitle: ch1.chapterTitle,
      scrollOffset: 0,
    });
    const shelfAfterOpen = useAppStore.getState().bookShelf;
    expect(useAppStore.getState().readingProgressByBook[book.id]?.completedCardIds).toEqual(
      []
    );

    // 连续纯滚动：bookShelf 引用必须严格保持不变，且 completedCardIds 仍为空
    await useAppStore.getState().saveBookReadingPosition({
      bookId: book.id,
      cardId: card1.id,
      chapterIndex: ch1.chapterIndex,
      chapterTitle: ch1.chapterTitle,
      scrollOffset: 240,
    });
    expect(useAppStore.getState().bookShelf).toBe(shelfAfterOpen);

    await useAppStore.getState().saveBookReadingPosition({
      bookId: book.id,
      cardId: card1.id,
      chapterIndex: ch1.chapterIndex,
      chapterTitle: ch1.chapterTitle,
      scrollOffset: 500,
    });
    expect(useAppStore.getState().bookShelf).toBe(shelfAfterOpen);
    expect(useAppStore.getState().readingProgressByBook[book.id]?.scrollOffset).toBe(500);
    expect(useAppStore.getState().readingProgressByBook[book.id]?.completedCardIds).toEqual(
      []
    );
    expect(useAppStore.getState().getBookById(book.id)?.readCardsCount).toBe(0);

    // 显式 markBookCardRead -> 计入已读并更新 bookShelf
    await useAppStore.getState().markBookCardRead(book.id, card1.id);
    const shelfAfterMarkRead = useAppStore.getState().bookShelf;
    expect(shelfAfterMarkRead).not.toBe(shelfAfterOpen);
    expect(useAppStore.getState().readingProgressByBook[book.id]?.completedCardIds).toEqual([
      card1.id,
    ]);
    expect(useAppStore.getState().getBookById(book.id)?.readCardsCount).toBe(1);

    // 切节并传 markRead: true -> 计入已读并更新 bookShelf
    await useAppStore.getState().saveBookReadingPosition({
      bookId: book.id,
      cardId: card2.id,
      chapterIndex: ch2.chapterIndex,
      chapterTitle: ch2.chapterTitle,
      scrollOffset: 120,
      markRead: true,
    });
    expect(useAppStore.getState().readingProgressByBook[book.id]?.completedCardIds).toEqual(
      [card1.id, card2.id]
    );
    expect(useAppStore.getState().getBookById(book.id)?.readCardsCount).toBe(2);
  });

  it('4. 在线 Live 切 localOnly 卡先停麦切离线（失败回滚不伪装）& 启动清理中切安静文字 0 帧泄漏、0 迟到播放', async () => {
    const sentOnlineChunks: string[] = [];
    const sentOnlineTexts: string[] = [];
    const playedChunks: string[] = [];
    let onlineCloseCount = 0;
    let onlineConnectCount = 0;
    let startCaptureCount = 0;
    let stopCaptureCount = 0;
    let stopPlaybackCount = 0;
    let interruptPlaybackCount = 0;
    const closeGateRef: { current: (() => void) | null } = { current: null };
    const closeEnteredRef: { current: (() => void) | null } = { current: null };
    let blockNextBridgeClose = false;

    const chunkHandlerRef: { current: ((b64: string) => void) | null } = {
      current: null,
    };
    const audioOutCallbackRef: { current: ((b64: string) => void) | null } = {
      current: null,
    };

    const fakeAudioBridge: AudioBridge & { stopPlayback: () => void } = {
      startCapture: async (onAudioChunk) => {
        startCaptureCount += 1;
        chunkHandlerRef.current = onAudioChunk;
        return {
          captureId: startCaptureCount,
          stop: async () => {
            stopCaptureCount += 1;
          },
        };
      },
      stopCapture: async () => {
        stopCaptureCount += 1;
      },
      setMuted: () => undefined,
      playAudioChunk: (pcm24Base64: string) => {
        playedChunks.push(pcm24Base64);
      },
      stopPlayback: () => {
        stopPlaybackCount += 1;
      },
      interruptPlayback: () => {
        interruptPlaybackCount += 1;
      },
      close: async () => {
        if (blockNextBridgeClose) {
          blockNextBridgeClose = false;
          closeEnteredRef.current?.();
          await new Promise<void>((resolve) => {
            closeGateRef.current = resolve;
          });
        }
      },
    };

    const liveProvider: VoiceProvider = {
      transport: 'gemini_live',
      async connect(config: VoiceConnectConfig): Promise<VoiceSessionHandle> {
        onlineConnectCount += 1;
        audioOutCallbackRef.current = config.onAudioOut;
        return {
          transport: 'gemini_live',
          sendAudioChunk: (b64: string) => {
            sentOnlineChunks.push(b64);
          },
          sendTextTurn: async (text: string) => {
            sentOnlineTexts.push(text);
          },
          sendToolResponse: () => undefined,
          interrupt: () => undefined,
          close: async () => {
            onlineCloseCount += 1;
          },
        };
      },
    };

    const bundle = setupStoreRuntime({
      audioBridge: fakeAudioBridge,
      resolveVoiceProvider: async ({ requestedTransport }) => {
        if (requestedTransport === 'device_speech') {
          return {
            provider: new DeviceSpeechVoiceProvider({
              offlineCoach: bundle.offlineCoach,
              speechAdapter: {
                speak: () => undefined,
                stop: () => undefined,
              },
            }),
            endpointId: null,
          };
        }
        return {
          provider: liveProvider,
          endpointId: 'ep-live-v41',
        };
      },
    });
    await useAppStore.getState().bootstrap('2026-12-18');

    const book = useAppStore.getState().bookShelf.find((b) => b.totalCards >= 2)!;
    const allCards = book.chapters.flatMap((ch) => ch.cards);
    const publicCard = allCards[0]!;
    const privateCard = allCards[1]!;
    await useAppStore.getState().setKnowledgeLocalOnly(privateCard.id, true);

    // 场景 4A：启动阶段 audioBridge.close() 挂起期间切安静文字 -> 放行后不进 listening、0 建连、0 音频帧
    blockNextBridgeClose = true;
    const closeEntered = new Promise<void>((resolve) => {
      closeEnteredRef.current = resolve;
    });
    const pendingStart = useAppStore.getState().startVoiceSession({
      voiceMode: 'doc_quiz',
      loadedKnowledgeIds: [publicCard.id],
      transport: 'gemini_live',
      enableMicrophone: true,
    });
    await closeEntered;
    await useAppStore.getState().switchToQuietText('清理期间切安静文字');
    expect(stopPlaybackCount).toBeGreaterThanOrEqual(1);
    closeGateRef.current?.();
    await pendingStart;

    expect(useAppStore.getState().voiceQuietTextMode).toBe(true);
    expect(useAppStore.getState().voiceStatus).not.toBe('listening');
    expect(useAppStore.getState().activeVoiceSessionId).toBeNull();
    expect(useAppStore.getState().voiceMicActive).toBe(false);
    expect(onlineConnectCount).toBe(0);
    expect(startCaptureCount).toBe(0);
    expect(sentOnlineChunks).toHaveLength(0);

    // 切回语音模式并真正连上在线 Live 会话
    useAppStore.getState().switchBackToVoiceFromQuietText();
    expect(useAppStore.getState().voiceQuietTextMode).toBe(false);

    useAppStore.getState().selectKnowledge(publicCard.id);
    await useAppStore.getState().startVoiceSession({
      voiceMode: 'doc_quiz',
      loadedKnowledgeIds: [publicCard.id],
      transport: 'gemini_live',
      enableMicrophone: true,
    });
    expect(useAppStore.getState().voiceStatus).toBe('listening');
    expect(useAppStore.getState().voiceTransport).toBe('gemini_live');
    expect(useAppStore.getState().voiceMicActive).toBe(true);

    // 正常收音与播放
    chunkHandlerRef.current?.('AQIDBA==');
    expect(sentOnlineChunks).toEqual(['AQIDBA==']);
    audioOutCallbackRef.current?.('BwgJCg==');
    expect(playedChunks).toEqual(['BwgJCg==']);

    // 场景 4B：已连接状态下切安静文字 -> 迟到模型音频块绝对不触发播放
    await useAppStore.getState().switchToQuietText('通话中切安静文字');
    audioOutCallbackRef.current?.('CwwNDg==');
    expect(playedChunks).toEqual(['BwgJCg==']);
    expect(useAppStore.getState().voiceStatus).not.toBe('speaking');
    expect(interruptPlaybackCount).toBeGreaterThanOrEqual(1);

    // 切回语音并打开历史 -> 迟到模型音频块同样被屏蔽
    useAppStore.getState().switchBackToVoiceFromQuietText();
    await useAppStore.getState().openHistoryVoiceSession({
      id: 'hist-v41-1',
      voiceMode: 'free_talk',
      transport: 'device_speech',
      endpointId: null,
      status: 'reviewed',
      isDemo: false,
      loadedKnowledgeIds: [],
      citedKnowledgeIds: [],
      transcript: [],
      prosody: null,
      review: null,
      durationSec: 5,
      createdAt: '2026-12-18T08:00:00.000Z',
      updatedAt: '2026-12-18T08:00:05.000Z',
    });
    audioOutCallbackRef.current?.('Dw8PEA==');
    expect(playedChunks).toEqual(['BwgJCg==']);
    useAppStore.getState().closeHistoryVoiceSession();
    await useAppStore.getState().resumeVoiceCapture();

    // 场景 4C：在线 Live 活跃时切到 localOnly 卡 -> 先停旧在线麦关旧 WS，再切离线成功
    const closeCountBeforeSwitch = onlineCloseCount;
    await useAppStore.getState().switchVoiceDocument(privateCard.id);
    expect(onlineCloseCount).toBe(closeCountBeforeSwitch + 1);
    expect(useAppStore.getState().voiceTransport).toBe('device_speech');
    expect(useAppStore.getState().selectedKnowledgeId).toBe(privateCard.id);
    expect(useAppStore.getState().voiceForcedOfflineForLocalOnly).toBe(true);
    expect(useAppStore.getState().voiceLocalOnlyNotice).toBe(
      '本节为「仅本机」。允许本节在线使用后，可以发起 AI 通话。'
    );
    // 旧在线麦回调不再向旧 WS 发送任何音频，发文字也不再走旧在线 WS
    chunkHandlerRef.current?.('ERITFA==');
    await useAppStore.getState().sendVoiceText('仅本机卡片离线练习发言');
    expect(sentOnlineChunks).toEqual(['AQIDBA==']);
    expect(sentOnlineTexts).toEqual([]);

    // 场景 4D：重新开启在线 Live 后切 localOnly 卡，但离线引擎启动失败 -> 回滚 selectedKnowledgeId 且绝不展示假离线提示
    await useAppStore.getState().finishVoiceSession({ preferOfflineReview: true });
    useAppStore.getState().selectKnowledge(publicCard.id);
    await useAppStore.getState().startVoiceSession({
      voiceMode: 'doc_quiz',
      loadedKnowledgeIds: [publicCard.id],
      transport: 'gemini_live',
      enableMicrophone: true,
    });
    expect(useAppStore.getState().selectedKnowledgeId).toBe(publicCard.id);

    const startOfflineSpy = vi
      .spyOn(getAppRuntime().services.voice, 'startVoiceCoachSession')
      .mockRejectedValueOnce(new Error('模拟离线语音引擎不可用'));
    const failedRes = await useAppStore
      .getState()
      .switchVoiceDocument(privateCard.id);
    startOfflineSpy.mockRestore();
    expect(failedRes).toBeNull();
    expect(useAppStore.getState().selectedKnowledgeId).toBe(publicCard.id);
    expect(useAppStore.getState().voiceForcedOfflineForLocalOnly).toBe(false);
    expect(useAppStore.getState().voiceLocalOnlyNotice).toBeNull();
    expect(useAppStore.getState().activeVoiceSessionId).toBeNull();
    expect(useAppStore.getState().voiceTransport).toBeNull();
    expect(useAppStore.getState().voiceStatus).toBe('error');
    // 旧在线 WS 已被彻底关闭，不再接收音频帧
    const chunksAfterFailure = [...sentOnlineChunks];
    chunkHandlerRef.current?.('FRYXGA==');
    expect(sentOnlineChunks).toEqual(chunksAfterFailure);

    // 场景 4E：普通 switchVoiceDocument 失败（不存在的卡片 ID）也绝不污染 selectedKnowledgeId
    await useAppStore.getState().startVoiceSession({
      voiceMode: 'doc_quiz',
      loadedKnowledgeIds: [publicCard.id],
      transport: 'device_speech',
    });
    expect(useAppStore.getState().selectedKnowledgeId).toBe(publicCard.id);
    await expect(
      useAppStore.getState().switchVoiceDocument('non-existent-card-id')
    ).rejects.toThrow();
    expect(useAppStore.getState().selectedKnowledgeId).toBe(publicCard.id);
  });

  it('5. 书源同址换号 / 换鉴权 / 保存失败彻底清理内存目录缓存，绝不复用旧账号缓存', async () => {
    const catalogUserA = createSampleCatalog('账号A私有目录', [
      {
        id: 'book-a',
        code: 'a',
        title: '账号A私密书',
        author: '作者A',
        categoryId: 'cat-empathy',
        dimension: 'empathy',
        format: 'md',
        path: 'a.md',
        sizeBytes: 128,
      },
    ]);
    const catalogUserB = createSampleCatalog('账号B私有目录', [
      {
        id: 'book-b',
        code: 'b',
        title: '账号B私密书',
        author: '作者B',
        categoryId: 'cat-empathy',
        dimension: 'empathy',
        format: 'md',
        path: 'b.md',
        sizeBytes: 128,
      },
    ]);

    const kvStorage = createMemoryKeyValueStorage();
    const bookSourceStore = new LocalBookSourceStore({ storage: kvStorage });
    let failNextSaveSource = false;
    const origSaveSource = bookSourceStore.saveSource.bind(bookSourceStore);
    bookSourceStore.saveSource = async (config) => {
      if (failNextSaveSource) {
        failNextSaveSource = false;
        throw new Error('模拟书源配置写盘失败');
      }
      return origSaveSource(config);
    };

    const fetchImpl: BookSourceFetchLike = async (_url, init) => {
      const headers = new Headers(init?.headers);
      const auth = headers.get('Authorization') ?? '';
      const decoded = auth.startsWith('Basic ')
        ? Buffer.from(auth.slice(6), 'base64').toString('utf8')
        : '';
      if (decoded.startsWith('user-b:')) {
        return new Response(JSON.stringify(catalogUserB), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify(catalogUserA), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    };

    setupStoreRuntime({
      kvStorage,
      bookSourceStore,
      bookSourceFetch: fetchImpl,
    });
    await useAppStore.getState().bootstrap('2026-12-18');

    // 先保存 user-a 并加载目录进内存
    await useAppStore.getState().saveBookSource({
      id: 'src-private',
      name: '我的私有书库',
      catalogUrl: 'https://private.example.com/catalog.json',
      authType: 'basic',
      username: 'user-a',
      secret: 'secret-a',
    });
    await useAppStore.getState().loadBookSourceCatalog('src-private');
    expect(
      useAppStore.getState().bookSourceCatalogs['src-private']?.catalog.sourceName
    ).toBe('账号A私有目录');

    // 同址换号 user-a -> user-b：立即清空内存缓存，不复用 user-a 目录
    await useAppStore.getState().saveBookSource({
      id: 'src-private',
      name: '我的私有书库',
      catalogUrl: 'https://private.example.com/catalog.json',
      authType: 'basic',
      username: 'user-b',
      secret: 'secret-b',
    });
    expect(useAppStore.getState().bookSourceCatalogs['src-private']).toBeUndefined();

    // 重新加载 user-b 目录
    await useAppStore.getState().loadBookSourceCatalog('src-private');
    expect(
      useAppStore.getState().bookSourceCatalogs['src-private']?.catalog.sourceName
    ).toBe('账号B私有目录');

    // 换鉴权/换密但中途写盘抛出错误 -> 依然必须彻底清空内存缓存并同步真实书源列表
    failNextSaveSource = true;
    const failedSave = await useAppStore.getState().saveBookSource({
      id: 'src-private',
      name: '我的私有书库',
      catalogUrl: 'https://private.example.com/catalog.json',
      authType: 'bearer',
      secret: 'bearer-token-new',
    });
    expect(failedSave).toBeNull();
    expect(useAppStore.getState().bookSourceCatalogs['src-private']).toBeUndefined();
    expect(useAppStore.getState().bookSourceError).toContain('模拟书源配置写盘失败');
    expect(
      useAppStore.getState().bookSources.find((s) => s.id === 'src-private')?.username
    ).toBe('user-b');
  });

  it('6. pendingPracticePassage 内存一次性消费不落盘 & setVoiceBookScope 实时同步到 voiceUseCases', async () => {
    const bundle = setupStoreRuntime();
    await useAppStore.getState().bootstrap('2026-12-18');

    const book = useAppStore.getState().bookShelf[0]!;
    const chapter = book.chapters[0]!;
    const card = chapter.cards[0]!;

    // 内存传递选段「用这段练一句」
    useAppStore.getState().setPendingPracticePassage({
      passage: '先说出可被镜头记录的观察，再表达感受与具体请求。',
      bookId: book.id,
      bookTitle: book.title,
      chapterId: chapter.chapterId,
      chapterTitle: chapter.chapterTitle,
      cardId: card.id,
      localOnly: true,
    });
    expect(useAppStore.getState().pendingPracticePassage?.passage).toContain(
      '可被镜头记录的观察'
    );
    expect(useAppStore.getState().pendingPracticePassage?.localOnly).toBe(true);
    expect(useAppStore.getState().pendingPracticePassage?.createdAt).toBeTruthy();

    // 绝不写入备份 JSON
    const backup = await useAppStore.getState().exportBackup();
    expect(backup.json).not.toContain('可被镜头记录的观察');

    // 一次性消费并立即清空
    const consumed = useAppStore.getState().consumePendingPracticePassage();
    expect(consumed?.passage).toContain('可被镜头记录的观察');
    expect(consumed?.cardId).toBe(card.id);
    expect(useAppStore.getState().pendingPracticePassage).toBeNull();
    expect(useAppStore.getState().consumePendingPracticePassage()).toBeNull();

    // 按书章启动语音 -> 默认 book_only 且同步到 voiceUseCases
    await useAppStore.getState().startBookChapterVoicePractice({
      bookId: book.id,
      chapterId: chapter.chapterId,
      cardId: card.id,
      transport: 'device_speech',
    });
    const sessionId = useAppStore.getState().activeVoiceSessionId!;
    expect(sessionId).toBeTruthy();
    expect(useAppStore.getState().voiceBookScope).toBe('book_only');
    expect(
      getAppRuntime().services.voice.getSessionBookScope(sessionId)
    ).toEqual({
      bookScope: 'book_only',
      scopedBookId: book.id,
      scopedChapterId: chapter.chapterId,
    });

    // 动态切为全库 'all' -> 实时同步 voiceUseCases
    useAppStore.getState().setVoiceBookScope('all');
    expect(useAppStore.getState().voiceBookScope).toBe('all');
    expect(
      getAppRuntime().services.voice.getSessionBookScope(sessionId)
    ).toEqual({
      bookScope: 'all',
      scopedBookId: null,
      scopedChapterId: null,
    });

    // 再切回 'book_only' -> 实时恢复限定当前书与章
    useAppStore.getState().setVoiceBookScope('book_only');
    expect(useAppStore.getState().voiceBookScope).toBe('book_only');
    expect(
      getAppRuntime().services.voice.getSessionBookScope(sessionId)
    ).toEqual({
      bookScope: 'book_only',
      scopedBookId: book.id,
      scopedChapterId: chapter.chapterId,
    });

    // 确保未写入任何 pendingPracticePassage 到 KV Storage
    expect(
      await bundle.kvStorage.getItem('lumitalk.v4.pending_practice_passage')
    ).toBeNull();
  });
});
