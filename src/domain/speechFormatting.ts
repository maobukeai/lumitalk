/**
 * 晴语（LumiTalk）v5.4 语音人声、语速枚举与情景角色声线映射
 * 纯 TypeScript 领域模块，零平台、零 DOM、零 React / React Native / I/O 依赖。
 */

import {
  resolveOpenAIRealtimeVoiceId,
  type Dimension,
  type GeminiLiveVoiceName,
  type OpenAIRealtimeVoiceId,
} from './types';

export const DEFAULT_GEMINI_LIVE_VOICE: GeminiLiveVoiceName = 'Aoede';
export const DEFAULT_TTS_RATE = 1.0;
export const MIN_TTS_RATE = 0.75;
export const MAX_TTS_RATE = 1.6;

/** 设置页试听用自然温暖的教练示范句 */
export const DEFAULT_VOICE_SAMPLE_TEXT =
  '你好呀，我是你的晴语表达教练。放轻松，我们可以像老朋友聊天一样，把想说的话说得自然又清楚。';

export interface GeminiLiveVoiceOption {
  readonly id: GeminiLiveVoiceName;
  readonly label: string;
  readonly style: string;
  readonly previewText: string;
}

export const GEMINI_LIVE_VOICE_OPTIONS: readonly GeminiLiveVoiceOption[] = [
  {
    id: 'Aoede',
    label: '温和女声',
    style: '温暖松弛，适合亲密倾听、日常陪伴与情绪安抚',
    previewText: '别着急，先慢下来深呼吸，我们一起把这件事顺一遍。',
  },
  {
    id: 'Kore',
    label: '清亮女声',
    style: '明快利落，适合社交破冰、初约互动与轻快交流',
    previewText: '嗨，这家店的拿铁闻起来好香，你平时也常来这边吗？',
  },
  {
    id: 'Puck',
    label: '轻快男声',
    style: '轻松自然，适合室友、同学、搭档与主持等年轻场景',
    previewText: '哈哈别太紧张，随便聊两句就好，大伙都等着听你分享呢。',
  },
  {
    id: 'Charon',
    label: '沉稳男声',
    style: '稳重笃定，适合主管、总监、前辈、面试官与父亲等沉稳角色',
    previewText: '先说结论吧，这个方案的核心风险和备选预案你怎么看？',
  },
  {
    id: 'Fenrir',
    label: '低沉有力男声',
    style: '果断有压迫感，适合强硬谈判、甲方质疑与高压抗压演练',
    previewText: '这个报价还是太高了，如果再降不下来，我们只能先看别家。',
  },
] as const;

export interface TtsRateOption {
  readonly value: number;
  readonly label: string;
  readonly shortLabel: string;
}

export const TTS_RATE_OPTIONS: readonly TtsRateOption[] = [
  { value: 0.85, label: '0.85x 舒缓', shortLabel: '舒缓' },
  { value: 1.0, label: '1.0x 自然', shortLabel: '自然' },
  { value: 1.15, label: '1.15x 明快', shortLabel: '明快' },
  { value: 1.3, label: '1.3x 高效', shortLabel: '高效' },
] as const;

/**
 * 归一化语速：非有限数回退 1.0，范围严格钳制在 [0.75, 1.6]。
 */
export function normalizeTtsRate(rate?: number | null): number {
  if (typeof rate !== 'number' || !Number.isFinite(rate)) {
    return DEFAULT_TTS_RATE;
  }
  return Math.min(MAX_TTS_RATE, Math.max(MIN_TTS_RATE, rate));
}

export interface ResolveGeminiLiveVoiceInput {
  preferredVoiceName?: GeminiLiveVoiceName | null;
  autoMatchRoleVoice?: boolean;
  scenarioRole?: string | null;
  dimension?: Dimension | null;
}

// 男性长辈/父辈优先匹配，避免“伴侣/父亲”被“伴侣”吞掉
const MALE_ELDER_ROLE_PATTERN =
  /(父亲|爸爸|老爸|亲爸|老丈人|岳父|叔叔|伯伯|舅舅|大爷|爷爷|外公|爸)/;

// 高压/强硬谈判/挑剔质疑/压价/批评问责 -> Fenrir
const HARSH_PRESSURE_ROLE_PATTERN =
  /(死咬|强硬|冷脸|批评|挑刺|问责|压价|降[一二三四五六七八九十\d]*成预算|尖锐|挑剔|刁难|苛刻|施压|强压|语气很冲|情绪激动|对交付细节不满|极力制造.*焦虑|硬茬)/;

// 常规职场权威/商务/谈判/面试/评委 -> Charon
const AUTHORITY_ROLE_PATTERN =
  /(采购|甲方|总监|老板|副总|大领导|领导|主管|经理|负责人|前辈|大佬|面试官|评委|客户|合作方|协作方|合伙人|房东|顾问|嘉宾|高管|主任|教授|导师|财务|资深)|(?:^|[^a-zA-Z])hr(?:$|[^a-zA-Z])/i;

// 轻快女声/女生/闺蜜/新同事/约会/社交破冰 -> Kore
const BRIGHT_SOCIAL_ROLE_PATTERN =
  /(女生|女孩|闺蜜|学姐|学妹|女同事|新同事|约会|相亲|心仪|破冰|新朋友|陌生人|店员|听众)/;

