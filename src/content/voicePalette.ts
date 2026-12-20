import type { GeminiLiveVoiceName } from '../domain/types';

export const voicePalette: Record<GeminiLiveVoiceName, [string, string, string, string, number[]]> = {
  Aoede: ['柔和', '放松地聊聊日常', '#FCE0C6', '#A44425', [9,18,24,12,7]],
  Kore: ['清晰', '条理分明地讲观点', '#D9EDE4', '#13634F', [14,9,26,16,11]],
  Charon: ['沉稳', '准备面试和工作汇报', '#DDE6F9', '#435C93', [7,19,13,21,8]],
  Puck: ['轻快', '练习破冰和即兴表达', '#FAECC5', '#8B5C08', [15,8,20,26,13]],
  Fenrir: ['有力', '应对质疑和谈判', '#ECE0F2', '#714586', [10,22,18,26,12]],
};
export const voiceOrder: GeminiLiveVoiceName[] = ['Aoede', 'Kore', 'Charon', 'Puck', 'Fenrir'];
