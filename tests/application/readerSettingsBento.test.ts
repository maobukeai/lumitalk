import { describe, expect, it } from 'vitest';
import { supportsComicDataSaverQuality } from '../../src/domain/comicSourceMetadata';
import {
  COMIC_BENTO_MODES,
  COMIC_BENTO_WIDTH_PRESETS,
  resolveBentoModeKey,
  resolveBentoModePatch,
  resolveSchematicWidthPct,
  resolveWebtoonWidthIndex,
  resolveWebtoonWidthKey,
} from '../../src/components/reader/readerSettingsBentoLogic';

describe('readerSettingsBentoLogic (Scheme A control-center Bento sheet)', () => {
  it('maps reading mode + direction bijectively to 4 Bento mode keys', () => {
    expect(resolveBentoModeKey('webtoon', 'rtl')).toBe('webtoon');
    expect(resolveBentoModeKey('single', 'rtl')).toBe('rtl');
    expect(resolveBentoModeKey('single', 'ltr')).toBe('ltr');
    expect(resolveBentoModeKey('spread', 'rtl')).toBe('spread');

    expect(resolveBentoModePatch('webtoon')).toEqual({ mode: 'webtoon' });
    expect(resolveBentoModePatch('rtl')).toEqual({ mode: 'single', direction: 'rtl' });
    expect(resolveBentoModePatch('ltr')).toEqual({ mode: 'single', direction: 'ltr' });
    expect(resolveBentoModePatch('spread')).toEqual({ mode: 'spread' });
    expect(COMIC_BENTO_MODES).toHaveLength(4);
  });

  it('maps webtoonMaxWidth values cleanly to compact / comfort / full presets and schematic widths', () => {
    expect(resolveWebtoonWidthKey(720)).toBe('compact');
    expect(resolveWebtoonWidthIndex(720)).toBe(0);
    expect(resolveSchematicWidthPct(720)).toBe(54);

    expect(resolveWebtoonWidthKey(860)).toBe('comfort');
    expect(resolveWebtoonWidthIndex(860)).toBe(1);
    expect(resolveSchematicWidthPct(860)).toBe(74);

    expect(resolveWebtoonWidthKey(0)).toBe('full');
    expect(resolveWebtoonWidthIndex(0)).toBe(2);
    expect(resolveSchematicWidthPct(0)).toBe(94);

    expect(COMIC_BENTO_WIDTH_PRESETS.map((p) => p.value)).toEqual([720, 860, 0]);
  });

  it('enables data-saver quality toggle only for protocols with real dual-tier image URLs', () => {
    expect(supportsComicDataSaverQuality('mangadex_v5')).toBe(true);
    expect(supportsComicDataSaverQuality('peppercarrot_json')).toBe(true);
    expect(supportsComicDataSaverQuality('zaimanhua_api')).toBe(false);
    expect(supportsComicDataSaverQuality('bzmanga_html')).toBe(false);
    expect(supportsComicDataSaverQuality('kanman_api')).toBe(false);
    expect(supportsComicDataSaverQuality('comic_rss')).toBe(false);
    expect(supportsComicDataSaverQuality(undefined)).toBe(false);
    expect(supportsComicDataSaverQuality(null)).toBe(false);
  });
});
