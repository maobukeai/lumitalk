/**
 * Store 层的用户输入校验（小确幸、陪练消息、情绪记录）。
 * 纯函数，无副作用；从 useAppStore.ts 拆出，useAppStore 仍原样 re-export，调用方无需改动。
 */

import { extractErrorMessage } from '../application/helpers';

export const GOOD_THING_MAX_LENGTH = 300;
export const ROLEPLAY_MESSAGE_MAX_LENGTH = 2000;

export interface GoodThingsValidationSuccess {
  ok: true;
  cleaned: string[];
}

export interface GoodThingsValidationFailure {
  ok: false;
  error: string;
  itemIndex?: number;
  excessChars?: number;
}

export type GoodThingsValidationResult =
  | GoodThingsValidationSuccess
  | GoodThingsValidationFailure;

export function validateGoodThingsInput(
  goodThings: readonly string[]
): GoodThingsValidationResult {
  const cleaned: string[] = [];
  for (let i = 0; i < goodThings.length; i += 1) {
    const raw = goodThings[i];
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    if (trimmed.length > GOOD_THING_MAX_LENGTH) {
      const excessChars = trimmed.length - GOOD_THING_MAX_LENGTH;
      return {
        ok: false,
        itemIndex: i,
        excessChars,
        error: `第 ${i + 1} 条小确幸最多 ${GOOD_THING_MAX_LENGTH} 字，当前 ${trimmed.length} 字（超出 ${excessChars} 字），请精简后再保存`,
      };
    }
    cleaned.push(trimmed);
  }
  if (cleaned.length === 0) {
    return {
      ok: false,
      error: '请先写下至少一件今天的小确幸',
    };
  }
  return { ok: true, cleaned: cleaned.slice(0, 3) };
}

export interface RoleplayMessageValidationSuccess {
  ok: true;
  cleaned: string;
}

export interface RoleplayMessageValidationFailure {
  ok: false;
  error: string;
  excessChars?: number;
}

export type RoleplayMessageValidationResult =
  | RoleplayMessageValidationSuccess
  | RoleplayMessageValidationFailure;

export function validateRoleplayMessageInput(
  content: string
): RoleplayMessageValidationResult {
  const cleaned = typeof content === 'string' ? content.trim() : '';
  if (!cleaned) {
    return {
      ok: false,
      error: '请先输入你想说的话再发送',
    };
  }
  if (cleaned.length > ROLEPLAY_MESSAGE_MAX_LENGTH) {
    const excessChars = cleaned.length - ROLEPLAY_MESSAGE_MAX_LENGTH;
    return {
      ok: false,
      excessChars,
      error: `单条陪练消息最多 ${ROLEPLAY_MESSAGE_MAX_LENGTH} 字，当前 ${cleaned.length} 字（超出 ${excessChars} 字），请精简后再发送`,
    };
  }
  return { ok: true, cleaned };
}

export function toChineseGoodThingsErrorMessage(err: unknown): string {
  const raw = extractErrorMessage(err).trim();
  if (
    !raw ||
    /\b(ZodError|String must contain|too_big|too_small|invalid_type|Expected string|Invalid input)\b/i.test(
      raw
    )
  ) {
    return `保存失败：每条小确幸请保持在 1~${GOOD_THING_MAX_LENGTH} 字以内`;
  }
  return raw;
}

export const THOUGHT_FIELD_MAX_LENGTH = 1000;

export type ThoughtFieldKey =
  | 'fact'
  | 'feeling'
  | 'assumption'
  | 'actionableStep';

export const THOUGHT_FIELD_LABELS: Record<ThoughtFieldKey, string> = {
  fact: '客观事实',
  feeling: '此刻感受',
  assumption: '我的猜测',
  actionableStep: '可控下一步',
};

export interface ThoughtRecordValidationSuccess {
  ok: true;
  cleaned: {
    fact: string;
    feeling: string;
    assumption: string;
    actionableStep: string;
  };
}

export interface ThoughtRecordValidationFailure {
  ok: false;
  field: ThoughtFieldKey;
  message: string;
  fieldErrors: Partial<Record<ThoughtFieldKey, string>>;
}

export type ThoughtRecordValidationResult =
  | ThoughtRecordValidationSuccess
  | ThoughtRecordValidationFailure;

export function validateThoughtRecordInput(input: {
  fact: string;
  feeling: string;
  assumption: string;
  actionableStep: string;
}): ThoughtRecordValidationResult {
  const cleaned = {
    fact: input.fact.trim(),
    feeling: input.feeling.trim(),
    assumption: input.assumption.trim(),
    actionableStep: input.actionableStep.trim(),
  };

  const fields: readonly ThoughtFieldKey[] = [
    'fact',
    'feeling',
    'assumption',
    'actionableStep',
  ];
  const fieldErrors: Partial<Record<ThoughtFieldKey, string>> = {};
  let firstField: ThoughtFieldKey | null = null;

  for (const key of fields) {
    const value = cleaned[key];
    const label = THOUGHT_FIELD_LABELS[key];
    if (value.length === 0) {
      fieldErrors[key] = `请先填写「${label}」`;
      if (!firstField) firstField = key;
    } else if (value.length > THOUGHT_FIELD_MAX_LENGTH) {
      fieldErrors[key] =
        `「${label}」最多 ${THOUGHT_FIELD_MAX_LENGTH} 字，当前 ${value.length} 字，请精简后再保存`;
      if (!firstField) firstField = key;
    }
  }

  if (firstField) {
    return {
      ok: false,
      field: firstField,
      message: fieldErrors[firstField]!,
      fieldErrors,
    };
  }

  return { ok: true, cleaned };
}

export function toChineseThoughtErrorMessage(err: unknown): string {
  const raw = extractErrorMessage(err).trim();
  if (
    !raw ||
    /\b(ZodError|String must contain|too_big|too_small|invalid_type|Expected string|Invalid input)\b/i.test(
      raw
    )
  ) {
    return `保存失败：请检查 4 项内容是否完整且每项不超过 ${THOUGHT_FIELD_MAX_LENGTH} 字`;
  }
  return raw;
}
