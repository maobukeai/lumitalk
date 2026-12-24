import React, { useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import {
  APP_AUTHOR,
  formatByteSize,
  formatReleaseNotes,
  getReleaseAssetForPlatform,
  GITHUB_LATEST_RELEASE_URL,
  openExternalGitHubUrl,
  sanitizeApkFileName,
} from '../platform/appUpdater';
import { isTauriDesktop } from '../platform/desktopRuntime';
import { useAppStore } from '../state/useAppStore';
import { appVersion } from './ContentReport';
import { DownloadIcon, ExternalLinkIcon, GitHubIcon } from './Icons';
import { SheetModal } from './ScreenShell';

function formatPublishedDate(iso: string | null): string | null {
  if (!iso) return null;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) {
    return iso.slice(0, 10);
  }
  const y = parsed.getFullYear();
  const m = String(parsed.getMonth() + 1).padStart(2, '0');
  const d = String(parsed.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function AppUpdateModal(): React.JSX.Element | null {
  const visible = useAppStore((s) => s.updatePromptVisible);
  const status = useAppStore((s) => s.updateCheckStatus);
  const release = useAppStore((s) => s.updateRelease);
  const appRuntimeVersion = useAppStore((s) => s.appRuntimeVersion);
  const downloadStatus = useAppStore((s) => s.updateDownloadStatus);
  const downloadProgress = useAppStore((s) => s.updateDownloadProgress);
  const downloadError = useAppStore((s) => s.updateDownloadError);
  const downloadedFileName = useAppStore((s) => s.updateDownloadedFileName);
  const downloadedFilePath = useAppStore((s) => s.updateDownloadedFilePath);
  const checksumVerified = useAppStore((s) => s.updateChecksumVerified);
  const dismissUpdatePrompt = useAppStore((s) => s.dismissUpdatePrompt);
  const startUpdateDownload = useAppStore((s) => s.startUpdateDownload);
  const reopenDownloadedUpdate = useAppStore((s) => s.reopenDownloadedUpdate);
  const openInstallPermissionSettings = useAppStore((s) => s.openInstallPermissionSettings);
  const revealDownloadedUpdate = useAppStore((s) => s.revealDownloadedUpdate);
  const cancelUpdateDownload = useAppStore((s) => s.cancelUpdateDownload);
  const showToast = useAppStore((s) => s.showToast);

  const [openingLink, setOpeningLink] = useState(false);

  if (!visible || !release) {
    return null;
  }

  const isDesktop = isTauriDesktop();
  const targetPlatform: 'android' | 'desktop-windows' | 'web' | 'ios' = isDesktop
    ? 'desktop-windows'
    : Platform.OS === 'android'
      ? 'android'
      : Platform.OS === 'ios'
        ? 'ios'
        : 'web';
  const targetInfo = getReleaseAssetForPlatform(release, targetPlatform);
  const targetAsset = targetInfo.asset;
  const isNewAvailable = status === 'available';
  const isDownloading = downloadStatus === 'downloading';
  const isInstalling = downloadStatus === 'installing';
  const isBusy = isDownloading || isInstalling;
  const isInAppDownload = targetAsset !== null;
  const hasCachedPackage =
    isInAppDownload &&
    downloadedFileName === (isDesktop ? targetAsset.name : sanitizeApkFileName(targetAsset.name)) &&
    (isDesktop || Boolean(downloadedFilePath));
  const currentVersionText = appRuntimeVersion || appVersion || '';
  const publishedDate = formatPublishedDate(release.publishedAt);
  const releaseNotes = formatReleaseNotes(release.body);
  const percentValue = downloadProgress?.percent ?? null;

  const openBrowserUrl = async (url: string) => {
    if (openingLink) return;
    setOpeningLink(true);
    try {
      await openExternalGitHubUrl(url);
    } catch {
      showToast('浏览器暂时不可用，请手动前往 GitHub 查看。', 'warning');
    } finally {
      setOpeningLink(false);
    }
  };

  const primaryLabel = (() => {
    if (isDownloading) return '正在下载…';
    if (isInstalling) return '正在启动安装程序…';
    if (isDesktop && hasCachedPackage && downloadStatus === 'downloaded') {
      return '立即安装并重启';
    }
    if (
      targetPlatform === 'android' &&
      hasCachedPackage &&
      downloadStatus === 'permission_required'
    ) {
      return '去开启安装权限';
    }
    if (
      targetPlatform === 'android' &&
      hasCachedPackage &&
      downloadStatus === 'downloaded'
    ) {
      return '直接安装已下载包';
    }
    if (isInAppDownload) {
      return downloadStatus === 'error' ? '重新下载安装包' : '立即下载安装包';
    }
    return '前往 GitHub 发布页';
  })();

  const handlePrimaryPress = () => {
    if (isBusy) return;
    if (
      targetPlatform === 'android' &&
      hasCachedPackage &&
      downloadStatus === 'permission_required'
    ) {
      openInstallPermissionSettings();
      return;
    }
    if (hasCachedPackage && downloadStatus === 'downloaded') {
      void reopenDownloadedUpdate();
      return;
    }
    void startUpdateDownload();
  };

  const footer = (
    <View style={s.footer}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={primaryLabel}
        accessibilityState={{ disabled: isBusy }}
        disabled={isBusy}
        onPress={handlePrimaryPress}
        style={({ pressed }) => [
          s.primaryBtn,
          isBusy && s.btnDisabled,
          pressed && !isBusy && s.pressed,
        ]}
      >
        <DownloadIcon size={17} color="#FFFFFF" strokeWidth={2} />
        <Text style={s.primaryBtnText}>{primaryLabel}</Text>
      </Pressable>

      {hasCachedPackage &&
      (downloadStatus === 'downloaded' || downloadStatus === 'permission_required') ? (
        <View style={s.quickRow}>
          {targetPlatform === 'android' &&
          downloadStatus === 'permission_required' ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="已开启权限，直接安装"
              onPress={() => void reopenDownloadedUpdate()}
              style={({ pressed }) => [s.quickChip, pressed && s.pressed]}
            >
              <Text style={s.quickChipText}>已开启，直接安装</Text>
            </Pressable>
          ) : null}
          {isDesktop ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="打开安装包所在文件夹"
              onPress={() => void revealDownloadedUpdate()}
              style={({ pressed }) => [s.quickChip, pressed && s.pressed]}
            >
              <Text style={s.quickChipText}>打开所在文件夹</Text>
            </Pressable>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="重新下载安装包"
            onPress={() => void startUpdateDownload()}
            style={({ pressed }) => [s.quickChip, pressed && s.pressed]}
          >
            <Text style={s.quickChipText}>重新下载</Text>
          </Pressable>
        </View>
      ) : null}

      <View style={s.secondaryRow}>
        <Pressable
          accessibilityRole="link"
          accessibilityLabel="在浏览器打开 GitHub 发布页"
          onPress={() => void openBrowserUrl(release.htmlUrl || GITHUB_LATEST_RELEASE_URL)}
          style={({ pressed }) => [s.ghostLink, pressed && s.pressed]}
        >
          <GitHubIcon size={15} color="#165E4B" />
          <Text style={s.ghostLinkText}>GitHub 发布页</Text>
          <ExternalLinkIcon size={13} color="#165E4B" />
        </Pressable>

        <View style={s.dismissGroup}>
          {isNewAvailable && !isBusy ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`忽略版本 v${release.version}`}
              onPress={() => void dismissUpdatePrompt(true)}
              style={({ pressed }) => [s.textAction, pressed && s.pressed]}
            >
              <Text style={s.ignoreText}>忽略此版</Text>
            </Pressable>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={isDownloading ? '后台隐藏更新弹窗' : '稍后提醒'}
            onPress={() => void dismissUpdatePrompt(false)}
            style={({ pressed }) => [s.textAction, pressed && s.pressed]}
          >
            <Text style={s.laterText}>{isDownloading ? '收起' : '稍后提醒'}</Text>
          </Pressable>
        </View>
      </View>
    </View>
  );

  return (
    <SheetModal
      visible={visible}
      onClose={() => void dismissUpdatePrompt(false)}
      title={isNewAvailable ? '发现新版本' : '版本详情'}
      subtitle={`晴语 LumiTalk · 作者 ${APP_AUTHOR}`}
      footer={footer}
    >
      <View style={s.body}>
        <View style={s.versionRow}>
          {currentVersionText ? (
            <>
              <View style={s.currentPill}>
                <Text style={s.currentPillText}>当前 v{currentVersionText}</Text>
              </View>
              <Text style={s.arrowText}>→</Text>
            </>
          ) : null}
          <View style={[s.targetPill, !isNewAvailable && s.targetPillNeutral]}>
            <Text
              style={[
                s.targetPillText,
                !isNewAvailable && s.targetPillTextNeutral,
              ]}
            >
              {isNewAvailable ? `最新 v${release.version}` : `v${release.version}`}
            </Text>
          </View>
          {publishedDate ? (
            <Text style={s.dateText}>{publishedDate}</Text>
          ) : null}
        </View>

        {release.name && release.name !== `晴语 v${release.version}` ? (
          <Text style={s.releaseTitle}>{release.name}</Text>
        ) : null}

        {targetAsset ? (
          <View style={s.assetCard}>
            <View style={s.assetMeta}>
              <Text style={s.assetName} numberOfLines={1}>
                {targetAsset.name}
              </Text>
              <Text style={s.assetSub}>
                {targetInfo.label}
                {targetAsset.sizeBytes > 0
                  ? ` · ${formatByteSize(targetAsset.sizeBytes)}`
                  : ''}
              </Text>
            </View>
            <Text style={s.assetBadge}>应用内下载</Text>
          </View>
        ) : isDesktop ? (
          <View style={s.assetCard}>
            <View style={s.assetMeta}>
              <Text style={s.assetName}>未检测到 Windows 安装包</Text>
              <Text style={s.assetSub}>请点击下方按钮前往 GitHub 发布页查看</Text>
            </View>
            <Text style={s.assetBadgeMuted}>发布页</Text>
          </View>
        ) : null}

        <View style={s.notesCard}>
          <Text style={s.notesHeader}>更新内容</Text>
          <Text selectable style={s.notesText}>
            {releaseNotes}
          </Text>
        </View>

        {downloadStatus === 'downloading' ? (
          <View style={s.progressCard}>
            <View style={s.progressTop}>
              <Text style={s.progressTitle}>
                正在下载安装包{percentValue !== null ? ` ${percentValue}%` : '…'}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="取消下载"
                onPress={cancelUpdateDownload}
                style={({ pressed }) => [s.cancelBtn, pressed && s.pressed]}
              >
                <Text style={s.cancelBtnText}>取消</Text>
              </Pressable>
            </View>
            <View style={s.progressTrack}>
              <View
                style={[
                  s.progressFill,
                  { width: `${percentValue !== null ? percentValue : 24}%` },
                ]}
              />
            </View>
            <Text style={s.progressDetail}>
              {downloadProgress
                ? `${formatByteSize(downloadProgress.bytesWritten)}${
                    downloadProgress.totalBytes > 0
                      ? ` / ${formatByteSize(downloadProgress.totalBytes)}`
                      : ''
                  }`
                : '准备下载…'}
            </Text>
          </View>
        ) : null}

        {downloadStatus === 'downloaded' && downloadedFileName ? (
          <View style={s.successCard}>
            <Text style={s.successText}>
              {isDesktop
                ? `已下载 ${downloadedFileName}${checksumVerified ? '（已通过 SHA-256 校验）' : ''}。点击「立即安装并重启」将自动退出当前应用并启动安装向导。`
                : `已下载 ${downloadedFileName}${checksumVerified ? '（已通过 SHA-256 校验）' : ''}。若系统未弹出安装界面，点击下方「直接安装已下载包」即可免重复下载。`}
            </Text>
          </View>
        ) : null}

        {downloadStatus === 'permission_required' && downloadError ? (
          <View style={s.warnCard}>
            <Text accessibilityRole="alert" style={s.warnText}>
              {downloadError}
            </Text>
          </View>
        ) : null}

        {downloadStatus === 'error' && downloadError ? (
          <View style={s.errorCard}>
            <Text accessibilityRole="alert" style={s.errorText}>
              {downloadError}
            </Text>
            <Pressable
              accessibilityRole="link"
              accessibilityLabel="改用浏览器下载"
              onPress={() =>
                void openBrowserUrl(
                  targetAsset?.downloadUrl ?? release.htmlUrl
                )
              }
              style={({ pressed }) => [s.errorLink, pressed && s.pressed]}
            >
              <Text style={s.errorLinkText}>改用浏览器下载</Text>
              <ExternalLinkIcon size={13} color="#A2422B" />
            </Pressable>
          </View>
        ) : null}

        <Text style={s.privacyHint}>
          仅从 GitHub 官方 Releases 获取更新，不上传任何个人记录或密钥。
        </Text>
      </View>
    </SheetModal>
  );
}

const s = StyleSheet.create({
  body: {
    gap: 14,
    paddingBottom: 6,
  },
  versionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
  },
  currentPill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: '#EEF1EE',
  },
  currentPillText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: '#4F5D56',
    fontVariant: ['tabular-nums'],
  },
  arrowText: {
    fontSize: 14,
    color: '#7A867F',
  },
  targetPill: {
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: '#FCEEE4',
  },
  targetPillNeutral: {
    backgroundColor: '#E5F2EC',
  },
  targetPillText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#BF5B2B',
    fontVariant: ['tabular-nums'],
  },
  targetPillTextNeutral: {
    color: '#17604C',
  },
  dateText: {
    marginLeft: 'auto',
    fontSize: 12,
    color: '#6C7872',
    fontVariant: ['tabular-nums'],
  },
  releaseTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#1A342B',
  },
  assetCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: 14,
    backgroundColor: '#F3F7F4',
    borderWidth: 1,
    borderColor: '#DFE9E3',
  },
  assetMeta: {
    flex: 1,
    gap: 2,
  },
  assetName: {
    fontSize: 13.5,
    fontWeight: '600',
    color: '#1B3A30',
  },
  assetSub: {
    fontSize: 12,
    color: '#586A62',
  },
  assetBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: '#195E47',
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '600',
    overflow: 'hidden',
  },
  assetBadgeMuted: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: '#E3EAE6',
    color: '#395247',
    fontSize: 11,
    fontWeight: '600',
    overflow: 'hidden',
  },
  notesCard: {
    borderRadius: 16,
    backgroundColor: '#FBF8F3',
    borderWidth: 1,
    borderColor: '#EAE4DA',
    padding: 14,
    gap: 8,
  },
  notesHeader: {
    fontSize: 13,
    fontWeight: '700',
    color: '#2A433A',
  },
  notesText: {
    fontSize: 13.5,
    lineHeight: 22,
    color: '#43534C',
  },
  progressCard: {
    borderRadius: 14,
    backgroundColor: '#F0F6F3',
    padding: 12,
    gap: 8,
  },
  progressTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  progressTitle: {
    fontSize: 13,
    fontWeight: '600',
    color: '#164F3E',
    fontVariant: ['tabular-nums'],
  },
  cancelBtn: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#D4E0DA',
  },
  cancelBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#4A5D55',
  },
  progressTrack: {
    height: 7,
    borderRadius: 999,
    backgroundColor: '#DCE6E1',
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 999,
    backgroundColor: '#195E47',
  },
  progressDetail: {
    fontSize: 12,
    color: '#52655D',
    fontVariant: ['tabular-nums'],
  },
  successCard: {
    borderRadius: 14,
    backgroundColor: '#E8F4ED',
    padding: 12,
  },
  successText: {
    fontSize: 13,
    lineHeight: 20,
    color: '#185340',
  },
  warnCard: {
    borderRadius: 14,
    backgroundColor: '#FDF4E6',
    padding: 12,
  },
  warnText: {
    fontSize: 13,
    lineHeight: 20,
    color: '#8D5518',
  },
  quickRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  quickChip: {
    flex: 1,
    minHeight: 38,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#D6E2DC',
    backgroundColor: '#F6FAF8',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  quickChipText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#195E47',
  },
  errorCard: {
    borderRadius: 14,
    backgroundColor: '#FDF0EC',
    padding: 12,
    gap: 8,
  },
  errorText: {
    fontSize: 13,
    lineHeight: 20,
    color: '#9F3E28',
  },
  errorLink: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 4,
    paddingVertical: 2,
  },
  errorLinkText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#A2422B',
  },
  privacyHint: {
    fontSize: 12,
    lineHeight: 18,
    color: '#6C7872',
  },
  footer: {
    gap: 10,
  },
  primaryBtn: {
    minHeight: 48,
    borderRadius: 16,
    backgroundColor: '#155E4D',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  primaryBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
  btnDisabled: {
    opacity: 0.65,
  },
  secondaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    flexWrap: 'wrap',
  },
  ghostLink: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    minHeight: 36,
    paddingHorizontal: 4,
  },
  ghostLinkText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#165E4B',
  },
  dismissGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  textAction: {
    minHeight: 36,
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  ignoreText: {
    fontSize: 13,
    color: '#737F78',
    fontWeight: '500',
  },
  laterText: {
    fontSize: 13.5,
    color: '#344940',
    fontWeight: '600',
  },
  pressed: {
    opacity: 0.72,
  },
});
