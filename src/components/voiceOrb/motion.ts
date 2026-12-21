import type { VoiceOrbVisualMode } from '../VoiceOrb';

export interface OrbPose {
  listen: number;
  think: number;
  speak: number;
}

export function orbPose(mode: VoiceOrbVisualMode): OrbPose {
  return {
    listen: Number(mode === 'listening'),
    think: Number(mode === 'thinking' || mode === 'connecting'),
    speak: Number(mode === 'speaking'),
  };
}

// An interrupted transition starts at the actual pose, even for rapid turn changes.
export function blendPose(from: OrbPose, to: OrbPose, elapsed: number): OrbPose {
  const t = Math.min(1, Math.max(0, elapsed / 0.45));
  const mix = t * t * (3 - 2 * t);
  return {
    listen: from.listen + (to.listen - from.listen) * mix,
    think: from.think + (to.think - from.think) * mix,
    speak: from.speak + (to.speak - from.speak) * mix,
  };
}

export function normalizeOrbLevel(level: number | undefined): number | undefined {
  if (level === undefined) return undefined;
  return Number.isFinite(level) ? Math.min(1, Math.max(0, level)) : 0;
}
