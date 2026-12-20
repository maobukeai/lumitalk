import { DatabaseSync } from 'node:sqlite';
import { deflateRawSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createAppRuntime,
  resetAppRuntimeForTests,
  setAppRuntimeForTests,
  type CreateAppRuntimeOptions,
} from '../../src/bootstrap';
import { LocalOfflineCoach } from '../../src/infrastructure/ai/offlineCoach';
import {
  createNodeSqliteDriver,
  SqliteRepository,
} from '../../src/infrastructure/database/sqliteRepository';
import {
  createMemoryKeyValueStorage,
  LocalEndpointConfigStore,
  MemorySecretStore,
} from '../../src/infrastructure/storage/secretStore';
import { DeviceSpeechVoiceProvider } from '../../src/infrastructure/voice/deviceSpeechVoiceProvider';
import type {
  VoiceConnectConfig,
  VoiceProvider,
  VoiceSessionHandle,
} from '../../src/ports/voiceProvider';
import {
  BUILTIN_BOOKS,
  LIBRARY_TOPICS,
  resetAppStoreForTests,
  useAppStore,
  type BookChapterSummary,
  type BookShelfItem,
  type ContinueLearningState,
  type LibraryStats,
} from '../../src/state/useAppStore';
import { seedSampleKnowledgeItems } from '../helpers/sampleBooks';

function createFixedClock(iso = '2026-12-17T09:00:00.000Z'): () => Date {
  return () => new Date(iso);
}

interface DisconnectableVoiceHarness {
  provider: VoiceProvider;
  triggerDisconnect: (reason?: string) => void;
  getConnectCount: () => number;
}

function createDisconnectableOfflineProvider(
  offlineCoach: LocalOfflineCoach,
  spokenTexts: string[]
): DisconnectableVoiceHarness {
  const inner = new DeviceSpeechVoiceProvider({
    offlineCoach,
    speechAdapter: {
      speak: (text: string) => {
        spokenTexts.push(text);
      },
      stop: () => undefined,
    },
  });

  let latestOnDisconnect: ((reason?: string) => void) | undefined;
  let connectCount = 0;

  const provider: VoiceProvider = {
    transport: 'device_speech',
    async connect(config: VoiceConnectConfig): Promise<VoiceSessionHandle> {
      connectCount += 1;
      latestOnDisconnect = config.onDisconnect;
      return inner.connect(config);
    },
  };

  return {
    provider,
    triggerDisconnect: (reason = '模拟网络意外中断') => {
      latestOnDisconnect?.(reason);
    },
    getConnectCount: () => connectCount,
  };
}

function setupStoreRuntime(options?: {
  resolveVoiceProvider?: CreateAppRuntimeOptions['resolveVoiceProvider'];
}): { spokenTexts: string[]; repository: SqliteRepository } {
  const db = new DatabaseSync(':memory:');
  const repository = new SqliteRepository(createNodeSqliteDriver(db));
  const secretStore = new MemorySecretStore();
  const endpointConfigStore = new LocalEndpointConfigStore({
    storage: createMemoryKeyValueStorage(),
  });
  const offlineCoach = new LocalOfflineCoach();
  const spokenTexts: string[] = [];

  let seq = 0;
  const runtime = createAppRuntime({
    requireConnectedAI: false, // Legacy offline-provider compatibility fixture.
    platform: 'ios',
    repository,
    secretStore,
    endpointConfigStore,
    offlineCoach,
    audioBridge: null,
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
            speak: (text: string) => {
              spokenTexts.push(text);
            },
            stop: () => undefined,
          },
        }),
        endpointId: null,
      })),
  });

  setAppRuntimeForTests(runtime);
  return { spokenTexts, repository };
}

// ---------------------------------------------------------------------------
// 最小合法 EPUB 二进制样本构造器（用于验证 pickAndParseDocumentFile 透传）
// ---------------------------------------------------------------------------

function writeUint16LE(buf: Uint8Array, offset: number, value: number): void {
  buf[offset] = value & 0xff;
  buf[offset + 1] = (value >>> 8) & 0xff;
}

