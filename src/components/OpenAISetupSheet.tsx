import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Keyboard,
  Linking,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { AI_PROVIDER_TEMPLATE_MAP } from '../content/coachPresets';
import { getAppRuntime } from '../bootstrap';
import {
  isOpenAIRealtimeDirectEndpoint,
  openAIRealtimeDirectApiKeyIssue,
} from '../domain/serviceAddress';
import {
  OPENAI_OFFICIAL_BASE_URL,
  OPENAI_REALTIME_MODEL,
  OPENAI_REALTIME_PROVIDER_ID,
  OPENAI_REALTIME_TRANSPORT,
  resolveOpenAIRealtimeVoiceId,
} from '../domain/types';
import { checkOpenAIRealtimeConnection } from '../infrastructure/voice/openaiRealtimeTransport';
import { useAppStore } from '../state/useAppStore';
import { getAppPalette, resolveTouchHitSlop, type AppSurfacePalette } from '../theme/tokens';
import { LockIcon, MicIcon } from './Icons';
import { SheetModal } from './ScreenShell';
import { useAppTheme } from './useAppTheme';
import { SwitchControl } from './SwitchIndicator';

const openAITextTemplate = AI_PROVIDER_TEMPLATE_MAP.openai!;

type Props = {
  visible: boolean;
  onClose: () => void;
  onAdvanced: () => void;
  onSaved?: () => void;
  night?: boolean;
};

export function OpenAIServiceNotice({ night }: { night?: boolean }) {
  const { isDark: globalDark, palette: globalPalette } = useAppTheme();
  const effectiveDark = night ?? globalDark;
  const palette = getAppPalette(effectiveDark ? 'obsidian' : 'dawn', globalPalette.preset);
  const s = useMemo(() => makeStyles(palette), [palette]);
  const [failed, setFailed] = useState(false);
  const url = 'https://openai.com/policies/terms-of-use/';
  return (
    <View style={s.terms}>
      <Text style={s.description}>
        OpenAI Realtime 使用你的 OpenAI API 密钥与项目额度。请先确认所在地区与账号可用权限。
      </Text>
      <Pressable
        accessibilityRole="link"
        hitSlop={resolveTouchHitSlop(36)}
        style={s.linkBtn}
        onPress={() => {
          setFailed(false);
          void Linking.openURL(url).catch(() => setFailed(true));
        }}
      >
        <Text style={s.link}>查看 OpenAI 服务条款 ↗</Text>
      </Pressable>
      {failed && (
        <Text selectable style={s.description}>
          {url}
        </Text>
      )}
    </View>
  );
}

