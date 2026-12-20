/**
 * 晴语（LumiTalk）v2.0 教练复盘原句核验与对练评分换算引擎
 * 纯 TypeScript，零 React / SQLite / 网络 / 系统时钟副作用。
 */

import { RoleplayScoresSchema } from './schemas';
import type { RoleplayReview, RoleplayRewrite } from './types';

// ---------------------------------------------------------------------------
// 类型定义
// ---------------------------------------------------------------------------

export interface RewriteValidationResult {
  valid: boolean;
  validRewrites: RoleplayRewrite[];
  invalidRewrites: RoleplayRewrite[];
  invalidIndices: number[];
}

export interface RoleplayXpBreakdown {
  empathy: number;
  expression: number;
}

// ---------------------------------------------------------------------------
// 1. 复盘原句轻量归一化与来源校验（防虚构原句 + 防标点误杀）
// ---------------------------------------------------------------------------

const OUTER_QUOTE_PAIRS: ReadonlyArray<readonly [string, string]> = [
  ['"', '"'],
  ["'", "'"],
  ['“', '”'],
  ['‘', '’'],
  ['「', '」'],
  ['『', '』'],
  ['《', '》'],
];

const EDGE_QUOTES_REGEX = /^[""''“”‘’「」『』《》]+|[""''“”‘’「」『』《》]+$/g;
const STRIP_NON_CONTENT_REGEX = /[\s\p{P}\p{S}]+/gu;
const MEANINGFUL_CHAR_REGEX = /[\p{Script=Han}A-Za-z0-9]/gu;
const SENTENCE_TERMINATOR_REGEX = /[。！？!?;；\n]/;
const CLAUSE_SEPARATOR_REGEX = /[，,、\s]/;

/**
 * 判断一段用户发言是否构成有效沟通内容：
 * 去除所有空白、中英文标点与符号后，至少需要包含 >= 2 个有效中文汉字或字母数字字符。
 * 例如 "。"、"..."、"？"、"   "、"嗯" 等均返回 false。
 */
export function isMeaningfulUtterance(text: string): boolean {
  if (typeof text !== 'string') {
    return false;
  }
  const stripped = text.replace(STRIP_NON_CONTENT_REGEX, '');
  if (stripped.length < 2) {
    return false;
  }
  const matches = stripped.match(MEANINGFUL_CHAR_REGEX);
  return (matches?.length ?? 0) >= 2;
}

/**
 * 按完整句/短句边界安全截取文本片段：
 * - 当 `appendEllipsis` 为 false（默认，用于 `rewrites[].original`）时，保证返回值为原文本的真实连续子串，
 *   不附加省略号，从而严格通过 `validateRewriteOriginals` 来源核验；
 * - 当 `appendEllipsis` 为 true（用于 `improved` / `reason` / `highlights` 等展示文案）时，
 *   非句末截断会平滑附加单个 `…`，且总长度严格不超过 `maxLength`。
 */
export function extractSentenceBoundarySnippet(
  text: string,
  maxLength: number,
  options?: { appendEllipsis?: boolean }
): string {
  if (typeof text !== 'string' || maxLength <= 0) {
    return '';
  }
  const trimmed = text.trim();
  if (trimmed.length === 0) {
    return '';
  }
  if (trimmed.length <= maxLength) {
    return trimmed;
  }

  const appendEllipsis = options?.appendEllipsis === true;
  const budget = appendEllipsis ? Math.max(1, maxLength - 1) : maxLength;
  const windowText = trimmed.slice(0, budget);
  const minBoundaryIndex = Math.min(
    Math.floor(budget * 0.4),
    Math.max(16, Math.floor(budget * 0.25))
  );

  // 1. 优先在完整句末标点（句号/感叹号/问号/分号/换行）处收口
  for (let i = windowText.length - 1; i >= minBoundaryIndex; i -= 1) {
    if (SENTENCE_TERMINATOR_REGEX.test(windowText[i]!)) {
      const candidate = windowText.slice(0, i + 1).trim();
      if (candidate.length > 0) {
        return candidate;
      }
    }
  }

  // 2. 次选在短句逗号/顿号/空白边界处截断
  for (let i = windowText.length - 1; i >= minBoundaryIndex; i -= 1) {
    if (CLAUSE_SEPARATOR_REGEX.test(windowText[i]!)) {
      const candidate = windowText.slice(0, i).trim();
      if (candidate.length > 0) {
        return appendEllipsis ? `${candidate}…` : candidate;
      }
    }
  }

  // 3. 无标点极长文本硬截断（避免切破 UTF-16 代理对）
  let cutLen = budget;
  if (cutLen > 1) {
    const lastCode = windowText.charCodeAt(cutLen - 1);
    if (lastCode >= 0xd800 && lastCode <= 0xdbff) {
      cutLen -= 1;
    }
  }
  const hardCut = windowText.slice(0, cutLen).trim();
  if (hardCut.length === 0) {
    return '';
  }
  return appendEllipsis ? `${hardCut}…` : hardCut;
}

