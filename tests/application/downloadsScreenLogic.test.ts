import { describe, expect, it } from 'vitest';
import {
  buildDownloadsScreenModel,
  computeSelectedRemoval,
  downloadListEntries,
  extractWorkMonogram,
  formatTaskStatusLabel,
  formatWorkSubtitle,
  toggleKeysSelection,
} from '../../src/components/downloads/downloadsScreenLogic';
import { partKey, type DownloadRow, type MediaKind, type SavedMedia } from '../../src/infrastructure/offline/model';

function makeSaved(
  workId: string,
  partId: string,
  opts: Partial<SavedMedia> = {}
): SavedMedia {
  const kind: MediaKind = opts.kind ?? 'comic';
  return {
    id: `${workId}-${partId}`,
    kind,
    sourceId: 'src-1',
    sourceName: '测试源',
    workId,
    partId,
    title: opts.title ?? '搜神',
    partTitle: opts.partTitle ?? '第1回 猫妖-上',
    index: opts.index ?? 0,
    bytes: opts.bytes ?? 1024 * 1024,
    savedAt: opts.savedAt ?? 1000,
    format: kind === 'comic' ? 'comic' : 'hls',
    files: [],
    ...opts,
  };
}

function makeRow(saved: SavedMedia): [string, DownloadRow] {
  const key = partKey(saved);
  return [
    key,
    {
      part: saved,
      status: 'saved',
      received: saved.bytes,
      totalBytes: saved.bytes,
      finished: 1,
      total: 1,
      saved,
    },
  ];
}

