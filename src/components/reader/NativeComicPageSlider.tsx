import { useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { useGestureInterruption } from '../useGestureInterruption';
import type { FrostedGlassTokens } from './frostedGlass';
import type { useReadingProgress } from './useReadingProgress';

interface Props {
  progress: ReturnType<typeof useReadingProgress>;
  count: number;
  page: number;
  rtl: boolean;
  glass: FrostedGlassTokens;
}

/** 页码从 1 开始。只有完成拖动或辅助功能步进时才通知阅读器定位。 */
export function NativeComicPageSlider({ progress, count, page, rtl, glass }: Props) {
  const width = useRef(0);
  const max = Math.max(1, count);
  const scrubbing = progress.preview !== null;
  const pct = max > 1 ? Math.max(0, Math.min(1, (page - 1) / (max - 1))) * 100 : count ? 100 : 0;
  const cancel = progress.cancel;
  useGestureInterruption(cancel);

  const preview = (x: number) => {
    if (width.current <= 0) return;
    const fraction = Math.min(1, Math.max(0, x / width.current));
    progress.change(1 + Math.round((rtl ? 1 - fraction : fraction) * (max - 1)));
  };
  return (
    <View
      testID="comic-page-slider"
      onLayout={event => { width.current = event.nativeEvent.layout.width; }}
      onStartShouldSetResponder={() => count > 1}
      onResponderTerminationRequest={() => false}
      onResponderGrant={event => {
        progress.begin();
        preview(event.nativeEvent.locationX);
      }}
      onResponderMove={event => {
        if (event.nativeEvent.touches.length === 1) preview(event.nativeEvent.locationX);
        else cancel();
      }}
      onResponderRelease={event => {
        preview(event.nativeEvent.locationX);
        progress.finish();
      }}
      onResponderTerminate={cancel}
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel="页码进度"
      accessibilityState={{ disabled: count <= 1 }}
      accessibilityValue={{ min: 1, now: page, max, text: count ? `${page}/${count}` : '暂无页面' }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={event => {
        const action = event.nativeEvent.actionName;
        if (count <= 1 || (action !== 'increment' && action !== 'decrement')) return;
        progress.begin();
        progress.change(Math.min(count, Math.max(1, page + (action === 'increment' ? 1 : -1))));
        progress.finish();
      }}
      style={styles.hit}
    >
      <View pointerEvents="none" style={[styles.track, { backgroundColor: glass.track }]}>
        <View style={[styles.fill, {
          width: `${pct}%`, alignSelf: rtl ? 'flex-end' : 'flex-start', backgroundColor: glass.accent,
        }]} />
        <View style={[styles.thumb, {
          left: `${rtl ? 100 - pct : pct}%`, borderColor: glass.accent,
          transform: [{ translateX: -9 }, { scale: scrubbing ? 1.12 : 1 }],
        }]} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  hit: { flex: 1, minWidth: 24, minHeight: 40, justifyContent: 'center' },
  track: { height: 6, borderRadius: 999 },
  fill: { height: '100%', borderRadius: 999 },
  thumb: {
    position: 'absolute', top: -6, width: 18, height: 18,
    borderRadius: 9, backgroundColor: '#FFFFFF', borderWidth: 2.5,
  },
});
