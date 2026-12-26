import type { ReactNode } from 'react';
import { Platform, Pressable, StyleSheet, Text, TextInput, View, type ViewStyle } from 'react-native';
import type { CuratedSourceCategoryId, VideoSourceResolution } from '../../content/curatedBookSources';
import { resolveTouchHitSlop } from '../../theme/tokens';
import { SearchIcon } from '../Icons';
import { useAppTheme } from '../useAppTheme';
import { useSoftKeyboardVisible } from '../useSoftKeyboardVisible';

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
        <View accessibilityRole="radiogroup" accessibilityLabel="来源分类" style={styles.choices}>
          {choices.map(({ key, label, count }) => {
            const selected = filter === key;
            return (
              <Pressable
                key={key}
                accessibilityRole="radio"
                aria-checked={selected}
                hitSlop={resolveTouchHitSlop(36)}
                onPress={() => onChangeFilter(key)}
                {...webPillAttr}
                style={({ pressed }) => [
                  styles.choice,
                  {
                    backgroundColor: selected ? resolvedAccent : neutralChipBg,
                    borderColor: selected ? resolvedAccent : palette.hairline,
                  },
                  pressed && styles.pressed,
                ]}
              >
                <Text
                  style={[
                    styles.choiceText,
                    { color: selected ? selectedTextColor : palette.muted },
                    selected && styles.selectedTextWeight,
                  ]}
                >
                  {showCounts ? `${label} (${count})` : label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}
      {showResolution || (!keyboardOpen && trailingAction) ? (
        <View style={styles.subActionRow}>
          {showResolution && resolutionFilter ? (
            <View accessibilityRole="radiogroup" accessibilityLabel="抽测画质" style={[styles.choices, styles.resolutionChoices]}>
              {(['all', ...resolutionFilter.choices] as const).map((value) => {
                const selected = resolutionFilter.value === value;
                return (
                  <Pressable
                    key={value}
                    accessibilityRole="radio"
                    aria-checked={selected}
                    hitSlop={resolveTouchHitSlop(32)}
                    onPress={() => resolutionFilter.onChange(value)}
                    {...webPillAttr}
                    style={({ pressed }) => [
                      styles.resolutionChoice,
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
                        { color: selected ? resolvedAccent : palette.muted },
                        selected && styles.selectedTextWeight,
                      ]}
                    >
                      {value === 'all' ? '全部' : value}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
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
  searchInput: { flex: 1, minWidth: 0, minHeight: 40, fontSize: 13.5, padding: 0 },
  clear: { fontWeight: '700', fontSize: 12, paddingVertical: 8, paddingHorizontal: 4 },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  choice: {
    borderRadius: 999,
    paddingHorizontal: 12,
    minHeight: 36,
    justifyContent: 'center',
    borderWidth: 1,
  },
  pressed: { opacity: 0.78 },
  choiceText: { fontSize: 12, fontWeight: '600' },
  selectedTextWeight: { fontWeight: '700' },
  resolutionChoices: { gap: 4, flexShrink: 1, flexWrap: 'wrap' },
  resolutionChoice: {
    borderRadius: 8,
    paddingHorizontal: 8,
    minHeight: 32,
    justifyContent: 'center',
    borderWidth: 1,
  },
  subActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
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
