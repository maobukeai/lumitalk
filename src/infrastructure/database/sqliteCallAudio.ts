import type { VoiceSession } from '../../domain/types';
import type { SqlDriver } from './sqliteRepository';

type ClipKey = { seq: number; clip_id: number };
type Clip = ClipKey & { uri: string };
type CurrentAudio = { id: string; clips: Map<number, Clip> };

/**
 * The transcript stays small. An immutable row holds one replay source. Only the
 * current call can keep references to its audio strings between transactions.
 * Check database row IDs before reuse, including after restore or a second writer.
 */
export class SqliteCallAudio {
  private current: CurrentAudio | null = null;
  constructor(private readonly driver: SqlDriver) {}

  clear() {
    this.current = null;
  }

  private async unchanged(id: string): Promise<CurrentAudio | null> {
    const cached = this.current;
    if (!cached || cached.id !== id) return null;
    const keys = await this.driver.all<ClipKey>(
      'SELECT seq, clip_id FROM voice_clips WHERE session_id = ?;', [id]
    );
    if (keys.length !== cached.clips.size ||
        keys.some(({seq, clip_id}) => cached.clips.get(seq)?.clip_id !== clip_id)) return null;
    return cached;
  }

  async hydrate(call: VoiceSession): Promise<VoiceSession> {
    const cached = await this.unchanged(call.id);
    const clips = cached?.clips ?? new Map((await this.driver.all<Clip>(
      'SELECT seq, clip_id, uri FROM voice_clips WHERE session_id = ?;', [call.id]
    )).map(clip => [clip.seq, clip]));
    // Version 6 and older stored URI fields inline. Keep them intact until
    // the session is next saved, without an expensive startup rewrite.
    for (const { seq, uri } of clips.values()) {
      const entry = call.transcript[seq];
      if (!entry) throw new Error('这条通话录音缺少对应的文字记录。');
      entry.audioUri = uri;
    }
    if (call.status === 'active') this.current = { id: call.id, clips };
    return call;
  }

  /** Must be executed in the same transaction as the parent session upsert. */
  async sync(call: VoiceSession) {
    const cached = await this.unchanged(call.id);
    const clips = new Map<number, Clip>();
    if (!cached) {
      await this.driver.run('DELETE FROM voice_clips WHERE session_id = ?;', [call.id]);
    } else {
      for (const [seq, clip] of cached.clips) {
        if (call.transcript[seq]?.audioUri === clip.uri) clips.set(seq, clip);
        else await this.driver.run('DELETE FROM voice_clips WHERE clip_id = ?;', [clip.clip_id]);
      }
    }
    let cacheable = true;
    for (let seq = 0; seq < call.transcript.length; seq++) {
      const uri = call.transcript[seq]?.audioUri;
      if (!uri || clips.has(seq)) continue;
      const result = await this.driver.run(
        'INSERT INTO voice_clips (session_id, seq, uri) VALUES (?, ?, ?);', [call.id, seq, uri]
      );
      const clip_id = Number(result.lastInsertRowid);
      if (!Number.isSafeInteger(clip_id) || clip_id < 1) cacheable = false;
      clips.set(seq, { seq, clip_id, uri });
    }
    if (call.status === 'active' && cacheable) this.current = { id: call.id, clips };
    else if (call.id === this.current?.id) this.clear();
  }
}
