import { Buffer } from 'node:buffer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { base64ToBytes, bytesToBase64 } from '../../src/infrastructure/base64';

afterEach(() => vi.unstubAllGlobals());

function legacyRuntime(withBrowserCodec: boolean) {
  class LegacyBytes extends Uint8Array {}
  Object.defineProperty(LegacyBytes.prototype, 'toBase64', { value: undefined });
  Object.defineProperty(LegacyBytes, 'fromBase64', { value: undefined });
  vi.stubGlobal('Uint8Array', LegacyBytes);
  if (!withBrowserCodec) {
    vi.stubGlobal('atob', undefined);
    vi.stubGlobal('btoa', undefined);
  }
}

describe('图片和语音的二进制编解码', () => {
  it.each(['标准接口', '浏览器接口', '纯 JS'])('%s 保留子数组边界、尾字节和大图原始内容', mode => {
    if (mode !== '标准接口') legacyRuntime(mode === '浏览器接口');
    const bytes = new Uint8Array(1024 * 1024 + 17);
    for (let index = 0; index < bytes.length; index++) bytes[index] = (index * 151) % 256;
    for (const length of [0, 1, 2, 3, 4, 6144, 8191, 8192, 8193, 1024 * 1024 + 1]) {
      const view = bytes.subarray(5, 5 + length);
      const expected = Buffer.from(view);
      const encoded = bytesToBase64(view);
      expect(encoded).toBe(expected.toString('base64'));
      const wrapped = ' \r\n' + encoded.slice(0, 7) + '\n' + encoded.slice(7) + '\t';
      expect(expected.equals(base64ToBytes(wrapped))).toBe(true);
      expect(expected.equals(base64ToBytes(encoded.replace(/=+$/, '')))).toBe(true);
    }
  });

  it('新版运行环境优先使用类型数组接口并传入去掉空白的文本', () => {
    class ModernBytes extends Uint8Array {}
    const encode = vi.fn(() => 'AAE=');
    const decode = vi.fn((value: string) => new ModernBytes(Buffer.from(value, 'base64')));
    Object.defineProperty(ModernBytes.prototype, 'toBase64', { value: encode });
    Object.defineProperty(ModernBytes, 'fromBase64', { value: decode });
    vi.stubGlobal('Uint8Array', ModernBytes);
    expect(bytesToBase64(new ModernBytes([0, 1]))).toBe('AAE=');
    expect([...base64ToBytes(' \n AA\tE=')]).toEqual([0, 1]);
    expect(encode).toHaveBeenCalledOnce();
    expect(decode).toHaveBeenCalledWith('AAE=');
  });

  it('无浏览器接口时也拒绝无效字符、长度或中间的补位符', () => {
    legacyRuntime(false);
    for (const invalid of ['Z', 'ZW=G', 'AA=', '=AAA', 'a&&&', 'AAAA=', 'YQ====', 'AAAA你A']) {
      expect(() => base64ToBytes(invalid)).toThrow();
    }
  });
});
