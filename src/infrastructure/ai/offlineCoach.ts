/**
 * 晴语（LumiTalk）v2.1 离线高情商教练实现（OfflineCoach）
 *
 * 严格遵循零网络、零密钥、健康高情商红线：
 * - 全部 6 套内置多轮离线对练剧本推进（含职场 PREP 与用心关怀专属剧本，绝不串台）
 * - 支持轻度引用本轮检索命中的个人知识卡要点
 * - 离线复盘报告生成（支持相关度知识推荐，所有 rewrites[].original 均来自用户真实发言，显式标注 source: 'offline_rule'）
 * - 离线军师 4 段式拆解（深度结合本地检索命中的知识库片段，显式标注 source: 'offline_rule'）
 * - 离线动态情景进阶回合生成（严格符合 DynamicScenarioTurnSchema，显式标注 source: 'offline_rule'）
 */

import {
  extractSentenceBoundarySnippet,
  isMeaningfulUtterance,
} from '../../domain/coachEngine';
import {
  AdvisorResultSchema,
  DynamicScenarioTurnSchema,
  RoleplayReviewSchema,
} from '../../domain/schemas';
import type {
  AdvisorResult,
  DynamicScenarioTurn,
  RoleplayReview,
} from '../../domain/types';
import type {
  AdvisorInput,
  AdvisorKnowledgeSnippet,
  DialogueTurn,
  DynamicScenarioInput,
  OfflineCoach,
} from '../../ports/coach';

interface OfflineRuleBranch {
  keywords: string[];
  reply: string;
}

interface OfflinePresetScript {
  id: string;
  recommendedKnowledgeId: string;
  keywordBranches: OfflineRuleBranch[];
  turnReplies: string[];
}

export const OFFLINE_PRESET_IDS = [
  'preset-icebreak',
  'preset-cafe',
  'preset-comfort',
  'preset-boundary',
  'preset-prep',
  'preset-care',
] as const;

export interface OfflineReviewKnowledgeCandidate {
  id: string;
  title: string;
  mantra: string;
  source?: 'builtin' | 'user';
  score?: number;
}

export interface OfflineReviewOptions {
  relevantKnowledge?: readonly OfflineReviewKnowledgeCandidate[];
  fallbackReason?: string | null;
}

