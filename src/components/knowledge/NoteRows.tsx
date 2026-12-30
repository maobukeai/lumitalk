import React, { useState } from 'react';
import { GhostButton } from '../ScreenShell';

const PAGE_SIZE = 12;

/** 搜索始终基于全部条目，先挂载一页，避免长笔记把书架主线程占满。 */
export function NoteRows<T>({ rows, label, children }: {
  rows: readonly T[];
  label: string;
  children: (row: T, index: number) => React.ReactNode;
}) {
  const [limit, setLimit] = useState(PAGE_SIZE);
  const more = Math.min(PAGE_SIZE, rows.length - limit);
  return (
    <>
      {rows.slice(0, limit).map(children)}
      {more > 0 || limit > PAGE_SIZE ? (
        <GhostButton
          label={more > 0 ? `再显示 ${more} 条${label}（${limit}/${rows.length}）` : '收起' + label}
          onPress={() => setLimit(previous => more > 0 ? previous + PAGE_SIZE : PAGE_SIZE)}
        />
      ) : null}
    </>
  );
}
