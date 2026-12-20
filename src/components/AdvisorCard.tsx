import React, { useEffect, useRef, useState } from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import type { AdvisorResult, KnowledgeItem } from '../domain/types';
import { colors, radius } from '../theme/tokens';
import { CheckIcon, CopyIcon, LinkBookIcon, SparkIcon } from './Icons';
import { Badge, PaperCard, type BadgeTone } from './ScreenShell';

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

  return (
    <PaperCard style={style}>
      {/* 头部标题与诚实来源标注 */}
      <View style={styles.metaRow}>
        <View style={styles.metaBadges}>
          <Badge label="回复建议" tone="warm" />
          {isAiGenerated ? (
            <Badge
              label="AI 生成"
              tone="sage"
              icon={<SparkIcon size={12} color="#2D7050" />}
            />
          ) : isOfflineRule ? (
            <Badge label="历史本地记录" tone="neutral" />
          ) : null}
        </View>
        {sourceLabel ? (
          <Text style={styles.sourceLabel} numberOfLines={1}>
            {sourceLabel}
          </Text>
        ) : null}
      </View>

      {trimmedFallbackReason ? (
        <View style={styles.fallbackStrip}>
          <Text style={styles.fallbackText} numberOfLines={2}>
            本次未连接在线模型，已使用本地规则参考（{trimmedFallbackReason}）
          </Text>
        </View>
      ) : null}

      {/* 引用自你的知识库胶囊条 */}
      {resolvedCitations.length > 0 ? (
        <View style={styles.citationStrip}>
          <Text style={styles.citationHeader}>
            引用自你的知识库（点击回看复习）
          </Text>
          <View style={styles.citationPills}>
            {resolvedCitations.map((item) => (
              <Pressable
                key={item.id}
                onPress={() => onPressCitation?.(item.id)}
                disabled={!onPressCitation}
                accessibilityRole="button"
                accessibilityLabel={`查看知识卡 ${item.title}`}
                style={({ pressed }) => [
                  styles.citationPill,
                  pressed && onPressCitation && styles.citationPillPressed,
                ]}
              >
                <LinkBookIcon size={13} color={colors.brand.primaryDeep} />
                <Text style={styles.citationPillText}>《{item.title}》</Text>
              </Pressable>
            ))}
          </View>
        </View>
      ) : null}

      {/* 发生了什么 */}
      <View style={styles.block}>
        <Text style={styles.blockLabel}>发生了什么</Text>
        <View style={styles.insightList}>
          {result.facts.map((fact, idx) => (
            <View key={`fact-${idx}`} style={styles.bulletRow}>
              <Text style={styles.bulletDot}>•</Text>
              <Text style={styles.blockText}>
                <Text style={styles.insightTag}>事实：</Text>
                {fact}
              </Text>
            </View>
          ))}
          {result.inferences.map((inf, idx) => (
            <View key={`inf-${idx}`} style={styles.bulletRow}>
              <Text style={styles.bulletDotMuted}>•</Text>
              <Text style={styles.blockText}>
                <Text style={styles.insightTagMuted}>推测：</Text>
                {inf}
              </Text>
            </View>
          ))}
        </View>
      </View>

      {/* 试试这三种说法 */}
      <View style={[styles.block, styles.blockSpaced]}>
        <Text style={styles.blockLabel}>试试这三种说法</Text>
        {REPLY_TIERS.map((tier) => {
          const replyText = result.replies[tier.key];
          const isCopied = activeCopiedTier === tier.key;
          return (
            <View key={tier.key} style={styles.replyTier}>
              <View style={styles.replyTierHead}>
                <Badge label={tier.label} tone={tier.badgeTone} />
                <Pressable
                  onPress={() => handleCopy(replyText, tier.key)}
                  accessibilityRole="button"
                  accessibilityLabel={`复制${tier.label}`}
                  style={({ pressed }) => [
                    styles.copyBtn,
                    isCopied && styles.copyBtnCopied,
                    pressed && styles.copyBtnPressed,
                  ]}
                >
                  {isCopied ? (
                    <CheckIcon size={12} color="#2E6F50" strokeWidth={2.4} />
                  ) : (
                    <CopyIcon size={13} color={colors.brand.primaryDeep} />
                  )}
                  <Text
                    style={[
                      styles.copyBtnText,
                      isCopied && styles.copyBtnTextCopied,
                    ]}
                  >
                    {isCopied ? '已复制' : '复制'}
                  </Text>
                </Pressable>
              </View>
              <Text style={styles.replyTierText} selectable>
                {replyText}
              </Text>
            </View>
          );
        })}
      </View>

      {/* 为什么这样说 */}
      <View style={[styles.block, styles.blockSpaced]}>
        <Text style={styles.blockLabel}>为什么这样说</Text>
        <Text style={styles.blockText}>{result.psychologyNote}</Text>
      </View>

      {/* 接下来可以留意 */}
      <View style={[styles.block, styles.blockSpacedSm]}>
        <Text style={styles.blockLabel}>接下来可以留意</Text>
        <Text style={[styles.blockText, styles.nextSignalsText]}>
          {result.nextSignals}
        </Text>
      </View>
    </PaperCard>
  );
}

