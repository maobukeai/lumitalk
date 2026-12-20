import { DatabaseSync } from 'node:sqlite';
import { deflateRawSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import { createAppServices, type AppServices } from '../../src/application';
import {
  AI_QUIZ_BANK,
  BUILTIN_BOOK_MAP,
  BUILTIN_BOOKS,
  BUILTIN_KNOWLEDGE_BASE,
  BUILTIN_KNOWLEDGE_MAP,
  FLAGSHIP_BUILTIN_KNOWLEDGE_IDS,
} from '../../src/content/knowledgeBase';
import {
  buildBookShelf,
  computeProgressPercent,
  isFrontMatterSectionTitle,
  resolveBookPrivacyScope,
  resolveContinueLearning,
} from '../../src/domain/libraryEngine';
import { createBookReaderTtsController } from '../../src/platform/bookReaderTts';
import type { LLMProvider } from '../../src/ports/coach';
import { KnowledgeItemSchema } from '../../src/domain/schemas';
import {
  buildBookChapterPracticeOpener,
  buildVoiceSystemInstruction,
  MAX_DOC_QUIZ_INSTRUCTION_LENGTH,
} from '../../src/domain/voiceSessionEngine';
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
import {
  DeviceSpeechVoiceProvider,
  type DeviceSpeechSessionHandle,
} from '../../src/infrastructure/voice/deviceSpeechVoiceProvider';
import type { KnowledgeItem } from '../../src/domain/types';

function createFixedClock(iso = '2026-12-17T09:00:00.000Z'): () => Date {
  return () => new Date(iso);
}

async function createTestHarness(options?: { skipSeed?: boolean }): Promise<{
  repository: SqliteRepository;
  services: AppServices;
  spokenTexts: string[];
}> {
  const db = new DatabaseSync(':memory:');
  const repository = new SqliteRepository(createNodeSqliteDriver(db));
  await repository.initialize();

  const secretStore = new MemorySecretStore();
  const endpointConfigStore = new LocalEndpointConfigStore({
    storage: createMemoryKeyValueStorage(),
  });
  const offlineCoach = new LocalOfflineCoach();
  const spokenTexts: string[] = [];

  let seq = 0;
  const services = createAppServices({
    repository,
    secretStore,
    endpointConfigStore,
    offlineCoach,
    clock: createFixedClock(),
    idGenerator: (prefix: string) => {
      seq += 1;
      return `${prefix}-${seq}`;
    },
    resolveVoiceProvider: async () => ({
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
    }),
  });

  if (!options?.skipSeed) {
    await services.seed.ensureSeeded();
  }

  return { repository, services, spokenTexts };
}

// ---------------------------------------------------------------------------
// 构造最小合法 ZIP / EPUB 二进制样本工具（纯标准库 zlib）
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

  const totalSize = offset + centralSize + eocd.length;
  const out = new Uint8Array(totalSize);
  let cursor = 0;
  for (const part of [...localParts, ...centralParts, eocd]) {
    out.set(part, cursor);
    cursor += part.length;
  }
  return out;
}

