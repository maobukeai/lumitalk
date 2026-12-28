import type { ReactNode } from 'react';
import { Platform, Pressable, StyleSheet, Text, TextInput, View, type TextStyle, type ViewStyle } from 'react-native';
import type { CuratedSourceCategoryId, VideoSourceResolution } from '../../content/curatedBookSources';
import { resolveTouchHitSlop } from '../../theme/tokens';
import { SearchIcon } from '../Icons';
import { useAppTheme } from '../useAppTheme';
import { useSoftKeyboardVisible } from '../useSoftKeyboardVisible';
import { HorizontalChipRail } from './HorizontalChipRail';

const WEB_NOWRAP_TEXT: TextStyle | null =
  Platform.OS === 'web' ? ({ whiteSpace: 'nowrap' } as unknown as TextStyle) : null;
const WEB_NO_OUTLINE_STYLE: ViewStyle | null =
  Platform.OS === 'web' ? ({ outlineStyle: 'none' } as unknown as ViewStyle) : null;

export type SourceMarketFilter = 'all' | 'added' | CuratedSourceCategoryId;
export type SourceMarketResolution = 'all' | VideoSourceResolution;

interface SourceMarketFiltersProps {
  query: string;
  onChangeQuery: (query: string) => void;
  searchLabel: string;
  filter: SourceMarketFilter;
  onChangeFilter: (filter: SourceMarketFilter) => void;
  groups: readonly { categoryId: CuratedSourceCategoryId; categoryLabel: string; items: readonly unknown[] }[];
  addedCount?: number;
  showCounts?: boolean;
  showCategories?: boolean;
  trailingAction?: ReactNode;
  accentColor?: string;
  accentSoftBg?: string;
  accentBorderColor?: string;
  resolutionFilter?: {
    value: SourceMarketResolution;
    choices: readonly VideoSourceResolution[];
    onChange: (value: SourceMarketResolution) => void;
  };
}

