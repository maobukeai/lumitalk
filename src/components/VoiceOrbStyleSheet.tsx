import { useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { VOICE_ORB_STYLES, type VoiceOrbStyle } from '../domain/types';
import { resolveTouchHitSlop } from '../theme/tokens';
import { CheckIcon } from './Icons';
import { SheetModal, useReduceMotion, useResponsiveLayout } from './ScreenShell';
import { useAppTheme } from './useAppTheme';
import { VoiceOrb } from './VoiceOrb';

export const VOICE_ORB_STYLE_LABELS: Record<VoiceOrbStyle, string> = {
  sunset: '日落星环',
  tide: '碧波回声',
  sunny: '小晴伴读',
};

const PHASES = [
  ['idle', '待机'],
  ['listening', '倾听'],
  ['thinking', '思考'],
  ['speaking', '说话'],
] as const;

interface Props {
  value: VoiceOrbStyle;
  onSelect: (style: VoiceOrbStyle) => void;
  onClose: () => void;
}

export function VoiceOrbStyleSheet({ value, onSelect, onClose }: Props) {
  const { palette, isDark } = useAppTheme();
  const [phase, setPhase] = useState<(typeof PHASES)[number][0]>('idle');
  const reduceMotion = useReduceMotion();
  const { height, width } = useResponsiveLayout();
  // Leave room for the sheet padding, gaps between cards and the outer rings.
  const available = Math.max(140, width - 36);
  const cardWidth = (available - 16) / VOICE_ORB_STYLES.length;
  const diameter = Math.floor(Math.min(178, (available - 20) / 1.75, Math.max(94, height * 0.225)));
  const thumbnail = Math.floor(Math.min(64, (cardWidth - 8) / 1.75));
  const checkBg = isDark ? '#18755A' : palette.pine;
  const cardLiftProps = Platform.OS === 'web' ? ({ dataSet: { cardLift: '1' } } as object) : null;
  const glassShadow = Platform.OS === 'web'
    ? ({
        boxShadow: isDark
          ? '0 10px 26px rgba(0, 0, 0, 0.34), inset 0 1px 0 rgba(255, 255, 255, 0.14)'
          : '0 4px 16px rgba(25, 74, 59, 0.05), inset 0 1px 0 rgba(255, 255, 255, 0.86)',
      } as object)
    : null;

  return (
    <SheetModal visible title="语音球样式" subtitle="选中后自动保存，预览不使用麦克风。" onClose={onClose}>
      <View style={[
        s.preview,
        {
          backgroundColor: palette.surfaceSubtle,
          borderColor: palette.hairline,
        },
        glassShadow,
      ]}>
        <View pointerEvents="none">
          <VoiceOrb
            orbStyle={value}
            state={phase}
            diameter={diameter}
            reduceMotion={reduceMotion}
            statusLabel=""
            accessibilityLabel={`${VOICE_ORB_STYLE_LABELS[value]}预览`}
          />
        </View>
        <View
          style={[
            s.phases,
            {
              backgroundColor: isDark ? 'rgba(10, 12, 18, 0.72)' : 'rgba(25, 74, 59, 0.07)',
              borderColor: palette.hairline,
            },
          ]}
          accessibilityRole="tablist"
          accessibilityLabel="预览状态"
        >
          {PHASES.map(([state, label]) => {
            const active = state === phase;
            return (
              <Pressable
                key={state}
                accessibilityRole="tab"
                aria-selected={active}
                hitSlop={resolveTouchHitSlop(40)}
                onPress={() => setPhase(state)}
                style={({ pressed }) => [
                  s.phase,
                  active && {
                    backgroundColor: isDark ? palette.surfaceElevated : palette.surface,
                    borderColor: palette.hairline,
                    borderWidth: 1,
                  },
                  pressed && s.pressed,
                ]}
              >
                <Text style={[s.phaseText, { color: active ? palette.pine : palette.muted }, active && s.activeText]}>
                  {label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      <View style={s.options} accessibilityRole="radiogroup" accessibilityLabel="语音球样式">
        {VOICE_ORB_STYLES.map((style, index) => {
          const selected = style === value;
          return (
            <Pressable
              key={style}
              {...cardLiftProps}
              accessibilityRole="radio"
              accessibilityLabel={VOICE_ORB_STYLE_LABELS[style]}
              aria-checked={selected}
              onPress={() => { if (!selected) onSelect(style); }}
              style={({ pressed }) => [
                s.option,
                {
                  borderColor: selected ? palette.pineBorder : palette.hairline,
                  backgroundColor: selected ? palette.pineSoft : palette.surfaceTranslucent,
                },
                glassShadow,
                pressed && s.pressed,
              ]}
            >
              <View style={s.optionTop} aria-hidden>
                <Text style={[s.letter, { color: selected ? palette.pine : palette.muted }, selected && s.activeText]}>
                  {'ABC'[index]}
                </Text>
                <View style={[
                  s.indicator,
                  { borderColor: selected ? checkBg : palette.hairlineStrong },
                  selected && { backgroundColor: checkBg },
                ]}>
                  {selected && <CheckIcon size={12} strokeWidth={3} color="#FFFFFF" />}
                </View>
              </View>
              <View pointerEvents="none" aria-hidden>
                <VoiceOrb state="idle" diameter={thumbnail} orbStyle={style} reduceMotion statusLabel="" />
              </View>
              <Text style={[s.name, { color: selected ? palette.pine : palette.ink }, selected && s.activeText]}>
                {VOICE_ORB_STYLE_LABELS[style]}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </SheetModal>
  );
}

const s = StyleSheet.create({
  preview: {
    borderRadius: 20,
    borderWidth: 1,
    overflow: 'hidden',
    paddingTop: 8,
    paddingBottom: 16,
  },
  phases: {
    alignSelf: 'center',
    flexDirection: 'row',
    width: '92%',
    maxWidth: 336,
    padding: 4,
    borderRadius: 24,
    borderWidth: 1,
    gap: 4,
  },
  phase: { flex: 1, minHeight: 40, justifyContent: 'center', alignItems: 'center', borderRadius: 20 },
  phaseText: { fontSize: 13, fontWeight: '600' },
  options: { flexDirection: 'row', marginTop: 16, gap: 10 },
  option: {
    flex: 1,
    paddingTop: 10,
    paddingBottom: 12,
    borderRadius: 18,
    borderWidth: 1,
  },
  optionTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 10,
  },
  letter: { fontSize: 12, fontWeight: '600' },
  indicator: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  name: { fontSize: 13, fontWeight: '600', textAlign: 'center' },
  activeText: { fontWeight: '700' },
  pressed: { opacity: 0.76 },
});