describe('downloadsScreenLogic', () => {
  it('virtualizes long chapter lists in stable groups without changing ordering, selection or grouping', () => {
    const count = 1003;
    const chapters = Array.from({ length: count }, (_, i) => makeSaved('w1', 'p' + i, { index: i, savedAt: i + 1 }));
    const other = makeSaved('w2', 'p0', { savedAt: 0 });
    const rows = new Map([other, ...chapters.slice().reverse()].map(makeRow));
    const model = buildDownloadsScreenModel(rows, 'all', false);
    const { tasks, works } = model;
    const collapsed = downloadListEntries(tasks, works, new Set());
    expect(collapsed.map(item => item.kind)).toEqual(['work', 'work']);
    const expanded = downloadListEntries(tasks, works, new Set(works.map(work => work.id)));
    expect(expanded[0]?.id).toBe(collapsed[0]?.id);
    expect(expanded.at(-1)?.id).toBe(collapsed[1]?.id);
    expect(new Set(expanded.map(entry => entry.id)).size).toBe(expanded.length);
    const groups = expanded.filter(entry => entry.kind === 'parts');
    expect(groups.every(group => group.items.length <= 8 && group.workIndex === 0)).toBe(true);
    expect(groups.flatMap(group => group.items)).toEqual(chapters);
    expect(groups.at(-1)?.offset).toBe(1000);
    expect(toggleKeysSelection(new Set(), works[0]!.keys).size).toBe(count);
  });

  it('matches separate title, part, author and source terms with normalized case and width', () => {
    const rows = new Map([
      makeRow(makeSaved('w', '1', { title: 'Sky', author: '小晴', partTitle: '第１２话', bytes: 100 })),
      makeRow(makeSaved('w', '2', { title: 'Sky', author: '小晴', partTitle: '第13话', bytes: 200 })),
      makeRow(makeSaved('secret', '1', { title: 'Sky', author: '小晴', partTitle: '第12话', rating: 'adult' })),
    ]);
    const filtered = buildDownloadsScreenModel(rows, 'all', false, '  小晴   ＳＫｙ　测试源  12话  ');
    expect(filtered.counts).toEqual({ all: 1, comic: 1, video: 0 });
    expect(filtered.works[0]?.items.map(item => item.partId)).toEqual(['1']);
    expect(filtered.savedKeys).toHaveLength(1);
    expect(filtered.totalBytes).toBe(100);
    expect(buildDownloadsScreenModel(rows, 'video', false).hasRestricted).toBe(false);
    expect(buildDownloadsScreenModel(rows, 'all', true, '12话').works).toHaveLength(2);
  });

  it('scopes bulk actions to matching tasks in the visible category without including hidden content', () => {
    const rows = new Map<string, DownloadRow>();
    const add = (id: string, status: DownloadRow['status'], opts: Partial<SavedMedia> = {}) => {
      const part = makeSaved(id, '1', { kind: 'video', lineName: '高清', ...opts });
      rows.set(id, { part, status, received: 0, finished: 0 });
    };
    add('a', 'running');
    add('b', 'waiting');
    add('c', 'paused');
    add('d', 'error');
    add('e', 'removing');
    add('f', 'paused', { rating: 'adult' });
    add('g', 'running', { kind: 'comic' });
    add('h', 'error', { lineName: '标清' });
    expect(buildDownloadsScreenModel(rows, 'video', false, '高清').taskKeys).toEqual({
      pause: ['a', 'b'], resume: ['c'], retry: ['d'],
    });
  });

  it('extracts clean monograms by stripping brackets and uppercasing ascii', () => {
    expect(extractWorkMonogram('搜神')).toBe('搜');
    expect(extractWorkMonogram('《山村怪谈》')).toBe('山');
    expect(extractWorkMonogram('【连载】镖人')).toBe('连');
    expect(extractWorkMonogram('  "dune"')).toBe('D');
    expect(extractWorkMonogram('   ')).toBe('阅');
  });

  it('formats concise single-line subtitles for single and multi-part works', () => {
    const c1 = makeSaved('w1', 'p1', { kind: 'comic', partTitle: '第1回 猫妖-上' });
    const c2 = makeSaved('w1', 'p2', { kind: 'comic', partTitle: '第2回 蚕虫-上', index: 1 });
    const v1 = makeSaved('w2', 'v1', { kind: 'video', partTitle: '第01集' });
    const v2 = makeSaved('w2', 'v2', { kind: 'video', partTitle: '第02集', index: 1 });

    expect(formatWorkSubtitle([c1])).toBe('漫画 · 第1回 猫妖-上');
    expect(formatWorkSubtitle([c1, c2])).toBe('漫画 · 2 话');
    expect(formatWorkSubtitle([v1])).toBe('影视 · 第01集');
    expect(formatWorkSubtitle([v1, v2])).toBe('影视 · 2 集');
  });

  it('groups works by workKey, deduplicates counts across tasks and saved parts, and filters restricted items', () => {
    const c1 = makeSaved('w1', 'p1', { kind: 'comic', title: '搜神', bytes: 10 * 1024 * 1024, savedAt: 100, index: 1 });
    const c2 = makeSaved('w1', 'p2', { kind: 'comic', title: '搜神', bytes: 5 * 1024 * 1024, savedAt: 200, index: 0 });
    const v1 = makeSaved('w2', 'v1', { kind: 'video', title: '山村怪谈', bytes: 40 * 1024 * 1024, savedAt: 300 });
    const adult = makeSaved('w3', 'a1', { kind: 'comic', title: '分级作品', rating: 'adult', bytes: 8 * 1024 * 1024, savedAt: 400 });

    const activeTask: DownloadRow = {
      part: { ...c1, partId: 'p3', partTitle: '第3回', index: 2 },
      status: 'running',
      received: 2 * 1024 * 1024,
      totalBytes: 4 * 1024 * 1024,
      finished: 0,
    };

    const rows = new Map<string, DownloadRow>([
      makeRow(c1),
      makeRow(c2),
      makeRow(v1),
      makeRow(adult),
      [partKey(activeTask.part), activeTask],
    ]);

    const hiddenModel = buildDownloadsScreenModel(rows, 'all', false);
    expect(hiddenModel.hasRestricted).toBe(true);
    // Deduplicated by workKey: w1 (comic, saved+running) + w2 (video) = 2 works total
    expect(hiddenModel.counts).toEqual({ all: 2, comic: 1, video: 1 });
    expect(hiddenModel.tasks).toHaveLength(1);
    expect(hiddenModel.works).toHaveLength(2);
    // Sorted by latestSavedAt desc: v1 (300) before w1 (200)
    expect(hiddenModel.works[0]?.first.title).toBe('山村怪谈');
    expect(hiddenModel.works[1]?.first.title).toBe('搜神');
    // Inside w1, sorted by index asc: p2 (index 0) before p1 (index 1)
    expect(hiddenModel.works[1]?.items.map((x) => x.partId)).toEqual(['p2', 'p1']);
    expect(hiddenModel.works[1]?.sizeBytes).toBe(15 * 1024 * 1024);
    expect(hiddenModel.totalBytes).toBe((15 + 40 + 2) * 1024 * 1024);

    // Filter by comic only
    const comicOnly = buildDownloadsScreenModel(rows, 'comic', false);
    expect(comicOnly.works).toHaveLength(1);
    expect(comicOnly.tasks).toHaveLength(1);
    expect(comicOnly.totalBytes).toBe((15 + 2) * 1024 * 1024);

    // Show restricted reveals adult work
    const revealed = buildDownloadsScreenModel(rows, 'all', true);
    expect(revealed.counts).toEqual({ all: 3, comic: 2, video: 1 });
    expect(revealed.works[0]?.first.title).toBe('分级作品');
  });

  it('toggles group selections and calculates total reclaimed bytes accurately', () => {
    const [k1, r1] = makeRow(makeSaved('w1', 'p1', { bytes: 10 * 1024 * 1024 }));
    const [k2, r2] = makeRow(makeSaved('w1', 'p2', { bytes: 5 * 1024 * 1024 }));
    const rows = new Map<string, DownloadRow>([
      [k1, r1],
      [k2, r2],
    ]);

    const s1 = toggleKeysSelection(new Set(), [k1, k2]);
    expect(s1.size).toBe(2);
    expect(computeSelectedRemoval(s1, rows)).toEqual({
      count: 2,
      totalBytes: 15 * 1024 * 1024,
      sizeLabel: '15.0 MB',
    });

    // Toggling one removes it; toggling group again re-selects the whole group
    const s2 = toggleKeysSelection(s1, [k1]);
    expect([...s2]).toEqual([k2]);
    const s3 = toggleKeysSelection(s2, [k1, k2]);
    expect(s3.size).toBe(2);
    const s4 = toggleKeysSelection(s3, [k1, k2]);
    expect(s4.size).toBe(0);
    expect(computeSelectedRemoval(s4, rows)).toEqual({
      count: 0,
      totalBytes: 0,
      sizeLabel: '',
    });
  });

  it('formats slim task progress labels across every status', () => {
    const base = makeSaved('w1', 'p1');
    expect(
      formatTaskStatusLabel({ part: base, status: 'waiting', received: 0, finished: 0 })
    ).toBe('排队中');
    expect(
      formatTaskStatusLabel({ part: base, status: 'paused', received: 0, finished: 0 })
    ).toBe('已暂停');
    expect(
      formatTaskStatusLabel({ part: base, status: 'error', received: 0, finished: 0, message: '403 禁止访问' })
    ).toBe('403 禁止访问');
    expect(
      formatTaskStatusLabel({ part: base, status: 'running', received: 0, finished: 4, total: 20 })
    ).toBe('4/20 页');
    expect(
      formatTaskStatusLabel({
        part: { ...base, kind: 'video' },
        status: 'running',
        received: 50,
        totalBytes: 100,
        finished: 0,
      })
    ).toBe('50%');
  });
});
