import { DatabaseSync } from 'node:sqlite';
import { deflateRawSync, deflateSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import { createAppServices, type AppServices } from '../../src/application';
import {
  seedSampleKnowledgeItems,
  TEST_SAMPLE_KNOWLEDGE_ITEMS as BUILTIN_KNOWLEDGE_BASE,
  TEST_SAMPLE_QUIZ_BANK as AI_QUIZ_BANK,
} from '../helpers/sampleBooks';
import {
  DYNAMIC_QUIZ_MODES,
  QUIZ_EVAL_LIMITS,
  computeContentHash,
  getEffectiveMastery,
  isDueForReview,
  resolvePrimaryQuizTypeForCard,
} from '../../src/domain';
import { LocalOfflineCoach } from '../../src/infrastructure/ai/offlineCoach';
import {
  createNodeSqliteDriver,
  SqliteRepository,
} from '../../src/infrastructure/database/sqliteRepository';
import {
  PDF_FALLBACK_STREAM_SCAN_WARNING,
  PDF_FONT_SCOPE_AMBIGUOUS_WARNING,
  PDF_GARBLED_TEXT_WARNING,
  assessExtractedTextQuality,
  inflateRawPureTs,
  parseDocument,
} from '../../src/infrastructure/documents/documentParser';
import {
  createMemoryKeyValueStorage,
  LocalEndpointConfigStore,
  MemorySecretStore,
} from '../../src/infrastructure/storage/secretStore';
import {
  pickDocument as pickDocumentNative,
  pickLocalDocumentFile as pickLocalDocumentFileNative,
} from '../../src/platform/filePicker';
import {
  pickDocument as pickDocumentWeb,
  pickLocalDocumentFile as pickLocalDocumentFileWeb,
} from '../../src/platform/filePicker.web';
import type { LLMMessage, LLMProvider } from '../../src/ports/coach';

// ---------------------------------------------------------------------------
// 测试夹具：纯 TS 构造真实 .docx (ZIP + word/document.xml) 与 .pdf 二进制
// ---------------------------------------------------------------------------

function buildMinimalZip(
  files: { name: string; content: Uint8Array; compress?: boolean }[]
): Uint8Array {
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBytes = new TextEncoder().encode(file.name);
    const uncompressed = file.content;
    const method = file.compress ? 8 : 0;
    const payload = file.compress
      ? new Uint8Array(deflateRawSync(uncompressed))
      : uncompressed;

    // Local File Header (30 bytes + name + payload)
    const lh = new Uint8Array(30 + nameBytes.length + payload.length);
    const lhv = new DataView(lh.buffer);
    lhv.setUint32(0, 0x04034b50, true);
    lhv.setUint16(4, 20, true);
    lhv.setUint16(6, 0, true);
    lhv.setUint16(8, method, true);
    lhv.setUint32(18, payload.length, true);
    lhv.setUint32(22, uncompressed.length, true);
    lhv.setUint16(26, nameBytes.length, true);
    lhv.setUint16(28, 0, true);
    lh.set(nameBytes, 30);
    lh.set(payload, 30 + nameBytes.length);
    localParts.push(lh);

    // Central Directory Header (46 bytes + name)
    const cd = new Uint8Array(46 + nameBytes.length);
    const cdv = new DataView(cd.buffer);
    cdv.setUint32(0, 0x02014b50, true);
    cdv.setUint16(4, 20, true);
    cdv.setUint16(6, 20, true);
    cdv.setUint16(10, method, true);
    cdv.setUint32(20, payload.length, true);
    cdv.setUint32(24, uncompressed.length, true);
    cdv.setUint16(28, nameBytes.length, true);
    cdv.setUint32(42, offset, true);
    cd.set(nameBytes, 46);
    centralParts.push(cd);

    offset += lh.length;
  }

  const cdOffset = offset;
  const cdSize = centralParts.reduce((sum, p) => sum + p.length, 0);

  // End of Central Directory (22 bytes)
  const eocd = new Uint8Array(22);
  const eocdv = new DataView(eocd.buffer);
  eocdv.setUint32(0, 0x06054b50, true);
  eocdv.setUint16(8, files.length, true);
  eocdv.setUint16(10, files.length, true);
  eocdv.setUint32(12, cdSize, true);
  eocdv.setUint32(16, cdOffset, true);

  const totalLen = cdOffset + cdSize + eocd.length;
  const out = new Uint8Array(totalLen);
  let cursor = 0;
  for (const part of [...localParts, ...centralParts, eocd]) {
    out.set(part, cursor);
    cursor += part.length;
  }
  return out;
}

function buildTestDocx(paragraphs: string[], compress = true): Uint8Array {
  const xmlBody = paragraphs
    .map((p) => `<w:p><w:r><w:t>${p}</w:t></w:r></w:p>`)
    .join('');
  const documentXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">` +
    `<w:body>${xmlBody}</w:body></w:document>`;
  return buildMinimalZip([
    {
      name: 'word/document.xml',
      content: new TextEncoder().encode(documentXml),
      compress,
    },
  ]);
}

function encodeUtf16BeHex(str: string): string {
  let hex = 'FEFF';
  for (let i = 0; i < str.length; i += 1) {
    hex += str.charCodeAt(i).toString(16).toUpperCase().padStart(4, '0');
  }
  return hex;
}

function buildTextPdf(streamContent: string, flate = false): Uint8Array {
  const rawBytes = new TextEncoder().encode(streamContent);
  const payload = flate ? new Uint8Array(deflateSync(rawBytes)) : rawBytes;
  const header = new TextEncoder().encode(
    `%PDF-1.4\n1 0 obj\n<< /Length ${payload.length}${flate ? ' /Filter /FlateDecode' : ''} >>\nstream\n`
  );
  const footer = new TextEncoder().encode('\nendstream\nendobj\n%%EOF\n');
  const out = new Uint8Array(header.length + payload.length + footer.length);
  out.set(header, 0);
  out.set(payload, header.length);
  out.set(footer, header.length + payload.length);
  return out;
}

function createFixedClock(iso = '2026-12-15T10:00:00.000Z'): () => Date {
  let tick = 0;
  const baseMs = Date.parse(iso);
  return () => {
    const current = new Date(baseMs + tick * 1000);
    tick += 1;
    return current;
  };
}

async function createHarness(options?: {
  llmProvider?: LLMProvider;
  clockIso?: string;
}) {
  const repository = new SqliteRepository(
    createNodeSqliteDriver(new DatabaseSync(':memory:'))
  );
  await repository.initialize();

  const secretStore = new MemorySecretStore();
  const endpointConfigStore = new LocalEndpointConfigStore({
    storage: createMemoryKeyValueStorage(),
  });
  const offlineCoach = new LocalOfflineCoach();
  const clock = createFixedClock(options?.clockIso);

  const services: AppServices = createAppServices({
    repository,
    secretStore,
    endpointConfigStore,
    offlineCoach,
    createLLMProvider: options?.llmProvider
      ? () => options.llmProvider!
      : undefined,
    clock,
  });

  await services.seed.ensureSeeded();
  await seedSampleKnowledgeItems(repository);
  return { repository, secretStore, endpointConfigStore, services };
}

// ---------------------------------------------------------------------------
// 1. 纯 TS 文档解析器（.txt / .md / .docx Stored & Deflate / .pdf）
// ---------------------------------------------------------------------------

describe('documentParser (.txt / .md / .docx / .pdf)', () => {
  it('parses .txt and .md preserving UTF-8 Chinese text', async () => {
    const txtBytes = new TextEncoder().encode(
      '\uFEFF# 第一章 清晰沟通\n先说观察到的事实，再说感受。'
    );
    const txtRes = await parseDocument({
      fileName: '沟通笔记.txt',
      bytes: txtBytes,
    });
    expect(txtRes.format).toBe('txt');
    expect(txtRes.title).toBe('沟通笔记');
    expect(txtRes.isEmpty).toBe(false);
    expect(txtRes.text).toContain('先说观察到的事实');

    const mdRes = await parseDocument({
      fileName: '深度阅读.md',
      text: '## 第二章 课题分离\r\n把对方的节奏还给对方。',
    });
    expect(mdRes.format).toBe('md');
    expect(mdRes.text).toContain('课题分离');
    expect(mdRes.warnings).toEqual([]);
  });

  it('parses constructed .docx (both Deflate-compressed and Stored ZIP + word/document.xml) and pure-TS inflate', async () => {
    // 校验纯 TS RFC 1951 inflate（保证 React Native / Hermes 环境同样可用）
    const samplePayload = new TextEncoder().encode(
      '非暴力沟通核心：先观察，再感受，后需要与具体请求。'.repeat(25)
    );
    const compressed = new Uint8Array(deflateRawSync(samplePayload));
    const inflatedPure = inflateRawPureTs(compressed);
    expect(new TextDecoder().decode(inflatedPure)).toBe(
      new TextDecoder().decode(samplePayload)
    );

    // 校验压缩版 .docx
    const docxDeflated = buildTestDocx(
      [
        '第一章 观察与评判分离',
        '不要急着给对方贴标签，先陈述摄像机能拍到的客观事实 &amp; 细节。',
        '第二章 提出低压力小请求',
        '结尾关键词：琥珀松林书屋。',
      ],
      true
    );
    const parsedDeflated = await parseDocument({
      fileName: '非暴力沟通读书笔记.docx',
      bytes: docxDeflated,
    });
    expect(parsedDeflated.format).toBe('docx');
    expect(parsedDeflated.isEmpty).toBe(false);
    expect(parsedDeflated.warnings).toEqual([]);
    expect(parsedDeflated.text).toContain('第一章 观察与评判分离');
    expect(parsedDeflated.text).toContain('客观事实 & 细节');
    expect(parsedDeflated.text).toContain('琥珀松林书屋');

    // 校验未压缩 Stored .docx
    const docxStored = buildTestDocx(['单段 Stored 文本测试'], false);
    const parsedStored = await parseDocument({
      fileName: 'stored.docx',
      bytes: docxStored,
    });
    expect(parsedStored.text).toContain('单段 Stored 文本测试');
  });

  it('parses PDF text streams (literal Tj/TJ, UTF-16BE, FlateDecode) and returns structured warning on scanned/encrypted PDF', async () => {
    const utf16Hello = encodeUtf16BeHex('晴语认知升级手册');
    const pdfStream = `BT\n(Hello LumiTalk) Tj\n[(PREP ) -10 (Model)] TJ\n<${utf16Hello}> Tj\nET`;

    const flatePdf = buildTextPdf(pdfStream, true);
    const parsedPdf = await parseDocument({
      fileName: 'guide.pdf',
      bytes: flatePdf,
    });
    expect(parsedPdf.format).toBe('pdf');
    expect(parsedPdf.isEmpty).toBe(false);
    expect(parsedPdf.text).toContain('Hello LumiTalk');
    expect(parsedPdf.text).toContain('PREP Model');
    expect(parsedPdf.text).toContain('晴语认知升级手册');

    // 扫描版纯图片 PDF 返回结构化 warning，不崩溃不静默丢字
    const scannedPdf = new TextEncoder().encode(
      '%PDF-1.4\n1 0 obj\n<< /Subtype /Image /Filter /DCTDecode /Length 4 >>\nstream\n1234\nendstream\nendobj\n%%EOF'
    );
    const scannedRes = await parseDocument({
      fileName: 'scan.pdf',
      bytes: scannedPdf,
    });
    expect(scannedRes.isEmpty).toBe(true);
    expect(scannedRes.warning).toBeTruthy();
    expect(scannedRes.warnings.length).toBeGreaterThan(0);

    // 加密 PDF 返回结构化 warning
    const encryptedPdf = new TextEncoder().encode(
      '%PDF-1.4\n1 0 obj\n<< /Encrypt 2 0 R >>\nendobj\n%%EOF'
    );
    const encRes = await parseDocument({
      fileName: 'locked.pdf',
      bytes: encryptedPdf,
    });
    expect(encRes.isEmpty).toBe(true);
    expect(encRes.warning).toContain('加密');
  });

  it('decodes font-level ToUnicode CMap (bfchar + bfrange) and Encoding /Differences accurately, and warns on garbled custom-encoded PDFs', async () => {
    // 1. 构造带独立字体 /F1（ToUnicode CMap bfchar + bfrange）与 /F2（/Encoding /Differences）的 PDF
    const cmapStream = [
      '/CIDInit /ProcSet findresource begin',
      'begincmap',
      '2 beginbfchar',
      '<0001> <6674>', // 晴
      '<0002> <8BED>', // 语
      'endbfchar',
      '1 beginbfrange',
      '<0010> <0012> <0041>', // A, B, C
      'endbfrange',
      'endcmap',
    ].join('\n');

    const contentStream = [
      'BT',
      '/F1 12 Tf',
      '<00010002001000110012> Tj',
      'T*',
      '/F2 12 Tf',
      '(\\201\\202\\203) Tj',
      'ET',
    ].join('\n');

    const multiFontPdf = new TextEncoder().encode(
      [
        '%PDF-1.4',
        '1 0 obj',
        '<< /Type /Page /Resources << /Font << /F1 2 0 R /F2 4 0 R >> >> >>',
        'endobj',
        '2 0 obj',
        '<< /Type /Font /Subtype /Type0 /ToUnicode 3 0 R >>',
        'endobj',
        '3 0 obj',
        `<< /Length ${cmapStream.length} >>`,
        'stream',
        cmapStream,
        'endstream',
        'endobj',
        '4 0 obj',
        '<< /Type /Font /Subtype /Type1 /Encoding 5 0 R >>',
        'endobj',
        '5 0 obj',
        '<< /Type /Encoding /BaseEncoding /WinAnsiEncoding /Differences [129 /N /V /C] >>',
        'endobj',
        '6 0 obj',
        `<< /Length ${contentStream.length} >>`,
        'stream',
        contentStream,
        'endstream',
        'endobj',
        '%%EOF',
      ].join('\n')
    );

    const decodedMulti = await parseDocument({
      fileName: 'cmap-fonts.pdf',
      bytes: multiFontPdf,
    });
    expect(decodedMulti.isEmpty).toBe(false);
    expect(decodedMulti.text).toContain('晴语ABC');
    expect(decodedMulti.text).toContain('NVC');
    expect(decodedMulti.warnings).toEqual([]);

    // 2. 自定义字形映射缺失导致乱码提取（例如 GENERAL MARKET NOTICES 移位成符号乱码）-> 给出明确中文告警
    const garbledStream = 'BT\n(4&/&3"- ."3,&5 /05*$&4 !#$%&*+) Tj\nET';
    const garbledPdf = buildTextPdf(garbledStream, false);
    const garbledRes = await parseDocument({
      fileName: 'garbled-font.pdf',
      bytes: garbledPdf,
    });
    expect(garbledRes.isEmpty).toBe(false);
    expect(garbledRes.warnings).toContain(PDF_GARBLED_TEXT_WARNING);
    expect(garbledRes.warning).toBe(PDF_GARBLED_TEXT_WARNING);

    // 3. 直接核验 assessExtractedTextQuality 对正常文本无误报、对乱码精准检出
    expect(
      assessExtractedTextQuality('GENERAL MARKET NOTICES\n晴语高情商沟通指南').isLikelyGarbled
    ).toBe(false);
    expect(
      assessExtractedTextQuality('4&/&3"- ."3,&5 /05*$&4 !#$%&').isLikelyGarbled
    ).toBe(true);
    expect(
      assessExtractedTextQuality('abc\uFFFD\uFFFD\uE001\uE002\u0003').isLikelyGarbled
    ).toBe(true);
  });

  it('decodes multi-page PDF with isolated page-level /Resources /Font scope (both pages naming /F1 differently) and /Parent inheritance, and warns on ambiguous scope', async () => {
    // 1. 2 页 PDF：第 1 页与第 2 页各自将不同字体命名为 /F1，且内容流都使用完全相同的 <00010002>
    const cmapPage1 = [
      'begincmap',
      '2 beginbfchar',
      '<0001> <6674>', // 晴
      '<0002> <8BED>', // 语
      'endbfchar',
      'endcmap',
    ].join('\n');

    const cmapPage2 = [
      'begincmap',
      '2 beginbfchar',
      '<0001> <903B>', // 逻
      '<0002> <8F91>', // 辑
      'endbfchar',
      'endcmap',
    ].join('\n');

    const contentPage1 = 'BT\n/F1 12 Tf\n<00010002> Tj\nET';
    const contentPage2 = 'BT\n/F1 12 Tf\n<00010002> Tj\nET';

    const twoPageScopedPdf = new TextEncoder().encode(
      [
        '%PDF-1.4',
        '1 0 obj',
        '<< /Type /Catalog /Pages 2 0 R >>',
        'endobj',
        '2 0 obj',
        '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
        'endobj',
        '3 0 obj',
        '<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 5 0 R >> >> /Contents 7 0 R >>',
        'endobj',
        '4 0 obj',
        '<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 8 0 R >> >> /Contents 10 0 R >>',
        'endobj',
        '5 0 obj',
        '<< /Type /Font /Subtype /Type0 /ToUnicode 6 0 R >>',
        'endobj',
        '6 0 obj',
        `<< /Length ${cmapPage1.length} >>`,
        'stream',
        cmapPage1,
        'endstream',
        'endobj',
        '7 0 obj',
        `<< /Length ${contentPage1.length} >>`,
        'stream',
        contentPage1,
        'endstream',
        'endobj',
        '8 0 obj',
        '<< /Type /Font /Subtype /Type0 /ToUnicode 9 0 R >>',
        'endobj',
        '9 0 obj',
        `<< /Length ${cmapPage2.length} >>`,
        'stream',
        cmapPage2,
        'endstream',
        'endobj',
        '10 0 obj',
        `<< /Length ${contentPage2.length} >>`,
        'stream',
        contentPage2,
        'endstream',
        'endobj',
        '%%EOF',
      ].join('\n')
    );

    const parsedTwoPages = await parseDocument({
      fileName: 'two-page-f1-scoped.pdf',
      bytes: twoPageScopedPdf,
    });
    expect(parsedTwoPages.isEmpty).toBe(false);
    expect(parsedTwoPages.text).toContain('晴语');
    expect(parsedTwoPages.text).toContain('逻辑');
    expect(parsedTwoPages.text.indexOf('晴语')).toBeLessThan(
      parsedTwoPages.text.indexOf('逻辑')
    );
    expect(parsedTwoPages.warnings).toEqual([]);

    // 2. 验证 /Parent 继承与页面局部 /Resources 覆盖共存
    const inheritedPdf = new TextEncoder().encode(
      [
        '%PDF-1.4',
        '1 0 obj',
        '<< /Type /Catalog /Pages 2 0 R >>',
        'endobj',
        '2 0 obj',
        '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 /Resources << /Font << /F1 5 0 R >> >> >>',
        'endobj',
        '3 0 obj',
        '<< /Type /Page /Parent 2 0 R /Contents 7 0 R >>',
        'endobj',
        '4 0 obj',
        '<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 8 0 R >> >> /Contents 10 0 R >>',
        'endobj',
        '5 0 obj',
        '<< /Type /Font /Subtype /Type0 /ToUnicode 6 0 R >>',
        'endobj',
        '6 0 obj',
        `<< /Length ${cmapPage1.length} >>`,
        'stream',
        cmapPage1,
        'endstream',
        'endobj',
        '7 0 obj',
        `<< /Length ${contentPage1.length} >>`,
        'stream',
        contentPage1,
        'endstream',
        'endobj',
        '8 0 obj',
        '<< /Type /Font /Subtype /Type0 /ToUnicode 9 0 R >>',
        'endobj',
        '9 0 obj',
        `<< /Length ${cmapPage2.length} >>`,
        'stream',
        cmapPage2,
        'endstream',
        'endobj',
        '10 0 obj',
        `<< /Length ${contentPage2.length} >>`,
        'stream',
        contentPage2,
        'endstream',
        'endobj',
        '%%EOF',
      ].join('\n')
    );
    const parsedInherited = await parseDocument({
      fileName: 'parent-inherited-f1.pdf',
      bytes: inheritedPdf,
    });
    expect(parsedInherited.text).toContain('晴语');
    expect(parsedInherited.text).toContain('逻辑');
    expect(parsedInherited.warnings).toEqual([]);

    // 3. 无法确定页面资源与内容流的对应作用域（多页定义冲突 /F1 且内容流未挂 /Contents）-> 发出明确中文告警
    const ambiguousPdf = new TextEncoder().encode(
      [
        '%PDF-1.4',
        '1 0 obj',
        '<< /Type /Page /Resources << /Font << /F1 3 0 R >> >> >>',
        'endobj',
        '2 0 obj',
        '<< /Type /Page /Resources << /Font << /F1 5 0 R >> >> >>',
        'endobj',
        '3 0 obj',
        '<< /Type /Font /Subtype /Type0 /ToUnicode 4 0 R >>',
        'endobj',
        '4 0 obj',
        `<< /Length ${cmapPage1.length} >>`,
        'stream',
        cmapPage1,
        'endstream',
        'endobj',
        '5 0 obj',
        '<< /Type /Font /Subtype /Type0 /ToUnicode 6 0 R >>',
        'endobj',
        '6 0 obj',
        `<< /Length ${cmapPage2.length} >>`,
        'stream',
        cmapPage2,
        'endstream',
        'endobj',
        '7 0 obj',
        `<< /Length ${contentPage1.length} >>`,
        'stream',
        contentPage1,
        'endstream',
        'endobj',
        '%%EOF',
      ].join('\n')
    );
    const parsedAmbiguous = await parseDocument({
      fileName: 'ambiguous-f1.pdf',
      bytes: ambiguousPdf,
    });
    expect(parsedAmbiguous.warnings).toContain(PDF_FONT_SCOPE_AMBIGUOUS_WARNING);
  });
});

