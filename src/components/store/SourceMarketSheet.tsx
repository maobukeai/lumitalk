import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  getCuratedPresetsByMediaKind,
  groupCuratedPresets,
  isAdultCuratedSource,
  isUnavailableCuratedSource,
  matchesCuratedSourceQuery,
  resolveSourceMediaKind,
  type CuratedSourcePreset,
} from '../../content/curatedBookSources';
import { getCuratedVideoQuality, getVideoSourceAccess } from '../../application/videoSourceAccess';
import type { BookSourceConfig } from '../../domain/types';
import { CheckIcon, PlusIcon, SearchIcon, SettingsIcon, ShieldIcon } from '../Icons';
import { SheetModal } from '../ScreenShell';

const INK_GREEN = '#195E47';
const INK_GREEN_SOFT = '#E8F4EF';
const COMIC_SLATE = '#1C262B';
const WARM_ORANGE_SOFT = '#FFF2E6';
const ADULT_RED = '#A83227';
const ADULT_SOFT = '#FCECE8';
const CARD_BORDER = 'rgba(25, 74, 59, 0.09)';
const DAWN_INK = '#1B211E';
const DAWN_MUTED = '#5C6661';
const DAWN_SUBTLE = '#6E7873';

type StoreMarketChannel = 'book' | 'comic' | 'video';

type MarketFilterTab =
  | 'all'
  | 'ready'
  | 'added'
  | 'template'
  | 'adult'
  | 'video_vod'
  | 'video_live';

function normalizeUrlKey(url: string | undefined): string {
  return (url ?? '').trim().replace(/\/+$/, '').toLowerCase();
}

export interface SourceMarketSheetProps {
  visible: boolean;
  onClose: () => void;
  /** Preferred 3-channel prop (`'book' | 'comic' | 'video'`) */
  channel?: StoreMarketChannel;
  /** Legacy alias kept for full backward compatibility */
  mediaKind?: StoreMarketChannel;
  existingSources: readonly BookSourceConfig[];
  activeSourceId?: string | null;
  onSelectSource: (sourceId: string) => void;
  onAddPreset: (preset: CuratedSourcePreset) => void | Promise<void>;
  onOpenSourceManager?: () => void;
  addingPresetId?: string | null;
  testID?: string;
}

/**
 * In-store modal sheet for discovering, switching, and one-tap enabling curated
 * book, comic, or video sources without leaving `/store`.
 */
