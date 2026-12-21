import { describe, expect, it } from 'vitest';
import { createSettingsUseCases } from '../../src/application/settingsUseCases';
import { DIALOGUE_SCENARIOS } from '../../src/content/dialogueScenarios';
import {
  GeminiLiveVoiceNameSchema,
  VoicePreferencesSchema,
} from '../../src/domain/schemas';
import {
  DEFAULT_VOICE_SAMPLE_TEXT,
  GEMINI_LIVE_VOICE_OPTIONS,
  normalizeTtsRate,
  resolveGeminiLiveVoiceForScenario,
  TTS_RATE_OPTIONS,
} from '../../src/domain/speechFormatting';
import {
  GEMINI_LIVE_VOICE_NAMES,
  type GeminiLiveVoiceName,
  type VoicePreferences,
} from '../../src/domain/types';
import {
  createMemoryKeyValueStorage,
  LocalEndpointConfigStore,
  MemorySecretStore,
} from '../../src/infrastructure/storage/secretStore';
import type { AppRepository } from '../../src/ports/repository';

function createSettingsFixture() {
  const kv = createMemoryKeyValueStorage();
  const endpointConfigStore = new LocalEndpointConfigStore({ storage: kv });
  const secretStore = new MemorySecretStore();
  const settings = createSettingsUseCases({
    repository: {} as AppRepository,
    secretStore,
    endpointConfigStore,
    clock: () => new Date('2026-12-19T08:00:00.000Z'),
  });
  return { endpointConfigStore, secretStore, settings };
}

describe('v5.4 VoicePreferencesSchema 与契约校验', () => {
  it('100% 向后兼容旧 3 字段与最小 channel 配置', () => {
    expect(VoicePreferencesSchema.parse({ channel: 'auto' })).toEqual({
      channel: 'auto',
    });

    const legacyThreeFields: VoicePreferences = {
      channel: 'gemini_live',
      voiceEndpointId: 'ep_gemini_1',
      allowUserNoteInVoiceTools: true,
    };
    expect(VoicePreferencesSchema.parse(legacyThreeFields)).toEqual(
      legacyThreeFields
    );
  });

  it('校验 5 个新增语音偏好字段的合法值与边界值', () => {
    const fullPrefs: VoicePreferences = {
      channel: 'auto',
      voiceEndpointId: null,
      allowUserNoteInVoiceTools: false,
      geminiVoiceName: 'Charon',
      autoMatchRoleVoice: false,
      localTtsVoiceId: 'Microsoft Xiaoxiao Online (Natural) - Chinese (Mainland)',
      ttsRate: 1.15,
      autoSpeakReplies: true,
    };
    expect(VoicePreferencesSchema.parse(fullPrefs)).toEqual(fullPrefs);

    expect(
      VoicePreferencesSchema.parse({
        channel: 'device_speech',
        localTtsVoiceId: null,
        ttsRate: 0.75,
      })
    ).toEqual({
      channel: 'device_speech',
      localTtsVoiceId: null,
      ttsRate: 0.75,
    });

    expect(
      VoicePreferencesSchema.parse({
        channel: 'device_speech',
        ttsRate: 1.6,
      })
    ).toEqual({
      channel: 'device_speech',
      ttsRate: 1.6,
    });

    for (const voice of GEMINI_LIVE_VOICE_NAMES) {
      expect(GeminiLiveVoiceNameSchema.parse(voice)).toBe(voice);
    }
  });

  it('拒绝非法 geminiVoiceName、超界 ttsRate、空白 localTtsVoiceId 以及敏感密钥字段 (.strict())', () => {
    expect(
      VoicePreferencesSchema.safeParse({
        channel: 'auto',
        geminiVoiceName: 'UnknownVoice',
      }).success
    ).toBe(false);

    expect(
      VoicePreferencesSchema.safeParse({
        channel: 'auto',
        ttsRate: 0.74,
      }).success
    ).toBe(false);

    expect(
      VoicePreferencesSchema.safeParse({
        channel: 'auto',
        ttsRate: 1.61,
      }).success
    ).toBe(false);

    expect(
      VoicePreferencesSchema.safeParse({
        channel: 'auto',
        ttsRate: Number.NaN,
      }).success
    ).toBe(false);

    expect(
      VoicePreferencesSchema.safeParse({
        channel: 'auto',
        localTtsVoiceId: '   ',
      }).success
    ).toBe(false);

    expect(
      VoicePreferencesSchema.safeParse({
        channel: 'auto',
        localTtsVoiceId: 'x'.repeat(201),
      }).success
    ).toBe(false);

    expect(
      VoicePreferencesSchema.safeParse({
        channel: 'gemini_live',
        apiKey: 'sk-secret-leak',
      }).success
    ).toBe(false);

    expect(
      VoicePreferencesSchema.safeParse({
        channel: 'gemini_live',
        token: 'tok-secret-leak',
      }).success
    ).toBe(false);
  });
});

