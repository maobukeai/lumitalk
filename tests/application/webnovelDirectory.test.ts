import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createAppRuntime,
  resetAppRuntimeForTests,
  setAppRuntimeForTests,
  type AppRuntime,
} from '../../src/bootstrap';
import { KnowledgeItemSchema } from '../../src/domain/schemas';
import type { KnowledgeItem } from '../../src/domain/types';
import {
  buildWebnovelTocEntries,
  type WebnovelDirectory,
} from '../../src/domain/webnovelDirectory';
import { LocalOfflineCoach } from '../../src/infrastructure/ai/offlineCoach';
import {
  LocalBookSourceStore,
  type BookSourceFetchLike,
} from '../../src/infrastructure/bookSource';
import {
  createNodeSqliteDriver,
  SqliteRepository,
} from '../../src/infrastructure/database/sqliteRepository';
import {
  createMemoryKeyValueStorage,
  LocalEndpointConfigStore,
  MemorySecretStore,
  type KeyValueStorage,
} from '../../src/infrastructure/storage/secretStore';
import {
  resetAppStoreForTests,
  setAppPreferencesStorageForTests,
  useAppStore,
} from '../../src/state/useAppStore';

const { downloadBatchMock } = vi.hoisted(() => ({ downloadBatchMock: vi.fn() }));
vi.mock('../../src/infrastructure/bookSource/mainlandNovelSources', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/infrastructure/bookSource/mainlandNovelSources')>();
  return { ...actual, downloadMainlandNovelChapterBatch: downloadBatchMock };
});

import { fetchMainlandNovelFullDirectory } from '../../src/infrastructure/bookSource/mainlandNovelSources';

const FIXED_NOW = '2026-12-23T00:00:00.000Z';
const TODAY = '2026-12-23';

describe('完整目录预取（只翻目录页，不抓正文）', () => {
  it('落吧：跨目录页预取 101 章，只请求书页与 index_2 目录页', async () => {
    const bookUrl = 'https://www.luo8.cc/1/200/';
    const chapterUrl = (id: number) => `${bookUrl}${id}.html`;
    const links = (from: number, to: number) =>
      Array.from({ length: to - from + 1 }, (_, i) => `<li><a href="${chapterUrl(from + i)}">第${from + i}章</a></li>`).join('');
    const page = (from: number, to: number) => `<meta property="og:novel:latest_chapter_url" content="${chapterUrl(101)}">
      <div class="book_list book_list2">
      <h2>章节列表，第${from}章~ ${to}章/共101章</h2><ul>${links(from, to)}</ul></div>`;
    const pages = new Map([
      [bookUrl, `<meta property="og:novel:book_name" content="目录测试"><meta property="og:novel:author" content="测试作者">${page(1, 100)}`],
      [`${bookUrl}index_2.html`, page(101, 101)],
    ]);
    const fetchImpl = vi.fn(async (url: string) => new Response(pages.get(url), { status: pages.has(url) ? 200 : 404 }));

    const directory = await fetchMainlandNovelFullDirectory({
      url: `${bookUrl}?lumitalk_preview=1`,
      fetchImpl,
    });

    expect(directory).toMatchObject({
      sourceUrl: bookUrl,
      sourceLabel: '落吧小说网',
      bookTitle: '目录测试',
      bookAuthor: '测试作者',
      totalChapters: 101,
    });
    expect(directory.chapters).toHaveLength(101);
    expect(directory.chapters[0]).toMatchObject({ index: 1, title: '第1章', url: chapterUrl(1) });
    expect(directory.chapters.at(-1)).toMatchObject({ index: 101, title: '第101章', url: chapterUrl(101) });
    expect(directory.chapters.every((chapter, index) => chapter.index === index + 1)).toBe(true);
    expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual([bookUrl, `${bookUrl}index_2.html`]);
  });

  it('书海阁：先由末页确定总章数，再补齐中间目录页且复用末页结果', async () => {
    const bookUrl = 'https://m.shuhaige.net/456/';
    const lastPageUrl = 'https://m.shuhaige.net/456_3/';
    const page = (from: number, to: number) => `<h1>书海阁目录测试 列表</h1><select>
      <option value="/456_1/">1–50</option><option value="/456_2/">51–100</option><option value="/456_3/">101–150</option>
      </select><ul class="read">${Array.from({ length: to - from + 1 }, (_, i) =>
        `<li><a href="/456/${from + i}.html">第${from + i}章</a></li>`).join('')}</ul>`;
    const pages = new Map([
      [bookUrl, page(1, 50)],
      ['https://m.shuhaige.net/456_2/', page(51, 100)],
      [lastPageUrl, page(101, 102)],
    ]);
    const fetchImpl = vi.fn(async (url: string) => new Response(pages.get(url), { status: pages.has(url) ? 200 : 404 }));

    const directory = await fetchMainlandNovelFullDirectory({ url: bookUrl, fetchImpl });

    expect(directory.totalChapters).toBe(102);
    expect(directory.chapters).toHaveLength(102);
    expect(directory.chapters[0]?.title).toBe('第1章');
    expect(directory.chapters.at(-1)).toMatchObject({ index: 102, title: '第102章', url: `${bookUrl}102.html` });
    expect(fetchImpl.mock.calls.filter(([url]) => url === lastPageUrl)).toHaveLength(1);
    expect(fetchImpl.mock.calls.map(([url]) => url).sort()).toEqual([bookUrl, 'https://m.shuhaige.net/456_2/', lastPageUrl].sort());
  });
});

