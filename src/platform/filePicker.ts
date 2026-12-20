/**
 * 跨平台本地文档选择器（原生端 / Node 测试安全运行期加载实现）。
 *
 * Web 端由 Metro 按 `.web.ts` 后缀自动解析 `filePicker.web.ts`；
 * 原生端通过运行期安全加载 `expo-document-picker` 与 `expo-file-system`（并支持 `fetch(uri)` 回退），
 * 严格校验扩展名（`.txt` / `.md` / `.markdown` / `.docx` / `.pdf` / `.epub`），返回清晰的结构化联合类型 `PickDocumentResult`，
 * 同时保留 `pickLocalDocumentFile()` 旧辅助导出向后兼容。
 */

import {
  ACCEPTED_DOCUMENT_EXTENSIONS,
  ACCEPTED_DOCUMENT_MIME_TYPES,
  isSupportedDocumentFileName,
  type PickDocumentResult,
  type PickedLocalDocumentFile,
} from './filePickerShared';

export {
  ACCEPTED_DOCUMENT_EXTENSIONS,
  ACCEPTED_DOCUMENT_MIME_TYPES,
  isSupportedDocumentFileName,
  type PickDocumentResult,
  type PickedLocalDocumentFile,
};

interface OptionalDocumentPickerAsset {
  name?: string;
  uri?: string;
  mimeType?: string;
  base64?: string;
}

interface OptionalDocumentPickerResult {
  canceled?: boolean;
  type?: string;
  assets?: OptionalDocumentPickerAsset[] | null;
}

interface OptionalDocumentPickerModule {
  getDocumentAsync(options?: {
    type?: string | string[];
    copyToCacheDirectory?: boolean;
    multiple?: boolean;
  }): Promise<OptionalDocumentPickerResult>;
}

interface OptionalExpoFileInstance {
  bytes?(): Promise<Uint8Array> | Uint8Array;
  arrayBuffer?(): Promise<ArrayBuffer>;
  base64?(): Promise<string> | string;
}

interface OptionalFileSystemModule {
  File?: new (uri: string) => OptionalExpoFileInstance;
  readAsStringAsync?: (
    uri: string,
    options?: { encoding?: string }
  ) => Promise<string>;
  EncodingType?: {
    Base64?: string;
  };
}

declare const require: undefined | ((moduleName: string) => unknown);

function tryResolveNativeDocumentPicker(): OptionalDocumentPickerModule | null {
  try {
    const g = globalThis as {
      __LUMITALK_DOCUMENT_PICKER__?: OptionalDocumentPickerModule;
    };
    if (
      g.__LUMITALK_DOCUMENT_PICKER__ &&
      typeof g.__LUMITALK_DOCUMENT_PICKER__.getDocumentAsync === 'function'
    ) {
      return g.__LUMITALK_DOCUMENT_PICKER__;
    }

    if (typeof require === 'function') {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const loaded = require('expo-document-picker') as
        | OptionalDocumentPickerModule
        | undefined;
      if (loaded && typeof loaded.getDocumentAsync === 'function') {
        return loaded;
      }
    }
  } catch {
    // 非 Expo 原生环境（如 Vitest Node）安全降级
  }
  return null;
}

function tryResolveNativeFileSystem(): OptionalFileSystemModule | null {
  try {
    const g = globalThis as {
      __LUMITALK_FILE_SYSTEM__?: OptionalFileSystemModule;
    };
    if (g.__LUMITALK_FILE_SYSTEM__) {
      return g.__LUMITALK_FILE_SYSTEM__;
    }

    if (typeof require === 'function') {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const loaded = require('expo-file-system') as
        | OptionalFileSystemModule
        | undefined;
      if (
        loaded &&
        (typeof loaded.File === 'function' ||
          typeof loaded.readAsStringAsync === 'function')
      ) {
        return loaded;
      }
    }
  } catch {
    // 安全降级
  }
  return null;
}

function decodeBase64ToBytes(base64: string): Uint8Array {
  const cleaned = base64
    .replace(/^data:[^;]+;base64,/i, '')
    .replace(/\s+/g, '');
  if (!cleaned) return new Uint8Array(0);

  if (typeof atob === 'function') {
    const binary = atob(cleaned);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      out[i] = binary.charCodeAt(i) & 0xff;
    }
    return out;
  }

  const alphabet =
    'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const lookup = new Uint8Array(128).fill(255);
  for (let i = 0; i < alphabet.length; i += 1) {
    lookup[alphabet.charCodeAt(i)] = i;
  }

  const bytes: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (let i = 0; i < cleaned.length; i += 1) {
    const code = cleaned.charCodeAt(i);
    if (code === 61 /* '=' */) break;
    const val = code < 128 ? lookup[code]! : 255;
    if (val === 255) continue;
    buffer = (buffer << 6) | val;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
    }
  }
  return new Uint8Array(bytes);
}

