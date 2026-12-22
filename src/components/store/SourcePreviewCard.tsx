import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { resolveComicImageUrlForWeb, type ComicPageRef } from '../reader/comicManifest';

export type SourcePreviewContent =
  | { kind: 'text'; text: string; chapterTitle?: string; fromPublisherSample: boolean }
  | { kind: 'images'; pages: readonly ComicPageRef[]; totalPages: number; chapterTitle?: string };

interface SourcePreviewCardProps {
  comic: boolean;
  previewHint?: string;
  load: (signal: AbortSignal, onProgress: (ratio: number | null) => void, forceRefresh: boolean) => Promise<SourcePreviewContent>;
}

type PreviewState =
  | { status: 'idle' }
  | { status: 'loading'; progress: number | null }
  | { status: 'ready'; content: SourcePreviewContent }
  | { status: 'error'; message: string };

function PreviewButton({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={styles.button}>
      <Text style={styles.buttonText}>{label}</Text>
    </Pressable>
  );
}

function PreviewImage({ page, onRetry }: { page: ComicPageRef; onRetry: () => void }) {
  const [usingFallback, setUsingFallback] = useState(false);
  const [forceProxy, setForceProxy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const source = usingFallback ? page.fallbackSrc : page.src ?? page.fallbackSrc;
  const uri =
    source && Platform.OS === 'web'
      ? resolveComicImageUrlForWeb(source, { forceProxy })
      : source;
  const fallback = !usingFallback && page.fallbackSrc !== source ? page.fallbackSrc : undefined;
  const handleImageFailure = useCallback(() => {
    if (Platform.OS === 'web' && !forceProxy && source) {
      const proxied = resolveComicImageUrlForWeb(source, { forceProxy: true });
      if (proxied && proxied !== uri) {
        setForceProxy(true);
        return;
      }
    }
    if (fallback) {
      setUsingFallback(true);
      setForceProxy(false);
    } else {
      setFailed(true);
    }
  }, [fallback, forceProxy, source, uri]);
  useEffect(() => {
    if (!uri || failed || loaded) return;
    const timer = setTimeout(handleImageFailure, fallback ? 12000 : 15000);
    return () => clearTimeout(timer);
  }, [uri, failed, loaded, fallback, handleImageFailure]);
  if (!uri || failed) {
    return (
      <View style={styles.statusRow} accessibilityRole="alert">
        <Text style={styles.muted}>这张页图加载失败。</Text>
        <PreviewButton label="重试预览" onPress={onRetry} />
      </View>
    );
  }
  return (
    <View style={styles.imageFrame}>
      {!loaded ? <ActivityIndicator style={styles.imageLoading} color="#195E47" /> : null}
      <Image
        key={uri}
        accessibilityLabel={`漫画第 ${page.index + 1} 页预览`}
        source={{ uri }}
        resizeMode="contain"
        onLoad={() => setLoaded(true)}
        onError={handleImageFailure}
        style={styles.image}
      />
    </View>
  );
}

export function SourcePreviewCard({ comic, previewHint, load }: SourcePreviewCardProps) {
  const [state, setState] = useState<PreviewState>({ status: 'idle' });
  const [imageIndex, setImageIndex] = useState(0);
  const request = useRef<AbortController | null>(null);
  const attempted = useRef(false);
  useEffect(() => () => request.current?.abort(), []);

  const cancelPreview = () => {
    request.current?.abort();
    request.current = null;
    setState({ status: 'idle' });
  };

  const startPreview = async () => {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    const forceRefresh = attempted.current;
    attempted.current = true;
    setImageIndex(0);
    setState({ status: 'loading', progress: null });
    try {
      const content = await load(controller.signal, (ratio) => {
        if (request.current === controller && !controller.signal.aborted) setState({ status: 'loading', progress: ratio });
      }, forceRefresh);
      if (controller.signal.aborted) return;
      if (content.kind === 'images' && !content.pages.length) throw new Error('没有可预览的漫画页图。');
      if (content.kind === 'text' && !content.text.trim()) throw new Error('没有可试读的正文。');
      setState({ status: 'ready', content });
    } catch (err: unknown) {
      if (!controller.signal.aborted) {
        setState({
          status: 'error',
          message: err instanceof Error && err.message.trim() ? err.message : '暂时无法加载预览，请重试。',
        });
      }
    } finally {
      if (request.current === controller) request.current = null;
    }
  };

  const content = state.status === 'ready' ? state.content : null;
  const image = content?.kind === 'images' ? content.pages[imageIndex] : undefined;
  const retry = () => void startPreview();

  return (
    <View style={styles.card} testID={comic ? 'comic-source-preview' : 'book-source-preview'}>
      <View style={styles.statusRow}>
        <Text style={styles.title}>{comic ? '页图预览' : '正文试读'}</Text>
        {state.status === 'idle' ? <PreviewButton label={comic ? '预览页图' : '试读正文'} onPress={retry} /> : null}
        {state.status === 'loading' ? <PreviewButton label="取消" onPress={cancelPreview} /> : null}
      </View>
      {previewHint ? <Text style={styles.muted}>{previewHint}</Text> : null}
      {state.status === 'loading' ? (
        <View style={styles.loading} accessibilityLiveRegion="polite">
          <ActivityIndicator color="#195E47" size="small" />
          <Text style={styles.muted}>
            {state.progress === null ? '正在加载预览…' : state.progress >= 1 ? '正在解析预览…' : `正在下载 ${Math.floor(state.progress * 100)}%`}
          </Text>
        </View>
      ) : null}
      {state.status === 'error' ? (
        <View style={styles.statusRow} accessibilityRole="alert">
          <Text style={styles.muted}>{state.message}</Text>
          <PreviewButton label="重试预览" onPress={retry} />
        </View>
      ) : null}
      {content?.chapterTitle ? <Text style={styles.chapterTitle}>{content.chapterTitle}</Text> : null}
      {content?.kind === 'text' ? (
        <>
          <Text style={styles.muted}>{content.fromPublisherSample ? '来源提供的试读' : '正文节选'}</Text>
          <Text selectable style={styles.excerpt}>{content.text}</Text>
        </>
      ) : null}
      {content?.kind === 'images' && image ? (
        <>
          <PreviewImage key={`${image.index}-${image.src ?? image.fallbackSrc}`} page={image} onRetry={retry} />
          <View style={styles.statusRow}>
            <Text style={styles.muted} accessibilityLiveRegion="polite">
              {`第 ${image.index + 1} 页${content.totalPages > 0 ? ` / 共 ${content.totalPages} 页` : ''}`}
            </Text>
            <View style={styles.pageControls}>
              {imageIndex > 0 ? <PreviewButton label="上一预览页" onPress={() => setImageIndex(imageIndex - 1)} /> : null}
              {imageIndex + 1 < content.pages.length ? <PreviewButton label="下一预览页" onPress={() => setImageIndex(imageIndex + 1)} /> : null}
            </View>
          </View>
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { padding: 13, gap: 10, borderRadius: 14, borderWidth: 1, borderColor: '#E2E5DF', backgroundColor: '#FAF8F4' },
  statusRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 },
  title: { fontSize: 14, fontWeight: '700', color: '#1B211E' },
  chapterTitle: { fontSize: 14, fontWeight: '600', color: '#1B211E' },
  button: { paddingHorizontal: 10, paddingVertical: 8, borderRadius: 9, backgroundColor: '#E8F4EF' },
  buttonText: { fontSize: 12, color: '#195E47', fontWeight: '700' },
  muted: { flexShrink: 1, fontSize: 12, lineHeight: 18, color: '#5C6661' },
  loading: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  excerpt: { fontSize: 15, lineHeight: 25, color: '#1B211E' },
  imageFrame: { minHeight: 240, height: 330, borderRadius: 10, backgroundColor: '#EFEDE8', overflow: 'hidden' },
  imageLoading: StyleSheet.absoluteFill,
  image: { width: '100%', height: '100%' },
  pageControls: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});
