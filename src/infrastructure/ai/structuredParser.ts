/**
 * 晴语（LumiTalk）v2.0 AI 结构化 JSON 解析与 Zod 强校验器
 *
 * 支持解析：
 * 1. 纯 JSON 字符串
 * 2. Markdown 代码围栏 JSON（```json ... ``` 或 ``` ... ```）
 * 3. 含少量前后导说明文本时的首个完整 JSON 对象/数组
 *
 * 校验失败时永不抛未捕获异常，而是返回 `{ ok: false, rawText, reason }`
 * 供上层或前端优雅降级为纯文本展示。
 */

import type { ZodError, ZodType } from 'zod';
import { DynamicScenarioTurnSchema } from '../../domain/schemas';
import type {
  ContentGenerationSource,
  DynamicScenarioTurn,
  ScenarioOptionQuality,
} from '../../domain/types';

export type StructuredParseResult<T> =
  | {
      ok: true;
      data: T;
      rawText: string;
    }
  | {
      ok: false;
      rawText: string;
      reason: string;
      issues?: string[];
    };

const FENCED_JSON_REGEX = /```(?:json|JSON)?\s*([\s\S]*?)```/g;

/**
 * 从字符串中提取第一个括号平衡的 JSON 对象或数组片段，
 * 正确跳过字符串字面量与转义字符，避免被文本中的花括号误导。
 */
function extractBalancedJson(text: string): string | null {
  const startIndex = (() => {
    const objIdx = text.indexOf('{');
    const arrIdx = text.indexOf('[');
    if (objIdx === -1) return arrIdx;
    if (arrIdx === -1) return objIdx;
    return Math.min(objIdx, arrIdx);
  })();

  if (startIndex === -1) return null;

  const openChar = text[startIndex];
  const closeChar = openChar === '{' ? '}' : ']';

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = startIndex; i < text.length; i += 1) {
    const ch = text[i];

    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      continue;
    }

    if (ch === openChar) {
      depth += 1;
    } else if (ch === closeChar) {
      depth -= 1;
      if (depth === 0) {
        return text.slice(startIndex, i + 1).trim();
      }
    }
  }

  return null;
}

/**
 * 剥离 Markdown 代码围栏与前后噪声，提取候选 JSON 文本列表（按优先级排序）。
 */
export function extractJsonCandidates(rawText: string): string[] {
  const trimmed = rawText.trim();
  if (!trimmed) return [];

  const candidates: string[] = [];
  const seen = new Set<string>();

  const pushUnique = (value: string | null | undefined) => {
    if (!value) return;
    const normalized = value.trim();
    if (!normalized || seen.has(normalized)) return;
    seen.add(normalized);
    candidates.push(normalized);
  };

  // 1. 优先提取 Markdown 代码围栏内容
  FENCED_JSON_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null = FENCED_JSON_REGEX.exec(trimmed);
  while (match !== null) {
    const inner = match[1];
    if (inner) {
      pushUnique(inner);
      pushUnique(extractBalancedJson(inner));
    }
    match = FENCED_JSON_REGEX.exec(trimmed);
  }

  // 2. 直接尝试整体文本
  pushUnique(trimmed);

  // 3. 兜底提取最外层平衡 JSON 片段
  pushUnique(extractBalancedJson(trimmed));

  return candidates;
}

function formatZodIssues(error: ZodError): string[] {
  return error.issues.map((issue) => {
    const path = issue.path.length > 0 ? issue.path.map(String).join('.') : 'root';
    return `${path}: ${issue.message}`;
  });
}

/**
 * 解析并按 Zod Schema（建议使用 `.strict()`）强校验模型输出。
 */
export function parseStructuredJson<T>(
  rawText: string,
  schema: ZodType<T>
): StructuredParseResult<T> {
  if (typeof rawText !== 'string' || rawText.trim().length === 0) {
    return {
      ok: false,
      rawText: typeof rawText === 'string' ? rawText : '',
      reason: '模型返回内容为空，无法解析为结构化数据。',
    };
  }

  const candidates = extractJsonCandidates(rawText);
  let lastSyntaxError: string | null = null;
  let parsedValue: unknown = undefined;
  let hasParsedJson = false;

  for (const candidate of candidates) {
    try {
      parsedValue = JSON.parse(candidate);
      hasParsedJson = true;
      break;
    } catch (err) {
      lastSyntaxError =
        err instanceof Error ? err.message : 'JSON 语法解析失败';
    }
  }

  if (!hasParsedJson) {
    return {
      ok: false,
      rawText,
      reason: lastSyntaxError
        ? `返回内容不是合法的 JSON 格式（${lastSyntaxError}）。`
        : '未能从返回内容中提取合法的 JSON 数据。',
    };
  }

  const validation = schema.safeParse(parsedValue);
  if (!validation.success) {
    const issues = formatZodIssues(validation.error);
    return {
      ok: false,
      rawText,
      reason: `结构化字段校验未通过：${issues.slice(0, 3).join('；')}`,
      issues,
    };
  }

  return {
    ok: true,
    data: validation.data,
    rawText,
  };
}

