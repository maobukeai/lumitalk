import {
  BookSourceCatalogSchema,
  CachedBookSourceCatalogSchema,
  MAX_BOOK_CATALOG_ITEMS,
} from '../../domain/schemas';
import type { BookSourceBookItem } from '../../domain/types';
import { yieldForInput } from '../yieldForInput';

function isLargeCatalog(value: unknown): value is { books: unknown[] } {
  if (!value || typeof value !== 'object' || Array.isArray(value) || !('books' in value)) return false;
  return Array.isArray(value.books) && value.books.length >= 1024 && value.books.length <= MAX_BOOK_CATALOG_ITEMS;
}

// 大目录的元信息、分类、每条书目都沿用原始 schema。校验完所有批次后才返回结果。
async function appendValidatedBooks(
  rows: unknown[], target: BookSourceBookItem[], signal?: AbortSignal,
) {
  let deadline = Date.now() + 7;
  let lastYield = 0;
  for (let start = 0; start < rows.length; start += 256) {
    if (signal?.aborted) throw new Error('已取消拉取书源目录。');
    const batch = BookSourceCatalogSchema.shape.books.safeParse(rows.slice(start, start + 256));
    if (!batch.success) {
      for (const issue of batch.error.issues) {
        if (typeof issue.path[0] === 'number') issue.path[0] += start;
        issue.path.unshift('books');
      }
      return batch;
    }
    target.push(...batch.data);
    if (target.length - lastYield >= 1536 || Date.now() >= deadline) {
      await yieldForInput();
      lastYield = target.length;
      deadline = Date.now() + 7;
    }
  }
  if (signal?.aborted) throw new Error('已取消拉取书源目录。');
}

export async function validateBookCatalog(value: unknown, signal?: AbortSignal) {
  if (!isLargeCatalog(value)) return BookSourceCatalogSchema.safeParse(value);
  const result = BookSourceCatalogSchema.safeParse({ ...value, books: [] });
  if (!result.success) return result;
  const error = await appendValidatedBooks(value.books, result.data.books, signal);
  return error ?? result;
}

export async function validateCachedCatalog(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || !('catalog' in value) ||
      !isLargeCatalog(value.catalog)) return CachedBookSourceCatalogSchema.safeParse(value);
  const result = CachedBookSourceCatalogSchema.safeParse({ ...value, catalog: { ...value.catalog, books: [] } });
  if (!result.success) return result;
  const error = await appendValidatedBooks(value.catalog.books, result.data.catalog.books);
  if (error) {
    for (const issue of error.error.issues) issue.path.unshift('catalog');
  }
  return error ?? result;
}
