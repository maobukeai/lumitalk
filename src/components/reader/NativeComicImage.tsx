import { useRef, useState, type ComponentRef } from 'react';
import { Image, PixelRatio, Platform, View, type ImageProps } from 'react-native';
import { useNativeDetail } from '../../platform/nativeDetail';
import { nativeComicDecodeScale } from './comicClarity';

interface Props extends Pick<ImageProps, 'onError' | 'onProgress' | 'onLoad'> {
  source: { uri: string; headers?: Record<string, string> };
  width: number;
  height: number;
  current: boolean;
  clarity: boolean;
}

/** 加载前后沿用同一 Image。提升为当前页时不切换 URI、不重新请求。 */
export function NativeComicImage({ source, width, height, current, clarity, onLoad, ...events }: Props) {
  const image = useRef<ComponentRef<typeof Image>>(null);
  const [loaded, setLoaded] = useState<string>();
  const density = PixelRatio.get();
  const scale = clarity ? nativeComicDecodeScale(width, height, density) : 1;
  // 原生滤镜需要一张离屏纹理，超长图维持原生直接绘制。
  const withinBudget = width * height * density * density <= 4_194_304 &&
    Math.max(width, height) * density <= 4096;
  useNativeDetail(image, clarity && current && withinBudget && loaded === source.uri, 'comic', source.uri);
  const props = { ...events, source, fadeDuration: 0, resizeMode: 'contain' as const };
  if (Platform.OS === 'ios') {
    // Fabric 以布局尺寸 × 屏幕密度请求解码。放大解码目标再缩回同一位置，外层阅读高度不变。
    return (
      <View pointerEvents="none" style={{ width: '100%', height, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' }}>
        <Image ref={image} {...props} onLoad={onLoad}
          style={{ width: `${scale * 100}%`, height: height * scale, transform: [{ scale: 1 / scale }] }} />
      </View>
    );
  }
  return (
    <Image ref={image} {...props}
      // Fresco 的 auto 仅对 file/content 做预缩小，远程页保持原有解码和预载路径。
      resizeMethod="auto" resizeMultiplier={/^(file|content):/i.test(source.uri) ? scale : 1}
      style={{ width: '100%', height }}
      onLoad={event => {
        onLoad?.(event);
        setLoaded(source.uri);
      }}
      onError={event => {
        setLoaded(undefined);
        events.onError?.(event);
      }}
    />
  );
}
