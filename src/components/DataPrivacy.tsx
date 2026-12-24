import { useState } from 'react';
import { Platform, Pressable, StyleSheet, Switch, Text, TextInput, View, type ViewStyle } from 'react-native';
import { useAppStore } from '../state/useAppStore';
import { getAppRuntime } from '../bootstrap';
import { credentialStorageNotice } from '../platform/credentialStorage';
import { resolveTouchHitSlop } from '../theme/tokens';
import {
  ChatIcon,
  ChevronIcon,
  DownloadIcon,
  ExternalLinkIcon,
  GitHubIcon,
  LockIcon,
} from './Icons';
import { appVersion, ContentReport, openProjectPage } from './ContentReport';
import {
  APP_AUTHOR,
  getReleaseAssetForPlatform,
  GITHUB_REPO_URL,
  openExternalGitHubUrl,
} from '../platform/appUpdater';
import { isTauriDesktop } from '../platform/desktopRuntime';
import { runtimeLicenses } from '../content/runtimeLicenses';
import { privacyUrl, releasesUrl } from '../platform/contentReport';
import { SheetModal } from './ScreenShell';
import { useAppTheme } from './useAppTheme';

const practices = (credentialDescription: string) => [
  ['谁提供晴语', `晴语 LumiTalk 由 ${APP_AUTHOR} 创作，并在 GitHub 项目 maobukeai/lumitalk 开源维护。晴语没有云端账号，不接入广告或行为分析。可在项目 Issues 询问隐私问题，请勿公开个人资料。`],
  ['版本更新', '开启自动检查更新或手动检查更新时，应用会向 GitHub 公开 Releases 接口请求最新版本号和安装包链接，不上传任何学习记录、对话、书摘或密钥。'],
  ['通话和麦克风', '接通后，实时音频、场景和获准使用的书摘会发给语音服务，默认是 Google Gemini Live。自定义中转也会收到音频、文字和凭证，请只连接可信地址。静音暂停发送麦克风音频，挂断会关闭连接。'],
  ['文字与复盘', '你主动使用在线提炼、问答、建议或复盘时，相关文字会发给配置的文字服务。使用前请检查服务商、选中的内容和额度。请避免输入密码、联系方式或他人隐私。'],
  ['图书、漫画、影视与朗读', '连接在线书源、漫源、影视点播或 IPTV 直播源时，相应第三方服务器会收到目录、页图、媒体流和必要的访问凭证请求；18+ 来源默认隐藏，需主动开启筛选。导入本地电子书与 CBZ 漫画默认仅在本机解析与缓存。自选封面生成本机缩略图并随备份导出。选择在线朗读时，获准使用的朗读文字会发给所选语音服务；仅本机材料需安装离线音色。'],
  ['跟读与发音反馈', '跟读录音可在本机回听。选择 OpenAI 后，主动点「分析这次跟读」会将参考短句和本次最长 15 秒的录音经你配置的语音服务发送给 OpenAI。'],
  ['批注与记录', '语音检索是否使用个人批注，可在语音设置中选择。手账、阅读进度、漫画与影视观看历史、通话记录和录音存在本机。在「声音与朗读」中关闭「保存通话原声」，之后的通话只保留文字。自行导出的文件可能包含私密内容。'],
  ['连接凭证', credentialDescription],
  ['保存与删除', '学习数据留在本机，直到你清除、覆盖或移除应用数据。未加密的导出文件由你保管。清除本机记录不会删除已导出文件、服务商记录、密钥和书源连接。'],
  ['第三方服务', '连接会向所选服务发送网络请求，包括 IP 地址和必要的验证信息。请只使用可信的加密连接。服务商按各自政策处理和保存数据。请勿使用不宜外传的材料。'],
  ['内容反馈', '反馈由你主动发起。打开 GitHub 时仅预填功能、问题类别和版本。提交的反馈与 GitHub 账号会公开显示。'],
];

function formatShortCheckedTime(iso: string | null): string | null {
  if (!iso) return null;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return null;
  const mm = String(parsed.getMonth() + 1).padStart(2, '0');
  const dd = String(parsed.getDate()).padStart(2, '0');
  const hh = String(parsed.getHours()).padStart(2, '0');
  const min = String(parsed.getMinutes()).padStart(2, '0');
  return `${mm}-${dd} ${hh}:${min}`;
}

