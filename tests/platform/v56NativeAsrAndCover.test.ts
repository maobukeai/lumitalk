import fs from 'node:fs';
import { deflateRawSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import { extractEmbeddedEpubCover } from '../../scripts/pack-book-source.mjs';
import { parseDocument } from '../../src/infrastructure/documents/documentParser';
import { pickFirstContentCardForBook } from '../../src/state/useAppStore';
import {
  createExpoSpeechRecognitionBridge,
  createNativeVoiceClipRecorder,
  type OptionalExpoSpeechRecognitionNativeModule,
} from '../../src/platform/voiceClipRecorder';
import type { KnowledgeItem } from '../../src/domain/types';

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i] ?? 0;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function buildZip(entries: Array<{ name: string; data: Buffer }>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const comp = deflateRawSync(entry.data);
    const sum = crc32(entry.data);

    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(sum, 14);
    local.writeUInt32LE(comp.length, 18);
    local.writeUInt32LE(entry.data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    nameBuf.copy(local, 30);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(sum, 16);
    central.writeUInt32LE(comp.length, 20);
    central.writeUInt32LE(entry.data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);

    localParts.push(local, comp);
    centralParts.push(central);
    offset += local.length + comp.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralBuf, eocd]);
}

const TINY_JPEG = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46,
  0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01,
  0x00, 0x01, 0x00, 0x00, 0xff, 0xd9,
]);

function makeMockCard(overrides: Partial<KnowledgeItem>): KnowledgeItem {
  return {
    id: overrides.id ?? 'c1',
    title: overrides.title ?? '章节',
    dimension: 'expression',
    source: 'user',
    sourceLabel: '书源 · 故事力',
    bookId: 'book-test',
    bookTitle: '故事力',
    bookAuthor: '高琳',
    bookCoverColor: '#2B6CB0',
    chapterId: overrides.chapterId ?? 'ch-1',
    chapterIndex: overrides.chapterIndex ?? 1,
    chapterTitle: overrides.chapterTitle ?? overrides.title ?? '章节',
    sectionIndex: overrides.sectionIndex ?? 1,
    sectionTitle: overrides.sectionTitle ?? overrides.title ?? '章节',
    summary: overrides.summary ?? '正文摘要足够长，用于验证筛选逻辑。',
    coreMechanism: overrides.coreMechanism ?? '正文机制内容足够长。',
    commonPitfall: '',
    mantra: '',
    exampleDialogue: '',
    rawSourceText: overrides.rawSourceText ?? '这是一段足够长的测试正文内容，用于确认不会因空章被跳过。'.repeat(6),
    userNote: '',
    mastery: 'new',
    nextReviewAt: null,
    reviewCount: 0,
    bookmarked: false,
    localOnly: true,
    createdAt: '2026-12-19T00:00:00.000Z',
    updatedAt: '2026-12-19T00:00:00.000Z',
  };
}