const OFFLINE_SCRIPTS: Record<string, OfflinePresetScript> = {
  'preset-icebreak': {
    id: 'preset-icebreak',
    recommendedKnowledgeId: 'kb-3',
    keywordBranches: [
      {
        keywords: ['聚会', '那天', '活动', '朋友', '氛围'],
        reply:
          '对呀，那天现场音乐挺舒服的，我记得你好像也一直聊得很放松。你平时周末更喜欢热闹局还是安静一点的安排？',
      },
      {
        keywords: ['咖啡', '书店', '电影', '散步', '展览', '运动'],
        reply:
          '听着就很会安排生活节奏呢！我最近也刚好想找个清净地方放放空，感觉你挺有品味的，平时都是自己探店吗？',
      },
      {
        keywords: ['忙', '加班', '辛苦', '休息', '不急'],
        reply:
          '哈哈谢谢理解，刚把这周最赶的一块收完尾。跟你聊着挺轻松的，没那种客套感。',
      },
    ],
    turnReplies: [
      '哈哈你这么一说我倒真觉得挺巧的，我平时确实容易慢热，不过聊到喜欢的点就会话多起来。你这周过得怎么样？',
      '听着就很舒服呀，感觉你平时挺会给自己留白充电的。对了，你平时下班后一般怎么切换状态？',
      '嗯嗯，谢谢你这么自然地接话，跟你聊天没什么压力。要是哪天有空，可以一起去试试你提到的好去处。',
      '好呀，那就这么说定了，不急着定死时间，各自先把这周节奏理顺再约。',
    ],
  },
  'preset-cafe': {
    id: 'preset-cafe',
    recommendedKnowledgeId: 'kb-3',
    keywordBranches: [
      {
        keywords: ['干脆', '利落', '决定', '猜', '点单', '风格'],
        reply:
          '哈哈被你看穿啦，我确实不太爱在菜单上纠结半天。这杯浅烘果香挺清爽的，你平时也会关注咖啡风味吗？',
      },
      {
        keywords: ['光线', '安静', '角落', '舒服', '环境', '音乐'],
        reply:
          '是吧！我挑店最看重的就是窗边光线和背景音量，能让人一坐下就把肩膀松下来。你今天状态看着也挺松弛的。',
      },
      {
        keywords: ['下次', '再约', '有空', '不急', '慢慢'],
        reply:
          '哈哈好呀，今天这一下午聊得比预期还开心，下次轮到我带你去一家我私藏的小店。',
      },
    ],
    turnReplies: [
      '嗯，平时忙完一周就特别需要这种能慢下来的角落。看你选的位子光线刚好，平时是不是挺细心的？',
      '哈哈你观察得还挺准的，确实如此。对了，你最近有没有什么让你觉得特别开心的小事？',
      '听你讲这些挺有画面感的，感觉跟你待在一起时间过得很快，完全不会冷场。',
      '今天喝完这杯刚好吃晚饭，咱们慢慢走出去吹吹风吧，今天很开心。',
    ],
  },
  'preset-comfort': {
    id: 'preset-comfort',
    recommendedKnowledgeId: 'kb-1',
    keywordBranches: [
      {
        keywords: ['辛苦', '累', '憋屈', '难受', '正常', '理解', '抱', '陪'],
        reply:
          '谢谢你没有一上来就给我讲大道理……听你这么说，胸口突然松了一点。确实连着绷了好几周，有点电量见底了。',
      },
      {
        keywords: ['吃', '热饭', '散步', '睡觉', '放空', '不聊工作'],
        reply:
          '哎，还真是，我现在最想的其实就是找个地方好好吃顿热乎的，什么计划也不想。你要是不忙，晚上陪我随便吃点？',
      },
      {
        keywords: ['办法', '建议', '试试', '应该', '振作'],
        reply:
          '道理我其实都懂，就是现在脑袋里转不动，一想到还要“振作”反而更累了……我可能先需要喘口气。',
      },
    ],
    turnReplies: [
      '就是觉得每天都在应付各种待办，明明也没发生什么大事，但整个人像没了电一样。',
      '谢谢你愿意安安静静听我倒苦水，说出来之后好像也没刚才那么堵了。',
      '嗯，你陪着聊这几句真让我好受多了，那我今晚先不逼自己复盘，早点洗个热水澡睡一觉。',
      '好哒，有你这个朋友在感觉踏实很多，明天醒来精神好点了再找你汇报。',
    ],
  },
  'preset-boundary': {
    id: 'preset-boundary',
    recommendedKnowledgeId: 'kb-5',
    keywordBranches: [
      {
        keywords: ['安排', '做不了', '帮不上', '不行', '抱歉', '理解', '时间'],
        reply:
          '唔，原来你周末也有自己的安排呀……那倒也是，30 页确实挺耗精力的。要不你方便给我发个你常用的排版模板吗？',
      },
      {
        keywords: ['模板', '方法', '十分钟', '参考', '框架', '建议'],
        reply:
          '哇，有模板和结构参考就够用很多了！谢谢你既说清楚情况又愿意分享方法，那我自己周末花点时间弄就好。',
      },
      {
        keywords: ['好吧', '行吧', '勉强', '试试看'],
        reply:
          '太好了！那我周六中午发你，最好周日晚上前能给我哈，我还想顺便再加两页图表呢。',
      },
    ],
    turnReplies: [
      '其实我也知道有点临时，主要平时看你效率高，就想着找你救个急。你是这周末确实抽不开身吗？',
      '明白了，确实不能占用你难得的休息时间，那我自己先按重点把核心几页排出来吧。',
      '哈哈好的，谢谢你这么坦诚告诉我，下次有需要我一定提前一周跟你商量。',
      '嗯嗯，周末好好休息，周一见！',
    ],
  },
  'preset-prep': {
    id: 'preset-prep',
    recommendedKnowledgeId: 'kb-6',
    keywordBranches: [
      {
        keywords: ['结论', '建议', '先说', '核心', '优先', '方案', '推进', '第一'],
        reply:
          '结论先行的节奏很好，我一下就抓到你的立场了。接下来用最硬核的两条依据或数据撑一下，为什么现在必须按这个方案推？',
      },
      {
        keywords: ['数据', '案例', '比如', '例如', '上周', '用户', '复盘', '成本', '效率'],
        reply:
          '这个真实案例很有说服力，确实打中了当前瓶颈。那如果按你的排期落地，最大的潜在风险和兜底预案怎么安排？',
      },
      {
        keywords: ['风险', '兜底', '备选', '回滚', '截止', '同步', '闭环', '确认'],
        reply:
          '风险兜底和执行闭环都交代清楚了，非常利落。那就按这个方案启动，下午三点前把关键节点和负责人同步到项目群。',
      },
      {
        keywords: ['背景', '铺垫', '其实', '之前', '大概', '可能', '不确定'],
        reply:
          '背景情况我之前看过简报了，咱们时间很紧，先省去铺垫直接告诉我：你今天最建议拍板的核心结论是什么？',
      },
    ],
    turnReplies: [
      '时间有限，抓重点说就行：关于这个项目排期，你现在最核心的结论是什么？先用一句话给我答案。',
      '方向我听明白了，不过光有判断还不够，能补充一个具体的业务数据或近期案例来支撑你的理由吗？',
      '理由和例子都站得住脚。最后确认一下：推进过程中最怕出什么岔子，你准备怎么兜底和收口？',
      '逻辑清晰、不绕弯子，今天这个 30 秒 PREP 汇报很稳。就按你提的方案落地，后续按节点同步即可。',
    ],
  },
  'preset-care': {
    id: 'preset-care',
    recommendedKnowledgeId: 'kb-12',
    keywordBranches: [
      {
        keywords: ['润喉', '温水', '梨', '粥', '外卖', '门口', '不用回', '退烧', '热汤'],
        reply:
          '哇你想得好周到……放门口不用麻烦见面、也不用硬撑着回消息，我就完全没心理负担了，刚喝完温水嗓子舒服了一点。',
      },
      {
        keywords: ['多喝热水', '早点睡', '吃药了吗', '怎么搞的', '穿太少'],
        reply:
          '嗯嗯有按时吃药也在喝水啦，就是嗓子还是干痒得难受，说话有点费劲，先慢点打字回你。',
      },
      {
        keywords: ['嗓子', '哑', '难受', '歇', '别说话', '安静', '缓', '休息'],
        reply:
          '谢谢你这么细心体贴，刚才还怕自己生病扫兴不敢多说，听你这么温柔一接心里踏实好多。',
      },
      {
        keywords: ['陪', '随时', '需要', '好了', '热茶', '养好'],
        reply:
          '好呀，你忙自己的事千万别特意绕路，我先把这波烧彻底养好，过两天精神满格再请你喝热茶。',
      },
    ],
    turnReplies: [
      '咳了两声感觉脑子还有点晕乎乎的，刚才连起床倒温水都懒得动，你今天忙不忙呀？',
      '谢谢你这么惦记，没催我立刻回消息真的轻松很多。刚才喝了口温水，额头好像没刚才那么烫了。',
      '嗯嗯，生病时最怕给别人添麻烦，你这种具体又轻巧的照顾刚好让人觉得温暖又没压力。',
      '好哒，那我先把手机调静音安心眯一会儿，睡醒嗓子舒服点了第一时间给你报平安呀。',
    ],
  },
};

