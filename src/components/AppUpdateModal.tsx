import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type ViewStyle,
} from 'react-native';
import Svg, { Path } from 'react-native-svg';
import {
  APP_AUTHOR,
  formatByteSize,
  getReleaseAssetForPlatform,
  GITHUB_LATEST_RELEASE_URL,
  openExternalGitHubUrl,
  sanitizeApkFileName,
} from '../platform/appUpdater';
import { isTauriDesktop } from '../platform/desktopRuntime';
import { useAppStore } from '../state/useAppStore';
import { resolveTouchHitSlop, typography, type AppSurfacePalette } from '../theme/tokens';
import {
  extractReleaseHighlights,
  resolveUpdateBrandStyle,
  resolveUpdatePrimaryAction,
} from './appUpdateModalLogic';
import { appVersion } from './ContentReport';
import {
  CheckIcon,
  ChevronIcon,
  DownloadIcon,
  ExternalLinkIcon,
  GitHubIcon,
  ShieldIcon,
} from './Icons';
import { SheetModal, useReduceMotion } from './ScreenShell';
import { UpdateBrandMedallion } from './UpdateBrandMedallion';
import { useAppTheme } from './useAppTheme';

const UPDATE_MODAL_WEB_CSS_ID = 'lt-app-update-modal-plan-a-css-v1';
const DAWN_SERIF = Platform.OS === 'web' ? 'serif' : typography.fontFamily.serif;
const DAWN_SERIF_WEB_ATTR =
  Platform.OS === 'web'
    ? ({ dataSet: { dawnSerif: '1' } } as Record<string, unknown>)
    : {};

function ensureUpdateModalWebCss(): void {
  if (Platform.OS !== 'web') return;
  const doc = (globalThis as { document?: Document }).document;
  if (!doc?.head) return;
  if (!doc.getElementById('lumitalk-dawn-serif-css')) {
    const serifEl = doc.createElement('style');
    serifEl.id = 'lumitalk-dawn-serif-css';
    serifEl.textContent = `
[data-dawn-serif="1"] {
  font-family: "Songti SC", "STSong", "Source Han Serif SC", "Noto Serif SC", "NSimSun", "SimSun", Georgia, serif !important;
}
`;
    doc.head.appendChild(serifEl);
  }
  if (doc.getElementById(UPDATE_MODAL_WEB_CSS_ID)) return;
  const el = doc.createElement('style');
  el.id = UPDATE_MODAL_WEB_CSS_ID;
  el.textContent = `
@keyframes ltUpdCardEnter {
  0% { opacity: 0; transform: translate3d(0, 10px, 0) scale(0.985); }
  70% { opacity: 1; transform: translate3d(0, -1px, 0) scale(1.002); }
  100% { opacity: 1; transform: translate3d(0, 0, 0) scale(1); }
}
@keyframes ltUpdDotPulse {
  0%, 100% { transform: scale(1); opacity: 1; }
  50% { transform: scale(1.42); opacity: 0.48; }
}
@keyframes ltUpdArrowNudge {
  0%, 100% { transform: translateX(0); opacity: 0.72; }
  50% { transform: translateX(3px); opacity: 1; }
}
@keyframes ltUpdHeroSheen {
  0%, 64% { transform: translateX(-150%) skewX(-18deg); opacity: 0; }
  78% { opacity: 0.36; }
  100% { transform: translateX(220%) skewX(-18deg); opacity: 0; }
}
@keyframes ltUpdProgressShimmer {
  0% { background-position: 200% 0; }
  100% { background-position: -200% 0; }
}
@keyframes ltUpdConfirmPop {
  0% { transform: scale(0.92); }
  58% { transform: scale(1.035); }
  100% { transform: scale(1); }
}
[data-upd-enter="1"] {
  animation: ltUpdCardEnter 0.32s cubic-bezier(0.22, 1.18, 0.36, 1) both;
}
[data-upd-dot="1"] {
  animation: ltUpdDotPulse 2.2s ease-in-out infinite;
}
[data-upd-arrow="1"] {
  animation: ltUpdArrowNudge 2.1s ease-in-out infinite;
}
[data-upd-hero-sheen="1"] {
  animation: ltUpdHeroSheen 6.2s ease-in-out infinite;
}
[data-upd-hero-card="1"] {
  transition: transform 0.22s cubic-bezier(0.22, 1.24, 0.36, 1), border-color 0.22s ease, box-shadow 0.22s ease;
}
[data-upd-hero-card="1"]:hover {
  transform: translateY(-1.5px);
}
[data-upd-primary-btn="1"] {
  transition: transform 0.18s cubic-bezier(0.22, 1.32, 0.36, 1), filter 0.18s ease, box-shadow 0.22s ease, background-color 0.2s ease;
}
[data-upd-primary-btn="1"]:hover:not([aria-disabled="true"]) {
  transform: translateY(-1.5px);
  filter: brightness(1.05);
}
[data-upd-primary-btn="1"]:active:not([aria-disabled="true"]) {
  transform: scale(0.975);
}
[data-upd-primary-btn="ready"] {
  animation: ltUpdConfirmPop 0.34s cubic-bezier(0.22, 1.34, 0.36, 1) both;
  transition: transform 0.18s cubic-bezier(0.22, 1.32, 0.36, 1), filter 0.18s ease, box-shadow 0.22s ease;
}
[data-upd-primary-btn="ready"]:hover {
  transform: translateY(-1.5px);
  filter: brightness(1.05);
}
[data-upd-progress-fill="1"] {
  background-image: linear-gradient(
    110deg,
    rgba(255, 255, 255, 0.14) 22%,
    rgba(255, 255, 255, 0.34) 50%,
    rgba(255, 255, 255, 0.14) 78%
  );
  background-size: 220% 100%;
  animation: ltUpdProgressShimmer 1.45s linear infinite;
  transition: width 180ms cubic-bezier(0.22, 1, 0.36, 1);
}
[data-upd-trust-pop="1"] {
  animation: ltUpdConfirmPop 0.3s cubic-bezier(0.22, 1.35, 0.36, 1) both;
}
@media (prefers-reduced-motion: reduce) {
  [data-upd-enter="1"],
  [data-upd-dot="1"],
  [data-upd-arrow="1"],
  [data-upd-hero-sheen="1"],
  [data-upd-primary-btn="ready"],
  [data-upd-progress-fill="1"],
  [data-upd-trust-pop="1"] {
    animation: none !important;
  }
  [data-upd-hero-card="1"],
  [data-upd-primary-btn="1"],
  [data-upd-progress-fill="1"] {
    transition: none !important;
  }
}
`;
  doc.head.appendChild(el);
}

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

