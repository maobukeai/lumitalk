import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBookReaderTtsController } from '../../src/platform/bookReaderTts';
import {
  hasLocalOnlyChineseVoice,
  listAvailableChineseTtsVoices,
  selectBestChineseVoice,
  setRuntimeSpeechPreferences,
  speakCleanChunkedText,
  stopCleanSpeech,
  type TtsVoiceCandidate,
  type WebTtsUtteranceLike,
} from '../../src/platform/ttsEngine';
import { createWebVoiceClipRecorder } from '../../src/platform/voiceClipRecorder.web';

class FakeUtterance implements WebTtsUtteranceLike {
  lang = '';
  rate = 1;
  pitch = 1;
  voice?: unknown;
  onend: (() => void) | null = null;
  onerror: ((event?: unknown) => void) | null = null;
  constructor(public readonly text: string) {}
}

const HUIHUI_LOCAL: TtsVoiceCandidate = {
  name: 'Microsoft Huihui - Chinese (Simplified, PRC)',
  lang: 'zh-CN',
  voiceURI: 'Microsoft Huihui - Chinese (Simplified, PRC)',
  localService: true,
};

const XIAOXIAO_ONLINE: TtsVoiceCandidate = {
  name: 'Microsoft Xiaoxiao Online (Natural) - Chinese (Mainland)',
  lang: 'zh-CN',
  voiceURI: 'Microsoft Xiaoxiao Online (Natural) - Chinese (Mainland)',
  localService: false,
};

const UNKNOWN_LOCAL_CHINESE: TtsVoiceCandidate = {
  name: 'Microsoft Yunxi Neural',
  lang: 'zh-CN',
  voiceURI: 'Microsoft Yunxi Neural',
};

const SAMANTHA_LOCAL_EN: TtsVoiceCandidate = {
  name: 'Samantha',
  lang: 'en-US',
  voiceURI: 'Samantha',
  localService: true,
};

afterEach(() => {
  stopCleanSpeech();
  setRuntimeSpeechPreferences({
    localTtsVoiceId: null,
    ttsRate: 1.0,
    autoSpeakReplies: true,
  });
});

