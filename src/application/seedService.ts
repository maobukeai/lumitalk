/**
 * 晴语（LumiTalk）启动与版本升级幂等清理服务
 *
 * 职责：
 * - 不再随包灌入任何内置精读图书；
 * - 老版本升级时，在单事务内自动清理历史遗留的、且无用户批注也未收藏的 `source === 'builtin'` 卡片；
 * - 若用户曾对某张旧内置卡写过个人笔记（`userNote` 非空）或加入收藏（`bookmarked === true`），严格保留，绝不丢失用户数据；
 * - 初始人际档案默认保持干净（支持按需显式传入选项灌入示例档案）。
 */

import type { BuiltinKnowledgeItem } from '../content/knowledgeBase';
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
  removedBuiltinCount?: number;
  totalKnowledgeCount: number;
  seededCareProfileCount: number;
}

/** 将条目转换为严格符合 KnowledgeItemSchema.strict() 的表记录（显式剥离 xpReward 并完整写入图书结构字段） */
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
 * 针对已存在的老版本内置知识卡回填缺失的图书结构字段（历史兼容工具函数）。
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

/** 判断一条旧内置卡是否可安全移除（无用户批注且未收藏） */
export function isRemovableLegacyBuiltinItem(item: KnowledgeItem): boolean {
  return (
    item.source === 'builtin' &&
    item.userNote.trim().length === 0 &&
    !item.bookmarked
  );
}

/**
 * 幂等冷启动/版本升级服务：
 * - 新库：不再写入任何内置图书，知识库默认保持为空；
 * - 老库：自动清理历史遗留且无用户批注、未收藏的内置卡（保留用户写过笔记或收藏的卡片）。
 */
export async function seedBuiltinKnowledgeIfNeeded(
  deps: Pick<AppServiceDeps, 'repository' | 'clock'>,
  options?: EnsureSeededOptions
): Promise<SeedResult> {
  const clock = deps.clock ?? (() => new Date());
  const nowIso = getNowIsoUtc(clock);

  // 冷启动热路径优化：不需写入示例人际档案时，先只读检查是否存在待清理的旧内置卡，
  // 若已无遗留卡则直接返回，避免每次冷启动都开启排他写事务（BEGIN IMMEDIATE / IDB 全库锁）。
  if (!options?.seedSampleCareProfiles) {
    const existingItems = await deps.repository.knowledgeRepo.listItems();
    const hasRemovable = existingItems.some(isRemovableLegacyBuiltinItem);
    if (!hasRemovable) {
      return {
        seededKnowledgeCount: 0,
        backfilledKnowledgeCount: 0,
        removedBuiltinCount: 0,
        totalKnowledgeCount: existingItems.length,
        seededCareProfileCount: 0,
      };
    }
  }

  return deps.repository.runInTransaction(async (tx) => {
    const existingItems = await tx.knowledgeRepo.listItems();
    const removableIds = existingItems
      .filter(isRemovableLegacyBuiltinItem)
      .map((item) => item.id);

    let removedBuiltinCount = 0;
    if (removableIds.length > 0 && tx.knowledgeRepo.deleteItems) {
      await tx.knowledgeRepo.deleteItems(removableIds);
      removedBuiltinCount = removableIds.length;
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
      seededKnowledgeCount: 0,
      backfilledKnowledgeCount: 0,
      removedBuiltinCount,
      totalKnowledgeCount: Math.max(0, existingItems.length - removedBuiltinCount),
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
      knowledge_items: [],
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
