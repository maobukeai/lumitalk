import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator, Keyboard, Linking, Platform, Pressable, StyleSheet,
  Text, TextInput, View,
} from 'react-native';
import { AI_PROVIDER_TEMPLATE_MAP } from '../content/coachPresets';
import { DEFAULT_FEATURED_LIVE_VOICE } from '../content/voicePalette';
import { GeminiLiveVoiceProvider } from '../infrastructure/voice/geminiLiveVoiceProvider';
import { useAppStore } from '../state/useAppStore';
import { SheetModal } from './ScreenShell';
import { getAppRuntime } from '../bootstrap';
import { configureGoogle, GoogleSetupError } from '../application/googleSetup';
import { isGoogleVoiceEndpoint } from '../domain/serviceAddress';
import { getAppPalette, resolveTouchHitSlop, type AppSurfacePalette } from '../theme/tokens';
import { ChatIcon, LockIcon, MicIcon } from './Icons';
import { useAppTheme } from './useAppTheme';
import { SwitchControl } from './SwitchIndicator';

const google = AI_PROVIDER_TEMPLATE_MAP['gemini-live']!;
type Props = {
  visible: boolean;
  onClose: () => void;
  onAdvanced: () => void;
  onSaved?: () => void;
  needsText?: boolean;
  night?: boolean;
};

/** A probe has no microphone, book, transcript or personal information. */
export async function checkLiveConnection(key: string, signal: AbortSignal, voiceName?: string, model = google.voiceModel) {
  const provider = new GeminiLiveVoiceProvider({
    apiKey: key, model, providerId: google.id, voiceName,
    awaitSetupComplete: true, connectTimeoutMs: 12_000,
  });
  const handle = await provider.connect({
    signal,
    systemInstruction: '连接检查，请等待输入。',
    tools: [], onAudioOut: () => {}, onTranscript: () => {},
    onToolCall: () => {}, onError: () => {},
  });
  await handle.close();
}

export function GoogleServiceNotice({ night }: { night?: boolean }) {
  const { isDark: globalDark, palette: globalPalette } = useAppTheme();
  const effectiveDark = night ?? globalDark;
  const palette = getAppPalette(effectiveDark ? 'obsidian' : 'dawn', globalPalette.preset);
  const s = useMemo(() => makeStyles(palette), [palette]);
  const [failed, setFailed] = useState(false);
  const url = 'https://ai.google.dev/gemini-api/terms';
  return <View style={s.terms}>
    <Text style={s.description}>Gemini API 限年满 18 岁的开发者用于专业或商业场景。请先确认所在地区和使用资格。</Text>
    <Pressable
      accessibilityRole="link"
      hitSlop={resolveTouchHitSlop(36)}
      style={s.linkBtn}
      onPress={() => {
        setFailed(false);
        void Linking.openURL(url).catch(() => setFailed(true));
      }}
    >
      <Text style={s.link}>查看 Google API 条款 ↗</Text>
    </Pressable>
    {failed && <Text selectable style={s.description}>{url}</Text>}
  </View>;
}

