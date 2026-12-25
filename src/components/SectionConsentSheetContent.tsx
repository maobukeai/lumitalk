import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  Image,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { radius, resolveTouchHitSlop } from '../theme/tokens';
import { CheckIcon, ChevronIcon, LockIcon } from './Icons';
import { useReduceMotion } from './ScreenShell';
import {
  buildSectionConsentModel,
  getConsentPrimaryCtaLabel,
  resolveEffectiveConsentScope,
  type ConsentGrantScope,
} from './SectionConsentLogic';
import { useAppTheme } from './useAppTheme';

export interface SectionConsentSheetContentProps {
  bookTitle?: string | null;
  chapterTitle?: string | null;
  coverUri?: string | null;
  coverColor?: string | null;
  hasBook: boolean;
  chapterCount: number;
  totalCardCount: number;
  lockedCardCount: number;
  granting: boolean;
  onGrantSection: () => void;
  onGrantWholeBook: () => void;
  onSwitchBook: () => void;
}

const CONSENT_CSS_ID = 'qingyu-section-consent-motion-css';

function ensureConsentWebMotionCss(): void {
  if (Platform.OS !== 'web' || typeof document === 'undefined') return;
  if (document.getElementById(CONSENT_CSS_ID)) return;
  const styleEl = document.createElement('style');
  styleEl.id = CONSENT_CSS_ID;
  styleEl.textContent = `
@keyframes consentReveal {
  0% { opacity: 0; transform: translateY(10px) scale(0.985); }
  100% { opacity: 1; transform: translateY(0) scale(1); }
}
@keyframes consentCheckPop {
  0% { transform: scale(0.55); opacity: 0.3; }
  70% { transform: scale(1.16); opacity: 1; }
  100% { transform: scale(1); opacity: 1; }
}
@keyframes consentLabelSwap {
  0% { opacity: 0.25; transform: translateY(4px); }
  100% { opacity: 1; transform: translateY(0); }
}
@keyframes consentCtaSheen {
  0%, 72% { transform: translateX(-140%) skewX(-18deg); opacity: 0; }
  82% { opacity: 0.44; }
  100% { transform: translateX(220%) skewX(-18deg); opacity: 0; }
}
[data-consent-reveal="1"] {
  animation: consentReveal 0.30s cubic-bezier(0.22, 1.18, 0.36, 1) both;
}
[data-consent-check="1"] {
  animation: consentCheckPop 0.28s cubic-bezier(0.22, 1.32, 0.36, 1) both;
}
[data-consent-label="1"] {
  animation: consentLabelSwap 0.22s cubic-bezier(0.22, 1.18, 0.36, 1) both;
}
[data-consent-card="1"] {
  transition: transform 0.22s cubic-bezier(0.22, 1.28, 0.36, 1), border-color 0.22s ease, background-color 0.22s ease, box-shadow 0.22s ease;
}
[data-consent-card="1"]:hover {
  transform: translateY(-1.5px);
}
[data-consent-card="1"]:active {
  transform: scale(0.97);
}
[data-consent-cta="1"] {
  transition: transform 0.20s cubic-bezier(0.22, 1.32, 0.36, 1), box-shadow 0.22s ease, opacity 0.2s ease;
}
[data-consent-cta="1"]:hover {
  transform: translateY(-1px) scale(1.01);
}
[data-consent-cta="1"]:active {
  transform: scale(0.965);
}
[data-consent-shimmer="1"] {
  position: relative;
  overflow: hidden;
}
[data-consent-shimmer="1"]::after {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  width: 44%;
  pointer-events: none;
  background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.52), transparent);
  animation: consentCtaSheen 4.2s ease-in-out infinite;
}
@media (prefers-reduced-motion: reduce) {
  [data-consent-reveal="1"],
  [data-consent-check="1"],
  [data-consent-label="1"],
  [data-consent-shimmer="1"]::after {
    animation: none !important;
  }
  [data-consent-card="1"],
  [data-consent-cta="1"] {
    transition: none !important;
  }
}
`;
  document.head.appendChild(styleEl);
}

