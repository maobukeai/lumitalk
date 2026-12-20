export const MIC_ACCESS_DENIED = '麦克风权限未开启。你可以再试一次，或在系统设置中允许晴语使用麦克风。';
export const MIC_ACCESS_INTERRUPTED = '请回到晴语后再开启麦克风。';

type Foreground = {
  currentState: string | null | undefined;
  addEventListener(event: 'change', callback: (state: string) => void): { remove(): void };
};

/**
 * The Android permission activity can pause the React activity. After a result,
 * wait briefly for resume, never for the next visit to the app.
 */
export function waitForMicForeground(app: Foreground, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) return Promise.resolve(false);
  if (app.currentState === 'active') return Promise.resolve(true);
  return new Promise(resolve => {
    const finish = (ready: boolean) => {
      clearTimeout(timeout);
      listener.remove();
      signal.removeEventListener('abort', cancel);
      resolve(ready && !signal.aborted);
    };
    const cancel = () => finish(false);
    const timeout = setTimeout(cancel, 1200);
    const listener = app.addEventListener('change', state => {
      if (state === 'active') finish(true);
    });
    signal.addEventListener('abort', cancel, { once: true });
    if (signal.aborted || app.currentState === 'active') finish(!signal.aborted);
  });
}

/** No recorder, socket or user content is opened by this permission step. */
export async function requestForegroundMicrophone(
  signal: AbortSignal,
  onDialog?: (open: boolean) => void
): Promise<void> {
  const { AppState } = require('react-native') as typeof import('react-native');
  const audio = require('expo-audio') as typeof import('expo-audio');
  if (AppState.currentState == null && !await waitForMicForeground(AppState, signal)) throw new Error(MIC_ACCESS_INTERRUPTED);
  if (signal.aborted || AppState.currentState !== 'active') throw new Error(MIC_ACCESS_INTERRUPTED);
  let permission = await audio.getRecordingPermissionsAsync();
  if (signal.aborted || AppState.currentState !== 'active') throw new Error(MIC_ACCESS_INTERRUPTED);
  if (!permission.granted && permission.canAskAgain) {
    onDialog?.(true);
    try {
      permission = await audio.requestRecordingPermissionsAsync();
      if (!await waitForMicForeground(AppState, signal)) throw new Error(MIC_ACCESS_INTERRUPTED);
    } finally {
      onDialog?.(false);
    }
  }
  if (signal.aborted || AppState.currentState !== 'active') throw new Error(MIC_ACCESS_INTERRUPTED);
  if (!permission.granted) throw new Error(MIC_ACCESS_DENIED);
}
