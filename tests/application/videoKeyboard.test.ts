import { afterEach, describe, expect, it, vi } from 'vitest';
import { isVideoSpace, videoKeyTarget } from '../../src/components/video/videoKeyboard';
import { attachWebControlKeys } from '../../src/platform/webControlKeys';

class FocusedControl {
  constructor(readonly selectors: string[]) {}
  click = vi.fn();
  matches(selector: string) {
    return this.selectors.some(item => selector.includes(item));
  }
  closest(selector: string) {
    return this.matches(selector) ? this : null;
  }
}

function keyDown(key: string, ...selectors: string[]) {
  return {
    key, target: new FocusedControl(selectors), preventDefault: vi.fn(), stopPropagation: vi.fn(),
  } as unknown as KeyboardEvent;
}

afterEach(() => vi.unstubAllGlobals());

describe('网页播放器键盘焦点', () => {
  it('增强开关收到空格时，交给系统已有的开关处理器，仅切换一次', () => {
    const event = keyDown(' ', '[role="switch"]');
    const toggle = event.target as unknown as FocusedControl;
    const handlers = new Map<string, (event: KeyboardEvent) => void>();
    vi.stubGlobal('HTMLElement', FocusedControl);
    vi.stubGlobal('document', {
      activeElement: toggle, addEventListener: handlers.set.bind(handlers), removeEventListener: handlers.delete.bind(handlers),
    });
    const detach = attachWebControlKeys();
    expect(videoKeyTarget(event, true)).toBe('control');
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(event.stopPropagation).not.toHaveBeenCalled();
    handlers.get('keydown')?.(event);
    expect(toggle.click).toHaveBeenCalledOnce();
    expect(event.preventDefault).toHaveBeenCalledOnce();
    detach?.();
    expect(handlers.size).toBe(0);
  });

  it('画质菜单打开时，即使没有控件焦点也不触发播放、换集和调速，仍可按 Esc', () => {
    for (const key of [' ', 'K', 'ArrowDown', 'n', 'm', ']']) {
      expect(videoKeyTarget(keyDown(key), true)).toBe('control');
    }
    expect(videoKeyTarget(keyDown('Escape', '[role="switch"]'), true)).toBe('escape');
    expect(videoKeyTarget(keyDown('Escape', 'input'), true)).toBe('escape');
  });

  it('按空格时播放区和点击后仍然有焦点的播放按钮都保留播放快捷键', () => {
    for (const event of [keyDown(' '), keyDown('Spacebar'), keyDown(' ', '[role="button"]', '[data-video-playback]')]) {
      expect(isVideoSpace(event)).toBe(true);
      expect(videoKeyTarget(event)).toBe('player');
    }
    expect(videoKeyTarget(keyDown('ArrowDown', '[role="button"]'))).toBe('player');
    expect(videoKeyTarget(keyDown('k'))).toBe('player');
  });

  it('让开关、画质按钮、滑块和原生播放器处理自己的按键', () => {
    for (const selector of ['input', 'textarea', 'select', 'video[controls]', 'button', 'a[href]',
      '[role="button"]', '[role="switch"]', '[role="checkbox"]', '[role="radio"]', '[role="tab"]', '[role="slider"]']) {
      expect(videoKeyTarget(keyDown(' ', selector))).toBe('control');
    }
    expect(videoKeyTarget(keyDown('ArrowRight', '[role="slider"]'))).toBe('control');
  });

  it('忽略输入法、修饰键和其他控件已处理的事件', () => {
    for (const flag of ['isComposing', 'defaultPrevented', 'altKey', 'metaKey', 'ctrlKey']) {
      expect(videoKeyTarget(Object.assign(keyDown(' '), { [flag]: true }))).toBe('control');
    }
  });
});
