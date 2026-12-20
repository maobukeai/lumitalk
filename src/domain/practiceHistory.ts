import type { CoachMessage, CoachSession, KnowledgeItem, RoleplayReview, VoiceSession } from './types';
import { AdvisorResultSchema } from './schemas';

export type ClipCounts = { embeddedAudioCount: number; localOnlyAudioCount: number; encodedBytes?: number };
export type SessionOverview = VoiceSession & { clipCounts: ClipCounts };

export function sessionClips(session: Pick<VoiceSession, 'transcript'> & { clipCounts?: ClipCounts }): ClipCounts {
  if (session.clipCounts) return session.clipCounts;
  const counts = { embeddedAudioCount: 0, localOnlyAudioCount: 0, encodedBytes: 0 };
  for (const entry of session.transcript) {
    const uri = entry.audioUri;
    if (uri && /^data:audio\//i.test(uri)) {
      counts.embeddedAudioCount++;
      counts.encodedBytes += uri.length; // ASCII data URI in the JSON archive.
    } else if (uri && /^(?:idb-clip|file):\/\//i.test(uri)) counts.localOnlyAudioCount++;
  }
  return counts;
}

/** New summaries know the encoded length. Old summaries still contribute to
 * counts, and use a conservative fallback for large collections. */
export function countVoiceSessionAudios(
  sessions: readonly (Pick<VoiceSession, 'transcript'> & { clipCounts?: ClipCounts })[]
) {
  let embeddedAudioCount = 0;
  let localOnlyAudioCount = 0;
  let encodedBytes = 0;
  let unknown = 0;
  for (const session of sessions) {
    const clips = sessionClips(session);
    embeddedAudioCount += clips.embeddedAudioCount;
    localOnlyAudioCount += clips.localOnlyAudioCount;
    if (clips.encodedBytes !== undefined) encodedBytes += clips.encodedBytes;
    else unknown += clips.embeddedAudioCount;
  }
  // The switch remains available for full exports. Avoid constructing the entire
  // archive on the first tap when base64 alone will consume substantial memory.
  const preferLight = encodedBytes >= 32 * 1024 * 1024 || unknown >= 100;
  return { embeddedAudioCount, localOnlyAudioCount, encodedBytes, unknown, preferLight };
}

/** Derived read model. Never use it for playback, updating a call, or backup. */
export function sessionOverview(session: VoiceSession): SessionOverview {
  return {
    ...session,
    clipCounts: sessionClips(session),
    transcript: session.transcript.map(({ audioUri: _removed, ...entry }) => entry),
  };
}

/** A portable record from an overview or a full session, with no local URI or audio payload. */
export function textOnlyCall(session: VoiceSession & { clipCounts?: ClipCounts }): VoiceSession {
  const { clipCounts: _counts, ...rest } = session;
  return {
    ...rest,
    transcript: session.transcript.map(({ audioUri: _uri, audioMimeType: _mime, audioDurationSec: _duration, ...line }) => line),
  };
}

export type HistoryKind = 'text' | 'voice';
export type ConversationRecord = {
  id: string;
  kind: HistoryKind;
  updatedAt: string;
  title: string;
  subtitle: string;
  preview: string;
  searchable: string;
  count: number;
  review: RoleplayReview | null;
  messages: CoachMessage[];
};

export function conversationContent(message: CoachMessage): string {
  if (!message.structured || message.role !== 'assistant') return message.content;
  const parsed = AdvisorResultSchema.safeParse(message.structured);
  if (!parsed.success) return message.content;
  const { replies, nextSignals } = parsed.data;
  return [message.content, '稳妥回复\n' + replies.steady, '轻松回复\n' + replies.playful,
    '表达边界\n' + replies.boundary, '接下来可以留意\n' + nextSignals].join('\n\n');
}

function clock(total: number): string {
  return Math.floor(total / 60) + ':' + String(total % 60).padStart(2, '0');
}

const reviewText = (review: RoleplayReview | null) => review
  ? [...review.highlights, ...review.rewrites.flatMap(r => [r.original, r.improved, r.reason])].join('\n')
  : '';

export function hasCallContent(session: VoiceSession): boolean {
  return session.transcript.some(t => t.role === 'user' || t.role === 'assistant');
}

/** Keep history read-only. Do not retain audio buffers, endpoint details or
 * profile context in the search results. Load audio on opening a voice session. */
export function practiceHistory(voices: readonly VoiceSession[], sessions: readonly CoachSession[],
  messages: readonly CoachMessage[], knowledge: readonly KnowledgeItem[]): ConversationRecord[] {
  const records: ConversationRecord[] = [];
  const books = new Map(knowledge.map(k => [k.id, k]));
  for (const v of voices) {
    const lines = v.transcript.filter(t => t.role === 'user' || t.role === 'assistant');
    if (!lines.length) continue;
    const source = books.get(v.loadedKnowledgeIds[0] ?? v.citedKnowledgeIds[0] ?? '');
    const fallback = v.voiceMode === 'kb_rag' ? '跨书问答' : v.voiceMode === 'doc_quiz' ? '书中对话' : '自由对话';
    const title = source?.bookTitle || source?.title || fallback;
    const subtitle = [v.isDemo ? '旧版演示' : '语音对话', clock(v.durationSec), source?.chapterTitle]
      .filter(Boolean).join(' · ');
    const preview = lines.find(l => l.role === 'user' && l.text.trim())?.text || lines[0]!.text;
    records.push({ kind: 'voice', id: v.id, updatedAt: v.updatedAt, title, subtitle, preview,
      searchable: [title, subtitle, ...lines.map(l => l.text), reviewText(v.review)].join('\n').toLowerCase(),
      count: lines.length, review: v.review, messages: [] });
  }
  const groups = new Map<string, CoachMessage[]>();
  for (const msg of messages) {
    if (msg.role !== 'assistant' && msg.role !== 'user') continue;
    const group = groups.get(msg.sessionId) ?? [];
    group.push(msg);
    groups.set(msg.sessionId, group);
  }
  for (const session of sessions) {
    const lines = groups.get(session.id);
    if (!lines?.length) continue;
    lines.sort((a, b) => a.seq - b.seq || a.createdAt.localeCompare(b.createdAt));
    const subtitle = session.isOffline ? '旧版本机记录' : session.mode === 'advisor' ? '回复建议' : '文字对话';
    const preview = lines.find(l => l.role === 'user')?.content || lines[0]!.content;
    records.push({ kind: 'text', id: session.id, title: session.title, updatedAt: session.updatedAt,
      subtitle, preview, count: lines.length, review: session.review, messages: lines,
      searchable: [session.title, subtitle, ...lines.map(conversationContent), reviewText(session.review)]
        .join('\n').toLowerCase() });
  }
  return records.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt) || a.id.localeCompare(b.id));
}

export function findConversations(rows: readonly ConversationRecord[], kind: HistoryKind | 'all', query: string) {
  const words = query.trim().toLowerCase().split(/\s+/u).filter(Boolean);
  return rows.filter(row => (kind === 'all' || row.kind === kind) &&
    words.every(word => row.searchable.includes(word)));
}