function writeUint32LE(buf: Uint8Array, offset: number, value: number): void {
  buf[offset] = value & 0xff;
  buf[offset + 1] = (value >>> 8) & 0xff;
  buf[offset + 2] = (value >>> 16) & 0xff;
  buf[offset + 3] = (value >>> 24) & 0xff;
}

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc ^= bytes[i]!;
    for (let b = 0; b < 8; b += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildTestZipBytes(
  entries: Array<{ name: string; content: string; compress?: boolean }>
): Uint8Array {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const rawBytes = encoder.encode(entry.content);
    const useDeflate = entry.compress === true;
    const compBytes = useDeflate
      ? new Uint8Array(deflateRawSync(rawBytes))
      : rawBytes;
    const method = useDeflate ? 8 : 0;
    const checksum = crc32(rawBytes);

    const localHeader = new Uint8Array(30 + nameBytes.length);
    writeUint32LE(localHeader, 0, 0x04034b50);
    writeUint16LE(localHeader, 4, 20);
    writeUint16LE(localHeader, 6, 0x0800);
    writeUint16LE(localHeader, 8, method);
    writeUint32LE(localHeader, 14, checksum);
    writeUint32LE(localHeader, 18, compBytes.length);
    writeUint32LE(localHeader, 22, rawBytes.length);
    writeUint16LE(localHeader, 26, nameBytes.length);
    localHeader.set(nameBytes, 30);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    writeUint32LE(centralHeader, 0, 0x02014b50);
    writeUint16LE(centralHeader, 4, 20);
    writeUint16LE(centralHeader, 6, 20);
    writeUint16LE(centralHeader, 8, 0x0800);
    writeUint16LE(centralHeader, 10, method);
    writeUint32LE(centralHeader, 16, checksum);
    writeUint32LE(centralHeader, 20, compBytes.length);
    writeUint32LE(centralHeader, 24, rawBytes.length);
    writeUint16LE(centralHeader, 28, nameBytes.length);
    writeUint32LE(centralHeader, 42, offset);
    centralHeader.set(nameBytes, 46);

    localParts.push(localHeader, compBytes);
    centralParts.push(centralHeader);
    offset += localHeader.length + compBytes.length;
  }

  const centralSize = centralParts.reduce((sum, p) => sum + p.length, 0);
  const eocd = new Uint8Array(22);
  writeUint32LE(eocd, 0, 0x06054b50);
  writeUint16LE(eocd, 8, entries.length);
  writeUint16LE(eocd, 10, entries.length);
  writeUint32LE(eocd, 12, centralSize);
  writeUint32LE(eocd, 16, offset);

  const out = new Uint8Array(offset + centralSize + eocd.length);
  let cursor = 0;
  for (const part of [...localParts, ...centralParts, eocd]) {
    out.set(part, cursor);
    cursor += part.length;
  }
  return out;
}

