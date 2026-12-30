/**
 * 不支持 GB18030 的原生运行环境使用离线索引。只在真正需要旧编码时装入表。
 * 索引生成和校验见 scripts/build-gb18030-index.mjs。
 */
type CharacterIndex = { rows: string[]; ranges: [number, number, number][] };

function fourByteChar(ranges: CharacterIndex['ranges'], pointer: number) {
  let lo = 0;
  let hi = ranges.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const [first, last, cp] = ranges[mid]!;
    if (pointer < first) hi = mid - 1;
    else if (pointer > last) lo = mid + 1;
    else return String.fromCodePoint(cp + pointer - first);
  }
  return '\uFFFD';
}

export function decodeLegacyChinese(bytes: Uint8Array): string {
  const { rows, ranges } = require('./gb18030-index.json') as CharacterIndex;
  const parts: string[] = [];
  let part = '';
  for (let i = 0; i < bytes.length;) {
    if (part.length >= 4096) { parts.push(part); part = ''; }
    const a = bytes[i++]!;
    if (a < 0x80) { part += String.fromCharCode(a); continue; }
    if (a === 0x80) { part += '€'; continue; }
    if (a === 0xff || i === bytes.length) { part += '\uFFFD'; continue; }
    const b = bytes[i]!;
    if (b >= 0x40 && b <= 0xfe && b !== 0x7f) {
      part += rows[a - 0x81]![b - (b < 0x7f ? 0x40 : 0x41)];
      i++;
    } else if (b >= 0x30 && b <= 0x39) {
      const c = bytes[i + 1];
      const d = bytes[i + 2];
      if (c === undefined || (d === undefined && c >= 0x81 && c <= 0xfe)) {
        part += '\uFFFD';
        break;
      }
      if (c >= 0x81 && c <= 0xfe && d !== undefined && d >= 0x30 && d <= 0x39) {
        const index = (((a - 0x81) * 10 + b - 0x30) * 126 + c - 0x81) * 10 + d - 0x30;
        part += fourByteChar(ranges, index);
        i += 3;
      } else {
        // 不吞掉畸形序列中仍可独立读取的 ASCII 或下一对字节。
        part += '\uFFFD';
      }
    } else {
      part += '\uFFFD';
      if (b === 0xff) i++;
    }
  }
  return parts.length ? parts.join('') + part : part;
}
