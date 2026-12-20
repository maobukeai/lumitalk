/**
 * 晴语（LumiTalk）v3.0 —「成长图书馆」内置精选图书库（12 本书、192 个知识点）与配套 AI 抽查题库
 * 严格覆盖 6 大能力维度（每维 2 本书 × 4 章 × 4 知识点 = 32 条，共 192 条），零 React / RN / IO 依赖。
 * 完整保留原 12 张锚定精华卡（kb-1..kb-12）及其原始文案，并绑定至对应精选图书与真实章节。
 */

import type { BookCatalogMeta } from '../domain/types';
import { CURATED_BOOKS_PART1, CURATED_KNOWLEDGE_PART1 } from './booksPart1';
import { CURATED_BOOKS_PART2, CURATED_KNOWLEDGE_PART2 } from './booksPart2';

export type Dimension =
  | 'sunshine'
  | 'expression'
  | 'empathy'
  | 'cognition'
  | 'charm'
  | 'care';

export type KnowledgeSource = 'builtin' | 'user';
export type QuizType = 'open' | 'choice';

export interface BuiltinKnowledgeItem {
  id: string;
  dimension: Dimension;
  source: 'builtin';
  sourceLabel: string;
  title: string;
  summary: string;
  coreMechanism: string;
  commonPitfall: string;
  mantra: string;
  exampleDialogue: string;
  xpReward: 8;
  bookId?: string;
  bookTitle?: string;
  bookAuthor?: string;
  bookCoverColor?: string;
  chapterId?: string;
  chapterIndex?: number;
  chapterTitle?: string;
  sectionIndex?: number;
  sectionTitle?: string;
  lifeCase?: string;
}

export interface QuizChoiceOption {
  id: string;
  label: string;
  isCorrect: boolean;
  feedback: string;
}

export interface QuizCritiqueGuide {
  matchedPoints: string[];
  highlight: string;
  improved: string;
  checkKeywords: string[];
}

export interface QuizBankItem {
  id: string;
  knowledgeId: string;
  dimension: Dimension;
  type: QuizType;
  tag: string;
  reason: string;
  scenario: string;
  question: string;
  sampleAnswer: string;
  keyPoints: string[];
  options?: QuizChoiceOption[];
  critique: QuizCritiqueGuide;
  xpReward: number;
}

export const FLAGSHIP_BUILTIN_KNOWLEDGE_IDS = [
  'kb-1',
  'kb-2',
  'kb-3',
  'kb-4',
  'kb-5',
  'kb-6',
  'kb-7',
  'kb-8',
  'kb-9',
  'kb-10',
  'kb-11',
  'kb-12',
] as const;

export const BUILTIN_BOOKS: readonly BookCatalogMeta[] = [
  ...CURATED_BOOKS_PART1,
  ...CURATED_BOOKS_PART2,
].sort((a, b) => a.recommendedOrder - b.recommendedOrder);

export const BUILTIN_BOOK_MAP: Readonly<Record<string, BookCatalogMeta>> =
  Object.fromEntries(BUILTIN_BOOKS.map((book) => [book.id, book]));

export const BUILTIN_KNOWLEDGE_BASE: readonly BuiltinKnowledgeItem[] = [
  ...CURATED_KNOWLEDGE_PART1,
  ...CURATED_KNOWLEDGE_PART2,
];

export const BUILTIN_KNOWLEDGE_MAP: Readonly<Record<string, BuiltinKnowledgeItem>> =
  Object.fromEntries(BUILTIN_KNOWLEDGE_BASE.map((item) => [item.id, item]));

