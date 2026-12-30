import { useSyncExternalStore } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { browserShellState, prepareBrowserShell, subscribeBrowserShell } from '../../infrastructure/offline/browserShell';
import { useAppTheme } from '../useAppTheme';

export function BrowserShellNotice() {
  const state = useSyncExternalStore(subscribeBrowserShell, browserShellState, browserShellState);
  const { palette } = useAppTheme();
  if (state === 'idle' || state === 'ready') return null;
  const text = state === 'preparing'
    ? '正在准备离线界面，请先保持联网。'
    : state === 'unavailable'
      ? '浏览器未启用离线功能。断网时请保持此页打开。'
      : '离线界面未准备好。请保持此页打开，检查网络与可用空间后重试。';
  return (
    <View testID="offline-shell-notice" style={styles.row}>
      <Text accessibilityLiveRegion="polite" style={[styles.label, { color: palette.ink }]}>{text}</Text>
      {state === 'failed' ? (
        <Pressable testID="offline-shell-retry" accessibilityRole="button" accessibilityLabel="重新准备离线界面"
          onPress={prepareBrowserShell} style={({ pressed }) => [styles.button, pressed && { opacity: 0.6 }]}>
          <Text style={[styles.retry, { color: palette.pine }]}>重试</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { alignSelf: 'stretch', flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: 18, marginBottom: 8 },
  label: { flex: 1, fontSize: 12.5, lineHeight: 18, textAlign: 'center' },
  button: { minWidth: 44, minHeight: 44, justifyContent: 'center', alignItems: 'center' },
  retry: { fontSize: 14, fontWeight: '600' },
});
