import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Animated, Platform, type ImageSourcePropType } from 'react-native';

type Outcome = { value: Animated.Value; status: 'shown' | 'error' };

/** Keep the fallback jacket visible until the decoded cover is fully opaque.
 * Allocate one animation per image, so a late event from an old edition can't
 * hide the new artwork when React reuses a shelf row. */
export function useCoverTransition(source: ImageSourcePropType | string) {
  const imageOpacity = useMemo(() => new Animated.Value(0), [source]);
  const current = useRef<Animated.Value | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  useLayoutEffect(() => {
    current.current = imageOpacity;
    return () => {
      current.current = null;
      imageOpacity.stopAnimation();
    };
  }, [imageOpacity]);

  const onLoad = () => {
    if (current.current !== imageOpacity) return;
    if (Platform.OS === 'web') {
      imageOpacity.setValue(1);
      setOutcome({ value: imageOpacity, status: 'shown' });
      return;
    }
    Animated.timing(imageOpacity, {
      toValue: 1, duration: 165, useNativeDriver: true,
    }).start(({ finished }) => {
      if (finished && current.current === imageOpacity) {
        setOutcome({ value: imageOpacity, status: 'shown' });
      }
    });
  };
  const onError = () => {
    if (current.current !== imageOpacity) return;
    imageOpacity.stopAnimation();
    setOutcome({ value: imageOpacity, status: 'error' });
  };
  const status = outcome?.value === imageOpacity ? outcome.status : 'loading';
  return { imageOpacity, imageLoaded: status === 'shown', imageFailed: status === 'error', onLoad, onError };
}
