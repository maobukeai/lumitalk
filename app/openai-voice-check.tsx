import { useEffect, useRef, useState } from 'react';
import { Redirect, useRouter } from 'expo-router';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import {
  checkOpenAIAndroidConnection,
  OPENAI_CHECK_DURATION_SECONDS,
  startOpenAIAndroidCheck,
  type OpenAIAndroidCheckCall,
  type OpenAIAndroidCheckConfig,
  type OpenAIAndroidCheckRecording,
} from '../src/application/openAIAndroidVoiceCheck';
import { BackIcon } from '../src/components/Icons';
import { PrimaryButton, ScreenShell, SecondaryButton } from '../src/components/ScreenShell';
import { materializeReplay, playClip, removePrivateClip } from '../src/platform/clipPlayer';
import { loadLivePcm } from '../src/platform/livePcm';
import { tryLoadNativeAudio, tryLoadNativeSecureStore } from '../src/platform/nativeModules';
import { openAIAndroidCheckEnabled } from '../src/platform/openAIAndroidCheckEnabled';
import { useAppStore } from '../src/state/useAppStore';

const CONFIG_KEY = 'qingyu.openai-android-voice-check.v1';
const EMPTY_CONFIG = { brokerUrl: '', accessCode: '' };
const EMPTY_RECORDING = { userUri: null, assistantUri: null };
const ROUTES: Record<string, string> = { speaker: '扬声器', receiver: '听筒', system: '系统或外接设备' };

type Phase = 'idle' | 'checking' | 'connecting' | 'active' | 'stopping' | 'replay';
type TranscriptLine = { itemId: string; speaker: 'user' | 'assistant'; text: string; final: boolean };

export default function OpenAIVoiceCheck() {
  return openAIAndroidCheckEnabled ? <AndroidVoiceCheck /> : <Redirect href="/settings" />;
}

