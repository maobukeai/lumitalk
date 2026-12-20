import type { QuizBankItem } from '../../src/content/knowledgeBase';
import { KnowledgeItemSchema } from '../../src/domain/schemas';
import type { KnowledgeItem } from '../../src/domain/types';
import type { AppRepository } from '../../src/ports/repository';

const DEFAULT_TS = '2026-12-01T08:00:00.000Z';

function buildItem(
  partial: Partial<KnowledgeItem> & Pick<KnowledgeItem, 'id' | 'title' | 'dimension'>
): KnowledgeItem {
  return KnowledgeItemSchema.parse({
    source: 'user',
    sourceLabel: `导入图书 · ${partial.bookTitle ?? partial.title}`,
    summary: partial.summary ?? `关于《${partial.title}》的核心方法与实战要点。`,
    coreMechanism:
      partial.coreMechanism ??
      `拆解《${partial.title}》的关键原理，先区分事实与情绪，再给出具体可执行的表达。`,
    commonPitfall:
      partial.commonPitfall ?? '把主观评判当成事实，或者用模糊抱怨代替清晰请求。',
    mantra: partial.mantra ?? '先陈述事实与感受，再提出具体温和的小请求。',
    exampleDialogue:
      partial.exampleDialogue ??
      '昨天约好的时间临时改期我有点失落，下次如果安排有变动，提前半天告诉我好吗？',
    userNote: '',
    mastery: 'new',
    nextReviewAt: null,
    reviewCount: 0,
    bookmarked: false,
    createdAt: DEFAULT_TS,
    updatedAt: DEFAULT_TS,
    rawSourceText: '',
    sourceGroupId: partial.bookId ?? null,
    sectionTitle: partial.sectionTitle ?? partial.chapterTitle ?? '第 1 节',
    sectionIndex: partial.sectionIndex ?? 1,
    contentHash: null,
    lastReviewedDate: null,
    localOnly: false,
    bookId: partial.bookId ?? 'book-nvc',
    bookTitle: partial.bookTitle ?? '非暴力沟通',
    bookAuthor: partial.bookAuthor ?? '马歇尔·卢森堡',
    bookCoverColor: partial.bookCoverColor ?? '#C85A28',
    chapterId: partial.chapterId ?? 'book-nvc-ch-1',
    chapterIndex: partial.chapterIndex ?? 1,
    chapterTitle: partial.chapterTitle ?? '第一章 · 区分观察与评论',
    lifeCase:
      partial.lifeCase ??
      '好友连续两次临时改期，你先客观陈述事实并表达失落，再温和提出下次提前告知的小请求。',
    ...partial,
  });
}