const DAWN_SERIF = Platform.select({
  ios: 'Songti SC',
  android: 'serif',
  default: 'Georgia, "Noto Serif SC", "Songti SC", serif',
});

const WEB_NOWRAP_STYLE: TextStyle | undefined =
  Platform.OS === 'web'
    ? ({ whiteSpace: 'nowrap', flexShrink: 0 } as unknown as TextStyle)
    : undefined;

const WEB_NO_OUTLINE_STYLE: ViewStyle | undefined =
  Platform.OS === 'web'
    ? ({ outlineStyle: 'none' } as unknown as ViewStyle)
    : undefined;

/**
 * 方案 A · 朝霞冰透隐私盾双选卡：
 * - 顶部迷你带锁书封隐私信息卡（支持真实书封或主题色封面 + 呼吸锁标）；
 * - 中间并排双选范围冰玻卡（仅开放本节 vs 开放整本书），带勾选弹跳、高亮边框与光晕动效；
 * - 底部安心提示 + 随选框动态切换文案的单一发光主确认按钮 + 轻量「换一本书」文字链接。
 */
export function SectionConsentSheetContent({
  bookTitle,
  chapterTitle,
  coverUri,
  coverColor,
  hasBook,
  chapterCount,
  totalCardCount,
  lockedCardCount,
  granting,
  onGrantSection,
  onGrantWholeBook,
  onSwitchBook,
}: SectionConsentSheetContentProps): React.JSX.Element {
  const { isDark, palette } = useAppTheme();
  const reduceMotion = useReduceMotion();
  const [selectedScope, setSelectedScope] = useState<ConsentGrantScope>('section');
  const lockPulse = useRef(new Animated.Value(1)).current;
  const nativeCardScaleSection = useRef(new Animated.Value(1)).current;
  const nativeCardScaleBook = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    ensureConsentWebMotionCss();
  }, []);

  useEffect(() => {
    if (reduceMotion) {
      lockPulse.setValue(1);
      return undefined;
    }
    const useNative = Platform.OS !== 'web';
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(lockPulse, {
          toValue: 0.58,
          duration: 1300,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: useNative,
        }),
        Animated.timing(lockPulse, {
          toValue: 1,
          duration: 1300,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: useNative,
        }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [lockPulse, reduceMotion]);

  const model = useMemo(
    () =>
      buildSectionConsentModel({
        bookTitle,
        chapterTitle,
        hasBook,
        chapterCount,
        totalCardCount,
        lockedCardCount,
      }),
    [bookTitle, chapterTitle, hasBook, chapterCount, totalCardCount, lockedCardCount]
  );

  const effectiveScope = resolveEffectiveConsentScope(
    selectedScope,
    model.canGrantWholeBook
  );

  const primaryCtaLabel = getConsentPrimaryCtaLabel(
    effectiveScope,
    model.canGrantWholeBook,
    totalCardCount,
    granting
  );

  const handleSelectScope = (next: ConsentGrantScope) => {
    if (granting) return;
    setSelectedScope(next);
    if (!reduceMotion && Platform.OS !== 'web') {
      const targetAnim = next === 'section' ? nativeCardScaleSection : nativeCardScaleBook;
      targetAnim.setValue(0.96);
      Animated.spring(targetAnim, {
        toValue: 1,
        tension: 260,
        friction: 18,
        useNativeDriver: true,
      }).start();
    }
  };

  const handleConfirm = () => {
    if (granting) return;
    if (effectiveScope === 'book') {
      onGrantWholeBook();
    } else {
      onGrantSection();
    }
  };

  const pine = palette.pine;
  const pineBtnText = isDark ? '#071611' : '#FFFFFF';
  const pineSoft = isDark ? 'rgba(71, 209, 158, 0.16)' : 'rgba(25, 94, 71, 0.10)';
  const pineGlow = isDark ? 'rgba(71, 209, 158, 0.34)' : 'rgba(25, 94, 71, 0.28)';
  const warm = isDark ? '#FBBF24' : '#C26728';
  const warmSoft = isDark ? 'rgba(251, 191, 36, 0.16)' : 'rgba(194, 103, 40, 0.11)';
  const neutralPillBg = isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(22, 36, 30, 0.06)';
  const miniCoverBg = coverColor?.trim() || (isDark ? '#1B4B3B' : '#1E5643');

  const glassCardStyle: ViewStyle | null =
    Platform.OS === 'web'
      ? ({
          backdropFilter: 'blur(20px) saturate(155%)',
          WebkitBackdropFilter: 'blur(20px) saturate(155%)',
          boxShadow: isDark
            ? `0 8px 22px rgba(0, 0, 0, 0.30), inset 0 1px 0 ${palette.specularRim}`
            : '0 4px 16px rgba(24, 38, 32, 0.045), inset 0 1px 0 rgba(255, 255, 255, 0.96)',
        } as unknown as ViewStyle)
      : null;

  const activeScopeShadow: ViewStyle | null =
    Platform.OS === 'web'
      ? ({
          boxShadow: isDark
            ? '0 8px 22px rgba(71, 209, 158, 0.14), inset 0 1px 0 rgba(71, 209, 158, 0.22)'
            : '0 8px 22px rgba(25, 94, 71, 0.10), inset 0 1px 0 rgba(255, 255, 255, 0.98)',
        } as unknown as ViewStyle)
      : null;

  const webRevealAttr =
    Platform.OS === 'web' && !reduceMotion
      ? ({ dataSet: { consentReveal: '1' } } as Record<string, unknown>)
      : {};
  const webScopeCardAttr =
    Platform.OS === 'web'
      ? ({ dataSet: { consentCard: '1' } } as Record<string, unknown>)
      : {};
  const webCheckAttr =
    Platform.OS === 'web' && !reduceMotion
      ? ({ dataSet: { consentCheck: '1' } } as Record<string, unknown>)
      : {};
  const webLabelAttr =
    Platform.OS === 'web' && !reduceMotion
      ? ({ dataSet: { consentLabel: '1' } } as Record<string, unknown>)
      : {};
  const webPrimaryCtaAttr =
    Platform.OS === 'web' && !reduceMotion
      ? ({ dataSet: { consentCta: '1', consentShimmer: '1' } } as Record<string, unknown>)
      : Platform.OS === 'web'
        ? ({ dataSet: { consentCta: '1' } } as Record<string, unknown>)
        : {};

  return (
    <View style={styles.root} testID="section-consent-sheet-content">
      {/* 1. 迷你带锁书封隐私卡片 */}
      <View
        testID="consent-book-card"
        {...webRevealAttr}
        style={[
          styles.bookCard,
          {
            backgroundColor: isDark
              ? 'rgba(255, 255, 255, 0.055)'
              : 'rgba(255, 255, 255, 0.80)',
            borderColor: isDark
              ? 'rgba(255, 255, 255, 0.10)'
              : 'rgba(25, 45, 36, 0.08)',
          },
          glassCardStyle,
        ]}
      >
        <View style={styles.miniCoverWrap}>
          {coverUri ? (
            <Image
              source={{ uri: coverUri }}
              style={styles.miniCoverImage}
              resizeMode="cover"
            />
          ) : (
            <View
              style={[
                styles.miniCoverFallback,
                { backgroundColor: miniCoverBg },
              ]}
            >
              <View style={styles.miniCoverSpine} />
              <Text style={styles.miniCoverTitle} numberOfLines={2}>
                {model.coverShortLines.join('\n')}
              </Text>
            </View>
          )}
          <View
            style={[
              styles.miniLockBadge,
              {
                backgroundColor: isDark ? '#182420' : '#FFFDF9',
                borderColor: isDark
                  ? 'rgba(251, 191, 36, 0.42)'
                  : 'rgba(194, 103, 40, 0.34)',
                ...(Platform.OS === 'web'
                  ? ({
                      boxShadow: isDark
                        ? '0 2px 6px rgba(0, 0, 0, 0.45)'
                        : '0 2px 6px rgba(24, 38, 32, 0.14)',
                    } as unknown as ViewStyle)
                  : {}),
              },
            ]}
          >
            <Animated.View style={{ opacity: lockPulse }}>
              <LockIcon size={10} color={warm} strokeWidth={2.2} />
            </Animated.View>
          </View>
        </View>

        <View style={styles.bookCopy}>
          <View style={styles.bookTitleRow}>
            <Text
              style={[styles.bookTitle, { color: palette.ink }]}
              numberOfLines={1}
            >
              {model.displayBookTitle}
            </Text>
            <View style={[styles.localPill, { backgroundColor: warmSoft }]}>
              <Text style={[styles.localPillText, { color: warm }, WEB_NOWRAP_STYLE]}>
                仅本机
              </Text>
            </View>
          </View>
          <Text
            style={[styles.chapterTitle, { color: palette.muted }]}
            numberOfLines={2}
          >
            {model.displayChapterTitle}
          </Text>
        </View>
      </View>

      {/* 2. 双选范围冰玻卡片（仅开放本节 vs 开放整本书） */}
      <View
        style={styles.scopeGrid}
        accessibilityRole="radiogroup"
        accessibilityLabel="选择 AI 授权范围"
      >
        {/* 左卡：仅开放本节（默认最小权限） */}
        <Animated.View
          {...webRevealAttr}
          style={[
            styles.scopeCell,
            Platform.OS === 'web'
              ? ({ animationDelay: '55ms' } as unknown as ViewStyle)
              : { transform: [{ scale: nativeCardScaleSection }] },
          ]}
        >
          <Pressable
            testID="consent-scope-section"
            onPress={() => handleSelectScope('section')}
            disabled={granting}
            accessibilityRole="radio"
            accessibilityState={{
              selected: effectiveScope === 'section',
              checked: effectiveScope === 'section',
              disabled: granting,
            }}
            accessibilityLabel="仅开放本节，最小范围"
            {...webScopeCardAttr}
            style={[
              styles.scopeCard,
              {
                backgroundColor:
                  effectiveScope === 'section'
                    ? isDark
                      ? 'rgba(71, 209, 158, 0.12)'
                      : 'rgba(25, 94, 71, 0.075)'
                    : isDark
                      ? 'rgba(255, 255, 255, 0.042)'
                      : 'rgba(255, 255, 255, 0.72)',
                borderColor:
                  effectiveScope === 'section'
                    ? pine
                    : isDark
                      ? 'rgba(255, 255, 255, 0.095)'
                      : 'rgba(25, 45, 36, 0.08)',
              },
              effectiveScope === 'section' ? activeScopeShadow : glassCardStyle,
              WEB_NO_OUTLINE_STYLE,
            ]}
          >
            <View style={styles.scopeCardHead}>
              <View
                style={[
                  styles.scopeBadge,
                  {
                    backgroundColor:
                      effectiveScope === 'section' ? pineSoft : neutralPillBg,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.scopeBadgeText,
                    {
                      color:
                        effectiveScope === 'section' ? pine : palette.muted,
                    },
                    WEB_NOWRAP_STYLE,
                  ]}
                >
                  最小范围
                </Text>
              </View>
              <View
                key={`sec-chk-${effectiveScope === 'section' ? 'on' : 'off'}`}
                {...(effectiveScope === 'section' ? webCheckAttr : {})}
                style={[
                  styles.radioDot,
                  effectiveScope === 'section'
                    ? { backgroundColor: pine, borderColor: pine }
                    : { borderColor: palette.subtle },
                ]}
              >
                {effectiveScope === 'section' ? (
                  <CheckIcon size={10.5} color={pineBtnText} strokeWidth={2.8} />
                ) : null}
              </View>
            </View>
            <Text style={[styles.scopeTitle, { color: palette.ink }]}>
              仅开放本节
            </Text>
            <Text
              style={[
                styles.scopeDesc,
                { color: palette.muted },
                Platform.OS === 'web'
                  ? ({ textWrap: 'balance' } as unknown as TextStyle)
                  : null,
              ]}
            >
              仅本节参与对话，其余章节仍锁本机
            </Text>
          </Pressable>
        </Animated.View>

        {/* 右卡：开放整本书（仅当整书含多节且有未解锁节时呈现） */}
        {model.canGrantWholeBook ? (
          <Animated.View
            {...webRevealAttr}
            style={[
              styles.scopeCell,
              Platform.OS === 'web'
                ? ({ animationDelay: '105ms' } as unknown as ViewStyle)
                : { transform: [{ scale: nativeCardScaleBook }] },
            ]}
          >
            <Pressable
              testID="consent-scope-book"
              onPress={() => handleSelectScope('book')}
              disabled={granting}
              accessibilityRole="radio"
              accessibilityState={{
                selected: effectiveScope === 'book',
                checked: effectiveScope === 'book',
                disabled: granting,
              }}
              accessibilityLabel={`开放整本书，${model.bookCountBadge}`}
              {...webScopeCardAttr}
              style={[
                styles.scopeCard,
                {
                  backgroundColor:
                    effectiveScope === 'book'
                      ? isDark
                        ? 'rgba(71, 209, 158, 0.12)'
                        : 'rgba(25, 94, 71, 0.075)'
                      : isDark
                        ? 'rgba(255, 255, 255, 0.042)'
                        : 'rgba(255, 255, 255, 0.72)',
                  borderColor:
                    effectiveScope === 'book'
                      ? pine
                      : isDark
                        ? 'rgba(255, 255, 255, 0.095)'
                        : 'rgba(25, 45, 36, 0.08)',
                },
                effectiveScope === 'book' ? activeScopeShadow : glassCardStyle,
                WEB_NO_OUTLINE_STYLE,
              ]}
            >
              <View style={styles.scopeCardHead}>
                <View
                  style={[
                    styles.scopeBadge,
                    {
                      backgroundColor:
                        effectiveScope === 'book' ? pineSoft : neutralPillBg,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.scopeBadgeText,
                      {
                        color:
                          effectiveScope === 'book' ? pine : palette.muted,
                      },
                      WEB_NOWRAP_STYLE,
                    ]}
                  >
                    {model.bookCountBadge}
                  </Text>
                </View>
                <View
                  key={`book-chk-${effectiveScope === 'book' ? 'on' : 'off'}`}
                  {...(effectiveScope === 'book' ? webCheckAttr : {})}
                  style={[
                    styles.radioDot,
                    effectiveScope === 'book'
                      ? { backgroundColor: pine, borderColor: pine }
                      : { borderColor: palette.subtle },
                  ]}
                >
                  {effectiveScope === 'book' ? (
                    <CheckIcon size={10.5} color={pineBtnText} strokeWidth={2.8} />
                  ) : null}
                </View>
              </View>
              <Text style={[styles.scopeTitle, { color: palette.ink }]}>
                开放整本书
              </Text>
              <Text
                style={[
                  styles.scopeDesc,
                  { color: palette.muted },
                  Platform.OS === 'web'
                    ? ({ textWrap: 'balance' } as unknown as TextStyle)
                    : null,
                ]}
              >
                畅聊全书跨章内容，不再反复确认
              </Text>
            </Pressable>
          </Animated.View>
        ) : null}
      </View>

      {/* 3. 安心提示 + 单一发光主按钮 + 轻量换书文字出口 */}
      <View
        {...webRevealAttr}
        style={[
          styles.footerBlock,
          Platform.OS === 'web'
            ? ({ animationDelay: '140ms' } as unknown as ViewStyle)
            : null,
        ]}
      >
        <View style={styles.reassuranceRow}>
          <LockIcon size={12} color={palette.subtle} strokeWidth={2} />
          <Text style={[styles.reassuranceText, { color: palette.subtle }]}>
            随时可在阅读页一键改回「仅本机」
          </Text>
        </View>

        <Pressable
          testID="consent-confirm-btn"
          onPress={handleConfirm}
          disabled={granting}
          hitSlop={resolveTouchHitSlop(44)}
          accessibilityRole="button"
          accessibilityLabel={primaryCtaLabel}
          {...webPrimaryCtaAttr}
          style={({ pressed }) => [
            styles.primaryBtn,
            {
              backgroundColor: pine,
              ...(Platform.OS === 'web'
                ? ({ boxShadow: `0 6px 18px ${pineGlow}` } as unknown as ViewStyle)
                : {}),
            },
            WEB_NO_OUTLINE_STYLE,
            granting && { opacity: 0.78 },
            pressed && styles.pressed,
          ]}
        >
          {granting ? (
            <ActivityIndicator size="small" color={pineBtnText} />
          ) : null}
          <View key={primaryCtaLabel} {...webLabelAttr}>
            <Text style={[styles.primaryBtnText, { color: pineBtnText }, WEB_NOWRAP_STYLE]}>
              {primaryCtaLabel}
            </Text>
          </View>
        </Pressable>

        <Pressable
          testID="consent-switch-book-btn"
          onPress={onSwitchBook}
          disabled={granting}
          hitSlop={resolveTouchHitSlop(36)}
          accessibilityRole="button"
          accessibilityLabel="保持仅本机，换一本书"
          style={({ pressed }) => [
            styles.switchBookBtn,
            WEB_NO_OUTLINE_STYLE,
            pressed && styles.pressed,
          ]}
        >
          <Text style={[styles.switchBookText, { color: palette.muted }]}>
            保持仅本机，换一本书
          </Text>
          <ChevronIcon size={13} color={palette.muted} />
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    gap: 14,
    paddingBottom: 8,
  },
  bookCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 13,
    padding: 12,
    borderRadius: 18,
    borderWidth: 1,
  },
  miniCoverWrap: {
    position: 'relative',
    width: 38,
    height: 50,
    flexShrink: 0,
  },
  miniCoverImage: {
    width: 38,
    height: 50,
    borderRadius: 8,
  },
  miniCoverFallback: {
    width: 38,
    height: 50,
    borderRadius: 8,
    paddingLeft: 8,
    paddingRight: 4,
    paddingVertical: 6,
    justifyContent: 'flex-start',
    overflow: 'hidden',
  },
  miniCoverSpine: {
    position: 'absolute',
    left: 4,
    top: 4,
    bottom: 4,
    width: 2,
    borderRadius: 1,
    backgroundColor: 'rgba(255, 255, 255, 0.24)',
  },
  miniCoverTitle: {
    color: '#F5FAF7',
    fontSize: 8.5,
    fontWeight: '800',
    lineHeight: 11,
  },
  miniLockBadge: {
    position: 'absolute',
    right: -4,
    bottom: -4,
    width: 19,
    height: 19,
    borderRadius: 9.5,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bookCopy: {
    flex: 1,
    minWidth: 0,
    gap: 4,
  },
  bookTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  bookTitle: {
    fontFamily: DAWN_SERIF,
    fontSize: 15.5,
    fontWeight: '800',
    flexShrink: 1,
  },
  localPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: radius.pill,
    flexShrink: 0,
  },
  localPillText: {
    fontSize: 10.5,
    fontWeight: '700',
    lineHeight: 13,
  },
  chapterTitle: {
    fontSize: 12.5,
    lineHeight: 18,
  },
  scopeGrid: {
    flexDirection: 'row',
    gap: 10,
  },
  scopeCell: {
    flex: 1,
    minWidth: 0,
  },
  scopeCard: {
    flex: 1,
    borderRadius: 18,
    borderWidth: 1.5,
    padding: 13,
    gap: 7,
  },
  scopeCardHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
    marginBottom: 2,
  },
  scopeBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: radius.pill,
    flexShrink: 1,
  },
  scopeBadgeText: {
    fontSize: 10.5,
    fontWeight: '700',
    lineHeight: 13,
  },
  radioDot: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  scopeTitle: {
    fontSize: 14,
    fontWeight: '800',
    lineHeight: 19,
  },
  scopeDesc: {
    fontSize: 11.5,
    lineHeight: 17,
  },
  footerBlock: {
    gap: 10,
    paddingTop: 2,
  },
  reassuranceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  reassuranceText: {
    fontSize: 11.5,
    fontWeight: '500',
  },
  primaryBtn: {
    height: 46,
    borderRadius: radius.pill,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 18,
  },
  primaryBtnText: {
    fontSize: 14.5,
    fontWeight: '800',
    letterSpacing: 0.1,
  },
  switchBookBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    minHeight: 36,
    paddingVertical: 4,
  },
  switchBookText: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  pressed: {
    opacity: 0.8,
  },
});
