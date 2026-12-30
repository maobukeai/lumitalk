/**
 * 晴语（LumiTalk）v2.1 个人知识库检索、分章解析、防作弊抽查评分、艾宾浩斯掌握度与智能学习队列引擎
 * 纯 TypeScript，零 React / SQLite / 网络 / 系统时钟副作用。
 */

import { computeRadarScores, getWeakestDimensions } from './growthEngine';
import { isComicManifestText, readingPracticeText } from './readingText';
import { KnowledgeDraftSchema, QuizEvaluationSchema } from './schemas';
import {
  DIMENSION_META,
  DIMENSIONS,
  QUIZ_EVAL_LIMITS,
  type ContentGenerationSource,
  type DailyStudyRecommendation,
  type Dimension,
  type DimensionXpTotals,
  type KnowledgeDraft,
  type KnowledgeItem,
  type LocalDateString,
  type MasteryLevel,
  type QuizEvaluation,
  type QuizOption,
  type QuizQuestion,
  type QuizQuestionType,
  type RadarScores,
} from './types';

// ---------------------------------------------------------------------------
// 常量与类型定义
// ---------------------------------------------------------------------------

/** 艾宾浩斯复习间隔阶梯（天）：首次学习/答错 1d，抽查通过依次 3d -> 7d -> 14d -> 30d */
export const REVIEW_INTERVAL_DAYS = [1, 3, 7, 14, 30] as const;

const PASS_INTERVAL_DAYS = [3, 7, 14, 30] as const;

export type MasteryOutcome = 'read' | 'quiz_pass' | 'quiz_fail';

export interface KnowledgeSearchHit {
  item: KnowledgeItem;
  score: number;
  matchedFields: string[];
}

export interface SearchKnowledgeOptions {
  limit?: number;
}

export interface DocumentSection {
  sectionIndex: number;
  sectionTitle: string;
  rawSourceText: string;
  contentHash: string;
}

export interface OfflineDistilledKnowledge extends KnowledgeDraft {
  rawSourceText: string;
  contentHash: string;
}

export interface OpenQuizQuestionContext {
  id?: string;
  mode?: DynamicQuizMode;
  scenario?: string;
  question?: string;
  sampleAnswer?: string;
  keyPoints?: readonly string[];
  checkKeywords?: readonly string[];
  critique?: {
    matchedPoints?: readonly string[];
    highlight?: string;
    improved?: string;
    checkKeywords?: readonly string[];
  };
}

export const DYNAMIC_QUIZ_MODES = [
  'explain',
  'discriminate',
  'rewrite',
  'scenario',
] as const;

export type DynamicQuizMode = (typeof DYNAMIC_QUIZ_MODES)[number];

export interface DynamicQuizQuestion extends QuizQuestion {
  mode: DynamicQuizMode;
  source: ContentGenerationSource;
  fallbackReason?: string | null;
  /** 当卡片开启 localOnly 时为 true，表明已强制跳过在线模型 */
  localOnlyBlockedOnline?: boolean;
}

export interface GenerateDynamicQuizQuestionOptions {
  reviewCount?: number;
  attemptIndex?: number;
  mode?: DynamicQuizMode;
}

export interface BuildDailyStudyQueueOptions {
  items: readonly KnowledgeItem[];
  /** 优先使用 6 维 XP 识别最薄弱维度 */
  dimensionXp?: DimensionXpTotals;
  /** 可选 6 维雷达分（未提供 dimensionXp 时用于弱项排序） */
  radarScores?: RadarScores;
  todayDate: LocalDateString;
  /** 按 YYYY-MM-DD 记录的历史推荐新知 ID，用于近 3 天去重 */
  recentRecommendedHistory?: Record<string, string[]>;
  /** 当天确定性随机种子（默认 0；点击“换一篇”传入递增整数立即换卡） */
  shuffleSeed?: number;
  /** 显式排除的新知 ID（如当前展示卡片） */
  excludeNewIds?: readonly string[];
  /** 显式排除的到期复习卡 ID（按已展示顺序排列，末项为刚展示的到期卡；用于到期卡「换题」轮换） */
  excludeDueIds?: readonly string[];
  /**
   * 显式控制是否推进牌堆指针：
   * - `true`：用户主动触发「换一篇」，立即推进到牌堆下一张未看卡；
   * - `false`：幂等只读刷新（如首页 `loadTodayState`），当天当前卡仍为 `new` 时严格保持不变；
   * - `undefined`：兼容模式（仅当显式排除当前卡或传入不同于已存种子的正数 `shuffleSeed` 时推进）。
   */
  forceAdvance?: boolean;
}

export type ResolveDailyStudyQueueInput = BuildDailyStudyQueueOptions;

// ---------------------------------------------------------------------------
// 纯日历与哈希运算辅助
// ---------------------------------------------------------------------------

const LOCAL_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const MS_PER_DAY = 86_400_000;

function parseLocalDateToEpochDay(dateStr: LocalDateString): number {
  if (!LOCAL_DATE_REGEX.test(dateStr)) {
    throw new Error(`非法本地日期格式（需 YYYY-MM-DD）：${dateStr}`);
  }
  const [yStr, mStr, dStr] = dateStr.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  const day = Number(dStr);
  const utcMs = Date.UTC(year, month - 1, day);
  const check = new Date(utcMs);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    throw new Error(`非法日历日期：${dateStr}`);
  }
  return Math.floor(utcMs / MS_PER_DAY);
}

export function addDaysToLocalDate(
  dateStr: LocalDateString,
  days: number
): LocalDateString {
  const epochDay = parseLocalDateToEpochDay(dateStr) + days;
  const d = new Date(epochDay * MS_PER_DAY);
  const y = String(d.getUTCFullYear()).padStart(4, '0');
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function diffLocalDays(
  fromDate: LocalDateString,
  toDate: LocalDateString
): number {
  return parseLocalDateToEpochDay(toDate) - parseLocalDateToEpochDay(fromDate);
}

function fnv1aHash32(input: string, seed = 0x811c9dc5): number {
  let hash = seed >>> 0;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

// 纯 TS 同步 SHA-256（零原生依赖，Web / Node / RN 通用）
const SHA256_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
  0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
  0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
  0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

function encodeUtf8Bytes(input: string): Uint8Array {
  const bytes: number[] = [];
  for (let i = 0; i < input.length; i += 1) {
    let code = input.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < input.length) {
      const low = input.charCodeAt(i + 1);
      if (low >= 0xdc00 && low <= 0xdfff) {
        code = ((code - 0xd800) << 10) + (low - 0xdc00) + 0x10000;
        i += 1;
      }
    }
    if (code < 0x80) {
      bytes.push(code);
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code < 0x10000) {
      bytes.push(
        0xe0 | (code >> 12),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f)
      );
    } else {
      bytes.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f)
      );
    }
  }
  return new Uint8Array(bytes);
}

function rotr(value: number, bits: number): number {
  return (value >>> bits) | (value << (32 - bits));
}

function sha256Hex(input: string): string {
  const msg = encodeUtf8Bytes(input);
  const bitLen = msg.length * 8;
  const paddedLen = Math.ceil((msg.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(msg);
  padded[msg.length] = 0x80;

  const highBits = Math.floor(bitLen / 0x100000000);
  const lowBits = bitLen >>> 0;
  padded[paddedLen - 8] = (highBits >>> 24) & 0xff;
  padded[paddedLen - 7] = (highBits >>> 16) & 0xff;
  padded[paddedLen - 6] = (highBits >>> 8) & 0xff;
  padded[paddedLen - 5] = highBits & 0xff;
  padded[paddedLen - 4] = (lowBits >>> 24) & 0xff;
  padded[paddedLen - 3] = (lowBits >>> 16) & 0xff;
  padded[paddedLen - 2] = (lowBits >>> 8) & 0xff;
  padded[paddedLen - 1] = lowBits & 0xff;

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      const j = offset + i * 4;
      w[i] =
        ((padded[j]! << 24) |
          (padded[j + 1]! << 16) |
          (padded[j + 2]! << 8) |
          padded[j + 3]!) >>>
        0;
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr(w[i - 15]!, 7) ^ rotr(w[i - 15]!, 18) ^ (w[i - 15]! >>> 3);
      const s1 = rotr(w[i - 2]!, 17) ^ rotr(w[i - 2]!, 19) ^ (w[i - 2]! >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i += 1) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i]! + w[i]!) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((v) => v.toString(16).padStart(8, '0'))
    .join('');
}

// ---------------------------------------------------------------------------
// 1. 内容哈希与整书/长文档智能分章（零截断保留完整原文）
// ---------------------------------------------------------------------------

/** 规范化空白后计算确定性内容哈希，用于重复导入检测 */
export function computeContentHash(text: string): string {
  const normalized = text
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\s+/g, ' ')
    .trim();
  return sha256Hex(normalized);
}

const MARKDOWN_HEADING_REGEX = /^\s{0,3}(#{1,3})\s+(.+?)\s*#*\s*$/;
const CN_CHAPTER_HEADING_REGEX =
  /^\s*(第[零一二三四五六七八九十百千万0-9]+[章节回篇部分卷](?:[：:\s].{0,60})?)\s*$/;
const CN_NUMERAL_HEADING_REGEX =
  /^\s*([一二三四五六七八九十]+、\s*\S.{0,48})\s*$/;
const ARABIC_SECTION_HEADING_REGEX =
  /^\s*(\d{1,2}\.\s+[^\s].{0,48})\s*$/;

function isStrongHeading(line: string): string | null {
  const md = MARKDOWN_HEADING_REGEX.exec(line);
  if (md?.[2]) return md[2].trim();
  const cnChap = CN_CHAPTER_HEADING_REGEX.exec(line);
  if (cnChap?.[1]) return cnChap[1].trim();
  return null;
}

function isSecondaryHeading(line: string): string | null {
  const cnNum = CN_NUMERAL_HEADING_REGEX.exec(line);
  if (cnNum?.[1]) return cnNum[1].trim();
  const arabic = ARABIC_SECTION_HEADING_REGEX.exec(line);
  if (arabic?.[1]) return arabic[1].trim();
  return null;
}

function splitOversizedTextPreservingAll(
  text: string,
  maxChars: number
): string[] {
  const trimmed = text.trim();
  if (trimmed.length <= maxChars) {
    return trimmed.length > 0 ? [trimmed] : [];
  }

  // 先按双换行分段，不足则按单换行拆行
  const rawParagraphs = trimmed.includes('\n\n')
    ? trimmed.split(/\n{2,}/)
    : trimmed.split(/\n/);

  const units: string[] = [];
  for (const para of rawParagraphs) {
    const cleanPara = para.trim();
    if (!cleanPara) continue;
    if (cleanPara.length <= maxChars) {
      units.push(cleanPara);
    } else {
      // 超长单段按句子边界拆分，绝不丢任何字符
      const sentences = cleanPara
        .split(/(?<=[。！？；!?])/)
        .map((s) => s.trim())
        .filter((s) => s.length > 0);
      for (const sentence of sentences) {
        if (sentence.length <= maxChars) {
          units.push(sentence);
        } else {
          for (let i = 0; i < sentence.length; i += maxChars) {
            units.push(sentence.slice(i, i + maxChars));
          }
        }
      }
    }
  }

  const chunks: string[] = [];
  let current = '';
  for (const unit of units) {
    if (!current) {
      current = unit;
    } else if (current.length + 2 + unit.length <= maxChars) {
      current = `${current}\n\n${unit}`;
    } else {
      chunks.push(current);
      current = unit;
    }
  }
  if (current) {
    chunks.push(current);
  }
  return chunks;
}

/**
 * 将单篇笔记、长文或整书智能拆分为 1 到多个章节片段：
 * - 优先识别 Markdown 标题（# / ## / ###）与中文章节标题（第X章/第X节）；
 * - 若文档较长且使用「一、」「1.」等分节标题，则按分节拆分；
 * - 若无章节标题且长度超过 maxCharsPerSection，则按段落/句子边界拆分；
 * - 严禁截断任何末尾正文，每节完整保留该节 rawSourceText。
 */
export function splitDocumentIntoSections(
  title: string,
  rawText: string,
  maxCharsPerSection = 1800
): DocumentSection[] {
  const normalized = rawText
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .trim();
  if (normalized.length === 0) {
    throw new Error('文档正文不能为空，请先输入或上传有效内容。');
  }

  const safeMax = Math.max(200, Math.floor(maxCharsPerSection));
  const baseTitle = truncateText(
    title.trim() ||
      cleanMarkdownLine(
        normalized.split('\n').find((l) => l.trim().length > 0) ?? '学习笔记'
      ),
    100
  );

  const lines = normalized.split('\n');

  // 检查强标题（Markdown #/##/### 或 第X章/第X节）
  const strongHeadingIndices: { lineIdx: number; heading: string }[] = [];
  const secondaryHeadingIndices: { lineIdx: number; heading: string }[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    const strong = isStrongHeading(line);
    if (strong) {
      strongHeadingIndices.push({ lineIdx: i, heading: strong });
      continue;
    }
    const secondary = isSecondaryHeading(line);
    if (secondary) {
      secondaryHeadingIndices.push({ lineIdx: i, heading: secondary });
    }
  }

  // 决定采用哪一级标题切分：
  // 1) 若存在 >= 2 个强标题，按强标题分章；
  // 2) 若强标题不足 2 个，但存在 >= 2 个次级编号标题且平均每节有一定长度（避免把短列表切碎），按次级标题分节；
  // 3) 否则作为单文档处理（超出 safeMax 再按段落切分）。
  let splitMarkers: { lineIdx: number; heading: string }[] = [];
  if (strongHeadingIndices.length >= 2) {
    splitMarkers = strongHeadingIndices;
  } else if (
    secondaryHeadingIndices.length >= 2 &&
    (normalized.length > safeMax ||
      normalized.length / secondaryHeadingIndices.length >= 120)
  ) {
    splitMarkers = secondaryHeadingIndices;
  }

  const rawBuckets: { title: string; content: string }[] = [];

  if (splitMarkers.length >= 2) {
    // 保留首个标题前的导语/序言，绝不丢字
    const firstMarker = splitMarkers[0]!;
    if (firstMarker.lineIdx > 0) {
      const preamble = lines.slice(0, firstMarker.lineIdx).join('\n').trim();
      if (preamble.length > 0) {
        if (preamble.length <= 60) {
          // 极短前置书名行并入第一节，避免产生碎片空卡
          const firstEnd = splitMarkers[1]!.lineIdx;
          const mergedFirst = lines.slice(0, firstEnd).join('\n').trim();
          rawBuckets.push({
            title: firstMarker.heading,
            content: mergedFirst,
          });
          for (let m = 1; m < splitMarkers.length; m += 1) {
            const start = splitMarkers[m]!.lineIdx;
            const end =
              m + 1 < splitMarkers.length
                ? splitMarkers[m + 1]!.lineIdx
                : lines.length;
            const block = lines.slice(start, end).join('\n').trim();
            if (block.length > 0) {
              rawBuckets.push({
                title: splitMarkers[m]!.heading,
                content: block,
              });
            }
          }
        } else {
          rawBuckets.push({
            title: `${baseTitle} · 导语`,
            content: preamble,
          });
          for (let m = 0; m < splitMarkers.length; m += 1) {
            const start = splitMarkers[m]!.lineIdx;
            const end =
              m + 1 < splitMarkers.length
                ? splitMarkers[m + 1]!.lineIdx
                : lines.length;
            const block = lines.slice(start, end).join('\n').trim();
            if (block.length > 0) {
              rawBuckets.push({
                title: splitMarkers[m]!.heading,
                content: block,
              });
            }
          }
        }
      }
    }

    if (rawBuckets.length === 0) {
      for (let m = 0; m < splitMarkers.length; m += 1) {
        const start = splitMarkers[m]!.lineIdx;
        const end =
          m + 1 < splitMarkers.length
            ? splitMarkers[m + 1]!.lineIdx
            : lines.length;
        const block = lines.slice(start, end).join('\n').trim();
        if (block.length > 0) {
          rawBuckets.push({
            title: splitMarkers[m]!.heading,
            content: block,
          });
        }
      }
    }
  } else {
    const singleTitle = strongHeadingIndices[0]?.heading ?? baseTitle;
    rawBuckets.push({
      title: singleTitle,
      content: normalized,
    });
  }

  // 对超过 maxCharsPerSection 的章节按段落/句子二次细分，保证完整不截断
  const sections: DocumentSection[] = [];
  for (const bucket of rawBuckets) {
    const pieces = splitOversizedTextPreservingAll(bucket.content, safeMax);
    pieces.forEach((piece, pieceIdx) => {
      const sectionTitle =
        pieces.length > 1
          ? truncateText(
              `${bucket.title}（${pieceIdx + 1}/${pieces.length}）`,
              180
            )
          : truncateText(bucket.title, 180);
      sections.push({
        sectionIndex: sections.length,
        sectionTitle,
        rawSourceText: piece,
        contentHash: computeContentHash(piece),
      });
    });
  }

  return sections;
}

// ---------------------------------------------------------------------------
// 2. 中文 N-gram + 多字段加权本地检索引擎（含 rawSourceText & sectionTitle）
// ---------------------------------------------------------------------------

const CHINESE_STOP_CHARS = new Set([
  '的',
  '了',
  '吗',
  '呢',
  '吧',
  '啊',
  '呀',
  '哦',
  '嗯',
  '我',
  '你',
  '他',
  '她',
  '它',
  '们',
  '是',
  '在',
  '有',
  '就',
  '都',
  '很',
  '也',
  '这',
  '那',
  '和',
  '与',
  '跟',
  '让',
  '把',
  '被',
  '给',
  '到',
  '去',
  '来',
  '会',
  '要',
  '个',
  '一',
  '下',
  '上',
  '里',
  '中',
  '为',
  '对',
  '么',
]);

interface QueryTokens {
  normalizedPhrase: string;
  alphaWords: string[];
  trigrams: string[];
  bigrams: string[];
  meaningfulUnigrams: string[];
}

function normalizeForSearch(text: string): string {
  return text.toLowerCase().replace(/\s+/g, ' ').trim();
}

function tokenizeQuery(query: string): QueryTokens {
  const normalizedPhrase = normalizeForSearch(query);
  const alphaWords = Array.from(
    new Set(normalizedPhrase.match(/[a-z0-9]{2,}/g) ?? [])
  );

  const cjkRuns = normalizedPhrase.match(/[\u4e00-\u9fff]+/g) ?? [];
  const trigramsSet = new Set<string>();
  const bigramsSet = new Set<string>();
  const unigramsSet = new Set<string>();

  for (const run of cjkRuns) {
    for (let i = 0; i < run.length; i += 1) {
      const ch = run[i]!;
      if (!CHINESE_STOP_CHARS.has(ch)) {
        unigramsSet.add(ch);
      }
      if (i + 2 <= run.length) {
        const bg = run.slice(i, i + 2);
        if (
          !CHINESE_STOP_CHARS.has(bg[0]!) ||
          !CHINESE_STOP_CHARS.has(bg[1]!)
        ) {
          bigramsSet.add(bg);
        }
      }
      if (i + 3 <= run.length) {
        trigramsSet.add(run.slice(i, i + 3));
      }
    }
  }

  return {
    normalizedPhrase,
    alphaWords,
    trigrams: Array.from(trigramsSet),
    bigrams: Array.from(bigramsSet),
    meaningfulUnigrams: Array.from(unigramsSet),
  };
}

interface WeightedField {
  name: string;
  weight: number;
  getText: (item: KnowledgeItem) => string;
}

const SEARCH_FIELDS: readonly WeightedField[] = [
  { name: 'title', weight: 5.0, getText: (item) => item.title },
  { name: 'mantra', weight: 4.0, getText: (item) => item.mantra },
  {
    name: 'sectionTitle',
    weight: 3.8,
    getText: (item) => item.sectionTitle ?? '',
  },
  { name: 'summary', weight: 3.0, getText: (item) => item.summary },
  { name: 'userNote', weight: 2.8, getText: (item) => item.userNote },
  {
    name: 'rawSourceText',
    weight: 2.2,
    getText: (item) => readingPracticeText(item.rawSourceText),
  },
  { name: 'coreMechanism', weight: 2.0, getText: (item) => item.coreMechanism },
  {
    name: 'exampleDialogue',
    weight: 1.5,
    getText: (item) => item.exampleDialogue,
  },
  { name: 'commonPitfall', weight: 1.5, getText: (item) => item.commonPitfall },
  { name: 'sourceLabel', weight: 1.0, getText: (item) => item.sourceLabel },
];

/**
 * 纯同步本地知识库检索：基于中文 N-gram / 英文词元 + 标题/口诀/章节名/摘要/批注/完整原文加权打分。
 * 第 3 参数同时兼容数字 `topK` 与选项对象 `{ limit }`。
 */
export function searchKnowledge(
  items: readonly KnowledgeItem[],
  query: string,
  topKOrOptions: number | SearchKnowledgeOptions = 3
): KnowledgeSearchHit[] {
  const rawLimit =
    typeof topKOrOptions === 'number'
      ? topKOrOptions
      : (topKOrOptions.limit ?? 3);
  const limit = Math.max(0, Math.floor(rawLimit));
  if (limit === 0 || items.length === 0) {
    return [];
  }

  const tokens = tokenizeQuery(query);
  if (
    tokens.normalizedPhrase.length === 0 ||
    (tokens.alphaWords.length === 0 &&
      tokens.bigrams.length === 0 &&
      tokens.meaningfulUnigrams.length === 0)
  ) {
    return [];
  }

  const hits: KnowledgeSearchHit[] = [];

  for (const item of items) {
    let totalScore = 0;
    const matchedFields: string[] = [];
    const matchedStrongTerms = new Set<string>();
    const matchedUnigrams = new Set<string>();

    for (const field of SEARCH_FIELDS) {
      const text = normalizeForSearch(field.getText(item));
      if (text.length === 0) continue;

      let fieldScore = 0;

      // 完整短语命中（长度 >= 2 时给高额加权）
      if (
        tokens.normalizedPhrase.length >= 2 &&
        text.includes(tokens.normalizedPhrase)
      ) {
        fieldScore += 3.5 * field.weight;
        matchedStrongTerms.add(`phrase:${tokens.normalizedPhrase}`);
      }

      // 英文/数字词元（如 PREP / NVC）
      for (const word of tokens.alphaWords) {
        if (text.includes(word)) {
          fieldScore += 2.5 * field.weight;
          matchedStrongTerms.add(`word:${word}`);
        }
      }

      // 中文 3-gram
      for (const tg of tokens.trigrams) {
        if (text.includes(tg)) {
          fieldScore += 2.2 * field.weight;
          matchedStrongTerms.add(`3g:${tg}`);
        }
      }

      // 中文 2-gram
      for (const bg of tokens.bigrams) {
        if (text.includes(bg)) {
          fieldScore += 1.4 * field.weight;
          matchedStrongTerms.add(`2g:${bg}`);
        }
      }

      // 有意义中文单字
      for (const ug of tokens.meaningfulUnigrams) {
        if (text.includes(ug)) {
          fieldScore += 0.35 * field.weight;
          matchedUnigrams.add(ug);
        }
      }

      if (fieldScore > 0) {
        totalScore += fieldScore;
        matchedFields.push(field.name);
      }
    }

    // 过滤低相关噪点：若无强词元命中，则单字命中率需达到阈值（且长查询至少命中 2 个不同有意义汉字）
    const hasStrongMatch = matchedStrongTerms.size > 0;
    const unigramCoverage =
      tokens.meaningfulUnigrams.length > 0
        ? matchedUnigrams.size / tokens.meaningfulUnigrams.length
        : 0;
    const passesUnigramGate =
      tokens.meaningfulUnigrams.length === 1
        ? matchedUnigrams.size === 1
        : matchedUnigrams.size >= 2 && unigramCoverage >= 0.5;

    if (totalScore > 0 && (hasStrongMatch || passesUnigramGate)) {
      hits.push({
        item,
        score: Math.round(totalScore * 100) / 100,
        matchedFields,
      });
    }
  }

  hits.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (a.item.bookmarked !== b.item.bookmarked) {
      return a.item.bookmarked ? -1 : 1;
    }
    return a.item.id.localeCompare(b.item.id);
  });

  return hits.slice(0, limit);
}

