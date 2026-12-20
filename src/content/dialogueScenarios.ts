/**
 * 晴语（LumiTalk）v5.0 情景对话场景库与用户兴趣推荐引擎
 * 纯数据与纯函数模块，零 React / SQLite / 网络 / 时钟副作用。
 *
 * 支撑：
 * - 「对话首页」按当前书不换书轮换情景角色与难度（pickNextScenarioForBook）
 * - 「书城」分类页「从一个场景开始」（getScenariosForCategory）
 * - 7 大用户兴趣标签与书城温和相关性推荐排序（USER_INTEREST_OPTIONS / rankBooksByInterests）
 */

import { pickReadingExercise } from './spokenExercises';
import type { Dimension, KnowledgeSource } from '../domain/types';
import { isMantraRedundantWithTitle } from '../domain/voiceSessionEngine';

export const USER_INTEREST_IDS = [
  'empathy',
  'workplace',
  'intimacy',
  'social',
  'negotiation',
  'emotion',
  'confidence',
] as const;

export type UserInterestId = (typeof USER_INTEREST_IDS)[number];

export interface UserInterestOption {
  readonly id: UserInterestId;
  readonly label: string;
  readonly shortLabel: string;
  readonly description: string;
  readonly dimensions: readonly Dimension[];
  readonly keywords: readonly string[];
}

export const USER_INTEREST_OPTIONS: readonly UserInterestOption[] = [
  {
    id: 'empathy',
    label: '高情商沟通',
    shortLabel: '高情商',
    description: '把委屈、分歧和拒绝说得真诚体面，让对话不引发防御',
    dimensions: ['empathy', 'expression'],
    keywords: ['非暴力沟通', '关键对话', '沟通', '共情', '倾听', '情商', '对话', '冲突'],
  },
  {
    id: 'workplace',
    label: '职场表达',
    shortLabel: '职场',
    description: '汇报结论先行、跨部门对齐、顶住临时点名与向上沟通',
    dimensions: ['expression', 'cognition', 'empathy'],
    keywords: ['金字塔原理', '即兴演讲', '职场', '汇报', '演讲', '表达', '逻辑', '管理', '关键对话'],
  },
  {
    id: 'intimacy',
    label: '亲密关系',
    shortLabel: '亲密',
    description: '化解冷战与追逃循环，用伴侣和家人听得懂的方式表达在乎',
    dimensions: ['care', 'empathy'],
    keywords: ['亲密关系', '爱的五种语言', '非暴力沟通', '伴侣', '依恋', '关系', '照顾', '家庭', '爱'],
  },
  {
    id: 'social',
    label: '社交破冰',
    shortLabel: '社交',
    description: '摆脱尬聊和查户口，自然观察细节、自在开启轻松互动',
    dimensions: ['charm', 'sunshine'],
    keywords: ['人性的弱点', '社交', '破冰', '赞美', '朋友', '聚会', '魅力', '松弛'],
  },
  {
    id: 'negotiation',
    label: '谈判与说服',
    shortLabel: '谈判',
    description: '在加薪、报价、合作分歧中用同理心与校准提问赢得双赢',
    dimensions: ['charm', 'expression', 'cognition'],
    keywords: ['掌控谈话', '人性的弱点', '思考，快与慢', '谈判', '说服', '协商', '影响力', '博弈'],
  },
  {
    id: 'emotion',
    label: '情绪管理',
    shortLabel: '情绪',
    description: '觉察脑内故事与本能反应，告别内耗焦虑，稳住情绪底色',
    dimensions: ['sunshine', 'cognition'],
    keywords: ['认知觉醒', '思考，快与慢', '被讨厌的勇气', '情绪', '内耗', '元认知', '心理', '心态'],
  },
  {
    id: 'confidence',
    label: '自信表达',
    shortLabel: '自信',
    description: '走出讨好与自我怀疑，在公开场合和边界时刻从容发声',
    dimensions: ['sunshine', 'expression', 'charm'],
    keywords: ['被讨厌的勇气', '自卑与超越', '即兴演讲', '自信', '勇气', '边界', '气场', '自我'],
  },
] as const;

export type DialogueScenarioDifficulty =
  | 'gentle'
  | 'realistic'
  | 'challenging';

export interface DialogueScenarioTemplate {
  readonly id: string;
  readonly dimension: Dimension;
  /** 可选书源/书架细分分类 ID（如 '08-investing'），命中时最高优先级专属匹配 */
  readonly categoryId?: string;
  readonly interestIds: readonly UserInterestId[];
  readonly bookTitleKeywords?: readonly string[];
  readonly tag: string;
  readonly role: string;
  readonly promptLine1: string;
  readonly promptLine2: string;
  readonly openingLine: string;
  readonly practiceGoal: string;
  /** 清晰标注为练习示范，绝非原书逐字引文 */
  readonly sampleExpression: string;
  readonly difficulty: DialogueScenarioDifficulty;
}

