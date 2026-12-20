import { create } from 'zustand';
import { splitCoachingTipFromText } from '../domain/voiceSessionEngine';

type Role = 'user' | 'assistant';
type Draft = { role: Role; text: string };

/** 只有字幕气泡订阅逐字更新。草稿不进历史记录、复盘、备份和知识检索。 */
export const useLiveCaption = create<Draft | null>(() => null);

export function displayCaption(role: Role, raw: string): void {
  const text = role === 'assistant' ? splitCoachingTipFromText(raw).spokenReply : raw.trim();
  const current = useLiveCaption.getState();
  if (current?.role === role && current.text === text) return;
  useLiveCaption.setState(text ? { role, text } : null, true);
}

export function clearCaption(role?: Role): void {
  if (!role || useLiveCaption.getState()?.role === role) useLiveCaption.setState(null, true);
}
