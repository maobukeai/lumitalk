import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { VOICE_ORB_STYLES, type VoiceOrbStyle } from '../domain/types';
import { CheckIcon } from './Icons';
import { SheetModal, useReduceMotion, useResponsiveLayout } from './ScreenShell';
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
  const [phase, setPhase] = useState<(typeof PHASES)[number][0]>('idle');
  const reduceMotion = useReduceMotion();
  const { height, width } = useResponsiveLayout();
  // Leave room for the sheet padding, gaps between cards and the outer rings.
  const available = Math.max(140, width - 36);
  const cardWidth = (available - 16) / VOICE_ORB_STYLES.length;
  const diameter = Math.floor(Math.min(178, (available - 20) / 1.75, Math.max(94, height * 0.225)));
  const thumbnail = Math.floor(Math.min(64, (cardWidth - 8) / 1.75));

  return (
    <SheetModal visible title="语音球样式" subtitle="选中后自动保存，预览不使用麦克风。" onClose={onClose}>
      <View style={s.preview}>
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
        <View style={s.phases} accessibilityRole="tablist" accessibilityLabel="预览状态">
          {PHASES.map(([state, label]) => (
            <Pressable
              key={state}
              accessibilityRole="tab"
              aria-selected={state === phase}
              onPress={() => setPhase(state)}
              style={({ pressed }) => [s.phase, state === phase && s.activePhase, pressed && s.pressed]}
            >
              <Text style={[s.phaseText, state === phase && s.activeText]}>{label}</Text>
            </Pressable>
          ))}
        </View>
      </View>

      <View style={s.options} accessibilityRole="radiogroup" accessibilityLabel="语音球样式">
        {VOICE_ORB_STYLES.map((style, index) => {
          const selected = style === value;
          return (
            <Pressable
              key={style}
              accessibilityRole="radio"
              accessibilityLabel={VOICE_ORB_STYLE_LABELS[style]}
              aria-checked={selected}
              onPress={() => { if (!selected) onSelect(style); }}
              style={({ pressed }) => [s.option, selected && s.activeOption, pressed && s.pressed]}
            >
              <View style={s.optionTop} aria-hidden>
                <Text style={[s.letter, selected && s.activeText]}>{'ABC'[index]}</Text>
                <View style={[s.indicator, selected && s.checked]}>
                  {selected && <CheckIcon size={12} strokeWidth={3} color="#FFFFFF" />}
                </View>
              </View>
              <View pointerEvents="none" aria-hidden>
                <VoiceOrb state="idle" diameter={thumbnail} orbStyle={style} reduceMotion statusLabel="" />
              </View>
              <Text style={[s.name, selected && s.activeText]}>{VOICE_ORB_STYLE_LABELS[style]}</Text>
            </Pressable>
          );
        })}
      </View>
    </SheetModal>
  );
}

const s = StyleSheet.create({
  preview: {
    backgroundColor: '#FAF8F4', borderRadius: 20, overflow: 'hidden',
    paddingTop: 4, paddingBottom: 12,
  },
  phases: {
    alignSelf: 'center', flexDirection: 'row', backgroundColor: '#EDEDE7',
    width: '92%', maxWidth: 330, padding: 3, borderRadius: 24,
  },
  phase: { flex: 1, minHeight: 40, justifyContent: 'center', alignItems: 'center', borderRadius: 20 },
  activePhase: { backgroundColor: '#FFFFFF' },
  phaseText: { fontSize: 13, fontWeight: '500', color: '#58665F' },
  options: { flexDirection: 'row', marginTop: 14, gap: 8 },
  option: {
    flex: 1, paddingTop: 9, paddingBottom: 12, borderRadius: 16,
    borderWidth: 1, borderColor: '#E4E5DF', backgroundColor: '#FFFFFF',
  },
  activeOption: { backgroundColor: '#EFF7F2', borderColor: '#1E5A43' },
  optionTop: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 10,
  },
  letter: { fontSize: 12, color: '#626F67', fontWeight: '600' },
  indicator: {
    width: 17, height: 17, borderRadius: 9, borderWidth: 1, borderColor: '#BFCBC4',
    alignItems: 'center', justifyContent: 'center',
  },
  checked: { borderColor: '#1E5A43', backgroundColor: '#1E5A43' },
  name: { fontSize: 13, fontWeight: '500', textAlign: 'center', color: '#36423C' },
  activeText: { fontWeight: '700', color: '#1E5A43' },
  pressed: { opacity: 0.76 },
});
