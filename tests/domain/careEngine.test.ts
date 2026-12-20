import { describe, expect, it } from 'vitest';
import {
  MAX_PROFILE_DRAFT_LENGTH,
  buildProfileDraft,
  getUpcomingDates,
  type CareProfile,
  type ProfileDraftField,
} from '../../src/domain';

const NOW = '2026-12-15T10:00:00.000Z';

function makeProfile(overrides: Partial<CareProfile> = {}): CareProfile {
  return {
    id: 'prof-1',
    nickname: '林微',
    relationship: '挚友',
    likes: '浅烘手冲咖啡、看独立电影',
    dislikesTaboos: '不吃香菜和重辣',
    careDetails: '空调房容易手冷，喜欢靠窗位置',
    recentEvents: '下周要做一个重要产品复盘',
    importantDates: [],
    archived: false,
    updatedAt: NOW,
    ...overrides,
  };
}

describe('careEngine', () => {
  describe('getUpcomingDates', () => {
    it('hides expired once dates, excludes archived profiles, and sorts ascending by daysUntil', () => {
      const profiles: CareProfile[] = [
        makeProfile({
          id: 'p1',
          nickname: '小晴',
          importantDates: [
            { id: 'd-expired', label: '已过期面试', kind: 'once', date: '2026-12-14' },
            { id: 'd-today', label: '今天聚餐', kind: 'once', date: '2026-12-15' },
            { id: 'd-plus5', label: '答辩日', kind: 'once', date: '2026-12-20' },
            { id: 'd-far', label: '下月出行', kind: 'once', date: '2026-12-25' },
          ],
        }),
        makeProfile({
          id: 'p2',
          nickname: '已归档对象',
          archived: true,
          importantDates: [
            { id: 'd-arch', label: '生日', kind: 'annual', monthDay: '12-16' },
          ],
        }),
      ];

      const reminders = getUpcomingDates(profiles, '2026-12-15', 7);
      expect(reminders.map((r) => [r.dateId, r.daysUntil])).toEqual([
        ['d-today', 0],
        ['d-plus5', 5],
      ]);
    });

    it('handles cross-year annual dates (e.g., 12-30 -> 01-02)', () => {
      const profiles = [
        makeProfile({
          id: 'p1',
          nickname: '林微',
          importantDates: [
            { id: 'd-newyear', label: '生日', kind: 'annual', monthDay: '01-02' },
            { id: 'd-yearend', label: '纪念日', kind: 'annual', monthDay: '12-31' },
          ],
        }),
      ];

      const reminders = getUpcomingDates(profiles, '2026-12-30', 7);
      expect(reminders).toEqual([
        {
          profileId: 'p1',
          nickname: '林微',
          dateId: 'd-yearend',
          label: '纪念日',
          kind: 'annual',
          targetDate: '2026-12-31',
          daysUntil: 1,
        },
        {
          profileId: 'p1',
          nickname: '林微',
          dateId: 'd-newyear',
          label: '生日',
          kind: 'annual',
          targetDate: '2027-01-02',
          daysUntil: 3,
        },
      ]);
    });

    it('triggers leap day 02-29 only in leap years', () => {
      const leapProfile = [
        makeProfile({
          id: 'p-leap',
          nickname: '闰日朋友',
          importantDates: [
            { id: 'd-leap', label: '闰日生日', kind: 'annual', monthDay: '02-29' },
          ],
        }),
      ];

      // 2024 is a leap year -> included (4 days away)
      const inLeapYear = getUpcomingDates(leapProfile, '2024-02-25', 7);
      expect(inLeapYear).toHaveLength(1);
      expect(inLeapYear[0]!.targetDate).toBe('2024-02-29');
      expect(inLeapYear[0]!.daysUntil).toBe(4);

      // 2025 is not a leap year -> hidden
      const inCommonYear = getUpcomingDates(leapProfile, '2025-02-25', 7);
      expect(inCommonYear).toEqual([]);
    });
  });

  describe('buildProfileDraft', () => {
    it('returns empty string by default (opt-in only)', () => {
      const profile = makeProfile();
      expect(buildProfileDraft(profile)).toBe('');
      expect(buildProfileDraft(profile, [])).toBe('');
      expect(buildProfileDraft(null, ['likes'])).toBe('');
    });

    it('strictly excludes nickname, id, importantDates, and non-whitelisted fields', () => {
      const profile = makeProfile({
        id: 'secret-id-999',
        nickname: '林微真实昵称',
        importantDates: [
          { id: 'd1', label: '隐私纪念日', kind: 'annual', monthDay: '05-20' },
        ],
      });

      const tamperedFields = [
        'nickname',
        'id',
        'importantDates',
        'notes',
        'relationship',
        'likes',
      ] as unknown as ProfileDraftField[];

      const draft = buildProfileDraft(profile, tamperedFields);
      expect(draft).toContain('关系：挚友');
      expect(draft).toContain('喜好：浅烘手冲咖啡、看独立电影');
      expect(draft).not.toContain('林微真实昵称');
      expect(draft).not.toContain('secret-id-999');
      expect(draft).not.toContain('隐私纪念日');
      expect(draft).not.toContain('05-20');
    });

    it('truncates total length strictly to <= 400 characters', () => {
      const longProfile = makeProfile({
        likes: '喜欢手冲咖啡和独立电影'.repeat(30),
        careDetails: '贴心细节描述'.repeat(40),
        recentEvents: '近期大事安排'.repeat(40),
      });

      const draft = buildProfileDraft(longProfile, [
        'relationship',
        'likes',
        'dislikesTaboos',
        'careDetails',
        'recentEvents',
      ]);
      expect(draft.length).toBeLessThanOrEqual(MAX_PROFILE_DRAFT_LENGTH);
      expect(draft.endsWith('…')).toBe(true);
    });
  });
});
