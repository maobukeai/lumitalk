import { Redirect, useLocalSearchParams, type Href } from 'expo-router';

export default function VideoScreen() {
  const params = useLocalSearchParams<{
    sourceId?: string | string[];
    preview?: string | string[];
  }>();
  const sourceId = Array.isArray(params.sourceId) ? params.sourceId[0] : params.sourceId;
  const preview = Array.isArray(params.preview) ? params.preview[0] : params.preview;
  return (
    <Redirect
      href={{
        pathname: '/(tabs)/store',
        params: {
          channel: 'video',
          ...(sourceId ? { sourceId } : {}),
          ...(preview ? { preview } : {}),
        },
      } as Href}
    />
  );
}