export function GeminiSetupSheet({ visible, onClose, onAdvanced, onSaved, needsText, night }: Props) {
  const { isDark: globalDark, palette: globalPalette } = useAppTheme();
  const effectiveDark = night ?? globalDark;
  const palette = getAppPalette(effectiveDark ? 'obsidian' : 'dawn', globalPalette.preset);
  const s = useMemo(() => makeStyles(palette), [palette]);
  const [key, setKey] = useState('');
  const [withText, setWithText] = useState(false);
  const [error, setError] = useState('');
  const [step, setStep] = useState<'voice' | 'text' | 'saving' | null>(null);
  const request = useRef<AbortController | null>(null);
  const activeText = useAppStore(s => s.activeEndpoint);
  const savedVoice = useAppStore(s => s.voiceEndpoint);
  const voice = useAppStore(
    s =>
      s.voicePreferences.geminiLiveVoiceId?.trim() ||
      s.voicePreferences.geminiVoiceName ||
      DEFAULT_FEATURED_LIVE_VOICE
  );
  const saveAudio = useAppStore(s => s.voicePreferences.saveCallAudio !== false);
  const hasVoiceKey = useAppStore(s => s.hasVoiceApiKey);
  const mayReuse = needsText && hasVoiceKey && isGoogleVoiceEndpoint(savedVoice);
  const busy = step !== null;
  useEffect(() => {
    if (visible) {
      setKey('');
      setStep(null);
      setError('');
      setWithText(needsText || !useAppStore.getState().activeEndpoint);
    }
    return () => {
      request.current?.abort();
      request.current = null;
    };
  }, [visible, needsText]);

  const dismiss = () => {
    if (step === 'saving') return;
    request.current?.abort();
    request.current = null;
    setKey('');
    setError('');
    setStep(null);
    Keyboard.dismiss();
    onClose();
  };

  const connect = async (reuse = false) => {
    if (request.current || busy) return;
    Keyboard.dismiss();
    const attempt = new AbortController();
    request.current = attempt;
    setStep(needsText ? 'text' : 'voice');
    setError('');
    try {
      const state = useAppStore.getState();
      const runtime = getAppRuntime();
      await configureGoogle({
        choice: needsText ? 'text' : withText ? 'both' : 'voice',
        credential: reuse ? { useSavedVoice: true } : { key },
        text: activeText, voice: savedVoice, signal: attempt.signal,
      }, {
        endpointConfigStore: runtime.endpointConfigStore,
        secretStore: runtime.secretStore,
        testText: runtime.services.settings.testEndpointConnection,
        saveVoice: state.saveVoiceEndpoint,
        saveText: state.saveEndpointAndKey,
        checkLive: (value, signal) => checkLiveConnection(value, signal, voice),
        onStep: setStep,
      });
      if (request.current !== attempt) return;
      setKey('');
      onClose();
      onSaved?.();
    } catch (reason) {
      if (attempt.signal.aborted) return;
      const description = reason instanceof Error ? reason.message : '';
      setError(reason instanceof GoogleSetupError ? reason.message :
        needsText ? '文字服务连接失败，请检查网络和密钥。' :
        /鉴权|密钥/.test(description) ? 'Google 未通过验证，请检查密钥和 Live API 的使用权限。' :
        /配额|频率|额度|限流/.test(description) ? '当前额度不足或请求频繁，请检查 Google 配额后重试。' :
        /超时/.test(description) ? '连接超时。请确认网络能访问 Google 服务后再试。' :
        '暂时无法连上 Gemini Live，请检查网络和服务可用地区。');
    } finally {
      if (request.current === attempt) {
        request.current = null;
        setStep(null);
      }
    }
  };

  const isLocalhostWeb =
    Platform.OS === 'web' &&
    typeof window !== 'undefined' &&
    /^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/i.test(
      window.location?.origin ?? ''
    );
  const keyStorageHint =
    Platform.OS !== 'web'
      ? '密钥保存在本机安全存储中。'
      : isLocalhostWeb
        ? '本机预览会自动保留密钥，刷新无需重填。'
        : '网页密钥仅保存在当前标签页会话中，关闭标签页自动清除。';

  if (!visible) return null;
  return (
    <SheetModal nightMode={effectiveDark} title={needsText ? '连接文字 AI' : '连接语音 AI'} visible={visible} onClose={dismiss} maxHeightRatio={0.94}>
      <View style={s.body}>
        <View style={s.card}>
          <View style={s.badge}>{needsText ? <ChatIcon color="#fff" size={21} /> : <MicIcon color="#fff" size={21} />}</View>
          <View style={s.copy}>
            <Text style={s.heading}>{needsText ? 'Gemini 文字' : 'Gemini Live'}</Text>
            <Text style={s.description}>{needsText
              ? '验证后可用文字问答和通话复盘。不会更改语音连接。'
              : '直接开口，随时插话。通话音频和你允许使用的书摘会发给 Google。'}</Text>
          </View>
        </View>
        <GoogleServiceNotice night={effectiveDark} />
        {mayReuse && !key && <Pressable disabled={busy} onPress={() => void connect(true)}
          accessibilityRole="button" style={s.reuse}>
          <Text style={s.link}>用本机 Google 语音密钥验证并保存</Text>
        </Pressable>}
        <View>
          <View style={s.row}>
            <Text style={s.label}>Google API 密钥</Text>
            <Pressable accessibilityRole="link" disabled={busy} hitSlop={resolveTouchHitSlop(36)} style={s.linkBtn}
              onPress={() => void Linking.openURL('https://aistudio.google.com/apikey')
                .catch(() => setError('请在浏览器打开 Google AI Studio 获取密钥。'))}>
              <Text style={s.link}>获取密钥 ↗</Text>
            </Pressable>
          </View>
          <TextInput
            style={[s.input, !!error && s.invalid]}
            value={key} onChangeText={t => { setKey(t); setError(''); }}
            autoComplete="off" autoCapitalize="none" autoCorrect={false}
            textContentType="none" importantForAutofill="noExcludeDescendants"
            secureTextEntry editable={!busy} maxLength={256}
            accessibilityLabel="Google API 密钥" placeholder="粘贴你的 API Key"
            placeholderTextColor={palette.subtle} returnKeyType="done" onSubmitEditing={() => void connect()}
          />
          {error ? <Text style={s.error} accessibilityRole="alert">{error}</Text> : null}
        </View>
        {!needsText && <View style={s.row}>
          <View style={s.copy}>
            <Text style={s.label}>同时用于文字问答和复盘</Text>
            <Text style={s.description}>{withText && activeText
              ? '这会替换原来的文字服务和密钥。' : '可以单独在设置里更换文字服务。'}</Text>
          </View>
          <SwitchControl value={withText} disabled={busy} onValueChange={setWithText}
            trackColor={{ false: effectiveDark ? 'rgba(255, 255, 255, 0.16)' : '#D8DFD8', true: palette.primarySolid }}
            accessibilityLabel="同时用于文字问答和复盘" />
        </View>}
        {needsText && !!activeText && <Text style={s.description}>这会替换原来的文字服务和密钥。</Text>}
        {!needsText && savedVoice && !isGoogleVoiceEndpoint(savedVoice) &&
          <Text style={s.description}>保存后将切换到 Google，替换当前的语音连接。</Text>}
        <View style={s.note}>
          <LockIcon size={15} color={palette.muted} />
          <Text style={[s.description, s.copy]}>
            {keyStorageHint}
            {needsText || withText ? '文字验证仅发送固定测试句。' : ''}验证不开麦，可能产生费用。
            {!needsText && (saveAudio ? '原声保存在本机，可在「声音与朗读」中关闭。' : '通话只保留文字。')}
          </Text>
        </View>
        <Pressable disabled={busy} onPress={() => void connect()}
          accessibilityRole="button" accessibilityLabel="验证并保存"
          style={({ pressed }) => [s.cta, (busy || pressed) && { opacity: 0.78 }]}>
          {busy ? <ActivityIndicator color="#FFF" size="small" /> : null}
          <Text style={s.ctaLabel}>{step === 'voice' ? '正在验证语音…' : step === 'text' ? '正在验证文字…' : step === 'saving' ? '正在保存…' : '验证并保存'}</Text>
        </Pressable>
        <Pressable disabled={busy} onPress={() => { dismiss(); onAdvanced(); }}
          accessibilityRole="button" style={s.secondary}>
          <Text style={s.link}>高级设置</Text>
        </Pressable>
      </View>
    </SheetModal>
  );
}

