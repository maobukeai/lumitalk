/** 供文档、备份和音频共用。优先使用运行环境的二进制转换接口。 */
const BASE64_CHARS =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const BASE64_VALUES = new Int8Array(128).fill(-1);
for (let i = 0; i < BASE64_CHARS.length; i++) BASE64_VALUES[BASE64_CHARS.charCodeAt(i)] = i;

export function bytesToBase64(bytes: Uint8Array): string {
  const native = bytes as Uint8Array & { toBase64?: () => string };
  if (typeof native.toBase64 === 'function') return native.toBase64();
  const g = globalThis as Record<string, unknown>;
  if (typeof g.btoa === 'function') {
    let binary = '';
    // 分段传入数组，避免展开大图片时创建逐字节参数并超过引擎上限。
    const chunkSize = 8192;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      const sub = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
      binary += Reflect.apply(String.fromCharCode, null, sub);
    }
    return (g.btoa as (input: string) => string)(binary);
  }

  const chunks: string[] = [];
  let output = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i] ?? 0;
    const b1 = bytes[i + 1] ?? 0;
    const b2 = bytes[i + 2] ?? 0;
    const triple = (b0 << 16) | (b1 << 8) | b2;
    output += BASE64_CHARS[(triple >> 18) & 0x3f]!;
    output += BASE64_CHARS[(triple >> 12) & 0x3f]!;
    output += i + 1 < bytes.length ? BASE64_CHARS[(triple >> 6) & 0x3f]! : '=';
    output += i + 2 < bytes.length ? BASE64_CHARS[triple & 0x3f]! : '=';
    if (output.length === 8192) {
      chunks.push(output);
      output = '';
    }
  }
  return chunks.length ? chunks.join('') + output : output;
}

export function base64ToBytes(base64: string): Uint8Array {
  const cleaned = base64.replace(/[\r\n\s]/g, '');
  if (!cleaned) return new Uint8Array(0);
  const native = Uint8Array as typeof Uint8Array & { fromBase64?: (str: string) => Uint8Array };
  if (typeof native.fromBase64 === 'function') return native.fromBase64(cleaned);

  const g = globalThis as Record<string, unknown>;
  if (typeof g.atob === 'function') {
    const binary = (g.atob as (input: string) => string)(cleaned);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }

  const padding = cleaned.endsWith('==') ? 2 : cleaned.endsWith('=') ? 1 : 0;
  const digits = cleaned.length - padding;
  if ((padding && cleaned.length % 4 !== 0) || digits % 4 === 1) {
    throw new Error('Base64 数据长度不正确');
  }
  const outputLen = Math.floor(digits * 3 / 4);
  const bytes = new Uint8Array(outputLen);
  let byteIdx = 0;

  for (let i = 0; i < digits; i += 4) {
    const c0 = BASE64_VALUES[cleaned.charCodeAt(i)] ?? -1;
    const c1 = BASE64_VALUES[cleaned.charCodeAt(i + 1)] ?? -1;
    const c2 = i + 2 < digits ? BASE64_VALUES[cleaned.charCodeAt(i + 2)] ?? -1 : 0;
    const c3 = i + 3 < digits ? BASE64_VALUES[cleaned.charCodeAt(i + 3)] ?? -1 : 0;
    if ((c0 | c1 | c2 | c3) < 0) throw new Error('Base64 数据中含有无效字符');
    const triple = (c0 << 18) | (c1 << 12) | (c2 << 6) | c3;

    if (byteIdx < outputLen) bytes[byteIdx++] = (triple >> 16) & 0xff;
    if (byteIdx < outputLen) bytes[byteIdx++] = (triple >> 8) & 0xff;
    if (byteIdx < outputLen) bytes[byteIdx++] = triple & 0xff;
  }

  return bytes;
}
