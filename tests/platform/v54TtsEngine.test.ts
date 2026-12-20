import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBookReaderTtsController } from '../../src/platform/bookReaderTts';
import {
  getRuntimeSpeechPreferences,
  listAvailableChineseTtsVoices,
  listRankedChineseVoices,
  LOCAL_TTS_PREVIEW_SAMPLE_TEXT,
  previewLocalTtsSample,
  sanitizeTextForSpeech,
  scoreChineseTtsVoice,
  selectBestChineseVoice,
  setRuntimeSpeechPreferences,
  speakCleanChunkedText,
  splitTextForChunkedSpeech,
  stopCleanSpeech,
  type TtsVoiceCandidate,
  type WebTtsUtteranceLike,
} from '../../src/platform/ttsEngine';
import { createNativeVoiceClipRecorder } from '../../src/platform/voiceClipRecorder';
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

afterEach(() => {
  stopCleanSpeech();
  setRuntimeSpeechPreferences({
    localTtsVoiceId: null,
    ttsRate: 1.0,
    autoSpeakReplies: true,
  });
});

describe('v5.4.0 ttsEngine：口语清洗、分句流式朗读、中文神经语音优选与零延迟打断', () => {
  describe('runtimeSpeechPreferences', () => {
    it('默认偏好合理，且 ttsRate 严格限制在 0.75~1.6 之间', () => {
      expect(getRuntimeSpeechPreferences()).toEqual({
        localTtsVoiceId: null,
        ttsRate: 1.0,
        autoSpeakReplies: true,
      });

      expect(setRuntimeSpeechPreferences({ ttsRate: 0.2 }).ttsRate).toBe(0.75);
      expect(setRuntimeSpeechPreferences({ ttsRate: 2.5 }).ttsRate).toBe(1.6);
      expect(
        setRuntimeSpeechPreferences({
          ttsRate: 1.25,
          localTtsVoiceId: 'Microsoft Xiaoxiao Online (Natural)',
          autoSpeakReplies: false,
        })
      ).toEqual({
        localTtsVoiceId: 'Microsoft Xiaoxiao Online (Natural)',
        ttsRate: 1.25,
        autoSpeakReplies: false,
      });

      // 空白字符串归一为 null
      expect(
        setRuntimeSpeechPreferences({ localTtsVoiceId: '   ' }).localTtsVoiceId
      ).toBeNull();
    });
  });

  describe('sanitizeTextForSpeech', () => {
    it('剔除元数据整行、独立参考依据块、Emoji、Markdown、角色标签与说明括注，并保留教练提示正文', () => {
      const raw = [
        '📖 关联知识：非暴力沟通四要素 · 第一章',
        '📚 当前演练：咖啡厅初约 · 自然推拉与夸赞',
        'ℹ️ 当前范围内仅基于已选章节展开演练',
        '[本轮知识库参考依据：',
        '1. kb-1 非暴力沟通四要素',
        '2. kb-3 具体观察夸赞]',
        '（扮演：林夏）✨ **这家店**比照片里还*安静*呢，点一杯 `拿铁` 刚好。',
        '示范说法（练习编写，非原书引文）：「你挑的地方光线特别舒服。」',
        '练习示范（非原书引文）：先用具体细节开启轻松对话。',
        '这里还有一段普通例句（练习编写，非原书引文），以及英文括注(练习编写，非原书引文)。',
        '---',
        '# 行动建议',
        '- 👉 可以顺着她的关注点 [轻轻追问](https://example.com/guide) ✅',
        '🎙️ 🔊 🔇 › ▾ ▸ • ⚠️ ❌ 🔒 🎯 💡',
        '[教练提示：✨ 你刚才抓住了现场细节，语气非常松弛！]',
      ].join('\n');

      const cleaned = sanitizeTextForSpeech(raw);

      expect(cleaned).not.toContain('关联知识');
      expect(cleaned).not.toContain('当前演练');
      expect(cleaned).not.toContain('当前范围内');
      expect(cleaned).not.toContain('本轮知识库参考依据');
      expect(cleaned).not.toContain('扮演：');
      expect(cleaned).not.toContain('练习编写');
      expect(cleaned).not.toContain('非原书引文');
      expect(cleaned).not.toContain('[教练提示：');
      expect(cleaned).not.toContain('**');
      expect(cleaned).not.toContain('`');
      expect(cleaned).not.toContain('https://example.com');
      expect(cleaned).not.toMatch(/[📖📚🎙✨💡ℹ🔒🎯👉⚠✅❌🔊🔇›▾▸•]/);
      expect(cleaned).not.toContain('---');

      expect(cleaned).toContain('这家店比照片里还安静呢，点一杯 拿铁 刚好。');
      expect(cleaned).toContain('可以这样说：「你挑的地方光线特别舒服。」');
      expect(cleaned).toContain('可以这样说：先用具体细节开启轻松对话。');
      expect(cleaned).toContain('这里还有一段普通例句，以及英文括注。');
      expect(cleaned).toContain('行动建议');
      expect(cleaned).toContain('可以顺着她的关注点 轻轻追问');
      expect(cleaned).toContain('你刚才抓住了现场细节，语气非常松弛！');
    });

    it('剥离英文括号行首角色标签，并将纯排版/Emoji 文本清洗为空字符串', () => {
      expect(sanitizeTextForSpeech('(扮演：产品经理) 你好呀！')).toBe('你好呀！');
      expect(sanitizeTextForSpeech('✨ --- 📖 💡 • › ▾ ▸ ---')).toBe('');
      expect(sanitizeTextForSpeech('   \n\n  ')).toBe('');
    });
  });

  describe('splitTextForChunkedSpeech', () => {
    it('按句末标点切分并保留标点，同时合并过短碎句（< 10 字）', () => {
      const text =
        '好的。明白了。你刚才先接住了对方的情绪，这一步做得很稳！接下来可以轻轻问一句她的想法？';
      const chunks = splitTextForChunkedSpeech(text);

      expect(chunks).toEqual([
        '好的。明白了。你刚才先接住了对方的情绪，这一步做得很稳！',
        '接下来可以轻轻问一句她的想法？',
      ]);
    });

    it('合并末尾不足 10 字的短碎句到前一句，避免机械卡顿', () => {
      const text = '你可以先肯定对方的出发点，再把自己的节奏温和地说出来。试试看！';
      const chunks = splitTextForChunkedSpeech(text);

      expect(chunks).toEqual([
        '你可以先肯定对方的出发点，再把自己的节奏温和地说出来。试试看！',
      ]);
    });

    it('超长单句（> maxChunkLen）按逗号与顿号二次拆分，且每段均不超过上限', () => {
      const longSentence =
        '在第一次和不太熟悉的朋友见面时，与其上来就连续追问工作、年龄、收入这些容易让人产生防备心的问题，不如先从现场的咖啡香气、窗外光线、音乐节奏这些轻松可见的小细节切入，再顺着对方眼里发亮的回应自然延伸话题，这样整场聊天就会松弛很多。';
      const chunks = splitTextForChunkedSpeech(longSentence, 50);

      expect(chunks.length).toBeGreaterThanOrEqual(3);
      for (const chunk of chunks) {
        expect(chunk.length).toBeLessThanOrEqual(50);
      }
      expect(chunks.join('')).toBe(longSentence);
    });
  });

  describe('中文神经语音打分与优选', () => {
    const sampleVoices: TtsVoiceCandidate[] = [
      { name: 'Samantha', lang: 'en-US', voiceURI: 'Samantha' },
      { name: 'eSpeak zh-CN', lang: 'zh-CN', voiceURI: 'espeak-zh' },
      { name: 'Chinese Generic', lang: 'zh-TW', voiceURI: 'zh-tw-generic' },
      { name: 'Tingting', lang: 'zh-CN', voiceURI: 'com.apple.voice.Tingting' },
      {
        name: 'Microsoft Xiaoxiao Online (Natural) - Chinese (Mainland)',
        lang: 'zh-CN',
        voiceURI: 'Microsoft Xiaoxiao Online (Natural) - Chinese (Mainland)',
      },
      { name: 'Ting-Ting Compact', lang: 'zh-CN', voiceURI: 'tingting-compact' },
    ];

    it('过滤非中文及低品质声线，神经语音 > Tingting > 普通中文', () => {
      expect(scoreChineseTtsVoice(sampleVoices[0]!)).toBe(-1000);
      expect(scoreChineseTtsVoice(sampleVoices[4]!)).toBeGreaterThan(
        scoreChineseTtsVoice(sampleVoices[3]!)
      );
      expect(scoreChineseTtsVoice(sampleVoices[3]!)).toBeGreaterThan(
        scoreChineseTtsVoice(sampleVoices[5]!)
      );
      expect(scoreChineseTtsVoice(sampleVoices[3]!)).toBeGreaterThan(
        scoreChineseTtsVoice(sampleVoices[1]!)
      );

      const ranked = listRankedChineseVoices(sampleVoices);
      expect(ranked.map((r) => r.voice.name)).toEqual([
        'Microsoft Xiaoxiao Online (Natural) - Chinese (Mainland)',
        'Tingting',
        'Chinese Generic',
      ]);

      expect(selectBestChineseVoice(sampleVoices)?.name).toBe(
        'Microsoft Xiaoxiao Online (Natural) - Chinese (Mainland)'
      );
    });

    it('显式指定 preferredVoiceId 时优先命中 voiceURI / name / identifier', () => {
      expect(
        selectBestChineseVoice(sampleVoices, 'com.apple.voice.Tingting')?.name
      ).toBe('Tingting');

      expect(
        selectBestChineseVoice(sampleVoices, 'eSpeak zh-CN')?.name
      ).toBe('Microsoft Xiaoxiao Online (Natural) - Chinese (Mainland)');
      expect(selectBestChineseVoice([sampleVoices[1]!, sampleVoices[6]!])).toBeNull();

      const withIdentifier: TtsVoiceCandidate[] = [
        ...sampleVoices,
        {
          name: 'Yunxi Neural',
          lang: 'zh-CN',
          identifier: 'native-yunxi-id',
        },
      ];
      expect(
        selectBestChineseVoice(withIdentifier, 'native-yunxi-id')?.name
      ).toBe('Yunxi Neural');
    });

    it('listAvailableChineseTtsVoices 支持 Web 去重排序并标注 isNeuralOrNatural', async () => {
      const g = globalThis as unknown as {
        speechSynthesis?: unknown;
      };
      const prev = g.speechSynthesis;
      g.speechSynthesis = {
        cancel: vi.fn(),
        speak: vi.fn(),
        getVoices: () => [
          ...sampleVoices,
          // 重复项用于校验去重
          {
            name: 'Microsoft Xiaoxiao Online (Natural) - Chinese (Mainland)',
            lang: 'zh-CN',
            voiceURI:
              'Microsoft Xiaoxiao Online (Natural) - Chinese (Mainland)',
          },
        ],
      };

      try {
        const list = await listAvailableChineseTtsVoices();
        expect(list.length).toBe(3);
        expect(list[0]).toMatchObject({
          name: 'Microsoft Xiaoxiao Online (Natural) - Chinese (Mainland)',
          isNeuralOrNatural: true,
          platform: 'web',
        });
        expect(list[1]).toMatchObject({
          id: 'com.apple.voice.Tingting',
          isNeuralOrNatural: false,
          platform: 'web',
        });
      } finally {
        g.speechSynthesis = prev;
      }
    });
  });

  describe('speakCleanChunkedText / stopCleanSpeech / previewLocalTtsSample', () => {
    it('按句顺序流式播报并自动注入最佳中文神经语音，全部播完触发 onEnded', () => {
      const spoken: FakeUtterance[] = [];
      const cancelSpy = vi.fn();
      const voices: TtsVoiceCandidate[] = [
        { name: 'Samantha', lang: 'en-US', voiceURI: 'Samantha' },
        {
          name: 'Microsoft Yunxi Online (Natural) - Chinese (Mainland)',
          lang: 'zh-CN',
          voiceURI: 'yunxi-natural',
        },
        { name: 'Tingting', lang: 'zh-CN', voiceURI: 'tingting' },
      ];
      const synth = {
        cancel: cancelSpy,
        speak: vi.fn((u: WebTtsUtteranceLike) => {
          spoken.push(u as FakeUtterance);
        }),
        getVoices: () => voices,
      };
      const onEnded = vi.fn();

      speakCleanChunkedText(
        [
          '📖 关联知识：非暴力沟通',
          '（扮演：朋友）**听起来**你这周真的绷得太紧了！',
          '[教练提示：✨ 先共情接住情绪，再给出温和陪伴。]',
        ].join('\n'),
        {
          synth,
          UtteranceCtor: FakeUtterance,
          rate: 1.15,
          onEnded,
        }
      );

      // 首句即刻开念，第二句尚未入队
      expect(spoken).toHaveLength(1);
      expect(spoken[0]!.text).toBe('听起来你这周真的绷得太紧了！');
      expect(spoken[0]!.rate).toBe(1.15);
      expect((spoken[0]!.voice as TtsVoiceCandidate)?.voiceURI).toBe(
        'yunxi-natural'
      );
      expect(onEnded).not.toHaveBeenCalled();

      // 第一句结束 -> 自动流式播报第二句
      spoken[0]!.onend?.();
      expect(spoken).toHaveLength(2);
      expect(spoken[1]!.text).toBe('先共情接住情绪，再给出温和陪伴。');
      expect(onEnded).not.toHaveBeenCalled();

      // 第二句结束 -> 触发整体 onEnded
      spoken[1]!.onend?.();
      expect(onEnded).toHaveBeenCalledTimes(1);
    });

    it('stopCleanSpeech 零延迟打断当前播放并清空剩余句段，延迟 onend 不会复活后续句段', () => {
      const spoken: FakeUtterance[] = [];
      const cancelSpy = vi.fn();
      const synth = {
        cancel: cancelSpy,
        speak: vi.fn((u: WebTtsUtteranceLike) => {
          spoken.push(u as FakeUtterance);
        }),
      };
      const onEnded = vi.fn();

      speakCleanChunkedText(
        '第一句稍微长一点的完整中文表达，用来测试流式分句。第二句绝不应该在打断后被播报出来。',
        {
          synth,
          UtteranceCtor: FakeUtterance,
          onEnded,
        }
      );

      expect(spoken).toHaveLength(1);
      const cancelCountBeforeStop = cancelSpy.mock.calls.length;

      // 立即打断
      stopCleanSpeech();
      expect(cancelSpy.mock.calls.length).toBeGreaterThan(cancelCountBeforeStop);

      // 模拟旧 utterance 延迟回调 onend：不得播报第二句，也不得误触发 onEnded
      spoken[0]!.onend?.();
      expect(spoken).toHaveLength(1);
      expect(onEnded).not.toHaveBeenCalled();
    });

    it('respectAutoSpeak=true 且 autoSpeakReplies=false 时静默跳过播报，但 previewLocalTtsSample 仍可试听', () => {
      setRuntimeSpeechPreferences({ autoSpeakReplies: false, ttsRate: 1.2 });

      const spoken: FakeUtterance[] = [];
      const synth = {
        cancel: vi.fn(),
        speak: vi.fn((u: WebTtsUtteranceLike) => {
          spoken.push(u as FakeUtterance);
        }),
      };
      const skippedEnd = vi.fn();

      speakCleanChunkedText('这是一句不该自动朗读出来的回复。', {
        respectAutoSpeak: true,
        synth,
        UtteranceCtor: FakeUtterance,
        onEnded: skippedEnd,
      });

      expect(synth.speak).not.toHaveBeenCalled();
      expect(skippedEnd).toHaveBeenCalledTimes(1);

      // 设置页「试听一句」不受 autoSpeakReplies=false 拦截
      const previewEnd = vi.fn();
      previewLocalTtsSample({
        synth,
        UtteranceCtor: FakeUtterance,
        onEnded: previewEnd,
      });

      expect(spoken.length).toBeGreaterThanOrEqual(1);
      expect(spoken[0]!.rate).toBe(1.2);
      expect(LOCAL_TTS_PREVIEW_SAMPLE_TEXT).toContain(
        spoken[0]!.text.slice(0, 6)
      );

      // 逐句完成试听
      let idx = 0;
      while (idx < spoken.length) {
        spoken[idx]!.onend?.();
        idx += 1;
      }
      expect(previewEnd).toHaveBeenCalledTimes(1);
    });
  });

  describe('voiceClipRecorder 与 bookReaderTts 集成升级', () => {
    it('Web/Native voiceClipRecorder 接入清洗、按句播报、运行时语速/音色与零延迟打断', () => {
      setRuntimeSpeechPreferences({
        ttsRate: 1.3,
        localTtsVoiceId: 'tingting-id',
      });

      // Web 端验证
      const webSpoken: FakeUtterance[] = [];
      const webCancel = vi.fn();
      const webRecorder = createWebVoiceClipRecorder({
        speechSynthesis: {
          cancel: webCancel,
          speak: (u) => webSpoken.push(u as FakeUtterance),
          getVoices: () => [
            {
              name: 'Microsoft Xiaoxiao Natural',
              lang: 'zh-CN',
              voiceURI: 'xiaoxiao-id',
            },
            { name: 'Tingting', lang: 'zh-CN', voiceURI: 'tingting-id' },
          ],
        },
        SpeechSynthesisUtteranceCtor: FakeUtterance,
      });

      webRecorder.speakCoachText(
        '📖 关联知识：倾听\n第一句需要被清洗的**正式内容**。第二句测试打断后不再播报。'
      );
      expect(webSpoken).toHaveLength(1);
      expect(webSpoken[0]!.text).toBe('第一句需要被清洗的正式内容。');
      expect(webSpoken[0]!.rate).toBe(1.3);
      expect((webSpoken[0]!.voice as TtsVoiceCandidate)?.voiceURI).toBe(
        'tingting-id'
      );

      webRecorder.stopCoachSpeech();
      webSpoken[0]!.onend?.();
      expect(webSpoken).toHaveLength(1);

      // Native 端验证
      const nativeCalls: Array<{
        text: string;
        options?: Record<string, unknown>;
      }> = [];
      const nativeStopSpy = vi.fn();
      const nativeRecorder = createNativeVoiceClipRecorder({
        speechModule: {
          speak: (text, opts) => {
            nativeCalls.push({
              text,
              options: opts as Record<string, unknown> | undefined,
            });
          },
          stop: nativeStopSpy,
        },
      });

      const nativeDone = vi.fn();
      nativeRecorder.speakCoachText(
        '（扮演：同事）第一句先清洗再按句播报。第二句紧随其后完成！',
        { onEnded: nativeDone }
      );
      expect(nativeCalls).toHaveLength(1);
      expect(nativeCalls[0]!.text).toBe('第一句先清洗再按句播报。');
      expect(nativeCalls[0]!.options?.rate).toBe(1.3);
      expect(nativeCalls[0]!.options?.voice).toBe('tingting-id');

      // 触发第一句 onDone -> 自动播第二句
      (nativeCalls[0]!.options?.onDone as (() => void) | undefined)?.();
      expect(nativeCalls).toHaveLength(2);
      expect(nativeCalls[1]!.text).toBe('第二句紧随其后完成！');
      (nativeCalls[1]!.options?.onDone as (() => void) | undefined)?.();
      expect(nativeDone).toHaveBeenCalledTimes(1);
    });

    it('bookReaderTts 播报前清洗排版符号、跳过纯符号段，并在 Web 端优选中文神经语音', () => {
      // 1) 自定义 backend 验证清洗与跳过纯符号段落
      const backendCalls: Array<{ text: string; onDone: () => void }> = [];
      const completed = vi.fn();
      const ctrl = createBookReaderTtsController({
        backend: {
          isAvailable: () => true,
          speak: (text, cbs) => {
            backendCalls.push({ text, onDone: cbs.onDone });
          },
          stop: () => {},
        },
      });

      ctrl.startParagraphs(
        ['--- ✨ ---', '**第一章** 真正高质量的倾听从放下预判开始。', '• › ▾'],
        {
          onComplete: completed,
        }
      );

      expect(backendCalls).toHaveLength(1);
      expect(backendCalls[0]!.text).toBe('第一章 真正高质量的倾听从放下预判开始。');
      backendCalls[0]!.onDone();
      expect(completed).toHaveBeenCalledTimes(1);
      ctrl.dispose();

      // 2) 默认 Web backend 验证自动优选中文神经语音
      const g = globalThis as unknown as {
        speechSynthesis?: unknown;
        SpeechSynthesisUtterance?: unknown;
      };
      const prevSynth = g.speechSynthesis;
      const prevUtterance = g.SpeechSynthesisUtterance;
      const webUtterances: FakeUtterance[] = [];

      g.speechSynthesis = {
        cancel: vi.fn(),
        speak: vi.fn((u: FakeUtterance) => {
          webUtterances.push(u);
        }),
        getVoices: () => [
          { name: 'Samantha', lang: 'en-US', voiceURI: 'en' },
          {
            name: 'Microsoft Xiaoyi Online (Natural)',
            lang: 'zh-CN',
            voiceURI: 'xiaoyi-natural',
          },
        ],
      };
      g.SpeechSynthesisUtterance = FakeUtterance;

      try {
        const webCtrl = createBookReaderTtsController();
        webCtrl.startParagraphs(['✨ **倾听**是建立信任的起点。']);
        expect(webUtterances).toHaveLength(1);
        expect(webUtterances[0]!.text).toBe('倾听是建立信任的起点。');
        expect((webUtterances[0]!.voice as TtsVoiceCandidate)?.voiceURI).toBe(
          'xiaoyi-natural'
        );
        webCtrl.dispose();
      } finally {
        g.speechSynthesis = prevSynth;
        g.SpeechSynthesisUtterance = prevUtterance;
      }
    });
  });
});