export const DIALOGUE_SCENARIOS: readonly DialogueScenarioTemplate[] = [
  // =========================================================================
  // 1. 《非暴力沟通》 (empathy) — 5 场景
  // =========================================================================
  {
    id: 'sc-nvc-late-colleague',
    dimension: 'empathy',
    interestIds: ['empathy', 'workplace'],
    bookTitleKeywords: ['非暴力沟通'],
    tag: '区分观察与评论',
    role: '开会迟到的同事',
    promptLine1: '周会连续两次晚到 15 分钟，进度被拖慢。',
    promptLine2: '说说迟到对你的影响，再提一个具体请求。',
    openingLine:
      '不好意思，路上堵车了。没耽误大家什么事吧？',
    practiceGoal: '用具体时间事实替代指责评价，并提出可执行的小请求',
    sampleExpression:
      '练习示范（非原书引文）：「这周两次同步会你晚到了十五分钟，前面进度得重讲一遍我有点着急。下次如果会晚到，能提前十分钟在群里发个消息，我们先过其他议题吗？」',
    difficulty: 'gentle',
  },
  {
    id: 'sc-nvc-partner-phone',
    dimension: 'empathy',
    interestIds: ['empathy', 'intimacy'],
    bookTitleKeywords: ['非暴力沟通'],
    tag: '看见感受背后的需要',
    role: '饭桌一直看手机的伴侣',
    promptLine1: '难得一起吃晚饭，对方却一直低头回消息。',
    promptLine2: '跳过“你根本不在乎我”，说出失落背后的陪伴需要。',
    openingLine:
      '嗯？我在听呢，你就说吧，我顺手把群里这几条回完就好。',
    practiceGoal: '准确命名真实感受与需要，避免道德指责',
    sampleExpression:
      '练习示范（非原书引文）：「看你刚才一直低头回消息，我心里有点失落，因为我很珍惜咱们这顿饭能专心聊聊天的时间。先放十五分钟手机专心吃饭好不好？」',
    difficulty: 'realistic',
  },
  {
    id: 'sc-nvc-friend-cancel',
    dimension: 'empathy',
    interestIds: ['empathy', 'social'],
    bookTitleKeywords: ['非暴力沟通'],
    tag: '把抱怨转成正向请求',
    role: '再次临时改期的好友',
    promptLine1: '约好周末看展，好友出发前半小时再次提出改天。',
    promptLine2: '既不委屈自己说“没事”，也不发火，提出下次约定方式。',
    openingLine:
      '哎呀真对不住，我这边临时又冒出点事走不开，今天要不改下周吧，你别生气哈。',
    practiceGoal: '用正向、具体的未来行动请求替代翻旧账',
    sampleExpression:
      '练习示范（非原书引文）：「这周第二次出发前改期，我确实挺遗憾的，本来很期待和你聊聊。下回咱们约好前一天晚上再互相确认一下，要是有变动早点说好不好？」',
    difficulty: 'realistic',
  },
  {
    id: 'sc-nvc-parent-pressure',
    dimension: 'empathy',
    interestIds: ['empathy', 'intimacy', 'emotion'],
    bookTitleKeywords: ['非暴力沟通'],
    tag: '全身心倾听情绪背后',
    role: '催促人生进度的家人',
    promptLine1: '饭后家长又开始念叨工作稳定与催婚，语气急切。',
    promptLine2: '先听懂对方焦虑背后的关心，再温和立住自己的节奏。',
    openingLine:
      '我这还不是为你好？你看同龄人都稳稳定定了，你还不抓紧，以后吃亏的还是自己！',
    practiceGoal: '先翻译对方的关心需要，再平静表达自身边界',
    sampleExpression:
      '练习示范（非原书引文）：「妈，我听得出来你是担心我太辛苦、想看我过得踏实。我现在也在按自己的节奏认真规划，你不用太替我焦虑，有好消息我第一时间告诉你。」',
    difficulty: 'challenging',
  },

  // =========================================================================
  // 2. 《关键对话》 (empathy) — 4 场景
  // =========================================================================
  {
    id: 'sc-crucial-scope-creep',
    dimension: 'empathy',
    interestIds: ['empathy', 'workplace', 'negotiation'],
    bookTitleKeywords: ['关键对话'],
    tag: '重构共同目的',
    role: '临时加需求的产品负责人',
    promptLine1: '上线前两天对方硬塞三个新功能，语气不容商量。',
    promptLine2: '先稳住安全氛围，把“对着干”拉回“共同把版本做稳”。',
    openingLine:
      '这几个改动老板看重得很，不管怎么加班，周五上线前必须全部合进去。',
    practiceGoal: '用对比说明消除误解，锚定共同目标后再谈排期取舍',
    sampleExpression:
      '练习示范（非原书引文）：「我不是不想配合把这次亮点做足，反而同样希望周五稳稳上线不出故障。咱们一起把三个改动按优先级排一下，看看哪一项必须周五上、哪两项放下一迭代更稳妥？」',
    difficulty: 'challenging',
  },
  {
    id: 'sc-crucial-credit-overlap',
    dimension: 'empathy',
    interestIds: ['empathy', 'workplace', 'confidence'],
    bookTitleKeywords: ['关键对话'],
    tag: '控制主观故事与坦诚陈述',
    role: '汇报时漏提你贡献的合作同事',
    promptLine1: '大评审会上搭档把你熬夜做的核心数据说成了团队顺手产出。',
    promptLine2: '剥离“他故意抢功”的脑补，会后一对一坦诚说清事实。',
    openingLine:
      '今天会开得还挺顺的，领导对那组数据反馈不错，辛苦啦。',
    practiceGoal: '从客观事实出发表达困扰，询问对方视角并约定协作分工',
    sampleExpression:
      '练习示范（非原书引文）：「刚才评审会上讲到数据模块时没提到我这边的测算过程，我心里有点介意，担心后面协作分工不够透明。你当时是时间紧跳过了吗？下次汇报前咱们提前把分工页对齐一下。」',
    difficulty: 'realistic',
  },
  {
    id: 'sc-crucial-salary-talk',
    dimension: 'empathy',
    interestIds: ['workplace', 'negotiation', 'confidence'],
    bookTitleKeywords: ['关键对话'],
    tag: '高风险谈话守住安全感',
    role: '态度谨慎的直属主管',
    promptLine1: '你承接了双倍核心产出，想在绩效面谈时提出调薪。',
    promptLine2: '不卑不亢亮出可验证成果，同时邀请主管一起探讨成长路径。',
    openingLine:
      '今年大环境预算收得紧，团队整体调薪名额很有限，你这边主要是什么想法？',
    practiceGoal: '陈述事实成果 + 表达继续贡献的共同目标 + 开放式对齐标准',
    sampleExpression:
      '练习示范（非原书引文）：「我理解今年预算紧张，也一直很想把咱们组的核心指标做上去。过去半年我独立承接了两个重点项目并提前交付，想听听您看我目前距离调薪档位还差哪些关键标准？」',
    difficulty: 'challenging',
  },
  {
    id: 'sc-crucial-roommate-habit',
    dimension: 'empathy',
    interestIds: ['empathy', 'social'],
    bookTitleKeywords: ['关键对话'],
    tag: '探索他人路径与落地行动',
    role: '深夜打游戏声音很大的室友',
    promptLine1: '连续一周凌晨一点还能听见隔壁开麦喊叫，你快撑不住了。',
    promptLine2: '温和开场避免对方挂不住脸，一起商量出可落地的安静约定。',
    openingLine:
      '啊？我声音有那么大吗？我都把耳机音量调低了呀。',
    practiceGoal: '降低对方防御，聚焦具体时间节点达成共同协议',
    sampleExpression:
      '练习示范（非原书引文）：「我知道你下班开黑也是放松，不是故意吵我。不过我最近七点就得起床，十一点半以后隔音确实挡不住语音声。咱们看看十一点半后改打字或者调小麦声，你觉得方便吗？」',
    difficulty: 'gentle',
  },

  // =========================================================================
  // 3. 《金字塔原理》 (expression) — 4 场景
  // =========================================================================
  {
    id: 'sc-pyramid-elevator-pitch',
    dimension: 'expression',
    interestIds: ['workplace', 'confidence'],
    bookTitleKeywords: ['金字塔原理'],
    tag: '结论先行（30 秒汇报）',
    role: '赶着去开会的部门总监',
    promptLine1: '电梯口偶遇总监，对方只有 40 秒听你的项目汇报。',
    promptLine2: '第一句直接给结论，再用 2-3 个要点收口，绝不从背景绕起。',
    openingLine:
      '我两分钟后进评审会，你直接说那个改版项目现在结论是什么、要我拍什么板？',
    practiceGoal: '第一句话亮出核心结论与所需决策，紧接三条并列支撑',
    sampleExpression:
      '练习示范（非原书引文）：「结论是建议周四如期灰度上线，只需您批一下客服应急排班。原因有三点：第一核心转化测出提升了 12%；第二压测零报错；第三回滚预案已演练完毕。」',
    difficulty: 'realistic',
  },
  {
    id: 'sc-pyramid-scqa-proposal',
    dimension: 'expression',
    interestIds: ['workplace', 'negotiation'],
    bookTitleKeywords: ['金字塔原理'],
    tag: 'SCQA 故事化开场',
    role: '对新方案持怀疑态度的跨组负责人',
    promptLine1: '跨部门评审会上，对方觉得现有流程凑合能用、不想折腾改造。',
    promptLine2: '用「背景-冲突-疑问-答案」在 4 句话内让对方主动想听细节。',
    openingLine:
      '我们现在这套对接表用了两年也没出大乱子，真有必要花精力换新流程吗？',
    practiceGoal: '先对齐共同背景，再点出真实成本冲突，顺理成章抛出方案',
    sampleExpression:
      '练习示范（非原书引文）：「现在双周对接表确实跑得很熟，但上个月需求量翻倍后，光反复核对版本就耗掉了两边 14 个小时。怎么在不增加大家学习成本的前提下把核对时间减半？我做了一页自动汇总模板，五分钟就能上手。」',
    difficulty: 'challenging',
  },
  {
    id: 'sc-pyramid-mece-troubleshoot',
    dimension: 'expression',
    interestIds: ['workplace', 'emotion'],
    bookTitleKeywords: ['金字塔原理'],
    tag: 'MECE 清晰拆解卡点',
    role: '急着追问原因的客户经理',
    promptLine1: '客户投诉交付延期，内部群里各说各话一团乱麻。',
    promptLine2: '不重不漏把问题拆成 2-3 个独立维度，并给出对应时间表。',
    openingLine:
      '客户电话都打爆了！到底哪里卡住了，我待会怎么跟客户交代？',
    practiceGoal: '按互不重叠的维度归类原因，每类对应明确负责人与时间点',
    sampleExpression:
      '练习示范（非原书引文）：「卡点就两块，互相独立：第一是接口联调，研发今晚八点前收尾；第二是素材终审，等客户确认两张图就能发。您先同步客户明天中午前可验收，并请他们下午五点前确认这两张图。」',
    difficulty: 'realistic',
  },
  {
    id: 'sc-pyramid-weekend-choice',
    dimension: 'expression',
    interestIds: ['social', 'empathy'],
    bookTitleKeywords: ['金字塔原理'],
    tag: '日常推荐条理化',
    role: '在群里纠结聚会地点的朋友',
    promptLine1: '五个人在群里聊了半小时还没定下来周末去哪聚餐。',
    promptLine2: '用总分结构一句话定调，给出 2 个直击痛点的理由。',
    openingLine:
      '哎呀商场太吵、郊区又太远，到底去哪儿啊，大家给个准话呗！',
    practiceGoal: '结论前置 + 贴合大家痛点的两条理由 + 轻快收束',
    sampleExpression:
      '练习示范（非原书引文）：「我建议就定公园西门那家小院餐厅。第一，地铁口步行五分钟谁都不绕路；第二，有独立半包间聊天不吵。大家没异议的话我这就先订六点半的位子？」',
    difficulty: 'gentle',
  },

  // =========================================================================
  // 4. 《即兴演讲》 (expression) — 4 场景
  // =========================================================================
  {
    id: 'sc-impromptu-sudden-callout',
    dimension: 'expression',
    interestIds: ['workplace', 'confidence'],
    bookTitleKeywords: ['即兴演讲'],
    tag: '3 秒稳住开场气场',
    role: '突然点你发言的会议主持人',
    promptLine1: '原本只打算旁听的季度复盘会，主持人突然把话筒递给你。',
    promptLine2: '不急着慌乱堆词，先停顿一拍，用“过去-现在-未来”三点稳住。',
    openingLine:
      '关于这块业务的一线感受，咱们请刚加入的这位同事即兴分享两分钟吧！',
    practiceGoal: '善用半拍停顿稳住语速，快速套用三段式骨架收放自如',
    sampleExpression:
      '练习示范（非原书引文）：「谢谢主持人。作为新人旁听了一圈，我有两个直观感受：过去两周跟进客户时发现大家最看重响应速度；目前我们已把常用答复整理成清单；接下来我会先跑通首周闭环，下周把数据同步给大家。」',
    difficulty: 'realistic',
  },
  {
    id: 'sc-impromptu-toast',
    dimension: 'expression',
    interestIds: ['social', 'confidence'],
    bookTitleKeywords: ['即兴演讲'],
    tag: '故事画面与临场连接',
    role: '聚餐起哄让你讲两句的团队伙伴',
    promptLine1: '项目庆功宴上大家突然举杯让你说一段祝酒词。',
    promptLine2: '跳过空洞套话，抓一个具体小画面表达感谢，简短有余韵。',
    openingLine:
      '来来来，今天的大功臣可不能躲啊，给大家讲两句暖场词！',
    practiceGoal: '用一个具体共同记忆画面代替官话，句尾降调自然收尾',
    sampleExpression:
      '练习示范（非原书引文）：「最难忘上周四凌晨一点，大家盯着测试页一起等绿灯亮起那几秒，谁都没喊累。今天这杯敬每一位靠谱的伙伴，愿咱们下一个项目继续稳稳拿下、早点下班！」',
    difficulty: 'gentle',
  },
  {
    id: 'sc-impromptu-tough-qa',
    dimension: 'expression',
    interestIds: ['workplace', 'confidence', 'negotiation'],
    bookTitleKeywords: ['即兴演讲'],
    tag: '临场救场与承接追问',
    role: '当场提出尖锐质疑的评委',
    promptLine1: '分享刚结束，台下抛出一个你事先没准备到的刁钻问题。',
    promptLine2: '不慌不杠，先肯定问题价值，诚实界定边界并给出清晰视角。',
    openingLine:
      '你刚才说的方案听着挺美，但要是预算直接砍一半，这套打法是不是就彻底失效了？',
    practiceGoal: '接住尖锐提问不防御，拆解核心约束后给出务实替代思路',
    sampleExpression:
      '练习示范（非原书引文）：「这个问题特别切中要害。如果预算减半，全量铺开确实不划算；但核心机制里最有效的是前两步低成本试点，我们可以先拿 30% 预算在单一渠道跑通 ROI，再决定是否加投。」',
    difficulty: 'challenging',
  },
  {
    id: 'sc-impromptu-mind-blank',
    dimension: 'expression',
    interestIds: ['confidence', 'emotion'],
    bookTitleKeywords: ['即兴演讲'],
    tag: '忘词卡壳从容拉回',
    role: '耐心等待你继续的分享会听众',
    promptLine1: '公开分享讲到一半突然脑子空白，全场安静了两秒。',
    promptLine2: '不反复道歉放大尴尬，笑着轻描淡写拉回核心观点。',
    openingLine:
      '（台下大家正微笑着等你继续往下讲刚才那个案例）',
    practiceGoal: '用从容停顿和自然过渡化解卡壳，把注意力带回听众收获',
    sampleExpression:
      '练习示范（非原书引文）：「哈哈说到最关键的地方脑子先给自己留了两秒白。其实我想强调的核心就一句——把复杂动作拆成每天五分钟的小步，下面我用刚经历的一个真实例子说明。」',
    difficulty: 'gentle',
  },

  // =========================================================================
  // 5. 《思考，快与慢》 (cognition) — 4 场景
  // =========================================================================
  {
    id: 'sc-fastslow-impulse-buy',
    dimension: 'cognition',
    interestIds: ['emotion', 'negotiation'],
    bookTitleKeywords: ['思考，快与慢', '思考快与慢'],
    tag: '唤醒系统二防锚定',
    role: '极力制造稀缺焦虑的销售顾问',
    promptLine1: '对方报出一个虚高“原价”再给“今日限时折扣”，催你马上签单。',
    promptLine2: '识破锚定效应与限时压迫，礼貌按下暂停键带回理性评估。',
    openingLine:
      '这套方案原价三万八，今天周年庆特批只要一万九，名额只剩最后一个，现在不锁明天就没了！',
    practiceGoal: '跳出对方设定的价格锚点，回归自身真实需求与冷静期',
    sampleExpression:
      '练习示范（非原书引文）：「谢谢你介绍得这么详细。不过超过预算的决定我习惯先回去对照自己的实际使用频率算笔账，今晚不急着锁单，确认合适我明天主动联系你。」',
    difficulty: 'realistic',
  },
  {
    id: 'sc-fastslow-framing',
    dimension: 'cognition',
    interestIds: ['workplace', 'negotiation'],
    bookTitleKeywords: ['思考，快与慢', '思考快与慢'],
    tag: '正向框架重塑沟通',
    role: '担心改革有风险的保守合作方',
    promptLine1: '你想推动一个 85% 成功率的新方案，对方死盯着 15% 的失败风险。',
    promptLine2: '理解损失厌恶心理，用“保底收益 + 风险兜底”的框架重新呈现。',
    openingLine:
      '有 15% 的可能不达预期？那万一砸了谁担责，我可不敢冒这个险。',
    practiceGoal: '先共情对方的风险顾虑，再切换至可量化收益与止损机制',
    sampleExpression:
      '练习示范（非原书引文）：「您担心不确定性很正常，咱们确实不能裸奔试错。如果换个角度看，先用小流量验证，85% 概率能把获客成本降两成，就算触发那 15% 波动，我们设了自动熔断线，最大亏损锁在可控范围内。」',
    difficulty: 'challenging',
  },
  {
    id: 'sc-fastslow-snap-judge',
    dimension: 'cognition',
    interestIds: ['emotion', 'empathy'],
    bookTitleKeywords: ['思考，快与慢', '思考快与慢'],
    tag: '识破直觉偏误',
    role: '只回复“收到”的主管',
    promptLine1: '你通宵打磨的报告发出去后，主管只回了两字“收到”，你立刻心慌。',
    promptLine2: '叫停系统一的灾难脑补，在下次沟通时平静确认真实反馈。',
    openingLine:
      '昨天那份报告我刚在出差车上扫了一眼，咱们现在花五分钟过一下吧。',
    practiceGoal: '用客观核对替代过度解读，直接聚焦改进重点',
    sampleExpression:
      '练习示范（非原书引文）：「太好了，您刚出差辛苦。我先汇报最核心的两页结论，也特别想听听您看哪一部分还需要补充数据或调整方向。」',
    difficulty: 'gentle',
  },
  {
    id: 'sc-fastslow-peak-end',
    dimension: 'cognition',
    interestIds: ['workplace', 'empathy', 'social'],
    bookTitleKeywords: ['思考，快与慢', '思考快与慢'],
    tag: '峰终定律收尾修复',
    role: '体验过程出过小插曲的客户',
    promptLine1: '服务中途因为物流延迟让客户不悦，现在问题刚解决、准备回访。',
    promptLine2: '不反复纠缠失误借口，打造一个真诚超预期的“终值体验”。',
    openingLine:
      '东西是收到了，不过前两天耽误我赶活动，心里还是挺膈应的。',
    practiceGoal: '坦诚承接情绪 + 给出清晰补救与温暖收尾，扭转整体记忆',
    sampleExpression:
      '练习示范（非原书引文）：「让您在活动前干着急，这确实是我们没盯紧，特别抱歉。除了把加急运费退给您，我还整理了一份下次优先排单的直连通道，后续有任何需求直接找我一人盯到底。」',
    difficulty: 'realistic',
  },

  // =========================================================================
  // 6. 《认知觉醒》 (cognition) — 4 场景
  // =========================================================================
  {
    id: 'sc-cognitive-metacognition',
    dimension: 'cognition',
    interestIds: ['emotion', 'workplace'],
    bookTitleKeywords: ['认知觉醒'],
    tag: '唤醒元认知暂停情绪',
    role: '在群里语气很冲的对接同事',
    promptLine1: '对方在二十人的大群里@你质问进度，你瞬间气血上涌想回怼。',
    promptLine2: '退后半步觉察自己的情绪大脑，用冷静清晰的回应掌握主动权。',
    openingLine:
      '@你 这个需求上周不就说了很急吗，怎么到现在一点动静都没有，到底有没有在跟啊？',
    practiceGoal: '暂停本能反击，用事实时间线和下一步动作把对话拉回解决问题',
    sampleExpression:
      '练习示范（非原书引文）：「收到，理解你这边赶节点很急。当前做到联调第二步了，刚才一直在等测试环境配置；下午四点前我会把可验收链接发群里，有进展随时同步。」',
    difficulty: 'challenging',
  },
  {
    id: 'sc-cognitive-anxiety-friend',
    dimension: 'cognition',
    interestIds: ['emotion', 'empathy'],
    bookTitleKeywords: ['认知觉醒'],
    tag: '看清焦虑根源与缩小动作',
    role: '因目标太大而陷入拖延内耗的朋友',
    promptLine1: '朋友想转行学习却因为清单太长焦虑得一页没看，找你倾诉。',
    promptLine2: '先接住情绪，再帮对方把模糊大目标拆成今天能完成的小步。',
    openingLine:
      '买了三门课、列了十本书，结果每天下班刷手机到十二点，一页都没翻，我觉得自己彻底废了。',
    practiceGoal: '先共情缓解自责，再用具体极小行动打破“想太多做太少”循环',
    sampleExpression:
      '练习示范（非原书引文）：「任务堆得像山一样高，大脑本能就会躲进手机里逃避，真不是你意志力差。要不先把其他九本全收起来，今晚只定十五分钟看五页，看完咱俩群里打个卡？」',
    difficulty: 'gentle',
  },
  {
    id: 'sc-cognitive-focus-boundary',
    dimension: 'cognition',
    interestIds: ['workplace', 'emotion', 'confidence'],
    bookTitleKeywords: ['认知觉醒'],
    tag: '守护深度专注时段',
    role: '频繁打断你聊琐事的工位邻居',
    promptLine1: '你正处在攻坚方案的黄金一小时，同事隔十分钟凑过来问小问题。',
    promptLine2: '既不伤和气，又清晰建立专注时段与集中答疑约定。',
    openingLine:
      '忙着呢？耽误你一分钟啊，顺手帮我看看这个表格格式怎么老对齐不了呗。',
    practiceGoal: '温和说明当前深度任务，给出明确稍后集中协助的时间点',
    sampleExpression:
      '练习示范（非原书引文）：「我现在正好在赶一份三点要交的方案，脑子断了得重新接半天。这样，三点十分我交完过去找你，咱们一口气把这几个表格问题全理顺好不好？」',
    difficulty: 'realistic',
  },
  {
    id: 'sc-cognitive-feedback-growth',
    dimension: 'cognition',
    interestIds: ['workplace', 'emotion', 'confidence'],
    bookTitleKeywords: ['认知觉醒'],
    tag: '把批评转为成长反馈',
    role: '指出你方案漏洞的资深前辈',
    promptLine1: '前辈当面指出你准备一周的方案逻辑有硬伤，脸面有点挂不住。',
    promptLine2: '把“被否定”的防御念头转成“免费拿到高价值体检报告”的好奇心。',
    openingLine:
      '你这份调研素材挺全，但核心推导跳了两步，拿去评审肯定会被追问住。',
    practiceGoal: '放下防御姿态，具体请教薄弱环节并复述确认改进方向',
    sampleExpression:
      '练习示范（非原书引文）：「太感谢您提前帮我把关，不然上会真要卡壳了。您刚才提到中间跳了两步，能具体指一下哪一页的假设最站不住脚吗？我立刻记下来补齐数据。」',
    difficulty: 'realistic',
  },

  // =========================================================================
  // 7. 《被讨厌的勇气》 (sunshine) — 4 场景
  // =========================================================================
  {
    id: 'sc-courage-refuse-favor',
    dimension: 'sunshine',
    interestIds: ['confidence', 'emotion', 'workplace'],
    bookTitleKeywords: ['被讨厌的勇气'],
    tag: '课题分离与温和拒绝',
    role: '总爱把私活甩给你的同事',
    promptLine1: '临近下班，对方又笑眯眯地把本属他的整理工作塞给你。',
    promptLine2: '分清“拒绝”是你的课题、“对方失不失望”是他的课题，干脆拒绝。',
    openingLine:
      '哎呀你做表最快了，我今晚有约急着走，这两百条数据你顺手帮我汇总一下呗，回头请你喝奶茶！',
    practiceGoal: '不编造冗长借口、不内疚讨好，平静清晰说明边界',
    sampleExpression:
      '练习示范（非原书引文）：「我今晚也安排了其他事，实在帮不上忙啦。不过我可以把上次用的自动汇总公式模板发你，你自己套一下大概二十分钟就能搞定。」',
    difficulty: 'realistic',
  },
  {
    id: 'sc-courage-horizontal-praise',
    dimension: 'sunshine',
    interestIds: ['empathy', 'confidence', 'workplace'],
    bookTitleKeywords: ['被讨厌的勇气'],
    tag: '横向关系与真诚鼓励',
    role: '刚搞砸一次汇报而低落的新人',
    promptLine1: '组里新人因演示翻车躲在茶水间自责，你去安慰对方。',
    promptLine2: '不用居高临下的“评判夸奖”，用平等的“谢谢你的贡献”赋予勇气。',
    openingLine:
      '对不起，我刚才把数据讲反了，是不是给咱们组丢大脸了……',
    practiceGoal: '建立平等横向关系，肯定对方的真实投入与可改进之处',
    sampleExpression:
      '练习示范（非原书引文）：「第一次上大评审紧张太正常了。其实前面背景页你梳理得特别清楚，帮大家省了不少时间。刚才讲反的那页咱们一起标个提示卡，下次肯定稳稳的。」',
    difficulty: 'gentle',
  },
  {
    id: 'sc-courage-criticism-unbind',
    dimension: 'sunshine',
    interestIds: ['confidence', 'emotion'],
    bookTitleKeywords: ['被讨厌的勇气'],
    tag: '摆脱讨好与批评解绑',
    role: '爱背后议论人的亲戚',
    promptLine1: '家庭聚会上亲戚当众点评你的穿衣或职业选择，让你很不舒服。',
    promptLine2: '不为满足别人的期待而活，笑着接球、轻巧把边界立回来。',
    openingLine:
      '你这工作看着也没人家体面，年纪不小了咋还穿得这么随便呢？',
    practiceGoal: '不被他人评价绑架情绪，平和坚定地表达自己的选择',
    sampleExpression:
      '练习示范（非原书引文）：「哈哈谢谢阿姨操心，不过我自己干着挺顺心、穿得也自在。每个人过日子舒服的标准不一样嘛，您最近跳广场舞身体挺硬朗吧？」',
    difficulty: 'challenging',
  },
  {
    id: 'sc-courage-live-now',
    dimension: 'sunshine',
    interestIds: ['emotion', 'confidence'],
    bookTitleKeywords: ['被讨厌的勇气'],
    tag: '停止后悔过去、聚焦当下',
    role: '劝你别再反复懊恼的好友',
    promptLine1: '错过一次心仪机会后，你忍不住反复跟朋友说“早知道当时就好了”。',
    promptLine2: '试着向朋友说出一句面向当下可控行动的新打算。',
    openingLine:
      '那次机会确实可惜，但你这几天老念叨也没法倒流呀，接下来你最想先动哪一步？',
    practiceGoal: '从原因论懊恼转向目的论行动，落到一个具体的当下选择',
    sampleExpression:
      '练习示范（非原书引文）：「你说得对，一直回头看确实消耗劲儿。那次面试帮我看清了作品集缺真实数据案例，这周我先拿两个晚上把最拿手的项目补完整，下一轮机会来就能接住。」',
    difficulty: 'gentle',
  },

  // =========================================================================
  // 8. 《自卑与超越》 (sunshine) — 4 场景
  // =========================================================================
  {
    id: 'sc-inferiority-compare',
    dimension: 'sunshine',
    interestIds: ['emotion', 'confidence'],
    bookTitleKeywords: ['自卑与超越'],
    tag: '化羡慕为成长蓝图',
    role: '刚拿到晋升的同龄好友',
    promptLine1: '好朋友升职加薪请你吃饭，你心里既替对方高兴又冒出隐隐焦虑。',
    promptLine2: '摆脱恶性比较，真诚祝贺并把对方的经验变成可请教的蓝图。',
    openingLine:
      '这次能晋升运气也占一半啦，你最近工作节奏怎么样，有没有啥新计划？',
    practiceGoal: '坦然接纳差距感，将自我贬低转化为具体好奇与学习提问',
    sampleExpression:
      '练习示范（非原书引文）：「你是真下功夫了，替你高兴！说实话我也有点被你激励到了，正好想向你取取经，你这半年准备晋升答辩最关键的一步是什么？」',
    difficulty: 'gentle',
  },
  {
    id: 'sc-inferiority-public-stage',
    dimension: 'sunshine',
    interestIds: ['confidence', 'workplace'],
    bookTitleKeywords: ['自卑与超越'],
    tag: '公开场合稳住气场',
    role: '行业沙龙里资深的大佬嘉宾',
    promptLine1: '茶歇时想向仰慕的嘉宾请教，却觉得自己资历浅不敢开口。',
    promptLine2: '丢掉“我不够格”的自我矮化，以平等学习者的姿态自然交流。',
    openingLine:
      '你好，刚才听分享觉得还行吗？你现在也是做相关方向的？',
    practiceGoal: '不卑不亢介绍自己，抛出一个带着自身思考的具体问题',
    sampleExpression:
      '练习示范（非原书引文）：「老师您好，我是做用户增长的。刚才您讲冷启动留存那一段特别启发我，我们团队最近正好卡在首周复访上，想请教您当年第一波种子用户是怎么筛出来的？」',
    difficulty: 'realistic',
  },
  {
    id: 'sc-inferiority-setback-review',
    dimension: 'sunshine',
    interestIds: ['emotion', 'confidence', 'workplace'],
    bookTitleKeywords: ['自卑与超越'],
    tag: '挫折复盘与稳定锚点',
    role: '陪你复盘失败项目的主管',
    promptLine1: '你主导的活动转化远低于预期，复盘会上你忍不住想全盘否定自己。',
    promptLine2: '把“一次结果不好”和“我这个人不行”分开，稳稳复盘可控改进点。',
    openingLine:
      '这次活动数据确实没达到目标，你自己复盘下来觉得核心问题在哪？',
    practiceGoal: '不自我贬低也不甩锅，客观定位局部原因并拿出下次优化方案',
    sampleExpression:
      '练习示范（非原书引文）：「这次结果没达预期确实挺遗憾的。拆完数据看，前端点击率达标了，主要是落地页表单步骤太长流失了一半；下期我把表单精简到两步，并提前做小流量 AB 测试。」',
    difficulty: 'realistic',
  },
  {
    id: 'sc-inferiority-claim-value',
    dimension: 'sunshine',
    interestIds: ['confidence', 'workplace', 'negotiation'],
    bookTitleKeywords: ['自卑与超越'],
    tag: '大方承接赞美与价值',
    role: '在大会上表扬你的大领导',
    promptLine1: '领导公开夸奖你这次项目兜底很稳，你习惯性地想说“没有没有全靠运气”。',
    promptLine2: '告别过度谦虚的自我抹杀，落落大方接下认可并顺手感谢协作。',
    openingLine:
      '这次突发故障能半小时稳住，你的应急预案立了大功，做得非常漂亮！',
    practiceGoal: '坦然微笑接住肯定，简明分享有效做法，彰显从容底气',
    sampleExpression:
      '练习示范（非原书引文）：「谢谢您的认可！之前确实花了两天把高危场景都提前演练了一遍，加上测试同事响应特别快，这次才稳稳接住。回头我把这份预案沉淀成组内文档。」',
    difficulty: 'gentle',
  },

  // =========================================================================
  // 9. 《人性的弱点》 (charm) — 4 场景
  // =========================================================================
  {
    id: 'sc-friends-icebreak',
    dimension: 'charm',
    interestIds: ['social', 'confidence'],
    bookTitleKeywords: ['人性的弱点'],
    tag: '破冰好感与看见他人',
    role: '读书会刚认识的邻座陌生人',
    promptLine1: '线下分享会开场前五分钟，旁边坐着一位互不认识的新朋友。',
    promptLine2: '告别查户口式三连问，用现场具体细节自然开启轻松聊天。',
    openingLine:
      '（对方刚落座，正在翻看手里的活动手册，抬头对你礼貌笑了笑）',
    practiceGoal: '从眼前共同细节切入，给出善意小观察，降低对方接话门槛',
    sampleExpression:
      '练习示范（非原书引文）：「嗨，看你把手册第三页折了角，是不是也对今天心理学那场最感兴趣？我刚到发现这边灯光和咖啡香还挺舒服的。」',
    difficulty: 'gentle',
  },
  {
    id: 'sc-friends-spotlight',
    dimension: 'charm',
    interestIds: ['social', 'empathy'],
    bookTitleKeywords: ['人性的弱点'],
    tag: '让对方在对话中闪光',
    role: '有点慢热的咖啡约会对象',
    promptLine1: '刚认识的对象性格偏慢热，聊了几句气氛有点快冷下来。',
    promptLine2: '把聚光灯温柔打到对方热爱的细节上，用好奇追问点燃兴致。',
    openingLine:
      '平时周末也就随便逛逛，偶尔拍点胶片照片什么的，也没啥特别厉害的。',
    practiceGoal: '抓住对方提到的兴趣点做具体好奇追问，真诚欣赏细节',
    sampleExpression:
      '练习示范（非原书引文）：「拍胶片好酷啊！现在大家都在手机连拍，愿意慢下来等冲洗出片的人其实挺有耐心的。你平时最喜欢拍城市街景还是人物呀？」',
    difficulty: 'gentle',
  },
  {
    id: 'sc-friends-soft-disagree',
    dimension: 'charm',
    interestIds: ['empathy', 'workplace', 'negotiation'],
    bookTitleKeywords: ['人性的弱点'],
    tag: '把争辩变成温和共创',
    role: '坚持己见的资深合作同事',
    promptLine1: '对方力推的方案明显成本过高，但当众反驳会让他下不来台。',
    promptLine2: '先肯定对方出发点的合理之处，再用“顺着你的思路补一点”引出新解。',
    openingLine:
      '我觉得就得大投入铺线下广告，小打小闹根本起不来声量，你说呢？',
    practiceGoal: '避免正面硬刚说“你错了”，保全对方体面同时引导共创',
    sampleExpression:
      '练习示范（非原书引文）：「你提到声量门槛这点太有经验了，确实不能零敲碎打。我在想顺着你的思路，咱们能不能先挑两个高密度商圈集中打透，既保住势能又能把预算控在一半？」',
    difficulty: 'realistic',
  },
  {
    id: 'sc-friends-save-face',
    dimension: 'charm',
    interestIds: ['empathy', 'workplace'],
    bookTitleKeywords: ['人性的弱点'],
    tag: '柔化建议与留足体面',
    role: 'PPT 排版杂乱但熬了夜的搭档',
    promptLine1: '搭档熬夜做的汇报 PPT 重点不清，明天一早就要发给客户。',
    promptLine2: '先真诚肯定努力与亮点，再以“帮好内容更出彩”的姿态提修改建议。',
    openingLine:
      '昨晚改到两点总算拼完了，你帮我瞄一眼，没啥大毛病我就直接发客户了？',
    practiceGoal: '先认可辛苦与具体亮点，再聚焦 1-2 个关键优化点一起改',
    sampleExpression:
      '练习示范（非原书引文）：「辛苦啦，熬这么晚案例找得特别扎实！第三页那个对比数据简直是杀手锏。要是咱们把前两页文字精简一半，让第三页亮点直接跳出来，客户一眼就看懂了，我陪你花二十分钟一起收一下？」',
    difficulty: 'realistic',
  },

  // =========================================================================
  // 10. 《掌控谈话》 (charm) — 4 场景
  // =========================================================================
  {
    id: 'sc-voss-tactical-empathy',
    dimension: 'charm',
    interestIds: ['negotiation', 'empathy'],
    bookTitleKeywords: ['掌控谈话'],
    tag: '战术共情与标注情绪',
    role: '因涨价情绪激动的长期合作客户',
    promptLine1: '成本上涨不得不微调续约价，客户听完立刻动怒威胁终止合作。',
    promptLine2: '别急着辩解成本，先用“听起来您觉得……”精准标注对方担忧。',
    openingLine:
      '合作三年说涨就涨，你们这是看我们换供应商麻烦就坐地起价吧？干脆别续了！',
    practiceGoal: '用情绪标注降温并复述对方核心顾虑，换取“你说得对”的松动',
    sampleExpression:
      '练习示范（非原书引文）：「听起来您觉得这次调价太突然，像是没把三年老伙伴放在心上，换作是我也会很不舒服。咱们先不急着谈续约，我把今年新增的成本明细和可替代的分级方案摊开，您看哪种最符合您的预算？」',
    difficulty: 'challenging',
  },
  {
    id: 'sc-voss-calibrated-question',
    dimension: 'charm',
    interestIds: ['negotiation', 'workplace'],
    bookTitleKeywords: ['掌控谈话'],
    tag: '校准提问掌舵僵局',
    role: '死咬低价不松口的采购方',
    promptLine1: '对方要求你把报价再砍 30%，否则直接找更便宜的竞品。',
    promptLine2: '不直接说死也不盲目让步，用“我该怎么做才能……”把难题温和抛回。',
    openingLine:
      '别家报价可比你们低三成，你们不降到这个数，我没法跟老板交差。',
    practiceGoal: '用开放式“如何/什么”校准提问，让对方参与共同解题',
    sampleExpression:
      '练习示范（非原书引文）：「理解您有预算考核压力。不过直接砍三成的话，后期专属运维和加急响应就保不住了——您看咱们怎么调整交付范围，才能既卡住您的预算、又不影响项目核心效果？」',
    difficulty: 'challenging',
  },
  {
    id: 'sc-voss-safe-no',
    dimension: 'charm',
    interestIds: ['negotiation', 'social'],
    bookTitleKeywords: ['掌控谈话'],
    tag: '善用“不”重启沉默对话',
    role: '发了方案后已读不回一周的客户',
    promptLine1: '发去合作方案一周没回音，再问“您考虑好了吗”只会继续被冷处理。',
    promptLine2: '发一条让人可以轻松回答“不”的低压确认句，迅速激活回应。',
    openingLine:
      '（微信对话框安静了七天，对方刚刚上线但仍未回复你的方案）',
    practiceGoal: '用无压“不”字句消除追单压迫感，让对方自在掌控节奏',
    sampleExpression:
      '练习示范（非原书引文）：「王总您好，这周一直没打扰您——请问这个季度您是已经决定先搁置这个项目了吗？如果是的话我就先归档，完全没关系。」',
    difficulty: 'realistic',
  },
  {
    id: 'sc-voss-mirror-pace',
    dimension: 'charm',
    interestIds: ['negotiation', 'empathy'],
    bookTitleKeywords: ['掌控谈话'],
    tag: '镜像复述挖出真实诉求',
    role: '含糊说“再看看”的房东/合作方',
    promptLine1: '续租谈判时房东含糊其辞说“行情变了，这条件不太合适”。',
    promptLine2: '用温和语调镜像复述最后两三个关键词，引导对方说出真实底牌。',
    openingLine:
      '你住得是挺爱惜房子的，但现在周边行情变了，原价续签确实有点不合适。',
    practiceGoal: '轻声镜像关键词 + 留白停顿，让对方自然补充真实顾虑',
    sampleExpression:
      '练习示范（非原书引文）：「行情变了、原价有点不合适？能方便跟我说说您心里大概对标的是哪一块吗，我也好看看咱们能不能通过签长租期来平衡一下？」',
    difficulty: 'gentle',
  },

  // =========================================================================
  // 11. 《亲密关系》 (care) — 4 场景
  // =========================================================================
  {
    id: 'sc-intimate-pursue-withdraw',
    dimension: 'care',
    interestIds: ['intimacy', 'empathy'],
    bookTitleKeywords: ['亲密关系'],
    tag: '打破追逃与脆弱表达',
    role: '一吵架就沉默躲进书房的伴侣',
    promptLine1: '意见不合时对方转身回房关门，你越追问对方越封闭。',
    promptLine2: '放下指责和逼问，说出愤怒背后真实的害怕与想靠近的愿望。',
    openingLine:
      '我现在脑子乱得很，不想吵架，你先让我自己安静待会儿行不行？',
    practiceGoal: '尊重短暂冷静窗口，用柔和脆弱表达替代追逼',
    sampleExpression:
      '练习示范（非原书引文）：「好，那我先不追着你说了，你安心缓半小时。我刚才语气急其实是因为看你转身走掉我有点害怕我们越吵越远。等你舒服点出来，咱们平心静气抱一下再聊。」',
    difficulty: 'challenging',
  },
  {
    id: 'sc-intimate-cool-repair',
    dimension: 'care',
    interestIds: ['intimacy', 'emotion'],
    bookTitleKeywords: ['亲密关系'],
    tag: '冲突降温与有效修补',
    role: '冷战一晚、早晨气氛僵硬的伴侣',
    promptLine1: '昨晚因为家务小事互相说了气话，早上在厨房碰面谁都不说话。',
    promptLine2: '不必委屈认全错，主动递出一句温暖有分寸的修补台阶。',
    openingLine:
      '（对方低头默默倒水，眼神避开你，客厅空气安静得有点紧绷）',
    practiceGoal: '为自己过急的语气负责，邀请双方把焦点放回关系本身',
    sampleExpression:
      '练习示范（非原书引文）：「早安，我顺手多热了杯牛奶。昨晚我后半段语气太冲了，其实不是想跟你对着干，就是累得有点绷不住。今晚下班咱们好好聊聊怎么把家务分得两人都轻松点？」',
    difficulty: 'realistic',
  },
  {
    id: 'sc-intimate-boundary-safe',
    dimension: 'care',
    interestIds: ['intimacy', 'confidence'],
    bookTitleKeywords: ['亲密关系'],
    tag: '边界安全与独处需求',
    role: '担心你疏远的敏感伴侣',
    promptLine1: '你这周极度疲惫，想周六下午独自放空两小时，又怕对方多想。',
    promptLine2: '先给足情感确定感，再温和清晰表达自己的充电空间需求。',
    openingLine:
      '你周六下午想自己待着呀？是不是最近跟我待一起觉得太烦了？',
    practiceGoal: '把“需要独处充电”与“疏远关系”拆开，给出后续约会锚点',
    sampleExpression:
      '练习示范（非原书引文）：「完全不是嫌你烦，反而最喜欢跟你待一起。只是这周连轴转我电量见底了，想周六下午自己安静发呆两小时充个电，晚上六点准时满血出来陪你吃火锅看电影！」',
    difficulty: 'gentle',
  },
  {
    id: 'sc-intimate-daily-nourish',
    dimension: 'care',
    interestIds: ['intimacy', 'social'],
    bookTitleKeywords: ['亲密关系'],
    tag: '日常微小回应保鲜',
    role: '分享琐碎开心小事的伴侣',
    promptLine1: '你正忙着回消息，伴侣兴冲冲跑来给你看路上拍到的一朵晚霞。',
    promptLine2: '抓住这个微小的情感连接邀请，停下十秒给出一句具体走心的回应。',
    openingLine:
      '快看快看，我刚下地铁拍到的晚霞，粉紫色像画出来的一样！',
    practiceGoal: '停下手中分心动作，转向对方并接住这份分享的喜悦',
    sampleExpression:
      '练习示范（非原书引文）：「哇，这片粉紫色过渡得真温柔，云层边上还镶着金边呢！你每次都能抓到最好看的那几分钟，发我一张当锁屏吧。」',
    difficulty: 'gentle',
  },

  // =========================================================================
  // 12. 《爱的五种语言》 (care) — 4 场景
  // =========================================================================
  {
    id: 'sc-love-words-affirm',
    dimension: 'care',
    interestIds: ['intimacy', 'empathy'],
    bookTitleKeywords: ['爱的五种语言'],
    tag: '肯定的言辞（具体夸赞）',
    role: '默默忙完一桌菜的家人或伴侣',
    promptLine1: '对方忙活一下午做了你爱吃的菜，平时你总只是随口说句“挺好吃”。',
    promptLine2: '把泛泛的客气升级成有细节、有感受的走心肯定。',
    openingLine:
      '尝尝看，今天临时换了个做法，不知道合不合你胃口，咸淡还行吗？',
    practiceGoal: '具体说出看到的用心细节 + 自己感受到的温暖',
    sampleExpression:
      '练习示范（非原书引文）：「这个汤鲜得太舒服了，而且你还记得我不爱吃姜专门挑干净了。忙了一天回来能吃上你特意准备的热菜，心里一下就踏实下来，真的辛苦你了。」',
    difficulty: 'gentle',
  },
  {
    id: 'sc-love-quality-time',
    dimension: 'care',
    interestIds: ['intimacy', 'empathy'],
    bookTitleKeywords: ['爱的五种语言'],
    tag: '精心的时刻（高质量陪伴）',
    role: '抱怨最近各忙各的伴侣',
    promptLine1: '最近两人都加班，虽然住在一起却像合租室友，对方有点委屈。',
    promptLine2: '不辩解“我每天都在家呀”，主动约出一个无手机干扰的专属时光。',
    openingLine:
      '虽说每天都在一个屋檐下，但感觉这半个月咱俩都没好好说过十句话。',
    practiceGoal: '接住对方对“高质量连接”的渴望，提出具体可落地的陪伴约定',
    sampleExpression:
      '练习示范（非原书引文）：「我也特别想念咱们专心聊天的时候，最近确实太被工作推着走了。这周五晚上咱俩手机全静音，不聊工作，一起去江边慢慢散步吃夜宵，只留给彼此好不好？」',
    difficulty: 'realistic',
  },
  {
    id: 'sc-love-service-mismatch',
    dimension: 'care',
    interestIds: ['intimacy', 'empathy'],
    bookTitleKeywords: ['爱的五种语言'],
    tag: '翻译不同的爱语',
    role: '只会默默修东西但嘴笨的伴侣/父亲',
    promptLine1: '你期待一句温柔安慰，对方却只默默帮你把车加满油、修好门锁。',
    promptLine2: '先看见对方用“服务行动”表达的在乎，再轻声教对方你需要听什么话。',
    openingLine:
      '别不开心了，我刚顺路把你车胎气打足了，明天上班好开点。',
    practiceGoal: '先感谢对方的行动爱语，再温和清晰地表达自己需要的情感安抚',
    sampleExpression:
      '练习示范（非原书引文）：「谢谢你总是默默把这些事替我打点好，我知道你心里特别惦记我。其实今天受了点委屈，如果你现在能顺手抱我一下、说句“今天辛苦了”，我会瞬间满血！」',
    difficulty: 'realistic',
  },
  {
    id: 'sc-love-thoughtful-care',
    dimension: 'care',
    interestIds: ['intimacy', 'social'],
    bookTitleKeywords: ['爱的五种语言'],
    tag: '提前半步的无压体贴',
    role: '刚出差归来疲惫的好友或伴侣',
    promptLine1: '对方刚经历五小时晚点落地，整个人精疲力尽。',
    promptLine2: '用轻描淡写不邀功的方式，递出恰到好处的照顾与选择权。',
    openingLine:
      '终于落地了，航班延误得我头昏脑胀，真不好意思这么晚还折腾。',
    practiceGoal: '把体贴化进具体小安排里，不施压、不索取夸奖',
    sampleExpression:
      '练习示范（非原书引文）：「辛苦啦，折腾这么久肯定累坏了。车停在二号口不远，车里备了温水和你爱吃的小面包，待会你想直接回家补觉还是路边喝碗热粥，全按你舒服的来。」',
    difficulty: 'gentle',
  },

  // =========================================================================
  // 13. 通用 6 维可套用场景（支撑任意用户导入书籍与书城分类场景入口）
  // =========================================================================
  {
    id: 'sc-gen-empathy-comfort',
    dimension: 'empathy',
    interestIds: ['empathy', 'emotion'],
    tag: '先接情绪再谈办法',
    role: '方案被临时推翻的沮丧好友',
    promptLine1: '朋友连熬三晚的方案被客户一句话推翻，发语音向你大吐苦水。',
    promptLine2: '忍住立刻给建议的冲动，先复述感受让对方被稳稳接住。',
    openingLine:
      '我真的快崩溃了，熬了三个大夜改出来的版本，人家看都没细看就说方向不对！',
    practiceGoal: '先命名并共情对方的委屈与疲惫，征询意愿后再讨论对策',
    sampleExpression:
      '练习示范（非原书引文）：「连熬三个大夜的心血被一句话打回，换谁都又委屈又冒火。先深呼吸喝口温水，你现在想先痛快吐槽一会儿，还是等气顺了咱俩一起看怎么改最省力？」',
    difficulty: 'gentle',
  },
  {
    id: 'sc-gen-expression-align',
    dimension: 'expression',
    interestIds: ['workplace', 'confidence'],
    tag: '一分钟结构化同步',
    role: '时间紧凑的项目协作方',
    promptLine1: '多方碰头会只有一分钟轮到你同步进展和所需支持。',
    promptLine2: '用「现状结论 + 风险卡点 + 明确协助请求」三句说完。',
    openingLine:
      '时间紧，你用一分钟直接说一下你这边当前状态和需要谁配合吧。',
    practiceGoal: '精炼去除冗余铺垫，句尾清晰落到责任人与截止时间',
    sampleExpression:
      '练习示范（非原书引文）：「整体进度正常，预计周三提测。目前唯一卡点是测试账号权限还没批下来，麻烦运维同学今天下班前帮忙开通，开通后我们明天上午就能完成联调。」',
    difficulty: 'realistic',
  },
  {
    id: 'sc-gen-cognition-deescalate',
    dimension: 'cognition',
    interestIds: ['emotion', 'workplace'],
    tag: '事实与猜测分离',
    role: '群里突然撤回消息的合作同事',
    promptLine1: '对方在工作群发了条长消息又秒撤回，随后一直没说话。',
    promptLine2: '列出中性假设稳住自己，私聊时用轻松开放的话自然确认。',
    openingLine:
      '哈哈不好意思刚才打错字了，正好也想找你对一下明天会议的议程。',
    practiceGoal: '不被猜测牵着走，用松弛友善的态度直接对齐事实',
    sampleExpression:
      '练习示范（非原书引文）：「没事没事，我也经常手滑！明天议程我刚整理好一版初稿，发你瞄一眼，有需要补充或调整顺序的地方随时告诉我。」',
    difficulty: 'gentle',
  },
  {
    id: 'sc-gen-sunshine-bounceback',
    dimension: 'sunshine',
    interestIds: ['emotion', 'confidence'],
    tag: '可控归因与情绪回弹',
    role: '关心你近况的老朋友',
    promptLine1: '这周连续遇到两件不顺的小事，感觉整个人有点丧气。',
    promptLine2: '把挫折限定在局部可控范围，同时看见一件已经做对的小亮光。',
    openingLine:
      '听你声音有点累，这周是不是遇到啥糟心事了？跟我说说呗。',
    practiceGoal: '诚实表达累意但不全盘否定自己，找到一个明天的微调小步',
    sampleExpression:
      '练习示范（非原书引文）：「这两天确实有点卡顿，方案返工了一次心里挺憋屈。不过静下来看，主要是前期需求没书面确认；好在客户对视觉方向挺满意，明天我先补一页确认单就能顺很多。」',
    difficulty: 'gentle',
  },
  {
    id: 'sc-gen-charm-invite',
    dimension: 'charm',
    interestIds: ['social', 'intimacy'],
    tag: '具体赞美与低压力邀约',
    role: '聊得颇投缘的新朋友',
    promptLine1: '你们刚发现彼此都喜欢独立书店和手冲咖啡，想顺势约一次线下见面。',
    promptLine2: '用具体细节夸赞 + 轻松明确邀约 + 体面退出台阶，真诚不施压。',
    openingLine:
      '哈哈没想到你也去过那家巷子里的旧书店，老板挑书的眼光确实很绝！',
    practiceGoal: '给出清晰轻量的见面画面，并大方保留对方说不的轻松空间',
    sampleExpression:
      '练习示范（非原书引文）：「听你聊书的角度好有意思！这周六下午附近正好有个小众插画市集，旁边那家手冲也不错，要是有空一起去逛一小时？要是周末想在家补觉也完全没关系哈。」',
    difficulty: 'gentle',
  },
  {
    id: 'sc-gen-care-gentle-check',
    dimension: 'care',
    interestIds: ['intimacy', 'social'],
    bookTitleKeywords: [],
    tag: '记挂细节的轻盈关心',
    role: '上周刚换新环境有点紧张的好友',
    promptLine1: '你记得朋友今天是入职新公司的第一天，晚上想发句关心。',
    promptLine2: '像微风一样温暖不打扰，既让对方感到被惦记，又不强迫秒回。',
    openingLine:
      '刚走出新公司大楼，第一天认识了好多新面孔，脑子嗡嗡的哈哈。',
    practiceGoal: '精准接住对方的新鲜感与疲惫感，给予轻松陪伴',
    sampleExpression:
      '练习示范（非原书引文）：「新环境第一天信息量肯定超大，能稳稳撑下来就已经很棒啦！今晚早点吃顿顺口的饭放空一下，不急着回我，等周末缓过劲儿来听你讲新趣事。」',
    difficulty: 'gentle',
  },

  // =========================================================================
  // 14. v5.2 扩充多场景生活/职场/亲密/社交/成长通用模板池（每维度 >= 6 个通用场景）
  // =========================================================================
  // --- empathy (+5) ---
  {
    id: 'sc-gen-empathy-deadline-conflict',
    dimension: 'empathy',
    interestIds: ['workplace', 'empathy'],
    tag: '高压排期里的温和对齐',
    role: '因排期紧绷而语气焦躁的研发同事',
    promptLine1: '上线前两天需求又微调，对方在工位旁忍不住提高音量抱怨。',
    promptLine2: '先接住对方承受的工期压力，再把焦点拉回可拆分的优先级。',
    openingLine:
      '这都第几次改字段了？你们提一句很简单，我这边今晚又得通宵！',
    practiceGoal: '不被对方焦躁带偏，先共情压力再共同协商最小可行方案',
    sampleExpression:
      '练习示范（非原书引文）：「听得出来这两天反复返工确实让你特别消耗，临上线还要加改动谁都会上火。我们先别全接，把最核心的那个字段拿出来看，其余的我去帮着往后排期，你看行吗？」',
    difficulty: 'realistic',
  },
  {
    id: 'sc-gen-empathy-family-worry',
    dimension: 'empathy',
    interestIds: ['intimacy', 'empathy'],
    tag: '听懂唠叨背后的牵挂',
    role: '因为担心你而反复唠叨的母亲',
    promptLine1: '电话里妈妈又反复提醒你别熬夜、早点成家或换个稳定工作。',
    promptLine2: '先回应藏在叮嘱里的关心，再平静清晰地分享你的近况和节奏。',
    openingLine:
      '我听说你们那行最近加班可狠了，你一个人住可得按时吃饭，别老熬夜听见没？',
    practiceGoal: '用温和承接替代不耐烦顶嘴，让长辈安心同时守住自主节奏',
    sampleExpression:
      '练习示范（非原书引文）：「妈，我知道您是心疼我怕我累坏了。其实这周忙完项目我就打算调休两天，冰箱里也买了水果和鸡蛋，我照顾着自己呢，您别太挂心啦。」',
    difficulty: 'gentle',
  },
  {
    id: 'sc-gen-empathy-client-complaint',
    dimension: 'empathy',
    interestIds: ['workplace', 'negotiation', 'empathy'],
    tag: '稳住情绪化解客户不满',
    role: '对交付细节不满的甲方对接人',
    promptLine1: '对方发现活动物料有两处排版偏差，打电话来语气非常强硬。',
    promptLine2: '先承担核对疏漏并理解对方对活动的重视，再给明确补救时间表。',
    openingLine:
      '明天上午就要摆场了，现在才发现主视觉字号偏小，你们到底有没有认真校对？',
    practiceGoal: '不推诿辩解，先安抚对方焦虑并给出立即可落地的修复节点',
    sampleExpression:
      '练习示范（非原书引文）：「确实是我们终校不够细，临近开场出这种岔子换谁都着急，非常抱歉让您跟着操心。我已联系印厂加急重出一版，今晚九点前发您实拍确认，明早八点前送到现场。」',
    difficulty: 'challenging',
  },
  {
    id: 'sc-gen-empathy-friend-jealousy',
    dimension: 'empathy',
    interestIds: ['social', 'emotion', 'empathy'],
    tag: '接住老友的失落与酸意',
    role: '最近升职失利而话里带刺的老友',
    promptLine1: '你刚分享了一个小好消息，对方却冷冷回了一句“还是你运气好”。',
    promptLine2: '不过度自证或翻脸，温和觉察对方近期的失落并给彼此体面台阶。',
    openingLine:
      '行啊，还是你一直顺风顺水运气好，哪像我折腾半年最后还是陪跑。',
    practiceGoal: '听出带刺话背后的委屈，用真诚倾听化解微妙隔阂',
    sampleExpression:
      '练习示范（非原书引文）：「听你这么说，你这半年为了晋升攒了那么多劲儿结果落空，心里肯定憋着好大一股委屈。不聊我这点了，走，今晚我请客，你好好跟我倒倒苦水。」',
    difficulty: 'realistic',
  },
  {
    id: 'sc-gen-empathy-service-mistake',
    dimension: 'empathy',
    interestIds: ['social', 'empathy'],
    tag: '礼貌而清晰地反馈疏漏',
    role: '高峰期送错菜且手忙脚乱的餐厅店员',
    promptLine1: '周末饭点店里爆满，店员把你的忌口菜端错了，看起来非常紧张。',
    promptLine2: '既不委屈自己吞下错单，也不迁怒指责，给对方温和而明确的要求。',
    openingLine:
      '哎呀实在不好意思！刚刚后厨单子太多我看岔了，这盘已经上桌了我马上……',
    practiceGoal: '在维护自身权益的同时保持善意体谅，高效解决问题',
    sampleExpression:
      '练习示范（非原书引文）：「没事，我看你们今天确实忙坏了。不过我对花生有点过敏，这盘辛苦麻烦您帮我撤下去重做一份不放花生的，大概多久能好呀？我不着急，您慢点。」',
    difficulty: 'gentle',
  },

  // --- expression (+5) ---
  {
    id: 'sc-gen-expression-upward-risk',
    dimension: 'expression',
    interestIds: ['workplace', 'confidence'],
    tag: '坏消息的向上结构化汇报',
    role: '刚听说项目可能延期的直属领导',
    promptLine1: '关键外部依赖延迟两天，你需要主动向主管同步风险而非临期暴雷。',
    promptLine2: '按「风险结论 + 影响边界 + 两套备选方案」30 秒清晰汇报。',
    openingLine:
      '听说上游接口要晚两天？你直接说现在影响多大、咱们怎么兜底。',
    practiceGoal: '带着判断和备选方案向上对齐，把被动挨批变成主动共决',
    sampleExpression:
      '练习示范（非原书引文）：「结论是联调会晚两天，但不影响核心主流程下周上线。我准备了两个方案：A 是先用 Mock 数据把前端验收跑完，整体只顺延半天；B 是把非核心统计模块拆到二期。我倾向方案 A，您看可以吗？」',
    difficulty: 'challenging',
  },
  {
    id: 'sc-gen-expression-interview-story',
    dimension: 'expression',
    interestIds: ['workplace', 'confidence'],
    tag: 'STAR 结构讲清挫折与成长',
    role: '追问你过往失败项目的面试官',
    promptLine1: '面试官让你讲一个曾经搞砸或未达预期的项目经历。',
    promptLine2: '不甩锅也不自贬，用「背景目标 → 关键失误 → 复盘沉淀」稳健作答。',
    openingLine:
      '你简历上亮点挺多，不如聊一件你做砸了或者最遗憾的项目经历吧。',
    practiceGoal: '用清晰因果逻辑展现复盘能力与承担意识，化短板为加分项',
    sampleExpression:
      '练习示范（非原书引文）：「去年负责一次拉新活动时，我前期只盯功能上线没做灰度压测，导致首小时加载变慢流失了约一成流量。当晚我先降级图片稳住转化，事后把上线前压测清单固化进团队 SOP，之后三次大促都零故障通过。」',
    difficulty: 'realistic',
  },
  {
    id: 'sc-gen-expression-cross-team-ask',
    dimension: 'expression',
    interestIds: ['workplace', 'negotiation'],
    tag: '跨部门请求支持的清晰话术',
    role: '手头排期很满不太想接活的设计同学',
    promptLine1: '你需要设计团队在两天内帮忙补两张核心配图，对方日程很紧。',
    promptLine2: '先说清这件事的价值与最小工作量，让对方一眼看懂怎么轻松配合。',
    openingLine:
      '我这周大促专题排得满满当当的，临时插需求真的很难腾出手啊。',
    practiceGoal: '把模糊请求拆成具体低成本动作，并用共同目标换取配合意愿',
    sampleExpression:
      '练习示范（非原书引文）：「知道你这周大促任务最重，我绝不给你加整套活。这两张图我已把文案和旧模板对齐好，只需要套用现有主视觉微调两个标题，大约二十分钟；如果明天中午前能出稿，咱们周报里的联动转化数据就能一起带上。」',
    difficulty: 'realistic',
  },
  {
    id: 'sc-gen-expression-family-plan',
    dimension: 'expression',
    interestIds: ['intimacy', 'empathy'],
    tag: '三步收拢家庭出游分歧',
    role: '对假期安排意见不一的家人群代表',
    promptLine1: '小长假有人想自驾看海，有人嫌累只想在家休息，群里聊得越来越散。',
    promptLine2: '先概括各方核心诉求，再给出折中方案让大家轻松做选择题。',
    openingLine:
      '商量半天了，爸妈嫌远、你姐想拍照，咱到底去哪儿啊？你拿个主意吧！',
    practiceGoal: '在多方意见里提炼共识，用二选一收口避免无休止拉扯',
    sampleExpression:
      '练习示范（非原书引文）：「大家其实就两个重点：爸妈不想舟车劳顿，姐想换个风景拍照。我挑了两个车程一小时内的方案：一是去近郊温泉民宿住一晚，轻松又能拍湖景；二是当天去植物园野餐晚上回家睡。咱们投票选一个？」',
    difficulty: 'gentle',
  },
  {
    id: 'sc-gen-expression-salon-share',
    dimension: 'expression',
    interestIds: ['social', 'confidence'],
    tag: '两分钟有记忆点的即兴分享',
    role: '邀请你做收尾感想的读书会主持',
    promptLine1: '线下读书会尾声，主持人突然递过话筒请你用一两分钟分享最大收获。',
    promptLine2: '只抓「1 个触动金句 + 1 个生活小故事 + 1 句行动小计划」，简洁有力。',
    openingLine:
      '刚才看你记了不少笔记，最后两分钟不如请你跟大家分享一下今天最有感触的一点吧！',
    practiceGoal: '不贪多求全，用单点聚焦加真实生活切片讲出自然感染力',
    sampleExpression:
      '练习示范（非原书引文）：「今天最戳我的一句话是“把评判翻译成请求”。上周我还因为室友没倒垃圾生闷气，听完今天讨论才发现我从没好好说过具体希望怎么分工。回去我打算先用一句轻松商量替代冷脸，也算把今天读的书用进生活里。」',
    difficulty: 'gentle',
  },

  // --- cognition (+5) ---
  {
    id: 'sc-gen-cognition-decision-tradeoff',
    dimension: 'cognition',
    interestIds: ['emotion', 'workplace'],
    tag: '跳出二元焦虑做决策拆解',
    role: '纠结要不要跳槽转行的挚友',
    promptLine1: '朋友在稳定但停滞的现职与高风险新机会之间反复内耗了一个月。',
    promptLine2: '帮对方区分最坏情况与可逆成本，把模糊恐惧变成可验证的小步骤。',
    openingLine:
      '不跳吧怕温水煮青蛙，跳了吧又怕试用期过不了，每天想得头都大了。',
    practiceGoal: '用最小验证实验与最坏情景具象化，打破空转焦虑',
    sampleExpression:
      '练习示范（非原书引文）：「两个选项光在脑子里转确实越想越慌。咱们先落地测一下：最坏情况如果你真不适应，积蓄够撑几个月？另外这两周先约两个目标行业的人喝杯咖啡聊聊真实日常，拿到一手信息再拍板会踏实很多。」',
    difficulty: 'realistic',
  },
  {
    id: 'sc-gen-cognition-rumor-check',
    dimension: 'cognition',
    interestIds: ['workplace', 'emotion'],
    tag: '识破情绪传染回归一手事实',
    role: '茶水间传小道消息说要裁员的同事',
    promptLine1: '同事神神秘秘告诉你“听说下月部门要缩编”，搞得你心里发慌。',
    promptLine2: '礼貌接话但不跟着放大恐慌，区分传闻、证据与自己可控的准备。',
    openingLine:
      '我刚听隔壁组说公司下季度要缩预算，搞不好要优化一批人，你说咱俩是不是得慌了？',
    practiceGoal: '不被未经证实的恐慌裹挟，保持冷静核实与底线准备',
    sampleExpression:
      '练习示范（非原书引文）：「这种风声听着确实让人心里一紧。不过眼下还没看到正式通知，咱们先别自己吓自己；一方面把手里核心项目的产出整理清楚，另一方面下周一对一时顺便向主管了解一下季度目标，心里更有数。」',
    difficulty: 'realistic',
  },
  {
    id: 'sc-gen-cognition-sunk-cost',
    dimension: 'cognition',
    interestIds: ['negotiation', 'workplace'],
    tag: '跳出沉没成本理性止损',
    role: '不甘心放弃持续亏损副业的合伙人',
    promptLine1: '你们合做的小项目连续四个月亏损，对方却因为前期投了钱想继续加码。',
    promptLine2: '承认彼此前期的心血，再从未来三个月的投入产出比引导客观复盘。',
    openingLine:
      '前期都砸了这么多时间和预算进去了，现在停掉岂不是全打水漂了？再投一笔试试吧！',
    practiceGoal: '把已经花掉的成本与未来增量收益分开算账，温和推动理性决策',
    sampleExpression:
      '练习示范（非原书引文）：「我知道咱俩这半年熬了不少夜，真要停确实特别不甘心。但换个角度想，如果今天是从零开始，咱们还会把这笔钱投进当前这个模式吗？要不设个两周止损指标，达不到就果断转向，保住剩下的本钱。」',
    difficulty: 'challenging',
  },
  {
    id: 'sc-gen-cognition-perfection-stuck',
    dimension: 'cognition',
    interestIds: ['workplace', 'confidence'],
    tag: '用最小版本打破完美主义拖延',
    role: '迟迟不敢发布初版作品的搭档',
    promptLine1: '搭档反复打磨细节已经拖延两周，总觉得“还不够完美，发出去会丢人”。',
    promptLine2: '肯定对方对品质的追求，同时用小范围试水降低心理门槛。',
    openingLine:
      '总觉得逻辑还有点粗糙、配色也不够高级，再给我一周磨一磨再发吧。',
    practiceGoal: '把“一次做到满分”切换为“先拿到真实反馈再迭代”的认知框架',
    sampleExpression:
      '练习示范（非原书引文）：「你对细节的审美把关其实已经比市面上八成作品强了。要不咱们别当成最终发布会，先拿当前版本发给五个熟人做内测，收集三天真实反馈，比咱俩闭门猜一周要精准得多。」',
    difficulty: 'gentle',
  },
  {
    id: 'sc-gen-cognition-habit-slip',
    dimension: 'cognition',
    interestIds: ['emotion', 'social'],
    tag: '打破全有或全无的断更自责',
    role: '打卡断更三天后想彻底放弃的运动搭子',
    promptLine1: '朋友因为出差断了三天健身打卡，觉得“破戒了算了不练了”。',
    promptLine2: '帮对方拆解“断一次等于全失败”的认知陷阱，用五分钟低门槛重启。',
    openingLine:
      '唉，出差这三天一分钟没练，连续打卡记录断了，瞬间没动力了，干脆躺平算了。',
    practiceGoal: '用连续成长视角替代完美打卡执念，温和拉回行动节奏',
    sampleExpression:
      '练习示范（非原书引文）：「出差连轴转歇三天太正常了，前面练的二十多天底子都在身上，才不会因为断三天就清零呢！今晚别逼自己跑五公里，换上鞋下楼慢走十分钟就算重新接上，我陪你一起。」',
    difficulty: 'gentle',
  },

  // --- sunshine (+5) ---
  {
    id: 'sc-gen-sunshine-weekend-boundary',
    dimension: 'sunshine',
    interestIds: ['workplace', 'confidence'],
    tag: '不内疚地守住周末休息边界',
    role: '周末发消息让你顺手改非紧急文档的主管',
    promptLine1: '周六下午你正陪家人休息，主管发来一份下周三才用的资料让你先改改。',
    promptLine2: '态度积极专业但不委屈自己，清晰确认截止时间并给出周一处理承诺。',
    openingLine:
      '小李周末在忙吗？下周三汇报的这份背景资料你方便先帮我顺一下格式发我吗？',
    practiceGoal: '区分真紧急与伪紧急，用清晰排期守住个人休息时间且不显得顶撞',
    sampleExpression:
      '练习示范（非原书引文）：「收到老板！我刚确认了一下这份材料周三汇报用，我今天正好在外面陪家人没带电脑。我周一早上九点到公司第一时间优先把格式顺完，十点半前发您审阅，您看节奏来得及吗？」',
    difficulty: 'challenging',
  },
  {
    id: 'sc-gen-sunshine-unwanted-advice',
    dimension: 'sunshine',
    interestIds: ['intimacy', 'confidence'],
    tag: '轻松化解饭局上的越界说教',
    role: '聚餐时对你的职业选择指手画脚的长辈',
    promptLine1: '亲戚聚会上有位长辈当众说你现在的工作“不够体面，早该考编”。',
    promptLine2: '不争辩对错也不赔笑讨好，用笃定而幽默的一句话稳稳收住话题。',
    openingLine:
      '我说你别在私企折腾了，趁年轻赶紧考个稳当单位，不然过几年你准后悔！',
    practiceGoal: '做到课题分离，既维持饭桌体面又守住自我选择权',
    sampleExpression:
      '练习示范（非原书引文）：「谢谢叔惦记我，您说的稳当确实有道理。不过我这两年在现在这行攒了不少成长，自己干着挺顺手也挺踏实的，路是我自己选的，好坏我都心里有数。来，先趁热夹菜！」',
    difficulty: 'realistic',
  },
  {
    id: 'sc-gen-sunshine-mistake-own',
    dimension: 'sunshine',
    interestIds: ['workplace', 'emotion'],
    tag: '坦然认错不陷入自我羞耻',
    role: '指出你报表中一处口径错误的财务同事',
    promptLine1: '对方在邮件和群里指出你提交的数据口径漏算了一项折扣。',
    promptLine2: '把“事情做错了”和“我这个人不行”剥离，干脆致谢、速改并同步结果。',
    openingLine:
      '刚才核对你发来的月度表，华东区那栏好像漏扣了满减折扣，麻烦确认一下哦。',
    practiceGoal: '大方接住指正、快速修正，用松弛担当赢得更高信任',
    sampleExpression:
      '练习示范（非原书引文）：「太感谢你火眼金睛帮我揪出来了！刚才核了一下确实是我导表时漏勾了折扣列。我现在立刻重算，二十分钟内把修正版发群里并标红改动处，幸好没影响后面汇总。」',
    difficulty: 'realistic',
  },
  {
    id: 'sc-gen-sunshine-social-recharge',
    dimension: 'sunshine',
    interestIds: ['social', 'emotion'],
    tag: '坦诚表达社交电量不足',
    role: '连约三天局让你很疲惫的热情朋友',
    promptLine1: '你这周已经连着聚了两次，好友又热情拉你今晚去新开的桌游吧通宵。',
    promptLine2: '不编蹩脚借口，真诚告诉对方你很喜欢聚会但今晚需要独处充电。',
    openingLine:
      '今晚八点东区新开那家桌游吧走起呀！人齐了就差你一个，必须来！',
    practiceGoal: '用真实自我照顾替代勉强赴约，同时让朋友感受到你的珍视',
    sampleExpression:
      '练习示范（非原书引文）：「这家店我早就种草了，听着太诱人啦！不过我这周连赶两场局，今天社交电量真的见底了，今晚想在家窝着放空充个电。你们先替我探路，下周末满血了咱们再约一局！」',
    difficulty: 'gentle',
  },
  {
    id: 'sc-gen-sunshine-new-challenge',
    dimension: 'sunshine',
    interestIds: ['workplace', 'confidence'],
    tag: '接住机会不因自卑临阵退缩',
    role: '邀请你牵头陌生新项目的部门经理',
    promptLine1: '经理看中你的细心，想让你带队一个你从未完整做过的新模块。',
    promptLine2: '不因为怕做不好而直接推辞，坦诚说出擅长点与需要的支持资源。',
    openingLine:
      '下季度这个新客户落地项目，我觉得你挺合适来牵头的，你自己怎么看？',
    practiceGoal: '克服冒充者心态，自信承接挑战同时清晰对齐所需助力',
    sampleExpression:
      '练习示范（非原书引文）：「谢谢您信任我，这个机会我挺想接住的！拆解流程和跨组推进我有经验，唯一偏陌生的是前期报价评估，如果启动第一周能请老张带我过一遍框架，我有信心把整个项目稳稳跑通。」',
    difficulty: 'realistic',
  },

  // --- charm (+5) ---
  {
    id: 'sc-gen-charm-elevator-chat',
    dimension: 'charm',
    interestIds: ['social', 'workplace'],
    tag: '三十秒电梯里的松弛寒暄',
    role: '同乘电梯有点眼熟的隔壁组同事',
    promptLine1: '午休后在电梯里遇到经常打照面但没怎么聊过的邻组同事，空气略安静。',
    promptLine2: '用眼前轻松小细节自然开口，不查户口也不尴尬冷场。',
    openingLine:
      '（对方冲你礼貌微笑点点头，手里拿着一杯新出的季节限定饮品）',
    practiceGoal: '借助当下共同小细节轻松破冰，留下温暖好感',
    sampleExpression:
      '练习示范（非原书引文）：「嗨，我看楼下那家新出的桂花拿铁排好长队，这杯喝起来甜不甜呀？我刚才路过纠结了半天没敢点哈哈。」',
    difficulty: 'gentle',
  },
  {
    id: 'sc-gen-charm-networking-event',
    dimension: 'charm',
    interestIds: ['social', 'confidence'],
    tag: '沙龙茶歇自然结识同频伙伴',
    role: '行业沙龙茶歇时独自喝咖啡的嘉宾',
    promptLine1: '你很欣赏这位嘉宾刚才台上分享的一个观点，茶歇时想上前认识一下。',
    promptLine2: '用「具体记忆点赞美 + 轻巧开放提问」开场，真诚不讨好。',
    openingLine:
      '你好，刚才听得还习惯吗？今天会场空调开得有点足哈哈。',
    practiceGoal: '展现认真倾听带来的质感赞美，让交流自然顺畅展开',
    sampleExpression:
      '练习示范（非原书引文）：「您好！刚才您台上提到“小团队先做减法再谈增长”那个案例特别戳我，我们团队上个月正好踩过类似的坑。好奇您当时是怎么说服业务方砍掉那两个非核心功能的呀？」',
    difficulty: 'realistic',
  },
  {
    id: 'sc-gen-charm-price-negotiate',
    dimension: 'charm',
    interestIds: ['negotiation', 'workplace'],
    tag: '不卑不亢守住价值与报价',
    role: '想让你再降三成预算的潜在客户',
    promptLine1: '对方认可你的方案质量，但反复拿“竞品便宜很多”来压低你的报价。',
    promptLine2: '先肯定对方控预算的合理性，再用价值锚点与范围调整替代硬降价。',
    openingLine:
      '你们方案挺好的，就是价格比另一家贵了快三成，能再让个两三万咱就签。',
    practiceGoal: '避免直接打折贬值，通过拆解交付价值与选项组合实现双赢',
    sampleExpression:
      '练习示范（非原书引文）：「理解您这边对预算把控很严谨，每一分都得花在刀刃上。我们报价高出的部分主要是包含了上线后三个月的专项调优；如果您希望把首期预算压下来，我们可以先把调优拆成可选项，核心交付质量一点不打折，您看这样更合适吗？」',
    difficulty: 'challenging',
  },
  {
    id: 'sc-gen-charm-reconnect-oldfriend',
    dimension: 'charm',
    interestIds: ['social', 'intimacy'],
    tag: '自然重启久未联系的旧友对话',
    role: '两年没聊突然点赞你朋友圈的大学同学',
    promptLine1: '你发了张老城巷子的照片，两年没联系的好友点赞评论说“好怀念”。',
    promptLine2: '顺着共同记忆自然接球，温暖不突兀、不给对方社交压力。',
    openingLine:
      '天呐居然是以前学校后门那条街！好久没见了，你最近还在这边发展吗？',
    practiceGoal: '用轻松叙旧与共同回忆自然升温，重拾松弛连接',
    sampleExpression:
      '练习示范（非原书引文）：「哈哈果然一眼就认出来啦！我前阵子刚好路过，连当年那家炸串摊居然还在。我还在城东这边晃悠，你现在忙什么呢？哪天要是有空顺路，咱找家小馆子叙叙旧呀。」',
    difficulty: 'gentle',
  },
  {
    id: 'sc-gen-charm-awkward-silence',
    dimension: 'charm',
    interestIds: ['social', 'empathy'],
    tag: '轻巧圆场化解饭桌冷场',
    role: '刚说错一句冷笑话陷入尴尬沉默的新朋友',
    promptLine1: '朋友聚餐时有位新朋友开了个没人接上的玩笑，空气突然凝固三秒。',
    promptLine2: '顺手接住话题并温柔转场，帮对方体面下台阶。',
    openingLine:
      '呃……哈哈好像这个梗只有我们北方人听得懂，算了算了大家快吃菜。',
    practiceGoal: '用幽默承接与自然抛球化解尴尬，展现高情商亲和力',
    sampleExpression:
      '练习示范（非原书引文）：「哈哈我懂了！你那个反应慢半拍的语气还真挺有画面感的，只是我刚才光顾着盯这盘糖醋排骨没跟上节奏。对了，你们老家过年还有什么特别好玩的家常梗呀？」',
    difficulty: 'realistic',
  },

  // --- care (+5) ---
  {
    id: 'sc-gen-care-sick-partner',
    dimension: 'care',
    interestIds: ['intimacy', 'empathy'],
    tag: '不带说教的温柔照料',
    role: '感冒发烧却逞强说没事的伴侣',
    promptLine1: '对方明明嗓子哑得说不出话、额头发烫，还硬撑着回工作消息。',
    promptLine2: '不数落“早叫你多穿点”，用轻柔陪伴让对方安心放下逞强。',
    openingLine:
      '咳咳……真没事，就是有点着凉，我把这封邮件回完就去睡，别管我啦。',
    practiceGoal: '收起责备式关心，用具体细致的温柔接住对方的脆弱',
    sampleExpression:
      '练习示范（非原书引文）：「听你这嗓子我都跟着心疼，别硬扛啦。温水和退烧贴我都放床头了，你回完这句就把手机交给我，今晚晚饭和家务全包在我身上，你安安心心蒙头睡一觉。」',
    difficulty: 'gentle',
  },
  {
    id: 'sc-gen-care-parent-aging',
    dimension: 'care',
    interestIds: ['intimacy', 'empathy'],
    tag: '耐心教长辈而不显不耐烦',
    role: '不太会用新手机又怕麻烦你的父亲',
    promptLine1: '爸爸第三次问你微信怎么发定位，说完又小声嘀咕“老了真笨，老耽误你”。',
    promptLine2: '稳稳安抚长辈的自尊，把步骤拆小并笑着鼓励，不露一丝烦躁。',
    openingLine:
      '哎呀刚才你教过一遍我又忘了点哪个加号，年纪大了脑子不中用，算了不发了。',
    practiceGoal: '保护长辈体面，用轻松耐心让陪伴充满安全感',
    sampleExpression:
      '练习示范（非原书引文）：「爸这哪是您的问题，现在软件按钮藏得太深，我换新版本也得找半天呢！来，我给您画个三步大字小纸条贴手机壳后面，咱们一起按一遍，保准下次一秒就找到。」',
    difficulty: 'gentle',
  },
  {
    id: 'sc-gen-care-busy-reassure',
    dimension: 'care',
    interestIds: ['intimacy', 'emotion'],
    tag: '忙碌期的及时安抚与补偿约定',
    role: '因你连加三天班而闷闷不乐的伴侣',
    promptLine1: '你连续三天深夜回家，伴侣嘴上说“理解你忙”，眼神却明显落寞。',
    promptLine2: '主动看见对方的委屈与体谅，用明确可期待的小约定给出安全感。',
    openingLine:
      '没事，你工作要紧，饭在锅里热着呢，我先去洗漱了。',
    practiceGoal: '不把对方的懂事当理所当然，主动回应情感需求并兑现陪伴',
    sampleExpression:
      '练习示范（非原书引文）：「谢谢你这几天一直默默体谅我，还总给我留热饭，其实我自己也很愧疚没顾上陪你。明晚收尾后这周末我完全空出来了，周六去吃你念叨好久那家火锅再看场电影，好不好？」',
    difficulty: 'realistic',
  },
  {
    id: 'sc-gen-care-money-talk',
    dimension: 'care',
    interestIds: ['intimacy', 'negotiation'],
    tag: '在消费观分歧里护住亲密感',
    role: '对大额家庭开支意见不同的伴侣',
    promptLine1: '一方想趁促销升级家电提升生活品质，另一方担心近期储蓄不够想省着花。',
    promptLine2: '不给对方贴“乱花钱”或“抠门”标签，先对齐共同安全感再定折中预算。',
    openingLine:
      '我觉得那台旧机器还能用两年没必要换，现在大环境不好，多留点存款心里才踏实啊。',
    practiceGoal: '看见消费分歧背后的共同目标，用透明预算达成温暖共识',
    sampleExpression:
      '练习示范（非原书引文）：「我明白你是想咱们手里多留点应急钱，这样遇到事心里有底，我特别认可这份踏实。我这边主要是看每天洗碗太占精力，要不咱俩今晚一起对一下季度预算，留足安全存款后再看有没有空间选一款性价比高的？」',
    difficulty: 'challenging',
  },
  {
    id: 'sc-gen-care-roommate-warmth',
    dimension: 'care',
    interestIds: ['social', 'empathy'],
    tag: '给低谷好友留出不打扰的暖意',
    role: '刚被主管批评完垂头丧气回家的合租好友',
    promptLine1: '室友一进门就把包甩在沙发上长叹一口气，看起来既委屈又累。',
    promptLine2: '不急着追问细节或讲职场大道理，递出温和陪伴并把节奏交给对方。',
    openingLine:
      '唉，今天在会上被劈头盖脸说了一通，感觉自己干啥都不对，真想辞职算了。',
    practiceGoal: '用松弛温暖的在场感托住对方情绪，不施压、不评判',
    sampleExpression:
      '练习示范（非原书引文）：「当众被说一通换谁心里都堵得慌，今天辛苦你扛下来了。我刚煮了点梨汤给你倒了一杯，你要是想骂两句出出气我随时当树洞；要是只想静静放空刷会儿剧，我也绝不打扰你。」',
    difficulty: 'gentle',
  },

  // =========================================================================
  // 08 投资理财（08-investing）专属沟通实战情景 — 5 场景
  // =========================================================================
  {
    id: 'sc-invest-partner-risk-boundary',
    dimension: 'cognition',
    categoryId: '08-investing',
    interestIds: ['intimacy', 'negotiation', 'emotion'],
    tag: '对齐家庭理财风险边界',
    role: '想把大半积蓄投入高波动板块的伴侣',
    promptLine1: '伴侣看到近期热门板块大涨，想把家庭应急存款也拿去加仓搏高收益。',
    promptLine2: '不直接否定对方的赚钱心意，先对齐家庭底线安全垫，再商定可承受的仓位上限。',
    openingLine:
      '你看最近这波行情涨得多猛，钱放银行贬值太可惜了，要不把那笔备用金也先投进去赚一笔？',
    practiceGoal: '将投资分歧转化为共同的风险预算协议，稳住安全垫并留出理性探索空间',
    sampleExpression:
      '练习示范（非原书引文）：「我知道你是想让咱们家资产跑赢通胀、过得更有底气，这点我很认同。不过那笔钱是留给突发状况的安全垫，动了我会睡不踏实；要不咱们先锁死六个月生活费不动，多余资金里划出两成作为高波动仓位，亏赚都在承受范围内，你看行吗？」',
    difficulty: 'realistic',
  },
  {
    id: 'sc-invest-reject-high-yield-sales',
    dimension: 'cognition',
    categoryId: '08-investing',
    interestIds: ['confidence', 'negotiation', 'empathy'],
    tag: '拒绝高收益理财推销与焦虑话术',
    role: '用“最后一天额度”催单的理财推销顾问',
    promptLine1: '对方反复强调“年化保底高收益、今天不买就错过窗口”，不断制造踏空焦虑。',
    promptLine2: '不被稀缺话术牵着走，温和而坚定地表明决策节奏与不懂不投原则。',
    openingLine:
      '这款产品额度今晚六点就截单了，好多老客户都在抢，你要是不抓紧定下来，回头可就真买不到了！',
    practiceGoal: '拆解焦虑营销施压，用清晰个人原则礼貌结束推销对话',
    sampleExpression:
      '练习示范（非原书引文）：「谢谢你专门提醒我额度情况。不过我给自己定了个铁规矩：凡是当天必须拍板、且还没看清底层风险和流动性条款的产品一律不投。这次额度就先留给其他客户吧，我自己回去做完功课再决定。」',
    difficulty: 'gentle',
  },
  {
    id: 'sc-invest-calm-drawdown-review',
    dimension: 'cognition',
    categoryId: '08-investing',
    interestIds: ['emotion', 'intimacy', 'empathy'],
    tag: '冷静复盘回撤而不互相指责',
    role: '因基金和股票回撤焦虑抱怨的家人',
    promptLine1: '近期市场回调导致账户浮亏，家人看着绿色数字情绪上头，忍不住开始翻旧账埋怨。',
    promptLine2: '先接住亏钱带来的心疼与不安，把对话从“怪谁当初买”转向“按纪律客观复盘”。',
    openingLine:
      '你看今天又跌了这么多，早说别碰这些波动大的，现在套牢了怎么办，全是听你当初说长期持有！',
    practiceGoal: '先共情损失厌恶情绪，再把注意力拉回资产配置逻辑与后续应对方案',
    sampleExpression:
      '练习示范（非原书引文）：「看着账户绿了一片确实挺让人心疼、心里发慌的，换谁都不好受。当初一起定这笔钱时咱们也是奔着三年以上闲钱去配的，现在先别急着互相怪罪，今晚咱们把持仓明细摊开看看：哪些只是正常波动、哪些超出当初风险底线，按规则一步步调，好吗？」',
    difficulty: 'challenging',
  },
  {
    id: 'sc-invest-parent-anti-scam',
    dimension: 'cognition',
    categoryId: '08-investing',
    interestIds: ['intimacy', 'empathy', 'confidence'],
    tag: '跟父母沟通稳健配置与防骗',
    role: '轻信熟人“高息保本内部项目”的长辈',
    promptLine1: '父母听亲戚推荐了一个月息极高、号称稳赚不赔的项目，正准备把养老定期取出来转过去。',
    promptLine2: '不居高临下指责“你们老上当”，顺着保护养老钱的共同心愿引导核验风险。',
    openingLine:
      '人家张阿姨已经领了三个月分红了，哪会骗咱们？我也是想多赚点利息，以后少给你添负担啊！',
    practiceGoal: '尊重长辈自尊与善意，用温和提问和核验步骤守住养老本金安全',
    sampleExpression:
      '练习示范（非原书引文）：「爸妈，我特别感动你们总想着替我分担、把养老钱打理得更好。正因为这是你们攒了一辈子的辛苦钱，咱更得把底查清再动。凡是高息又承诺稳赚的项目，前几期分红往往最让人放松警惕，咱们先缓三天，我陪您查查正规金融牌照和银行托管信息，真靠谱咱再考虑，好不好？」',
    difficulty: 'challenging',
  },
  {
    id: 'sc-invest-friend-no-fomo-loan',
    dimension: 'cognition',
    categoryId: '08-investing',
    interestIds: ['social', 'confidence', 'negotiation'],
    tag: '拒绝好友跟风炒股与借钱投资',
    role: '拉你凑钱一起上杠杆炒热门股的好友',
    promptLine1: '好朋友信誓旦旦说有内幕消息，既鼓动你一起追高，又想跟你周转一笔钱加杠杆。',
    promptLine2: '守住不借钱炒股、不盲目跟风的边界，同时保住彼此体面与友情。',
    openingLine:
      '哥们这回真稳，消息特别准，你手头要是有闲钱赶紧跟我一块冲，或者先借我五万周转两周，赚了分你三成！',
    practiceGoal: '清晰区分友情与投资风险边界，不因面子妥协或说教对方',
    sampleExpression:
      '练习示范（非原书引文）：「谢谢你有什么好机会都想着我。不过我在钱上有两条一直守着的底线：一是不碰自己看不懂的短线和杠杆，二是跟好朋友之间绝不掺和投资借贷，怕万一行情波动伤了咱俩感情。这波行情我就不跟了，借钱加仓也实在帮不上忙，你操作时也一定注意控制仓位啊。」',
    difficulty: 'realistic',
  },
] as const;

