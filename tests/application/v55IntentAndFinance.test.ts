import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createVoiceUseCases,
  getActiveSystemInstruction,
} from '../../src/application/voiceUseCases';
import { getScenariosForBook } from '../../src/content/dialogueScenarios';
import {
  buildBookShelf,
  resolveBookCategoryLabel,
  type BookCatalogMetaWithCategory,
} from '../../src/domain/libraryEngine';
import type { EndpointConfig, KnowledgeItem } from '../../src/domain/types';
import {
  classifyUserUtteranceIntent,
  type BoundPracticePassage,
} from '../../src/domain/voiceSessionEngine';
import { LocalOfflineCoach } from '../../src/infrastructure/ai/offlineCoach';
import { IndexedDbRepository } from '../../src/infrastructure/database/indexedDbRepository';
import {
  createMemoryKeyValueStorage,
  LocalEndpointConfigStore,
  MemorySecretStore,
} from '../../src/infrastructure/storage/secretStore';
import {
  DeviceSpeechVoiceProvider,
  type DeviceSpeechAdapter,
} from '../../src/infrastructure/voice/deviceSpeechVoiceProvider';
import { TurnAudioVoiceProvider } from '../../src/infrastructure/voice/turnAudioVoiceProvider';
import type { VoiceError } from '../../src/ports/voiceProvider';
import * as packScript from '../../scripts/pack-book-source.mjs';

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

function createFixedClock(iso = '2026-12-19T08:30:00.000Z'): () => Date {
  return () => new Date(iso);
}

function makeCard(
  overrides: Partial<KnowledgeItem> & { id: string; title: string }
): KnowledgeItem {
  return {
    id: overrides.id,
    title: overrides.title,
    dimension: overrides.dimension ?? 'empathy',
    source: overrides.source ?? 'user',
    sourceLabel: overrides.sourceLabel ?? '我的书库',
    summary: overrides.summary ?? '用具体观察替代评判，再温和说出感受与明确请求。',
    coreMechanism: overrides.coreMechanism ?? '观察、感受、需要、请求四步闭环。',
    commonPitfall: overrides.commonPitfall ?? '把情绪标签当成事实直接指责对方。',
    mantra: overrides.mantra ?? '先说事实，再说感受和具体请求。',
    exampleDialogue:
      overrides.exampleDialogue ??
      '昨晚十一点后游戏声音很大我没睡着，今晚十一点后能戴上耳机吗？',
    userNote: overrides.userNote ?? '',
    mastery: overrides.mastery ?? 'new',
    nextReviewAt: overrides.nextReviewAt ?? null,
    reviewCount: overrides.reviewCount ?? 0,
    bookmarked: overrides.bookmarked ?? false,
    createdAt: overrides.createdAt ?? '2026-12-19T07:00:00.000Z',
    updatedAt: overrides.updatedAt ?? '2026-12-19T07:00:00.000Z',
    rawSourceText: overrides.rawSourceText ?? '',
    sourceGroupId: overrides.sourceGroupId ?? null,
    sectionTitle: overrides.sectionTitle ?? '',
    sectionIndex: overrides.sectionIndex ?? 0,
    contentHash: overrides.contentHash ?? null,
    lastReviewedDate: overrides.lastReviewedDate ?? null,
    localOnly: overrides.localOnly ?? false,
    bookId: overrides.bookId ?? null,
    bookTitle: overrides.bookTitle ?? '',
    bookAuthor: overrides.bookAuthor ?? '',
    bookCoverColor: overrides.bookCoverColor ?? '',
    chapterId: overrides.chapterId ?? null,
    chapterIndex: overrides.chapterIndex ?? 0,
    chapterTitle: overrides.chapterTitle ?? '',
    lifeCase: overrides.lifeCase ?? '',
  };
}

function makeGeminiVoiceEndpoint(): EndpointConfig {
  return {
    id: 'ep-voice-gemini-v55',
    providerId: 'google_gemini',
    name: 'Gemini Voice v55',
    baseUrl: 'https://generativelanguage.googleapis.com',
    wsBaseUrl:
      'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent',
    model: 'gemini-2.5-flash',
    requiresApiKey: true,
    isActive: true,
    updatedAt: '2026-12-19T07:00:00.000Z',
  };
}

