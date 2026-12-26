import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import type { AIProviderTemplate } from '../content/coachPresets';
import { radius, resolveTouchHitSlop } from '../theme/tokens';
import {
  ChatIcon,
  CheckIcon,
  ChevronIcon,
  LockIcon,
  RefreshIcon,
} from './Icons';
import { useReduceMotion } from './ScreenShell';
import {
  extractEndpointHostDisplay,
  getApiKeyPlaceholder,
  getTextProviderAccentColor,
  getTextProviderShortLabel,
  shouldAutoExpandTextAdvanced,
} from './settingsTextServiceLogic';
import { useAppTheme } from './useAppTheme';

export interface TextConnectionTestResultView {
  ok: boolean;
  latencyMs?: number;
  message?: string;
}

export interface SettingsTextServiceCardProps {
  templates: readonly AIProviderTemplate[];
  providerId: string;
  activeTemplate: AIProviderTemplate;
  textReady: boolean;
  endpointName: string;
  baseUrl: string;
  modelName: string;
  apiKeyDraft: string;
  showKey: boolean;
  requiresApiKey: boolean;
  canReuseTextKey: boolean;
  secretLocation: string;
  busyText: boolean;
  savingText: boolean;
  testingText: boolean;
  connectionTestResult: TextConnectionTestResultView | null;
  googleNoticeSlot?: React.ReactNode;
  onSelectTemplate: (tpl: AIProviderTemplate) => void;
  onChangeEndpointName: (text: string) => void;
  onChangeBaseUrl: (text: string) => void;
  onChangeModelName: (text: string) => void;
  onChangeApiKeyDraft: (text: string) => void;
  onToggleShowKey: () => void;
  onOpenModelPicker: () => void;
  onRequestClearKey: () => void;
  onVerifyAndSave: () => void;
  onSaveOnly: () => void;
}

const TEXT_SERVICE_CSS_ID = 'qingyu-text-service-motion-css';

const MONO_FONT =
  Platform.OS === 'web'
    ? 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace'
    : Platform.OS === 'ios'
      ? 'Menlo'
      : 'monospace';

const WEB_NOWRAP_STYLE: TextStyle | undefined =
  Platform.OS === 'web'
    ? ({ whiteSpace: 'nowrap', flexShrink: 0 } as unknown as TextStyle)
    : undefined;

const WEB_NO_OUTLINE_STYLE: ViewStyle | undefined =
  Platform.OS === 'web'
    ? ({ outlineStyle: 'none' } as unknown as ViewStyle)
    : undefined;

function ensureTextServiceWebMotionCss(): void {
  if (Platform.OS !== 'web' || typeof document === 'undefined') return;
  if (document.getElementById(TEXT_SERVICE_CSS_ID)) return;
  const styleEl = document.createElement('style');
  styleEl.id = TEXT_SERVICE_CSS_ID;
  styleEl.textContent = `
@keyframes tsReveal {
  0% { opacity: 0; transform: translateY(10px) scale(0.99); }
  100% { opacity: 1; transform: translateY(0) scale(1); }
}
@keyframes tsExpandIn {
  0% { opacity: 0; transform: translateY(-5px); }
  100% { opacity: 1; transform: translateY(0); }
}
@keyframes tsSheen {
  0%, 74% { transform: translateX(-140%) skewX(-18deg); opacity: 0; }
  84% { opacity: 0.48; }
  100% { transform: translateX(220%) skewX(-18deg); opacity: 0; }
}
[data-ts-reveal="1"] {
  animation: tsReveal 0.30s cubic-bezier(0.22, 1.16, 0.36, 1) both;
}
[data-ts-expand="1"] {
  animation: tsExpandIn 0.22s cubic-bezier(0.22, 1.14, 0.36, 1) both;
}
[data-ts-pill="1"] {
  transition: transform 0.18s cubic-bezier(0.22, 1.30, 0.36, 1), opacity 0.18s ease, box-shadow 0.2s ease, background-color 0.18s ease;
  cursor: pointer;
}
[data-ts-pill="1"]:hover {
  transform: translateY(-1px) scale(1.014);
}
[data-ts-pill="1"]:active {
  transform: scale(0.96);
}
[data-ts-shimmer="1"] {
  position: relative;
  overflow: hidden;
}
[data-ts-shimmer="1"]::after {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  width: 44%;
  pointer-events: none;
  background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.48), transparent);
  animation: tsSheen 4.4s ease-in-out infinite;
}
[data-ts-input="day"] {
  transition: background-color 0.2s ease, border-color 0.2s ease, box-shadow 0.22s ease;
}
[data-ts-input="day"]:focus-within {
  background-color: rgba(255, 255, 255, 0.96);
  border-color: rgba(25, 94, 71, 0.34);
  box-shadow: 0 0 0 3px rgba(25, 94, 71, 0.09);
}
[data-ts-input="dark"] {
  transition: background-color 0.2s ease, border-color 0.2s ease, box-shadow 0.22s ease;
}
[data-ts-input="dark"]:focus-within {
  background-color: rgba(255, 255, 255, 0.095);
  border-color: rgba(71, 209, 158, 0.42);
  box-shadow: 0 0 0 3px rgba(71, 209, 158, 0.14);
}
@media (prefers-reduced-motion: reduce) {
  [data-ts-reveal="1"],
  [data-ts-expand="1"],
  [data-ts-shimmer="1"]::after {
    animation: none !important;
  }
  [data-ts-pill="1"],
  [data-ts-input] {
    transition: none !important;
  }
}
`;
  document.head.appendChild(styleEl);
}