export interface ScenarioBookDescriptor {
  source?: KnowledgeSource;
  title: string;
  dimension: Dimension;
  chapterTitle?: string;
  /** 可选书源/书架原始分类 ID（如 '08-investing'），优先匹配该分类专属情景 */
  categoryId?: string | null;
  /** 可选用户兴趣标签（用于温和加权匹配更贴近个人偏好的默认情景） */
  userInterests?: readonly string[];
}

const discussionStarters = [
  ['读书会的朋友', '这一节里，有哪句话让你停下来想了想？', '说说原句的意思，再讲你自己的看法。', '我读到这里时想起了……因为……', 'gentle'],
  ['第一次接触这个话题的同学', '能给我举个例子吗？', '把文中的一个细节讲成听得懂的小故事。', '比如我们平时……这就和文中说的……很像。', 'gentle'],
  ['一起做笔记的同伴', '我漏记了什么重要细节吗？', '先说重点，再给出能支持它的原文细节。', '我还记下了……这能解释为什么……', 'realistic'],
  ['喜欢追问的听众', '你是从哪儿看出来的？', '指出依据，区分作者的意思和你的推测。', '原文里提到……我由此推测……', 'challenging'],
  ['读书小组的主持人', '如果只能带走一个想法，你会选什么？', '说清选择，再邀请对方说说不同看法。', '我会选……因为……你怎么看？', 'realistic'],
] as const;