export const TEST_SAMPLE_KNOWLEDGE_ITEMS: readonly KnowledgeItem[] = [
  buildItem({
    id: 'kb-1',
    title: '非暴力沟通四要素',
    dimension: 'empathy',
    bookId: 'book-nvc',
    bookTitle: '非暴力沟通',
    bookAuthor: '马歇尔·卢森堡',
    bookCoverColor: '#C85A28',
    chapterId: 'book-nvc-ch-1',
    chapterIndex: 1,
    chapterTitle: '第一章 · 区分观察与评论',
    sectionIndex: 1,
    sectionTitle: '观察、感受、需要与具体请求',
    summary: '用观察、感受、需要、请求四要素替代指责与贴标签，让高张力对话柔和落地。',
    coreMechanism:
      '陈述摄像机可拍到的客观事实，诚实表达内在感受与需要，再给出清晰可执行的正向小请求，能显著降低对方防御。',
    commonPitfall:
      '把“我觉得你不重视我”“你总是敷衍我”这类评判伪装成感受，或者提出笼统命令而非允许协商的请求。',
    mantra: '先说看见的事实，再说心里的感受与具体小请求。',
    exampleDialogue:
      '昨晚消息没回我有点担心，下次忙到很晚时顺手回一句晚点聊好吗？',
  }),
  buildItem({
    id: 'kb-2',
    title: '事实、感受与观点分离',
    dimension: 'cognition',
    bookId: 'book-fast-slow',
    bookTitle: '思考，快与慢',
    bookAuthor: '丹尼尔·卡尼曼',
    bookCoverColor: '#4A5D7E',
    chapterId: 'book-fast-slow-ch-1',
    chapterIndex: 1,
    chapterTitle: '第一章 · 区分直觉与慢思考',
    sectionIndex: 1,
    sectionTitle: '摄像机事实与大脑猜测',
    summary: '把客观事实、当下情绪和大脑脑补的猜测拆开，止住提前内耗与防御。',
    coreMechanism:
      '快思考容易在信息不足时自动补全负面故事，用“摄像机拍到了什么”校准事实能迅速稳定情绪。',
    commonPitfall: '把对方一句简短回复直接解读成“对我不满意”或“态度冷淡”。',
    mantra: '只把原话当事实，给脑补贴上待验证标签。',
    exampleDialogue:
      '事实是对方回复了收到明天聊；我有点忐忑，但那只是猜测，明天听反馈再调整。',
  }),
  buildItem({
    id: 'kb-3',
    title: '观察-猜想-邀请纠正',
    dimension: 'charm',
    bookId: 'book-friends',
    bookTitle: '人性的弱点',
    bookAuthor: '戴尔·卡耐基',
    bookCoverColor: '#B84B59',
    chapterId: 'book-friends-ch-1',
    chapterIndex: 1,
    chapterTitle: '第一章 · 真诚留意与轻松破冰',
    sectionIndex: 1,
    sectionTitle: '用现场观察代替查户口提问',
    summary: '基于现场细节提出善意小猜想并邀请对方纠正，比连环提问更自然有默契。',
    coreMechanism:
      '具体观察说明你在认真听，善意猜想降低回答压力，邀请纠正把话题主动权自然交给对方。',
    commonPitfall: '连续追问工作年龄收入，或者用刻板标签替对方下定义。',
    mantra: '看见现场小细节，善意猜一句，笑着请对方纠正。',
    exampleDialogue:
      '看你点单这么干脆，平时做事也是不太爱纠结的类型，我猜对了吗？',
  }),
  buildItem({
    id: 'kb-4',
    title: '聚光灯效应与松弛感',
    dimension: 'sunshine',
    bookId: 'book-courage',
    bookTitle: '被讨厌的勇气',
    bookAuthor: '岸见一郎',
    bookCoverColor: '#D47A2A',
    chapterId: 'book-courage-ch-1',
    chapterIndex: 1,
    chapterTitle: '第一章 · 课题分离与接纳自己',
    sectionIndex: 1,
    sectionTitle: '放下过度自审的聚光灯',
    summary: '别人远没有我们以为的那么盯着小失误，轻轻自嘲即可化解卡壳与紧张。',
    coreMechanism:
      '聚光灯效应会让人放大自己的小停顿，大方承认并自然切回话题反而显得真诚松弛。',
    commonPitfall: '忘词两秒后反复道歉解释，把原本无人留意的小插曲放大成尴尬。',
    mantra: '小卡壳笑着带过，松弛本身就是底气。',
    exampleDialogue: '哈哈刚才脑子断网两秒，我接着说刚才那件挺好玩的事。',
  }),
  buildItem({
    id: 'kb-5',
    title: 'PREP 清晰表达模型',
    dimension: 'expression',
    bookId: 'book-pyramid',
    bookTitle: '金字塔原理',
    bookAuthor: '芭芭拉·明托',
    bookCoverColor: '#2A6F68',
    chapterId: 'book-pyramid-ch-1',
    chapterIndex: 1,
    chapterTitle: '第一章 · 结论先行与归类分组',
    sectionIndex: 1,
    sectionTitle: '30 秒讲清核心观点',
    summary: '按结论、理由、案例、重申结论组织发言，让汇报与即兴表达清晰有力。',
    coreMechanism:
      '先抛结论能帮听众建立预期框架，再用一条核心理由和具体例子支撑，记忆度翻倍。',
    commonPitfall: '铺垫半天背景细节，听众到最后还没听出你到底建议做什么。',
    mantra: '先亮观点，再给理由和例子，最后收束一句话。',
    exampleDialogue:
      '我建议把上线拆成两期。核心原因是先验证主流程风险最低，比如上次活动就靠灰度避免了一次返工。',
  }),
  buildItem({
    id: 'kb-6',
    title: '倾听中的情绪承接',
    dimension: 'empathy',
    bookId: 'book-nvc',
    bookTitle: '非暴力沟通',
    bookAuthor: '马歇尔·卢森堡',
    bookCoverColor: '#C85A28',
    chapterId: 'book-nvc-ch-2',
    chapterIndex: 2,
    chapterTitle: '第二章 · 看见感受背后的需要',
    sectionIndex: 2,
    sectionTitle: '先接住情绪，再聊解法',
    summary: '对方倾诉受挫时，先复述并理解情绪，不要急着讲道理或给建议。',
    coreMechanism:
      '人在情绪高涨时理性通道暂时关闭，被听懂之后才有空间共同讨论解决办法。',
    commonPitfall: '对方刚抱怨完就立刻反驳“你想太多了”或居高临下教怎么做。',
    mantra: '先陪情绪坐一会儿，再一起看下一步。',
    exampleDialogue: '忙了半年项目突然停掉，换作谁心里都会又委屈又不甘心。',
  }),
  buildItem({
    id: 'kb-7',
    title: '正向具体请求转化',
    dimension: 'empathy',
    bookId: 'book-nvc',
    bookTitle: '非暴力沟通',
    bookAuthor: '马歇尔·卢森堡',
    bookCoverColor: '#C85A28',
    chapterId: 'book-nvc-ch-3',
    chapterIndex: 3,
    chapterTitle: '第三章 · 把抱怨转成正向请求',
    sectionIndex: 3,
    sectionTitle: '清晰可落地的协作约定',
    summary: '说明希望对方“做什么”而非“别做什么”，并保留协商余地。',
    coreMechanism: '具体时间与动作让协作可执行，允许商量能把命令变成共识。',
    commonPitfall: '只说“你别老拖延”，对方既听不懂标准又容易抵触。',
    mantra: '少说别怎样，多说具体几点前能一起怎么配合。',
    exampleDialogue:
      '下周排期如果周三下午四点前能同步初稿，我就能从容对齐，你看这个节点方便吗？',
  }),
  buildItem({
    id: 'kb-8',
    title: '真诚表达具体感谢',
    dimension: 'care',
    bookId: 'book-nvc',
    bookTitle: '非暴力沟通',
    bookAuthor: '马歇尔·卢森堡',
    bookCoverColor: '#C85A28',
    chapterId: 'book-nvc-ch-4',
    chapterIndex: 4,
    chapterTitle: '第四章 · 全身心倾听与具体感谢',
    sectionIndex: 4,
    sectionTitle: '三步具体赞美与致谢',
    summary: '说出对方做了哪件具体小事、满足了你什么需要以及带来的好心情。',
    coreMechanism: '具体致谢比泛泛一句“你真好”更能滋养信任和被珍惜感。',
    commonPitfall: '只说客套话，或者夸完立刻附带新要求。',
    mantra: '点出具体小事，说出它带给你的踏实与开心。',
    exampleDialogue: '谢谢你昨天帮我把会议纪要标出重点，我今早一打开就心里特别踏实。',
  }),
  buildItem({
    id: 'kb-9',
    title: '三秒停顿与表达节奏',
    dimension: 'expression',
    bookId: 'book-pyramid',
    bookTitle: '金字塔原理',
    bookAuthor: '芭芭拉·明托',
    bookCoverColor: '#2A6F68',
    chapterId: 'book-pyramid-ch-2',
    chapterIndex: 2,
    chapterTitle: '第二章 · 节奏控制与重点留白',
    sectionIndex: 2,
    sectionTitle: '用短句和停顿稳住气场',
    summary: '关键句前后留半秒停顿，放慢 10% 语速，比语速飞快更有说服力。',
    coreMechanism: '适度停顿给听众消化空间，也能打断紧张时的连珠炮惯性。',
    commonPitfall: '怕冷场而不断用“然后”“那个”填满空白。',
    mantra: '说完核心句停一拍，留白让观点自己发光。',
    exampleDialogue: '这次复盘我只讲两件事。第一是节奏，第二是分工。',
  }),
  buildItem({
    id: 'kb-10',
    title: '高风险对话的安全感重建',
    dimension: 'cognition',
    bookId: 'book-fast-slow',
    bookTitle: '思考，快与慢',
    bookAuthor: '丹尼尔·卡尼曼',
    bookCoverColor: '#4A5D7E',
    chapterId: 'book-fast-slow-ch-2',
    chapterIndex: 2,
    chapterTitle: '第二章 · 校准偏误与共同目标',
    sectionIndex: 2,
    sectionTitle: '先对齐共同目的再谈分歧',
    summary: '意见对立时先用对比说明澄清善意，把“你对我错”转成“一起解决问题”。',
    coreMechanism: '当对方感到安全感受损，讨论重点会从事情滑向输赢，重建共同目标能立即降温。',
    commonPitfall: '在对方情绪紧绷时急于证明自己逻辑无懈可击。',
    mantra: '先澄清共同目标，再温和摊开不同看法。',
    exampleDialogue:
      '我不是否定方案的创意，咱们都想让活动顺利上线，只是想一起把时间风险提前兜住。',
  }),
  buildItem({
    id: 'kb-11',
    title: '细节赞美与低压力邀约校准',
    dimension: 'charm',
    bookId: 'book-friends',
    bookTitle: '人性的弱点',
    bookAuthor: '戴尔·卡耐基',
    bookCoverColor: '#B84B59',
    chapterId: 'book-friends-ch-2',
    chapterIndex: 2,
    chapterTitle: '第二章 · 具体欣赏与松弛邀约',
    sectionIndex: 2,
    sectionTitle: '夸细节、留退路的自然邀约',
    summary: '夸赞对方的具体品味（例如挑的焦糖色围巾和构图眼光），再给出轻松可退出的邀约。',
    coreMechanism:
      '具体细节赞美让人感到真诚而不油腻，低压力邀约留出体面改期空间，显著提升好感。',
    commonPitfall: '空洞吹捧颜值，或提出让人不好拒绝的强迫式邀约。',
    mantra: '夸到具体审美细节，邀约清晰轻量并大方留退路。',
    exampleDialogue:
      '你今天搭的焦糖色围巾特别衬光影，周末如果刚好有空一起去逛那家书展？忙的话下次也完全没关系。',
  }),
  buildItem({
    id: 'kb-12',
    title: '提前半步的无压体贴',
    dimension: 'care',
    bookId: 'book-courage',
    bookTitle: '被讨厌的勇气',
    bookAuthor: '岸见一郎',
    bookCoverColor: '#D47A2A',
    chapterId: 'book-courage-ch-2',
    chapterIndex: 2,
    chapterTitle: '第二章 · 尊重边界的日常照顾',
    sectionIndex: 2,
    sectionTitle: '记住小偏好却不越界包办',
    summary: '把记住的小偏好自然融进环境安排，同时保留对方的选择权，做完轻描淡写不邀功。',
    coreMechanism: '有分寸的体贴让人感到被稳稳记挂，同时没有欠人情或被控制的压力。',
    commonPitfall: '自作主张替对方包办所有选择，还反复强调自己多辛苦。',
    mantra: '照顾到环境小细节，把选择权留给彼此。',
    exampleDialogue:
      '我选了靠窗不吹空调风的位子，先倒了温水，你路上慢慢来，到了再一起点菜。',
  }),
];