export function SourceMarketFilters({
  query, onChangeQuery, searchLabel, filter, onChangeFilter, groups, addedCount, showCounts = true, showCategories = true,
  trailingAction, accentColor, accentSoftBg, accentBorderColor, resolutionFilter,
}: SourceMarketFiltersProps) {
  const { isDark, palette } = useAppTheme();
  const keyboardOpen = useSoftKeyboardVisible();
  // Keep active constraints visible, but give the results priority while typing.
  const showFilters = !keyboardOpen || filter !== 'all';
  const showResolution = resolutionFilter && resolutionFilter.choices.length > 0 &&
    (!keyboardOpen || resolutionFilter.value !== 'all');
  const resolvedAccent = accentColor ?? palette.pine;
  const resolvedAccentSoft = accentSoftBg ?? palette.pineSoft;
  const resolvedAccentBorder = accentBorderColor ?? palette.pineBorder;
  const choices: { key: SourceMarketFilter; label: string; count: number }[] = [
    { key: 'all', label: '全部', count: groups.reduce((total, group) => total + group.items.length, 0) },
    ...groups.map((group) => ({ key: group.categoryId, label: group.categoryLabel, count: group.items.length })),
  ];
  if (addedCount) choices.push({ key: 'added', label: '已添加', count: addedCount });

  const webPillAttr = Platform.OS === 'web' ? ({ dataSet: { liquidPill: '1' } } as Record<string, unknown>) : {};
  const selectedTextColor = isDark ? '#081611' : '#FFFFFF';
  const neutralChipBg = isDark ? 'rgba(255, 255, 255, 0.06)' : palette.surfaceSubtle;

  return (
    <View style={styles.toolbar}>
      <View
        {...(Platform.OS === 'web' ? ({ dataSet: { searchShell: '1' } } as object) : null)}
        style={[
          styles.searchBox,
          {
            backgroundColor: isDark ? 'rgba(255, 255, 255, 0.06)' : palette.surfaceSubtle,
            borderColor: palette.hairline,
          },
          Platform.OS === 'web'
            ? ({ boxShadow: `inset 0 1px 0 ${palette.specularRim}` } as unknown as ViewStyle)
            : null,
        ]}
      >
        <SearchIcon size={16} color={palette.muted} strokeWidth={2} />
        <TextInput
          value={query}
          onChangeText={onChangeQuery}
          accessibilityLabel={searchLabel}
          placeholder={searchLabel}
          placeholderTextColor={palette.subtle}
          returnKeyType="search"
          autoCapitalize="none"
          autoCorrect={false}
          style={[styles.searchInput, { color: palette.ink }]}
        />
        {query ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="清空搜索"
            onPress={() => onChangeQuery('')}
            hitSlop={resolveTouchHitSlop(32)}
          >
            <Text style={[styles.clear, { color: resolvedAccent }]}>清空</Text>
          </Pressable>
        ) : null}
      </View>
      {showCategories && showFilters ? (
        <HorizontalChipRail
          activeKey={filter}
          accessibilityRole="radiogroup"
          accessibilityLabel="来源分类"
          contentContainerStyle={styles.choicesContent}
        >
          {(registerLayout) =>
            choices.map(({ key, label, count }) => {
              const selected = filter === key;
              return (
                <Pressable
                  key={key}
                  accessibilityRole="radio"
                  aria-checked={selected}
                  hitSlop={resolveTouchHitSlop(34)}
                  onLayout={(event) => registerLayout(key, event.nativeEvent.layout)}
                  onPress={() => onChangeFilter(key)}
                  {...webPillAttr}
                  style={({ pressed }) => [
                    styles.choice,
                    WEB_NO_OUTLINE_STYLE,
                    {
                      backgroundColor: selected ? resolvedAccent : neutralChipBg,
                      borderColor: selected ? resolvedAccent : palette.hairline,
                    },
                    pressed && styles.choicePressed,
                  ]}
                >
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.choiceText,
                      WEB_NOWRAP_TEXT,
                      { color: selected ? selectedTextColor : palette.muted },
                      selected && styles.selectedTextWeight,
                    ]}
                  >
                    {showCounts ? `${label} (${count})` : label}
                  </Text>
                </Pressable>
              );
            })
          }
        </HorizontalChipRail>
      ) : null}
      {showResolution || (!keyboardOpen && trailingAction) ? (
        <View style={styles.subActionRow}>
          {showResolution && resolutionFilter ? (
            <HorizontalChipRail
              activeKey={resolutionFilter.value}
              accessibilityRole="radiogroup"
              accessibilityLabel="抽测画质"
              style={styles.resolutionRail}
              contentContainerStyle={styles.resolutionChoices}
              fadePx={14}
            >
              {(registerLayout) =>
                (['all', ...resolutionFilter.choices] as const).map((value) => {
                  const selected = resolutionFilter.value === value;
                  return (
                    <Pressable
                      key={value}
                      accessibilityRole="radio"
                      aria-checked={selected}
                      hitSlop={resolveTouchHitSlop(32)}
                      onLayout={(event) => registerLayout(value, event.nativeEvent.layout)}
                      onPress={() => resolutionFilter.onChange(value)}
                      {...webPillAttr}
                      style={({ pressed }) => [
                        styles.resolutionChoice,
                        WEB_NO_OUTLINE_STYLE,
                        {
                          backgroundColor: selected ? resolvedAccentSoft : 'transparent',
                          borderColor: selected ? resolvedAccentBorder : palette.hairline,
                        },
                        pressed && styles.pressed,
                      ]}
                    >
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.choiceText,
                          WEB_NOWRAP_TEXT,
                          { color: selected ? resolvedAccent : palette.muted },
                          selected && styles.selectedTextWeight,
                        ]}
                      >
                        {value === 'all' ? '全部' : value}
                      </Text>
                    </Pressable>
                  );
                })
              }
            </HorizontalChipRail>
          ) : (
            <View style={styles.subActionSpacer} />
          )}
          {!keyboardOpen && trailingAction ? (
            <View style={styles.trailingActionWrap}>{trailingAction}</View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  toolbar: { gap: 8 },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    borderRadius: 12,
    borderWidth: 1,
    minHeight: 44,
  },
  searchInput: {
    flex: 1,
    minWidth: 0,
    minHeight: 40,
    fontSize: 13.5,
    padding: 0,
    ...(Platform.OS === 'web'
      ? ({ outlineStyle: 'none', outlineWidth: 0 } as unknown as TextStyle)
      : {}),
  },
  clear: { fontWeight: '700', fontSize: 12, paddingVertical: 8, paddingHorizontal: 4 },
  choicesContent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 1,
  },
  choice: {
    minHeight: 32,
    paddingHorizontal: 13,
    borderRadius: 999,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
    flexShrink: 0,
  },
  choicePressed: {
    opacity: 0.78,
    transform: [{ scale: 0.95 }],
  },
  pressed: { opacity: 0.78 },
  choiceText: { fontSize: 12, fontWeight: '600' },
  selectedTextWeight: { fontWeight: '700' },
  resolutionRail: { flex: 1, minWidth: 0 },
  resolutionChoices: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 1,
  },
  resolutionChoice: {
    borderRadius: 8,
    paddingHorizontal: 8,
    minHeight: 32,
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 1,
    flexShrink: 0,
  },
  subActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'nowrap',
    gap: 6,
  },
  subActionSpacer: {
    flex: 1,
  },
  trailingActionWrap: {
    marginLeft: 'auto',
    flexShrink: 0,
  },
});
