import type { VoiceOrbStyle } from '../../domain/types';
import type { VoiceOrbVisualMode } from '../VoiceOrb';

export interface OrbArtworkProps {
  orbStyle: VoiceOrbStyle;
  mode: VoiceOrbVisualMode;
  diameter: number;
  /** Undefined means a preview or a voice transport without a level meter. */
  audioLevel?: number;
  animated: boolean;
  hideGlyph: boolean;
}
