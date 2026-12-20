/**
 * 晴语（LumiTalk）v3.0 首次启动与版本升级幂等种子服务
 *
 * 职责：
 * - 首启在单事务内幂等灌入 `src/content/knowledgeBase.ts` 的全部 192 条内置精选图书知识点（12 本书 × 4 章 × 4 知识点）；
 * - 老用户库升级时（已有 kb-1..kb-12 但缺失图书结构字段或其余 180 张卡）：
 *   仅回填缺失的图书结构字段（bookId/bookTitle/bookAuthor/bookCoverColor/chapterId/chapterIndex/chapterTitle/sectionIndex/sectionTitle/lifeCase），
 *   严禁覆盖用户已产生的 mastery、reviewCount、nextReviewAt、lastReviewedDate、userNote、bookmarked；
 * - 严格剥离 `xpReward` 等非表字段并通过 `KnowledgeItemSchema.strict()` 校验；
 * - 初始人际档案默认保持干净（支持按需显式传入选项灌入示例档案）。
 */

import {
  BUILTIN_KNOWLEDGE_BASE,
  type BuiltinKnowledgeItem,
} from '../content/knowledgeBase';
import { CareProfileSchema, KnowledgeItemSchema, LATEST_BACKUP_SCHEMA_VERSION } from '../domain/schemas';
import type { BackupSnapshot, CareProfile, IsoUtcString, KnowledgeItem } from '../domain/types';
import { getNowIsoUtc, type AppServiceDeps } from './helpers';

export interface EnsureSeededOptions {
  /** 是否在人际档案完全为空时灌入一条示例档案（默认 false，保持干净） */
  seedSampleCareProfiles?: boolean;
}

export interface SeedResult {
  seededKnowledgeCount: number;
  backfilledKnowledgeCount?: number;
  totalKnowledgeCount: number;
  seededCareProfileCount: number;
}

/** 将内容包内置条目转换为严格符合 KnowledgeItemSchema.strict() 的表记录（显式剥离 xpReward 并完整写入图书结构字段） */
export function buildBuiltinKnowledgeItem(
  builtin: BuiltinKnowledgeItem,
  timestamp: IsoUtcString
): KnowledgeItem {
  const { xpReward: _strippedXpReward, ...tableFields } = builtin;
  return KnowledgeItemSchema.parse({
    id: tableFields.id,
    title: tableFields.title,
    dimension: tableFields.dimension,
    source: tableFields.source,
    sourceLabel: tableFields.sourceLabel,
    summary: tableFields.summary,
    coreMechanism: tableFields.coreMechanism,
    commonPitfall: tableFields.commonPitfall,
    mantra: tableFields.mantra,
    exampleDialogue: tableFields.exampleDialogue,
    userNote: '',
    mastery: 'new',
    nextReviewAt: null,
    reviewCount: 0,
    bookmarked: false,
    createdAt: timestamp,
    updatedAt: timestamp,
    rawSourceText: '',
    sourceGroupId: null,
    sectionTitle: tableFields.sectionTitle ?? tableFields.chapterTitle ?? '',
    sectionIndex: tableFields.sectionIndex ?? 0,
    contentHash: null,
    lastReviewedDate: null,
    localOnly: false,
    bookId: tableFields.bookId ?? null,
    bookTitle: tableFields.bookTitle ?? '',
    bookAuthor: tableFields.bookAuthor ?? '',
    bookCoverColor: tableFields.bookCoverColor ?? '',
    chapterId: tableFields.chapterId ?? null,
    chapterIndex: tableFields.chapterIndex ?? 0,
    chapterTitle: tableFields.chapterTitle ?? '',
    lifeCase: tableFields.lifeCase ?? '',
  });
}

/**
 * 针对已存在的老版本内置知识卡（如 v2.x 升级前的 kb-1..kb-12），仅回填缺失的图书结构字段与生活案例，
 * 绝对不改动用户已有的 mastery、reviewCount、nextReviewAt、lastReviewedDate、userNote、bookmarked、localOnly 及时间戳。
 * 若字段已完整则返回 null（零无意义写入）。
 */
export function backfillBuiltinBookMetadataIfMissing(
  existing: KnowledgeItem,
  builtin: BuiltinKnowledgeItem
): KnowledgeItem | null {
  let changed = false;
  const patch: Partial<KnowledgeItem> = {};

  if (!existing.bookId && builtin.bookId) {
    patch.bookId = builtin.bookId;
    changed = true;
  }
  if (!existing.bookTitle?.trim() && builtin.bookTitle) {
    patch.bookTitle = builtin.bookTitle;
    changed = true;
  }
  if (!existing.bookAuthor?.trim() && builtin.bookAuthor) {
    patch.bookAuthor = builtin.bookAuthor;
    changed = true;
  }
  if (!existing.bookCoverColor?.trim() && builtin.bookCoverColor) {
    patch.bookCoverColor = builtin.bookCoverColor;
    changed = true;
  }
  if (!existing.chapterId && builtin.chapterId) {
    patch.chapterId = builtin.chapterId;
    changed = true;
  }
  if (
    (!existing.chapterIndex || existing.chapterIndex <= 0) &&
    builtin.chapterIndex &&
    builtin.chapterIndex > 0
  ) {
    patch.chapterIndex = builtin.chapterIndex;
    changed = true;
  }
  if (!existing.chapterTitle?.trim() && builtin.chapterTitle) {
    patch.chapterTitle = builtin.chapterTitle;
    changed = true;
  }
  if (
    (!existing.sectionIndex || existing.sectionIndex <= 0) &&
    builtin.sectionIndex &&
    builtin.sectionIndex > 0
  ) {
    patch.sectionIndex = builtin.sectionIndex;
    changed = true;
  }
  const fallbackSectionTitle = builtin.sectionTitle ?? builtin.chapterTitle ?? '';
  if (!existing.sectionTitle?.trim() && fallbackSectionTitle) {
    patch.sectionTitle = fallbackSectionTitle;
    changed = true;
  }
  if (!existing.lifeCase?.trim() && builtin.lifeCase) {
    patch.lifeCase = builtin.lifeCase;
    changed = true;
  }

  if (!changed) {
    return null;
  }

  return KnowledgeItemSchema.parse({
    ...existing,
    ...patch,
  });
}