// 轻快男声/室友/同学/群友/游戏/学弟/兄弟/搭档/主持 -> Puck
const LIVELY_PEER_ROLE_PATTERN =
  /(室友|同学|群友|游戏|学弟|兄弟|哥们|搭档|搭子|主持|团队伙伴|伙伴|工位邻居|邻居|研发同事|男同事|群里)/;

// 温和亲密/伴侣/挚友/家人/母亲/长辈 -> Aoede
const WARM_INTIMATE_ROLE_PATTERN =
  /(伴侣|恋人|老公|老婆|男友|女友|爱人|妻子|丈夫|挚友|好友|老友|老朋友|母亲|妈妈|老妈|家人|亲戚|长辈|阿姨|奶奶|外婆)/;

// 通用同事与朋友兜底
const GENERAL_COLLEAGUE_PATTERN = /(同事|新人)/;
const GENERAL_FRIEND_PATTERN = /(朋友)/;

/**
 * 按情景角色关键词与维度解析最贴合的 Gemini Live 声线：
 * - `autoMatchRoleVoice === false` 时严格锁定用户偏好音色（默认 Aoede）；
 * - 空角色或无明显关键词时回退用户偏好音色（默认 Aoede）。
 */
function matchScenarioRoleVoice(
  scenarioRole: string | null | undefined,
  dimension: Dimension | null | undefined
): GeminiLiveVoiceName | null {
  const rawRole = (scenarioRole ?? '').trim();
  if (!rawRole) {
    return null;
  }

  // 过滤“被主管批评”等被动背景定语，避免误将受害方（如“合租好友”）识别为施压主管
  const subjectRole = rawRole.replace(/被[^的，。；,\s]{1,12}/g, '');

  if (MALE_ELDER_ROLE_PATTERN.test(subjectRole)) {
    return 'Charon';
  }

  if (HARSH_PRESSURE_ROLE_PATTERN.test(subjectRole)) {
    return 'Fenrir';
  }

  if (AUTHORITY_ROLE_PATTERN.test(subjectRole)) {
    return 'Charon';
  }

  if (BRIGHT_SOCIAL_ROLE_PATTERN.test(subjectRole)) {
    return 'Kore';
  }

  if (LIVELY_PEER_ROLE_PATTERN.test(subjectRole)) {
    return 'Puck';
  }

  if (WARM_INTIMATE_ROLE_PATTERN.test(subjectRole)) {
    return 'Aoede';
  }

  if (GENERAL_COLLEAGUE_PATTERN.test(subjectRole)) {
    return 'Kore';
  }

  if (GENERAL_FRIEND_PATTERN.test(subjectRole)) {
    return dimension === 'charm' ? 'Kore' : 'Puck';
  }

  return null;
}

export function resolveGeminiLiveVoiceForScenario(
  input: ResolveGeminiLiveVoiceInput
): GeminiLiveVoiceName {
  const fallback: GeminiLiveVoiceName =
    input.preferredVoiceName ?? DEFAULT_GEMINI_LIVE_VOICE;

  if (input.autoMatchRoleVoice === false) {
    return fallback;
  }

  return matchScenarioRoleVoice(input.scenarioRole, input.dimension) ?? fallback;
}

export function resolveGeminiLiveVoiceIdForScenario(
  input: ResolveGeminiLiveVoiceInput & { customVoiceId?: string | null }
): string {
  const custom = input.customVoiceId?.trim() || '';
  const fallback = custom || (input.preferredVoiceName ?? DEFAULT_GEMINI_LIVE_VOICE);

  if (input.autoMatchRoleVoice === false) {
    return fallback;
  }

  return matchScenarioRoleVoice(input.scenarioRole, input.dimension) ?? fallback;
}

const GEMINI_TO_OPENAI_ROLE_VOICE: Record<GeminiLiveVoiceName, OpenAIRealtimeVoiceId> = {
  Aoede: 'marin',
  Kore: 'coral',
  Puck: 'verse',
  Charon: 'cedar',
  Fenrir: 'ash',
};

export interface ResolveOpenAIRealtimeVoiceInput {
  preferredVoiceId?: string | null;
  autoMatchRoleVoice?: boolean;
  scenarioRole?: string | null;
  dimension?: Dimension | null;
}

/**
 * 按情景角色关键词与维度解析最贴合的 OpenAI Realtime 官方声线：
 * - `autoMatchRoleVoice === false` 时严格锁定用户偏好音色（默认 marin）；
 * - 空角色或无明显关键词时回退用户偏好音色。
 */
export function resolveOpenAIRealtimeVoiceForScenario(
  input: ResolveOpenAIRealtimeVoiceInput
): OpenAIRealtimeVoiceId {
  const fallback = resolveOpenAIRealtimeVoiceId(input.preferredVoiceId);
  if (input.autoMatchRoleVoice === false) {
    return fallback;
  }
  const matchedGemini = matchScenarioRoleVoice(input.scenarioRole, input.dimension);
  if (!matchedGemini) {
    return fallback;
  }
  return GEMINI_TO_OPENAI_ROLE_VOICE[matchedGemini] ?? fallback;
}