async function readNativeUriToBytes(
  uri: string,
  asset: OptionalDocumentPickerAsset
): Promise<Uint8Array | null> {
  if (typeof asset.base64 === 'string' && asset.base64.trim().length > 0) {
    try {
      return decodeBase64ToBytes(asset.base64);
    } catch {
      // fall through
    }
  }

  const fsMod = tryResolveNativeFileSystem();
  if (fsMod) {
    // 1. 优先尝试 Expo SDK 54+/58 的 `new File(uri)` API
    if (typeof fsMod.File === 'function') {
      try {
        const fileObj = new fsMod.File(uri);
        if (typeof fileObj.bytes === 'function') {
          const res = await fileObj.bytes();
          if (res instanceof Uint8Array) return res;
        }
        if (typeof fileObj.arrayBuffer === 'function') {
          const buf = await fileObj.arrayBuffer();
          return new Uint8Array(buf);
        }
        if (typeof fileObj.base64 === 'function') {
          const b64 = await fileObj.base64();
          if (typeof b64 === 'string') return decodeBase64ToBytes(b64);
        }
      } catch {
        // 回退到旧 API 或 fetch
      }
    }

    // 2. 兼容 expo-file-system legacy `readAsStringAsync(..., { encoding: 'base64' })`
    if (typeof fsMod.readAsStringAsync === 'function') {
      try {
        const b64 = await fsMod.readAsStringAsync(uri, {
          encoding: fsMod.EncodingType?.Base64 ?? 'base64',
        });
        return decodeBase64ToBytes(b64);
      } catch {
        // 回退到 fetch(uri)
      }
    }
  }

  // 3. 通用回退：fetch(uri)
  if (typeof fetch === 'function') {
    try {
      const response = await fetch(uri);
      if (response.ok) {
        const arrayBuffer = await response.arrayBuffer();
        return new Uint8Array(arrayBuffer);
      }
    } catch {
      // 读取失败
    }
  }

  return null;
}

/** 当前宿主平台是否支持原生/系统文档文件选择 */
export function isNativeFilePickerSupported(): boolean {
  return tryResolveNativeDocumentPicker() !== null;
}

/**
 * 唤起本地文档选择器并返回清晰的结构化结果（picked / cancelled / unsupported_format / unavailable）。
 */
export async function pickDocument(): Promise<PickDocumentResult> {
  const picker = tryResolveNativeDocumentPicker();
  if (!picker) {
    return {
      status: 'unavailable',
      message:
        '当前运行环境暂未启用原生文档选择器，请改用粘贴正文或切换至客户端导入。',
    };
  }

  try {
    const result = await picker.getDocumentAsync({
      type: [...ACCEPTED_DOCUMENT_MIME_TYPES],
      copyToCacheDirectory: true,
      multiple: false,
    });

    if (result?.canceled || result?.type === 'cancel') {
      return { status: 'cancelled' };
    }

    const asset = result?.assets?.[0];
    if (!asset?.uri) {
      return { status: 'cancelled' };
    }

    const fallbackName = asset.uri.split(/[\\/]/).pop() || '';
    const fileName = asset.name?.trim() || fallbackName || '未知文件';

    if (!isSupportedDocumentFileName(fileName)) {
      return {
        status: 'unsupported_format',
        fileName,
        message: `暂不支持「${fileName}」的文件格式，请选择 .txt、.md、.markdown、.docx、.pdf 或 .epub 文档。`,
      };
    }

    const bytes = await readNativeUriToBytes(asset.uri, asset);
    if (!bytes) {
      return {
        status: 'unavailable',
        message: `无法读取所选文档「${fileName}」，请确认文件权限正常或改为粘贴正文导入。`,
      };
    }

    return {
      status: 'picked',
      fileName,
      bytes,
      mimeType: asset.mimeType || undefined,
    };
  } catch (err) {
    const detail =
      err instanceof Error && err.message.trim().length > 0
        ? `（${err.message.trim()}）`
        : '';
    return {
      status: 'unavailable',
      message: `打开系统文档选择器失败${detail}，请稍后重试或改为粘贴正文导入。`,
    };
  }
}

/**
 * 向后兼容辅助导出：成功选择并校验通过时返回 `PickedLocalDocumentFile`，其余情况安全返回 `null`。
 */
export async function pickLocalDocumentFile(): Promise<PickedLocalDocumentFile | null> {
  const result = await pickDocument();
  if (result.status !== 'picked') {
    return null;
  }
  return {
    fileName: result.fileName,
    bytes: result.bytes,
    mimeType: result.mimeType,
  };
}
