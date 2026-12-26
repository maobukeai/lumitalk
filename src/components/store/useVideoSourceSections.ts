import { useEffect, useMemo, useRef, useState } from 'react';
import { getVideoSourceAccess, isCuratedChineseAnimationSource } from '../../application/videoSourceAccess';
import { getVideoSourceSections } from '../../application/videoSourceSections';
import type { BookSourceConfig } from '../../domain/types';
import { fetchMacCmsCategories, type MacCmsCategory } from '../../infrastructure/video/macCmsClient';
import { shouldLimitVideoPrefetch } from '../video/videoPlaybackTuning';

type Categories = readonly MacCmsCategory[];
type Target = ReturnType<typeof getVideoSourceSections>[number] & { label?: string };

export function useVideoSourceSections(
  enabled: boolean,
  sources: readonly BookSourceConfig[],
  known?: ReadonlyMap<string, Categories>,
  inspectImmediately = false,
) {
  const [extra, setExtra] = useState(new Map<string, Categories | null>());
  const [inspecting, setInspecting] = useState(false);
  const [loading, setLoading] = useState(false);
  const latestKnown = useRef(known);
  latestKnown.current = known;

  // 用户直接选源时无需为每次开关抽屉查询其他站点。点分区时立即查，停留浏览时再后台补全。
  useEffect(() => {
    if (!enabled) {
      setInspecting(false);
      return;
    }
    if (inspectImmediately) {
      setInspecting(true);
      return;
    }
    if (inspecting) return;
    const timer = setTimeout(() => {
      // 省流量和慢速连接只在明确选择分区时补查其他源。
      if (!shouldLimitVideoPrefetch()) setInspecting(true);
    }, 600);
    return () => clearTimeout(timer);
  }, [enabled, inspectImmediately, inspecting]);
  const shouldLoad = enabled && (inspecting || inspectImmediately);

  useEffect(() => {
    if (!shouldLoad) {
      setLoading(false);
      setExtra((prev) => prev.size ? new Map() : prev);
      return;
    }
    const queue = sources.filter((source) => {
      const access = getVideoSourceAccess(source);
      return access.protocol === 'mac_cms' && !access.adult && !isCuratedChineseAnimationSource(source);
    });
    const controller = new AbortController();
    const { signal } = controller;
    let cursor = 0;
    const updates = new Map<string, Categories | null>();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const flush = () => {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      if (signal.aborted || !updates.size) return;
      const batch = [...updates];
      updates.clear();
      setExtra((prev) => new Map([...prev, ...batch]));
    };
    const readNext = async () => {
      while (!signal.aborted && cursor < queue.length) {
        const source = queue[cursor++]!;
        // 当前片单可能在排队时补齐分类。只跳过已齐全的源，不重启其它在途请求。
        const sections = getVideoSourceSections(source, latestKnown.current?.get(source.id) ?? []);
        if (sections.some((item) => item.section === 'anime') &&
          sections.some((item) => item.section === 'variety')) continue;
        const categories = await fetchMacCmsCategories({ catalogUrl: source.catalogUrl, signal }).catch(() => null);
        if (signal.aborted) return;
        updates.set(source.catalogUrl, categories);
        if (timer === undefined) timer = setTimeout(flush, 50);
      }
    };
    setLoading(queue.length > 0);
    // Keep switching available while checking at most two catalogs concurrently.
    void Promise.allSettled([readNext(), readNext()]).then(() => {
      flush();
      if (!signal.aborted) setLoading(false);
    });
    return () => {
      controller.abort();
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [shouldLoad, sources]);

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
