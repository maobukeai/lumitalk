/**
 * 晴语（LumiTalk）Google 官方音色库中文化转译器
 *
 * 零额外网络请求、零延迟，将 Google `/v1beta/voices` 返回的英文名称、语种代码、
 * 性格/声线描述与标签自然转译为中文，并合并重复的语种标签（如 `zh-CN` + `Mandarin` -> `普通话`）。
 */

import type { GeminiPrebuiltVoiceItem } from './geminiVoices';

export interface LocalizedVoiceDisplay {
  /** 面向用户的中文主标题（工作室经典星宿名保留官方名 + 中文声线后缀） */
  title: string;
  /** 可选中文音色描述（无法识别时回退原文） */
  description?: string;
  /** 去重后的中文语种/风格标签 */
  badges: string[];
  /** 卡片左侧声波头像配色 */
  avatarBg: string;
  avatarInk: string;
  /** 搜索用合并关键词（同时支持搜中文与原英文） */
  searchIndex: string;
}

const STUDIO_VOICE_CN_HINTS: Readonly<Record<string, string>> = {
  Sulafat: '温暖女声',
  Zephyr: '清亮女声',
  Enceladus: '松弛男声',
  Leda: '灵动女声',
  Orus: '沉稳男声',
  Aoede: '柔和女声',
  Kore: '清晰女声',
  Charon: '沉稳男声',
  Puck: '轻快男声',
  Fenrir: '有力男声',
  Achernar: '柔静女声',
  Vindemiatrix: '温润女声',
  Schedar: '稳健男声',
  Umbriel: '舒缓男声',
  Algenib: '低沉男声',
  Callirrhoe: '随和女声',
  Autonoe: '明朗女声',
  Despina: '顺滑女声',
  Erinome: '清澈女声',
  Laomedeia: '欢快女声',
  Sadachbia: '活泼男声',
  Sadaltager: '博学男声',
  Alnilam: '坚定男声',
  Gacrux: '成熟女声',
  Iapetus: '清晰男声',
  Pulcherrima: '热情女声',
  Rasalgethi: '知性男声',
  Zubenelgenubi: '自然男声',
  Achird: '友善男声',
  Algieba: '磁性男声',
};

const LANGUAGE_MAP: Readonly<Record<string, string>> = {
  'zh-cn': '普通话',
  'zh-hans': '普通话',
  'cmn-cn': '普通话',
  'cmn-hans': '普通话',
  'cmn-hans-cn': '普通话',
  mandarin: '普通话',
  chinese: '中文',
  zh: '中文',
  'zh-tw': '台湾国语',
  'zh-hant': '台湾国语',
  'cmn-tw': '台湾国语',
  'yue-hk': '粤语',
  'zh-hk': '粤语',
  cantonese: '粤语',
  'en-us': '美式英语',
  'en-gb': '英式英语',
  'en-au': '澳式英语',
  'en-in': '印度英语',
  'en-ca': '加拿大英语',
  'en-ie': '爱尔兰英语',
  'en-nz': '新西兰英语',
  'en-za': '南非英语',
  'en-sg': '新加坡英语',
  english: '英语',
  'ja-jp': '日语',
  japanese: '日语',
  'ko-kr': '韩语',
  korean: '韩语',
  'fr-fr': '法语',
  'fr-ca': '加拿大法语',
  french: '法语',
  'de-de': '德语',
  german: '德语',
  'es-es': '西班牙语',
  'es-us': '美式西语',
  'es-mx': '墨西哥西语',
  'es-419': '拉美西语',
  spanish: '西班牙语',
  'it-it': '意大利语',
  italian: '意大利语',
  'pt-br': '巴西葡语',
  'pt-pt': '葡萄牙语',
  portuguese: '葡萄牙语',
  'ru-ru': '俄语',
  russian: '俄语',
  'hi-in': '印地语',
  hindi: '印地语',
  'ar-xa': '阿拉伯语',
  'ar-eg': '阿拉伯语',
  'ar-sa': '阿拉伯语',
  arabic: '阿拉伯语',
  'th-th': '泰语',
  thai: '泰语',
  'vi-vn': '越南语',
  vietnamese: '越南语',
  'id-id': '印尼语',
  indonesian: '印尼语',
  'nl-nl': '荷兰语',
  dutch: '荷兰语',
  'pl-pl': '波兰语',
  polish: '波兰语',
  'tr-tr': '土耳其语',
  turkish: '土耳其语',
  'sv-se': '瑞典语',
  swedish: '瑞典语',
  'uk-ua': '乌克兰语',
  ukrainian: '乌克兰语',
  'sw-ke': '斯瓦希里语',
  swahili: '斯瓦希里语',
  'seoul korean': '首尔韩语',
  'peninsular portuguese': '欧洲葡语',
  'egyptian arabic': '埃及阿拉伯语',
  'gulf arabic': '海湾阿拉伯语',
  'levantine arabic': '黎凡特阿拉伯语',
  'standard mandarin': '普通话',
  'taiwanese mandarin': '台湾国语',
  'hong kong cantonese': '粤语',
  'american english': '美式英语',
  'british english': '英式英语',
  'australian english': '澳式英语',
  'indian english': '印度英语',
  'canadian english': '加拿大英语',
  'mexican spanish': '墨西哥西语',
  'castilian spanish': '西班牙语',
  'brazilian portuguese': '巴西葡语',
};