export const TEST_SAMPLE_QUIZ_BANK: readonly QuizBankItem[] = [
  {
    id: 'qz-1',
    knowledgeId: 'kb-1',
    dimension: 'empathy',
    type: 'open',
    tag: '开放实操追问',
    reason: '检验能否把《非暴力沟通四要素》转化成真实自然口语',
    scenario: '周末原本约好一起吃饭的好友第二次临时说改天，你心里有点失落。',
    question:
      '请结合《非暴力沟通四要素》的「观察 + 感受 + 具体请求」，写一句自然、无指责味的回复：',
    sampleAnswer:
      '“这周第二次临时改期，我确实有点小失落，还挺期待跟你聊聊近况的。下周如果你时间定下来了，提前一天告诉我好不好？”',
    keyPoints: [
      '客观陈述事实（第二次临时改期），不给对方贴“敷衍”标签',
      '坦诚说出自身真实感受（有点小失落）',
      '提出清晰且低压力的具体小请求（下次提前一天告知）',
    ],
    critique: {
      matchedPoints: [
        '客观陈述事实（第二次改期），未贴“敷衍”标签',
        '坦诚表达自身感受（有点小失落）',
        '给出了清晰、低压力的小请求（提前一天告知）',
      ],
      highlight: '语气温暖坦荡，既没有委屈自己，也没有让对方陷入防御。',
      improved: '结尾可以顺手补一句：“这周你先安心处理手头的事。”',
      checkKeywords: ['失落', '遗憾', '改期', '提前', '告诉我', '期待', '希望'],
    },
    xpReward: 10,
  },
];

export async function seedSampleKnowledgeItems(
  repository: Pick<AppRepository, 'knowledgeRepo'>,
  options?: { source?: 'user' | 'builtin'; items?: readonly KnowledgeItem[] }
): Promise<KnowledgeItem[]> {
  const base = options?.items ?? TEST_SAMPLE_KNOWLEDGE_ITEMS;
  const source = options?.source ?? 'user';
  const items = base.map((item) =>
    KnowledgeItemSchema.parse({
      ...item,
      source,
    })
  );
  await repository.knowledgeRepo.upsertItems(items);
  return items;
}
