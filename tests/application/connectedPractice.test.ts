import { textDelivery } from '../../src/application/textReference';
import { firstBookExercise, getScenariosForBook, pickNextScenarioForBook } from '../../src/content/dialogueScenarios';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAppRuntime, type AppRuntime } from '../../src/bootstrap';
import type { EndpointConfig, VoiceSession } from '../../src/domain/types';
import { IndexedDbRepository } from '../../src/infrastructure/database/indexedDbRepository';
import {
  createMemoryKeyValueStorage, LocalEndpointConfigStore, MemorySecretStore,
} from '../../src/infrastructure/storage/secretStore';
import { seedSampleKnowledgeItems } from '../helpers/sampleBooks';

const time = '2026-12-15T12:00:00Z';
const sessionId = 'test-phone';
const voiceId = 'spoken';
const textId = 'written';
const endpoint: EndpointConfig = {
  id: textId, providerId: 'gemini-live', name: 'Text', baseUrl: 'https://example.test',
  isActive: true, requiresApiKey: true, model: 'configured', updatedAt: time,
};
const call: VoiceSession = {
  id: sessionId, endpointId: voiceId, voiceMode: 'doc_quiz', transport: 'gemini_live',
  durationSec: 75, loadedKnowledgeIds: [], citedKnowledgeIds: [], status: 'active',
  review: null, prosody: null, createdAt: time, updatedAt: time,
  transcript: [
    {role: 'assistant', text: '你想先练习什么？'},
    {role: 'user', text: '我想学习非暴力沟通，电话 13800138000', audioUri: 'file:///private/sound.wav', audioDurationSec: 3},
  ],
};