/**
 * 幂等冷启动/版本升级灌入内置精选图书知识库：
 * - 新库：单事务批量写入全部 192 条精选图书知识点；
 * - 老库：回填已有内置卡缺失的图书结构字段（绝对保留用户学习进度/批注/收藏），并批量补齐尚未入库的内置图书知识点。
 */
export async function seedBuiltinKnowledgeIfNeeded(
  deps: Pick<AppServiceDeps, 'repository' | 'clock'>,
  options?: EnsureSeededOptions
): Promise<SeedResult> {
  const clock = deps.clock ?? (() => new Date());
  const nowIso = getNowIsoUtc(clock);

  return deps.repository.runInTransaction(async (tx) => {
    const existingItems = await tx.knowledgeRepo.listItems();
    const existingById = new Map<string, KnowledgeItem>(
      existingItems.map((item) => [item.id, item])
    );

    const missingBuiltins: KnowledgeItem[] = [];
    const backfilledBuiltins: KnowledgeItem[] = [];

    for (const builtin of BUILTIN_KNOWLEDGE_BASE) {
      const existing = existingById.get(builtin.id);
      if (!existing) {
        missingBuiltins.push(buildBuiltinKnowledgeItem(builtin, nowIso));
      } else {
        const backfilled = backfillBuiltinBookMetadataIfMissing(
          existing,
          builtin
        );
        if (backfilled) {
          backfilledBuiltins.push(backfilled);
        }
      }
    }

    const toUpsert = [...backfilledBuiltins, ...missingBuiltins];
    if (toUpsert.length > 0) {
      await tx.knowledgeRepo.upsertItems(toUpsert);
    }

    let seededCareProfileCount = 0;
    if (options?.seedSampleCareProfiles) {
      const existingProfiles = await tx.careRepo.listProfiles({
        includeArchived: true,
      });
      if (existingProfiles.length === 0) {
        const sampleProfile: CareProfile = CareProfileSchema.parse({
          id: 'care-sample-1',
          nickname: '林知夏',
          relationship: '好朋友',
          likes: '浅烘手冲咖啡、独立书店、雨后散步',
          dislikesTaboos: '不吃香菜，不喜欢临近深夜被临时催促做决定',
          careDetails: '空调房容易手脚冰凉，约饭优先选避开风口的靠窗位',
          recentEvents: '这周刚忙完一个大提案，周末想好好睡懒觉放空',
          importantDates: [
            {
              id: 'date-sample-bday',
              label: '生日',
              kind: 'annual',
              monthDay: '10-18',
            },
          ],
          archived: false,
          updatedAt: nowIso,
        });
        await tx.careRepo.upsertProfile(sampleProfile);
        seededCareProfileCount = 1;
      }
    }

    return {
      seededKnowledgeCount: missingBuiltins.length,
      backfilledKnowledgeCount: backfilledBuiltins.length,
      totalKnowledgeCount: existingItems.length + missingBuiltins.length,
      seededCareProfileCount,
    };
  });
}

/** Replace learning data in one transaction, leaving connection credentials and preferences separate. */
export function initialLearningSnapshot(now = new Date()): BackupSnapshot {
  const exportedAt = now.toISOString();
  return {
    exportVersion: 1,
    schemaVersion: LATEST_BACKUP_SCHEMA_VERSION,
    exportedAt,
    tables: {
      daily_checkins: [], thought_records: [], reward_events: [], xp_ledger: [],
      curriculum_progress: [], care_profiles: [], care_notes: [], coach_sessions: [],
      coach_messages: [], voice_sessions: [],
      knowledge_items: BUILTIN_KNOWLEDGE_BASE.map(item => buildBuiltinKnowledgeItem(item, exportedAt)),
    },
    readingState: {
      readingProgressByBook: {}, readingNotes: [], favoriteReplies: [], userInterests: [],
      bookCoversByBookId: {},
    },
  };
}

export interface SeedService {
  ensureSeeded(options?: EnsureSeededOptions): Promise<SeedResult>;
}

export function createSeedService(
  deps: Pick<AppServiceDeps, 'repository' | 'clock'>
): SeedService {
  return {
    async ensureSeeded(options?: EnsureSeededOptions): Promise<SeedResult> {
      return seedBuiltinKnowledgeIfNeeded(deps, options);
    },
  };
}
