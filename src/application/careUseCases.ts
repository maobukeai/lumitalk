/**
 * 晴语（LumiTalk）v2.0 人际细心档案与照顾流水应用用例
 *
 * 覆盖：
 * - `listCareProfiles`：查询未归档/全部人际档案
 * - `createCareProfile`：新建人际细心档案
 * - `updateCareProfile`：更新人际档案（含归档/恢复、重要日期）
 * - `addCareNote`：新增照顾流水，仅 `noteType === 'action'` 在单事务内幂等发 5 care XP
 * - `listCareNotes`：读取某档案的照顾流水
 * - `getUpcomingReminders`：汇总近 N 天重要日期提醒
 */

import { getUpcomingDates } from '../domain/careEngine';
import { calculateReward } from '../domain/growthEngine';
import { CareNoteSchema, CareProfileSchema } from '../domain/schemas';
import type {
  CareNote,
  CareNoteType,
  CareProfile,
  ImportantDate,
  LocalDateString,
  UpcomingDateReminder,
} from '../domain/types';
import {
  applyRewardInTransaction,
  defaultIdGenerator,
  getNowIsoUtc,
  getTodayLocalDate,
  type AppServiceDeps,
  type RewardSettlement,
} from './helpers';

export interface CreateCareProfileInput {
  id?: string;
  nickname: string;
  relationship: string;
  likes?: string;
  dislikesTaboos?: string;
  careDetails?: string;
  recentEvents?: string;
  importantDates?: ImportantDate[];
}

export type UpdateCareProfilePatch = Partial<
  Omit<CareProfile, 'id' | 'updatedAt'>
>;

export interface AddCareNoteInput {
  id?: string;
  profileId: string;
  noteType: CareNoteType;
  content: string;
}

export interface AddCareNoteResult {
  note: CareNote;
  reward: RewardSettlement;
}

export interface CareUseCases {
  listCareProfiles(options?: { includeArchived?: boolean }): Promise<CareProfile[]>;
  createCareProfile(input: CreateCareProfileInput): Promise<CareProfile>;
  updateCareProfile(
    id: string,
    patch: UpdateCareProfilePatch
  ): Promise<CareProfile>;
  addCareNote(input: AddCareNoteInput): Promise<AddCareNoteResult>;
  listCareNotes(profileId: string): Promise<CareNote[]>;
  getUpcomingReminders(
    todayDate?: LocalDateString,
    windowDays?: number
  ): Promise<UpcomingDateReminder[]>;
}

export function createCareUseCases(
  deps: Pick<AppServiceDeps, 'repository' | 'clock' | 'idGenerator'>
): CareUseCases {
  const clock = deps.clock ?? (() => new Date());
  const idGenerator = deps.idGenerator ?? defaultIdGenerator;

  return {
    async listCareProfiles(options?: {
      includeArchived?: boolean;
    }): Promise<CareProfile[]> {
      return deps.repository.careRepo.listProfiles(options);
    },

    async createCareProfile(
      input: CreateCareProfileInput
    ): Promise<CareProfile> {
      const nowIso = getNowIsoUtc(clock);
      const profile = CareProfileSchema.parse({
        id: input.id?.trim() || idGenerator('care'),
        nickname: input.nickname.trim(),
        relationship: input.relationship.trim(),
        likes: (input.likes ?? '').trim(),
        dislikesTaboos: (input.dislikesTaboos ?? '').trim(),
        careDetails: (input.careDetails ?? '').trim(),
        recentEvents: (input.recentEvents ?? '').trim(),
        importantDates: input.importantDates ?? [],
        archived: false,
        updatedAt: nowIso,
      });

      await deps.repository.runInTransaction(async (tx) => {
        await tx.careRepo.upsertProfile(profile);
      });

      return profile;
    },

    async updateCareProfile(
      id: string,
      patch: UpdateCareProfilePatch
    ): Promise<CareProfile> {
      const nowIso = getNowIsoUtc(clock);

      return deps.repository.runInTransaction(async (tx) => {
        const existing = await tx.careRepo.getProfile(id);
        if (!existing) {
          throw new Error(`找不到指定人际档案：${id}`);
        }

        const updated = CareProfileSchema.parse({
          ...existing,
          ...patch,
          id: existing.id,
          nickname:
            patch.nickname !== undefined
              ? patch.nickname.trim()
              : existing.nickname,
          relationship:
            patch.relationship !== undefined
              ? patch.relationship.trim()
              : existing.relationship,
          likes:
            patch.likes !== undefined ? patch.likes.trim() : existing.likes,
          dislikesTaboos:
            patch.dislikesTaboos !== undefined
              ? patch.dislikesTaboos.trim()
              : existing.dislikesTaboos,
          careDetails:
            patch.careDetails !== undefined
              ? patch.careDetails.trim()
              : existing.careDetails,
          recentEvents:
            patch.recentEvents !== undefined
              ? patch.recentEvents.trim()
              : existing.recentEvents,
          updatedAt: nowIso,
        });

        await tx.careRepo.upsertProfile(updated);
        return updated;
      });
    },

    async addCareNote(input: AddCareNoteInput): Promise<AddCareNoteResult> {
      const nowIso = getNowIsoUtc(clock);
      const note = CareNoteSchema.parse({
        id: input.id?.trim() || idGenerator('note'),
        profileId: input.profileId.trim(),
        noteType: input.noteType,
        content: input.content.trim(),
        createdAt: nowIso,
      });

      return deps.repository.runInTransaction(async (tx) => {
        const profile = await tx.careRepo.getProfile(note.profileId);
        if (!profile) {
          throw new Error(`找不到关联的人际档案：${note.profileId}`);
        }

        // 1. 先写 care_notes
        await tx.careRepo.insertNote(note);

        // 2. 纯领域计算奖励（仅 action 发 5 care XP；detail/review 返回 null）
        const computedReward = calculateReward({
          type: 'care_log',
          noteId: note.id,
          noteType: note.noteType,
        });

        // 3 & 4. 原子抢占 + 写 XP 流水
        const reward = await applyRewardInTransaction(
          tx,
          computedReward,
          nowIso,
          idGenerator
        );

        return { note, reward };
      });
    },

    async listCareNotes(profileId: string): Promise<CareNote[]> {
      return deps.repository.careRepo.listNotesByProfile(profileId);
    },

    async getUpcomingReminders(
      todayDate?: LocalDateString,
      windowDays = 7
    ): Promise<UpcomingDateReminder[]> {
      const today = todayDate ?? getTodayLocalDate(clock);
      const profiles = await deps.repository.careRepo.listProfiles({
        includeArchived: false,
      });
      return getUpcomingDates(profiles, today, windowDays);
    },
  };
}
