import React, { useEffect, useMemo, useState } from 'react';
import {
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { radius, resolveTouchHitSlop } from '../theme/tokens';
import {
  ChevronIcon,
  DownloadIcon,
  LockIcon,
  ShieldIcon,
} from './Icons';
import { useReduceMotion } from './ScreenShell';
import {
  buildReadingBreakdownItems,
  buildReadingBreakdownSummary,
  resolveBackupAudioSummary,
  type DataVaultAudioCounts,
  type DataVaultReadingStats,
} from './settingsDataVaultLogic';
import { useAppTheme } from './useAppTheme';
import { SwitchControl } from './SwitchIndicator';

export interface SettingsDataVaultCardProps {
  knowledgeCount: number;
  careProfileCount: number;
  voiceCount: number;
  readingStats: DataVaultReadingStats;
  audioCounts: DataVaultAudioCounts;
  includeRecordings: boolean;
  recordingChoice: boolean | null;
  audioSizeHint: string;
  audioSwitchDisabled: boolean;
  onToggleIncludeRecordings: (next: boolean) => void;
  comicOptions?: { include: boolean; onChange: (next: boolean) => void };
  privacyNotice: string;
  onExportBackup: () => void;
  onImportBackup: () => void;
}

const VAULT_CSS_ID = 'qingyu-data-vault-motion-css';

const WEB_NOWRAP_STYLE: TextStyle | undefined =
  Platform.OS === 'web'
    ? ({ whiteSpace: 'nowrap', flexShrink: 0 } as unknown as TextStyle)
    : undefined;

const WEB_NO_OUTLINE_STYLE: ViewStyle | undefined =
  Platform.OS === 'web'
    ? ({ outlineStyle: 'none' } as unknown as ViewStyle)
    : undefined;

const TABULAR_STYLE: TextStyle = { fontVariant: ['tabular-nums'] };

export function ensureDataVaultWebMotionCss(): void {
  if (Platform.OS !== 'web' || typeof document === 'undefined') return;
  if (document.getElementById(VAULT_CSS_ID)) return;
  const styleEl = document.createElement('style');
  styleEl.id = VAULT_CSS_ID;
  styleEl.textContent = `
@keyframes dvReveal {
  0% { opacity: 0; transform: translateY(10px) scale(0.99); }
  100% { opacity: 1; transform: translateY(0) scale(1); }
}
@keyframes dvExpandIn {
  0% { opacity: 0; transform: translateY(-4px); }
  100% { opacity: 1; transform: translateY(0); }
}
@keyframes dvSheen {
  0%, 74% { transform: translateX(-140%) skewX(-18deg); opacity: 0; }
  84% { opacity: 0.48; }
  100% { transform: translateX(220%) skewX(-18deg); opacity: 0; }
}
[data-dv-reveal="1"] {
  animation: dvReveal 0.30s cubic-bezier(0.22, 1.16, 0.36, 1) both;
}
[data-dv-expand="1"] {
  animation: dvExpandIn 0.22s cubic-bezier(0.22, 1.14, 0.36, 1) both;
}
[data-dv-pill="1"] {
  transition: transform 0.18s cubic-bezier(0.22, 1.30, 0.36, 1), opacity 0.18s ease, box-shadow 0.2s ease, background-color 0.18s ease;
  cursor: pointer;
}
[data-dv-pill="1"]:hover {
  transform: translateY(-1px) scale(1.012);
}
[data-dv-pill="1"]:active {
  transform: scale(0.965);
}
[data-dv-shimmer="1"] {
  position: relative;
  overflow: hidden;
}
[data-dv-shimmer="1"]::after {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  width: 44%;
  pointer-events: none;
  background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.48), transparent);
  animation: dvSheen 4.4s ease-in-out infinite;
}
[data-dv-row] {
  transition: background-color 0.18s ease, transform 0.18s cubic-bezier(0.22, 1.24, 0.36, 1);
  cursor: pointer;
}
[data-dv-row="day"]:hover {
  background-color: rgba(25, 94, 71, 0.045);
}
[data-dv-row="dark"]:hover {
  background-color: rgba(71, 209, 158, 0.075);
}
[data-dv-row]:active {
  transform: scale(0.99);
}
[data-dv-chev="1"] {
  transition: transform 0.20s cubic-bezier(0.22, 1.28, 0.36, 1);
}
[data-dv-row]:hover [data-dv-chev="1"] {
  transform: translateX(2.5px);
}
@media (prefers-reduced-motion: reduce) {
  [data-dv-reveal="1"],
  [data-dv-expand="1"],
  [data-dv-shimmer="1"]::after {
    animation: none !important;
  }
  [data-dv-pill="1"],
  [data-dv-row],
  [data-dv-chev="1"] {
    transition: none !important;
  }
}
`;
  document.head.appendChild(styleEl);
}

/**
 * 方案 A · 朝霞冰透数据金库主卡：
 * - 零盒中盒：无框 3 列大字总览带 + 智能可展开 6 项明细条 + 0 录音自动隐藏；
 * - 底部「导出备份（流光松绿）」+「导入恢复」双胶囊，日夜双主题全适配。
 */
export function SettingsDataVaultCard({
  knowledgeCount,
  careProfileCount,
  voiceCount,
  readingStats,
  audioCounts,
  includeRecordings,
  recordingChoice,
  audioSizeHint,
  audioSwitchDisabled,
  onToggleIncludeRecordings,
  comicOptions,
  privacyNotice,
  onExportBackup,
  onImportBackup,
}: SettingsDataVaultCardProps): React.JSX.Element {
  const { palette, isDark } = useAppTheme();
  const reduceMotion = useReduceMotion();
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    ensureDataVaultWebMotionCss();
  }, []);

  const breakdownItems = useMemo(
    () => buildReadingBreakdownItems(readingStats),
    [readingStats]
  );
  const breakdownSummary = useMemo(
    () => buildReadingBreakdownSummary(readingStats),
    [readingStats]
  );
  const audioSummary = useMemo(
    () =>
      resolveBackupAudioSummary(
        audioCounts,
        includeRecordings,
        recordingChoice,
        audioSizeHint
      ),
    [audioCounts, includeRecordings, recordingChoice, audioSizeHint]
  );

  const pine = palette.pine;
  const pineBtnText = isDark ? '#071611' : '#FFFFFF';
  const pineSoft = isDark ? 'rgba(71, 209, 158, 0.15)' : 'rgba(25, 94, 71, 0.095)';
  const pineGlow = isDark ? 'rgba(71, 209, 158, 0.30)' : 'rgba(25, 94, 71, 0.24)';
  const warm = isDark ? '#FBBF24' : '#C26728';
  const warmSoft = isDark ? 'rgba(251, 191, 36, 0.14)' : 'rgba(194, 103, 40, 0.095)';
  const glassBg = isDark ? 'rgba(255, 255, 255, 0.055)' : 'rgba(255, 255, 255, 0.84)';
  const glassBorder = isDark ? 'rgba(255, 255, 255, 0.095)' : 'rgba(25, 45, 36, 0.08)';
  const slotBg = isDark ? 'rgba(255, 255, 255, 0.06)' : 'rgba(25, 45, 36, 0.048)';
  const hairline = isDark ? 'rgba(255, 255, 255, 0.09)' : 'rgba(25, 45, 36, 0.08)';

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
      ? ({ dataSet: { dvReveal: '1' } } as Record<string, unknown>)
      : {};
  const webExpandAttr =
    Platform.OS === 'web' && !reduceMotion
      ? ({ dataSet: { dvExpand: '1' } } as Record<string, unknown>)
      : {};
  const webPillAttr =
    Platform.OS === 'web'
      ? ({ dataSet: { dvPill: '1' } } as Record<string, unknown>)
      : {};
  const webShimmerPillAttr =
    Platform.OS === 'web' && !reduceMotion
      ? ({ dataSet: { dvPill: '1', dvShimmer: '1' } } as Record<string, unknown>)
      : webPillAttr;

  const coreStats = [
    { id: 'knowledge', num: knowledgeCount, label: '知识卡片' },
    { id: 'care', num: careProfileCount, label: '人际档案' },
    { id: 'voice', num: voiceCount, label: '语音记录' },
  ];

  return (
    <View
      testID="settings-data-vault-card"
      {...webRevealAttr}
      style={[
        s.card,
        { backgroundColor: glassBg, borderColor: glassBorder },
        glassWebStyle,
      ]}
    >
      {/* 1. Card Header */}
      <View style={s.headRow}>
        <View style={s.headLeft}>
          <View style={[s.shieldBox, { backgroundColor: pineSoft }]}>
            <ShieldIcon size={18} color={pine} />
          </View>
          <View style={s.headCopy}>
            <Text style={[s.headTitle, { color: palette.ink }]} numberOfLines={1}>
              本地数据备份
            </Text>
            <Text style={[s.headSub, { color: palette.muted }]} numberOfLines={2}>
              带走对话、书籍与阅读记录
            </Text>
          </View>
        </View>
        <View style={[s.localBadge, { backgroundColor: pineSoft }]}>
          <LockIcon size={11} color={pine} strokeWidth={2.2} />
          <Text style={[s.localBadgeText, { color: pine }, WEB_NOWRAP_STYLE]}>
            仅本机
          </Text>
        </View>
      </View>

      {/* 2. Frameless 3-Column Serif Stat Strip (No Box-in-Box!) */}
      <View
        testID="data-vault-core-stats"
        style={[s.statStrip, { backgroundColor: slotBg }]}
      >
        {coreStats.map((stat, idx) => (
          <View
            key={stat.id}
            style={[
              s.statCol,
              idx > 0 && {
                borderLeftWidth: StyleSheet.hairlineWidth,
                borderLeftColor: hairline,
              },
            ]}
          >
            <Text style={[s.statNum, { color: palette.ink }, TABULAR_STYLE]}>
              {stat.num}
            </Text>
            <Text style={[s.statLbl, { color: palette.muted }]}>{stat.label}</Text>
          </View>
        ))}
      </View>

      {/* 3. Smart Audio Row (Auto-Hidden When 0 Recordings!) */}
      {audioSummary.hasAudio ? (
        <View
          testID="data-vault-audio-row"
          style={[
            s.audioBox,
            {
              backgroundColor: audioSummary.useWarmAccent ? warmSoft : slotBg,
            },
          ]}
        >
          <View style={s.audioCopy}>
            <Text
              style={[
                s.audioTitle,
                { color: audioSummary.useWarmAccent ? warm : palette.ink },
              ]}
            >
              {audioSummary.title}
            </Text>
            <Text style={[s.audioSub, { color: palette.muted }]}>
              {audioSummary.subtitle}
            </Text>
          </View>
          <SwitchControl
            accessibilityLabel="备份包含通话录音"
            value={includeRecordings}
            onValueChange={onToggleIncludeRecordings}
            disabled={audioSwitchDisabled}
            trackColor={{
              false: isDark ? '#2E3645' : '#D2DBD6',
              true: palette.primarySolid,
            }}
            thumbColor="#FFFFFF"
          />
        </View>
      ) : null}

      {comicOptions ? (
        <View style={[s.audioBox, { backgroundColor: slotBg }]}>
          <View style={s.audioCopy}>
            <Text style={[s.audioTitle, { color: palette.ink }]}>备份本机导入的漫画页图</Text>
            <Text style={[s.audioSub, { color: palette.muted }]}>
              {comicOptions.include
                ? '页图会增大备份文件。「离线下载」中的漫画与视频不随备份迁移。'
                : '只保留漫画目录和学习记录，换设备时请保留原始 CBZ。'}
            </Text>
          </View>
          <SwitchControl
            accessibilityLabel="备份包含本机导入的漫画页图"
            value={comicOptions.include}
            onValueChange={comicOptions.onChange}
            disabled={audioSwitchDisabled}
            trackColor={{ false: isDark ? '#2E3645' : '#D2DBD6', true: palette.primarySolid }}
            thumbColor="#FFFFFF"
          />
        </View>
      ) : null}

      {/* 4. Collapsible 6-Item Reading Breakdown */}
      <View style={s.breakdownSection}>
        <Pressable
          testID="data-vault-breakdown-toggle"
          accessibilityRole="button"
          aria-expanded={expanded}
          accessibilityLabel={expanded ? '收起阅读与收藏明细' : '展开阅读与收藏明细'}
          hitSlop={resolveTouchHitSlop(34)}
          onPress={() => setExpanded((prev) => !prev)}
          {...webPillAttr}
          style={({ pressed }) => [
            s.breakdownToggle,
            { backgroundColor: slotBg },
            WEB_NO_OUTLINE_STYLE,
            pressed && s.pressed,
          ]}
        >
          <Text
            style={[s.breakdownSummaryText, { color: palette.muted }]}
            numberOfLines={2}
          >
            {breakdownSummary}
          </Text>
          <View style={s.breakdownToggleRight}>
            <Text style={[s.breakdownToggleAction, { color: pine }, WEB_NOWRAP_STYLE]}>
              {expanded ? '收起' : '明细'}
            </Text>
            <View
              style={{
                transform: [{ rotate: expanded ? '-90deg' : '90deg' }],
                ...(Platform.OS === 'web'
                  ? ({ transition: 'transform 200ms ease' } as unknown as ViewStyle)
                  : {}),
              }}
            >
              <ChevronIcon size={12} color={pine} />
            </View>
          </View>
        </Pressable>

        {expanded ? (
          <View
            testID="data-vault-breakdown-grid"
            {...webExpandAttr}
            style={s.breakdownGrid}
          >
            {breakdownItems.map((item) => (
              <View key={item.id} style={s.breakdownCell}>
                <Text style={[s.breakdownCellLbl, { color: palette.subtle }]}>
                  {item.label}
                </Text>
                <Text
                  style={[
                    s.breakdownCellVal,
                    { color: palette.ink },
                    TABULAR_STYLE,
                  ]}
                >
                  {item.value}
                </Text>
              </View>
            ))}
          </View>
        ) : null}
      </View>

      {/* 5. Calm Privacy Whisper */}
      <Text
        style={[
          s.privacyWhisper,
          { color: audioSummary.useWarmAccent ? warm : palette.subtle },
        ]}
      >
        {privacyNotice}
      </Text>

      {/* 6. Dual Action Pills */}
      <View style={s.actionRow}>
        <Pressable
          testID="data-vault-export-btn"
          accessibilityRole="button"
          accessibilityLabel="导出 JSON"
          onPress={onExportBackup}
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
            pressed && s.pressed,
          ]}
        >
          <DownloadIcon size={15} color={pineBtnText} />
          <Text style={[s.primaryBtnText, { color: pineBtnText }, WEB_NOWRAP_STYLE]}>
            导出备份
          </Text>
        </Pressable>

        <Pressable
          testID="data-vault-import-btn"
          accessibilityRole="button"
          accessibilityLabel="导入恢复"
          onPress={onImportBackup}
          {...webPillAttr}
          style={({ pressed }) => [
            s.secondaryBtn,
            { backgroundColor: slotBg, borderColor: hairline },
            WEB_NO_OUTLINE_STYLE,
            pressed && s.pressed,
          ]}
        >
          <View style={{ transform: [{ rotate: '180deg' }] }}>
            <DownloadIcon size={15} color={palette.ink} />
          </View>
          <Text style={[s.secondaryBtnText, { color: palette.ink }, WEB_NOWRAP_STYLE]}>
            导入恢复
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
    gap: 13,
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
  shieldBox: {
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
  localBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: radius.pill,
    flexShrink: 0,
  },
  localBadgeText: {
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '700',
  },
  statStrip: {
    flexDirection: 'row',
    borderRadius: 16,
    paddingVertical: 12,
  },
  statCol: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    paddingHorizontal: 6,
  },
  statNum: {
    fontSize: 22,
    lineHeight: 27,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  statLbl: {
    fontSize: 11.5,
    lineHeight: 15,
    fontWeight: '500',
  },
  audioBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    borderRadius: 14,
    paddingHorizontal: 13,
    paddingVertical: 10,
  },
  audioCopy: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  audioTitle: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '700',
  },
  audioSub: {
    fontSize: 12,
    lineHeight: 17,
  },
  breakdownSection: {
    gap: 10,
  },
  breakdownToggle: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    borderRadius: 13,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  breakdownSummaryText: {
    flex: 1,
    minWidth: 0,
    fontSize: 12.5,
    lineHeight: 17,
  },
  breakdownToggleRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    flexShrink: 0,
  },
  breakdownToggleAction: {
    fontSize: 12,
    fontWeight: '700',
  },
  breakdownGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    paddingHorizontal: 4,
    rowGap: 10,
  },
  breakdownCell: {
    width: '33.3333%',
    gap: 2,
    paddingRight: 6,
  },
  breakdownCellLbl: {
    fontSize: 11.5,
    lineHeight: 15,
  },
  breakdownCellVal: {
    fontSize: 13.5,
    lineHeight: 18,
    fontWeight: '700',
  },
  privacyWhisper: {
    fontSize: 12,
    lineHeight: 18,
    paddingHorizontal: 2,
  },
  actionRow: {
    flexDirection: 'row',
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
    gap: 7,
    paddingHorizontal: 14,
  },
  primaryBtnText: {
    fontSize: 13.5,
    fontWeight: '800',
  },
  secondaryBtn: {
    flex: 1,
    height: 44,
    borderRadius: radius.pill,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingHorizontal: 14,
  },
  secondaryBtnText: {
    fontSize: 13.5,
    fontWeight: '700',
  },
  pressed: {
    opacity: 0.78,
  },
});