function buildTwoChapterEpubBytes(): Uint8Array {
  const containerXml = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`;

  const contentOpf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>深度倾听实战手记</dc:title>
    <dc:creator>林晴测试作者</dc:creator>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="ch1" href="Text/ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch2" href="Text/ch2.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="nav"/>
    <itemref idref="ch1"/>
    <itemref idref="ch2"/>
  </spine>
</package>`;

  const navXhtml = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
  <head><title>目录</title></head>
  <body>
    <nav epub:type="toc">
      <ol>
        <li><a href="Text/ch1.xhtml">第一章 放下预判与全神贯注</a></li>
        <li><a href="Text/ch2.xhtml">第二章 回应情绪与确认理解</a></li>
      </ol>
    </nav>
  </body>
</html>`;

  const ch1LongPara =
    '高质量的倾听从放下急于反驳的冲动开始，先完整接住对方的事实、语气与停顿，不急着下定义或贴标签。'.repeat(
      26
    );
  const ch1Xhtml = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <head><title>第一章 放下预判与全神贯注</title></head>
  <body>
    <h1>第一章 放下预判与全神贯注</h1>
    <p>${ch1LongPara}</p>
    <p>${ch1LongPara}</p>
  </body>
</html>`;

  const ch2Xhtml = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <head><title>第二章 回应情绪与确认理解</title></head>
  <body>
    <h1>第二章 回应情绪与确认理解</h1>
    <p>先用自己的话复述对方此刻的委屈或担忧，再温和确认“我这样理解对吗”，比直接给建议更有温度。</p>
  </body>
</html>`;

  return buildTestZipBytes([
    { name: 'mimetype', content: 'application/epub+zip', compress: false },
    { name: 'META-INF/container.xml', content: containerXml, compress: true },
    { name: 'OEBPS/content.opf', content: contentOpf, compress: true },
    { name: 'OEBPS/nav.xhtml', content: navXhtml, compress: true },
    { name: 'OEBPS/Text/ch1.xhtml', content: ch1Xhtml, compress: true },
    { name: 'OEBPS/Text/ch2.xhtml', content: ch2Xhtml, compress: true },
  ]);
}

afterEach(async () => {
  const g = globalThis as {
    __LUMITALK_DOCUMENT_PICKER__?: unknown;
    __LUMITALK_FILE_SYSTEM__?: unknown;
  };
  delete g.__LUMITALK_DOCUMENT_PICKER__;
  delete g.__LUMITALK_FILE_SYSTEM__;
  resetAppStoreForTests();
  await resetAppRuntimeForTests();
});

describe('v3.0 成长图书馆 Store 响应式接线与回归校验', () => {
  it('1. bootstrap() 默认不再灌入内置书，导入用户书后自动构建书架、有效 continueLearning 与准确 libraryStats', async () => {
    const { repository } = setupStoreRuntime();

    await useAppStore.getState().bootstrap('2026-12-17');
    const emptyState = useAppStore.getState();

    expect(BUILTIN_BOOKS).toHaveLength(0);
    expect(LIBRARY_TOPICS).toHaveLength(6);
    expect(emptyState.initialized).toBe(true);
    expect(emptyState.bookShelf).toHaveLength(0);
    expect(emptyState.libraryStats.totalCards).toBe(0);
    expect(emptyState.libraryStats.totalBooks).toBe(0);
    expect(emptyState.continueLearning).toBeNull();

    await seedSampleKnowledgeItems(repository);
    await useAppStore.getState().refreshAll('2026-12-17');
    const state = useAppStore.getState();

    const shelf: BookShelfItem[] = state.bookShelf;
    const stats: LibraryStats = state.libraryStats;
    const continueState: ContinueLearningState | null = state.continueLearning;

    expect(shelf.length).toBeGreaterThanOrEqual(4);
    expect(shelf.every((b) => b.source === 'user')).toBe(true);

    const totalCardsInShelf = shelf.reduce((sum, b) => sum + b.totalCards, 0);
    expect(totalCardsInShelf).toBe(12);
    expect(stats.totalCards).toBe(12);
    expect(stats.totalBooks).toBe(shelf.length);
    expect(stats.learnedCards).toBe(0);
    expect(stats.bookmarkedCount).toBe(0);

    expect(continueState).not.toBeNull();
    expect(continueState!.chapter).not.toBeNull();
    const firstChapter: BookChapterSummary = continueState!.chapter!;
    expect(firstChapter.chapterId).toBeTruthy();
    expect(continueState!.card).not.toBeNull();

    const nvcBook = state.getBookById('book-nvc');
    expect(nvcBook?.title).toBe('非暴力沟通');
    expect(nvcBook?.chapters).toHaveLength(4);
    expect(state.getBookById('book-does-not-exist')).toBeNull();

    await useAppStore.getState().setKnowledgeFilter({ dimension: 'empathy' });
    expect(useAppStore.getState().knowledgeItems.length).toBe(3);
    expect(useAppStore.getState().bookShelf).toHaveLength(shelf.length);
    expect(useAppStore.getState().libraryStats.totalCards).toBe(12);

    await useAppStore.getState().toggleKnowledgeBookmark('kb-1');
    expect(useAppStore.getState().libraryStats.bookmarkedCount).toBe(1);

    useAppStore.getState().toggleFavoriteReply({
      source: 'voice',
      topicLabel: '高情商沟通',
      text: '我听到你这周压力很大，我们先聊聊最让你卡住的那件事好吗？',
    });
    expect(useAppStore.getState().libraryStats.bookmarkedCount).toBe(2);

    const favId = useAppStore.getState().favoriteReplies[0]!.id;
    useAppStore.getState().removeFavoriteReply(favId);
    expect(useAppStore.getState().libraryStats.bookmarkedCount).toBe(1);
  });

  it('2. markCardStudied 立即更新 lastStudiedCardId 与 continueLearning 指向最近学习的书目', async () => {
    const { repository } = setupStoreRuntime();

    await useAppStore.getState().bootstrap('2026-12-17');
    await seedSampleKnowledgeItems(repository);
    await useAppStore.getState().refreshAll('2026-12-17');
    const initialShelf = useAppStore.getState().bookShelf;

    const targetBook = initialShelf.find((b) => b.id !== initialShelf[0]!.id && b.chapters.length >= 2)!;
    const targetChapter = targetBook.chapters[1]!;
    const targetCard = targetChapter.cards[0]!;

    useAppStore.getState().markCardStudied(targetCard.id);
    const afterMark = useAppStore.getState();

    expect(afterMark.lastStudiedCardId).toBe(targetCard.id);
    expect(afterMark.continueLearning).not.toBeNull();
    expect(afterMark.continueLearning!.book.id).toBe(targetBook.id);
    expect(afterMark.continueLearning!.chapter?.chapterId).toBe(
      targetChapter.chapterId
    );
    expect(afterMark.continueLearning!.card?.id).toBe(targetCard.id);

    await useAppStore.getState().reloadKnowledge();
    expect(useAppStore.getState().continueLearning?.book.id).toBe(
      targetBook.id
    );
  });

  it('3. 通过 store 预览并导入 2 章长文档（含自定义 bookTitle/bookAuthor），bookShelf 新增 1 本用户书且严格显示 2 个真实章节而非 3 章', async () => {
    setupStoreRuntime();

    await useAppStore.getState().bootstrap('2026-12-17');
    expect(useAppStore.getState().bookShelf).toHaveLength(0);

    // 构造 2 章长文档：第一章超过 2400 字（会拆成 2 张学习卡），第二章 1 张学习卡 -> 共 3 张卡但仅 2 个真实章节
    const ch1PartA =
      '在复杂沟通场景下，先说客观观察再讲自身感受，可以避免对方瞬间竖起防御墙，并让讨论聚焦于可协作的行动细节。'.repeat(
        26
      );
    const ch1PartB =
      '把模糊指责转化为具体时间、场景和可验证动作，对方更容易理解你的真实期待，也更愿意配合共同寻找可行方案。'.repeat(
        26
      );
    const twoChapterLongDoc = [
      '# 第一章 打破防御的开场结构',
      '',
      ch1PartA,
      '',
      ch1PartB,
      '',
      '# 第二章 温和而坚定地设边界',
      '',
      '拒绝他人不合理请求时，先肯定对方处境，再清晰说明自己的时间边界与可提供的替代方案，不必过度自责或编造借口。',
    ].join('\n');

    const preview = await useAppStore.getState().previewDocumentImport({
      rawText: twoChapterLongDoc,
      bookTitle: '高效职场沟通笔记',
      bookAuthor: '测试作者林晴',
      bookCoverColor: '#3B6E5C',
      dimension: 'expression',
      preferOffline: true,
    });

    expect(preview.bookTitle).toBe('高效职场沟通笔记');
    expect(preview.bookAuthor).toBe('测试作者林晴');
    expect(preview.bookCoverColor).toBe('#3B6E5C');
    expect(preview.totalRealChapters).toBe(2);
    expect(preview.cards.length).toBeGreaterThanOrEqual(3);

    const committed = await useAppStore.getState().commitDocumentImport({
      cards: preview.cards,
      sourceGroupId: preview.sourceGroupId,
      bookId: preview.bookId,
      bookTitle: '高效职场沟通笔记',
      bookAuthor: '测试作者林晴',
      bookCoverColor: '#3B6E5C',
    });

    expect(committed.createdItems.length).toBe(preview.cards.length);
    expect(committed.bookId).toBe(preview.bookId);

    const afterImport = useAppStore.getState();
    expect(afterImport.bookShelf).toHaveLength(1);
    expect(afterImport.libraryStats.totalBooks).toBe(1);
    expect(afterImport.libraryStats.totalCards).toBe(preview.cards.length);

    const importedBook = afterImport.getBookById(committed.bookId!);
    expect(importedBook).not.toBeNull();
    expect(importedBook!.source).toBe('user');
    expect(importedBook!.title).toBe('高效职场沟通笔记');
    expect(importedBook!.author).toBe('测试作者林晴');
    expect(importedBook!.coverColor).toBe('#3B6E5C');
    // 严格验证：3+ 张拆出的知识卡归并后严格显示 2 个真实章节而非 3 章
    expect(importedBook!.chapters).toHaveLength(2);
    expect(importedBook!.totalCards).toBe(preview.cards.length);
    expect(importedBook!.chapters[0]!.cards.length).toBeGreaterThanOrEqual(2);
    expect(importedBook!.chapters[1]!.cards.length).toBe(1);
  });

  it('4. 通过 store 发起指定《非暴力沟通》第一章语音陪练，正确填充书名/章名/真实情景 openingPrompt，离线首轮不重复，断线可保留上下文续练，结束/切模式安全清理', async () => {
    const offlineCoach = new LocalOfflineCoach();
    const spokenTexts: string[] = [];
    const voiceHarness = createDisconnectableOfflineProvider(
      offlineCoach,
      spokenTexts
    );

    const { repository } = setupStoreRuntime({
      resolveVoiceProvider: async () => ({
        provider: voiceHarness.provider,
        endpointId: null,
      }),
    });

    await useAppStore.getState().bootstrap('2026-12-17');
    await seedSampleKnowledgeItems(repository);
    await useAppStore.getState().refreshAll('2026-12-17');

    await useAppStore.getState().startVoiceSession({
      voiceMode: 'doc_quiz',
      bookId: 'book-nvc',
      chapterId: 'book-nvc-ch-1',
      transport: 'device_speech',
    });

    const activeState = useAppStore.getState();
    expect(activeState.activeVoiceSessionId).toBeTruthy();
    expect(activeState.voiceStatus).toBe('listening');
    expect(activeState.voiceBookId).toBe('book-nvc');
    expect(activeState.voiceBookTitle).toBe('非暴力沟通');
    expect(activeState.voiceChapterId).toBe('book-nvc-ch-1');
    expect(activeState.voiceChapterTitle).toBeTruthy();
    expect(activeState.voiceChapterTitle!.length).toBeGreaterThan(0);

    expect(activeState.voiceOpeningPrompt).toBeTruthy();
    expect(activeState.voiceOpeningPrompt!).toContain('非暴力沟通');

    // 离线模式下首条转写同步呈现开场情景，且绝不重复追加
    expect(activeState.voiceTranscript).toHaveLength(1);
    expect(activeState.voiceTranscript[0]!.role).toBe('assistant');
    expect(activeState.voiceTranscript[0]!.text).toBe(
      activeState.voiceOpeningPrompt
    );

    // 模拟异常断线：interruptedVoiceSession 完整保留 bookId 与 chapterId
    voiceHarness.triggerDisconnect('测试模拟意外断线');
    const disconnectedState = useAppStore.getState();
    expect(disconnectedState.interruptedVoiceSession).not.toBeNull();
    expect(disconnectedState.interruptedVoiceSession!.bookId).toBe('book-nvc');
    expect(disconnectedState.interruptedVoiceSession!.chapterId).toBe(
      'book-nvc-ch-1'
    );
    expect(disconnectedState.interruptedVoiceSession!.bookTitle).toBe(
      '非暴力沟通'
    );

    // 点击「继续上次」恢复原书/原章上下文，且不重复拼接开场白
    await useAppStore.getState().continueInterruptedVoiceSession();
    const resumedState = useAppStore.getState();
    expect(resumedState.activeVoiceSessionId).toBeTruthy();
    expect(resumedState.voiceBookId).toBe('book-nvc');
    expect(resumedState.voiceBookTitle).toBe('非暴力沟通');
    expect(resumedState.voiceChapterId).toBe('book-nvc-ch-1');
    expect(resumedState.voiceChapterTitle).toBeTruthy();
    expect(resumedState.voiceOpeningPrompt).toBeTruthy();
    const openingCountAfterResume = resumedState.voiceTranscript.filter(
      (entry) =>
        entry.role === 'assistant' &&
        entry.text.trim() === resumedState.voiceOpeningPrompt!.trim()
    ).length;
    expect(openingCountAfterResume).toBe(1);

    // 切换模式到 free_talk 时安全清理图书/章节上下文
    await useAppStore.getState().switchVoiceMode('free_talk');
    const afterSwitch = useAppStore.getState();
    expect(afterSwitch.voiceMode).toBe('free_talk');
    expect(afterSwitch.voiceBookId).toBeNull();
    expect(afterSwitch.voiceBookTitle).toBeNull();
    expect(afterSwitch.voiceChapterId).toBeNull();
    expect(afterSwitch.voiceChapterTitle).toBeNull();
    expect(afterSwitch.voiceOpeningPrompt).toBeNull();

    // 再次发起书目陪练并在结束复盘时验证清理
    await useAppStore.getState().startVoiceSession({
      voiceMode: 'doc_quiz',
      bookId: 'book-nvc',
      chapterId: 'book-nvc-ch-1',
      transport: 'device_speech',
    });
    expect(useAppStore.getState().voiceBookTitle).toBe('非暴力沟通');

    await useAppStore.getState().finishVoiceSession({
      preferOfflineReview: true,
    });
    const afterFinish = useAppStore.getState();
    expect(afterFinish.activeVoiceSessionId).toBeNull();
    expect(afterFinish.voiceBookId).toBeNull();
    expect(afterFinish.voiceBookTitle).toBeNull();
    expect(afterFinish.voiceChapterId).toBeNull();
    expect(afterFinish.voiceChapterTitle).toBeNull();
    expect(afterFinish.voiceOpeningPrompt).toBeNull();
  });

  it('5. pickAndParseDocumentFile 完整透传 EPUB 的 format/bookTitle/bookAuthor/totalRealChapters/chapters', async () => {
    setupStoreRuntime();

    const epubBytes = buildTwoChapterEpubBytes();
    const g = globalThis as {
      __LUMITALK_DOCUMENT_PICKER__?: {
        getDocumentAsync: () => Promise<{
          canceled: boolean;
          assets: Array<{ name: string; uri: string; mimeType: string }>;
        }>;
      };
      __LUMITALK_FILE_SYSTEM__?: {
        File: new (uri: string) => { bytes: () => Promise<Uint8Array> };
      };
    };

    g.__LUMITALK_DOCUMENT_PICKER__ = {
      getDocumentAsync: async () => ({
        canceled: false,
        assets: [
          {
            name: 'deep-listening.epub',
            uri: 'file:///mock/deep-listening.epub',
            mimeType: 'application/epub+zip',
          },
        ],
      }),
    };
    g.__LUMITALK_FILE_SYSTEM__ = {
      File: class {
        async bytes() {
          return epubBytes;
        }
      },
    };

    const picked = await useAppStore.getState().pickAndParseDocumentFile();
    expect(picked.status).toBe('picked');
    if (picked.status === 'picked') {
      expect(picked.format).toBe('epub');
      expect(picked.bookTitle).toBe('深度倾听实战手记');
      expect(picked.bookAuthor).toBe('林晴测试作者');
      expect(picked.totalRealChapters).toBe(2);
      expect(Array.isArray(picked.chapters)).toBe(true);
      expect(picked.chapters!.length).toBeGreaterThanOrEqual(2);
    }
  });
});
