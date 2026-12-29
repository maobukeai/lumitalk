import { describe, expect, it } from 'vitest';
import {
  COMIC_AUTO_NEXT_BOTTOM_THRESHOLD_PX,
  COMIC_AUTO_NEXT_COOLDOWN_MS,
  COMIC_AUTO_NEXT_LEAVE_THRESHOLD_PX,
  remainingComicScrollPx,
  resolveAutoScrollEndAction,
  shouldArmComicAutoNext,
  shouldCancelComicAutoNext,
  type AutoNextArmInput,
} from '../../src/components/reader/comicAutoNextLogic';

function validBottomInput(overrides: Partial<AutoNextArmInput> = {}): AutoNextArmInput {
  return {
    enabled: true,
    hasNextChapter: true,
    mode: 'webtoon',
    blocked: false,
    pageCount: 12,
    offsetY: 4200,
    viewportHeight: 800,
    contentHeight: 5000,
    movementY: 18,
    elapsedSinceChapterEnterMs: COMIC_AUTO_NEXT_COOLDOWN_MS + 500,
    alreadyTriggeredForChapter: false,
    dismissedForChapter: false,
    ...overrides,
  };
}

describe('comicAutoNextLogic (条漫滑到底自动跳下一话状态机)', () => {
  it('arms auto-next when scrolling to the bottom of a loaded webtoon chapter', () => {
    expect(shouldArmComicAutoNext(validBottomInput())).toBe(true);
    expect(
      shouldArmComicAutoNext(
        validBottomInput({ offsetY: 5000 - 800 - COMIC_AUTO_NEXT_BOTTOM_THRESHOLD_PX })
      )
    ).toBe(true);
    expect(
      shouldArmComicAutoNext(
        validBottomInput({ offsetY: 5000 - 800 - COMIC_AUTO_NEXT_BOTTOM_THRESHOLD_PX - 4 })
      )
    ).toBe(false);
  });

  it('prevents false triggers during cooldown, upward scroll, unexpanded content, or dismissed chapter', () => {
    expect(shouldArmComicAutoNext(validBottomInput({ enabled: false }))).toBe(false);
    expect(shouldArmComicAutoNext(validBottomInput({ hasNextChapter: false }))).toBe(false);
    expect(shouldArmComicAutoNext(validBottomInput({ mode: 'single' }))).toBe(false);
    expect(shouldArmComicAutoNext(validBottomInput({ blocked: true }))).toBe(false);
    expect(shouldArmComicAutoNext(validBottomInput({ pageCount: 0 }))).toBe(false);
    // Cooldown prevents accidental double-skip from residual scroll momentum
    expect(
      shouldArmComicAutoNext(
        validBottomInput({ elapsedSinceChapterEnterMs: COMIC_AUTO_NEXT_COOLDOWN_MS - 1 })
      )
    ).toBe(false);
    // Unexpanded content height (images not laid out yet) must not fire
    expect(
      shouldArmComicAutoNext(
        validBottomInput({ contentHeight: 820, viewportHeight: 800, offsetY: 20 })
      )
    ).toBe(false);
    // Scrolling upwards away from bottom must not arm
    expect(shouldArmComicAutoNext(validBottomInput({ movementY: -6 }))).toBe(false);
    // Already triggered or explicitly dismissed in this chapter
    expect(shouldArmComicAutoNext(validBottomInput({ alreadyTriggeredForChapter: true }))).toBe(false);
    expect(shouldArmComicAutoNext(validBottomInput({ dismissedForChapter: true }))).toBe(false);
  });

  it('cancels armed countdown when user scrolls back up or opens a sheet', () => {
    expect(
      shouldCancelComicAutoNext({
        enabled: true,
        hasNextChapter: true,
        mode: 'webtoon',
        blocked: false,
        offsetY: 4180,
        viewportHeight: 800,
        contentHeight: 5000,
      })
    ).toBe(false);

    expect(
      shouldCancelComicAutoNext({
        enabled: true,
        hasNextChapter: true,
        mode: 'webtoon',
        blocked: false,
        offsetY: 5000 - 800 - COMIC_AUTO_NEXT_LEAVE_THRESHOLD_PX - 10,
        viewportHeight: 800,
        contentHeight: 5000,
      })
    ).toBe(true);

    expect(
      shouldCancelComicAutoNext({
        enabled: true,
        hasNextChapter: true,
        mode: 'webtoon',
        blocked: true,
        offsetY: 4200,
        viewportHeight: 800,
        contentHeight: 5000,
      })
    ).toBe(true);
  });

  it('decides auto-scroll end behavior across next-chapter, pagination, and latest-chapter states', () => {
    expect(
      resolveAutoScrollEndAction({
        enabled: true,
        hasNextChapter: true,
        hasMoreChapters: false,
      })
    ).toBe('jump_next');

    expect(
      resolveAutoScrollEndAction({
        enabled: true,
        hasNextChapter: false,
        hasMoreChapters: true,
      })
    ).toBe('load_more_and_wait');

    expect(
      resolveAutoScrollEndAction({
        enabled: true,
        hasNextChapter: false,
        hasMoreChapters: false,
      })
    ).toBe('pause_at_end');

    expect(
      resolveAutoScrollEndAction({
        enabled: false,
        hasNextChapter: true,
        hasMoreChapters: true,
      })
    ).toBe('pause_at_end');

    expect(remainingComicScrollPx(NaN, 800, 0)).toBe(Number.POSITIVE_INFINITY);
  });
});