describe('connected practice in the shipped app', () => {
  let runtime: AppRuntime;
  let sent: string[];
  let unavailable: boolean;
  let beforeResponse: (() => Promise<void>) | undefined;
  beforeEach(async () => {
    sent = [];
    unavailable = false;
    beforeResponse = undefined;
    runtime = createAppRuntime({
      platform: 'web', // The default runtime must refuse simulated answers.
      repository: new IndexedDbRepository({ indexedDB: new IDBFactory(), dbName: 'strict' }),
      secretStore: new MemorySecretStore(),
      endpointConfigStore: new LocalEndpointConfigStore({storage: createMemoryKeyValueStorage()}),
      createLLMProvider: ep => ({
        id: ep.id,
        async chat(messages) {
          sent.push(JSON.stringify(messages));
          if (unavailable) throw new Error('offline');
          return '先说说你的想法吧。';
        },
        async generateStructured(messages, schema) {
          sent.push(JSON.stringify(messages));
          await beforeResponse?.();
          if (unavailable) throw new Error('offline');
          if (sent.at(-1)?.includes('DynamicScenarioTurnSchema')) {
            return schema.parse({
              speaker:'同事', prompt:'这个计划怎么安排？', source:'ai', citedKnowledgeIds:['kb-1','kb-4'],
              options:['good','risky','optimal'].map((quality, i) => ({
                id:'option-' + i, quality, label:'回答' + i, otherPartyFeeling:'在意',
                psychologyPrinciple:'倾听', betterExample:'可以具体说一说吗？', xpReward:1,nextNodeId:null,
              })),
            });
          }
          if (sent.at(-1)?.includes('知识抽查出题教练')) {
            return schema.parse({
              tag:'读书问答', reason:'检查理解', scenario:'确认朋友的需要',
              question:'如何表达你在听？', sampleAnswer:'请继续说。', keyPoints:['澄清需要'],
            });
          }
          if (sent.at(-1)?.includes('苏格拉底式知识抽查教练')) {
            return schema.parse({
              passed:true, matchedPoints:['给出时间'], highlight:'给出了具体时间', improved:'我现在可以听你说。',
            });
          }
          if (sent.at(-1)?.includes('nextSignals')) {
            return schema.parse({
              citedKnowledgeIds:['kb-1','kb-4'], facts:['开会'], inferences:['需要确认'],
              replies:{steady:'明白了', boundary:'下午可以吗？', playful:'我们下午见'},
              psychologyNote:'澄清需要', nextSignals:'看对方能否确认',
            });
          }
          if (sent.at(-1)?.includes('提炼助手')) {
            return schema.parse({
              title: '提炼标题', sourceLabel: '临时来源', dimension: 'cognition',
              summary: '先回应感受', coreMechanism: '先复述再提问',
              commonPitfall: '不要打断', mantra: '听清楚', exampleDialogue: '我听明白了吗？',
              userNote: '模型不应覆盖个人笔记',
            });
          }
          return schema.parse({
            scores: {empathy: 3, relaxation: 4, clarity: 3, boundary: 4},
            highlights: ['说明了学习目标'], rewrites: [],
          });
        },
        async testConnection() { return {ok: true, latencyMs: 0, message:'ok'}; },
      }),
    });
    await runtime.initialize();
    await runtime.endpointConfigStore.saveEndpoint(endpoint);
    await runtime.secretStore.setApiKey(textId, 'local-test-credential');
    await runtime.endpointConfigStore.setActiveEndpoint(textId);
    await runtime.repository.voiceRepo.upsertSession(call);
  });
  afterEach(async () => { await runtime.dispose(); });
  const end = () => runtime.services.voice.finishVoiceSession({
    sessionId, durationSec: call.durationSec, transcript: call.transcript,
  });
  const preview = () => runtime.services.voice.getOnlineReviewPreview(sessionId);
  const confirm = (snapshot: Awaited<ReturnType<typeof preview>>) =>
    runtime.services.voice.reviewVoiceSession({
      sessionId, allowOnlineReview: {confirmEndpointId: textId, preview: snapshot},
    });

  const importPreview = (requiresLocalReview = false) => runtime.services.knowledge.previewDocumentImport({
    fileName: '不应外发文件名.txt', rawText: [
      '第一章 倾听',
      '朋友说起最近的不顺，不要忙着给建议。先听完对方的描述，再问清对方的想法。联系方式 13800138000。',
      '第二章 复述',
      '收到别人的反馈，先整理对方刚才表达的事实，用自己的话交代自己理解的内容。确认后，再给出建议。',
    ].join('\n\n'),
    userNote: '私人札记', requiresLocalReview,
  });

  it('本机预览可在分节中途停止，取消不会写入半本书或触发在线提炼', async () => {
    const job = new AbortController();
    const rawText = Array.from({length:1200}, (_, i) => '第' + (i + 1) + '章 读信\n\n今天邮局收到新信件。').join('\n\n');
    const list = () => runtime.repository.knowledgeRepo.listItems();
    const size = (await list()).length;
    const partial: number[] = [];
    await expect(runtime.services.knowledge.previewDocumentImport({
      rawText, signal:job.signal, localOnly:true, onProgress: (done, total) => {
        expect(total).toBe(1200);
        if (done && done < total) {
          partial.push(done);
          job.abort();
        }
      },
    })).rejects.toMatchObject({ name:'AbortError' });
    expect(partial).toHaveLength(1);
    expect(await list()).toHaveLength(size);
    const progress: number[] = [];
    const result = await runtime.services.knowledge.previewDocumentImport({
      rawText, localOnly:true, onProgress: done => progress.push(done),
    });
    expect(result.cards).toHaveLength(1200);
    expect(progress.at(-1)).toBe(1200);
    expect(progress.every((n, i) => i === 0 || n > progress[i - 1]!)).toBe(true);
    expect(sent).toHaveLength(0);
  });

  it('已经取消的文件在解析和读取书库之前退出', async () => {
    const job = new AbortController();
    job.abort();
    const list = vi.spyOn(runtime.repository.knowledgeRepo, 'listItems');
    await expect(runtime.services.knowledge.previewDocumentImport({
      bytes:new Uint8Array([1]), fileName:'bad.epub', signal:job.signal,
    })).rejects.toMatchObject({ name:'AbortError' });
    expect(list).not.toHaveBeenCalled();
    expect(sent).toHaveLength(0);
  });

  it('同文的多个小节共享一份只读的去重结果，保留原有版本顺序', async () => {
    const rawText = ('附录\n\n信封上写着寄信人姓名。\n\n').repeat(100);
    const knowledge = runtime.services.knowledge;
    const first = await knowledge.previewDocumentImport({ rawText, localOnly:true });
    const saved = await knowledge.commitDocumentImport({
      cards:first.cards, skipDuplicates:false, sourceGroupId:first.sourceGroupId, localOnly:true,
    });
    const next = await knowledge.previewDocumentImport({ rawText, localOnly:true });
    expect(saved.createdItems).toHaveLength(100);
    expect(next.cards[0]!.duplicateOfIds).toHaveLength(100);
    expect(next.cards.every(card => card.duplicateOfIds === next.cards[0]!.duplicateOfIds)).toBe(true);
    expect(next.duplicateItems).toHaveLength(100);
    expect(sent).toHaveLength(0);
  });

  const refineInput = async (risky = false) => {
    const p = await importPreview(risky);
    expect(p.cards).toHaveLength(2);
    expect(p.cards.every(c => c.localOnly)).toBe(true);
    expect(sent).toHaveLength(0);
    const job = new AbortController();
    const input = {
      cards: p.cards, skipDuplicates: true,
      onlineRefinement: {
        endpointId: textId, baseUrl: endpoint.baseUrl, model: endpoint.model,
        sectionHashes: p.cards.map(c => c.contentHash), signal: job.signal,
      },
    };
    return { job, input };
  };

  it('only sends after confirmation, excludes duplicate sections and preserves local originals', async () => {
    const {input} = await refineInput();
    const commit = runtime.services.knowledge.commitDocumentImport;
    const {createdItems, skippedCount} = await commit({...input, cards:[...input.cards, input.cards[0]!]});
    expect(skippedCount).toBe(1);
    expect(createdItems).toHaveLength(2);
    expect(sent).toHaveLength(2);
    expect(sent.join()).not.toMatch(/13800138000|私人札记|不应外发文件名/);
    expect(createdItems[0]?.aiRefinedAt).toBeTruthy();
    expect(createdItems[0]).toMatchObject({
      summary: '先回应感受', userNote: '私人札记', localOnly: true,
      rawSourceText: input.cards[0]!.rawSourceText,
    });
    await expect(commit(input)).rejects.toThrow(/变化/);
    expect(sent).toHaveLength(2);
  });

  it('rejects risky documents or changed settings and content before sending', async () => {
    const commit = runtime.services.knowledge.commitDocumentImport;
    await expect(commit((await refineInput(true)).input)).rejects.toThrow(/风险/);
    const {input} = await refineInput();
    await expect(commit({...input, onlineRefinement: {...input.onlineRefinement, model:'old'}})).rejects.toThrow(/变化/);
    input.cards[0]!.rawSourceText = '更换正文';
    await expect(commit(input)).rejects.toThrow(/预览/);
    expect(sent).toHaveLength(0);
  });

  it.each(['abort', 'failure'])('stops a batch on %s without storing a partial book', async (reason) => {
    const {job, input} = await refineInput();
    const commit = runtime.services.knowledge.commitDocumentImport;
    const originalSize = (await runtime.repository.knowledgeRepo.listItems()).length;
    unavailable = reason === 'failure';
    await expect(commit({
      ...input, onlineRefinement: {...input.onlineRefinement, onProgress: () => job.abort()},
    })).rejects.toThrow(/停止/);
    expect(sent).toHaveLength(1);
    expect(await runtime.repository.knowledgeRepo.listItems()).toHaveLength(originalSize);
    const {createdItems} = await commit({cards: input.cards});
    expect(createdItems).toHaveLength(2);
    expect(createdItems[0]?.summary).not.toEqual('先回应感受');
    expect(sent).toHaveLength(1);
  });

  const confirmedService = {id:endpoint.id, baseUrl:endpoint.baseUrl, model:endpoint.model};

  it('reader requests send just the confirmed excerpt, and compare never leaks other personal documents', async () => {
    const k = runtime.services.knowledge;
    const { createdItems } = await k.commitDocumentImport({cards:(await importPreview()).cards});
    const first = createdItems[0]!;
    const second = createdItems[1]!;
    const params = {
      cardId: first.id, bookId: first.bookId, passage: first.rawSourceText!,
      action: 'explain' as const, confirmedService, customQuestion: '打 13912345678 时怎么说？',
    };
    await expect(k.askAboutBookPassage(params)).rejects.toThrow(/仅供本机/);
    await k.setKnowledgeLocalOnly(first.id, false);
    await k.setKnowledgeLocalOnly(second.id, false);
    await expect(k.askAboutBookPassage({ ...params, confirmedService: undefined })).rejects.toThrow(/已变化/);
    await expect(k.askAboutBookPassage({
      ...params, confirmedService: { ...confirmedService, baseUrl: 'https://other.example' },
    })).rejects.toThrow(/已变化/);
    await expect(k.askAboutBookPassage({ ...params, passage: '偷偷附加其他材料' })).rejects.toThrow(/已变化/);
    await expect(k.askAboutBookPassage({ ...params, cardId: 'gone' })).rejects.toThrow(/已变化/);
    expect(sent).toHaveLength(0);
    const response = await k.askAboutBookPassage(params);
    expect(response.crossBookMatches).toHaveLength(0);
    expect(sent[0]).toContain('朋友说起最近的不顺');
    expect(sent[0]).not.toMatch(/同主题跨书|13800138000|13912345678|私人札记|不应外发文件名|收到别人的反馈/);
    const comparison = await k.askAboutBookPassage({
      ...params, action: 'compare', customQuestion: '和其他观点对比有什么启发？',
    });
    expect(comparison.crossBookMatches).toHaveLength(0);
    expect(sent[1]).not.toMatch(/私人札记|不应外发文件名|收到别人的反馈/);
    unavailable = true;
    await expect(k.askAboutBookPassage(params)).rejects.toThrow(/没有收到/);
    expect(sent).toHaveLength(3);
  });

  it('quotes imported text for self-study and never falls back to a grade when AI fails', async () => {
    const k = runtime.services.knowledge;
    const {createdItems} = await k.commitDocumentImport({cards:(await importPreview()).cards});
    const knowledgeId = createdItems[0]!.id;
    const q = await k.getQuizQuestion({knowledgeId, mode:'rewrite', preferOffline:true});
    expect(q.scenario).toContain('朋友说起');
    expect(q.scenario).not.toContain('踩坑');
    await expect(k.getQuizQuestion({knowledgeId, confirmedService})).rejects.toThrow(/仅限本机/);
    await k.setKnowledgeLocalOnly(knowledgeId, false);
    await k.getQuizQuestion({knowledgeId});
    expect(sent).toHaveLength(0);
    const question = await k.getQuizQuestion({knowledgeId, mode:'explain', confirmedService});
    expect(question.source).toBe('ai');
    expect(sent[0]).toContain('朋友说起');
    expect(sent[0]).not.toMatch(/私人札记|13800138000|不应外发文件名/);
    const data = {
      knowledgeId, question, confirmedService,
      userAnswer:'今晚八点我有时间，你愿意的话现在也能聊一会儿。我的号码是 13912345678。',
    };
    unavailable = true;
    await expect(k.submitKnowledgeQuiz(data)).rejects.toThrow(/作答已保留/);
    expect((await runtime.repository.knowledgeRepo.getItem(knowledgeId))?.mastery).toBe('new');
    unavailable = false;
    const res = await k.submitKnowledgeQuiz(data);
    expect(res.evaluation).toMatchObject({passed:true,source:'ai'});
    expect(sent.at(-1)).toContain('朋友说起');
    expect(sent.join()).not.toMatch(/私人札记|13800138000|13912345678/);
  });

  it.each(['question', 'grade'] as const)('checks the section again before sending a %s', async stage => {
    const k = runtime.services.knowledge;
    const repo = runtime.repository.knowledgeRepo;
    const {createdItems} = await k.commitDocumentImport({cards:(await importPreview()).cards});
    const knowledgeId = createdItems[0]!.id;
    await k.setKnowledgeLocalOnly(knowledgeId, false);
    const question = await k.getQuizQuestion({knowledgeId, mode:'explain', preferOffline:true});
    const run = (signal?: AbortSignal) => stage === 'question'
      ? k.getQuizQuestion({knowledgeId, mode:'explain', confirmedService, signal})
      : k.submitKnowledgeQuiz({knowledgeId, question, confirmedService, signal,
          userAnswer:'我愿意听你讲讲最近发生了什么，今天下午五点你方便吗？'});
    const endpointLookup = vi.spyOn(runtime.endpointConfigStore, 'getActiveEndpoint');
    const ctrl = new AbortController();
    endpointLookup.mockImplementationOnce(async () => { ctrl.abort(); return endpoint; });
    await expect(run(ctrl.signal)).rejects.toThrow(/取消/);
    expect(sent).toEqual([]);
    endpointLookup.mockImplementationOnce(async () => {
      await k.setKnowledgeLocalOnly(knowledgeId, true);
      return endpoint;
    });
    await expect(run()).rejects.toThrow(/权限|仅限本机/);
    expect(sent).toEqual([]);
    await k.setKnowledgeLocalOnly(knowledgeId, false);
    endpointLookup.mockImplementationOnce(async () => {
      const item = (await repo.getItem(knowledgeId))!;
      await repo.upsertItem({...item, bookId:'replacement', chapterId:'other-section'});
      return endpoint;
    });
    await expect(run()).rejects.toThrow(/章节/);
    expect(sent).toEqual([]);
    expect((await repo.getItem(knowledgeId))?.mastery).toBe('new');
  });

  it.each(['question', 'grade'] as const)('ignores stale %s results and preserves ordinary note changes', async stage => {
    const k = runtime.services.knowledge;
    const repo = runtime.repository.knowledgeRepo;
    const {createdItems} = await k.commitDocumentImport({cards:(await importPreview()).cards});
    const knowledgeId = createdItems[0]!.id;
    await k.setKnowledgeLocalOnly(knowledgeId, false);
    const expectedMaterial = (await repo.getItem(knowledgeId))!;
    const question = await k.getQuizQuestion({knowledgeId, mode:'explain', preferOffline:true});
    const data = {knowledgeId, expectedMaterial, confirmedService};
    const run = () => stage === 'question'
      ? k.getQuizQuestion({...data, mode:'explain'})
      : k.submitKnowledgeQuiz({...data, question, userAnswer:'你最近过得挺不容易的，明天午饭时一起聊吧。'});
    beforeResponse = async () => {
      await repo.upsertItem({...expectedMaterial, rawSourceText:'这是一段完全不同的材料。'});
    };
    await expect(run()).rejects.toThrow(/章节或权限/);
    expect((await repo.getItem(knowledgeId))?.mastery).toBe('new');
    await expect(run()).rejects.toThrow(/章节或权限/);
    expect(sent).toHaveLength(1);
    await repo.upsertItem(expectedMaterial);
    beforeResponse = async () => {
      await repo.upsertItem({...expectedMaterial, userNote:'独立写入的想法', bookmarked:true});
    };
    expect(await run()).toBeDefined();
    expect(sent).toHaveLength(2);
    expect(sent.join('')).not.toContain('独立写入的想法');
    expect(await repo.getItem(knowledgeId)).toMatchObject({userNote:'独立写入的想法', bookmarked:true});
  });

  it('uses the passage around a later quote for both the question and the grade', async () => {
    const k = runtime.services.knowledge;
    const {createdItems} = await k.commitDocumentImport({cards:(await importPreview()).cards});
    const item = createdItems[0]!;
    const knowledgeId = item.id;
    const rawSourceText = '开头只提到一座灯塔。' + '海边起风了，船还在很远的地方。'.repeat(165)
      + '小鹿把最后一张船票让给了病人。她又回到邮局继续收信。';
    await runtime.repository.knowledgeRepo.upsertItem({...item, rawSourceText, localOnly:false});
    const args = {knowledgeId, mode:'explain' as const, attemptIndex:166};
    const question = await k.getQuizQuestion({...args, preferOffline:true});
    expect(question.scenario).toContain('船票');
    const generated = await k.getQuizQuestion({...args, confirmedService});
    for (const prompt of [question, generated]) {
      await k.submitKnowledgeQuiz({knowledgeId, question:prompt, confirmedService,
        userAnswer:'她愿意推迟自己的出行，先让需要帮助的人上船。'});
    }
    expect(sent).toHaveLength(3);
    for (const request of sent) {
      expect(request).toContain('继续收信');
      expect(request).not.toContain('开头只提到');
    }
  });

  it('does not credit uncited sections or retrieve an arbitrary second book for a scenario', async () => {
    await seedSampleKnowledgeItems(runtime.repository);
    const c = runtime.services.coach;
    const input = {
      sourceCardId:'kb-4', scenarioId:'sc-sunshine-1', historyTurns:[], confirmedService,
    };
    await expect(c.generateDynamicScenarioTurn({...input,sourceCardId:'unknown'})).rejects.toThrow(/在线使用/);
    expect(sent).toHaveLength(0);
    const {turn, retrievedSnippets} = await c.generateDynamicScenarioTurn(input);
    expect(retrievedSnippets.map(item => item.id)).toEqual(['kb-4']);
    expect(turn.citedKnowledgeIds).toEqual(['kb-4']);
    expect(sent[0]).not.toContain('kb-1');
    await runtime.services.knowledge.setKnowledgeLocalOnly('kb-4',true);
    await expect(c.generateDynamicScenarioTurn(input)).rejects.toThrow(/在线使用/);
    expect(sent).toHaveLength(1);
  });

  it('refuses demo, device-only and offline AI answers without sending', async () => {
    const {voice, coach} = runtime.services;
    for (const isDemo of [true, false]) {
      await expect(voice.startVoiceCoachSession({
        isDemo, voiceMode: 'doc_quiz', transport: 'device_speech', loadedKnowledgeIds: [],
        callbacks: { onAudioOut() {}, onTranscript() {}, onError() {} },
      })).rejects.toThrow(/连接语音/);
    }
    await expect(coach.startRoleplaySession({presetId:'free', preferOffline:true})).rejects.toThrow(/文字 AI/);
    expect(sent).toHaveLength(0);
  });

  it('saves statistics and original audio locally without scoring or uploading', async () => {
    const result = await end();
    expect(result.session).toMatchObject({review:null, status:'pending_review', durationSec:75});
    expect(result.session.transcript[1]?.audioUri).toBe(call.transcript[1]?.audioUri);
    expect(result.xpEarned).toBe(0);
    const snapshot = await preview();
    expect(snapshot.targetEndpoint?.id).toBe(textId);
    expect(snapshot.redactedPreviewText).not.toContain('13800138000');
    expect(snapshot.attachedKnowledgeItems).toEqual([]);
    expect(JSON.stringify(snapshot)).not.toContain('sound.wav');
    expect(sent).toEqual([]);
  });

  it('binds a confirmation to the original model, server and displayed data', async () => {
    await end();
    const snapshot = await preview();
    for (const changed of [{...snapshot, redactedPreviewText: 'stale'},
      {...snapshot, targetEndpoint:{...snapshot.targetEndpoint!, baseUrl:'https://other.test'}},
      {...snapshot, targetEndpoint:{...snapshot.targetEndpoint!, model:'other'}}]) {
      expect((await confirm(changed)).review).toBeNull();
    }
    await runtime.endpointConfigStore.saveEndpoint({...endpoint,model:'replacement'});
    expect((await confirm(snapshot)).review).toBeNull();
    expect(sent).toHaveLength(0);
  });

  it('does not fabricate feedback on failure and can retry a redacted request', async () => {
    await end();
    unavailable = true;
    const failed = await confirm(await preview());
    expect(failed.review).toBeNull();
    expect(failed.xpEarned).toBe(0);
    expect(failed.fallbackReason).not.toContain('offline');
    unavailable = false;
    const success = await confirm(await preview());
    expect(success.review?.source).toBe('ai');
    expect(success.reward.awarded).toBe(true);
    expect(sent).toHaveLength(2);
    expect(sent.join('')).not.toMatch(/13800138000|sound\.wav/);
    unavailable = true;
    const retry = await confirm(await preview());
    expect(retry.reward.awarded).toBe(false);
    expect(retry.review).toEqual(success.review);
  });

  it('blocks a revoked key after preview', async () => {
    await end();
    const snapshot = await preview();
    await runtime.secretStore.deleteApiKey(textId);
    expect((await confirm(snapshot)).review).toBeNull();
    expect((await preview()).canSendOnline).toBe(false);
    expect(sent).toEqual([]);
  });

  it('starts an untitled personal book with a reading exercise and rotates only related discussions', () => {
    const book = {source:'user', dimension:'empathy', title:'晴语练习手册', userInterests:['intimacy']} as const;
    expect(firstBookExercise(book)?.role).toBe('读书提问人');
    const pool = getScenariosForBook(book);
    expect(pool.length).toBeGreaterThanOrEqual(4);
    expect(pool.every(entry => entry.tag === '读书会')).toBe(true);
    const recent: string[] = [];
    for (let i=0; i<pool.length; i++) {
      const entry = pickNextScenarioForBook(book, recent, recent.at(-1));
      expect(recent).not.toContain(entry.id);
      recent.push(entry.id);
    }
    expect(firstBookExercise({...book, categoryId:'08-investing'})?.categoryId).toBe('08-investing');
    expect(firstBookExercise({...book, title:'非暴力沟通'})?.tag).not.toBe('读书会');
  });

  const personalReference = async () => {
    const knowledge = runtime.services.knowledge;
    const { createdItems } = await knowledge.commitDocumentImport({cards:(await importPreview()).cards});
    const id = createdItems[0]!.id;
    await knowledge.setKnowledgeLocalOnly(id, false);
    await knowledge.setKnowledgeLocalOnly(createdItems[1]!.id, false);
    const item = (await knowledge.listKnowledge()).find(it => it.id === id)!;
    return { id, approval: textDelivery(endpoint, item) };
  };

  it('uses only the approved section for text advice, excludes personal data and ungrounded citations', async () => {
    const coach = runtime.services.coach;
    const {id, approval} = await personalReference();
    const question = '回电话 13800138000 前，我该如何确认对方的想法？';
    const result = await coach.requestAdvisorReply({question,approval});
    expect(result.retrievedSnippets.map(r => r.id)).toEqual([id]);
    expect(result.result.citedKnowledgeIds).toEqual([]);
    expect(sent.at(-1)).toContain('先听完对方的描述');
    expect(sent.at(-1)).not.toMatch(/13800138000|私人札记|不应外发文件名|收到别人的反馈/);
    const noBook = await coach.requestAdvisorReply({question,approval:textDelivery(endpoint)});
    expect(noBook.retrievedSnippets).toEqual([]);
    expect(sent.at(-1)).not.toContain('先听完对方的描述');
    await expect(coach.requestAdvisorReply({question, approval:{...approval,
      destination:{...approval.destination,model:'other'}}})).rejects.toThrow(/变更/);
    await runtime.services.knowledge.setKnowledgeLocalOnly(id, true);
    await expect(coach.requestAdvisorReply({question,approval})).rejects.toThrow(/更改/);
    expect(sent).toHaveLength(2);
  });

  it('keeps the chosen source when the user starts a custom chat and blocks a later revocation', async () => {
    const {id, approval} = await personalReference();
    const coach = runtime.services.coach;
    const input = {presetId:'read-together',focusCardId:id};
    await expect(coach.startRoleplaySession(input)).rejects.toThrow(/预览/);
    const {session} = await coach.startRoleplaySession({...input, approval});
    expect(session.context?.focusCardId).toBe(id);
    const turn = {sessionId:session.id,content:'我的手机号是 13800138000，我可以这样说吗？'};
    await coach.sendRoleplayMessage(turn);
    expect(sent).toHaveLength(2);
    for (const prompt of sent) {
      expect(prompt).toContain('先听完对方的描述');
      expect(prompt).not.toMatch(/13800138000|私人札记|不应外发文件名|收到别人的反馈/);
    }
    await runtime.services.knowledge.setKnowledgeLocalOnly(id, true);
    await expect(coach.sendRoleplayMessage(turn)).rejects.toThrow();
    await expect(coach.finishRoleplaySession({sessionId:session.id})).rejects.toThrow();
    expect(sent).toHaveLength(2);
  });

  it('text roleplay never substitutes canned reviews for a model failure', async () => {
    const coach = runtime.services.coach;
    const started = await coach.startRoleplaySession({presetId:'free'});
    const id = started.session.id;
    await coach.sendRoleplayMessage({sessionId:id, content:'我想委婉地问问他能否帮忙。'});
    unavailable = true;
    await expect(coach.finishRoleplaySession({sessionId:id})).rejects.toThrow(/AI 复盘/);
    unavailable = false;
    expect((await coach.finishRoleplaySession({sessionId:id})).review?.source).toBe('ai');
  });
});
