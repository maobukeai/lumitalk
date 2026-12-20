/**
 * 跨平台本地文档选择器（Web 浏览器 `.web.ts` 实现）。
 *
 * 动态创建 `<input type="file" accept=".txt,.md,.markdown,.docx,.pdf,.epub">`，
 * 严格校验扩展名并返回结构化联合类型 `PickDocumentResult`（picked / cancelled / unsupported_format / unavailable），
 * 并在取消/关闭弹窗时确保安全 resolve，绝不悬空 Promise 或静默丢状态；同时保留 `pickLocalDocumentFile()` 向后兼容。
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

const WEB_ACCEPT_ATTR = ACCEPTED_DOCUMENT_EXTENSIONS.join(',');

interface DomFileLike {
  readonly name: string;
  readonly type?: string;
  arrayBuffer(): Promise<ArrayBuffer>;
}

interface DomFileInputLike {
  type: string;
  accept: string;
  multiple: boolean;
  files: { length: number; [index: number]: DomFileLike | undefined } | null;
  style: Record<string, string>;
  addEventListener(
    event: string,
    listener: () => void,
    options?: { once?: boolean }
  ): void;
  removeEventListener(event: string, listener: () => void): void;
  click(): void;
  remove?: () => void;
  parentNode?: { removeChild(node: DomFileInputLike): void } | null;
}

interface DomDocumentLike {
  createElement(tagName: string): DomFileInputLike;
  body?: { appendChild(node: DomFileInputLike): void } | null;
}

interface DomWindowLike {
  addEventListener(event: string, listener: () => void): void;
  removeEventListener(event: string, listener: () => void): void;
}

function getBrowserDom(): {
  doc: DomDocumentLike;
  win: DomWindowLike | null;
} | null {
  const g = globalThis as {
    document?: DomDocumentLike;
    window?: DomWindowLike;
  };
  if (!g.document || typeof g.document.createElement !== 'function') {
    return null;
  }
  return {
    doc: g.document,
    win:
      g.window &&
      typeof g.window.addEventListener === 'function' &&
      typeof g.window.removeEventListener === 'function'
        ? g.window
        : null,
  };
}

/** 浏览器环境下支持 `<input type="file">` 文档选择 */
export function isNativeFilePickerSupported(): boolean {
  return getBrowserDom() !== null;
}

/**
 * 在浏览器中唤起系统文件选择框读取 `.txt/.md/.markdown/.docx/.pdf/.epub` 文档字节，
 * 始终返回结构化 `PickDocumentResult`，绝不悬空 Promise 或静默返回空值。
 */
export function pickDocument(): Promise<PickDocumentResult> {
  const dom = getBrowserDom();
  if (!dom) {
    return Promise.resolve({
      status: 'unavailable',
      message: '当前浏览器环境不支持本地文件选择，请改用粘贴正文导入。',
    });
  }

  return new Promise<PickDocumentResult>((resolve) => {
    const input = dom.doc.createElement('input');
    input.type = 'file';
    input.accept = WEB_ACCEPT_ATTR;
    input.multiple = false;
    input.style.position = 'fixed';
    input.style.top = '-10000px';
    input.style.left = '-10000px';
    input.style.opacity = '0';
    input.style.pointerEvents = 'none';

    let settled = false;
    let changeTriggered = false;
    let focusFallbackTimer: ReturnType<typeof setTimeout> | null = null;

    const cleanup = () => {
      if (focusFallbackTimer !== null) {
        clearTimeout(focusFallbackTimer);
        focusFallbackTimer = null;
      }
      input.removeEventListener('change', onChange);
      input.removeEventListener('cancel', onCancel);
      dom.win?.removeEventListener('focus', onWindowFocus);
      try {
        if (typeof input.remove === 'function') {
          input.remove();
        } else {
          input.parentNode?.removeChild(input);
        }
      } catch {
        // 忽略重复移除 DOM 节点异常
      }
    };

    const finish = (value: PickDocumentResult) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(value);
    };

    const onChange = () => {
      changeTriggered = true;
      if (focusFallbackTimer !== null) {
        clearTimeout(focusFallbackTimer);
        focusFallbackTimer = null;
      }
      const file = input.files?.[0];
      if (!file) {
        finish({ status: 'cancelled' });
        return;
      }

      const fileName = file.name?.trim() || '未知文件';
      if (!isSupportedDocumentFileName(fileName)) {
        finish({
          status: 'unsupported_format',
          fileName,
          message: `暂不支持「${fileName}」的文件格式，请选择 .txt、.md、.markdown、.docx、.pdf 或 .epub 文档。`,
        });
        return;
      }

      void file
        .arrayBuffer()
        .then((buffer) => {
          finish({
            status: 'picked',
            fileName,
            bytes: new Uint8Array(buffer),
            mimeType: file.type || undefined,
          });
        })
        .catch(() => {
          finish({
            status: 'unavailable',
            message: `读取文件「${fileName}」失败，请重试或改用粘贴正文导入。`,
          });
        });
    };

    const onCancel = () => {
      finish({ status: 'cancelled' });
    };

    const onWindowFocus = () => {
      if (settled || changeTriggered) return;
      if (focusFallbackTimer !== null) {
        clearTimeout(focusFallbackTimer);
      }
      // 某些浏览器在关闭文件弹窗时先触发 window.focus 再触发 input.change，留出缓冲窗口后兜底 resolve cancelled
      focusFallbackTimer = setTimeout(() => {
        if (settled || changeTriggered) return;
        if (!input.files || input.files.length === 0) {
          finish({ status: 'cancelled' });
        }
      }, 450);
    };

    input.addEventListener('change', onChange);
    input.addEventListener('cancel', onCancel);
    dom.win?.addEventListener('focus', onWindowFocus);

    try {
      dom.doc.body?.appendChild(input);
      input.click();
    } catch {
      finish({
        status: 'unavailable',
        message: '无法拉起浏览器文件选择框，请检查浏览器权限或改为粘贴正文导入。',
      });
    }
  });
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
