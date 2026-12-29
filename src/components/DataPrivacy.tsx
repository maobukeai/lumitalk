import { useEffect, useState } from 'react';
import {
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { useAppStore } from '../state/useAppStore';
import { getAppRuntime } from '../bootstrap';
import { credentialStorageNotice } from '../platform/credentialStorage';
import { radius, resolveTouchHitSlop } from '../theme/tokens';
import {
  ChatIcon,
  ChevronIcon,
  DownloadIcon,
  ExternalLinkIcon,
  GitHubIcon,
  LockIcon,
  RefreshIcon,
  ShieldIcon,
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
import { SheetModal, useReduceMotion } from './ScreenShell';
import { ensureDataVaultWebMotionCss } from './SettingsDataVaultCard';
import { useAppTheme } from './useAppTheme';
import { SwitchControl } from './SwitchIndicator';

const WEB_NOWRAP_STYLE: TextStyle | undefined =
  Platform.OS === 'web'
    ? ({ whiteSpace: 'nowrap', flexShrink: 0 } as unknown as TextStyle)
    : undefined;

const WEB_NO_OUTLINE_STYLE: ViewStyle | undefined =
  Platform.OS === 'web'
    ? ({ outlineStyle: 'none' } as unknown as ViewStyle)
    : undefined;

const practices = (credentialDescription: string) => [
  ['谁提供晴语', `晴语 LumiTalk 由 ${APP_AUTHOR} 创作，并在 GitHub 项目 maobukeai/lumitalk 开源维护。晴语没有云端账号，不接入广告或行为分析。可在项目 Issues 询问隐私问题，请勿公开个人资料。`],
  ['版本更新', '开启自动检查更新或手动检查更新时，应用会向 GitHub 公开 Releases 接口请求最新版本号和安装包链接，不上传任何学习记录、对话、书摘或密钥。'],
  ['通话和麦克风', '接通后，实时音频、场景和获准使用的书摘会发给语音服务，默认是 Google Gemini Live。自定义中转也会收到音频、文字和凭证，请只连接可信地址。静音暂停发送麦克风音频，挂断会关闭连接。'],
  ['文字与复盘', '你主动使用在线提炼、问答、建议或复盘时，相关文字会发给配置的文字服务。使用前请检查服务商、选中的内容和额度。请避免输入密码、联系方式或他人隐私。'],
  ['图书、漫画、影视与朗读', '连接在线书源、漫源、影视点播或 IPTV 直播源时，相应第三方服务器会收到目录、页图、媒体流和必要的访问凭证请求；18+ 来源默认隐藏，需主动开启筛选。导入本地电子书与 CBZ 漫画默认仅在本机解析与缓存。自选封面生成本机缩略图并随备份导出。选择在线朗读时，获准使用的朗读文字会发给所选语音服务；仅本机材料需安装离线音色。'],
  ['跟读与发音反馈', '跟读录音可在本机回听。选择 OpenAI 后，主动点「分析这次跟读」会将参考短句和本次最长 15 秒的录音经你配置的语音服务发送给 OpenAI。'],
  ['漫画备份与离线下载', '本机导入的 CBZ 页图默认随未加密的备份导出，可单独关闭并保留原始文件。「离线下载」中的漫画页图和影视文件不随学习备份导出。网页正式版会另存离线界面。可在「书架 → 离线下载 → 管理」中移除文件，保留阅读和观看进度。'],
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
  const reduceMotion = useReduceMotion();

  useEffect(() => {
    ensureDataVaultWebMotionCss();
  }, []);

  const pineColor = palette.pine;
  const pineSoft = isDark ? 'rgba(71, 209, 158, 0.15)' : 'rgba(25, 94, 71, 0.095)';
  const warmColor = isDark ? '#FBBF24' : '#C26728';
  const warmSoft = isDark ? 'rgba(251, 191, 36, 0.14)' : 'rgba(194, 103, 40, 0.10)';
  const dangerColor = isDark ? '#FF7B66' : '#B23A2A';
  const dangerSoft = isDark ? 'rgba(255, 123, 102, 0.14)' : 'rgba(178, 58, 42, 0.085)';
  const slotBg = isDark ? 'rgba(255, 255, 255, 0.065)' : 'rgba(25, 45, 36, 0.055)';
  const dividerColor = isDark ? 'rgba(255, 255, 255, 0.085)' : 'rgba(25, 45, 36, 0.075)';

  const glassCardStyle: ViewStyle = {
    backgroundColor: isDark ? 'rgba(255, 255, 255, 0.055)' : 'rgba(255, 255, 255, 0.84)',
    borderWidth: 1,
    borderColor: isDark ? 'rgba(255, 255, 255, 0.095)' : 'rgba(25, 45, 36, 0.08)',
    ...(Platform.OS === 'web'
      ? ({
          backdropFilter: 'blur(20px) saturate(155%)',
          WebkitBackdropFilter: 'blur(20px) saturate(155%)',
          boxShadow: isDark
            ? `0 10px 26px rgba(0, 0, 0, 0.34), inset 0 1px 0 ${palette.specularRim}`
            : '0 4px 16px rgba(24, 38, 32, 0.045), inset 0 1px 0 rgba(255, 255, 255, 0.96)',
        } as unknown as ViewStyle)
      : {}),
  };

  const webRevealAttr =
    Platform.OS === 'web' && !reduceMotion
      ? ({ dataSet: { dvReveal: '1' } } as Record<string, unknown>)
      : {};
  const webRowAttr =
    Platform.OS === 'web'
      ? ({ dataSet: { dvRow: isDark ? 'dark' : 'day' } } as Record<string, unknown>)
      : {};
  const webChevAttr =
    Platform.OS === 'web'
      ? ({ dataSet: { dvChev: '1' } } as Record<string, unknown>)
      : {};
  const webPillAttr =
    Platform.OS === 'web'
      ? ({ dataSet: { dvPill: '1' } } as Record<string, unknown>)
      : {};

  const reset = useAppStore((st) => st.resetLearningData);
  const appRuntimeVersion = useAppStore((st) => st.appRuntimeVersion);
  const autoCheckUpdates = useAppStore((st) => st.autoCheckUpdates);
  const setAutoCheckUpdates = useAppStore((st) => st.setAutoCheckUpdates);
  const updateCheckStatus = useAppStore((st) => st.updateCheckStatus);
  const updateRelease = useAppStore((st) => st.updateRelease);
  const updateErrorMessage = useAppStore((st) => st.updateErrorMessage);
  const lastUpdateCheckedAt = useAppStore((st) => st.lastUpdateCheckedAt);
  const checkForAppUpdate = useAppStore((st) => st.checkForAppUpdate);
  const openUpdatePrompt = useAppStore((st) => st.openUpdatePrompt);
  const [panel, setPanel] = useState<'details' | 'erase' | 'report' | 'licenses' | null>(null);
  const [license, setLicense] = useState<number | null>(null);
  const [confirmation, setConfirmation] = useState('');
  const [retryCleanup, setRetryCleanup] = useState(false);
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
    setRetryCleanup(false);
    setConfirmation('');
    setMessage('');
    setPanel(null);
  };
  const erase = async () => {
    if (!ready) return;
    setBusy(true);
    try {
      const outcome = await reset({ retryCleanup });
      setRetryCleanup(outcome === 'partial');
      if (outcome === 'cleared') {
        setConfirmation('');
        setMessage('');
        setPanel(null);
        onCleared();
      } else {
        setMessage(
          outcome === 'partial'
            ? '主记录已移除，部分本机数据清理或界面刷新未完成。重试只处理未完成的项目。'
            : '清除未完成，请检查存储空间后重试。'
        );
      }
    } catch {
      setMessage('清除未完成，请稍后重试。');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {/* 1. Updates & Open Source Frosted Group (Unified Circular Emblems + Inset Hairlines) */}
      <View
        testID="data-privacy-updates-card"
        {...webRevealAttr}
        style={[
          s.card,
          glassCardStyle,
          Platform.OS === 'web'
            ? ({ animationDelay: '65ms' } as unknown as ViewStyle)
            : null,
        ]}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            hasNewUpdate
              ? `发现新版本 v${updateRelease.version}，点击更新`
              : '检查 GitHub 更新'
          }
          onPress={() => {
            if (hasNewUpdate) {
              openUpdatePrompt();
            } else if (!isCheckingUpdate) {
              void checkForAppUpdate({ manual: true });
            }
          }}
          {...webRowAttr}
          style={({ pressed }) => [s.row, WEB_NO_OUTLINE_STYLE, pressed && s.pressed]}
        >
          <View
            style={[
              s.circleBadge,
              { backgroundColor: hasNewUpdate ? warmSoft : pineSoft },
            ]}
          >
            <DownloadIcon size={16} color={hasNewUpdate ? warmColor : pineColor} />
          </View>
          <View style={s.copy}>
            <View style={s.titleRow}>
              <Text style={[s.title, { color: palette.ink }]}>
                {hasNewUpdate ? '发现新版本' : '检查更新'}
              </Text>
              {hasNewUpdate ? (
                <View style={[s.newPill, { backgroundColor: warmSoft }]}>
                  <Text style={[s.newPillText, { color: warmColor }]}>
                    v{updateRelease.version}
                  </Text>
                </View>
              ) : null}
            </View>
            <Text style={[s.detail, { color: palette.muted }]} numberOfLines={2}>
              {updateSubtitle}
            </Text>
          </View>
          <View
            {...webPillAttr}
            style={[
              s.actionPill,
              { backgroundColor: hasNewUpdate ? warmSoft : pineSoft },
            ]}
          >
            <Text
              style={[
                s.actionPillText,
                { color: hasNewUpdate ? warmColor : pineColor },
                WEB_NOWRAP_STYLE,
              ]}
            >
              {isCheckingUpdate ? '检查中' : hasNewUpdate ? '立即更新' : '检查'}
            </Text>
          </View>
        </Pressable>

        {hasNewUpdate ? (
          <View style={s.recheckRow}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="重新检查更新"
              hitSlop={resolveTouchHitSlop(28)}
              onPress={() => void checkForAppUpdate({ manual: true })}
              style={({ pressed }) => [s.recheckBtn, WEB_NO_OUTLINE_STYLE, pressed && s.pressed]}
            >
              <Text style={[s.recheckText, { color: palette.muted }]}>重新检查</Text>
            </Pressable>
          </View>
        ) : null}

        <View style={[s.insetDivider, { backgroundColor: dividerColor }]} />

        <View style={s.row}>
          <View style={[s.circleBadge, { backgroundColor: slotBg }]}>
            <RefreshIcon size={15} color={palette.muted} />
          </View>
          <View style={s.copy}>
            <Text style={[s.title, { color: palette.ink }]}>启动时自动检查</Text>
            <Text style={[s.detail, { color: palette.muted }]}>
              仅请求 GitHub 公开版本信息，不上传个人数据
            </Text>
          </View>
          <SwitchControl
            accessibilityLabel="启动时自动检查更新"
            value={autoCheckUpdates}
            onValueChange={(next) => void setAutoCheckUpdates(next)}
            trackColor={{
              false: isDark ? '#2E3645' : '#D2DBD6',
              true: palette.primarySolid,
            }}
            thumbColor="#FFFFFF"
          />
        </View>

        <View style={[s.insetDivider, { backgroundColor: dividerColor }]} />

        <Pressable
          accessibilityRole="link"
          accessibilityLabel={`前往作者 ${APP_AUTHOR} 的 GitHub 项目主页`}
          onPress={() => visitGitHub(GITHUB_REPO_URL)}
          {...webRowAttr}
          style={({ pressed }) => [s.row, WEB_NO_OUTLINE_STYLE, pressed && s.pressed]}
        >
          <View style={[s.circleBadge, { backgroundColor: slotBg }]}>
            <GitHubIcon size={16} color={palette.ink} />
          </View>
          <View style={s.copy}>
            <Text style={[s.title, { color: palette.ink }]} numberOfLines={1}>
              晴语 LumiTalk
            </Text>
            <Text style={[s.detail, { color: palette.muted }]} numberOfLines={1}>
              作者 {APP_AUTHOR}
            </Text>
          </View>
          <View style={s.extWrap}>
            <Text style={[s.linkText, { color: pineColor }, WEB_NOWRAP_STYLE]}>
              GitHub
            </Text>
            <ExternalLinkIcon size={13} color={pineColor} />
          </View>
        </Pressable>
      </View>

      {/* 2. Privacy & Safety Frosted Group */}
      <View
        testID="data-privacy-safety-card"
        {...webRevealAttr}
        style={[
          s.card,
          glassCardStyle,
          Platform.OS === 'web'
            ? ({ animationDelay: '120ms' } as unknown as ViewStyle)
            : null,
        ]}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="查看隐私政策"
          onPress={() => setPanel('details')}
          {...webRowAttr}
          style={({ pressed }) => [s.row, WEB_NO_OUTLINE_STYLE, pressed && s.pressed]}
        >
          <View style={[s.circleBadge, { backgroundColor: pineSoft }]}>
            <LockIcon size={15} color={pineColor} />
          </View>
          <View style={s.copy}>
            <Text style={[s.title, { color: palette.ink }]}>隐私政策</Text>
            <Text style={[s.detail, { color: palette.muted }]}>
              语音、书籍和密钥如何使用
            </Text>
          </View>
          <View {...webChevAttr}>
            <ChevronIcon size={14} color={palette.subtle} />
          </View>
        </Pressable>

        <View style={[s.insetDivider, { backgroundColor: dividerColor }]} />

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="反馈 AI 内容"
          onPress={() => setPanel('report')}
          {...webRowAttr}
          style={({ pressed }) => [s.row, WEB_NO_OUTLINE_STYLE, pressed && s.pressed]}
        >
          <View style={[s.circleBadge, { backgroundColor: warmSoft }]}>
            <ChatIcon size={15} color={warmColor} />
          </View>
          <View style={s.copy}>
            <Text style={[s.title, { color: palette.ink }]}>反馈 AI 内容</Text>
            <Text style={[s.detail, { color: palette.muted }]}>
              标记不当、危险或失实的回复
            </Text>
          </View>
          <View {...webChevAttr}>
            <ChevronIcon size={14} color={palette.subtle} />
          </View>
        </Pressable>

        <View style={[s.insetDivider, { backgroundColor: dividerColor }]} />

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="清除本机学习记录"
          onPress={() => setPanel('erase')}
          {...webRowAttr}
          style={({ pressed }) => [s.row, WEB_NO_OUTLINE_STYLE, pressed && s.pressed]}
        >
          <View style={[s.circleBadge, { backgroundColor: dangerSoft }]}>
            <ShieldIcon size={15} color={dangerColor} />
          </View>
          <View style={s.copy}>
            <Text style={[s.destructive, { color: dangerColor }]}>
              清除本机学习记录
            </Text>
            <Text style={[s.detail, { color: palette.subtle }]}>
              不影响 AI 密钥、书源与已导出备份
            </Text>
          </View>
          <View {...webChevAttr}>
            <ChevronIcon size={14} color={dangerColor} />
          </View>
        </Pressable>
      </View>

      {/* 3. Calm Deduplicated Footer */}
      <View style={s.footer}>
        <Text selectable style={[s.footerVersion, { color: palette.subtle }]}>
          晴语 {currentVersionLabel ? `v${currentVersionLabel}` : ''}
        </Text>
        <View style={s.footerLinks}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="查看第三方许可"
            onPress={() => setPanel('licenses')}
            hitSlop={resolveTouchHitSlop(28)}
            style={[s.footerLinkBtn, WEB_NO_OUTLINE_STYLE]}
          >
            <Text style={[s.footerLinkText, { color: pineColor }]}>第三方许可</Text>
          </Pressable>
          <Text style={[s.footerDot, { color: palette.subtle }]}>·</Text>
          <Pressable
            accessibilityRole="link"
            accessibilityLabel="在 GitHub 查看版本更新"
            onPress={() => visitGitHub(releasesUrl)}
            hitSlop={resolveTouchHitSlop(28)}
            style={[s.footerLinkBtn, WEB_NO_OUTLINE_STYLE]}
          >
            <Text style={[s.footerLinkText, { color: pineColor }]}>版本发布页</Text>
            <ChevronIcon size={12} color={pineColor} />
          </Pressable>
        </View>
        {panel === null && !!message ? (
          <Text accessibilityRole="alert" style={[s.destructive, { color: dangerColor }]}>
            {message}
          </Text>
        ) : null}
      </View>

      {/* Modals (Preserved 100%) */}
      <SheetModal
        visible={panel === 'licenses'}
        title="第三方许可"
        onClose={close}
        subtitle="感谢这些开源项目。点开条目查看包名、版本和许可原文。"
      >
        {panel === 'licenses' &&
          runtimeLicenses.map(({ names, text }, i) => {
            const open = license === i;
            const first = names[0]?.replace(/@[^@]+$/, '');
            const label =
              names.length > 1 ? `${first} 等 ${names.length} 项` : first;
            return (
              <View
                key={names.join('-')}
                style={[s.license, { borderBottomColor: palette.hairline }]}
              >
                <Pressable
                  accessibilityRole="button"
                  aria-expanded={open}
                  onPress={() => setLicense(open ? null : i)}
                  style={s.licenseRow}
                >
                  <Text style={[s.title, s.copy, { color: palette.ink }]}>
                    {label}
                  </Text>
                  <Text style={[s.linkText, { color: pineColor }]}>
                    {open ? '收起' : '查看'}
                  </Text>
                </Pressable>
                {open ? (
                  <View style={s.section}>
                    <Text selectable style={[s.detail, { color: palette.muted }]}>
                      {names.join('  ·  ')}
                    </Text>
                    <Text selectable style={[s.body, { color: palette.muted }]}>
                      {text}
                    </Text>
                  </View>
                ) : null}
              </View>
            );
          })}
      </SheetModal>

      <SheetModal visible={panel === 'report'} title="反馈 AI 内容" onClose={close}>
        {panel === 'report' ? <ContentReport expanded /> : null}
      </SheetModal>

      <SheetModal visible={panel === 'details'} title="晴语隐私政策" onClose={close}>
        {practices(credentialStorageNotice(getAppRuntime().secretStore).description).map(
          ([heading, body]) => (
            <View key={heading} style={s.section}>
              <Text accessibilityRole="header" style={[s.title, { color: palette.ink }]}>
                {heading}
              </Text>
              <Text style={[s.body, { color: palette.muted }]}>{body}</Text>
            </View>
          )
        )}
        <Pressable
          accessibilityRole="link"
          style={s.link}
          onPress={() => visit(privacyUrl)}
        >
          <Text style={[s.linkText, { color: pineColor }]}>
            在 GitHub 查看完整隐私政策
          </Text>
          <ChevronIcon color={pineColor} size={16} />
        </Pressable>
        {!!message ? (
          <Text accessibilityRole="alert" style={[s.destructive, { color: dangerColor }]}>
            {message}
          </Text>
        ) : null}
      </SheetModal>

      <SheetModal visible={panel === 'erase'} title="清除本机学习记录？" onClose={close}>
        <View style={s.section}>
          <Text style={[s.body, { color: palette.muted }]}>
            将删除导入的书、离线漫画与影视、自选封面、阅读进度、笔记、收藏、兴趣、对话与录音、练习记录、人物档案、打卡和手账。此操作无法撤销。
          </Text>
          <Text style={[s.body, { color: palette.muted }]}>
            保留个人设置、AI 密钥、书源连接和目录。原始文档、已导出的备份和其他设备不受影响。
          </Text>
          <Text style={[s.title, { color: palette.ink }]}>输入「清除」确认</Text>
          <TextInput
            accessibilityLabel="确认清除学习记录"
            placeholder="清除"
            placeholderTextColor={palette.subtle}
            autoComplete="off"
            autoCorrect={false}
            editable={!busy}
            value={confirmation}
            onChangeText={setConfirmation}
            style={[
              s.input,
              {
                color: palette.ink,
                borderColor: palette.hairlineStrong,
                backgroundColor: isDark ? palette.surfaceSubtle : palette.surface,
              },
            ]}
          />
          {!!message ? (
            <Text accessibilityRole="alert" style={[s.destructive, { color: dangerColor }]}>
              {message}
            </Text>
          ) : null}
          <View style={s.buttons}>
            <Pressable
              accessibilityRole="button"
              onPress={close}
              disabled={busy}
              style={[s.cancel, { backgroundColor: palette.surfaceSubtle }]}
            >
              <Text style={[s.title, { color: palette.ink }]}>取消</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={retryCleanup ? '重试未完成项' : '永久清除'}
              disabled={!ready}
              onPress={() => void erase()}
              style={[s.confirm, !ready && s.disabled]}
            >
              <Text style={s.confirmText}>
                {busy ? '正在清除…' : retryCleanup ? '重试未完成项' : '永久清除'}
              </Text>
            </Pressable>
          </View>
        </View>
      </SheetModal>
    </>
  );
}

const s = StyleSheet.create({
  card: {
    borderRadius: 20,
    overflow: 'hidden',
  },
  row: {
    minHeight: 58,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 11,
    gap: 12,
  },
  circleBadge: {
    width: 34,
    height: 34,
    borderRadius: 17,
    justifyContent: 'center',
    alignItems: 'center',
    flexShrink: 0,
  },
  insetDivider: {
    height: StyleSheet.hairlineWidth,
    marginLeft: 60,
  },
  copy: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    flexWrap: 'wrap',
  },
  newPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: radius.pill,
  },
  newPillText: {
    fontSize: 11,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  actionPill: {
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: radius.pill,
    flexShrink: 0,
  },
  actionPillText: {
    fontSize: 12,
    fontWeight: '700',
  },
  recheckRow: {
    alignItems: 'flex-end',
    marginTop: -6,
    paddingRight: 14,
    paddingBottom: 8,
  },
  recheckBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  recheckText: {
    fontSize: 12,
    fontWeight: '600',
  },
  extWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    flexShrink: 0,
  },
  license: {
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  licenseRow: {
    minHeight: 50,
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    gap: 12,
  },
  footer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 6,
    paddingTop: 2,
  },
  footerVersion: {
    fontSize: 12,
    fontWeight: '500',
  },
  footerLinks: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  footerLinkBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingVertical: 6,
  },
  footerLinkText: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  footerDot: {
    fontSize: 12,
  },
  link: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 44,
    gap: 4,
  },
  linkText: {
    fontSize: 13,
    fontWeight: '700',
  },
  title: {
    fontSize: 14,
    lineHeight: 19,
    fontWeight: '700',
  },
  detail: {
    fontSize: 12,
    lineHeight: 17,
  },
  destructive: {
    fontSize: 14,
    lineHeight: 19,
    fontWeight: '700',
  },
  section: {
    gap: 10,
    marginBottom: 18,
  },
  body: {
    fontSize: 14,
    lineHeight: 23,
  },
  input: {
    fontSize: 16,
    borderWidth: 1,
    borderRadius: 14,
    minHeight: 50,
    paddingHorizontal: 14,
    marginBottom: 6,
  },
  buttons: {
    flexDirection: 'row',
    gap: 12,
  },
  cancel: {
    minHeight: 48,
    borderRadius: 16,
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  confirm: {
    minHeight: 48,
    borderRadius: 16,
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#AC422D',
  },
  confirmText: {
    fontWeight: '600',
    color: 'white',
    fontSize: 15,
  },
  pressed: {
    opacity: 0.78,
  },
  disabled: {
    opacity: 0.5,
  },
});