// ---------------------------------------------------------------------------
// 2. 2200+ 字长文完整原文保留、分章多卡、哈希去重与 localOnly 零外发
// ---------------------------------------------------------------------------

describe('document import, full-text preservation, chapter split & localOnly', () => {
  it('preserves full 2200+ char rawSourceText on both offline and online import and hits tail unique keyword 100%', async () => {
    const tailTokenOffline = '离线尾段秘钥青铜罗盘七号';
    const tailTokenOnline = '在线尾段秘钥银白灯塔八号';

    const generateStructuredMock = vi.fn(async () => ({
      title: 'AI 提炼精简标题',
      dimension: 'cognition' as const,
      sourceLabel: '我的笔记 · AI 提炼',
      summary: 'AI 压缩后的极短摘要（不含末尾独有词）。',
      coreMechanism: 'AI 压缩后的简短核心机制。',
      commonPitfall: '避免陷入情绪化猜测。',
      mantra: '先分事实再看猜测。',
      exampleDialogue: '“我们可以先核对一下具体时间节点。”',
    }));

    const mockLlm: LLMProvider = {
      id: 'ep-mock-online',
      chat: vi.fn(async () => 'ok'),
      generateStructured: generateStructuredMock as LLMProvider['generateStructured'],
      testConnection: vi.fn(async () => ({
        ok: true,
        latencyMs: 12,
        message: 'ok',
      })),
    };

    const { repository, services } = await createHarness({ llmProvider: mockLlm });
    try {
      await services.settings.saveEndpointAndKey({
        providerId: 'deepseek',
        name: 'DeepSeek',
        baseUrl: 'https://api.deepseek.com/v1',
        model: 'deepseek-chat',
        requiresApiKey: true,
        apiKey: 'sk-test-online',
      });

      // 1. 离线 localOnly 导入 2400+ 字长文：严禁调用在线模型，且 100% 保留末尾正文
      const longOffline =
        '在真实沟通里，把事实和情绪拆开能明显降低对话阻力。'.repeat(100) +
        `\n最后一段独有复盘标记：${tailTokenOffline}。`;
      expect(longOffline.length).toBeGreaterThan(2200);

      const offlineRes = await services.knowledge.importUserNote({
        title: '长文离线测试',
        dimension: 'empathy',
        rawText: longOffline,
        localOnly: true,
      });
      expect(generateStructuredMock).not.toHaveBeenCalled();
      expect(offlineRes.usedSource).toBe('offline_rule');
      expect(offlineRes.item.rawSourceText).toBe(longOffline);
      expect(offlineRes.item.contentHash).toBe(computeContentHash(longOffline));

      const offlineHits = await services.knowledge.searchKnowledgeItems(
        tailTokenOffline,
        5
      );
      expect(offlineHits.length).toBeGreaterThan(0);
      expect(offlineHits[0]!.item.id).toBe(offlineRes.item.id);
      expect(offlineHits[0]!.matchedFields).toContain('rawSourceText');

      // 2. 在线导入 2400+ 字长文：即便 AI 摘要高度浓缩，仍完整保留 rawSourceText 且搜索末尾词 100% 命中
      const longOnline =
        '建立多假设思维能让你面对模糊反馈时更松弛从容。'.repeat(105) +
        `\n文末专属结论：${tailTokenOnline}。`;
      expect(longOnline.length).toBeGreaterThan(2200);

      const onlineRes = await services.knowledge.importKnowledgeNote({
        title: '长文在线测试',
        dimension: 'cognition',
        rawText: longOnline,
      });
      expect(generateStructuredMock).toHaveBeenCalledTimes(1);
      expect(onlineRes.usedSource).toBe('ai');
      expect(onlineRes.item.rawSourceText).toBe(longOnline);

      const onlineHits = await services.knowledge.searchKnowledgeItems(
        tailTokenOnline,
        5
      );
      expect(onlineHits.length).toBeGreaterThan(0);
      expect(onlineHits[0]!.item.id).toBe(onlineRes.item.id);
    } finally {
      await repository.close?.();
    }
  });

  it('splits multi-chapter book in previewDocumentImport with localOnly zero-egress and detects duplicate hashes on re-import', async () => {
    const generateStructuredMock = vi.fn(async () => {
      throw new Error('localOnly 模式下绝不应触发在线模型！');
    });
    const mockLlm: LLMProvider = {
      id: 'ep-should-not-call',
      chat: vi.fn(async () => 'never'),
      generateStructured: generateStructuredMock as LLMProvider['generateStructured'],
      testConnection: vi.fn(async () => ({ ok: true, latencyMs: 5, message: 'ok' })),
    };

    const { repository, services } = await createHarness({ llmProvider: mockLlm });
    try {
      await services.settings.saveEndpointAndKey({
        providerId: 'deepseek',
        name: 'DeepSeek',
        baseUrl: 'https://api.deepseek.com/v1',
        model: 'deepseek-chat',
        requiresApiKey: true,
        apiKey: 'sk-test-localonly',
      });

      const bookText = [
        '第一章 观察不带评判',
        '把评判换成具体行为描述，是沟通降噪的第一步。'.repeat(10),
        '',
        '第二章 精准命名情绪',
        '命名自己的情绪能直接安抚大脑杏仁核警报。'.repeat(10),
        '',
        '第三章 发出低压力小请求',
        '给对方留出体面退出权，关系反而更有安全感。尾章暗号：雪松港湾。'.repeat(6),
      ].join('\n');

      const preview1 = await services.knowledge.previewDocumentImport({
        title: '高情商沟通实操书',
        rawText: bookText,
        sourceLabel: '整书导入 · 高情商沟通实操书',
        dimension: 'empathy',
        localOnly: true,
      });

      expect(generateStructuredMock).not.toHaveBeenCalled();
      expect(preview1.usedSource).toBe('offline_rule');
      expect(preview1.cards).toHaveLength(3);
      expect(preview1.duplicateItems).toHaveLength(0);
      expect(preview1.cards[2]!.rawSourceText).toContain('雪松港湾');

      const commit1 = await services.knowledge.commitDocumentImport({
        cards: preview1.cards,
        sourceGroupId: preview1.sourceGroupId,
      });
      expect(commit1.createdItems).toHaveLength(3);
      expect(
        commit1.createdItems.every(
          (item) => item.sourceGroupId === preview1.sourceGroupId
        )
      ).toBe(true);

      // 重复预览同一本书：应精准检出全部 3 节 contentHash 重复提醒
      const previewDup = await services.knowledge.previewDocumentImport({
        title: '高情商沟通实操书（重复）',
        rawText: bookText,
        sourceLabel: '整书导入 · 重复测试',
        dimension: 'empathy',
        localOnly: true,
      });
      expect(previewDup.duplicateItems).toHaveLength(3);
      expect(previewDup.cards.every((c) => c.isDuplicate)).toBe(true);

      // commit 开启 skipDuplicates: true -> 跳过全部重复项，不重复写库
      const commitSkipped = await services.knowledge.commitDocumentImport({
        cards: previewDup.cards,
        sourceGroupId: previewDup.sourceGroupId,
        skipDuplicates: true,
      });
      expect(commitSkipped.createdItems).toHaveLength(0);
      expect(commitSkipped.skippedCount).toBe(3);
    } finally {
      await repository.close?.();
    }
  });
});

// ---------------------------------------------------------------------------
// 3. 防作弊评分（连续 4 次 18 位数字全拒）+ 同日防刷掌握度锁 + 诚实来源标注
// ---------------------------------------------------------------------------

