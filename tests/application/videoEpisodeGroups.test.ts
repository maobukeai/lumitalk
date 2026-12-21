import { describe, expect, it } from 'vitest';
import { indexEpisodes, layoutEpisodes, matchesEpisode } from '../../src/components/video/videoEpisodeGroups';

function indexTitles(titles: string[]) {
  return indexEpisodes({
    id: 'line', label: '线路',
    episodes: titles.map((title, index) => ({
      id: String(index), title, url: 'https://example.org/' + index + '.mp4', contentType: 'progressive',
    })),
  });
}

describe('video episode navigation', () => {
  it('keeps dated specials and their source positions across grouping, reversal and search', () => {
    const { groups, entries, byDate } = indexTitles([
      '第20240229期', '2024-03-02上', '2024-03-02下', '2025年1月3日', '特别篇', '第20250229期',
    ]);
    expect(byDate).toBe(true);
    expect(groups.map((group) => group.label)).toEqual(['2024 年', '2025 年', '特别篇']);
    expect(groups[2]?.entries.map((item) => item.index)).toEqual([4, 5]);
    const matches = entries.filter((entry) => matchesEpisode(entry, '20240302')).reverse();
    const { rows } = layoutEpisodes(matches, 295, true);
    expect(rows.map((row) => row.entries[0]?.index)).toEqual([2, 1]);
    expect(rows.every((row) => row.kind === 'title')).toBe(true);
  });

  it('selects the intended numbered episode after paging and ignores leading zeroes', () => {
    const titles = Array.from({ length: 145 }, (_, index) => '第' + String(index + 1).padStart(2, '0') + '集');
    const { groups, entries } = indexTitles(titles);
    expect(groups.at(-1)?.label).toBe('121–145');
    expect(groups.at(-1)?.entries.at(-1)?.index).toBe(144);
    expect(entries.filter((entry) => matchesEpisode(entry, '第1集')).map((entry) => entry.index)).toEqual([0]);
    expect(entries.filter((entry) => matchesEpisode(entry, '12')).map((entry) => entry.index)).toEqual([11]);
    expect(layoutEpisodes(entries, 320, false).rows.flatMap((row) => row.entries)).toEqual(entries);
  });
});