function clampScore(value: number): number {
  return Math.max(1, Math.min(5, Math.round(value)));
}

function includesAny(text: string, words: string[]): boolean {
  return words.some((word) => text.includes(word));
}

const MAX_OFFLINE_REWRITE_ORIGINAL_LEN = 440;
const MAX_OFFLINE_REWRITE_IMPROVED_LEN = 460;
const MAX_OFFLINE_REWRITE_REASON_LEN = 400;
const MAX_OFFLINE_REVIEW_TEXT_LEN = 400;

function finalizeOfflineRewrite(
  original: string,
  improved: string,
  reason: string
): { original: string; improved: string; reason: string } {
  return {
    original: extractSentenceBoundarySnippet(
      original,
      MAX_OFFLINE_REWRITE_ORIGINAL_LEN,
      { appendEllipsis: false }
    ),
    improved: extractSentenceBoundarySnippet(
      improved,
      MAX_OFFLINE_REWRITE_IMPROVED_LEN,
      { appendEllipsis: true }
    ),
    reason: extractSentenceBoundarySnippet(
      reason,
      MAX_OFFLINE_REWRITE_REASON_LEN,
      { appendEllipsis: true }
    ),
  };
}

function buildRewriteForUserMessage(
  original: string,
  presetId: string
): { original: string; improved: string; reason: string } {
  const trimmed = original.trim();
  const excerpt = extractSentenceBoundarySnippet(
    trimmed,
    MAX_OFFLINE_REWRITE_ORIGINAL_LEN,
    { appendEllipsis: false }
  );

  if (includesAny(trimmed, ['你应该', '别想太多', '振作', '这有什么'])) {
    return finalizeOfflineRewrite(
      excerpt,
      '听起来这段时间确实让你挺消耗的，先不急着找解法，你想聊聊还是单纯透透气？',
      '先接住情绪再给选择，避免过早说教导致对方产生防御感。'
    );
  }

  if (includesAny(trimmed, ['好吧', '勉强', '行吧']) && presetId === 'preset-boundary') {
    return finalizeOfflineRewrite(
      excerpt,
      '这周末我已经安排了休息和私事，30 页排版实在接不下来；不过我可以把常用模板发你参考。',
      '清晰守住边界并给出低成本替代方案，比勉强答应更能保护长期关系。'
    );
  }

  if (
    presetId === 'preset-prep' &&
    !includesAny(trimmed, ['结论', '建议', '方案', '优先', '核心'])
  ) {
    return finalizeOfflineRewrite(
      excerpt,
      '我先说核心结论：建议本周优先上线核心链路，原因有两点，且我们已准备好兜底回滚方案。',
      '职场高压沟通先亮结论（PREP），再补理由、案例与行动闭环，能迅速建立专业气场。'
    );
  }

  if (
    presetId === 'preset-care' &&
    includesAny(trimmed, ['多喝热水', '吃药了吗', '早点睡'])
  ) {
    return finalizeOfflineRewrite(
      excerpt,
      '退烧了但嗓子哑肯定很难受，我顺手点杯温热润喉茶放你门口，不用急着回我，好好歇着。',
      '把泛泛提醒升级为“具体轻量动作 + 免回复义务”，体贴到位且零人情负担。'
    );
  }

  if (trimmed.endsWith('？') || trimmed.endsWith('?') || includesAny(trimmed, ['干嘛', '多大', '哪里人'])) {
    return finalizeOfflineRewrite(
      excerpt,
      '看你刚才聊起这个挺有兴致的，平时周末是不是也偏爱这种慢节奏的放松方式？',
      '用「具体观察 + 轻巧猜想」替代直白提问，对方接话更省力、氛围更松弛。'
    );
  }

  const gentleSuffix = '，你按自己舒服的节奏来就好。';
  const strippedBase = excerpt.replace(/[。！!，,；;]+$/, '');
  const safeBase = extractSentenceBoundarySnippet(
    strippedBase.length > 0 ? strippedBase : excerpt,
    MAX_OFFLINE_REWRITE_IMPROVED_LEN - gentleSuffix.length,
    { appendEllipsis: false }
  );

  return finalizeOfflineRewrite(
    excerpt,
    `${safeBase}${gentleSuffix}`,
    '句尾留出轻松的退出空间，能明显提升松弛感与边界尊重度。'
  );
}

