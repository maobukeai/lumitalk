import type { GeminiLiveVoiceName } from '../domain/types';

export type VoicePaletteEntry = readonly [
  tone: string,
  caption: string,
  bg: string,
  ink: string,
  bars: readonly number[],
];

/** 精选 5 个更自然拟真的常用官方预置音色（兼容 Gemini 4 Live 与最新 TTS/Live 系列） */
export const FEATURED_LIVE_VOICES = [
  'Sulafat',
  'Zephyr',
  'Enceladus',
  'Leda',
  'Orus',
] as const;
export type FeaturedLiveVoiceName = (typeof FEATURED_LIVE_VOICES)[number];

export const DEFAULT_FEATURED_LIVE_VOICE: FeaturedLiveVoiceName = 'Sulafat';

export const featuredVoiceOrder: readonly FeaturedLiveVoiceName[] =
  FEATURED_LIVE_VOICES;

export const featuredVoicePalette: Record<
  FeaturedLiveVoiceName,
  VoicePaletteEntry
> = {
  Sulafat: ['温暖', '温暖亲切，像老朋友轻松聊天', '#FCE0C6', '#A44425', [9, 18, 24, 12, 7]],
  Zephyr: ['清亮', '明快清澈，适合日常表达与破冰', '#D9EDE4', '#13634F', [14, 9, 26, 16, 11]],
  Enceladus: ['松弛', '柔和带呼吸感，自然近距离对谈', '#DDE6F9', '#435C93', [7, 19, 13, 21, 8]],
  Leda: ['灵动', '年轻有活力，练习社交与即兴互动', '#FAECC5', '#8B5C08', [15, 8, 20, 26, 13]],
  Orus: ['沉稳', '稳重笃定，适合面试、汇报与谈判', '#ECE0F2', '#714586', [10, 22, 18, 26, 12]],
};

export const featuredVoiceGender: Record<FeaturedLiveVoiceName, '女声' | '男声'> = {
  Sulafat: '女声',
  Zephyr: '女声',
  Enceladus: '男声',
  Leda: '女声',
  Orus: '男声',
};

export const featuredVoiceSamples: Record<FeaturedLiveVoiceName, string> = {
  Sulafat: '放轻松，慢慢说就行，我一直在这儿听着呢。',
  Zephyr: '嗨，这家店的拿铁闻起来好香，你平时也常来这边吗？',
  Enceladus: '别给自己太大压力，咱们一步一步理清楚就好。',
  Leda: '哈哈别太紧张，想到什么就聊什么，我接得住！',
  Orus: '先说结论吧，这个方案的核心风险和备选预案你怎么看？',
};

/** 保留旧版 5 个经典音色配色表以完整兼容已有配置与角色自动匹配 */
export const voicePalette: Record<GeminiLiveVoiceName, VoicePaletteEntry> = {
  Aoede: ['柔和', '放松地聊聊日常', '#FCE0C6', '#A44425', [9, 18, 24, 12, 7]],
  Kore: ['清晰', '条理分明地讲观点', '#D9EDE4', '#13634F', [14, 9, 26, 16, 11]],
  Charon: ['沉稳', '准备面试和工作汇报', '#DDE6F9', '#435C93', [7, 19, 13, 21, 8]],
  Puck: ['轻快', '练习破冰和即兴表达', '#FAECC5', '#8B5C08', [15, 8, 20, 26, 13]],
  Fenrir: ['有力', '应对质疑和谈判', '#ECE0F2', '#714586', [10, 22, 18, 26, 12]],
};

export const voiceOrder: GeminiLiveVoiceName[] = [
  'Aoede',
  'Kore',
  'Charon',
  'Puck',
  'Fenrir',
];

/** OpenAI Realtime 全套 10 款官方音色配色表（用于首页音色胶囊与声音设置页） */
export const openAIVoicePalette: Record<string, VoicePaletteEntry> = {
  marin: ['自然温暖', 'OpenAI 推荐 · 清晰亲切', '#FCE0C6', '#A44425', [9, 18, 24, 12, 7]],
  cedar: ['沉稳松弛', 'OpenAI 推荐 · 温和低沉', '#DDE6F9', '#435C93', [7, 19, 13, 21, 8]],
  coral: ['明快友善', 'OpenAI · 活泼自然', '#FDE2D8', '#B8472A', [14, 9, 25, 16, 10]],
  sage: ['冷静理性', 'OpenAI · 条理清晰', '#D9EDE4', '#13634F', [10, 20, 15, 22, 11]],
  alloy: ['中性平衡', 'OpenAI · 标准通透', '#E5ECE9', '#2C4E44', [12, 16, 20, 16, 12]],
  ash: ['干练直接', 'OpenAI · 节奏清晰', '#EAE6DF', '#4D473F', [15, 22, 14, 19, 10]],
  ballad: ['柔和抒情', 'OpenAI · 温润舒缓', '#ECE0F2', '#714586', [8, 17, 22, 14, 9]],
  echo: ['清朗男声', 'OpenAI · 干净稳重', '#DCEBF5', '#27597A', [11, 21, 17, 24, 12]],
  shimmer: ['轻盈明亮', 'OpenAI · 清脆柔和', '#FAECC5', '#8B5C08', [14, 11, 24, 19, 13]],
  verse: ['表现力强', 'OpenAI · 富有层次', '#F7E2EE', '#8C3867', [13, 24, 16, 25, 11]],
};

const FALLBACK_CATALOG_PALETTE: VoicePaletteEntry = [
  '在线音色',
  '来自官方在线音色库',
  '#E2EFE8',
  '#10614C',
  [10, 20, 14, 24, 11],
];

export function getVoicePaletteEntry(voiceId: string): VoicePaletteEntry {
  const clean = voiceId.trim();
  if (clean in featuredVoicePalette) {
    return featuredVoicePalette[clean as FeaturedLiveVoiceName];
  }
  if (clean in voicePalette) {
    return voicePalette[clean as GeminiLiveVoiceName];
  }
  const lower = clean.toLowerCase();
  if (lower in openAIVoicePalette) {
    return openAIVoicePalette[lower]!;
  }
  return FALLBACK_CATALOG_PALETTE;
}

export function getVoiceSampleText(voiceId: string, fallback: string): string {
  const clean = voiceId.trim();
  if (clean in featuredVoiceSamples) {
    return featuredVoiceSamples[clean as FeaturedLiveVoiceName];
  }
  return fallback;
}
