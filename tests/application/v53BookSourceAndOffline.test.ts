import { describe, expect, it, vi } from 'vitest';
import { findBookImportStatus } from '../../src/application/bookSourceUseCases';
import { KnowledgeItemSchema } from '../../src/domain/schemas';
import type { KnowledgeItem } from '../../src/domain/types';
import {
  buildScenarioPracticeDemo,
  DEFAULT_ACTIONABLE_EXPRESSION_TIP,
  isConcatenatedTocSnippet,
  resolveActionableMantraOrTip,
} from '../../src/domain/voiceSessionEngine';
import { DeviceSpeechVoiceProvider } from '../../src/infrastructure/voice/deviceSpeechVoiceProvider';

function makeKnowledgeItem(
  overrides: Partial<KnowledgeItem> & { id: string }
): KnowledgeItem {
  const nowIso = '2026-12-19T06:30:00.000Z';
  return KnowledgeItemSchema.parse({
    title: '默认卡片标题',
    dimension: 'empathy',
    source: 'user',
    sourceLabel: '书源 · 测试书库',
    summary: '用具体可观察的事实替代指责，再表达真实感受与明确请求。',
    coreMechanism: '剥离评判可以降低对方的情绪防御，让对话回到协作。',
    commonPitfall: '把概括性指责当成客观事实直接抛出。',
    mantra: '先说事实，再说感受与小请求',
    exampleDialogue:
      '昨天和今天开会你都在开始十多分钟后才到，我有点着急，下次赶不上能提前说一声吗？',
    rawSourceText: '',
    userNote: '',
    mastery: 'new',
    nextReviewAt: null,
    reviewCount: 0,
    bookmarked: false,
    localOnly: false,
    createdAt: nowIso,
    updatedAt: nowIso,
    ...overrides,
  });
}