function discussionScenarios(dimension: Dimension): DialogueScenarioTemplate[] {
  return discussionStarters.map(([role, openingLine, promptLine2, sampleExpression, difficulty], i) => ({
    id: 'discussion-' + i, role, dimension, difficulty, sampleExpression, openingLine,
    tag: '读书会', promptLine1: openingLine, promptLine2, interestIds: [],
    practiceGoal: '以本节的一个具体细节为依据，在读书会中与对方交换看法。',
  }));
}

export function firstBookExercise(book: ScenarioBookDescriptor, recent: readonly string[] = []) {
  const top = getScenariosForBook(book)[0];
  if (top?.id.startsWith('discussion-')) {
    return pickReadingExercise('recall', book.dimension, recent);
  }
  return top ?? null;
}

export interface ChapterMethodCardLike {
  title?: string | null;
  summary?: string | null;
  mantra?: string | null;
  coreMechanism?: string | null;
  commonPitfall?: string | null;
  exampleDialogue?: string | null;
  lifeCase?: string | null;
}

const GENERIC_NON_METHOD_TITLE_REGEX =
  /^(?:目录|序言|前言|自序|译者序|推荐序|致谢|后记|附录|版权|版权信息|封面|扉页|简介|内容简介|作者简介|导读)$/;

const GENERIC_PLACEHOLDER_METHOD_REGEX =
  /^(?:暂无|待补充|无|略|通用练习|自由对话|围绕本节|请结合本章|暂无具体口诀|本书核心内容|本节核心要点|通用情景练习)/;