export function SourceMarketSheet({
  visible,
  onClose,
  channel,
  mediaKind,
  existingSources,
  activeSourceId,
  onSelectSource,
  onAddPreset,
  onOpenSourceManager,
  addingPresetId,
  testID,
}: SourceMarketSheetProps): React.JSX.Element {
  const activeChannel: StoreMarketChannel = channel ?? mediaKind ?? 'book';
  const isComic = activeChannel === 'comic';
  const isVideo = activeChannel === 'video';
  const isDarkAccent = isComic || isVideo;

  const [query, setQuery] = useState('');
  const [filterTab, setFilterTab] = useState<MarketFilterTab>('all');
  const [localAddingId, setLocalAddingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    setFilterTab('all');
    setQuery('');
    setActionError(null);
  }, [activeChannel]);

  const channelExistingSources = useMemo(
    () => existingSources.filter((src) =>
      src.enabled &&
      resolveSourceMediaKind(src) === activeChannel &&
      !isUnavailableCuratedSource(src) &&
      (!isVideo || getVideoSourceAccess(src).canBrowse)),
    [existingSources, activeChannel, isVideo]
  );

  const existingByUrl = useMemo(() => {
    const map = new Map<string, BookSourceConfig>();
    for (const src of channelExistingSources) {
      map.set(normalizeUrlKey(src.catalogUrl), src);
    }
    return map;
  }, [channelExistingSources]);

  const rawPresets = useMemo(() => getCuratedPresetsByMediaKind(activeChannel), [activeChannel]);

  const videoVodCount = useMemo(
    () =>
      isVideo
        ? rawPresets.filter((p) => p.categoryId === 'video_cn_vod').length
        : 0,
    [isVideo, rawPresets]
  );
  const videoLiveCount = useMemo(
    () =>
      isVideo
        ? rawPresets.filter((p) => p.categoryId === 'video_live_tv').length
        : 0,
    [isVideo, rawPresets]
  );
  const adultCount = useMemo(
    () => rawPresets.filter((preset) => preset.adult).length,
    [rawPresets]
  );

  const filteredGroups = useMemo(() => {
    const matched = rawPresets.filter((preset) => {
      if (filterTab === 'adult' && !preset.adult) return false;
      if (filterTab === 'ready' && preset.adapterStatus !== 'ready') return false;
      if (filterTab === 'added' && !existingByUrl.has(normalizeUrlKey(preset.catalogUrl))) return false;
      if (filterTab === 'template' && preset.adapterStatus !== 'template') return false;
      if (filterTab === 'video_vod' && preset.categoryId !== 'video_cn_vod') return false;
      if (filterTab === 'video_live' && preset.categoryId !== 'video_live_tv') return false;
      return matchesCuratedSourceQuery(preset, query);
    });
    return groupCuratedPresets(matched);
  }, [rawPresets, existingByUrl, filterTab, query]);

  const readyCount = useMemo(
    () => rawPresets.filter((p) => p.adapterStatus === 'ready').length,
    [rawPresets]
  );

  const effectiveAddingId = addingPresetId ?? localAddingId;

  const handleAddPreset = async (preset: CuratedSourcePreset) => {
    if (effectiveAddingId) return;
    setActionError(null);
    setLocalAddingId(preset.id);
    try {
      await onAddPreset(preset);
    } catch (err) {
      const message =
        err instanceof Error && err.message.trim()
          ? err.message
          : '添加源失败，请稍后重试或前往书源管理手动配置。';
      setActionError(message);
    } finally {
      setLocalAddingId(null);
    }
  };

  const tabs: readonly { key: MarketFilterTab; label: string }[] = isVideo
    ? [
        { key: 'all', label: `全部 (${rawPresets.length})` },
        { key: 'video_vod', label: `电影剧集 (${videoVodCount})` },
        { key: 'video_live', label: `直播频道 (${videoLiveCount})` },
        { key: 'added', label: `可切换 (${channelExistingSources.length})` },
        { key: 'adult', label: `成人 18+ (${adultCount})` },
      ]
    : [
        { key: 'all', label: `全部 (${rawPresets.length})` },
        { key: 'adult', label: `成人 18+ (${adultCount})` },
        { key: 'ready', label: `立即可用 (${readyCount})` },
        { key: 'added', label: `可切换 (${channelExistingSources.length})` },
        { key: 'template', label: '自建模板' },
      ];

  const sourceNoun = isVideo ? '片源' : isComic ? '漫源' : '书源';
  const countUnit = isVideo ? '条影片' : isComic ? '部漫画' : '本书';

  const footerNode = onOpenSourceManager ? (
    <Pressable
      onPress={() => {
        onClose();
        onOpenSourceManager();
      }}
      accessibilityRole="button"
      accessibilityLabel={`前往管理全部${sourceNoun}`}
      style={({ pressed }) => [styles.footerBtn, pressed && { opacity: 0.78 }]}
    >
      <SettingsIcon size={15} color={INK_GREEN} strokeWidth={1.9} />
      <Text style={styles.footerBtnText}>
        {`管理全部${sourceNoun} / 添加自定义源`}
      </Text>
    </Pressable>
  ) : undefined;

  const modalTitle = isVideo ? '发现片源' : isComic ? '发现漫源' : '发现书源';
  const modalSubtitle = isVideo
    ? '精选点播与直播按实测筛选，优质来源另有标记'
    : isComic
    ? '精选可直接阅读的简体与繁体中文漫画源'
    : '一键启用已适配的 OPDS / 精选书库源，或快速切换当前书城目录';

  return (
    <SheetModal
      visible={visible}
      onClose={onClose}
      title={modalTitle}
      subtitle={modalSubtitle}
      footer={footerNode}
      maxHeightRatio={0.86}
      testID={testID}
    >
      <View style={styles.body}>
        {/* Search Input */}
        <View style={styles.searchBox}>
          <SearchIcon size={15} color={DAWN_SUBTLE} strokeWidth={2} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder={
              isVideo
                ? '搜索片源名称、频道或协议…'
                : isComic
                ? '搜索漫源名称、语言或协议…'
                : '搜索书源名称、分类或协议…'
            }
            placeholderTextColor="#8B948F"
            style={styles.searchInput}
            returnKeyType="search"
            autoCapitalize="none"
            autoCorrect={false}
          />
          {query.length > 0 ? (
            <Pressable
              onPress={() => setQuery('')}
              accessibilityRole="button"
              accessibilityLabel="清空搜索"
              hitSlop={6}
            >
              <Text style={styles.clearText}>清空</Text>
            </Pressable>
          ) : null}
        </View>

        {/* Filter Chips */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.filterRow}
        >
          {tabs.map((tab) => {
            const active = filterTab === tab.key;
            const isAdultTab = tab.key === 'adult';
            return (
              <Pressable
                key={tab.key}
                onPress={() => setFilterTab(tab.key)}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                style={({ pressed }) => [
                  styles.filterTab,
                  active &&
                    (isAdultTab
                      ? styles.filterTabActiveAdult
                      : isDarkAccent
                      ? styles.filterTabActiveComic
                      : styles.filterTabActiveBook),
                  pressed && { opacity: 0.78 },
                ]}
              >
                <Text
                  style={[
                    styles.filterTabText,
                    active && styles.filterTabTextActive,
                  ]}
                >
                  {tab.label}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>

        {filterTab === 'adult' ? (
          <View style={styles.adultNoticeBanner} accessibilityRole="alert">
            <ShieldIcon size={15} color={ADULT_RED} strokeWidth={2} />
            <Text style={styles.adultNoticeText}>
              此分类包含成人内容，仅供 18 岁及以上用户使用。
            </Text>
          </View>
        ) : null}

        {actionError ? (
          <View style={styles.errorBanner} accessibilityRole="alert">
            <Text style={styles.errorBannerText}>{actionError}</Text>
          </View>
        ) : null}

        {/* Existing sources quick switcher */}
        {channelExistingSources.length > 0 &&
        filterTab !== 'template' &&
        filterTab !== 'adult' && query.trim().length === 0 ? (
          <View style={styles.sectionBlock}>
            <Text style={styles.groupHeading}>已添加的{sourceNoun}</Text>
            <View style={styles.existingList}>
              {channelExistingSources.map((src) => {
                const isActive = src.id === activeSourceId;
                const quality = isVideo ? getCuratedVideoQuality(src) : undefined;
                const isAdult = isVideo
                  ? getVideoSourceAccess(src).adult
                  : isAdultCuratedSource(src);
                return (
                  <View
                    key={src.id}
                    style={[
                      styles.existingCard,
                      isActive && styles.existingCardActive,
                    ]}
                  >
                    <View style={styles.existingInfo}>
                      <View style={styles.existingTitleRow}>
                        <Text style={styles.existingName} numberOfLines={1}>
                          {src.name}
                        </Text>
                        {isAdult ? (
                          <View style={styles.adultPill}>
                            <Text style={styles.adultPillText}>18+</Text>
                          </View>
                        ) : null}
                        {quality ? (
                          <View style={styles.tagPill}>
                            <Text style={styles.tagPillText}>{quality === 'premium' ? '优质' : '高清'}</Text>
                          </View>
                        ) : null}
                      </View>
                      <Text style={styles.existingMeta} numberOfLines={1}>
                        {typeof src.lastBookCount === 'number'
                          ? `${src.lastBookCount} ${countUnit} · `
                          : ''}
                        {src.catalogUrl}
                      </Text>
                    </View>
                    <Pressable
                      onPress={() => {
                        onSelectSource(src.id);
                        onClose();
                      }}
                      disabled={isActive}
                      accessibilityRole="button"
                      accessibilityLabel={isActive ? `${src.name} 当前使用中` : `切换到 ${src.name}`}
                      style={({ pressed }) => [
                        styles.switchBtn,
                        isActive ? styles.switchBtnCurrent : styles.switchBtnIdle,
                        pressed && !isActive && { opacity: 0.78 },
                      ]}
                    >
                      {isActive ? (
                        <CheckIcon size={12} color={INK_GREEN} strokeWidth={2.5} />
                      ) : null}
                      <Text
                        style={[
                          styles.switchBtnText,
                          isActive
                            ? styles.switchBtnTextCurrent
                            : styles.switchBtnTextIdle,
                        ]}
                      >
                        {isActive ? '当前' : '切换'}
                      </Text>
                    </Pressable>
                  </View>
                );
              })}
            </View>
          </View>
        ) : null}

        {/* Curated Preset Groups */}
        {filteredGroups.length === 0 ? (
          <View style={styles.emptyBox}>
            <Text style={styles.emptyText}>未找到匹配的精选{sourceNoun}</Text>
          </View>
        ) : (
          filteredGroups.map((group) => (
            <View key={group.categoryId} style={styles.sectionBlock}>
              <Text style={styles.groupHeading}>{group.categoryLabel}</Text>
              <View style={styles.presetList}>
                {group.items.map((preset) => {
                  const matchedExisting = existingByUrl.get(normalizeUrlKey(preset.catalogUrl));
                  const isActive = Boolean(matchedExisting && matchedExisting.id === activeSourceId);
                  const isBusy = effectiveAddingId === preset.id;
                  const isReady = preset.adapterStatus === 'ready';
                  const isTemplate = preset.adapterStatus === 'template';
                  const isAdult = preset.adult === true;

                  return (
                    <View key={preset.id} style={styles.presetCard}>
                      <View style={styles.presetTopRow}>
                        <View style={styles.presetCopy}>
                          <Text style={styles.presetName} numberOfLines={1}>
                            {preset.name}
                          </Text>
                          <View style={styles.presetMetaRow}>
                            {preset.videoQuality ? (
                              <View style={styles.tagPill}>
                                <Text style={styles.tagPillText}>
                                  {preset.videoQuality === 'premium' ? '优质' : '高清'}
                                </Text>
                              </View>
                            ) : null}
                            {isAdult ? (
                              <View style={styles.adultPill}>
                                <Text style={styles.adultPillText}>18+</Text>
                              </View>
                            ) : null}
                            <View
                              style={[
                                styles.protocolPill,
                                isReady
                                  ? styles.protocolPillReady
                                  : isTemplate
                                  ? styles.protocolPillTemplate
                                  : styles.protocolPillPreview,
                              ]}
                            >
                              <Text
                                style={[
                                  styles.protocolPillText,
                                  isReady
                                    ? styles.protocolPillTextReady
                                    : isTemplate
                                    ? styles.protocolPillTextTemplate
                                    : styles.protocolPillTextPreview,
                                ]}
                                numberOfLines={1}
                              >
                                {preset.protocolLabel}
                              </Text>
                            </View>
                            {preset.tags.slice(0, 2).map((tag) => (
                              <View key={tag} style={styles.tagPill}>
                                <Text style={styles.tagPillText} numberOfLines={1}>
                                  {tag}
                                </Text>
                              </View>
                            ))}
                          </View>
                        </View>

                        {matchedExisting ? (
                          <Pressable
                            onPress={() => {
                              onSelectSource(matchedExisting.id);
                              onClose();
                            }}
                            disabled={isActive}
                            accessibilityRole="button"
                            accessibilityLabel={
                              isActive
                                ? `${preset.name} 当前使用中`
                                : `切换到已添加的 ${preset.name}`
                            }
                            style={({ pressed }) => [
                              styles.actionBtn,
                              isActive ? styles.actionBtnCurrent : styles.actionBtnSwitch,
                              pressed && !isActive && { opacity: 0.78 },
                            ]}
                          >
                            {isActive ? (
                              <CheckIcon size={12} color={INK_GREEN} strokeWidth={2.6} />
                            ) : null}
                            <Text
                              style={[
                                styles.actionBtnText,
                                isActive
                                  ? styles.actionBtnTextCurrent
                                  : styles.actionBtnTextSwitch,
                              ]}
                            >
                              {isActive ? '当前使用' : '切换'}
                            </Text>
                          </Pressable>
                        ) : isReady ? (
                          <Pressable
                            onPress={() => {
                              void handleAddPreset(preset);
                            }}
                            disabled={Boolean(effectiveAddingId)}
                            accessibilityRole="button"
                            accessibilityLabel={`添加并启用 ${preset.name}`}
                            style={({ pressed }) => [
                              styles.actionBtn,
                              isDarkAccent ? styles.actionBtnAddComic : styles.actionBtnAddBook,
                              Boolean(effectiveAddingId) && !isBusy && { opacity: 0.5 },
                              pressed && { opacity: 0.82 },
                            ]}
                          >
                            {isBusy ? (
                              <ActivityIndicator size="small" color="#FFFFFF" />
                            ) : (
                              <>
                                <PlusIcon size={12} color="#FFFFFF" strokeWidth={2.5} />
                                <Text style={styles.actionBtnTextAdd}>添加并启用</Text>
                              </>
                            )}
                          </Pressable>
                        ) : isTemplate && onOpenSourceManager ? (
                          <Pressable
                            onPress={() => {
                              onClose();
                              onOpenSourceManager();
                            }}
                            accessibilityRole="button"
                            accessibilityLabel={`前往配置 ${preset.name}`}
                            style={({ pressed }) => [
                              styles.actionBtn,
                              styles.actionBtnTemplate,
                              pressed && { opacity: 0.78 },
                            ]}
                          >
                            <Text style={styles.actionBtnTextTemplate}>去配置</Text>
                          </Pressable>
                        ) : (
                          <View style={styles.statusOnlyBadge}>
                            <Text style={styles.statusOnlyText}>
                              {isTemplate ? '需自建配置' : '待验证'}
                            </Text>
                          </View>
                        )}
                      </View>
                      <Text style={styles.presetDesc} numberOfLines={2}>
                        {preset.description}
                      </Text>
                    </View>
                  );
                })}
              </View>
            </View>
          ))
        )}
      </View>
    </SheetModal>
  );
}

const styles = StyleSheet.create({
  body: {
    gap: 14,
    paddingBottom: 10,
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#F3F0E9',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  searchInput: {
    flex: 1,
    minWidth: 0,
    fontSize: 13.5,
    color: DAWN_INK,
    padding: 0,
  },
  clearText: {
    fontSize: 12,
    color: DAWN_SUBTLE,
    fontWeight: '600',
  },
  filterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingRight: 4,
  },
  filterTab: {
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6,
    backgroundColor: '#F4F1EA',
  },
  filterTabActiveBook: {
    backgroundColor: INK_GREEN,
  },
  filterTabActiveComic: {
    backgroundColor: COMIC_SLATE,
  },
  filterTabActiveAdult: {
    backgroundColor: ADULT_RED,
  },
  filterTabText: {
    fontSize: 12,
    fontWeight: '600',
    color: DAWN_MUTED,
  },
  filterTabTextActive: {
    color: '#FFFFFF',
  },
  adultNoticeBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    backgroundColor: ADULT_SOFT,
    borderRadius: 11,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: 'rgba(168, 50, 39, 0.22)',
  },
  adultNoticeText: {
    flex: 1,
    minWidth: 0,
    fontSize: 12,
    color: ADULT_RED,
    lineHeight: 17.5,
    fontWeight: '600',
  },
  errorBanner: {
    backgroundColor: '#FCECE8',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderWidth: 1,
    borderColor: 'rgba(200, 75, 49, 0.22)',
  },
  errorBannerText: {
    fontSize: 12.5,
    color: '#9F3721',
    lineHeight: 18,
  },
  sectionBlock: {
    gap: 8,
  },
  groupHeading: {
    fontSize: 12.5,
    fontWeight: '700',
    color: DAWN_MUTED,
    letterSpacing: 0.3,
  },
  existingList: {
    gap: 8,
  },
  existingCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    backgroundColor: '#FAF8F4',
    borderRadius: 13,
    borderWidth: 1,
    borderColor: CARD_BORDER,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  existingCardActive: {
    backgroundColor: INK_GREEN_SOFT,
    borderColor: 'rgba(25, 94, 71, 0.28)',
  },
  existingInfo: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  existingTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  existingName: {
    fontSize: 13.5,
    fontWeight: '700',
    color: DAWN_INK,
    flexShrink: 1,
  },
  existingMeta: {
    fontSize: 11,
    color: DAWN_SUBTLE,
  },
  switchBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: 999,
    paddingHorizontal: 11,
    paddingVertical: 6,
    flexShrink: 0,
  },
  switchBtnCurrent: {
    backgroundColor: 'rgba(255, 255, 255, 0.85)',
  },
  switchBtnIdle: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: 'rgba(25, 94, 71, 0.22)',
  },
  switchBtnText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  switchBtnTextCurrent: {
    color: INK_GREEN,
  },
  switchBtnTextIdle: {
    color: INK_GREEN,
  },
  presetList: {
    gap: 9,
  },
  presetCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: CARD_BORDER,
    padding: 12,
    gap: 6,
  },
  presetTopRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 10,
  },
  presetCopy: {
    flex: 1,
    minWidth: 0,
    gap: 5,
  },
  presetName: {
    fontSize: 14,
    fontWeight: '700',
    color: DAWN_INK,
  },
  presetMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 5,
  },
  adultPill: {
    backgroundColor: ADULT_RED,
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  adultPillText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  protocolPill: {
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  protocolPillReady: {
    backgroundColor: INK_GREEN_SOFT,
  },
  protocolPillTemplate: {
    backgroundColor: WARM_ORANGE_SOFT,
  },
  protocolPillPreview: {
    backgroundColor: '#F1EFEA',
  },
  protocolPillText: {
    fontSize: 10,
    fontWeight: '700',
  },
  protocolPillTextReady: {
    color: INK_GREEN,
  },
  protocolPillTextTemplate: {
    color: '#A9521B',
  },
  protocolPillTextPreview: {
    color: DAWN_MUTED,
  },
  tagPill: {
    backgroundColor: '#F5F3EE',
    borderRadius: 6,
    paddingHorizontal: 5.5,
    paddingVertical: 2,
  },
  tagPillText: {
    fontSize: 10,
    color: DAWN_MUTED,
    fontWeight: '500',
  },
  presetDesc: {
    fontSize: 12,
    color: DAWN_MUTED,
    lineHeight: 17,
  },
  actionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    borderRadius: 999,
    paddingHorizontal: 11,
    paddingVertical: 6.5,
    minWidth: 74,
    flexShrink: 0,
  },
  actionBtnAddBook: {
    backgroundColor: INK_GREEN,
  },
  actionBtnAddComic: {
    backgroundColor: COMIC_SLATE,
  },
  actionBtnTextAdd: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  actionBtnCurrent: {
    backgroundColor: INK_GREEN_SOFT,
  },
  actionBtnSwitch: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: 'rgba(25, 94, 71, 0.24)',
  },
  actionBtnText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  actionBtnTextCurrent: {
    color: INK_GREEN,
  },
  actionBtnTextSwitch: {
    color: INK_GREEN,
  },
  actionBtnTemplate: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: 'rgba(185, 84, 25, 0.30)',
  },
  actionBtnTextTemplate: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#A9521B',
  },
  statusOnlyBadge: {
    borderRadius: 999,
    backgroundColor: '#F1EFEA',
    paddingHorizontal: 10,
    paddingVertical: 5.5,
    flexShrink: 0,
  },
  statusOnlyText: {
    fontSize: 11,
    fontWeight: '600',
    color: DAWN_SUBTLE,
  },
  emptyBox: {
    paddingVertical: 28,
    alignItems: 'center',
  },
  emptyText: {
    fontSize: 13,
    color: DAWN_SUBTLE,
  },
  footerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(25, 94, 71, 0.20)',
    backgroundColor: '#F6FAF8',
    paddingVertical: 11,
    paddingHorizontal: 14,
  },
  footerBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: INK_GREEN,
  },
});
