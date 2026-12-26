import CryptoCore from 'crypto-js/core';
import AES from 'crypto-js/aes';
import Utf8 from 'crypto-js/enc-utf8';
import Base64 from 'crypto-js/enc-base64';

const MANWA_IMAGE_KEY = 'my2ecret782ecret';
const MANWA_KEY_BYTES = new Uint8Array([
  109, 121, 50, 101, 99, 114, 101, 116, 55, 56, 50, 101, 99, 114, 101, 116,
]);

export interface DecodedManwaImage {
  bytes: Uint8Array;
  mimeType: string;
  base64: string;
}

let cachedWebCryptoKeyPromise: Promise<CryptoKey | null> | null = null;

function getWebCryptoManwaKey(): Promise<CryptoKey | null> {
  if (cachedWebCryptoKeyPromise) return cachedWebCryptoKeyPromise;
  const subtle = (globalThis as { crypto?: { subtle?: SubtleCrypto } }).crypto?.subtle;
  if (!subtle || typeof subtle.importKey !== 'function' || typeof subtle.decrypt !== 'function') {
    return Promise.resolve(null);
  }
  cachedWebCryptoKeyPromise = subtle
    .importKey('raw', MANWA_KEY_BYTES, { name: 'AES-CBC' }, false, ['decrypt'])
    .catch(() => null);
  return cachedWebCryptoKeyPromise;
}

function toWordArray(bytes: Uint8Array): CryptoCore.lib.WordArray {
  const words: number[] = [];
  for (let i = 0; i < bytes.length; i += 1) {
    words[i >>> 2] = (words[i >>> 2] ?? 0) | (bytes[i]! << (24 - (i % 4) * 8));
  }
  return CryptoCore.lib.WordArray.create(words, bytes.length);
}

function fromWordArray(wordArray: CryptoCore.lib.WordArray): Uint8Array {
  const output = new Uint8Array(wordArray.sigBytes);
  for (let i = 0; i < wordArray.sigBytes; i += 1) {
    output[i] = (wordArray.words[i >>> 2]! >>> (24 - (i % 4) * 8)) & 0xff;
  }
  return output;
}

function getImageMimeType(bytes: Uint8Array): string | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
  if (bytes.length >= 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) return 'image/gif';
  if (bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
      bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return 'image/webp';
  if (bytes.length >= 2 && bytes[0] === 0x42 && bytes[1] === 0x4d) return 'image/bmp';
  if (bytes.length >= 12 && bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70 &&
      String.fromCharCode(...bytes.slice(8, 12)).toLowerCase().startsWith('avi')) return 'image/avif';
  return null;
}

/** Decrypt the public Manwa AES-CBC image format and reject incomplete/non-image payloads. */
export function decodeManwaImage(
  bytes: Uint8Array,
  options?: { includeBase64?: boolean }
): DecodedManwaImage {
  if (!bytes.length) throw new Error('漫蛙图片为空。');
  let imageBytes = bytes;
  let mimeType = getImageMimeType(imageBytes);
  if (!mimeType) {
    if (bytes.length % 16 !== 0) throw new Error('漫蛙图片数据不完整。');
    const key = Utf8.parse(MANWA_IMAGE_KEY);
    const decrypted = AES.decrypt(
      CryptoCore.lib.CipherParams.create({ ciphertext: toWordArray(bytes) }),
      key,
      { iv: key, mode: CryptoCore.mode.CBC, padding: CryptoCore.pad.Pkcs7 }
    );
    imageBytes = fromWordArray(decrypted);
    mimeType = getImageMimeType(imageBytes);
  }
  if (!mimeType) throw new Error('漫蛙图片解密后格式无效。');
  return {
    bytes: imageBytes,
    mimeType,
    base64: options?.includeBase64 === false ? '' : Base64.stringify(toWordArray(imageBytes)),
  };
}

/**
 * 异步硬件加速解密（Web / 现代运行时优先使用 crypto.subtle AES-CBC，不阻塞 JS 主线程，且按需跳过 Base64 编码）；
 * 不支持 subtle 时自动回退到同步 decodeManwaImage。
 */
export async function decodeManwaImageAsync(
  bytes: Uint8Array,
  options?: { includeBase64?: boolean }
): Promise<DecodedManwaImage> {
  if (!bytes.length) throw new Error('漫蛙图片为空。');
  const directMime = getImageMimeType(bytes);
  if (directMime) {
    return {
      bytes,
      mimeType: directMime,
      base64: options?.includeBase64 === false ? '' : Base64.stringify(toWordArray(bytes)),
    };
  }
  if (bytes.length % 16 !== 0) throw new Error('漫蛙图片数据不完整。');
  const key = await getWebCryptoManwaKey();
  if (key) {
    try {
      const subtle = (globalThis as { crypto: { subtle: SubtleCrypto } }).crypto.subtle;
      const cipherBuffer = bytes.buffer.slice(
        bytes.byteOffset,
        bytes.byteOffset + bytes.byteLength
      ) as ArrayBuffer;
      const plainBuf = await subtle.decrypt(
        { name: 'AES-CBC', iv: MANWA_KEY_BYTES },
        key,
        cipherBuffer
      );
      const imageBytes = new Uint8Array(plainBuf);
      const mimeType = getImageMimeType(imageBytes);
      if (mimeType) {
        return {
          bytes: imageBytes,
          mimeType,
          base64: options?.includeBase64 === false ? '' : Base64.stringify(toWordArray(imageBytes)),
        };
      }
    } catch {
      // Fallback to JS AES-CBC below
    }
  }
  return decodeManwaImage(bytes, options);
}