/**
 * 判断当前章节/知识卡片是否包含具体可练的方法、口诀、避坑或示范要点（而非纯通用占位文本或目录/序言）。
 * 供前端与依据引擎诚实标注「通用情景练习」还是「本节方法演练」。
 */
export function hasDirectChapterMethod(
  card: ChapterMethodCardLike | null | undefined
): boolean {
  if (!card) return false;
  const cleanTitle = card.title?.trim() ?? '';
  const strippedTitle = cleanTitle
    .replace(/^第[零一二三四五六七八九十百千万0-9]+[章节回篇部分卷]\s*[·:：\-—]?\s*/, '')
    .trim();
  const normTitle = normalizeMatchText(cleanTitle);

  if (
    strippedTitle &&
    GENERIC_NON_METHOD_TITLE_REGEX.test(strippedTitle) &&
    !card.commonPitfall?.trim() &&
    !card.coreMechanism?.trim() &&
    !card.exampleDialogue?.trim()
  ) {
    return false;
  }

  const isSubstantiveField = (
    raw: string | null | undefined,
    minLen: number
  ): boolean => {
    const cleaned = raw?.trim() ?? '';
    if (cleaned.length < minLen) return false;
    if (GENERIC_PLACEHOLDER_METHOD_REGEX.test(cleaned)) return false;
    const normVal = normalizeMatchText(cleaned);
    if (normVal.length < minLen) return false;
    if (
      normTitle.length >= 2 &&
      (normVal === normTitle ||
        (normVal.includes(normTitle) && normVal.length <= normTitle.length + 4))
    ) {
      return false;
    }
    return true;
  };

  if (
    card.mantra?.trim() &&
    !isMantraRedundantWithTitle(cleanTitle, card.mantra) &&
    card.mantra.trim().length >= 6
  ) {
    return true;
  }
  if (isSubstantiveField(card.coreMechanism, 14)) return true;
  if (isSubstantiveField(card.commonPitfall, 12)) return true;
  if (isSubstantiveField(card.exampleDialogue, 12)) return true;
  if (isSubstantiveField(card.summary, 18)) return true;
  if (isSubstantiveField(card.lifeCase, 16)) return true;

  return false;
}

