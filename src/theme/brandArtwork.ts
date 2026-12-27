import type { UiPreset } from '../domain/types';

// 静态资源可由打包器注册为数字编号，也可直接提供图片地址。
type StaticImage = number | { uri: string };

interface BrandArtwork {
  mark: StaticImage;
  tile: StaticImage;
  eyeY: number;
}

// 使用静态 require，保证 Expo 原生离线包中六套小尺寸图都可用。
export const brandArtwork: Record<UiPreset, BrandArtwork> = {
  iris: {
    mark: require('../../assets/brand/signature.png'),
    tile: require('../../public/apple-touch-icon.png'),
    eyeY: 100,
  },
  classic: {
    mark: require('../../assets/brand/presets/classic/signature.png'),
    tile: require('../../public/styles/classic.png'),
    eyeY: 101,
  },
  mint: {
    mark: require('../../assets/brand/presets/mint/signature.png'),
    tile: require('../../public/styles/mint.png'),
    eyeY: 98,
  },
  sky: {
    mark: require('../../assets/brand/presets/sky/signature.png'),
    tile: require('../../public/styles/sky.png'),
    eyeY: 100,
  },
  coral: {
    mark: require('../../assets/brand/presets/coral/signature.png'),
    tile: require('../../public/styles/coral.png'),
    eyeY: 107,
  },
  twilight: {
    mark: require('../../assets/brand/presets/twilight/signature.png'),
    tile: require('../../public/styles/twilight.png'),
    eyeY: 107,
  },
};