describe('目录与已载入章节合并', () => {
  it('已载入章节保留小节，未载入章节按目录顺序标记为 pending，目录外章节追加在末尾', () => {
    const loaded = [
      { chapterIndex: 1, chapterTitle: '第1章 开篇' },
      { chapterIndex: 3, chapterTitle: '第3章 转折' },
      { chapterIndex: 99, chapterTitle: '目录外章节' },
    ];
    const directory: WebnovelDirectory = {
      version: 1,
      sourceUrl: 'https://example.com/book/',
      sourceLabel: '测试源',
      bookTitle: '测试书',
      bookAuthor: '作者',
      totalChapters: 4,
      fetchedAt: FIXED_NOW,
      chapters: [
        { index: 1, id: '1', title: '第1章 开篇', url: 'https://example.com/book/1.html' },
        { index: 2, id: '2', title: '第2章 发展', url: 'https://example.com/book/2.html' },
        { index: 3, id: '3', title: '第3章 转折', url: 'https://example.com/book/3.html' },
        { index: 4, id: '4', title: '第4章 收束', url: 'https://example.com/book/4.html' },
      ],
    };
    const entries = buildWebnovelTocEntries(loaded, directory);
    expect(entries.map((entry) => `${entry.kind}:${entry.index}:${entry.title}`)).toEqual([
      'loaded:1:第1章 开篇',
      'pending:2:第2章 发展',
      'loaded:3:第3章 转折',
      'pending:4:第4章 收束',
      'loaded:99:目录外章节',
    ]);
    // 没有完整目录时退化为只列已载入章节
    expect(buildWebnovelTocEntries(loaded, null).every((entry) => entry.kind === 'loaded')).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// 目录驱动的按批懒加载（store 层）
// ---------------------------------------------------------------------------

interface TestEnv {
  runtime: AppRuntime;
  repository: SqliteRepository;
  kvStorage: KeyValueStorage;
  db: DatabaseSync;
}

function setupStoreEnv(options?: { bookSourceFetch?: BookSourceFetchLike; kvStorage?: KeyValueStorage }): TestEnv {
  const db = new DatabaseSync(':memory:');
  const driver = createNodeSqliteDriver(db);
  const repository = new SqliteRepository(driver);
  const kvStorage = options?.kvStorage ?? createMemoryKeyValueStorage();
  const secretStore = new MemorySecretStore();
  const endpointConfigStore = new LocalEndpointConfigStore({ storage: createMemoryKeyValueStorage() });
  const bookSourceStore = new LocalBookSourceStore({ storage: createMemoryKeyValueStorage() });
  const runtime = createAppRuntime({
    requireConnectedAI: false,
    platform: 'web',
    repository,
    secretStore,
    endpointConfigStore,
    bookSourceStore,
    offlineCoach: new LocalOfflineCoach(),
    audioBridge: null,
    bookSourceFetch: options?.bookSourceFetch,
    clock: () => new Date(FIXED_NOW),
  });
  setAppRuntimeForTests(runtime);
  setAppPreferencesStorageForTests(kvStorage);
  resetAppStoreForTests();
  return { runtime, repository, kvStorage, db };
}

afterEach(() => {
  resetAppStoreForTests();
  setAppPreferencesStorageForTests(null);
  resetAppRuntimeForTests();
  vi.clearAllMocks();
});

function createWebnovelCard(bookId: string, chapterIndex: number): KnowledgeItem {
  return KnowledgeItemSchema.parse({
    id: `card-web-${chapterIndex}`,
    title: `第${chapterIndex}章 标题${chapterIndex}`,
    dimension: 'sunshine',
    source: 'user',
    sourceLabel: '落吧小说网',
    summary: `第${chapterIndex}章摘要`,
    coreMechanism: '机制',
    commonPitfall: '误区',
    mantra: '口诀',
    exampleDialogue: '对话',
    userNote: '',
    mastery: 'new',
    nextReviewAt: null,
    reviewCount: 0,
    bookmarked: false,
    createdAt: FIXED_NOW,
    updatedAt: FIXED_NOW,
    rawSourceText: `第${chapterIndex}章正文。`,
    sourceGroupId: bookId,
    sectionTitle: `第${chapterIndex}章 标题${chapterIndex}`,
    sectionIndex: chapterIndex,
    lastReviewedDate: null,
    localOnly: false,
    bookId,
    bookTitle: '目录懒加载测试',
    bookAuthor: '测试作者',
    chapterId: `${bookId}-ch-${chapterIndex}`,
    chapterIndex,
    chapterTitle: `第${chapterIndex}章 标题${chapterIndex}`,
    lifeCase: '',
  });
}

function buildDirectory(totalChapters: number): WebnovelDirectory {
  const sourceUrl = 'https://www.luo8.cc/1/200/';
  return {
    version: 1,
    sourceUrl,
    sourceLabel: '落吧小说网',
    bookTitle: '目录懒加载测试',
    bookAuthor: '测试作者',
    totalChapters,
    fetchedAt: FIXED_NOW,
    chapters: Array.from({ length: totalChapters }, (_, i) => ({
      index: i + 1,
      id: String(i + 1),
      title: `第${i + 1}章 标题${i + 1}`,
      url: `${sourceUrl}${i + 1}.html`,
    })),
  };
}

describe('目录驱动的实时单章按需加载与静默预取', () => {
  it('点哪章只抓哪一章，静默预取下一章命中缓存 0 额外请求，按序加载不跨缺口', async () => {
    const env = setupStoreEnv();
    await useAppStore.getState().bootstrap(TODAY);

    const bookId = 'book-web-directory';
    // 首次导入仅先载入第 1 章
    const initialItems = [createWebnovelCard(bookId, 1)];
    await env.repository.knowledgeRepo.upsertItems(initialItems);
    await useAppStore.getState().reloadKnowledge();

    const directory = buildDirectory(72);
    useAppStore.setState({ webnovelDirectoriesByBookId: { [bookId]: directory } });
    expect(useAppStore.getState().getWebnovelContinuationForBook(bookId)).toMatchObject({
      loadedChapters: 1,
      totalChapters: 72,
      hasMore: true,
    });

    downloadBatchMock.mockImplementation(async (params: { url: string; startChapterIndex?: number; chapterCount?: number }) => {
      const start = params.startChapterIndex ?? 0;
      const count = Math.min(params.chapterCount ?? 1, 72 - start);
      const chapters = Array.from({ length: count }, (_, i) => ({
        chapterIndex: start + i + 1,
        title: `第${start + i + 1}章 标题${start + i + 1}`,
        body: `第${start + i + 1}章正文内容，足够用来切分章节。`,
      }));
      return {
        bookTitle: '目录懒加载测试',
        bookAuthor: '测试作者',
        sourceLabel: '落吧小说网',
        cleanUrl: params.url,
        startChapterIndex: start,
        fetchedChapterCount: chapters.length,
        totalChapters: 72,
        hasMoreChapters: start + chapters.length < 72,
        chapters,
      };
    });

    // 1. 点击目录第 50 章：仅精确加载第 50 章（chapterCount: 1, startChapterIndex: 49），传入 knownDirectory 直抓
    const jumped = await useAppStore.getState().loadMoreWebnovelChapters(bookId, { targetChapterIndex: 50 });
    expect(downloadBatchMock).toHaveBeenLastCalledWith(expect.objectContaining({
      url: 'https://www.luo8.cc/1/200/',
      startChapterIndex: 49,
      chapterCount: 1,
      knownDirectory: directory,
    }));
    expect(jumped).toMatchObject({
      ok: true,
      addedChapters: 1,
      loadedChapters: 2,
      totalChapters: 72,
      hasMoreChapters: true,
    });

    let book = useAppStore.getState().getBookById(bookId)!;
    expect(book.chapters.map((chapter) => chapter.chapterIndex)).toEqual([1, 50]);
    expect(book.chapters.find((chapter) => chapter.chapterIndex === 50)?.chapterTitle).toBe('第50章 标题50');

    // 2. 静默后台预取第 51 章：触发单章拉取但不立刻写入 store（避免阅读器中途重载闪烁）
    downloadBatchMock.mockClear();
    useAppStore.getState().prefetchWebnovelChapter(bookId, 51);
    expect(downloadBatchMock).toHaveBeenCalledTimes(1);
    expect(downloadBatchMock).toHaveBeenLastCalledWith(expect.objectContaining({
      startChapterIndex: 50,
      chapterCount: 1,
      knownDirectory: directory,
    }));
    // 预取期间书架里的章节数保持不变
    expect(useAppStore.getState().getBookById(bookId)!.chapters.map((c) => c.chapterIndex)).toEqual([1, 50]);

    // 3. 读者翻到第 51 章：直接命中内存预取缓存，0 次额外网络请求
    const nextFromCache = await useAppStore.getState().loadMoreWebnovelChapters(bookId, { targetChapterIndex: 51 });
    expect(downloadBatchMock).toHaveBeenCalledTimes(1);
    expect(nextFromCache).toMatchObject({
      ok: true,
      addedChapters: 1,
      loadedChapters: 3,
      totalChapters: 72,
      hasMoreChapters: true,
    });
    expect(useAppStore.getState().getBookById(bookId)!.chapters.map((c) => c.chapterIndex)).toEqual([1, 50, 51]);

    // 4. 在第 51 章点击“加载下一章”（传 afterChapterIndex: 51）：加载紧邻的第 52 章，不倒退回第 2 章
    downloadBatchMock.mockClear();
    const after51 = await useAppStore.getState().loadMoreWebnovelChapters(bookId, { afterChapterIndex: 51 });
    expect(downloadBatchMock).toHaveBeenCalledTimes(1);
    expect(downloadBatchMock).toHaveBeenLastCalledWith(expect.objectContaining({
      startChapterIndex: 51,
      chapterCount: 1,
    }));
    expect(after51).toMatchObject({
      ok: true,
      addedChapters: 1,
      loadedChapters: 4,
      totalChapters: 72,
      hasMoreChapters: true,
    });
    book = useAppStore.getState().getBookById(bookId)!;
    expect(book.chapters.map((chapter) => chapter.chapterIndex)).toEqual([1, 50, 51, 52]);

    // 原目录已载入章节不重复；未载入章节通过目录合并为 pending
    const toc = buildWebnovelTocEntries(book.chapters, directory);
    expect(toc).toHaveLength(72);
    expect(toc[1]).toMatchObject({ kind: 'pending', index: 2 });
    expect(toc[49]).toMatchObject({ kind: 'loaded', index: 50 });
    expect(toc[51]).toMatchObject({ kind: 'loaded', index: 52 });

    // 5. 已载入章节再次请求不重复抓网络
    downloadBatchMock.mockClear();
    const alreadyLoaded = await useAppStore.getState().loadMoreWebnovelChapters(bookId, { targetChapterIndex: 50 });
    expect(alreadyLoaded).toMatchObject({ ok: true, addedChapters: 0 });
    expect(downloadBatchMock).not.toHaveBeenCalled();
  }, 30_000);
});