// ---------------------------------------------------------------------------
// 3. 掌握度状态机与艾宾浩斯遗忘曲线排期
// ---------------------------------------------------------------------------

type ReviewTiming = Pick<KnowledgeItem, 'mastery' | 'nextReviewAt'>;

/** 同一次扫描只校验一次相同的日期。固定宽度的合法 YYYY-MM-DD 可直接按字典序比较。 */
export function createReviewDueCheck(today: LocalDateString) {
  parseLocalDateToEpochDay(today);
  const validDates = new Set([today]);
  return (item: ReviewTiming) => {
    const date = item.nextReviewAt;
    if (item.mastery === 'new' || date === null) return false;
    if (!validDates.has(date)) {
      parseLocalDateToEpochDay(date);
      validDates.add(date);
    }
    return date <= today;
  };
}

/** 判断知识条目在指定本地日期是否真正到期（绝不把 new 卡片视为到期复习）。 */
export function isDueForReview(
  item: ReviewTiming,
  todayDate: LocalDateString
): boolean {
  return createReviewDueCheck(todayDate)(item);
}

/** 排期以知识条目的最新状态为准。推荐队列只改变到期项的优先级。 */
export function buildReviewSchedule<T extends Pick<KnowledgeItem, 'id' | 'mastery' | 'nextReviewAt'>>(
  items: readonly T[],
  today: LocalDateString,
  priorityIds: readonly string[] = []
): { due: T[]; upcoming: T[] } {
  const priorities = new Map(priorityIds.map((id, index) => [id, index]));
  const due: T[] = [];
  const upcoming: T[] = [];
  const isDue = createReviewDueCheck(today);
  for (const item of items) {
    if (item.mastery === 'new' || item.nextReviewAt === null) continue;
    (isDue(item) ? due : upcoming).push(item);
  }
  const byDate = (a: T, b: T) =>
    a.nextReviewAt === b.nextReviewAt ? 0 : a.nextReviewAt! < b.nextReviewAt! ? -1 : 1;
  due.sort((a, b) =>
    (priorities.get(a.id) ?? priorityIds.length) - (priorities.get(b.id) ?? priorityIds.length) || byDate(a, b)
  );
  upcoming.sort(byDate);
  return { due, upcoming };
}

/** 计算知识条目在指定本地日期下的有效掌握度（到期自动视为 'review'）。 */
export function getEffectiveMastery(
  item: Pick<KnowledgeItem, 'mastery' | 'nextReviewAt'>,
  todayDate: LocalDateString
): MasteryLevel {
  if (item.mastery !== 'new' && isDueForReview(item, todayDate)) {
    return 'review';
  }
  return item.mastery;
}

/**
 * 推进知识掌握度状态机并按艾宾浩斯间隔排定下次复习日期：
 * - `read`: `new -> learning`（+1 天）；已在 learning/review/mastered 则保持状态（缺复习日时补 +1 天）。
 * - `quiz_fail`: 回到 `learning`（+1 天），reviewCount 归零。
 * - `quiz_pass`: 跃迁至 `mastered`，reviewCount + 1，间隔按 3d -> 7d -> 14d -> 30d 递增，并记录 lastReviewedDate = todayDate。
 */
export function advanceMastery(
  item: KnowledgeItem,
  outcome: MasteryOutcome,
  todayDate: LocalDateString
): KnowledgeItem {
  parseLocalDateToEpochDay(todayDate);

  switch (outcome) {
    case 'read': {
      if (item.mastery === 'new') {
        return {
          ...item,
          mastery: 'learning',
          nextReviewAt: addDaysToLocalDate(todayDate, REVIEW_INTERVAL_DAYS[0]),
        };
      }
      if (item.mastery === 'learning' && item.nextReviewAt === null) {
        return {
          ...item,
          nextReviewAt: addDaysToLocalDate(todayDate, REVIEW_INTERVAL_DAYS[0]),
        };
      }
      return { ...item };
    }

    case 'quiz_fail': {
      return {
        ...item,
        mastery: 'learning',
        reviewCount: 0,
        nextReviewAt: addDaysToLocalDate(todayDate, REVIEW_INTERVAL_DAYS[0]),
      };
    }

    case 'quiz_pass': {
      const nextReviewCount = item.reviewCount + 1;
      const intervalIdx = Math.min(
        nextReviewCount - 1,
        PASS_INTERVAL_DAYS.length - 1
      );
      const intervalDays = PASS_INTERVAL_DAYS[intervalIdx]!;
      return {
        ...item,
        mastery: 'mastered',
        reviewCount: nextReviewCount,
        nextReviewAt: addDaysToLocalDate(todayDate, intervalDays),
        lastReviewedDate: todayDate,
      };
    }
  }
}

// ---------------------------------------------------------------------------
// 4. 统一智能随机学习队列（零漏卡牌堆轮播 + 近 3 天去重 + 当天刷新稳定）
// ---------------------------------------------------------------------------

/** 持久化在 recentRecommendedHistory 中的牌堆专用元键（采用合法日期哨兵以兼容 LocalDateSchema 校验） */
export const DECK_ORDER_HISTORY_KEY: LocalDateString = '1970-01-01';
export const DECK_SEEN_HISTORY_KEY: LocalDateString = '1970-01-02';
export const DECK_META_HISTORY_KEY: LocalDateString = '1970-01-03';

const LEGACY_DECK_ORDER_KEY = '__deck_order__';
const LEGACY_DECK_SEEN_KEY = '__deck_seen__';

export function isDeckHistoryMetaKey(key: string): boolean {
  return (
    key === DECK_ORDER_HISTORY_KEY ||
    key === DECK_SEEN_HISTORY_KEY ||
    key === DECK_META_HISTORY_KEY ||
    key === LEGACY_DECK_ORDER_KEY ||
    key === LEGACY_DECK_SEEN_KEY
  );
}

export interface DailyStudyDeckState {
  deckOrder: string[];
  deckSeen: string[];
  round: number;
  date: LocalDateString;
  currentId: string;
  seed: number;
}

export interface ResolveDailyStudyQueueResult {
  queue: DailyStudyRecommendation[];
  deckState: DailyStudyDeckState | null;
}

function collectPastRecommendedIds(
  history: Record<string, string[]> | undefined,
  todayDate: LocalDateString,
  lookbackDays: number
): Set<string> {
  const excluded = new Set<string>();
  if (!history || lookbackDays <= 0) {
    return excluded;
  }
  for (const [dateKey, ids] of Object.entries(history)) {
    if (
      isDeckHistoryMetaKey(dateKey) ||
      !LOCAL_DATE_REGEX.test(dateKey) ||
      !Array.isArray(ids)
    ) {
      continue;
    }
    try {
      const daysAgo = diffLocalDays(dateKey, todayDate);
      // 仅排除过去 1..lookbackDays 天推荐过的卡片；不排除当天（today）以保证当天刷新稳定
      if (daysAgo >= 1 && daysAgo <= lookbackDays) {
        for (const id of ids) {
          if (typeof id === 'string' && id.trim().length > 0) {
            excluded.add(id.trim());
          }
        }
      }
    } catch {
      // 忽略非法历史日期键
    }
  }
  return excluded;
}

/**
 * 收集近 lookbackDays 天内（含当天，daysAgo ∈ [0, lookbackDays]）每张卡片最近一次展示距今的天数。
 * 同一卡片若多天出现，取最小 daysAgo（即最近一次展示时间）。
 */
function collectRecentLastShownDaysAgo(
  history: Record<string, string[]> | undefined,
  todayDate: LocalDateString,
  lookbackDays: number
): Map<string, number> {
  const lastShownDaysAgo = new Map<string, number>();
  if (!history || lookbackDays < 0) {
    return lastShownDaysAgo;
  }
  for (const [dateKey, ids] of Object.entries(history)) {
    if (
      isDeckHistoryMetaKey(dateKey) ||
      !LOCAL_DATE_REGEX.test(dateKey) ||
      !Array.isArray(ids)
    ) {
      continue;
    }
    try {
      const daysAgo = diffLocalDays(dateKey, todayDate);
      if (daysAgo >= 0 && daysAgo <= lookbackDays) {
        for (const id of ids) {
          if (typeof id === 'string') {
            const trimmed = id.trim();
            if (trimmed.length > 0) {
              const prev = lastShownDaysAgo.get(trimmed);
              if (prev === undefined || daysAgo < prev) {
                lastShownDaysAgo.set(trimmed, daysAgo);
              }
            }
          }
        }
      }
    } catch {
      // 忽略非法历史日期键
    }
  }
  return lastShownDaysAgo;
}

function rankDimensionsByWeakness(
  dimensionXp?: DimensionXpTotals,
  radarScores?: RadarScores
): Dimension[] {
  if (dimensionXp) {
    return [...DIMENSIONS].sort((a, b) => {
      const xpDiff = dimensionXp[a] - dimensionXp[b];
      if (xpDiff !== 0) return xpDiff;
      if (radarScores) {
        const scoreDiff = radarScores[a] - radarScores[b];
        if (scoreDiff !== 0) return scoreDiff;
      }
      return DIMENSIONS.indexOf(a) - DIMENSIONS.indexOf(b);
    });
  }
  if (radarScores) {
    return getWeakestDimensions(radarScores, DIMENSIONS.length);
  }
  return [...DIMENSIONS];
}

function getDimensionMetricValue(
  dim: Dimension,
  dimensionXp?: DimensionXpTotals,
  radarScores?: RadarScores
): number {
  if (dimensionXp) return dimensionXp[dim];
  if (radarScores) return radarScores[dim];
  return 0;
}

function parseStoredDeckMeta(metaEntries: readonly string[] | undefined): {
  round: number;
  date: LocalDateString | null;
  currentId: string | null;
  seed: number;
} {
  let round = 0;
  let date: LocalDateString | null = null;
  let currentId: string | null = null;
  let seed = 0;

  if (!Array.isArray(metaEntries)) {
    return { round, date, currentId, seed };
  }

  for (const entry of metaEntries) {
    if (typeof entry !== 'string') continue;
    if (entry.startsWith('round:')) {
      const parsed = Number.parseInt(entry.slice('round:'.length), 10);
      if (Number.isInteger(parsed) && parsed >= 0) round = parsed;
    } else if (entry.startsWith('date:')) {
      const val = entry.slice('date:'.length).trim();
      if (LOCAL_DATE_REGEX.test(val)) date = val;
    } else if (entry.startsWith('current:')) {
      const val = entry.slice('current:'.length).trim();
      if (val.length > 0) currentId = val;
    } else if (entry.startsWith('seed:')) {
      const parsed = Number.parseInt(entry.slice('seed:'.length), 10);
      if (Number.isInteger(parsed) && parsed >= 0) seed = parsed;
    }
  }

  return { round, date, currentId, seed };
}

export function serializeDeckMeta(state: DailyStudyDeckState): string[] {
  return [
    `round:${Math.max(0, Math.floor(state.round))}`,
    `date:${state.date}`,
    `current:${state.currentId}`,
    `seed:${Math.max(0, Math.floor(state.seed))}`,
  ];
}

/**
 * 统一今日学习队列（含零漏卡牌堆轮播状态）：
 * - 固定本轮完整未学牌堆顺序 + 已看 ID 集合（Zero-Skip Deck Cycle），确保 N 张未学卡完整轮播 1 轮（12/12 或 3/3）绝不漏卡；
 * - 仅当本轮全部未学卡均已出现过 1 次后，才清空 seen 并重新洗牌进入下一轮（且避免轮次交界处连出同卡）；
 * - 同一天刷新页面（shuffleSeed === 0 且无排除）保持当前推荐位稳定；
 * - 槽位 2 到期复习独立调度，完全不受新知牌堆影响。
 */
