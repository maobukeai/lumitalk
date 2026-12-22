import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import type { CuratedSourceCategoryId, VideoSourceResolution } from '../../content/curatedBookSources';
import { SearchIcon } from '../Icons';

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
  resolutionFilter?: {
    value: SourceMarketResolution;
    choices: readonly VideoSourceResolution[];
    onChange: (value: SourceMarketResolution) => void;
  };
}

export function SourceMarketFilters({
  query, onChangeQuery, searchLabel, filter, onChangeFilter, groups, addedCount, showCounts = true, showCategories = true,
  trailingAction, resolutionFilter,
}: SourceMarketFiltersProps) {
  const choices: { key: SourceMarketFilter; label: string; count: number }[] = [
    { key: 'all', label: '全部', count: groups.reduce((total, group) => total + group.items.length, 0) },
    ...groups.map((group) => ({ key: group.categoryId, label: group.categoryLabel, count: group.items.length })),
  ];
  if (addedCount) choices.push({ key: 'added', label: '已添加', count: addedCount });

  return (
    <View style={styles.toolbar}>
      <View style={styles.searchBox}>
        <SearchIcon size={16} color="#62716A" strokeWidth={2} />
        <TextInput
          value={query}
          onChangeText={onChangeQuery}
          accessibilityLabel={searchLabel}
          placeholder={searchLabel}
          placeholderTextColor="#6A7770"
          returnKeyType="search"
          autoCapitalize="none"
          autoCorrect={false}
          style={styles.searchInput}
        />
        {query ? (
          <Pressable accessibilityRole="button" accessibilityLabel="清空搜索" onPress={() => onChangeQuery('')} hitSlop={6}>
            <Text style={styles.clear}>清空</Text>
          </Pressable>
        ) : null}
      </View>
      {showCategories ? (
        <View style={styles.choices}>
          {choices.map(({ key, label, count }) => {
            const selected = filter === key;
            return (
              <Pressable
                key={key}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                onPress={() => onChangeFilter(key)}
                style={({ pressed }) => [styles.choice, selected && styles.selected, pressed && styles.pressed]}
              >
                <Text style={[styles.choiceText, selected && styles.selectedText]}>
                  {showCounts ? `${label} (${count})` : label}
                </Text>
              </Pressable>
            );
          })}
          {trailingAction}
        </View>
      ) : null}
      {resolutionFilter && resolutionFilter.choices.length > 0 ? (
        <View accessibilityLabel="抽测画质" style={[styles.choices, styles.resolutionChoices]}>
          {(['all', ...resolutionFilter.choices] as const).map((value) => {
            const selected = resolutionFilter.value === value;
            return (
              <Pressable
                key={value}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                onPress={() => resolutionFilter.onChange(value)}
                style={({ pressed }) => [
                  styles.resolutionChoice,
                  selected && styles.selectedResolution,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={[styles.choiceText, selected && styles.selectedResolutionText]}>
                  {value === 'all' ? '全部画质' : value}
                </Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  toolbar: { gap: 8 },
  searchBox: {
    flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12,
    backgroundColor: '#F3F0E9', borderRadius: 11,
  },
  searchInput: { flex: 1, minWidth: 0, minHeight: 38, fontSize: 13, color: '#1B211E', padding: 0 },
  clear: { color: '#195E47', fontWeight: '600', fontSize: 12, paddingVertical: 8 },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  choice: { borderRadius: 999, paddingHorizontal: 10, minHeight: 32, justifyContent: 'center', backgroundColor: '#F0EEE7' },
  selected: { backgroundColor: '#195E47' },
  pressed: { opacity: 0.78 },
  choiceText: { fontSize: 12, fontWeight: '600', color: '#46584F' },
  selectedText: { color: '#FFFFFF' },
  resolutionChoices: { gap: 4 },
  resolutionChoice: { borderRadius: 8, paddingHorizontal: 9, minHeight: 30, justifyContent: 'center' },
  selectedResolution: { backgroundColor: '#E6F2EB' },
  selectedResolutionText: { color: '#195E47', fontWeight: '700' },
});
