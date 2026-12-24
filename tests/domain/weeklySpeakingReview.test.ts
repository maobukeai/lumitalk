import { expect, it } from 'vitest';
import { buildWeeklyGrowthReport, hasRealUserSpeech } from '../../src/domain/voiceSessionEngine';

it('每周成长摘要不应把全程键盘输入的五分钟记作有效开口时长', () => {
  const now = new Date(2026, 11, 23, 12).toISOString();
  const weekly = buildWeeklyGrowthReport({
    checkins: [], knowledgeItems: [], today: '2026-12-23',
    xpTotals: { sunshine: 0, expression: 0, empathy: 0, cognition: 0, charm: 0, care: 0 },
    voiceSessions: [{
      id: 'typed-only', voiceMode: 'free_talk', transport: 'gemini_live',
      endpointId: null, loadedKnowledgeIds: [], citedKnowledgeIds: [],
      status: 'pending_review', durationSec: 300, review: null, prosody: null,
      transcript: [{ role: 'user', text: '我只打了字，没有讲话。', inputSource: 'typed' }],
      createdAt: now, updatedAt: now,
    }],
  });
  expect(weekly.speakingMinutes).toBe(0);
  expect(weekly.voiceSessionCount).toBe(0);
  expect(weekly.practiceCount).toBe(0);
  expect(weekly.speakingTrend.dailyMinutes).toEqual([0, 0, 0, 0, 0, 0, 0]);
});

it('键盘消息和助手语音不算用户发言，保留混合输入、旧版转写和录音记录', () => {
  const typed = { role: 'user', text: '键盘输入', inputSource: 'typed' } as const;
  const assistant = { role: 'assistant', text: '您好！', audioDurationSec: 5, audioUri: 'mock' } as const;
  expect(hasRealUserSpeech({ transcript: [typed, assistant] })).toBe(false);
  expect(hasRealUserSpeech({ transcript: [typed, { role: 'user', text: '语音转写' }] })).toBe(true);
  expect(hasRealUserSpeech({
    transcript: [typed, { role: 'user', text: '', audioDurationSec: 3, audioUri: 'mock' }],
  })).toBe(true);
});
