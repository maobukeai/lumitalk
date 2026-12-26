/**
 * 晴语（LumiTalk）v2.0 人际细心档案重要日期提醒与脱敏摘要引擎
 * 纯 TypeScript，零 React / SQLite / 网络 / 系统时钟副作用。
 */

import type {
  CareProfile,
  LocalDateString,
  UpcomingDateReminder,
} from './types';

// ---------------------------------------------------------------------------
// 常量与类型定义
// ---------------------------------------------------------------------------

export const MAX_PROFILE_DRAFT_LENGTH = 400;

/** 允许进入军师脱敏摘要的字段白名单（严格排除 id / nickname / importantDates / 流水） */
export const PROFILE_DRAFT_ALLOWED_FIELDS = [
  'relationship',
  'likes',
  'dislikesTaboos',
  'careDetails',
  'recentEvents',
] as const;

export type ProfileDraftField = (typeof PROFILE_DRAFT_ALLOWED_FIELDS)[number];

const FIELD_LABELS: Record<ProfileDraftField, string> = {
  relationship: '关系',
  likes: '喜好',
  dislikesTaboos: '忌口与避雷',
  careDetails: '贴心细节',
  recentEvents: '近期动态',
};

const ALLOWED_FIELD_SET = new Set<string>(PROFILE_DRAFT_ALLOWED_FIELDS);

// ---------------------------------------------------------------------------
// 纯日历运算辅助
// ---------------------------------------------------------------------------

const LOCAL_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_DAY_REGEX = /^\d{2}-\d{2}$/;
const MS_PER_DAY = 86_400_000;

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function parseLocalDate(dateStr: LocalDateString): {
  year: number;
  month: number;
  day: number;
  epochDay: number;
} {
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
  return {
    year,
    month,
    day,
    epochDay: Math.floor(utcMs / MS_PER_DAY),
  };
}

function formatYmd(year: number, month: number, day: number): LocalDateString {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function formatEpochDay(epochDay: number): LocalDateString {
  const d = new Date(epochDay * MS_PER_DAY);
  return formatYmd(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

function parseMonthDay(monthDay: string): { month: number; day: number } {
  if (!MONTH_DAY_REGEX.test(monthDay)) {
    throw new Error(`非法月日格式（需 MM-DD）：${monthDay}`);
  }
  const [mStr, dStr] = monthDay.split('-');
  const month = Number(mStr);
  const day = Number(dStr);
  const check = new Date(Date.UTC(2024, month - 1, day));
  if (check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) {
    throw new Error(`非法月日：${monthDay}`);
  }
  return { month, day };
}

// ---------------------------------------------------------------------------
// 1. 近 N 天重要日期提醒（含过期隐藏、跨年、闰日仅闰年处理）
// ---------------------------------------------------------------------------

/**
 * 汇总未归档人际档案中在 `[todayDate, todayDate + windowDays]` 内到来的重要日期，按临近天数升序返回。
 * - `once`：过期（daysUntil < 0）或超出窗口即隐藏。
 * - `annual`：支持跨年（如 12-30 -> 次年 01-02）；闰日 `02-29` 仅在闰年触发。
 */
export function getUpcomingDates(
  profiles: readonly CareProfile[],
  todayDate: LocalDateString,
  windowDays = 7
): UpcomingDateReminder[] {
  const today = parseLocalDate(todayDate);
  const normalizedWindow = Math.floor(windowDays);
  if (!Number.isFinite(windowDays) || normalizedWindow < 0) {
    throw new Error(`提醒窗口天数必须为非负整数：${windowDays}`);
  }

  const endDate = parseLocalDate(formatEpochDay(today.epochDay + normalizedWindow));
  const reminders: UpcomingDateReminder[] = [];

  for (const profile of profiles) {
    if (profile.archived) {
      continue;
    }

    const dates = Array.isArray(profile.importantDates) ? profile.importantDates : [];
    for (const item of dates) {
      if (item.kind === 'once') {
        const target = parseLocalDate(item.date);
        const daysUntil = target.epochDay - today.epochDay;
        if (daysUntil >= 0 && daysUntil <= normalizedWindow) {
          reminders.push({
            profileId: profile.id,
            nickname: profile.nickname,
            dateId: item.id,
            label: item.label,
            kind: 'once',
            targetDate: item.date,
            daysUntil,
          });
        }
      } else {
        const { month, day } = parseMonthDay(item.monthDay);
        for (let year = today.year; year <= endDate.year; year += 1) {
          if (month === 2 && day === 29 && !isLeapYear(year)) {
            continue;
          }
          const targetDate = formatYmd(year, month, day);
          const target = parseLocalDate(targetDate);
          const daysUntil = target.epochDay - today.epochDay;
          if (daysUntil >= 0 && daysUntil <= normalizedWindow) {
            reminders.push({
              profileId: profile.id,
              nickname: profile.nickname,
              dateId: item.id,
              label: item.label,
              kind: 'annual',
              targetDate,
              daysUntil,
            });
          }
        }
      }
    }
  }

  reminders.sort((a, b) => {
    if (a.daysUntil !== b.daysUntil) return a.daysUntil - b.daysUntil;
    if (a.targetDate !== b.targetDate) {
      return a.targetDate.localeCompare(b.targetDate);
    }
    if (a.profileId !== b.profileId) {
      return a.profileId.localeCompare(b.profileId);
    }
    return a.dateId.localeCompare(b.dateId);
  });

  return reminders;
}

// ---------------------------------------------------------------------------
// 2. 军师外发脱敏人物摘要构造（默认不附带、白名单字段、<= 400 字）
// ---------------------------------------------------------------------------

/**
 * 构造可预览确认的脱敏人物摘要：
 * - `selectedFields` 默认为空数组，返回空串（默认绝不附带）。
 * - 严格按白名单提取字段，强制排除 `id`、`nickname`、`importantDates` 及任何照顾流水。
 * - 总长度硬截断至 `<= 400` 字。
 */
export function buildProfileDraft(
  profile: CareProfile | null | undefined,
  selectedFields: readonly ProfileDraftField[] = []
): string {
  if (!profile || selectedFields.length === 0) {
    return '';
  }

  const seen = new Set<ProfileDraftField>();
  const parts: string[] = [];

  for (const rawField of selectedFields) {
    if (!ALLOWED_FIELD_SET.has(rawField)) {
      continue;
    }
    const field = rawField as ProfileDraftField;
    if (seen.has(field)) {
      continue;
    }
    seen.add(field);

    const rawValue = profile[field];
    const value = typeof rawValue === 'string' ? rawValue.trim() : '';
    if (value.length === 0) {
      continue;
    }

    parts.push(`${FIELD_LABELS[field]}：${value}`);
  }

  if (parts.length === 0) {
    return '';
  }

  const joined = parts.join('；');
  if (joined.length <= MAX_PROFILE_DRAFT_LENGTH) {
    return joined;
  }
  return `${joined.slice(0, MAX_PROFILE_DRAFT_LENGTH - 1)}…`;
}
