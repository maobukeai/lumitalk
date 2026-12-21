import type { VideoItemLike } from './VideoPosterCard';

export type EpisodeLine = VideoItemLike['lines'][number];

export interface EpisodeEntry {
  id: string;
  index: number;
  title: string;
  number: string | null;
  airDate: { year: number; month: number; day: number; extra: string } | null;
}

export interface EpisodeGroup {
  label: string;
  entries: EpisodeEntry[];
}

function parseAirDate(title: string): EpisodeEntry['airDate'] {
  const match = /^第?\s*((?:19|20)\d{2})[-./年](\d{1,2})[-./月](\d{1,2})[日期]?[\s·:：-]*(.*)$/.exec(title)
    ?? /^第?\s*((?:19|20)\d{2})(\d{2})(\d{2})[日期]?[\s·:：-]*(.*)$/.exec(title);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > new Date(year, month, 0).getDate()) {
    return null;
  }
  return { year, month, day, extra: match[4]?.trim() ?? '' };
}

/** Keep each provider index intact, including when the page is showing search results. */
export function indexEpisodes(line: EpisodeLine | null) {
  const entries = (line?.episodes ?? []).map(({ id, title }, index): EpisodeEntry => {
    const number = /^(?:第|EP\.?|E)?\s*0*(\d{1,5})\s*(?:集|话|話|期|回)?$/i.exec(title.trim());
    return { id, index, title, number: number?.[1] ?? null, airDate: parseAirDate(title.trim()) };
  });
  const dated = entries.filter((entry) => entry.airDate).length;
  const byDate = dated > 0 && dated >= entries.length / 2;
  const groups: EpisodeGroup[] = [];
  if (byDate) {
    const years = new Map<string, EpisodeEntry[]>();
    for (const entry of entries) {
      const label = entry.airDate ? entry.airDate.year + ' 年' : '特别篇';
      const year = years.get(label);
      if (year) year.push(entry);
      else years.set(label, [entry]);
    }
    for (const [label, yearEntries] of years) {
      groups.push({ label, entries: yearEntries });
    }
  } else {
    const pageSize = 30;
    for (let i = 0; i < entries.length; i += pageSize) {
      const page = entries.slice(i, i + pageSize);
      groups.push({ label: (i + 1) + '–' + (i + page.length), entries: page });
    }
  }
  return { entries, groups, byDate };
}

export function matchesEpisode(entry: EpisodeEntry, query: string): boolean {
  const number = /^(?:第|ep\.?)?\s*0*(\d+)\s*(?:集|话|話|期|回)?$/.exec(query);
  if (number && entry.number) return entry.number === number[1];
  if (entry.title.toLowerCase().includes(query) || String(entry.index + 1) === query) return true;
  const date = entry.airDate;
  if (!date) return false;
  const chinese = date.year + '年' + date.month + '月' + date.day + '日';
  const compact = String(date.year) + String(date.month).padStart(2, '0') + String(date.day).padStart(2, '0');
  const normalized = query.replace(/[-./年月日]/g, '');
  return chinese.includes(query) || (normalized.length > 0 && compact.includes(normalized));
}

export interface EpisodeRow {
  kind: 'date' | 'number' | 'title';
  entries: EpisodeEntry[];
  month?: number;
}

/** Keep monthly broadcasts together, with untitled specials and long names on their own lines. */
export function layoutEpisodes(entries: EpisodeEntry[], width: number, searching: boolean) {
  const rows: EpisodeRow[] = [];
  const numberColumns = Math.max(3, Math.floor((width + 7) / 57));
  const dateColumns = Math.max(2, Math.floor((width - 33) / 61));
  for (const entry of entries) {
    const date = entry.airDate;
    const shortDate = date && !searching && date.extra.length <= 1;
    const kind = shortDate ? 'date' : entry.number ? 'number' : 'title';
    const limit = kind === 'date' ? dateColumns : numberColumns;
    const last = rows[rows.length - 1];
    if (kind !== 'title' && last?.kind === kind && last.entries.length < limit && last.month === date?.month) {
      last.entries.push(entry);
    } else {
      rows.push({ kind, entries: [entry], month: date?.month });
    }
  }
  return { rows, numberColumns, dateColumns };
}