const makeStyles = (p: AppSurfacePalette) => {
  const night = p.isDark;
  return StyleSheet.create({
    body: { gap: 16, paddingBottom: 4 },
    terms: { gap: 4, alignItems: 'flex-start' },
    card: {
      padding: 16,
      borderRadius: 20,
      borderWidth: 1,
      borderColor: p.pineBorder,
      backgroundColor: p.pineSoft,
      flexDirection: 'row',
      gap: 12,
      alignItems: 'center',
      ...(Platform.OS === 'web'
        ? ({
            boxShadow: night
              ? '0 10px 24px rgba(0, 0, 0, 0.30), inset 0 1px 0 rgba(255, 255, 255, 0.14)'
              : '0 4px 14px rgba(25, 74, 59, 0.05), inset 0 1px 0 rgba(255, 255, 255, 0.86)',
          } as object)
        : null),
    },
    copy: { flex: 1, minWidth: 0, gap: 4 },
    badge: {
      borderRadius: 22,
      width: 44,
      height: 44,
      backgroundColor: p.primarySolid,
      borderWidth: night ? 1 : 0,
      borderColor: p.pineBorder,
      alignItems: 'center',
      justifyContent: 'center',
    },
    row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12 },
    heading: { fontSize: 17, fontWeight: '700', color: night ? p.pine : p.ink },
    label: { fontSize: 15, lineHeight: 22, color: p.ink, fontWeight: '600' },
    description: { fontSize: 13, lineHeight: 20, color: p.muted },
    note: { flexDirection: 'row', gap: 8, alignItems: 'flex-start' },
    linkBtn: { minHeight: 36, justifyContent: 'center' },
    link: { color: p.pine, fontWeight: '700', fontSize: 14, lineHeight: 22 },
    input: {
      fontSize: 16,
      marginTop: 8,
      height: 52,
      borderRadius: 16,
      borderWidth: 1,
      paddingHorizontal: 16,
      borderColor: p.hairlineStrong,
      color: p.ink,
      backgroundColor: night ? 'rgba(14, 18, 26, 0.86)' : p.surface,
      ...(Platform.OS === 'web' ? ({ outlineStyle: 'none' } as object) : null),
    },
    invalid: { borderColor: night ? '#FF9A85' : '#C65235' },
    error: { color: night ? '#FF9A85' : '#AE3725', fontSize: 14, lineHeight: 20, marginTop: 8 },
    cta: {
      minHeight: 52,
      alignItems: 'center',
      justifyContent: 'center',
      flexDirection: 'row',
      gap: 8,
      backgroundColor: p.primarySolid,
      borderWidth: night ? 1 : 0,
      borderColor: p.pineBorder,
      borderRadius: 26,
    },
    ctaLabel: { fontSize: 16, color: '#FFFFFF', fontWeight: '700' },
    reuse: {
      minHeight: 46,
      paddingVertical: 12,
      paddingHorizontal: 14,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: 18,
      borderWidth: 1,
      borderColor: p.pineBorder,
      backgroundColor: p.pineSoft,
    },
    secondary: { alignItems: 'center', justifyContent: 'center', minHeight: 44, marginTop: -4 },
  });
};