export function OpenAISetupSheet({
  visible,
  onClose,
  onAdvanced,
  onSaved,
  night,
}: Props) {
  const { isDark: globalDark, palette: globalPalette } = useAppTheme();
  const effectiveDark = night ?? globalDark;
  const palette = getAppPalette(effectiveDark ? 'obsidian' : 'dawn', globalPalette.preset);
  const s = useMemo(() => makeStyles(palette), [palette]);
  const [key, setKey] = useState('');
  const [withText, setWithText] = useState(false);
  const [error, setError] = useState('');
  const [step, setStep] = useState<'voice' | 'text' | 'saving' | null>(null);
  const request = useRef<AbortController | null>(null);

  const activeText = useAppStore((state) => state.activeEndpoint);
  const savedVoice = useAppStore((state) => state.voiceEndpoint);
  const voice = useAppStore((state) =>
    resolveOpenAIRealtimeVoiceId(state.voicePreferences.openAIRealtimeVoiceId)
  );
  const saveAudio = useAppStore(
    (state) => state.voicePreferences.saveCallAudio !== false
  );
  const busy = step !== null;

  useEffect(() => {
    if (visible) {
      setKey('');
      setStep(null);
      setError('');
      setWithText(!useAppStore.getState().activeEndpoint);
    }
    return () => {
      request.current?.abort();
      request.current = null;
    };
  }, [visible]);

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

  const connect = async () => {
    if (request.current || busy) return;
    const trimmedKey = key.trim();
    const keyIssue = openAIRealtimeDirectApiKeyIssue(trimmedKey);
    if (keyIssue) {
      setError(keyIssue);
      return;
    }

    Keyboard.dismiss();
    const attempt = new AbortController();
    request.current = attempt;
    setStep('voice');
    setError('');

    const isOfficialOpenAIVoice =
      savedVoice?.providerId === OPENAI_REALTIME_PROVIDER_ID &&
      isOpenAIRealtimeDirectEndpoint(savedVoice) &&
      !savedVoice.wsBaseUrl?.trim();
    const targetModel = isOfficialOpenAIVoice
      ? savedVoice.model.trim() || OPENAI_REALTIME_MODEL
      : OPENAI_REALTIME_MODEL;

    try {
      const fetchImpl =
        Platform.OS !== 'web' ? (await import('expo/fetch')).fetch : undefined;
      await checkOpenAIRealtimeConnection({
        direct: true,
        baseUrl: OPENAI_OFFICIAL_BASE_URL,
        model: targetModel,
        apiKey: trimmedKey,
        voice,
        ...(fetchImpl ? { fetchImpl } : {}),
        signal: attempt.signal,
      });
      if (attempt.signal.aborted) return;

      const runtime = getAppRuntime();
      if (withText) {
        setStep('text');
        const textCheck = await runtime.services.settings.testEndpointConnection({
          providerId: openAITextTemplate.id,
          baseUrl: openAITextTemplate.baseUrl,
          model: openAITextTemplate.model,
          requiresApiKey: true,
          apiKey: trimmedKey,
          signal: attempt.signal,
        });
        if (attempt.signal.aborted) return;
        if (!textCheck.ok) {
          throw new Error(
            textCheck.message?.trim() || 'OpenAI 文字服务连接失败，请检查密钥与额度。'
          );
        }
      }

      setStep('saving');
      const state = useAppStore.getState();
      await state.saveVoiceEndpoint({
        id:
          savedVoice?.providerId === OPENAI_REALTIME_PROVIDER_ID
            ? savedVoice.id
            : undefined,
        providerId: OPENAI_REALTIME_PROVIDER_ID,
        name: 'OpenAI Realtime',
        baseUrl: OPENAI_OFFICIAL_BASE_URL,
        wsBaseUrl: '',
        model: targetModel,
        requiresApiKey: true,
        capabilities: [OPENAI_REALTIME_TRANSPORT],
        targetChannel: OPENAI_REALTIME_TRANSPORT,
        apiKey: trimmedKey,
        alsoActivateForText: false,
      });

      if (withText) {
        await state.saveEndpointAndKey({
          id:
            activeText?.providerId === openAITextTemplate.id
              ? activeText.id
              : undefined,
          providerId: openAITextTemplate.id,
          name: openAITextTemplate.name,
          baseUrl: openAITextTemplate.baseUrl,
          model: openAITextTemplate.model,
          requiresApiKey: true,
          capabilities: ['text'],
          apiKey: trimmedKey,
        });
      }

      if (request.current !== attempt) return;
      setKey('');
      onClose();
      onSaved?.();
    } catch (reason) {
      if (attempt.signal.aborted) return;
      const description = reason instanceof Error ? reason.message.trim() : '';
      setError(
        description ||
          '暂时无法连上 OpenAI Realtime，请检查网络、密钥与模型权限。'
      );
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
    <SheetModal
      nightMode={effectiveDark}
      title="连接语音 AI"
      visible={visible}
      onClose={dismiss}
      maxHeightRatio={0.94}
    >
      <View style={s.body}>
        <View style={s.card}>
          <View style={s.badge}>
            <MicIcon color="#fff" size={21} />
          </View>
          <View style={s.copy}>
            <Text style={s.heading}>OpenAI Realtime</Text>
            <Text style={s.description}>
              直接开口，随时插话。支持 10 种官方音色，通话音频和你允许使用的书摘会发给 OpenAI。
            </Text>
          </View>
        </View>
        <OpenAIServiceNotice night={effectiveDark} />
        <View>
          <View style={s.row}>
            <Text style={s.label}>OpenAI API 密钥</Text>
            <Pressable
              accessibilityRole="link"
              disabled={busy}
              hitSlop={resolveTouchHitSlop(36)}
              style={s.linkBtn}
              onPress={() =>
                void Linking.openURL('https://platform.openai.com/api-keys').catch(
                  () => setError('请在浏览器打开 OpenAI Platform 获取密钥。')
                )
              }
            >
              <Text style={s.link}>获取密钥 ↗</Text>
            </Pressable>
          </View>
          <TextInput
            style={[s.input, !!error && s.invalid]}
            value={key}
            onChangeText={(t) => {
              setKey(t);
              setError('');
            }}
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect={false}
            textContentType="none"
            importantForAutofill="noExcludeDescendants"
            secureTextEntry
            editable={!busy}
            maxLength={256}
            accessibilityLabel="OpenAI API 密钥"
            placeholder="粘贴你的 API Key（sk-...）"
            placeholderTextColor={palette.subtle}
            returnKeyType="done"
            onSubmitEditing={() => void connect()}
          />
          {error ? (
            <Text style={s.error} accessibilityRole="alert">
              {error}
            </Text>
          ) : null}
        </View>
        <View style={s.row}>
          <View style={s.copy}>
            <Text style={s.label}>同时用于文字问答和复盘</Text>
            <Text style={s.description}>
              {withText && activeText
                ? '这会替换原来的文字服务和密钥。'
                : '可以单独在设置里更换文字服务。'}
            </Text>
          </View>
          <SwitchControl
            value={withText}
            disabled={busy}
            onValueChange={setWithText}
            trackColor={{
              false: effectiveDark ? 'rgba(255, 255, 255, 0.16)' : '#D8DFD8',
              true: palette.primarySolid,
            }}
            accessibilityLabel="同时用于文字问答和复盘"
          />
        </View>
        {savedVoice && savedVoice.providerId !== OPENAI_REALTIME_PROVIDER_ID && (
          <Text style={s.description}>
            保存后将切换到 OpenAI，替换当前的语音连接。
          </Text>
        )}
        <View style={s.note}>
          <LockIcon size={15} color={palette.muted} />
          <Text style={[s.description, s.copy]}>
            {keyStorageHint}
            {withText ? '文字验证仅发送固定测试句。' : ''}验证不开麦，可能产生费用。
            {saveAudio
              ? '原声保存在本机，可在「声音与朗读」中关闭。'
              : '通话只保留文字。'}
          </Text>
        </View>
        <Pressable
          disabled={busy}
          onPress={() => void connect()}
          accessibilityRole="button"
          accessibilityLabel="验证并保存"
          style={({ pressed }) => [s.cta, (busy || pressed) && { opacity: 0.78 }]}
        >
          {busy ? <ActivityIndicator color="#FFF" size="small" /> : null}
          <Text style={s.ctaLabel}>
            {step === 'voice'
              ? '正在验证语音…'
              : step === 'text'
                ? '正在验证文字…'
                : step === 'saving'
                  ? '正在保存…'
                  : '验证并保存'}
          </Text>
        </Pressable>
        <Pressable
          disabled={busy}
          onPress={() => {
            dismiss();
            onAdvanced();
          }}
          accessibilityRole="button"
          style={s.secondary}
        >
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
    row: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      gap: 12,
    },
    heading: {
      fontSize: 17,
      fontWeight: '700',
      color: night ? p.pine : p.ink,
    },
    label: {
      fontSize: 15,
      lineHeight: 22,
      color: p.ink,
      fontWeight: '600',
    },
    description: {
      fontSize: 13,
      lineHeight: 20,
      color: p.muted,
    },
    note: { flexDirection: 'row', gap: 8, alignItems: 'flex-start' },
    linkBtn: { minHeight: 36, justifyContent: 'center' },
    link: {
      color: p.pine,
      fontWeight: '700',
      fontSize: 14,
      lineHeight: 22,
    },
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
    error: {
      color: night ? '#FF9A85' : '#AE3725',
      fontSize: 14,
      lineHeight: 20,
      marginTop: 8,
    },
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
    secondary: {
      alignItems: 'center',
      justifyContent: 'center',
      minHeight: 44,
      marginTop: -4,
    },
  });
};