describe('v5.5.0 P0-2：仅本机保护严禁使用联网/非本地 TTS 声线', () => {
  describe('selectBestChineseVoice 与 hasLocalOnlyChineseVoice', () => {
    const mixedVoices: TtsVoiceCandidate[] = [
      SAMANTHA_LOCAL_EN,
      HUIHUI_LOCAL,
      XIAOXIAO_ONLINE,
      UNKNOWN_LOCAL_CHINESE,
    ];

    it('普通内容（requireLocalVoiceOnly 未开）优选高分在线神经音色 Xiaoxiao Online', () => {
      const picked = selectBestChineseVoice(mixedVoices);
      expect(picked).toBe(XIAOXIAO_ONLINE);
    });

    it('requireLocalVoiceOnly=true 未手选音色时，排除 online 与 undefined，严格选中本机 Huihui', () => {
      const picked = selectBestChineseVoice(mixedVoices, null, {
        requireLocalVoiceOnly: true,
      });
      expect(picked).toBe(HUIHUI_LOCAL);
    });

    it('requireLocalVoiceOnly=true 且用户手选 Xiaoxiao Online 或未知声线时，拒绝并回退至本机 Huihui', () => {
      const pickedFromOnline = selectBestChineseVoice(
        mixedVoices,
        XIAOXIAO_ONLINE.voiceURI,
        { requireLocalVoiceOnly: true }
      );
      expect(pickedFromOnline).toBe(HUIHUI_LOCAL);

      const pickedFromUnknown = selectBestChineseVoice(
        mixedVoices,
        UNKNOWN_LOCAL_CHINESE.voiceURI,
        { requireLocalVoiceOnly: true }
      );
      expect(pickedFromUnknown).toBe(HUIHUI_LOCAL);
    });

    it('名称与离线标志冲突或偏好指向低质量音色时，试听和朗读都拒绝选中', () => {
      const blocked = ['eSpeak Mandarin', 'Robot', 'Tingting Compact', 'zh-cn-x-network', 'Yunxi Online']
        .map(name => ({ name, lang: 'zh-CN', localService: true, voiceURI: name }));
      const offline = { requireLocalVoiceOnly: true };
      expect(hasLocalOnlyChineseVoice(blocked)).toBe(false);
      expect(selectBestChineseVoice(blocked, 'Tingting Compact', offline)).toBeNull();
      expect(selectBestChineseVoice([HUIHUI_LOCAL, ...blocked], 'Yunxi Online', offline))
        .toBe(HUIHUI_LOCAL);
    });

    it('仅存在在线/未知中文音色与英文离线音色时，严格返回 null 且 hasLocalOnlyChineseVoice 为 false', () => {
      const noLocalChinese: TtsVoiceCandidate[] = [
        SAMANTHA_LOCAL_EN,
        XIAOXIAO_ONLINE,
        UNKNOWN_LOCAL_CHINESE,
      ];

      expect(hasLocalOnlyChineseVoice(mixedVoices)).toBe(true);
      expect(hasLocalOnlyChineseVoice(noLocalChinese)).toBe(false);
      expect(
        selectBestChineseVoice(noLocalChinese, XIAOXIAO_ONLINE.voiceURI, {
          requireLocalVoiceOnly: true,
        })
      ).toBeNull();
    });
  });

  describe('speakCleanChunkedText 与 voiceClipRecorder 本地声线隐私门禁', () => {
    it('仅有 Xiaoxiao Online (localService=false) 且 requireLocalVoiceOnly=true 时：0 次调用 synth.speak 并触发中文 onError', () => {
      const speakSpy = vi.fn();
      const cancelSpy = vi.fn();
      const onError = vi.fn();
      const onEnded = vi.fn();

      speakCleanChunkedText('这是一段受仅本机保护的私密教练回复。', {
        requireLocalVoiceOnly: true,
        voiceId: XIAOXIAO_ONLINE.voiceURI,
        synth: {
          cancel: cancelSpy,
          speak: speakSpy,
          getVoices: () => [XIAOXIAO_ONLINE, UNKNOWN_LOCAL_CHINESE],
        },
        UtteranceCtor: FakeUtterance,
        onEnded,
        onError,
      });

      expect(speakSpy).not.toHaveBeenCalled();
      expect(onEnded).not.toHaveBeenCalled();
      expect(onError).toHaveBeenCalledTimes(1);
      expect(onError.mock.calls[0]?.[0]).toBeInstanceOf(Error);
      expect((onError.mock.calls[0]?.[0] as Error).message).toBe(
        '当前内容已开启仅本机保护，未检测到可用的本机离线中文语音包，已改为仅显示文字（可在系统语音设置安装本机离线声线）。'
      );
    });

    it('存在本机 Huihui 时，即便手选 Xiaoxiao Online，requireLocalVoiceOnly=true 仍强制使用 Huihui 朗读', () => {
      const spoken: FakeUtterance[] = [];
      const synth = {
        cancel: vi.fn(),
        speak: vi.fn((u: WebTtsUtteranceLike) => {
          spoken.push(u as FakeUtterance);
        }),
        getVoices: () => [XIAOXIAO_ONLINE, HUIHUI_LOCAL],
      };
      const onError = vi.fn();

      speakCleanChunkedText('这条受保护消息应当用本机离线声线朗读。', {
        requireLocalVoiceOnly: true,
        voiceId: XIAOXIAO_ONLINE.voiceURI,
        synth,
        UtteranceCtor: FakeUtterance,
        onError,
      });

      expect(onError).not.toHaveBeenCalled();
      expect(synth.speak).toHaveBeenCalledTimes(1);
      expect(spoken[0]?.voice).toBe(HUIHUI_LOCAL);
    });

    it('Web voiceClipRecorder.speakCoachText 完整透传 requireLocalVoiceOnly', () => {
      setRuntimeSpeechPreferences({
        localTtsVoiceId: XIAOXIAO_ONLINE.voiceURI,
      });

      const onlineOnlySpeak = vi.fn();
      const onlineOnlyError = vi.fn();
      const recorderNoLocal = createWebVoiceClipRecorder({
        speechSynthesis: {
          cancel: vi.fn(),
          speak: onlineOnlySpeak,
          getVoices: () => [XIAOXIAO_ONLINE],
        },
        SpeechSynthesisUtteranceCtor: FakeUtterance,
      });

      recorderNoLocal.speakCoachText('这是仅本机模式下的私密语音反馈。', {
        requireLocalVoiceOnly: true,
        onError: onlineOnlyError,
      });

      expect(onlineOnlySpeak).not.toHaveBeenCalled();
      expect(onlineOnlyError).toHaveBeenCalledTimes(1);
      expect((onlineOnlyError.mock.calls[0]?.[0] as Error).message).toContain(
        '仅本机保护'
      );

      const mixedSpoken: FakeUtterance[] = [];
      const recorderWithLocal = createWebVoiceClipRecorder({
        speechSynthesis: {
          cancel: vi.fn(),
          speak: (u) => mixedSpoken.push(u as FakeUtterance),
          getVoices: () => [XIAOXIAO_ONLINE, HUIHUI_LOCAL],
        },
        SpeechSynthesisUtteranceCtor: FakeUtterance,
      });

      recorderWithLocal.speakCoachText('检测到本机声线时正常使用本机朗读。', {
        requireLocalVoiceOnly: true,
      });
      expect(mixedSpoken).toHaveLength(1);
      expect(mixedSpoken[0]?.voice).toBe(HUIHUI_LOCAL);
    });

    it('无法枚举音色时禁止把仅本机内容交给未知引擎，普通内容仍可播报', () => {
      const spoken: FakeUtterance[] = [];
      const onError = vi.fn();
      const synth = {
        cancel: vi.fn(),
        speak: vi.fn((u: WebTtsUtteranceLike) => {
          spoken.push(u as FakeUtterance);
        }),
      };

      speakCleanChunkedText('精简模拟环境兼容测试。', {
        requireLocalVoiceOnly: true,
        synth,
        UtteranceCtor: FakeUtterance,
        onError,
      });

      expect(onError).toHaveBeenCalledOnce();
      expect(spoken).toHaveLength(0);
      speakCleanChunkedText('公开测试文本。', { synth, UtteranceCtor: FakeUtterance });
      expect(spoken).toHaveLength(1);
    });
  });

  describe('bookReaderTts 仅本机章节本地声线门禁', () => {
    it('仅有 Xiaoxiao Online 且 requireLocalVoiceOnly=true 时：0 次调用 synth.speak 并触发中文 onError', () => {
      const g = globalThis as unknown as {
        speechSynthesis?: unknown;
        SpeechSynthesisUtterance?: unknown;
      };
      const prevSynth = g.speechSynthesis;
      const prevUtterance = g.SpeechSynthesisUtterance;
      const speakSpy = vi.fn();
      const onError = vi.fn();

      g.speechSynthesis = {
        cancel: vi.fn(),
        speak: speakSpy,
        getVoices: () => [XIAOXIAO_ONLINE, UNKNOWN_LOCAL_CHINESE],
      };
      g.SpeechSynthesisUtterance = FakeUtterance;

      try {
        const ctrl = createBookReaderTtsController();
        ctrl.startParagraphs(['第一章：这是受仅本机保护的私人读书笔记内容。'], {
          requireLocalVoiceOnly: true,
          onError,
        });

        expect(speakSpy).not.toHaveBeenCalled();
        expect(onError).toHaveBeenCalledTimes(1);
        expect(onError).toHaveBeenCalledWith(
          '当前章节为仅本机保护，未检测到本机离线中文语音包，已暂停朗读以防文字发送至在线语音服务。'
        );
        expect(ctrl.getSnapshot().state).toBe('idle');
        ctrl.dispose();
      } finally {
        g.speechSynthesis = prevSynth;
        g.SpeechSynthesisUtterance = prevUtterance;
      }
    });

    it('存在本机 Huihui 时，即便偏好为 Xiaoxiao Online，requireLocalVoiceOnly=true 仍强制选中 Huihui', () => {
      setRuntimeSpeechPreferences({
        localTtsVoiceId: XIAOXIAO_ONLINE.voiceURI,
      });

      const g = globalThis as unknown as {
        speechSynthesis?: unknown;
        SpeechSynthesisUtterance?: unknown;
      };
      const prevSynth = g.speechSynthesis;
      const prevUtterance = g.SpeechSynthesisUtterance;
      const utterances: FakeUtterance[] = [];
      const onError = vi.fn();

      g.speechSynthesis = {
        cancel: vi.fn(),
        speak: vi.fn((u: FakeUtterance) => {
          utterances.push(u);
        }),
        getVoices: () => [XIAOXIAO_ONLINE, HUIHUI_LOCAL],
      };
      g.SpeechSynthesisUtterance = FakeUtterance;

      try {
        const ctrl = createBookReaderTtsController();
        ctrl.startParagraphs(['受仅本机保护的章节段落，应仅用本地离线语音播报。'], {
          requireLocalVoiceOnly: true,
          onError,
        });

        expect(onError).not.toHaveBeenCalled();
        expect(utterances).toHaveLength(1);
        expect(utterances[0]?.voice).toBe(HUIHUI_LOCAL);
        ctrl.dispose();
      } finally {
        g.speechSynthesis = prevSynth;
        g.SpeechSynthesisUtterance = prevUtterance;
      }
    });
  });

  describe('listAvailableChineseTtsVoices 标注 localService', () => {
    it('Web 端正确标出 localService: true / false（未知默认 false）', async () => {
      const g = globalThis as unknown as {
        speechSynthesis?: unknown;
      };
      const prev = g.speechSynthesis;
      g.speechSynthesis = {
        cancel: vi.fn(),
        speak: vi.fn(),
        getVoices: () => [
          SAMANTHA_LOCAL_EN,
          HUIHUI_LOCAL,
          XIAOXIAO_ONLINE,
          UNKNOWN_LOCAL_CHINESE,
        ],
      };

      try {
        const voices = await listAvailableChineseTtsVoices();
        expect(voices).toHaveLength(3);

        const xiaoxiao = voices.find((v) => v.id === XIAOXIAO_ONLINE.voiceURI);
        const huihui = voices.find((v) => v.id === HUIHUI_LOCAL.voiceURI);
        const unknown = voices.find(
          (v) => v.id === UNKNOWN_LOCAL_CHINESE.voiceURI
        );

        expect(xiaoxiao).toMatchObject({
          localService: false,
          isNeuralOrNatural: true,
          platform: 'web',
        });
        expect(huihui).toMatchObject({
          localService: true,
          isNeuralOrNatural: false,
          platform: 'web',
        });
        expect(unknown).toMatchObject({
          localService: false,
          isNeuralOrNatural: true,
          platform: 'web',
        });
      } finally {
        g.speechSynthesis = prev;
      }
    });
  });
});
