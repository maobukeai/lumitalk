/**
 * 跨平台文档选择器共享类型与扩展名校验常量。
 * 独立于 `.ts` / `.web.ts` 之外，避免 Metro Web 解析 `./filePicker` 发生自引用循环。
 */

export interface PickedLocalDocumentFile {
  fileName: string;
  bytes: Uint8Array;
  mimeType?: string;
}

export type PickDocumentResult =
  | {
      status: 'picked';
      fileName: string;
      bytes: Uint8Array;
      mimeType?: string;
    }
  | { status: 'cancelled' }
  | { status: 'unsupported_format'; fileName: string; message: string }
  | { status: 'unavailable'; message: string };

export const ACCEPTED_DOCUMENT_EXTENSIONS = [
  '.txt',
  '.md',
  '.markdown',
  '.docx',
  '.pdf',
  '.epub',
  '.cbz',
] as const;

export const ACCEPTED_DOCUMENT_MIME_TYPES = [
  'text/plain',
  'text/markdown',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/pdf',
  'application/epub+zip',
  'application/vnd.comicbook+zip',
  'application/x-cbz',
] as const;

/** 校验文件名是否属于受支持的文档格式（.txt / .md / .markdown / .docx / .pdf / .epub / .cbz） */
export function isSupportedDocumentFileName(fileName: string): boolean {
  const lower = fileName.trim().toLowerCase();
  if (!lower) return false;
  return ACCEPTED_DOCUMENT_EXTENSIONS.some((ext) => lower.endsWith(ext));
}