/**
 * 方案 A · 朝霞冰透极速连接台（文字服务配置）：
 * - 去掉与顶栏重复的「待连接」双标，服务商胶囊带品牌色点清晰辨识；
 * - API 密钥置顶并内嵌显示/隐藏切换；文字模型紧随其后并配获取可用模型胶囊；
 * - 服务名称与 Base URL 默认折叠为清爽单行「接口 · host」，选「自定义 / Ollama」或自定义中转时自动展开。
 */
export function SettingsTextServiceCard({
  templates,
  providerId,
  activeTemplate,
  textReady,
  endpointName,
  baseUrl,
  modelName,
  apiKeyDraft,
  showKey,
  requiresApiKey,
  canReuseTextKey,
  secretLocation,
  busyText,
  savingText,
  testingText,
  connectionTestResult,
  googleNoticeSlot,
  onSelectTemplate,
  onChangeEndpointName,
  onChangeBaseUrl,
  onChangeModelName,
  onChangeApiKeyDraft,
  onToggleShowKey,
  onOpenModelPicker,
  onRequestClearKey,
  onVerifyAndSave,
  onSaveOnly,
}: SettingsTextServiceCardProps): React.JSX.Element {
  const { palette, isDark } = useAppTheme();
  const reduceMotion = useReduceMotion();
  const [manualAdvOpen, setManualAdvOpen] = useState<boolean | null>(null);

  useEffect(() => {
    ensureTextServiceWebMotionCss();
  }, []);

  // 切换服务商时交回自动判定（自定义/Ollama 自动展开，官方预设自动收起）
  useEffect(() => {
    setManualAdvOpen(null);
  }, [providerId]);

  const autoExpandAdv = useMemo(
    () =>
      shouldAutoExpandTextAdvanced({
        providerId,
        baseUrl,
        templateBaseUrl: activeTemplate.baseUrl,
      }),
    [providerId, baseUrl, activeTemplate.baseUrl]
  );

  const showAdvanced = manualAdvOpen !== null ? manualAdvOpen : autoExpandAdv;

  const activeProviderLabel = getTextProviderShortLabel(
    activeTemplate.id,
    activeTemplate.name
  );
  const hostDisplay = extractEndpointHostDisplay(baseUrl, activeTemplate.baseUrl);
  const keyPlaceholder = getApiKeyPlaceholder({
    requiresApiKey,
    canReuseTextKey,
    providerLabel: activeProviderLabel,
  });

  const pine = palette.pine;
  const pineBtnText = isDark ? '#071611' : '#FFFFFF';
  const pineSoft = isDark ? 'rgba(71, 209, 158, 0.15)' : 'rgba(25, 94, 71, 0.095)';
  const pineGlow = isDark ? 'rgba(71, 209, 158, 0.30)' : 'rgba(25, 94, 71, 0.24)';
  const errColor = isDark ? '#FF8B7A' : '#B23A2A';
  const errSoft = isDark ? 'rgba(255, 123, 102, 0.14)' : 'rgba(178, 58, 42, 0.085)';
  const glassBg = isDark ? 'rgba(255, 255, 255, 0.055)' : 'rgba(255, 255, 255, 0.84)';
  const glassBorder = isDark ? 'rgba(255, 255, 255, 0.095)' : 'rgba(25, 45, 36, 0.08)';
  const slotBg = isDark ? 'rgba(255, 255, 255, 0.062)' : 'rgba(25, 45, 36, 0.048)';
  const hairline = isDark ? 'rgba(255, 255, 255, 0.09)' : 'rgba(25, 45, 36, 0.08)';
  const innerPillBg = isDark ? 'rgba(255, 255, 255, 0.10)' : 'rgba(255, 255, 255, 0.90)';

  const glassWebStyle: ViewStyle | null =
    Platform.OS === 'web'
      ? ({
          backdropFilter: 'blur(22px) saturate(160%)',
          WebkitBackdropFilter: 'blur(22px) saturate(160%)',
          boxShadow: isDark
            ? `0 10px 28px rgba(0, 0, 0, 0.34), inset 0 1px 0 ${palette.specularRim}`
            : '0 6px 20px rgba(24, 38, 32, 0.05), inset 0 1px 0 rgba(255, 255, 255, 0.96)',
        } as unknown as ViewStyle)
      : null;

  const webRevealAttr =
    Platform.OS === 'web' && !reduceMotion
      ? ({ dataSet: { tsReveal: '1' } } as Record<string, unknown>)
      : {};
  const webExpandAttr =
    Platform.OS === 'web' && !reduceMotion
      ? ({ dataSet: { tsExpand: '1' } } as Record<string, unknown>)
      : {};
  const webPillAttr =
    Platform.OS === 'web'
      ? ({ dataSet: { tsPill: '1' } } as Record<string, unknown>)
      : {};
  const webShimmerPillAttr =
    Platform.OS === 'web' && !reduceMotion
      ? ({ dataSet: { tsPill: '1', tsShimmer: '1' } } as Record<string, unknown>)
      : webPillAttr;
  const webInputAttr =
    Platform.OS === 'web'
      ? ({ dataSet: { tsInput: isDark ? 'dark' : 'day' } } as Record<string, unknown>)
      : {};

  return (
    <View
      testID="settings-text-service-card"
      {...webRevealAttr}
      style={[
        s.card,
        { backgroundColor: glassBg, borderColor: glassBorder },
        glassWebStyle,
      ]}
    >
      {/* 1. Clean Single-Status Header (No Duplicate "待连接" Badge!) */}
      <View style={s.headRow}>
        <View style={s.headLeft}>
          <View style={[s.emblemBox, { backgroundColor: pineSoft }]}>
            <ChatIcon size={17} color={pine} />
          </View>
          <View style={s.headCopy}>
            <Text style={[s.headTitle, { color: palette.ink }]} numberOfLines={1}>
              文字服务
            </Text>
            <Text style={[s.headSub, { color: palette.muted }]} numberOfLines={1}>
              用于打字练习、问答和复盘，语音单独设置
            </Text>
          </View>
        </View>
        {textReady ? (
          <View style={[s.readyPill, { backgroundColor: pineSoft }]}>
            <CheckIcon size={11} color={pine} strokeWidth={2.6} />
            <Text style={[s.readyPillText, { color: pine }, WEB_NOWRAP_STYLE]}>
              已连接
            </Text>
          </View>
        ) : null}
      </View>

      {/* 2. Provider Selector Pills with Brand Color Dot */}
      <View testID="text-service-provider-row" style={s.providerRow}>
        {templates.map((tpl) => {
          const active = providerId === tpl.id;
          const label = getTextProviderShortLabel(tpl.id, tpl.name);
          const brandColor = getTextProviderAccentColor(tpl.id);
          return (
            <Pressable
              key={tpl.id}
              testID={`text-provider-chip-${tpl.id}`}
              accessibilityRole="button"
              accessibilityLabel={`选择文字服务，${label}`}
              accessibilityState={{ selected: active }}
              disabled={busyText}
              onPress={() => onSelectTemplate(tpl)}
              {...webPillAttr}
              style={({ pressed }) => [
                s.providerChip,
                {
                  backgroundColor: active ? pine : slotBg,
                  borderColor: active ? pine : hairline,
                  ...(active && Platform.OS === 'web'
                    ? ({ boxShadow: `0 4px 12px ${pineGlow}` } as unknown as ViewStyle)
                    : {}),
                },
                WEB_NO_OUTLINE_STYLE,
                busyText && s.disabled,
                pressed && s.pressed,
              ]}
            >
              <View
                style={[
                  s.providerDot,
                  { backgroundColor: active ? pineBtnText : brandColor },
                ]}
              />
              <Text
                style={[
                  s.providerChipText,
                  {
                    color: active ? pineBtnText : palette.ink,
                    fontWeight: active ? '700' : '600',
                  },
                  WEB_NOWRAP_STYLE,
                ]}
              >
                {label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {/* 3. Priority #1: API Key Field with Embedded Show/Hide Toggle */}
      <View style={s.fieldBlock}>
        <View style={s.labelRow}>
          <Text style={[s.fieldLabel, { color: palette.ink }]}>
            API 密钥（{secretLocation}）
          </Text>
          {canReuseTextKey ? (
            <View style={[s.savedKeyPill, { backgroundColor: pineSoft }]}>
              <LockIcon size={11} color={pine} strokeWidth={2.2} />
              <Text style={[s.savedKeyText, { color: pine }, WEB_NOWRAP_STYLE]}>
                已保存密钥
              </Text>
            </View>
          ) : (
            <View style={s.inlineHintWrap}>
              <LockIcon size={11} color={palette.subtle} strokeWidth={2.1} />
              <Text style={[s.fieldHintMuted, { color: palette.subtle }, WEB_NOWRAP_STYLE]}>
                不随备份导出
              </Text>
            </View>
          )}
        </View>

        <View
          {...webInputAttr}
          style={[
            s.inputSlot,
            { backgroundColor: slotBg, borderColor: hairline },
          ]}
        >
          <TextInput
            testID="text-service-key-input"
            value={apiKeyDraft}
            editable={!busyText}
            autoComplete="off"
            textContentType="none"
            importantForAutofill="noExcludeDescendants"
            accessibilityLabel="文字服务密钥"
            onChangeText={onChangeApiKeyDraft}
            secureTextEntry={!showKey}
            autoCapitalize="none"
            autoCorrect={false}
            placeholder={keyPlaceholder}
            placeholderTextColor={palette.subtle}
            style={[s.textInput, s.monoText, { color: palette.ink }, WEB_NO_OUTLINE_STYLE]}
          />
          <Pressable
            testID="text-service-toggle-key"
            accessibilityRole="button"
            accessibilityLabel={showKey ? '隐藏文字服务密钥' : '显示文字服务密钥'}
            onPress={onToggleShowKey}
            hitSlop={resolveTouchHitSlop(28)}
            {...webPillAttr}
            style={({ pressed }) => [
              s.embeddedBtn,
              { backgroundColor: innerPillBg },
              WEB_NO_OUTLINE_STYLE,
              pressed && s.pressed,
            ]}
          >
            <Text style={[s.embeddedBtnText, { color: palette.muted }, WEB_NOWRAP_STYLE]}>
              {showKey ? '隐藏' : '显示'}
            </Text>
          </Pressable>
        </View>

        {canReuseTextKey && !busyText ? (
          <Pressable
            testID="text-service-clear-key"
            accessibilityRole="button"
            onPress={onRequestClearKey}
            hitSlop={resolveTouchHitSlop(28)}
            style={[s.clearKeyLink, WEB_NO_OUTLINE_STYLE]}
          >
            <Text style={[s.clearKeyText, { color: palette.muted }]}>
              清除已保存的文字密钥
            </Text>
          </Pressable>
        ) : null}
      </View>

      {/* 4. Priority #2: Text Model Input + Fetch Available Models Pill */}
      <View style={s.fieldBlock}>
        <View style={s.labelRow}>
          <Text style={[s.fieldLabel, { color: palette.ink }]}>文字模型名称</Text>
          <Pressable
            testID="text-service-fetch-models"
            accessibilityRole="button"
            accessibilityLabel="获取可用文字模型"
            disabled={busyText}
            onPress={onOpenModelPicker}
            {...webPillAttr}
            style={({ pressed }) => [
              s.fetchPill,
              { backgroundColor: pineSoft },
              WEB_NO_OUTLINE_STYLE,
              busyText && s.disabled,
              pressed && s.pressed,
            ]}
          >
            <RefreshIcon size={12} color={pine} />
            <Text style={[s.fetchPillText, { color: pine }, WEB_NOWRAP_STYLE]}>
              获取可用模型
            </Text>
          </Pressable>
        </View>

        <View
          {...webInputAttr}
          style={[
            s.inputSlot,
            { backgroundColor: slotBg, borderColor: hairline },
          ]}
        >
          <TextInput
            testID="text-service-model-input"
            value={modelName}
            editable={!busyText}
            accessibilityLabel="文字模型名称"
            onChangeText={onChangeModelName}
            autoCapitalize="none"
            autoCorrect={false}
            placeholder="例如 deepseek-chat / qwen-plus / gpt-4o-mini"
            placeholderTextColor={palette.subtle}
            style={[s.textInput, s.monoText, { color: palette.ink }, WEB_NO_OUTLINE_STYLE]}
          />
        </View>
      </View>

      {/* 5. Priority #3: Smart Collapsible Advanced Endpoint Strip (Auto-Opens on Custom/Ollama) */}
      <View style={s.advSection}>
        <Pressable
          testID="text-service-adv-toggle"
          accessibilityRole="button"
          accessibilityState={{ expanded: showAdvanced }}
          accessibilityLabel={showAdvanced ? '收起高级接口设置' : '展开自定义名称与接口地址'}
          onPress={() => setManualAdvOpen(!showAdvanced)}
          hitSlop={resolveTouchHitSlop(32)}
          {...webPillAttr}
          style={({ pressed }) => [
            s.advToggleBar,
            { backgroundColor: slotBg },
            WEB_NO_OUTLINE_STYLE,
            pressed && s.pressed,
          ]}
        >
          <Text
            style={[s.advHostText, s.monoText, { color: palette.muted }]}
            numberOfLines={1}
            ellipsizeMode="middle"
          >
            接口 ·{' '}
            {hostDisplay.length > 21
              ? `${hostDisplay.slice(0, 11)}…${hostDisplay.slice(-8)}`
              : hostDisplay}
          </Text>
          <View style={s.advToggleRight}>
            <Text style={[s.advToggleLabel, { color: pine }, WEB_NOWRAP_STYLE]}>
              {showAdvanced ? '收起高级' : '自定义地址'}
            </Text>
            <View
              style={{
                transform: [{ rotate: showAdvanced ? '-90deg' : '90deg' }],
                ...(Platform.OS === 'web'
                  ? ({ transition: 'transform 200ms ease' } as unknown as ViewStyle)
                  : {}),
              }}
            >
              <ChevronIcon size={12} color={pine} />
            </View>
          </View>
        </Pressable>

        {showAdvanced ? (
          <View
            testID="text-service-adv-pane"
            {...webExpandAttr}
            style={s.advFieldsWrap}
          >
            <View style={s.fieldBlock}>
              <View style={s.labelRow}>
                <Text style={[s.advFieldLabel, { color: palette.muted }]}>
                  服务名称
                </Text>
                <Text style={[s.compatTag, { color: pine }]}>OpenAI 兼容</Text>
              </View>
              <View
                {...webInputAttr}
                style={[
                  s.inputSlotCompact,
                  { backgroundColor: slotBg, borderColor: hairline },
                ]}
              >
                <TextInput
                  testID="text-service-name-input"
                  value={endpointName}
                  editable={!busyText}
                  accessibilityLabel="文字服务名称"
                  onChangeText={onChangeEndpointName}
                  autoCorrect={false}
                  placeholder={activeTemplate.name}
                  placeholderTextColor={palette.subtle}
                  style={[s.textInput, { color: palette.ink }, WEB_NO_OUTLINE_STYLE]}
                />
              </View>
            </View>

            <View style={s.fieldBlock}>
              <Text style={[s.advFieldLabel, { color: palette.muted }]}>
                接口地址（Base URL）
              </Text>
              <View
                {...webInputAttr}
                style={[
                  s.inputSlotCompact,
                  { backgroundColor: slotBg, borderColor: hairline },
                ]}
              >
                <TextInput
                  testID="text-service-url-input"
                  keyboardType="url"
                  inputMode="url"
                  value={baseUrl}
                  editable={!busyText}
                  accessibilityLabel="文字接口地址"
                  onChangeText={onChangeBaseUrl}
                  autoCapitalize="none"
                  autoCorrect={false}
                  placeholder="https://api.deepseek.com/v1"
                  placeholderTextColor={palette.subtle}
                  style={[s.textInput, s.monoText, { color: palette.ink }, WEB_NO_OUTLINE_STYLE]}
                />
              </View>
            </View>
          </View>
        ) : null}
      </View>

      {/* 6. Connection Probe Result OR Calm Privacy Whisper */}
      {connectionTestResult ? (
        <View
          testID="text-service-probe-banner"
          style={[
            s.probeBanner,
            {
              backgroundColor: connectionTestResult.ok ? pineSoft : errSoft,
            },
          ]}
        >
          <Text
            style={[
              s.probeText,
              { color: connectionTestResult.ok ? pine : errColor },
            ]}
          >
            {connectionTestResult.ok
              ? `连接正常 · ${connectionTestResult.latencyMs ?? 0} ms，已保存`
              : `未保存更改。${connectionTestResult.message ?? '连接失败，请检查地址与密钥。'}`}
          </Text>
        </View>
      ) : (
        <Text style={[s.whisperText, { color: palette.subtle }]}>
          {Platform.OS === 'web'
            ? '网页预览密钥仅保存在当前浏览器，随时可清除；连接测试只发送固定短句，备份不含密钥。'
            : '密钥保存在设备安全存储中，随时可清除；连接测试只发送固定短句，备份不含密钥。'}
        </Text>
      )}

      {googleNoticeSlot}

      {/* 7. Dual Action Row */}
      <View style={s.actionRow}>
        <Pressable
          testID="text-service-verify-btn"
          onPress={onVerifyAndSave}
          disabled={savingText || testingText}
          accessibilityRole="button"
          accessibilityLabel="验证并保存"
          {...webShimmerPillAttr}
          style={({ pressed }) => [
            s.primaryBtn,
            {
              backgroundColor: pine,
              ...(Platform.OS === 'web'
                ? ({ boxShadow: `0 6px 18px ${pineGlow}` } as unknown as ViewStyle)
                : {}),
            },
            WEB_NO_OUTLINE_STYLE,
            (savingText || testingText) && s.disabled,
            pressed && s.pressed,
          ]}
        >
          {testingText ? (
            <ActivityIndicator size="small" color={pineBtnText} />
          ) : (
            <CheckIcon size={14} color={pineBtnText} strokeWidth={2.6} />
          )}
          <Text style={[s.primaryBtnText, { color: pineBtnText }, WEB_NOWRAP_STYLE]}>
            {testingText ? '正在测试连接…' : '验证并保存'}
          </Text>
        </Pressable>

        <Pressable
          testID="text-service-save-btn"
          onPress={onSaveOnly}
          disabled={savingText || testingText}
          accessibilityRole="button"
          accessibilityLabel="仅保存"
          {...webPillAttr}
          style={({ pressed }) => [
            s.secondaryBtn,
            { backgroundColor: slotBg, borderColor: hairline },
            WEB_NO_OUTLINE_STYLE,
            (savingText || testingText) && s.disabled,
            pressed && s.pressed,
          ]}
        >
          <Text style={[s.secondaryBtnText, { color: palette.ink }, WEB_NOWRAP_STYLE]}>
            {savingText ? '保存中…' : '仅保存'}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  card: {
    borderRadius: 22,
    borderWidth: 1,
    padding: 16,
    gap: 14,
  },
  headRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  headLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    flex: 1,
    minWidth: 0,
  },
  emblemBox: {
    width: 38,
    height: 38,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  headCopy: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  headTitle: {
    fontSize: 15.5,
    lineHeight: 21,
    fontWeight: '800',
  },
  headSub: {
    fontSize: 12.5,
    lineHeight: 17,
  },
  readyPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: radius.pill,
    flexShrink: 0,
  },
  readyPillText: {
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '700',
  },
  providerRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  providerChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 33,
    paddingHorizontal: 11,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  providerDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  providerChipText: {
    fontSize: 12.5,
    lineHeight: 16,
  },
  fieldBlock: {
    gap: 7,
  },
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  fieldLabel: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '700',
    flexShrink: 1,
  },
  inlineHintWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    flexShrink: 0,
  },
  fieldHintMuted: {
    fontSize: 11.5,
    lineHeight: 15,
  },
  savedKeyPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.pill,
    flexShrink: 0,
  },
  savedKeyText: {
    fontSize: 11,
    fontWeight: '700',
  },
  inputSlot: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 44,
    paddingLeft: 13,
    paddingRight: 7,
    borderRadius: 15,
    borderWidth: 1,
  },
  inputSlotCompact: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 40,
    paddingHorizontal: 12,
    borderRadius: 13,
    borderWidth: 1,
  },
  textInput: {
    flex: 1,
    minWidth: 0,
    fontSize: 13.5,
    paddingVertical: 0,
    height: '100%',
  },
  monoText: {
    fontFamily: MONO_FONT,
    fontSize: 12.5,
  },
  embeddedBtn: {
    height: 30,
    paddingHorizontal: 11,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  embeddedBtnText: {
    fontSize: 12,
    fontWeight: '700',
  },
  clearKeyLink: {
    alignSelf: 'flex-start',
    paddingVertical: 2,
    paddingHorizontal: 2,
  },
  clearKeyText: {
    fontSize: 12,
    fontWeight: '600',
  },
  fetchPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radius.pill,
    flexShrink: 0,
  },
  fetchPillText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  advSection: {
    gap: 10,
  },
  advToggleBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    borderRadius: 13,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  advHostText: {
    flex: 1,
    minWidth: 0,
    fontSize: 12,
    lineHeight: 16,
  },
  advToggleRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    flexShrink: 0,
  },
  advToggleLabel: {
    fontSize: 12,
    fontWeight: '700',
  },
  advFieldsWrap: {
    gap: 10,
    paddingTop: 2,
  },
  advFieldLabel: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '600',
  },
  compatTag: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  probeBanner: {
    borderRadius: 13,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  probeText: {
    fontSize: 12.5,
    lineHeight: 18,
    fontWeight: '600',
  },
  whisperText: {
    fontSize: 12,
    lineHeight: 18,
    paddingHorizontal: 2,
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingTop: 2,
  },
  primaryBtn: {
    flex: 1,
    height: 44,
    borderRadius: radius.pill,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 16,
  },
  primaryBtnText: {
    fontSize: 14,
    fontWeight: '800',
  },
  secondaryBtn: {
    height: 44,
    paddingHorizontal: 18,
    borderRadius: radius.pill,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  secondaryBtnText: {
    fontSize: 13.5,
    fontWeight: '700',
  },
  disabled: {
    opacity: 0.55,
  },
  pressed: {
    opacity: 0.78,
  },
});
