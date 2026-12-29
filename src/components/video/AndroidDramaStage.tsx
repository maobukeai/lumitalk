import {
  createContext, memo, useContext, useLayoutEffect, useMemo, useRef, useState,
  type Dispatch, type ReactNode, type Ref, type SetStateAction,
} from 'react';
import { StyleSheet, View } from 'react-native';
import { VideoView, type VideoPlayer, type VideoViewProps } from 'expo-video';
import { dramaSourceBinding, nativeDramaQueue, useDramaPreviews } from './dramaOpening';

type ActiveView = VideoViewProps & {
  owner: object;
  frameReady: boolean;
  onBindingError: () => void;
  player: VideoPlayer;
  viewRef: Ref<VideoView>;
  backdrop: ReactNode;
};
const StageContext = createContext<Dispatch<SetStateAction<ActiveView | null>> | null>(null);
const keys = new WeakMap<VideoPlayer, number>();
let nextKey = 0;
function playerKey(player: VideoPlayer) {
  if (!keys.has(player)) keys.set(player, ++nextKey);
  return keys.get(player)!;
}

/**
 * 每集的进度、重试和手势仍独立挂载。视频视图跟随播放器，候播升到前台时
 * 复用同一个 TextureView，避免重新分配显示表面导致黑帧。
 */
export function AndroidDramaStage({ children }: { children: ReactNode }) {
  const [active, setActive] = useState<ActiveView | null>(null);
  const previews = useDramaPreviews(active?.owner ?? null);
  // 保持各纹理的原生挂载顺序。在安卓上，改变 zIndex 可能会重新连接几块解码表面。
  const layers = active ? [active.player, ...previews]
    .map((player) => ({ player, key: playerKey(player) }))
    .sort((a, b) => a.key - b.key) : [];
  return (
    <StageContext.Provider value={setActive}>
      <View style={styles.stage}>
        <View style={StyleSheet.absoluteFill} pointerEvents="none">
          {active && layers.map(({ key, player }) => (
            <Layer key={key} player={player} active={player === active.player ? active : undefined} />
          ))}
        </View>
        {children}
      </View>
    </StageContext.Provider>
  );
}

// 同一播放器只由持有实际 VideoView 的一层负责启动本地解码。
function useSurfaceBinding(player: VideoPlayer | undefined, onError: () => void) {
  const report = useRef(onError);
  report.current = onError;
  const binding = useMemo(() => player && dramaSourceBinding(player, () => report.current()), [player]);
  useLayoutEffect(() => {
    binding?.mount();
    return binding?.dispose;
  }, [binding]);
  return binding;
}

const Layer = memo(function Layer({ player, active }: { player: VideoPlayer; active?: ActiveView }) {
  const [bindingFailed, setBindingFailed] = useState(false);
  const binding = useSurfaceBinding(player, () => setBindingFailed(true));
  useLayoutEffect(() => {
    // 候播失败只在这集真正被选中后反馈，避免打断当前集。
    if (bindingFailed) active?.onBindingError();
  }, [active, bindingFailed]);
  const rendered = useRef(false);
  const presented = useRef(false);
  const onFrame = () => {
    if (nativeDramaQueue.isRetiring(player)) return;
    rendered.current = true;
    // 旧媒体的回调可能排在 JS 队列里。新集可播放后才能交接画面。
    if (!active?.frameReady) return;
    presented.current = true;
    active.onFirstFrameRender?.();
  };
  useLayoutEffect(() => {
    // 暂停的候播画面可能已经绘制完毕，切到前台不会再收到原生首帧事件。
    if (!active) {
      // 当前集卸任后同一播放器可能继续准备新集，不可沿用上一集的首帧标志。
      rendered.current = false;
      presented.current = false;
    } else if (active.frameReady && rendered.current && !presented.current) {
      presented.current = true;
      active.onFirstFrameRender?.();
    }
  }, [active]);

  const { owner: _owner, frameReady: _frameReady, viewRef, backdrop, onBindingError: _onBindingError, ...props } = active ?? {};
  return (
    <View
      collapsable={false}
      style={[StyleSheet.absoluteFill, active ? styles.front : styles.preview]}
      importantForAccessibility={active ? 'auto' : 'no-hide-descendants'}
    >
      {backdrop}
      <VideoView
        ref={viewRef}
        player={player}
        nativeControls={false}
        surfaceType="textureView"
        contentFit="cover"
        style={styles.video}
        {...props}
        onLayout={binding?.onLayout ?? active?.onLayout}
        onFirstFrameRender={onFrame}
      />
    </View>
  );
});

export function PlaybackSurface(view: ActiveView) {
  const setActive = useContext(StageContext);
  const binding = useSurfaceBinding(setActive ? undefined : view.player, view.onBindingError);
  const owner = view.owner;
  useLayoutEffect(() => { setActive?.(view); }, [setActive, view]);
  useLayoutEffect(() => () => {
    setActive?.((previous) => previous?.owner === owner ? null : previous);
  }, [setActive, owner]);
  if (setActive) return null;
  const { owner: _owner, frameReady: _frameReady, viewRef, backdrop, onBindingError: _onBindingError, ...props } = view;
  return <>{backdrop}<VideoView ref={viewRef} {...props} onLayout={binding?.onLayout ?? props.onLayout} /></>;
}

const styles = StyleSheet.create({
  stage: { width: '100%', height: '100%', overflow: 'hidden', backgroundColor: '#0B0D10' },
  front: { backgroundColor: '#0B0D10' },
  // 保持纹理可绘制，透明度小于一个 8 位色阶。
  preview: { opacity: 0.001 },
  video: { width: '100%', height: '100%' },
});
