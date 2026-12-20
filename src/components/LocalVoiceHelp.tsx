import { useEffect, useRef, useState } from 'react';
import { AppState, Linking, Platform, Pressable, StyleSheet, Text, View } from 'react-native';

export function LocalVoiceHelp({ onRetry, onVisit, night = false }: { night?: boolean; onRetry(): void; onVisit?(away: boolean): void }) {
  const s = night ? nightStyles : dayStyles;
  const [failed, setFailed] = useState(false);
  const waiting = useRef(false);
  const retry = useRef(onRetry);
  const visiting = useRef(onVisit);
  retry.current = onRetry;
  visiting.current = onVisit;
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const subscription = AppState.addEventListener('change', next => {
      if (!waiting.current || next !== 'active') return;
      waiting.current = false;
      visiting.current?.(false);
      retry.current();
    });
    return () => {
      subscription.remove();
      if (waiting.current) visiting.current?.(false);
      waiting.current = false;
    };
  }, []);
  const install = async () => {
    if (waiting.current) return;
    setFailed(false);
    waiting.current = true;
    visiting.current?.(true);
    // Only open the system UI. No passage, library name or credential goes into the intent.
    try {
      await Linking.sendIntent('android.speech.tts.engine.INSTALL_TTS_DATA');
    } catch {
      try { await Linking.sendIntent('com.android.settings.TTS_SETTINGS'); }
      catch {
        waiting.current = false;
        visiting.current?.(false);
        setFailed(true);
      }
    }
  };
  const instruction = Platform.OS === 'web'
    ? '请在系统里安装普通话语音包，并确认浏览器能使用离线音色。'
    : '请在系统语音设置里下载高品质普通话语音包。只会使用可确认离线的中文音色。';
  return (
    <View style={s.panel}>
      <Text accessibilityLiveRegion="polite" style={s.title}>还没有可用的离线中文音色</Text>
      <Text style={s.detail}>{instruction}</Text>
      {failed && <Text accessibilityLiveRegion="polite" style={s.detail}>无法直接打开，请在系统设置中搜索「文字转语音」。</Text>}
      <View style={s.row}>
        {Platform.OS === 'android' && <Pressable accessibilityRole="button" style={s.action} onPress={() => void install()}>
          <Text style={s.green}>系统语音包</Text>
        </Pressable>}
        <Pressable accessibilityRole="button" style={s.action} onPress={onRetry}>
          <Text style={s.green}>重新检测</Text>
        </Pressable>
      </View>
    </View>
  );
}

const makeStyles = (night: boolean) => StyleSheet.create({
  panel: { backgroundColor: night ? '#302E27' : '#F7F2E8', padding: 14, borderRadius: 18, gap: 6 },
  title: { fontSize: 15, lineHeight: 22, color: night ? '#F6EADB' : '#443423', fontWeight: '700' },
  detail: { fontSize: 13, lineHeight: 20, color: night ? '#DDCCB7' : '#6A5844' },
  row: { flexDirection: 'row', gap: 8, marginTop: 6 },
  action: { minHeight: 44, flex: 1, backgroundColor: night ? '#28453A' : '#FFFFFF', borderRadius: 22, justifyContent: 'center', alignItems: 'center' },
  green: { fontSize: 14, fontWeight: '700', color: night ? '#A0E7CA' : '#10614C' },
});

const dayStyles = makeStyles(false);
const nightStyles = makeStyles(true);
