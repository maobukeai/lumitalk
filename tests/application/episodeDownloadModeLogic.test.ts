import { describe, expect, it } from 'vitest';
import {
  OFFLINE_LOCATION_HINT,
  areAllVisiblePartsSelected,
  canSelectPartForDownload,
  resolveCurrentPartQuickAction,
  resolvePartDownloadVisual,
  summarizePartDownloads,
  toggleSelectVisibleParts,
} from '../../src/components/downloads/episodeDownloadModeLogic';
import type { DownloadRow, MediaStatus } from '../../src/infrastructure/offline/model';

function makeRow(
  partId: string,
  status: MediaStatus,
  overrides: Partial<DownloadRow> = {}
): DownloadRow {
  return {
    part: {
      kind: 'video',
      sourceId: 'src-1',
      workId: 'work-1',
      lineId: 'line-1',
      partId,
      sourceName: '测试源',
      title: '测试剧集',
      partTitle: `第${partId}集`,
      index: 0,
    },
    status,
    received: 0,
    finished: 0,
    ...overrides,
  };
}

describe('episodeDownloadModeLogic', () => {
  it('allows selecting only missing or errored parts', () => {
    const rows = new Map<string, DownloadRow>([
      ['saved', makeRow('1', 'saved')],
      ['running', makeRow('2', 'running')],
      ['waiting', makeRow('3', 'waiting')],
      ['paused', makeRow('4', 'paused')],
      ['removing', makeRow('5', 'removing')],
      ['error', makeRow('6', 'error', { message: '403' })],
    ]);

    expect(canSelectPartForDownload('missing', rows)).toBe(true);
    expect(canSelectPartForDownload('error', rows)).toBe(true);
    expect(canSelectPartForDownload('saved', rows)).toBe(false);
    expect(canSelectPartForDownload('running', rows)).toBe(false);
    expect(canSelectPartForDownload('waiting', rows)).toBe(false);
    expect(canSelectPartForDownload('paused', rows)).toBe(false);
    expect(canSelectPartForDownload('removing', rows)).toBe(false);
  });

  it('resolves tile visual state across all 7 download statuses', () => {
    expect(resolvePartDownloadVisual(undefined)).toEqual({
      status: 'none',
      progressPct: 0,
      locked: false,
      badgeText: '',
    });

    expect(resolvePartDownloadVisual(makeRow('1', 'saved'))).toEqual({
      status: 'saved',
      progressPct: 100,
      locked: true,
      badgeText: '已下',
    });

    expect(
      resolvePartDownloadVisual(
        makeRow('2', 'running', { received: 50, totalBytes: 100 })
      )
    ).toEqual({
      status: 'running',
      progressPct: 50,
      locked: true,
      badgeText: '50%',
    });

    // Indeterminate running progress falls back to 12% visual bar and "下载中"
    expect(resolvePartDownloadVisual(makeRow('3', 'running'))).toEqual({
      status: 'running',
      progressPct: 12,
      locked: true,
      badgeText: '下载中',
    });

    // Very small running progress clamps to >= 1%
    expect(
      resolvePartDownloadVisual(
        makeRow('4', 'running', { received: 1, totalBytes: 10_000 })
      )
    ).toEqual({
      status: 'running',
      progressPct: 1,
      locked: true,
      badgeText: '1%',
    });

    expect(resolvePartDownloadVisual(makeRow('5', 'waiting'))).toEqual({
      status: 'waiting',
      progressPct: 6,
      locked: true,
      badgeText: '等待',
    });

    expect(
      resolvePartDownloadVisual(
        makeRow('6', 'paused', { finished: 3, total: 10 })
      )
    ).toEqual({
      status: 'paused',
      progressPct: 30,
      locked: true,
      badgeText: '停30%',
    });

    expect(resolvePartDownloadVisual(makeRow('7', 'paused'))).toEqual({
      status: 'paused',
      progressPct: 0,
      locked: true,
      badgeText: '暂停',
    });

    expect(resolvePartDownloadVisual(makeRow('8', 'removing'))).toEqual({
      status: 'removing',
      progressPct: 0,
      locked: true,
      badgeText: '移除',
    });

    expect(resolvePartDownloadVisual(makeRow('9', 'error'))).toEqual({
      status: 'error',
      progressPct: 0,
      locked: false,
      badgeText: '重试',
    });
  });

  it('summarizes counts, total size, and prefers the focused error key', () => {
    const rows = new Map<string, DownloadRow>([
      [
        'k1',
        makeRow('1', 'saved', {
          saved: {
            ...makeRow('1', 'saved').part,
            id: 's1',
            bytes: 2 * 1024 * 1024,
            savedAt: 1,
            format: 'progressive',
            files: [],
          },
        }),
      ],
      ['k2', makeRow('2', 'saved', { received: 1024 * 1024 })],
      ['k3', makeRow('3', 'running', { received: 10, totalBytes: 100 })],
      ['k4', makeRow('4', 'waiting')],
      ['k5', makeRow('5', 'paused')],
      ['k6', makeRow('6', 'error', { message: '首条加密错误' })],
      ['k7', makeRow('7', 'error', { message: '当前集片源失效' })],
    ]);

    const defaultSummary = summarizePartDownloads(
      ['k1', 'k2', 'k3', 'k4', 'k5', 'k6', 'k7', 'k8'],
      rows
    );
    expect(defaultSummary.savedCount).toBe(2);
    expect(defaultSummary.runningCount).toBe(1);
    expect(defaultSummary.waitingCount).toBe(1);
    expect(defaultSummary.pausedCount).toBe(1);
    expect(defaultSummary.errorCount).toBe(2);
    expect(defaultSummary.activeCount).toBe(2);
    expect(defaultSummary.totalBytes).toBe(3 * 1024 * 1024);
    expect(defaultSummary.totalSizeLabel).toBe('3.0 MB');
    expect(defaultSummary.firstErrorKey).toBe('k6');
    expect(defaultSummary.firstErrorMessage).toBe('首条加密错误');

    const preferredSummary = summarizePartDownloads(
      ['k1', 'k6', 'k7'],
      rows,
      'k7'
    );
    expect(preferredSummary.firstErrorKey).toBe('k7');
    expect(preferredSummary.firstErrorMessage).toBe('当前集片源失效');

    const fallbackMsgSummary = summarizePartDownloads(
      ['k9'],
      new Map([['k9', makeRow('9', 'error')]])
    );
    expect(fallbackMsgSummary.firstErrorKey).toBe('k9');
    expect(fallbackMsgSummary.firstErrorMessage).toContain('下载中断');
    expect(OFFLINE_LOCATION_HINT).toContain('离线下载');
  });

  it('toggles segment selection without disturbing selections in other segments', () => {
    const rows = new Map<string, DownloadRow>([
      ['seg1-1', makeRow('1', 'saved')],
      ['seg1-3', makeRow('3', 'error')],
      ['seg1-4', makeRow('4', 'running')],
    ]);
    const seg1 = ['seg1-1', 'seg1-2', 'seg1-3', 'seg1-4'];
    const initial = new Set<string>(['seg2-9']);

    // Select all selectable in seg1 (seg1-2 and seg1-3)
    const first = toggleSelectVisibleParts(seg1, initial, rows);
    expect(first.selectableCount).toBe(2);
    expect(first.allVisibleSelected).toBe(true);
    expect([...first.nextSelected].sort()).toEqual(['seg1-2', 'seg1-3', 'seg2-9']);
    expect(areAllVisiblePartsSelected(seg1, first.nextSelected, rows)).toEqual({
      allSelected: true,
      selectableCount: 2,
    });

    // Toggle again unselects only seg1 while preserving seg2-9
    const second = toggleSelectVisibleParts(seg1, first.nextSelected, rows);
    expect(second.allVisibleSelected).toBe(false);
    expect([...second.nextSelected]).toEqual(['seg2-9']);
    expect(areAllVisiblePartsSelected(seg1, second.nextSelected, rows)).toEqual({
      allSelected: false,
      selectableCount: 2,
    });

    // When every visible item is locked, toggle is a safe no-op
    const lockedOnly = toggleSelectVisibleParts(
      ['seg1-1', 'seg1-4'],
      new Set(['seg2-9']),
      rows
    );
    expect(lockedOnly.selectableCount).toBe(0);
    expect(lockedOnly.allVisibleSelected).toBe(false);
    expect([...lockedOnly.nextSelected]).toEqual(['seg2-9']);
  });

  it('resolves quick current-part action labels for both episodes and chapters', () => {
    expect(resolveCurrentPartQuickAction(undefined, '集')).toEqual({
      label: '下当前集',
      kind: 'enqueue',
      disabled: false,
    });
    expect(resolveCurrentPartQuickAction(undefined, '话')).toEqual({
      label: '下当前话',
      kind: 'enqueue',
      disabled: false,
    });
    expect(resolveCurrentPartQuickAction(makeRow('1', 'saved'), '集')).toEqual({
      label: '当前集已下',
      kind: 'saved',
      disabled: true,
    });
    expect(resolveCurrentPartQuickAction(makeRow('1', 'running'), '话')).toEqual({
      label: '暂停当前话',
      kind: 'pause',
      disabled: false,
    });
    expect(resolveCurrentPartQuickAction(makeRow('1', 'waiting'), '集')).toEqual({
      label: '暂停当前集',
      kind: 'pause',
      disabled: false,
    });
    expect(resolveCurrentPartQuickAction(makeRow('1', 'paused'), '话')).toEqual({
      label: '继续当前话',
      kind: 'resume',
      disabled: false,
    });
    expect(resolveCurrentPartQuickAction(makeRow('1', 'error'), '集')).toEqual({
      label: '重试当前集',
      kind: 'retry',
      disabled: false,
    });
    expect(resolveCurrentPartQuickAction(makeRow('1', 'removing'), '话')).toEqual({
      label: '移除中…',
      kind: 'saved',
      disabled: true,
    });
  });
});
