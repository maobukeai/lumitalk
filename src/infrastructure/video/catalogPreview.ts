import type { MacCmsCatalogPage } from './macCmsClient';

/** 多个分组同时抵达时只通知一次。最终列表、取消和超时都会撤回尚未发送的预览。 */
export function createCatalogPreview(
  signal: AbortSignal,
  publish: ((page: MacCmsCatalogPage) => void) | undefined,
) {
  let pending: (() => MacCmsCatalogPage) | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let closed = false;
  return {
    schedule(build: () => MacCmsCatalogPage) {
      if (!publish || signal.aborted || closed) return;
      pending = build;
      if (timer !== undefined) return;
      timer = setTimeout(() => {
        timer = undefined;
        if (signal.aborted || closed || !pending) return;
        const page = pending();
        pending = undefined;
        if (page.items.length) publish({ ...page, nextPage: null });
      }, 45);
    },
    close() {
      closed = true;
      if (timer !== undefined) clearTimeout(timer);
      pending = undefined;
    },
  };
}