const OFFLINE_KNOWLEDGE_CUE_PREFIX = '\n（陪练提示 · 参考';

const THREE_OPTION_PERMUTATIONS: readonly (readonly [number, number, number])[] =
  [
    [0, 1, 2],
    [1, 0, 2],
    [1, 2, 0],
    [0, 2, 1],
    [2, 0, 1],
    [2, 1, 0],
  ];

function hashDeterministicSeed(seed: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function deterministicShuffleThree<T>(
  items: readonly [T, T, T],
  scenarioId: string,
  roundIndex: number,
  historyLength: number
): [T, T, T] {
  const seed = `${scenarioId.trim()}|r:${roundIndex}|h:${historyLength}`;
  const hash = hashDeterministicSeed(seed);
  const perm =
    THREE_OPTION_PERMUTATIONS[hash % THREE_OPTION_PERMUTATIONS.length]!;
  return [items[perm[0]]!, items[perm[1]]!, items[perm[2]]!];
}

function stripKnowledgeCue(text: string): string {
  const idx = text.indexOf(OFFLINE_KNOWLEDGE_CUE_PREFIX);
  return (idx >= 0 ? text.slice(0, idx) : text).trim();
}

function appendKnowledgeCue(
  baseReply: string,
  knowledgeSnippets?: AdvisorKnowledgeSnippet[]
): string {
  if (!knowledgeSnippets || knowledgeSnippets.length === 0) {
    return baseReply;
  }
  const top = knowledgeSnippets[0]!;
  const mantra = top.mantra.trim();
  const shortMantra = mantra.length > 30 ? `${mantra.slice(0, 29)}…` : mantra;
  return `${baseReply}${OFFLINE_KNOWLEDGE_CUE_PREFIX}《${top.title}》：${shortMantra}）`;
}

export class LocalOfflineCoach implements OfflineCoach {
  async replyRoleplay(
    presetId: string,
    history: DialogueTurn[],
    userInput: string,
    knowledgeSnippets?: AdvisorKnowledgeSnippet[]
  ): Promise<string> {
    const script = OFFLINE_SCRIPTS[presetId] ?? OFFLINE_SCRIPTS['preset-icebreak']!;
    const cleanedInput = userInput.trim();
    const userTurnCount = history.filter((turn) => turn.role === 'user').length;

    // 1. 优先匹配关键词分支，且避免复读上一句已说过的台词（剥离附带提示后再比对）
    const recentAssistantTexts = new Set(
      history
        .filter((turn) => turn.role === 'assistant')
        .map((turn) => stripKnowledgeCue(turn.content))
    );

    for (const branch of script.keywordBranches) {
      if (
        includesAny(cleanedInput, branch.keywords) &&
        !recentAssistantTexts.has(branch.reply)
      ) {
        return appendKnowledgeCue(branch.reply, knowledgeSnippets);
      }
    }

    // 2. 按轮次顺序推进多轮剧本
    const index = Math.min(userTurnCount, script.turnReplies.length - 1);
    const turnReply = script.turnReplies[index] ?? script.turnReplies[0]!;
    return appendKnowledgeCue(turnReply, knowledgeSnippets);
  }

  async reviewRoleplay(
    presetId: string,
    history: DialogueTurn[],
    options?: OfflineReviewOptions
  ): Promise<RoleplayReview> {
    const script = OFFLINE_SCRIPTS[presetId] ?? OFFLINE_SCRIPTS['preset-icebreak']!;
    const nonEmptyUserMessages = history
      .filter((turn) => turn.role === 'user' && turn.content.trim().length > 0)
      .map((turn) => turn.content.trim());
    const meaningfulUserMessages = nonEmptyUserMessages.filter((msg) =>
      isMeaningfulUtterance(msg)
    );
    const userMessages =
      meaningfulUserMessages.length > 0
        ? meaningfulUserMessages
        : nonEmptyUserMessages;

    const joined = userMessages.join(' ');
    const avgLength =
      userMessages.length > 0
        ? userMessages.reduce((sum, msg) => sum + msg.length, 0) /
          userMessages.length
        : 0;

    let empathy = 3;
    let relaxation = 3;
    let clarity = 3;
    let boundary = 3;

    if (
      includesAny(joined, [
        '理解',
        '辛苦',
        '听起来',
        '不容易',
        '舒服',
        '开心',
        '谢谢',
        '累',
        '嗓子',
        '温水',
      ])
    ) {
      empathy += 1;
    }
    if (userMessages.length >= 2) {
      empathy += 1;
    }
    if (includesAny(joined, ['你应该', '别想太多', '怎么这么'])) {
      empathy -= 1;
    }

    if (avgLength >= 10 && avgLength <= 60) {
      relaxation += 1;
      clarity += 1;
    }
    if (includesAny(joined, ['哈哈', '慢慢', '不急', '轻松', '顺便', '猜', '不用回'])) {
      relaxation += 1;
    }
    if (includesAny(joined, ['必须', '赶紧', '为什么不', '怎么不回'])) {
      relaxation -= 1;
      boundary -= 1;
    }

    if (
      includesAny(joined, [
        '安排',
        '节奏',
        '方便',
        '模板',
        '下周',
        '提前',
        '先',
        '不过',
        '结论',
        '风险',
        '兜底',
      ])
    ) {
      boundary += 1;
      clarity += 1;
    }

    const scores = {
      empathy: clampScore(empathy),
      relaxation: clampScore(relaxation),
      clarity: clampScore(clarity),
      boundary: clampScore(boundary),
    };

    const highlights: string[] = [];
    if (scores.empathy >= 4) {
      highlights.push(
        '能够先承接对方的状态与感受，语气真诚温和，没有急着说教或压迫对方。'
      );
    } else {
      highlights.push(
        '完成了本轮离线情景演练，保持了礼貌与基本沟通秩序，为下一步细腻共情打好了基础。'
      );
    }

    if (scores.clarity >= 4) {
      highlights.push('表达长度适中、重点清楚，对方能够轻松接住你的话头。');
    } else if (scores.boundary >= 4) {
      highlights.push('分寸感把握得当，既表达了自己的立场，也尊重了对方节奏。');
    }

    const rewrites = userMessages
      .slice(-2)
      .map((msg) => buildRewriteForUserMessage(msg, presetId))
      .filter(
        (item) =>
          item.original.length > 0 &&
          item.improved.length > 0 &&
          item.reason.length > 0
      );

    const scoreEntries: Array<[string, number, string, string]> = [
      ['empathy', scores.empathy, 'kb-1', '共情承接'],
      ['relaxation', scores.relaxation, 'kb-4', '松弛感'],
      ['clarity', scores.clarity, 'kb-2', '表达清晰度'],
      ['boundary', scores.boundary, 'kb-5', '边界感'],
    ];
    const lowestEntry = scoreEntries.sort((a, b) => a[1] - b[1])[0]!;

    const topRelevant = options?.relevantKnowledge?.[0];
    let recommendedKnowledgeId: string;
    let recommendedReason: string;

    if (
      topRelevant &&
      (topRelevant.source === 'user' || (topRelevant.score ?? 0) >= 6)
    ) {
      recommendedKnowledgeId = topRelevant.id;
      recommendedReason = `本次对练内容与你知识库中的《${topRelevant.title}》高度相关，建议结合口诀「${topRelevant.mantra}」巩固复盘。`;
    } else if (lowestEntry[1] <= 3) {
      recommendedKnowledgeId = lowestEntry[2];
      recommendedReason = `离线复盘检测到「${lowestEntry[3]} ${lowestEntry[1]}/5」还有提升空间，建议先温习对应知识卡片。`;
    } else {
      recommendedKnowledgeId = script.recommendedKnowledgeId;
      recommendedReason =
        '本场整体发挥稳健，建议结合对应知识卡片巩固核心口诀，让高情商表达更成习惯。';
    }

    const safeRecommendedReason = extractSentenceBoundarySnippet(
      recommendedReason,
      MAX_OFFLINE_REVIEW_TEXT_LEN,
      { appendEllipsis: true }
    );
    const safeFallbackReason =
      typeof options?.fallbackReason === 'string' &&
      options.fallbackReason.trim().length > 0
        ? extractSentenceBoundarySnippet(
            options.fallbackReason,
            MAX_OFFLINE_REVIEW_TEXT_LEN,
            { appendEllipsis: true }
          )
        : null;

    const review: RoleplayReview = {
      scores,
      highlights,
      rewrites,
      recommendedKnowledgeId,
      recommendedReason: safeRecommendedReason,
      source: 'offline_rule',
      fallbackReason: safeFallbackReason,
    };

    return RoleplayReviewSchema.parse(review);
  }

  async advise(input: AdvisorInput): Promise<AdvisorResult> {
    const question = input.question.trim();
    const intent = input.intent?.trim() ?? '';
    const combined = `${question} ${intent}`;
    const snippets = input.knowledgeSnippets.slice(0, 5);
    const citedKnowledgeIds = snippets.map((s) => s.id);

    const isBusyOrReschedule = includesAny(combined, [
      '加班',
      '忙',
      '推迟',
      '改期',
      '没空',
      '邀约',
      '约',
    ]);
    const isBoundaryScenario = includesAny(combined, [
      '拒绝',
      '借钱',
      '帮忙',
      '越界',
      '不想',
      '不好意思',
    ]);
    const isComfortScenario = includesAny(combined, [
      '难过',
      '低落',
      '焦虑',
      '安慰',
      '吵架',
      '委屈',
      '生病',
    ]);

    const shortQuestion =
      question.length > 72 ? `${question.slice(0, 72)}…` : question;

    const facts: string[] = [
      `当前可确认的客观信息是：「${shortQuestion}」。`,
      '目前仍处于信息有限的阶段，只应基于对方已明确表达的内容做回应，避免把情绪脑补当成既定事实。',
    ];

    if (input.confirmedProfileSummary?.trim()) {
      facts.push('已结合你主动确认的脱敏互动背景进行节奏校准。');
    }

    const inferences: string[] = isBusyOrReschedule
      ? [
          '对方当下精力或时间槽可能偏紧，比起反复追问具体排期，更需要感到“不赴约也不会被埋怨”的松弛感。',
          '此时主动撤掉邀约压力，往往最能体现你的情绪稳定与吸引力。',
        ]
      : isBoundaryScenario
        ? [
            '对方提出请求通常是出于惯性或便利，未必意识到已经超出你的负荷。',
            '温和而直接地亮明边界，比找借口敷衍或勉强答应更利于长期互信。',
          ]
        : isComfortScenario
          ? [
              '对方此刻情绪负荷偏高，大脑优先需要“被听见和被理解”，而不是立刻接收分析与指令。',
              '先简短复述感受并给出陪伴选项，能快速帮对方卸下紧绷。',
            ]
          : [
              '这类互动的核心在于保持低压力的双向节奏：真诚表达善意，同时把选择权留给对方。',
              '优先用具体细节和轻松语气破冰，避免审问式追问或过度讨好。',
            ];

    const replies = isBusyOrReschedule
      ? {
          steady:
            '这阵子确实辛苦了，你先安心把事情收尾好好歇歇，等你节奏松下来我们再看时间。',
          playful:
            '收到，这周先准你把全部电量留给工作和被窝，等忙完再把欠着的那杯咖啡一起补回来。',
          boundary:
            '理解的，这周各自先把节奏顾好。后面你空出来随时告诉我，我再看看我这边排期。',
        }
      : isBoundaryScenario
        ? {
            steady:
              '这阵子我自己的安排也比较满，这件事确实接不下来，提前跟你说清楚免得耽误你进度。',
            playful:
              '哈哈我也想当超人，不过这周电量真见底啦，这件事得先婉拒，给你发个参考思路救急怎么样？',
            boundary:
              '谢谢你信任我，不过这个超出我目前的时间精力了，我就不勉强答应了，祝你顺利搞定。',
          }
        : isComfortScenario
          ? {
              steady:
                '听你这么说确实挺让人消耗的，先别急着硬撑，想多说两句或者单纯放空我都陪着你。',
              playful:
                '感觉你今天精神电量只剩 5% 了，批准立刻暂停讲道理模式，先去吃点热乎的补补血。',
              boundary:
                '能感受到你现在不太好受，我随时在；如果你更想一个人安静缓一会儿，也完全不用勉强回我。',
            }
          : {
              steady:
                '刚看到你的消息，挺理解你现在的节奏的。慢慢来就好，有想聊的随时说。',
              playful:
                '哈哈你这么一说我一下就懂了，那咱们先按轻松模式来，不给自己上强度。',
              boundary:
                '我这边大概明白你的意思啦，我也会按自己的节奏安排，后面合适的时候我们再推进。',
            };

    const snippetNote =
      snippets.length > 0
        ? `结合你知识库中的${snippets
            .map((s) => `《${s.title}》（口诀：${s.mantra}）`)
            .join('、')}：`
        : '基于健康高情商沟通原则（事实与猜测分离、尊重互惠边界）：';

    const psychologyNote = `${snippetNote}把注意力从“控制对方立刻给出理想反馈”转向“清晰、松弛地表达自己并释放压力”，既能守住体面，也能让对方在安全感里更愿意靠近。`;

    const nextSignals =
      '若对方后续回复态度自然、主动延伸话题或给出新时间窗口，说明互动意愿在线可顺势推进；若连续两次回复简短且不再接话，则体面把精力收回到自己的生活中，不连环追问。';

    const result: AdvisorResult = {
      citedKnowledgeIds,
      facts,
      inferences,
      replies,
      psychologyNote,
      nextSignals,
      source: 'offline_rule',
      fallbackReason: null,
    };

    return AdvisorResultSchema.parse(result);
  }

  async generateDynamicScenarioTurn(
    input: DynamicScenarioInput
  ): Promise<DynamicScenarioTurn> {
    const snippets = (input.knowledgeSnippets ?? []).slice(0, 3);
    const primary = snippets[0];
    const secondary = snippets[1];
    const roundIndex =
      input.nextRoundIndex ?? Math.max(1, Math.ceil(input.history.length / 2) + 1);

    const lastUserTurn = [...input.history]
      .reverse()
      .find((t) => t.role === 'user')?.content.trim();
    const snippetRef = primary
      ? `《${primary.title}》（口诀：${primary.mantra}）`
      : '健康高情商松弛沟通原则';
    const secondaryRef = secondary ? `与《${secondary.title}》` : '';

    const speaker = `对话伙伴（第 ${roundIndex} 轮 · 承接你的回应）`;
    const prompt = lastUserTurn
      ? `“听你刚说到「${lastUserTurn.slice(0, 22)}${lastUserTurn.length > 22 ? '…' : ''}」，我心里放松了些，不过在「${input.scenarioTitle}」这件事上还是有点拿不准，你觉得接下来怎么安排会更舒服？”`
      : `“关于「${input.scenarioTitle}」这件事，我刚刚还在犹豫怎么开口比较合适，你怎么看？”`;

    const optimalLabel = primary
      ? `“我理解你现在的顾虑。按「${primary.mantra.slice(0, 26)}」的思路，我们可以先把最核心的一小步定轻松点，你按自己舒服的节奏来就行。”`
      : '“听得出你在认真考虑这件事，先不急着一次敲死，我们可以挑个双方都轻松的节奏慢慢推进，你觉得呢？”';

    const baseOptions: [
      DynamicScenarioTurn['options'][number],
      DynamicScenarioTurn['options'][number],
      DynamicScenarioTurn['options'][number],
    ] = [
      {
        id: `offline-dyn-r${roundIndex}-optimal`,
        label: optimalLabel,
        quality: 'optimal',
        otherPartyFeeling:
          '感到被真诚理解且没有被催促施压，紧张感立刻缓解，更愿意敞开交流真实想法。',
        psychologyPrinciple: `结合你个人知识库中的${snippetRef}${secondaryRef}：先稳住对方情绪与安全感，再清晰给出低压力选择权，能最大化松弛感与信任度。`,
        betterExample: primary
          ? `“挺理解你的顾虑，记住「${primary.mantra}」，咱们先定一个低门槛的小步子，不合适随时调整。”`
          : '“挺理解你的顾虑，咱们先挑个最轻松的小切入点试一下，不合适随时调整节奏就好。”',
        xpReward: 10,
        nextNodeId: null,
      },
      {
        id: `offline-dyn-r${roundIndex}-good`,
        label:
          '“没关系呀，你按自己方便的时间安排就好，我这边都可以配合的。”',
        quality: 'good',
        otherPartyFeeling:
          '觉得你很随和有礼貌，但信息量略少，对方仍需要自己扛下全部决策负担。',
        psychologyPrinciple:
          '礼貌退让能避免冲突，但缺少具体观察或清晰建议；在尊重对方节奏的同时给出一个轻量参考选项，会让对话更有推进力。',
        betterExample:
          '“我这边周六下午或下周初都比较灵活，你优先看自己精力状态，定哪天我都挺舒服的。”',
        xpReward: 6,
        nextNodeId: null,
      },
      {
        id: `offline-dyn-r${roundIndex}-risky`,
        label:
          '“这有什么好犹豫的？你直接按我说的办就行了，不然拖着更耽误事。”',
        quality: 'risky',
        otherPartyFeeling:
          '感到被催促和不被尊重，大脑迅速进入防御状态，沟通意愿明显下降。',
        psychologyPrinciple:
          '在对方尚未卸下顾虑时直接否定感受并强推方案，会触发心理抗拒（逆反效应），破坏健康互动的互惠边界。',
        betterExample:
          '“我看得出你也在权衡，要不我先把两个轻重不同的方案摊开聊聊，你挑个最不费劲的？”',
        xpReward: 2,
        nextNodeId: null,
      },
    ];

    const shuffledOptions = deterministicShuffleThree(
      baseOptions,
      input.scenarioId,
      roundIndex,
      input.history.length
    );

    const turn: DynamicScenarioTurn = {
      speaker,
      prompt,
      options: shuffledOptions,
      source: 'offline_rule',
      citedKnowledgeIds: snippets.map((s) => s.id),
    };

    return DynamicScenarioTurnSchema.parse(turn);
  }
}

export function createOfflineCoach(): OfflineCoach {
  return new LocalOfflineCoach();
}
