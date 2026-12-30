import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseDocument } from '../../src/infrastructure/documents/documentParser';
import { decodeBookText, decodeUtf8 } from '../../src/infrastructure/documents/bookTextEncoding';
import { decodeLegacyChinese } from '../../src/infrastructure/documents/gb18030';
import index from '../../src/infrastructure/documents/gb18030-index.json';

const NativeDecoder = TextDecoder;
const fromHex = (hex: string) => Uint8Array.from(Buffer.from(hex, 'hex'));
const title = '第一章 沿海邮局';
const sample = fromHex('b5dad2bbd5c220d1d8baa3d3cabed60d0a0d0a' +
  'd0a1cfaac4c3c6f0d2bbd5c5bec9b4acc6b1a3acd1d8d7c5b5c6cbfeb5c4b7bdcff2d7dfc1cbd2bbb6cea1a3'.repeat(7) +
  '0d0a0d0ab5dab6fed5c220b7e7f3dd0d0a0d0a' +
  'd3cabed6bbd6b8b4c1cbbcc4d0c5b7fecef1a3acb9e9c0b4b5c4d1e0d7d3b7c9b9fdceddb6a5a1a3'.repeat(5) +
  'bab1bcfbd7d69534b235a3acd3cac6b19439e132a1a3');
const fileName = 'QYold.txt';

describe('本地中文图书编码', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('双字节全表与四字节区间的起止、空档均与平台解码器一致', () => {
    const pairs = [];
    for (let a = 0x81; a <= 0xfe; a++) {
      for (let b = 0x40; b <= 0xfe; b++) if (b !== 0x7f) pairs.push(a, b);
    }
    const bytes = Uint8Array.from(pairs);
    const decoder = new NativeDecoder('gb18030');
    // 各版本 ICU 对少数私用区字形的映射不同。对生成版本核对全表，
    // 其他版本仍完整验证解码器对项目随附字表和区间边界的解析。
    const sameICU = process.versions.icu === '78.2';
    expect(decodeLegacyChinese(bytes)).toBe(index.rows.join(''));
    if (sameICU) expect(decodeLegacyChinese(bytes)).toBe(decoder.decode(bytes));
    for (const range of index.ranges) {
      const first = range[0]!;
      const last = range[1]!;
      for (const p of [first - 1, first, Math.floor((first + last) / 2), last, last + 1]) {
        if (p < 0) continue;
        const encoded = Uint8Array.of(0x81 + Math.floor(p / 12600), 0x30 + Math.floor(p / 1260) % 10,
          0x81 + Math.floor(p / 10) % 126, 0x30 + p % 10);
        const interval = index.ranges.find(([start, end]) => p >= start! && p <= end!);
        const expected = interval ? String.fromCodePoint(interval[2]! + p - interval[0]!) : '\uFFFD';
        expect(decodeLegacyChinese(encoded)).toBe(expected);
        if (sameICU) expect(expected).toBe(decoder.decode(encoded));
      }
    }
    for (const hex of ['80', '81', '8130', '813081', '813030', '81308140', '81ff', '817f', 'ff', '813041']) {
      const data = fromHex(hex);
      expect(decodeLegacyChinese(data)).toBe(decoder.decode(data));
    }
  });

  it('允许手动指定，默认采用有效的 UTF-8，并尊重 BOM 和文件所声明的中文编码', () => {
    const ambiguous = fromHex('c2a1');
    expect(decodeBookText(ambiguous).text).toBe('¡');
    const manual = decodeBookText(ambiguous, 'gb18030');
    expect(manual.text).toBe(new NativeDecoder('gb18030').decode(ambiguous));
    expect(decodeBookText(ambiguous, undefined, 'text/plain; charset="GBK"')).toEqual(manual);
    expect(decodeBookText(fromHex('efbbbfc2a1'), undefined, 'text/plain;charset=gb2312').text).toBe('¡');
  });

  it('分块边缘的代理对不拆开，截断的 UTF-16 有提示', () => {
    const text = '海'.repeat(2046) + '𠮷📮' + '山'.repeat(6000);
    const data = Buffer.from('\uFEFF' + text, 'utf16le');
    expect(decodeBookText(data).text).toBe(text);
    expect(decodeBookText(data.subarray(0, -1)).damaged).toBe(true);
    expect(decodeBookText(data.swap16()).text).toBe(text);
  });

  it('原文已有替代符时保留 UTF-8，提醒核对而不把整行改成其他编码', () => {
    const raw = '原文�� - A / B';
    expect(decodeBookText(new TextEncoder().encode(raw))).toEqual({
      text:raw, encoding:'utf-8', damaged:true,
    });
  });

  it('没有扩展名时可识别带参数的 MIME 和对应编码', async () => {
    const book = await parseDocument({fileName:'海边', mimeType:'Text/Plain; charset="GBK"', bytes:sample});
    expect(book.textEncoding).toBe('gb18030');
    expect(book.chapters).toHaveLength(2);
  });

  it('纯 JS 解码不吞掉异常序列后面的 ASCII 和中文', () => {
    vi.stubGlobal('TextDecoder', undefined);
    for (const hex of ['41e4b8adf0a0aeb7', 'f0908041', 'edb0800a', 'e5a0', 'c18142', 'e00a3130']) {
      const bytes = fromHex(hex);
      expect(decodeUtf8(bytes)).toBe(new NativeDecoder().decode(bytes));
    }
  });
  it.each(['full', 'utf8-only', 'ignores-label', 'absent'])('从 GB18030 字节完整恢复两章（%s）', async runtime => {
    if (runtime === 'absent') vi.stubGlobal('TextDecoder', undefined);
    if (runtime === 'ignores-label' || runtime === 'utf8-only') {
      vi.stubGlobal('TextDecoder', class extends NativeDecoder {
        constructor(label?: string) {
          if (runtime === 'utf8-only' && label && label !== 'utf-8') throw new RangeError(label);
          super();
        }
      });
    }
    const data = await parseDocument({fileName, bytes:sample});
    expect(data.text).toContain(title);
    expect(data.text).toContain('罕见字𠮷，邮票📮。');
    expect(data.text).not.toContain('\uFFFD');
    expect(data.totalRealChapters).toBe(2);
    expect(data.chapters?.map(ch => ch.chapterTitle)).toEqual([title, '第二章 风筝']);
  });

  it('识别截断的 UTF-8，保留前面的中文并在预览提示核对', async () => {
    const text = title + '\n\n' + '信寄到哪儿去了？'.repeat(70);
    const bytes = new Uint8Array([...new TextEncoder().encode(text), 0xe5, 0x85]);
    const data = await parseDocument({fileName, bytes});
    expect(data.text.startsWith(text)).toBe(true);
    expect(data.warnings.join()).toMatch(/编码|损坏/);
    expect(data.requiresLocalReview).toBe(true);
  });

  it('把无字节序标记的 UTF-16 Markdown 按换行和空白识别出来', async () => {
    const text = '# 沿海手记\n\n## 第一章 来信\nhello, 邮局！\n\n## 第二章 乘风\nGood morning 🐳';
    for (const bytes of [Buffer.from(text, 'utf16le'), Buffer.from(text, 'utf16le').swap16()]) {
      const data = await parseDocument({fileName:'note.md', bytes: Uint8Array.from(bytes)});
      expect(data.text).toBe(text);
      expect(data.bookTitle).toBe('沿海手记');
    }
  });
});
