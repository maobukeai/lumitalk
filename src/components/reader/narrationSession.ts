import { OPENAI_REALTIME_PROVIDER_ID, type BookNarrationEngine, type BookNarrationScope } from '../../domain/types';

export interface OnlineNarrationSession {
  providerId: string;
  engine: BookNarrationEngine;
  scope: BookNarrationScope;
}

export function narrationLabel(session: OnlineNarrationSession | null, buffering: boolean): string {
  if (!session) return '本机';
  if (session.providerId === OPENAI_REALTIME_PROVIDER_ID) {
    return buffering ? '正在生成 OpenAI 语音…' : 'OpenAI 朗读';
  }
  const live = session.engine === 'live_realtime';
  if (buffering) return live ? '正在连线实时语音…' : '正在连接流式朗读…';
  return `AI ${session.scope === 'chapter' ? '整章' : ''}${live ? '实时' : '流式'}`;
}

export function narrationRecovery(
  session: OnlineNarrationSession,
  message: string,
  paragraphIndex: number,
) {
  const openAI = session.providerId === OPENAI_REALTIME_PROVIDER_ID;
  const index = Math.max(0, Math.floor(paragraphIndex));
  const title = openAI ? 'OpenAI 朗读已暂停' : '在线朗读已暂停';
  const reason = message.trim() || '暂时无法继续在线朗读。';
  return {
    openAI, index, title,
    detail: `${reason}\n可从第 ${index + 1} 段继续，或使用设备语音朗读。`,
  };
}
