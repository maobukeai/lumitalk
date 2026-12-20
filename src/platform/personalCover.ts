import { Platform } from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { jacketFrames } from '../content/jacketLayout';
import { isPersonalCoverUri } from '../domain/schemas';

const maxFile = 15 * 1024 * 1024;
const mime = ['image/jpeg', 'image/png', 'image/webp'];
export class CoverPickError extends Error {}

/** Only picker-created copies and encoder output reach this function. */
function discardCopy(uri: string) {
  if (Platform.OS === 'web') {
    if (uri.startsWith('blob:')) URL.revokeObjectURL(uri);
    return;
  }
  try {
    const { File, Paths } = require('expo-file-system') as typeof import('expo-file-system');
    const file = new File(uri);
    if (file.uri.startsWith(Paths.cache.uri.replace(/\/+$/, '') + '/') && file.exists) file.delete();
  } catch { /* The OS can evict a transient cache file first. */ }
}

/** Always re-encode locally. Never store the source path or the original image's metadata. */
export type CoverFrame = { label: string; uri: string };
export async function pickPersonalCover(): Promise<CoverFrame[] | null> {
  const choice = await DocumentPicker.getDocumentAsync({
    type: mime, copyToCacheDirectory: true, multiple: false, base64: false,
  });
  const asset = choice.assets?.[0];
  if (choice.canceled || !asset) return null;
  const uri = asset.uri;
  try {
    if (!/^(?:blob:|file:\/\/)/i.test(uri) ||
        !/\.(?:jpe?g|png|webp)$/i.test(asset.name) ||
        (asset.mimeType && asset.mimeType !== 'application/octet-stream' && !mime.includes(asset.mimeType.toLowerCase()))) {
      throw new CoverPickError('请选择 JPG、PNG 或 WebP 图片。');
    }
    if ((asset.size ?? 0) > maxFile) throw new CoverPickError('图片超过 15 MB，请选择较小的图片。');
    const context = ImageManipulator.manipulate(uri, { maxWidth: 1440, maxHeight: 1920 });
    try {
      const original = await context.renderAsync();
      try {
        const { width, height } = original;
        if (Math.min(width, height) < 32) throw new CoverPickError('图片尺寸过小，请换一张更清晰的图片。');
        const frames: CoverFrame[] = [];
        for (const { label, crop } of jacketFrames(width, height)) {
          const frame = ImageManipulator.manipulate(original);
          try {
            frame.crop(crop);
            if (crop.width > 360) frame.resize({ width: 360, height: 500 });
            const image = await frame.renderAsync();
            try {
              const result = await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.83, base64: true });
              try {
                const data = 'data:image/jpeg;base64,' + (result.base64 ?? '').replace(/\s/g, '');
                if (!isPersonalCoverUri(data)) throw new CoverPickError('无法生成封面，请换一张图片重试。');
                frames.push({ label, uri: data });
              } finally { discardCopy(result.uri); }
            } finally { image.release(); }
          } finally { frame.release(); }
        }
        return frames;
      } finally { original.release(); }
    } finally { context.release(); }
  } finally { discardCopy(uri); }
}
