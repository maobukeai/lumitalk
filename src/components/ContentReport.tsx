import { useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import Constants from 'expo-constants';
import appConfig from '../../app.json';
import * as WebBrowser from 'expo-web-browser';
import {
  contentReportDraft, feedbackAreas, feedbackReasons, type FeedbackArea, type FeedbackReason,
} from '../platform/contentReport';
import { useAppStore } from '../state/useAppStore';
import { ChatIcon, ChevronIcon } from './Icons';
import { useAppTheme } from './useAppTheme';

export const appVersion = Constants.expoConfig?.version ?? appConfig.expo.version;

export async function openProjectPage(url: string) {
  if (Platform.OS === 'web') {
    window.open(url, '_blank', 'noopener,noreferrer');
    return;
  }
  await WebBrowser.openBrowserAsync(url, {
    toolbarColor: '#FBF8F3', controlsColor: '#135E4C', showTitle: true,
  });
}

type Props = { area?: FeedbackArea; tint?: string; expanded?: boolean };

export function ContentReport({ area: context, tint, expanded = false }: Props) {
  const { palette, isDark } = useAppTheme();
  const resolvedTint = tint ?? (isDark ? palette.muted : '#526B63');
  const [open, setOpen] = useState(expanded);
  const [area, setArea] = useState(context);
  const [reason, setReason] = useState<FeedbackReason>();
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const ready = !!area && !!reason && !busy;
  const preview = async () => {
    if (!area || !reason || busy) return;
    useAppStore.getState().stopReviewPlayback();
    setFailed(false);
    setBusy(true);
    try {
      await openProjectPage(contentReportDraft(area, reason, appVersion));
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  return <View>
    {!expanded && <Pressable accessibilityRole="button" accessibilityLabel="反馈 AI 内容"
      accessibilityState={{ expanded: open }} onPress={() => {
        if (!open) useAppStore.getState().stopReviewPlayback();
        setFailed(false);
        setReason(undefined);
        setOpen(!open);
      }} style={({ pressed }) => [s.toggle, pressed && s.pressed]}>
      <ChatIcon size={15} color={resolvedTint}/>
      <Text style={[s.link, { color: resolvedTint }]}>{open ? '收起反馈' : '反馈 AI 内容'}</Text>
    </Pressable>}
    {open && <View style={[s.card, { backgroundColor: isDark ? palette.surfaceSubtle : '#F2F5F1', borderColor: palette.hairline }]}>
      {!context && <>
        <Text style={[s.header, { color: palette.ink }]}>在哪个功能里遇到了问题？</Text>
        <View style={s.chips}>
          {(Object.keys(feedbackAreas) as FeedbackArea[]).map(k => (
            <Pressable key={k} accessibilityRole="radio" accessibilityState={{ checked: area === k }}
              style={[
                s.chip,
                {
                  backgroundColor: isDark ? palette.surfaceTranslucent : '#FFF',
                  borderColor: palette.hairline,
                },
                area === k && { backgroundColor: isDark ? '#18755A' : '#176651', borderColor: palette.pineBorder },
              ]} onPress={() => setArea(k)}>
              <Text style={[s.text, { color: isDark ? palette.ink : '#25483F' }, area === k && s.chosenText]}>{feedbackAreas[k]}</Text>
            </Pressable>
          ))}
        </View>
      </>}
      <Text style={[s.header, { color: palette.ink }]}>{context ? feedbackAreas[context] + ' · ' : ''}有什么问题？</Text>
      <View style={s.chips}>
        {feedbackReasons.map(item => (
          <Pressable key={item} accessibilityRole="radio" accessibilityState={{ checked: reason === item }}
            style={[
              s.chip,
              {
                backgroundColor: isDark ? palette.surfaceTranslucent : '#FFF',
                borderColor: palette.hairline,
              },
              reason === item && { backgroundColor: isDark ? '#18755A' : '#176651', borderColor: palette.pineBorder },
            ]} onPress={() => setReason(item)}>
            <Text style={[s.text, { color: isDark ? palette.ink : '#25483F' }, reason === item && s.chosenText]}>{item}</Text>
          </Pressable>
        ))}
      </View>
      <Text style={[s.note, { color: palette.muted }]}>只预填功能、类别和版本，不附对话、录音、书摘或密钥。需要登录 GitHub，提交后你的账号和反馈将公开。请勿填写个人信息。</Text>
      <Pressable accessibilityRole="link" accessibilityLabel="预览 GitHub 反馈草稿"
        accessibilityState={{disabled:!ready}} disabled={!ready} onPress={preview}
        style={({pressed}) => [s.submit, { backgroundColor: isDark ? '#18755A' : '#155E4D' }, !ready && { backgroundColor: isDark ? '#323B48' : '#6D7D76' }, pressed && s.pressed]}>
        <Text style={s.submitText}>{busy ? '正在打开…' : '预览 GitHub 草稿'}</Text>
        <ChevronIcon color="#FFF" size={15}/>
      </Pressable>
      {failed && <Text selectable accessibilityRole="alert" style={[s.note, { color: palette.muted }]}>浏览器未能打开。可前往 github.com/maobukeai/lumitalk/issues 反馈。</Text>}
    </View>}
  </View>;
}

const s = StyleSheet.create({
  toggle:{ minHeight:44, flexDirection:'row', alignSelf:'center', alignItems:'center', gap:6, paddingHorizontal:16 },
  link:{ fontSize:13, fontWeight:'600' },
  card:{ padding:16, borderRadius:18, borderWidth:1, gap:12 },
  header:{ fontSize:15, fontWeight:'600' },
  chips:{ flexDirection:'row', flexWrap:'wrap', gap:8 },
  chip:{ borderRadius:16, borderWidth:1, minHeight:44, justifyContent:'center', paddingHorizontal:14, paddingVertical:8 },
  text:{ fontSize:14, fontWeight:'500' },
  chosenText:{ color:'#FFF', fontWeight:'600' },
  note:{ fontSize:13, lineHeight:21 },
  submit:{ minHeight:46, borderRadius:16, flexDirection:'row', alignItems:'center', justifyContent:'center', gap:6 },
  submitText:{ color:'#FFF', fontSize:15, fontWeight:'600' },
  pressed:{ opacity:0.72 },
});