export function resolveDailyStudyQueueWithDeckState(
  options: BuildDailyStudyQueueOptions
): ResolveDailyStudyQueueResult {
  const {
    items,
    dimensionXp,
    todayDate,
    recentRecommendedHistory,
    shuffleSeed = 0,
    excludeNewIds = [],
    excludeDueIds = [],
    forceAdvance,
  } = options;
  const isDue = createReviewDueCheck(todayDate);

  if (items.length === 0) {
    return { queue: [], deckState: null };
  }

  const effectiveRadar: RadarScores =
    options.radarScores ??
    (dimensionXp
      ? computeRadarScores(dimensionXp)
      : {
          sunshine: 0,
          expression: 0,
          empathy: 0,
          cognition: 0,
          charm: 0,
          care: 0,
        });

  const rankedDims = rankDimensionsByWeakness(dimensionXp, effectiveRadar);
  const weakestTwo = new Set(rankedDims.slice(0, 2));
  const dimRank = new Map<Dimension, number>(
    rankedDims.map((d, idx) => [d, idx])
  );
  const normalizedSeed = Math.max(0, Math.floor(shuffleSeed));
  const explicitExclude = new Set(
    excludeNewIds.filter((id) => typeof id === 'string' && id.trim().length > 0)
  );

  const queue: DailyStudyRecommendation[] = [];
  let deckState: DailyStudyDeckState | null = null;

  // 槽位 1：零漏卡牌堆轮播新知推荐
  const allNewItems = items.filter((item) => item.mastery === 'new');
  if (allNewItems.length > 0) {
    const allNewById = new Map<string, KnowledgeItem>(
      allNewItems.map((item) => [item.id, item])
    );

    const sortCandidates = (
      list: readonly KnowledgeItem[],
      byDimensionTier: boolean,
      salt = `${todayDate}|new`
    ): KnowledgeItem[] =>
      [...list].sort((a, b) => {
        if (byDimensionTier) {
          const metricDiff =
            getDimensionMetricValue(a.dimension, dimensionXp, effectiveRadar) -
            getDimensionMetricValue(b.dimension, dimensionXp, effectiveRadar);
          if (metricDiff !== 0) return metricDiff;
        }
        const hashA = fnv1aHash32(`${salt}|${a.id}`);
        const hashB = fnv1aHash32(`${salt}|${b.id}`);
        if (hashA !== hashB) return hashA - hashB;
        return a.id.localeCompare(b.id);
      });

    const buildFullDeckIds = (salt: string): string[] =>
      sortCandidates(allNewItems, true, salt).map((item) => item.id);

    const storedOrderRaw =
      recentRecommendedHistory?.[DECK_ORDER_HISTORY_KEY] ??
      recentRecommendedHistory?.[LEGACY_DECK_ORDER_KEY];
    const storedSeenRaw =
      recentRecommendedHistory?.[DECK_SEEN_HISTORY_KEY] ??
      recentRecommendedHistory?.[LEGACY_DECK_SEEN_KEY];
    const storedMetaRaw = recentRecommendedHistory?.[DECK_META_HISTORY_KEY];
    const parsedMeta = parseStoredDeckMeta(storedMetaRaw);

    const hasStoredDeck =
      (Array.isArray(storedOrderRaw) && storedOrderRaw.length > 0) ||
      (Array.isArray(storedSeenRaw) && storedSeenRaw.length > 0) ||
      (Array.isArray(storedMetaRaw) && storedMetaRaw.length > 0);

    let pickedNew: KnowledgeItem;

    if (hasStoredDeck) {
      // 1. 校准持久化牌堆顺序（保留现存未学卡顺序，把新导入的未学卡按薄弱度补入牌堆）
      const reconciledOrder: string[] = [];
      const orderSet = new Set<string>();
      if (Array.isArray(storedOrderRaw)) {
        for (const id of storedOrderRaw) {
          if (allNewById.has(id) && !orderSet.has(id)) {
            orderSet.add(id);
            reconciledOrder.push(id);
          }
        }
      }
      const missingNew = allNewItems.filter((item) => !orderSet.has(item.id));
      if (missingNew.length > 0) {
        const missingSalt = `${parsedMeta.date ?? todayDate}|r${parsedMeta.round}|new`;
        for (const item of sortCandidates(missingNew, true, missingSalt)) {
          orderSet.add(item.id);
          reconciledOrder.push(item.id);
        }
      }

      // 2. 校准本轮已看集合
      const seenList: string[] = [];
      const seenSet = new Set<string>();
      if (Array.isArray(storedSeenRaw)) {
        for (const id of storedSeenRaw) {
          if (allNewById.has(id) && !seenSet.has(id)) {
            seenSet.add(id);
            seenList.push(id);
          }
        }
      }

      const hasValidTodayCurrent =
        parsedMeta.date === todayDate &&
        parsedMeta.currentId !== null &&
        allNewById.has(parsedMeta.currentId);

      const wantsExplicitAdvance =
        forceAdvance === true ||
        (forceAdvance !== false &&
          (explicitExclude.has(parsedMeta.currentId ?? '') ||
            (normalizedSeed > 0 && normalizedSeed !== parsedMeta.seed)));

      const isSameDayStableRefresh =
        hasValidTodayCurrent && !wantsExplicitAdvance;

      if (isSameDayStableRefresh) {
        const stableId = parsedMeta.currentId!;
        pickedNew = allNewById.get(stableId)!;
        const nextSeen = seenSet.has(stableId)
          ? seenList
          : [...seenList, stableId];
        deckState = {
          deckOrder: reconciledOrder,
          deckSeen: nextSeen,
          round: parsedMeta.round,
          date: todayDate,
          currentId: stableId,
          seed: parsedMeta.seed,
        };
      } else {
        const unseen = reconciledOrder.filter(
          (id) =>
            !seenSet.has(id) &&
            !explicitExclude.has(id) &&
            id !== parsedMeta.currentId
        );

        const nextSeed =
          forceAdvance === true
            ? normalizedSeed > 0
              ? normalizedSeed
              : parsedMeta.seed + 1
            : normalizedSeed;

        if (unseen.length > 0) {
          let offset = 0;
          if (
            forceAdvance !== true &&
            normalizedSeed > 0 &&
            parsedMeta.date === todayDate &&
            normalizedSeed > parsedMeta.seed
          ) {
            const delta = normalizedSeed - parsedMeta.seed;
            offset = (delta - 1) % unseen.length;
          }
          const pickedId = unseen[offset]!;
          pickedNew = allNewById.get(pickedId)!;
          deckState = {
            deckOrder: reconciledOrder,
            deckSeen: [...seenList, pickedId],
            round: parsedMeta.round,
            date: todayDate,
            currentId: pickedId,
            seed: nextSeed,
          };
        } else {
          // 本轮所有未学卡已完整出现 1 轮 -> 清空 seen 并重新洗牌开启下一轮；
          // 跨轮洗牌保留近 3 天去重：优先将近 3 天未展示过的卡片排在新一轮最前，
          // 若全部卡片都在近 3 天出现过，则按最早展示时间优先排序，且首张避开上一张与显式排除卡。
          const nextRound = parsedMeta.round + 1;
          const freshOrder = buildFullDeckIds(`${todayDate}|r${nextRound}|new`);
          const freshIndex = new Map<string, number>(
            freshOrder.map((id, idx) => [id, idx])
          );
          const recentLastShownDaysAgo = collectRecentLastShownDaysAgo(
            recentRecommendedHistory,
            todayDate,
            3
          );

          const notShownInRecent3Days: string[] = [];
          const shownInRecent3Days: string[] = [];
          for (const id of freshOrder) {
            if (recentLastShownDaysAgo.has(id)) {
              shownInRecent3Days.push(id);
            } else {
              notShownInRecent3Days.push(id);
            }
          }

          shownInRecent3Days.sort((a, b) => {
            const daysAgoDiff =
              (recentLastShownDaysAgo.get(b) ?? 0) -
              (recentLastShownDaysAgo.get(a) ?? 0);
            if (daysAgoDiff !== 0) return daysAgoDiff;
            return (freshIndex.get(a) ?? 0) - (freshIndex.get(b) ?? 0);
          });

          const prioritizedOrder = [
            ...notShownInRecent3Days,
            ...shownInRecent3Days,
          ];

          const avoidSet = new Set<string>(explicitExclude);
          if (parsedMeta.currentId) {
            avoidSet.add(parsedMeta.currentId);
          }

          let rotatedOrder = prioritizedOrder;
          if (
            prioritizedOrder.length > 1 &&
            avoidSet.has(prioritizedOrder[0]!)
          ) {
            const firstDifferentIdx = prioritizedOrder.findIndex(
              (id) => !avoidSet.has(id)
            );
            if (firstDifferentIdx > 0) {
              rotatedOrder = [
                prioritizedOrder[firstDifferentIdx]!,
                ...prioritizedOrder.slice(0, firstDifferentIdx),
                ...prioritizedOrder.slice(firstDifferentIdx + 1),
              ];
            }
          }

          const pickedId = rotatedOrder[0]!;
          pickedNew = allNewById.get(pickedId)!;
          deckState = {
            deckOrder: rotatedOrder,
            deckSeen: [pickedId],
            round: nextRound,
            date: todayDate,
            currentId: pickedId,
            seed: nextSeed,
          };
        }
      }
    } else {
      // 无持久化牌堆元信息：首次初始化或纯函数无状态调用
      const fullDeckIds = buildFullDeckIds(`${todayDate}|new`);

      if (normalizedSeed === 0 && forceAdvance !== true) {
        // 按维度薄弱度分档并保留近 3 天排除窗口与跨维度扩展语义
        const metricTiers = Array.from(
          new Set(
            allNewItems.map((item) =>
              getDimensionMetricValue(
                item.dimension,
                dimensionXp,
                effectiveRadar
              )
            )
          )
        ).sort((a, b) => a - b);

        const tieredPools = metricTiers.map((metric) =>
          allNewItems.filter(
            (item) =>
              getDimensionMetricValue(
                item.dimension,
                dimensionXp,
                effectiveRadar
              ) === metric
          )
        );

        let selectedCandidates: KnowledgeItem[] = [];
        for (const windowDays of [3, 2, 1, 0]) {
          const recentIds = collectPastRecommendedIds(
            recentRecommendedHistory,
            todayDate,
            windowDays
          );
          for (const tierPool of tieredPools) {
            const filteredTier = tierPool.filter(
              (item) => !recentIds.has(item.id) && !explicitExclude.has(item.id)
            );
            if (filteredTier.length > 0) {
              selectedCandidates = filteredTier;
              break;
            }
          }
          if (selectedCandidates.length > 0) break;
        }

        if (selectedCandidates.length === 0) {
          const withoutExplicit = allNewItems.filter(
            (item) => !explicitExclude.has(item.id)
          );
          selectedCandidates =
            withoutExplicit.length > 0 ? withoutExplicit : [...allNewItems];
        }

        const orderedSelected = sortCandidates(
          selectedCandidates,
          false,
          `${todayDate}|new`
        );
        pickedNew = orderedSelected[0]!;

        // 将首推卡片置于本轮完整牌堆首位，其余未学卡按完整牌堆顺序紧随其后（绝不丢卡）
        const initialOrder = [
          pickedNew.id,
          ...fullDeckIds.filter((id) => id !== pickedNew.id),
        ];
        deckState = {
          deckOrder: initialOrder,
          deckSeen: [pickedNew.id],
          round: 0,
          date: todayDate,
          currentId: pickedNew.id,
          seed: 0,
        };
      } else {
        // 纯无状态「换一篇」：绝不因 excludeNewIds 缩小候选数组再取余，固定完整牌堆按 seed 轮播覆盖 100% 卡片
        const recent3 = collectPastRecommendedIds(
          recentRecommendedHistory,
          todayDate,
          3
        );
        const nonRecentIds = fullDeckIds.filter((id) => !recent3.has(id));
        const recentIdsOrdered = fullDeckIds.filter((id) => recent3.has(id));
        const statelessDeck = [...nonRecentIds, ...recentIdsOrdered];

        const effectiveSeed = normalizedSeed > 0 ? normalizedSeed : 1;
        let pickedIdx = effectiveSeed % statelessDeck.length;
        if (
          statelessDeck.length > 1 &&
          explicitExclude.has(statelessDeck[pickedIdx]!)
        ) {
          for (let step = 1; step < statelessDeck.length; step += 1) {
            const candidateIdx = (pickedIdx + step) % statelessDeck.length;
            if (!explicitExclude.has(statelessDeck[candidateIdx]!)) {
              pickedIdx = candidateIdx;
              break;
            }
          }
        }

        const pickedId = statelessDeck[pickedIdx]!;
        pickedNew = allNewById.get(pickedId)!;
        deckState = {
          deckOrder: statelessDeck,
          deckSeen: [pickedId],
          round: 0,
          date: todayDate,
          currentId: pickedId,
          seed: effectiveSeed,
        };
      }
    }

    const dimLabel = DIMENSION_META[pickedNew.dimension].label;
    const score = effectiveRadar[pickedNew.dimension];
    const reason = weakestTwo.has(pickedNew.dimension)
      ? `你的「${dimLabel}」当前处于偏弱维度（${score}分），今日为你精选这条新知`
      : `按成长节奏为你智能推荐「${dimLabel}」新知精读`;

    queue.push({
      item: pickedNew,
      kind: 'new',
      reason,
    });
  }

  // 槽位 2：仅选真正到期的复习项（mastery !== 'new' && nextReviewAt !== null && nextReviewAt <= todayDate）
  // 完全独立于新知牌堆调度
  // 只取一张，无需对整个到期队列排序。未展示的卡优先，轮完后选上次展示最早的。
  const lastSeenIndex = new Map<string, number>();
  excludeDueIds.forEach((raw, idx) => {
    const id = typeof raw === 'string' ? raw.trim() : '';
    if (id) lastSeenIndex.set(id, idx);
  });
  const compareDue = (a: KnowledgeItem, b: KnowledgeItem) => {
    if (a.nextReviewAt !== b.nextReviewAt) return a.nextReviewAt! < b.nextReviewAt! ? -1 : 1;
    const rankDiff = (dimRank.get(a.dimension) ?? 99) - (dimRank.get(b.dimension) ?? 99);
    return rankDiff || a.id.localeCompare(b.id);
  };
  let pickedReview: KnowledgeItem | undefined;
  let pickedSeen = -1;
  for (const item of items) {
    if (!isDue(item)) continue;
    const seen = lastSeenIndex.get(item.id) ?? -1;
    if (!pickedReview || seen < pickedSeen || (seen === pickedSeen && compareDue(item, pickedReview) < 0)) {
      pickedReview = item;
      pickedSeen = seen;
    }
  }
  if (pickedReview) {
    const dimLabel = DIMENSION_META[pickedReview.dimension].label;
    const overdueDays = pickedReview.nextReviewAt
      ? diffLocalDays(pickedReview.nextReviewAt, todayDate)
      : 0;
    const reason =
      overdueDays > 0
        ? `已超复习期 ${overdueDays} 天，趁记忆尚在及时巩固「${dimLabel}」`
        : `今日到达艾宾浩斯复习节点，建议巩固「${dimLabel}」要点`;

    queue.push({
      item: pickedReview,
      kind: 'review',
      reason,
    });
  }

  return { queue, deckState };
}

export const resolveDailyStudyQueue = resolveDailyStudyQueueWithDeckState;

/**
 * 统一今日学习队列（首页与知识页共用）：
 * - 最多返回 1 条新知（零漏卡牌堆轮播 + 智能弱项匹配 + 当天刷新稳定 + shuffleSeed 换一篇）；
 * - 最多返回 1 条真正到期的复习（mastery !== 'new' && nextReviewAt !== null && nextReviewAt <= todayDate）；
 * - 无到期复习时绝不把未学卡片（new）误标为 review。
 */
export function buildDailyStudyQueue(
  options: BuildDailyStudyQueueOptions
): DailyStudyRecommendation[] {
  return resolveDailyStudyQueueWithDeckState(options).queue;
}

/**
 * 向后兼容入口：委托统一队列函数 `buildDailyStudyQueue`。
 */
export function pickDailyStudyQueue(
  items: readonly KnowledgeItem[],
  radarScores: RadarScores,
  todayDate: LocalDateString
): DailyStudyRecommendation[] {
  return buildDailyStudyQueue({
    items,
    radarScores,
    todayDate,
  });
}

// ---------------------------------------------------------------------------
// 5. 离线防作弊开放题真实掌握度评分（严禁按字符长度放行）
// ---------------------------------------------------------------------------

const GENERIC_ZH_STOP_BIGRAMS = new Set([
  '可以',
  '就是',
  '一个',
  '这个',
  '那个',
  '自己',
  '对方',
  '时候',
  '如果',
  '因为',
  '所以',
  '我们',
  '你们',
  '他们',
  '觉得',
  '应该',
  '需要',
  '一些',
  '什么',
  '怎么',
  '这样',
  '那样',
  '没有',
  '不是',
  '还是',
  '或者',
  '然后',
  '其实',
  '但是',
  '而且',
  '非常',
  '特别',
  '真的',
  '一定',
  '一下',
  '这种',
  '那种',
  '今天',
  '明天',
  '现在',
  '大家',
  '比较',
  '时候',
  '方面',
]);

