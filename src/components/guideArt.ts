import type { ImageSourcePropType } from 'react-native';
import { jackets, type GuideJacket } from './guideJackets';

export function guideJacket(title: string): GuideJacket | undefined {
  const key = title.trim().replace(/,/g, '，');
  return Object.prototype.hasOwnProperty.call(jackets, key) ? jackets[key] : undefined;
}

export function guideArt(title: string): ImageSourcePropType | undefined {
  return guideJacket(title)?.image;
}