const ROLE_PHRASE_MAP: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bauthoritative\s+advisor\b/gi, '权威顾问'],
  [/\bcareer\s+advisor\b/gi, '职业顾问'],
  [/\btech\s+support\s+agent\b/gi, '技术支持顾问'],
  [/\btech\s+advisor\b/gi, '科技顾问'],
  [/\bcustomer\s+support\s+agent\b/gi, '贴心客服'],
  [/\bcustomer\s+support\b/gi, '贴心客服'],
  [/\bcustomer\s+service\b/gi, '客服专员'],
  [/\bsupport\s+agent\b/gi, '服务专员'],
  [/\bhotel\s+front[- ]?desk\s+concierge\b/gi, '酒店前台礼宾'],
  [/\bfront[- ]?desk\s+concierge\b/gi, '前台礼宾'],
  [/\bconcierge\b/gi, '礼宾管家'],
  [/\bpodcast\s+host\b/gi, '播客主持'],
  [/\bnews\s+anchor\b/gi, '新闻主播'],
  [/\bnews\s+broadcaster\b/gi, '新闻播音'],
  [/\bbroadcaster\b/gi, '播音主持'],
  [/\bstoryteller\b/gi, '故事讲述者'],
  [/\bnarrator\b/gi, '旁白讲述者'],
  [/\bfitness\s+coach\b/gi, '健身教练'],
  [/\blife\s+coach\b/gi, '生活教练'],
  [/\bcoach\b/gi, '指导教练'],
  [/\bmentor\b/gi, '成长导师'],
  [/\bteacher\b/gi, '耐心老师'],
  [/\btutor\b/gi, '辅导老师'],
  [/\bprofessor\b/gi, '学院教授'],
  [/\binstructor\b/gi, '课程讲师'],
  [/\btherapist\b/gi, '心理咨询师'],
  [/\bcounselor\b/gi, '倾听顾问'],
  [/\bdoctor\b/gi, '温和医师'],
  [/\breceptionist\b/gi, '前台接待'],
  [/\bassistant\b/gi, '智能助手'],
  [/\bcompanion\b/gi, '温暖伙伴'],
  [/\bexecutive\b/gi, '职场高管'],
  [/\bmanager\b/gi, '团队经理'],
  [/\bdirector\b/gi, '资深总监'],
  [/\bconsultant\b/gi, '专业顾问'],
  [/\badvisor\b/gi, '专业顾问'],
  [/\bsales\s+rep(?:resentative)?\b/gi, '商务顾问'],
  [/\btour\s+guide\b/gi, '人文向导'],
  [/\bguide\b/gi, '贴心向导'],
  [/\bhost\b/gi, '主持人'],
  [/\bfriend\b/gi, '聊天好友'],
  [/\bbarista\b/gi, '咖啡师'],
  [/\bchef\b/gi, '主厨'],
  [/\bannouncer\b/gi, '播报员'],
  [/\bactor\b/gi, '配音演员'],
  [/\bspeaker\b/gi, '讲述者'],
];

const ADJ_MAP: Readonly<Record<string, string>> = {
  warm: '温暖',
  friendly: '友善',
  bright: '明亮',
  clear: '清晰',
  calm: '沉静',
  soothing: '治愈',
  soft: '柔和',
  gentle: '温柔',
  smooth: '顺滑',
  rich: '浑厚',
  resonant: '有磁性',
  deep: '低沉',
  firm: '笃定',
  steady: '沉稳',
  confident: '自信',
  professional: '专业',
  polite: '礼貌',
  helpful: '热心',
  straightforward: '干脆利落',
  welcoming: '亲切热情',
  energetic: '充满活力',
  upbeat: '轻快',
  lively: '灵动',
  youthful: '年轻清脆',
  mature: '成熟稳重',
  casual: '随性自然',
  relaxed: '松弛',
  conversational: '自然口语',
  expressive: '富有表现力',
  articulate: '吐字清晰',
  engaging: '有感染力',
  cheerful: '开朗',
  playful: '俏皮',
  crisp: '清脆',
  authoritative: '权威干练',
  informative: '条理分明',
  knowledgeable: '知性博学',
  breezy: '轻盈自在',
  breathy: '带呼吸感',
  even: '平稳',
  gravelly: '略带沙哑',
  measured: '不急不缓',
  empathetic: '共情温和',
  reassuring: '令人安心',
  sincere: '真诚',
  natural: '自然',
  pleasant: '悦耳',
  melodic: '动听',
  dynamic: '富有节奏感',
};

