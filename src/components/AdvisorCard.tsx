import React, { useEffect, useRef, useState } from 'react';
import {
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import type { AdvisorResult, KnowledgeItem } from '../domain/types';
import { radius, resolveTouchHitSlop } from '../theme/tokens';
import { CheckIcon, CopyIcon, LinkBookIcon, SparkIcon } from './Icons';
import { Badge, PaperCard, type BadgeTone } from './ScreenShell';
import { useAppTheme } from './useAppTheme';

export type AdvisorReplyTier = 'steady' | 'playful' | 'boundary';

export type CitedKnowledgeSummary = Pick<KnowledgeItem, 'id' | 'title'>;

export interface AdvisorCardProps {
  result: AdvisorResult;
  /** 解析后的知识库引用条目（支持点击跳转复习） */
  citedItems?: readonly CitedKnowledgeSummary[];
  /** 可选附加来源标签（例如在线模型名）；诚实来源徽章始终以 result.source 为准 */
  sourceLabel?: string;
  onPressCitation?: (knowledgeId: string) => void;
  onCopyReply?: (text: string, tier: AdvisorReplyTier) => void;
  /** 可选受控已复制档位 */
  copiedTier?: AdvisorReplyTier | null;
  style?: StyleProp<ViewStyle>;
}

interface ReplyTierConfig {
  readonly key: AdvisorReplyTier;
  readonly label: string;
  readonly badgeTone: BadgeTone;
}

const REPLY_TIERS: readonly ReplyTierConfig[] = [
  { key: 'steady', label: '自然表达', badgeTone: 'sage' },
  { key: 'playful', label: '轻松一点', badgeTone: 'warm' },
  { key: 'boundary', label: '表明边界', badgeTone: 'neutral' },
];

export function AdvisorCard({
  result,
  citedItems = [],
  sourceLabel,
  onPressCitation,
  onCopyReply,
  copiedTier,
  style,
}: AdvisorCardProps): React.JSX.Element {
  const { palette, isDark } = useAppTheme();
  const webCardLiftAttr =
    Platform.OS === 'web' ? ({ dataSet: { cardLift: '1' } } as Record<string, unknown>) : {};
  const [localCopiedTier, setLocalCopiedTier] =
    useState<AdvisorReplyTier | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
      }
    };
  }, []);

  const activeCopiedTier = copiedTier ?? localCopiedTier;

  const handleCopy = (text: string, tier: AdvisorReplyTier): void => {
    onCopyReply?.(text, tier);
    if (copiedTier === undefined) {
      setLocalCopiedTier(tier);
      if (timerRef.current) {
        clearTimeout(timerRef.current);
      }
      timerRef.current = setTimeout(() => {
        setLocalCopiedTier(null);
      }, 1800);
    }
  };

  const resolvedCitations: readonly CitedKnowledgeSummary[] =
    citedItems.length > 0
      ? citedItems
      : result.citedKnowledgeIds.map((id) => ({ id, title: id }));

  const isAiGenerated = result.source === 'ai';
  const isOfflineRule =
    result.source === 'offline_rule' ||
    (!isAiGenerated && Boolean(result.fallbackReason));
  const trimmedFallbackReason = result.fallbackReason?.trim() ?? '';

  const warmAccent = isDark ? palette.warm : palette.warmDeep;
  const pineAccent = isDark ? palette.pine : '#2D7050';

  return (
    <View {...webCardLiftAttr}>
      <PaperCard style={style}>
        {/* 头部标题与诚实来源标注 */}
        <View style={styles.metaRow}>
          <View style={styles.metaBadges}>
            <Badge label="回复建议" tone="warm" />
            {isAiGenerated ? (
              <Badge
                label="AI 生成"
                tone="sage"
                icon={<SparkIcon size={12} color={pineAccent} />}
              />
            ) : isOfflineRule ? (
              <Badge label="历史本地记录" tone="neutral" />
            ) : null}
          </View>
          {sourceLabel ? (
            <Text style={[styles.sourceLabel, { color: palette.muted }]} numberOfLines={1}>
              {sourceLabel}
            </Text>
          ) : null}
        </View>

        {trimmedFallbackReason ? (
          <View
            style={[
              styles.fallbackStrip,
              {
                backgroundColor: palette.surfaceSubtle,
                borderColor: palette.hairline,
              },
            ]}
          >
            <Text style={[styles.fallbackText, { color: palette.muted }]} numberOfLines={2}>
              本次未连接在线模型，已使用本地规则参考（{trimmedFallbackReason}）
            </Text>
          </View>
        ) : null}

        {/* 引用自你的知识库胶囊条 */}
        {resolvedCitations.length > 0 ? (
          <View
            style={[
              styles.citationStrip,
              {
                backgroundColor: isDark ? palette.surfaceSubtle : palette.canvas,
                borderColor: palette.hairline,
              },
            ]}
          >
            <Text style={[styles.citationHeader, { color: palette.muted }]}>
              引用自你的知识库（点击回看复习）
            </Text>
            <View style={styles.citationPills}>
              {resolvedCitations.map((item) => (
                <Pressable
                  key={item.id}
                  onPress={() => onPressCitation?.(item.id)}
                  disabled={!onPressCitation}
                  hitSlop={resolveTouchHitSlop(34)}
                  accessibilityRole="button"
                  accessibilityLabel={`查看知识卡 ${item.title}`}
                  style={({ pressed }) => [
                    styles.citationPill,
                    {
                      backgroundColor: isDark ? palette.surfaceTranslucent : palette.surface,
                      borderColor: palette.warmBorder,
                    },
                    pressed && onPressCitation && { backgroundColor: palette.warmSoft },
                  ]}
                >
                  <LinkBookIcon size={13} color={warmAccent} />
                  <Text style={[styles.citationPillText, { color: warmAccent }]}>
                    《{item.title}》
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>
        ) : null}

        {/* 发生了什么 */}
        <View style={styles.block}>
          <Text style={[styles.blockLabel, { color: palette.muted }]}>发生了什么</Text>
          <View style={styles.insightList}>
            {result.facts.map((fact, idx) => (
              <View key={`fact-${idx}`} style={styles.bulletRow}>
                <Text style={[styles.bulletDot, { color: palette.warm }]}>•</Text>
                <Text style={[styles.blockText, { color: palette.ink }]}>
                  <Text style={[styles.insightTag, { color: palette.ink }]}>事实：</Text>
                  {fact}
                </Text>
              </View>
            ))}
            {result.inferences.map((inf, idx) => (
              <View key={`inf-${idx}`} style={styles.bulletRow}>
                <Text style={[styles.bulletDotMuted, { color: palette.subtle }]}>•</Text>
                <Text style={[styles.blockText, { color: palette.ink }]}>
                  <Text style={[styles.insightTagMuted, { color: palette.muted }]}>推测：</Text>
                  {inf}
                </Text>
              </View>
            ))}
          </View>
        </View>

        {/* 试试这三种说法 */}
        <View style={[styles.block, styles.blockSpaced]}>
          <Text style={[styles.blockLabel, { color: palette.muted }]}>试试这三种说法</Text>
          {REPLY_TIERS.map((tier) => {
            const replyText = result.replies[tier.key];
            const isCopied = activeCopiedTier === tier.key;
            return (
              <View
                key={tier.key}
                style={[
                  styles.replyTier,
                  {
                    backgroundColor: isDark ? palette.surfaceSubtle : palette.canvas,
                    borderColor: palette.hairline,
                  },
                ]}
              >
                <View style={styles.replyTierHead}>
                  <Badge label={tier.label} tone={tier.badgeTone} />
                  <Pressable
                    onPress={() => handleCopy(replyText, tier.key)}
                    hitSlop={resolveTouchHitSlop(32)}
                    accessibilityRole="button"
                    accessibilityLabel={`复制${tier.label}`}
                    style={({ pressed }) => [
                      styles.copyBtn,
                      {
                        backgroundColor: isCopied ? palette.pineSoft : palette.warmSoft,
                        borderColor: isCopied ? palette.pineBorder : palette.warmBorder,
                      },
                      pressed && styles.copyBtnPressed,
                    ]}
                  >
                    {isCopied ? (
                      <CheckIcon size={12} color={pineAccent} strokeWidth={2.4} />
                    ) : (
                      <CopyIcon size={13} color={warmAccent} />
                    )}
                    <Text
                      style={[
                        styles.copyBtnText,
                        { color: isCopied ? pineAccent : warmAccent },
                      ]}
                    >
                      {isCopied ? '已复制' : '复制'}
                    </Text>
                  </Pressable>
                </View>
                <Text style={[styles.replyTierText, { color: palette.ink }]} selectable>
                  {replyText}
                </Text>
              </View>
            );
          })}
        </View>

        {/* 为什么这样说 */}
        <View style={[styles.block, styles.blockSpaced]}>
          <Text style={[styles.blockLabel, { color: palette.muted }]}>为什么这样说</Text>
          <Text style={[styles.blockText, { color: palette.ink }]}>{result.psychologyNote}</Text>
        </View>

        {/* 接下来可以留意 */}
        <View style={[styles.block, styles.blockSpacedSm]}>
          <Text style={[styles.blockLabel, { color: palette.muted }]}>接下来可以留意</Text>
          <Text style={[styles.blockText, { color: pineAccent }]}>
            {result.nextSignals}
          </Text>
        </View>
      </PaperCard>
    </View>
  );
}

const styles = StyleSheet.create({
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 12,
  },
  metaBadges: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  sourceLabel: {
    fontSize: 12,
    flexShrink: 1,
  },
  fallbackStrip: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginBottom: 12,
  },
  fallbackText: {
    fontSize: 12,
    lineHeight: 18,
  },
  citationStrip: {
    borderWidth: 1,
    borderRadius: 14,
    padding: 12,
    marginBottom: 16,
  },
  citationHeader: {
    fontSize: 12,
    fontWeight: '600',
    letterSpacing: 0.3,
  },
  citationPills: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 8,
  },
  citationPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 34,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  citationPillText: {
    fontSize: 12,
    fontWeight: '600',
  },
  block: {
    marginTop: 0,
  },
  blockSpaced: {
    marginTop: 16,
  },
  blockSpacedSm: {
    marginTop: 12,
  },
  blockLabel: {
    fontSize: 12,
    fontWeight: '600',
    letterSpacing: 0.4,
    marginBottom: 6,
  },
  insightList: {
    gap: 6,
  },
  bulletRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
  },
  bulletDot: {
    fontSize: 14,
    lineHeight: 22,
    fontWeight: '700',
  },
  bulletDotMuted: {
    fontSize: 14,
    lineHeight: 22,
    fontWeight: '700',
  },
  insightTag: {
    fontWeight: '600',
  },
  insightTagMuted: {
    fontWeight: '600',
  },
  blockText: {
    flex: 1,
    fontSize: 13.5,
    lineHeight: 22,
  },
  replyTier: {
    borderWidth: 1,
    borderRadius: 14,
    paddingVertical: 12,
    paddingHorizontal: 14,
    marginTop: 8,
  },
  replyTierHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 8,
  },
  copyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: 32,
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  copyBtnPressed: {
    opacity: 0.8,
  },
  copyBtnText: {
    fontSize: 12,
    fontWeight: '600',
  },
  replyTierText: {
    fontSize: 13.5,
    lineHeight: 22,
  },
});