describe('v5.3 Wave 1A: 跨书源同名同编号隔离 + 离线情境理解与目录串过滤', () => {
  describe('1. findBookImportStatus 跨书源同名同编号严格隔离', () => {
    const bookSrcA144 = {
      id: '144',
      code: '144',
      title: '非暴力沟通',
      author: '马歇尔·卢森堡（译本A）',
      sha256: 'a'.repeat(64),
    };

    const bookSrcB144 = {
      id: '144',
      code: '144',
      title: '非暴力沟通',
      author: '马歇尔·卢森堡（译本B）',
      sha256: 'b'.repeat(64),
    };

    it('两个不同书源（src-a vs src-b）均含 #144 《非暴力沟通》且作者/SHA-256 不同时，查 src-b 绝不命中 src-a 书，查 src-a 正常命中', () => {
      const items: KnowledgeItem[] = [
        makeKnowledgeItem({
          id: 'kb-src-a-144',
          source: 'user',
          sourceLabel: '书源 · src-a · #144 非暴力沟通',
          bookId: 'booksource:src-a:144',
          sourceGroupId: 'booksource:src-a:144',
          bookTitle: '非暴力沟通',
          bookAuthor: '马歇尔·卢森堡（译本A）',
          contentHash: 'a'.repeat(64),
        }),
      ];

      // 查 src-a 正常命中
      const statusA = findBookImportStatus(items, bookSrcA144, 'src-a');
      expect(statusA.importedBookId).toBe('booksource:src-a:144');
      expect(statusA.matchedPersonalBookId).toBeNull();

      // 查 src-b 必须返回 null（绝不能因为书号 144 或书名相同命中 src-a）
      const statusB = findBookImportStatus(items, bookSrcB144, 'src-b');
      expect(statusB.importedBookId).toBeNull();
      expect(statusB.matchedPersonalBookId).toBeNull();
    });

    it('即使 A 源仅通过 sourceGroupId 携带 booksource:src-a:144 且 bookId 为裸 144，查 src-b 仍严格跳过', () => {
      const items: KnowledgeItem[] = [
        makeKnowledgeItem({
          id: 'kb-src-a-raw-bookid',
          source: 'user',
          sourceLabel: '书源 · #144 非暴力沟通',
          bookId: '144',
          sourceGroupId: 'booksource:src-a:144',
          bookTitle: '非暴力沟通',
          bookAuthor: '马歇尔·卢森堡（译本B）',
          contentHash: 'c'.repeat(64),
        }),
      ];

      expect(findBookImportStatus(items, bookSrcB144, 'src-b').importedBookId).toBeNull();
      expect(findBookImportStatus(items, bookSrcA144, 'src-a').importedBookId).toBe('144');
    });

    it('Step 2.2 哈希匹配优先同源，并跳过明确属于另一书源且作者不同的冲突条目', () => {
      const sharedSha = 'd'.repeat(64);
      const conflictItems: KnowledgeItem[] = [
        makeKnowledgeItem({
          id: 'kb-src-a-conflict-hash',
          source: 'user',
          sourceLabel: '书源 · src-a · 非暴力沟通',
          bookId: 'booksource:src-a:144',
          bookTitle: '非暴力沟通',
          bookAuthor: '作者甲',
          contentHash: sharedSha,
        }),
      ];

      // 明确属于 src-a 且作者与目标不同 -> 查 src-b 必须跳过
      const statusConflict = findBookImportStatus(
        conflictItems,
        {
          id: '144',
          code: '144',
          title: '非暴力沟通',
          author: '作者乙',
          sha256: sharedSha,
        },
        'src-b'
      );
      expect(statusConflict.importedBookId).toBeNull();

      // 同源与他源同时存在相同哈希 -> 优先命中同源
      const bothSourceItems: KnowledgeItem[] = [
        makeKnowledgeItem({
          id: 'kb-src-a-same-hash',
          source: 'user',
          sourceLabel: '书源 · src-a',
          bookId: 'booksource:src-a:999',
          bookTitle: '非暴力沟通',
          bookAuthor: '马歇尔·卢森堡',
          contentHash: sharedSha,
        }),
        makeKnowledgeItem({
          id: 'kb-src-b-same-hash',
          source: 'user',
          sourceLabel: '书源 · src-b',
          bookId: 'booksource:src-b:888',
          bookTitle: '非暴力沟通',
          bookAuthor: '马歇尔·卢森堡',
          contentHash: sharedSha,
        }),
      ];

      const statusPreferSame = findBookImportStatus(
        bothSourceItems,
        {
          id: '144',
          code: '144',
          title: '非暴力沟通',
          author: '马歇尔·卢森堡',
          sha256: sharedSha,
        },
        'src-b'
      );
      expect(statusPreferSame.importedBookId).toBe('booksource:src-b:888');
    });

    it('无 booksource: 前缀的旧版书源记录需满足同源标签 + 同作者 + 哈希不冲突，绝不仅凭相同书号 code 跨源命中', () => {
      // 仅同书号 144 + 显式书源标签，但作者不同 -> cleanSourceId 非空时必须拒绝
      const codeOnlyLegacy: KnowledgeItem[] = [
        makeKnowledgeItem({
          id: 'kb-legacy-code-only',
          source: 'user',
          sourceLabel: '书源 · 144 · 非暴力沟通',
          bookId: 'book-user-legacy-144',
          bookTitle: '非暴力沟通',
          bookAuthor: '完全不同的作者',
        }),
      ];
      expect(
        findBookImportStatus(codeOnlyLegacy, bookSrcB144, 'src-b').importedBookId
      ).toBeNull();

      // 显式书源标签 + 同作者，但 contentHash 与目标 sha256 冲突 -> 拒绝
      const hashConflictLegacy: KnowledgeItem[] = [
        makeKnowledgeItem({
          id: 'kb-legacy-hash-conflict',
          source: 'user',
          sourceLabel: '书源 · 非暴力沟通',
          bookId: 'book-user-legacy-conflict',
          bookTitle: '非暴力沟通',
          bookAuthor: '马歇尔·卢森堡（译本B）',
          contentHash: 'e'.repeat(64),
        }),
      ];
      expect(
        findBookImportStatus(hashConflictLegacy, bookSrcB144, 'src-b').importedBookId
      ).toBeNull();

      // 显式书源标签 + 同作者 + 无哈希冲突（旧版未落盘 hash 或哈希一致） -> 正常兼容命中
      const validLegacyNoHash: KnowledgeItem[] = [
        makeKnowledgeItem({
          id: 'kb-legacy-valid',
          source: 'user',
          sourceLabel: '书源 · 非暴力沟通',
          bookId: 'book-user-legacy-valid',
          bookTitle: '《非暴力沟通》',
          bookAuthor: '马歇尔·卢森堡（译本B）',
        }),
      ];
      expect(
        findBookImportStatus(validLegacyNoHash, bookSrcB144, 'src-b').importedBookId
      ).toBe('book-user-legacy-valid');
    });
  });

  describe('2. buildScenarioPracticeDemo 语境精准匹配与贴身示范优先', () => {
    it('场景为「催促人生进度的家人」+ 用户回复催婚时，绝不包含上线/接口联调/项目汇报，而是给出家庭边界示范', () => {
      const demo = buildScenarioPracticeDemo(
        '妈你别老催我结婚了，我最近工作也很忙',
        null,
        { scenarioRole: '催促人生进度的家人' }
      );

      expect(demo).not.toContain('上线');
      expect(demo).not.toContain('接口联调');
      expect(demo).not.toContain('项目汇报');
      expect(demo).toMatch(/关心|节奏|规划|踏实/);

      // 即使未显式传 options.scenarioRole，仅 contextText 含「催促人生进度的家人」也不应误触职场汇报
      const demoFromContext = buildScenarioPracticeDemo(
        '催促人生进度的家人 饭后家长又开始催婚'
      );
      expect(demoFromContext).not.toContain('上线');
      expect(demoFromContext).not.toContain('接口联调');
      expect(demoFromContext).not.toContain('项目汇报');
      expect(demoFromContext).toMatch(/关心|节奏|规划/);
    });

    it('传入 options.sampleExpression 时优先返回剥离「练习示范（非原书引文）：」前缀与外层引号后的贴身示范', () => {
      const rawSample =
        '练习示范（非原书引文）：「妈，我听得出来你是担心我太辛苦、想看我过得踏实。我现在也在按自己的节奏认真规划，你不用太替我焦虑，有好消息我第一时间告诉你。」';

      const demo = buildScenarioPracticeDemo(
        '本周项目上线进度排期联调汇报',
        '备用示例语句不应覆盖贴身示范',
        {
          scenarioRole: '催促人生进度的家人',
          sampleExpression: rawSample,
        }
      );

      expect(demo).toBe(
        '妈，我听得出来你是担心我太辛苦、想看我过得踏实。我现在也在按自己的节奏认真规划，你不用太替我焦虑，有好消息我第一时间告诉你。'
      );
      expect(demo).not.toContain('练习示范（非原书引文）');
    });

    it('收紧职场汇报正则：孤立「进度」「方案」不误触发职场汇报，显式「项目进度」「方案评审」正常命中，并覆盖室友/社交/谈判分支', () => {
      const isolatedProgressDemo = buildScenarioPracticeDemo(
        '我只是想按自己的进度和方案安排周末生活'
      );
      expect(isolatedProgressDemo).not.toContain('接口联调');
      expect(isolatedProgressDemo).not.toContain('按期上线');

      const realWorkplaceDemo = buildScenarioPracticeDemo(
        '今天需要向老板同步项目进度并做方案评审'
      );
      expect(realWorkplaceDemo).toContain('核心结论');
      expect(realWorkplaceDemo).toContain('接口联调');

      const roommateDemo = buildScenarioPracticeDemo('声音太大睡不着', null, {
        scenarioRole: '半夜外放的室友',
      });
      expect(roommateDemo).toMatch(/耳机|音量|十一点/);
      expect(roommateDemo).not.toContain('接口联调');

      const socialDemo = buildScenarioPracticeDemo('不太知道聊什么', null, {
        scenarioRole: '初次见面的聚会新朋友',
      });
      expect(socialDemo).toMatch(/放松|慢热|小聚/);

      const negotiationDemo = buildScenarioPracticeDemo('预算确实紧', null, {
        scenarioRole: '坚持压价谈判的客户',
      });
      expect(negotiationDemo).toMatch(/预算|报价|合作/);
    });
  });

  describe('3. DeviceSpeechVoiceProvider 角色优先回复 & 目录拼接串过滤', () => {
    it('场景为「催促人生进度的家人」+ 用户回复家人催婚时，离线回复角色自然接话且绝不包含上线/接口联调/项目汇报', async () => {
      const nvcCard = makeKnowledgeItem({
        id: 'kb-nvc-family',
        title: '全身心倾听情绪背后',
        bookId: 'book-nvc',
        bookTitle: '非暴力沟通',
        chapterId: 'book-nvc-ch-3',
        chapterTitle: '第三章 · 全身心倾听',
        mantra: '先听懂焦虑背后的关心，再温和立住边界',
        exampleDialogue:
          '我先说核心结论：本周主流程能按期上线，但接口联调有两天风险。',
      });

      const provider = new DeviceSpeechVoiceProvider({
        voiceMode: 'doc_quiz',
        loadedKnowledge: [nvcCard],
        bookContext: {
          bookTitle: '非暴力沟通',
          chapterTitle: '第三章 · 全身心倾听',
          practiceScenario: '饭后家长又开始念叨工作稳定与催婚，语气急切。',
          scenarioRole: '催促人生进度的家人',
        },
        scenarioRole: '催促人生进度的家人',
        scenarioPrompt: '饭后家长又开始念叨工作稳定与催婚，语气急切。',
        speechAdapter: { speak: () => undefined, stop: () => undefined },
      });

      const handle = await provider.connect({
        systemInstruction: [
          '晴语（LumiTalk）语音练习，当前模式：doc_quiz。',
          '【当前情景角色扮演】',
          '扮演角色：催促人生进度的家人',
          '情景设定：饭后家长又开始念叨工作稳定与催婚，语气急切。',
        ].join('\n'),
        tools: [],
        onAudioOut: vi.fn(),
        onTranscript: vi.fn(),
        onToolCall: vi.fn(),
        onError: vi.fn(),
      });

      const reply = await handle.submitSpokenText(
        '你总是催我结婚，烦死了，我的人生进度不用你管！'
      );

      expect(reply).toContain('（扮演：催促人生进度的家人）');
      expect(reply).toContain('建议：');
      expect(reply).toContain('示范说法（练习编写，非原书引文）');
      expect(reply).not.toContain('上线');
      expect(reply).not.toContain('接口联调');
      expect(reply).not.toContain('项目汇报');
      expect(reply).toMatch(/关心|节奏|规划/);

      // 验证首行以角色自然接话开头
      const firstLine = reply.split('\n')[0] ?? '';
      expect(firstLine.startsWith('（扮演：催促人生进度的家人）')).toBe(true);

      await handle.close();
    });

    it('isConcatenatedTocSnippet 精准识别 01...02...03... 与多行纯章节号列表，且不误伤正常正文', () => {
      expect(
        isConcatenatedTocSnippet(
          '01 事情不会让一个人崩溃 02 真正耗尽你的是情绪反刍 03 停止精神内耗的三个动作'
        )
      ).toBe(true);

      expect(
        isConcatenatedTocSnippet(
          '第一章 区分观察与评论\n第二章 体会和表达感受\n第三章 请求帮助'
        )
      ).toBe(true);

      expect(
        isConcatenatedTocSnippet(
          '01 情绪觉察\n02 停下反刍\n03 建立边界'
        )
      ).toBe(true);

      expect(
        isConcatenatedTocSnippet(
          '昨天和今天开会你都在开始十多分钟后才到，我有点着急，下次如果临时赶不上，能提前五分钟在群里说一声吗？'
        )
      ).toBe(false);

      expect(
        isConcatenatedTocSnippet(
          '用 1 句说清核心结论，再补 2 个关键进展和 3 点需要协调的资源。'
        )
      ).toBe(false);
    });

    it('含 01 事情不会让一个人崩溃 02 ... 03 ... 目录拼接正文的章节卡片（#092）离线回复绝不复读目录小标题串', async () => {
      const tocSnippet =
        '01 事情不会让一个人崩溃 02 真正击垮你的是脑内小剧场 03 跳出非黑即白的思维陷阱';

      const tocCard092 = makeKnowledgeItem({
        id: 'kb-092-toc',
        title: '第092节 · 目录概览',
        bookId: 'booksource:src-main:092',
        bookTitle: '情绪自救指南',
        chapterId: 'book-092-ch-1',
        chapterTitle: '目录',
        summary: tocSnippet,
        coreMechanism: tocSnippet,
        mantra: tocSnippet,
        commonPitfall: tocSnippet,
        exampleDialogue: tocSnippet,
      });

      // resolveActionableMantraOrTip 必须跳过目录拼接串并回退到通用可执行要点
      const resolvedTip = resolveActionableMantraOrTip(tocCard092);
      expect(resolvedTip.isMantra).toBe(false);
      expect(resolvedTip.text).toBe(DEFAULT_ACTIONABLE_EXPRESSION_TIP);
      expect(resolvedTip.text).not.toContain('01 事情不会让一个人崩溃');

      const provider = new DeviceSpeechVoiceProvider({
        voiceMode: 'doc_quiz',
        loadedKnowledge: [tocCard092],
        bookContext: {
          bookTitle: '情绪自救指南',
          chapterTitle: '目录',
          practiceScenario: '最近工作压力大，和朋友倾诉委屈',
        },
        speechAdapter: { speak: () => undefined, stop: () => undefined },
      });

      const handle = await provider.connect({
        systemInstruction: [
          '晴语（LumiTalk）语音练习，当前模式：doc_quiz（边聊边指正）。',
          '【指定书目章节实战陪练】书目=《情绪自救指南》 | 章节=目录',
          `摘要：${tocSnippet}`,
          `落地口诀：${tocSnippet}`,
          `常见误区：${tocSnippet}`,
          `示范表达：${tocSnippet}`,
        ].join('\n'),
        tools: [],
        onAudioOut: vi.fn(),
        onTranscript: vi.fn(),
        onToolCall: vi.fn(),
        onError: vi.fn(),
      });

      const turn1Reply = await handle.submitSpokenText(
        '最近事情堆在一起我好委屈，觉得自己快撑不住了。'
      );
      expect(turn1Reply).not.toContain('01 事情不会让一个人崩溃');
      expect(turn1Reply).not.toContain('02 真正击垮你的是脑内小剧场');
      expect(turn1Reply).not.toContain('03 跳出非黑即白的思维陷阱');
      expect(turn1Reply).toContain('示范说法（练习编写，非原书引文）');

      const turn2Reply = await handle.submitSpokenText(
        '今天被连续打回两版方案，我心里有点委屈，想找你先聊十分钟透透气可以吗？'
      );
      expect(turn2Reply).not.toContain('01 事情不会让一个人崩溃');
      expect(turn2Reply).not.toContain('02 真正击垮你的是脑内小剧场');

      await handle.close();
    });
  });
});
