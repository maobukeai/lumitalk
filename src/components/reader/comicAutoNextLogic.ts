import type { ComicReadingMode } from './comicManifest';

/** 触底后等待自动切章的平滑倒计时时长（ms），既让读者扫完最后一格，又足够干脆 */
export const COMIC_AUTO_NEXT_DELAY_MS = 1100;

/** 切入新章节后的防连跳冷却时长（ms），杜绝惯性滚轮/旧滚动事件瞬间跳过两话 */
export const COMIC_AUTO_NEXT_COOLDOWN_MS = 900;

/** 距离滚动容器底部 <= 该阈值（px）视为已滑动到最底部 */
export const COMIC_AUTO_NEXT_BOTTOM_THRESHOLD_PX = 32;

/** 倒计时期间向上回滑离开底部 > 该阈值（px）即自动取消跳转 */
export const COMIC_AUTO_NEXT_LEAVE_THRESHOLD_PX = 76;

/** 最小可滚动富余高度（px），防止新章节图片未撑开或单屏短图刚打开就误触发 */
export const COMIC_AUTO_NEXT_MIN_SCROLLABLE_PX = 48;

export interface AutoNextArmInput {
  readonly enabled: boolean;
  readonly hasNextChapter: boolean;
  readonly mode: ComicReadingMode;
  readonly blocked: boolean;
  readonly pageCount: number;
  readonly offsetY: number;
  readonly viewportHeight: number;
  readonly contentHeight: number;
  readonly movementY: number;
  readonly elapsedSinceChapterEnterMs: number;
  readonly alreadyTriggeredForChapter: boolean;
  readonly dismissedForChapter: boolean;
}

export interface AutoNextCancelInput {
  readonly enabled: boolean;
  readonly hasNextChapter: boolean;
  readonly mode: ComicReadingMode;
  readonly blocked: boolean;
  readonly offsetY: number;
  readonly viewportHeight: number;
  readonly contentHeight: number;
}

export type AutoScrollEndAction = 'jump_next' | 'load_more_and_wait' | 'pause_at_end';

/** 计算当前距离条漫最底部的剩余可滚像素 */
export function remainingComicScrollPx(
  contentHeight: number,
  viewportHeight: number,
  offsetY: number
): number {
  if (!Number.isFinite(contentHeight) || !Number.isFinite(viewportHeight) || !Number.isFinite(offsetY)) {
    return Number.POSITIVE_INFINITY;
  }
  const maxOffset = Math.max(0, contentHeight - viewportHeight);
  return Math.max(0, maxOffset - Math.max(0, offsetY));
}

/**
 * 判定条漫竖滑是否应触发「即将自动跳转下一话」倒计时。
 * 严防 4 类误触：新章图片尚未撑开高度、切章惯性连跳、用户正在向上回翻、用户本话已点过「留在当前」。
 */
export function shouldArmComicAutoNext(input: AutoNextArmInput): boolean {
  if (!input.enabled || !input.hasNextChapter) return false;
  if (input.mode !== 'webtoon') return false;
  if (input.blocked || input.pageCount <= 0) return false;
  if (input.alreadyTriggeredForChapter || input.dismissedForChapter) return false;
  if (input.elapsedSinceChapterEnterMs < COMIC_AUTO_NEXT_COOLDOWN_MS) return false;
  if (input.viewportHeight <= 0 || input.contentHeight <= input.viewportHeight + COMIC_AUTO_NEXT_MIN_SCROLLABLE_PX) {
    return false;
  }
  if (input.offsetY <= 20) return false;
  // 正在明显向上回滑时不触发
  if (input.movementY < -1) return false;

  const remaining = remainingComicScrollPx(
    input.contentHeight,
    input.viewportHeight,
    input.offsetY
  );
  return remaining <= COMIC_AUTO_NEXT_BOTTOM_THRESHOLD_PX;
}

/**
 * 判定已启动的自动跳转倒计时是否应该立即撤销（如用户向上回滚、打开弹窗或关闭开关）。
 */
export function shouldCancelComicAutoNext(input: AutoNextCancelInput): boolean {
  if (!input.enabled || !input.hasNextChapter || input.mode !== 'webtoon' || input.blocked) {
    return true;
  }
  const remaining = remainingComicScrollPx(
    input.contentHeight,
    input.viewportHeight,
    input.offsetY
  );
  return remaining > COMIC_AUTO_NEXT_LEAVE_THRESHOLD_PX;
}

/**
 * 自动滚动（自动滚）模式抵达本话最底部时的决策：
 * - 开启自动下一话且已有下一话：无缝切下一话继续滚动
 * - 开启自动下一话且后端还有更多目录页：静默拉取更多章节后继续
 * - 已是最新一话或关闭自动下一话：暂停自动滚并轻提示
 */
export function resolveAutoScrollEndAction(input: {
  readonly enabled: boolean;
  readonly hasNextChapter: boolean;
  readonly hasMoreChapters: boolean;
}): AutoScrollEndAction {
  if (!input.enabled) return 'pause_at_end';
  if (input.hasNextChapter) return 'jump_next';
  if (input.hasMoreChapters) return 'load_more_and_wait';
  return 'pause_at_end';
}
