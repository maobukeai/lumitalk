import { deflateRawSync, deflateSync } from 'node:zlib';
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it, vi } from 'vitest';
import { createAppRuntime } from '../../src/bootstrap';
import { IndexedDbRepository } from '../../src/infrastructure/database/indexedDbRepository';
import {
  createMemoryKeyValueStorage,
  LocalEndpointConfigStore,
  MemorySecretStore,
} from '../../src/infrastructure/storage/secretStore';
import {
  EPUB_DRM_WARNING,
  EPUB_EMPTY_CHAPTER_WARNING,
  EPUB_MISSING_CHAPTER_WARNING,
  PDF_EMPTY_ACTIVE_PAGES_WARNING,
  PDF_FALLBACK_STREAM_SCAN_WARNING,
  PDF_PARTIAL_EXTRACTION_WARNING,
  PDF_UNSUPPORTED_ENCODING_WARNING,
  decodeAscii85,
  decodeAsciiHex,
  parseDocument,
  parseEpubBytes,
  parsePdfBytes,
  splitDocumentTextIntoChapters,
  splitRawChaptersIntoCards,
} from '../../src/infrastructure/documents/documentParser';
import {
  ACCEPTED_DOCUMENT_EXTENSIONS,
  ACCEPTED_DOCUMENT_MIME_TYPES,
  isSupportedDocumentFileName,
} from '../../src/platform/filePickerShared';
import { pickDocument as pickDocumentNative } from '../../src/platform/filePicker';
import { pickDocument as pickDocumentWeb } from '../../src/platform/filePicker.web';

// ---------------------------------------------------------------------------
// 辅助构造器：纯 TS 构造标准 PDF（支持增量保存、FlateDecode、Form XObject、ToUnicode）
// ---------------------------------------------------------------------------

function concatUint8Arrays(chunks: readonly Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

function encodeAscii(str: string): Uint8Array {
  const out = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i += 1) {
    out[i] = str.charCodeAt(i) & 0xff;
  }
  return out;
}

function buildStreamObjBytes(
  objId: number,
  extraDictEntries: string,
  streamContent: string,
  flate = false
): Uint8Array {
  const rawBytes = encodeAscii(streamContent);
  const payload = flate ? new Uint8Array(deflateSync(rawBytes)) : rawBytes;
  const filterEntry = flate ? ' /Filter /FlateDecode' : '';
  const extra = extraDictEntries.trim() ? ` ${extraDictEntries.trim()}` : '';
  const head = encodeAscii(
    `${objId} 0 obj\n<<${extra} /Length ${payload.length}${filterEntry} >>\nstream\n`
  );
  const tail = encodeAscii('\nendstream\nendobj\n');
  return concatUint8Arrays([head, payload, tail]);
}