function normalizeMatchText(text: string): string {
  return text.trim().toLowerCase().replace(/[《》「」『』·\s]/g, '');
}

/** FNV-1a 32 位确定性稳定哈希，用于 520+ 本书默认情景的均匀分散挑选 */
function hashStringStable(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

const GENERIC_BOOK_TITLE_BIGRAMS = new Set([
  '如何',
  '怎样',
  '怎么',
  '学会',
  '沟通',
  '表达',
  '说话',
  '聊天',
  '对话',
  '情绪',
  '心理',
  '关系',
  '职场',
  '成长',
  '思维',
  '思考',
  '管理',
  '人生',
  '自己',
  '艺术',
  '力量',
  '方法',
  '技巧',
  '法则',
  '原则',
  '指南',
  '手册',
  '教程',
  '全书',
  '大全',
  '实践',
  '修炼',
  '智慧',
  '高情',
  '情商',
  '社交',
  '影响',
]);

function computeChapterMatchScore(
  scenario: DialogueScenarioTemplate,
  chapterTitle?: string
): number {
  const cleanChapter = chapterTitle?.trim() ?? '';
  if (!cleanChapter) return 0;
  const targetHaystack =
    `${scenario.tag} ${scenario.role} ${scenario.practiceGoal} ${scenario.promptLine1} ${scenario.promptLine2}`.toLowerCase();
  const strippedChapter = cleanChapter
    .replace(/^第[零一二三四五六七八九十百千万0-9]+[章节回篇部分卷]\s*[·:：\-—]?\s*/, '')
    .trim();
  if (!strippedChapter) return 0;

  let score = 0;
  const zhOnly = strippedChapter.replace(/[^一-龥]/g, '');
  const seenBigrams = new Set<string>();
  for (let i = 0; i <= zhOnly.length - 2; i += 1) {
    const bigram = zhOnly.slice(i, i + 2);
    if (seenBigrams.has(bigram)) continue;
    seenBigrams.add(bigram);
    if (targetHaystack.includes(bigram)) {
      score += 2;
    }
  }
  const alphaTokens = strippedChapter.match(/[A-Za-z]{2,}/g) ?? [];
  for (const token of alphaTokens) {
    if (targetHaystack.includes(token.toLowerCase())) {
      score += 3;
    }
  }
  return Math.min(score, 12);
}

function computeBookTitleTopicScore(
  scenario: DialogueScenarioTemplate,
  bookTitle?: string
): number {
  const cleanTitle = bookTitle?.trim() ?? '';
  if (!cleanTitle) return 0;
  const targetHaystack =
    `${scenario.tag} ${scenario.role} ${scenario.practiceGoal} ${scenario.promptLine1} ${scenario.promptLine2}`.toLowerCase();
  const zhOnly = cleanTitle.replace(/[^一-龥]/g, '');
  const seenBigrams = new Set<string>();
  let score = 0;
  for (let i = 0; i <= zhOnly.length - 2; i += 1) {
    const bigram = zhOnly.slice(i, i + 2);
    if (seenBigrams.has(bigram) || GENERIC_BOOK_TITLE_BIGRAMS.has(bigram)) {
      continue;
    }
    seenBigrams.add(bigram);
    if (targetHaystack.includes(bigram)) {
      score += 2;
    }
  }
  return Math.min(score, 6);
}

function computeInterestScore(
  scenario: DialogueScenarioTemplate,
  userInterests?: readonly string[]
): number {
  if (!userInterests || userInterests.length === 0) return 0;
  const interestSet = new Set(
    userInterests.map((id) => id.trim().toLowerCase()).filter(Boolean)
  );
  if (interestSet.size === 0) return 0;
  let score = 0;
  for (const iid of scenario.interestIds) {
    if (interestSet.has(iid)) {
      score += 2;
    }
  }
  return Math.min(score, 4);
}

/**
 * 获取指定书目最匹配的情景对话模板列表：
 * - 优先命中绑定书名关键词（bookTitleKeywords）的专属场景；
 * - 综合利用书名稳定哈希 + 章节/书名关键词匹配 + 用户兴趣标签（userInterests） + 维度（dimension）
 *   进行确定性分散排序，彻底消除数百本书集中撞向同一个默认场景（索引 0）的问题；
 * - 任意导入书均可获得至少 14 个同维度多角色、多难度的真实生活/职场/亲密/社交情景。
 */
export function getScenariosForBook(
  book: ScenarioBookDescriptor
): DialogueScenarioTemplate[] {
  const normalizedBookTitle = normalizeMatchText(book.title);
  const normalizedChapterTitle = normalizeMatchText(book.chapterTitle ?? '');
  const normalizedCategoryId = book.categoryId?.trim().toLowerCase() ?? '';
  const bookHashSeed = normalizedCategoryId
    ? `${normalizedBookTitle}|${book.dimension}|${normalizedCategoryId}|${normalizedChapterTitle}`
    : `${normalizedBookTitle}|${book.dimension}|${normalizedChapterTitle}`;

  const bookSpecific = DIALOGUE_SCENARIOS.filter((scenario) => {
    if (!scenario.bookTitleKeywords || scenario.bookTitleKeywords.length === 0) {
      return false;
    }
    return scenario.bookTitleKeywords.some((kw) => {
      const normalizedKw = normalizeMatchText(kw);
      return (
        normalizedKw.length > 0 &&
        (normalizedBookTitle.includes(normalizedKw) ||
          (normalizedBookTitle.length >= 3 && normalizedKw.includes(normalizedBookTitle)))
      );
    });
  });

  // 最高优先级细分分类专属情景（如 '08-investing' 投资理财，绝不混入心理学/职场泛模板）
  const categorySpecific = normalizedCategoryId
    ? DIALOGUE_SCENARIOS.filter(
        (scenario) =>
          scenario.categoryId?.trim().toLowerCase() === normalizedCategoryId
      )
    : [];

  if (categorySpecific.length > 0) {
    const dedicatedSeen = new Set<string>();
    const dedicatedPool: DialogueScenarioTemplate[] = [];
    for (const scenario of [...bookSpecific, ...categorySpecific]) {
      if (!dedicatedSeen.has(scenario.id)) {
        dedicatedSeen.add(scenario.id);
        dedicatedPool.push(scenario);
      }
    }
    const bookSpecificIdSet = new Set(bookSpecific.map((s) => s.id));
    const scoredDedicated = dedicatedPool.map((scenario) => {
      const isDirectBookMatch = bookSpecificIdSet.has(scenario.id);
      const chapterScore = computeChapterMatchScore(scenario, book.chapterTitle);
      const titleTopicScore = computeBookTitleTopicScore(scenario, book.title);
      const interestScore = computeInterestScore(scenario, book.userInterests);
      const semanticTier =
        (isDirectBookMatch ? 200 : 100) +
        chapterScore +
        titleTopicScore +
        interestScore;
      const tieHash = hashStringStable(`${bookHashSeed}#${scenario.id}`);
      return {
        scenario,
        semanticTier,
        tieHash,
      };
    });
    scoredDedicated.sort((a, b) => {
      if (b.semanticTier !== a.semanticTier) {
        return b.semanticTier - a.semanticTier;
      }
      return a.tieHash - b.tieHash;
    });
    return scoredDedicated.map((entry) => entry.scenario);
  }

  // An uploaded text may be about any subject. Interests and a guessed
  // communication dimension do not establish a link to a fictional scene.
  if (book.source === 'user' && bookSpecific.length < 4) {
    return [...bookSpecific, ...discussionScenarios(book.dimension)];
  }

  if (bookSpecific.length >= 4) {
    const indexed = bookSpecific.map((scenario, idx) => ({
      scenario,
      idx,
      score:
        computeChapterMatchScore(scenario, book.chapterTitle) +
        computeInterestScore(scenario, book.userInterests),
      tieHash: hashStringStable(`${bookHashSeed}#${scenario.id}`),
    }));
    indexed.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (book.chapterTitle?.trim() || (book.userInterests?.length ?? 0) > 0) {
        return a.idx - b.idx;
      }
      return a.idx - b.idx;
    });
    return indexed.map((entry) => entry.scenario);
  }

  const seen = new Set(bookSpecific.map((s) => s.id));
  const sameDimension = DIALOGUE_SCENARIOS.filter((scenario) => {
    if (scenario.dimension !== book.dimension || seen.has(scenario.id)) {
      return false;
    }
    // 带有专属细分分类 ID（如 '08-investing'）的情景不混入其他普通同维度书目
    if (
      scenario.categoryId &&
      scenario.categoryId.trim().toLowerCase() !== normalizedCategoryId
    ) {
      return false;
    }
    return true;
  });
  const pool = [...bookSpecific, ...sameDimension];

  const scored = pool.map((scenario) => {
    const isDirectBookMatch = seen.has(scenario.id);
    const chapterScore = computeChapterMatchScore(scenario, book.chapterTitle);
    const titleTopicScore = computeBookTitleTopicScore(scenario, book.title);
    const interestScore = computeInterestScore(scenario, book.userInterests);
    // 语义相关性只在有明确命中时生效；相同分数层按书名+章节+场景 ID 的稳定哈希均匀分散
    const semanticTier =
      (isDirectBookMatch ? 100 : 0) +
      chapterScore +
      titleTopicScore +
      interestScore;
    const tieHash = hashStringStable(`${bookHashSeed}#${scenario.id}`);
    return {
      scenario,
      semanticTier,
      tieHash,
    };
  });

  scored.sort((a, b) => {
    if (b.semanticTier !== a.semanticTier) {
      return b.semanticTier - a.semanticTier;
    }
    return a.tieHash - b.tieHash;
  });

  return scored.map((entry) => entry.scenario);
}