const PLACE_MAP: Readonly<Record<string, string>> = {
  china: '中国',
  shanghai: '上海',
  beijing: '北京',
  guangzhou: '广州',
  shenzhen: '深圳',
  macau: '澳门',
  'hong kong': '香港',
  taipei: '台北',
  taiwan: '台湾',
  singapore: '新加坡',
  tokyo: '东京',
  japan: '日本',
  seoul: '首尔',
  korea: '韩国',
  london: '伦敦',
  uk: '英国',
  'united kingdom': '英国',
  'new york': '纽约',
  california: '加州',
  usa: '美国',
  'united states': '美国',
  paris: '巴黎',
  france: '法国',
  berlin: '柏林',
  germany: '德国',
  sydney: '悉尼',
  australia: '澳大利亚',
  canada: '加拿大',
  toronto: '多伦多',
};

function translateLanguageOrTag(raw: string): string | null {
  const key = raw.trim().toLowerCase().replace(/_/g, '-');
  if (!key) return null;
  if (LANGUAGE_MAP[key]) return LANGUAGE_MAP[key]!;
  const prefix = key.split('-')[0]!;
  if (LANGUAGE_MAP[prefix]) return LANGUAGE_MAP[prefix]!;
  if (ADJ_MAP[key]) return ADJ_MAP[key]!;
  return null;
}

function translateRoleLabel(item: GeminiPrebuiltVoiceItem): string | null {
  const studioHint = STUDIO_VOICE_CN_HINTS[item.id] ?? STUDIO_VOICE_CN_HINTS[item.displayName];
  if (studioHint) {
    return studioHint;
  }

  let text = item.displayName.trim();
  if (!text || text.toLowerCase() === item.id.toLowerCase()) {
    return null;
  }
  const original = text;

  for (const [pattern, zh] of ROLE_PHRASE_MAP) {
    text = text.replace(pattern, zh);
  }

  text = text.replace(/\b([A-Za-z]+)\b/g, (word) => {
    const mapped = ADJ_MAP[word.toLowerCase()];
    return mapped ?? word;
  });

  // 角色名后缀数字（如 "权威顾问 4" -> "权威顾问"）在简介里去掉编号更自然
  text = text
    .replace(/\s+\d+$/, '')
    .replace(/([\u4e00-\u9fa5])\s+([\u4e00-\u9fa5])/g, '$1$2')
    .trim();

  if (text !== original && /[\u4e00-\u9fa5]/.test(text)) {
    return text;
  }
  return null;
}

function translateAgePhrase(raw: string): string | null {
  const exact = raw.match(/(\d{2})-year-old/i);
  if (exact) return `${exact[1]}岁`;
  const range = raw.match(/\b(early|mid|late)\s+(\d{2})s\b/i);
  if (range) {
    const stage = range[1]!.toLowerCase();
    const decade = Number(range[2]);
    if (stage === 'early') return `${decade}岁出头`;
    if (stage === 'mid') return `${decade + 5}岁左右`;
    return `${decade}多岁`;
  }
  const plainDecade = raw.match(/\b(\d{2})s\b/i);
  if (plainDecade) return `${plainDecade[1]}多岁`;
  return null;
}

function translatePlace(raw: string): string | null {
  const fromMatch = raw.match(/\bfrom\s+([A-Za-z\s]+?)(?:,\s*([A-Za-z\s]+?))?(?:\.|;|$)/i);
  if (!fromMatch) return null;
  const first = fromMatch[1]!.trim().toLowerCase();
  const second = fromMatch[2]?.trim().toLowerCase() ?? '';
  if (PLACE_MAP[first]) return PLACE_MAP[first]!;
  if (second && PLACE_MAP[second]) return PLACE_MAP[second]!;
  return null;
}