export function DataPrivacy({ onCleared }: { onCleared: () => void }) {
  const { palette, isDark } = useAppTheme();
  const webCardLiftAttr =
    Platform.OS === 'web' ? ({ dataSet: { cardLift: '1' } } as Record<string, unknown>) : {};
  const glassCardStyle: ViewStyle = {
    backgroundColor: isDark ? palette.surfaceTranslucent : '#FFFFFFEC',
    borderWidth: 1,
    borderColor: isDark ? palette.hairline : 'rgba(25, 74, 59, 0.08)',
    ...(isDark && Platform.OS === 'web'
      ? ({
          backdropFilter: 'blur(22px) saturate(160%)',
          WebkitBackdropFilter: 'blur(22px) saturate(160%)',
          boxShadow:
            '0 12px 30px rgba(0, 0, 0, 0.36), inset 0 1px 0 rgba(255, 255, 255, 0.14)',
        } as unknown as ViewStyle)
      : {}),
  };
  const pineColor = isDark ? palette.pine : '#16614F';
  const warmColor = isDark ? palette.warm : '#C05A2B';
  const dangerColor = isDark ? '#FF7B66' : '#A13D29';
  const reset = useAppStore(s => s.resetLearningData);
  const appRuntimeVersion = useAppStore(s => s.appRuntimeVersion);
  const autoCheckUpdates = useAppStore(s => s.autoCheckUpdates);
  const setAutoCheckUpdates = useAppStore(s => s.setAutoCheckUpdates);
  const updateCheckStatus = useAppStore(s => s.updateCheckStatus);
  const updateRelease = useAppStore(s => s.updateRelease);
  const updateErrorMessage = useAppStore(s => s.updateErrorMessage);
  const lastUpdateCheckedAt = useAppStore(s => s.lastUpdateCheckedAt);
  const checkForAppUpdate = useAppStore(s => s.checkForAppUpdate);
  const openUpdatePrompt = useAppStore(s => s.openUpdatePrompt);
  const [panel, setPanel] = useState<'details' | 'erase' | 'report' | 'licenses' | null>(null);
  const [license, setLicense] = useState<number | null>(null);
  const [confirmation, setConfirmation] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const visit = (url: string) => {
    setMessage('');
    void openProjectPage(url).catch(() => setMessage('浏览器暂时不可用，请稍后重试。'));
  };
  const visitGitHub = (url: string) => {
    setMessage('');
    void openExternalGitHubUrl(url).catch(() => setMessage('浏览器暂时不可用，请稍后重试。'));
  };
  const hasNewUpdate = updateCheckStatus === 'available' && updateRelease !== null;
  const isCheckingUpdate = updateCheckStatus === 'checking';
  const currentVersionLabel = appRuntimeVersion || appVersion;
  const targetUpdateLabel = hasNewUpdate
    ? getReleaseAssetForPlatform(
        updateRelease,
        isTauriDesktop()
          ? 'desktop-windows'
          : Platform.OS === 'android'
            ? 'android'
            : Platform.OS === 'ios'
              ? 'ios'
              : 'web'
      ).label
    : '';
  const checkedTimeLabel = formatShortCheckedTime(lastUpdateCheckedAt);
  const updateSubtitle = isCheckingUpdate
    ? '正在连接 GitHub 检查最新版本…'
    : hasNewUpdate
      ? `发现新版本 v${updateRelease.version}${targetUpdateLabel ? ` · ${targetUpdateLabel}` : ''}`
      : updateCheckStatus === 'up_to_date'
        ? `当前已是最新版${currentVersionLabel ? ` v${currentVersionLabel}` : ''}${checkedTimeLabel ? ` · ${checkedTimeLabel} 检查` : ''}`
        : updateCheckStatus === 'error' || updateCheckStatus === 'no_release'
          ? updateErrorMessage || '检查未完成，请稍后重试'
          : `${currentVersionLabel ? `当前版本 v${currentVersionLabel}` : '点击检查 GitHub 更新'}${checkedTimeLabel ? ` · 上次 ${checkedTimeLabel}` : ' · 点击检查 GitHub 更新'}`;
  const ready = confirmation.trim() === '清除' && !busy;
  const close = () => {
    if (busy) return;
    setLicense(null);
    setConfirmation('');
    setMessage('');
    setPanel(null);
  };
  const erase = async () => {
    if (!ready) return;
    setBusy(true);
    try {
      const outcome = await reset();
      if (outcome === 'cleared') {
        setConfirmation('');
        setMessage('');
        setPanel(null);
        onCleared();
      } else {
        setMessage(outcome === 'partial' ? '学习记录已移除，部分本机缓存未能清除。请重试。' : '清除未完成，请检查存储空间后重试。');
      }
    } catch {
      setMessage('清除未完成，请稍后重试。');
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <View {...webCardLiftAttr} style={[s.card, glassCardStyle]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={hasNewUpdate ? `发现新版本 v${updateRelease.version}，点击更新` : '检查 GitHub 更新'}
          onPress={() => {
            if (hasNewUpdate) {
              openUpdatePrompt();
            } else if (!isCheckingUpdate) {
              void checkForAppUpdate({ manual: true });
            }
          }}
          style={({ pressed }) => [s.row, pressed && s.pressed]}
        >
          <View
            style={[
              s.badge,
              { backgroundColor: hasNewUpdate ? palette.warmSoft : palette.pineSoft },
            ]}
          >
            <DownloadIcon size={19} color={hasNewUpdate ? warmColor : pineColor} />
          </View>
          <View style={s.copy}>
            <View style={s.titleRow}>
              <Text style={[s.title, { color: palette.ink }]}>
                {hasNewUpdate ? '发现新版本' : '检查更新'}
              </Text>
              {hasNewUpdate ? (
                <View style={[s.newPill, { backgroundColor: palette.warmSoft }]}>
                  <Text style={[s.newPillText, { color: warmColor }]}>v{updateRelease.version}</Text>
                </View>
              ) : null}
            </View>
            <Text style={[s.detail, { color: palette.muted }]} numberOfLines={2}>{updateSubtitle}</Text>
          </View>
          <Text style={[s.actionTag, { color: hasNewUpdate ? warmColor : pineColor }]}>
            {isCheckingUpdate ? '检查中' : hasNewUpdate ? '立即更新' : '检查'}
          </Text>
        </Pressable>
        {hasNewUpdate ? (
          <View style={s.recheckRow}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="重新检查更新"
              hitSlop={resolveTouchHitSlop(28)}
              onPress={() => void checkForAppUpdate({ manual: true })}
              style={({ pressed }) => [s.recheckBtn, pressed && s.pressed]}
            >
              <Text style={[s.recheckText, { color: palette.muted }]}>重新检查</Text>
            </Pressable>
          </View>
        ) : null}
        <View style={[s.row, s.divider, { borderColor: palette.hairline }]}>
          <View style={s.copy}>
            <Text style={[s.title, { color: palette.ink }]}>启动时自动检查更新</Text>
            <Text style={[s.detail, { color: palette.muted }]}>仅请求 GitHub 公开版本信息，不上传个人数据</Text>
          </View>
          <Switch
            accessibilityLabel="启动时自动检查更新"
            value={autoCheckUpdates}
            onValueChange={(next) => void setAutoCheckUpdates(next)}
            trackColor={{ false: isDark ? '#2E3645' : '#D5DDD8', true: isDark ? '#277C5D' : '#7EB9A1' }}
            thumbColor={autoCheckUpdates ? pineColor : isDark ? '#9BA6B6' : '#F4F6F5'}
          />
        </View>
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={`前往作者 ${APP_AUTHOR} 的 GitHub 项目主页`}
          onPress={() => visitGitHub(GITHUB_REPO_URL)}
          style={({ pressed }) => [s.row, s.divider, { borderColor: palette.hairline }, pressed && s.pressed]}
        >
          <View style={[s.badge, { backgroundColor: palette.surfaceSubtle }]}>
            <GitHubIcon size={19} color={palette.ink} />
          </View>
          <View style={s.copy}>
            <Text style={[s.title, { color: palette.ink }]}>晴语 LumiTalk · 作者 {APP_AUTHOR}</Text>
            <Text style={[s.detail, { color: palette.muted }]} numberOfLines={1}>github.com/maobukeai/lumitalk</Text>
          </View>
          <View style={s.extWrap}>
            <Text style={[s.linkText, { color: pineColor }]}>GitHub</Text>
            <ExternalLinkIcon size={14} color={pineColor} />
          </View>
        </Pressable>
      </View>
      <View {...webCardLiftAttr} style={[s.card, glassCardStyle]}>
        <Pressable accessibilityRole="button" accessibilityLabel="查看隐私政策" onPress={() => setPanel('details')}
          style={({pressed}) => [s.row, pressed && s.pressed]}>
          <View style={[s.badge, { backgroundColor: palette.pineSoft }]}><LockIcon size={19} color={pineColor} /></View>
          <View style={s.copy}>
            <Text style={[s.title, { color: palette.ink }]}>隐私政策</Text>
            <Text style={[s.detail, { color: palette.muted }]}>语音、书籍和密钥如何使用</Text>
          </View>
          <ChevronIcon size={16} color={palette.subtle}/>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="反馈 AI 内容" onPress={() => setPanel('report')}
          style={({pressed}) => [s.row, s.erase, { borderColor: palette.hairline }, pressed && s.pressed]}>
          <View style={[s.badge, { backgroundColor: palette.warmSoft }]}><ChatIcon size={19} color={warmColor}/></View>
          <View style={s.copy}>
            <Text style={[s.title, { color: palette.ink }]}>反馈 AI 内容</Text>
            <Text style={[s.detail, { color: palette.muted }]}>标记不当、危险或失实的回复</Text>
          </View>
          <ChevronIcon size={16} color={palette.subtle}/>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="清除本机学习记录" onPress={() => setPanel('erase')}
          style={({pressed}) => [s.row, s.erase, { borderColor: palette.hairline }, pressed && s.pressed]}>
          <Text style={[s.destructive, { color: dangerColor }]}>清除本机学习记录</Text>
          <ChevronIcon size={15} color={dangerColor}/>
        </Pressable>
      </View>
      <View style={s.footer}>
        <Text selectable style={[s.detail, { color: palette.muted }]}>晴语 {currentVersionLabel ? 'v' + currentVersionLabel : ''} · 作者 {APP_AUTHOR}</Text>
        <View style={s.footerLinks}>
          <Pressable accessibilityRole="button" accessibilityLabel="查看第三方许可" onPress={() => setPanel('licenses')} style={s.link}>
            <Text style={[s.linkText, { color: pineColor }]}>第三方许可</Text>
          </Pressable>
          <Pressable accessibilityRole="link" accessibilityLabel="前往 GitHub 仓库主页" onPress={() => visitGitHub(GITHUB_REPO_URL)} style={s.link}>
            <Text style={[s.linkText, { color: pineColor }]}>GitHub 主页</Text>
          </Pressable>
          <Pressable accessibilityRole="link" accessibilityLabel="在 GitHub 查看版本更新" onPress={() => visitGitHub(releasesUrl)} style={s.link}>
            <Text style={[s.linkText, { color: pineColor }]}>发布页</Text><ChevronIcon size={14} color={pineColor}/>
          </Pressable>
        </View>
        {panel === null && !!message && <Text accessibilityRole="alert" style={[s.destructive, { color: dangerColor }]}>{message}</Text>}
      </View>
      <SheetModal visible={panel === 'licenses'} title="第三方许可" onClose={close}
        subtitle="感谢这些开源项目。点开条目查看包名、版本和许可原文。">
        {panel === 'licenses' && runtimeLicenses.map(({ names, text }, i) => {
          const open = license === i;
          const first = names[0]?.replace(/@[^@]+$/, '');
          const label = names.length > 1 ? first + ' 等 ' + names.length + ' 项' : first;
          return <View key={names.join('-')} style={[s.license, { borderBottomColor: palette.hairline }]}>
            <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }}
              onPress={() => setLicense(open ? null : i)} style={s.row}>
              <Text style={[s.title, s.copy, { color: palette.ink }]}>{label}</Text>
              <Text style={[s.linkText, { color: pineColor }]}>{open ? '收起' : '查看'}</Text>
            </Pressable>
            {open && <View style={s.section}>
              <Text selectable style={[s.detail, { color: palette.muted }]}>{names.join('  ·  ')}</Text>
              <Text selectable style={[s.body, { color: palette.muted }]}>{text}</Text>
            </View>}
          </View>;
        })}
      </SheetModal>
      <SheetModal visible={panel === 'report'} title="反馈 AI 内容" onClose={close}>
        {panel === 'report' && <ContentReport expanded/>}
      </SheetModal>
      <SheetModal visible={panel === 'details'} title="晴语隐私政策" onClose={close}>
        {practices(credentialStorageNotice(getAppRuntime().secretStore).description).map(([heading, body]) => (
          <View key={heading} style={s.section}>
            <Text accessibilityRole="header" style={[s.title, { color: palette.ink }]}>{heading}</Text>
            <Text style={[s.body, { color: palette.muted }]}>{body}</Text>
          </View>
        ))}
        <Pressable accessibilityRole="link" style={s.link} onPress={() => visit(privacyUrl)}>
          <Text style={[s.linkText, { color: pineColor }]}>在 GitHub 查看完整隐私政策</Text><ChevronIcon color={pineColor} size={16}/>
        </Pressable>
        {!!message && <Text accessibilityRole="alert" style={[s.destructive, { color: dangerColor }]}>{message}</Text>}
      </SheetModal>
      <SheetModal visible={panel === 'erase'} title="清除本机学习记录？" onClose={close}>
        <View style={s.section}>
          <Text style={[s.body, { color: palette.muted }]}>将删除导入的书、自选封面、阅读进度、笔记、收藏、兴趣、对话与录音、练习记录、人物档案、打卡和手账。此操作无法撤销。</Text>
          <Text style={[s.body, { color: palette.muted }]}>保留个人设置、AI 密钥、书源连接和目录。原始文档、已导出的备份和其他设备不受影响。</Text>
          <Text style={[s.title, { color: palette.ink }]}>输入「清除」确认</Text>
          <TextInput accessibilityLabel="确认清除学习记录" placeholder="清除" placeholderTextColor={palette.subtle}
            autoComplete="off" autoCorrect={false} editable={!busy} value={confirmation}
            onChangeText={setConfirmation}
            style={[
              s.input,
              {
                color: palette.ink,
                borderColor: palette.hairlineStrong,
                backgroundColor: isDark ? palette.surfaceSubtle : palette.surface,
              },
            ]}/>
          {!!message && <Text accessibilityRole="alert" style={[s.destructive, { color: dangerColor }]}>{message}</Text>}
          <View style={s.buttons}>
            <Pressable
              accessibilityRole="button"
              onPress={close}
              disabled={busy}
              style={[s.cancel, { backgroundColor: palette.surfaceSubtle }]}
            >
              <Text style={[s.title, { color: palette.ink }]}>取消</Text>
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel="永久清除" disabled={!ready}
              onPress={() => void erase()} style={[s.confirm, !ready && s.disabled]}>
              <Text style={s.confirmText}>{busy ? '正在清除…' : '永久清除'}</Text>
            </Pressable>
          </View>
        </View>
      </SheetModal>
    </>
  );
}