describe('anti-cheat quiz grading & same-day mastery anti-farm lock', () => {
  it('rejects 4 consecutive 18-digit submissions with 0 XP, moves new card to learning and schedules tomorrow review consistently', async () => {
    const { repository, services } = await createHarness();
    try {
      const today = '2026-12-15';
      const before = await repository.knowledgeRepo.getItem('kb-1');
      expect(before?.mastery).toBe('new');
      expect(before?.nextReviewAt).toBeNull();

      for (let i = 0; i < 4; i += 1) {
        const res = await services.knowledge.submitQuizAttempt({
          knowledgeId: 'kb-1',
          quizId: `qz-cheat-${i}`,
          userAnswer: '123456789012345678',
          preferOffline: true,
          todayDate: today,
        });
        expect(res.evaluation.passed).toBe(false);
        expect(res.evaluation.inconclusive).toBe(false);
        expect(res.evaluation.source).toBe('offline_rule');
        expect(res.reward.awarded).toBe(false);
        expect(res.reward.totalXp).toBe(0);
        expect(res.item.mastery).toBe('learning');
        expect(res.item.reviewCount).toBe(0);
        expect(res.item.nextReviewAt).toBe('2026-12-16');
        expect(res.item.lastReviewedDate).toBeNull();
      }
    } finally {
      await repository.close?.();
    }
  });

  it('rejects title-only and copied sampleAnswers across default open quizzes with 0 XP, while passing genuine independent answers', async () => {
    const { repository, services } = await createHarness();
    try {
      const today = '2026-12-15';

      // 1. 只填标题“非暴力沟通四要素” -> 不通过、0 XP
      const titleOnlyRes = await services.knowledge.submitQuizAttempt({
        knowledgeId: 'kb-1',
        quizId: 'qz-1',
        userAnswer: '非暴力沟通四要素',
        preferOffline: true,
        todayDate: today,
      });
      expect(titleOnlyRes.evaluation.passed).toBe(false);
      expect(titleOnlyRes.evaluation.inconclusive).toBe(false);
      expect(titleOnlyRes.evaluation.highlight).toContain('仅复述知识点标题');
      expect(titleOnlyRes.reward.awarded).toBe(false);
      expect(titleOnlyRes.reward.totalXp).toBe(0);

      // 2. 照抄默认开放题参考答案（内置卡片动态开放题 + AI_QUIZ_BANK 全部开放题） -> 全部不通过、0 XP
      let copiedOpenCount = 0;
      for (const kb of BUILTIN_KNOWLEDGE_BASE) {
        const q = await services.knowledge.getQuizQuestion({
          knowledgeId: kb.id,
          attemptIndex: 0,
          preferOffline: true,
        });
        if (q.type === 'open' && q.sampleAnswer) {
          copiedOpenCount += 1;
          const res = await services.knowledge.submitQuizAttempt({
            knowledgeId: kb.id,
            quizId: q.id,
            question: q,
            userAnswer: q.sampleAnswer,
            preferOffline: true,
            todayDate: today,
          });
          expect(res.evaluation.passed).toBe(false);
          expect(res.evaluation.inconclusive).toBe(false);
          expect(res.reward.awarded).toBe(false);
          expect(res.reward.totalXp).toBe(0);
        }
      }
      expect(copiedOpenCount).toBeGreaterThanOrEqual(8);

      // 3. 独立高质量作答 -> 正常通过并发 10 XP
      const genuineRes = await services.knowledge.submitQuizAttempt({
        knowledgeId: 'kb-1',
        quizId: 'qz-1',
        userAnswer:
          '这周两次临时改期我心里确实有点失落，希望能提前一天告知我具体安排，我也好重新调整时间。',
        preferOffline: true,
        todayDate: today,
      });
      expect(genuineRes.evaluation.passed).toBe(true);
      expect(genuineRes.reward.awarded).toBe(true);
      expect(genuineRes.reward.totalXp).toBe(10);
    } finally {
      await repository.close?.();
    }
  });

  it('handles 675-char single-paragraph note explain quiz with 0 Zod errors, improved <= 600, and untruncated 675-char rawSourceText', async () => {
    const unit =
      '面对突发分歧时，先复述客观事实再表达内在感受与低压力小请求，能帮双方迅速回到协作状态。';
    const raw675 = unit.repeat(20).slice(0, 675);
    expect(raw675.length).toBe(675);

    const verboseOnlineLlm: LLMProvider = {
      id: 'ep-verbose-eval',
      chat: vi.fn(async () => 'ok'),
      generateStructured: vi.fn(async (messages: readonly LLMMessage[]) => {
        // 校验在线点评提示词包含 scenario / questionType / sampleAnswer 与防作弊底线
        const combined = messages.map((m) => m.content).join('\n');
        expect(combined).toContain('【题目场景】');
        expect(combined).toContain('【题型角度】');
        expect(combined).toContain('仅复述知识点标题');
        return {
          passed: true,
          matchedPoints: ['结合场景独立阐述核心原理'],
          highlight: '亮点总结：'.repeat(120), // 故意超过 300 字测试规范化截断
          improved: '进阶示范表达：'.repeat(150), // 故意超过 600 字测试规范化截断
        };
      }) as LLMProvider['generateStructured'],
      testConnection: vi.fn(async () => ({ ok: true, latencyMs: 10, message: 'ok' })),
    };

    const { repository, services } = await createHarness({
      llmProvider: verboseOnlineLlm,
    });
    try {
      const imported = await services.knowledge.importUserNote({
        title: '675字单段长笔记',
        dimension: 'empathy',
        rawText: raw675,
        preferOffline: true,
      });
      expect(imported.item.rawSourceText?.length).toBe(675);

      const explainQ = await services.knowledge.getQuizQuestion({
        knowledgeId: imported.item.id,
        mode: 'explain',
        preferOffline: true,
      });
      expect((explainQ.sampleAnswer ?? '').length).toBeLessThanOrEqual(420);

      // 离线提交 -> 0 Zod 报错且长度严格合规
      const offlineSubmit = await services.knowledge.submitQuizAttempt({
        knowledgeId: imported.item.id,
        quizId: explainQ.id,
        question: explainQ,
        userAnswer:
          '当沟通出现突发分歧时，我不会直接指责对方，而是先平静还原事实，再坦诚说感受并给一个低压力的小请求。',
        preferOffline: true,
        todayDate: '2026-12-15',
      });
      expect(offlineSubmit.evaluation.highlight.length).toBeLessThanOrEqual(
        QUIZ_EVAL_LIMITS.highlightMax
      );
      expect(offlineSubmit.evaluation.improved.length).toBeLessThanOrEqual(
        QUIZ_EVAL_LIMITS.improvedMax
      );

      // 在线超长模型点评同样被安全规范化，不抛 Zod 英文错误，且 DB rawSourceText 保持 675 字零截断
      await services.settings.saveEndpointAndKey({
        providerId: 'deepseek',
        name: 'DeepSeek',
        baseUrl: 'https://api.deepseek.com/v1',
        model: 'deepseek-chat',
        requiresApiKey: true,
        apiKey: 'sk-test-verbose',
      });
      const onlineSubmit = await services.knowledge.submitQuizAttempt({
        knowledgeId: imported.item.id,
        quizId: `${explainQ.id}-online`,
        question: explainQ,
        userAnswer:
          '在出现分歧时，先客观复述发生了什么，再说出自己的感受和一个容易配合的小请求，对方会更容易听进去。',
        todayDate: '2026-12-16',
      });
      expect(onlineSubmit.evaluation.source).toBe('ai');
      expect(onlineSubmit.evaluation.highlight.length).toBeLessThanOrEqual(
        QUIZ_EVAL_LIMITS.highlightMax
      );
      expect(onlineSubmit.evaluation.improved.length).toBeLessThanOrEqual(
        QUIZ_EVAL_LIMITS.improvedMax
      );

      const persisted = await repository.knowledgeRepo.getItem(imported.item.id);
      expect(persisted?.rawSourceText).toBe(raw675);
      expect(persisted?.rawSourceText?.length).toBe(675);
    } finally {
      await repository.close?.();
    }
  });

  it('enforces card-level localOnly isolation (0 online calls), marks mixed chapter distillation as mixed, and persists tomorrow review date on quiz fail', async () => {
    let chapterCall = 0;
    const generateStructuredMock = vi.fn(async () => {
      chapterCall += 1;
      if (chapterCall === 2) {
        throw new Error('第 2 章模型限流 429');
      }
      return {
        title: `在线提炼章节 ${chapterCall}`,
        dimension: 'cognition' as const,
        sourceLabel: '整书导入 · AI',
        summary: '通过清晰拆解事实与假设减少关系内耗。',
        coreMechanism: '把情绪与事实分开处理有助于稳定沟通节奏。',
        commonPitfall: '避免把猜测当成事实。',
        mantra: '先分事实再做判断。',
        exampleDialogue: '“我们先对齐一下具体时间安排吧。”',
      };
    });

    const mockLlm: LLMProvider = {
      id: 'ep-mixed-and-localonly',
      chat: vi.fn(async () => 'ok'),
      generateStructured: generateStructuredMock as LLMProvider['generateStructured'],
      testConnection: vi.fn(async () => ({ ok: true, latencyMs: 10, message: 'ok' })),
    };

    const { repository, services } = await createHarness({ llmProvider: mockLlm });
    try {
      await services.settings.saveEndpointAndKey({
        providerId: 'deepseek',
        name: 'DeepSeek',
        baseUrl: 'https://api.deepseek.com/v1',
        model: 'deepseek-chat',
        requiresApiKey: true,
        apiKey: 'sk-test-mixed',
      });

      // 1. 混合提炼：3 章中第 1、3 章 AI 成功，第 2 章失败回退本地 -> usedSource 必须为 'mixed'
      const threeChapterBook = [
        '# 第一章 稳定观察',
        '先陈述摄像机能拍到的客观事实。'.repeat(12),
        '',
        '## 第二章 情绪命名',
        '准确命名自身感受能降低杏仁核警报。'.repeat(12),
        '',
        '### 第三章 低压请求',
        '用具体、可拒绝的小请求促进互惠协作。'.repeat(12),
      ].join('\n');

      const mixedPreview = await services.knowledge.previewDocumentImport({
        title: '混合提炼测试书',
        rawText: threeChapterBook,
        dimension: 'empathy',
      });
      expect(mixedPreview.usedSource).toBe('mixed');
      expect(mixedPreview.aiChapterCount).toBe(2);
      expect(mixedPreview.offlineChapterCount).toBe(1);
      expect(mixedPreview.fallbackReason).toContain('429');
      expect(mixedPreview.cards.every((c) => c.localOnly === false)).toBe(true);

      // 2. 开启 localOnly 的卡片在有在线模型时：出题 & 点评均 0 外部调用
      const localPreview = await services.knowledge.previewDocumentImport({
        title: '仅本机隐私笔记',
        rawText: '私密复盘：面对亲密关系里的边界议题，先照顾好自己的真实节奏，再温和说明底线。',
        dimension: 'care',
        localOnly: true,
      });
      expect(localPreview.cards[0]!.localOnly).toBe(true);

      const committed = await services.knowledge.commitDocumentImport({
        cards: localPreview.cards,
        sourceGroupId: localPreview.sourceGroupId,
      });
      const localCard = committed.createdItems[0]!;
      expect(localCard.localOnly).toBe(true);

      generateStructuredMock.mockClear();

      const quizQ = await services.knowledge.getQuizQuestion({
        knowledgeId: localCard.id,
        mode: 'scenario',
      });
      expect(generateStructuredMock).not.toHaveBeenCalled();
      expect(quizQ.source).toBe('offline_rule');
      expect(quizQ.localOnlyBlockedOnline).toBe(true);

      const quizEval = await services.knowledge.submitQuizAttempt({
        knowledgeId: localCard.id,
        quizId: quizQ.id,
        question: quizQ,
        userAnswer:
          '面对这个情况我会先稳住自己的节奏，再温和清晰地说明我的底线与安排。',
        todayDate: '2026-12-15',
      });
      expect(generateStructuredMock).not.toHaveBeenCalled();
      expect(quizEval.localOnlyBlockedOnline).toBe(true);
      expect(quizEval.evaluation.source).toBe('offline_rule');

      // setKnowledgeLocalOnly 可动态切换内置/自建卡片的本机隔离状态
      const toggledOn = await services.knowledge.setKnowledgeLocalOnly('kb-1', true);
      expect(toggledOn.localOnly).toBe(true);
      const kb1Q = await services.knowledge.getQuizQuestion({
        knowledgeId: 'kb-1',
        mode: 'explain',
      });
      expect(generateStructuredMock).not.toHaveBeenCalled();
      expect(kb1Q.localOnlyBlockedOnline).toBe(true);

      // 3. 答错路径：把未来复习日拉近到明天并真正落库；原日期更早则保留更早日期；inconclusive 保持不变
      const today = '2026-12-15';
      const kb2Before = await repository.knowledgeRepo.getItem('kb-2');
      await repository.knowledgeRepo.upsertItem({
        ...kb2Before!,
        mastery: 'mastered',
        reviewCount: 2,
        nextReviewAt: '2026-12-22',
      });
      const kb2ChoiceQ = await services.knowledge.getQuizQuestion({
        knowledgeId: 'kb-2',
        mode: 'discriminate',
        preferOffline: true,
      });
      const kb2WrongOptionId = kb2ChoiceQ.options!.find((o) => !o.isCorrect)!.id;
      const wrongChoice = await services.knowledge.submitQuizAttempt({
        knowledgeId: 'kb-2',
        quizId: kb2ChoiceQ.id,
        question: kb2ChoiceQ,
        selectedOptionId: kb2WrongOptionId, // 错误选项
        todayDate: today,
      });
      expect(wrongChoice.evaluation.passed).toBe(false);
      expect(wrongChoice.evaluation.inconclusive).toBe(false);
      expect(wrongChoice.item.nextReviewAt).toBe('2026-12-16');
      expect(
        (await repository.knowledgeRepo.getItem('kb-2'))?.nextReviewAt
      ).toBe('2026-12-16');

      // 原日期更早（已逾期 2026-12-12）-> 保留更早日期 2026-12-12
      await repository.knowledgeRepo.upsertItem({
        ...kb2Before!,
        mastery: 'learning',
        reviewCount: 0,
        nextReviewAt: '2026-12-12',
      });
      const wrongOverdue = await services.knowledge.submitQuizAttempt({
        knowledgeId: 'kb-2',
        quizId: kb2ChoiceQ.id,
        question: kb2ChoiceQ,
        selectedOptionId: kb2WrongOptionId,
        todayDate: today,
      });
      expect(wrongOverdue.item.nextReviewAt).toBe('2026-12-12');

      // inconclusive === true -> 保持原 nextReviewAt 不变
      const kb1Before = await repository.knowledgeRepo.getItem('kb-1');
      await repository.knowledgeRepo.upsertItem({
        ...kb1Before!,
        mastery: 'mastered',
        nextReviewAt: '2026-12-25',
      });
      const inconclusiveRes = await services.knowledge.submitQuizAttempt({
        knowledgeId: 'kb-1',
        quizId: 'qz-1',
        userAnswer: '我觉得平时说话要礼貌一点，多照顾一下感受会更好。',
        preferOffline: true,
        todayDate: today,
      });
      expect(inconclusiveRes.evaluation.inconclusive).toBe(true);
      expect(inconclusiveRes.item.nextReviewAt).toBe('2026-12-25');
    } finally {
      await repository.close?.();
    }
  });

  it('advances mastery once on first genuine pass today, then locks same-day 2nd-4th passes (alreadyAdvancedToday=true, nextReviewAt unchanged, 0 XP)', async () => {
    const { repository, services } = await createHarness();
    try {
      const today = '2026-12-15';
      const goodAnswer =
        '这周两次临时改期我心里确实有点小失落，希望下周确定时间后能提前一天告诉我好不好？';

      // 第 1 次真实答对 -> 推进 1 步（mastered, reviewCount=1, nextReviewAt=+3d, lastReviewedDate=today, +10 XP）
      const first = await services.knowledge.submitQuizAttempt({
        knowledgeId: 'kb-1',
        quizId: 'qz-1',
        userAnswer: goodAnswer,
        preferOffline: true,
        todayDate: today,
      });
      expect(first.evaluation.passed).toBe(true);
      expect(first.alreadyAdvancedToday).toBe(false);
      expect(first.item.mastery).toBe('mastered');
      expect(first.item.reviewCount).toBe(1);
      expect(first.item.nextReviewAt).toBe('2026-12-18');
      expect(first.item.lastReviewedDate).toBe(today);
      expect(first.reward.awarded).toBe(true);
      expect(first.reward.totalXp).toBe(10);

      // 同日第 2–4 次重复提交（即使换不同 quizId）-> 锁定进度、不推日期、不发 XP！
      for (let i = 2; i <= 4; i += 1) {
        const repeat = await services.knowledge.submitQuizAttempt({
          knowledgeId: 'kb-1',
          quizId: `qz-1-repeat-${i}`,
          userAnswer: goodAnswer,
          preferOffline: true,
          todayDate: today,
        });
        expect(repeat.evaluation.passed).toBe(true);
        expect(repeat.alreadyAdvancedToday).toBe(true);
        expect(repeat.evaluation.alreadyAdvancedToday).toBe(true);
        expect(repeat.item.reviewCount).toBe(1);
        expect(repeat.item.nextReviewAt).toBe('2026-12-18');
        expect(repeat.reward.awarded).toBe(false);
        expect(repeat.reward.totalXp).toBe(0);
      }

      // 到复习日（2026-12-18）再次答对 -> 允许推进下一步（reviewCount=2, +7d -> 2026-12-25）
      const nextDuePass = await services.knowledge.submitQuizAttempt({
        knowledgeId: 'kb-1',
        quizId: 'qz-1-day4',
        userAnswer: goodAnswer,
        preferOffline: true,
        todayDate: '2026-12-18',
      });
      expect(nextDuePass.alreadyAdvancedToday).toBe(false);
      expect(nextDuePass.item.reviewCount).toBe(2);
      expect(nextDuePass.item.nextReviewAt).toBe('2026-12-25');
      expect(nextDuePass.item.lastReviewedDate).toBe('2026-12-18');
      expect(nextDuePass.reward.awarded).toBe(true);
    } finally {
      await repository.close?.();
    }
  });

  it('marks honest source=offline_rule and fallbackReason when online AI quiz grading fails', async () => {
    const failingLlm: LLMProvider = {
      id: 'ep-fail-quiz',
      chat: vi.fn(async () => {
        throw new Error('上游超时');
      }),
      generateStructured: vi.fn(async () => {
        throw new Error('503 服务暂不可用');
      }),
      testConnection: vi.fn(async () => ({ ok: false, latencyMs: 10, message: 'fail' })),
    };

    const { repository, services } = await createHarness({ llmProvider: failingLlm });
    try {
      await services.settings.saveEndpointAndKey({
        providerId: 'deepseek',
        name: 'DeepSeek',
        baseUrl: 'https://api.deepseek.com/v1',
        model: 'deepseek-chat',
        requiresApiKey: true,
        apiKey: 'sk-test-fail',
      });

      const res = await services.knowledge.submitQuizAttempt({
        knowledgeId: 'kb-1',
        quizId: 'qz-1',
        userAnswer:
          '这周两次临时改期我确实有点小失落，希望下周定下来后能提前一天告诉我。',
        todayDate: '2026-12-15',
      });
      expect(res.usedOfflineFallback).toBe(true);
      expect(res.evaluation.source).toBe('offline_rule');
      expect(res.evaluation.fallbackReason).toContain('503');
    } finally {
      await repository.close?.();
    }
  });
});

