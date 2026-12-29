import { useCallback, useEffect, useRef, useState } from 'react';
import { isPlaybackPaused } from './videoPlaybackTuning';

interface OverlayState {
  ready: boolean;
  playing: boolean;
  buffering: boolean;
  waitingForData?: boolean;
  dragging: boolean;
  boosting: boolean;
  fullScreen: boolean;
  screenLocked: boolean;
  paneActive: boolean;
  onBoostRateChange?: (rate: number | null) => void;
  onLongPressBoostChange?: (active: boolean) => void;
}

/** 播放栏的显隐由操作决定。倍速、缓冲和拖动结束只能恢复计时。 */
export function useVideoOverlayControls(state: OverlayState) {
  const { ready, playing, dragging, boosting, fullScreen, screenLocked, paneActive } = state;
  const paused = isPlaybackPaused(state);
  const [visible, setVisible] = useState(true);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const current = useRef(state);
  current.current = state;
  const hide = useCallback(() => setVisible(false), []);

  // 手势和键盘共用同一个入口。释放、系统中断和计时器清理都可能传入 null。
  const applyBoostRate = useCallback((rate: number | null) => {
    if (rate !== null) hide();
    const { onBoostRateChange, onLongPressBoostChange } = current.current;
    if (onBoostRateChange) onBoostRateChange(rate);
    else onLongPressBoostChange?.(rate !== null);
  }, [hide]);

  const autoHide = screenLocked || (ready && playing && !dragging && !paneActive && !boosting);
  const restartHideTimer = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = autoHide ? setTimeout(hide, screenLocked ? 1800 : 3200) : null;
  }, [autoHide, screenLocked, hide]);
  const reveal = useCallback(() => {
    setVisible(true);
    restartHideTimer();
  }, [restartHideTimer]);

  useEffect(() => {
    if (visible) restartHideTimer();
    return () => {
      if (timer.current !== null) clearTimeout(timer.current);
      timer.current = null;
    };
  }, [visible, restartHideTimer]);
  const prevPaneActiveRef = useRef(paneActive);
  const prevFullScreenRef = useRef(fullScreen);
  const prevScreenLockedRef = useRef(screenLocked);
  useEffect(() => {
    const enteredPane = !prevPaneActiveRef.current && paneActive;
    const fullScreenChanged = prevFullScreenRef.current !== fullScreen;
    const lockChanged = prevScreenLockedRef.current !== screenLocked;
    prevPaneActiveRef.current = paneActive;
    prevFullScreenRef.current = fullScreen;
    prevScreenLockedRef.current = screenLocked;
    if (enteredPane || fullScreenChanged || lockChanged) {
      setVisible(true);
    }
  }, [fullScreen, paneActive, screenLocked]);
  useEffect(() => {
    if (paused && !screenLocked && !dragging && !boosting) {
      setVisible(true);
    }
  }, [paused, screenLocked, dragging, boosting]);

  return { visible, paused, shouldShowHud: visible && !screenLocked && !boosting, hide, reveal, applyBoostRate };
}
