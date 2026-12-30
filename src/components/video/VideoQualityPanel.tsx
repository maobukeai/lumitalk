import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { SwitchControl } from '../SwitchIndicator';
import { canEnhanceVideo, useAnimeUpscale, useVideoEnhancement } from './useVideoEnhancement';
import { formatDeclaredBitrate, selectedQualityChoice } from './videoQuality';
import type { VideoPlayerDisplayControls } from './videoPlayerTypes';

interface Props {
  controls: Pick<VideoPlayerDisplayControls, 'ready' | 'resolution' | 'quality' | 'mediaFormat' | 'enhancementStatus'> | null;
  preference: string;
  onSelect: (id: string) => void;
  dark?: boolean;
  savedLabel?: string;
  local?: boolean;
  onSwitchSource?: () => void;
}

/** Shared by the movie popover, mobile sheet and short-drama drawer. */
export function VideoQualityPanel({ controls, preference, onSelect, dark = true, savedLabel, local, onSwitchSource }: Props) {
  const [enhanced, setEnhanced] = useVideoEnhancement();
  const [anime, setAnime] = useAnimeUpscale();
  const supportsEnhancement = canEnhanceVideo();
  const { resolution, quality } = controls ?? {};
  const bitrate = formatDeclaredBitrate(quality?.bitrate);
  const choices = quality?.choices ?? [];
  const selected = selectedQualityChoice(choices, preference)?.id ?? 'auto';
  const limit = quality?.mode === 'limit';
  const accent = dark ? '#7DF3C5' : '#126648';
  const ink = dark ? '#F5FBF9' : '#182A24';
  const muted = dark ? '#C3D0CE' : '#536760';
  const border = dark ? 'rgba(255,255,255,0.16)' : 'rgba(20,57,43,0.15)';
  const selectedBg = dark ? 'rgba(61,220,154,0.17)' : 'rgba(30,168,119,0.12)';
  return (
    <View style={styles.panel} testID="video-quality-panel">
      <View style={styles.header}>
        <Text style={[styles.title, { color: ink }]}>
          {quality?.sourceSizeOnly ? '片源' : '当前画面'} · {resolution
            ? `${resolution.width} × ${resolution.height}`
            : controls?.ready ? '尺寸未知' : '读取中'}
        </Text>
        {bitrate ? <Text style={[styles.note, { color: muted }]}>标称 {bitrate}</Text> : null}
      </View>
      {onSwitchSource ? (
        <Pressable accessibilityRole="button" testID="video-switch-saved-source" onPress={onSwitchSource}
          style={({ pressed }) => [styles.source, { borderColor: border }, pressed && styles.pressed]}>
          <Text style={[styles.note, styles.flex, { color: muted }]}>
            {local ? '本机播放' : '在线播放'}{savedLabel ? ` · 下载版 ${savedLabel}` : ''}
          </Text>
          <Text style={[styles.action, { color: accent }]}>{local ? '切到在线' : '切到本机'}</Text>
        </Pressable>
      ) : null}
      {choices.length > 1 ? (
        <>
          <View style={styles.options}>
            {[{ id: 'auto', label: '自动' }, ...choices.map(choice => {
              const name = choice.id === 'highest' ? (limit ? '最高上限' : '高画质') : '';
              const detail = limit ? '' : [
                formatDeclaredBitrate(choice.bitrate), choice.codec,
                choice.frameRate ? `${+choice.frameRate.toFixed(2)} fps` : '',
              ].filter(Boolean).join(' · ');
              return { id: choice.id, label: [name, `${choice.width}×${choice.height}`].filter(Boolean).join(' · '), detail };
            })].map(option => {
              const active = selected === option.id;
              return (
                <Pressable key={option.id} accessibilityRole="button" accessibilityState={{ selected: active }}
                  testID={`video-quality-${option.id}`} onPress={() => onSelect(option.id)}
                  style={({ pressed }) => [styles.choice, { borderColor: active ? accent : border,
                    backgroundColor: active ? selectedBg : 'transparent' }, pressed && styles.pressed]}>
                  <Text style={[styles.action, { color: active ? accent : ink }]}>{option.label}</Text>
                  {'detail' in option && option.detail ? <Text style={[styles.detail, { color: muted }]}>{option.detail}</Text> : null}
                </Pressable>
              );
            })}
          </View>
          <Text style={[styles.note, { color: muted }]}>
            {limit ? (Platform.OS === 'ios' ? '自动不限分辨率。手选为建议上限，系统会按网络调整。' :
              '自动不限分辨率。手选设定分辨率上限，网络慢时仍可降档。') :
              '自动随网速调整。手选档位会在后续分片生效。'}
          </Text>
        </>
      ) : controls?.ready ? (
        <Text style={[styles.note, { color: muted }]}>
          {local ? '本机文件只含下载时的画质。' : controls.mediaFormat === 'progressive' || choices.length === 1
            ? '当前线路只有一个画质档位。' : '播放器未提供可手选的画质档位。'}
        </Text>
      ) : null}
      {supportsEnhancement ? (
        <View style={[styles.enhance, { borderTopColor: border }]}>
          <View style={styles.flex}>
            <Text style={[styles.title, { color: ink }]}>清晰增强</Text>
            <Text style={[styles.note, { color: muted }]}>{enhanced
              ? controls?.enhancementStatus || '播放稳定后按需增强'
              : '已关闭 · 使用原画'}</Text>
          </View>
          <SwitchControl accessibilityLabel="清晰增强" testID="video-quality-enhance" value={enhanced}
            trackColor={{ true: '#1FB97D' }} onValueChange={setEnhanced} />
        </View>
      ) : null}
      {supportsEnhancement && Platform.OS === 'web' && enhanced ? (
        <View style={[styles.enhance, { borderTopColor: border }]}>
          <View style={styles.flex}>
            <Text style={[styles.title, { color: ink }]}>动漫超分</Text>
            <Text style={[styles.note, { color: muted }]}>适合动画 / 漫剧，放大时生效</Text>
          </View>
          <SwitchControl accessibilityLabel="动漫超分" testID="video-quality-anime" value={anime}
            trackColor={{ true: '#1FB97D' }} onValueChange={setAnime} />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { gap: 9, paddingVertical: 8, paddingHorizontal: 5 },
  header: { flexDirection: 'row', flexWrap: 'wrap', gap: 4, alignItems: 'center', justifyContent: 'space-between' },
  title: { fontSize: 14, lineHeight: 21, fontWeight: '700' },
  note: { fontSize: 12, lineHeight: 18 },
  action: { fontSize: 13, fontWeight: '600', lineHeight: 18 },
  detail: { fontSize: 11, lineHeight: 16 },
  options: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  choice: { minHeight: 40, flexGrow: 1, justifyContent: 'center', alignItems: 'center', borderWidth: 1,
    borderRadius: 11, paddingHorizontal: 10, paddingVertical: 6, maxWidth: '100%' },
  source: { flexDirection: 'row', gap: 8, padding: 9, minHeight: 42, alignItems: 'center', borderWidth: 1, borderRadius: 11 },
  enhance: { flexDirection: 'row', gap: 8, alignItems: 'center', paddingTop: 7, borderTopWidth: StyleSheet.hairlineWidth },
  flex: { flex: 1, minWidth: 0 },
  pressed: { opacity: 0.7 },
});
