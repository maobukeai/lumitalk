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
import { CheckIcon, RefreshIcon, SearchIcon } from './Icons';
import { SheetModal } from './ScreenShell';

const PINE_GREEN = '#1E5A43';
const PINE_SOFT = '#E8F2ED';
const DAWN_ORANGE = '#C9602E';
const DAWN_SOFT = '#FBF0E8';
const INK = '#1F2622';
const MUTED = '#6E7872';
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
        <Text style={styles.applyErrorText}>{applyError}</Text>
      ) : null}
      <View style={styles.footerMetaRow}>
        <Text style={styles.footerMetaLabel}>已选模型</Text>
        <Text style={styles.footerMetaValue} numberOfLines={1} ellipsizeMode="middle">
          {selectedId.trim() || '请选择上方列表中的模型'}
        </Text>
      </View>
      <Pressable
        accessibilityRole="button"
        disabled={!canConfirm}
        onPress={() => void handleConfirm()}
        style={({ pressed }) => [
          styles.primaryBtn,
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
          <View style={styles.searchBox}>
            <SearchIcon size={14} color="#7D8781" />
            <TextInput
              value={searchQuery}
              onChangeText={setSearchQuery}
              placeholder="搜索模型 ID 或名称…"
              placeholderTextColor="#9AA29C"
              autoCapitalize="none"
              autoCorrect={false}
              accessibilityLabel="搜索可用模型"
              style={styles.searchInput}
            />
            {searchQuery.length > 0 ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="清空搜索"
                onPress={() => setSearchQuery('')}
                hitSlop={6}
              >
                <Text style={styles.clearSearchText}>✕</Text>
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
              (loading || applying) && styles.btnDisabled,
              pressed && { opacity: 0.78 },
            ]}
          >
            <RefreshIcon size={13} color={PINE_GREEN} />
            <Text style={styles.refreshBtnText}>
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
                filterMode === 'recommended' && styles.filterChipActive,
              ]}
            >
              <Text
                style={[
                  styles.filterChipText,
                  filterMode === 'recommended' && styles.filterChipTextActive,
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
                filterMode === 'all' && styles.filterChipActive,
              ]}
            >
              <Text
                style={[
                  styles.filterChipText,
                  filterMode === 'all' && styles.filterChipTextActive,
                ]}
              >
                全部模型 ({models.length})
              </Text>
            </Pressable>
          </View>
        ) : null}

        {/* 加载 / 错误 / 列表 */}
        {loading ? (
          <View style={styles.stateBox}>
            <ActivityIndicator size="small" color={PINE_GREEN} />
            <Text style={styles.stateTitle}>正在拉取当前密钥可用的模型…</Text>
            <Text style={styles.stateSub}>仅查询模型清单，不会发送对话或隐私数据。</Text>
          </View>
        ) : errorMessage ? (
          <View style={styles.errorBox}>
            <Text style={styles.errorTitle}>无法获取模型列表</Text>
            <Text style={styles.errorText}>{errorMessage}</Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => void fetchList()}
              style={({ pressed }) => [
                styles.retryBtn,
                pressed && { opacity: 0.8 },
              ]}
            >
              <Text style={styles.retryBtnText}>重新尝试</Text>
            </Pressable>
          </View>
        ) : filteredModels.length === 0 ? (
          <View style={styles.stateBox}>
            <Text style={styles.stateTitle}>
              {models.length === 0 ? '未返回可用模型' : '没有匹配的模型'}
            </Text>
            <Text style={styles.stateSub}>
              {models.length === 0
                ? '该服务可能不支持列出模型，你仍可在输入框中手动填写。'
                : '试试清空关键词，或切换到「全部模型」查看。'}
            </Text>
            {showFilterTabs && filterMode === 'recommended' ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => setFilterMode('all')}
                style={styles.retryBtn}
              >
                <Text style={styles.retryBtnText}>查看全部 {models.length} 个模型</Text>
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
                  accessibilityRole="button"
                  accessibilityState={{ selected: isSelected }}
                  onPress={() => {
                    setSelectedId(item.id);
                    setApplyError(null);
                  }}
                  style={({ pressed }) => [
                    styles.modelCard,
                    isSelected && styles.modelCardSelected,
                    pressed && { opacity: 0.86 },
                  ]}
                >
                  <View style={styles.modelTopRow}>
                    <View style={styles.modelIdWrap}>
                      <Text style={styles.modelIdText} numberOfLines={2}>
                        {item.id}
                      </Text>
                      {showDisplayName ? (
                        <Text style={styles.modelDisplayName} numberOfLines={1}>
                          {item.displayName}
                        </Text>
                      ) : null}
                    </View>
                    <View
                      style={[
                        styles.radioCircle,
                        isSelected && styles.radioCircleSelected,
                      ]}
                    >
                      {isSelected ? <CheckIcon size={12} color="#FFFFFF" /> : null}
                    </View>
                  </View>

                  {showDescription ? (
                    <Text style={styles.modelDesc} numberOfLines={2}>
                      {item.description}
                    </Text>
                  ) : null}

                  <View style={styles.tagRow}>
                    {isCurrent ? (
                      <View style={[styles.tagPill, styles.tagCurrent]}>
                        <Text style={[styles.tagText, styles.tagCurrentText]}>
                          当前使用
                        </Text>
                      </View>
                    ) : null}
                    {item.supportsLive ? (
                      <View style={[styles.tagPill, styles.tagLive]}>
                        <Text style={[styles.tagText, styles.tagLiveText]}>
                          实时语音
                        </Text>
                      </View>
                    ) : null}
                    {item.supportsChat ? (
                      <View style={[styles.tagPill, styles.tagChat]}>
                        <Text style={[styles.tagText, styles.tagChatText]}>
                          文字对话
                        </Text>
                      </View>
                    ) : null}
                    {item.supportsTts ? (
                      <View style={[styles.tagPill, styles.tagTts]}>
                        <Text style={[styles.tagText, styles.tagTtsText]}>
                          语音朗读
                        </Text>
                      </View>
                    ) : null}
                    {item.ownedBy && item.ownedBy !== 'Google' ? (
                      <View style={[styles.tagPill, styles.tagChat]}>
                        <Text style={[styles.tagText, styles.tagChatText]}>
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
    paddingBottom: 6,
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
    gap: 7,
    backgroundColor: '#FAF8F4',
    borderWidth: 1,
    borderColor: 'rgba(31, 38, 34, 0.11)',
    borderRadius: 12,
    paddingHorizontal: 10,
    minHeight: 38,
  },
  searchInput: {
    flex: 1,
    fontSize: 13,
    color: INK,
    paddingVertical: 7,
    ...(Platform.OS === 'web' ? ({ outlineStyle: 'none' } as object) : null),
  },
  clearSearchText: {
    fontSize: 12,
    color: MUTED,
    paddingHorizontal: 4,
  },
  refreshBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: PINE_SOFT,
    borderRadius: 12,
    paddingHorizontal: 12,
    minHeight: 38,
    justifyContent: 'center',
  },
  refreshBtnText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: PINE_GREEN,
  },
  filterRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  filterChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: '#F3EFE8',
    borderWidth: 1,
    borderColor: 'rgba(31, 38, 34, 0.08)',
  },
  filterChipActive: {
    backgroundColor: PINE_GREEN,
    borderColor: PINE_GREEN,
  },
  filterChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#4F5A54',
  },
  filterChipTextActive: {
    color: '#FFFFFF',
  },
  stateBox: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 30,
    paddingHorizontal: 16,
    gap: 8,
    backgroundColor: '#FAF8F4',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(31, 38, 34, 0.06)',
  },
  stateTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: INK,
  },
  stateSub: {
    fontSize: 12.5,
    color: MUTED,
    textAlign: 'center',
    lineHeight: 18,
  },
  errorBox: {
    padding: 14,
    borderRadius: 14,
    backgroundColor: '#FFF5F2',
    borderWidth: 1,
    borderColor: 'rgba(171, 56, 39, 0.2)',
    gap: 8,
  },
  errorTitle: {
    fontSize: 13.5,
    fontWeight: '700',
    color: '#9F2F1F',
  },
  errorText: {
    fontSize: 12.5,
    color: '#7E2E22',
    lineHeight: 18,
  },
  retryBtn: {
    alignSelf: 'flex-start',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: 'rgba(30, 90, 67, 0.22)',
    borderRadius: 999,
    paddingHorizontal: 13,
    paddingVertical: 6,
    marginTop: 2,
  },
  retryBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: PINE_GREEN,
  },
  list: {
    gap: 8,
  },
  modelCard: {
    backgroundColor: '#FFFEFC',
    borderWidth: 1,
    borderColor: 'rgba(31, 38, 34, 0.1)',
    borderRadius: 14,
    paddingHorizontal: 13,
    paddingVertical: 11,
    gap: 6,
  },
  modelCardSelected: {
    borderColor: PINE_GREEN,
    borderWidth: 1.5,
    backgroundColor: '#F4FAF7',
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
    color: INK,
  },
  modelDisplayName: {
    fontSize: 12,
    color: MUTED,
  },
  modelDesc: {
    fontSize: 11.5,
    color: '#7A837E',
    lineHeight: 16,
  },
  radioCircle: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1.5,
    borderColor: 'rgba(31, 38, 34, 0.2)',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  radioCircleSelected: {
    backgroundColor: PINE_GREEN,
    borderColor: PINE_GREEN,
  },
  tagRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 2,
  },
  tagPill: {
    paddingHorizontal: 8,
    paddingVertical: 2.5,
    borderRadius: 999,
  },
  tagText: {
    fontSize: 10.5,
    fontWeight: '700',
  },
  tagCurrent: {
    backgroundColor: '#1E5A43',
  },
  tagCurrentText: {
    color: '#FFFFFF',
  },
  tagLive: {
    backgroundColor: PINE_SOFT,
  },
  tagLiveText: {
    color: PINE_GREEN,
  },
  tagChat: {
    backgroundColor: '#F0EDE7',
  },
  tagChatText: {
    color: '#5A645E',
  },
  tagTts: {
    backgroundColor: DAWN_SOFT,
  },
  tagTtsText: {
    color: DAWN_ORANGE,
  },
  footerWrap: {
    gap: 8,
  },
  applyErrorText: {
    fontSize: 12,
    color: '#A73A25',
  },
  footerMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  footerMetaLabel: {
    fontSize: 12,
    color: MUTED,
    fontWeight: '600',
  },
  footerMetaValue: {
    flex: 1,
    textAlign: 'right',
    fontFamily: MONO_FONT,
    fontSize: 12,
    fontWeight: '700',
    color: INK,
  },
  primaryBtn: {
    minHeight: 44,
    borderRadius: 14,
    backgroundColor: PINE_GREEN,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  primaryBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  btnDisabled: {
    opacity: 0.48,
  },
});
