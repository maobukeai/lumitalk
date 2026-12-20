/**
 * 晴语（LumiTalk）v2.0 应用编排层统一入口
 *
 * 导出 `createAppServices(deps)` 与 `AppServices` 类型，作为 Store 与 UI 消费业务能力的唯一边界。
 */

import { createCareUseCases, type CareUseCases } from './careUseCases';
import { createCheckinUseCases, type CheckinUseCases } from './checkinUseCases';
import { createCoachUseCases, type CoachUseCases } from './coachUseCases';
import type { AppServiceDeps } from './helpers';
import {
  createKnowledgeUseCases,
  type KnowledgeUseCases,
} from './knowledgeUseCases';
import { createSeedService, type SeedService } from './seedService';
import {
  createSettingsUseCases,
  type SettingsUseCases,
} from './settingsUseCases';
import { createVoiceUseCases, type VoiceUseCases } from './voiceUseCases';

export interface AppServices {
  seed: SeedService;
  checkin: CheckinUseCases;
  knowledge: KnowledgeUseCases;
  care: CareUseCases;
  coach: CoachUseCases;
  voice: VoiceUseCases;
  settings: SettingsUseCases;
}

export function createAppServices(deps: AppServiceDeps): AppServices {
  return {
    seed: createSeedService(deps),
    checkin: createCheckinUseCases(deps),
    knowledge: createKnowledgeUseCases(deps),
    care: createCareUseCases(deps),
    coach: createCoachUseCases(deps),
    voice: createVoiceUseCases(deps),
    settings: createSettingsUseCases(deps),
  };
}

export * from './helpers';
export * from './seedService';
export * from './checkinUseCases';
export * from './knowledgeUseCases';
export * from './careUseCases';
export * from './coachUseCases';
export * from './voiceUseCases';
export * from './settingsUseCases';
export * from './bookSourceUseCases';