function translateAdjectivesList(segment: string): string[] {
  const tokens = segment
    .replace(/\b(and|with|a|an|the|very|slightly|quite|moderately)\b/gi, ',')
    .split(/[,;/]+/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

  const out: string[] = [];
  for (const tok of tokens) {
    const mapped = ADJ_MAP[tok];
    if (mapped && !out.includes(mapped)) {
      out.push(mapped);
    }
  }
  return out;
}

function translateDescription(raw?: string): string | undefined {
  if (!raw?.trim()) return undefined;
  const text = raw.trim();
  if (/[\u4e00-\u9fa5]/.test(text)) return text;

  const parts: string[] = [];

  const age = translateAgePhrase(text);
  const place = translatePlace(text);
  if (age && place) {
    parts.push(`${age} · ${place}`);
  } else if (age) {
    parts.push(age);
  } else if (place) {
    parts.push(place);
  }

  // 匹配 "Voice is warm, straightforward, and welcoming."
  const voiceIsMatch = text.match(/voice\s+is\s+([^.]+)/i);
  if (voiceIsMatch) {
    const traits = translateAdjectivesList(voiceIsMatch[1]!);
    if (traits.length > 0) {
      parts.push(`声线${traits.join('、')}`);
    }
  } else {
    // 匹配 "Soft, calm, and soothing voice with a higher pitch."
    const leadingVoiceMatch = text.match(/^([^.]+?)\s+voice\b([^.]*)/i);
    if (leadingVoiceMatch) {
      const traits = translateAdjectivesList(leadingVoiceMatch[1]!);
      if (traits.length > 0) {
        let pitchSuffix = '';
        if (/higher\s+pitch/i.test(leadingVoiceMatch[2] ?? '')) {
          pitchSuffix = '，音调偏清亮';
        } else if (/lower\s+pitch|deep\s+pitch/i.test(leadingVoiceMatch[2] ?? '')) {
          pitchSuffix = '，音调偏低沉';
        }
        parts.push(`声线${traits.join('、')}${pitchSuffix}`);
      }
    }
  }

  // 匹配适用场景建议
  if (/storytelling|narration|audiobook/i.test(text)) {
    parts.push('适合娓娓道来与日常陪伴');
  } else if (/conversation|chat|dialogue/i.test(text)) {
    parts.push('适合自然对话交流');
  } else if (/business|presentation|professional|corporate/i.test(text)) {
    parts.push('适合职场与正式沟通');
  }

  if (parts.length > 0) {
    return parts.join(' · ');
  }

  return text;
}

function pickAvatarColors(item: GeminiPrebuiltVoiceItem): { bg: string; ink: string } {
  if (item.isExplicitChinese) {
    return item.gender === 'male'
      ? { bg: '#DDEAE5', ink: '#10614C' }
      : { bg: '#FCE6D8', ink: '#B95022' };
  }
  if (item.gender === 'female') {
    return { bg: '#FBEAE2', ink: '#B5532B' };
  }
  if (item.gender === 'male') {
    return { bg: '#E3EAF7', ink: '#3B568A' };
  }
  return { bg: '#E8EFEA', ink: '#25604D' };
}

export function localizeVoiceItem(
  item: GeminiPrebuiltVoiceItem
): LocalizedVoiceDisplay {
  // 主标题保持官方原始唯一 ID，避免不同语种共享同一 displayName 导致满屏重名
  const title = item.id;
  const roleLabel = translateRoleLabel(item);
  const translatedDesc = translateDescription(item.description);
  const description =
    roleLabel && translatedDesc && !translatedDesc.startsWith(roleLabel)
      ? `${roleLabel} · ${translatedDesc}`
      : translatedDesc ?? roleLabel ?? undefined;

  const badges: string[] = [];
  const pushUnique = (label: string | null) => {
    if (!label) return;
    if (!badges.includes(label)) {
      badges.push(label);
    }
  };

  if (item.gender === 'female') pushUnique('女声');
  else if (item.gender === 'male') pushUnique('男声');
  else if (item.gender === 'neutral') pushUnique('中性');

  for (const code of item.languageCodes) {
    pushUnique(translateLanguageOrTag(code) ?? code);
  }
  if (item.languageCodes.length === 0) {
    pushUnique('多语自然声');
  }

  for (const tag of item.tags) {
    const translated = translateLanguageOrTag(tag);
    if (translated) {
      // 如果已有更宽泛的语种（如「韩语」）而 tag 提供了更具体的「首尔韩语」，用更具体的替换避免重复
      const broaderIdx = badges.findIndex(
        (existing) => existing !== translated && translated.endsWith(existing)
      );
      if (broaderIdx >= 0) {
        badges[broaderIdx] = translated;
      } else {
        pushUnique(translated);
      }
    } else if (!/^(mandarin|cantonese|english|chinese)$/i.test(tag.trim())) {
      pushUnique(tag);
    }
  }

  const { bg, ink } = pickAvatarColors(item);
  const searchIndex = [
    item.id,
    item.displayName,
    roleLabel ?? '',
    item.description ?? '',
    description ?? '',
    ...item.languageCodes,
    ...item.tags,
    ...badges,
  ]
    .join(' ')
    .toLowerCase();

  return {
    title,
    description,
    badges: badges.slice(0, 4),
    avatarBg: bg,
    avatarInk: ink,
    searchIndex,
  };
}