describe('v5.4 LocalEndpointConfigStore 与 SettingsUseCases 持久化合并', () => {
  it('LocalEndpointConfigStore 仅写入已定义的字段，读写并部分合并 5 个新字段', async () => {
    const kv = createMemoryKeyValueStorage();
    const store = new LocalEndpointConfigStore({ storage: kv });

    // 旧 3 字段严格不注入额外键
    expect(await store.getVoicePreferences()).toEqual({ channel: 'auto' });
    await store.saveVoicePreferences({
      channel: 'turn_audio',
      allowUserNoteInVoiceTools: false,
    });
    expect(await store.getVoicePreferences()).toEqual({
      channel: 'turn_audio',
      allowUserNoteInVoiceTools: false,
    });

    // 写入 5 个新字段
    await store.saveVoicePreferences({
      channel: 'gemini_live',
      geminiVoiceName: 'Puck',
      autoMatchRoleVoice: false,
      localTtsVoiceId: 'zh-CN-XiaoxiaoNeural',
      ttsRate: 1.15,
      autoSpeakReplies: false,
    });

    expect(await store.getVoicePreferences()).toEqual({
      channel: 'gemini_live',
      allowUserNoteInVoiceTools: false,
      geminiVoiceName: 'Puck',
      autoMatchRoleVoice: false,
      localTtsVoiceId: 'zh-CN-XiaoxiaoNeural',
      ttsRate: 1.15,
      autoSpeakReplies: false,
    });

    // 部分更新仅修改 channel 与 ttsRate，其余字段完整保留
    await store.saveVoicePreferences({
      channel: 'device_speech',
      ttsRate: 0.85,
    });
    expect(await store.getVoicePreferences()).toEqual({
      channel: 'device_speech',
      allowUserNoteInVoiceTools: false,
      geminiVoiceName: 'Puck',
      autoMatchRoleVoice: false,
      localTtsVoiceId: 'zh-CN-XiaoxiaoNeural',
      ttsRate: 0.85,
      autoSpeakReplies: false,
    });

    // 显式置空 localTtsVoiceId: null 可以清除自定义语音 ID
    await store.saveVoicePreferences({
      channel: 'device_speech',
      localTtsVoiceId: null,
    });
    expect((await store.getVoicePreferences()).localTtsVoiceId).toBeNull();

    // 依然严格拒绝敏感密钥字段
    await expect(
      store.saveVoicePreferences({
        channel: 'auto',
        apiKey: 'sk-leak',
      } as unknown as VoicePreferences)
    ).rejects.toThrow(/严禁含敏感密钥/);
  });

  it('SettingsUseCases 归一化 5 个新字段默认值，且部分更新与绑定端点均不丢失其余偏好', async () => {
    const { settings } = createSettingsFixture();

    const initialState = await settings.getVoiceEndpointState();
    expect(initialState.voicePreferences).toEqual({
      channel: 'auto',
      voiceEndpointId: null,
      allowUserNoteInVoiceTools: false,
      geminiVoiceName: 'Aoede',
      geminiLiveVoiceId: 'Sulafat',
      autoMatchRoleVoice: false,
      localTtsVoiceId: null,
      ttsRate: 1.0,
      autoSpeakReplies: true,
    });

    const updated1 = await settings.saveVoicePreferences({
      channel: 'auto',
      geminiVoiceName: 'Fenrir',
      autoMatchRoleVoice: false,
      localTtsVoiceId: 'zh-CN-YunxiNeural',
      ttsRate: 1.3,
      autoSpeakReplies: false,
    });
    expect(updated1).toEqual({
      channel: 'auto',
      voiceEndpointId: null,
      allowUserNoteInVoiceTools: false,
      geminiVoiceName: 'Fenrir',
      autoMatchRoleVoice: false,
      localTtsVoiceId: 'zh-CN-YunxiNeural',
      ttsRate: 1.3,
      autoSpeakReplies: false,
    });

    // 仅改 channel 与 allowUserNoteInVoiceTools，新 5 字段不丢失
    const updated2 = await settings.saveVoicePreferences({
      channel: 'device_speech',
      allowUserNoteInVoiceTools: true,
    });
    expect(updated2).toEqual({
      channel: 'device_speech',
      voiceEndpointId: null,
      allowUserNoteInVoiceTools: true,
      geminiVoiceName: 'Fenrir',
      autoMatchRoleVoice: false,
      localTtsVoiceId: 'zh-CN-YunxiNeural',
      ttsRate: 1.3,
      autoSpeakReplies: false,
    });

    // 独立绑定 Gemini 语音端点时也不覆盖已保存的音色与语速偏好
    const bound = await settings.saveVoiceEndpointConfig({
      providerId: 'gemini-live',
      name: 'Google Gemini Live',
      baseUrl: 'https://generativelanguage.googleapis.com',
      wsBaseUrl:
        'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent',
      model: 'gemini-live-2.5-flash',
      requiresApiKey: true,
      targetChannel: 'gemini_live',
      apiKey: 'AIza-test-key',
    });
    expect(bound.voicePreferences).toEqual({
      channel: 'gemini_live',
      voiceEndpointId: bound.config.id,
      allowUserNoteInVoiceTools: true,
      geminiVoiceName: 'Fenrir',
      autoMatchRoleVoice: false,
      localTtsVoiceId: 'zh-CN-YunxiNeural',
      ttsRate: 1.3,
      autoSpeakReplies: false,
    });

    // 超界语速在 saveVoicePreferences 中被 schema 拒绝
    await expect(
      settings.saveVoicePreferences({
        channel: 'auto',
        ttsRate: 2.5,
      })
    ).rejects.toThrow();
  });
});

