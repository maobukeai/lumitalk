import type { VideoPlayerStatus } from 'expo-video';

export interface NativePlaybackStatus {
  status: VideoPlayerStatus;
  seeking: boolean;
}

/** Android 把主动跳转和播到缓冲末尾都报告为 loading，按操作来源区分这两次等待。 */
export function updateNativePlaybackStatus(
  state: NativePlaybackStatus,
  event: VideoPlayerStatus | 'seek' | 'buffered',
): NativePlaybackStatus {
  if (event === 'seek') return state.seeking ? state : { ...state, seeking: true };
  // 缓冲区内的跳转可能不产生状态切换。只在就绪时用进度采样确认，忽略加载中的旧采样。
  if (event === 'buffered') {
    return state.seeking && state.status === 'readyToPlay' ? { ...state, seeking: false } : state;
  }
  const seeking = state.seeking && event === 'loading';
  return state.status === event && state.seeking === seeking ? state : { status: event, seeking };
}
