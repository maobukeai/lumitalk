import { describe, expect, it } from 'vitest';
import { blendPose, normalizeOrbLevel, orbPose } from '../../src/components/voiceOrb/motion';

describe('voice orb input and transitions', () => {
  it('keeps silence distinct from an absent meter and caps invalid audio samples', () => {
    expect(normalizeOrbLevel(undefined)).toBeUndefined();
    expect(normalizeOrbLevel(0)).toBe(0);
    expect(normalizeOrbLevel(0.73)).toBe(0.73);
    expect(normalizeOrbLevel(1.4)).toBe(1);
    for (const sample of [-1, NaN, Infinity]) expect(normalizeOrbLevel(sample)).toBe(0);
  });

  it('uses the displayed pose when the speaker changes mid-transition', () => {
    const listening = orbPose('listening');
    const thinking = orbPose('thinking');
    const speaking = orbPose('speaking');
    const partial = blendPose(listening, thinking, 0.225);
    expect(partial).toEqual({ listen: 0.5, think: 0.5, speak: 0 });
    expect(blendPose(partial, speaking, 0)).toEqual(partial);
    expect(blendPose(partial, speaking, 0.225)).toEqual({ listen: 0.25, think: 0.25, speak: 0.5 });
    expect(blendPose(partial, speaking, 0.45)).toEqual(speaking);
    expect(blendPose(partial, speaking, 3)).toEqual(speaking);
  });

  it('keeps waiting and inactive states independent of the audio level', () => {
    expect(orbPose('connecting')).toEqual(orbPose('thinking'));
    for (const mode of ['idle', 'paused', 'reviewed', 'muted'] as const) {
      expect(orbPose(mode)).toEqual({ listen: 0, think: 0, speak: 0 });
    }
  });
});
