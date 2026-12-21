import React, { useState } from 'react';
import {
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { BackIcon, ChevronIcon } from '../Icons';
import { FrostedGlassBackdrop, useNativeGlassContainerBg } from '../FrostedGlassBackdrop';
import { clampComicPageIndex, resolveComicImageUrlForWeb, type ComicPageRef } from './comicManifest';
import {
  FROSTED_GLASS_THEMES,
  getFrostedSurfaceStyle,
  type FrostedGlassTokens,
} from './frostedGlass';

const PAGES_PER_GROUP = 8;

interface ComicPageNavigatorTheme {
  panelBg: string;
  ink: string;
  muted: string;
  border: string;
  accent: string;
  accentSoft: string;
  glass?: FrostedGlassTokens;
}

export interface ComicPageNavigatorProps {
  pages: readonly ComicPageRef[];
  currentPageIndex: number;
  theme: ComicPageNavigatorTheme;
  wide: boolean;
  topInset: number;
  bottomInset: number;
  onSelectPage: (index: number) => void;
  onClose: () => void;
}

function PageThumbnail({ page, theme }: { page: ComicPageRef; theme: ComicPageNavigatorTheme }): React.JSX.Element {
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const rawUri = page.src || page.fallbackSrc;
  const uri = rawUri && Platform.OS === 'web' ? resolveComicImageUrlForWeb(rawUri) : rawUri;
  const thumbBg = theme.glass?.recessedBg ?? theme.border;

  return (
    <View style={[styles.thumbnail, { backgroundColor: thumbBg }]} accessible={false}>
      {!uri || failed ? <Text style={[styles.placeholder, { color: theme.muted }]}>无预览</Text> : (
        <Image
          source={{ uri }}
          resizeMode="contain"
          accessible={false}
          onLoad={() => setLoaded(true)}
          onError={() => setFailed(true)}
          style={[StyleSheet.absoluteFill, !loaded && { opacity: 0 }]}
        />
      )}
    </View>
  );
}

export function ComicPageNavigator({
  pages,
  currentPageIndex,
  theme,
  wide,
  topInset,
  bottomInset,
  onSelectPage,
  onClose,
}: ComicPageNavigatorProps): React.JSX.Element {
  const isWeb = Platform.OS === 'web';
  const glass = theme.glass ?? FROSTED_GLASS_THEMES.paper;
  const nativePanelBg = useNativeGlassContainerBg(glass.glassDrawerFallback);
  const activePage = clampComicPageIndex(currentPageIndex, pages.length);
  const [groupIndex, setGroupIndex] = useState(() => Math.floor(activePage / PAGES_PER_GROUP));
  const [pageInput, setPageInput] = useState(() => String(activePage + 1));
  const [invalidPage, setInvalidPage] = useState(false);
  const lastGroup = Math.max(0, Math.ceil(pages.length / PAGES_PER_GROUP) - 1);
  const visibleGroup = Math.min(groupIndex, lastGroup);
  const groupStart = visibleGroup * PAGES_PER_GROUP;
  const visiblePages = pages.slice(groupStart, groupStart + PAGES_PER_GROUP);

  const submitPage = () => {
    const value = pageInput.trim().normalize('NFKC');
    const pageNumber = /^\d+$/.test(value) ? Number(value) : 0;
    if (!Number.isSafeInteger(pageNumber) || pageNumber < 1 || pageNumber > pages.length) {
      setInvalidPage(true);
      return;
    }
    onSelectPage(pageNumber - 1);
  };

  return (
    <View style={styles.overlay} accessibilityViewIsModal>
      <Pressable
        onPress={onClose}
        style={[styles.backdrop, { backgroundColor: glass.backdrop }]}
        accessible={false}
        importantForAccessibility="no"
      />
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        pointerEvents="box-none"
        style={[styles.placement, wide ? styles.placementSide : styles.placementBottom]}
      >
        <View
          style={[
            styles.panel,
            wide ? styles.panelSide : styles.panelBottom,
            getFrostedSurfaceStyle(glass, wide ? 'sideDrawer' : 'drawer', isWeb) as object,
            !isWeb && { backgroundColor: nativePanelBg },
            {
              borderColor: glass.border,
              paddingTop: wide ? topInset + 16 : 12,
              paddingBottom: bottomInset + 16,
            },
          ]}
        >
          <FrostedGlassBackdrop
            variant={glass.key}
            kind={wide ? 'sideDrawer' : 'drawer'}
            borderTopLeftRadius={wide ? 24 : 28}
            borderTopRightRadius={wide ? 0 : 28}
            borderBottomLeftRadius={wide ? 24 : 0}
            webStyleHandled
          />
          {!wide ? (
            <View style={[styles.dragHandle, styles.zAbove, { backgroundColor: glass.ink }]} />
          ) : null}
          <View style={[styles.header, styles.zAbove]}>
            <View style={styles.headingText}>
              <Text accessibilityRole="header" style={[styles.title, { color: theme.ink }]}>页面导航</Text>
              {pages.length > 0 ? (
                <Text style={[styles.subtitle, { color: theme.muted }]}>第 {activePage + 1} 页 / 共 {pages.length} 页</Text>
              ) : null}
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="关闭页面导航"
              onPress={onClose}
              style={({ pressed }) => [
                styles.iconButton,
                { borderColor: glass.border, backgroundColor: glass.cardBg },
                pressed && styles.pressed,
              ]}
            >
              <Text style={[styles.closeGlyph, { color: theme.ink }]}>×</Text>
            </Pressable>
          </View>
          {pages.length === 0 ? <Text style={[styles.empty, { color: theme.muted }]}>本话页图尚未加载。</Text> : (
            <ScrollView
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              style={styles.scroll}
              contentContainerStyle={styles.content}
            >
              <View style={styles.jumpRow}>
                <TextInput
                  value={pageInput}
                  onChangeText={(value) => {
                    setPageInput(value);
                    setInvalidPage(false);
                  }}
                  accessibilityLabel="输入要跳转的页码"
                  placeholder="输入页码"
                  placeholderTextColor={theme.muted}
                  keyboardType="number-pad"
                  inputMode="numeric"
                  returnKeyType="go"
                  selectTextOnFocus
                  onSubmitEditing={submitPage}
                  maxLength={String(pages.length).length + 3}
                  style={[styles.pageInput, {
                    color: theme.ink,
                    borderColor: invalidPage ? glass.amber : glass.border,
                    backgroundColor: glass.recessedBg,
                  }]}
                />
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="跳转到输入的页码"
                  onPress={submitPage}
                  style={({ pressed }) => [
                    styles.jumpButton,
                    { borderColor: glass.accentBorder, backgroundColor: glass.accentSoft },
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={[styles.jumpButtonText, { color: glass.accentBright }]}>跳转</Text>
                </Pressable>
              </View>
              {invalidPage ? (
                <Text accessibilityRole="alert" style={[styles.validation, { color: glass.amber }]}>
                  请输入 1 至 {pages.length} 之间的页码。
                </Text>
              ) : null}
              <View style={styles.groupBar}>
                <Text style={[styles.groupRange, { color: theme.ink }]}>
                  {visiblePages.length > 1 ? `第 ${groupStart + 1}–${groupStart + visiblePages.length} 页` : `第 ${groupStart + 1} 页`}
                </Text>
                {lastGroup > 0 ? (
                  <View style={styles.groupButtons}>
                    <Pressable
                      onPress={() => setGroupIndex(visibleGroup - 1)}
                      disabled={visibleGroup === 0}
                      accessibilityRole="button"
                      accessibilityLabel="上一组页图"
                      accessibilityState={{ disabled: visibleGroup === 0 }}
                      style={({ pressed }) => [
                        styles.iconButton,
                        { borderColor: glass.border, backgroundColor: glass.cardBg },
                        visibleGroup === 0 && styles.disabled,
                        pressed && styles.pressed,
                      ]}
                    >
                      <BackIcon size={14} color={theme.ink} strokeWidth={2} />
                    </Pressable>
                    <Pressable
                      onPress={() => setGroupIndex(visibleGroup + 1)}
                      disabled={visibleGroup === lastGroup}
                      accessibilityRole="button"
                      accessibilityLabel="下一组页图"
                      accessibilityState={{ disabled: visibleGroup === lastGroup }}
                      style={({ pressed }) => [
                        styles.iconButton,
                        { borderColor: glass.border, backgroundColor: glass.cardBg },
                        visibleGroup === lastGroup && styles.disabled,
                        pressed && styles.pressed,
                      ]}
                    >
                      <ChevronIcon size={14} color={theme.ink} strokeWidth={2} />
                    </Pressable>
                  </View>
                ) : null}
              </View>
              <View style={styles.grid}>
                {visiblePages.map((page, offset) => {
                  const index = groupStart + offset;
                  const isCurrent = index === activePage;
                  return (
                    <Pressable
                      key={`${index}:${page.src ?? ''}:${page.fallbackSrc ?? ''}`}
                      accessibilityRole="button"
                      accessibilityLabel={`跳到第 ${index + 1} 页`}
                      accessibilityState={{ selected: isCurrent }}
                      onPress={() => onSelectPage(index)}
                      style={({ pressed }) => [
                        styles.tile,
                        {
                          borderColor: isCurrent ? glass.accentBorder : glass.border,
                          backgroundColor: isCurrent ? glass.accentSoft : glass.cardBg,
                        },
                        pressed && styles.pressed,
                      ]}
                    >
                      <PageThumbnail page={page} theme={theme} />
                      <Text style={[styles.pageNumber, { color: isCurrent ? glass.accentBright : theme.muted }]}>{index + 1}</Text>
                    </Pressable>
                  );
                })}
              </View>
            </ScrollView>
          )}
        </View>
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: { ...StyleSheet.absoluteFill, zIndex: 48 },
  backdrop: { ...StyleSheet.absoluteFill },
  placement: { ...StyleSheet.absoluteFill, justifyContent: 'flex-end' },
  placementSide: { alignItems: 'flex-end' },
  placementBottom: { alignItems: 'stretch' },
  panel: { position: 'relative', paddingHorizontal: 16, gap: 10, overflow: 'hidden', borderWidth: 1 },
  zAbove: { zIndex: 1 },
  panelSide: { width: 390, maxWidth: '100%', height: '100%', borderTopLeftRadius: 24, borderBottomLeftRadius: 24 },
  panelBottom: { width: '100%', maxHeight: '84%', borderTopLeftRadius: 28, borderTopRightRadius: 28 },
  dragHandle: { width: 36, height: 4, borderRadius: 999, alignSelf: 'center', opacity: 0.22, marginBottom: 2 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  headingText: { flex: 1, minWidth: 0, gap: 2 },
  title: { fontSize: 16, fontWeight: '700' },
  subtitle: { fontSize: 12, fontVariant: ['tabular-nums'] },
  scroll: { flexGrow: 0, flexShrink: 1, zIndex: 1 },
  content: { paddingBottom: 4 },
  jumpRow: { flexDirection: 'row', gap: 8 },
  pageInput: {
    flex: 1,
    minWidth: 0,
    minHeight: 40,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 14,
    fontVariant: ['tabular-nums'],
  },
  jumpButton: {
    minHeight: 40,
    minWidth: 72,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  jumpButtonText: { fontSize: 13, fontWeight: '700' },
  groupBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 42, marginTop: 6, marginBottom: 4 },
  groupRange: { fontSize: 13, fontWeight: '600', fontVariant: ['tabular-nums'] },
  groupButtons: { flexDirection: 'row', gap: 6 },
  iconButton: { width: 34, height: 34, alignItems: 'center', justifyContent: 'center', borderRadius: 999, borderWidth: 1 },
  closeGlyph: { fontSize: 20, lineHeight: 22 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  tile: { width: '23.5%', padding: 3, borderWidth: 1, borderRadius: 12, gap: 4 },
  thumbnail: { width: '100%', aspectRatio: 0.72, alignItems: 'center', justifyContent: 'center', borderRadius: 8, overflow: 'hidden' },
  placeholder: { fontSize: 10 },
  pageNumber: { fontSize: 11, fontWeight: '700', fontVariant: ['tabular-nums'], textAlign: 'center', paddingBottom: 1 },
  validation: { marginTop: 6, fontSize: 12, fontWeight: '600' },
  empty: { paddingVertical: 16, fontSize: 13 },
  disabled: { opacity: 0.38 },
  pressed: { opacity: 0.74 },
});