/**
 * 同一本书内「换一个情景」纯函数：
 * - 严格锁定在当前书目（getScenariosForBook(book)）内，绝不切到其他书籍！
 * - 自动过滤 currentScenarioId 与 recentScenarioIds，优先选择不同角色与难度；
 * - 若所有场景都已轮过一遍，则按最久未出现（LRU）顺序轮换，且尽可能避开当前场景。
 */
export function pickNextScenarioForBook(
  book: ScenarioBookDescriptor,
  recentScenarioIds: readonly string[],
  currentScenarioId?: string | null
): DialogueScenarioTemplate {
  const candidates = getScenariosForBook(book);
  if (candidates.length === 0) {
    return DIALOGUE_SCENARIOS[0]!;
  }
  if (candidates.length === 1) {
    return candidates[0]!;
  }

  const cleanCurrentId = currentScenarioId?.trim() || null;
  const currentScenario = cleanCurrentId
    ? candidates.find((s) => s.id === cleanCurrentId) ?? null
    : null;
  const recentSet = new Set(
    recentScenarioIds.map((id) => id.trim()).filter((id) => id.length > 0)
  );
  if (cleanCurrentId) {
    recentSet.add(cleanCurrentId);
  }

  // 1. 优先从近期未出现过的候选场景中选择，且优先挑选与当前角色/难度不同的场景
  const freshCandidates = candidates.filter((s) => !recentSet.has(s.id));
  if (freshCandidates.length > 0) {
    if (currentScenario) {
      const differentRoleAndDiff = freshCandidates.find(
        (s) =>
          s.role !== currentScenario.role &&
          s.difficulty !== currentScenario.difficulty
      );
      if (differentRoleAndDiff) return differentRoleAndDiff;

      const differentRole = freshCandidates.find(
        (s) => s.role !== currentScenario.role
      );
      if (differentRole) return differentRole;
    }
    return freshCandidates[0]!;
  }

  // 2. 全部都已轮过一遍：按最近出现位置越早越优先（LRU），并严格避开 currentScenarioId
  const nonCurrent = candidates.filter((s) => s.id !== cleanCurrentId);
  const pool = nonCurrent.length > 0 ? nonCurrent : candidates;

  const rankedByRecency = pool.map((scenario, idx) => {
    const lastIdx = recentScenarioIds.lastIndexOf(scenario.id);
    return { scenario, idx, lastIdx };
  });
  rankedByRecency.sort((a, b) => {
    if (a.lastIdx !== b.lastIdx) return a.lastIdx - b.lastIdx;
    return a.idx - b.idx;
  });

  return rankedByRecency[0]!.scenario;
}