function WarnTriangleIcon({ size = 16, color }: { size?: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M12 9v4m0 4h.01M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z"
        stroke={color}
        strokeWidth={2.1}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

function ArrowRightMiniIcon({ color }: { color: string }) {
  return (
    <Svg width={13} height={13} viewBox="0 0 24 24" fill="none">
      <Path
        d="M5 12h14m-5-5 5 5-5 5"
        stroke={color}
        strokeWidth={2.4}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

export function AppUpdateModal(): React.JSX.Element | null {
  const { palette, isDark, icon } = useAppTheme();
  const reduceMotion = useReduceMotion();
  const s = useMemo(() => createStyles(palette, isDark), [palette, isDark]);
  const visible = useAppStore((st) => st.updatePromptVisible);
  const status = useAppStore((st) => st.updateCheckStatus);
  const release = useAppStore((st) => st.updateRelease);
  const appRuntimeVersion = useAppStore((st) => st.appRuntimeVersion);
  const downloadStatus = useAppStore((st) => st.updateDownloadStatus);
  const downloadProgress = useAppStore((st) => st.updateDownloadProgress);
  const downloadError = useAppStore((st) => st.updateDownloadError);
  const downloadedFileName = useAppStore((st) => st.updateDownloadedFileName);
  const downloadedFilePath = useAppStore((st) => st.updateDownloadedFilePath);
  const checksumVerified = useAppStore((st) => st.updateChecksumVerified);
  const dismissUpdatePrompt = useAppStore((st) => st.dismissUpdatePrompt);
  const startUpdateDownload = useAppStore((st) => st.startUpdateDownload);
  const reopenDownloadedUpdate = useAppStore((st) => st.reopenDownloadedUpdate);
  const openInstallPermissionSettings = useAppStore((st) => st.openInstallPermissionSettings);
  const revealDownloadedUpdate = useAppStore((st) => st.revealDownloadedUpdate);
  const cancelUpdateDownload = useAppStore((st) => st.cancelUpdateDownload);
  const showToast = useAppStore((st) => st.showToast);

  const [openingLink, setOpeningLink] = useState(false);
  const [detailsExpanded, setDetailsExpanded] = useState(false);

  // 原生端流体进度条平滑插值
  const nativeProgressAnim = useRef(new Animated.Value(0)).current;
  const nativeBtnPop = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    ensureUpdateModalWebCss();
  }, []);

  useEffect(() => {
    if (!visible) {
      setDetailsExpanded(false);
    }
  }, [visible]);

  const isDesktop = isTauriDesktop();
  const targetPlatform: 'android' | 'desktop-windows' | 'web' | 'ios' = isDesktop
    ? 'desktop-windows'
    : Platform.OS === 'android'
      ? 'android'
      : Platform.OS === 'ios'
        ? 'ios'
        : 'web';

  const targetInfo = useMemo(
    () => (release ? getReleaseAssetForPlatform(release, targetPlatform) : null),
    [release, targetPlatform]
  );
  const targetAsset = targetInfo?.asset ?? null;
  const isInAppDownload = targetAsset !== null;
  const hasCachedPackage = Boolean(
    isInAppDownload &&
      targetAsset &&
      downloadedFileName ===
        (isDesktop ? targetAsset.name : sanitizeApkFileName(targetAsset.name)) &&
      (isDesktop || Boolean(downloadedFilePath))
  );

  const primaryAction = useMemo(
    () =>
      resolveUpdatePrimaryAction({
        downloadStatus,
        downloadProgress,
        isDesktop,
        targetPlatform,
        isInAppDownload,
        hasCachedPackage,
        checksumVerified,
        targetVersion: release?.version ?? '',
      }),
    [
      checksumVerified,
      downloadProgress,
      downloadStatus,
      hasCachedPackage,
      isDesktop,
      isInAppDownload,
      release?.version,
      targetPlatform,
    ]
  );

  const parsedNotes = useMemo(
    () => extractReleaseHighlights(release?.body ?? '', 3),
    [release?.body]
  );

  const brandStyle = useMemo(
    () => resolveUpdateBrandStyle(icon, isDark),
    [icon, isDark]
  );

  useEffect(() => {
    if (Platform.OS === 'web') return;
    if (reduceMotion) {
      nativeProgressAnim.setValue(primaryAction.fillPercent);
      return;
    }
    Animated.timing(nativeProgressAnim, {
      toValue: primaryAction.fillPercent,
      duration: 220,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: false,
    }).start();
  }, [nativeProgressAnim, primaryAction.fillPercent, reduceMotion]);

  useEffect(() => {
    if (Platform.OS === 'web' || reduceMotion || primaryAction.medallionMode !== 'ready') {
      nativeBtnPop.setValue(1);
      return;
    }
    nativeBtnPop.setValue(0.93);
    Animated.spring(nativeBtnPop, {
      toValue: 1,
      damping: 12,
      stiffness: 340,
      mass: 0.65,
      useNativeDriver: true,
    }).start();
  }, [nativeBtnPop, primaryAction.medallionMode, reduceMotion]);

  if (!visible || !release) {
    return null;
  }

  const isWeb = Platform.OS === 'web';
  const isNewAvailable = status === 'available';
  const isDownloading = downloadStatus === 'downloading';
  const isBusy = downloadStatus === 'downloading' || downloadStatus === 'installing';
  const currentVersionText = appRuntimeVersion || appVersion || '';
  const publishedDate = formatPublishedDate(release.publishedAt);
  const customReleaseTitle =
    release.name &&
    release.name.trim() !== `晴语 v${release.version}` &&
    release.name.trim() !== `v${release.version}`
      ? release.name.trim()
      : null;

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

  const handlePrimaryPress = () => {
    if (primaryAction.disabled) return;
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

  // 自定义紧凑顶部状态栏（取消 SheetModal 默认双行大头，为方案 A 版本舞台让出呼吸空间）
  const headerContent = (
    <View style={s.customHeaderRow}>
      <View
        style={[
          s.statusBadgePill,
          {
            backgroundColor: isNewAvailable ? palette.warmSoft : palette.pineSoft,
            borderColor: isNewAvailable ? palette.warmBorder : palette.pineBorder,
          },
        ]}
      >
        <View
          {...(isWeb && !reduceMotion
            ? ({ dataSet: { updDot: '1' } } as Record<string, unknown>)
            : {})}
          style={[
            s.statusDot,
            { backgroundColor: isNewAvailable ? palette.warm : palette.pine },
          ]}
        />
        <Text
          style={[
            s.statusBadgeText,
            {
              color: isNewAvailable
                ? isDark
                  ? '#FFAE78'
                  : palette.warmDeep
                : palette.pine,
            },
          ]}
        >
          {isNewAvailable ? '发现新版本' : '版本详情'}
        </Text>
      </View>
      {publishedDate ? (
        <Text style={s.headerDateText} numberOfLines={1}>
          {publishedDate}
        </Text>
      ) : null}
    </View>
  );

  const renderPrimaryIcon = () => {
    if (primaryAction.iconKind === 'spinner') {
      return <ActivityIndicator size="small" color="#FFFFFF" />;
    }
    if (primaryAction.iconKind === 'check') {
      return <CheckIcon size={16} color="#FFFFFF" strokeWidth={2.5} />;
    }
    if (primaryAction.iconKind === 'warn') {
      return <WarnTriangleIcon size={16} color="#FFFFFF" />;
    }
    if (primaryAction.iconKind === 'external') {
      return <ExternalLinkIcon size={15} color="#FFFFFF" />;
    }
    return <DownloadIcon size={16} color="#FFFFFF" strokeWidth={2.1} />;
  };

  const footer = (
    <View style={s.footer}>
      {/* 主按钮：原地变形流体进度胶囊（零布局跳动） */}
      <Animated.View
        style={[
          s.primaryWrap,
          Platform.OS !== 'web' ? { transform: [{ scale: nativeBtnPop }] } : null,
        ]}
      >
        <Pressable
          testID="update-primary-action-btn"
          accessibilityRole="button"
          accessibilityLabel={primaryAction.label}
          accessibilityState={{ disabled: primaryAction.disabled }}
          disabled={primaryAction.disabled}
          onPress={handlePrimaryPress}
          {...(isWeb
            ? ({
                dataSet: {
                  updPrimaryBtn:
                    primaryAction.medallionMode === 'ready' ? 'ready' : '1',
                },
              } as Record<string, unknown>)
            : {})}
          style={({ pressed }) => [
            s.primaryBtn,
            primaryAction.showCancel && s.primaryBtnWithCancel,
            pressed && !primaryAction.disabled && s.pressed,
          ]}
        >
          {/* 流体进度填充层（下载中实时平滑推进） */}
          {primaryAction.fillPercent > 0 ? (
            isWeb ? (
              <View
                testID="update-fluid-progress-fill"
                pointerEvents="none"
                {...({ dataSet: { updProgressFill: '1' } } as Record<string, unknown>)}
                style={[
                  s.progressFillLayer,
                  { width: `${primaryAction.fillPercent}%` },
                ]}
              />
            ) : (
              <Animated.View
                testID="update-fluid-progress-fill"
                pointerEvents="none"
                style={[
                  s.progressFillLayer,
                  {
                    width: nativeProgressAnim.interpolate({
                      inputRange: [0, 100],
                      outputRange: ['0%', '100%'],
                    }),
                    backgroundColor: 'rgba(255, 255, 255, 0.22)',
                  },
                ]}
              />
            )
          ) : null}

          <View style={s.primaryInner}>
            {renderPrimaryIcon()}
            <Text style={s.primaryBtnText} numberOfLines={1}>
              {primaryAction.label}
            </Text>
          </View>
        </Pressable>

        {primaryAction.showCancel ? (
          <Pressable
            testID="update-cancel-download-btn"
            accessibilityRole="button"
            accessibilityLabel="取消下载"
            hitSlop={resolveTouchHitSlop(32)}
            onPress={cancelUpdateDownload}
            style={({ pressed }) => [s.inlineCancelBtn, pressed && s.pressed]}
          >
            <Text style={s.inlineCancelText}>取消</Text>
          </Pressable>
        ) : null}
      </Animated.View>

      {/* 固定占位实时元信息行（速率 / 线路 / 校验提示，避免切换状态时上下抖动） */}
      <Text testID="update-live-meta" style={s.liveMetaText} numberOfLines={2}>
        {primaryAction.liveMeta}
      </Text>

      {/* 已下载态桌面端/安卓快捷辅助操作 */}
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

      {/* 单行清爽次级操作栏 */}
      <View style={s.secondaryRow}>
        <Pressable
          accessibilityRole="link"
          accessibilityLabel="在浏览器打开 GitHub 发布页"
          hitSlop={resolveTouchHitSlop(32)}
          onPress={() => void openBrowserUrl(release.htmlUrl || GITHUB_LATEST_RELEASE_URL)}
          style={({ pressed }) => [s.ghostLink, pressed && s.pressed]}
        >
          <GitHubIcon size={14} color={palette.pine} />
          <Text style={s.ghostLinkText}>GitHub 发布页</Text>
          <ExternalLinkIcon size={12} color={palette.pine} />
        </Pressable>

        <View style={s.dismissGroup}>
          {isNewAvailable && !isBusy ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`忽略版本 v${release.version}`}
              hitSlop={resolveTouchHitSlop(32)}
              onPress={() => void dismissUpdatePrompt(true)}
              style={({ pressed }) => [s.textAction, pressed && s.pressed]}
            >
              <Text style={s.ignoreText}>忽略此版</Text>
            </Pressable>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={isDownloading ? '后台隐藏更新弹窗' : '稍后提醒'}
            hitSlop={resolveTouchHitSlop(32)}
            onPress={() => void dismissUpdatePrompt(false)}
            style={({ pressed }) => [s.textAction, pressed && s.pressed]}
          >
            <Text style={s.laterText}>{isDownloading ? '收起' : '稍后提醒'}</Text>
          </Pressable>
        </View>
      </View>
    </View>
  );

  const trustBadgeChecked = downloadStatus === 'downloaded' && checksumVerified;

  return (
    <SheetModal
      testID="app-update-modal"
      visible={visible}
      onClose={() => void dismissUpdatePrompt(false)}
      headerContent={headerContent}
      footer={footer}
    >
      <View style={s.body}>
        {/* 1. 一体式朝霞光晕版本跃迁舞台（左侧图标 100% 联动当前外观内置图标设置） */}
        <View
          testID="update-hero-stage"
          {...(isWeb
            ? ({
                dataSet: {
                  updHeroCard: '1',
                  ...(!reduceMotion ? { updEnter: '1' } : {}),
                },
              } as Record<string, unknown>)
            : {})}
          style={[s.heroCard, { borderColor: palette.pineBorder }]}
        >
          {isWeb ? (
            <View
              pointerEvents="none"
              style={[
                s.heroAmbientWash,
                {
                  backgroundImage: `radial-gradient(circle at 92% 10%, ${brandStyle.glowColor} 0%, transparent 64%)`,
                } as unknown as ViewStyle,
              ]}
            />
          ) : null}
          {isWeb && !reduceMotion ? (
            <View
              pointerEvents="none"
              {...({ dataSet: { updHeroSheen: '1' } } as Record<string, unknown>)}
              style={[
                s.heroSheen,
                {
                  backgroundImage: isDark
                    ? 'linear-gradient(90deg, transparent, rgba(255,255,255,0.08), transparent)'
                    : 'linear-gradient(90deg, transparent, rgba(255,255,255,0.52), transparent)',
                } as unknown as ViewStyle,
              ]}
            />
          ) : null}

          <View style={s.heroRow}>
            <UpdateBrandMedallion
              testID="update-brand-medallion"
              icon={icon}
              isDark={isDark}
              mode={primaryAction.medallionMode}
              reduceMotion={reduceMotion}
              size={54}
            />

            <View style={s.heroCopy}>
              <Text style={s.heroBrandEyebrow} numberOfLines={1}>
                晴语 LumiTalk · {APP_AUTHOR}
              </Text>

              <View style={s.versionTransitionRow}>
                {currentVersionText ? (
                  <>
                    <Text style={s.oldVersionText} numberOfLines={1}>
                      v{currentVersionText}
                    </Text>
                    <View
                      {...(isWeb && !reduceMotion
                        ? ({ dataSet: { updArrow: '1' } } as Record<string, unknown>)
                        : {})}
                      style={s.arrowWrap}
                    >
                      <ArrowRightMiniIcon color={palette.pine} />
                    </View>
                  </>
                ) : null}
                <Text
                  {...DAWN_SERIF_WEB_ATTR}
                  testID="update-target-version"
                  style={s.newVersionText}
                  numberOfLines={1}
                >
                  v{release.version}
                </Text>
                {isNewAvailable ? (
                  <View style={s.newChip}>
                    <Text style={s.newChipText}>NEW</Text>
                  </View>
                ) : null}
              </View>

              {customReleaseTitle ? (
                <Text style={s.releaseSubtitle} numberOfLines={2}>
                  {customReleaseTitle}
                </Text>
              ) : null}
            </View>
          </View>
        </View>

        {/* 2. 结构化本版升级亮点卡（提炼要点 + 可折叠完整技术明细） */}
        <View
          testID="update-highlights-card"
          {...(isWeb && !reduceMotion
            ? ({ dataSet: { updEnter: '1' } } as Record<string, unknown>)
            : {})}
          style={[
            s.highlightsCard,
            isWeb && !reduceMotion
              ? ({ animationDelay: '55ms' } as unknown as ViewStyle)
              : null,
          ]}
        >
          <View style={s.highlightsHeader}>
            <Text style={s.highlightsHeading}>本版升级亮点</Text>
            {parsedNotes.hasExtraDetails ? (
              <Pressable
                testID="update-toggle-details-btn"
                accessibilityRole="button"
                accessibilityState={{ expanded: detailsExpanded }}
                accessibilityLabel={detailsExpanded ? '收起完整更新明细' : '展开完整更新明细'}
                hitSlop={resolveTouchHitSlop(32)}
                onPress={() => setDetailsExpanded((prev) => !prev)}
                style={({ pressed }) => [s.detailsToggleBtn, pressed && s.pressed]}
              >
                <Text style={s.detailsToggleText}>
                  {detailsExpanded ? '收起明细' : '展开明细'}
                </Text>
                <View
                  style={{
                    transform: [{ rotate: detailsExpanded ? '90deg' : '0deg' }],
                  }}
                >
                  <ChevronIcon size={12} color={palette.pine} />
                </View>
              </Pressable>
            ) : null}
          </View>

          <View style={s.highlightsList}>
            {parsedNotes.highlights.map((item, index) => (
              <View
                key={`${item.title}-${index}`}
                {...(isWeb && !reduceMotion
                  ? ({ dataSet: { updEnter: '1' } } as Record<string, unknown>)
                  : {})}
                style={[
                  s.highlightRow,
                  isWeb && !reduceMotion
                    ? ({ animationDelay: `${85 + index * 45}ms` } as unknown as ViewStyle)
                    : null,
                ]}
              >
                <View
                  style={[
                    s.highlightDot,
                    {
                      backgroundColor:
                        item.tone === 'warm' ? palette.warm : palette.pine,
                    },
                  ]}
                />
                <Text style={s.highlightText}>
                  <Text style={s.highlightTitle}>{item.title}</Text>
                  {item.summary ? (
                    <Text style={s.highlightSummary}> — {item.summary}</Text>
                  ) : null}
                </Text>
              </View>
            ))}
          </View>

          {detailsExpanded ? (
            <View testID="update-full-notes-box" style={s.fullNotesBox}>
              <Text selectable style={s.fullNotesText}>
                {parsedNotes.fullNotes}
              </Text>
            </View>
          ) : null}
        </View>

        {/* 3. 精炼安装包信任胶带（告别臃肿文件大卡，下载校验通过自动切换高亮徽章） */}
        {targetAsset && targetInfo ? (
          <View
            testID="update-asset-trust-strip"
            {...(isWeb && !reduceMotion
              ? ({ dataSet: { updEnter: '1' } } as Record<string, unknown>)
              : {})}
            style={[
              s.trustStrip,
              trustBadgeChecked && {
                borderColor: palette.pineBorder,
                backgroundColor: palette.pineSoft,
              },
              isWeb && !reduceMotion
                ? ({ animationDelay: '110ms' } as unknown as ViewStyle)
                : null,
            ]}
          >
            <View style={s.trustLeft}>
              <ShieldIcon size={15} color={palette.pine} strokeWidth={2} />
              <Text style={s.trustPrimaryText} numberOfLines={1}>
                {targetInfo.label}
              </Text>
              {targetAsset.sizeBytes > 0 ? (
                <Text style={s.trustSizeText} numberOfLines={1}>
                  · {formatByteSize(targetAsset.sizeBytes)}
                </Text>
              ) : null}
            </View>
            <View
              {...(isWeb && trustBadgeChecked && !reduceMotion
                ? ({ dataSet: { updTrustPop: '1' } } as Record<string, unknown>)
                : {})}
              style={[
                s.trustPill,
                trustBadgeChecked
                  ? { backgroundColor: palette.primarySolid }
                  : { backgroundColor: palette.pineSoft },
              ]}
            >
              {trustBadgeChecked ? (
                <CheckIcon size={10} color="#FFFFFF" strokeWidth={2.8} />
              ) : null}
              <Text
                style={[
                  s.trustPillText,
                  trustBadgeChecked ? { color: '#FFFFFF' } : { color: palette.pine },
                ]}
              >
                {trustBadgeChecked ? 'SHA-256 已验' : 'SHA-256 护航'}
              </Text>
            </View>
          </View>
        ) : isDesktop ? (
          <View style={s.trustStrip}>
            <View style={s.trustLeft}>
              <ShieldIcon size={15} color={palette.muted} strokeWidth={2} />
              <Text style={s.trustPrimaryText} numberOfLines={1}>
                未检测到 Windows 安装包，请前往发布页查看
              </Text>
            </View>
            <View style={[s.trustPill, { backgroundColor: palette.surfaceSubtle }]}>
              <Text style={[s.trustPillText, { color: palette.muted }]}>发布页</Text>
            </View>
          </View>
        ) : null}

        {/* 4. 权限 / 错误反馈槽（仅异常态出现，常态与下载态零侵入） */}
        {downloadStatus === 'permission_required' && downloadError ? (
          <View testID="update-permission-card" style={s.warnCard}>
            <Text accessibilityRole="alert" style={s.warnText}>
              {downloadError}
            </Text>
          </View>
        ) : null}

        {downloadStatus === 'error' && downloadError ? (
          <View testID="update-error-card" style={s.errorCard}>
            <Text accessibilityRole="alert" style={s.errorText}>
              {downloadError}
            </Text>
            <Pressable
              accessibilityRole="link"
              accessibilityLabel="改用浏览器下载"
              hitSlop={resolveTouchHitSlop(36)}
              onPress={() =>
                void openBrowserUrl(
                  targetAsset?.downloadUrl ?? release.htmlUrl
                )
              }
              style={({ pressed }) => [s.errorLink, pressed && s.pressed]}
            >
              <Text style={s.errorLinkText}>改用浏览器下载</Text>
              <ExternalLinkIcon size={13} color={isDark ? '#FF9A85' : '#A2422B'} />
            </Pressable>
          </View>
        ) : null}
      </View>
    </SheetModal>
  );
}

function createStyles(palette: AppSurfacePalette, isDark: boolean) {
  const dangerBg = isDark ? 'rgba(255, 118, 92, 0.14)' : '#FDF0EC';
  const dangerBorder = isDark ? 'rgba(255, 118, 92, 0.30)' : 'rgba(162, 66, 43, 0.20)';
  const dangerText = isDark ? '#FF9A85' : '#9F3E28';

  const webGlassCardShadow =
    Platform.OS === 'web'
      ? ({
          backdropFilter: 'blur(16px)',
          WebkitBackdropFilter: 'blur(16px)',
          boxShadow: isDark
            ? '0 10px 26px rgba(0, 0, 0, 0.34), inset 0 1px 0 rgba(255, 255, 255, 0.12)'
            : '0 6px 18px rgba(25, 74, 59, 0.055), inset 0 1px 0 rgba(255, 255, 255, 0.88)',
        } as unknown as ViewStyle)
      : null;

  const webPrimaryShadow =
    Platform.OS === 'web'
      ? ({
          boxShadow: isDark
            ? '0 10px 24px rgba(0, 0, 0, 0.44), inset 0 1px 0 rgba(255, 255, 255, 0.18)'
            : '0 8px 20px rgba(25, 94, 71, 0.26), inset 0 1px 0 rgba(255, 255, 255, 0.22)',
        } as unknown as ViewStyle)
      : {
          shadowColor: palette.primarySolid,
          shadowOpacity: 0.24,
          shadowRadius: 10,
          shadowOffset: { width: 0, height: 4 },
          elevation: 3,
        };

  return StyleSheet.create({
    customHeaderRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    statusBadgePill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 999,
      borderWidth: 1,
    },
    statusDot: {
      width: 7,
      height: 7,
      borderRadius: 4,
    },
    statusBadgeText: {
      fontSize: 12,
      fontWeight: '700',
    },
    headerDateText: {
      fontSize: 12,
      fontWeight: '500',
      color: palette.subtle,
      fontVariant: ['tabular-nums'],
    },
    body: {
      gap: 12,
      paddingBottom: 8,
    },
    heroCard: {
      position: 'relative',
      overflow: 'hidden',
      borderRadius: 20,
      borderWidth: 1,
      backgroundColor: palette.surfaceTranslucent,
      padding: 16,
      ...webGlassCardShadow,
    },
    heroAmbientWash: {
      position: 'absolute',
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
    },
    heroSheen: {
      position: 'absolute',
      top: -10,
      bottom: -10,
      left: 0,
      width: '44%',
    },
    heroRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 14,
    },
    heroCopy: {
      flex: 1,
      minWidth: 0,
      gap: 4,
    },
    heroBrandEyebrow: {
      fontSize: 12,
      fontWeight: '600',
      color: palette.muted,
    },
    versionTransitionRow: {
      flexDirection: 'row',
      alignItems: 'center',
      flexWrap: 'wrap',
      gap: 6,
    },
    oldVersionText: {
      fontSize: 13,
      fontWeight: '500',
      color: palette.subtle,
      textDecorationLine: 'line-through',
      fontVariant: ['tabular-nums'],
    },
    arrowWrap: {
      alignItems: 'center',
      justifyContent: 'center',
    },
    newVersionText: {
      fontFamily: DAWN_SERIF,
      fontSize: 22,
      lineHeight: 26,
      fontWeight: '700',
      color: palette.ink,
      letterSpacing: -0.3,
      fontVariant: ['tabular-nums'],
    },
    newChip: {
      paddingHorizontal: 6,
      paddingVertical: 2,
      borderRadius: 6,
      backgroundColor: palette.warmSoft,
      borderWidth: 1,
      borderColor: palette.warmBorder,
    },
    newChipText: {
      fontSize: 10,
      fontWeight: '800',
      letterSpacing: 0.4,
      color: isDark ? '#FFAE78' : palette.warmDeep,
    },
    releaseSubtitle: {
      fontSize: 12.5,
      lineHeight: 18,
      color: palette.muted,
    },
    highlightsCard: {
      borderRadius: 18,
      borderWidth: 1,
      borderColor: palette.hairline,
      backgroundColor: palette.surfaceTranslucent,
      padding: 16,
      gap: 12,
      ...webGlassCardShadow,
    },
    highlightsHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    highlightsHeading: {
      fontSize: 13.5,
      fontWeight: '700',
      color: palette.ink,
    },
    detailsToggleBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 999,
      backgroundColor: palette.pineSoft,
    },
    detailsToggleText: {
      fontSize: 12,
      fontWeight: '600',
      color: palette.pine,
    },
    highlightsList: {
      gap: 10,
    },
    highlightRow: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 10,
    },
    highlightDot: {
      width: 6,
      height: 6,
      borderRadius: 3,
      marginTop: 7,
      flexShrink: 0,
    },
    highlightText: {
      flex: 1,
      fontSize: 13,
      lineHeight: 20,
      color: palette.muted,
    },
    highlightTitle: {
      fontWeight: '700',
      color: palette.ink,
    },
    highlightSummary: {
      fontWeight: '400',
      color: palette.muted,
    },
    fullNotesBox: {
      paddingTop: 12,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: palette.hairlineStrong,
    },
    fullNotesText: {
      fontSize: 12.5,
      lineHeight: 21,
      color: palette.muted,
    },
    trustStrip: {
      minHeight: 42,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 14,
      backgroundColor: palette.surfaceSubtle,
      borderWidth: 1,
      borderColor: palette.hairline,
    },
    trustLeft: {
      flex: 1,
      minWidth: 0,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },
    trustPrimaryText: {
      fontSize: 12.5,
      fontWeight: '600',
      color: palette.ink,
      flexShrink: 1,
    },
    trustSizeText: {
      fontSize: 12,
      fontWeight: '500',
      color: palette.muted,
      fontVariant: ['tabular-nums'],
      flexShrink: 0,
    },
    trustPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 9,
      paddingVertical: 4,
      borderRadius: 999,
      flexShrink: 0,
    },
    trustPillText: {
      fontSize: 11.5,
      fontWeight: '700',
    },
    warnCard: {
      borderRadius: 14,
      backgroundColor: palette.warmSoft,
      borderWidth: 1,
      borderColor: palette.warmBorder,
      padding: 12,
    },
    warnText: {
      fontSize: 12.5,
      lineHeight: 19,
      color: isDark ? '#FFD099' : '#8D5518',
    },
    errorCard: {
      borderRadius: 14,
      backgroundColor: dangerBg,
      borderWidth: 1,
      borderColor: dangerBorder,
      padding: 12,
      gap: 8,
    },
    errorText: {
      fontSize: 12.5,
      lineHeight: 19,
      color: dangerText,
    },
    errorLink: {
      minHeight: 36,
      flexDirection: 'row',
      alignItems: 'center',
      alignSelf: 'flex-start',
      gap: 4,
      paddingVertical: 4,
    },
    errorLinkText: {
      fontSize: 12.5,
      fontWeight: '700',
      color: dangerText,
    },
    footer: {
      gap: 8,
    },
    primaryWrap: {
      position: 'relative',
      justifyContent: 'center',
    },
    primaryBtn: {
      position: 'relative',
      overflow: 'hidden',
      minHeight: 50,
      borderRadius: 16,
      backgroundColor: palette.primarySolid,
      borderWidth: 1,
      borderColor: palette.pineBorder,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 16,
      ...webPrimaryShadow,
    },
    primaryBtnWithCancel: {
      paddingRight: 72,
    },
    progressFillLayer: {
      position: 'absolute',
      top: 0,
      bottom: 0,
      left: 0,
    },
    primaryInner: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
    },
    primaryBtnText: {
      color: '#FFFFFF',
      fontSize: 15,
      fontWeight: '700',
      fontVariant: ['tabular-nums'],
    },
    inlineCancelBtn: {
      position: 'absolute',
      right: 8,
      minHeight: 34,
      minWidth: 52,
      paddingHorizontal: 12,
      borderRadius: 11,
      backgroundColor: 'rgba(0, 0, 0, 0.24)',
      alignItems: 'center',
      justifyContent: 'center',
    },
    inlineCancelText: {
      color: '#FFFFFF',
      fontSize: 12,
      fontWeight: '700',
    },
    liveMetaText: {
      minHeight: 18,
      textAlign: 'center',
      fontSize: 12,
      lineHeight: 18,
      color: palette.muted,
      fontVariant: ['tabular-nums'],
    },
    quickRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
    },
    quickChip: {
      flex: 1,
      minHeight: 44,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: palette.pineBorder,
      backgroundColor: palette.pineSoft,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 12,
    },
    quickChipText: {
      fontSize: 13,
      fontWeight: '600',
      color: palette.pine,
    },
    secondaryRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
      paddingTop: 6,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: palette.hairline,
    },
    ghostLink: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      minHeight: 40,
      paddingHorizontal: 2,
    },
    ghostLinkText: {
      fontSize: 12.5,
      fontWeight: '600',
      color: palette.pine,
    },
    dismissGroup: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
    },
    textAction: {
      minHeight: 40,
      justifyContent: 'center',
      paddingHorizontal: 4,
    },
    ignoreText: {
      fontSize: 12.5,
      color: palette.subtle,
      fontWeight: '500',
    },
    laterText: {
      fontSize: 13,
      color: palette.ink,
      fontWeight: '600',
    },
    pressed: {
      opacity: 0.78,
      transform: [{ scale: 0.975 }],
    },
  });
}