function buildIncrementalPdfClearedSolePage(
  mode: 'omit_contents' | 'empty_array' | 'empty_stream' | 'empty_kids'
): Uint8Array {
  // 旧稿正好 45 字符（复现 v2.6 复测报告中增量清空页面仍读出 45 字符旧稿的问题）
  const oldDraft45 = 'OLDER_DRAFT_45_CHARS_MUST_NOT_LEAK_AFTER_EDIT';
  expect(oldDraft45.length).toBe(45);
  const oldStream = `BT\n/F1 12 Tf\n(${oldDraft45}) Tj\nET`;

  const parts: string[] = [];
  let cursor = 0;
  const pushStr = (s: string) => {
    parts.push(s);
    cursor += s.length;
  };
  const offsets1 = new Map<number, number>();
  const addObj = (
    id: number,
    body: string,
    targetOffsets: Map<number, number>
  ) => {
    targetOffsets.set(id, cursor);
    pushStr(`${id} 0 obj\n${body}\nendobj\n`);
  };

  // Revision 1: 唯一页面包含 45 字符旧稿
  pushStr('%PDF-1.4\n');
  addObj(1, '<< /Type /Catalog /Pages 2 0 R >>', offsets1);
  addObj(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', offsets1);
  addObj(
    3,
    '<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    offsets1
  );
  addObj(
    4,
    `<< /Length ${oldStream.length} >>\nstream\n${oldStream}\nendstream`,
    offsets1
  );
  addObj(5, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', offsets1);

  const xref1Offset = cursor;
  pushStr('xref\n0 6\n0000000000 65535 f \n');
  for (let id = 1; id <= 5; id += 1) {
    pushStr(`${String(offsets1.get(id)!).padStart(10, '0')} 00000 n \n`);
  }
  pushStr(
    `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref1Offset}\n%%EOF\n`
  );

  // Revision 2: 增量保存清空唯一页面（旧流 4 0 obj 仍残留在前序字节中）
  const offsets2 = new Map<number, number>();
  let nextSize = 6;
  if (mode === 'omit_contents') {
    addObj(
      3,
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>',
      offsets2
    );
  } else if (mode === 'empty_array') {
    addObj(
      3,
      '<< /Type /Page /Parent 2 0 R /Contents [] /MediaBox [0 0 612 792] >>',
      offsets2
    );
  } else if (mode === 'empty_stream') {
    addObj(
      3,
      '<< /Type /Page /Parent 2 0 R /Contents 6 0 R /MediaBox [0 0 612 792] >>',
      offsets2
    );
    addObj(6, '<< /Length 3 >>\nstream\nq Q\nendstream', offsets2);
    nextSize = 7;
  } else {
    addObj(2, '<< /Type /Pages /Kids [] /Count 0 >>', offsets2);
  }

  const xref2Offset = cursor;
  pushStr('xref\n');
  for (const [id, off] of offsets2.entries()) {
    pushStr(`${id} 1\n${String(off).padStart(10, '0')} 00000 n \n`);
  }
  pushStr(
    `trailer\n<< /Size ${nextSize} /Root 1 0 R /Prev ${xref1Offset} >>\nstartxref\n${xref2Offset}\n%%EOF\n`
  );

  return encodeAscii(parts.join(''));
}

function buildIncrementalPdfWithReplacedContents(): Uint8Array {
  const olderStream = 'BT\n(OLDER Draft Should Not Appear) Tj\nET';
  const currentStream = 'BT\n(CURRENT Active Revision Content) Tj\nET';

  const parts: string[] = [];
  let cursor = 0;
  const pushStr = (s: string) => {
    parts.push(s);
    cursor += s.length;
  };
  const offsets1 = new Map<number, number>();
  const addObj = (
    id: number,
    body: string,
    targetOffsets: Map<number, number>
  ) => {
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
  pushStr(
    `trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n${xref1Offset}\n%%EOF\n`
  );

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

  return encodeAscii(parts.join(''));
}

describe('documentParser v2.6 PDF regression suite', () => {
  it('1. returns empty text with explicit warning (0 leaked old-draft chars) when incremental save clears the sole page', async () => {
    const modes = [
      'omit_contents',
      'empty_array',
      'empty_stream',
      'empty_kids',
    ] as const;

    for (const mode of modes) {
      const pdfBytes = buildIncrementalPdfClearedSolePage(mode);
      const result = await parseDocument({
        fileName: `cleared-${mode}.pdf`,
        bytes: pdfBytes,
      });

      expect(result.isEmpty).toBe(true);
      expect(result.text).toBe('');
      expect(result.charCount).toBe(0);
      expect(result.text).not.toContain('OLDER');
      expect(result.warnings).toContain(PDF_EMPTY_ACTIVE_PAGES_WARNING);
      expect(result.warnings).not.toContain(PDF_FALLBACK_STREAM_SCAN_WARNING);
      expect(result.warning).toBe(PDF_EMPTY_ACTIVE_PAGES_WARNING);
    }
  });

  it('2. extracts both page header and embedded Form XObject (/Fm0 Do) body with independent /Resources /Font and FlateDecode', async () => {
    // 模拟真实合并 PDF：主页面含 48 字符页眉 + /Fm0 Do 调用 Form XObject；
    // 主页 /F1 映射 <00010002> 为「页眉」，Form XObject 自身独立 /F1 映射相同字节为「正文」并附英文正文。
    const pageCMap = [
      'begincmap',
      '2 beginbfchar',
      '<0001> <9875>', // 页
      '<0002> <7709>', // 眉
      'endbfchar',
      'endcmap',
    ].join('\n');

    const formCMap = [
      'begincmap',
      '2 beginbfchar',
      '<0001> <6B63>', // 正
      '<0002> <6587>', // 文
      'endbfchar',
      'endcmap',
    ].join('\n');

    const headerLine = 'LumiTalk Merged PDF Header Banner FortyEightChar';
    expect(headerLine.length).toBe(48);

    const pageStream = [
      'q',
      `BT /F1 12 Tf (${headerLine} ) Tj <00010002> Tj ET`,
      'Q',
      'q',
      '1 0 0 1 0 0 cm',
      '/Fm0 Do',
      'Q',
      'BT /F1 10 Tf (Footer After Embedded Form) Tj ET',
    ].join('\n');

    const formStream = [
      'BT',
      '/F1 12 Tf',
      '<00010002> Tj',
      'T*',
      '(Embedded Form XObject Body Paragraph With Key Insights.) Tj',
      'ET',
    ].join('\n');

    const mergedPdf = concatUint8Arrays([
      encodeAscii('%PDF-1.4\n'),
      encodeAscii('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n'),
      encodeAscii(
        '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 /Resources << /XObject 11 0 R >> >>\nendobj\n'
      ),
      encodeAscii(
        '3 0 obj\n<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 4 0 R >> >> /Contents 6 0 R >>\nendobj\n'
      ),
      encodeAscii(
        '4 0 obj\n<< /Type /Font /Subtype /Type0 /ToUnicode 5 0 R >>\nendobj\n'
      ),
      buildStreamObjBytes(5, '', pageCMap, false),
      buildStreamObjBytes(6, '', pageStream, true),
      // 间接 /XObject 字典，映射 /Fm0 -> 7 0 R，同时包含名为 /Image 的条目以验证不会误跳 Form 流
      encodeAscii('11 0 obj\n<< /Fm0 7 0 R /Image 12 0 R >>\nendobj\n'),
      buildStreamObjBytes(
        7,
        '/Type /XObject /Subtype /Form /BBox [0 0 612 792] /Resources 8 0 R',
        formStream,
        true
      ),
      encodeAscii(
        '8 0 obj\n<< /Font << /F1 9 0 R >> /XObject << /Image 12 0 R >> >>\nendobj\n'
      ),
      encodeAscii(
        '9 0 obj\n<< /Type /Font /Subtype /Type0 /ToUnicode 10 0 R >>\nendobj\n'
      ),
      buildStreamObjBytes(10, '', formCMap, false),
      encodeAscii(
        '12 0 obj\n<< /Type /XObject /Subtype /Image /Filter /DCTDecode /Length 4 >>\nstream\n1234\nendstream\nendobj\n'
      ),
      encodeAscii('%%EOF\n'),
    ]);

    const parsed = await parseDocument({
      fileName: 'merged-form-xobject.pdf',
      bytes: mergedPdf,
    });

    expect(parsed.isEmpty).toBe(false);
    expect(parsed.warnings).toEqual([]);
    expect(parsed.text).toContain(headerLine);
    expect(parsed.text).toContain('页眉');
    expect(parsed.text).toContain('正文');
    expect(parsed.text).toContain(
      'Embedded Form XObject Body Paragraph With Key Insights.'
    );
    expect(parsed.text).toContain('Footer After Embedded Form');

    // 验证渲染顺序：页眉 -> 嵌入 Form XObject 正文 -> 页脚
    expect(parsed.text.indexOf(headerLine)).toBeLessThan(
      parsed.text.indexOf('Embedded Form XObject Body Paragraph')
    );
    expect(
      parsed.text.indexOf('Embedded Form XObject Body Paragraph')
    ).toBeLessThan(parsed.text.indexOf('Footer After Embedded Form'));
  });

  it('3. handles nested Form XObjects, inherited parent font maps, and blocks self/mutual circular XObject references', async () => {
    // A. 嵌套 Form XObject：Page -> /Outer Do -> /Inner Do，其中 Inner 缺省继承父级字体映射
    const sharedCMap = [
      'begincmap',
      '2 beginbfchar',
      '<0001> <6674>', // 晴
      '<0002> <8BED>', // 语
      'endbfchar',
      'endcmap',
    ].join('\n');

    const pageStream = 'BT (Level 0 Page Header) Tj ET\n/Outer Do';
    const outerFormStream = 'BT (Level 1 Outer Form) Tj ET\n/Inner Do';
    const innerFormStream =
      'BT /F1 12 Tf <00010002> Tj ( Level 2 Inner Form) Tj ET';

    const nestedPdf = concatUint8Arrays([
      encodeAscii('%PDF-1.4\n'),
      encodeAscii('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n'),
      encodeAscii('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n'),
      encodeAscii(
        '3 0 obj\n<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 4 0 R >> /XObject << /Outer 7 0 R >> >> /Contents 6 0 R >>\nendobj\n'
      ),
      encodeAscii(
        '4 0 obj\n<< /Type /Font /Subtype /Type0 /ToUnicode 5 0 R >>\nendobj\n'
      ),
      buildStreamObjBytes(5, '', sharedCMap, false),
      buildStreamObjBytes(6, '', pageStream, false),
      buildStreamObjBytes(
        7,
        '/Subtype /Form /BBox [0 0 612 792] /Resources << /XObject << /Inner 8 0 R >> >>',
        outerFormStream,
        false
      ),
      // Inner Form 不声明自身 /Resources /Font，验证自动继承父页 /F1
      buildStreamObjBytes(
        8,
        '/Subtype /Form /BBox [0 0 612 792]',
        innerFormStream,
        false
      ),
      encodeAscii('%%EOF\n'),
    ]);

    const nestedRes = await parsePdfBytes(nestedPdf);
    expect(nestedRes.warnings).toEqual([]);
    expect(nestedRes.text).toContain('Level 0 Page Header');
    expect(nestedRes.text).toContain('Level 1 Outer Form');
    expect(nestedRes.text).toContain('晴语 Level 2 Inner Form');
    expect(nestedRes.text.indexOf('Level 0 Page Header')).toBeLessThan(
      nestedRes.text.indexOf('Level 1 Outer Form')
    );
    expect(nestedRes.text.indexOf('Level 1 Outer Form')).toBeLessThan(
      nestedRes.text.indexOf('晴语 Level 2 Inner Form')
    );

    // B. 循环引用保护：Form A 调用 /FormB Do，Form B 调用 /FormA Do 及 /SelfB Do（不能死循环）
    const cyclicPageStream = 'BT (Cycle Root) Tj ET\n/FormA Do';
    const formAStream = 'BT (Node A Text) Tj ET\n/FormB Do';
    const formBStream = 'BT (Node B Text) Tj ET\n/FormA Do\n/SelfB Do';

    const cyclicPdf = concatUint8Arrays([
      encodeAscii('%PDF-1.4\n'),
      encodeAscii('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n'),
      encodeAscii('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n'),
      encodeAscii(
        '3 0 obj\n<< /Type /Page /Parent 2 0 R /Resources << /XObject << /FormA 5 0 R >> >> /Contents 4 0 R >>\nendobj\n'
      ),
      buildStreamObjBytes(4, '', cyclicPageStream, false),
      buildStreamObjBytes(
        5,
        '/Subtype /Form /Resources << /XObject << /FormB 6 0 R >> >>',
        formAStream,
        false
      ),
      buildStreamObjBytes(
        6,
        '/Subtype /Form /Resources << /XObject << /FormA 5 0 R /SelfB 6 0 R >> >>',
        formBStream,
        false
      ),
      encodeAscii('%%EOF\n'),
    ]);

    const cyclicRes = await parsePdfBytes(cyclicPdf);
    expect(cyclicRes.warnings).toEqual([]);
    expect(cyclicRes.text).toContain('Cycle Root');
    expect(cyclicRes.text).toContain('Node A Text');
    expect(cyclicRes.text).toContain('Node B Text');
  });

  it('4. preserves incremental content replacement (CURRENT only, 0 OLDER) and two-page same-name /F1 font isolation', async () => {
    // 1. 增量更新替换正文：仅保留 CURRENT，0 OLDER
    const replacedPdf = buildIncrementalPdfWithReplacedContents();
    const replacedRes = await parseDocument({
      fileName: 'incremental-replaced.pdf',
      bytes: replacedPdf,
    });
    expect(replacedRes.isEmpty).toBe(false);
    expect(replacedRes.text).toContain('CURRENT Active Revision Content');
    expect(replacedRes.text).not.toContain('OLDER');
    expect(replacedRes.warnings).toEqual([]);

    // 2. 双页同名 /F1 字体作用域严格隔离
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
      '<0001> <5171>', // 共
      '<0002> <60C5>', // 情
      'endbfchar',
      'endcmap',
    ].join('\n');
    const sameBytesContent = 'BT\n/F1 12 Tf\n<00010002> Tj\nET';

    const twoPagePdf = concatUint8Arrays([
      encodeAscii('%PDF-1.4\n'),
      encodeAscii('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n'),
      encodeAscii(
        '2 0 obj\n<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>\nendobj\n'
      ),
      encodeAscii(
        '3 0 obj\n<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 5 0 R >> >> /Contents 7 0 R >>\nendobj\n'
      ),
      encodeAscii(
        '4 0 obj\n<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 8 0 R >> >> /Contents 10 0 R >>\nendobj\n'
      ),
      encodeAscii(
        '5 0 obj\n<< /Type /Font /Subtype /Type0 /ToUnicode 6 0 R >>\nendobj\n'
      ),
      buildStreamObjBytes(6, '', cmapPage1, false),
      buildStreamObjBytes(7, '', sameBytesContent, false),
      encodeAscii(
        '8 0 obj\n<< /Type /Font /Subtype /Type0 /ToUnicode 9 0 R >>\nendobj\n'
      ),
      buildStreamObjBytes(9, '', cmapPage2, false),
      buildStreamObjBytes(10, '', sameBytesContent, false),
      encodeAscii('%%EOF\n'),
    ]);

    const scopedRes = await parseDocument({
      fileName: 'two-page-isolated-f1.pdf',
      bytes: twoPagePdf,
    });
    expect(scopedRes.isEmpty).toBe(false);
    expect(scopedRes.warnings).toEqual([]);
    expect(scopedRes.text).toContain('晴语');
    expect(scopedRes.text).toContain('共情');
    expect(scopedRes.text.indexOf('晴语')).toBeLessThan(
      scopedRes.text.indexOf('共情')
    );

    // 3. 完全无页面树的 PDF 仍触发兜底全流扫描并附带 PDF_FALLBACK_STREAM_SCAN_WARNING
    const noPageTreePdf = concatUint8Arrays([
      encodeAscii('%PDF-1.4\n'),
      buildStreamObjBytes(
        1,
        '',
        'BT\n(Fallback Unstructured Stream Content) Tj\nET',
        false
      ),
      encodeAscii('%%EOF\n'),
    ]);
    const fallbackRes = await parseDocument({
      fileName: 'no-page-tree.pdf',
      bytes: noPageTreePdf,
    });
    expect(fallbackRes.isEmpty).toBe(false);
    expect(fallbackRes.text).toContain('Fallback Unstructured Stream Content');
    expect(fallbackRes.warnings).toContain(PDF_FALLBACK_STREAM_SCAN_WARNING);
    expect(fallbackRes.usedFallbackStreamScan).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// v2.7 回归测试：72 页双层嵌套 Form 完整读取、单页超额截断诚实披露、/ObjStm + /XRef 删页隔离
// ---------------------------------------------------------------------------

function encodeUtf16BeHexWithBom(text: string): string {
  const parts: string[] = ['FEFF'];
  for (let i = 0; i < text.length; i += 1) {
    parts.push(text.charCodeAt(i).toString(16).toUpperCase().padStart(4, '0'));
  }
  return parts.join('');
}

function buildObjStmBytes(
  objStmId: number,
  entries: Array<{ objId: number; body: string }>,
  flate = true
): Uint8Array {
  const headerParts: string[] = [];
  const bodyParts: string[] = [];
  let relOffset = 0;
  for (const entry of entries) {
    headerParts.push(`${entry.objId} ${relOffset}`);
    const bodyStr = `${entry.body}\n`;
    bodyParts.push(bodyStr);
    relOffset += bodyStr.length;
  }
  const headerStr = `${headerParts.join(' ')}\n`;
  const first = headerStr.length;
  const fullStream = `${headerStr}${bodyParts.join('')}`;
  return buildStreamObjBytes(
    objStmId,
    `/Type /ObjStm /N ${entries.length} /First ${first}`,
    fullStream,
    flate
  );
}

function encodePngUpPredictorRows(
  rawBytes: Uint8Array,
  rowWidth: number
): Uint8Array {
  const rowCount = Math.floor(rawBytes.length / rowWidth);
  const encoded = new Uint8Array(rowCount * (rowWidth + 1));
  const prevRow = new Uint8Array(rowWidth);
  for (let r = 0; r < rowCount; r += 1) {
    const outBase = r * (rowWidth + 1);
    encoded[outBase] = 2; // PNG Up filter
    for (let c = 0; c < rowWidth; c += 1) {
      const cur = rawBytes[r * rowWidth + c]!;
      encoded[outBase + 1 + c] = (cur - prevRow[c]! + 256) & 0xff;
      prevRow[c] = cur;
    }
  }
  return encoded;
}

function buildXrefStreamObjBytes(params: {
  objId: number;
  size: number;
  rootObjId: number;
  prevOffset?: number;
  index?: number[];
  widths: [number, number, number];
  rows: Array<[number, number, number]>;
  usePngUpPredictor?: boolean;
}): Uint8Array {
  const [w0, w1, w2] = params.widths;
  const rowWidth = w0 + w1 + w2;
  const raw = new Uint8Array(params.rows.length * rowWidth);
  const writeBE = (pos: number, width: number, val: number) => {
    for (let b = width - 1; b >= 0; b -= 1) {
      raw[pos + b] = val & 0xff;
      val = Math.floor(val / 256);
    }
  };
  for (let i = 0; i < params.rows.length; i += 1) {
    const [f0, f1, f2] = params.rows[i]!;
    const base = i * rowWidth;
    if (w0 > 0) writeBE(base, w0, f0);
    if (w1 > 0) writeBE(base + w0, w1, f1);
    if (w2 > 0) writeBE(base + w0 + w1, w2, f2);
  }

  const preFlate = params.usePngUpPredictor
    ? encodePngUpPredictorRows(raw, rowWidth)
    : raw;
  const compressed = new Uint8Array(deflateSync(preFlate));

  const extraEntries = [
    '/Type /XRef',
    `/Size ${params.size}`,
    `/Root ${params.rootObjId} 0 R`,
    `/W [${w0} ${w1} ${w2}]`,
  ];
  if (params.index && params.index.length > 0) {
    extraEntries.push(`/Index [${params.index.join(' ')}]`);
  }
  if (params.prevOffset !== undefined) {
    extraEntries.push(`/Prev ${params.prevOffset}`);
  }
  if (params.usePngUpPredictor) {
    extraEntries.push(
      `/DecodeParms << /Columns ${rowWidth} /Predictor 12 >>`
    );
  }

  const head = encodeAscii(
    `${params.objId} 0 obj\n<< ${extraEntries.join(' ')} /Filter /FlateDecode /Length ${compressed.length} >>\nstream\n`
  );
  const tail = encodeAscii('\nendstream\nendobj\n');
  return concatUint8Arrays([head, compressed, tail]);
}

describe('documentParser v2.7 PDF regression suite', () => {
  it('1. extracts all 72 pages of a 2-level nested Form XObject Chinese lecture PDF (第 001 课 ~ 第 072 课) with zero truncation', async () => {
    const totalPages = 72;
    const chunks: Uint8Array[] = [encodeAscii('%PDF-1.5\n')];
    const pageObjIds: number[] = [];

    // 1 = Catalog, 2 = Pages
    let nextObjId = 3;
    const pageDefs: Array<{
      pageId: number;
      contentId: number;
      outerFormId: number;
      innerFormId: number;
      lessonNo: string;
    }> = [];

    for (let i = 1; i <= totalPages; i += 1) {
      const lessonNo = String(i).padStart(3, '0');
      const pageId = nextObjId++;
      const contentId = nextObjId++;
      const outerFormId = nextObjId++;
      const innerFormId = nextObjId++;
      pageObjIds.push(pageId);
      pageDefs.push({
        pageId,
        contentId,
        outerFormId,
        innerFormId,
        lessonNo,
      });
    }

    chunks.push(
      encodeAscii('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n')
    );
    chunks.push(
      encodeAscii(
        `2 0 obj\n<< /Type /Pages /Kids [${pageObjIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${totalPages} >>\nendobj\n`
      )
    );

    for (const def of pageDefs) {
      chunks.push(
        encodeAscii(
          `${def.pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /Resources << /XObject << /Outer ${def.outerFormId} 0 R >> >> /Contents ${def.contentId} 0 R >>\nendobj\n`
        )
      );

      const headerHex = encodeUtf16BeHexWithBom(`晴语合并讲义`);
      const outerHex = encodeUtf16BeHexWithBom(`第 ${def.lessonNo} 课外层导读`);
      const innerHex = encodeUtf16BeHexWithBom(
        `第 ${def.lessonNo} 课核心要点与高情商实操`
      );

      chunks.push(
        buildStreamObjBytes(
          def.contentId,
          '',
          `BT <${headerHex}> Tj ET\n/Outer Do`,
          true
        )
      );
      chunks.push(
        buildStreamObjBytes(
          def.outerFormId,
          `/Type /XObject /Subtype /Form /BBox [0 0 612 792] /Resources << /XObject << /Inner ${def.innerFormId} 0 R >> >>`,
          `BT <${outerHex}> Tj ET\n/Inner Do`,
          true
        )
      );
      chunks.push(
        buildStreamObjBytes(
          def.innerFormId,
          '/Type /XObject /Subtype /Form /BBox [0 0 612 792]',
          `BT <${innerHex}> Tj ET`,
          true
        )
      );
    }

    chunks.push(encodeAscii('%%EOF\n'));

    const parsed = await parseDocument({
      fileName: 'merged-72-pages-lecture.pdf',
      bytes: concatUint8Arrays(chunks),
    });

    expect(parsed.isEmpty).toBe(false);
    expect(parsed.isTruncated).not.toBe(true);
    expect(parsed.truncatedPages).toEqual([]);
    expect(parsed.usedFallbackStreamScan).toBe(false);
    expect(parsed.warnings).toEqual([]);

    for (let i = 1; i <= totalPages; i += 1) {
      const lessonNo = String(i).padStart(3, '0');
      expect(parsed.text).toContain(`第 ${lessonNo} 课外层导读`);
      expect(parsed.text).toContain(`第 ${lessonNo} 课核心要点与高情商实操`);
    }
    expect(parsed.text.indexOf('第 001 课')).toBeLessThan(
      parsed.text.indexOf('第 065 课')
    );
    expect(parsed.text.indexOf('第 065 课')).toBeLessThan(
      parsed.text.indexOf('第 072 课')
    );
  });

  it('2. reports isTruncated=true, exact 1-based truncatedPages, and PDF_PARTIAL_EXTRACTION_WARNING when a page exceeds per-page Form expansion or nesting limits', async () => {
    // 构造 3 页 PDF：第 1 页正常，第 2 页调用 70 次 Form XObject（超过单页 64 上限），第 3 页正常
    const formCountOnPage2 = 70;
    const chunks: Uint8Array[] = [encodeAscii('%PDF-1.4\n')];
    chunks.push(
      encodeAscii('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n')
    );
    chunks.push(
      encodeAscii(
        '2 0 obj\n<< /Type /Pages /Kids [3 0 R 4 0 R 5 0 R] /Count 3 >>\nendobj\n'
      )
    );
    chunks.push(
      encodeAscii(
        '3 0 obj\n<< /Type /Page /Parent 2 0 R /Contents 6 0 R >>\nendobj\n'
      )
    );
    chunks.push(
      encodeAscii(
        '4 0 obj\n<< /Type /Page /Parent 2 0 R /Resources << /XObject << /FItem 9 0 R >> >> /Contents 7 0 R >>\nendobj\n'
      )
    );
    chunks.push(
      encodeAscii(
        '5 0 obj\n<< /Type /Page /Parent 2 0 R /Contents 8 0 R >>\nendobj\n'
      )
    );

    chunks.push(
      buildStreamObjBytes(6, '', 'BT (Page 1 Complete Content) Tj ET', false)
    );
    const page2Invocations = Array.from(
      { length: formCountOnPage2 },
      () => '/FItem Do'
    ).join('\n');
    chunks.push(
      buildStreamObjBytes(
        7,
        '',
        `BT (Page 2 Header) Tj ET\n${page2Invocations}`,
        false
      )
    );
    chunks.push(
      buildStreamObjBytes(
        8,
        '',
        'BT (Page 3 Complete Content After Truncated Page 2) Tj ET',
        false
      )
    );
    chunks.push(
      buildStreamObjBytes(
        9,
        '/Type /XObject /Subtype /Form /BBox [0 0 100 100]',
        'BT (Chunk) Tj ET',
        false
      )
    );
    chunks.push(encodeAscii('%%EOF\n'));

    const parsed = await parseDocument({
      fileName: 'overflow-single-page.pdf',
      bytes: concatUint8Arrays(chunks),
    });

    expect(parsed.isTruncated).toBe(true);
    expect(parsed.truncatedPages).toEqual([2]);
    expect(parsed.usedFallbackStreamScan).toBe(false);
    expect(
      parsed.warnings.some(
        (w) =>
          w.includes(PDF_PARTIAL_EXTRACTION_WARNING) &&
          w.includes('PDF_PARTIAL_EXTRACTION_WARNING') &&
          w.includes('第 2 页')
      )
    ).toBe(true);
    // 单页预算隔离：第 1 页和第 3 页仍完整可读
    expect(parsed.text).toContain('Page 1 Complete Content');
    expect(parsed.text).toContain('Page 3 Complete Content After Truncated Page 2');

    // 再验证嵌套深度超过 16 层时同样精准上报第 1 页截断
    const deepChunks: Uint8Array[] = [encodeAscii('%PDF-1.4\n')];
    deepChunks.push(
      encodeAscii('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n')
    );
    deepChunks.push(
      encodeAscii('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n')
    );
    deepChunks.push(
      encodeAscii(
        '3 0 obj\n<< /Type /Page /Parent 2 0 R /Resources << /XObject << /N0 10 0 R >> >> /Contents 4 0 R >>\nendobj\n'
      )
    );
    deepChunks.push(
      buildStreamObjBytes(4, '', 'BT (Deep Root Page) Tj ET\n/N0 Do', false)
    );
    for (let d = 0; d < 18; d += 1) {
      const objId = 10 + d;
      const nextId = objId + 1;
      const hasNext = d < 17;
      const extraDict = hasNext
        ? `/Type /XObject /Subtype /Form /Resources << /XObject << /N${d + 1} ${nextId} 0 R >> >>`
        : '/Type /XObject /Subtype /Form';
      const body = hasNext
        ? `BT (Depth ${d}) Tj ET\n/N${d + 1} Do`
        : `BT (Depth ${d} Deepest Leaf) Tj ET`;
      deepChunks.push(buildStreamObjBytes(objId, extraDict, body, false));
    }
    deepChunks.push(encodeAscii('%%EOF\n'));

    const deepRes = await parsePdfBytes(concatUint8Arrays(deepChunks));
    expect(deepRes.isTruncated).toBe(true);
    expect(deepRes.truncatedPages).toEqual([1]);
    expect(
      deepRes.warnings.some(
        (w) =>
          w.includes(PDF_PARTIAL_EXTRACTION_WARNING) && w.includes('第 1 页')
      )
    ).toBe(true);
  });

  it('3. parses PDF 1.5+ compressed /ObjStm + /XRef (with PNG Predictor & incremental delete of page 1) with 0 leaked draft text and usedFallbackStreamScan=false', async () => {
    // 场景 A：增量更新压缩对象流（Rev 1 含第 1 页旧稿 + 第 2 页保留稿；Rev 2 通过新 /ObjStm 与新 /XRef 删除第 1 页并标记 free）
    const deletedDraftHex = encodeUtf16BeHexWithBom(
      '已删第一页机密草稿绝对不能泄露'
    );
    const retainedBodyHex = encodeUtf16BeHexWithBom(
      '保留第二页正式终稿核心内容'
    );

    const chunks: Uint8Array[] = [];
    let cursor = 0;
    const appendBytes = (b: Uint8Array): number => {
      const start = cursor;
      chunks.push(b);
      cursor += b.length;
      return start;
    };

    appendBytes(encodeAscii('%PDF-1.5\n'));

    // Rev 1: stream 5 = deleted page 1 draft, stream 6 = retained page 2 body
    const off5 = appendBytes(
      buildStreamObjBytes(
        5,
        '',
        `BT (DELETED_PAGE_1_CONFIDENTIAL_DRAFT ) Tj <${deletedDraftHex}> Tj ET`,
        true
      )
    );
    const off6 = appendBytes(
      buildStreamObjBytes(
        6,
        '',
        `BT (RETAINED_PAGE_2_ACTIVE_CONTENT ) Tj <${retainedBodyHex}> Tj ET`,
        true
      )
    );

    // Rev 1 ObjStm 10: stores Catalog(1), Pages(2 -> [3, 4]), Page1(3 -> 5), Page2(4 -> 6)
    const off10 = appendBytes(
      buildObjStmBytes(
        10,
        [
          { objId: 1, body: '<< /Type /Catalog /Pages 2 0 R >>' },
          { objId: 2, body: '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>' },
          { objId: 3, body: '<< /Type /Page /Parent 2 0 R /Contents 5 0 R >>' },
          { objId: 4, body: '<< /Type /Page /Parent 2 0 R /Contents 6 0 R >>' },
        ],
        true
      )
    );

    // Rev 1 XRef stream 11 (uses FlateDecode + PNG Up Predictor 12!)
    const off11 = cursor;
    appendBytes(
      buildXrefStreamObjBytes({
        objId: 11,
        size: 12,
        rootObjId: 1,
        widths: [1, 2, 1],
        usePngUpPredictor: true,
        rows: [
          [0, 0, 255], // 0: free
          [2, 10, 0], // 1: Catalog in ObjStm 10 idx 0
          [2, 10, 1], // 2: Pages in ObjStm 10 idx 1
          [2, 10, 2], // 3: Page 1 in ObjStm 10 idx 2
          [2, 10, 3], // 4: Page 2 in ObjStm 10 idx 3
          [1, off5, 0], // 5: stream 5
          [1, off6, 0], // 6: stream 6
          [0, 0, 0], // 7: free
          [0, 0, 0], // 8: free
          [0, 0, 0], // 9: free
          [1, off10, 0], // 10: ObjStm 10
          [1, off11, 0], // 11: XRef 11
        ],
      })
    );
    appendBytes(encodeAscii(`startxref\n${off11}\n%%EOF\n`));

    // Rev 2: 删除第 1 页 —— 新 ObjStm 12 更新 Pages(2) 仅保留 [4 0 R]，新 XRef 13 将 3 与 5 标记为 type=0 free
    const off12 = appendBytes(
      buildObjStmBytes(
        12,
        [{ objId: 2, body: '<< /Type /Pages /Kids [4 0 R] /Count 1 >>' }],
        true
      )
    );
    const off13 = cursor;
    appendBytes(
      buildXrefStreamObjBytes({
        objId: 13,
        size: 14,
        rootObjId: 1,
        prevOffset: off11,
        index: [2, 2, 5, 1, 12, 2],
        widths: [1, 2, 1],
        usePngUpPredictor: true,
        rows: [
          [2, 12, 0], // 2: updated Pages in ObjStm 12 idx 0
          [0, 0, 1], // 3: Page 1 deleted (free)
          [0, 0, 1], // 5: Old stream 5 deleted (free)
          [1, off12, 0], // 12: ObjStm 12
          [1, off13, 0], // 13: XRef 13
        ],
      })
    );
    appendBytes(encodeAscii(`startxref\n${off13}\n%%EOF\n`));

    const incrementalObjStmPdf = concatUint8Arrays(chunks);
    const resA = await parseDocument({
      fileName: 'compressed-objstm-deleted-page1.pdf',
      bytes: incrementalObjStmPdf,
    });

    expect(resA.isEmpty).toBe(false);
    expect(resA.usedFallbackStreamScan).toBe(false);
    expect(resA.isTruncated).not.toBe(true);
    expect(resA.warnings).toEqual([]);
    expect(resA.text).toContain('RETAINED_PAGE_2_ACTIVE_CONTENT');
    expect(resA.text).toContain('保留第二页正式终稿核心内容');
    expect(resA.text).not.toContain('DELETED_PAGE_1_CONFIDENTIAL_DRAFT');
    expect(resA.text).not.toContain('已删第一页机密草稿');

    // 场景 B：单修订版 /ObjStm + /XRef（旧稿流残留在字节中但未被 /ObjStm 中的页面树引用）
    const chunksB: Uint8Array[] = [];
    let cursorB = 0;
    const appendB = (b: Uint8Array): number => {
      const start = cursorB;
      chunksB.push(b);
      cursorB += b.length;
      return start;
    };

    appendB(encodeAscii('%PDF-1.5\n'));
    const bOff5 = appendB(
      buildStreamObjBytes(
        5,
        '',
        'BT (Orphaned Old Draft Must Not Leak) Tj ET',
        true
      )
    );
    const bOff6 = appendB(
      buildStreamObjBytes(
        6,
        '',
        'BT (Single Revision Kept Page Active Body Content) Tj ET',
        true
      )
    );
    const bOff10 = appendB(
      buildObjStmBytes(
        10,
        [
          { objId: 1, body: '<< /Type /Catalog /Pages 2 0 R >>' },
          { objId: 2, body: '<< /Type /Pages /Kids [4 0 R] /Count 1 >>' },
          { objId: 4, body: '<< /Type /Page /Parent 2 0 R /Contents 6 0 R >>' },
        ],
        true
      )
    );
    const bOff11 = cursorB;
    appendB(
      buildXrefStreamObjBytes({
        objId: 11,
        size: 12,
        rootObjId: 1,
        widths: [1, 2, 1],
        usePngUpPredictor: false,
        rows: [
          [0, 0, 255],
          [2, 10, 0],
          [2, 10, 1],
          [0, 0, 1],
          [2, 10, 2],
          [1, bOff5, 0],
          [1, bOff6, 0],
          [0, 0, 0],
          [0, 0, 0],
          [0, 0, 0],
          [1, bOff10, 0],
          [1, bOff11, 0],
        ],
      })
    );
    appendB(encodeAscii(`startxref\n${bOff11}\n%%EOF\n`));

    const resB = await parseDocument({
      fileName: 'single-rev-objstm.pdf',
      bytes: concatUint8Arrays(chunksB),
    });

    expect(resB.isEmpty).toBe(false);
    expect(resB.usedFallbackStreamScan).toBe(false);
    expect(resB.warnings).toEqual([]);
    expect(resB.text).toContain('Single Revision Kept Page Active Body Content');
    expect(resB.text).not.toContain('Orphaned Old Draft');

    // 场景 C：Rev 1 使用 /ObjStm 存 2 页，Rev 2 以普通间接对象覆盖 /Pages 删除第 1 页（且无 /ObjStm 包装）
    const chunksC: Uint8Array[] = [];
    let cursorC = 0;
    const appendC = (b: Uint8Array): number => {
      const start = cursorC;
      chunksC.push(b);
      cursorC += b.length;
      return start;
    };

    appendC(encodeAscii('%PDF-1.5\n'));
    const cOff5 = appendC(
      buildStreamObjBytes(5, '', 'BT (Draft Page One Deleted In Rev2) Tj ET', true)
    );
    const cOff6 = appendC(
      buildStreamObjBytes(6, '', 'BT (Final Page Two Kept In Rev2) Tj ET', true)
    );
    const cOff10 = appendC(
      buildObjStmBytes(
        10,
        [
          { objId: 1, body: '<< /Type /Catalog /Pages 2 0 R >>' },
          { objId: 2, body: '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>' },
          { objId: 3, body: '<< /Type /Page /Parent 2 0 R /Contents 5 0 R >>' },
          { objId: 4, body: '<< /Type /Page /Parent 2 0 R /Contents 6 0 R >>' },
        ],
        true
      )
    );
    const cOff11 = cursorC;
    appendC(
      buildXrefStreamObjBytes({
        objId: 11,
        size: 12,
        rootObjId: 1,
        widths: [1, 2, 1],
        rows: [
          [0, 0, 255],
          [2, 10, 0],
          [2, 10, 1],
          [2, 10, 2],
          [2, 10, 3],
          [1, cOff5, 0],
          [1, cOff6, 0],
          [0, 0, 0],
          [0, 0, 0],
          [0, 0, 0],
          [1, cOff10, 0],
          [1, cOff11, 0],
        ],
      })
    );
    appendC(encodeAscii(`startxref\n${cOff11}\n%%EOF\n`));

    // Rev 2: 普通间接对象 2 0 obj 覆盖旧 ObjStm 中的 2，仅保留第 2 页
    const cOff2Rev2 = appendC(
      encodeAscii('2 0 obj\n<< /Type /Pages /Kids [4 0 R] /Count 1 >>\nendobj\n')
    );
    const cOff12 = cursorC;
    appendC(
      buildXrefStreamObjBytes({
        objId: 12,
        size: 13,
        rootObjId: 1,
        prevOffset: cOff11,
        index: [2, 1, 12, 1],
        widths: [1, 2, 1],
        rows: [
          [1, cOff2Rev2, 0],
          [1, cOff12, 0],
        ],
      })
    );
    appendC(encodeAscii(`startxref\n${cOff12}\n%%EOF\n`));

    const resC = await parseDocument({
      fileName: 'plain-override-objstm.pdf',
      bytes: concatUint8Arrays(chunksC),
    });
    expect(resC.isEmpty).toBe(false);
    expect(resC.usedFallbackStreamScan).toBe(false);
    expect(resC.warnings).toEqual([]);
    expect(resC.text).toContain('Final Page Two Kept In Rev2');
    expect(resC.text).not.toContain('Draft Page One Deleted');
  });
});

// ---------------------------------------------------------------------------
// v2.8 回归套件：ASCIIHexDecode / ASCII85Decode + FlateDecode 滤镜链与不支持滤镜告警
// ---------------------------------------------------------------------------

function encodeAsciiHexBytes(data: Uint8Array, withLineWrap = false): Uint8Array {
  let hex = '';
  for (let i = 0; i < data.length; i += 1) {
    hex += data[i]!.toString(16).padStart(2, '0').toUpperCase();
    if (withLineWrap && (i + 1) % 16 === 0) {
      hex += '\n';
    }
  }
  hex += '>';
  return encodeAscii(hex);
}

function encodeAscii85Bytes(
  data: Uint8Array,
  options?: { withPrefix?: boolean; lineWrap?: boolean }
): Uint8Array {
  const parts: string[] = [];
  if (options?.withPrefix) {
    parts.push('<~');
  }
  let col = options?.withPrefix ? 2 : 0;
  const pushChar = (ch: string) => {
    parts.push(ch);
    col += 1;
    if (options?.lineWrap && col >= 64) {
      parts.push('\n');
      col = 0;
    }
  };

  for (let i = 0; i < data.length; i += 4) {
    const remaining = Math.min(4, data.length - i);
    const b0 = data[i] ?? 0;
    const b1 = remaining > 1 ? data[i + 1]! : 0;
    const b2 = remaining > 2 ? data[i + 2]! : 0;
    const b3 = remaining > 3 ? data[i + 3]! : 0;
    const val = ((b0 * 256 + b1) * 256 + b2) * 256 + b3;
    if (remaining === 4 && val === 0) {
      pushChar('z');
      continue;
    }
    const digits = [0, 0, 0, 0, 0];
    let tmp = val;
    for (let k = 4; k >= 0; k -= 1) {
      digits[k] = tmp % 85;
      tmp = Math.floor(tmp / 85);
    }
    const emit = remaining === 4 ? 5 : remaining + 1;
    for (let k = 0; k < emit; k += 1) {
      pushChar(String.fromCharCode(digits[k]! + 33));
    }
  }
  parts.push('~>');
  return encodeAscii(parts.join(''));
}

function buildFilteredStreamObjBytes(
  objId: number,
  extraDictEntries: string,
  rawPayload: Uint8Array,
  filters: readonly (
    | 'ASCIIHexDecode'
    | 'AHx'
    | 'ASCII85Decode'
    | 'A85'
    | 'FlateDecode'
    | 'LZWDecode'
    | 'RunLengthDecode'
    | 'Crypt'
  )[]
): Uint8Array {
  // 编码顺序与 PDF /Filter 解码顺序相反：/Filter [A B] 表示解码先 A 后 B，故编码先 B 后 A
  let payload = rawPayload;
  for (let i = filters.length - 1; i >= 0; i -= 1) {
    const f = filters[i]!;
    if (f === 'FlateDecode') {
      payload = new Uint8Array(deflateSync(payload));
    } else if (f === 'ASCIIHexDecode' || f === 'AHx') {
      payload = encodeAsciiHexBytes(payload, true);
    } else if (f === 'ASCII85Decode' || f === 'A85') {
      payload = encodeAscii85Bytes(payload, { withPrefix: i === 0, lineWrap: true });
    }
  }
  const filterDict =
    filters.length === 0
      ? ''
      : filters.length === 1
        ? ` /Filter /${filters[0]}`
        : ` /Filter [${filters.map((f) => `/${f}`).join(' ')}]`;
  const extra = extraDictEntries.trim() ? ` ${extraDictEntries.trim()}` : '';
  const head = encodeAscii(
    `${objId} 0 obj\n<<${extra} /Length ${payload.length}${filterDict} >>\nstream\n`
  );
  const tail = encodeAscii('\nendstream\nendobj\n');
  return concatUint8Arrays([head, payload, tail]);
}

function buildFilteredObjStmBytes(
  objId: number,
  entries: ReadonlyArray<{ objId: number; body: string }>,
  filters: readonly (
    | 'ASCIIHexDecode'
    | 'AHx'
    | 'ASCII85Decode'
    | 'A85'
    | 'FlateDecode'
    | 'LZWDecode'
  )[]
): Uint8Array {
  const headerParts: string[] = [];
  const bodyParts: string[] = [];
  let relOffset = 0;
  for (const entry of entries) {
    headerParts.push(`${entry.objId} ${relOffset}`);
    const chunk = `${entry.body}\n`;
    bodyParts.push(chunk);
    relOffset += chunk.length;
  }
  const headerStr = `${headerParts.join(' ')}\n`;
  const rawPayload = encodeAscii(`${headerStr}${bodyParts.join('')}`);
  return buildFilteredStreamObjBytes(
    objId,
    `/Type /ObjStm /N ${entries.length} /First ${headerStr.length}`,
    rawPayload,
    filters
  );
}

function buildFilteredXrefStreamObjBytes(options: {
  objId: number;
  size: number;
  rootObjId: number;
  prevOffset?: number;
  index?: readonly number[];
  widths: readonly [number, number, number];
  rows: ReadonlyArray<readonly [number, number, number]>;
  filters: readonly (
    | 'ASCIIHexDecode'
    | 'ASCII85Decode'
    | 'FlateDecode'
    | 'LZWDecode'
    | 'Crypt'
  )[];
}): Uint8Array {
  const [w0, w1, w2] = options.widths;
  const rowWidth = w0 + w1 + w2;
  const rawTable = new Uint8Array(options.rows.length * rowWidth);
  const writeBE = (buf: Uint8Array, pos: number, width: number, val: number) => {
    for (let b = width - 1; b >= 0; b -= 1) {
      buf[pos + b] = val & 0xff;
      val = Math.floor(val / 256);
    }
  };
  for (let i = 0; i < options.rows.length; i += 1) {
    const [f0, f1, f2] = options.rows[i]!;
    const base = i * rowWidth;
    if (w0 > 0) writeBE(rawTable, base, w0, f0);
    if (w1 > 0) writeBE(rawTable, base + w0, w1, f1);
    if (w2 > 0) writeBE(rawTable, base + w0 + w1, w2, f2);
  }
  const extraParts = [
    `/Type /XRef`,
    `/Size ${options.size}`,
    `/Root ${options.rootObjId} 0 R`,
    `/W [${w0} ${w1} ${w2}]`,
  ];
  if (options.prevOffset !== undefined) {
    extraParts.push(`/Prev ${options.prevOffset}`);
  }
  if (options.index && options.index.length > 0) {
    extraParts.push(`/Index [${options.index.join(' ')}]`);
  }
  return buildFilteredStreamObjBytes(
    options.objId,
    extraParts.join(' '),
    rawTable,
    options.filters
  );
}

describe('documentParser v2.8 PDF codec & unsupported-filter regression suite', () => {
  it('1. decodeAsciiHex and decodeAscii85 handle whitespace, odd nibble padding, z-zeros, <~/~> markers, and reject malformed input', () => {
    // ASCIIHexDecode: 空白 + 奇数末位补 0 + '>' 结束符（后续垃圾忽略）
    const hexDecoded = decodeAsciiHex(encodeAscii('48 65\n6C\t6C 6F 2>INVALID'));
    expect(hexDecoded).not.toBeNull();
    expect(Array.from(hexDecoded!)).toEqual([0x48, 0x65, 0x6c, 0x6c, 0x6f, 0x20]);
    expect(decodeAsciiHex(encodeAscii('ZZ>'))).toBeNull();

    // ASCII85Decode: <~ / ~> + 'z' 全零压缩 + 尾块补齐
    const sample = new Uint8Array([0, 0, 0, 0, 0x4d, 0x61, 0x6e, 0x20, 0x41, 0x42]);
    const a85Encoded = encodeAscii85Bytes(sample, { withPrefix: true, lineWrap: true });
    const a85Decoded = decodeAscii85(a85Encoded);
    expect(a85Decoded).not.toBeNull();
    expect(Array.from(a85Decoded!)).toEqual(Array.from(sample));

    // 非法输入：单字符尾块与非边界 'z' 必须返回 null
    expect(decodeAscii85(encodeAscii('9~>'))).toBeNull();
    expect(decodeAscii85(encodeAscii('9z~>'))).toBeNull();
  });

  it('2. decodes incremental PDF latest /ObjStm + page stream using ASCIIHexDecode and [ASCII85Decode FlateDecode] with 0 leaked old draft', async () => {
    // 子场景 A：增量更新最新 /ObjStm 与新页流均使用 /ASCIIHexDecode
    const chunksHex: Uint8Array[] = [];
    let curHex = 0;
    const appendHex = (b: Uint8Array) => {
      const start = curHex;
      chunksHex.push(b);
      curHex += b.length;
      return start;
    };

    appendHex(encodeAscii('%PDF-1.5\n'));
    const off1 = appendHex(encodeAscii('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n'));
    const off2 = appendHex(encodeAscii('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n'));
    const off3 = appendHex(encodeAscii('3 0 obj\n<< /Type /Page /Parent 2 0 R /Contents 4 0 R >>\nendobj\n'));
    const off4 = appendHex(
      buildStreamObjBytes(4, '', 'BT (Old Hex Draft Must Not Appear) Tj ET', false)
    );
    const offXref1 = curHex;
    appendHex(
      buildFilteredXrefStreamObjBytes({
        objId: 5,
        size: 6,
        rootObjId: 1,
        widths: [1, 2, 1],
        rows: [
          [0, 0, 255],
          [1, off1, 0],
          [1, off2, 0],
          [1, off3, 0],
          [1, off4, 0],
          [1, offXref1, 0],
        ],
        filters: ['FlateDecode'],
      })
    );
    appendHex(encodeAscii(`startxref\n${offXref1}\n%%EOF\n`));

    // Rev 2: 新页面流 6 0 obj (/ASCIIHexDecode) + 新压缩对象流 7 0 obj (/ASCIIHexDecode) 覆盖 3 0 obj
    const off6 = appendHex(
      buildFilteredStreamObjBytes(
        6,
        '',
        encodeAscii('BT (Latest Hex Page V28 Content Ready) Tj ET'),
        ['ASCIIHexDecode']
      )
    );
    const off7 = appendHex(
      buildFilteredObjStmBytes(
        7,
        [{ objId: 3, body: '<< /Type /Page /Parent 2 0 R /Contents 6 0 R >>' }],
        ['ASCIIHexDecode']
      )
    );
    const offXref2 = curHex;
    appendHex(
      buildFilteredXrefStreamObjBytes({
        objId: 8,
        size: 9,
        rootObjId: 1,
        prevOffset: offXref1,
        index: [3, 1, 6, 3],
        widths: [1, 2, 1],
        rows: [
          [2, 7, 0],
          [1, off6, 0],
          [1, off7, 0],
          [1, offXref2, 0],
        ],
        filters: ['ASCIIHexDecode'],
      })
    );
    appendHex(encodeAscii(`startxref\n${offXref2}\n%%EOF\n`));

    const hexRes = await parseDocument({
      fileName: 'incremental-hex-v28.pdf',
      bytes: concatUint8Arrays(chunksHex),
    });
    expect(hexRes.text).toContain('Latest Hex Page V28 Content Ready');
    expect(hexRes.text).not.toContain('Old Hex Draft Must Not Appear');
    expect(hexRes.isTruncated).not.toBe(true);
    expect(hexRes.requiresLocalReview).not.toBe(true);
    expect(hexRes.warnings).toEqual([]);

    // 子场景 B：增量更新最新 /ObjStm、/XRef 与页流均使用 [/ASCII85Decode /FlateDecode]
    const chunksA85: Uint8Array[] = [];
    let curA85 = 0;
    const appendA85 = (b: Uint8Array) => {
      const start = curA85;
      chunksA85.push(b);
      curA85 += b.length;
      return start;
    };

    appendA85(encodeAscii('%PDF-1.5\n'));
    const a1 = appendA85(encodeAscii('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n'));
    const a2 = appendA85(encodeAscii('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n'));
    const a3 = appendA85(encodeAscii('3 0 obj\n<< /Type /Page /Parent 2 0 R /Contents 4 0 R >>\nendobj\n'));
    const a4 = appendA85(
      buildStreamObjBytes(4, '', 'BT (Old A85 Draft Must Not Appear) Tj ET', true)
    );
    const aXref1 = curA85;
    appendA85(
      buildFilteredXrefStreamObjBytes({
        objId: 5,
        size: 6,
        rootObjId: 1,
        widths: [1, 2, 1],
        rows: [
          [0, 0, 255],
          [1, a1, 0],
          [1, a2, 0],
          [1, a3, 0],
          [1, a4, 0],
          [1, aXref1, 0],
        ],
        filters: ['FlateDecode'],
      })
    );
    appendA85(encodeAscii(`startxref\n${aXref1}\n%%EOF\n`));

    const a6 = appendA85(
      buildFilteredStreamObjBytes(
        6,
        '',
        encodeAscii('BT (Latest A85 Flate Page V28 Content Ready) Tj ET'),
        ['ASCII85Decode', 'FlateDecode']
      )
    );
    const a7 = appendA85(
      buildFilteredObjStmBytes(
        7,
        [{ objId: 3, body: '<< /Type /Page /Parent 2 0 R /Contents 6 0 R >>' }],
        ['ASCII85Decode', 'FlateDecode']
      )
    );
    const aXref2 = curA85;
    appendA85(
      buildFilteredXrefStreamObjBytes({
        objId: 8,
        size: 9,
        rootObjId: 1,
        prevOffset: aXref1,
        index: [3, 1, 6, 3],
        widths: [1, 2, 1],
        rows: [
          [2, 7, 0],
          [1, a6, 0],
          [1, a7, 0],
          [1, aXref2, 0],
        ],
        filters: ['ASCII85Decode', 'FlateDecode'],
      })
    );
    appendA85(encodeAscii(`startxref\n${aXref2}\n%%EOF\n`));

    const a85Res = await parseDocument({
      fileName: 'incremental-a85-flate-v28.pdf',
      bytes: concatUint8Arrays(chunksA85),
    });
    expect(a85Res.text).toContain('Latest A85 Flate Page V28 Content Ready');
    expect(a85Res.text).not.toContain('Old A85 Draft Must Not Appear');
    expect(a85Res.isTruncated).not.toBe(true);
    expect(a85Res.requiresLocalReview).not.toBe(true);
    expect(a85Res.warnings).toEqual([]);
  });

  it('3. extracts all 72 pages including mixed-encoding page 9 (ASCIIHexDecode + Form XObject) and page 65 ([ASCII85Decode FlateDecode])', async () => {
    const totalPages = 72;
    const chunks: Uint8Array[] = [encodeAscii('%PDF-1.5\n')];
    const pageObjIds: number[] = [];
    let nextId = 3;

    // 预分配每页的 pageObjId
    for (let p = 1; p <= totalPages; p += 1) {
      const pageId = nextId++;
      const contentId = nextId++;
      const formId = p === 9 || p === 65 ? nextId++ : null;
      pageObjIds.push(pageId);

      const pageMarker = `Lecture Page ${String(p).padStart(3, '0')}`;
      if (p === 9 && formId !== null) {
        chunks.push(
          encodeAscii(
            `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /Resources << /XObject << /Fm9 ${formId} 0 R >> >> /Contents ${contentId} 0 R >>\nendobj\n`
          )
        );
        chunks.push(
          buildFilteredStreamObjBytes(
            contentId,
            '',
            encodeAscii(`BT (${pageMarker} Hex Header) Tj ET\n/Fm9 Do`),
            ['ASCIIHexDecode']
          )
        );
        chunks.push(
          buildFilteredStreamObjBytes(
            formId,
            '/Type /XObject /Subtype /Form',
            encodeAscii(`BT (${pageMarker} Form Hex Flate Body) Tj ET`),
            ['ASCIIHexDecode', 'FlateDecode']
          )
        );
      } else if (p === 65 && formId !== null) {
        chunks.push(
          encodeAscii(
            `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /Resources << /XObject << /Fm65 ${formId} 0 R >> >> /Contents ${contentId} 0 R >>\nendobj\n`
          )
        );
        chunks.push(
          buildFilteredStreamObjBytes(
            contentId,
            '',
            encodeAscii(`BT (${pageMarker} A85 Flate Header) Tj ET\n/Fm65 Do`),
            ['ASCII85Decode', 'FlateDecode']
          )
        );
        chunks.push(
          buildFilteredStreamObjBytes(
            formId,
            '/Type /XObject /Subtype /Form',
            encodeAscii(`BT (${pageMarker} Form A85 Body) Tj ET`),
            ['A85']
          )
        );
      } else {
        chunks.push(
          encodeAscii(
            `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /Contents ${contentId} 0 R >>\nendobj\n`
          )
        );
        chunks.push(
          buildStreamObjBytes(
            contentId,
            '',
            `BT (${pageMarker} Standard Note) Tj ET`,
            p % 2 === 0
          )
        );
      }
    }

    chunks.push(encodeAscii('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n'));
    chunks.push(
      encodeAscii(
        `2 0 obj\n<< /Type /Pages /Kids [${pageObjIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${totalPages} >>\nendobj\n`
      )
    );
    chunks.push(encodeAscii('%%EOF\n'));

    const parsed = await parseDocument({
      fileName: 'mixed-72-page-lecture.pdf',
      bytes: concatUint8Arrays(chunks),
    });

    expect(parsed.isTruncated).not.toBe(true);
    expect(parsed.requiresLocalReview).not.toBe(true);
    expect(parsed.truncatedPages).toEqual([]);
    expect(parsed.warnings).toEqual([]);
    expect(parsed.text).toContain('Lecture Page 001 Standard Note');
    expect(parsed.text).toContain('Lecture Page 009 Hex Header');
    expect(parsed.text).toContain('Lecture Page 009 Form Hex Flate Body');
    expect(parsed.text).toContain('Lecture Page 065 A85 Flate Header');
    expect(parsed.text).toContain('Lecture Page 065 Form A85 Body');
    expect(parsed.text).toContain('Lecture Page 072 Standard Note');
  });

  it('4. flags requiresLocalReview=true, isTruncated=true, affected truncatedPages, and PDF_UNSUPPORTED_ENCODING_WARNING (never silently returning stale drafts) on unsupported filters', async () => {
    // 场景 A：增量更新最新 /ObjStm 使用不支持的 /LZWDecode -> 严禁静默读出旧页，必须置 requiresLocalReview=true 并告警
    const chunksLzw: Uint8Array[] = [];
    let curLzw = 0;
    const appendLzw = (b: Uint8Array) => {
      const start = curLzw;
      chunksLzw.push(b);
      curLzw += b.length;
      return start;
    };

    appendLzw(encodeAscii('%PDF-1.5\n'));
    const l1 = appendLzw(encodeAscii('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n'));
    const l2 = appendLzw(encodeAscii('2 0 obj\n<< /Type /Pages /Kids [3 0 R 9 0 R] /Count 2 >>\nendobj\n'));
    const l3 = appendLzw(encodeAscii('3 0 obj\n<< /Type /Page /Parent 2 0 R /Contents 4 0 R >>\nendobj\n'));
    const l4 = appendLzw(buildStreamObjBytes(4, '', 'BT (STALE_PAGE_1_MUST_NOT_LEAK) Tj ET', false));
    const l9 = appendLzw(encodeAscii('9 0 obj\n<< /Type /Page /Parent 2 0 R /Contents 10 0 R >>\nendobj\n'));
    const l10 = appendLzw(buildStreamObjBytes(10, '', 'BT (VALID_PAGE_2_UNCHANGED) Tj ET', false));
    const lXref1 = curLzw;
    appendLzw(
      buildFilteredXrefStreamObjBytes({
        objId: 5,
        size: 11,
        rootObjId: 1,
        widths: [1, 2, 1],
        rows: [
          [0, 0, 255],
          [1, l1, 0],
          [1, l2, 0],
          [1, l3, 0],
          [1, l4, 0],
          [1, lXref1, 0],
          [0, 0, 0],
          [0, 0, 0],
          [0, 0, 0],
          [1, l9, 0],
          [1, l10, 0],
        ],
        filters: ['FlateDecode'],
      })
    );
    appendLzw(encodeAscii(`startxref\n${lXref1}\n%%EOF\n`));

    // Rev 2: 对象 3 迁入 /LZWDecode 的 ObjStm 7 0 obj
    const l7 = appendLzw(
      buildFilteredStreamObjBytes(
        7,
        '/Type /ObjStm /N 1 /First 5',
        encodeAscii('3 0\n<< /Type /Page /Parent 2 0 R /Contents 6 0 R >>'),
        ['LZWDecode']
      )
    );
    const lXref2 = curLzw;
    appendLzw(
      buildFilteredXrefStreamObjBytes({
        objId: 8,
        size: 11,
        rootObjId: 1,
        prevOffset: lXref1,
        index: [3, 1, 7, 2],
        widths: [1, 2, 1],
        rows: [
          [2, 7, 0],
          [1, l7, 0],
          [1, lXref2, 0],
        ],
        filters: ['FlateDecode'],
      })
    );
    appendLzw(encodeAscii(`startxref\n${lXref2}\n%%EOF\n`));

    const lzwRes = await parseDocument({
      fileName: 'unsupported-objstm-lzw.pdf',
      bytes: concatUint8Arrays(chunksLzw),
    });
    expect(lzwRes.text).not.toContain('STALE_PAGE_1_MUST_NOT_LEAK');
    expect(lzwRes.text).toContain('VALID_PAGE_2_UNCHANGED');
    expect(lzwRes.requiresLocalReview).toBe(true);
    expect(lzwRes.isTruncated).toBe(true);
    expect(lzwRes.truncatedPages).toEqual([1]);
    expect(
      lzwRes.warnings.some(
        (w) =>
          w.includes(PDF_UNSUPPORTED_ENCODING_WARNING) &&
          w.includes('PDF_UNSUPPORTED_ENCODING_WARNING') &&
          w.includes('第 1 页') &&
          w.includes('LZWDecode')
      )
    ).toBe(true);

    // 场景 B：页内容流（第 2 页 /RunLengthDecode）与 Form XObject（第 3 页 /LZWDecode）解压失败均准确计入 truncatedPages 并置 requiresLocalReview=true
    const mixedFailChunks: Uint8Array[] = [
      encodeAscii('%PDF-1.5\n'),
      encodeAscii('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n'),
      encodeAscii('2 0 obj\n<< /Type /Pages /Kids [3 0 R 5 0 R 7 0 R] /Count 3 >>\nendobj\n'),
      encodeAscii('3 0 obj\n<< /Type /Page /Parent 2 0 R /Contents 4 0 R >>\nendobj\n'),
      buildStreamObjBytes(4, '', 'BT (PAGE_ONE_OK) Tj ET', true),
      encodeAscii('5 0 obj\n<< /Type /Page /Parent 2 0 R /Contents 6 0 R >>\nendobj\n'),
      buildFilteredStreamObjBytes(6, '', encodeAscii('RAW_RL_BYTES'), ['RunLengthDecode']),
      encodeAscii('7 0 obj\n<< /Type /Page /Parent 2 0 R /Resources << /XObject << /FmBad 9 0 R >> >> /Contents 8 0 R >>\nendobj\n'),
      buildStreamObjBytes(8, '', 'BT (PAGE_THREE_HEADER) Tj ET\n/FmBad Do', false),
      buildFilteredStreamObjBytes(
        9,
        '/Type /XObject /Subtype /Form',
        encodeAscii('RAW_LZW_FORM'),
        ['LZWDecode']
      ),
      encodeAscii('%%EOF\n'),
    ];
    const mixedFailRes = await parsePdfBytes(concatUint8Arrays(mixedFailChunks));
    expect(mixedFailRes.text).toContain('PAGE_ONE_OK');
    expect(mixedFailRes.text).toContain('PAGE_THREE_HEADER');
    expect(mixedFailRes.requiresLocalReview).toBe(true);
    expect(mixedFailRes.isTruncated).toBe(true);
    expect(mixedFailRes.truncatedPages).toEqual([2, 3]);
    expect(
      mixedFailRes.warnings.some(
        (w) =>
          w.includes('PDF_UNSUPPORTED_ENCODING_WARNING') &&
          w.includes('第 2、3 页') &&
          w.includes('RunLengthDecode') &&
          w.includes('LZWDecode')
      )
    ).toBe(true);

    // 场景 C：最新修订 /XRef 流本身使用 /Crypt 滤镜无法解码 -> 不静默回退旧 startxref，必须告警
    const cryptChunks: Uint8Array[] = [];
    let curCrypt = 0;
    const appendCrypt = (b: Uint8Array) => {
      const start = curCrypt;
      cryptChunks.push(b);
      curCrypt += b.length;
      return start;
    };
    appendCrypt(encodeAscii('%PDF-1.5\n'));
    const c1 = appendCrypt(encodeAscii('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n'));
    const c2 = appendCrypt(encodeAscii('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n'));
    const c3 = appendCrypt(encodeAscii('3 0 obj\n<< /Type /Page /Parent 2 0 R /Contents 4 0 R >>\nendobj\n'));
    const c4 = appendCrypt(buildStreamObjBytes(4, '', 'BT (OLD_REV_CONTENT) Tj ET', false));
    const cXref1 = curCrypt;
    appendCrypt(
      buildFilteredXrefStreamObjBytes({
        objId: 5,
        size: 6,
        rootObjId: 1,
        widths: [1, 2, 1],
        rows: [
          [0, 0, 255],
          [1, c1, 0],
          [1, c2, 0],
          [1, c3, 0],
          [1, c4, 0],
          [1, cXref1, 0],
        ],
        filters: ['FlateDecode'],
      })
    );
    appendCrypt(encodeAscii(`startxref\n${cXref1}\n%%EOF\n`));
    const cXref2 = curCrypt;
    appendCrypt(
      buildFilteredXrefStreamObjBytes({
        objId: 6,
        size: 7,
        rootObjId: 1,
        prevOffset: cXref1,
        widths: [1, 2, 1],
        rows: [[1, cXref2, 0]],
        filters: ['Crypt'],
      })
    );
    appendCrypt(encodeAscii(`startxref\n${cXref2}\n%%EOF\n`));

    const cryptRes = await parseDocument({
      fileName: 'unsupported-xref-crypt.pdf',
      bytes: concatUint8Arrays(cryptChunks),
    });
    expect(cryptRes.requiresLocalReview).toBe(true);
    expect(cryptRes.isTruncated).toBe(true);
    expect(
      cryptRes.warnings.some(
        (w) =>
          w.includes('PDF_UNSUPPORTED_ENCODING_WARNING') && w.includes('Crypt')
      )
    ).toBe(true);
  });
});

describe('documentParser v2.9 PDF array/indirect Filter, broken page-tree & service-layer localOnly enforcement', () => {
  function buildTwoPageWithArrayRunLengthPage2Pdf(): Uint8Array {
    // 复现 v2.8 验收报告：双页样本中第 2 页使用数组形式 /Filter [/RunLengthDecode]
    const rawRunLengthPayload = encodeAscii('RUNLENGTH_ENCODED_PAGE_TWO_DATA');
    return concatUint8Arrays([
      encodeAscii('%PDF-1.5\n'),
      encodeAscii('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n'),
      encodeAscii(
        '2 0 obj\n<< /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 >>\nendobj\n'
      ),
      encodeAscii(
        '3 0 obj\n<< /Type /Page /Parent 2 0 R /Contents 4 0 R >>\nendobj\n'
      ),
      buildStreamObjBytes(
        4,
        '',
        'BT (Page One Valid Readable Text) Tj ET',
        true
      ),
      encodeAscii(
        '5 0 obj\n<< /Type /Page /Parent 2 0 R /Contents 6 0 R >>\nendobj\n'
      ),
      encodeAscii(
        `6 0 obj\n<< /Filter [/RunLengthDecode] /Length ${rawRunLengthPayload.length} >>\nstream\n`
      ),
      rawRunLengthPayload,
      encodeAscii('\nendstream\nendobj\n%%EOF\n'),
    ]);
  }

  it('1. flags page 2 /Filter [/RunLengthDecode] (array syntax) with truncatedPages=[2], isTruncated=true, requiresLocalReview=true, and PDF_UNSUPPORTED_ENCODING_WARNING', async () => {
    const pdfBytes = buildTwoPageWithArrayRunLengthPage2Pdf();
    const res = await parseDocument({
      fileName: 'two-page-array-runlength.pdf',
      bytes: pdfBytes,
    });

    expect(res.text).toContain('Page One Valid Readable Text');
    expect(res.isTruncated).toBe(true);
    expect(res.truncatedPages).toEqual([2]);
    expect(res.requiresLocalReview).toBe(true);
    expect(
      res.warnings.some(
        (w) =>
          w.includes('PDF_UNSUPPORTED_ENCODING_WARNING') &&
          w.includes('第 2 页') &&
          w.includes('RunLengthDecode')
      )
    ).toBe(true);
  });

  it('2. resolves forward-referenced indirect /Filter 12 0 R for both supported (/FlateDecode) and unsupported ([/RunLengthDecode]) filters', async () => {
    // 第 1 页内容流使用前向间接引用 /Filter 12 0 R（12 0 obj /FlateDecode 在文件末尾）
    // 第 2 页内容流使用前向间接引用 /Filter 13 0 R（13 0 obj [/RunLengthDecode] 在文件末尾）
    const page1Compressed = new Uint8Array(
      deflateSync(encodeAscii('BT (Forward Ref Flate Page One OK) Tj ET'))
    );
    const page2Raw = encodeAscii('FORWARD_REF_RUNLENGTH_BYTES');

    const forwardRefPdf = concatUint8Arrays([
      encodeAscii('%PDF-1.5\n'),
      encodeAscii('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n'),
      encodeAscii(
        '2 0 obj\n<< /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 >>\nendobj\n'
      ),
      encodeAscii(
        '3 0 obj\n<< /Type /Page /Parent 2 0 R /Contents 4 0 R >>\nendobj\n'
      ),
      encodeAscii(
        `4 0 obj\n<< /Filter 12 0 R /Length ${page1Compressed.length} >>\nstream\n`
      ),
      page1Compressed,
      encodeAscii('\nendstream\nendobj\n'),
      encodeAscii(
        '5 0 obj\n<< /Type /Page /Parent 2 0 R /Contents 6 0 R >>\nendobj\n'
      ),
      encodeAscii(
        `6 0 obj\n<< /Filter 13 0 R /Length ${page2Raw.length} >>\nstream\n`
      ),
      page2Raw,
      encodeAscii('\nendstream\nendobj\n'),
      // 前向引用目标对象均位于流对象之后！
      encodeAscii('12 0 obj\n/FlateDecode\nendobj\n'),
      encodeAscii('13 0 obj\n[/RunLengthDecode]\nendobj\n'),
      encodeAscii('%%EOF\n'),
    ]);

    const res = await parseDocument({
      fileName: 'forward-ref-filter.pdf',
      bytes: forwardRefPdf,
    });

    expect(res.text).toContain('Forward Ref Flate Page One OK');
    expect(res.isTruncated).toBe(true);
    expect(res.truncatedPages).toEqual([2]);
    expect(res.requiresLocalReview).toBe(true);
    expect(
      res.warnings.some(
        (w) =>
          w.includes('PDF_UNSUPPORTED_ENCODING_WARNING') &&
          w.includes('第 2 页') &&
          w.includes('RunLengthDecode')
      )
    ).toBe(true);
  });

  it('3. marks corrupted no-page-tree PDF with requiresLocalReview=true, usedFallbackStreamScan=true, and PDF_FALLBACK_STREAM_SCAN_WARNING', async () => {
    const brokenNoPagesTreePdf = concatUint8Arrays([
      encodeAscii('%PDF-1.4\n'),
      // Catalog 指向不存在的 /Pages 99 0 R，且文件中残留孤立旧正文流
      encodeAscii('1 0 obj\n<< /Type /Catalog /Pages 99 0 R >>\nendobj\n'),
      buildStreamObjBytes(
        4,
        '',
        'BT (Orphan Legacy Stream Without Valid Pages Tree) Tj ET',
        false
      ),
      encodeAscii('%%EOF\n'),
    ]);

    const res = await parseDocument({
      fileName: 'corrupted-no-pages-tree.pdf',
      bytes: brokenNoPagesTreePdf,
    });

    expect(res.text).toContain('Orphan Legacy Stream Without Valid Pages Tree');
    expect(res.usedFallbackStreamScan).toBe(true);
    expect(res.requiresLocalReview).toBe(true);
    expect(res.warnings).toContain(PDF_FALLBACK_STREAM_SCAN_WARNING);
  });

  it('4. enforces zero online LLM/HTTP requests and auto localOnly=true at application service layer for risky PDFs (even without UI localOnly flag)', async () => {
    const generateStructuredSpy = vi.fn(async () => {
      throw new Error('高风险 PDF 严禁发起任何在线模型请求');
    });

    const repository = new IndexedDbRepository({
      dbName: `lumitalk_v29_pdf_risk_gate_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      indexedDB: new IDBFactory(),
    });
    const secretStore = new MemorySecretStore();
    const endpointConfigStore = new LocalEndpointConfigStore({
      storage: createMemoryKeyValueStorage(),
    });

    const runtime = createAppRuntime({
      platform: 'web',
      repository,
      secretStore,
      endpointConfigStore,
      createLLMProvider: (config) => ({
        id: config.id,
        chat: vi.fn(async () => 'ok'),
        generateStructured: generateStructuredSpy as never,
        testConnection: vi.fn(async () => ({
          ok: true,
          latencyMs: 5,
          message: 'ok',
        })),
      }),
      clock: () => new Date('2026-12-17T08:00:00.000Z'),
    });
    await runtime.initialize();

    try {
      await runtime.endpointConfigStore.saveEndpoint({
        id: 'ep-online-pdf-gate',
        providerId: 'deepseek',
        name: 'DeepSeek Online',
        baseUrl: 'https://api.deepseek.com/v1',
        model: 'deepseek-chat',
        requiresApiKey: true,
        isActive: true,
        capabilities: ['text'],
        updatedAt: '2026-12-17T08:00:00.000Z',
      });
      await runtime.secretStore.setApiKey(
        'ep-online-pdf-gate',
        'sk-must-not-be-called-for-risky-pdf'
      );

      // (a) 直接传入双页 /Filter [/RunLengthDecode] 字节（不传 localOnly / preferOffline）
      const previewRunLength =
        await runtime.services.knowledge.previewDocumentImport({
          fileName: 'risky-runlength.pdf',
          bytes: buildTwoPageWithArrayRunLengthPage2Pdf(),
        });
      expect(generateStructuredSpy).not.toHaveBeenCalled();
      expect(previewRunLength.usedSource).toBe('offline_rule');
      expect(previewRunLength.aiChapterCount).toBe(0);
      expect(previewRunLength.requiresLocalReview).toBe(true);
      expect(previewRunLength.forcedLocalOnly).toBe(true);
      expect(previewRunLength.cards.length).toBeGreaterThan(0);
      expect(previewRunLength.cards.every((c) => c.localOnly === true)).toBe(
        true
      );

      // (b) 直接传入损坏无页面树 PDF 字节（不传 localOnly / preferOffline）
      const brokenPdf = concatUint8Arrays([
        encodeAscii('%PDF-1.4\n'),
        buildStreamObjBytes(
          1,
          '',
          'BT (Unstructured Fallback PDF Content For Service Gate) Tj ET',
          false
        ),
        encodeAscii('%%EOF\n'),
      ]);
      const previewBroken =
        await runtime.services.knowledge.previewDocumentImport({
          fileName: 'broken-tree.pdf',
          bytes: brokenPdf,
        });
      expect(generateStructuredSpy).not.toHaveBeenCalled();
      expect(previewBroken.usedSource).toBe('offline_rule');
      expect(previewBroken.forcedLocalOnly).toBe(true);
      expect(previewBroken.cards.every((c) => c.localOnly === true)).toBe(true);

      // (c) 跳过字节解析直接传入带告警文本给 previewDocumentImport 与 importKnowledgeNote -> 仍 0 次外发且自动 localOnly=true
      const previewWithWarning =
        await runtime.services.knowledge.previewDocumentImport({
          title: '带告警正文',
          rawText: '这是从风险 PDF 提取的片段内容，需要本地复核。',
          warnings: [PDF_PARTIAL_EXTRACTION_WARNING],
        });
      expect(generateStructuredSpy).not.toHaveBeenCalled();
      expect(previewWithWarning.forcedLocalOnly).toBe(true);
      expect(previewWithWarning.cards.every((c) => c.localOnly === true)).toBe(
        true
      );

      const importedNote = await runtime.services.knowledge.importKnowledgeNote(
        {
          title: '风险单篇导入',
          rawText: '这是带有风险标记的单篇笔记正文，严禁发往在线模型提炼。',
          requiresLocalReview: true,
        }
      );
      expect(generateStructuredSpy).not.toHaveBeenCalled();
      expect(importedNote.usedSource).toBe('offline_rule');
      expect(importedNote.item.localOnly).toBe(true);
    } finally {
      await runtime.dispose();
    }
  });
});

// ---------------------------------------------------------------------------
// v3.0 回归测试：EPUB 纯 TS 解析器、DRM 告警、长章拆卡保留真实章节结构与 .epub 选择器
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

function buildTestZipBytes(
  files: ReadonlyArray<{
    name: string;
    content: string | Uint8Array;
    compress?: boolean;
  }>
): Uint8Array {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBytes = encoder.encode(file.name);
    const rawBytes =
      typeof file.content === 'string'
        ? encoder.encode(file.content)
        : file.content;
    const useDeflate = file.compress !== false;
    const payload = useDeflate
      ? new Uint8Array(deflateRawSync(rawBytes))
      : rawBytes;
    const method = useDeflate ? 8 : 0;

    // Local File Header (30 bytes + name + payload)
    const lfh = new Uint8Array(30 + nameBytes.length);
    writeUint32LE(lfh, 0, 0x04034b50);
    writeUint16LE(lfh, 4, 20); // version needed
    writeUint16LE(lfh, 6, 0x0800); // UTF-8 filename flag
    writeUint16LE(lfh, 8, method);
    writeUint32LE(lfh, 18, payload.length);
    writeUint32LE(lfh, 22, rawBytes.length);
    writeUint16LE(lfh, 26, nameBytes.length);
    lfh.set(nameBytes, 30);

    // Central Directory Header (46 bytes + name)
    const cdh = new Uint8Array(46 + nameBytes.length);
    writeUint32LE(cdh, 0, 0x02014b50);
    writeUint16LE(cdh, 4, 20);
    writeUint16LE(cdh, 6, 20);
    writeUint16LE(cdh, 8, 0x0800);
    writeUint16LE(cdh, 10, method);
    writeUint32LE(cdh, 20, payload.length);
    writeUint32LE(cdh, 24, rawBytes.length);
    writeUint16LE(cdh, 28, nameBytes.length);
    writeUint32LE(cdh, 42, offset);
    cdh.set(nameBytes, 46);

    localParts.push(lfh, payload);
    centralParts.push(cdh);
    offset += lfh.length + payload.length;
  }

  const centralDir = concatUint8Arrays(centralParts);
  const eocd = new Uint8Array(22);
  writeUint32LE(eocd, 0, 0x06054b50);
  writeUint16LE(eocd, 8, files.length);
  writeUint16LE(eocd, 10, files.length);
  writeUint32LE(eocd, 12, centralDir.length);
  writeUint32LE(eocd, 16, offset);

  return concatUint8Arrays([...localParts, centralDir, eocd]);
}

describe('local book titles', () => {
  it('prefers a single leading Markdown H1 while retaining its text and both chapters', async () => {
    const text = '# 讨论课的开场白\n\n## 开场\n\n先聊目标。\n\n## 下课前\n\n留下时间确认下一次见面。';
    const result = await parseDocument({ fileName: 'untitled.md', text });
    expect(result.bookTitle).toBe('讨论课的开场白');
    expect(result.text).toBe(text);
    expect(result.chapters?.map(ch => ch.chapterTitle)).toEqual(['开场', '下课前']);
    for (const body of ['# 第一章 开场\n\n正文', '# 摘要\n\n正文\n\n# 结束\n\n再见', '普通第一行\n\n正文']) {
      const document = await parseDocument({ fileName: '课程资料.md', text: body });
      expect(document.title).toBe('课程资料');
      expect(document.bookTitle).toBeUndefined();
    }
  });

  it('uses a Word Title paragraph without treating ordinary headings as a book title', async () => {
    const word = (style: string) => buildTestZipBytes([{
      name: 'word/document.xml', compress: true,
      content: `<w:document><w:body><w:p><w:pPr><w:pStyle w:val="${style}"/></w:pPr>
        <w:r><w:t>讨论课纪要</w:t></w:r></w:p>
        <w:p><w:r><w:t>请先确认双方的目标。</w:t></w:r></w:p></w:body></w:document>`,
    }]);
    const result = await parseDocument({ fileName: 'untitled.docx', bytes: word('Title') });
    expect(result.bookTitle).toBe('讨论课纪要');
    expect(result.text).toContain('请先确认双方的目标。');
    const ordinary = await parseDocument({ fileName: 'untitled.docx', bytes: word('Heading1') });
    expect(ordinary.bookTitle).toBeUndefined();
  });
});

describe('documentParser v3.0 EPUB parser, real-chapter preservation & .epub filePicker', () => {
  it('1. parses a valid Chinese EPUB with container.xml, content.opf metadata, TOC, and 2 real XHTML chapters', async () => {
    const containerXml = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`;

    const contentOpf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>高情商沟通指南 &amp; 实战手册</dc:title>
    <dc:creator>林晴语</dc:creator>
    <dc:language>zh-CN</dc:language>
  </metadata>
  <manifest>
    <item id="cover" href="cover.xhtml" media-type="application/xhtml+xml"/>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="ch1" href="Text/ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch2" href="Text/ch2.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="cover"/>
    <itemref idref="nav"/>
    <itemref idref="ch1"/>
    <itemref idref="ch2"/>
  </spine>
</package>`;

    const coverXhtml = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <head><title>封面</title></head>
  <body><div class="cover"><img src="cover.jpg" alt="封面"/></div></body>
</html>`;

    const navXhtml = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
  <head><title>目录</title></head>
  <body>
    <nav epub:type="toc">
      <ol>
        <li><a href="Text/ch1.xhtml">第一章 区分观察与评论</a></li>
        <li><a href="Text/ch2.xhtml">第二章 表达真实感受</a></li>
      </ol>
    </nav>
  </body>
</html>`;

    const ch1Xhtml = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <head>
    <title>第一章</title>
    <style>body { color: #222; }</style>
    <script>console.log('must-not-leak');</script>
  </head>
  <body>
    <h1>第一章 区分观察与评论</h1>
    <p>把&lt;事实&gt;&nbsp;&amp;&nbsp;&quot;评判&quot;分开，是高情商沟通的第一步。</p>
    <p>当你说&#x4F60;&#22909;而不是指责对方时，对话氛围会立刻缓和。</p>
  </body>
</html>`;

    const ch2Xhtml = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <head><title>第二章</title></head>
  <body>
    <h2>第二章 表达真实感受</h2>
    <p>学会用「我感到有些失落」替代「你根本不在乎我」，能显著降低对方的防御心理。</p>
    <p>清晰的需要表达会让关系走向合作而不是对抗。</p>
  </body>
</html>`;

    const epubBytes = buildTestZipBytes([
      { name: 'mimetype', content: 'application/epub+zip', compress: false },
      { name: 'META-INF/container.xml', content: containerXml, compress: true },
      { name: 'OEBPS/content.opf', content: contentOpf, compress: true },
      { name: 'OEBPS/cover.xhtml', content: coverXhtml, compress: true },
      { name: 'OEBPS/nav.xhtml', content: navXhtml, compress: true },
      { name: 'OEBPS/Text/ch1.xhtml', content: ch1Xhtml, compress: true },
      { name: 'OEBPS/Text/ch2.xhtml', content: ch2Xhtml, compress: true },
    ]);

    const parsed = await parseDocument({
      fileName: 'eq-guide.epub',
      bytes: epubBytes,
    });

    expect(parsed.format).toBe('epub');
    expect(parsed.isEmpty).toBe(false);
    expect(parsed.warnings).toEqual([]);
    expect(parsed.requiresLocalReview).not.toBe(true);
    expect(parsed.bookTitle).toBe('高情商沟通指南 & 实战手册');
    expect(parsed.title).toBe('高情商沟通指南 & 实战手册');
    expect(parsed.bookAuthor).toBe('林晴语');
    expect(parsed.totalRealChapters).toBe(2);
    expect(parsed.chapters).toHaveLength(2);

    const [c1, c2] = parsed.chapters!;
    expect(c1!.chapterIndex).toBe(1);
    expect(c1!.chapterTitle).toBe('第一章 区分观察与评论');
    expect(c1!.subSectionIndex).toBe(1);
    expect(c1!.subSectionTotal).toBe(1);
    expect(c1!.sectionIndex).toBe(1);
    expect(c1!.sectionTitle).toBe('第一章 区分观察与评论');
    expect(c1!.content).toContain('<事实> & "评判"');
    expect(c1!.content).toContain('你好');
    expect(c1!.content).not.toContain('must-not-leak');
    expect(c1!.content).not.toContain('color: #222');

    expect(c2!.chapterIndex).toBe(2);
    expect(c2!.chapterTitle).toBe('第二章 表达真实感受');
    expect(c2!.subSectionIndex).toBe(1);
    expect(c2!.subSectionTotal).toBe(1);
    expect(c2!.sectionIndex).toBe(2);
    expect(c2!.sectionTitle).toBe('第二章 表达真实感受');
    expect(c2!.content).toContain('我感到有些失落');

    // 验证仅通过 MIME（application/epub+zip）也能准确路由到 EPUB 解析器
    const mimeRouted = await parseDocument({
      fileName: 'uploaded-ebook',
      mimeType: 'application/epub+zip',
      bytes: epubBytes,
    });
    expect(mimeRouted.format).toBe('epub');
    expect(mimeRouted.bookTitle).toBe('高情商沟通指南 & 实战手册');
    expect(mimeRouted.totalRealChapters).toBe(2);

    // 验证缺少 META-INF/container.xml 时自动兜底扫描 .opf，并验证 EPUB 2 toc.ncx 目录标题映射
    const ncxXml = `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <navMap>
    <navPoint id="np1" playOrder="1">
      <navLabel><text>目录映射第一章 · 观察事实</text></navLabel>
      <content src="Text/ch1.xhtml"/>
    </navPoint>
    <navPoint id="np2" playOrder="2">
      <navLabel><text>目录映射第二章 · 倾听感受</text></navLabel>
      <content src="Text/ch2.xhtml"/>
    </navPoint>
  </navMap>
</ncx>`;
    const ncxOpf = contentOpf
      .replace(
        '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>',
        '<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>'
      )
      .replace('<spine>', '<spine toc="ncx">')
      .replace('<itemref idref="nav"/>', '');
    const noContainerEpub = buildTestZipBytes([
      { name: 'OEBPS/content.opf', content: ncxOpf, compress: true },
      { name: 'OEBPS/toc.ncx', content: ncxXml, compress: true },
      { name: 'OEBPS/Text/ch1.xhtml', content: ch1Xhtml, compress: true },
      { name: 'OEBPS/Text/ch2.xhtml', content: ch2Xhtml, compress: true },
    ]);
    const fallbackOpfRes = await parseEpubBytes(
      noContainerEpub,
      'no-container.epub'
    );
    expect(fallbackOpfRes.bookTitle).toBe('高情商沟通指南 & 实战手册');
    expect(fallbackOpfRes.rawChapters).toHaveLength(2);
    expect(fallbackOpfRes.rawChapters[0]!.chapterTitle).toBe(
      '目录映射第一章 · 观察事实'
    );
    expect(fallbackOpfRes.rawChapters[1]!.chapterTitle).toBe(
      '目录映射第二章 · 倾听感受'
    );
  });

  it('2. detects DRM encryption (META-INF/encryption.xml) and corrupted ZIP with clear Chinese warnings and requiresLocalReview=true', async () => {
    const encryptionXml = `<?xml version="1.0" encoding="UTF-8"?>
<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container"
            xmlns:enc="http://www.w3.org/2001/04/xmlenc#">
  <enc:EncryptedData>
    <enc:EncryptionMethod Algorithm="http://www.w3.org/2001/04/xmlenc#aes128-cbc"/>
    <enc:CipherData>
      <enc:CipherReference URI="OEBPS/ch1.xhtml"/>
    </enc:CipherData>
  </enc:EncryptedData>
</encryption>`;

    const containerXml = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`;

    const contentOpf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>受保护的加密图书</dc:title>
    <dc:creator>示例作者</dc:creator>
  </metadata>
  <manifest>
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="ch1"/>
  </spine>
</package>`;

    const drmEpubBytes = buildTestZipBytes([
      { name: 'mimetype', content: 'application/epub+zip', compress: false },
      { name: 'META-INF/container.xml', content: containerXml },
      { name: 'META-INF/encryption.xml', content: encryptionXml },
      { name: 'OEBPS/content.opf', content: contentOpf },
      {
        name: 'OEBPS/ch1.xhtml',
        content: new Uint8Array([0xde, 0xad, 0xbe, 0xef, 0x01, 0x02, 0x03]),
      },
    ]);

    const drmResult = await parseDocument({
      fileName: 'drm-protected.epub',
      bytes: drmEpubBytes,
    });
    expect(drmResult.format).toBe('epub');
    expect(drmResult.requiresLocalReview).toBe(true);
    expect(drmResult.warnings).toContain(EPUB_DRM_WARNING);
    expect(drmResult.warning).toContain('EPUB_DRM_WARNING');
    expect(drmResult.isEmpty).toBe(true);
    expect(drmResult.text).toBe('');

    // 损坏的非 ZIP 文件：返回清晰中文告警且绝不崩溃
    const corruptedBytes = new TextEncoder().encode('NOT_A_VALID_ZIP_EPUB');
    const brokenResult = await parseDocument({
      fileName: 'broken.epub',
      bytes: corruptedBytes,
    });
    expect(brokenResult.format).toBe('epub');
    expect(brokenResult.isEmpty).toBe(true);
    expect(brokenResult.requiresLocalReview).toBe(true);
    expect(brokenResult.warning).toContain('不是有效的 .epub');
  });

  it('3. preserves real chapter structure when a 2-chapter document has an oversized Chapter 1 (>3500 chars) split into 2+ cards', async () => {
    // 构造用户实测样本：仅 2 章，第 1 章超长（>3500 字）被拆成多张卡，第 2 章较短
    const ch1Paragraphs = Array.from(
      { length: 30 },
      (_, idx) =>
        `第 ${idx + 1} 段实战拆解：当同事临时改变需求时，先用不带情绪评价的语言复述客观事实，再温和说出自己此刻的节奏压力与合作诉求。反复练习观察与评论分离，可以让沟通更沉稳清晰，也能避免误解不断升级。这段文字用于验证超长章节在拆分学习卡片时完整保留所有原文细节与真实章节归属。`
    ).join('\n\n');

    expect(ch1Paragraphs.length).toBeGreaterThan(3500);

    const ch2Body =
      '在真正开口提要求之前，先停下来觉察自己当下的身体感受和内在需要。把「你总是不回复」转化为「我有点担心进度，希望今天下班前同步一下结果」，关系会立刻变得轻松。';

    const twoChapterDoc = [
      '第一章 区分观察与评论',
      ch1Paragraphs,
      '',
      '第二章 表达真实感受与需要',
      ch2Body,
    ].join('\n\n');

    const parsed = await parseDocument({
      fileName: '两章超长实测文档.txt',
      text: twoChapterDoc,
    });

    expect(parsed.totalRealChapters).toBe(2);
    expect(parsed.chapters).toBeDefined();
    const cards = parsed.chapters!;
    expect(cards.length).toBeGreaterThanOrEqual(3);

    const ch1Cards = cards.filter((c) => c.chapterIndex === 1);
    const ch2Cards = cards.filter((c) => c.chapterIndex === 2);

    expect(ch1Cards.length).toBeGreaterThanOrEqual(2);
    expect(ch2Cards).toHaveLength(1);
    expect(ch1Cards.length + ch2Cards.length).toBe(cards.length);

    // 第 1 章所有子卡共享 chapterIndex === 1 与原章名 chapterTitle
    ch1Cards.forEach((card, idx) => {
      expect(card.chapterIndex).toBe(1);
      expect(card.chapterTitle).toBe('第一章 区分观察与评论');
      expect(card.subSectionIndex).toBe(idx + 1);
      expect(card.subSectionTotal).toBe(ch1Cards.length);
      expect(card.sectionTitle).toContain('第一章 区分观察与评论');
      expect(card.sectionTitle).toContain(`${idx + 1}/${ch1Cards.length}`);
      expect(card.rawSourceText).toBe(card.content);
    });

    // 第 2 章保持 chapterIndex === 2 与原章名
    const ch2Card = ch2Cards[0]!;
    expect(ch2Card.chapterIndex).toBe(2);
    expect(ch2Card.chapterTitle).toBe('第二章 表达真实感受与需要');
    expect(ch2Card.sectionTitle).toBe('第二章 表达真实感受与需要');
    expect(ch2Card.subSectionIndex).toBe(1);
    expect(ch2Card.subSectionTotal).toBe(1);

    // 全书卡片序号 sectionIndex 连续递增 1..N
    expect(cards.map((c) => c.sectionIndex)).toEqual(
      cards.map((_, idx) => idx + 1)
    );

    // 验证零丢字：第 1 章首段和末段均完整保留
    const mergedCh1 = ch1Cards.map((c) => c.content).join('\n');
    expect(mergedCh1).toContain('第 1 段实战拆解');
    expect(mergedCh1).toContain('第 30 段实战拆解');

    // 验证同场景在 EPUB 中同样保留真实 2 章结构
    const longEpub = buildTestZipBytes([
      { name: 'mimetype', content: 'application/epub+zip', compress: false },
      {
        name: 'META-INF/container.xml',
        content:
          '<container version="1.0"><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>',
      },
      {
        name: 'OEBPS/content.opf',
        content: `<package><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>长章测试书</dc:title><dc:creator>晴语</dc:creator></metadata><manifest><item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/><item id="c2" href="c2.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c1"/><itemref idref="c2"/></spine></package>`,
      },
      {
        name: 'OEBPS/c1.xhtml',
        content: `<html><body><h1>第一章 区分观察与评论</h1>${ch1Paragraphs
          .split('\n\n')
          .map((p) => `<p>${p}</p>`)
          .join('')}</body></html>`,
      },
      {
        name: 'OEBPS/c2.xhtml',
        content: `<html><body><h1>第二章 表达真实感受与需要</h1><p>${ch2Body}</p></body></html>`,
      },
    ]);

    const parsedLongEpub = await parseDocument({
      fileName: 'long-chapter.epub',
      bytes: longEpub,
    });
    expect(parsedLongEpub.format).toBe('epub');
    expect(parsedLongEpub.totalRealChapters).toBe(2);
    const epubCh1Cards = parsedLongEpub.chapters!.filter(
      (c) => c.chapterIndex === 1
    );
    const epubCh2Cards = parsedLongEpub.chapters!.filter(
      (c) => c.chapterIndex === 2
    );
    expect(epubCh1Cards.length).toBeGreaterThanOrEqual(2);
    expect(epubCh2Cards).toHaveLength(1);
    expect(
      epubCh1Cards.every((c) => c.chapterTitle === '第一章 区分观察与评论')
    ).toBe(true);
    expect(epubCh2Cards[0]!.chapterTitle).toBe('第二章 表达真实感受与需要');

    // 直接调用纯分章器也得到一致结果
    const directSplit = splitDocumentTextIntoChapters(
      '两章超长实测文档',
      twoChapterDoc
    );
    expect(directSplit.totalRealChapters).toBe(2);
    expect(directSplit.chapters.length).toBe(cards.length);
  });

  it('4. supports .epub extension and application/epub+zip MIME across shared, native, and web filePickers', async () => {
    expect(ACCEPTED_DOCUMENT_EXTENSIONS).toContain('.epub');
    expect(ACCEPTED_DOCUMENT_MIME_TYPES).toContain('application/epub+zip');
    expect(isSupportedDocumentFileName('非暴力沟通.epub')).toBe(true);
    expect(isSupportedDocumentFileName('BOOK.EPUB')).toBe(true);

    const g = globalThis as Record<string, unknown>;
    const prevPicker = g.__LUMITALK_DOCUMENT_PICKER__;
    const prevFs = g.__LUMITALK_FILE_SYSTEM__;
    const prevDoc = g.document;
    const prevWin = g.window;

    try {
      // 原生选择器允许选择 .epub 并传入 application/epub+zip
      const epubSample = new Uint8Array([0x50, 0x4b, 0x03, 0x04]);
      const getDocumentAsyncSpy = vi.fn(async () => ({
        canceled: false,
        assets: [
          {
            name: '非暴力沟通.epub',
            uri: 'file:///cache/nvc.epub',
            mimeType: 'application/epub+zip',
          },
        ],
      }));
      g.__LUMITALK_DOCUMENT_PICKER__ = {
        getDocumentAsync: getDocumentAsyncSpy,
      };
      g.__LUMITALK_FILE_SYSTEM__ = {
        File: class MockEpubFile {
          constructor(public readonly uri: string) {}
          async bytes() {
            return epubSample;
          }
        },
      };

      const nativePicked = await pickDocumentNative();
      expect(nativePicked.status).toBe('picked');
      expect(getDocumentAsyncSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          type: expect.arrayContaining(['application/epub+zip']),
        })
      );
      if (nativePicked.status === 'picked') {
        expect(nativePicked.fileName).toBe('非暴力沟通.epub');
        expect(nativePicked.mimeType).toBe('application/epub+zip');
      }

      // Web 选择器 <input accept="..."> 包含 .epub 且可正常选中 .epub 文件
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
            fakeInput.files = {
              length: 1,
              0: {
                name: '关键对话.epub',
                type: 'application/epub+zip',
                arrayBuffer: async () => epubSample.buffer,
              },
            };
            for (const fn of listeners.get('change') ?? []) fn();
          });
        },
        remove: vi.fn(),
      };

      g.document = {
        createElement: vi.fn(() => fakeInput),
        body: { appendChild: vi.fn() },
      };
      g.window = {
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      };

      const webPicked = await pickDocumentWeb();
      expect(fakeInput.accept).toContain('.epub');
      expect(webPicked.status).toBe('picked');
      if (webPicked.status === 'picked') {
        expect(webPicked.fileName).toBe('关键对话.epub');
        expect(webPicked.mimeType).toBe('application/epub+zip');
      }
    } finally {
      if (prevPicker === undefined) delete g.__LUMITALK_DOCUMENT_PICKER__;
      else g.__LUMITALK_DOCUMENT_PICKER__ = prevPicker;
      if (prevFs === undefined) delete g.__LUMITALK_FILE_SYSTEM__;
      else g.__LUMITALK_FILE_SYSTEM__ = prevFs;
      if (prevDoc === undefined) delete g.document;
      else g.document = prevDoc;
      if (prevWin === undefined) delete g.window;
      else g.window = prevWin;
    }
  });

  it('5. splits single-file multi-chapter EPUB by TOC #fragment anchors without mis-matching href links, filters generic "未知"/"UnKnown" titles, and does not false-positive DRM on font-only encryption.xml', async () => {
    // A. 单文件多章 EPUB（真实 520 本质检复现：toc.ncx 多个 #fragment 指向同一 XHTML，且正文前部含 <a href="...#anchor"> 目录链接）
    const containerXml = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`;

    const contentOpf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>单文件多章沟通课</dc:title>
    <dc:creator>剑桥沟通组</dc:creator>
  </metadata>
  <manifest>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
    <item id="book" href="Text/part0000.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch_unknown" href="Text/part0001.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine toc="ncx">
    <itemref idref="book"/>
    <itemref idref="ch_unknown"/>
  </spine>
</package>`;

    const ncxXml = `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <navMap>
    <navPoint id="np0" playOrder="1">
      <navLabel><text>UnKnown</text></navLabel>
      <content src="Text/part0000.xhtml#sec_intro"/>
    </navPoint>
    <navPoint id="np1" playOrder="2">
      <navLabel><text>第一章 赞扬的心理学基础</text></navLabel>
      <content src="Text/part0000.xhtml#sec_ch1"/>
    </navPoint>
    <navPoint id="np2" playOrder="3">
      <navLabel><text>第二章 有效反馈与共情</text></navLabel>
      <content src="Text/part0000.xhtml#sec_ch2"/>
    </navPoint>
  </navMap>
</ncx>`;

    const singleFileXhtml = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <head><title>未知</title></head>
  <body>
    <p><a href="part0000.xhtml#sec_ch1">跳转第一章</a> | <a href="part0000.xhtml#sec_ch2">跳转第二章</a></p>
    <div id="sec_intro">
      <h3>导读：为什么需要锚点分章</h3>
      <p>很多电子书将整本书打包在单一 XHTML 文件中，并通过 NCX 片段锚点定位每一章的起点。</p>
    </div>
    <h2 id="sec_ch1">第一章 赞扬的心理学基础</h2>
    <p>具体的赞扬应当聚焦可观察的行为，而非空泛的人格标签，这样能增强对方的内在动机。</p>
    <h2 id="sec_ch2">第二章 有效反馈与共情</h2>
    <p>在提出建设性意见之前，先复述对方的核心目标与当下处境，能显著降低防御心理。</p>
  </body>
</html>`;

    // Calibre 默认 <title>未知</title> 且无 h1/h2，仅有 h3 标题的章节
    const unknownTitleXhtml = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <head><title>未知</title></head>
  <body>
    <h3>第三章 复盘与刻意练习</h3>
    <p>每次重要对话结束后花三分钟复盘，把有效表达沉淀为可复用的个人话术卡片。</p>
  </body>
</html>`;

    // B. 仅含 IDPF 字体混淆的 encryption.xml，不应误报为 DRM 加密
    const fontOnlyEncryptionXml = `<?xml version="1.0" encoding="UTF-8"?>
<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container"
            xmlns:enc="http://www.w3.org/2001/04/xmlenc#">
  <enc:EncryptedData>
    <enc:EncryptionMethod Algorithm="http://www.idpf.org/2008/embedding"/>
    <enc:CipherData>
      <enc:CipherReference URI="OEBPS/Fonts/SourceHanSans.otf"/>
    </enc:CipherData>
  </enc:EncryptedData>
</encryption>`;

    const epubBytes = buildTestZipBytes([
      { name: 'mimetype', content: 'application/epub+zip', compress: false },
      { name: 'META-INF/container.xml', content: containerXml, compress: true },
      {
        name: 'META-INF/encryption.xml',
        content: fontOnlyEncryptionXml,
        compress: true,
      },
      { name: 'OEBPS/content.opf', content: contentOpf, compress: true },
      { name: 'OEBPS/toc.ncx', content: ncxXml, compress: true },
      {
        name: 'OEBPS/Text/part0000.xhtml',
        content: singleFileXhtml,
        compress: true,
      },
      {
        name: 'OEBPS/Text/part0001.xhtml',
        content: unknownTitleXhtml,
        compress: true,
      },
    ]);

    const parsed = await parseDocument({
      fileName: 'single-file-anchors-and-font-obfuscation.epub',
      bytes: epubBytes,
    });

    expect(parsed.format).toBe('epub');
    expect(parsed.isEmpty).toBe(false);
    expect(parsed.warnings).toEqual([]);
    expect(parsed.requiresLocalReview).not.toBe(true);
    expect(parsed.totalRealChapters).toBe(4);
    expect(parsed.chapters).toHaveLength(4);

    const titles = parsed.chapters!.map((c) => c.chapterTitle);
    expect(titles).toEqual([
      '导读：为什么需要锚点分章',
      '第一章 赞扬的心理学基础',
      '第二章 有效反馈与共情',
      '第三章 复盘与刻意练习',
    ]);
    // 确认无 "未知" / "UnKnown" 污染，且章节正文没有错位到 href 链接处
    expect(titles.every((t) => t !== '未知' && t !== 'UnKnown')).toBe(true);
    expect(parsed.chapters![1]!.content).toContain('聚焦可观察的行为');
    expect(parsed.chapters![1]!.content).not.toContain('跳转第一章');
    expect(parsed.chapters![2]!.content).toContain('降低防御心理');
    expect(parsed.chapters![3]!.content).toContain('个人话术卡片');
  });

  it('6. v4.0: preserves short pre-anchor preface in single-file multi-anchor EPUB without silent truncation', async () => {
    const containerXml = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`;

    const contentOpf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>单文件短序言测试书</dc:title>
    <dc:creator>晴语测试</dc:creator>
  </metadata>
  <manifest>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
    <item id="book" href="Text/all.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine toc="ncx">
    <itemref idref="book"/>
  </spine>
</package>`;

    const ncxXml = `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <navMap>
    <navPoint id="np1" playOrder="1">
      <navLabel><text>第一章 深度倾听</text></navLabel>
      <content src="Text/all.xhtml#ch1"/>
    </navPoint>
    <navPoint id="np2" playOrder="2">
      <navLabel><text>第二章 温和边界</text></navLabel>
      <content src="Text/all.xhtml#ch2"/>
    </navPoint>
  </navMap>
</ncx>`;

    const preface15 = '献给每一位认真倾听的沟通者。';
    const xhtml = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <head><title>正文</title></head>
  <body>
    <p>${preface15}</p>
    <h2 id="ch1">第一章 深度倾听</h2>
    <p>深度倾听意味着把注意力放在对方此刻真实的需要上。</p>
    <h2 id="ch2">第二章 温和边界</h2>
    <p>温和而坚定地表达底线，能让长期关系更稳定。</p>
  </body>
</html>`;

    const epubBytes = buildTestZipBytes([
      { name: 'mimetype', content: 'application/epub+zip', compress: false },
      { name: 'META-INF/container.xml', content: containerXml, compress: true },
      { name: 'OEBPS/content.opf', content: contentOpf, compress: true },
      { name: 'OEBPS/toc.ncx', content: ncxXml, compress: true },
      { name: 'OEBPS/Text/all.xhtml', content: xhtml, compress: true },
    ]);

    const parsed = await parseDocument({
      fileName: 'short-preface-anchors.epub',
      bytes: epubBytes,
    });

    expect(parsed.isEmpty).toBe(false);
    expect(parsed.warnings).toEqual([]);
    expect(parsed.text).toContain(preface15);
    expect(parsed.chapters).toBeDefined();
    expect(parsed.chapters!.some((c) => c.content.includes(preface15))).toBe(true);
    expect(parsed.chapters!.some((c) => c.content.includes('深度倾听意味着'))).toBe(true);
    expect(parsed.chapters!.some((c) => c.content.includes('温和而坚定地表达底线'))).toBe(true);
  });

  it('7. v4.0: emits explicit EPUB_MISSING_CHAPTER_WARNING and EPUB_EMPTY_CHAPTER_WARNING for missing spine refs and image-only chapters', async () => {
    const containerXml = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`;

    const contentOpf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>缺章与纯图章测试书</dc:title>
    <dc:creator>晴语测试</dc:creator>
  </metadata>
  <manifest>
    <item id="ch1" href="Text/ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch_img" href="Text/ch_img.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch_missing_file" href="Text/ch_missing.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="ch1"/>
    <itemref idref="ch_img"/>
    <itemref idref="ch_missing_file"/>
    <itemref idref="dangling_manifest_ref"/>
  </spine>
</package>`;

    const ch1Xhtml = `<html><body><h1>第一章 有效正文</h1><p>这是一段完整可提取的正文内容，用来验证其余正常章节不受影响。</p></body></html>`;
    const chImgXhtml = `<html><body><div class="figure"><img src="diagram.png" alt="插图"/></div></body></html>`;

    const epubBytes = buildTestZipBytes([
      { name: 'mimetype', content: 'application/epub+zip', compress: false },
      { name: 'META-INF/container.xml', content: containerXml, compress: true },
      { name: 'OEBPS/content.opf', content: contentOpf, compress: true },
      { name: 'OEBPS/Text/ch1.xhtml', content: ch1Xhtml, compress: true },
      { name: 'OEBPS/Text/ch_img.xhtml', content: chImgXhtml, compress: true },
    ]);

    const parsed = await parseDocument({
      fileName: 'missing-and-image-only.epub',
      bytes: epubBytes,
    });

    expect(parsed.isEmpty).toBe(false);
    expect(parsed.totalRealChapters).toBe(1);
    expect(parsed.requiresLocalReview).toBe(true);
    expect(parsed.warnings).toContain(EPUB_MISSING_CHAPTER_WARNING);
    expect(parsed.warnings).toContain(EPUB_EMPTY_CHAPTER_WARNING);
  });

  it('8. v4.0: preserves duplicate non-numeric chapter titles (e.g. two 引言 or two 附录) identically across EPUB and local plain-text splitting', async () => {
    const containerXml = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`;

    const contentOpf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>同名非数字章节测试书</dc:title>
    <dc:creator>晴语测试</dc:creator>
  </metadata>
  <manifest>
    <item id="c1" href="Text/c1.xhtml" media-type="application/xhtml+xml"/>
    <item id="c2" href="Text/c2.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="c1"/>
    <itemref idref="c2"/>
  </spine>
</package>`;

    const c1Xhtml = `<html><body><h1>引言</h1><p>第一部分引言：沟通从觉察情绪开始，先放下防御，才能看见彼此的真实需要。</p></body></html>`;
    const c2Xhtml = `<html><body><h1>引言</h1><p>第二部分引言：进阶练习聚焦高压力场景下的温和表达与清晰边界。</p></body></html>`;

    const epubBytes = buildTestZipBytes([
      { name: 'mimetype', content: 'application/epub+zip', compress: false },
      { name: 'META-INF/container.xml', content: containerXml, compress: true },
      { name: 'OEBPS/content.opf', content: contentOpf, compress: true },
      { name: 'OEBPS/Text/c1.xhtml', content: c1Xhtml, compress: true },
      { name: 'OEBPS/Text/c2.xhtml', content: c2Xhtml, compress: true },
    ]);

    // 1. 书源 / EPUB 直接解析路径：保留 2 章
    const epubParsed = await parseDocument({
      fileName: 'duplicate-intro.epub',
      bytes: epubBytes,
    });
    expect(epubParsed.totalRealChapters).toBe(2);
    expect(epubParsed.chapters).toHaveLength(2);
    expect(epubParsed.chapters!.map((c) => c.chapterTitle)).toEqual(['引言', '引言']);
    expect(epubParsed.chapters!.map((c) => c.chapterIndex)).toEqual([1, 2]);

    // 2. 本地文件转纯文本再拆章路径：必须同样保留 2 章（绝不吞并成 1 章）
    const plainParsed = await parseDocument({
      fileName: 'duplicate-intro.txt',
      text: epubParsed.text,
    });
    expect(plainParsed.totalRealChapters).toBe(2);
    expect(plainParsed.chapters).toHaveLength(2);
    expect(plainParsed.chapters!.map((c) => c.chapterTitle)).toEqual(['引言', '引言']);
    expect(plainParsed.chapters!.map((c) => c.chapterIndex)).toEqual([1, 2]);

    // 3. 两章同名「附录」与自定义同名非数字章名「特别复盘」均保留 2 章
    const dupAppendix = splitDocumentTextIntoChapters(
      '附录测试',
      '附录\n\n第一份附录整理了常用共情句式。\n\n附录\n\n第二份附录整理了边界拒绝模板。'
    );
    expect(dupAppendix.totalRealChapters).toBe(2);
    expect(dupAppendix.chapters.map((c) => c.chapterTitle)).toEqual(['附录', '附录']);

    const dupCustomTitle = splitDocumentTextIntoChapters(
      '自定义同名章测试',
      '特别复盘\n\n这是第一次对话复盘记录，总结了提问节奏。\n\n特别复盘\n\n这是第二次对话复盘记录，总结了倾听反馈。'
    );
    expect(dupCustomTitle.totalRealChapters).toBe(2);
    expect(dupCustomTitle.chapters.map((c) => c.chapterTitle)).toEqual([
      '特别复盘',
      '特别复盘',
    ]);

    // 4. splitRawChaptersIntoCards 传入重复非数字章名（即便误传相同 chapterIndex）也不吞并
    const rawSplit = splitRawChaptersIntoCards([
      { chapterIndex: 1, chapterTitle: '附录', content: '附录内容 A' },
      { chapterIndex: 1, chapterTitle: '附录', content: '附录内容 B' },
    ]);
    expect(rawSplit.totalRealChapters).toBe(2);
    expect(rawSplit.chapters).toHaveLength(2);
    expect(rawSplit.chapters.map((c) => c.chapterIndex)).toEqual([1, 2]);
  });
});