const s = StyleSheet.create({
  card: { borderRadius: 20, paddingHorizontal: 16 },
  row: { minHeight: 56, flexDirection:'row', alignItems:'center', paddingVertical: 12, gap: 12 },
  badge: { borderRadius: 12, width: 40, height: 40, justifyContent:'center', alignItems:'center' },
  copy: { flex:1, gap:4 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  newPill: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999 },
  newPillText: { fontSize: 12, fontWeight: '700', fontVariant: ['tabular-nums'] },
  actionTag: { fontSize: 13, fontWeight: '700' },
  recheckRow: { alignItems: 'flex-end', marginTop: -8, paddingBottom: 8 },
  recheckBtn: { paddingHorizontal: 8, paddingVertical: 4 },
  recheckText: { fontSize: 12, fontWeight: '600' },
  divider: { borderTopWidth: 1 },
  extWrap: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  license: { borderBottomWidth: 1 },
  footer: { flexDirection:'row', flexWrap:'wrap', gap:8, alignItems:'center', justifyContent:'space-between', paddingHorizontal:8 },
  footerLinks: { flexDirection:'row', flexWrap:'wrap', gap:12, alignItems:'center' },
  link: { flexDirection:'row', alignItems:'center', minHeight:44, gap:4 },
  linkText: { fontSize:14, fontWeight:'600' },
  title: { fontSize:15, fontWeight:'600' },
  detail: { fontSize:13, lineHeight: 19 },
  erase: { borderTopWidth:1, justifyContent:'space-between' },
  destructive: { fontSize:14, fontWeight:'600', lineHeight:21 },
  section: { gap:10, marginBottom:18 },
  body: { fontSize:14, lineHeight:23 },
  input: { fontSize:16, borderWidth:1, borderRadius:14, minHeight:50, paddingHorizontal:14, marginBottom:6 },
  buttons: { flexDirection:'row', gap:12 },
  cancel: { minHeight:48, borderRadius:16, flex:1, alignItems:'center', justifyContent:'center' },
  confirm: { minHeight:48, borderRadius:16, flex:1, alignItems:'center', justifyContent:'center', backgroundColor:'#AC422D' },
  confirmText: { fontWeight:'600', color:'white', fontSize:15 },
  pressed: { opacity:.7 },
  disabled: { opacity:.5 },
});
