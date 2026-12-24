import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import type {
  AvailableModelItem,
  FetchAvailableModelsResult,
  ModelCatalogChannel,
} from '../infrastructure/ai/modelCatalog';
import { resolveTouchHitSlop } from '../theme/tokens';
import { CheckIcon, RefreshIcon, SearchIcon } from './Icons';
import { SheetModal } from './ScreenShell';
import { useAppTheme } from './useAppTheme';

const MONO_FONT =
  Platform.OS === 'web'
    ? 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace'
    : Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' });

export interface ModelPickerSheetProps {
  visible: boolean;
  onClose: () => void;
  channel: ModelCatalogChannel;
  currentModel: string;
  endpointHost?: string;
  /** true 时点击确认直接保存并切换当前已配置端点；false 时仅填入表单输入框 */
  canApplyDirectly: boolean;
  onLoadModels: (signal: AbortSignal) => Promise<FetchAvailableModelsResult>;
  onApplyModel: (modelId: string) => Promise<void> | void;
}

export function ModelPickerSheet({
  visible,
  onClose,
  channel,
  currentModel,
  endpointHost,
  canApplyDirectly,
  onLoadModels,
  onApplyModel,
}: ModelPickerSheetProps): React.JSX.Element | null {
  const { palette, isDark } = useAppTheme();
  const primaryBg = isDark ? '#18755A' : palette.pine;
  const errorColor = isDark ? '#FF9A85' : '#9F2F1F';
  const cardLiftProps = Platform.OS === 'web' ? ({ dataSet: { cardLift: '1' } } as object) : null;
  const glassShadow = Platform.OS === 'web'
    ? ({
        boxShadow: isDark
          ? '0 10px 26px rgba(0, 0, 0, 0.34), inset 0 1px 0 rgba(255, 255, 255, 0.14)'
          : '0 4px 16px rgba(25, 74, 59, 0.05), inset 0 1px 0 rgba(255, 255, 255, 0.86)',
      } as object)
    : null;
  const [loading, setLoading] = useState(false);
  const [applying, setApplying] = useState(false);
  const [models, setModels] = useState<AvailableModelItem[]>([]);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [applyError, setApplyError] = useState<string | null>(null);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [filterMode, setFilterMode] = useState<'recommended' | 'all'>('recommended');
  const [selectedId, setSelectedId] = useState<string>(currentModel.trim());

  const abortRef = useRef<AbortController | null>(null);
  const loadRef = useRef(onLoadModels);
  loadRef.current = onLoadModels;

  const cleanCurrentModel = currentModel.trim();

  const fetchList = useCallback(async () => {
    abortRef.current?.abort();
    const abort = new AbortController();
    abortRef.current = abort;
    setLoading(true);
    setErrorMessage(null);
    setApplyError(null);
    try {
      const result = await loadRef.current(abort.signal);
      if (abort.signal.aborted) return;
      if (!result.ok) {
        setModels([]);
        setLatencyMs(null);
        setErrorMessage(result.message);
        return;
      }
      setModels(result.models);
      setLatencyMs(result.latencyMs);
      const hasRec = result.models.some((item) => item.recommended);
      setFilterMode(hasRec ? 'recommended' : 'all');
      if (
        cleanCurrentModel &&
        result.models.some((item) => item.id === cleanCurrentModel)
      ) {
        setSelectedId(cleanCurrentModel);
      } else if (result.models.length > 0) {
        const firstRecommended = result.models.find((item) => item.recommended);
        setSelectedId((prev) =>
          prev && result.models.some((item) => item.id === prev)
            ? prev
            : (firstRecommended ?? result.models[0]!).id
        );
      }
    } catch (err) {
      if (abort.signal.aborted) return;
      setModels([]);
      setLatencyMs(null);
      setErrorMessage(
        err instanceof Error && err.message.trim()
          ? err.message
          : '获取可用模型失败，请检查网络和密钥。'
      );
    } finally {
      if (abortRef.current === abort) {
        abortRef.current = null;
        setLoading(false);
      }
    }
  }, [cleanCurrentModel]);

  useEffect(() => {
    if (!visible) {
      abortRef.current?.abort();
      abortRef.current = null;
      return;
    }
    setSearchQuery('');
    setApplyError(null);
    setSelectedId(cleanCurrentModel);
    void fetchList();
    return () => {
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, [visible, cleanCurrentModel, fetchList]);

  const recommendedCount = useMemo(
    () => models.filter((item) => item.recommended).length,
    [models]
  );

  const showFilterTabs =
    recommendedCount > 0 && recommendedCount < models.length;

  const filteredModels = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return models.filter((item) => {
      if (showFilterTabs && filterMode === 'recommended' && !item.recommended) {
        return false;
      }
      if (!q) return true;
      return (
        item.id.toLowerCase().includes(q) ||
        (item.displayName?.toLowerCase().includes(q) ?? false) ||
        (item.description?.toLowerCase().includes(q) ?? false) ||
        (item.ownedBy?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [models, searchQuery, filterMode, showFilterTabs]);

  const handleDismiss = () => {
    if (applying) return;
    abortRef.current?.abort();
    abortRef.current = null;
    onClose();
  };

  const handleConfirm = async () => {
    const target = selectedId.trim();
    if (!target || applying) return;
    setApplyError(null);
    setApplying(true);
    try {
      await onApplyModel(target);
      onClose();
    } catch (err) {
      setApplyError(
        err instanceof Error && err.message.trim()
          ? err.message
          : '切换模型失败，请稍后重试。'
      );
    } finally {
      setApplying(false);
    }
  };

  if (!visible) return null;

  const isSameAsCurrent = Boolean(
    canApplyDirectly && selectedId.trim() && selectedId.trim() === cleanCurrentModel
  );
  const canConfirm = Boolean(selectedId.trim()) && !applying && !loading && !isSameAsCurrent;
  const title = channel === 'voice' ? '选择实时语音模型' : '选择文字模型';
  const subtitle = endpointHost
    ? `从 ${endpointHost} 获取可用模型${latencyMs !== null ? ` · ${latencyMs} ms` : ''}`
    : '从当前服务接口拉取可用模型列表';

  const footer = (
    <View style={styles.footerWrap}>
      {applyError ? (
        <Text style={[styles.applyErrorText, { color: errorColor }]}>{applyError}</Text>
      ) : null}
      <View style={styles.footerMetaRow}>
        <Text style={[styles.footerMetaLabel, { color: palette.muted }]}>已选模型</Text>
        <Text style={[styles.footerMetaValue, { color: palette.ink }]} numberOfLines={1} ellipsizeMode="middle">
          {selectedId.trim() || '请选择上方列表中的模型'}
        </Text>
      </View>
      <Pressable
        accessibilityRole="button"
        disabled={!canConfirm}
        onPress={() => void handleConfirm()}
        style={({ pressed }) => [
          styles.primaryBtn,
          {
            backgroundColor: primaryBg,
            borderColor: isDark ? palette.pineBorder : 'transparent',
            borderWidth: isDark ? 1 : 0,
          },
          !canConfirm && styles.btnDisabled,
          pressed && canConfirm && { opacity: 0.88 },
        ]}
      >
        <Text style={styles.primaryBtnText}>
          {applying
            ? '正在切换…'
            : isSameAsCurrent
              ? '当前已使用此模型'
              : canApplyDirectly
                ? '切换到此模型'
                : '填入此模型'}
        </Text>
      </Pressable>
    </View>
  );

  return (
    <SheetModal
      visible={visible}
      onClose={handleDismiss}
      title={title}
      subtitle={subtitle}
      footer={footer}
      maxHeightRatio={0.86}
      testID="model-picker-sheet"
    >
      <View style={styles.body}>
        {/* 搜索栏 + 重新获取 */}
        <View style={styles.toolbarRow}>
          <View style={[
            styles.searchBox,
            {
              backgroundColor: isDark ? 'rgba(14, 18, 26, 0.86)' : palette.surfaceSubtle,
              borderColor: palette.hairlineStrong,
            },
          ]}>
            <SearchIcon size={15} color={palette.muted} />
            <TextInput
              value={searchQuery}
              onChangeText={setSearchQuery}
              placeholder="搜索模型 ID 或名称…"
              placeholderTextColor={palette.subtle}
              autoCapitalize="none"
              autoCorrect={false}
              accessibilityLabel="搜索可用模型"
              style={[styles.searchInput, { color: palette.ink }]}
            />
            {searchQuery.length > 0 ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="清空搜索"
                onPress={() => setSearchQuery('')}
                hitSlop={resolveTouchHitSlop(24)}
              >
                <Text style={[styles.clearSearchText, { color: palette.muted }]}>✕</Text>
              </Pressable>
            ) : null}
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="重新获取可用模型"
            disabled={loading || applying}
            onPress={() => void fetchList()}
            style={({ pressed }) => [
              styles.refreshBtn,
              {
                backgroundColor: palette.pineSoft,
                borderColor: palette.pineBorder,
              },
              (loading || applying) && styles.btnDisabled,
              pressed && { opacity: 0.78 },
            ]}
          >
            <RefreshIcon size={14} color={palette.pine} />
            <Text style={[styles.refreshBtnText, { color: palette.pine }]}>
              {loading ? '获取中' : '刷新'}
            </Text>
          </Pressable>
        </View>

        {/* 能力筛选胶囊 */}
        {showFilterTabs ? (
          <View style={styles.filterRow}>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected: filterMode === 'recommended' }}
              onPress={() => setFilterMode('recommended')}
              style={[
                styles.filterChip,
                {
                  backgroundColor: filterMode === 'recommended' ? primaryBg : palette.surfaceSubtle,
                  borderColor: filterMode === 'recommended'
                    ? (isDark ? palette.pineBorder : primaryBg)
                    : palette.hairline,
                },
              ]}
            >
              <Text
                style={[
                  styles.filterChipText,
                  { color: filterMode === 'recommended' ? '#FFFFFF' : palette.muted },
                ]}
              >
                {channel === 'voice' ? '推荐实时语音' : '推荐文字对话'} ({recommendedCount})
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected: filterMode === 'all' }}
              onPress={() => setFilterMode('all')}
              style={[
                styles.filterChip,
                {
                  backgroundColor: filterMode === 'all' ? primaryBg : palette.surfaceSubtle,
                  borderColor: filterMode === 'all'
                    ? (isDark ? palette.pineBorder : primaryBg)
                    : palette.hairline,
                },
              ]}
            >
              <Text
                style={[
                  styles.filterChipText,
                  { color: filterMode === 'all' ? '#FFFFFF' : palette.muted },
                ]}
              >
                全部模型 ({models.length})
              </Text>
            </Pressable>
          </View>
        ) : null}

        {/* 加载 / 错误 / 列表 */}
        {loading ? (
          <View style={[styles.stateBox, { backgroundColor: palette.surfaceSubtle, borderColor: palette.hairline }]}>
            <ActivityIndicator size="small" color={palette.pine} />
            <Text style={[styles.stateTitle, { color: palette.ink }]}>正在拉取当前密钥可用的模型…</Text>
            <Text style={[styles.stateSub, { color: palette.muted }]}>仅查询模型清单，不会发送对话或隐私数据。</Text>
          </View>
        ) : errorMessage ? (
          <View style={[
            styles.errorBox,
            {
              backgroundColor: isDark ? 'rgba(255, 118, 92, 0.14)' : '#FFF5F2',
              borderColor: isDark ? 'rgba(255, 138, 112, 0.34)' : 'rgba(171, 56, 39, 0.22)',
            },
          ]}>
            <Text style={[styles.errorTitle, { color: errorColor }]}>无法获取模型列表</Text>
            <Text style={[styles.errorText, { color: isDark ? palette.ink : '#7E2E22' }]}>{errorMessage}</Text>
            <Pressable
              accessibilityRole="button"
              hitSlop={resolveTouchHitSlop(36)}
              onPress={() => void fetchList()}
              style={({ pressed }) => [
                styles.retryBtn,
                { backgroundColor: palette.surfaceTranslucent, borderColor: palette.pineBorder },
                pressed && { opacity: 0.8 },
              ]}
            >
              <Text style={[styles.retryBtnText, { color: palette.pine }]}>重新尝试</Text>
            </Pressable>
          </View>
        ) : filteredModels.length === 0 ? (
          <View style={[styles.stateBox, { backgroundColor: palette.surfaceSubtle, borderColor: palette.hairline }]}>
            <Text style={[styles.stateTitle, { color: palette.ink }]}>
              {models.length === 0 ? '未返回可用模型' : '没有匹配的模型'}
            </Text>
            <Text style={[styles.stateSub, { color: palette.muted }]}>
              {models.length === 0
                ? '该服务可能不支持列出模型，你仍可在输入框中手动填写。'
                : '试试清空关键词，或切换到「全部模型」查看。'}
            </Text>
            {showFilterTabs && filterMode === 'recommended' ? (
              <Pressable
                accessibilityRole="button"
                hitSlop={resolveTouchHitSlop(36)}
                onPress={() => setFilterMode('all')}
                style={[styles.retryBtn, { backgroundColor: palette.surfaceTranslucent, borderColor: palette.pineBorder }]}
              >
                <Text style={[styles.retryBtnText, { color: palette.pine }]}>查看全部 {models.length} 个模型</Text>
              </Pressable>
            ) : null}
          </View>
        ) : (
          <View style={styles.list}>
            {filteredModels.map((item) => {
              const isSelected = selectedId.trim() === item.id;
              const isCurrent = cleanCurrentModel === item.id;
              const showDisplayName =
                Boolean(item.displayName) &&
                item.displayName!.toLowerCase() !== item.id.toLowerCase();
              const showDescription =
                Boolean(item.description) &&
                item.description!.toLowerCase() !== item.id.toLowerCase() &&
                item.description!.toLowerCase() !==
                  (item.displayName?.toLowerCase() ?? '');
              return (
                <Pressable
                  key={item.id}
                  {...cardLiftProps}
                  accessibilityRole="button"
                  accessibilityState={{ selected: isSelected }}
                  onPress={() => {
                    setSelectedId(item.id);
                    setApplyError(null);
                  }}
                  style={({ pressed }) => [
                    styles.modelCard,
                    {
                      backgroundColor: isSelected ? palette.pineSoft : palette.surfaceTranslucent,
                      borderColor: isSelected ? palette.pine : palette.hairline,
                      borderWidth: isSelected ? 1.5 : 1,
                    },
                    glassShadow,
                    pressed && { opacity: 0.86 },
                  ]}
                >
                  <View style={styles.modelTopRow}>
                    <View style={styles.modelIdWrap}>
                      <Text style={[styles.modelIdText, { color: palette.ink }]} numberOfLines={2}>
                        {item.id}
                      </Text>
                      {showDisplayName ? (
                        <Text style={[styles.modelDisplayName, { color: palette.muted }]} numberOfLines={1}>
                          {item.displayName}
                        </Text>
                      ) : null}
                    </View>
                    <View
                      style={[
                        styles.radioCircle,
                        { borderColor: isSelected ? primaryBg : palette.hairlineStrong },
                        isSelected && { backgroundColor: primaryBg },
                      ]}
                    >
                      {isSelected ? <CheckIcon size={12} color="#FFFFFF" /> : null}
                    </View>
                  </View>

                  {showDescription ? (
                    <Text style={[styles.modelDesc, { color: palette.muted }]} numberOfLines={2}>
                      {item.description}
                    </Text>
                  ) : null}

                  <View style={styles.tagRow}>
                    {isCurrent ? (
                      <View style={[styles.tagPill, { backgroundColor: primaryBg }]}>
                        <Text style={[styles.tagText, { color: '#FFFFFF' }]}>
                          当前使用
                        </Text>
                      </View>
                    ) : null}
                    {item.supportsLive ? (
                      <View style={[styles.tagPill, { backgroundColor: palette.pineSoft }]}>
                        <Text style={[styles.tagText, { color: palette.pine }]}>
                          实时语音
                        </Text>
                      </View>
                    ) : null}
                    {item.supportsChat ? (
                      <View style={[styles.tagPill, { backgroundColor: palette.surfaceSubtle }]}>
                        <Text style={[styles.tagText, { color: palette.muted }]}>
                          文字对话
                        </Text>
                      </View>
                    ) : null}
                    {item.supportsTts ? (
                      <View style={[styles.tagPill, { backgroundColor: palette.warmSoft }]}>
                        <Text style={[styles.tagText, { color: palette.warm }]}>
                          语音朗读
                        </Text>
                      </View>
                    ) : null}
                    {item.ownedBy && item.ownedBy !== 'Google' ? (
                      <View style={[styles.tagPill, { backgroundColor: palette.surfaceSubtle }]}>
                        <Text style={[styles.tagText, { color: palette.muted }]}>
                          {item.ownedBy}
                        </Text>
                      </View>
                    ) : null}
                  </View>
                </Pressable>
              );
            })}
          </View>
        )}
      </View>
    </SheetModal>
  );
}

