import { useEffect, useMemo, useState } from 'react';
import { getVideoSourceAccess, isCuratedChineseAnimationSource } from '../../application/videoSourceAccess';
import { getVideoSourceSections } from '../../application/videoSourceSections';
import type { BookSourceConfig } from '../../domain/types';
import { fetchMacCmsCategories, type MacCmsCategory } from '../../infrastructure/video/macCmsClient';

type Categories = readonly MacCmsCategory[];
type Target = ReturnType<typeof getVideoSourceSections>[number] & { label?: string };

export function useVideoSourceSections(
  enabled: boolean,
  sources: readonly BookSourceConfig[],
  known?: ReadonlyMap<string, Categories>,
) {
  const [extra, setExtra] = useState(new Map<string, Categories | null>());
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!enabled) {
      setLoading(false);
      setExtra((prev) => prev.size ? new Map() : prev);
      return;
    }
    const queue = sources.filter((source) => {
      const access = getVideoSourceAccess(source);
      if (access.protocol !== 'mac_cms' || access.adult || isCuratedChineseAnimationSource(source)) return false;
      const sections = getVideoSourceSections(source, known?.get(source.id) ?? []);
      // A cached first page can contain a partial category list.
      return !sections.some((item) => item.section === 'anime') ||
        !sections.some((item) => item.section === 'variety');
    });
    const controller = new AbortController();
    const { signal } = controller;
    const readNext = async () => {
      while (!signal.aborted) {
        const source = queue.shift();
        if (!source) return;
        const categories = await fetchMacCmsCategories({ catalogUrl: source.catalogUrl, signal });
        if (!signal.aborted) setExtra((prev) => new Map(prev).set(source.catalogUrl, categories));
      }
    };
    setLoading(queue.length > 0);
    // Keep switching available while checking at most two catalogs concurrently.
    void Promise.all([readNext(), readNext()]).then(() => {
      if (!signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [enabled, sources, known]);

  const sections = useMemo(() => {
    const result = new Map<string, Target[]>();
    if (enabled) {
      for (const source of sources) {
        const categories = extra.get(source.catalogUrl) ?? known?.get(source.id) ?? [];
        result.set(source.id, getVideoSourceSections(source, categories).map((entry) => ({
          ...entry,
          label: categories.find((category) => category.id === entry.categoryId)?.label,
        })));
      }
    }
    return result;
  }, [enabled, sources, known, extra]);

  return { sections, loading, partial: [...extra.values()].includes(null) };
}