/**
 * 供「书城」分类页「从一个场景开始」直接调用：
 * 按能力维度返回多角色、多难度的精选实战场景列表（支持可选 limit）。
 */
export function getScenariosForCategory(
  categoryDimension: Dimension,
  limit?: number
): DialogueScenarioTemplate[] {
  const matched = DIALOGUE_SCENARIOS.filter(
    (scenario) => scenario.dimension === categoryDimension
  );
  if (matched.length === 0) {
    return [];
  }

  // 按不同书籍/通用标签交错排列，避免前几张全来自同一本书
  const buckets = new Map<string, DialogueScenarioTemplate[]>();
  for (const scenario of matched) {
    const key = scenario.bookTitleKeywords?.[0] || '__general__';
    const list = buckets.get(key) ?? [];
    list.push(scenario);
    buckets.set(key, list);
  }

  const interleaved: DialogueScenarioTemplate[] = [];
  const bucketLists = Array.from(buckets.values());
  let round = 0;
  let pushed = true;
  while (pushed) {
    pushed = false;
    for (const list of bucketLists) {
      if (round < list.length) {
        interleaved.push(list[round]!);
        pushed = true;
      }
    }
    round += 1;
  }

  if (limit === undefined) {
    return interleaved;
  }
  const safeLimit = Math.max(0, Math.floor(limit));
  return interleaved.slice(0, safeLimit);
}

/**
 * 根据用户所选兴趣对书城/书架书目做温和的相关性排序推荐（纯函数，不修改原数组，也绝不自动切换用户当前在读书籍）：
 * - 未选择兴趣时严格保持原序；
 * - 同分时保持原输入顺序（稳定排序）。
 */
export function rankBooksByInterests<
  T extends {
    title: string;
    author?: string;
    dimension: Dimension;
    categoryId?: string;
  },
>(books: readonly T[], interestIds: readonly string[]): T[] {
  if (books.length <= 1 || interestIds.length === 0) {
    return [...books];
  }

  const interestSet = new Set(
    interestIds.map((id) => id.trim().toLowerCase()).filter(Boolean)
  );
  const activeInterests = USER_INTEREST_OPTIONS.filter((opt) =>
    interestSet.has(opt.id)
  );
  if (activeInterests.length === 0) {
    return [...books];
  }

  const scored = books.map((book, index) => {
    const titleNorm = normalizeMatchText(book.title);
    const searchText = [
      book.title,
      book.author ?? '',
      book.categoryId ?? '',
    ]
      .join(' ')
      .toLowerCase();

    let score = 0;

    for (const interest of activeInterests) {
      const dimRank = interest.dimensions.indexOf(book.dimension);
      if (dimRank === 0) {
        score += 5;
      } else if (dimRank > 0) {
        score += 3;
      }

      let kwScore = 0;
      for (const kw of interest.keywords) {
        const kwLower = kw.toLowerCase();
        if (searchText.includes(kwLower)) {
          // 精准书名命中权重更高
          kwScore += titleNorm.includes(normalizeMatchText(kw)) ? 6 : 3;
        }
      }
      score += Math.min(kwScore, 9);
    }

    // 若该书在情景库中绑定的场景覆盖了用户兴趣，给予温和加分
    const matchedScenarioInterest = DIALOGUE_SCENARIOS.some((scenario) => {
      if (!scenario.bookTitleKeywords || scenario.bookTitleKeywords.length === 0) {
        return false;
      }
      const matchesBook = scenario.bookTitleKeywords.some((kw) => {
        const normalizedKw = normalizeMatchText(kw);
        return (
          normalizedKw.length > 0 &&
          (titleNorm.includes(normalizedKw) || normalizedKw.includes(titleNorm))
        );
      });
      if (!matchesBook) return false;
      return scenario.interestIds.some((iid) => interestSet.has(iid));
    });
    if (matchedScenarioInterest) {
      score += 2;
    }

    return { book, index, score };
  });

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.index - b.index;
  });

  return scored.map((entry) => entry.book);
}