describe('v5.4 speechFormatting 常量枚举、语速归一化与 83+ 角色声线映射', () => {
  it('导出完整的 GEMINI_LIVE_VOICE_OPTIONS、TTS_RATE_OPTIONS 与试听文案', () => {
    expect(GEMINI_LIVE_VOICE_OPTIONS.map((v) => v.id)).toEqual([
      'Aoede',
      'Kore',
      'Puck',
      'Charon',
      'Fenrir',
    ]);
    for (const option of GEMINI_LIVE_VOICE_OPTIONS) {
      expect(option.label.trim().length).toBeGreaterThan(0);
      expect(option.style.trim().length).toBeGreaterThan(0);
      expect(option.previewText.trim().length).toBeGreaterThan(0);
    }

    expect(TTS_RATE_OPTIONS.map((o) => o.value)).toEqual([0.85, 1.0, 1.15, 1.3]);
    expect(TTS_RATE_OPTIONS.map((o) => o.shortLabel)).toEqual([
      '舒缓',
      '自然',
      '明快',
      '高效',
    ]);
    for (const option of TTS_RATE_OPTIONS) {
      expect(option.label.trim().length).toBeGreaterThan(0);
    }

    expect(DEFAULT_VOICE_SAMPLE_TEXT.trim().length).toBeGreaterThan(10);
  });

  it('normalizeTtsRate 正确钳制 [0.75, 1.6] 并对非有限值回退 1.0', () => {
    expect(normalizeTtsRate(undefined)).toBe(1.0);
    expect(normalizeTtsRate(null)).toBe(1.0);
    expect(normalizeTtsRate(Number.NaN)).toBe(1.0);
    expect(normalizeTtsRate(Number.POSITIVE_INFINITY)).toBe(1.0);
    expect(normalizeTtsRate(Number.NEGATIVE_INFINITY)).toBe(1.0);
    expect(normalizeTtsRate(0.2)).toBe(0.75);
    expect(normalizeTtsRate(0.75)).toBe(0.75);
    expect(normalizeTtsRate(0.85)).toBe(0.85);
    expect(normalizeTtsRate(1.15)).toBe(1.15);
    expect(normalizeTtsRate(1.6)).toBe(1.6);
    expect(normalizeTtsRate(2.4)).toBe(1.6);
  });

  it('resolveGeminiLiveVoiceForScenario 精准映射典型角色并遵守关闭自动匹配与空角色回退', () => {
    // 强硬谈判/高压压价/尖锐质疑 -> Fenrir
    expect(
      resolveGeminiLiveVoiceForScenario({
        scenarioRole: '死咬低价不松口的采购方',
      })
    ).toBe('Fenrir');
    expect(
      resolveGeminiLiveVoiceForScenario({
        scenarioRole: '强硬压价的挑剔甲方',
      })
    ).toBe('Fenrir');
    expect(
      resolveGeminiLiveVoiceForScenario({
        scenarioRole: '冷脸问责的副总',
      })
    ).toBe('Fenrir');
    expect(
      resolveGeminiLiveVoiceForScenario({
        scenarioRole: '当场提出尖锐质疑的评委',
      })
    ).toBe('Fenrir');

    // 常规采购/总监/老板/HR/面试官/前辈 -> Charon
    expect(
      resolveGeminiLiveVoiceForScenario({
        scenarioRole: '采购方',
      })
    ).toBe('Charon');
    expect(
      resolveGeminiLiveVoiceForScenario({
        scenarioRole: '赶着去开会的部门总监',
      })
    ).toBe('Charon');
    expect(
      resolveGeminiLiveVoiceForScenario({
        scenarioRole: '追问你过往失败项目的面试官',
      })
    ).toBe('Charon');
    expect(
      resolveGeminiLiveVoiceForScenario({
        scenarioRole: '严肃复盘的公司HR',
      })
    ).toBe('Charon');

    // 父亲/老丈人/叔叔 -> Charon（即使同时包含“伴侣/父亲”也优先 Charon）
    expect(
      resolveGeminiLiveVoiceForScenario({
        scenarioRole: '不太会用新手机又怕麻烦你的父亲',
      })
    ).toBe('Charon');
    expect(
      resolveGeminiLiveVoiceForScenario({
        scenarioRole: '只会默默修东西但嘴笨的伴侣/父亲',
      })
    ).toBe('Charon');
    expect(
      resolveGeminiLiveVoiceForScenario({
        scenarioRole: '第一次见面的老丈人',
      })
    ).toBe('Charon');

    // 伴侣/挚友/母亲/家人 -> Aoede（包括“被主管批评的合租好友”不误判为主管）
    expect(
      resolveGeminiLiveVoiceForScenario({
        preferredVoiceName: 'Charon',
        scenarioRole: '饭桌一直看手机的伴侣',
      })
    ).toBe('Aoede');
    expect(
      resolveGeminiLiveVoiceForScenario({
        preferredVoiceName: 'Charon',
        scenarioRole: '纠结要不要跳槽转行的挚友',
      })
    ).toBe('Aoede');
    expect(
      resolveGeminiLiveVoiceForScenario({
        preferredVoiceName: 'Charon',
        scenarioRole: '因为担心你而反复唠叨的母亲',
      })
    ).toBe('Aoede');
    expect(
      resolveGeminiLiveVoiceForScenario({
        preferredVoiceName: 'Charon',
        scenarioRole: '刚被主管批评完垂头丧气回家的合租好友',
      })
    ).toBe('Aoede');

    // 室友/主持/搭档/群友 -> Puck
    expect(
      resolveGeminiLiveVoiceForScenario({
        scenarioRole: '深夜打游戏声音很大的室友',
      })
    ).toBe('Puck');
    expect(
      resolveGeminiLiveVoiceForScenario({
        scenarioRole: '突然点你发言的会议主持人',
      })
    ).toBe('Puck');
    expect(
      resolveGeminiLiveVoiceForScenario({
        scenarioRole: '邀请你做收尾感想的读书会主持',
      })
    ).toBe('Puck');
    expect(
      resolveGeminiLiveVoiceForScenario({
        scenarioRole: 'PPT 排版杂乱但熬了夜的搭档',
      })
    ).toBe('Puck');

    // 约会/女生/闺蜜/新同事/社交破冰 -> Kore
    expect(
      resolveGeminiLiveVoiceForScenario({
        scenarioRole: '有点慢热的咖啡约会对象',
        dimension: 'charm',
      })
    ).toBe('Kore');
    expect(
      resolveGeminiLiveVoiceForScenario({
        scenarioRole: '刚入职的新同事',
      })
    ).toBe('Kore');
    expect(
      resolveGeminiLiveVoiceForScenario({
        scenarioRole: '聊得颇投缘的新朋友',
        dimension: 'charm',
      })
    ).toBe('Kore');

    // autoMatchRoleVoice: false 严格锁定用户偏好音色
    expect(
      resolveGeminiLiveVoiceForScenario({
        preferredVoiceName: 'Kore',
        autoMatchRoleVoice: false,
        scenarioRole: '死咬低价不松口的采购方',
      })
    ).toBe('Kore');
    expect(
      resolveGeminiLiveVoiceForScenario({
        autoMatchRoleVoice: false,
        scenarioRole: '死咬低价不松口的采购方',
      })
    ).toBe('Aoede');

    // 空角色或无明显关键词回退用户偏好音色（默认 Aoede）
    expect(
      resolveGeminiLiveVoiceForScenario({
        preferredVoiceName: 'Puck',
        autoMatchRoleVoice: true,
        scenarioRole: '',
        dimension: 'charm',
      })
    ).toBe('Puck');
    expect(
      resolveGeminiLiveVoiceForScenario({
        preferredVoiceName: 'Charon',
        autoMatchRoleVoice: true,
        scenarioRole: null,
      })
    ).toBe('Charon');
    expect(
      resolveGeminiLiveVoiceForScenario({
        preferredVoiceName: 'Kore',
        autoMatchRoleVoice: true,
        scenarioRole: '偶遇的神秘路人',
      })
    ).toBe('Kore');
    expect(
      resolveGeminiLiveVoiceForScenario({
        scenarioRole: '   ',
      })
    ).toBe('Aoede');
  });

  it('全量覆盖晴语内置对话情景角色且全部映射至合法声线，覆盖全部 5 种人声', () => {
    expect(DIALOGUE_SCENARIOS.length).toBeGreaterThanOrEqual(83);
    const validSet = new Set<GeminiLiveVoiceName>(GEMINI_LIVE_VOICE_NAMES);
    const seenVoices = new Set<GeminiLiveVoiceName>();

    for (const scenario of DIALOGUE_SCENARIOS) {
      const voice = resolveGeminiLiveVoiceForScenario({
        scenarioRole: scenario.role,
        dimension: scenario.dimension,
        autoMatchRoleVoice: true,
      });
      expect(validSet.has(voice)).toBe(true);
      seenVoices.add(voice);
    }

    // 83+ 角色能合理分散并覆盖全部 5 种 Gemini Live 人声
    expect(seenVoices).toEqual(validSet);
  });
});