/**
 * 对用户发言或 AI 复盘原句做轻量归一化：
 * 1. 去首尾空白；
 * 2. 剥离外层成对或孤立引号；
 * 3. 将连续空白（含全角空格、换行、制表符）折叠为单个空格；
 * 4. 统一常见全半角标点（避免中英文标点差异误杀合法复盘）。
 */
export function normalizeUtteranceForMatch(text: string): string {
  let result = text.trim();

  // 循环剥离成对外层引号与空白
  let changed = true;
  while (changed && result.length >= 2) {
    changed = false;
    for (const [open, close] of OUTER_QUOTE_PAIRS) {
      if (result.startsWith(open) && result.endsWith(close)) {
        result = result.slice(open.length, result.length - close.length).trim();
        changed = true;
        break;
      }
    }
  }

  result = result
    .replace(EDGE_QUOTES_REGEX, '')
    .replace(/[？]/g, '?')
    .replace(/[！]/g, '!')
    .replace(/[，]/g, ',')
    .replace(/[。]/g, '.')
    .replace(/[：]/g, ':')
    .replace(/[；]/g, ';')
    .replace(/\s+/g, ' ')
    .trim();

  return result;
}

/**
 * 核验对练复盘中每条 `rewrites[].original` 是否真实来源于某条用户发言（允许作为连续子串匹配）。
 * 拦截 AI 凭空虚构的用户原句。
 */
export function validateRewriteOriginals(
  rewrites: readonly RoleplayRewrite[],
  userMessages: readonly string[]
): RewriteValidationResult {
  const normalizedMessages = userMessages
    .map(normalizeUtteranceForMatch)
    .filter((msg) => msg.length > 0);

  const validRewrites: RoleplayRewrite[] = [];
  const invalidRewrites: RoleplayRewrite[] = [];
  const invalidIndices: number[] = [];

  for (let i = 0; i < rewrites.length; i += 1) {
    const rewrite = rewrites[i]!;
    const normalizedOriginal = normalizeUtteranceForMatch(rewrite.original);

    const matched =
      normalizedOriginal.length > 0 &&
      normalizedMessages.some((msg) => msg.includes(normalizedOriginal));

    if (matched) {
      validRewrites.push(rewrite);
    } else {
      invalidRewrites.push(rewrite);
      invalidIndices.push(i);
    }
  }

  return {
    valid: invalidRewrites.length === 0,
    validRewrites,
    invalidRewrites,
    invalidIndices,
  };
}

// ---------------------------------------------------------------------------
// 2. 对练/语音四项评分本地 XP 换算
// ---------------------------------------------------------------------------

/**
 * 本地换算对练/语音四项评分（严格经 RoleplayScoresSchema 校验，严禁信任外部 XP）：
 * - empathy = scores.empathy + scores.boundary（2..10 XP）
 * - expression = scores.clarity + scores.relaxation（2..10 XP）
 */
export function computeRoleplayXp(
  review: Pick<RoleplayReview, 'scores'>
): RoleplayXpBreakdown {
  const scores = RoleplayScoresSchema.parse(review.scores);
  return {
    empathy: scores.empathy + scores.boundary,
    expression: scores.clarity + scores.relaxation,
  };
}