async function createTestVoiceEnv(options?: {
  allowUserNoteInVoiceTools?: boolean;
  channel?: 'turn_audio' | 'device_speech';
}) {
  const repository = new IndexedDbRepository({
    indexedDB: new IDBFactory(),
    dbName: `v55-intent-finance-${Math.random().toString(36).slice(2)}`,
  });
  await repository.initialize();

  const endpointConfigStore = new LocalEndpointConfigStore({
    storage: createMemoryKeyValueStorage(),
  });
  const secretStore = new MemorySecretStore();
  const ep = makeGeminiVoiceEndpoint();
  await endpointConfigStore.saveEndpoint(ep);
  await endpointConfigStore.saveVoicePreferences({
    channel: options?.channel ?? 'turn_audio',
    voiceEndpointId: ep.id,
    allowUserNoteInVoiceTools: options?.allowUserNoteInVoiceTools ?? false,
  });
  await secretStore.setApiKey(ep.id, 'AIza-test-v55-key');

  return {
    repository,
    endpointConfigStore,
    secretStore,
    endpoint: ep,
  };
}

// ---------------------------------------------------------------------------
// Minimal EPUB builder for pack-book-source.mjs tests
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

function buildZipBytes(
  entries: Array<{ name: string; content: string | Uint8Array; compress?: boolean }>
): Uint8Array {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const rawBytes =
      typeof entry.content === 'string'
        ? encoder.encode(entry.content)
        : entry.content;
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

function buildMinimalEpub(title: string): Uint8Array {
  return buildZipBytes([
    { name: 'mimetype', content: 'application/epub+zip', compress: false },
    {
      name: 'META-INF/container.xml',
      content: `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`,
    },
    {
      name: 'OEBPS/content.opf',
      content: `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>${title}</dc:title>
    <dc:creator>晴语测试作者</dc:creator>
  </metadata>
  <manifest>
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="ch1"/>
  </spine>
</package>`,
    },
    {
      name: 'OEBPS/ch1.xhtml',
      content: `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <head><title>第一章 资产配置与安全垫</title></head>
  <body>
    <h1>第一章 资产配置与安全垫</h1>
    <p>稳健的家庭理财应先预留足够生活应急金，再明确可承受的最大回撤边界，避免情绪化追涨杀跌。</p>
  </body>
</html>`,
      compress: true,
    },
  ]);
}

describe('v5.5.0 Wave 1C: 默认意图翻转、换篇清旧选段、TurnAudio 续发撤权核验与投资理财分类闭环', () => {
  describe('P1-1: classifyUserUtteranceIntent 默认翻转与 DeviceSpeechAdapter requireLocalVoiceOnly', () => {
    it('全部 7 组核心测试句、带/不带问号、礼貌请求与室友戴耳机均精准判定', () => {
      // 1-4: 日常角色对话与礼貌请求（含问号与不含问号） -> practicing_response
      expect(
        classifyUserUtteranceIntent(
          '室友，你这两天半夜打游戏，我睡不着，能请你晚上十一点后戴耳机吗？'
        )
      ).toBe('practicing_response');
      expect(classifyUserUtteranceIntent('晚上十一点后能戴耳机吗？')).toBe(
        'practicing_response'
      );
      expect(classifyUserUtteranceIntent('晚上十一点后能戴耳机吗')).toBe(
        'practicing_response'
      );
      expect(classifyUserUtteranceIntent('能把声音调小一点吗？')).toBe(
        'practicing_response'
      );
      expect(classifyUserUtteranceIntent('能把声音调小一点吗')).toBe(
        'practicing_response'
      );
      expect(classifyUserUtteranceIntent('你能不能把声音调小一点？')).toBe(
        'practicing_response'
      );
      expect(
        classifyUserUtteranceIntent('请问你能把声音调小一点吗？')
      ).toBe('practicing_response');
      expect(
        classifyUserUtteranceIntent('请问，室友晚上十一点后方便戴耳机吗？')
      ).toBe('practicing_response');

      // 5-7: 明确指向书本/章节/概念定义的问题 -> asking_book_question
      expect(classifyUserUtteranceIntent('本章提到如何处理分歧吗？')).toBe(
        'asking_book_question'
      );
      expect(classifyUserUtteranceIntent('这一节怎样解释量子纠缠？')).toBe(
        'asking_book_question'
      );
      expect(classifyUserUtteranceIntent('什么是非暴力沟通四要素？')).toBe(
        'asking_book_question'
      );

      // 补充：明确查书前缀与术语方法问句 -> asking_book_question
      expect(classifyUserUtteranceIntent('科普一下锚定效应')).toBe(
        'asking_book_question'
      );
      expect(classifyUserUtteranceIntent('非暴力沟通怎么用？')).toBe(
        'asking_book_question'
      );
      expect(classifyUserUtteranceIntent('课题分离有哪些原则？')).toBe(
        'asking_book_question'
      );
    });

    it('forceAskBookQuestion: true 时强制判定为 asking_book_question', () => {
      expect(
        classifyUserUtteranceIntent('能把声音调小一点吗？', {
          forceAskBookQuestion: true,
        })
      ).toBe('asking_book_question');
      expect(
        classifyUserUtteranceIntent('晚上十一点后能戴耳机吗', {
          forceAskBookQuestion: true,
        })
      ).toBe('asking_book_question');
    });

    it('DeviceSpeechVoiceProvider 调用 speechAdapter.speak 时准确透传 requireLocalVoiceOnly', async () => {
      const speakCalls: Array<{
        text: string;
        options?: {
          language?: string;
          rate?: number;
          pitch?: number;
          requireLocalVoiceOnly?: boolean;
        };
      }> = [];
      const speechAdapter: DeviceSpeechAdapter = {
        speak: (text, options) => {
          speakCalls.push({ text, options });
        },
        stop: () => undefined,
      };

      const localCard = makeCard({
        id: 'card-local-tts',
        title: '私密沟通笔记',
        localOnly: true,
      });
      const provider = new DeviceSpeechVoiceProvider({
        loadedKnowledge: [localCard],
        speechAdapter,
        offlineCoach: new LocalOfflineCoach(),
      });

      const handle = await provider.connect({
        systemInstruction: '当前模式：doc_quiz',
        tools: [],
        onAudioOut: () => undefined,
        onTranscript: () => undefined,
        onToolCall: () => undefined,
        onError: () => undefined,
      });

      await handle.submitSpokenText('我来练习一句温和表达。');
      expect(speakCalls.length).toBeGreaterThan(0);
      expect(speakCalls[0]?.options?.requireLocalVoiceOnly).toBe(true);

      // 切换为公开卡片后，requireLocalVoiceOnly 应变为 false
      const publicCard = makeCard({
        id: 'card-public-tts',
        title: '公开沟通卡片',
        localOnly: false,
      });
      provider.setLoadedKnowledge([publicCard]);
      handle.updateContext?.('当前模式：doc_quiz\nID=card-public-tts | 标题=公开沟通卡片');
      await handle.submitSpokenText('再来练习一句。');
      expect(speakCalls[speakCalls.length - 1]?.options?.requireLocalVoiceOnly).toBe(
        false
      );
      await handle.close();
    });
  });

  describe('P1-2A: switchSessionDocument 换篇彻底清空旧选段，撤权重建绝不复活旧卡片 A 选段', () => {
    it('从带选段的卡片 A 切到卡片 B 后，清空 provider boundPassage 且 syncSessionSettings 不会复活旧选段', async () => {
      const env = await createTestVoiceEnv({ channel: 'device_speech' });
      const cardA = makeCard({
        id: 'card-a-old',
        title: '卡片A · 观察与评论',
        bookId: 'book-a',
        bookTitle: '非暴力沟通',
        chapterId: 'ch-a-1',
        chapterTitle: '第一章 观察',
      });
      const cardB = makeCard({
        id: 'card-b-new',
        title: '卡片B · 风险边界',
        bookId: 'book-b',
        bookTitle: '漫步华尔街',
        chapterId: 'ch-b-1',
        chapterTitle: '第二章 风险控制',
      });
      await env.repository.knowledgeRepo.upsertItem(cardA);
      await env.repository.knowledgeRepo.upsertItem(cardB);

      const deviceProvider = new DeviceSpeechVoiceProvider({
        offlineCoach: new LocalOfflineCoach(),
        speechAdapter: { speak: () => undefined, stop: () => undefined },
      });
      const voiceUseCases = createVoiceUseCases({
        repository: env.repository,
        endpointConfigStore: env.endpointConfigStore,
        secretStore: env.secretStore,
        offlineCoach: new LocalOfflineCoach(),
        clock: createFixedClock(),
        resolveVoiceProvider: async () => ({
          provider: deviceProvider,
          endpointId: null,
        }),
      });

      const oldPassageMarker = '旧卡片A独有选段标记_ALPHA_9981';
      const boundPassageA: BoundPracticePassage = {
        passage: `${oldPassageMarker}：把你总是迟到改写成客观事实。`,
        bookId: 'book-a',
        bookTitle: '非暴力沟通',
        chapterId: 'ch-a-1',
        chapterTitle: '第一章 观察',
        cardId: cardA.id,
        localOnly: false,
      };

      const started = await voiceUseCases.startVoiceCoachSession({
        voiceMode: 'doc_quiz',
        loadedKnowledgeIds: [cardA.id],
        boundPassage: boundPassageA,
        callbacks: {
          onAudioOut: () => undefined,
          onTranscript: () => undefined,
          onError: () => undefined,
        },
      });

      expect(started.systemInstruction).toContain(oldPassageMarker);
      expect(deviceProvider.getActiveContext().boundPassage?.passage).toContain(
        oldPassageMarker
      );

      // 切换至卡片 B
      const switched = await voiceUseCases.switchSessionDocument(
        started.session.id,
        cardB.id,
        started.handle
      );
      expect(switched.systemInstruction).not.toContain(oldPassageMarker);
      expect(switched.systemInstruction).toContain('卡片B · 风险边界');
      expect(deviceProvider.getActiveContext().boundPassage).toBeNull();

      // 换篇后再触发 updateVoiceSessionSettings / 重建系统指令（模拟撤权或设置同步），旧卡片 A 选段绝不可复活！
      const synced = await voiceUseCases.updateVoiceSessionSettings(
        started.session.id,
        { enableLiveCoachingTips: false }
      );
      expect(synced.systemInstruction).not.toContain(oldPassageMarker);
      expect(getActiveSystemInstruction(started.session.id)).not.toContain(
        oldPassageMarker
      );

      await started.handle.close();
    });
  });

  describe('P1-2B: TurnAudioVoiceProvider 工具续发前二次撤权核验', () => {
    it('单测：beforeFollowUpRequest 返回 false 时 0 次续发 HTTP 请求并触发 PRIVACY_REVOKED', async () => {
      const fetchCalls: RequestInit[] = [];
      const fetchImpl = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
        fetchCalls.push(init ?? {});
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      functionCall: {
                        name: 'search_knowledge_base',
                        args: { query: '非暴力沟通' },
                      },
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      });

      const errors: VoiceError[] = [];
      let receivedCallId = '';
      const beforeFollowUpRequest = vi.fn(async () => false);

      const provider = new TurnAudioVoiceProvider({
        apiKey: 'AIza-test-key',
        fetchImpl: fetchImpl as unknown as typeof fetch,
        tts: { speak: () => undefined, stop: () => undefined },
      });

      const handle = await provider.connect({
        systemInstruction: '测试系统指令',
        tools: [],
        beforeFollowUpRequest,
        onAudioOut: () => undefined,
        onTranscript: () => undefined,
        onToolCall: (call) => {
          receivedCallId = call.id;
        },
        onError: (err) => {
          errors.push(err);
        },
      });

      await handle.sendTextTurn?.('帮我查一下非暴力沟通');
      expect(fetchImpl).toHaveBeenCalledTimes(1);
      expect(receivedCallId).toBeTruthy();

      handle.sendToolResponse(receivedCallId, 'search_knowledge_base', {
        ok: true,
        items: [{ id: 'card-1', title: '非暴力沟通' }],
      });

      // 等待异步 beforeFollowUpRequest 执行完成
      await vi.waitFor(() => {
        expect(beforeFollowUpRequest).toHaveBeenCalledTimes(1);
        expect(errors.length).toBe(1);
      });

      // 严格 0 次续发 HTTP 请求（总计仅首次请求 1 次）
      expect(fetchImpl).toHaveBeenCalledTimes(1);
      expect(errors[0]?.code).toBe('PRIVACY_REVOKED');
      expect(errors[0]?.message).toContain('仅本机使用');

      await handle.close();
    });

    it('集成：voiceUseCases 接入 beforeFollowUpRequest，工具命中的卡片在续发前变 localOnly 或撤回批注权限均拦截续发', async () => {
      // 子场景 A：工具检索返回卡片后，卡片被切换为 localOnly === true
      const envA = await createTestVoiceEnv({
        channel: 'turn_audio',
        allowUserNoteInVoiceTools: false,
      });
      const cardC = makeCard({
        id: 'card-c-cited',
        title: '锚定效应与理性决策',
        dimension: 'cognition',
        localOnly: false,
      });
      await envA.repository.knowledgeRepo.upsertItem(cardC);

      const fetchImplA = vi.fn(async () => {
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      functionCall: {
                        name: 'search_knowledge_base',
                        args: { query: '锚定效应' },
                      },
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      });

      const providerA = new TurnAudioVoiceProvider({
        apiKey: 'AIza-test-v55-key',
        fetchImpl: fetchImplA as unknown as typeof fetch,
        tts: { speak: () => undefined, stop: () => undefined },
      });

      const voiceUseCasesA = createVoiceUseCases({
        repository: envA.repository,
        endpointConfigStore: envA.endpointConfigStore,
        secretStore: envA.secretStore,
        offlineCoach: new LocalOfflineCoach(),
        clock: createFixedClock(),
        resolveVoiceProvider: async () => ({
          provider: providerA,
          endpointId: envA.endpoint.id,
        }),
      });

      const errorsA: VoiceError[] = [];
      const startedA = await voiceUseCasesA.startVoiceCoachSession({
        voiceMode: 'kb_rag',
        callbacks: {
          onAudioOut: () => undefined,
          onTranscript: () => undefined,
          onError: (err: VoiceError) => {
            errorsA.push(err);
          },
        },
      });

      // 模拟工具执行完成后、续发 HTTP 请求发出前，用户将该卡片切换为 localOnly
      let searchDone = false;
      const origSendToolResponse = startedA.handle.sendToolResponse.bind(
        startedA.handle
      );
      startedA.handle.sendToolResponse = (
        callId: string,
        name: string,
        result: unknown
      ) => {
        searchDone = true;
        void envA.repository.knowledgeRepo
          .upsertItem({
            ...cardC,
            localOnly: true,
            updatedAt: '2026-12-19T08:31:00.000Z',
          })
          .then(() => {
            origSendToolResponse(callId, name, result);
          });
      };

      await startedA.handle.sendTextTurn?.('帮我查一下锚定效应');
      await vi.waitFor(() => {
        expect(searchDone).toBe(true);
        expect(errorsA.some((e) => e.code === 'PRIVACY_REVOKED')).toBe(true);
      });
      expect(fetchImplA).toHaveBeenCalledTimes(1);
      await startedA.handle.close();

      // 子场景 B：会话开启 allowUserNoteInVoiceTools=true，续发前撤回为 false
      const envB = await createTestVoiceEnv({
        channel: 'turn_audio',
        allowUserNoteInVoiceTools: true,
      });
      const cardD = makeCard({
        id: 'card-d-note',
        title: '课题分离笔记',
        userNote: '这是我的个人私密复盘批注',
        localOnly: false,
      });
      await envB.repository.knowledgeRepo.upsertItem(cardD);

      const fetchImplB = vi.fn(async () => {
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      functionCall: {
                        name: 'search_knowledge_base',
                        args: { query: '课题分离' },
                      },
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      });

      const providerB = new TurnAudioVoiceProvider({
        apiKey: 'AIza-test-v55-key',
        fetchImpl: fetchImplB as unknown as typeof fetch,
        tts: { speak: () => undefined, stop: () => undefined },
      });

      const voiceUseCasesB = createVoiceUseCases({
        repository: envB.repository,
        endpointConfigStore: envB.endpointConfigStore,
        secretStore: envB.secretStore,
        offlineCoach: new LocalOfflineCoach(),
        clock: createFixedClock(),
        resolveVoiceProvider: async () => ({
          provider: providerB,
          endpointId: envB.endpoint.id,
        }),
      });

      const errorsB: VoiceError[] = [];
      const startedB = await voiceUseCasesB.startVoiceCoachSession({
        voiceMode: 'kb_rag',
        callbacks: {
          onAudioOut: () => undefined,
          onTranscript: () => undefined,
          onError: (err: VoiceError) => {
            errorsB.push(err);
          },
        },
      });

      const origSendB = startedB.handle.sendToolResponse.bind(startedB.handle);
      startedB.handle.sendToolResponse = (
        callId: string,
        name: string,
        result: unknown
      ) => {
        void envB.endpointConfigStore
          .saveVoicePreferences({
            channel: 'turn_audio',
            voiceEndpointId: envB.endpoint.id,
            allowUserNoteInVoiceTools: false,
          })
          .then(() => {
            origSendB(callId, name, result);
          });
      };

      await startedB.handle.sendTextTurn?.('帮我查一下课题分离');
      await vi.waitFor(() => {
        expect(errorsB.some((e) => e.code === 'PRIVACY_REVOKED')).toBe(true);
      });
      expect(fetchImplB).toHaveBeenCalledTimes(1);
      await startedB.handle.close();
    });
  });

  describe('P1-3: pack-book-source.mjs 空分类过滤 + 08-investing 投资理财情景与书架原始分类保留', () => {
    it('空「08 投资理财」目录被过滤，不写入 catalog.json；放入 EPUB 后正确输出 08-investing', async () => {
      const workRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'lumitalk-v55-pack-'));
      tempDirs.push(workRoot);

      const inputDir = path.join(workRoot, 'input-books');
      const outputEmptyDir = path.join(workRoot, 'dist-empty');
      const outputFilledDir = path.join(workRoot, 'dist-filled');

      const empathyDir = path.join(inputDir, '02 高情商沟通');
      const investingDir = path.join(inputDir, '08 投资理财');
      fs.mkdirSync(empathyDir, { recursive: true });
      fs.mkdirSync(investingDir, { recursive: true });

      fs.writeFileSync(
        path.join(empathyDir, '001.非暴力沟通练习.epub'),
        buildMinimalEpub('非暴力沟通练习')
      );

      // 1. 08 投资理财为空目录 -> 不应出现在 catalog.categories
      const emptyResult = await packScript.packBookSource({
        input: inputDir,
        coversDir: null,
        coversDirExplicit: false,
        output: outputEmptyDir,
        linkMode: 'catalog-only',
        sourceName: '测试书库',
        thumbWidth: 0,
        thumbQuality: 80,
      });

      const emptyCategoryIds = emptyResult.catalog.categories.map(
        (c: { id: string }) => c.id
      );
      expect(emptyCategoryIds).toEqual(['02-empathy']);
      expect(emptyCategoryIds).not.toContain('08-investing');

      // 2. 放入 1 本合法 EPUB -> 输出 08-investing 分类与书籍条目
      fs.writeFileSync(
        path.join(investingDir, '002.漫步华尔街精选.epub'),
        buildMinimalEpub('漫步华尔街精选')
      );

      const filledResult = await packScript.packBookSource({
        input: inputDir,
        coversDir: null,
        coversDirExplicit: false,
        output: outputFilledDir,
        linkMode: 'catalog-only',
        sourceName: '测试书库',
        thumbWidth: 0,
        thumbQuality: 80,
      });

      const investingCat = filledResult.catalog.categories.find(
        (c: { id: string }) => c.id === '08-investing'
      );
      expect(investingCat).toEqual({
        id: '08-investing',
        label: '投资理财',
        dimension: 'cognition',
      });
      const investingBook = filledResult.catalog.books.find(
        (b: { categoryId: string; dimension: string }) =>
          b.categoryId === '08-investing'
      );
      expect(investingBook).toBeDefined();
      expect(investingBook?.dimension).toBe('cognition');
    });

    it('getScenariosForBook 传入 categoryId: 08-investing 时最高优先级返回投资理财专属情景且不混入心理学/职场泛模板', () => {
      const investingScenarios = getScenariosForBook({
        title: '漫步华尔街',
        dimension: 'cognition',
        categoryId: '08-investing',
      });

      expect(investingScenarios.length).toBeGreaterThanOrEqual(4);
      expect(investingScenarios.every((s) => s.categoryId === '08-investing')).toBe(
        true
      );
      const tagsText = investingScenarios.map((s) => `${s.tag} ${s.role}`).join(' ');
      expect(tagsText).toContain('风险边界');
      expect(tagsText).toContain('理财');
      expect(tagsText).toContain('回撤');
      expect(tagsText).toContain('防骗');
      expect(tagsText).toContain('炒股');

      // 普通心理学书籍不应混入 08-investing 专属情景
      const psychScenarios = getScenariosForBook({
        title: '普通心理学入门',
        dimension: 'cognition',
        categoryId: '03-psychology',
      });
      expect(psychScenarios.length).toBeGreaterThan(0);
      expect(psychScenarios.some((s) => s.categoryId === '08-investing')).toBe(
        false
      );
    });

    it('libraryEngine buildBookShelf 保留书源原始 categoryId 与 categoryLabel，08-investing/04-cognition 不回退为心理学', () => {
      const investingCard = makeCard({
        id: 'kb-invest-1',
        title: '家庭应急资金安全垫',
        dimension: 'cognition',
        bookId: 'book-invest-001',
        bookTitle: '小狗钱钱与家庭资产配置',
        chapterId: 'ch-invest-1',
        chapterIndex: 1,
        chapterTitle: '第一章 建立安全垫',
      });
      const cognitionCard = makeCard({
        id: 'kb-cog-1',
        title: '第一性原理拆解',
        dimension: 'cognition',
        bookId: 'book-cog-001',
        bookTitle: '底层逻辑与认知思维',
        chapterId: 'ch-cog-1',
        chapterIndex: 1,
        chapterTitle: '第一章 穿透表象',
      });

      const catalogMeta: BookCatalogMetaWithCategory[] = [
        {
          id: 'book-invest-001',
          title: '小狗钱钱与家庭资产配置',
          author: '测试作者',
          subtitle: '稳健理财沟通指南',
          dimension: 'cognition',
          categoryId: '08-investing',
          categoryLabel: '',
          coverColor: '#1E6055',
          coverAccent: '#DCF1EE',
          recommendedOrder: 10,
          chapters: [],
        },
        {
          id: 'book-cog-001',
          title: '底层逻辑与认知思维',
          author: '测试作者',
          subtitle: '结构化思维训练',
          dimension: 'cognition',
          categoryId: '04-cognition',
          categoryLabel: '',
          coverColor: '#6B46C1',
          coverAccent: '#EDE9FE',
          recommendedOrder: 20,
          chapters: [],
        },
      ];

      const shelf = buildBookShelf([investingCard, cognitionCard], catalogMeta);
      const investShelf = shelf.find((b) => b.id === 'book-invest-001');
      const cogShelf = shelf.find((b) => b.id === 'book-cog-001');

      expect(investShelf?.categoryId).toBe('08-investing');
      expect(investShelf?.categoryLabel).toBe('投资理财');
      expect(investShelf?.categoryLabel).not.toBe('心理学');

      expect(cogShelf?.categoryId).toBe('04-cognition');
      expect(cogShelf?.categoryLabel).toBe('认知思维');
      expect(cogShelf?.categoryLabel).not.toBe('心理学');

      expect(resolveBookCategoryLabel('08-investing', '', 'cognition')).toBe(
        '投资理财'
      );
      expect(resolveBookCategoryLabel('04-cognition', '', 'cognition')).toBe(
        '认知思维'
      );
    });
  });
});