describe('v5.6.0 封面回退、名人推荐过滤与 expo-speech-recognition 原生桥接', () => {
  it('EPUB 无 meta[name="cover"] 时回退提取 spine 首张纯图页封面（pack-book-source 与 documentParser）', async () => {
    const epubBuf = buildZip([
      {
        name: 'META-INF/container.xml',
        data: Buffer.from(
          '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'
        ),
      },
      {
        name: 'content.opf',
        data: Buffer.from(
          `<?xml version="1.0" encoding="utf-8"?>
          <package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="uid">
            <metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>测试无meta封面</dc:title></metadata>
            <manifest>
              <item id="img3" href="images/00003.jpeg" media-type="image/jpeg"/>
              <item id="p2" href="text/part0002.html" media-type="application/xhtml+xml"/>
              <item id="p3" href="text/part0003.html" media-type="application/xhtml+xml"/>
            </manifest>
            <spine><itemref idref="p2"/><itemref idref="p3"/></spine>
          </package>`
        ),
      },
      {
        name: 'text/part0002.html',
        data: Buffer.from(
          '<html><body><div><img alt="" src="../images/00003.jpeg"/></div></body></html>'
        ),
      },
      {
        name: 'text/part0003.html',
        data: Buffer.from(
          '<html><body><h1>第一章</h1><p>正文内容足够长以通过 EPUB 解析。</p></body></html>'
        ),
      },
      {
        name: 'images/00003.jpeg',
        data: TINY_JPEG,
      },
    ]);

    const extracted = extractEmbeddedEpubCover(epubBuf);
    expect(extracted).not.toBeNull();
    expect(extracted?.ext).toBe('jpg');
    expect(Buffer.compare(extracted!.buffer, TINY_JPEG)).toBe(0);

    const parsed = await parseDocument({
      bytes: new Uint8Array(epubBuf),
      fileName: 'fallback-cover.epub',
      mimeType: 'application/epub+zip',
    });
    expect(parsed.coverImageUri).toBe(
      `data:image/jpeg;base64,${TINY_JPEG.toString('base64')}`
    );

    // 验证首页为大段正文带插图时绝不误抓插图作封面
    const textHeavyEpub = buildZip([
      {
        name: 'META-INF/container.xml',
        data: Buffer.from(
          '<?xml version="1.0"?><container version="1.0"><rootfiles><rootfile full-path="content.opf"/></rootfiles></container>'
        ),
      },
      {
        name: 'content.opf',
        data: Buffer.from(
          `<package version="2.0"><metadata><dc:title>正文配图</dc:title></metadata>
          <manifest>
            <item id="img3" href="images/fig1.jpeg" media-type="image/jpeg"/>
            <item id="p1" href="text/ch1.html" media-type="application/xhtml+xml"/>
          </manifest>
          <spine><itemref idref="p1"/></spine></package>`
        ),
      },
      {
        name: 'text/ch1.html',
        data: Buffer.from(
          `<html><body><p>${'这是一段很长的正文，超过八十个字符，插图只是正文示意图绝不能当作封面图。'.repeat(4)}</p><img src="../images/fig1.jpeg"/></body></html>`
        ),
      },
      {
        name: 'images/fig1.jpeg',
        data: TINY_JPEG,
      },
    ]);
    expect(extractEmbeddedEpubCover(textHeavyEpub)).toBeNull();
  });

  it('pickFirstContentCardForBook 跳过「名人推荐」并选择真实第一章正文', () => {
    const cards = [
      makeMockCard({ id: 'c-endorse', title: '名人推荐', chapterId: 'ch-1', chapterIndex: 1, chapterTitle: '名人推荐', sectionTitle: '名人推荐' }),
      makeMockCard({ id: 'c-ch1', title: '什么是故事力', chapterId: 'ch-2', chapterIndex: 2, chapterTitle: '什么是故事力', sectionTitle: '什么是故事力' }),
    ];
    const picked = pickFirstContentCardForBook(null, { fallbackItems: cards });
    expect(picked.cardId).toBe('c-ch1');
    expect(picked.chapterTitle).toBe('什么是故事力');
  });

  it('createExpoSpeechRecognitionBridge：端侧授权、stop 等待最终 result/end 与全部监听清理', async () => {
    const listeners = new Map<string, (event: any) => void>();
    const removes = { result: vi.fn(), error: vi.fn(), end: vi.fn() };
    const startSpy = vi.fn();
    const requestPermSpy = vi.fn(async () => ({ granted: true }));
    const stopSpy = vi.fn(() => {
      setTimeout(() => {
        listeners.get('result')?.({
          isFinal: true,
          results: [{ transcript: '明天九点见，方便的话提前发个消息。' }],
        });
        listeners.get('end')?.(null);
      }, 15);
    });
    const abortSpy = vi.fn();

    const nativeMod: OptionalExpoSpeechRecognitionNativeModule = {
      isRecognitionAvailable: () => true,
      supportsOnDeviceRecognition: () => true,
      requestPermissionsAsync: requestPermSpy,
      start: startSpy,
      stop: stopSpy,
      abort: abortSpy,
      addListener: (eventName, listener) => {
        listeners.set(eventName, listener);
        return { remove: removes[eventName as keyof typeof removes] ?? vi.fn() };
      },
    };

    const bridge = createExpoSpeechRecognitionBridge(nativeMod, {
      stopFlushTimeoutMs: 300,
    });
    const interims: string[] = [];
    await bridge.start?.({
      language: 'zh-CN',
      requireLocalOnly: true,
      onInterimTranscript: (t) => interims.push(t),
    });

    expect(requestPermSpy).toHaveBeenCalledTimes(1);
    expect(startSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        lang: 'zh-CN',
        interimResults: true,
        requiresOnDeviceRecognition: true,
        addsPunctuation: true,
      })
    );

    listeners.get('result')?.({
      isFinal: false,
      results: [{ transcript: '明天九点见' }],
    });
    const finalText = await bridge.stop?.();
    expect(interims).toContain('明天九点见');
    expect(finalText).toBe('明天九点见，方便的话提前发个消息。');
    expect(removes.result).toHaveBeenCalledTimes(1);
    expect(removes.error).toHaveBeenCalledTimes(1);
    expect(removes.end).toHaveBeenCalledTimes(1);
  });

  it('createExpoSpeechRecognitionBridge：权限拒绝不启动识别且原生录音仍正常完成', async () => {
    const startSpy = vi.fn();
    const bridge = createExpoSpeechRecognitionBridge({
      isRecognitionAvailable: () => true,
      supportsOnDeviceRecognition: () => true,
      requestPermissionsAsync: async () => ({ granted: false }),
      start: startSpy,
    });

    const recorder = createNativeVoiceClipRecorder({
      speechRecognizer: bridge,
      readUriAsBase64: async () => 'AAAA',
      audioModule: {
        requestRecordingPermissionsAsync: async () => ({ granted: true }),
        AudioModule: {
          AudioRecorder: class {
            uri = 'file:///tmp/test.m4a';
            async prepareToRecordAsync() {}
            record() {}
            async stop() {}
          },
        },
      },
    });

    await recorder.startHoldRecording({ requireLocalOnly: true });
    const clip = await recorder.stopHoldRecording();
    expect(startSpy).not.toHaveBeenCalled();
    expect(clip?.audioUri).toBe('file:///tmp/test.m4a');
    expect(clip?.recognizedText).toBe('');
  });

  it('createExpoSpeechRecognitionBridge：requireLocalOnly 且不支持端侧时零权限请求零启动，并标记 skipped', async () => {
    const permSpy = vi.fn(async () => ({ granted: true }));
    const startSpy = vi.fn();
    const bridge = createExpoSpeechRecognitionBridge({
      isRecognitionAvailable: () => true,
      supportsOnDeviceRecognition: () => false,
      requestPermissionsAsync: permSpy,
      start: startSpy,
    });

    const recorder = createNativeVoiceClipRecorder({
      speechRecognizer: bridge,
      readUriAsBase64: async () => 'AAAA',
      audioModule: {
        requestRecordingPermissionsAsync: async () => ({ granted: true }),
        AudioModule: {
          AudioRecorder: class {
            uri = 'file:///tmp/test2.m4a';
            async prepareToRecordAsync() {}
            record() {}
            async stop() {}
          },
        },
      },
    });

    await recorder.startHoldRecording({ requireLocalOnly: true });
    const clip = await recorder.stopHoldRecording();
    expect(permSpy).not.toHaveBeenCalled();
    expect(startSpy).not.toHaveBeenCalled();
    expect(clip?.offlineTranscribeSkipped).toBe(true);
  });

  it('createExpoSpeechRecognitionBridge：abort 清理全部监听，stop 超时未收到 end 也能正常返回', async () => {
    const removes = { result: vi.fn(), error: vi.fn(), end: vi.fn() };
    const abortSpy = vi.fn();
    const listeners = new Map<string, (event: any) => void>();
    const bridge = createExpoSpeechRecognitionBridge(
      {
        isRecognitionAvailable: () => true,
        supportsOnDeviceRecognition: () => true,
        start: () => {},
        stop: () => {
          // 刻意不触发 'end'，验证有界超时
        },
        abort: abortSpy,
        addListener: (name, cb) => {
          listeners.set(name, cb);
          return { remove: removes[name as keyof typeof removes] ?? vi.fn() };
        },
      },
      { stopFlushTimeoutMs: 40 }
    );

    await bridge.start?.({ requireLocalOnly: true });
    listeners.get('result')?.({ results: [{ transcript: '超时兜底文本' }] });
    const text = await bridge.stop?.();
    expect(text).toBe('超时兜底文本');
    expect(removes.result).toHaveBeenCalledTimes(1);
    expect(removes.error).toHaveBeenCalledTimes(1);
    expect(removes.end).toHaveBeenCalledTimes(1);

    await bridge.start?.({ requireLocalOnly: true });
    await bridge.abort?.();
    expect(abortSpy).toHaveBeenCalledTimes(1);
    expect(removes.result).toHaveBeenCalledTimes(2);
    expect(removes.error).toHaveBeenCalledTimes(2);
    expect(removes.end).toHaveBeenCalledTimes(2);
  });

  it('验证真实 571 封面文件已打包到 book-source-dist/covers/571.jpg（若本地存在）', () => {
    const cover571 = 'book-source-dist/covers/571.jpg';
    if (fs.existsSync(cover571)) {
      const stat = fs.statSync(cover571);
      expect(stat.size).toBeGreaterThan(1000);
    }
  });
});