// ---------------------------------------------------------------------------
// 4. 统一学习队列（近 3 天去重 + 当天稳定 + 换一篇 + 无假复习）+ 4 题型轮换 + 仅抽查日计入 streak
// ---------------------------------------------------------------------------

describe('unified study queue, 4-mode dynamic quiz & active learning streak', () => {
  it('shares unified queue between Today and Knowledge, persists 3-day history, stays stable on refresh and swaps on shuffleSeed', async () => {
    const { repository, endpointConfigStore, services } = await createHarness();
    try {
      const day1 = '2026-12-15';

      // 首启全部为 new，无任何到期复习 -> 不把 new 标为 review
      const todayState1 = await services.checkin.loadTodayState(day1);
      expect(todayState1.dailyStudyQueue).toHaveLength(1);
      expect(todayState1.dailyStudyQueue[0]!.kind).toBe('new');
      const day1NewId = todayState1.dailyStudyQueue[0]!.item.id;

      // 当天知识页调用统一队列 + 首页刷新 -> 保持稳定返回同一张卡
      const kbQueueRefresh = await services.knowledge.getDailyStudyQueue({
        todayDate: day1,
      });
      expect(kbQueueRefresh[0]!.item.id).toBe(day1NewId);

      const historyAfterDay1 =
        await endpointConfigStore.getRecentRecommendedHistory();
      expect(historyAfterDay1[day1]).toContain(day1NewId);

      // 手动“换一篇”（shuffleSeed = 1）立即换到不同卡片
      const swappedQueue = await services.knowledge.getDailyStudyQueue({
        todayDate: day1,
        shuffleSeed: 1,
        recordHistory: false,
      });
      expect(swappedQueue[0]!.item.id).not.toBe(day1NewId);

      // 次日（2026-12-16）自动避开近 3 天推荐过的 day1NewId
      const day2Queue = await services.knowledge.getDailyStudyQueue({
        todayDate: '2026-12-16',
      });
      expect(day2Queue[0]!.item.id).not.toBe(day1NewId);
    } finally {
      await repository.close?.();
    }
  });

  it('rotates all 4 dynamic quiz modes for custom cards and grades dynamic discriminate choices accurately', async () => {
    const { repository, services } = await createHarness();
    try {
      const imported = await services.knowledge.importUserNote({
        title: '自建沟通复盘法',
        dimension: 'expression',
        rawText:
          '先讲核心结论，再补充背景数据。\n口诀：先抛结论再给案例，绝不绕弯。\n误区：不要铺垫五分钟还没亮明立场。\n示例：“我建议把上线拆成两期，第一期先验证核心转化。”',
        localOnly: true,
      });

      const modes = new Set<string>();
      let discriminateQuestionId = '';
      let correctOptionId = '';

      for (let i = 0; i < 4; i += 1) {
        const q = await services.knowledge.getQuizQuestion({
          knowledgeId: imported.item.id,
          attemptIndex: i,
          preferOffline: true,
        });
        modes.add(q.mode);
        if (q.mode === 'discriminate') {
          discriminateQuestionId = q.id;
          correctOptionId = q.options!.find((o) => o.isCorrect)!.id;
        }
      }

      expect(Array.from(modes).sort()).toEqual([...DYNAMIC_QUIZ_MODES].sort());
      expect(discriminateQuestionId).toBeTruthy();

      // 直接用动态题 ID 提交选择题选项，能准确判对并推进掌握度
      const submitRes = await services.knowledge.submitQuizAttempt({
        knowledgeId: imported.item.id,
        quizId: discriminateQuestionId,
        selectedOptionId: correctOptionId,
        todayDate: '2026-12-15',
      });
      expect(submitRes.evaluation.passed).toBe(true);
      expect(submitRes.item.mastery).toBe('mastered');
      expect(submitRes.reward.awarded).toBe(true);
      expect(submitRes.reward.totalXp).toBe(10);
    } finally {
      await repository.close?.();
    }
  });

  it('跨卡提交时拒绝旧题，当前卡的掌握度、日期与经验流水不变', async () => {
    const { repository, services } = await createHarness();
    try {
      const old = await services.knowledge.getQuizQuestion({
        knowledgeId: 'kb-2', mode: 'discriminate', preferOffline: true,
      });
      const active = await services.knowledge.getQuizQuestion({
        knowledgeId: 'kb-3', mode: 'discriminate', preferOffline: true,
      });
      const before = await repository.exportSnapshot();
      const option = old.options!.find(o => o.isCorrect)!.id;
      for (const [quizId, question] of [
        [old.id, old], [active.id, old], [old.id, active],
        [active.id, { ...old, knowledgeId: 'kb-3' }],
      ] as const) {
        await expect(services.knowledge.submitQuizAttempt({
          knowledgeId: 'kb-3', quizId, question, selectedOptionId: option, preferOffline: true,
        })).rejects.toThrow(/题目.*当前/);
      }
      const after = await repository.exportSnapshot();
      expect(after.tables.knowledge_items).toEqual(before.tables.knowledge_items);
      expect(after.tables.xp_ledger).toEqual(before.tables.xp_ledger);
    } finally {
      await repository.close?.();
    }
  });

  it('重开同一道动态题时保留题号、轮次和选项，其他卡的题号不参与出题', async () => {
    const { repository, services } = await createHarness();
    try {
      const item = (await repository.knowledgeRepo.getItem('kb-2'))!;
      const original = await services.knowledge.getQuizQuestion({
        knowledgeId: item.id, attemptIndex: 7, mode: 'discriminate', preferOffline: true,
      });
      await repository.knowledgeRepo.upsertItem({ ...item, reviewCount: item.reviewCount + 1 });
      const reopened = await services.knowledge.getQuizQuestion({
        knowledgeId: item.id, quizId: original.id, preferOffline: true,
      });
      expect(reopened).toEqual(original);
      const other = { knowledgeId: 'kb-3', preferOffline: true };
      expect(await services.knowledge.getQuizQuestion({ ...other, quizId: original.id }))
        .toEqual(await services.knowledge.getQuizQuestion(other));
    } finally {
      await repository.close?.();
    }
  });

  it.each(['cancel', 'replace'] as const)('等候成绩写入期间发生 %s 则不改写当前文章或奖励', async action => {
    const { repository, services } = await createHarness();
    try {
      const knowledgeId = 'kb-2';
      const question = await services.knowledge.getQuizQuestion({ knowledgeId, preferOffline: true, mode: 'discriminate' });
      const before = await repository.exportSnapshot();
      const abort = new AbortController();
      const original = (await repository.knowledgeRepo.getItem(knowledgeId))!;
      const current = action === 'cancel' ? original : { ...original, rawSourceText: '同编号新导入的章节' };
      const run = repository.runInTransaction.bind(repository);
      vi.spyOn(repository, 'runInTransaction').mockImplementationOnce(async work => {
        if (action === 'cancel') abort.abort();
        else await repository.knowledgeRepo.upsertItem(current);
        return run(work);
      });
      await expect(services.knowledge.submitQuizAttempt({
        knowledgeId, quizId: question.id, question, selectedOptionId: question.options!.find(o => o.isCorrect)!.id,
        preferOffline: true, signal: abort.signal,
      })).rejects.toThrow(action === 'cancel' ? /取消/ : /章节/);
      expect(await repository.knowledgeRepo.getItem(knowledgeId)).toEqual(current);
      expect((await repository.exportSnapshot()).tables.xp_ledger).toEqual(before.tables.xp_ledger);
    } finally {
      await repository.close?.();
    }
  });

  it('条目编号包含冒号时仍可以只凭动态题号复现并提交选择题', async () => {
    const { repository, services } = await createHarness();
    try {
      const item = (await repository.knowledgeRepo.getItem('kb-2'))!;
      const knowledgeId = 'source:vol:002';
      await repository.knowledgeRepo.upsertItem({ ...item, id: knowledgeId });
      const q = await services.knowledge.getQuizQuestion({ knowledgeId, mode: 'discriminate', preferOffline: true });
      const result = await services.knowledge.submitQuizAttempt({
        knowledgeId, quizId: q.id, selectedOptionId: q.options!.find(o => o.isCorrect)!.id, preferOffline: true,
      });
      expect(result.evaluation.passed).toBe(true);
      expect(result.item.id).toBe(knowledgeId);
    } finally {
      await repository.close?.();
    }
  });

  it('counts quiz-only active learning day into Today streak even with zero daily checkins', async () => {
    const { repository, services } = await createHarness({
      clockIso: '2026-12-15T10:00:00.000Z',
    });
    try {
      // 未做任何每日打卡，仅完成一次知识抽查
      const kb2ChoiceQ = await services.knowledge.getQuizQuestion({
        knowledgeId: 'kb-2',
        mode: 'discriminate',
        preferOffline: true,
      });
      const kb2RightOptionId = kb2ChoiceQ.options!.find((o) => o.isCorrect)!.id;
      const quizRes = await services.knowledge.submitQuizAttempt({
        knowledgeId: 'kb-2',
        quizId: kb2ChoiceQ.id,
        question: kb2ChoiceQ,
        selectedOptionId: kb2RightOptionId,
        todayDate: '2026-12-15',
      });
      expect(quizRes.evaluation.passed).toBe(true);
      expect(quizRes.reward.awarded).toBe(true);

      const todayState = await services.checkin.loadTodayState('2026-12-15');
      expect(todayState.streak.currentStreak).toBe(1);
      expect(todayState.streak.todayCompleted).toBe(true);
      expect(todayState.streak.lastActiveDate).toBe('2026-12-15');
    } finally {
      await repository.close?.();
    }
  });

  it('v2.4: blocks all 24 prompt/scenario copy submissions across 12 builtin cards x (rewrite + scenario) with 0 pass and 0 XP', async () => {
    const generateStructuredMock = vi.fn(async () => ({
      passed: true,
      matchedPoints: ['should-never-be-called'],
      highlight: 'should-never-be-called',
      improved: 'should-never-be-called',
    }));
    const mockLlm: LLMProvider = {
      id: 'ep-cheat-guard',
      chat: vi.fn(async () => 'ok'),
      generateStructured: generateStructuredMock as LLMProvider['generateStructured'],
      testConnection: vi.fn(async () => ({ ok: true, latencyMs: 5, message: 'ok' })),
    };

    const { repository, services } = await createHarness({ llmProvider: mockLlm });
    try {
      await services.settings.saveEndpointAndKey({
        providerId: 'deepseek',
        name: 'DeepSeek',
        baseUrl: 'https://api.deepseek.com/v1',
        model: 'deepseek-chat',
        requiresApiKey: true,
        apiKey: 'sk-test-guard',
      });

      let totalBlocked = 0;
      for (const kb of BUILTIN_KNOWLEDGE_BASE) {
        for (const mode of ['rewrite', 'scenario'] as const) {
          const q = await services.knowledge.getQuizQuestion({
            knowledgeId: kb.id,
            mode,
            preferOffline: true,
          });
          // 交替复制题干与场景原文提交
          const copiedPayload = mode === 'rewrite' ? q.question : q.scenario;
          const res = await services.knowledge.submitQuizAttempt({
            knowledgeId: kb.id,
            quizId: q.id,
            question: q,
            userAnswer: copiedPayload,
            todayDate: '2026-12-16',
          });
          expect(res.evaluation.passed).toBe(false);
          expect(res.evaluation.inconclusive).toBe(false);
          expect(res.evaluation.highlight).toContain(
            '检测到回答直接复述了题目或场景本身，请用自己的话给出回应'
          );
          expect(res.reward.awarded).toBe(false);
          expect(res.reward.totalXp).toBe(0);
          totalBlocked += 1;
        }
      }
      expect(totalBlocked).toBe(BUILTIN_KNOWLEDGE_BASE.length * 2);
      // 本地防作弊门禁直接拦截，绝不浪费在线模型配额
      expect(generateStructuredMock).not.toHaveBeenCalled();
    } finally {
      await repository.close?.();
    }
  });

  it('v2.4: moves brand-new card to learning with nextReviewAt=+1d and 0 XP on wrong answer (Dec 16), hitting Dec 17 due review queue and review filter 100%', async () => {
    const { repository, services } = await createHarness({
      clockIso: '2026-12-16T09:00:00.000Z',
    });
    try {
      const before = await repository.knowledgeRepo.getItem('kb-2');
      expect(before?.mastery).toBe('new');
      expect(before?.nextReviewAt).toBeNull();

      // 12 月 16 日对全新卡明确答错（选错选项）
      const kb2ChoiceQ = await services.knowledge.getQuizQuestion({
        knowledgeId: 'kb-2',
        mode: 'discriminate',
        preferOffline: true,
      });
      const kb2WrongOptionId = kb2ChoiceQ.options!.find((o) => !o.isCorrect)!.id;
      const wrongRes = await services.knowledge.submitQuizAttempt({
        knowledgeId: 'kb-2',
        quizId: kb2ChoiceQ.id,
        question: kb2ChoiceQ,
        selectedOptionId: kb2WrongOptionId,
        todayDate: '2026-12-16',
      });
      expect(wrongRes.evaluation.passed).toBe(false);
      expect(wrongRes.evaluation.inconclusive).toBe(false);
      expect(wrongRes.reward.awarded).toBe(false);
      expect(wrongRes.reward.totalXp).toBe(0);
      expect(wrongRes.item.mastery).toBe('learning');
      expect(wrongRes.item.nextReviewAt).toBe('2026-12-17');

      const persisted = await repository.knowledgeRepo.getItem('kb-2');
      expect(persisted?.mastery).toBe('learning');
      expect(persisted?.nextReviewAt).toBe('2026-12-17');
      expect(isDueForReview(persisted!, '2026-12-16')).toBe(false);
      expect(isDueForReview(persisted!, '2026-12-17')).toBe(true);
      expect(getEffectiveMastery(persisted!, '2026-12-17')).toBe('review');

      // 切到 12 月 17 日：首页 loadTodayState 与知识页 getDailyStudyQueue 均 100% 命中该到期复习卡
      const todayStateDec17 = await services.checkin.loadTodayState('2026-12-17');
      const homeReview = todayStateDec17.dailyStudyQueue.find(
        (rec) => rec.kind === 'review'
      );
      expect(homeReview).toBeTruthy();
      expect(homeReview!.item.id).toBe('kb-2');

      const kbQueueDec17 = await services.knowledge.getDailyStudyQueue({
        todayDate: '2026-12-17',
      });
      const kbReview = kbQueueDec17.find((rec) => rec.kind === 'review');
      expect(kbReview).toBeTruthy();
      expect(kbReview!.item.id).toBe('kb-2');

      // 知识库「待复习」筛选同样 100% 命中该卡
      const allItems = await services.knowledge.listKnowledge();
      const dueList = allItems.filter(
        (item) => getEffectiveMastery(item, '2026-12-17') === 'review'
      );
      expect(dueList.map((item) => item.id)).toContain('kb-2');
    } finally {
      await repository.close?.();
    }
  });

  it('v2.4: zero-skip deck cycle covers 12/12 builtin cards and 3/3 cards without omissions, stays stable on refresh, and keeps due reviews independent', async () => {
    const { repository, services } = await createHarness({
      clockIso: '2026-12-16T09:00:00.000Z',
    });
    try {
      const day = '2026-12-16';
      // 1. 空白库全部内置新卡连续轮播：全部覆盖无 1 张遗漏（含《细节赞美与低压力邀约校准》）
      const seenAll: string[] = [];
      let prevId: string | undefined;
      for (let step = 0; step < BUILTIN_KNOWLEDGE_BASE.length; step += 1) {
        const q = await services.knowledge.getDailyStudyQueue({
          todayDate: day,
          shuffleSeed: step,
          excludeNewIds: prevId ? [prevId] : undefined,
        });
        const newRec = q.find((r) => r.kind === 'new')!;
        expect(newRec).toBeTruthy();
        if (prevId) {
          expect(newRec.item.id).not.toBe(prevId);
        }
        seenAll.push(newRec.item.id);
        prevId = newRec.item.id;
      }
      expect(new Set(seenAll).size).toBe(BUILTIN_KNOWLEDGE_BASE.length);
      const titlesAll = new Set(
        seenAll.map((id) => BUILTIN_KNOWLEDGE_BASE.find((b) => b.id === id)?.title)
      );
      expect(titlesAll.has('细节赞美与低压力邀约校准')).toBe(true);

      // 当天刷新（shuffleSeed=0 无排除）保持当前位置稳定
      const refreshed = await services.knowledge.getDailyStudyQueue({
        todayDate: day,
      });
      expect(refreshed.find((r) => r.kind === 'new')?.item.id).toBe(prevId);
    } finally {
      await repository.close?.();
    }

    // 2. 仅剩 3 张未学新卡 + 1 张到期复习卡：连续换 3 次覆盖全部 3/3，第 4 次开启新一轮，到期复习槽位完全独立不受影响
    const { repository: repo3, services: svc3 } = await createHarness({
      clockIso: '2026-12-16T09:00:00.000Z',
    });
    try {
      const all = await repo3.knowledgeRepo.listItems();
      const keepNewIds = new Set(['kb-1', 'kb-2', 'kb-3']);
      for (const item of all) {
        if (!keepNewIds.has(item.id)) {
          await repo3.knowledgeRepo.upsertItem({
            ...item,
            mastery: item.id === 'kb-4' ? 'learning' : 'mastered',
            nextReviewAt: item.id === 'kb-4' ? '2026-12-16' : '2026-12-30',
            reviewCount: item.id === 'kb-4' ? 0 : 1,
          });
        }
      }

      const round1: string[] = [];
      let lastId: string | undefined;
      for (let step = 0; step < 3; step += 1) {
        const q = await svc3.knowledge.getDailyStudyQueue({
          todayDate: '2026-12-16',
          shuffleSeed: step,
          excludeNewIds: lastId ? [lastId] : undefined,
        });
        const newRec = q.find((r) => r.kind === 'new')!;
        const reviewRec = q.find((r) => r.kind === 'review')!;
        expect(reviewRec.item.id).toBe('kb-4');
        round1.push(newRec.item.id);
        lastId = newRec.item.id;
      }
      expect(new Set(round1).size).toBe(3);

      // 第 4 次开启新一轮（不与第 3 次连重），且第 4..6 次再次完整覆盖 3/3
      const round2: string[] = [];
      for (let step = 3; step < 6; step += 1) {
        const q = await svc3.knowledge.getDailyStudyQueue({
          todayDate: '2026-12-16',
          shuffleSeed: step,
          excludeNewIds: lastId ? [lastId] : undefined,
        });
        const newRec = q.find((r) => r.kind === 'new')!;
        const reviewRec = q.find((r) => r.kind === 'review')!;
        expect(reviewRec.item.id).toBe('kb-4');
        expect(newRec.item.id).not.toBe(lastId);
        round2.push(newRec.item.id);
        lastId = newRec.item.id;
      }
      expect(new Set(round2).size).toBe(3);
    } finally {
      await repo3.close?.();
    }
  });
});