function AndroidVoiceCheck() {
  const router = useRouter();
  const existingCall = useAppStore((state) => state.voiceTransport !== null ||
    ['connecting', 'listening', 'speaking'].includes(state.voiceStatus));
  const [config, setConfig] = useState<OpenAIAndroidCheckConfig>(EMPTY_CONFIG);
  const [saved, setSaved] = useState<OpenAIAndroidCheckConfig | null>(null);
  const [phase, setPhase] = useState<Phase>('idle');
  const [message, setMessage] = useState('填写自建服务地址和访问码。');
  const [muted, setMuted] = useState(false);
  const [routing, setRouting] = useState(false);
  const [route, setRoute] = useState('');
  const [interruptions, setInterruptions] = useState(0);
  const [transcript, setTranscript] = useState<TranscriptLine[]>([]);
  const [recording, setRecording] = useState<OpenAIAndroidCheckRecording>(EMPTY_RECORDING);
  const operation = useRef<AbortController | null>(null);
  const call = useRef<OpenAIAndroidCheckCall | null>(null);
  const mutePending = useRef(false);

  useEffect(() => {
    let active = true;
    void tryLoadNativeSecureStore()?.getItemAsync(CONFIG_KEY).then((encoded) => {
      if (!active || !encoded || operation.current) return;
      const value: unknown = JSON.parse(encoded);
      if (value && typeof value === 'object' && 'brokerUrl' in value && 'accessCode' in value &&
          typeof value.brokerUrl === 'string' && typeof value.accessCode === 'string') {
        const credentials = { brokerUrl: value.brokerUrl, accessCode: value.accessCode };
        setSaved(credentials);
        setConfig(credentials);
        setMessage('已载入本机保存的连接配置。');
      }
    }).catch(() => {});
    return () => {
      active = false;
      const pending = operation.current;
      operation.current = null;
      pending?.abort();
      call.current = null;
    };
  }, []);

  function begin(next: Phase) {
    const controller = new AbortController();
    operation.current = controller;
    setPhase(next);
    return controller;
  }

  function current(controller: AbortController) {
    return operation.current === controller && !controller.signal.aborted;
  }

  function end(controller: AbortController) {
    if (operation.current !== controller) return;
    operation.current = null;
    call.current = null;
    setPhase('idle');
  }

  async function verify() {
    if (operation.current) return;
    const clean = { brokerUrl: config.brokerUrl.trim(), accessCode: config.accessCode.trim() };
    const secureStore = tryLoadNativeSecureStore();
    if (!secureStore) {
      setMessage('当前安装包无法使用 Android 安全存储。');
      return;
    }
    const controller = begin('checking');
    setMessage('正在检查自建服务与 OpenAI 会话。');
    try {
      await checkOpenAIAndroidConnection(clean, controller.signal);
      if (!current(controller)) return;
      try {
        await secureStore.setItemAsync(CONFIG_KEY, JSON.stringify(clean));
      } catch {
        if (current(controller)) setMessage('已连通 OpenAI，但安全存储写入失败。');
        return;
      }
      if (!current(controller)) return;
      setConfig(clean);
      setSaved(clean);
      setMessage('OpenAI 会话验证成功，可以开始测试通话。');
    } catch (error) {
      if (current(controller)) setMessage(error instanceof Error ? error.message : '无法连接 OpenAI。');
    } finally {
      end(controller);
    }
  }

  async function start() {
    if (operation.current || existingCall || !saved) return;
    const nativeAudio = loadLivePcm();
    const permissions = tryLoadNativeAudio();
    if (!nativeAudio?.interruptAndGetPlayedFrames || !permissions) {
      setMessage('此设备需要安装包含原生音频模块的 Android 验证包。');
      return;
    }
    const controller = begin('connecting');
    setRecording(EMPTY_RECORDING);
    setTranscript([]);
    setInterruptions(0);
    setRoute('');
    setMuted(false);
    setMessage('正在准备测试通话。');
    try {
      const permission = await permissions.requestRecordingPermissionsAsync();
      if (!current(controller)) return;
      if (!permission.granted) {
        setMessage('请允许麦克风权限后再开始测试。');
        end(controller);
        return;
      }
      const handle = await startOpenAIAndroidCheck({
        ...saved,
        audio: nativeAudio,
        signal: controller.signal,
        onRoute: (next) => { if (current(controller)) setRoute(next); },
        onInterrupt: () => { if (current(controller)) setInterruptions((count) => count + 1); },
        onTranscript: (event) => {
          if (!current(controller)) return;
          setTranscript((lines) => {
            const index = lines.findIndex((line) => line.itemId === event.itemId && line.speaker === event.speaker);
            const previous = lines[index];
            if (!previous) return [...lines.slice(-11), event];
            if (previous.final) return lines;
            const next = lines.slice();
            next[index] = { ...event, text: event.final ? event.text : previous.text + event.text };
            return next;
          });
        },
        onFinish: (result, reason) => {
          if (!current(controller)) return;
          setRecording(result);
          setMessage(reason);
          end(controller);
        },
      });
      if (!current(controller)) {
        await handle.finish();
        return;
      }
      call.current = handle;
      setPhase('active');
      setMessage('请先说一句话，在 AI 回答时开口插话，然后测试静音和输出切换。');
    } catch (error) {
      if (current(controller)) {
        setMessage(error instanceof Error ? error.message : '无法开始测试通话。');
        end(controller);
      }
    }
  }

  async function toggleMute() {
    const handle = call.current;
    if (!handle || mutePending.current) return;
    mutePending.current = true;
    try {
      await handle.setMuted(!muted);
      if (call.current === handle) setMuted(!muted);
    } catch {
      // A failed microphone switch ends the call and reports through onFinish.
    } finally {
      mutePending.current = false;
    }
  }

  async function switchRoute() {
    const handle = call.current;
    if (!handle || routing) return;
    setRouting(true);
    try {
      const switched = await handle.setSpeaker(route !== 'speaker');
      if (!switched && call.current === handle) setMessage('当前输出由 Android 管理。请在系统中切换设备。');
    } catch {
      if (call.current === handle) setMessage('无法切换通话输出。');
    } finally {
      setRouting(false);
    }
  }

  function cancelOrHangUp() {
    if (call.current) {
      setPhase('stopping');
      void call.current.finish();
      return;
    }
    const controller = operation.current;
    if (!controller) return;
    controller.abort();
    end(controller);
    setMessage('已取消。');
  }

  async function replay(uri: string) {
    if (operation.current || existingCall) return;
    const controller = begin('replay');
    let file: string | null = null;
    try {
      file = await materializeReplay(uri);
      if (current(controller)) await playClip(file, 1, controller.signal);
    } catch {
      if (current(controller)) setMessage('无法播放该录音。');
    } finally {
      removePrivateClip(file);
      end(controller);
    }
  }

  async function forget() {
    if (operation.current) return;
    const store = tryLoadNativeSecureStore();
    if (!store) return;
    const controller = begin('checking');
    try {
      await store.deleteItemAsync(CONFIG_KEY);
      if (current(controller)) {
        setSaved(null);
        setConfig(EMPTY_CONFIG);
        setMessage('已清除本机保存的测试配置。');
      }
    } catch {
      if (current(controller)) setMessage('无法清除测试配置。');
    } finally {
      end(controller);
    }
  }

  const ready = saved?.brokerUrl === config.brokerUrl && saved?.accessCode === config.accessCode;
  const idle = phase === 'idle';
  return (
    <ScreenShell maxWidthVariant="reading" safeEdges={['top', 'right', 'bottom', 'left']}>
      <View style={styles.heading}>
        <Pressable accessibilityRole="button" accessibilityLabel="返回" onPress={() => router.back()} style={styles.back}>
          <BackIcon size={20} color="#1c543e" />
        </Pressable>
        <Text style={styles.title}>OpenAI 通话验证</Text>
      </View>
      <View style={styles.card}>
        <Text style={styles.label}>HTTPS 服务地址</Text>
        <TextInput accessibilityLabel="HTTPS 服务地址" style={styles.input} autoCapitalize="none" autoCorrect={false}
          keyboardType="url" placeholder="https://voice.example.com" editable={idle} value={config.brokerUrl}
          onChangeText={(brokerUrl) => setConfig((old) => ({ ...old, brokerUrl }))} />
        <Text style={styles.label}>服务访问码</Text>
        <TextInput accessibilityLabel="服务访问码" style={styles.input} autoCapitalize="none" autoCorrect={false}
          secureTextEntry editable={idle} value={config.accessCode} maxLength={256}
          onChangeText={(accessCode) => setConfig((old) => ({ ...old, accessCode }))} />
        <Text style={styles.note}>访问码来自你的自建服务。OpenAI 项目密钥保存在服务端。</Text>
        <SecondaryButton label="检查并保存" onPress={() => void verify()}
          disabled={!idle || !config.accessCode.trim() || !config.brokerUrl.trim()} />
        {saved && <SecondaryButton label="清除测试配置" disabled={!idle} onPress={() => void forget()} />}
      </View>
      <View style={styles.card}>
        <Text style={styles.sectionTitle}>麦克风与通话输出</Text>
        <Text style={styles.note}>{`每次测试最多 ${OPENAI_CHECK_DURATION_SECONDS} 秒，使用你的 OpenAI 项目额度。录音在本页回听。`}</Text>
        <Text accessibilityLiveRegion="polite" style={styles.status}>{message}</Text>
        {existingCall && <Text style={styles.note}>请先结束晴语正在进行的通话。</Text>}
        {phase === 'active' || phase === 'stopping' ? (
          <>
            <Text style={styles.note}>{`输出 ${ROUTES[route] ?? '检测中'} · 已插话 ${interruptions} 次`}</Text>
            <View style={styles.row}>
              <SecondaryButton label={muted ? '取消静音' : '静音'} fullWidth={false} style={styles.flex}
                disabled={phase === 'stopping'} onPress={() => void toggleMute()} />
              <SecondaryButton label={route === 'speaker' ? '切到听筒' : '切到扬声器'} fullWidth={false} style={styles.flex}
                disabled={phase === 'stopping' || routing || route === 'system'} onPress={() => void switchRoute()} />
            </View>
            <PrimaryButton label="挂断" loading={phase === 'stopping'} onPress={cancelOrHangUp} />
          </>
        ) : !idle ? (
          <SecondaryButton label={phase === 'replay' ? '停止回听' : '取消'} onPress={cancelOrHangUp} />
        ) : (
          <PrimaryButton label="开始测试通话" disabled={!ready || existingCall} onPress={() => void start()} />
        )}
        {recording.userUri && <SecondaryButton label="回听我的声音" disabled={!idle || existingCall}
          onPress={() => void replay(recording.userUri!)} />}
        {recording.assistantUri && <SecondaryButton label="回听 AI 的声音" disabled={!idle || existingCall}
          onPress={() => void replay(recording.assistantUri!)} />}
      </View>
      {transcript.length > 0 && (
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>测试字幕</Text>
          {transcript.map((line) => (
            <Text key={`${line.speaker}:${line.itemId}`} style={styles.note}>
              <Text style={styles.label}>{line.speaker === 'user' ? '我  ' : 'AI  '}</Text>{line.text}
            </Text>
          ))}
        </View>
      )}
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  heading: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 },
  back: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  title: { color: '#20362d', fontSize: 23, fontWeight: '700', flex: 1 },
  card: { borderWidth: 1, borderColor: '#e5e7dd', backgroundColor: '#fffefa', borderRadius: 18,
    padding: 16, gap: 11, marginBottom: 14 },
  sectionTitle: { color: '#20362d', fontSize: 17, fontWeight: '700' },
  label: { color: '#20362d', fontSize: 14, fontWeight: '600' },
  input: { paddingHorizontal: 12, paddingVertical: 10, borderRadius: 10, borderWidth: 1,
    borderColor: '#daddd1', color: '#20362d', backgroundColor: '#fcfbf6', fontSize: 15 },
  note: { color: '#465d51', fontSize: 14, lineHeight: 21 },
  status: { color: '#1c543e', fontSize: 14, lineHeight: 21, fontWeight: '600' },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  flex: { flexGrow: 1 },
});
