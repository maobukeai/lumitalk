import { IDBFactory } from 'fake-indexeddb';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createAppRuntime,
  resetAppRuntimeForTests,
  setAppRuntimeForTests,
} from '../../src/bootstrap';
import {
  calculateReward,
  isCustomCheckinTaskDueOnDate,
  isEffectiveCheckin,
} from '../../src/domain';
import { IndexedDbRepository } from '../../src/infrastructure/database/indexedDbRepository';
import {
  createMemoryKeyValueStorage,
  LocalEndpointConfigStore,
  MemorySecretStore,
} from '../../src/infrastructure/storage/secretStore';
import {
  MAX_CUSTOM_CHECKIN_TASKS,
  resetAppStoreForTests,
  setAppPreferencesStorageForTests,
  useAppStore,
} from '../../src/state/useAppStore';

afterEach(async () => {
  setAppPreferencesStorageForTests(null);
  resetAppStoreForTests();
  await resetAppRuntimeForTests();
});

async function setupRuntimeWithClock(initialDate: string) {
  let current = new Date(`${initialDate}T10:00:00+08:00`);
  const storage = createMemoryKeyValueStorage();
  const runtime = createAppRuntime({
    platform: 'web',
    requireConnectedAI: true,
    repository: new IndexedDbRepository({
      indexedDB: new IDBFactory(),
      dbName: `custom-checkin-${Math.random().toString(36).slice(2)}`,
    }),
    endpointConfigStore: new LocalEndpointConfigStore({ storage }),
    secretStore: new MemorySecretStore(),
    defaultBookSource: null,
    clock: () => current,
  });
  setAppRuntimeForTests(runtime);
  setAppPreferencesStorageForTests(storage);
  await useAppStore.getState().bootstrap(initialDate);
  return {
    storage,
    runtime,
    setClockDate(nextDate: string) {
      current = new Date(`${nextDate}T10:00:00+08:00`);
    },
  };
}

it('打卡增删改存储失败时保留原列表，恢复可写后可重试', async () => {
  const { storage } = await setupRuntimeWithClock('2026-05-11');
  const { addCustomCheckinTask, updateCustomCheckinTask, deleteCustomCheckinTask } = useAppStore.getState();
  const input = { title: '读书', dimension: 'expression', schedule: 'daily' } as const;
  const task = await addCustomCheckinTask(input);
  expect(task).toBeTruthy();
  const put = storage.setItem;
  storage.setItem = async () => { throw new Error('quota'); };
  expect(await addCustomCheckinTask(input)).toBeNull();
  expect(await updateCustomCheckinTask(task!.id, { title: '改名' })).toBeNull();
  expect(await deleteCustomCheckinTask(task!.id)).toBe(false);
  expect(useAppStore.getState().customCheckinTasks).toEqual([task]);
  storage.setItem = put;
  expect(await deleteCustomCheckinTask(task!.id)).toBe(true);
});