const styles = StyleSheet.create({
  body: {
    gap: 12,
    paddingBottom: 8,
  },
  toolbarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  searchBox: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 12,
    minHeight: 44,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    paddingVertical: 8,
    ...(Platform.OS === 'web' ? ({ outlineStyle: 'none' } as object) : null),
  },
  clearSearchText: {
    fontSize: 13,
    paddingHorizontal: 4,
  },
  refreshBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 14,
    minHeight: 44,
    justifyContent: 'center',
  },
  refreshBtnText: {
    fontSize: 13,
    fontWeight: '700',
  },
  filterRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  filterChip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    minHeight: 40,
    justifyContent: 'center',
    borderRadius: 999,
    borderWidth: 1,
  },
  filterChipText: {
    fontSize: 12,
    fontWeight: '600',
  },
  stateBox: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 32,
    paddingHorizontal: 16,
    gap: 8,
    borderRadius: 16,
    borderWidth: 1,
  },
  stateTitle: {
    fontSize: 14,
    fontWeight: '700',
  },
  stateSub: {
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 19,
  },
  errorBox: {
    padding: 16,
    borderRadius: 16,
    borderWidth: 1,
    gap: 8,
  },
  errorTitle: {
    fontSize: 14,
    fontWeight: '700',
  },
  errorText: {
    fontSize: 13,
    lineHeight: 19,
  },
  retryBtn: {
    alignSelf: 'flex-start',
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 8,
    minHeight: 38,
    justifyContent: 'center',
    marginTop: 2,
  },
  retryBtnText: {
    fontSize: 12,
    fontWeight: '700',
  },
  list: {
    gap: 10,
  },
  modelCard: {
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 6,
  },
  modelTopRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 10,
  },
  modelIdWrap: {
    flex: 1,
    gap: 2,
  },
  modelIdText: {
    fontFamily: MONO_FONT,
    fontSize: 13,
    fontWeight: '700',
  },
  modelDisplayName: {
    fontSize: 12,
  },
  modelDesc: {
    fontSize: 12,
    lineHeight: 18,
  },
  radioCircle: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  tagRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 2,
  },
  tagPill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  tagText: {
    fontSize: 12,
    fontWeight: '700',
  },
  footerWrap: {
    gap: 8,
  },
  applyErrorText: {
    fontSize: 12,
    fontWeight: '600',
  },
  footerMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  footerMetaLabel: {
    fontSize: 12,
    fontWeight: '600',
  },
  footerMetaValue: {
    flex: 1,
    textAlign: 'right',
    fontFamily: MONO_FONT,
    fontSize: 12,
    fontWeight: '700',
  },
  primaryBtn: {
    minHeight: 48,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  primaryBtnText: {
    fontSize: 15,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  btnDisabled: {
    opacity: 0.48,
  },
});