export const AI_QUIZ_BANK: readonly QuizBankItem[] = [
  // kb-1 (empathy) — open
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
      highlight: '语气温暖坦荡，既没有委屈自己装作“完全没关系”，也没有让对方陷入防御。',
      improved: '如果想更松弛一点，结尾可以顺手补一句：“这周你先安心处理手头的事。”',
      checkKeywords: ['失落', '遗憾', '改期', '提前', '告诉我', '期待', '希望'],
    },
    xpReward: 10,
  },

  // kb-2 (cognition) — choice
  {
    id: 'qz-2',
    knowledgeId: 'kb-2',
    dimension: 'cognition',
    type: 'choice',
    tag: '情景应用抽查',
    reason: '检验能否精准区分「摄像机事实」与「大脑脑补猜测」',
    scenario: '你在群里发了一份自己熬夜做的方案，主管看完只回了一句“收到，明天会上聊”，没有夸奖也没有表情。',
    question: '按照《事实、感受与观点分离》，下面哪一种内心独白最符合事实与感受分离？',
    sampleAnswer:
      '“事实是主管回复了‘收到，明天会上聊’；我当下有点忐忑，猜测是不是方案哪里不够好；我先列两个核心亮点，明天会上自然对齐。”',
    keyPoints: [
      '只把可复述的原话当作事实',
      '把“是不是不满意”明确标注为待验证猜测',
      '回到当下可控准备，不提前陷入防御',
    ],
    options: [
      {
        id: 'qz2-o1',
        label: '“事实是主管对方案不满意，连句辛苦了都不说，明天肯定要挨批了。”',
        isCorrect: false,
        feedback: '把“不满意”和“要挨批”当成了事实，其实摄像机只拍到了文字回复本身。',
      },
      {
        id: 'qz2-o2',
        label: '“事实是主管回了‘收到，明天会上聊’；我有点忐忑，大脑在猜是不是哪里欠妥，但这只是猜测，明天听反馈再调整。”',
        isCorrect: true,
        feedback: '准确把客观事实、内心感受与未验证猜测拆开，立刻止住了不必要的提前内耗。',
      },
      {
        id: 'qz2-o3',
        label: '“不管了，他态度这么冷淡，明天会上我也少说两句省得自讨没趣。”',
        isCorrect: false,
        feedback: '用未证实的“态度冷淡”作为依据直接采取防御姿态，反而容易制造真实隔阂。',
      },
    ],
    critique: {
      matchedPoints: ['精准剥离原话事实与个人猜测', '觉察到了自己的忐忑感受', '保持开放校准心态'],
      highlight: '能给脑海里的故事贴上“待验证”标签，情绪就会立刻稳住。',
      improved: '下次遇到简短回复，可以先问自己一句：“摄像机拍到了什么？”',
      checkKeywords: ['事实', '猜测', '感受', '验证'],
    },
    xpReward: 10,
  },

  // kb-3 (charm) — choice
  {
    id: 'qz-3',
    knowledgeId: 'kb-3',
    dimension: 'charm',
    type: 'choice',
    tag: '情景应用抽查',
    reason: '检验「观察-猜想-邀请纠正」三步法能否自然落地',
    scenario: '咖啡厅初约，对方翻看菜单不到十秒就利落点了一杯浅烘美式和一份司康。',
    question: '按《观察-猜想-邀请纠正》的原则，哪一句最能自然制造默契感？',
    sampleAnswer:
      '“看你点单这么干脆，感觉平时做事也是不太爱纠结的类型，我猜对了吗？”',
    keyPoints: [
      '从现场真实细节取材（点单干脆）',
      '给出善意且有画面感的小猜想（不太爱纠结）',
      '用“我猜对了吗”大方邀请对方纠正或接话',
    ],
    options: [
      {
        id: 'qz3-o1',
        label: '“你点单好快呀，平时做什么工作呀？是不是很忙？”',
        isCorrect: false,
        feedback: '前半句有观察，但后半句立刻滑回了“查户口式连环提问”，丢掉了轻松氛围。',
      },
      {
        id: 'qz3-o2',
        label: '“看你点单这么干脆，感觉平时做事也是不太爱纠结的类型，我猜对了吗？”',
        isCorrect: true,
        feedback: '精准命中「观察事实 + 善意猜想 + 邀请纠正」，猜对有默契，猜错也能顺势笑聊！',
      },
      {
        id: 'qz3-o3',
        label: '“你一定是风象星座吧，我一看就知道你很果断。”',
        isCorrect: false,
        feedback: '踩中了常见误区：用泛化标签替代现场真实观察，容易显得套路化。',
      },
    ],
    critique: {
      matchedPoints: ['观察落到现场细节', '猜想善意且可推翻', '结尾留出轻松接话口'],
      highlight: '不装懂、不查户口，把提问变成一场轻巧的互动游戏。',
      improved: '说完配合一个自然的微笑，给对方 1 秒反应留白，节奏会更舒服。',
      checkKeywords: ['点单', '干脆', '猜', '纠正'],
    },
    xpReward: 10,
  },

  // kb-4 (sunshine) — open
  {
    id: 'qz-4',
    knowledgeId: 'kb-4',
    dimension: 'sunshine',
    type: 'open',
    tag: '开放实操追问',
    reason: '检验《聚光灯效应与松弛感》在真实小尴尬中的临场转化',
    scenario: '朋友聚会轮到你做简短自我介绍时，你突然忘词卡壳了三秒，感觉大家都在盯着你。',
    question: '用《聚光灯效应与松弛感》的口诀，写一句能笑着化解小尴尬、把注意力自然拉回来的话：',
    sampleAnswer: '“哈哈刚才脑子突然断网两秒，我接着说刚才那件挺好玩的事——”',
    keyPoints: [
      '不反复道歉或过度解释，避免把小卡壳放大',
      '用轻松自嘲释放紧绷感',
      '迅速自然地把话题带回原本内容',
    ],
    critique: {
      matchedPoints: ['没有反复道歉解释，避免放大尴尬', '用轻微自嘲释放紧绷感，迅速切回正题'],
      highlight: '极佳的松弛感示范！敢于大方承认小卡壳，反而显得自信好相处。',
      improved: '说完后保持 1 秒微笑停顿，语速放慢 10%，气场会更稳。',
      checkKeywords: ['哈哈', '断网', '卡壳', '接着', '笑', '刚才'],
    },
    xpReward: 10,
  },

  // kb-5 (care) — open
  {
    id: 'qz-5',
    knowledgeId: 'kb-5',
    dimension: 'care',
    type: 'open',
    tag: '开放实操追问',
    reason: '检验《课题分离与互惠压力释放》在邀约受阻时的松弛体贴',
    scenario: '你兴致勃勃约好朋友周末看展，对方回复说“不好意思这周连着加班太累了，周末只想在家躺着”。',
    question: '请写一句既能表达理解体贴，又能彻底撤掉对方心理负担与人情压力的回复：',
    sampleAnswer:
      '“辛苦啦，连轴转确实该好好放空补觉。展期还长呢，这周你先彻底歇歇，等哪天缓过来了我们再约。”',
    keyPoints: [
      '接住对方的疲惫，不流露委屈或道德绑架',
      '明确撤掉时间催促与愧疚感',
      '大方保留后续开放空间，同时守住自身松弛感',
    ],
    critique: {
      matchedPoints: ['真诚理解对方疲惫', '主动撤掉邀约愧疚感', '语气温和从容、不追问新日期'],
      highlight: '不给对方制造愧疚感，反而会让对方觉得和你相处极有安全感。',
      improved: '发完这句话就安心安排自己的周末，不需要再额外补充“真的没关系哦”。',
      checkKeywords: ['辛苦', '歇', '休息', '补觉', '再约', '没关系', '节奏'],
    },
    xpReward: 10,
  },

  // kb-6 (expression) — open
  {
    id: 'qz-6',
    knowledgeId: 'kb-6',
    dimension: 'expression',
    type: 'open',
    tag: '开放实操追问',
    reason: '检验能否用 PREP 四步在 30 秒内清晰表达日常推荐',
    scenario: '几位朋友正在群里纠结周六下午去哪里小聚，有人提议去热闹商圈，但你更推荐安静的公园边咖啡馆。',
    question: '请用「结论（P）→ 理由（R）→ 画面案例（E）→ 收束（P）」写一段 60–90 字的推荐发言：',
    sampleAnswer:
      '“我推荐去公园边那家玻璃房咖啡馆（P）。那边安静不吵，聊起天来不用扯着嗓子（R）；上次我们坐窗边看树影喝手冲，一坐三小时特别放松（E）。周六大家刚忙完一周，去那儿歇歇最合适（P）。”',
    keyPoints: [
      '第一句直接亮出清晰推荐结论',
      '给出 1–2 个直击痛点的理由',
      '配上一个具体可感的小画面案例，最后简洁收束',
    ],
    critique: {
      matchedPoints: ['结论前置不绕弯', '理由贴合大家需求', '有具体生活画面增强说服力'],
      highlight: '听众 3 秒就能抓住你的提案，而且因为有画面感，特别容易被采纳。',
      improved: '结尾可加一句轻询问“大家看怎么样？”，兼顾果断与协作感。',
      checkKeywords: ['推荐', '建议', '因为', '安静', '上次', '合适', '舒服'],
    },
    xpReward: 10,
  },

  // kb-7 (sunshine) — choice
  {
    id: 'qz-7',
    knowledgeId: 'kb-7',
    dimension: 'sunshine',
    type: 'choice',
    tag: '情景应用抽查',
    reason: '检验能否用「局部、暂时、可控」的正向归因替代全盘否定',
    scenario: '你准备了两天的部门分享，现场因为超时被匆匆打断，后半段亮点没来得及讲完，下台后心情很低落。',
    question: '根据《可控归因与三件好事复盘》，哪种复盘方式最有助于情绪恢复与下次进步？',
    sampleAnswer:
      '“这次主要是前两页铺垫占了 5 分钟导致后面赶时间，不过开场案例大家反应挺好；下次提前卡表排练一次，把结论放前面就行。”',
    keyPoints: [
      '把失误限定在具体环节（节奏分配），不上升为人格否定',
      '同时看见这次已经做对的局部亮点',
      '落到下次可执行的一个小调整',
    ],
    options: [
      {
        id: 'qz7-o1',
        label: '“我果然天生不擅长公开讲话，每次一上台就搞砸，以后能躲就躲吧。”',
        isCorrect: false,
        feedback: '这是典型的“永久化 + 普遍化”负面归因，会直接削弱行动信心。',
      },
      {
        id: 'qz7-o2',
        label: '“没什么好难过的，反正大家根本没认真听，超时也无所谓。”',
        isCorrect: false,
        feedback: '看似自我安慰，实则回避了可控改进点，也压抑了真实的遗憾情绪。',
      },
      {
        id: 'qz7-o3',
        label: '“没讲完确实有点遗憾，但前半段案例互动不错；这次主要是前面铺垫略长，下次掐表预演一遍就能稳住。”',
        isCorrect: true,
        feedback: '先接纳真实情绪，再做局部、暂时、可控的归因，既有温度又有成长力。',
      },
    ],
    critique: {
      matchedPoints: ['接纳遗憾不自欺', '定位具体可控原因', '看见已有的正向亮点'],
      highlight: '健康的乐观不是否认挫折，而是把挫折缩小到“下次可微调的一步”。',
      improved: '当晚睡前顺手记一条今天的小成就，能更快把情绪基线拉回晴朗。',
      checkKeywords: ['遗憾', '可控', '下次', '亮点', '铺垫'],
    },
    xpReward: 10,
  },

  // kb-8 (expression) — choice
  {
    id: 'qz-8',
    knowledgeId: 'kb-8',
    dimension: 'expression',
    type: 'choice',
    tag: '情景应用抽查',
    reason: '检验《语速、留白与句尾降调》在高压表达中的实战判断',
    scenario: '你在语音通话或会议里刚抛出一个重要方案，想让自己听起来既温和又有份量。',
    question: '下面哪种口语韵律习惯最能立刻提升你的表达清晰度与气场？',
    sampleAnswer:
      '保持约 180 字/分的平稳语速，在关键结论前停顿 0.5 秒，陈述句结尾稳稳降调，少用“嗯、就是说”填补空白。',
    keyPoints: [
      '控制中速偏稳（约 170–190 字/分）',
      '用短暂安静停顿替代口头禅',
      '陈述句句尾轻降，避免习惯性疑问升调',
    ],
    options: [
      {
        id: 'qz8-o1',
        label: '语速加快到 240 字/分一口气讲完，生怕中间停顿冷场被人打断。',
        isCorrect: false,
        feedback: '过快语速会让听众来不及消化，同时暴露出说话人的紧张感。',
      },
      {
        id: 'qz8-o2',
        label: '中速平稳讲述，在抛出核心建议前停顿半秒，句尾轻轻降调落地。',
        isCorrect: true,
        feedback: '关键点前的留白会自然聚集注意力，句尾降调传递出从容与笃定！',
      },
      {
        id: 'qz8-o3',
        label: '每句话结尾都微微上扬加一个“对吧？好不好呀？”来显得客气。',
        isCorrect: false,
        feedback: '过度升调会削弱观点的分量感，听起来像在小心翼翼求认可。',
      },
    ],
    critique: {
      matchedPoints: ['掌握黄金语速区间', '善用半秒静音留白', '句尾稳住降调'],
      highlight: '真正有感染力的声音从来不赶时间，留白本身就在替你说话。',
      improved: '待会儿可以点开 Tab 2 语音教练，开口说 30 秒实测自己的语速与停顿。',
      checkKeywords: ['停顿', '降调', '语速', '留白'],
    },
    xpReward: 10,
  },

  // kb-9 (empathy) — choice
  {
    id: 'qz-9',
    knowledgeId: 'kb-9',
    dimension: 'empathy',
    type: 'choice',
    tag: '情景应用抽查',
    reason: '检验《高价值倾听三步法》的先后顺序与分寸',
    scenario: '好朋友刚下班给你发消息：“新来的同事总把杂活推给我，我今天又帮他收尾到九点，真的快气炸了。”',
    question: '按照《高价值倾听三步法》，哪一句回复最能让对方瞬间感到被接住？',
    sampleAnswer:
      '“本来自己活就多，还连着替人收尾到九点，换谁都憋屈冒火。你现在离开公司了吗？想先吐槽一会儿还是咱们一起想想下次怎么优雅挡回去？”',
    keyPoints: [
      '先准确复述并命名对方委屈与愤怒的情绪',
      '结合具体情境给予关心',
      '征询对方需求后再决定是否给建议',
    ],
    options: [
      {
        id: 'qz9-o1',
        label: '“你也太老实了，早就跟你说过职场不能当老好人，直接拒绝不就行了？”',
        isCorrect: false,
        feedback: '在情绪高点直接指责加说教，会让对方觉得不仅在公司受气，找你倾诉还被批评。',
      },
      {
        id: 'qz9-o2',
        label: '“哎呀我上周比你还惨，帮隔壁组改表改到十一点呢。”',
        isCorrect: false,
        feedback: '这是典型的“对话劫持”，把聚光灯从对方身上抢回了你自己这里。',
      },
      {
        id: 'qz9-o3',
        label: '“自己忙完还得替人兜底到九点，确实太窝火了。先吃口热饭缓一缓，你是想先吐槽会儿，还是晚点一起琢磨下次怎么立边界？”',
        isCorrect: true,
        feedback: '完美走通“情绪命名 + 具体关怀 + 延迟征询建议”，温柔又有力量！',
      },
    ],
    critique: {
      matchedPoints: ['先接住窝火情绪', '没有抢话或居高临下说教', '把是否要建议的选择权留给对方'],
      highlight: '先陪人坐一会儿，再一起搬石头，这是最动人的高情商倾听。',
      improved: '平时语音或面对面时，说完共情句后多留 2 秒安静，对方往往会吐露最核心的心声。',
      checkKeywords: ['窝火', '憋屈', '吐槽', '办法', '先吃'],
    },
    xpReward: 10,
  },

  // kb-10 (cognition) — open
  {
    id: 'qz-10',
    knowledgeId: 'kb-10',
    dimension: 'cognition',
    type: 'open',
    tag: '开放实操追问',
    reason: '检验《多假设思维与汉隆剃刀》能否快速消解负面脑补',
    scenario: '你在电梯口笑着跟一位平时关系不错的同事打招呼，他低头看了一眼手机径直走过去了，没有回应你。',
    question: '请用《多假设思维与汉隆剃刀》，列出 2–3 个与你无关的中性可能，并写下你接下来最松弛的做法：',
    sampleAnswer:
      '“可能 1：他正赶着回一个紧急工作消息根本没听见；可能 2：他戴着降噪耳机；可能 3：他刚处理完烦心事走神了。我不用脑补他针对我，下次见面照常自然打招呼就好。”',
    keyPoints: [
      '提出至少 2 个具体的中性或客观假设（忙碌、走神、耳机等）',
      '不把偶发疏忽升级为“对我有意敌意”',
      '保持平常心，不提前冷战或尴尬回避',
    ],
    critique: {
      matchedPoints: ['跳出了“针对我”的单一叙事', '给出了合理的中性解释', '后续行动大方自然'],
      highlight: '大脑多出两个中性选项，内心就能瞬间腾出很大一片晴空。',
      improved: '如果确实涉及工作交接，稍后轻描淡写发一句“刚才电梯口看你忙着回消息就没打扰，关于……”即可。',
      checkKeywords: ['可能', '忙', '耳机', '走神', '没听见', '照常', '自然'],
    },
    xpReward: 10,
  },

  // kb-11 (charm) — open
  {
    id: 'qz-11',
    knowledgeId: 'kb-11',
    dimension: 'charm',
    type: 'open',
    tag: '开放实操追问',
    reason: '检验《细节赞美与低压力邀约校准》的自然口语表达',
    scenario: '你和刚熟悉起来的心动对象聊起对方最近迷上了胶片摄影，刚好下周末城里有一个口碑不错的小众摄影展。',
    question: '请写一句包含“具体细节赞美 + 明确轻松邀约 + 留出体面退出权”的微信消息：',
    sampleAnswer:
      '“你上次拍那张雨后街角的色调特别耐看，抓光线的眼光真好。下周六下午刚好有个小众胶片展，要是有空一起去逛逛、顺便喝杯咖啡？要是周末想在家躺平也没事哈。”',
    keyPoints: [
      '赞美落在具体作品/审美眼光而非空泛夸奖',
      '给出清晰的时间与轻松项目，减少对方决策负担',
      '自然给出无压台阶，尊重对方随时说不的权利',
    ],
    critique: {
      matchedPoints: ['夸赞具体到审美细节', '邀约画面清晰轻量', '真诚留出体面退出空间'],
      highlight: '既有主见又有风度，对方无论答应还是改期都会觉得和你相处很舒服。',
      improved: '消息长度控制在 2–3 句最轻盈，发完就可以放心去忙自己的事。',
      checkKeywords: ['拍', '眼光', '周六', '周末', '逛', '要是有空', '没关系', '没事'],
    },
    xpReward: 10,
  },

  // kb-12 (care) — choice
  {
    id: 'qz-12',
    knowledgeId: 'kb-12',
    dimension: 'care',
    type: 'choice',
    tag: '情景应用抽查',
    reason: '检验《提前半步的无压体贴》在真实照顾场景中的分寸感',
    scenario: '你记得朋友不吃香菜、空调房容易手脚冰凉，今晚你们约在一家人气很旺的川菜馆吃饭，你比对方提前十分钟到了店里。',
    question: '按照《提前半步的无压体贴》，哪种做法最让人感到温暖又没有压力？',
    sampleAnswer:
      '先要一个避开空调直吹的座位，点好温热茶水，等对方到了一起看菜时顺口叮嘱服务员免香菜，自然轻松不邀功。',
    keyPoints: [
      '把提前记住的细节自然化进环境安排里',
      '把点菜选择权留给对方一起参与，不越界包办',
      '做完轻描淡写，不刻意索取感谢',
    ],
    options: [
      {
        id: 'qz12-o1',
        label: '提前把六道菜全点好端上桌，等对方一坐下就说：“我特意跑这么远还帮你全挑好了，快夸我吧。”',
        isCorrect: false,
        feedback: '包办所有选择加上刻意邀功，容易让对方产生被安排和欠人情的负担。',
      },
      {
        id: 'qz12-o2',
        label: '挑了避开空调风口的桌子，先倒好两杯温水，发一句“我到啦靠窗里侧不吹风，你路上慢慢来，等你一起点菜”。',
        isCorrect: true,
        feedback: '恰到好处的提前半步！既照顾到怕冷的细节，又把点菜乐趣留给双方，松弛又有温度。',
      },
      {
        id: 'qz12-o3',
        label: '坐在门口玩手机，等对方到了再问“你坐这儿冷不冷啊？你吃不吃香菜来着？”',
        isCorrect: false,
        feedback: '虽然礼貌，但错过了把平时记住的细节转化为贴心行动的好机会。',
      },
    ],
    critique: {
      matchedPoints: ['提前照顾环境细节', '尊重对方点菜参与权', '语气自然不邀功'],
      highlight: '高级的体贴像春天的微风，舒服得刚好，却完全不显山露水。',
      improved: '吃完饭如果发现对方又提到新偏好，回家顺手记进「用心」档案即可。',
      checkKeywords: ['空调', '温水', '慢慢来', '一起点', '香菜'],
    },
    xpReward: 10,
  },
];