describe('custom checkin domain helpers', () => {
  it('evaluates daily, weekdays, and once schedules purely by calendar date', () => {
    // 2026-12-18 是周五，2026-12-19 是周六，2026-12-20 是周日，2026-12-21 是周一
    expect(
      isCustomCheckinTaskDueOnDate({ schedule: 'daily', targetDate: null }, '2026-12-19')
    ).toBe(true);
    expect(
      isCustomCheckinTaskDueOnDate({ schedule: 'weekdays', targetDate: null }, '2026-12-18')
    ).toBe(true);
    expect(
      isCustomCheckinTaskDueOnDate({ schedule: 'weekdays', targetDate: null }, '2026-12-19')
    ).toBe(false);
    expect(
      isCustomCheckinTaskDueOnDate({ schedule: 'weekdays', targetDate: null }, '2026-12-20')
    ).toBe(false);
    expect(
      isCustomCheckinTaskDueOnDate({ schedule: 'weekdays', targetDate: null }, '2026-12-21')
    ).toBe(true);
    expect(
      isCustomCheckinTaskDueOnDate({ schedule: 'once', targetDate: '2026-12-20' }, '2026-12-20')
    ).toBe(true);
    expect(
      isCustomCheckinTaskDueOnDate({ schedule: 'once', targetDate: '2026-12-20' }, '2026-12-21')
    ).toBe(false);
  });

  it('computes custom_checkin reward with sourceType=checkin and sourceId=date for backup FK integrity', () => {
    const reward = calculateReward({
      type: 'custom_checkin',
      date: '2026-12-20',
      taskId: 'custom-1',
      dimension: 'expression',
    });
    expect(reward).toEqual({
      eventKey: JSON.stringify(['checkin', '2026-12-20', 'custom', 'custom-1']),
      sourceType: 'checkin',
      sourceId: '2026-12-20',
      grants: [{ dimension: 'expression', delta: 5 }],
    });
    expect(() =>
      calculateReward({
        type: 'custom_checkin',
        date: '2026-12-20',
        taskId: '   ',
        dimension: 'expression',
      })
    ).toThrow();
  });

  it('counts completed custom tasks as an effective checkin day', () => {
    expect(
      isEffectiveCheckin({
        date: '2026-12-20',
        mood: null,
        tasks: {
          energy: { completed: false },
          action: { completed: false },
          gratitude: { completed: false },
          shownActionIds: [],
          customCompletions: {
            'custom-1': { completed: true, dimension: 'expression', title: '朗读' },
          },
        },
        goodThings: [],
        updatedAt: '2026-12-20T10:00:00.000Z',
      })
    ).toBe(true);
  });
});

