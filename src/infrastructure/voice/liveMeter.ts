import { base64ToBytes, MAX_PCM_CONCAT_BYTES } from './webAudioBridge';

interface Envelope {
  start: number;
  end: number;
  level: number;
}

/** Only timestamps and normalized RMS levels are retained here, never recordings. */
export class LiveMeter {
  private input: Envelope | null = null;
  private playback: Envelope[] = [];

  feed(source: 'mic' | 'speaker', encoded: string, now = Date.now()): void {
    if (!encoded || encoded.length > MAX_PCM_CONCAT_BYTES * 2) return;
    let bytes: Uint8Array;
    try { bytes = base64ToBytes(encoded); } catch { return; }
    if (bytes.length < 2 || bytes.length % 2 !== 0) return;
    const samples = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const hz = source === 'mic' ? 16_000 : 24_000;
    const stride = hz / 20 * 2; // 50 ms level samples, aligned to scheduled playback.
    this.prune(now);
    let start = source === 'mic' ? now : Math.max(now, this.playback.at(-1)?.end ?? 0);
    for (let offset = 0; offset < bytes.length; offset += stride) {
      const limit = Math.min(bytes.length, offset + stride);
      let energy = 0;
      for (let i = offset; i < limit; i += 2) {
        const v = samples.getInt16(i, true) / 32768;
        energy += v * v;
      }
      const rms = Math.sqrt(energy / ((limit - offset) / 2));
      const level = Math.max(0, Math.min(1, (20 * Math.log10(rms + 1e-6) + 52) / 46));
      const end = start + ((limit - offset) * 500) / hz;
      if (source === 'mic') {
        this.input = { level, start: now, end: now + 220 };
      } else if (start - now < 30_000 && this.playback.length < 1500) {
        this.playback.push({ level, start, end });
      }
      start = end;
    }
  }

  private prune(now: number): void {
    while (this.playback.length && this.playback[0]!.end <= now) this.playback.shift();
    if (this.input && this.input.end <= now) this.input = null;
  }

  read(now = Date.now()): { mic: number; speaker: number; playing: boolean } {
    this.prune(now);
    return {
      mic: this.input?.level ?? 0,
      speaker: this.playback[0]?.level ?? 0,
      playing: this.playback.length > 0,
    };
  }

  interrupt(): void { this.playback.length = 0; }
  reset(): void { this.input = null; this.interrupt(); }
}

export const liveMeter = new LiveMeter();

/** Bound replay memory, including extended silence. Streaming to the service is unaffected. */
export function rememberPcm(chunks: string[], encoded: string): void {
  const maxChars = Math.ceil(MAX_PCM_CONCAT_BYTES / 3) * 4;
  if (!encoded || encoded.length > maxChars) return;
  chunks.push(encoded);
  let length = 0;
  for (let i = chunks.length - 1; i >= 0; i--) {
    length += chunks[i]!.length;
    if (length > maxChars || chunks.length - i > 1100) {
      chunks.splice(0, i + 1);
      break;
    }
  }
}
