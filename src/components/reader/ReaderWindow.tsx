import React, { useLayoutEffect, useRef, useState } from 'react';
import { rowWindow } from './tocRows';

type WindowProps<T> = {
  rows: readonly T[];
  rowHeight: number;
  label: string;
  focusIndex: number;
  locate: number;
  open: boolean;
  query: string;
  keyOf: (row: T) => string;
  render: (row: T) => React.ReactNode;
};

/** 保持原生滚动条的完整长度，滚动时只更新列表，不触发阅读器重新排版。 */
export function ReaderWindow<T>({
  rows, rowHeight, label, focusIndex, locate, open, query, keyOf, render,
}: WindowProps<T>) {
  const root = useRef<HTMLDivElement>(null);
  const count = rows.length;
  const [slice, setSlice] = useState(() => rowWindow(count, query ? 0 : focusIndex - 6, 14));
  const pendingFocus = useRef<number | null>(null);
  const currentFocus = useRef(focusIndex);
  currentFocus.current = focusIndex;
  // 筛选框在列表上方。清空文字后仍在编辑时保留顶部，收起才回到正文所在项。
  const atStart = Boolean(query) || focusIndex < 0;

  useLayoutEffect(() => {
    const list = root.current;
    const panel = list?.closest<HTMLElement>('.lt-wr-scroll');
    if (!panel || !list || !open) return;
    const top = currentFocus.current;
    if (atStart) panel.scrollTop = 0;
    else {
      const offset = list.getBoundingClientRect().top - panel.getBoundingClientRect().top;
      panel.scrollTop += offset + (top + 0.5) * rowHeight - panel.clientHeight / 2;
    }
  }, [open, query, locate, rowHeight, atStart]);

  useLayoutEffect(() => {
    const list = root.current;
    const panel = list?.closest<HTMLElement>('.lt-wr-scroll');
    if (!panel || !list || !open) return;
    let frame = 0;
    let previousHeight = 0;
    let previousOffset = 0;
    const update = () => {
      frame = 0;
      const height = panel.clientHeight;
      const offsetFromTop = () => panel.getBoundingClientRect().top - list.getBoundingClientRect().top;
      let offset = offsetFromTop();
      if (height > 0 && height < previousHeight) {
        // 旋转后只跟随原来可见的选中行（键盘焦点优先），不会把已翻到别处的读者拉回去。
        const focused = list.querySelector<HTMLElement>('[data-reader-index]:focus-within');
        const index = focused ? Number(focused.dataset.readerIndex) : atStart ? -1 : currentFocus.current;
        const top = index * rowHeight;
        // 行尾留白可能在视口外。End 键还可能在滚动回调之前刚将按钮移至底边。
        const center = top + rowHeight / 2;
        const before = focused ? offset : previousOffset;
        if (index >= 0 && index < count && center >= before &&
            center <= before + previousHeight && top + rowHeight > offset + height) {
          panel.scrollTop += top + (rowHeight - height) / 2 - offset;
          offset = offsetFromTop();
        }
      }
      previousHeight = height;
      previousOffset = offset;
      const next = rowWindow(count, offset / rowHeight, height / rowHeight + 1);
      setSlice(prev => prev.start === next.start && prev.end === next.end ? prev : next);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule);
    resize?.observe(panel);
    panel.addEventListener('scroll', schedule, { passive: true });
    return () => {
      panel.removeEventListener('scroll', schedule);
      resize?.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [open, count, rowHeight, locate, query, atStart]);

  useLayoutEffect(() => {
    const index = pendingFocus.current;
    if (index === null) return;
    const button = root.current?.querySelector<HTMLButtonElement>('[data-reader-index="' + index + '"] button');
    if (!button) return;
    pendingFocus.current = null;
    button.focus({ preventScroll: true });
    button.scrollIntoView({ block: 'nearest' });
  }, [slice]);

  const navigate = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    const row = (event.target as HTMLElement).closest<HTMLElement>('[data-reader-index]');
    if (!row) return;
    const index = Number(row.dataset.readerIndex);
    const step = event.key === 'ArrowDown' ? index + 1 : event.key === 'ArrowUp' ? index - 1
      : event.key === 'Home' ? 0 : event.key === 'End' ? count - 1 : null;
    if (step === null || !count) return;
    event.preventDefault();
    event.stopPropagation();
    const target = Math.min(count - 1, Math.max(0, step));
    pendingFocus.current = target;
    setSlice(rowWindow(count, target - 5, 16));
  };

  return (
    <div ref={root} role="list" aria-label={label} onKeyDown={navigate}
      style={{ position: 'relative', height: rowHeight * count, flexShrink: 0, overflowAnchor: 'none' }}>
      {rows.slice(slice.start, slice.end).map((item, i) => (
        <div key={keyOf(item)} role="listitem" aria-posinset={slice.start + i + 1} aria-setsize={count}
          data-reader-index={slice.start + i} style={{
            position: 'absolute', left: 0, right: 0, height: rowHeight, top: (slice.start + i) * rowHeight,
          }}>
          {render(item)}
        </div>
      ))}
    </div>
  );
}