export interface ParseDynamicScenarioTurnOptions {
  source?: ContentGenerationSource;
  validKnowledgeIds?: ReadonlySet<string>;
  fallbackKnowledgeIds?: readonly string[];
  requireAllQualities?: boolean;
}

const REQUIRED_SCENARIO_QUALITIES: readonly ScenarioOptionQuality[] = [
  'optimal',
  'good',
  'risky',
];

/**
 * 校验并解析 AI 生成的动态情景回合（严格对齐 DynamicScenarioTurnSchema）：
 * - 自动容错补齐缺失的 `source` 字段（默认 `'ai'`）；
 * - 若传入 `validKnowledgeIds`，自动过滤模型幻觉捏造的 citedKnowledgeIds；
 * - 默认强制核验 options 涵盖 optimal / good / risky 三档情商选项且选项 ID 唯一。
 */
export function parseDynamicScenarioTurn(
  rawText: string,
  options: ParseDynamicScenarioTurnOptions = {}
): StructuredParseResult<DynamicScenarioTurn> {
  if (typeof rawText !== 'string' || rawText.trim().length === 0) {
    return {
      ok: false,
      rawText: typeof rawText === 'string' ? rawText : '',
      reason: '模型返回内容为空，无法解析为动态情景回合。',
    };
  }

  const candidates = extractJsonCandidates(rawText);
  let lastSyntaxError: string | null = null;
  let parsedValue: unknown = undefined;
  let hasParsedJson = false;

  for (const candidate of candidates) {
    try {
      parsedValue = JSON.parse(candidate);
      hasParsedJson = true;
      break;
    } catch (err) {
      lastSyntaxError =
        err instanceof Error ? err.message : 'JSON 语法解析失败';
    }
  }

  if (!hasParsedJson || !parsedValue || typeof parsedValue !== 'object' || Array.isArray(parsedValue)) {
    return {
      ok: false,
      rawText,
      reason: lastSyntaxError
        ? `返回内容不是合法的动态情景 JSON 对象（${lastSyntaxError}）。`
        : '未能从返回内容中提取合法的动态情景 JSON 对象。',
    };
  }

  const normalizedRecord: Record<string, unknown> = {
    ...(parsedValue as Record<string, unknown>),
  };

  if (normalizedRecord.source === undefined) {
    normalizedRecord.source = options.source ?? 'ai';
  }

  if (Array.isArray(normalizedRecord.citedKnowledgeIds)) {
    const rawIds = normalizedRecord.citedKnowledgeIds.filter(
      (item): item is string => typeof item === 'string' && item.trim().length > 0
    );
    const filteredIds = options.validKnowledgeIds
      ? rawIds.filter((id) => options.validKnowledgeIds!.has(id))
      : rawIds;
    const deduped = Array.from(new Set(filteredIds));
    normalizedRecord.citedKnowledgeIds =
      deduped.length > 0
        ? deduped
        : [...(options.fallbackKnowledgeIds ?? [])];
  } else if (options.fallbackKnowledgeIds) {
    normalizedRecord.citedKnowledgeIds = [...options.fallbackKnowledgeIds];
  }

  const validation = DynamicScenarioTurnSchema.safeParse(normalizedRecord);
  if (!validation.success) {
    const issues = formatZodIssues(validation.error);
    return {
      ok: false,
      rawText,
      reason: `动态情景回合字段校验未通过：${issues.slice(0, 3).join('；')}`,
      issues,
    };
  }

  const optionIds = new Set<string>();
  for (const opt of validation.data.options) {
    if (optionIds.has(opt.id)) {
      return {
        ok: false,
        rawText,
        reason: `动态情景选项 ID 重复：${opt.id}`,
        issues: [`options: 重复选项 id=${opt.id}`],
      };
    }
    optionIds.add(opt.id);
  }

  if (options.requireAllQualities !== false) {
    const qualities = new Set(validation.data.options.map((opt) => opt.quality));
    const missing = REQUIRED_SCENARIO_QUALITIES.filter((q) => !qualities.has(q));
    if (missing.length > 0) {
      return {
        ok: false,
        rawText,
        reason: `动态情景选项缺少必要的情商档位：${missing.join(', ')}`,
        issues: [`options: 缺少档位 ${missing.join(', ')}`],
      };
    }
  }

  return {
    ok: true,
    data: validation.data,
    rawText,
  };
}