function buildTwoChapterLongEpubSample(): Uint8Array {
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
    <dc:creator>晴语测试作者</dc:creator>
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

  const ch1LongParagraph1 =
    '真正高质量的倾听从放下脑海里急着反驳的草稿开始，先完整听完对方的原话、停顿和语气起伏，而不是刚听两句就给对方贴标签。'.repeat(
      18
    );
  const ch1LongParagraph2 =
    '当对方感受到你没有急着抢话或居高临下讲道理时，大脑防御机制会自动降噪，后续表达会自然敞开真实需求与细节。'.repeat(
      18
    );

  const ch1Xhtml = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <head><title>第一章 放下预判与全神贯注</title></head>
  <body>
    <h1>第一章 放下预判与全神贯注</h1>
    <p>${ch1LongParagraph1}</p>
    <p>${ch1LongParagraph2}</p>
  </body>
</html>`;

  const ch2Xhtml = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <head><title>第二章 回应情绪与确认理解</title></head>
  <body>
    <h1>第二章 回应情绪与确认理解</h1>
    <p>先用自己的话复述对方此刻的委屈或担忧，再轻声确认“我这样理解对吗”，比直接抛出三条建议更能建立长久信任。</p>
    <p>口诀：先接住情绪，再确认事实，最后征询是否需要一起想办法。</p>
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

describe('v3.0 成长图书馆核心业务接线：12 册 192 卡、升级回填、EPUB 真实章节与按章语音陪练', () => {
  it('1. 完整初始化 12 本精选书与 192 个知识点，保留 kb-1..kb-12 并正确绑定书目与章节', async () => {
    expect(BUILTIN_BOOKS).toHaveLength(12);
    expect(BUILTIN_BOOKS.map((b) => b.recommendedOrder)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12,
    ]);
    expect(Object.keys(BUILTIN_BOOK_MAP)).toHaveLength(12);
    expect(BUILTIN_KNOWLEDGE_BASE).toHaveLength(192);
    expect(Object.keys(BUILTIN_KNOWLEDGE_MAP)).toHaveLength(192);
    expect(AI_QUIZ_BANK).toHaveLength(12);

    // 校验 12 张核心锚定卡全部保留并绑定到对应图书与章节
    expect(FLAGSHIP_BUILTIN_KNOWLEDGE_IDS).toHaveLength(12);
    for (const id of FLAGSHIP_BUILTIN_KNOWLEDGE_IDS) {
      const entry = BUILTIN_KNOWLEDGE_MAP[id];
      expect(entry).toBeTruthy();
      expect(entry!.bookId).toBeTruthy();
      expect(BUILTIN_BOOK_MAP[entry!.bookId!]).toBeTruthy();
      expect(entry!.bookTitle).toBe(BUILTIN_BOOK_MAP[entry!.bookId!]!.title);
      expect(entry!.chapterId).toBeTruthy();
      expect(entry!.chapterIndex).toBeGreaterThanOrEqual(1);
      expect(entry!.chapterTitle).toBeTruthy();
      expect(entry!.lifeCase).toBeTruthy();
    }
    expect(BUILTIN_KNOWLEDGE_MAP['kb-1']!.title).toBe('非暴力沟通四要素');
    expect(BUILTIN_KNOWLEDGE_MAP['kb-1']!.bookId).toBe('book-nvc');
    expect(BUILTIN_KNOWLEDGE_MAP['kb-1']!.chapterId).toBe('book-nvc-ch-1');

    const { repository, services } = await createTestHarness({ skipSeed: true });
    try {
      const firstSeed = await services.seed.ensureSeeded();
      expect(firstSeed.seededKnowledgeCount).toBe(192);
      expect(firstSeed.totalKnowledgeCount).toBe(192);

      const items = await services.knowledge.listKnowledge();
      expect(items).toHaveLength(192);

      const shelf = buildBookShelf(items, BUILTIN_BOOKS);
      expect(shelf).toHaveLength(12);
      expect(shelf[0]!.id).toBe('book-nvc');
      expect(shelf[0]!.chapters).toHaveLength(4);
      expect(shelf[0]!.totalCards).toBe(16);
      expect(shelf.reduce((sum, b) => sum + b.totalCards, 0)).toBe(192);

      // 二次调用 seedBuiltinKnowledgeIfNeeded 严格幂等
      const secondSeed = await services.knowledge.seedBuiltinKnowledgeIfNeeded();
      expect(secondSeed.seededKnowledgeCount).toBe(0);
      expect(secondSeed.backfilledKnowledgeCount).toBe(0);
      expect(secondSeed.totalKnowledgeCount).toBe(192);
    } finally {
      await repository.close?.();
    }
  });

  it('2. 老用户库升级回填：保留已有 kb-1 的 mastered/userNote/bookmarked，补齐图书字段与其余 180 张卡', async () => {
    const { repository, services } = await createTestHarness({ skipSeed: true });
    try {
      const legacyTimestamp = '2026-11-20T08:00:00.000Z';
      // 模拟老版本 v2.x 数据库：仅含 kb-1..kb-12 且完全缺少图书/章节/生活案例字段
      const legacyItems: KnowledgeItem[] = FLAGSHIP_BUILTIN_KNOWLEDGE_IDS.map(
        (id) => {
          const builtin = BUILTIN_KNOWLEDGE_MAP[id]!;
          const isKb1 = id === 'kb-1';
          return KnowledgeItemSchema.parse({
            id: builtin.id,
            title: builtin.title,
            dimension: builtin.dimension,
            source: 'builtin',
            sourceLabel: builtin.sourceLabel,
            summary: builtin.summary,
            coreMechanism: builtin.coreMechanism,
            commonPitfall: builtin.commonPitfall,
            mantra: builtin.mantra,
            exampleDialogue: builtin.exampleDialogue,
            userNote: isKb1 ? '老用户的核心复盘批注：绝对不能被升级覆盖！' : '',
            mastery: isKb1 ? 'mastered' : 'new',
            nextReviewAt: isKb1 ? '2026-12-25' : null,
            reviewCount: isKb1 ? 3 : 0,
            bookmarked: isKb1,
            lastReviewedDate: isKb1 ? '2026-12-15' : null,
            createdAt: legacyTimestamp,
            updatedAt: legacyTimestamp,
            // 显式模拟老库无图书结构字段
            bookId: null,
            bookTitle: '',
            bookAuthor: '',
            bookCoverColor: '',
            chapterId: null,
            chapterIndex: 0,
            chapterTitle: '',
            sectionIndex: 0,
            sectionTitle: '',
            lifeCase: '',
          });
        }
      );

      await repository.knowledgeRepo.upsertItems(legacyItems);
      expect(await services.knowledge.listKnowledge()).toHaveLength(12);

      // 执行 v3.0 升级冷启动种子回填
      const upgradeSeed = await services.knowledge.seedBuiltinKnowledgeIfNeeded();
      expect(upgradeSeed.seededKnowledgeCount).toBe(180);
      expect(upgradeSeed.backfilledKnowledgeCount).toBe(12);
      expect(upgradeSeed.totalKnowledgeCount).toBe(192);

      const allAfter = await services.knowledge.listKnowledge();
      expect(allAfter).toHaveLength(192);

      // 核心断言：kb-1 的用户进度与批注 100% 保留，同时图书结构字段与生活案例全部回填
      const upgradedKb1 = await repository.knowledgeRepo.getItem('kb-1');
      expect(upgradedKb1).toBeTruthy();
      expect(upgradedKb1!.mastery).toBe('mastered');
      expect(upgradedKb1!.reviewCount).toBe(3);
      expect(upgradedKb1!.nextReviewAt).toBe('2026-12-25');
      expect(upgradedKb1!.lastReviewedDate).toBe('2026-12-15');
      expect(upgradedKb1!.userNote).toBe(
        '老用户的核心复盘批注：绝对不能被升级覆盖！'
      );
      expect(upgradedKb1!.bookmarked).toBe(true);
      expect(upgradedKb1!.bookId).toBe('book-nvc');
      expect(upgradedKb1!.bookTitle).toBe('非暴力沟通');
      expect(upgradedKb1!.bookAuthor).toContain('马歇尔·卢森堡');
      expect(upgradedKb1!.bookCoverColor).toBe('#C85A28');
      expect(upgradedKb1!.chapterId).toBe('book-nvc-ch-1');
      expect(upgradedKb1!.chapterIndex).toBe(1);
      expect(upgradedKb1!.chapterTitle).toBe('第一章 · 区分观察与评论');
      expect(upgradedKb1!.lifeCase).toBeTruthy();

      // 再次执行应 0 新增 0 回填
      const idempotentSeed = await services.seed.ensureSeeded();
      expect(idempotentSeed.seededKnowledgeCount).toBe(0);
      expect(idempotentSeed.backfilledKnowledgeCount).toBe(0);
    } finally {
      await repository.close?.();
    }
  });

  it('3. 导入 2 章长文档（真实 EPUB 样本）生成 1 本用户书，在 buildBookShelf 中严格显示 2 个真实章节而非 3 章', async () => {
    const { repository, services } = await createTestHarness();
    try {
      const epubBytes = buildTwoChapterLongEpubSample();
      const preview = await services.knowledge.previewDocumentImport({
        fileName: 'deep-listening.epub',
        mimeType: 'application/epub+zip',
        bytes: epubBytes,
        dimension: 'empathy',
        maxCharsPerSection: 1400,
        preferOffline: true,
      });

      expect(preview.bookTitle).toBe('深度倾听实战手记');
      expect(preview.bookAuthor).toBe('晴语测试作者');
      expect(preview.bookId).toMatch(/^book-user-/);
      expect(preview.totalRealChapters).toBe(2);
      expect(preview.cards).toHaveLength(3);

      // 第 1 章超长拆为 2 张卡，但两张卡严格共享 chapterIndex=1 与原书章节标题
      expect(preview.cards[0]!.chapterIndex).toBe(1);
      expect(preview.cards[1]!.chapterIndex).toBe(1);
      expect(preview.cards[0]!.chapterTitle).toBe('第一章 放下预判与全神贯注');
      expect(preview.cards[1]!.chapterTitle).toBe('第一章 放下预判与全神贯注');
      expect(preview.cards[0]!.chapterId).toBe(preview.cards[1]!.chapterId);
      // 第 2 章对应第 3 张卡
      expect(preview.cards[2]!.chapterIndex).toBe(2);
      expect(preview.cards[2]!.chapterTitle).toBe('第二章 回应情绪与确认理解');

      const committed = await services.knowledge.commitDocumentImport({
        cards: preview.cards,
        sourceGroupId: preview.sourceGroupId,
      });
      expect(committed.createdItems).toHaveLength(3);
      expect(
        committed.createdItems.every(
          (item) =>
            item.bookId === preview.bookId &&
            item.bookTitle === '深度倾听实战手记' &&
            item.bookAuthor === '晴语测试作者'
        )
      ).toBe(true);

      const allItems = await services.knowledge.listKnowledge();
      const shelf = buildBookShelf(allItems, BUILTIN_BOOKS);
      const importedBook = shelf.find((b) => b.id === preview.bookId);
      expect(importedBook).toBeTruthy();
      expect(importedBook!.title).toBe('深度倾听实战手记');
      expect(importedBook!.author).toBe('晴语测试作者');
      // 关键验收：在书架中严格呈现 2 个真实章节而非 3 章！
      expect(importedBook!.chapters).toHaveLength(2);
      expect(importedBook!.chapters[0]!.chapterIndex).toBe(1);
      expect(importedBook!.chapters[0]!.chapterTitle).toBe(
        '第一章 放下预判与全神贯注'
      );
      expect(importedBook!.chapters[0]!.cards).toHaveLength(2);
      expect(importedBook!.chapters[1]!.chapterIndex).toBe(2);
      expect(importedBook!.chapters[1]!.chapterTitle).toBe(
        '第二章 回应情绪与确认理解'
      );
      expect(importedBook!.chapters[1]!.cards).toHaveLength(1);
      expect(importedBook!.totalCards).toBe(3);
    } finally {
      await repository.close?.();
    }
  });

  it('4. 指定《非暴力沟通》第一章发起语音陪练：返回放鸽子开场情景、跨书检索溯源与结构化离线闭环回复', async () => {
    const { repository, services, spokenTexts } = await createTestHarness();
    try {
      const transcripts: Array<{ role: 'user' | 'assistant'; text: string }> = [];

      const started = await services.voice.startVoiceCoachSession({
        voiceMode: 'doc_quiz',
        transport: 'device_speech',
        bookId: 'book-nvc',
        chapterId: 'book-nvc-ch-1',
        callbacks: {
          onAudioOut: vi.fn(),
          onTranscript: (role, text) => {
            transcripts.push({ role, text });
          },
          onError: vi.fn(),
        },
      });

      // 4.1 验证书目/章节元数据、开场情景提示（含好友放鸽子场景）与 systemInstruction
      expect(started.bookTitle).toBe('非暴力沟通');
      expect(started.chapterTitle).toBe('第一章 · 区分观察与评论');
      expect(started.openingPrompt).toBeTruthy();
      expect(started.openingPrompt!).toContain('《非暴力沟通》');
      expect(started.openingPrompt!).toContain('第一章');
      expect(started.openingPrompt!).toContain('放你鸽子');
      expect(started.loadedKnowledge.length).toBe(4);
      expect(started.loadedKnowledge.map((c) => c.id)).toContain('kb-1');

      expect(started.systemInstruction.length).toBeLessThanOrEqual(
        MAX_DOC_QUIZ_INSTRUCTION_LENGTH
      );
      expect(started.systemInstruction).toContain('《非暴力沟通》');
      expect(started.systemInstruction).toContain('📖 关联知识');
      expect(started.systemInstruction).toContain(
        '🎙️ 现在换你用自己的方式再说一次'
      );

      // 开场白自动推送至语音转写与本机播报
      expect(transcripts[0]?.role).toBe('assistant');
      expect(transcripts[0]?.text).toContain('放你鸽子');
      expect(spokenTexts[0]).toContain('放你鸽子');

      // 4.2 离线按章实战首轮回应：包含避坑提醒、自然示范、关联知识引用与重说引导
      const deviceHandle = started.handle as DeviceSpeechSessionHandle;
      const offlineReply = await deviceHandle.submitSpokenText(
        '你怎么总是放我鸽子，根本不重视我们约好的时间！'
      );
      expect(offlineReply).toContain('避坑提醒');
      expect(offlineReply).toContain('示范');
      expect(offlineReply).toContain('📖 关联知识：《非暴力沟通》');
      expect(offlineReply).toContain('第一章 · 区分观察与评论');
      expect(offlineReply).toContain('🎙️ 现在换你用自己的方式再说一次');

      // 4.3 search_knowledge_base 跨书检索溯源字段校验
      const searchResult = await services.voice.handleVoiceToolCall(
        {
          id: 'tool-nvc-search',
          name: 'search_knowledge_base',
          args: { query: '非暴力沟通四要素', limit: 3 },
        },
        { sessionId: started.session.id }
      );
      expect(searchResult.ok).toBe(true);
      const items = (searchResult.response.items ?? []) as Array<
        Record<string, unknown>
      >;
      expect(items.length).toBeGreaterThanOrEqual(1);
      const topHit = items[0]!;
      expect(topHit.id).toBe('kb-1');
      expect(topHit.bookId).toBe('book-nvc');
      expect(topHit.bookTitle).toBe('非暴力沟通');
      expect(topHit.chapterIndex).toBe(1);
      expect(topHit.chapterTitle).toBe('第一章 · 区分观察与评论');
      expect(String(topHit.lifeCase)).toContain('林夏');
      expect(topHit.citationLabel).toBe(
        '《非暴力沟通》· 第一章 · 区分观察与评论 · 非暴力沟通四要素'
      );

      await started.handle.close();

      // 4.4 纯函数 buildBookChapterPracticeOpener 与 free_talk systemInstruction 校验
      const opener = buildBookChapterPracticeOpener({
        bookTitle: '关键对话',
        chapterTitle: '第一章 · 识别信号与稳住情绪',
        practiceScenario: '同事在会议室突然提高音量质疑你的排期。',
        targetCards: started.loadedKnowledge,
      });
      expect(opener).toContain('《关键对话》· 第一章 · 识别信号与稳住情绪');
      expect(opener).toContain('直接开口说说看');

      const freeTalkInstruction = buildVoiceSystemInstruction(
        'free_talk',
        started.loadedKnowledge,
        false,
        {
          transport: 'gemini_live',
          bookTitle: '非暴力沟通',
          chapterTitle: '第一章 · 区分观察与评论',
          practiceScenario: '朋友连续两次放你鸽子，临时发语音道歉想改期。',
          chapterCards: started.loadedKnowledge,
        }
      );
      expect(freeTalkInstruction).toContain('【指定书目章节实战陪练】');
      expect(freeTalkInstruction).toContain('📖 关联知识：《非暴力沟通》');
      expect(freeTalkInstruction).toContain('🎙️ 现在换你用自己的方式再说一次');

      // 4.5 离线全库军师 (kb_rag) 跨书检索回复包含《书名》· 章节溯源
      const ragStarted = await services.voice.startVoiceCoachSession({
        voiceMode: 'kb_rag',
        transport: 'device_speech',
        callbacks: {
          onAudioOut: vi.fn(),
          onTranscript: vi.fn(),
          onError: vi.fn(),
        },
      });
      const ragHandle = ragStarted.handle as DeviceSpeechSessionHandle;
      const ragReply = await ragHandle.submitSpokenText(
        '请讲讲《PREP 清晰表达模型》怎么用'
      );
      expect(ragReply).toContain('《金字塔原理》');
      expect(ragReply).toContain('📖 关联知识：《金字塔原理》');
      await ragStarted.handle.close();
    } finally {
      await repository.close?.();
    }
  });

  it('5. [v4.0] 阅读进度与答题掌握度拆分（249/250=99%、单节答错掌握度=0%、readingProgressMap 独立续读）+ 混合权限分级 + 跳过版权页推荐', () => {
    const baseTime = '2026-12-17T09:00:00.000Z';
    const makeCard = (
      overrides: Partial<KnowledgeItem> & { id: string; title: string }
    ): KnowledgeItem =>
      KnowledgeItemSchema.parse({
        id: overrides.id,
        title: overrides.title,
        dimension: overrides.dimension ?? 'empathy',
        source: overrides.source ?? 'user',
        sourceLabel: overrides.sourceLabel ?? '导入图书',
        summary: overrides.summary ?? '核心摘要',
        coreMechanism: overrides.coreMechanism ?? '核心原理',
        commonPitfall: overrides.commonPitfall ?? '常见误区',
        mantra: overrides.mantra ?? '一句口诀',
        exampleDialogue: overrides.exampleDialogue ?? '示范对话',
        userNote: overrides.userNote ?? '',
        mastery: overrides.mastery ?? 'new',
        nextReviewAt: overrides.nextReviewAt ?? null,
        reviewCount: overrides.reviewCount ?? 0,
        bookmarked: overrides.bookmarked ?? false,
        createdAt: overrides.createdAt ?? baseTime,
        updatedAt: overrides.updatedAt ?? baseTime,
        bookId: overrides.bookId ?? 'book-test',
        bookTitle: overrides.bookTitle ?? '测试书目',
        chapterId: overrides.chapterId ?? 'book-test-ch-1',
        chapterIndex: overrides.chapterIndex ?? 1,
        chapterTitle: overrides.chapterTitle ?? '第一章 · 正文',
        sectionIndex: overrides.sectionIndex ?? 1,
        sectionTitle: overrides.sectionTitle ?? overrides.title,
        localOnly: overrides.localOnly ?? false,
      });

    // 5.1 防虚高公式：249 / 250 必须严格等于 99，绝不四舍五入为 100
    expect(computeProgressPercent(249, 250)).toBe(99);
    expect(computeProgressPercent(250, 250)).toBe(100);
    expect(computeProgressPercent(0, 250)).toBe(0);

    const book250Cards: KnowledgeItem[] = Array.from({ length: 250 }, (_, i) =>
      makeCard({
        id: `book250-card-${i + 1}`,
        title: `第 ${i + 1} 节核心表达`,
        bookId: 'book-250',
        bookTitle: '沟通百科全书',
        chapterId: `book-250-ch-${i + 1}`,
        chapterIndex: i + 1,
        chapterTitle: `第 ${i + 1} 章`,
        sectionIndex: i + 1,
        mastery: i < 249 ? 'mastered' : 'new',
      })
    );
    const completed249Ids = book250Cards.slice(0, 249).map((c) => c.id);

    // 5.2 单节书答错（mastery = 'learning'）：掌握度必须为 0%，progressPercent 也绝不显示 100%
    const singleWrongCard = makeCard({
      id: 'book-single-card-1',
      title: '单节实战沟通',
      bookId: 'book-single-wrong',
      bookTitle: '一页沟通法',
      chapterId: 'book-single-wrong-ch-1',
      chapterIndex: 1,
      chapterTitle: '第一章 · 单节',
      mastery: 'learning',
    });

    // 5.3 混合权限书（1 节私有 + 2 节公开）+ 前置版权页/目录页
    const mixedBookCards: KnowledgeItem[] = [
      makeCard({
        id: 'book-mix-copyright',
        title: '版权信息',
        bookId: 'book-mixed-front',
        bookTitle: '深层对话指南',
        chapterId: 'book-mixed-front-ch-1',
        chapterIndex: 1,
        chapterTitle: '版权信息',
        sectionIndex: 1,
        sectionTitle: '版权页',
        mastery: 'new',
        localOnly: false,
      }),
      makeCard({
        id: 'book-mix-toc',
        title: '目录',
        bookId: 'book-mixed-front',
        bookTitle: '深层对话指南',
        chapterId: 'book-mixed-front-ch-2',
        chapterIndex: 2,
        chapterTitle: '目录',
        sectionIndex: 2,
        sectionTitle: '目录',
        mastery: 'new',
        localOnly: false,
      }),
      makeCard({
        id: 'book-mix-body-1',
        title: '建立对话安全感',
        bookId: 'book-mixed-front',
        bookTitle: '深层对话指南',
        chapterId: 'book-mixed-front-ch-3',
        chapterIndex: 3,
        chapterTitle: '第一章 · 建立对话安全感',
        sectionIndex: 3,
        sectionTitle: '第一章 · 建立对话安全感',
        mastery: 'new',
        localOnly: false,
      }),
      makeCard({
        id: 'book-mix-body-2',
        title: '私密复盘章节',
        bookId: 'book-mixed-front',
        bookTitle: '深层对话指南',
        chapterId: 'book-mixed-front-ch-4',
        chapterIndex: 4,
        chapterTitle: '第二章 · 私密复盘',
        sectionIndex: 4,
        sectionTitle: '第二章 · 私密复盘',
        mastery: 'new',
        localOnly: true,
      }),
    ];

    expect(isFrontMatterSectionTitle('版权信息')).toBe(true);
    expect(isFrontMatterSectionTitle('版权页')).toBe(true);
    expect(isFrontMatterSectionTitle('目录')).toBe(true);
    expect(isFrontMatterSectionTitle('扉页')).toBe(true);
    expect(isFrontMatterSectionTitle('封底')).toBe(true);
    expect(isFrontMatterSectionTitle('书名页')).toBe(true);
    expect(isFrontMatterSectionTitle('内容简介')).toBe(true);
    expect(isFrontMatterSectionTitle('第一章 · 区分观察与评论')).toBe(false);

    expect(resolveBookPrivacyScope(mixedBookCards)).toEqual({
      scope: 'partial_local',
      localOnlyCount: 1,
      totalCount: 4,
    });

    const readingProgressMap = {
      'book-250': {
        cardId: 'book250-card-250',
        completedCardIds: completed249Ids,
      },
      'book-mixed-front': {
        cardId: 'book-mix-body-2',
        completedCardIds: ['book-mix-body-1'],
      },
    };

    const shelf = buildBookShelf(
      [...book250Cards, singleWrongCard, ...mixedBookCards],
      undefined,
      readingProgressMap
    );

    const book250 = shelf.find((b) => b.id === 'book-250')!;
    expect(book250.readCardsCount).toBe(249);
    expect(book250.readProgressPercent).toBe(99);
    expect(book250.masteredCards).toBe(249);
    expect(book250.masteryPercent).toBe(99);
    expect(book250.progressPercent).toBe(99);

    const singleWrongBook = shelf.find((b) => b.id === 'book-single-wrong')!;
    expect(singleWrongBook.masteredCards).toBe(0);
    expect(singleWrongBook.masteryPercent).toBe(0);
    expect(singleWrongBook.progressPercent).toBe(0);

    const mixedBook = shelf.find((b) => b.id === 'book-mixed-front')!;
    // 混合权限书绝不全书标 localOnly，应为 partial_local
    expect(mixedBook.localOnly).toBe(false);
    expect(mixedBook.privacyScope).toBe('partial_local');
    expect(mixedBook.localOnlyCount).toBe(1);
    // 版权页与目录仍保留在 chapters 中供阅读
    expect(mixedBook.chapters.map((ch) => ch.chapterTitle)).toContain('版权信息');
    expect(mixedBook.chapters.map((ch) => ch.chapterTitle)).toContain('目录');
    // 默认练习推荐卡自动跳过版权信息与目录，选中正文首卡
    expect(mixedBook.practiceCard?.id).toBe('book-mix-body-1');
    // 续读目标卡优先续读用户真实读到的 readingProgressMap[bookId].cardId，与下一张练习卡彻底拆分
    expect(mixedBook.readingContinueCard?.id).toBe('book-mix-body-2');
    expect(mixedBook.continueCard?.id).toBe('book-mix-body-2');
    expect(mixedBook.readCardsCount).toBe(1);
    expect(mixedBook.readProgressPercent).toBe(25);

    const continueRes = resolveContinueLearning(
      [mixedBook],
      'book-mix-body-1',
      readingProgressMap
    );
    expect(continueRes?.card?.id).toBe('book-mix-body-2');
  });

  it('6. [v4.0] 长章选第 2 节精准聚焦第 2 节开场 + 55 章大书指定第 55 章卡片不丢失 + 离线切书/切模式不沿用旧书名', async () => {
    const { repository, services } = await createTestHarness();
    try {
      const now = '2026-12-17T09:00:00.000Z';
      // 6.1 构造长章两节（同一 chapterId，不同小节卡）
      const sec1 = KnowledgeItemSchema.parse({
        id: 'kb-long-sec-1',
        title: '长章第 1 节 · 铺垫倾听',
        dimension: 'empathy',
        source: 'user',
        sourceLabel: '深度倾听手记',
        bookId: 'book-long-ch',
        bookTitle: '深度倾听手记',
        chapterId: 'book-long-ch-1',
        chapterIndex: 1,
        chapterTitle: '第一章 · 完整倾听框架',
        sectionIndex: 1,
        sectionTitle: '第一章 · 完整倾听框架（1/2）',
        summary: '第 1 节强调安静听完不打断',
        coreMechanism: '减少预判打断',
        commonPitfall: '刚听两句就给建议',
        mantra: '先完整听完三秒停顿',
        exampleDialogue: '你继续说，我在认真听。',
        userNote: '',
        mastery: 'new',
        nextReviewAt: null,
        reviewCount: 0,
        bookmarked: false,
        createdAt: now,
        updatedAt: now,
      });
      const sec2 = KnowledgeItemSchema.parse({
        id: 'kb-long-sec-2',
        title: '长章第 2 节 · 情绪复述确认',
        dimension: 'empathy',
        source: 'user',
        sourceLabel: '深度倾听手记',
        bookId: 'book-long-ch',
        bookTitle: '深度倾听手记',
        chapterId: 'book-long-ch-1',
        chapterIndex: 1,
        chapterTitle: '第一章 · 完整倾听框架',
        sectionIndex: 2,
        sectionTitle: '第一章 · 完整倾听框架（2/2）',
        summary: '第 2 节强调复述对方情绪并轻声确认',
        coreMechanism: '情绪镜像降低防御',
        commonPitfall: '只复述逻辑忽略委屈情绪',
        mantra: '先接情绪再确认理解',
        exampleDialogue: '听起来你今天特别委屈，我这样理解对吗？',
        lifeCase: '同事加班方案被临时推翻后向你倾诉挫败感。',
        userNote: '',
        mastery: 'new',
        nextReviewAt: null,
        reviewCount: 0,
        bookmarked: false,
        createdAt: now,
        updatedAt: now,
      });

      // 6.2 构造 55 章大书，检验第 55 章末章卡不会被前 50 张截断丢弃
      const bigBookCards: KnowledgeItem[] = Array.from(
        { length: 55 },
        (_, idx) =>
          KnowledgeItemSchema.parse({
            id: `kb-big55-ch-${idx + 1}`,
            title: `第 ${idx + 1} 章核心主题${idx === 54 ? '·终极收官复盘' : ''}`,
            dimension: 'expression',
            source: 'user',
            sourceLabel: '大部头表达全集',
            bookId: 'book-big-55',
            bookTitle: '大部头表达全集',
            chapterId: `book-big-55-ch-${idx + 1}`,
            chapterIndex: idx + 1,
            chapterTitle: `第 ${idx + 1} 章`,
            sectionIndex: idx + 1,
            sectionTitle: `第 ${idx + 1} 章`,
            summary: `第 ${idx + 1} 章摘要说明`,
            coreMechanism: `第 ${idx + 1} 章原理`,
            commonPitfall: '避免冗长跑题',
            mantra: `第 ${idx + 1} 章口诀`,
            exampleDialogue: `第 ${idx + 1} 章示范句`,
            userNote: '',
            mastery: 'new',
            nextReviewAt: null,
            reviewCount: 0,
            bookmarked: false,
            createdAt: now,
            updatedAt: now,
          })
      );

      await repository.knowledgeRepo.upsertItems([sec1, sec2, ...bigBookCards]);

      // 验证长章选第 2 节精准开场：focusKnowledgeId 排第 1 位，openingPrompt 与 systemInstruction 主聚焦第 2 节
      const longChSession = await services.voice.startVoiceCoachSession({
        voiceMode: 'doc_quiz',
        transport: 'device_speech',
        bookId: 'book-long-ch',
        chapterId: 'book-long-ch-1',
        focusKnowledgeId: sec2.id,
        callbacks: {
          onAudioOut: vi.fn(),
          onTranscript: vi.fn(),
          onError: vi.fn(),
        },
      });
      expect(longChSession.session.loadedKnowledgeIds[0]).toBe(sec2.id);
      expect(longChSession.loadedKnowledge[0]?.id).toBe(sec2.id);
      expect(longChSession.openingPrompt).toContain('长章第 2 节');
      expect(longChSession.systemInstruction).toContain(`ID=${sec2.id}`);
      expect(longChSession.systemInstruction).toContain('情绪复述确认');
      await longChSession.handle.close();

      // 验证 55 章大书按整书指定第 55 章卡片：第 55 章卡必在 loadedKnowledgeIds 第 1 位且不被 50 张上限截断
      const ch55Session = await services.voice.startVoiceCoachSession({
        voiceMode: 'doc_quiz',
        transport: 'device_speech',
        bookId: 'book-big-55',
        cardId: 'kb-big55-ch-55',
        callbacks: {
          onAudioOut: vi.fn(),
          onTranscript: vi.fn(),
          onError: vi.fn(),
        },
      });
      expect(ch55Session.session.loadedKnowledgeIds[0]).toBe('kb-big55-ch-55');
      expect(ch55Session.loadedKnowledge.map((c) => c.id)).toContain(
        'kb-big55-ch-55'
      );
      expect(ch55Session.loadedKnowledge.length).toBeLessThanOrEqual(50);
      expect(ch55Session.systemInstruction).toContain('终极收官复盘');
      await ch55Session.handle.close();

      // 验证离线切书/切模式绝不沿用上一本书的书名
      const bookASession = await services.voice.startVoiceCoachSession({
        voiceMode: 'doc_quiz',
        transport: 'device_speech',
        bookId: 'book-long-ch',
        chapterId: 'book-long-ch-1',
        callbacks: {
          onAudioOut: vi.fn(),
          onTranscript: vi.fn(),
          onError: vi.fn(),
        },
      });
      const deviceHandle = bookASession.handle as DeviceSpeechSessionHandle;
      const replyBookA = await deviceHandle.submitSpokenText('我刚才有点急着打断他了');
      expect(replyBookA).toContain('《深度倾听手记》');

      // 切换到另一本书《大部头表达全集》的第 55 章卡片
      await services.voice.switchSessionDocument(
        bookASession.session.id,
        'kb-big55-ch-55',
        bookASession.handle
      );
      const replyBookB = await deviceHandle.submitSpokenText('我想先说结论再展开');
      expect(replyBookB).toContain('《大部头表达全集》');
      expect(replyBookB).not.toContain('深度倾听手记');

      // 切换到 free_talk 模式后彻底清除旧书名
      await services.voice.switchVoiceMode({
        sessionId: bookASession.session.id,
        nextMode: 'free_talk',
        handle: bookASession.handle,
      });
      const replyFreeTalk = await deviceHandle.submitSpokenText('今天下班有点累');
      expect(replyFreeTalk).not.toContain('大部头表达全集');
      expect(replyFreeTalk).not.toContain('深度倾听手记');
      await bookASession.handle.close();
    } finally {
      await repository.close?.();
    }
  });

  it('7. [v4.0] previewDocumentImport 返回 estimatedAiCalls + distillSingleChapter 按章单次精炼 + askAboutBookPassage 跨书对比并过滤 localOnly 书', async () => {
    const db = new DatabaseSync(':memory:');
    const repository = new SqliteRepository(createNodeSqliteDriver(db));
    await repository.initialize();

    const secretStore = new MemorySecretStore();
    const endpointConfigStore = new LocalEndpointConfigStore({
      storage: createMemoryKeyValueStorage(),
    });
    const offlineCoach = new LocalOfflineCoach();

    const generateStructuredCalls: string[] = [];
    const chatMessagesLog: string[] = [];
    const mockLlm: LLMProvider = {
      id: 'ep-v4-mock',
      chat: vi.fn(async (messages: ReadonlyArray<{ content: string }>) => {
        chatMessagesLog.push(messages.map((m) => m.content).join('\n'));
        return '【AI 跨书精解】结合当前选段与《关键对话》等跨书观点，建议先稳住对话安全感，再陈述事实。';
      }),
      generateStructured: vi.fn(async (messages: ReadonlyArray<{ content: string }>) => {
        generateStructuredCalls.push(messages.map((m) => m.content).join('\n'));
        return {
          title: 'AI 精炼后的第 2 章核心卡',
          dimension: 'empathy' as const,
          sourceLabel: '深度倾听实战手记',
          summary: 'AI 精炼摘要：先接住情绪再确认事实。',
          coreMechanism: '情绪被看见后防御显著下降。',
          commonPitfall: '避免上来就讲大道理。',
          mantra: '先共情，再确认，后给方案。',
          exampleDialogue: '听起来你今天确实不容易，需要我先陪你理理思路吗？',
        };
      }) as unknown as LLMProvider['generateStructured'],
      testConnection: async () => ({ ok: true, latencyMs: 5, message: 'ok' }),
    };

    let seq = 0;
    const services = createAppServices({
      repository,
      secretStore,
      endpointConfigStore,
      offlineCoach,
      clock: createFixedClock(),
      idGenerator: (prefix: string) => {
        seq += 1;
        return `${prefix}-${seq}`;
      },
      createLLMProvider: () => mockLlm,
    });

    try {
      await services.seed.ensureSeeded();
      await endpointConfigStore.saveEndpoint({
        id: 'ep-v4-text',
        providerId: 'deepseek',
        name: 'DeepSeek',
        baseUrl: 'https://api.deepseek.com/v1',
        model: 'deepseek-chat',
        requiresApiKey: true,
        isActive: true,
        capabilities: ['text'],
        updatedAt: '2026-12-17T09:00:00.000Z',
      });
      await secretStore.setApiKey('ep-v4-text', 'sk-v4-distill-key');

      // 7.1 导入 2 章 3 卡 EPUB（默认 preferOffline=true 零成本上架，同时准确给出 estimatedAiCalls=3）
      const preview = await services.knowledge.previewDocumentImport({
        fileName: 'deep-listening.epub',
        mimeType: 'application/epub+zip',
        bytes: buildTwoChapterLongEpubSample(),
        dimension: 'empathy',
        maxCharsPerSection: 1400,
        preferOffline: true,
      });
      expect(preview.cards).toHaveLength(3);
      expect(preview.estimatedAiCalls).toBe(3);
      expect(generateStructuredCalls).toHaveLength(0);

      const committed = await services.knowledge.commitDocumentImport({
        cards: preview.cards,
        sourceGroupId: preview.sourceGroupId,
      });
      const ch2Card = committed.createdItems.find((c) => c.chapterIndex === 2)!;
      expect(ch2Card).toBeTruthy();

      // 7.2 按章按需精炼：仅精炼第 2 章（只发 1 次调用，绝不重跑整本书的 3 张卡）
      const distilled = await services.knowledge.distillSingleChapter({
        bookId: preview.bookId,
        chapterId: ch2Card.chapterId!,
      });
      expect(distilled.usedOnlineModel).toBe(true);
      expect(distilled.updatedItems).toHaveLength(1);
      expect(generateStructuredCalls).toHaveLength(1);
      expect(distilled.updatedItems[0]!.summary).toContain('AI 精炼摘要');

      // 7.3 注入一本高度相关的 localOnly 私有书，验证 askAboutBookPassage 返回跨书对比且严格过滤该私有书
      await repository.knowledgeRepo.upsertItem(
        KnowledgeItemSchema.parse({
          id: 'kb-secret-cross-filter',
          title: '绝密私有观察与评判复盘',
          dimension: 'empathy',
          source: 'user',
          sourceLabel: '绝密私藏书',
          bookId: 'book-secret-cross',
          bookTitle: '绝密私藏书',
          chapterId: 'book-secret-cross-ch-1',
          chapterIndex: 1,
          chapterTitle: '第一章 · 绝密观察',
          summary: '绝密非暴力沟通观察感受需要请求私密笔记',
          coreMechanism: '绝密机制',
          commonPitfall: '绝密误区',
          mantra: '绝密观察感受口诀',
          exampleDialogue: '绝密示范',
          userNote: '',
          mastery: 'new',
          nextReviewAt: null,
          reviewCount: 0,
          bookmarked: false,
          localOnly: true,
          createdAt: '2026-12-17T09:00:00.000Z',
          updatedAt: '2026-12-17T09:00:00.000Z',
        })
      );

      const askRes = await services.knowledge.askAboutBookPassage({
        passage:
          '在沟通冲突中，先稳住安全感并区分客观观察与主观评判，再表达真实感受和清晰请求。',
        action: 'compare',
        bookId: 'book-nvc',
        bookTitle: '非暴力沟通',
        chapterTitle: '第一章 · 区分观察与评论',
      });
      expect(askRes.usedOnlineModel).toBe(true);
      expect(askRes.answer).toContain('AI 跨书精解');
      expect(askRes.crossBookMatches.length).toBeGreaterThanOrEqual(1);
      // 跨书匹配严禁包含当前书《非暴力沟通》，且严禁包含任何 localOnly 私有书
      expect(
        askRes.crossBookMatches.every(
          (m) => m.bookId !== 'book-nvc' && m.bookId !== 'book-secret-cross'
        )
      ).toBe(true);
      expect(chatMessagesLog[0] ?? '').not.toContain('绝密私藏书');
      expect(chatMessagesLog[0] ?? '').not.toContain('绝密观察感受口诀');
    } finally {
      await repository.close?.();
    }
  });

  it('8. [v4.0] 跨平台 AI 听书引擎 createBookReaderTtsController：连续段落朗读、暂停/继续、倍速、定时关闭、防重入与无 TTS 优雅降级', () => {
    // 8.1 无 TTS 能力环境优雅降级不崩溃
    const unsupportedErrors: string[] = [];
    const unsupportedStates: string[] = [];
    const unsupportedCtrl = createBookReaderTtsController({
      backend: {
        isAvailable: () => false,
        speak: () => {},
        stop: () => {},
      },
    });
    expect(unsupportedCtrl.getSnapshot().isSupported).toBe(false);
    unsupportedCtrl.startParagraphs(['第一段正文'], {
      onError: (msg) => unsupportedErrors.push(msg),
      onStateChange: (s) => unsupportedStates.push(s),
    });
    expect(unsupportedErrors.length).toBe(1);
    expect(unsupportedCtrl.getSnapshot().state).toBe('idle');
    unsupportedCtrl.dispose();

    // 8.2 可用 TTS 环境：连续朗读、暂停/继续、倍速切换防重入、播完本章即停与卸载清理
    vi.useFakeTimers();
    try {
      const speakCalls: Array<{
        text: string;
        rate: number;
        onDone: () => void;
      }> = [];
      let stopCount = 0;

      const ctrl = createBookReaderTtsController({
        backend: {
          isAvailable: () => true,
          speak: (text, cbs) => {
            speakCalls.push({ text, rate: cbs.rate, onDone: cbs.onDone });
          },
          stop: () => {
            stopCount += 1;
          },
        },
      });

      const changedIndices: number[] = [];
      const states: string[] = [];
      let completedCount = 0;

      ctrl.startParagraphs(['第一段：观察事实', '   ', '第二段：表达感受'], {
        startIndex: 0,
        rate: 1,
        onParagraphChange: (idx) => changedIndices.push(idx),
        onStateChange: (st) => states.push(st),
        onComplete: () => {
          completedCount += 1;
        },
      });

      expect(ctrl.getSnapshot()).toMatchObject({
        state: 'playing',
        currentIndex: 0,
        totalParagraphs: 3,
        rate: 1,
        isSupported: true,
      });
      expect(speakCalls).toHaveLength(1);
      expect(speakCalls[0]!.text).toBe('第一段：观察事实');

      // 切换倍速至 1.25x：无缝重播当前段，且旧回调触发不会误推进段落（防重入）
      const staleDone = speakCalls[0]!.onDone;
      ctrl.setRate(1.25);
      expect(ctrl.getSnapshot().rate).toBe(1.25);
      expect(speakCalls).toHaveLength(2);
      expect(speakCalls[1]!.rate).toBe(1.25);
      staleDone(); // 旧 token 回调必须被忽略
      expect(ctrl.getSnapshot().currentIndex).toBe(0);

      // 暂停与继续
      ctrl.pause();
      expect(ctrl.getSnapshot().state).toBe('paused');
      ctrl.resume();
      expect(ctrl.getSnapshot().state).toBe('playing');
      expect(speakCalls).toHaveLength(3);

      // 设置「播完本章即停」并完成段落（自动跳过空白第 2 项 -> 朗读索引 2）
      ctrl.setSleepTimer('chapter_end');
      expect(ctrl.getSnapshot().sleepTimerMode).toBe('chapter_end');
      speakCalls[2]!.onDone();
      expect(ctrl.getSnapshot().currentIndex).toBe(2);
      expect(speakCalls[3]!.text).toBe('第二段：表达感受');

      speakCalls[3]!.onDone();
      expect(completedCount).toBe(1);
      expect(ctrl.getSnapshot().state).toBe('idle');
      expect(changedIndices).toContain(0);
      expect(changedIndices).toContain(2);

      // 测试分钟级定时关闭：启动后 1 分钟自动停止
      ctrl.startParagraphs(['测试定时朗读段落'], { rate: 1.5 });
      ctrl.setSleepTimer(1);
      expect(ctrl.getSnapshot().sleepRemainingSec).toBe(60);
      vi.advanceTimersByTime(60_000);
      expect(ctrl.getSnapshot().state).toBe('idle');
      expect(ctrl.getSnapshot().sleepRemainingSec).toBeNull();
      expect(stopCount).toBeGreaterThan(0);

      ctrl.dispose();
    } finally {
      vi.useRealTimers();
    }
  });
});