function computeShannonEntropy(text: string): number {
  if (text.length === 0) return 0;
  const counts = new Map<string, number>();
  for (const ch of text) {
    counts.set(ch, (counts.get(ch) ?? 0) + 1);
  }
  let entropy = 0;
  for (const count of counts.values()) {
    const p = count / text.length;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}

function extractDistinctiveFeatures(text: string): {
  zhBigrams: Set<string>;
  alphaWords: Set<string>;
} {
  const normalized = text.toLowerCase();
  const alphaWords = new Set<string>(
    (normalized.match(/[a-z]{2,}/g) ?? []).filter(
      (w) =>
        w !== 'the' &&
        w !== 'and' &&
        w !== 'for' &&
        w !== 'with' &&
        w !== 'that' &&
        w !== 'this'
    )
  );
  const zhBigrams = new Set<string>();
  const cjkRuns = normalized.match(/[\u4e00-\u9fff]+/g) ?? [];
  for (const run of cjkRuns) {
    for (let i = 0; i + 2 <= run.length; i += 1) {
      const bg = run.slice(i, i + 2);
      if (
        !GENERIC_ZH_STOP_BIGRAMS.has(bg) &&
        (!CHINESE_STOP_CHARS.has(bg[0]!) || !CHINESE_STOP_CHARS.has(bg[1]!))
      ) {
        zhBigrams.add(bg);
      }
    }
  }
  return { zhBigrams, alphaWords };
}

function hasInvalidAnswerPattern(
  cleaned: string,
  itemAlphaWords: Set<string>
): string | null {
  if (cleaned.length < 6) {
    return '回答过短，未体现本节核心要点。';
  }

  const nonSpace = cleaned.replace(/\s+/g, '');
  if (nonSpace.length < 6) {
    return '有效文字不足，请结合本节知识点完整作答。';
  }

  const cjkChars = nonSpace.match(/[\u4e00-\u9fff]/g) ?? [];
  const englishWords = cleaned.toLowerCase().match(/[a-z]{2,}/g) ?? [];
  const englishLetterCount = englishWords.reduce((sum, w) => sum + w.length, 0);
  const semanticCharsCount = cjkChars.length + englishLetterCount;

  // 1. 纯数字、纯标点或非语义符号占比过高
  if (cjkChars.length < 4 && englishWords.length < 3) {
    return '检测到当前输入主要为数字、符号或无效短串，未体现本节核心要点。';
  }
  const semanticRatio = semanticCharsCount / nonSpace.length;
  if (semanticRatio < 0.45) {
    return '当前回答包含过多数字或无关符号，未体现有效中文/英文表达。';
  }

  // 2. 重复字符/短串刷屏与低信息熵检测
  const semanticOnly = nonSpace
    .toLowerCase()
    .replace(/[^\u4e00-\u9fffa-z]/g, '');
  const uniqueChars = new Set(semanticOnly).size;
  if (uniqueChars < 4) {
    return '检测到重复字符或极低信息量输入，未体现本节核心要点。';
  }
  if (semanticOnly.length >= 10 && uniqueChars / semanticOnly.length < 0.3) {
    return '检测到大量重复字词，请用真实完整的表达回答本节要点。';
  }
  if (semanticOnly.length >= 8 && computeShannonEntropy(semanticOnly) < 1.8) {
    return '当前输入信息熵过低（疑似重复刷字），未体现本节核心要点。';
  }
  if (/^(.{1,3})\1{3,}$/.test(semanticOnly)) {
    return '检测到机械重复短语，请结合知识点用自然语言作答。';
  }

  // 3. 纯英文键盘乱码过滤（无中文且未命中任何卡片英文术语、无合理空格分词）
  if (cjkChars.length === 0) {
    const hitsItemEnglish = englishWords.some((w) => itemAlphaWords.has(w));
    const spaceSeparated = cleaned.split(/\s+/).filter(Boolean);
    if (!hitsItemEnglish && spaceSeparated.length < 3) {
      return '检测到无意义字母串，未体现本节核心要点。';
    }
  }

  return null;
}

function normalizeSemanticText(text: string): string {
  return text.toLowerCase().replace(/[^\u4e00-\u9fffa-z0-9]/g, '');
}

function buildCharNgrams(text: string, n: number): Map<string, number> {
  const counts = new Map<string, number>();
  if (text.length < n) {
    if (text.length > 0) {
      counts.set(text, 1);
    }
    return counts;
  }
  for (let i = 0; i + n <= text.length; i += 1) {
    const gram = text.slice(i, i + n);
    counts.set(gram, (counts.get(gram) ?? 0) + 1);
  }
  return counts;
}

function computeNgramOverlapStats(
  a: string,
  b: string,
  n = 2
): { dice: number; jaccard: number } {
  if (a.length === 0 || b.length === 0) {
    return { dice: 0, jaccard: 0 };
  }
  const mapA = buildCharNgrams(a, n);
  const mapB = buildCharNgrams(b, n);
  let totalA = 0;
  let totalB = 0;
  let intersection = 0;
  for (const count of mapA.values()) totalA += count;
  for (const count of mapB.values()) totalB += count;
  for (const [gram, countA] of mapA.entries()) {
    const countB = mapB.get(gram);
    if (countB) {
      intersection += Math.min(countA, countB);
    }
  }
  const dice = totalA + totalB > 0 ? (2 * intersection) / (totalA + totalB) : 0;
  const union = totalA + totalB - intersection;
  const jaccard = union > 0 ? intersection / union : 0;
  return { dice, jaccard };
}

function computeLcsLength(a: string, b: string): number {
  const m = Math.min(a.length, 160);
  const n = Math.min(b.length, 160);
  if (m === 0 || n === 0) return 0;
  let prev = new Uint16Array(n + 1);
  let curr = new Uint16Array(n + 1);
  for (let i = 1; i <= m; i += 1) {
    const chA = a.charCodeAt(i - 1);
    for (let j = 1; j <= n; j += 1) {
      if (chA === b.charCodeAt(j - 1)) {
        curr[j] = prev[j - 1]! + 1;
      } else {
        curr[j] = prev[j]! >= curr[j - 1]! ? prev[j]! : curr[j - 1]!;
      }
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
    curr.fill(0);
  }
  return prev[n]!;
}

function computeLongestCommonSubstringLength(a: string, b: string): number {
  const m = Math.min(a.length, 320);
  const n = Math.min(b.length, 600);
  if (m === 0 || n === 0) return 0;
  let prev = new Uint16Array(n + 1);
  let curr = new Uint16Array(n + 1);
  let best = 0;
  for (let i = 1; i <= m; i += 1) {
    const chA = a.charCodeAt(i - 1);
    for (let j = 1; j <= n; j += 1) {
      if (chA === b.charCodeAt(j - 1)) {
        const val = prev[j - 1]! + 1;
        curr[j] = val;
        if (val > best) best = val;
      } else {
        curr[j] = 0;
      }
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
    curr.fill(0);
  }
  return best;
}

function computeMultiSpanCopyRatio(
  answer: string,
  ref: string,
  minSpan = 8
): number {
  const len = answer.length;
  if (len === 0 || ref.length === 0) return 0;
  const effectiveMin = Math.min(minSpan, len, ref.length);
  if (effectiveMin < 4) return 0;
  const covered = new Uint8Array(len);
  for (let i = 0; i + effectiveMin <= len; i += 1) {
    const probe = answer.slice(i, i + effectiveMin);
    if (ref.includes(probe)) {
      let end = i + effectiveMin;
      while (end < len && ref.includes(answer.slice(i, end + 1))) {
        end += 1;
      }
      for (let k = i; k < end; k += 1) {
        covered[k] = 1;
      }
      i = end - 1;
    }
  }
  let count = 0;
  for (let i = 0; i < len; i += 1) {
    count += covered[i]!;
  }
  return count / len;
}

function stripTitleFromText(text: string, title: string): string {
  const trimmedTitle = title.trim();
  if (!trimmedTitle) return text;
  let result = text;
  const variants: string[] = [trimmedTitle];
  const beforeParen = trimmedTitle.split(/[（(]/)[0]?.trim() ?? '';
  if (beforeParen.length >= 4 && beforeParen !== trimmedTitle) {
    variants.push(beforeParen);
  }
  for (const variant of variants) {
    const escaped = variant.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    result = result.replace(new RegExp(escaped, 'gi'), ' ');
  }
  return result.replace(/\s+/g, ' ').trim();
}

function countSemanticUnits(text: string): number {
  const cjk = (text.match(/[\u4e00-\u9fff]/g) ?? []).length;
  const engWords = (text.toLowerCase().match(/[a-z]{2,}/g) ?? []).length;
  return cjk + engWords;
}

function maskSharedSpans(
  normText: string,
  normRefs: readonly string[],
  minSpan = 5
): Uint8Array {
  const len = normText.length;
  const covered = new Uint8Array(len);
  if (len === 0 || normRefs.length === 0) return covered;

  for (const ref of normRefs) {
    if (ref.length < minSpan) continue;
    const effectiveMin = Math.min(minSpan, len, ref.length);
    if (effectiveMin < 4) continue;
    for (let i = 0; i + effectiveMin <= len; i += 1) {
      const probe = normText.slice(i, i + effectiveMin);
      if (ref.includes(probe)) {
        let end = i + effectiveMin;
        while (end < len && ref.includes(normText.slice(i, end + 1))) {
          end += 1;
        }
        for (let k = i; k < end; k += 1) {
          covered[k] = 1;
        }
        i = end - 1;
      }
    }
  }
  return covered;
}

function stripSharedSpansFromNormalized(
  normText: string,
  normRefs: readonly string[],
  minSpan = 5
): { remaining: string; strippedCount: number } {
  const covered = maskSharedSpans(normText, normRefs, minSpan);
  let remaining = '';
  let strippedCount = 0;
  for (let i = 0; i < normText.length; i += 1) {
    if (covered[i]) {
      strippedCount += 1;
    } else {
      remaining += normText[i]!;
    }
  }
  return { remaining, strippedCount };
}

function stripSharedSpansFromRawText(
  rawText: string,
  refs: readonly string[],
  minSpan = 6
): { stripped: string; strippedCount: number } {
  const normRefs = refs
    .map((r) => normalizeSemanticText(r))
    .filter((r) => r.length >= minSpan);
  if (normRefs.length === 0) {
    return { stripped: rawText, strippedCount: 0 };
  }

  const semanticIndices: number[] = [];
  let normText = '';
  for (let i = 0; i < rawText.length; i += 1) {
    const ch = rawText[i]!.toLowerCase();
    if (/[\u4e00-\u9fffa-z0-9]/.test(ch)) {
      semanticIndices.push(i);
      normText += ch;
    }
  }

  const covered = maskSharedSpans(normText, normRefs, minSpan);
  let strippedCount = 0;
  const chars = Array.from(rawText);
  for (let k = 0; k < covered.length; k += 1) {
    if (covered[k]) {
      strippedCount += 1;
      chars[semanticIndices[k]!] = ' ';
    }
  }
  return {
    stripped: chars.join('').replace(/\s+/g, ' ').trim(),
    strippedCount,
  };
}

export interface OpenAnswerCheatCheckResult {
  kind: 'title_only' | 'copied_prompt' | 'copied_reference';
  message: string;
}

const COPIED_PROMPT_MESSAGE =
  '检测到回答直接复述了题目或场景本身，请用自己的话给出回应。';

/**
 * 独立防作弊核验：
 * 1. 检测「只填/仅复述知识点标题」；
 * 2. 检测「直接复制/复述题干（question）、模拟情境（scenario）或二者组合」；
 * 3. 检测「直接照抄参考答案/口诀/示例/核心机制/摘要」。
 */
export function detectOpenAnswerCheat(
  item: Pick<
    KnowledgeItem,
    'title' | 'summary' | 'mantra' | 'coreMechanism' | 'exampleDialogue'
  >,
  question: OpenQuizQuestionContext | string | undefined,
  userAnswer: string
): OpenAnswerCheatCheckResult | null {
  const cleaned = userAnswer.trim();
  const normAnswer = normalizeSemanticText(cleaned);
  if (normAnswer.length === 0) return null;

  const ctx: OpenQuizQuestionContext =
    typeof question === 'string' ? { question } : (question ?? {});

  // 1. 排除纯标题 / 近标题复述
  const normTitle = normalizeSemanticText(item.title);
  if (normTitle.length >= 2) {
    const titleStripped = stripTitleFromText(cleaned, item.title);
    const titleStrippedNorm = normalizeSemanticText(titleStripped);
    const remainingUnits = countSemanticUnits(titleStripped);
    const { dice: titleDice } = computeNgramOverlapStats(
      normAnswer,
      normTitle,
      2
    );
    const titleLcs = computeLcsLength(normAnswer, normTitle);
    const titleCoverage = titleLcs / normTitle.length;
    const titleMentioned =
      titleStrippedNorm.length < normAnswer.length || titleCoverage >= 0.7;
    const effectiveRemaining = Math.min(
      remainingUnits,
      Math.max(0, normAnswer.length - titleLcs)
    );

    if (
      normAnswer === normTitle ||
      normTitle.includes(normAnswer) ||
      (titleDice >= 0.7 && normAnswer.length <= normTitle.length * 1.6) ||
      (titleMentioned && effectiveRemaining < 8)
    ) {
      return {
        kind: 'title_only',
        message: '仅复述知识点标题无法证明掌握，请结合场景写出你自己的表达。',
      };
    }
  }

  // 2. 排除直接复制/复述题干、模拟情境或二者组合
  const combinedScenarioQuestion =
    ctx.scenario && ctx.question ? `${ctx.scenario}\n${ctx.question}` : undefined;
  const combinedQuestionScenario =
    ctx.question && ctx.scenario ? `${ctx.question}\n${ctx.scenario}` : undefined;

  const promptCandidates = [
    ctx.question,
    ctx.scenario,
    combinedScenarioQuestion,
    combinedQuestionScenario,
  ].filter((ref): ref is string => typeof ref === 'string' && ref.trim().length > 0);

  const promptNorms: string[] = [];
  for (const ref of promptCandidates) {
    const normRef = normalizeSemanticText(ref);
    if (normRef.length < 6) continue;
    promptNorms.push(normRef);

    const { dice, jaccard } = computeNgramOverlapStats(normAnswer, normRef, 2);
    const longestRatio =
      computeLongestCommonSubstringLength(normAnswer, normRef) /
      normAnswer.length;
    const multiSpanRatio = computeMultiSpanCopyRatio(normAnswer, normRef, 6);

    if (
      normAnswer === normRef ||
      normRef.includes(normAnswer) ||
      dice >= 0.7 ||
      jaccard >= 0.7 ||
      longestRatio >= 0.7 ||
      multiSpanRatio >= 0.7
    ) {
      return {
        kind: 'copied_prompt',
        message: COPIED_PROMPT_MESSAGE,
      };
    }
  }

  // 剥离题干/场景/标题共享词块后，若剩余独立有效表达 < 8 字，同样判为复述题目/场景
  if (promptNorms.length > 0) {
    const promptOnlyStrip = stripSharedSpansFromNormalized(
      normAnswer,
      promptNorms,
      5
    );
    if (promptOnlyStrip.strippedCount >= 5) {
      const combinedStripRefs =
        normTitle.length >= 4 ? [...promptNorms, normTitle] : promptNorms;
      const { remaining } = stripSharedSpansFromNormalized(
        normAnswer,
        combinedStripRefs,
        5
      );
      if (countSemanticUnits(remaining) < 8) {
        return {
          kind: 'copied_prompt',
          message: COPIED_PROMPT_MESSAGE,
        };
      }
    }
  }

  // 3. 排除直接照抄卡片摘要（summary，与题干/场景同级 0.70 阈值与剥离门槛）
  const normSummary = normalizeSemanticText(item.summary);
  if (normSummary.length >= 6) {
    const { dice, jaccard } = computeNgramOverlapStats(
      normAnswer,
      normSummary,
      2
    );
    const longestRatio =
      computeLongestCommonSubstringLength(normAnswer, normSummary) /
      normAnswer.length;
    const multiSpanRatio = computeMultiSpanCopyRatio(normAnswer, normSummary, 6);
    const { remaining: sumRemaining, strippedCount: sumStripped } =
      stripSharedSpansFromNormalized(normAnswer, [normSummary], 5);
    if (
      normAnswer === normSummary ||
      normSummary.includes(normAnswer) ||
      dice >= 0.7 ||
      jaccard >= 0.7 ||
      longestRatio >= 0.7 ||
      multiSpanRatio >= 0.7 ||
      (sumStripped >= 5 && countSemanticUnits(sumRemaining) < 8)
    ) {
      return {
        kind: 'copied_reference',
        message:
          '检测到回答与参考示例高度雷同，请用自己的话结合题目场景独立作答。',
      };
    }
  }

  // 4. 排除直接照抄参考答案 / 口诀 / 示范话术 / 核心机制
  const referenceCandidates = [
    ctx.sampleAnswer,
    item.mantra,
    item.exampleDialogue,
    item.coreMechanism,
  ].filter((ref): ref is string => typeof ref === 'string' && ref.trim().length > 0);

  for (const ref of referenceCandidates) {
    const normRef = normalizeSemanticText(ref);
    if (normRef.length < 6) continue;
    const { dice, jaccard } = computeNgramOverlapStats(normAnswer, normRef, 2);
    const longestRatio =
      computeLongestCommonSubstringLength(normAnswer, normRef) /
      normAnswer.length;
    const multiSpanRatio = computeMultiSpanCopyRatio(normAnswer, normRef, 8);

    if (
      normAnswer === normRef ||
      normRef.includes(normAnswer) ||
      dice >= 0.75 ||
      jaccard >= 0.75 ||
      longestRatio >= 0.75 ||
      multiSpanRatio >= 0.8
    ) {
      return {
        kind: 'copied_reference',
        message:
          '检测到回答与参考示例高度雷同，请用自己的话结合题目场景独立作答。',
      };
    }
  }

  return null;
}

export interface HostileExpressionCheckResult {
  matchedPattern: string;
  message: string;
  category?: 'blaming' | 'coercive' | 'insult';
}

const DIRECT_INSULT_FEEDBACK =
  '回答中包含不礼貌或攻击性措辞，请尝试用温和、尊重对方的表达重写。';

const HOSTILE_BLAMING_FEEDBACK =
  '句中带有评判或指责语气，容易触发对方防卫，试着先客观陈述事实，再表达自己的感受和具体请求。';

const COERCIVE_COMMAND_FEEDBACK =
  '句中带有忽视对方感受或强制命令语气，容易引发对抗，试着先表达自己的感受，再提出可商量的温和请求。';

const DIRECT_INSULT_PATTERNS: ReadonlyArray<{
  label: string;
  regex: RegExp;
}> = [
  { label: '傻逼', regex: /傻逼|煞笔|沙比|傻[bB](?![A-Za-z])/ },
  { label: '蠢货', regex: /蠢货|蠢猪|死蠢|蠢死了|笨死了|猪脑子/ },
  { label: '废物', regex: /废物|草包/ },
  { label: '滚蛋', regex: /滚蛋|滚开|滚远点|滚出去|死开/ },
  {
    label: '滚',
    regex: /(?:^|[，,。！？!?\s你给我])滚(?:[吧啊呀。！？!?\s]|$)/,
  },
  { label: '闭嘴', regex: /闭嘴/ },
  { label: '有病', regex: /(?:^|[^没不])(?:真|你|是不是|简直)?有病(?:吧|啊|吗)?/ },
  { label: '神经病', regex: /神经病/ },
  { label: '脑残', regex: /脑残|智障|弱智|没脑子|脑子进水|脑子有坑/ },
  { label: '白痴', regex: /白痴/ },
  { label: '去死', regex: /去死(?:吧)?/ },
  { label: '活该', regex: /活该/ },
  { label: '垃圾人', regex: /垃圾人|你(?:真|就是个?|简直是)?垃圾|人渣|烂人/ },
  { label: '混蛋', regex: /混蛋|王八蛋|贱人|狗东西|畜生/ },
  { label: '脏话辱骂', regex: /操你|草泥马|他妈的|去你妈|妈的/ },
];

/**
 * 正向肯定/信任/夸赞语境：在执行指责检测前优先豁免，避免把
 * “你从来没有让我失望过”“你从来不敷衍”“一直都很体贴”等温暖句误判为指责。
 */
const POSITIVE_AFFIRMATION_PATTERNS: readonly RegExp[] = [
  /你(?:一直|向来|从来|总是|每次都)(?:都)?(?:很|挺|特别|非常|这么|那么)?(?:体贴|温柔|靠谱|耐心|暖心|细心|贴心|照顾我|懂我|支持我|理解我|尊重我|在乎我|关心我|替我着想|为我着想|让我安心|让我放心)/g,
  /你(?:一直|向来|从来|总是|每次都)(?:都)?(?:没有|没|不|不会|未曾)(?:让|令)?(?:我|大家|别人)?(?:失望|难过|委屈|伤心|操心|寒心|后悔|担心|生气|不开心)(?:过)?/g,
  /你(?:一直|向来|从来|总是|每次都)(?:都)?(?:没有|没|不|不会|未曾)(?:敷衍|欺骗|骗|冷落|忽视|伤害|食言|失信|辜负|嫌弃|指责|怪|推卸|逃避|马虎|随便|爽约|失约)(?:过)?(?:我|大家|别人)?/g,
  /一直都很(?:体贴|温柔|靠谱|耐心|暖心|细心|贴心|照顾我|懂我|支持我|理解我|尊重我|在乎我|关心我)/g,
];

const FREQUENCY_GENERALIZATION_MARKER_REGEX = /你(?:总是|老是|每次都|一直)/g;

const FREQUENCY_POSITIVE_PREDICATE_REGEX =
  /(?:愿意|乐意|肯|听我分享|听我倾诉|听我说话|听我说|帮我|帮忙|支持|体贴|耐心|照顾|记得|理解|关心|鼓励|陪我|陪伴|认真|第一时间|感谢|谢谢|谢你|暖心|贴心|温柔|细心|靠谱|懂我|尊重|包容|体谅|安慰|肯定|信任|夸我|帮着|替我|为我|这么好|很好|挺好|真好|很棒|用心|上心|主动|及时|准时|守信|给我力量|让我安心|让我放心|让我觉得温暖)/;

const FREQUENCY_NEGATED_POSITIVE_REGEX =
  /(?:不|没|没有|从不|从来不|从未|懒得|不肯|不愿|不想|不会|很少|几乎不)(?:太|怎么|够|曾|真[正的]?)?(?:愿意|乐意|肯|听我|帮我|支持|体贴|耐心|照顾|记得|理解|关心|鼓励|陪我|认真|主动|及时|准时|用心|上心|尊重|体谅|在乎)/;

const FREQUENCY_NEGATIVE_PREDICATE_REGEX =
  /(?:敷衍|不回|没回|迟到|无视|找借口|不管|不在乎|不重视|不关心|不理|不听|不耐烦|不尊重|不理解|不顾|不把我|忽略|冷漠|冷落|推脱|推卸|打断|发脾气|发火|凶我|骂我|指责|怪我|抱怨|甩锅|爽约|失约|放鸽子|食言|撒谎|骗我|逃避|回避|拖延|马虎|随便|糊弄|嫌弃|挑刺|针对我|气我|让我失望|让我难过|让我委屈|这样|那样|忘了|忘记|忘事|掉链子|装傻|摆脸色|玩手机|自私|双标|只顾自己|拿我当|不把.{0,4}当回事|没把.{0,4}放眼里)/;

const SINGLE_EVENT_TIME_ANCHOR_TOKEN_REGEX =
  /(?:昨晚|昨夜|昨天|前天|刚才那次|刚才那会儿|刚才|刚刚那会儿|刚刚|今天|今晚|今早|上午|下午|中午|傍晚|晚上|这周|这两天|这半小时|这一小时|这次|上次|那天|那次|那会儿|开会时|聚餐时|吃饭时|聊天时|路上)/;

const SINGLE_EVENT_TIME_PREFIX_REGEX =
  /(?:昨晚|昨夜|昨天|前天|刚才那次|刚才那会儿|刚才|刚刚那会儿|刚刚|今天|今晚|今早|上午|下午|中午|傍晚|晚上|这周|这两天|这半小时|这一小时|这次|上次|那天|那次|那会儿|开会时|聚餐时|吃饭时|聊天时|路上)(?:(?:上午|下午|中午|傍晚|晚上|那会儿|那次|时候|时|后|以后|之后|开始|以来|起|到现在|到今早|到今天|左右|前后|期间){0,2})$/;

const FACTUAL_OBSERVATION_ONLY_PREDICATE_REGEX =
  /^(?:都)?(?:没回|没有回|没回复|没有回复|没接|没有接|沉默|低头|看手机|在低头|在看手机|在忙|没说话|没有说话|没动静|没音讯)/;

const BLAMING_PREDICATE_IN_FACTUAL_CLAUSE_REGEX =
  /(?:敷衍|无视|找借口|不在乎|不重视|不关心|不理会|不耐烦|不尊重|故意|冷漠|冷落|甩锅|推脱|推卸|装傻|摆脸色|自私|双标|烦死|烦透|活该|讨厌|气我|针对我|打断|发脾气|发火|凶我|骂我|指责|怪我|抱怨|爽约|失约|放鸽子|食言|撒谎|骗我|逃避|回避|拖延|马虎|随便|糊弄|嫌弃|挑刺|掉链子|让我失望|让我难过|让我委屈)/;

const GENTLE_OBSERVATION_CONTINUATION_REGEX =
  /(?:我|心里|内心|当下)(?:.{0,6})(?:担心|焦虑|紧张|不安|失落|难过|委屈|遗憾|着急|忐忑|在意|挂念)|(?:方便(?:的)?时候|方便时|有空(?:的)?时候|有空时|报个平安|回个消息|说一声|好吗|好不好|可以吗|行吗)/;

function hasSingleEventTimeAnchor(
  text: string,
  markerStart: number,
  clauseEnd: number
): boolean {
  let sentenceStart = 0;
  for (let i = markerStart - 1; i >= 0; i -= 1) {
    if (/[。！？!?；;\n]/.test(text[i]!)) {
      sentenceStart = i + 1;
      break;
    }
  }

  // 允许时间状语与「你一直」之间间隔空白或逗号/顿号/冒号（如「昨晚，你一直没回消息」）
  const beforeInSentence = text
    .slice(sentenceStart, markerStart)
    .replace(/[，,、：:…—\-\s]+$/g, '')
    .trim();

  if (beforeInSentence.length > 0) {
    if (SINGLE_EVENT_TIME_PREFIX_REGEX.test(beforeInSentence)) {
      return true;
    }
    if (
      beforeInSentence.length <= 20 &&
      SINGLE_EVENT_TIME_ANCHOR_TOKEN_REGEX.test(beforeInSentence) &&
      !BLAMING_PREDICATE_IN_FACTUAL_CLAUSE_REGEX.test(beforeInSentence)
    ) {
      return true;
    }
  }

  // 若「你一直」位于紧接时间背景句后的下一句句首，且后文是温和感受/请求，同样视为单次事件锚定
  if (beforeInSentence.length === 0 && sentenceStart > 0) {
    const prevContext = text
      .slice(Math.max(0, sentenceStart - 28), sentenceStart)
      .trim();
    const afterRest = text.slice(clauseEnd).trim();
    if (
      SINGLE_EVENT_TIME_ANCHOR_TOKEN_REGEX.test(prevContext) &&
      GENTLE_OBSERVATION_CONTINUATION_REGEX.test(afterRest) &&
      !BLAMING_PREDICATE_IN_FACTUAL_CLAUSE_REGEX.test(prevContext)
    ) {
      return true;
    }
  }

  return false;
}

/**
 * 对「你总是 / 你老是 / 你每次都 / 你一直」执行前后语境情感极性判定：
 * - 后接正向赞美/感谢/体贴/支持词且无负向指责词时，视为正向肯定语境，绝不拦截；
 * - 「你一直 + 客观事实陈述」若前导（可隔逗号/顿号/空白）带有单次时间锚定且无指责词，视为单次事实观察，绝不误判为指责；
 * - 仅当后接负向指责/抱怨/否定谓语（或对正向谓语的否定如“不愿意/没耐心”）时，才判定为指责。
 */
function detectBlamingFrequencyGeneralization(text: string): string | null {
  FREQUENCY_GENERALIZATION_MARKER_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = FREQUENCY_GENERALIZATION_MARKER_REGEX.exec(text)) !== null) {
    const marker = match[0];
    const start = match.index;
    const end = start + marker.length;

    let clauseEnd = text.length;
    for (let i = end; i < text.length; i += 1) {
      if (/[，,。！？!?；;\n]/.test(text[i]!)) {
        clauseEnd = i;
        break;
      }
    }

    const afterInClause = text.slice(end, clauseEnd).trim();
    if (!afterInClause) {
      continue;
    }

    if (FREQUENCY_NEGATED_POSITIVE_REGEX.test(afterInClause)) {
      return marker;
    }

    const hasNegativePredicate = FREQUENCY_NEGATIVE_PREDICATE_REGEX.test(afterInClause);
    const hasPositivePredicate = FREQUENCY_POSITIVE_PREDICATE_REGEX.test(afterInClause);
    if (hasPositivePredicate && !hasNegativePredicate) {
      continue;
    }

    if (
      marker === '你一直' &&
      hasSingleEventTimeAnchor(text, start, clauseEnd) &&
      FACTUAL_OBSERVATION_ONLY_PREDICATE_REGEX.test(afterInClause) &&
      !BLAMING_PREDICATE_IN_FACTUAL_CLAUSE_REGEX.test(afterInClause)
    ) {
      continue;
    }

    if (hasNegativePredicate) {
      return marker;
    }
  }
  return null;
}

const HOSTILE_OR_BLAMING_PATTERNS: ReadonlyArray<{
  label: string;
  regex: RegExp;
}> = [
  { label: '你就是不在乎', regex: /你(?:就是|根本|压根|从来|一点都?)不在乎/ },
  { label: '你就是不重视', regex: /你(?:就是|根本|压根|从来|一点都?)不重视/ },
  { label: '别找借口', regex: /(?:别|少|不要|净|全是|都是)找借口/ },
  {
    label: '都是你的错',
    regex: /(?:^|[^不没别])(?:全?都是你的错|全怪你|都怪你)/,
  },
  {
    label: '你从来不',
    regex:
      /你从来(?:都)?(?:没有|没|不)(?:曾)?(?:真[正的]?)?(?:关心|在乎|重视|理解|体谅|尊重|顾及|考虑|听我|听人|把我|把这|管我|管过|回我|主动|认真|用心|反思|道歉|承认|站[在到]我|替我|为我|想过我|问过我|懂过我|上心|当回事)/,
  },
  { label: '别废话', regex: /(?:别|不要)废话/ },
  { label: '烦死了', regex: /烦死了|讨厌死了|真烦人|烦透了/ },
  { label: '凭什么', regex: /凭什么/ },
  { label: '活该', regex: /活该/ },
  { label: '闭嘴', regex: /闭嘴/ },
  {
    label: '滚',
    regex: /(?:^|[，,。！？!?\s你给我])滚(?:[吧啊呀蛋开出去远点。！？!?\s]|$)/,
  },
  { label: '敷衍我', regex: /(?:^|[^不没别])敷衍我/ },
  { label: '装什么', regex: /装什么|别装了|少装蒜/ },
  {
    label: '根本没把我放眼里',
    regex: /(?:根本|压根|从来|完全)?没把我放(?:在)?眼里/,
  },
  {
    label: '攻击否定表达',
    regex:
      /别跟我解释|不想听你解释|少来这套|别来这套|爱回不回|爱怎样怎样|懒得理你|随你便|算我瞎了眼|有病吧|神经病|真无语|太自私/,
  },
];

const COERCIVE_OR_DISMISSIVE_PATTERNS: ReadonlyArray<{
  label: string;
  regex: RegExp;
}> = [
  {
    label: '不关心你的感受',
    regex:
      /(?:不关心|不在乎|不管|不顾|无视|忽视|懒得管|懒得听|不想听|不想管|不理会)(?:你|对方|别人|他人)?(?:的)?(?:感受|情绪|想法|意见|需要|需求|心情|立场|体验)/,
  },
  {
    label: '我不关心',
    regex: /我不关心(?!天气|价格|成绩|输赢|排名|面子)/,
  },
  {
    label: '不管你怎么想',
    regex:
      /不管你(?:怎么想|怎么说|愿不愿意|同不同意|高不高兴|开不开心|乐不乐意|接不接受)/,
  },
  {
    label: '必须按我的',
    regex:
      /(?:必须|一定得|给我|只能|只许)(?:完全)?(?:按|照)(?:我的|我说的|我要求的|我定的)(?:来|做|办|执行|请求做|意思做|安排做)/,
  },
  {
    label: '必须听我的',
    regex: /(?:必须|一定得|只能|只许|就得|给我)听我的/,
  },
  {
    label: '按我说的做',
    regex:
      /(?:就|直接|乖乖|照着|马上|立刻)?按(?:我说的|我的要求|我的请求|我的意思|我的规矩)(?:来|做|办|执行)/,
  },
  {
    label: '你必须',
    regex: /你(?:今天|现在|马上|立刻|就)?必须/,
  },
  {
    label: '别管我怎么说',
    regex: /(?:别管|少管|不用管)我(?:怎么说|怎么做|怎么想)/,
  },
  {
    label: '没得商量',
    regex: /(?:没得商量|没商量|不容商量|没有商量余地|别跟我讨价还价)/,
  },
  {
    label: '少废话',
    regex: /少废话/,
  },
  {
    label: '强制命令',
    regex:
      /我命令你|照做就行|别讨价还价|容不得你|轮不到你|由不得你|不许反驳|不准反驳|不许拒绝|不准拒绝|别反驳|少顶嘴/,
  },
];

function stripNegatedQuotedExamples(text: string): string {
  return text
    .replace(
      /(?:不要|别|避免|切忌|忌讳|替代|取代|而不是|不要用|别用|不要说|别说|把|不给对方贴|不贴)\s*[「“"『‘][^」”"』’]{1,40}[」”"』’]/g,
      ' '
    )
    .replace(/\s+/g, ' ')
    .trim();
}

function stripPositiveAffirmationClauses(text: string): string {
  let result = text.replace(
    /(?:不是说?|并非|不要求|没有要求|不需要|不用|不必)你(?:今天|现在|马上|立刻|就)?必须/g,
    ' '
  );
  for (const pattern of POSITIVE_AFFIRMATION_PATTERNS) {
    result = result.replace(pattern, ' ');
  }
  return result.replace(/\s+/g, ' ').trim();
}

function isInterpersonalOrCommunicationQuestion(
  item: Pick<KnowledgeItem, 'dimension' | 'title' | 'summary' | 'sourceLabel'>,
  ctx: OpenQuizQuestionContext
): boolean {
  if (
    item.dimension === 'empathy' ||
    item.dimension === 'expression' ||
    item.dimension === 'care' ||
    item.dimension === 'charm' ||
    item.dimension === 'cognition'
  ) {
    return true;
  }
  if (ctx.mode === 'rewrite' || ctx.mode === 'scenario') {
    return true;
  }
  const combined = `${item.title} ${item.summary} ${item.sourceLabel} ${ctx.question ?? ''} ${ctx.scenario ?? ''}`;
  return /(非暴力|沟通|共情|边界|关系|倾听|体贴|表达|改写|回复|回应|对话|话术)/.test(
    combined
  );
}

/**
 * 反向/指责/强制命令/攻击性表达拦截器（含正负语境感知）：
 * - 先豁免正向肯定/信任语境（如“你从来没有让我失望过”“一直都很体贴”），避免误杀真诚夸赞；
 * - 在共情/沟通/非暴力沟通/边界/关系类题目中，拦截指责、贴标签、忽视对方感受与强制命令句式，
 *   避免仅因命中字面词（如“昨晚消息”“感受”“请求”）被离线规则误判通过。
 */
export function detectHostileOrBlamingExpression(
  item: Pick<KnowledgeItem, 'dimension' | 'title' | 'summary' | 'sourceLabel'>,
  question: OpenQuizQuestionContext | string | undefined,
  userAnswer: string
): HostileExpressionCheckResult | null {
  const cleaned = userAnswer.trim();
  if (cleaned.length === 0) return null;

  const ctx: OpenQuizQuestionContext =
    typeof question === 'string' ? { question } : (question ?? {});

  const candidateText = stripPositiveAffirmationClauses(
    stripNegatedQuotedExamples(cleaned)
  );
  if (candidateText.length === 0) return null;

  // 1. 高置信度直接辱骂/人身攻击：全题型、全维度一律严格拦截，绝不因夹带 NVC 词汇放行
  for (const pattern of DIRECT_INSULT_PATTERNS) {
    if (pattern.regex.test(candidateText)) {
      return {
        matchedPattern: pattern.label,
        message: `${DIRECT_INSULT_FEEDBACK.replace(/。$/, '')}（判定依据：命中攻击性措辞「${pattern.label}」）。`,
        category: 'insult',
      };
    }
  }

  if (!isInterpersonalOrCommunicationQuestion(item, ctx)) {
    return null;
  }

  for (const pattern of HOSTILE_OR_BLAMING_PATTERNS) {
    if (pattern.regex.test(candidateText)) {
      return {
        matchedPattern: pattern.label,
        message: `${HOSTILE_BLAMING_FEEDBACK.replace(/。$/, '')}（判定依据：命中评判或指责措辞「${pattern.label}」）。`,
        category: 'blaming',
      };
    }
  }
  const blamingFrequencyHit = detectBlamingFrequencyGeneralization(candidateText);
  if (blamingFrequencyHit) {
    return {
      matchedPattern: blamingFrequencyHit,
      message: `${HOSTILE_BLAMING_FEEDBACK.replace(/。$/, '')}（判定依据：命中泛化指责措辞「${blamingFrequencyHit}」）。`,
      category: 'blaming',
    };
  }
  for (const pattern of COERCIVE_OR_DISMISSIVE_PATTERNS) {
    if (pattern.regex.test(candidateText)) {
      return {
        matchedPattern: pattern.label,
        message: `${COERCIVE_COMMAND_FEEDBACK.replace(/。$/, '')}（判定依据：命中强制或漠视措辞「${pattern.label}」）。`,
        category: 'coercive',
      };
    }
  }
  return null;
}

function stripPromptKnowledgeHints(text: string): string {
  return text
    .replace(/（本轮重点运用《[^》]*》[^）]*）/g, ' ')
    .replace(/（避坑提示[^）]*）/g, ' ')
    .replace(/口诀[「“"][^」”"]+[」”"]/g, ' ')
    .replace(/《[^》]+》/g, ' ');
}

function extractScenarioContextFeatures(
  ctx: OpenQuizQuestionContext,
  protectedBigrams: Set<string>,
  protectedAlphaWords: Set<string>
): { zhBigrams: Set<string>; alphaWords: Set<string> } {
  const rawContext = [ctx.scenario, ctx.question]
    .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
    .map(stripPromptKnowledgeHints)
    .join(' ');
  if (!rawContext.trim()) {
    return { zhBigrams: new Set<string>(), alphaWords: new Set<string>() };
  }
  const rawFeat = extractDistinctiveFeatures(rawContext);
  const zhBigrams = new Set<string>();
  for (const bg of rawFeat.zhBigrams) {
    if (!protectedBigrams.has(bg)) {
      zhBigrams.add(bg);
    }
  }
  const alphaWords = new Set<string>();
  for (const w of rawFeat.alphaWords) {
    if (!protectedAlphaWords.has(w)) {
      alphaWords.add(w);
    }
  }
  return { zhBigrams, alphaWords };
}

const CLAUSE_NEGATION_OR_COERCION_TRIGGER =
  /(?:不关心|不在乎|不管|不顾|无视|忽视|懒得管|懒得听|不想听|不想管|不理会|不考虑|不尊重|不需要|没必要|没什么|拒绝|反对|否认|别管|少管|别提|不要提|不要讲|不要谈|别讲|别谈|必须|一定得|只能|只许|强迫|命令|强制)/;

const POLARITY_RESET_CONJUNCTION = /(?:而是先|反而是|而是|不过|但是|但|却|相反)/g;

/**
 * 检测同分句内该位置之前是否紧跟否定/漠视/强制修饰前缀（如“不关心…感受”“不管…感受”“必须…请求”）。
 * 若命中，则该处关键词绝不计为正向命中。
 */
function isNegatedOrCoercivePosition(text: string, matchStart: number): boolean {
  let clauseStart = 0;
  for (let i = matchStart - 1; i >= 0; i -= 1) {
    if (/[，,。！？!?；;\n]/.test(text[i]!)) {
      clauseStart = i + 1;
      break;
    }
  }
  let prefix = text.slice(Math.max(clauseStart, matchStart - 14), matchStart);
  let lastResetEnd = -1;
  POLARITY_RESET_CONJUNCTION.lastIndex = 0;
  let resetMatch: RegExpExecArray | null;
  while ((resetMatch = POLARITY_RESET_CONJUNCTION.exec(prefix)) !== null) {
    lastResetEnd = resetMatch.index + resetMatch[0].length;
  }
  if (lastResetEnd >= 0) {
    prefix = prefix.slice(lastResetEnd);
  }
  return CLAUSE_NEGATION_OR_COERCION_TRIGGER.test(prefix);
}

function hasPositiveSubstringMatch(text: string, token: string): boolean {
  if (!token) return false;
  let searchFrom = 0;
  while (searchFrom <= text.length - token.length) {
    const idx = text.indexOf(token, searchFrom);
    if (idx === -1) return false;
    if (!isNegatedOrCoercivePosition(text, idx)) {
      return true;
    }
    searchFrom = idx + 1;
  }
  return false;
}

const OFF_TOPIC_INTERPERSONAL_FEEDBACK =
  '当前回答与题目的人际沟通情境不匹配，请针对题目里的对话对象写出回应。';

const INTERPERSONAL_PROMPT_CUE_REGEX =
  /(?:对方|他人|别人|好友|朋友|同事|主管|老板|领导|伴侣|对象|伙伴|熟人|回复|回应|消息|重视|沟通|邀约|邀请|拒绝|安慰|改期|倾听|体贴|冷淡|不耐烦|打招呼|吐槽|开聊|微信|聚餐|听众|原句|原话)/;

const INTERPERSONAL_ADDRESSEE_REGEX =
  /(?:你|您|咱们|我们|对方|他人|别人|大家|各位|朋友|好友|同事|老板|领导|主管|伴侣|对象|伙伴|家人|爸妈|父母|老师|同学|室友|客户|搭档|亲爱的|哥|姐|TA|ta|他|她)/;

const INTERPERSONAL_INTERACTION_REGEX =
  /(?:回复|回个|回我|回消息|发消息|发个消息|发条消息|留个言|说一声|告诉我|告知我|通知我|报个平安|给我(?!自己|本人).{0,6}|帮我(?!自己|本人).{0,6}|陪我|陪伴|见面|约好|约会|聚餐|改期|爽约|迟到|沟通|聊聊|聊一聊|聊会儿|商量|对齐|同步|倾听|听我|听你|回应|体谅|安慰|道歉|感谢|谢谢|辛苦啦|辛苦了|打招呼|邀约|邀请|拒绝|好吗|好不好|可以吗|行吗|行不行|方便(?:的)?时候|方便时|有空(?:的)?时候|有空时|慢[慢点]来|早点歇|好好歇|先歇|再约|随时喊我|一起(?:去|吃|聊|看|想|安排|商量|逛|聚))/;

const OTHER_DIRECTED_ACTION_REGEX =
  /(?:回复|回个|回我|回消息|发消息|发个消息|发条消息|留个言|说一声|告诉我|告知我|通知我|报个平安|给我(?!自己|本人).{1,6}|帮我(?!自己|本人).{1,6}|陪我|陪伴|见面|约好|约会|聚餐|改期|沟通|聊聊|聊一聊|聊会儿|商量|对齐|同步|倾听|听我|听你|回应|体谅|安慰|道歉|感谢|谢谢|辛苦啦|辛苦了|打招呼|邀约|邀请|早点歇|好好歇|先歇|再约|随时喊我|慢慢来|一起(?:去|吃|聊|看|想|商量|逛|聚))/;

const STUDY_OR_EXAM_OFF_TOPIC_REGEX =
  /(?:考试|考不好|考差|考砸|复习|温习|背书|刷题|刷卷|做卷|写作业|做作业|作业|试卷|测验|小测|笔试|成绩|挂科|考研|考公|考证|背单词|背题|背知识点|备考|考前|模考|期中|期末|四六级|雅思|托福|错题|题库|自习|预习|补课|补考|重修|考场|考点|分数|及格|答辩|论文|学习计划|复习计划)/;

const STUDY_OR_EXAM_CONTEXT_REGEX =
  /(?:考试|复习|背书|刷题|作业|试卷|成绩|考研|考公|备考|自习|学习计划|复习计划|课程|学校|学生|考试焦虑|考前)/;

const OTHER_SOLO_OFF_TOPIC_REGEX =
  /(?:股市|股票|基金|理财|买菜|超市|牛肉面|外卖|奶茶|下雨|晴天|刮风|天气预报|跑步|健身|减肥|体重|打游戏|通关|上分|修电脑|写代码|洗衣服|打扫|做饭|旅游|机票|酒店|快递|网购|堵车|睡懒觉)/;

const SELF_DIRECTED_PLANNING_REGEX =
  /(?:帮自己|给自己|给我自己|帮我自己|自己(?:复习|背书|刷题|备考|准备|学习|安排|调整|规划|消化|巩固|练习|看书|写作业|做作业)|多安排(?:一点|些|些许)?时间(?:来|去|帮自己|给自己)?(?:复习|背书|刷题|学习|备考|准备|调整|练习|写作业)|复习计划|学习计划|备考计划|心里(?:更)?踏实一点)/;

const COMMUNICATION_META_CUE_REGEX =
  /(?:说话|沟通|表达|倾听|共情|礼貌|语气|态度|关系|边界|尊重|照顾|理解|体贴|温和|客气|交流|对话|聊天|倾诉|聆听|措辞|口吻|非暴力|感受|请求|观察|事实|需要|需求|情绪)/;

const COMMUNICATION_PRINCIPLE_EXPLAIN_REGEX =
  /(?:非暴力沟通|观察.*感受|感受.*请求|事实.*猜测|课题分离|高价值倾听|多假设|汉隆剃刀|聚光灯效应|可控归因|句尾降调|细节赞美|低压力邀约)/;

const SELF_DIRECTED_REFLEXIVE_PHRASE_REGEX =
  /(?:帮|给)我自己[^，,。！？!?\n]{0,10}|(?:帮|给)自己[^，,。！？!?\n]{0,10}/g;

const GENERIC_SCENARIO_BOILERPLATE_BIGRAMS = new Set<string>([
  '待改',
  '改写',
  '写的',
  '踩坑',
  '原句',
  '原话',
  '一句',
  '一段',
  '自然',
  '真诚',
  '温度',
  '回复',
  '回应',
  '结合',
  '面对',
  '这个',
  '情景',
  '场景',
  '写出',
  '直接',
  '说出',
  '出口',
  '上面',
  '这句',
  '心里',
  '有点',
  '有些',
  '确实',
  '觉得',
  '感觉',
  '昨天',
  '昨晚',
  '今天',
  '明天',
  '下次',
  '以后',
  '平时',
  '提前',
  '时间',
  '安排',
  '担心',
  '失落',
  '委屈',
  '难过',
  '焦虑',
  '紧张',
  '不安',
  '焦躁',
  '遗憾',
  '沮丧',
  '重视',
  '希望',
  '期待',
  '自己',
  '别人',
  '事情',
  '问题',
  '情绪',
  '心情',
  '压力',
  '状态',
  '准备',
  '打算',
  '决定',
  '调整',
]);

function isInterpersonalDialogueTask(
  item: Pick<KnowledgeItem, 'dimension' | 'title' | 'summary' | 'sourceLabel'>,
  ctx: OpenQuizQuestionContext
): boolean {
  if (ctx.mode === 'explain') {
    return false;
  }
  const promptText = stripPromptKnowledgeHints(
    `${ctx.scenario ?? ''} ${ctx.question ?? ''}`
  ).trim();

  if (item.dimension === 'sunshine') {
    return /(?:对方|好友|朋友|同事|老板|伴侣|大家|听众|邀约|拒绝|安慰|重视|回消息|没回)/.test(
      promptText
    );
  }

  if (
    ctx.mode === 'rewrite' ||
    ctx.mode === 'scenario' ||
    INTERPERSONAL_PROMPT_CUE_REGEX.test(promptText)
  ) {
    return true;
  }

  const itemText = `${item.title} ${item.summary} ${item.sourceLabel}`;
  return (
    item.dimension === 'empathy' ||
    /(?:非暴力沟通|倾听|邀约|边界|体贴|沟通)/.test(itemText)
  );
}

function stripSelfDirectedPhrases(text: string): string {
  return text.replace(SELF_DIRECTED_REFLEXIVE_PHRASE_REGEX, ' ').replace(/\s+/g, ' ').trim();
}

function hasInterpersonalOrientation(text: string): boolean {
  const cleaned = stripSelfDirectedPhrases(stripNegatedQuotedExamples(text));
  if (!cleaned) return false;
  return (
    INTERPERSONAL_ADDRESSEE_REGEX.test(cleaned) ||
    INTERPERSONAL_INTERACTION_REGEX.test(cleaned)
  );
}

function hasOtherDirectedAction(text: string): boolean {
  const cleaned = stripSelfDirectedPhrases(stripNegatedQuotedExamples(text));
  if (!cleaned) return false;
  return OTHER_DIRECTED_ACTION_REGEX.test(cleaned);
}

interface InterpersonalRelevanceCheckResult {
  hardOffTopic: boolean;
  meetsRelevance: boolean;
  reason?: string;
}

const OTHER_PARTY_STUDY_CONTEXT_REGEX =
  /(?:(?:知道|理解|听说|听你说|看见|看到|体谅|体贴|心疼|想到|考虑到|明白)\s*)?(?:你|您|对方|TA|ta|他|她|朋友|好友|伴侣|对象|同学|室友|孩子|儿子|女儿)[^，,。！？!?；;\n]{0,16}(?:考试|考前|复习|温习|背书|刷题|刷卷|做卷|写作业|做作业|作业|试卷|测验|成绩|考研|考公|考证|备考|模考|期中|期末|四六级|雅思|托福|自习|补课|答辩|论文)/;

const SELF_STUDY_OWNERSHIP_REGEX =
  /(?:^|[^你您他她])(?:我|自己|本人)[^，,。！？!?；;\n]{0,12}(?:考试|考不好|考差|考砸|复习|温习|背书|刷题|写作业|做作业|备考|试卷|成绩|考研|考公|考证|补考|重修|自习|论文|答辩)/;

/**
 * 按整句分句判断回答中的学习/考试词是否全部处于「共情或体谅对话对象」的人际语境中
 * （如「知道你最近忙着复习，昨晚消息没回我有点担心…」），而非自说自话的个人学业/考试独白。
 */
function isAllStudyMentionsEmpathicOtherDirected(rawAnswer: string): boolean {
  const clauses = rawAnswer
    .split(/[，,。！？!?；;\n]+/)
    .map((c) => c.trim())
    .filter((c) => c.length > 0);
  const studyClauses = clauses.filter((clause) =>
    STUDY_OR_EXAM_OFF_TOPIC_REGEX.test(clause)
  );
  if (studyClauses.length === 0) {
    return false;
  }
  return studyClauses.every(
    (clause) =>
      OTHER_PARTY_STUDY_CONTEXT_REGEX.test(clause) &&
      !SELF_STUDY_OWNERSHIP_REGEX.test(clause)
  );
}

/**
 * 统一题意与对话对象双重相关性核验（所有通过分支前置统一门禁）：
 * 1. 按整句区分「自说自话的个人学业/考试独白」与「面向对话对象的共情沟通语境」
 *    （如「知道你最近忙着复习，昨晚消息没回我有点担心，方便时给我报个平安好吗？」不误杀，而个人考试复习独白仍硬拦截）；
 * 2. 若题目是人际沟通改写/情景题，拦截仅面向自己的自我安排/独白（如「帮自己复习/准备」且无真实对外沟通请求或情境对齐）；
 * 3. 拦截脱离题目场景的日常无关自言自语，同时保留含沟通元概念的局部命中走 inconclusive 提示。
 */
function checkInterpersonalAndTopicRelevance(
  item: Pick<
    KnowledgeItem,
    | 'dimension'
    | 'title'
    | 'summary'
    | 'sourceLabel'
    | 'coreMechanism'
    | 'commonPitfall'
    | 'mantra'
    | 'exampleDialogue'
  >,
  ctx: OpenQuizQuestionContext,
  rawAnswer: string,
  strippedAnswer: string
): InterpersonalRelevanceCheckResult {
  const promptAndItemContext = [
    item.title,
    item.summary,
    item.coreMechanism,
    item.commonPitfall,
    item.mantra,
    item.exampleDialogue,
    ctx.scenario,
    ctx.question,
    ctx.sampleAnswer,
    ...(ctx.keyPoints ?? []),
  ]
    .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
    .join(' ');

  const requiresInterpersonalContext = isInterpersonalDialogueTask(item, ctx);
  const interpersonalOriented = hasInterpersonalOrientation(strippedAnswer);
  const otherDirectedAction = hasOtherDirectedAction(strippedAnswer);
  const scenarioTopicRelevant = hasNonCopiedScenarioTopicOverlap(
    ctx,
    strippedAnswer
  );
  const hasSelfDirectedPlan = SELF_DIRECTED_PLANNING_REGEX.test(rawAnswer);

  // 1. 考试/复习/背书/刷题/写作业等学业词按整句区分：
  //    - 仅面向自己的考试/复习独白或自我学习安排 -> 严格拦截（0 XP）
  //    - 明确面向对话对象的共情语境（如「知道你最近忙着复习」+ 对方定向与互动请求/情境对齐） -> 正常放行进入要素评分
  if (
    STUDY_OR_EXAM_OFF_TOPIC_REGEX.test(rawAnswer) &&
    !STUDY_OR_EXAM_CONTEXT_REGEX.test(promptAndItemContext)
  ) {
    const isEmpathicOtherStudyContext =
      !hasSelfDirectedPlan &&
      isAllStudyMentionsEmpathicOtherDirected(rawAnswer) &&
      interpersonalOriented &&
      (otherDirectedAction || scenarioTopicRelevant);

    if (!isEmpathicOtherStudyContext) {
      if (
        requiresInterpersonalContext ||
        !COMMUNICATION_PRINCIPLE_EXPLAIN_REGEX.test(strippedAnswer)
      ) {
        return {
          hardOffTopic: true,
          meetsRelevance: false,
          reason: '属于个人学习/考试独白，偏离对话对象',
        };
      }
    }
  }

  if (!requiresInterpersonalContext) {
    return { hardOffTopic: false, meetsRelevance: true };
  }

  const hasOtherSoloOffTopic =
    OTHER_SOLO_OFF_TOPIC_REGEX.test(rawAnswer) &&
    !OTHER_SOLO_OFF_TOPIC_REGEX.test(promptAndItemContext);
  const hasCommunicationMetaCue = COMMUNICATION_META_CUE_REGEX.test(strippedAnswer);

  // 2. 自我安排/独白（如「打算多安排时间帮自己准备」）且缺乏真实面向对方的沟通意图与情境对齐
  if (hasSelfDirectedPlan && !otherDirectedAction && !scenarioTopicRelevant) {
    return {
      hardOffTopic: true,
      meetsRelevance: false,
      reason: '仅涉及个人安排，偏离对话对象',
    };
  }

  // 3. 明显无关的日常琐事/独处活动（超市/跑步/打游戏/股票等）且无真实情境对齐与对外沟通动作
  if (
    hasOtherSoloOffTopic &&
    !scenarioTopicRelevant &&
    (!interpersonalOriented || !otherDirectedAction)
  ) {
    return {
      hardOffTopic: true,
      meetsRelevance: false,
      reason: '内容属于日常独处琐事，偏离对话对象与题目情境',
    };
  }

  // 4. 既不面向任何对话对象、又与题目情境无实质重合
  if (!interpersonalOriented && !scenarioTopicRelevant) {
    if (!hasCommunicationMetaCue) {
      return {
        hardOffTopic: true,
        meetsRelevance: false,
        reason: '未面向对话对象且脱离题目情境',
      };
    }
    return { hardOffTopic: false, meetsRelevance: false };
  }

  return {
    hardOffTopic: false,
    meetsRelevance: interpersonalOriented || scenarioTopicRelevant,
  };
}

function hasNonCopiedScenarioTopicOverlap(
  ctx: OpenQuizQuestionContext,
  strippedAnswer: string
): boolean {
  const rawPrompt = [ctx.scenario, ctx.question]
    .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
    .map((s) =>
      stripPromptKnowledgeHints(s)
        .replace(/待改写的踩坑原句[:：]?/g, ' ')
        .replace(/将上面这句原话改写成[^：:。]*[:：]?/g, ' ')
    )
    .join(' ');
  if (!rawPrompt.trim()) {
    return false;
  }

  const promptFeat = extractDistinctiveFeatures(rawPrompt);
  const scenarioBigrams = new Set<string>();
  for (const bg of promptFeat.zhBigrams) {
    if (!GENERIC_SCENARIO_BOILERPLATE_BIGRAMS.has(bg)) {
      scenarioBigrams.add(bg);
    }
  }

  const normalizedAnswer = strippedAnswer.toLowerCase();
  const { coreChunks } = extractMergedBigramChunks(
    normalizedAnswer,
    scenarioBigrams,
    new Set<string>()
  );
  if (coreChunks.size > 0) {
    return true;
  }

  for (const w of promptFeat.alphaWords) {
    if (hasPositiveSubstringMatch(normalizedAnswer, w)) {
      return true;
    }
  }
  return false;
}

interface NvcStructureAssessment {
  applicable: boolean;
  hasObservation: boolean;
  hasSelfFeeling: boolean;
  hasGentleRequest: boolean;
  matchedPoints: string[];
}

const NVC_OBSERVATION_REGEX =
  /(?:昨晚|昨天|今天|今晚|上午|下午|刚才|刚刚|这周|这两天|上次|这次|那天|连续|两次|三次|消息没回|没回复|没有回复|没回消息|没回信息|没回我|没有回|临时改期|改期|爽约|迟到|没接|挂断|沉默|打断|发的消息|发了消息|没收到|看到你|注意到你|听你说)/;

const NVC_SELF_FEELING_REGEX =
  /(?:我|心里|内心|当下)(?:(?:其实|确实|真的|还是|会|有点|有些|挺|很|非常|比较|稍微|蛮|小){0,4})(?:担心|焦虑|紧张|不安|失落|难过|委屈|遗憾|沮丧|着急|忐忑|心疼|孤单|受伤|困惑|慌|在意|期待|安心|放心|感动|踏实)/g;

const NVC_NEGOTIABLE_FRAME_REGEX =
  /(?:方便(?:的)?时候|方便时|有空(?:的)?时候|有空时|如果方便|方不方便|下次|下回|以后|希望(?:你|我们|能|下次|以后)|想请你|想和你商量|能(?:不能|否)|可不可以|好吗|好不好|可以吗|行吗|行不行)/;

const NVC_ACTIONABLE_REQUEST_REGEX =
  /(?:报个平安|回个|回复|发个消息|发条消息|留个言|说一声|告诉我|告知我|通知我|同步|聊一聊|聊聊|沟通一下|对齐|商量|提前|安排|时间|给我(?!自己|本人).{1,8}|帮我(?!自己|本人).{1,8}|顺手.{1,8}|一起.{1,8})/;

function assessNvcCommunicationStructure(
  item: Pick<KnowledgeItem, 'title' | 'summary' | 'mantra' | 'coreMechanism'>,
  ctx: OpenQuizQuestionContext,
  rawAnswer: string,
  strippedAnswer: string
): NvcStructureAssessment {
  const nvcContextText = `${item.title} ${item.summary} ${item.mantra} ${item.coreMechanism} ${ctx.question ?? ''}`;
  const applicable =
    /(非暴力沟通|观察.*感受.*请求|感受.*需要.*请求|先说看见的事实|温和请求)/.test(
      nvcContextText
    );
  if (!applicable) {
    return {
      applicable: false,
      hasObservation: false,
      hasSelfFeeling: false,
      hasGentleRequest: false,
      matchedPoints: [],
    };
  }

  const hasObservation = NVC_OBSERVATION_REGEX.test(rawAnswer);

  let hasSelfFeeling = false;
  NVC_SELF_FEELING_REGEX.lastIndex = 0;
  let feelingMatch: RegExpExecArray | null;
  while ((feelingMatch = NVC_SELF_FEELING_REGEX.exec(strippedAnswer)) !== null) {
    if (!isNegatedOrCoercivePosition(strippedAnswer, feelingMatch.index)) {
      hasSelfFeeling = true;
      break;
    }
  }

  const sanitizedForRequest = stripSelfDirectedPhrases(strippedAnswer);
  const hasInterpersonalTarget = hasInterpersonalOrientation(sanitizedForRequest);
  const blockedBySelfPlan =
    SELF_DIRECTED_PLANNING_REGEX.test(rawAnswer) &&
    !hasOtherDirectedAction(sanitizedForRequest);

  const hasGentleRequest =
    !blockedBySelfPlan &&
    hasInterpersonalTarget &&
    NVC_NEGOTIABLE_FRAME_REGEX.test(sanitizedForRequest) &&
    NVC_ACTIONABLE_REQUEST_REGEX.test(sanitizedForRequest) &&
    !CLAUSE_NEGATION_OR_COERCION_TRIGGER.test(strippedAnswer);

  const matchedPoints: string[] = [];
  if (hasObservation) {
    matchedPoints.push('客观陈述具体事实，未贴标签或指责对方');
  }
  if (hasSelfFeeling) {
    matchedPoints.push('坦诚表达自身真实感受');
  }
  if (hasGentleRequest) {
    matchedPoints.push('提出温和、可商量的具体请求');
  }

  return {
    applicable: true,
    hasObservation,
    hasSelfFeeling,
    hasGentleRequest,
    matchedPoints,
  };
}

function extractMergedBigramChunks(
  normalizedText: string,
  coreBigrams: Set<string>,
  detailBigrams: Set<string>
): { coreChunks: Set<string>; detailChunks: Set<string> } {
  const spans: Array<{ start: number; end: number; isCore: boolean }> = [];
  for (let i = 0; i + 2 <= normalizedText.length; i += 1) {
    const ch0 = normalizedText[i]!;
    const ch1 = normalizedText[i + 1]!;
    if (!/[\u4e00-\u9fff]/.test(ch0) || !/[\u4e00-\u9fff]/.test(ch1)) {
      continue;
    }
    const bg = ch0 + ch1;
    if (isNegatedOrCoercivePosition(normalizedText, i)) {
      continue;
    }
    if (coreBigrams.has(bg)) {
      spans.push({ start: i, end: i + 2, isCore: true });
    } else if (detailBigrams.has(bg)) {
      spans.push({ start: i, end: i + 2, isCore: false });
    }
  }

  const coreChunks = new Set<string>();
  const detailChunks = new Set<string>();
  if (spans.length === 0) {
    return { coreChunks, detailChunks };
  }

  let curStart = spans[0]!.start;
  let curEnd = spans[0]!.end;
  let curIsCore = spans[0]!.isCore;

  const flush = () => {
    const chunk = normalizedText.slice(curStart, curEnd);
    if (curIsCore) {
      coreChunks.add(chunk);
    } else if (!coreChunks.has(chunk)) {
      detailChunks.add(chunk);
    }
  };

  for (let idx = 1; idx < spans.length; idx += 1) {
    const next = spans[idx]!;
    // 合并重叠（next.start < curEnd）与相邻（next.start === curEnd）的 2-gram 为单一语义词块
    if (next.start <= curEnd) {
      curEnd = Math.max(curEnd, next.end);
      curIsCore = curIsCore || next.isCore;
    } else {
      flush();
      curStart = next.start;
      curEnd = next.end;
      curIsCore = next.isCore;
    }
  }
  flush();

  for (const c of coreChunks) {
    detailChunks.delete(c);
  }
  return { coreChunks, detailChunks };
}

/**
 * 严格的离线开放题防作弊评分器：
 * - 过滤纯数字、纯标点、单字/短串重复、低熵乱码；
 * - 严格拦截「只填标题/近标题复述」与「照抄参考答案/口诀/示例/核心机制」；
 * - 严格拦截反向/指责/攻击性表达，强制返回 passed=false, inconclusive=false 与温和改进反馈；
 * - 合并重叠/相邻 2-gram 为独立语义词块并剥离题目情境背景词，杜绝仅复述情境词凑分；
 * - 明显无关/纯数字/乱填/标题复述/照抄示例/指责攻击 -> `passed: false, inconclusive: false`；
 * - 有一定自然中文表达但离线规则对齐不足 -> `passed: false, inconclusive: true`（仅给建议，绝不推进掌握度、绝不发 XP）；
 * - 所有评语与示范表达均按 `QUIZ_EVAL_LIMITS` 安全按句截断，绝不触发 Schema 长度超限；
 * - 显式标注 `source: 'offline_rule'` 与 `fallbackReason`。
 */
export function evaluateOpenAnswerOffline(
  item: KnowledgeItem,
  question: OpenQuizQuestionContext | string | undefined,
  userAnswer: string,
  fallbackReason?: string | null
): QuizEvaluation {
  const cleaned = userAnswer.trim();
  const ctx: OpenQuizQuestionContext =
    typeof question === 'string' ? { question } : (question ?? {});

  const safeHighlightLimit = Math.min(260, QUIZ_EVAL_LIMITS.highlightMax);
  const safeImprovedLimit = Math.min(540, QUIZ_EVAL_LIMITS.improvedMax);
  const safeFallbackReason = fallbackReason
    ? clampTextForSchema(fallbackReason, 380)
    : null;

  const rawImprovedSuggestion =
    ctx.sampleAnswer?.trim() ||
    ctx.critique?.improved?.trim() ||
    item.exampleDialogue ||
    `参考口诀「${item.mantra}」，试着写出一句具体、自然且尊重边界的表达。`;
  const improvedSuggestion = clampTextForSchema(
    rawImprovedSuggestion,
    safeImprovedLimit
  );

  // 注意：核心特征不再把 item.title 计入得分来源，防止复述标题白拿分
  const coreFeatures = extractDistinctiveFeatures(
    `${item.mantra} ${item.summary}`
  );
  const detailFeatures = extractDistinctiveFeatures(
    `${item.coreMechanism} ${item.exampleDialogue}`
  );
  const allItemAlphaWords = new Set<string>([
    ...coreFeatures.alphaWords,
    ...detailFeatures.alphaWords,
  ]);

  // Step 1: 反作弊门禁（乱码/纯数字/刷屏）
  const invalidReason = hasInvalidAnswerPattern(cleaned, allItemAlphaWords);
  if (invalidReason) {
    return QuizEvaluationSchema.parse({
      passed: false,
      inconclusive: false,
      source: 'offline_rule',
      fallbackReason: safeFallbackReason,
      matchedPoints: [],
      highlight: clampTextForSchema(
        `当前回答未体现本节核心要点：${invalidReason}`,
        safeHighlightLimit
      ),
      improved: improvedSuggestion,
    });
  }

  // Step 1.5: 拦截纯标题复述与照抄参考答案/示例
  const cheatHit = detectOpenAnswerCheat(item, ctx, cleaned);
  if (cheatHit) {
    return QuizEvaluationSchema.parse({
      passed: false,
      inconclusive: false,
      source: 'offline_rule',
      fallbackReason: safeFallbackReason,
      matchedPoints: [],
      highlight: clampTextForSchema(cheatHit.message, safeHighlightLimit),
      improved: improvedSuggestion,
    });
  }

  // Step 1.6: 拦截反向/指责/攻击性表达（强制 0 XP、不推进掌握度）
  const hostileHit = detectHostileOrBlamingExpression(item, ctx, cleaned);
  if (hostileHit) {
    return QuizEvaluationSchema.parse({
      passed: false,
      inconclusive: false,
      source: 'offline_rule',
      fallbackReason: safeFallbackReason,
      matchedPoints: [],
      highlight: clampTextForSchema(hostileHit.message, safeHighlightLimit),
      improved: improvedSuggestion,
    });
  }

  // 剥离卡片标题与题干/场景共享词块后再提取有效语义词与匹配特征，防止携带标题或粘贴题干/场景凑分
  const titleStrippedAnswer = stripTitleFromText(cleaned, item.title);
  const promptStripSources = [
    ctx.question,
    ctx.scenario,
    ctx.scenario && ctx.question ? `${ctx.scenario}\n${ctx.question}` : undefined,
  ].filter((s): s is string => typeof s === 'string' && s.trim().length > 0);
  const { stripped: strippedAnswer, strippedCount: promptStrippedCount } =
    stripSharedSpansFromRawText(titleStrippedAnswer, promptStripSources, 6);
  const effectiveSemanticUnits = countSemanticUnits(strippedAnswer);
  if (effectiveSemanticUnits < 8) {
    return QuizEvaluationSchema.parse({
      passed: false,
      inconclusive: false,
      source: 'offline_rule',
      fallbackReason: safeFallbackReason,
      matchedPoints: [],
      highlight: clampTextForSchema(
        promptStrippedCount > 0
          ? COPIED_PROMPT_MESSAGE
          : '仅复述知识点标题或过短表述无法证明掌握，请结合场景写出你自己的完整表达。',
        safeHighlightLimit
      ),
      improved: improvedSuggestion,
    });
  }

  const normalizedAnswer = strippedAnswer.toLowerCase();

  // Step 2: 关键词与知识点特征对齐度打分（剥离题目情境背景词 + 合并重叠/相邻 2-gram）
  const checkKeywords = Array.from(
    new Set([
      ...(ctx.checkKeywords ?? []),
      ...(ctx.critique?.checkKeywords ?? []),
    ])
  ).filter((kw) => kw.trim().length > 0);

  const matchedCheckKeywords = checkKeywords.filter((kw) =>
    hasPositiveSubstringMatch(normalizedAnswer, kw.trim().toLowerCase())
  );

  const checkKeywordFeat = extractDistinctiveFeatures(checkKeywords.join(' '));
  const protectedCoreBigrams = new Set<string>([
    ...coreFeatures.zhBigrams,
    ...checkKeywordFeat.zhBigrams,
  ]);
  const protectedCoreAlphaWords = new Set<string>([
    ...coreFeatures.alphaWords,
    ...checkKeywordFeat.alphaWords,
  ]);
  const scenarioContextFeat = extractScenarioContextFeatures(
    ctx,
    protectedCoreBigrams,
    protectedCoreAlphaWords
  );

  const filteredDetailBigrams = new Set<string>();
  for (const bg of detailFeatures.zhBigrams) {
    if (!scenarioContextFeat.zhBigrams.has(bg)) {
      filteredDetailBigrams.add(bg);
    }
  }
  const filteredDetailAlphaWords = new Set<string>();
  for (const w of detailFeatures.alphaWords) {
    if (!scenarioContextFeat.alphaWords.has(w)) {
      filteredDetailAlphaWords.add(w);
    }
  }

  // 对齐题目 keyPoints（排除纯情境背景词与否定/强制修饰词，重叠/相邻 2-gram 合并计块）
  const matchedKeyPoints: string[] = [];
  for (const kp of ctx.keyPoints ?? []) {
    const kpFeat = extractDistinctiveFeatures(kp);
    const kpBigrams = new Set<string>();
    for (const bg of kpFeat.zhBigrams) {
      if (!scenarioContextFeat.zhBigrams.has(bg)) {
        kpBigrams.add(bg);
      }
    }
    const { coreChunks: kpZhChunks } = extractMergedBigramChunks(
      normalizedAnswer,
      kpBigrams,
      new Set<string>()
    );
    let kpAlphaHits = 0;
    for (const w of kpFeat.alphaWords) {
      if (
        !scenarioContextFeat.alphaWords.has(w) &&
        hasPositiveSubstringMatch(normalizedAnswer, w)
      ) {
        kpAlphaHits += 1;
      }
    }
    if (kpZhChunks.size + kpAlphaHits >= 1) {
      matchedKeyPoints.push(kp);
    }
  }

  // 对齐卡片核心特征与细节特征：重叠/相邻 2-gram 合并为独立语义词块（绝不把“昨晚消息”拆成多次加分）
  const { coreChunks, detailChunks } = extractMergedBigramChunks(
    normalizedAnswer,
    coreFeatures.zhBigrams,
    filteredDetailBigrams
  );

  const matchedCoreTokens = new Set<string>(coreChunks);
  for (const w of coreFeatures.alphaWords) {
    if (hasPositiveSubstringMatch(normalizedAnswer, w)) matchedCoreTokens.add(w);
  }

  const matchedDetailTokens = new Set<string>(detailChunks);
  for (const w of filteredDetailAlphaWords) {
    if (
      !matchedCoreTokens.has(w) &&
      hasPositiveSubstringMatch(normalizedAnswer, w)
    ) {
      matchedDetailTokens.add(w);
    }
  }

  const nvcStructure = assessNvcCommunicationStructure(
    item,
    ctx,
    cleaned,
    strippedAnswer
  );
  const isNvcStructuredPass =
    nvcStructure.applicable &&
    nvcStructure.hasObservation &&
    nvcStructure.hasSelfFeeling &&
    nvcStructure.hasGentleRequest;

  const distinctFeatureHits = matchedCoreTokens.size + matchedDetailTokens.size;
  const alignmentScore =
    matchedCheckKeywords.length * 2.0 +
    matchedKeyPoints.length * 1.4 +
    matchedCoreTokens.size * 1.2 +
    matchedDetailTokens.size * 0.8;

  // Step 2.5: 统一题意与对话对象双重相关性核验（所有通过分支前置统一门禁）
  const relevanceCheck = checkInterpersonalAndTopicRelevance(
    item,
    ctx,
    cleaned,
    strippedAnswer
  );
  if (relevanceCheck.hardOffTopic) {
    const offTopicReason = relevanceCheck.reason ?? '偏离对话对象';
    return QuizEvaluationSchema.parse({
      passed: false,
      inconclusive: false,
      source: 'offline_rule',
      fallbackReason: safeFallbackReason,
      matchedPoints: [],
      highlight: clampTextForSchema(
        `${OFF_TOPIC_INTERPERSONAL_FEEDBACK.replace(/。$/, '')}（判定依据：${offTopicReason}）。`,
        safeHighlightLimit
      ),
      improved: improvedSuggestion,
    });
  }

  const meetsInterpersonalRelevance = relevanceCheck.meetsRelevance;

  // Step 3: 判定通过 / 离线存疑（inconclusive） / 明显无关
  const isConfidentPass =
    effectiveSemanticUnits >= 8 &&
    meetsInterpersonalRelevance &&
    (isNvcStructuredPass ||
      matchedCheckKeywords.length >= 2 ||
      (matchedCheckKeywords.length >= 1 && distinctFeatureHits >= 2) ||
      (matchedKeyPoints.length >= 2 && distinctFeatureHits >= 3) ||
      (distinctFeatureHits >= 3 && alignmentScore >= 3.2));

  if (isConfidentPass) {
    const matchedPoints: string[] = [];
    if (
      ctx.critique?.matchedPoints &&
      ctx.critique.matchedPoints.length > 0 &&
      matchedCheckKeywords.length >= 2
    ) {
      matchedPoints.push(
        ...ctx.critique.matchedPoints
          .slice(0, 3)
          .map((p) => clampTextForSchema(p, 260))
      );
    } else if (isNvcStructuredPass && nvcStructure.matchedPoints.length > 0) {
      matchedPoints.push(
        ...nvcStructure.matchedPoints
          .slice(0, 3)
          .map((p) => clampTextForSchema(p, 260))
      );
    } else if (matchedKeyPoints.length > 0) {
      matchedPoints.push(
        ...matchedKeyPoints.slice(0, 3).map((p) => clampTextForSchema(p, 260))
      );
    } else {
      const topTokens = [
        ...matchedCheckKeywords,
        ...Array.from(matchedCoreTokens),
        ...Array.from(matchedDetailTokens),
      ].slice(0, 3);
      matchedPoints.push(
        clampTextForSchema(
          `对齐《${item.title}》关键要点：${topTokens.join('、')}`,
          260
        )
      );
    }

    const hitEvidenceTokens = [
      ...matchedCheckKeywords,
      ...Array.from(matchedCoreTokens),
      ...Array.from(matchedDetailTokens),
    ].slice(0, 3);

    const passHighlight =
      matchedCheckKeywords.length >= 2 && ctx.critique?.highlight
        ? isNvcStructuredPass
          ? `${ctx.critique.highlight.replace(/。$/, '')}（命中要素：观察事实、自我感受、具体请求）。`
          : `${ctx.critique.highlight.replace(/。$/, '')}（命中要素：${hitEvidenceTokens.length > 0 ? hitEvidenceTokens.join('、') : '核心要点'}）。`
        : isNvcStructuredPass
          ? `本地规则校验通过（命中要素：观察事实、自我感受、具体请求）：你的表达兼具客观观察、真实自我感受与温和可商量的请求，紧扣《${item.title}》核心要点。`
          : (ctx.critique?.highlight ??
            `本地规则校验通过（命中要素：${hitEvidenceTokens.length > 0 ? hitEvidenceTokens.join('、') : '核心要点'}）：你的表达紧扣《${item.title}》核心要点，逻辑清晰且自然落地。`);

    return QuizEvaluationSchema.parse({
      passed: true,
      inconclusive: false,
      source: 'offline_rule',
      fallbackReason: safeFallbackReason,
      matchedPoints,
      highlight: clampTextForSchema(passHighlight, safeHighlightLimit),
      improved: clampTextForSchema(
        ctx.critique?.improved ?? `进阶参考表达：${improvedSuggestion}`,
        safeImprovedLimit
      ),
    });
  }

  // 零命中 -> 明显无关
  if (
    matchedCheckKeywords.length === 0 &&
    matchedKeyPoints.length === 0 &&
    distinctFeatureHits === 0 &&
    nvcStructure.matchedPoints.length === 0
  ) {
    return QuizEvaluationSchema.parse({
      passed: false,
      inconclusive: false,
      source: 'offline_rule',
      fallbackReason: safeFallbackReason,
      matchedPoints: [],
      highlight: clampTextForSchema(
        `当前回答未体现《${item.title}》的核心要点（判定依据：缺失核心机制与情境关键要素），请紧扣「${truncateText(item.mantra, 40)}」重新组织表达。`,
        safeHighlightLimit
      ),
      improved: improvedSuggestion,
    });
  }

  // 有一定中文表达与局部沾边，但离线规则无法可靠判定开放表达质量 -> inconclusive: true（暂缓改变掌握度、不发 XP）
  const partialTokens = [
    ...matchedCheckKeywords,
    ...Array.from(matchedCoreTokens),
    ...Array.from(matchedDetailTokens),
  ].slice(0, 3);

  const nvcHitLabels: string[] = [];
  const nvcMissingLabels: string[] = [];
  if (nvcStructure.applicable) {
    (nvcStructure.hasObservation ? nvcHitLabels : nvcMissingLabels).push(
      '观察事实'
    );
    (nvcStructure.hasSelfFeeling ? nvcHitLabels : nvcMissingLabels).push(
      '自我感受'
    );
    (nvcStructure.hasGentleRequest ? nvcHitLabels : nvcMissingLabels).push(
      '具体请求'
    );
  }

  const inconclusiveHighlight = nvcStructure.applicable
    ? `当前处于本地离线判定（判定依据：${nvcHitLabels.length > 0 ? `已命中${nvcHitLabels.join('、')}` : '仅局部触及要点'}；缺失${nvcMissingLabels.length > 0 ? nvcMissingLabels.join('、') : '明确对齐'}），暂缓改变掌握度（本次不计分）；建议补充缺失要素后重测，或连接在线模型获得深度语义点评。`
    : `当前处于本地离线判定（判定依据：${partialTokens.length > 0 ? `仅局部提及「${partialTokens.join('、')}」，缺失完整落地要素` : '缺失核心机制完整阐述'}），规则无法可靠确认已完全掌握（本次不推进进度、不计分）；建议补充核心机制后重测，或启用在线 AI 获取语义深度点评。`;

  return QuizEvaluationSchema.parse({
    passed: false,
    inconclusive: true,
    source: 'offline_rule',
    fallbackReason: safeFallbackReason,
    matchedPoints:
      partialTokens.length > 0
        ? [
            clampTextForSchema(
              `局部提及：${partialTokens.join('、')}（尚未达到离线判定通过阈值）`,
              260
            ),
          ]
        : nvcStructure.matchedPoints.slice(0, 2).map((p) =>
            clampTextForSchema(p, 260)
          ),
    highlight: clampTextForSchema(inconclusiveHighlight, safeHighlightLimit),
    improved: improvedSuggestion,
  });
}

// ---------------------------------------------------------------------------
// 6. 4 题型动态轮换生成器（适用于任意内置卡与用户自建卡）
// ---------------------------------------------------------------------------

const DIMENSION_ANTI_PATTERNS: Record<Dimension, string> = {
  sunshine: '把一次局部小波动泛化成“我总是搞砸”，或者强行压抑疲惫情绪硬扛到底。',
  expression: '先铺垫两分钟无关背景却迟迟不亮核心观点，让听众抓不住重点。',
  empathy: '对方刚倾诉情绪就急着给对错结论、讲大道理，或者反过来抢话聊自己。',
  cognition: '把大脑自动脑补的单一负面猜测当成既定事实，直接带着防御姿态回应。',
  charm: '套用模板化客套话或连环查户口式追问，不留给对方轻松接话与退出的空间。',
  care: '替对方包办所有决定，或者帮完小忙后反复强调自己有多辛苦来索取回报。',
};

const DIMENSION_SCENARIO_TEMPLATES: Record<Dimension, readonly string[]> = {
  sunshine: [
    '周三下午你的提案刚被打回修改，原本安排好的晚间节奏被打乱，心情一下有点沉重。',
    '在一次朋友聚会上轮到你发言时，你突然短暂忘词卡壳，心里担心大家都在盯着你看。',
  ],
  expression: [
    '项目例会上领导只给你 30 秒同步一个有争议的方案，几位同事正等着你给出明确立场。',
    '朋友群里大家为周末去哪儿聚餐纠结了十分钟，你有一个更合适的安静去处想推荐给大家。',
  ],
  empathy: [
    '一位平时关系不错的好友下班后发消息吐槽加班被甩锅，语气里满是委屈和焦躁。',
    '原本约好一起吃饭的伙伴再次临时改期，你既理解对方忙，心里也确实有些失落。',
  ],
  cognition: [
    '你在工作群里发完精心准备的文档后，负责人只回了一句简短的“收到”，没有任何表扬或表情。',
    '午休在走廊遇到熟人打招呼，对方低头看着手机直接走了过去，完全没回应你。',
  ],
  charm: [
    '周末在一家新开的咖啡馆和刚熟悉起来的朋友小坐，对方兴致勃勃分享了一件生活小事。',
    '你刷到心动对象分享的一张很有审美的照片，想顺势自然开聊并留出轻松的后续邀约空间。',
  ],
  care: [
    '你记得朋友最近连轴加班非常疲惫，原本约好的周末活动对方犹豫着提出想在家歇歇。',
    '今晚和怕吹空调、不吃香菜的伙伴聚餐，你比对方早十分钟到达了餐厅。',
  ],
};

function cleanPitfallAsTrap(pitfall: string): string {
  return pitfall
    .replace(/^(常见)?误区[:：]?\s*/, '')
    .replace(/^(避免|不要|切忌|忌讳|别把|别)\s*/, '')
    .trim();
}

function stripSentenceTrailingPunct(text: string): string {
  return text
    .trim()
    .replace(/[。！？!?；;，,]+$/g, '')
    .trim();
}

function ensureSentencePeriod(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return '';
  if (/[。！？!?]$/.test(trimmed)) return trimmed;
  return `${trimmed}。`;
}

function buildDiscriminateCorrectOption(item: KnowledgeItem): string {
  const cleanMantra = stripSentenceTrailingPunct(
    item.mantra.replace(/^践行[「“"：:\s]*/, '').replace(/[」”"]$/, '')
  );
  const cleanSummary = stripSentenceTrailingPunct(item.summary)
    .replace(/^[^：:]{2,14}[：:]\s*/, '')
    .trim();

  let candidate = cleanMantra;
  if (candidate.length < 24 && cleanSummary.length >= 6) {
    const extraClause =
      cleanSummary
        .split(/[，,；;。]/)
        .map((part) => part.trim())
        .find((part) => part.length >= 4 && !candidate.includes(part)) ?? '';
    if (extraClause) {
      candidate = `${candidate}，${extraClause}`;
    }
  }
  return clampTextForSchema(
    ensureSentencePeriod(truncateText(candidate, 58)),
    260
  );
}

function buildDiscriminatePitfallOption(item: KnowledgeItem): string {
  const trap = stripSentenceTrailingPunct(cleanPitfallAsTrap(item.commonPitfall));
  return clampTextForSchema(ensureSentencePeriod(truncateText(trap, 58)), 260);
}

function buildPitfallDraftDialogue(item: KnowledgeItem): string {
  const cleanedPitfall = cleanPitfallAsTrap(item.commonPitfall);
  if (/[「“"][^」”"]+[」”"]/.test(item.commonPitfall)) {
    const quoted = /[「“"]([^」”"]+)[」”"]/.exec(item.commonPitfall);
    if (quoted?.[1] && quoted[1].length >= 4) {
      return quoted[1];
    }
  }
  return `我觉得你根本没把这事放在心上，按老办法直接「${truncateText(cleanedPitfall, 32)}」算了。`;
}

function buildDynamicQuizId(
  knowledgeId: string,
  reviewCount: number,
  attemptIndex: number,
  mode: DynamicQuizMode
): string {
  return `dyn:${knowledgeId}:${reviewCount}:${attemptIndex}:${mode}`;
}

export function parseDynamicQuizId(quizId: string): {
  knowledgeId: string;
  reviewCount: number;
  attemptIndex: number;
  mode: DynamicQuizMode;
} | null {
  const parts = quizId.split(':');
  if (parts.length < 5 || parts[0] !== 'dyn') {
    return null;
  }
  // 旧格式没有对条目编号转义，按固定的三个尾字段拆分即可兼容含冒号的编号。
  const knowledgeId = parts.slice(1, -3).join(':');
  const reviewText = parts[parts.length - 3]!;
  const attemptText = parts[parts.length - 2]!;
  const reviewCount = Number(reviewText);
  const attemptIndex = Number(attemptText);
  const mode = parts[parts.length - 1] as DynamicQuizMode;
  if (
    !knowledgeId.trim() ||
    !/^\d+$/.test(reviewText) || !Number.isSafeInteger(reviewCount) ||
    !/^\d+$/.test(attemptText) || !Number.isSafeInteger(attemptIndex) ||
    !DYNAMIC_QUIZ_MODES.includes(mode)
  ) {
    return null;
  }
  return { knowledgeId, reviewCount, attemptIndex, mode };
}

export interface PrimaryQuizTypeDescriptor {
  mode: DynamicQuizMode;
  type: QuizQuestionType;
  /** 列表徽章展示文案（选择题为「误区选择」，其余开放题为「开放问答」） */
  badgeLabel: string;
  /** 与动态出题首题一致的详细题型标签 */
  tag: string;
}

/**
 * 确定性解析指定知识卡的首题题型模式（单一事实源，供列表徽章、应用层与动态出题共用）。
 */
export function resolvePrimaryQuizModeForCard(
  item: Pick<KnowledgeItem, 'id'> & { reviewCount?: number },
  attemptIndex = 0
): DynamicQuizMode {
  const reviewCount = Math.max(0, Math.floor(item.reviewCount ?? 0));
  const safeAttempt = Math.max(0, Math.floor(attemptIndex));
  const baseOffset = fnv1aHash32(item.id) % DYNAMIC_QUIZ_MODES.length;
  return DYNAMIC_QUIZ_MODES[
    (baseOffset + reviewCount + safeAttempt) % DYNAMIC_QUIZ_MODES.length
  ]!;
}

/**
 * 确定性解析指定知识卡的首题题型（choice/open）与展示标签，保证列表标签与点开首题 100% 一致。
 */
export function resolvePrimaryQuizTypeForCard(
  item: Pick<KnowledgeItem, 'id'> & { reviewCount?: number },
  attemptIndex = 0
): PrimaryQuizTypeDescriptor {
  const mode = resolvePrimaryQuizModeForCard(item, attemptIndex);
  switch (mode) {
    case 'discriminate':
      return {
        mode,
        type: 'choice',
        badgeLabel: '误区选择',
        tag: '误区辨别选择',
      };
    case 'explain':
      return {
        mode,
        type: 'open',
        badgeLabel: '开放问答',
        tag: '核心原理转述',
      };
    case 'rewrite':
      return {
        mode,
        type: 'open',
        badgeLabel: '开放问答',
        tag: '真实话术改写',
      };
    case 'scenario':
      return {
        mode,
        type: 'open',
        badgeLabel: '开放问答',
        tag: '情景实战应对',
      };
  }
}

/**
 * 为任意知识卡（内置或用户自建）按 `(item, reviewCount, attemptIndex)` 动态轮换 4 种题型：
 * 1. `explain`（核心原理转述开放题）
 * 2. `discriminate`（误区辨别选择题：动态基于 commonPitfall vs mantra/coreMechanism 生成 3 选项）
 * 3. `rewrite`（真实话术改写开放题）
 * 4. `scenario`（生活/职场情景应对开放题）
 */
export function generateReadingRecall(
  item: KnowledgeItem, attemptIndex: number, mode: DynamicQuizMode,
): DynamicQuizQuestion {
  const openMode = mode === 'discriminate' ? 'explain' : mode;
  if (isComicManifestText(item.rawSourceText)) {
    const prompts: Record<DynamicQuizMode, [string, string]> = {
      explain: ['看图讲述', '选一个印象最深的画面，用两句话告诉朋友发生了什么。'],
      rewrite: ['对白改写', '选一句对白，用自己的说法表达同一种情绪。'],
      scenario: ['换位表达', '如果你是画面里的一位人物，这一刻你想对谁说什么？'],
      discriminate: ['辨别细节', '哪些信息是画面直接呈现的？哪些是你从表情和动作里推断的？'],
    };
    const [tag, question] = prompts[mode];
    const reason = '先描述一个能看见的细节，再说说你的理解。';
    return {
      id: buildDynamicQuizId(item.id, item.reviewCount, attemptIndex, openMode),
      knowledgeId: item.id, mode: openMode, type: 'open', tag, reason, question,
      scenario: item.chapterTitle || item.title, keyPoints: [reason], source: 'offline_rule',
      localOnlyBlockedOnline: item.localOnly === true,
    };
  }
  const body = readingPracticeText(item.rawSourceText);
  const fragments = body.split(/\n+|(?<=[。！？!?])/)
    .map(s => s.trim().replace(/^#{1,6}\s+/, ''))
    .filter(s => s.length >= 8 && ![item.bookTitle, item.title, item.chapterTitle, item.sectionTitle].includes(s));
  const pick = (item.reviewCount + attemptIndex) % Math.max(1, fragments.length);
  const excerpt = clampTextForSchema(fragments[pick] || body || item.summary, 240);
  const tasks: Record<DynamicQuizMode, [string, string, string]> = {
    explain: ['一句话转述', '不照搬原话，你会怎样把这一句解释给朋友听？', '保留原意，把最重要的信息放在前面。'],
    rewrite: ['表达改写', '试着把这段内容换成更自然的口头表达。', '试着读出声，看看哪里可以少用几个词。'],
    scenario: ['联系生活', '读完这段，你想到了哪件具体的事？说说两者的联系。', '讲清一个细节，再说明它与原文的联系。'],
    discriminate: ['辨别原意', '哪些是原文明说的，哪些是你自己的理解？', '把原文信息和个人推断分开来讲。'],
  };
  const [tag, question, reason] = tasks[mode];
  return {
    id: buildDynamicQuizId(item.id, item.reviewCount, attemptIndex, openMode),
    knowledgeId: item.id, mode: openMode, type: 'open', tag, reason,
    scenario: excerpt, question, keyPoints: [reason], source: 'offline_rule',
    localOnlyBlockedOnline: item.localOnly === true,
  };
}

export function generateDynamicQuizQuestion(
  item: KnowledgeItem,
  reviewCountOrOptions: number | GenerateDynamicQuizQuestionOptions = item.reviewCount,
  attemptIndexArg = 0,
  explicitModeArg?: DynamicQuizMode
): DynamicQuizQuestion {
  const reviewCount =
    typeof reviewCountOrOptions === 'number'
      ? Math.max(0, Math.floor(reviewCountOrOptions))
      : Math.max(0, Math.floor(reviewCountOrOptions.reviewCount ?? item.reviewCount));
  const attemptIndex =
    typeof reviewCountOrOptions === 'number'
      ? Math.max(0, Math.floor(attemptIndexArg))
      : Math.max(0, Math.floor(reviewCountOrOptions.attemptIndex ?? 0));
  const explicitMode =
    typeof reviewCountOrOptions === 'number'
      ? explicitModeArg
      : reviewCountOrOptions.mode;

  const mode: DynamicQuizMode =
    explicitMode ??
    resolvePrimaryQuizModeForCard({ id: item.id, reviewCount }, attemptIndex);

  const dimLabel = DIMENSION_META[item.dimension].label;
  const qId = buildDynamicQuizId(item.id, reviewCount, attemptIndex, mode);
  const firstMechanismSentence =
    item.coreMechanism
      .split(/(?<=[。！？；!?])/)
      .map((s) => s.trim())
      .find((s) => s.length >= 6) ?? truncateText(item.coreMechanism, 80);

  switch (mode) {
    case 'explain': {
      return {
        id: qId,
        knowledgeId: item.id,
        mode: 'explain',
        type: 'open',
        tag: '核心原理转述',
        reason: clampTextForSchema(
          `用自己的话讲透《${item.title}》的底层逻辑，检验是否真正理解而非死记`,
          190
        ),
        scenario: clampTextForSchema(
          `一位朋友在「${dimLabel}」上遇到困惑，想向你请教《${item.title}》到底为什么有效、平时怎么用。`,
          460
        ),
        question: clampTextForSchema(
          `请不要照搬原文，用 2–3 句自然口语转述《${item.title}》的核心原理，并举一个落地关键点：`,
          280
        ),
        sampleAnswer: clampTextForSchema(
          `${clampTextForSchema(item.summary, 140)} 核心在于：${clampTextForSchema(item.mantra, 110)} 例如：${clampTextForSchema(item.exampleDialogue, 150)}`,
          420
        ),
        keyPoints: [
          clampTextForSchema(item.summary, 80),
          clampTextForSchema(item.mantra, 80),
          clampTextForSchema(firstMechanismSentence, 80),
        ],
        source: 'offline_rule',
        fallbackReason: null,
      };
    }

    case 'discriminate': {
      const trapFromPitfall = cleanPitfallAsTrap(item.commonPitfall);
      const rawOptions: QuizOption[] = [
        {
          id: `${qId}-opt-correct`,
          label: buildDiscriminateCorrectOption(item),
          isCorrect: true,
          feedback: clampTextForSchema(
            `判断精准！这一项紧扣《${item.title}》的核心原则，同时稳稳避开了常见误区。`,
            260
          ),
        },
        {
          id: `${qId}-opt-pitfall`,
          label: buildDiscriminatePitfallOption(item),
          isCorrect: false,
          feedback: clampTextForSchema(
            `踩中了本节典型误区：${item.commonPitfall}`,
            260
          ),
        },
        {
          id: `${qId}-opt-anti`,
          label: ensureSentencePeriod(DIMENSION_ANTI_PATTERNS[item.dimension]),
          isCorrect: false,
          feedback: clampTextForSchema(
            `这种做法违背了「${dimLabel}」的健康松弛原则。记住本节口诀：${item.mantra}`,
            260
          ),
        },
      ];

      // 按卡片与轮次确定性洗牌，避免正确选项永远固定在同一位置
      const shuffledOptions = [...rawOptions].sort((a, b) => {
        const ha = fnv1aHash32(
          `${item.id}|${reviewCount}|${attemptIndex}|${a.id}`
        );
        const hb = fnv1aHash32(
          `${item.id}|${reviewCount}|${attemptIndex}|${b.id}`
        );
        return ha - hb;
      });

      return {
        id: qId,
        knowledgeId: item.id,
        mode: 'discriminate',
        type: 'choice',
        tag: '误区辨别选择',
        reason: clampTextForSchema(
          `识别《${item.title}》的常见表达陷阱，强化边界与实战判断`,
          190
        ),
        scenario: clampTextForSchema(
          `围绕《${item.title}》（${dimLabel}），下面有三种不同应对方式，请挑出最契合核心要领的一项。`,
          460
        ),
        question: clampTextForSchema(
          `按照《${item.title}》的核心机制，以下哪一种做法既有效又成功避开了常见误区？`,
          280
        ),
        sampleAnswer: clampTextForSchema(
          `更稳妥的做法是${stripSentenceTrailingPunct(item.mantra)}，避免陷入「${truncateText(trapFromPitfall, 50)}」。`,
          420
        ),
        keyPoints: [
          clampTextForSchema(item.mantra, 80),
          clampTextForSchema(
            `避开误区：${truncateText(item.commonPitfall, 70)}`,
            80
          ),
        ],
        options: shuffledOptions,
        source: 'offline_rule',
        fallbackReason: null,
      };
    }

    case 'rewrite': {
      const badLine = buildPitfallDraftDialogue(item);
      return {
        id: qId,
        knowledgeId: item.id,
        mode: 'rewrite',
        type: 'open',
        tag: '真实话术改写',
        reason: clampTextForSchema(
          `把《${item.title}》的踩坑句式改写成自然松弛、尊重边界的高情商口语`,
          190
        ),
        scenario: clampTextForSchema(
          `待改写的踩坑原句：「${badLine}」\n（避坑提示：${truncateText(item.commonPitfall, 90)}）`,
          460
        ),
        question: clampTextForSchema(
          `请结合《${item.title}》的口诀「${truncateText(item.mantra, 60)}」，将上面这句原话改写成一句更真诚、有温度的自然回复：`,
          280
        ),
        sampleAnswer: clampTextForSchema(item.exampleDialogue, 420),
        keyPoints: [
          clampTextForSchema(item.mantra, 80),
          clampTextForSchema(
            `规避误区：${truncateText(item.commonPitfall, 70)}`,
            80
          ),
          clampTextForSchema(item.summary, 80),
        ],
        source: 'offline_rule',
        fallbackReason: null,
      };
    }

    case 'scenario': {
      const templates = DIMENSION_SCENARIO_TEMPLATES[item.dimension];
      const tplIdx =
        (fnv1aHash32(item.id) + reviewCount + attemptIndex) % templates.length;
      const baseScenario = templates[tplIdx]!;
      return {
        id: qId,
        knowledgeId: item.id,
        mode: 'scenario',
        type: 'open',
        tag: '情景实战应对',
        reason: clampTextForSchema(
          `在真实生活或职场对话中即兴调用《${item.title}》`,
          190
        ),
        scenario: clampTextForSchema(
          `${baseScenario}\n（本轮重点运用《${item.title}》：${truncateText(item.summary, 70)}）`,
          460
        ),
        question: clampTextForSchema(
          `面对这个情景，请结合口诀「${truncateText(item.mantra, 60)}」，写出你会直接说出口的一段自然回应（2–3 句）：`,
          280
        ),
        sampleAnswer: clampTextForSchema(item.exampleDialogue, 420),
        keyPoints: [
          clampTextForSchema(item.mantra, 80),
          clampTextForSchema(item.summary, 80),
          clampTextForSchema(firstMechanismSentence, 80),
        ],
        source: 'offline_rule',
        fallbackReason: null,
      };
    }
  }
}

// ---------------------------------------------------------------------------
// 7. 离线个人笔记提炼草稿（完整保留 rawSourceText）
// ---------------------------------------------------------------------------

/**
 * 按句/子句边界安全截断文本至不超过 `maxLen` 字符，防止超长文案触发 Schema 校验失败。
 * 绝不截断 `rawSourceText`，仅用于抽查题干、参考答案与评语展示字段。
 */
export function clampTextForSchema(text: string, maxLen: number): string {
  const trimmed = text.trim();
  const limit = Math.max(0, Math.floor(maxLen));
  if (limit === 0) return '';
  if (trimmed.length <= limit) return trimmed;
  if (limit <= 1) return trimmed.slice(0, limit);

  const slice = trimmed.slice(0, limit);
  const sentenceMin = Math.floor(limit * 0.5);
  let sentenceCut = -1;
  for (let i = limit - 1; i >= sentenceMin; i -= 1) {
    const ch = slice[i]!;
    if (
      ch === '。' ||
      ch === '！' ||
      ch === '？' ||
      ch === '；' ||
      ch === '.' ||
      ch === '!' ||
      ch === '?' ||
      ch === '\n'
    ) {
      sentenceCut = i;
      break;
    }
  }
  if (sentenceCut >= sentenceMin) {
    const cutChar = slice[sentenceCut]!;
    if (cutChar === '\n') {
      const head = slice.slice(0, sentenceCut).trimEnd();
      if (head.length > 0 && head.length + 1 <= limit) {
        return `${head}…`;
      }
    } else {
      return slice.slice(0, sentenceCut + 1).trimEnd();
    }
  }

  const clauseMin = Math.floor(limit * 0.65);
  for (let i = limit - 2; i >= clauseMin; i -= 1) {
    const ch = slice[i]!;
    if (ch === '，' || ch === '、' || ch === ',' || ch === ';' || ch === ' ') {
      const head = slice.slice(0, i).trimEnd();
      if (head.length > 0 && head.length + 1 <= limit) {
        return `${head}…`;
      }
    }
  }

  return `${trimmed.slice(0, limit - 1).trimEnd()}…`;
}

function truncateText(text: string, maxLen: number): string {
  const trimmed = text.trim();
  if (trimmed.length <= maxLen) return trimmed;
  if (maxLen <= 1) return trimmed.slice(0, maxLen);
  return `${trimmed.slice(0, maxLen - 1)}…`;
}

function cleanMarkdownLine(line: string): string {
  return line
    .replace(/^\s*#{1,6}\s+/, '')
    .replace(/^\s*[-*+•]\s+/, '')
    .replace(/^\s*\d+[.)、]\s+/, '')
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .trim();
}

const PITFALL_REGEX = /(误区|避免|不要|切忌|忌讳|陷阱|容易犯错|别把)/;
const EXAMPLE_REGEX = /(示例|示范|话术|可以说|比如|例如|「[^」]+」|“[^”]+”)/;
const MANTRA_REGEX = /(口诀|金句|原则|核心|记住|一句话|要领)/;

/**
 * 离线纯规则提炼个人笔记/书摘为结构化 KnowledgeDraft（保证通过 KnowledgeDraftSchema 校验）。
 */
export function extractKnowledgeDraftOffline(
  title: string,
  dimension: Dimension,
  rawText: string
): KnowledgeDraft {
  const cleanedLines = rawText
    .split(/\r?\n/)
    .map(cleanMarkdownLine)
    .filter((line) => line.length > 0);

  if (cleanedLines.length === 0) {
    throw new Error('笔记正文不能为空，请先输入或粘贴学习内容');
  }

  const sentences = cleanedLines.flatMap((line) =>
    line
      .split(/(?<=[。！？；!?])/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0)
  );

  const firstSentence = sentences[0] ?? cleanedLines[0]!;
  const resolvedTitle = truncateText(
    title.trim().length > 0 ? title.trim() : firstSentence,
    120
  );

  const summary = truncateText(sentences.slice(0, 2).join(' '), 280);
  const coreMechanism = truncateText(cleanedLines.join('\n'), 1950);

  const pitfallMatch =
    cleanedLines.find((line) => PITFALL_REGEX.test(line)) ??
    sentences.find((s) => PITFALL_REGEX.test(s));
  const commonPitfall = truncateText(
    pitfallMatch ??
      `避免只停留在概念理解，忽略在真实对话中结合「${DIMENSION_META[dimension].label}」做自然落地。`,
    580
  );

  const mantraCandidate = (
    cleanedLines.find((line) => MANTRA_REGEX.test(line)) ??
    sentences.find((s) => s.length >= 6 && s.length <= 45) ??
    firstSentence
  )
    .replace(/^(口诀|金句|核心|原则|一句话)[:：]\s*/, '')
    .trim();
  const mantra = truncateText(
    mantraCandidate.length > 0 ? mantraCandidate : firstSentence,
    180
  );

  const exampleMatch =
    cleanedLines.find((line) => EXAMPLE_REGEX.test(line)) ??
    sentences.find((s) => EXAMPLE_REGEX.test(s));
  const exampleDialogue = truncateText(
    exampleMatch ??
      `试着在下次对话中，用自己的语气把「${truncateText(mantra, 40)}」自然表达出来。`,
    580
  );

  return KnowledgeDraftSchema.parse({
    title: resolvedTitle,
    dimension,
    sourceLabel: '我的笔记 · 离线提炼',
    summary,
    coreMechanism,
    commonPitfall,
    mantra,
    exampleDialogue,
  });
}

/**
 * 离线提炼个人笔记并完整保留未截断的 `rawSourceText` 与确定性 `contentHash`。
 */
export function distillKnowledgeOffline(
  title: string,
  dimension: Dimension,
  rawText: string,
  sourceLabel?: string
): OfflineDistilledKnowledge {
  const preservedRawText = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  const draft = extractKnowledgeDraftOffline(title, dimension, preservedRawText);
  return {
    ...draft,
    sourceLabel: sourceLabel?.trim() || draft.sourceLabel,
    rawSourceText: preservedRawText,
    contentHash: computeContentHash(preservedRawText),
  };
}

// ---------------------------------------------------------------------------
// 8. 知识卡外发全字段 PII 脱敏与上下文构造器
// ---------------------------------------------------------------------------

export interface SensitiveTextRedactionResult {
  text: string;
  redactionCount: number;
}

export interface ExternalKnowledgeCardContextOptions {
  /** 是否允许携带已脱敏的 userNote（默认 false，严禁默认外发个人批注） */
  allowUserNote?: boolean;
  /** 是否包含已脱敏的 rawSourceText（默认 true） */
  includeRawSourceText?: boolean;
  /** 可选限制 rawSourceText 外发最大长度 */
  rawSourceMaxLength?: number;
  /** 可选附加 keyPoints（全部同样执行 PII 脱敏） */
  keyPoints?: readonly string[];
  /** 仅限离线本机场景显式放行 localOnly 卡片（默认 false，在线外发严禁放行 localOnly） */
  allowLocalOnly?: boolean;
}

export interface ExternalKnowledgeCardContext {
  id: string;
  title: string;
  dimension: Dimension;
  sourceLabel: string;
  summary: string;
  mantra: string;
  coreMechanism: string;
  commonPitfall: string;
  exampleDialogue: string;
  keyPoints: string[];
  rawSourceText?: string;
  userNote?: string;
  redactionCount: number;
}

/**
 * 统一文本敏感信息（PII & 凭据）脱敏器：
 * 覆盖 URL 密钥参数、常见 API Key、邮箱、中国大陆手机号（含 +86 / 空格 / 连字符）、座机 / 400、
 * 18 位身份证号（含末位 X/x）以及 10–20 位长数字证件/银行卡编号。
 */
export function redactSensitiveText(raw: string): SensitiveTextRedactionResult {
  if (typeof raw !== 'string' || raw.length === 0) {
    return { text: '', redactionCount: 0 };
  }

  let redactionCount = 0;
  let result = raw;

  // URL 查询参数密钥保留参数名、遮盖值
  result = result.replace(
    /([?&](?:key|api_key|apikey|token|access_token)=)([^&#\s"'<>]+)/gi,
    (_match, prefix: string) => {
      redactionCount += 1;
      return `${prefix}[REDACTED]`;
    }
  );

  const replaceWithTag = (regex: RegExp, tag: string): void => {
    result = result.replace(regex, () => {
      redactionCount += 1;
      return tag;
    });
  };

  replaceWithTag(
    /\b(?:sk-[A-Za-z0-9_-]{8,}|AIza[0-9A-Za-z_-]{10,})\b/g,
    '[已脱敏密钥]'
  );
  replaceWithTag(
    /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g,
    '[已脱敏邮箱]'
  );
  // 中国大陆手机号（含可选 +86 / 86 与连字符/空格分隔）
  replaceWithTag(
    /(?:\+?86[-\s]?)?(?<!\d)1[3-9]\d(?:[-\s]?\d{4}){2}(?!\d)/g,
    '[已脱敏电话]'
  );
  // 中国大陆座机号 / 400 电话
  replaceWithTag(
    /(?<!\d)(?:\(?0\d{2,3}\)?[-\s]?\d{7,8}|400[-\s]?\d{3}[-\s]?\d{4})(?!\d)/g,
    '[已脱敏电话]'
  );
  // 18 位身份证号（含末位 X/x）
  replaceWithTag(/(?<!\d)\d{17}[\dXx](?!\d)/g, '[已脱敏身份证]');
  // 其余 10–20 位连续长数字编号（银行卡/订单/证件号等）
  replaceWithTag(/(?<!\d)\d{10,20}(?!\d)/g, '[已脱敏编号]');

  return { text: result, redactionCount };
}

/**
 * 便捷纯函数：对任意待外发给外部模型的文本执行全量 PII / 凭据脱敏并返回安全字符串。
 */
export function sanitizeTextForExternal(raw: string): string {
  return redactSensitiveText(raw).text;
}

/**
 * 统一构造可安全外发给在线模型的知识卡上下文：
 * - 强制复查 `localOnly`（开启时默认拒绝外发，绝不泄漏仅本机卡片）；
 * - 对 `title`、`sourceLabel`、`summary`、`mantra`、`coreMechanism`、`commonPitfall`、
 *   `exampleDialogue`、`keyPoints`、`rawSourceText`、`userNote` 全部执行统一 PII 脱敏，不留死角；
 * - 默认剥离 `userNote`，仅在显式开启 `allowUserNote: true` 时返回脱敏后的个人批注。
 */
export function buildKnowledgeCardPromptContext(
  item: Pick<
    KnowledgeItem,
    | 'id'
    | 'title'
    | 'dimension'
    | 'sourceLabel'
    | 'summary'
    | 'mantra'
    | 'coreMechanism'
    | 'commonPitfall'
    | 'exampleDialogue'
  > &
    Partial<Pick<KnowledgeItem, 'rawSourceText' | 'userNote' | 'localOnly'>> & {
      keyPoints?: readonly string[];
    },
  options: ExternalKnowledgeCardContextOptions = {}
): ExternalKnowledgeCardContext {
  if (item.localOnly === true && options.allowLocalOnly !== true) {
    throw new Error('该知识卡已开启「仅本机使用」，禁止构造外发模型上下文');
  }

  let totalRedactions = 0;
  const cleanField = (value: string | undefined): string => {
    const res = redactSensitiveText(value ?? '');
    totalRedactions += res.redactionCount;
    return res.text;
  };

  const title = cleanField(item.title);
  const sourceLabel = cleanField(item.sourceLabel);
  const summary = cleanField(item.summary);
  const mantra = cleanField(item.mantra);
  const coreMechanism = cleanField(item.coreMechanism);
  const commonPitfall = cleanField(item.commonPitfall);
  const exampleDialogue = cleanField(item.exampleDialogue);

  const rawKeyPoints = options.keyPoints ?? item.keyPoints ?? [];
  const keyPoints = rawKeyPoints
    .map((kp) => cleanField(kp))
    .filter((kp) => kp.trim().length > 0);

  const result: ExternalKnowledgeCardContext = {
    id: item.id,
    title,
    dimension: item.dimension,
    sourceLabel,
    summary,
    mantra,
    coreMechanism,
    commonPitfall,
    exampleDialogue,
    keyPoints,
    redactionCount: totalRedactions,
  };

  if (options.includeRawSourceText !== false && item.rawSourceText !== undefined) {
    const cleanedRaw = cleanField(readingPracticeText(item.rawSourceText));
    result.rawSourceText =
      options.rawSourceMaxLength && options.rawSourceMaxLength > 0
        ? clampTextForSchema(cleanedRaw, options.rawSourceMaxLength)
        : cleanedRaw;
    result.redactionCount = totalRedactions;
  }

  if (options.allowUserNote === true && typeof item.userNote === 'string') {
    result.userNote = cleanField(item.userNote);
    result.redactionCount = totalRedactions;
  }

  return result;
}