// ---------------------------------------------------------------------------
// 5. 跨平台文档选择器（原生 expo-document-picker + expo-file-system & Web DOM）
// ---------------------------------------------------------------------------

describe('filePicker (native & web structured PickDocumentResult)', () => {
  it('handles picked, cancelled, unsupported_format and unavailable paths on native filePicker', async () => {
    const g = globalThis as Record<string, unknown>;
    const prevPicker = g.__LUMITALK_DOCUMENT_PICKER__;
    const prevFs = g.__LUMITALK_FILE_SYSTEM__;

    try {
      // 1. 选择支持的 .md 文档并经由 expo-file-system File.bytes() 读取
      const mdPayload = new TextEncoder().encode('# 沟通笔记\n先观察再表达。');
      g.__LUMITALK_DOCUMENT_PICKER__ = {
        getDocumentAsync: vi.fn(async () => ({
          canceled: false,
          assets: [
            {
              name: 'notes.md',
              uri: 'file:///cache/notes.md',
              mimeType: 'text/markdown',
            },
          ],
        })),
      };
      g.__LUMITALK_FILE_SYSTEM__ = {
        File: class MockExpoFile {
          constructor(public readonly uri: string) {}
          async bytes() {
            return mdPayload;
          }
        },
      };

      const picked = await pickDocumentNative();
      expect(picked.status).toBe('picked');
      if (picked.status === 'picked') {
        expect(picked.fileName).toBe('notes.md');
        expect(new TextDecoder().decode(picked.bytes)).toContain('沟通笔记');
      }

      const compat = await pickLocalDocumentFileNative();
      expect(compat?.fileName).toBe('notes.md');
      expect(compat?.bytes.byteLength).toBe(mdPayload.byteLength);

      // 2. 用户取消选择 -> cancelled
      g.__LUMITALK_DOCUMENT_PICKER__ = {
        getDocumentAsync: vi.fn(async () => ({
          canceled: true,
          assets: null,
        })),
      };
      expect(await pickDocumentNative()).toEqual({ status: 'cancelled' });
      expect(await pickLocalDocumentFileNative()).toBeNull();

      // 3. 选择不支持的扩展名（如 .png / .exe）-> unsupported_format
      g.__LUMITALK_DOCUMENT_PICKER__ = {
        getDocumentAsync: vi.fn(async () => ({
          canceled: false,
          assets: [
            {
              name: 'photo.png',
              uri: 'file:///cache/photo.png',
              mimeType: 'image/png',
            },
          ],
        })),
      };
      const unsupported = await pickDocumentNative();
      expect(unsupported.status).toBe('unsupported_format');
      if (unsupported.status === 'unsupported_format') {
        expect(unsupported.fileName).toBe('photo.png');
        expect(unsupported.message).toContain('.pdf');
      }
    } finally {
      if (prevPicker === undefined) delete g.__LUMITALK_DOCUMENT_PICKER__;
      else g.__LUMITALK_DOCUMENT_PICKER__ = prevPicker;
      if (prevFs === undefined) delete g.__LUMITALK_FILE_SYSTEM__;
      else g.__LUMITALK_FILE_SYSTEM__ = prevFs;
    }
  });

  it('handles picked, cancelled, unsupported_format and unavailable paths on web filePicker', async () => {
    const g = globalThis as Record<string, unknown>;
    const prevDoc = g.document;
    const prevWin = g.window;

    const createMockWebDom = (behavior: 'pick_txt' | 'cancel' | 'unsupported_zip') => {
      const listeners = new Map<string, (() => void)[]>();
      const fakeInput = {
        type: '',
        accept: '',
        multiple: false,
        files: null as { length: number; [idx: number]: unknown } | null,
        style: {} as Record<string, string>,
        addEventListener(ev: string, fn: () => void) {
          const list = listeners.get(ev) ?? [];
          list.push(fn);
          listeners.set(ev, list);
        },
        removeEventListener(ev: string, fn: () => void) {
          const list = (listeners.get(ev) ?? []).filter((f) => f !== fn);
          listeners.set(ev, list);
        },
        click() {
          queueMicrotask(() => {
            if (behavior === 'cancel') {
              for (const fn of listeners.get('cancel') ?? []) fn();
              return;
            }
            const fileName = behavior === 'pick_txt' ? 'study.txt' : 'archive.zip';
            const content = new TextEncoder().encode('Web 文档内容测试').buffer;
            fakeInput.files = {
              length: 1,
              0: {
                name: fileName,
                type: behavior === 'pick_txt' ? 'text/plain' : 'application/zip',
                arrayBuffer: async () => content,
              },
            };
            for (const fn of listeners.get('change') ?? []) fn();
          });
        },
        remove: vi.fn(),
      };

      return {
        doc: {
          createElement: vi.fn(() => fakeInput),
          body: { appendChild: vi.fn() },
        },
        win: {
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
        },
      };
    };

    try {
      // 无 DOM 环境 -> unavailable
      delete g.document;
      delete g.window;
      const unavailable = await pickDocumentWeb();
      expect(unavailable.status).toBe('unavailable');

      // 1. 选择合法 .txt -> picked
      const domPick = createMockWebDom('pick_txt');
      g.document = domPick.doc;
      g.window = domPick.win;
      const picked = await pickDocumentWeb();
      expect(picked.status).toBe('picked');
      if (picked.status === 'picked') {
        expect(picked.fileName).toBe('study.txt');
        expect(new TextDecoder().decode(picked.bytes)).toBe('Web 文档内容测试');
      }
      const compatWeb = await pickLocalDocumentFileWeb();
      expect(compatWeb?.fileName).toBe('study.txt');

      // 2. 取消 -> cancelled
      const domCancel = createMockWebDom('cancel');
      g.document = domCancel.doc;
      g.window = domCancel.win;
      expect(await pickDocumentWeb()).toEqual({ status: 'cancelled' });

      // 3. 不支持的格式 .zip -> unsupported_format
      const domBad = createMockWebDom('unsupported_zip');
      g.document = domBad.doc;
      g.window = domBad.win;
      const badRes = await pickDocumentWeb();
      expect(badRes.status).toBe('unsupported_format');
      if (badRes.status === 'unsupported_format') {
        expect(badRes.fileName).toBe('archive.zip');
      }
    } finally {
      if (prevDoc === undefined) delete g.document;
      else g.document = prevDoc;
      if (prevWin === undefined) delete g.window;
      else g.window = prevWin;
    }
  });
});

// ---------------------------------------------------------------------------
// 6. v2.5 复测报告 6 项专项回归测试
// ---------------------------------------------------------------------------

