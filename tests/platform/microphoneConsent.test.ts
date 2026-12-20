import { afterEach, describe, expect, it, vi } from 'vitest';
import { waitForMicForeground } from '../../src/platform/microphoneConsent';

function appState(initial: string | undefined) {
  let handler: ((value: string) => void) | undefined;
  const remove = vi.fn(() => { handler = undefined; });
  return {
    currentState: initial,
    addEventListener(_event: 'change', next: (value: string) => void) {
      handler = next;
      return { remove };
    },
    change(value: string) { this.currentState = value; handler?.(value); },
    remove,
  };
}

afterEach(() => { vi.useRealTimers(); });

describe('麦克风权限弹窗与前后台切换', () => {
  it('已在前台时立刻返回，不增加监听器', async () => {
    const app = appState('active');
    await expect(waitForMicForeground(app, new AbortController().signal)).resolves.toBe(true);
    expect(app.remove).not.toHaveBeenCalled();
  });

  it('系统弹窗暂时遮盖应用，只有回到前台才能开麦', async () => {
    vi.useFakeTimers();
    const app = appState('background');
    const result = waitForMicForeground(app, new AbortController().signal);
    app.change('inactive');
    expect(app.remove).not.toHaveBeenCalled();
    app.change('active');
    await expect(result).resolves.toBe(true);
    expect(app.remove).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('已取消、页面卸载和迟到的权限结果都不能重开麦克风', async () => {
    vi.useFakeTimers();
    const app = appState(undefined);
    const controller = new AbortController();
    const result = waitForMicForeground(app, controller.signal);
    controller.abort();
    app.change('active');
    await expect(result).resolves.toBe(false);
    await expect(waitForMicForeground(app, controller.signal)).resolves.toBe(false);
    expect(app.remove).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('用户离开应用时放弃本次请求，不等到下一次打开', async () => {
    vi.useFakeTimers();
    const app = appState('background');
    const result = waitForMicForeground(app, new AbortController().signal);
    vi.advanceTimersByTime(1500);
    app.change('active');
    await expect(result).resolves.toBe(false);
    expect(app.remove).toHaveBeenCalledOnce();
  });
});
