import { useSyncExternalStore } from 'react';
import { mediaDownloads } from '../../infrastructure/offline/queue';
import type { WorkIdentity } from '../../infrastructure/offline/model';
import { Pressable, Text, View } from 'react-native';
import { useRouter, type Href } from 'expo-router';
import { DownloadIcon } from '../Icons';
import { useAppTheme } from '../useAppTheme';
import { useDownloadCount } from './useDownloads';

export function OfflineWorkShortcut({ work, title, onOpen }: {
  work: WorkIdentity; title: string; onOpen: (work: WorkIdentity) => void;
}) {
  const { palette: p } = useAppTheme();
  const available = () => Boolean(mediaDownloads.savedWork(work)?.length);
  const saved = useSyncExternalStore(mediaDownloads.subscribe, available, available);
  if (!saved) return null;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={'离线打开《' + title + '》'}
      testID="shelf-open-offline" hitSlop={{ top: 7, bottom: 7, left: 2, right: 2 }} onPress={() => onOpen(work)}
      style={({ pressed }) => [{ borderRadius: 14, backgroundColor: p.pineSoftTint,
        minWidth: 40, paddingHorizontal: 6, minHeight: 28, justifyContent: 'center', alignItems: 'center',
        opacity: pressed ? 0.55 : 1 }]}>
      <Text style={{ color: p.pine, fontSize: 11.5, fontWeight: '700' }}>离线</Text>
    </Pressable>
  );
}

export function DownloadShortcut({ compact, toolbarWidth }: { compact?: boolean; toolbarWidth?: number }) {
  const router = useRouter();
  const { palette: p } = useAppTheme();
  const count = useDownloadCount();
  return (
    <Pressable testID="open-downloads" accessibilityRole="button"
      accessibilityLabel={count ? '离线下载，' + count + ' 项进行中' : '离线下载'}
      onPress={() => router.push('/downloads' as Href)}
      hitSlop={{ top: 5, bottom: 5, left: 2, right: 2 }}
      style={({ pressed }) => [{
        alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 5,
        height: 36, borderRadius: 18, backgroundColor: toolbarWidth ? 'transparent' : p.pineSoftTint,
        opacity: pressed ? 0.62 : 1,
      }, toolbarWidth ? { width: toolbarWidth } : compact ? { width: 36 } : { paddingHorizontal: 11 }]}>
      <DownloadIcon size={toolbarWidth ? 16 : 17} color={toolbarWidth ? p.ink : p.pine} />
      {!compact && !toolbarWidth && <Text style={{ fontWeight: '600', fontSize: 13, color: p.pine }}>离线下载</Text>}
      {count > 0 && (
        <View style={{
          position: 'absolute', right: 2, top: 2, height: 8, width: 8,
          borderRadius: 4, borderColor: p.surface, borderWidth: 1, backgroundColor: p.warm,
        }} />
      )}
    </Pressable>
  );
}
