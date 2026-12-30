import { decodeLegacyChinese } from './gb18030';

export type BookTextEncoding = 'utf-8' | 'gb18030' | 'utf-16le' | 'utf-16be';

export const BOOK_TEXT_ENCODINGS: Record<BookTextEncoding, string> = {
  'utf-8': 'UTF-8', gb18030: 'GB18030 / GBK', 'utf-16le': 'UTF-16 LE', 'utf-16be': 'UTF-16 BE',
};

const replacement = '\uFFFD';

/** 兼容缺少 TextDecoder 的设备。异常字节不会吞掉后续换行或 ASCII。 */
export function decodeUtf8(bytes: Uint8Array) {
  if (typeof TextDecoder !== 'undefined') {
    try { return new TextDecoder('utf-8').decode(bytes); } catch { /* use the JS decoder */ }
  }
  const parts: string[] = [];
  let part = '';
  for (let i = 0; i < bytes.length;) {
    if (part.length >= 4096) { parts.push(part); part = ''; }
    const a = bytes[i++]!;
    if (a < 128) { part += String.fromCharCode(a); continue; }
    if (a < 0xc2 || a > 0xf4) { part += replacement; continue; }
    const count = a < 0xe0 ? 1 : a < 0xf0 ? 2 : 3;
    let cp = a & (0x3f >> count);
    let j = 0;
    for (; j < count && i < bytes.length; j++) {
      const b = bytes[i]!;
      if ((b & 0xc0) !== 0x80) break;
      if (!j && ((a === 0xe0 && b < 0xa0) || (a === 0xed && b >= 0xa0) ||
          (a === 0xf0 && b < 0x90) || (a === 0xf4 && b >= 0x90))) break;
      cp = (cp << 6) | (b & 0x3f);
      i++;
    }
    part += j === count ? String.fromCodePoint(cp) : replacement;
  }
  return parts.join('') + part;
}

function decodeUtf16(bytes: Uint8Array, little: boolean) {
  const units = new Uint16Array(2048);
  const parts: string[] = [];
  let n = 0;
  for (let i = 0; i + 1 < bytes.length; i += 2) {
    units[n++] = little ? bytes[i]! | (bytes[i + 1]! << 8) : (bytes[i]! << 8) | bytes[i + 1]!;
    if (n === units.length) {
      parts.push(String.fromCharCode(...units));
      n = 0;
    }
  }
  if (n) parts.push(String.fromCharCode(...units.subarray(0, n)));
  if (bytes.length % 2) parts.push(replacement);
  // 在拼接块之后替换孤立代理项，不能拆开跨块的生僻字。
  return parts.join('').replace(/[\ud800-\udfff]/gu, replacement);
}

function detectUtf16(bytes: Uint8Array): BookTextEncoding | undefined {
  const sample = Math.min(bytes.length, 8192);
  if (sample < 8 || !bytes.subarray(0, sample).includes(0)) return;
  let le = 0;
  let be = 0;
  const ascii = (c: number) => c === 9 || c === 10 || c === 13 || (c >= 32 && c < 127);
  for (let i = 0; i + 1 < sample; i += 2) {
    if (bytes[i + 1] === 0 && ascii(bytes[i]!)) le++;
    if (bytes[i] === 0 && ascii(bytes[i + 1]!)) be++;
  }
  // 没有 BOM 时只采纳方向一致的证据，不把少量 NUL 误认成字节序标记。
  const threshold = Math.max(4, sample / 32);
  if (le >= threshold && le > 5 * be) return 'utf-16le';
  if (be >= threshold && be > 5 * le) return 'utf-16be';
}

function decodeChinese(bytes: Uint8Array) {
  if (typeof TextDecoder !== 'undefined') {
    try {
      const decoder = new TextDecoder('gb18030');
      // 部分运行环境接受任意名称却始终按 UTF-8 解码。
      if (decoder.decode(Uint8Array.of(0xd6, 0xd0, 0x95, 0x34, 0xb2, 0x35)) === '中𠮷') {
        return decoder.decode(bytes);
      }
    } catch { /* use the local table */ }
  }
  return decodeLegacyChinese(bytes);
}

function declaredCodec(mime?: string): BookTextEncoding | undefined {
  const charset = mime?.match(/charset\s*=\s*["']?([\w-]+)/i)?.[1]?.toLowerCase();
  if (charset === 'gbk' || charset === 'gb2312' || charset === 'gb18030') return 'gb18030';
  if (charset === 'utf-16le' || charset === 'utf-16be') return charset;
}

export function decodeBookText(bytes: Uint8Array, preferred?: BookTextEncoding, mime?: string) {
  const bom = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le'
    : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be'
      : bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 'utf-8' : undefined;
  let encoding = preferred ?? bom ?? declaredCodec(mime) ?? detectUtf16(bytes);
  let text: string;
  if (encoding === 'utf-16le' || encoding === 'utf-16be') {
    text = decodeUtf16(bytes, encoding === 'utf-16le');
  } else if (encoding === 'gb18030') {
    text = decodeChinese(bytes);
  } else {
    text = decodeUtf8(bytes);
    if (!encoding && text.includes(replacement)) {
      // 不能因为末尾一个字符被截断就按 GBK 重解一整本正确的 UTF-8 图书。
      let errors = 0;
      let nonAscii = 0;
      for (let i = 0; i < text.length; ++i) {
        if (text[i] === replacement) errors++;
        else if (text.charCodeAt(i) >= 128) nonAscii++;
      }
      // 已存在于文件中的 U+FFFD 并非 UTF-8 解码失败。保留原文，仍提醒用户核对。
      for (let i = bytes.indexOf(0xef); i >= 0 && errors; i = bytes.indexOf(0xef, i + 1)) {
        if (bytes[i + 1] === 0xbf && bytes[i + 2] === 0xbd) errors--;
      }
      if (nonAscii < 5 * errors) {
        const legacy = decodeChinese(bytes);
        let bad = 0;
        for (let i = 0; i < legacy.length && bad < errors; ++i) if (legacy[i] === replacement) bad++;
        if (bad < errors) { text = legacy; encoding = 'gb18030'; }
      }
    }
    encoding ??= 'utf-8';
  }
  if (text.startsWith('\uFEFF')) text = text.slice(1);
  const damaged = text.includes(replacement) || text.includes('\0');
  return { text, encoding, damaged };
}