describe('custom checkin use cases, undo idempotency, persistence & backup', () => {
  it('supports add/update/delete, toggle +5 XP, undo without double-XP, next-day reset, and backup round-trip', async () => {
    const ctx = await setupRuntimeWithClock('2026-12-20');
    const getState = useAppStore.getState;

    // 1. 添加自定义打卡项
    const task = await getState().addCustomCheckinTask({
      title: '大声朗读 5 分钟',
      dimension: 'expression',
      schedule: 'daily',
    });
    expect(task).not.toBeNull();
    expect(getState().customCheckinTasks).toHaveLength(1);

    // 2. 编辑标题与维度
    const updated = await getState().updateCustomCheckinTask(task!.id, {
      title: '大声朗读 10 分钟',
      dimension: 'charm',
    });
    expect(updated?.title).toBe('大声朗读 10 分钟');
    expect(updated?.dimension).toBe('charm');

    // 3. 首次勾选获得 +5 XP，并计入有效连胜
    await getState().toggleCustomCheckinTask(task!.id);
    expect(getState().xpTotals.charm).toBe(5);
    expect(getState().streak.todayCompleted).toBe(true);
    expect(
      getState().todayCheckin?.tasks.customCompletions?.[task!.id]?.completed
    ).toBe(true);

    // 4. 反选撤销 -> completed 置 false，XP 不重复也不扣成负数
    await getState().toggleCustomCheckinTask(task!.id);
    expect(
      getState().todayCheckin?.tasks.customCompletions?.[task!.id]?.completed
    ).toBe(false);
    expect(getState().xpTotals.charm).toBe(5);

    // 5. 同日再次勾选 -> 幂等不发双份 XP
    await getState().toggleCustomCheckinTask(task!.id);
    expect(
      getState().todayCheckin?.tasks.customCompletions?.[task!.id]?.completed
    ).toBe(true);
    expect(getState().xpTotals.charm).toBe(5);

    // 6. 默认槽位 energy 支持勾选 -> 撤销 -> 再勾选不发双份 XP
    await getState().completeCheckinSlot('energy');
    expect(getState().xpTotals.sunshine).toBe(5);
    await getState().uncompleteCheckinSlot('energy');
    expect(getState().todayCheckin?.tasks.energy.completed).toBe(false);
    await getState().completeCheckinSlot('energy');
    expect(getState().todayCheckin?.tasks.energy.completed).toBe(true);
    expect(getState().xpTotals.sunshine).toBe(5);

    // 7. 导出备份并验证导入（校验 sourceId === date 外键完整性）
    const exported = await getState().exportBackup();
    const preview = getState().previewBackup(exported.json);
    expect(preview.ok).toBe(true);
    const imported = await getState().importBackup(exported.json);
    expect(imported.ok).toBe(true);

    // 8. 跨自然日自动重置待打卡状态，次日勾选可再获 +5 XP
    ctx.setClockDate('2026-12-21');
    await getState().refreshAll('2026-12-21');
    expect(getState().customCheckinTasks).toHaveLength(1);
    expect(
      Boolean(
        getState().todayCheckin?.tasks.customCompletions?.[task!.id]?.completed
      )
    ).toBe(false);
    await getState().toggleCustomCheckinTask(task!.id);
    expect(getState().xpTotals.charm).toBe(10);

    // 9. 删除自定义打卡项
    expect(await getState().deleteCustomCheckinTask(task!.id)).toBe(true);
    expect(getState().customCheckinTasks).toHaveLength(0);
  });

  it('enforces max task limit and clears custom tasks on resetLearningData', async () => {
    await setupRuntimeWithClock('2026-12-20');
    const getState = useAppStore.getState;

    for (let i = 1; i <= MAX_CUSTOM_CHECKIN_TASKS; i++) {
      const created = await getState().addCustomCheckinTask({
        title: `习惯 ${i}`,
        dimension: 'sunshine',
        schedule: 'daily',
      });
      expect(created).not.toBeNull();
    }
    const overflow = await getState().addCustomCheckinTask({
      title: '超出上限习惯',
      dimension: 'sunshine',
      schedule: 'daily',
    });
    expect(overflow).toBeNull();
    expect(getState().customCheckinTasks).toHaveLength(MAX_CUSTOM_CHECKIN_TASKS);

    expect(await getState().resetLearningData()).toBe('cleared');
    expect(getState().customCheckinTasks).toHaveLength(0);
  });

  it('locks dimension within the same day to keep backup integrity and shows weekday toast on weekend', async () => {
    // 2026-12-20 是周日
    const ctx = await setupRuntimeWithClock('2026-12-20');
    const getState = useAppStore.getState;

    const weekdayTask = await getState().addCustomCheckinTask({
      title: '晨会前复述提纲',
      dimension: 'expression',
      schedule: 'weekdays',
    });
    expect(weekdayTask).not.toBeNull();
    expect(getState().toast?.message).toContain('周一至周五自动显示');

    // 当日先以 expression 完成，再修改维度为 cognition，撤销后重新完成
    await getState().toggleCustomCheckinTask(weekdayTask!.id);
    expect(getState().xpTotals.expression).toBe(5);
    await getState().updateCustomCheckinTask(weekdayTask!.id, {
      dimension: 'cognition',
    });
    await getState().toggleCustomCheckinTask(weekdayTask!.id);
    await getState().toggleCustomCheckinTask(weekdayTask!.id);

    // 当日记录维度仍锁定为 expression，备份导出与导入 1:1 校验必须通过
    expect(
      getState().todayCheckin?.tasks.customCompletions?.[weekdayTask!.id]?.dimension
    ).toBe('expression');
    const exported = await getState().exportBackup();
    expect(getState().previewBackup(exported.json).ok).toBe(true);
    expect((await getState().importBackup(exported.json)).ok).toBe(true);

    // 次日（2026-12-21 周一）首次完成则按新维度 cognition 计分
    ctx.setClockDate('2026-12-21');
    await getState().refreshAll('2026-12-21');
    await getState().toggleCustomCheckinTask(weekdayTask!.id);
    expect(getState().xpTotals.cognition).toBe(5);
    expect(getState().xpTotals.expression).toBe(5);
  });
});