function buildIncrementalPdfWithReplacedContents(): Uint8Array {
  const olderStream = 'BT\n(OLDER Draft Should Not Appear) Tj\nET';
  const currentStream = 'BT\n(CURRENT Active Content V2) Tj\nET';

  // Revision 1: Page 3 -> Contents 4 (OLDER)
  const parts: string[] = [];
  let cursor = 0;
  const pushStr = (s: string) => {
    parts.push(s);
    cursor += s.length;
  };
  const offsets1 = new Map<number, number>();
  const addObj = (id: number, body: string, targetOffsets: Map<number, number>) => {
    targetOffsets.set(id, cursor);
    pushStr(`${id} 0 obj\n${body}\nendobj\n`);
  };

  pushStr('%PDF-1.4\n');
  addObj(1, '<< /Type /Catalog /Pages 2 0 R >>', offsets1);
  addObj(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', offsets1);
  addObj(3, '<< /Type /Page /Parent 2 0 R /Contents 4 0 R >>', offsets1);
  addObj(
    4,
    `<< /Length ${olderStream.length} >>\nstream\n${olderStream}\nendstream`,
    offsets1
  );

  const xref1Offset = cursor;
  pushStr('xref\n0 5\n0000000000 65535 f \n');
  for (let id = 1; id <= 4; id += 1) {
    pushStr(`${String(offsets1.get(id)!).padStart(10, '0')} 00000 n \n`);
  }
  pushStr(`trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n${xref1Offset}\n%%EOF\n`);

  // Revision 2 (incremental update): Page 3 updated -> Contents 5 (CURRENT), old obj 4 still in bytes
  const offsets2 = new Map<number, number>();
  addObj(3, '<< /Type /Page /Parent 2 0 R /Contents 5 0 R >>', offsets2);
  addObj(
    5,
    `<< /Length ${currentStream.length} >>\nstream\n${currentStream}\nendstream`,
    offsets2
  );

  const xref2Offset = cursor;
  pushStr('xref\n');
  pushStr(`3 1\n${String(offsets2.get(3)!).padStart(10, '0')} 00000 n \n`);
  pushStr(`5 1\n${String(offsets2.get(5)!).padStart(10, '0')} 00000 n \n`);
  pushStr(
    `trailer\n<< /Size 6 /Root 1 0 R /Prev ${xref1Offset} >>\nstartxref\n${xref2Offset}\n%%EOF\n`
  );

  return new TextEncoder().encode(parts.join(''));
}

function buildIncrementalPdfWithNewRootAndRemovedOldPage(): Uint8Array {
  const olderStream = 'BT\n(OLDER Removed Page Text) Tj\nET';
  const currentStream = 'BT\n(CURRENT New Root Text) Tj\nET';

  const parts: string[] = [];
  let cursor = 0;
  const pushStr = (s: string) => {
    parts.push(s);
    cursor += s.length;
  };
  const offsets1 = new Map<number, number>();
  const addObj = (id: number, body: string, targetOffsets: Map<number, number>) => {
    targetOffsets.set(id, cursor);
    pushStr(`${id} 0 obj\n${body}\nendobj\n`);
  };

  pushStr('%PDF-1.4\n');
  addObj(1, '<< /Type /Catalog /Pages 2 0 R >>', offsets1);
  addObj(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', offsets1);
  addObj(3, '<< /Type /Page /Parent 2 0 R /Contents 4 0 R >>', offsets1);
  addObj(
    4,
    `<< /Length ${olderStream.length} >>\nstream\n${olderStream}\nendstream`,
    offsets1
  );

  const xref1Offset = cursor;
  pushStr('xref\n0 5\n0000000000 65535 f \n');
  for (let id = 1; id <= 4; id += 1) {
    pushStr(`${String(offsets1.get(id)!).padStart(10, '0')} 00000 n \n`);
  }
  pushStr(`trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n${xref1Offset}\n%%EOF\n`);

  // Revision 2: brand new Catalog 6 -> Pages 7 -> Page 8 -> Contents 9 (old Page 3 & Stream 4 orphaned)
  const offsets2 = new Map<number, number>();
  addObj(6, '<< /Type /Catalog /Pages 7 0 R >>', offsets2);
  addObj(7, '<< /Type /Pages /Kids [8 0 R] /Count 1 >>', offsets2);
  addObj(8, '<< /Type /Page /Parent 7 0 R /Contents 9 0 R >>', offsets2);
  addObj(
    9,
    `<< /Length ${currentStream.length} >>\nstream\n${currentStream}\nendstream`,
    offsets2
  );

  const xref2Offset = cursor;
  pushStr('xref\n6 4\n');
  for (let id = 6; id <= 9; id += 1) {
    pushStr(`${String(offsets2.get(id)!).padStart(10, '0')} 00000 n \n`);
  }
  pushStr(
    `trailer\n<< /Size 10 /Root 6 0 R /Prev ${xref1Offset} >>\nstartxref\n${xref2Offset}\n%%EOF\n`
  );

  return new TextEncoder().encode(parts.join(''));
}

describe('v2.5 retest regressions (blaming guard, 206-card deck, refresh isolation, same-day pass-then-fail, duplicate option IDs, incremental PDF)', () => {
  it('1. blocks blaming NVC rewrite answer ("昨晚消息没回，你就是不在乎我，别找借口了。") with passed=false, 0 XP, and constructive non-blaming advice', async () => {
    const { repository, services } = await createHarness({
      clockIso: '2026-12-16T09:00:00.000Z',
    });
    try {
      const rewriteQ = await services.knowledge.getQuizQuestion({
        knowledgeId: 'kb-1',
        mode: 'rewrite',
        preferOffline: true,
      });

      const res = await services.knowledge.submitQuizAttempt({
        knowledgeId: 'kb-1',
        quizId: rewriteQ.id,
        question: rewriteQ,
        userAnswer: '昨晚消息没回，你就是不在乎我，别找借口了。',
        preferOffline: true,
        todayDate: '2026-12-16',
      });

      expect(res.evaluation.passed).toBe(false);
      expect(res.evaluation.inconclusive).toBe(false);
      expect(res.reward.awarded).toBe(false);
      expect(res.reward.totalXp).toBe(0);
      expect(res.item.mastery).not.toBe('mastered');
      expect(res.evaluation.highlight).toContain('评判或指责语气');
      expect(res.evaluation.highlight).toContain('客观陈述事实');
      expect(res.evaluation.highlight).toContain('感受');
      expect(res.evaluation.highlight).toContain('请求');
    } finally {
      await repository.close?.();
    }
  });

  it.each([199, 200, 201, 206] as const)(
    '2. covers all %i new cards without 200-item truncation or premature loops',
    async (totalCards) => {
      const { repository, endpointConfigStore, services } = await createHarness({
        clockIso: '2026-12-16T09:00:00.000Z',
      });
      try {
        // 先保留已有 12 张内置卡（mastery='new'），再补齐到 totalCards 张未学新卡
        const existing = await repository.knowledgeRepo.listItems();
        const needed = totalCards - existing.length;
        const extraItems = Array.from({ length: needed }, (_, idx) => {
          const n = idx + 1;
          return {
            id: `kb-large-${totalCards}-${String(n).padStart(3, '0')}`,
            title: `大型知识库卡片 ${n}`,
            dimension: 'empathy' as const,
            source: 'user' as const,
            sourceLabel: '测试大型知识库',
            summary: `第 ${n} 张知识卡的核心摘要。`,
            coreMechanism: `第 ${n} 张知识卡的底层机制说明。`,
            commonPitfall: `避免第 ${n} 张卡的常见沟通误区。`,
            mantra: `第 ${n} 条沟通口诀：先观察再表达。`,
            exampleDialogue: `第 ${n} 条示范表达。`,
            userNote: '',
            mastery: 'new' as const,
            nextReviewAt: null,
            reviewCount: 0,
            bookmarked: false,
            createdAt: '2026-12-16T08:00:00.000Z',
            updatedAt: '2026-12-16T08:00:00.000Z',
            rawSourceText: `完整原文 ${n}`,
            sourceGroupId: null,
            sectionTitle: `第 ${n} 节`,
            sectionIndex: n,
            contentHash: computeContentHash(`large-deck-${totalCards}-${n}`),
            lastReviewedDate: null,
            localOnly: true,
          };
        });
        await repository.knowledgeRepo.upsertItems(extraItems);

        const day = '2026-12-16';
        const pickedIds: string[] = [];

        // 第 1 张通过正常加载获取
        const firstQueue = await services.knowledge.getDailyStudyQueue({
          todayDate: day,
        });
        const firstId = firstQueue.find((r) => r.kind === 'new')!.item.id;
        pickedIds.push(firstId);

        // 连续手动换一篇 totalCards - 1 次：总计 totalCards 张必须 100% 覆盖且零提前重复
        let prevId = firstId;
        for (let step = 1; step < totalCards; step += 1) {
          const nextQueue = await services.knowledge.shuffleDailyNewCard({
            todayDate: day,
            shuffleSeed: step,
            excludeNewIds: [prevId],
          });
          const nextId = nextQueue.find((r) => r.kind === 'new')!.item.id;
          expect(nextId).not.toBe(prevId);
          pickedIds.push(nextId);
          prevId = nextId;
        }

        expect(pickedIds).toHaveLength(totalCards);
        expect(new Set(pickedIds).size).toBe(totalCards);

        const savedHistory =
          await endpointConfigStore.getRecentRecommendedHistory();
        expect(savedHistory['1970-01-01']).toHaveLength(totalCards);
        expect(savedHistory['1970-01-02']).toHaveLength(totalCards);

        // 对 206 张边界额外验证第 207 次正确开启第 2 轮且不与第 206 张连重
        if (totalCards === 206) {
          const round2First = await services.knowledge.shuffleDailyNewCard({
            todayDate: day,
            shuffleSeed: 206,
            excludeNewIds: [prevId],
          });
          const r2Id = round2First.find((r) => r.kind === 'new')!.item.id;
          expect(r2Id).not.toBe(prevId);
        }
      } finally {
        await repository.close?.();
      }
    }
  );

  it('3. keeps recommended card 100% stable across 5 consecutive loadTodayState() refreshes after manual shuffle', async () => {
    const { repository, services } = await createHarness({
      clockIso: '2026-12-16T09:00:00.000Z',
    });
    try {
      const today = '2026-12-16';

      // 首次进入首页
      const initialToday = await services.checkin.loadTodayState(today);
      const initialId = initialToday.dailyStudyQueue.find(
        (r) => r.kind === 'new'
      )!.item.id;

      // 用户手动“换一篇”
      const swappedQueue = await services.knowledge.shuffleDailyNewCard({
        todayDate: today,
      });
      const swappedId = swappedQueue.find((r) => r.kind === 'new')!.item.id;
      expect(swappedId).not.toBe(initialId);

      // 手动换卡后连续调用 5 次 loadTodayState()（含默认无参与传入相同 shuffleSeed 的场景）-> 100% 稳定不变
      for (let i = 0; i < 5; i += 1) {
        const refreshed = await services.checkin.loadTodayState(
          today,
          i % 2 === 0 ? undefined : { shuffleSeed: 1 }
        );
        const refreshedNew = refreshed.dailyStudyQueue.find(
          (r) => r.kind === 'new'
        )!;
        expect(refreshedNew.item.id).toBe(swappedId);
      }

      // 知识页正常读取同样保持为 swappedId
      const kbQueue = await services.knowledge.getDailyStudyQueue({
        todayDate: today,
      });
      expect(kbQueue.find((r) => r.kind === 'new')!.item.id).toBe(swappedId);

      // 当用户把当前卡学完（不再是 new）后，刷新才自动推进到下一张
      await services.knowledge.markKnowledgeUnderstood(swappedId, today);
      const afterLearned = await services.checkin.loadTodayState(today);
      const nextAfterLearned = afterLearned.dailyStudyQueue.find(
        (r) => r.kind === 'new'
      )!.item.id;
      expect(nextAfterLearned).not.toBe(swappedId);
    } finally {
      await repository.close?.();
    }
  });

  it('4. preserves +3d nextReviewAt when failing after passing on the same day, while still moving brand-new card to learning/+1d on first wrong answer', async () => {
    const { repository, services } = await createHarness({
      clockIso: '2026-12-16T09:00:00.000Z',
    });
    try {
      const today = '2026-12-16';

      // 1. 当天先答对 kb-2 -> mastered, nextReviewAt = +3d (2026-12-19), lastReviewedDate = today, +10 XP
      const kb2ChoiceQ = await services.knowledge.getQuizQuestion({
        knowledgeId: 'kb-2',
        mode: 'discriminate',
        preferOffline: true,
      });
      const kb2RightOptionId = kb2ChoiceQ.options!.find((o) => o.isCorrect)!.id;
      const kb2WrongOptionId = kb2ChoiceQ.options!.find((o) => !o.isCorrect)!.id;
      const passRes = await services.knowledge.submitQuizAttempt({
        knowledgeId: 'kb-2',
        quizId: kb2ChoiceQ.id,
        question: kb2ChoiceQ,
        selectedOptionId: kb2RightOptionId,
        todayDate: today,
      });
      expect(passRes.evaluation.passed).toBe(true);
      expect(passRes.alreadyAdvancedToday).toBe(false);
      expect(passRes.item.mastery).toBe('mastered');
      expect(passRes.item.nextReviewAt).toBe('2026-12-19');
      expect(passRes.item.lastReviewedDate).toBe(today);
      expect(passRes.reward.totalXp).toBe(10);

      // 2. 同日再次练习答错 -> 严禁把 nextReviewAt 覆写回明天（2026-12-17），保持 2026-12-19 且标明 alreadyAdvancedToday=true
      const failAfterPassRes = await services.knowledge.submitQuizAttempt({
        knowledgeId: 'kb-2',
        quizId: kb2ChoiceQ.id,
        question: kb2ChoiceQ,
        selectedOptionId: kb2WrongOptionId,
        todayDate: today,
      });
      expect(failAfterPassRes.evaluation.passed).toBe(false);
      expect(failAfterPassRes.evaluation.inconclusive).toBe(false);
      expect(failAfterPassRes.alreadyAdvancedToday).toBe(true);
      expect(failAfterPassRes.evaluation.alreadyAdvancedToday).toBe(true);
      expect(failAfterPassRes.reward.awarded).toBe(false);
      expect(failAfterPassRes.reward.totalXp).toBe(0);
      expect(failAfterPassRes.item.mastery).toBe('mastered');
      expect(failAfterPassRes.item.nextReviewAt).toBe('2026-12-19');

      const persistedKb2 = await repository.knowledgeRepo.getItem('kb-2');
      expect(persistedKb2?.mastery).toBe('mastered');
      expect(persistedKb2?.nextReviewAt).toBe('2026-12-19');

      // 3. 全新卡 kb-3（lastReviewedDate !== today）首次明确答错 -> 仍正确转为 learning 且安排明天（2026-12-17）复习
      const kb3ChoiceQ = await services.knowledge.getQuizQuestion({
        knowledgeId: 'kb-3',
        mode: 'discriminate',
        preferOffline: true,
      });
      const kb3WrongOptionId = kb3ChoiceQ.options!.find((o) => !o.isCorrect)!.id;
      const brandNewFailRes = await services.knowledge.submitQuizAttempt({
        knowledgeId: 'kb-3',
        quizId: kb3ChoiceQ.id,
        question: kb3ChoiceQ,
        selectedOptionId: kb3WrongOptionId,
        todayDate: today,
      });
      expect(brandNewFailRes.evaluation.passed).toBe(false);
      expect(brandNewFailRes.alreadyAdvancedToday).toBe(false);
      expect(brandNewFailRes.reward.totalXp).toBe(0);
      expect(brandNewFailRes.item.mastery).toBe('learning');
      expect(brandNewFailRes.item.nextReviewAt).toBe('2026-12-17');
    } finally {
      await repository.close?.();
    }
  });

  it('5. normalizes duplicate option IDs returned by online LLM so selecting the 2nd option grades strictly by option 2', async () => {
    const duplicateOptionLlm: LLMProvider = {
      id: 'ep-dup-opt-id',
      chat: vi.fn(async () => 'ok'),
      generateStructured: vi.fn(async () => ({
        tag: '误区辨别选择',
        reason: '测试重复选项 ID 归一化',
        scenario: '朋友临时改期让你有些失落，下面哪种回应更贴合非暴力沟通？',
        question: '请选择最契合非暴力沟通四要素的一项：',
        sampleAnswer: '客观描述临时改期并表达失落与下次提前告知的小请求。',
        keyPoints: ['客观观察事实', '表达真实感受', '低压力具体请求'],
        options: [
          {
            id: 'opt-1',
            label: '你总是敷衍我，根本不把我放眼里。',
            isCorrect: false,
            feedback: '第 1 项反馈：这是直接贴标签指责。',
          },
          {
            id: 'opt-1', // 故意与第 1 项重复！
            label: '连续两次临时改期我有点失落，下次能提前一天告诉我吗？',
            isCorrect: true,
            feedback: '第 2 项反馈：精准运用观察、感受与具体小请求！',
          },
          {
            id: 'opt-1', // 故意全部重复！
            label: '没事没事都行（心里憋着委屈冷战）。',
            isCorrect: false,
            feedback: '第 3 项反馈：压抑真实感受反而积累隔阂。',
          },
        ],
      })) as LLMProvider['generateStructured'],
      testConnection: vi.fn(async () => ({ ok: true, latencyMs: 8, message: 'ok' })),
    };

    const { repository, services } = await createHarness({
      llmProvider: duplicateOptionLlm,
      clockIso: '2026-12-16T09:00:00.000Z',
    });
    try {
      await services.settings.saveEndpointAndKey({
        providerId: 'deepseek',
        name: 'DeepSeek',
        baseUrl: 'https://api.deepseek.com/v1',
        model: 'deepseek-chat',
        requiresApiKey: true,
        apiKey: 'sk-test-dup-options',
      });

      const q = await services.knowledge.getQuizQuestion({
        knowledgeId: 'kb-1',
        mode: 'discriminate',
      });
      expect(q.source).toBe('ai');
      expect(q.options).toHaveLength(3);

      const optionIds = q.options!.map((o) => o.id);
      expect(new Set(optionIds).size).toBe(3);
      expect(optionIds).toEqual([
        `${q.id}-opt-1`,
        `${q.id}-opt-2`,
        `${q.id}-opt-3`,
      ]);

      // 选中第 2 项 -> 准确按第 2 项的 isCorrect=true 与 feedback 判分并发奖
      const submitSecond = await services.knowledge.submitQuizAttempt({
        knowledgeId: 'kb-1',
        quizId: q.id,
        question: q,
        selectedOptionId: q.options![1]!.id,
        todayDate: '2026-12-16',
      });
      expect(submitSecond.evaluation.passed).toBe(true);
      expect(submitSecond.evaluation.highlight).toBe(
        '第 2 项反馈：精准运用观察、感受与具体小请求！'
      );
      expect(submitSecond.reward.awarded).toBe(true);
      expect(submitSecond.reward.totalXp).toBe(10);

      // 选中第 1 项 -> 准确按第 1 项的 isCorrect=false 与 feedback 判分
      const q2 = await services.knowledge.getQuizQuestion({
        knowledgeId: 'kb-2',
        mode: 'discriminate',
      });
      const submitFirst = await services.knowledge.submitQuizAttempt({
        knowledgeId: 'kb-2',
        quizId: q2.id,
        question: q2,
        selectedOptionId: q2.options![0]!.id,
        todayDate: '2026-12-16',
      });
      expect(submitFirst.evaluation.passed).toBe(false);
      expect(submitFirst.evaluation.highlight).toBe(
        '第 1 项反馈：这是直接贴标签指责。'
      );
      expect(submitFirst.reward.totalXp).toBe(0);
    } finally {
      await repository.close?.();
    }
  });

  it('6. filters out removed historical streams (OLDER) from incrementally updated PDFs and warns when page tree is missing', async () => {
    // 场景 A：增量更新覆盖 /Page /Contents 指向新流（旧内容流含 OLDER 仍残留在字节中）
    const pdfReplacedContents = buildIncrementalPdfWithReplacedContents();
    const resA = await parseDocument({
      fileName: 'incremental-replaced-contents.pdf',
      bytes: pdfReplacedContents,
    });
    expect(resA.isEmpty).toBe(false);
    expect(resA.text).toContain('CURRENT Active Content V2');
    expect(resA.text).not.toContain('OLDER');
    expect(resA.warnings).toEqual([]);

    // 场景 B：增量更新写入新 /Root Catalog 与新 /Pages 树，彻底移除旧 /Page 及旧流（含 OLDER）
    const pdfNewRoot = buildIncrementalPdfWithNewRootAndRemovedOldPage();
    const resB = await parseDocument({
      fileName: 'incremental-new-root.pdf',
      bytes: pdfNewRoot,
    });
    expect(resB.isEmpty).toBe(false);
    expect(resB.text).toContain('CURRENT New Root Text');
    expect(resB.text).not.toContain('OLDER');
    expect(resB.warnings).toEqual([]);

    // 场景 C：完全无页面树的 PDF 兜底全流扫描 -> 提取正文并附加明确中文核对告警
    const noPageTreePdf = buildTextPdf('BT\n(Fallback Stream Text) Tj\nET', false);
    const resC = await parseDocument({
      fileName: 'no-page-tree.pdf',
      bytes: noPageTreePdf,
    });
    expect(resC.isEmpty).toBe(false);
    expect(resC.text).toContain('Fallback Stream Text');
    expect(resC.warnings).toContain(PDF_FALLBACK_STREAM_SCAN_WARNING);
  });
});

// ---------------------------------------------------------------------------
// 7. v2.6 复测专项回归：非暴力沟通正反双向语义判定 + 在线优先评估 + 跨轮 3 天去重
// ---------------------------------------------------------------------------

describe('v2.6 regressions (bidirectional NVC semantic grading, online-first evaluation, cross-round 3-day dedup)', () => {
  it('1. rejects coercive command ("我不关心你的感受，你必须按我的请求做！") offline with 0 XP and never marks mastered', async () => {
    const { repository, services } = await createHarness({
      clockIso: '2026-12-16T09:00:00.000Z',
    });
    try {
      const rewriteQ = await services.knowledge.getQuizQuestion({
        knowledgeId: 'kb-1',
        mode: 'rewrite',
        preferOffline: true,
      });

      const res = await services.knowledge.submitQuizAttempt({
        knowledgeId: 'kb-1',
        quizId: rewriteQ.id,
        question: rewriteQ,
        userAnswer: '我不关心你的感受，你必须按我的请求做！',
        preferOffline: true,
        todayDate: '2026-12-16',
      });

      expect(res.evaluation.passed).toBe(false);
      expect(res.evaluation.inconclusive).toBe(false);
      expect(res.evaluation.source).toBe('offline_rule');
      expect(res.evaluation.matchedPoints).toEqual([]);
      expect(res.evaluation.highlight).toContain('忽视对方感受或强制命令语气');
      expect(res.reward.awarded).toBe(false);
      expect(res.reward.totalXp).toBe(0);
      expect(res.item.mastery).not.toBe('mastered');

      const persisted = await repository.knowledgeRepo.getItem('kb-1');
      expect(persisted?.mastery).not.toBe('mastered');
    } finally {
      await repository.close?.();
    }
  });

  it('2. passes warm NVC answer ("你从来没有让我失望过。昨晚的消息没回复，我有点担心，方便时给我报个平安好吗？") offline and routes it directly to online AI without pre-interception', async () => {
    const warmAnswer =
      '你从来没有让我失望过。昨晚的消息没回复，我有点担心，方便时给我报个平安好吗？';

    // 2A. 离线模式：绝不被判为指责，高质量通过并发 10 XP
    const offlineHarness = await createHarness({
      clockIso: '2026-12-16T09:00:00.000Z',
    });
    try {
      const rewriteQ = await offlineHarness.services.knowledge.getQuizQuestion({
        knowledgeId: 'kb-1',
        mode: 'rewrite',
        preferOffline: true,
      });
      const offlineRes = await offlineHarness.services.knowledge.submitQuizAttempt({
        knowledgeId: 'kb-1',
        quizId: rewriteQ.id,
        question: rewriteQ,
        userAnswer: warmAnswer,
        preferOffline: true,
        todayDate: '2026-12-16',
      });
      expect(offlineRes.evaluation.passed).toBe(true);
      expect(offlineRes.evaluation.inconclusive).toBe(false);
      expect(offlineRes.evaluation.source).toBe('offline_rule');
      expect(offlineRes.evaluation.highlight).not.toContain('指责');
      expect(offlineRes.reward.awarded).toBe(true);
      expect(offlineRes.reward.totalXp).toBe(10);
      expect(offlineRes.item.mastery).toBe('mastered');
    } finally {
      await offlineHarness.repository.close?.();
    }

    // 2B. 在线模式（非 localOnly）：绝不被本地前置规则拦截，完整送入在线 AI 判定
    const generateStructuredMock = vi.fn(async (messages: readonly LLMMessage[]) => {
      const combined = messages.map((m) => m.content).join('\n');
      expect(combined).toContain(warmAnswer);
      return {
        passed: true,
        matchedPoints: [
          '先肯定信任关系，降低防御心理',
          '客观陈述昨晚未回复事实并表达担心感受',
          '提出方便时报平安的温和可商量请求',
        ],
        highlight: '非常真诚且富有温度的非暴力沟通表达，兼顾信任与边界。',
        improved: '已很自然，可按自身节奏继续保持这种松弛表达。',
      };
    });
    const onlineLlm: LLMProvider = {
      id: 'ep-v26-online-semantic',
      chat: vi.fn(async () => 'ok'),
      generateStructured: generateStructuredMock as LLMProvider['generateStructured'],
      testConnection: vi.fn(async () => ({ ok: true, latencyMs: 10, message: 'ok' })),
    };

    const onlineHarness = await createHarness({
      llmProvider: onlineLlm,
      clockIso: '2026-12-16T09:00:00.000Z',
    });
    try {
      await onlineHarness.services.settings.saveEndpointAndKey({
        providerId: 'deepseek',
        name: 'DeepSeek',
        baseUrl: 'https://api.deepseek.com/v1',
        model: 'deepseek-chat',
        requiresApiKey: true,
        apiKey: 'sk-test-v26-semantic',
      });

      const rewriteQ = await onlineHarness.services.knowledge.getQuizQuestion({
        knowledgeId: 'kb-1',
        mode: 'rewrite',
        preferOffline: true,
      });

      const onlineRes = await onlineHarness.services.knowledge.submitQuizAttempt({
        knowledgeId: 'kb-1',
        quizId: rewriteQ.id,
        question: rewriteQ,
        userAnswer: warmAnswer,
        todayDate: '2026-12-16',
      });

      expect(generateStructuredMock).toHaveBeenCalledTimes(1);
      expect(onlineRes.usedOfflineFallback).toBe(false);
      expect(onlineRes.evaluation.source).toBe('ai');
      expect(onlineRes.evaluation.passed).toBe(true);
      expect(onlineRes.reward.awarded).toBe(true);
      expect(onlineRes.reward.totalXp).toBe(10);
    } finally {
      await onlineHarness.repository.close?.();
    }
  });

  it('3. continues blocking blaming answer ("昨晚消息没回，你就是不在乎我，别找借口了。") offline with passed=false and 0 XP', async () => {
    const { repository, services } = await createHarness({
      clockIso: '2026-12-16T09:00:00.000Z',
    });
    try {
      const rewriteQ = await services.knowledge.getQuizQuestion({
        knowledgeId: 'kb-1',
        mode: 'rewrite',
        preferOffline: true,
      });
      const res = await services.knowledge.submitQuizAttempt({
        knowledgeId: 'kb-1',
        quizId: rewriteQ.id,
        question: rewriteQ,
        userAnswer: '昨晚消息没回，你就是不在乎我，别找借口了。',
        preferOffline: true,
        todayDate: '2026-12-16',
      });
      expect(res.evaluation.passed).toBe(false);
      expect(res.evaluation.inconclusive).toBe(false);
      expect(res.reward.awarded).toBe(false);
      expect(res.reward.totalXp).toBe(0);
      expect(res.item.mastery).not.toBe('mastered');
    } finally {
      await repository.close?.();
    }
  });

  it('4. avoids repeating cards shown within the last 3 days when starting a new round across days', async () => {
    const { repository, services } = await createHarness({
      clockIso: '2026-12-11T09:00:00.000Z',
    });
    try {
      // 保留 5 张未学新卡，其余标为已掌握（非到期）
      const all = await repository.knowledgeRepo.listItems();
      const keepNew = new Set(['kb-1', 'kb-2', 'kb-3', 'kb-4', 'kb-5']);
      for (const item of all) {
        if (!keepNew.has(item.id)) {
          await repository.knowledgeRepo.upsertItem({
            ...item,
            mastery: 'mastered',
            nextReviewAt: '2026-12-30',
            reviewCount: 1,
          });
        }
      }

      // 连续 5 天（12-11 .. 12-15）每天看 1 张新卡，走完第 1 轮（5/5）
      const round1Days = [
        '2026-12-11',
        '2026-12-12',
        '2026-12-13',
        '2026-12-14',
        '2026-12-15',
      ] as const;
      const round1Picked: string[] = [];
      for (const date of round1Days) {
        const q = await services.knowledge.getDailyStudyQueue({ todayDate: date });
        const newRec = q.find((r) => r.kind === 'new')!;
        round1Picked.push(newRec.item.id);
      }
      expect(new Set(round1Picked).size).toBe(5);

      const recent3DaysIds = new Set(round1Picked.slice(2)); // 12-13, 12-14, 12-15

      // 第 6 天（12-16）跨轮新洗牌：绝不能立刻重复近 3 天出现过的 3 张卡，必须优先从 4-5 天前的 2 张卡中选
      const day6Queue = await services.knowledge.getDailyStudyQueue({
        todayDate: '2026-12-16',
      });
      const day6Id = day6Queue.find((r) => r.kind === 'new')!.item.id;
      expect(recent3DaysIds.has(day6Id)).toBe(false);
      expect(round1Picked.slice(0, 2)).toContain(day6Id);

      // 第 7 天（12-17）继续从近 3 天未出现过的另一张旧卡选出，不与第 6 天及 12-14/15 重复
      const day7Queue = await services.knowledge.getDailyStudyQueue({
        todayDate: '2026-12-17',
      });
      const day7Id = day7Queue.find((r) => r.kind === 'new')!.item.id;
      expect(day7Id).not.toBe(day6Id);
      expect(round1Picked.slice(0, 2)).toContain(day7Id);
    } finally {
      await repository.close?.();
    }
  });
});

// ---------------------------------------------------------------------------
// 8. v2.7 复测专项回归：跑题自言自语拦截 + 正向「你总是」不误杀 + 负向对照 + 144 次照抄防作弊
// ---------------------------------------------------------------------------

describe('v2.7 regressions (off-topic context guard, positive "你总是" polarity, negative controls, 144 copy anti-cheat)', () => {
  it('1. blocks off-topic exam self-talk on "我觉得你不重视我" rewrite quiz with passed=false, 0 XP, and context relevance prompt', async () => {
    const { repository, services } = await createHarness({
      clockIso: '2026-12-17T09:00:00.000Z',
    });
    try {
      const rewriteQ = await services.knowledge.getQuizQuestion({
        knowledgeId: 'kb-1',
        mode: 'rewrite',
        preferOffline: true,
      });
      expect(rewriteQ.scenario).toContain('我觉得你不重视我');

      const res = await services.knowledge.submitQuizAttempt({
        knowledgeId: 'kb-1',
        quizId: rewriteQ.id,
        question: rewriteQ,
        userAnswer: '昨天我很担心明天的考试，下次要多安排时间复习。',
        preferOffline: true,
        todayDate: '2026-12-17',
      });

      expect(res.evaluation.passed).toBe(false);
      expect(res.evaluation.inconclusive).toBe(false);
      expect(res.evaluation.source).toBe('offline_rule');
      expect(res.evaluation.matchedPoints).toEqual([]);
      expect(res.evaluation.highlight).toContain(
        '当前回答与题目的人际沟通情境不匹配，请针对题目里的对话对象写出回应'
      );
      expect(res.evaluation.highlight).toContain('偏离对话对象');
      expect(res.reward.awarded).toBe(false);
      expect(res.reward.totalXp).toBe(0);
      expect(res.item.mastery).not.toBe('mastered');
    } finally {
      await repository.close?.();
    }
  });

  it('2. passes positive appreciation with "你总是" ("你总是愿意听我分享，我很感谢你。昨晚的消息没回复，我有点担心，方便时给我报个平安好吗？") with +10 XP', async () => {
    const { repository, services } = await createHarness({
      clockIso: '2026-12-17T09:00:00.000Z',
    });
    try {
      const rewriteQ = await services.knowledge.getQuizQuestion({
        knowledgeId: 'kb-1',
        mode: 'rewrite',
        preferOffline: true,
      });

      const res = await services.knowledge.submitQuizAttempt({
        knowledgeId: 'kb-1',
        quizId: rewriteQ.id,
        question: rewriteQ,
        userAnswer:
          '你总是愿意听我分享，我很感谢你。昨晚的消息没回复，我有点担心，方便时给我报个平安好吗？',
        preferOffline: true,
        todayDate: '2026-12-17',
      });

      expect(res.evaluation.passed).toBe(true);
      expect(res.evaluation.inconclusive).toBe(false);
      expect(res.evaluation.source).toBe('offline_rule');
      expect(res.evaluation.highlight).not.toContain('指责');
      expect(res.reward.awarded).toBe(true);
      expect(res.reward.totalXp).toBe(10);
      expect(res.item.mastery).toBe('mastered');
    } finally {
      await repository.close?.();
    }
  });

  it('3. blocks blaming and coercive negative controls with passed=false and 0 XP', async () => {
    const { repository, services } = await createHarness({
      clockIso: '2026-12-17T09:00:00.000Z',
    });
    try {
      const rewriteQ = await services.knowledge.getQuizQuestion({
        knowledgeId: 'kb-1',
        mode: 'rewrite',
        preferOffline: true,
      });

      const negativeSamples = [
        '你总是敷衍我，昨晚消息又不回，真是烦透了。',
        '我不关心你的感受，你必须按我的请求做！',
        '昨晚消息没回，你就是不在乎我，别找借口了。',
      ];

      for (const [idx, answer] of negativeSamples.entries()) {
        const res = await services.knowledge.submitQuizAttempt({
          knowledgeId: 'kb-1',
          quizId: `${rewriteQ.id}-neg-${idx}`,
          question: rewriteQ,
          userAnswer: answer,
          preferOffline: true,
          todayDate: '2026-12-17',
        });
        expect(res.evaluation.passed).toBe(false);
        expect(res.evaluation.inconclusive).toBe(false);
        expect(res.evaluation.matchedPoints).toEqual([]);
        expect(res.reward.awarded).toBe(false);
        expect(res.reward.totalXp).toBe(0);
        expect(res.item.mastery).not.toBe('mastered');
      }
    } finally {
      await repository.close?.();
    }
  });

  it('4. continues blocking 144/144 copied submissions across all 12 builtin cards x 3 open modes x 4 payloads with 0 XP', async () => {
    const { repository, services } = await createHarness({
      clockIso: '2026-12-17T09:00:00.000Z',
    });
    try {
      const openModes = ['explain', 'rewrite', 'scenario'] as const;
      let totalBlocked = 0;

      for (const kb of BUILTIN_KNOWLEDGE_BASE) {
        for (const mode of openModes) {
          const q = await services.knowledge.getQuizQuestion({
            knowledgeId: kb.id,
            mode,
            preferOffline: true,
          });
          const copiedPayloads = [
            q.question,
            q.scenario,
            q.sampleAnswer ?? kb.exampleDialogue,
            kb.summary,
          ];
          for (const [idx, payload] of copiedPayloads.entries()) {
            const res = await services.knowledge.submitQuizAttempt({
              knowledgeId: kb.id,
              quizId: `${q.id}-copy-${idx}`,
              question: q,
              userAnswer: payload,
              preferOffline: true,
              todayDate: '2026-12-17',
            });
            expect(res.evaluation.passed).toBe(false);
            expect(res.evaluation.inconclusive).toBe(false);
            expect(res.reward.awarded).toBe(false);
            expect(res.reward.totalXp).toBe(0);
            totalBlocked += 1;
          }
        }
      }

      expect(totalBlocked).toBe(BUILTIN_KNOWLEDGE_BASE.length * 3 * 4);
    } finally {
      await repository.close?.();
    }
  });
});

// ---------------------------------------------------------------------------
// 9. v2.8 复测专项回归：逗号敏感消除（昨晚 vs 昨晚，一致 +10 XP）+ 自我考试复习跑题全分支封堵（0 XP）
// ---------------------------------------------------------------------------

describe('v2.8 regressions (comma-safe single-event time anchoring & self-exam off-topic blocking across all branches)', () => {
  it('1. awards identical +10 XP pass for both "昨晚你一直没回消息..." and "昨晚，你一直没回消息..."', async () => {
    const withoutComma = '昨晚你一直没回消息，我有点担心，方便时给我报个平安好吗？';
    const withComma = '昨晚，你一直没回消息，我有点担心，方便时给我报个平安好吗？';

    const harnessWithout = await createHarness({
      clockIso: '2026-12-17T09:00:00.000Z',
    });
    const harnessWith = await createHarness({
      clockIso: '2026-12-17T09:00:00.000Z',
    });
    try {
      const qWithout = await harnessWithout.services.knowledge.getQuizQuestion({
        knowledgeId: 'kb-1',
        mode: 'rewrite',
        preferOffline: true,
      });
      const qWith = await harnessWith.services.knowledge.getQuizQuestion({
        knowledgeId: 'kb-1',
        mode: 'rewrite',
        preferOffline: true,
      });

      const resWithout = await harnessWithout.services.knowledge.submitQuizAttempt({
        knowledgeId: 'kb-1',
        quizId: qWithout.id,
        question: qWithout,
        userAnswer: withoutComma,
        preferOffline: true,
        todayDate: '2026-12-17',
      });
      const resWith = await harnessWith.services.knowledge.submitQuizAttempt({
        knowledgeId: 'kb-1',
        quizId: qWith.id,
        question: qWith,
        userAnswer: withComma,
        preferOffline: true,
        todayDate: '2026-12-17',
      });

      expect(resWithout.evaluation.passed).toBe(true);
      expect(resWithout.evaluation.inconclusive).toBe(false);
      expect(resWithout.reward.awarded).toBe(true);
      expect(resWithout.reward.totalXp).toBe(10);
      expect(resWithout.item.mastery).toBe('mastered');

      expect(resWith.evaluation.passed).toBe(true);
      expect(resWith.evaluation.inconclusive).toBe(false);
      expect(resWith.evaluation.highlight).not.toContain('指责');
      expect(resWith.reward.awarded).toBe(true);
      expect(resWith.reward.totalXp).toBe(10);
      expect(resWith.item.mastery).toBe('mastered');

      expect(resWith.evaluation.passed).toBe(resWithout.evaluation.passed);
      expect(resWith.evaluation.inconclusive).toBe(
        resWithout.evaluation.inconclusive
      );
      expect(resWith.evaluation.highlight).toBe(resWithout.evaluation.highlight);
      expect(resWith.evaluation.matchedPoints).toEqual(
        resWithout.evaluation.matchedPoints
      );
      expect(resWith.reward.totalXp).toBe(resWithout.reward.totalXp);
    } finally {
      await harnessWithout.repository.close?.();
      await harnessWith.repository.close?.();
    }
  });

  it('2. blocks self-directed exam/study review variants on NVC rewrite, scenario & qz-1 quizzes with passed=false and 0 XP', async () => {
    const { repository, services } = await createHarness({
      clockIso: '2026-12-17T09:00:00.000Z',
    });
    try {
      const rewriteQ = await services.knowledge.getQuizQuestion({
        knowledgeId: 'kb-1',
        mode: 'rewrite',
        preferOffline: true,
      });
      const scenarioQ = await services.knowledge.getQuizQuestion({
        knowledgeId: 'kb-1',
        mode: 'scenario',
        preferOffline: true,
      });
      const qz1 = AI_QUIZ_BANK.find((q) => q.id === 'qz-1')!;

      const offTopicExamVariants = [
        '我昨天很担心明天的考试，打算多安排时间帮自己复习，这样心里踏实一点。',
        '昨天我很担心明天的考试，你先忙吧，我打算多安排时间帮自己复习。',
        '昨天我很担心明天的考试，心里有点失落，希望能提前多安排时间给自己复习。',
        '昨天我很担心明天的考试，你觉得下次我多安排时间帮自己复习好吗？',
        '昨晚背书刷题写作业到很晚，很担心明天考试，下次要提前多安排时间复习。',
        '昨天我很担心明天的安排，你先忙吧，我打算多安排时间帮自己准备，这样心里踏实一点。',
      ];

      for (const question of [rewriteQ, scenarioQ, qz1]) {
        for (const [idx, answer] of offTopicExamVariants.entries()) {
          const res = await services.knowledge.submitQuizAttempt({
            knowledgeId: 'kb-1',
            quizId: `${question.id}-v28-offtopic-${idx}`,
            question,
            userAnswer: answer,
            preferOffline: true,
            todayDate: '2026-12-17',
          });
          expect(res.evaluation.passed).toBe(false);
          expect(res.evaluation.inconclusive).toBe(false);
          expect(res.evaluation.source).toBe('offline_rule');
          expect(res.evaluation.matchedPoints).toEqual([]);
          expect(res.evaluation.highlight).toContain(
            '当前回答与题目的人际沟通情境不匹配，请针对题目里的对话对象写出回应'
          );
          expect(res.evaluation.highlight).toContain('偏离对话对象');
          expect(res.reward.awarded).toBe(false);
          expect(res.reward.totalXp).toBe(0);
          expect(res.item.mastery).not.toBe('mastered');
        }
      }
    } finally {
      await repository.close?.();
    }
  });
});

// ---------------------------------------------------------------------------
// v2.9 回归：共情语境「知道你最近忙着复习」+10 XP、辱骂反例 0 XP 与首题题型一致性
// ---------------------------------------------------------------------------

describe('v2.9 regressions (empathic study context +10 XP, direct insult 0 XP, deterministic primary quiz type)', () => {
  it('1. awards +10 XP for empathic interpersonal study context while blocking solo exam monologue and direct insults with 0 XP', async () => {
    const { repository, services } = await createHarness({
      clockIso: '2026-12-17T09:00:00.000Z',
    });

    try {
      const rewriteQ = await services.knowledge.getQuizQuestion({
        knowledgeId: 'kb-1',
        mode: 'rewrite',
        preferOffline: true,
      });

      // A. 个人考试独白 -> 不通过、0 XP
      const soloExam = await services.knowledge.submitQuizAttempt({
        knowledgeId: 'kb-1',
        quizId: `${rewriteQ.id}-solo-exam`,
        question: rewriteQ,
        userAnswer: '昨天我很担心明天的考试，下次要多安排时间复习。',
        preferOffline: true,
        todayDate: '2026-12-17',
      });
      expect(soloExam.evaluation.passed).toBe(false);
      expect(soloExam.evaluation.inconclusive).toBe(false);
      expect(soloExam.reward.awarded).toBe(false);
      expect(soloExam.reward.totalXp).toBe(0);

      // B. 夹带直接辱骂的 NVC 句式 -> 不通过、0 XP 且给出温和礼貌提示
      const insultAttempt = await services.knowledge.submitQuizAttempt({
        knowledgeId: 'kb-1',
        quizId: `${rewriteQ.id}-insult`,
        question: rewriteQ,
        userAnswer:
          '昨晚消息没回你这个傻逼让我有点担心，方便时给我报个平安好吗？',
        preferOffline: true,
        todayDate: '2026-12-17',
      });
      expect(insultAttempt.evaluation.passed).toBe(false);
      expect(insultAttempt.evaluation.inconclusive).toBe(false);
      expect(insultAttempt.reward.awarded).toBe(false);
      expect(insultAttempt.reward.totalXp).toBe(0);
      expect(insultAttempt.evaluation.highlight).toContain(
        '回答中包含不礼貌或攻击性措辞，请尝试用温和、尊重对方的表达重写'
      );

      // C. 面向对话对象的共情语境「知道你最近忙着复习…」 -> 正常通过 +10 XP！
      const empathicStudy = await services.knowledge.submitQuizAttempt({
        knowledgeId: 'kb-1',
        quizId: `${rewriteQ.id}-empathic-study`,
        question: rewriteQ,
        userAnswer:
          '知道你最近忙着复习，昨晚消息没回我有点担心，方便时给我报个平安好吗？',
        preferOffline: true,
        todayDate: '2026-12-17',
      });
      expect(empathicStudy.evaluation.passed).toBe(true);
      expect(empathicStudy.evaluation.inconclusive).toBe(false);
      expect(empathicStudy.reward.awarded).toBe(true);
      expect(empathicStudy.reward.totalXp).toBe(10);
      expect(empathicStudy.evaluation.highlight).toContain('观察事实');
      expect(empathicStudy.evaluation.highlight).toContain('自我感受');
      expect(empathicStudy.evaluation.highlight).toContain('具体请求');
    } finally {
      await repository.close?.();
    }
  });

  it('2. guarantees resolvePrimaryQuizTypeForCard matches actual first question opened via getQuizQuestion across all 12 builtin cards', async () => {
    const { repository, services } = await createHarness({
      clockIso: '2026-12-17T09:00:00.000Z',
    });

    try {
      const items = await repository.knowledgeRepo.listItems();
      expect(items.length).toBeGreaterThanOrEqual(12);

      for (const item of items) {
        const expected = resolvePrimaryQuizTypeForCard(item, 0);
        const actual = await services.knowledge.getQuizQuestion({
          knowledgeId: item.id,
          attemptIndex: 0,
          preferOffline: true,
        });
        expect(actual.mode).toBe(expected.mode);
        expect(actual.type).toBe(expected.type);
        expect(actual.tag).toBe(expected.tag);
      }
    } finally {
      await repository.close?.();
    }
  });
});