const styles = StyleSheet.create({
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 10,
  },
  metaBadges: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  sourceLabel: {
    fontSize: 12,
    color: colors.text.secondary,
    flexShrink: 1,
  },
  fallbackStrip: {
    backgroundColor: colors.bg.subtle,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
    marginBottom: 12,
  },
  fallbackText: {
    fontSize: 12,
    lineHeight: 17,
    color: colors.text.secondary,
  },
  citationStrip: {
    backgroundColor: colors.bg.canvas,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    borderRadius: 14,
    padding: 12,
    marginBottom: 14,
  },
  citationHeader: {
    fontSize: 11.5,
    fontWeight: '600',
    color: colors.text.secondary,
    letterSpacing: 0.4,
  },
  citationPills: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 8,
  },
  citationPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radius.pill,
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: 'rgba(232, 131, 58, 0.34)',
  },
  citationPillPressed: {
    backgroundColor: colors.brand.primarySoft,
  },
  citationPillText: {
    fontSize: 12,
    fontWeight: '500',
    color: colors.brand.primaryDeep,
  },
  block: {
    marginTop: 0,
  },
  blockSpaced: {
    marginTop: 15,
  },
  blockSpacedSm: {
    marginTop: 12,
  },
  blockLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.text.secondary,
    letterSpacing: 0.4,
    marginBottom: 6,
  },
  insightList: {
    gap: 5,
  },
  bulletRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
  },
  bulletDot: {
    fontSize: 13.5,
    lineHeight: 21,
    color: colors.brand.primary,
    fontWeight: '700',
  },
  bulletDotMuted: {
    fontSize: 13.5,
    lineHeight: 21,
    color: colors.text.muted,
    fontWeight: '700',
  },
  insightTag: {
    fontWeight: '600',
    color: colors.text.primary,
  },
  insightTagMuted: {
    fontWeight: '600',
    color: colors.text.secondary,
  },
  blockText: {
    flex: 1,
    fontSize: 13.5,
    color: colors.text.primary,
    lineHeight: 21,
  },
  replyTier: {
    backgroundColor: colors.bg.canvas,
    borderWidth: 1,
    borderColor: colors.border.subtle,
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
    marginBottom: 7,
  },
  copyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: 28,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 10,
    backgroundColor: colors.brand.primarySoft,
  },
  copyBtnCopied: {
    backgroundColor: colors.brand.accentSoft,
  },
  copyBtnPressed: {
    opacity: 0.8,
  },
  copyBtnText: {
    fontSize: 12,
    fontWeight: '500',
    color: colors.brand.primaryDeep,
  },
  copyBtnTextCopied: {
    color: '#2E6F50',
  },
  replyTierText: {
    fontSize: 13.5,
    color: colors.text.primary,
    lineHeight: 21,
  },
  nextSignalsText: {
    color: '#2D7050',
  },
});
