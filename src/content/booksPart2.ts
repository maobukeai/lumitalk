/**
 * 晴语（LumiTalk）v3.0 — 「成长图书馆」内置精选图书（Part 2：第 7–12 本）
 * 涵盖 6 本精选图书 × 4 章 × 4 知识点 = 96 条原创实战知识点。
 * 严格保留原有 6 张锚定知识卡（kb-8, kb-10, kb-3, kb-11, kb-5, kb-12）的核心原文，
 * 零 React / RN / IO 依赖，纯 TypeScript 数据模块。
 */

import type { Dimension } from './knowledgeBase';

export interface CuratedBookChapterMetaPart2 {
  id: string;
  index: number;
  title: string;
  summary: string;
  practiceScenario: string;
}

export interface CuratedBookDefinitionPart2 {
  id: string;
  title: string;
  author: string;
  subtitle: string;
  dimension: Dimension;
  categoryLabel: string;
  coverColor: string;
  coverAccent: string;
  recommendedOrder: number;
  chapters: readonly CuratedBookChapterMetaPart2[];
}

export interface CuratedBookKnowledgeItemPart2 {
  id: string;
  dimension: Dimension;
  source: 'builtin';
  sourceLabel: string;
  bookId: string;
  bookTitle: string;
  bookAuthor: string;
  bookCoverColor: string;
  chapterId: string;
  chapterIndex: number;
  chapterTitle: string;
  sectionIndex: number;
  sectionTitle: string;
  title: string;
  summary: string;
  coreMechanism: string;
  lifeCase: string;
  commonPitfall: string;
  mantra: string;
  exampleDialogue: string;
  xpReward: 8;
}

export const CURATED_BOOKS_PART2: readonly CuratedBookDefinitionPart2[] = [
  {
    id: 'book-impromptu',
    title: '即兴演讲',
    author: '晴语原创精读 · 致敬朱迪思·汉弗莱',
    subtitle: '突然被点名也不慌，3 秒稳住气场、出口成章的即兴表达课',
    dimension: 'expression',
    categoryLabel: '口才表达',
    coverColor: '#2E7D6B',
    coverAccent: '#DDF2EC',
    recommendedOrder: 7,
    chapters: [
      {
        id: 'book-impromptu-ch-1',
        index: 1,
        title: '第一章 · 稳住声音与开场气场',
        summary: '开口前先用呼吸、停顿与稳定声线抢回节奏，不慌就已经赢了一半。',
        practiceScenario:
          '周一部门例会尾声，总监突然看向你说：“小周，刚才聊的新人带教方案，你平时一线接触最多，顺便分享两分钟你的看法吧。”全桌十双眼睛瞬间转过来，请你用稳重从容的节奏接住这个点名发言。',
      },
      {
        id: 'book-impromptu-ch-2',
        index: 2,
        title: '第二章 · 秒级搭出清晰骨架',
        summary: '用时间轴、三段式和决策框架，让没打草稿的话听起来照样条理分明。',
        practiceScenario:
          '跨部门项目复盘会上，主持人临时邀请你用一分钟总结这半个月的推进进度和下一步打算，你手头没有 PPT。请你直接套用清晰结构，条理分明地说出过去、现在与下一步。',
      },
      {
        id: 'book-impromptu-ch-3',
        index: 3,
        title: '第三章 · 故事画面与临场连接',
        summary: '从眼前现场顺手取材，用具体感官画面和类比瞬间抓住所有人注意力。',
        practiceScenario:
          '团队聚餐气氛正好，同事起哄让你作为老成员代表大家举杯说两句感谢新伙伴的话，你完全没提前准备词。请你结合今晚的现场氛围，说一段温暖有画面感的即兴祝酒词。',
      },
      {
        id: 'book-impromptu-ch-4',
        index: 4,
        title: '第四章 · 临场救场与余韵收尾',
        summary: '忘词、被打断或被尖锐追问都能体面稳住，最后用有力短句留下深刻余韵。',
        practiceScenario:
          '你在项目分享里刚讲完核心方案，一位资历很深的同事当场打断追问：“你这想法听着挺好，但执行成本这么高，落地不了怎么办？”请你冷静接招，并给出一句稳妥有力的收尾。',
      },
    ],
  },
  {
    id: 'book-cognitive',
    title: '认知觉醒',
    author: '晴语原创精读 · 致敬周岭',
    subtitle: '看清大脑本能与情绪惯性，用元认知告别内耗、稳步成长',
    dimension: 'cognition',
    categoryLabel: '心理学',
    coverColor: '#5B5F8D',
    coverAccent: '#E7E8F5',
    recommendedOrder: 8,
    chapters: [
      {
        id: 'book-cognitive-ch-1',
        index: 1,
        title: '第一章 · 读懂三重大脑与认知偏误',
        summary: '停止用本能猜测吓唬自己，在情绪上头前给理智脑留出十秒刹车空间。',
        practiceScenario:
          '你花了半天写完合作提案发给搭档，对方半小时后只回了一个“嗯，先放这儿吧”。你心里瞬间有点冒火，觉得对方在敷衍你。现在请你用多假设思维和理性视角，对自己说一段降温独白并决定怎么回复。',
      },
      {
        id: 'book-cognitive-ch-2',
        index: 2,
        title: '第二章 · 唤醒元认知与内在觉察',
        summary: '学会像旁观者一样看见自己的焦虑和旧脚本，从被情绪牵着走变成掌舵人。',
        practiceScenario:
          '周五晚上你本来计划早睡，却因为担心下周汇报出丑，在床上越刷手机越焦虑。请用元认知的旁观视角，大声说出你此刻觉察到的情绪、触发点，以及今晚最轻巧的一步行动。',
      },
      {
        id: 'book-cognitive-ch-3',
        index: 3,
        title: '第三章 · 专注力与深度学习闭环',
        summary: '切断精神内耗，站在舒适区边缘练习，用能讲给外行听懂的输出倒逼真成长。',
        practiceScenario:
          '好友问你最近看沟通书有什么收获，却又怕你讲太学术听不进去。请你挑一个最近学到的实用小技巧，用费曼表达法在 45 秒内讲成大白话，并举一个明天就能用的例子。',
      },
      {
        id: 'book-cognitive-ch-4',
        index: 4,
        title: '第四章 · 微习惯复利与行动力',
        summary: '把宏大目标缩成两分钟就能点火的微动作，接纳偶尔断档，靠复利悄悄蜕变。',
        practiceScenario:
          '你原本打算每天练习语音表达十分钟，结果忙了三天直接断卡，心里涌起“反正我都坚持不住，干脆算了”的念头。请用微习惯和长期主义视角，给自己做一次温和重启对话。',
      },
    ],
  },
  {
    id: 'book-friends',
    title: '人性的弱点',
    author: '晴语原创精读 · 致敬戴尔·卡耐基',
    subtitle: '顺应人性底层渴望，用真诚善意赢得好感、信任与合作',
    dimension: 'charm',
    categoryLabel: '社交魅力',
    coverColor: '#B84B59',
    coverAccent: '#FAE1E4',
    recommendedOrder: 9,
    chapters: [
      {
        id: 'book-friends-ch-1',
        index: 1,
        title: '第一章 · 破冰好感与看见他人',
        summary: '少批评、记名字、用细腻观察开启轻松互动，让人初次见面就如沐春风。',
        practiceScenario:
          '朋友组的周末桌游局上，你旁边坐着一位刚认识的新朋友林然，他手边放着一本翻得卷边的城市建筑小册子，看起来有点拘谨。请你自然唤出他的名字，用观察加轻巧猜想打开话匣子。',
      },
      {
        id: 'book-friends-ch-2',
        index: 2,
        title: '第二章 · 让对方在对话中闪光',
        summary: '把聚光灯大方让给对方真正热爱的事，用真诚好奇让每一次聊天都意犹未尽。',
        practiceScenario:
          '饭局上新同事提到自己周末刚跑完人生第一场半马，旁边有人随口接了一句“跑步多伤膝盖啊”，气氛一下子有点冷。请你把聚光灯拉回这位同事身上，用真诚欣赏和追问让他重新开心聊起来。',
      },
      {
        id: 'book-friends-ch-3',
        index: 3,
        title: '第三章 · 把争辩变成温和共创',
        summary: '不争一时口舌输赢，从共识出发换位理解，把分歧聊成彼此都舒服的方案。',
        practiceScenario:
          '你和合作同事对活动宣传风格意见完全相反，他坚持要用醒目大红海报，你觉得清爽暖色更有质感，他语气已经有点急了：“反正以前都这么做，改来改去风险太大！”请你避免正面否定，先找共识再引导共创。',
      },
      {
        id: 'book-friends-ch-4',
        index: 4,
        title: '第四章 · 柔化建议与留足体面',
        summary: '先聊自身小失误，用商量提问代替命令，保住对方体面同时推动改变发生。',
        practiceScenario:
          '你带的新人同事发给客户的周报里漏掉了两组关键数据，他现在正坐在一旁略显紧张。请你用“先谈自己当年踩过的坑 + 提问式建议 + 留足面子”的方式，温和地帮他补齐修改。',
      },
    ],
  },
  {
    id: 'book-never-split',
    title: '掌控谈话',
    author: '晴语原创精读 · 致敬克里斯·沃斯',
    subtitle: '用同理心与校准提问化解僵局，在生活与职场谈出双赢结果',
    dimension: 'charm',
    categoryLabel: '社交魅力',
    coverColor: '#9A4658',
    coverAccent: '#F5DFE4',
    recommendedOrder: 10,
    chapters: [
      {
        id: 'book-never-split-ch-1',
        index: 1,
        title: '第一章 · 声音节奏与情绪同频',
        summary: '放慢声线、轻声镜像复述关键尾词并留白，让对方卸下防备主动吐露核心想法。',
        practiceScenario:
          '租房快到期了，房东在电话里语气有点冲地说：“今年周边都涨了，你这间下个月起每个月得加五百，不然我也不好做。”请你放慢声线，先用镜像重复和细节稳住节奏，不急着硬顶。',
      },
      {
        id: 'book-never-split-ch-2',
        index: 2,
        title: '第二章 · 战术共情与负面排雷',
        summary: '抢先说出对方心里的担忧并用情绪标注命名，把对立瞬间转成“你说得对”的同盟感。',
        practiceScenario:
          '项目临时需要延期三天交付，你得向本来就焦急的客户同步这个坏消息，担心对方一听就发火。请你用负面清单排雷加情绪标注开场，先稳住客户情绪再谈解决方案。',
      },
      {
        id: 'book-never-split-ch-3',
        index: 3,
        title: '第三章 · 用“不”与校准提问掌舵',
        summary: '允许对方先说“不”获得掌控感，用“如何、什么”把压力温柔转成共同解题。',
        practiceScenario:
          '周五下午五点，隔壁组同事突然跑来丢给你一项原本不在计划里的紧急数据整理，要求今晚必须交。你手头还有核心版本要发，请你用校准型提问温柔拒绝硬塞，同时探讨可行替代方案。',
      },
      {
        id: 'book-never-split-ch-4',
        index: 4,
        title: '第四章 · 合作式协商与守住边界',
        summary: '善用区间锚定与非金钱筹码创造双赢，并在收尾核实落地细节、守住体面底线。',
        practiceScenario:
          '你在谈一份兼职设计合作，对方非常认可你的作品，但预算比你的心理底价低了 20%。请你结合区间锚定与交付范围微调，温和坚定地谈出一个双方都能接受的合作方案。',
      },
    ],
  },
  {
    id: 'book-intimate',
    title: '亲密关系',
    author: '晴语原创精读 · 致敬罗兰·米勒',
    subtitle: '看懂依恋模式与争吵循环，把消耗彼此的冲突修成更深信任',
    dimension: 'care',
    categoryLabel: '亲密关系',
    coverColor: '#6D7F53',
    coverAccent: '#E7EFE0',
    recommendedOrder: 11,
    chapters: [
      {
        id: 'book-intimate-ch-1',
        index: 1,
        title: '第一章 · 边界安全与依恋觉察',
        summary: '分清课题与依恋习惯，把隐形期待说出口，在亲密与独立之间找到舒服距离。',
        practiceScenario:
          '最近两周伴侣工作特别忙，晚上回家只想戴着耳机打半小时游戏放空，你觉得被冷落了，又怕开口显得自己太黏人。请你把课题分离和显性需求结合起来，温和地和对方聊一聊。',
      },
      {
        id: 'book-intimate-ch-2',
        index: 2,
        title: '第二章 · 打破追逃与脆弱表达',
        summary: '看见争吵背后“一个追、一个躲”的惯性，用坦诚脆弱代替带刺指责与冷战。',
        practiceScenario:
          '因为周末去谁家吃饭的小分歧，伴侣皱着眉转身走进书房关上门，你心里又委屈又生气，差点就想冲过去说“你每次一遇到事就逃避”。请你深吸一口气，换用脆弱表达和“我需要”重新开场。',
      },
      {
        id: 'book-intimate-ch-3',
        index: 3,
        title: '第三章 · 冲突降温与有效修补',
        summary: '情绪过载时启动 20 分钟冷静协议，及时接住示好暗号，吵完一起复盘不翻旧账。',
        practiceScenario:
          '你们俩刚因为家庭开销争得面红耳赤，你感觉自己心跳加快、马上要口不择言了。请你提出一个有安全感的 20 分钟暂停协议，并说明回来后想怎么好好把话说开。',
      },
      {
        id: 'book-intimate-ch-4',
        index: 4,
        title: '第四章 · 日常滋养与长期保鲜',
        summary: '接住日常微小分享，热情共庆对方喜悦，用定期温度检查让感情越走越笃定。',
        practiceScenario:
          '晚饭后你正在回复工作消息，伴侣兴冲冲把手机递过来给你看：“快看，我报的烘焙课居然拿到老师表扬了！”请你放下手头事，给出一段真诚热情、有细节追问的积极建设性回应。',
      },
    ],
  },
  {
    id: 'book-love-languages',
    title: '爱的五种语言',
    author: '晴语原创精读 · 致敬盖瑞·查普曼',
    subtitle: '用对方真正听得懂的方式表达爱与在乎，持续往情感账户存款',
    dimension: 'care',
    categoryLabel: '亲密关系',
    coverColor: '#4E7A62',
    coverAccent: '#E0EFE7',
    recommendedOrder: 12,
    chapters: [
      {
        id: 'book-love-languages-ch-1',
        index: 1,
        title: '第一章 · 读懂主爱语与情感账户',
        summary: '观察对方真正在意的爱意信号，跳出“自我感动式付出”，让每次用心都存进对方心坎。',
        practiceScenario:
          '你逢年过节都会买贵重礼物送给伴侣，可对方最近却低落地说：“其实我宁愿你周末少看两小时手机，陪我去公园走走。”请你接住这个主爱语线索，温暖回应并聊出彼此最吃哪一套。',
      },
      {
        id: 'book-love-languages-ch-2',
        index: 2,
        title: '第二章 · 肯定言词与精心时刻',
        summary: '把感谢和欣赏说到具体细节，放下手机全心陪伴 20 分钟，最能填满内心安全感。',
        practiceScenario:
          '伴侣加班回到家，尽管很累还是顺手把阳台晒干的衣服叠好放进了衣柜。请你用“肯定言词”夸到具体细节，而不是只说一句平淡的“辛苦啦”。',
      },
      {
        id: 'book-love-languages-ch-3',
        index: 3,
        title: '第三章 · 服务行动、礼物与身体接触',
        summary: '用分担琐事、轻量惦记小礼和恰到好处的拥抱，把无声的爱落进日常肌理里。',
        practiceScenario:
          '伴侣这周连续赶项目状态非常紧绷，今晚回到家瘫在沙发上叹气说“脑子快转不动了”。请你结合服务行动和温和身体安抚，设计一句不带压力、能立刻帮对方卸下疲惫的关心话。',
      },
      {
        id: 'book-love-languages-ch-4',
        index: 4,
        title: '第四章 · 分歧期续航与双向滋养',
        summary: '在忙碌和分歧期依然小额存款，直接教对方如何爱自己，也把温暖延伸给父母挚友。',
        practiceScenario:
          '这周你们因为家务分工有点小别扭，气氛略微发闷，偏偏周四对方还要早起出差。请你写一段睡前发给对方或当面说的小额暖心话，在不回避问题的前提下先稳住彼此的爱意底色。',
      },
    ],
  },
];

export const CURATED_KNOWLEDGE_PART2: readonly CuratedBookKnowledgeItemPart2[] = [
  // =========================================================================
  // 第 7 本：《即兴演讲》（book-impromptu）— 16 知识点（含锚定卡 kb-8）
  // =========================================================================
  {
    id: 'kb-8',
    dimension: 'expression',
    source: 'builtin',
    sourceLabel: '内置精华 · 口语韵律',
    bookId: 'book-impromptu',
    bookTitle: '即兴演讲',
    bookAuthor: '晴语原创精读 · 致敬朱迪思·汉弗莱',
    bookCoverColor: '#2E7D6B',
    chapterId: 'book-impromptu-ch-1',
    chapterIndex: 1,
    chapterTitle: '第一章 · 稳住声音与开场气场',
    sectionIndex: 1,
    sectionTitle: '第一章 · 稳住声音与开场气场',
    title: '语速、留白与句尾降调',
    summary: '话好不好听，一半靠内容，另一半靠稳定的呼吸、停顿与收音。',
    coreMechanism:
      '170–190 字/分的语速最容易让听众听清并感到舒服。在核心观点前留 0.5 秒安静停顿、句尾稳住轻轻降调，会传递出从容与笃定；相反，连珠炮语速和句尾习惯性上扬容易让人听出讨好或紧绷感。',
    lifeCase:
      '产品评审会上，林轩原本习惯语速飞快、每句结尾带个“对吧？”，总被质疑底气不足。后来他在抛出核心建议前刻意停顿半秒、句尾稳稳压低收音，哪怕内容完全一样，全场立刻安静下来认真听他讲完。',
    commonPitfall: '害怕冷场而用大量“然后、就是、那个”填满停顿，反而冲淡了重点。',
    mantra: '慢半拍开口，重点前留白，句尾稳稳落地。',
    exampleDialogue: '“我的建议很简单——（停顿半秒）先跑小范围试点，周五看数据再决定。”',
    xpReward: 8,
  },
  {
    id: 'book-impromptu-2',
    dimension: 'expression',
    source: 'builtin',
    sourceLabel: '精读 · 即兴演讲',
    bookId: 'book-impromptu',
    bookTitle: '即兴演讲',
    bookAuthor: '晴语原创精读 · 致敬朱迪思·汉弗莱',
    bookCoverColor: '#2E7D6B',
    chapterId: 'book-impromptu-ch-1',
    chapterIndex: 1,
    chapterTitle: '第一章 · 稳住声音与开场气场',
    sectionIndex: 2,
    sectionTitle: '第一章 · 稳住声音与开场气场',
    title: '三秒停顿稳住场子',
    summary: '被点名别急着抢第一秒开口，用三秒沉静呼吸和微笑先接管全场注意力。',
    coreMechanism:
      '人在紧张时交感神经兴奋，会本能地用“赶紧出声”掩盖不安，结果第一句话往往含糊带口头禅。刻意给自己留 2–3 秒站稳、吸气、眼神轻扫听众，反而会制造专业感与期待感，同时也给大脑腾出抓取核心观点的宝贵窗口。',
    lifeCase:
      '年会抽奖间隙，主持人临时把话筒递给刚拿了季度之星的晓薇请她讲两句。她没急着喊“大家好我很紧张”，而是笑着接过麦、深吸一口气环视台下三秒，等掌声自然落下后才开口，整个人瞬间像排练过一样大方从容。',
    commonPitfall:
      '屁股还没离开椅子就开始说“那个、其实我也没准备什么、我就随便说两句啊”，一开场就把自己的分量卸掉了。',
    mantra: '站稳、吸气、扫视三秒，全场安静再出声。',
    exampleDialogue:
      '（微笑停顿两秒，目光扫过前排）“谢谢主持人的点名。今天能拿到这个奖，我最想分享的是团队里一个让我特别动容的小瞬间。”',
    xpReward: 8,
  },
  {
    id: 'book-impromptu-3',
    dimension: 'expression',
    source: 'builtin',
    sourceLabel: '精读 · 即兴演讲',
    bookId: 'book-impromptu',
    bookTitle: '即兴演讲',
    bookAuthor: '晴语原创精读 · 致敬朱迪思·汉弗莱',
    bookCoverColor: '#2E7D6B',
    chapterId: 'book-impromptu-ch-1',
    chapterIndex: 1,
    chapterTitle: '第一章 · 稳住声音与开场气场',
    sectionIndex: 3,
    sectionTitle: '第一章 · 稳住声音与开场气场',
    title: '被突然点名发言的接球公式',
    summary: '套用“接住上文 + 一句立场 + 两条依据”，五秒内就能把突然点名接得稳稳当当。',
    coreMechanism:
      '突然被点名之所以大脑空白，是因为试图一口气想出完美答案。接球公式把思考切分成三步：先复述或肯定刚才的议题（为自己争取 3 秒组织时间），再亮出清晰的一句话态度，最后挑最熟悉的两点展开，极大降低临场认知负荷。',
    lifeCase:
      '客户对接会中途，对方负责人突然点名让做运营的小陈说说对下月推广节奏的看法。小陈立刻借力前一位同事的话题接球：“刚才张总提到的流量节点特别关键，我的核心判断是把预算集中在第二周，原因有两点……”瞬间赢得满桌点头。',
    commonPitfall:
      '一被点名就说“我还没太想好”或者脱离刚才的讨论东拉西扯，显得既没在听会又缺乏主见。',
    mantra: '先接话茬借三秒，再亮立场补两点。',
    exampleDialogue:
      '“刚才大家讨论的体验痛点我特别有共鸣。我的建议是先把新手引导缩短一半，一方面能立刻减少流失，另一方面研发这周就能上线验证。”',
    xpReward: 8,
  },
  {
    id: 'book-impromptu-4',
    dimension: 'expression',
    source: 'builtin',
    sourceLabel: '精读 · 即兴演讲',
    bookId: 'book-impromptu',
    bookTitle: '即兴演讲',
    bookAuthor: '晴语原创精读 · 致敬朱迪思·汉弗莱',
    bookCoverColor: '#2E7D6B',
    chapterId: 'book-impromptu-ch-1',
    chapterIndex: 1,
    chapterTitle: '第一章 · 稳住声音与开场气场',
    sectionIndex: 4,
    sectionTitle: '第一章 · 稳住声音与开场气场',
    title: '眼神扫视与松弛手势',
    summary: '用“一句看一人”的稳定目光和腰胸区开放手势，让身体先替你传递自信。',
    coreMechanism:
      '听众对可信度的直觉判断高度依赖非语言线索。飘忽的眼神和搓手、抱臂会泄露防御心理；而把一段完整意思讲给某一位听众再柔和切换目光，配合手掌微开的自然手势，能激活镜面神经元，让全场产生被一对一真诚交谈的信任感。',
    lifeCase:
      '以前每次站在白板前汇报，阿凯总低头盯着笔记或者不停按圆珠笔。后来他练习每说完一个要点就把目光稳稳停在左、中、右一位同事眼睛上两秒，双手自然放在胸腹前比划“一、二、三”，同事反馈他整个人松弛又有说服力。',
    commonPitfall:
      '像雷达一样飞快左右乱扫却谁也不看，或者紧张地一直抠手指、转笔，分散听众对核心内容的注意。',
    mantra: '一句看一人，手掌微张不慌乱。',
    exampleDialogue:
      '（双肩放松，目光稳稳落向左侧听众说完第一点，再自然转向中间）“第一点我们先把目标对齐，接下来看看具体落地怎么配合。”',
    xpReward: 8,
  },
  {
    id: 'book-impromptu-5',
    dimension: 'expression',
    source: 'builtin',
    sourceLabel: '精读 · 即兴演讲',
    bookId: 'book-impromptu',
    bookTitle: '即兴演讲',
    bookAuthor: '晴语原创精读 · 致敬朱迪思·汉弗莱',
    bookCoverColor: '#2E7D6B',
    chapterId: 'book-impromptu-ch-2',
    chapterIndex: 2,
    chapterTitle: '第二章 · 秒级搭出清晰骨架',
    sectionIndex: 5,
    sectionTitle: '第二章 · 秒级搭出清晰骨架',
    title: '过去-现在-未来时间轴框架',
    summary: '按“过去做了什么 → 现在状态如何 → 未来怎么走”展开，几乎适配所有临时汇报。',
    coreMechanism:
      '人类大脑对时间线具有天然的叙事理解力。当你没有时间梳理复杂逻辑树时，过去—现在—未来（PPF）时间轴是最省脑力的骨架：它自带起因、进展与展望，既能防止说漏重点，又能让听众听完清晰知道下一步要发生什么。',
    lifeCase:
      '电梯里偶遇分管副总随口问起门店升级项目怎么样了，只有四十秒车程。敏敏立刻套用时间轴：上周完成三家试点调研、这周正在打磨动线方案、下周三出第一版预算请您把关。副总走出电梯时直接夸她汇报抓得真准。',
    commonPitfall:
      '想到哪说到哪，刚说完下周计划又突然插一句上个月遇到的插曲，把听众绕得云里雾里。',
    mantra: '过去铺垫、现在定调、未来给动作。',
    exampleDialogue:
      '“过去两周我们访谈了三十位老客户，现在已经锁定了三个高频需求，下周一会先上线第一版轻改动来跑数据。”',
    xpReward: 8,
  },
  {
    id: 'book-impromptu-6',
    dimension: 'expression',
    source: 'builtin',
    sourceLabel: '精读 · 即兴演讲',
    bookId: 'book-impromptu',
    bookTitle: '即兴演讲',
    bookAuthor: '晴语原创精读 · 致敬朱迪思·汉弗莱',
    bookCoverColor: '#2E7D6B',
    chapterId: 'book-impromptu-ch-2',
    chapterIndex: 2,
    chapterTitle: '第二章 · 秒级搭出清晰骨架',
    sectionIndex: 6,
    sectionTitle: '第二章 · 秒级搭出清晰骨架',
    title: '观点-理由-例证三段式',
    summary: '先给态度，再讲为什么，最后配一个鲜活小事，三十秒就把人说服。',
    coreMechanism:
      '即兴发言最忌讳“全是干巴巴的道理”或“讲完故事却没主题”。观点负责定锚，理由提供理性支撑，例证则把抽象主张翻译成大脑看得见的画面。三步咬合后，即便只有四五句话，听起来依然有血有肉、层次分明。',
    lifeCase:
      '朋友群里讨论端午出游选古镇还是海边，大家吵了半天没结果。思远发了一段语音：先建议去近郊海边，理由是车程短不折腾老人孩子，顺便提起去年去古镇堵在高速两小时的经历，大家听完立刻一致通过。',
    commonPitfall:
      '光喊“我觉得这个方案特别好，大家一定要支持”，既不给原因也不举具体例子，听众很难产生共鸣。',
    mantra: '亮一句观点，给一条硬理，配一个小画面。',
    exampleDialogue:
      '“我建议周会提前发一页纪要。这样大家不用花二十分钟同步背景，上周研发组试过一次，例会直接省了半小时，讨论质量反而更高。”',
    xpReward: 8,
  },
  {
    id: 'book-impromptu-7',
    dimension: 'expression',
    source: 'builtin',
    sourceLabel: '精读 · 即兴演讲',
    bookId: 'book-impromptu',
    bookTitle: '即兴演讲',
    bookAuthor: '晴语原创精读 · 致敬朱迪思·汉弗莱',
    bookCoverColor: '#2E7D6B',
    chapterId: 'book-impromptu-ch-2',
    chapterIndex: 2,
    chapterTitle: '第二章 · 秒级搭出清晰骨架',
    sectionIndex: 7,
    sectionTitle: '第二章 · 秒级搭出清晰骨架',
    title: '问题-方案-收益决策表达',
    summary: '提建议先说清共同痛点，再给低成本解法，最后点出对方能得到的好处。',
    coreMechanism:
      '在职场会议或协作讨论中，人们最关心“这事跟我有什么关系”。直接推销方案容易引发审视甚至排斥；先对齐眼前卡点，再递出具体方案并翻译成省时间、降风险或提效果的可见收益，能让听众从旁观者秒变支持者。',
    lifeCase:
      '跨部门沟通时，设计组总抱怨需求改来改去。子墨在例会上没有发牢骚，而是用“问题-方案-收益”发言：指出反复返工拖慢双方上线，提议开工前加十分钟原型确认，这样下周返工能少一半、大家都能准点下班，产品经理立刻拍板同意。',
    commonPitfall:
      '只顾着抱怨问题有多难受，却不带任何方案，或者只讲自己有多辛苦却不提方案对团队的收益。',
    mantra: '点透痛点，递上解法，算清共同收益。',
    exampleDialogue:
      '“现在工单反复流转，客户等得急咱们也累。如果我们在接单页多加两个必选项，前线一次就能收齐信息，整体响应速度起码能快一倍。”',
    xpReward: 8,
  },
  {
    id: 'book-impromptu-8',
    dimension: 'expression',
    source: 'builtin',
    sourceLabel: '精读 · 即兴演讲',
    bookId: 'book-impromptu',
    bookTitle: '即兴演讲',
    bookAuthor: '晴语原创精读 · 致敬朱迪思·汉弗莱',
    bookCoverColor: '#2E7D6B',
    chapterId: 'book-impromptu-ch-2',
    chapterIndex: 2,
    chapterTitle: '第二章 · 秒级搭出清晰骨架',
    sectionIndex: 8,
    sectionTitle: '第二章 · 秒级搭出清晰骨架',
    title: '一分钟自我介绍记忆点',
    summary: '跳过简历报流水账，用“身份锚点 + 鲜活细节 + 互动邀约”让人一次记住你。',
    coreMechanism:
      '陌生场合里大脑会迅速过滤掉“姓名+岗位+请多关照”的模板信息，却对具体画面和反差感记忆深刻。把枯燥职称翻译成你帮人解决什么问题，加一个有温度的生活小标签，最后抛个轻松话口，能瞬间把自我介绍变成社交名片。',
    lifeCase:
      '行业沙龙破冰环节，前几个人全在念“我叫某某、做供应链五年”。轮到若宁时，她笑着说自己是“帮生鲜水果和高温赛跑的物流协调员”，顺手补一句“平时痴迷探店手冲咖啡，待会儿茶歇欢迎来交换私藏清单”，散场后六个人主动加她微信。',
    commonPitfall:
      '像背简历一样从毕业院校念到岗位职责，语调平直没记忆点，话音刚落大家连你姓什么都忘了。',
    mantra: '说清你能帮什么，留个生活小画面，递个聊天小钩子。',
    exampleDialogue:
      '“大家好我是林川，平时做用户体验研究，说白了就是帮产品听懂大家没说出口的吐槽。业余是个城市骑行爱好者，要是你也爱夜骑，待会儿咱们可以交流路线。”',
    xpReward: 8,
  },
  {
    id: 'book-impromptu-9',
    dimension: 'expression',
    source: 'builtin',
    sourceLabel: '精读 · 即兴演讲',
    bookId: 'book-impromptu',
    bookTitle: '即兴演讲',
    bookAuthor: '晴语原创精读 · 致敬朱迪思·汉弗莱',
    bookCoverColor: '#2E7D6B',
    chapterId: 'book-impromptu-ch-3',
    chapterIndex: 3,
    chapterTitle: '第三章 · 故事画面与临场连接',
    sectionIndex: 9,
    sectionTitle: '第三章 · 故事画面与临场连接',
    title: '感官故事开场抓注意力',
    summary: '别用“今天我想讲三点”干涩开局，直接把听众拉进一个看得见、听得着的瞬间。',
    coreMechanism:
      '神经科学研究表明，抽象概念只激活语言区，而包含时间、声音、表情和动作的微故事会同步点亮听众的感官皮层，让人瞬间放下手机抬头看你。哪怕只有两句话，只要有具体场景和情绪转折，就能把枯燥主题讲得自带光彩。',
    lifeCase:
      '社区公益分享会上，轮到做客服主管的阿琳发言，台下不少人已经在低头看表。她直接开口：“上周暴雨夜九点，热线里传来一位阿姨带着哭腔的喘气声……”短短一句，原本散漫的听众齐刷刷抬起头，全程跟着她的节奏听完。',
    commonPitfall:
      '开头铺垫一大段“各位领导各位同事下午好，非常荣幸能站在这里分享关于服务意识的一点浅见”，十秒就把听众催眠了。',
    mantra: '少讲空泛开场白，先把镜头推进现场瞬间。',
    exampleDialogue:
      '“上周五晚上下班前五分钟，我的电脑突然弹出一条标红报警，办公室里只剩键盘噼里啪啦的声音——就是那次惊险，让我们改掉了整个上线流程。”',
    xpReward: 8,
  },
  {
    id: 'book-impromptu-10',
    dimension: 'expression',
    source: 'builtin',
    sourceLabel: '精读 · 即兴演讲',
    bookId: 'book-impromptu',
    bookTitle: '即兴演讲',
    bookAuthor: '晴语原创精读 · 致敬朱迪思·汉弗莱',
    bookCoverColor: '#2E7D6B',
    chapterId: 'book-impromptu-ch-3',
    chapterIndex: 3,
    chapterTitle: '第三章 · 故事画面与临场连接',
    sectionIndex: 10,
    sectionTitle: '第三章 · 故事画面与临场连接',
    title: '从现场顺手取材的即兴破冰',
    summary: '就地取材聊眼前的天气、茶点、刚才的掌声或前一位发言，立刻显得自然不背稿。',
    coreMechanism:
      '听众最喜欢“此刻专属于我们这一场”的真实感。把眼前的共享体验（比如窗外刚停的雨、桌上的热茶、刚才某个有趣的小插曲）顺手织进开场第一句，能瞬间证明你是真诚在跟活生生的人对话，而不是在复读机式念模板。',
    lifeCase:
      '户外读书会临开场突然飘起小雨，大家手忙脚乱搬椅子进凉亭，气氛略显凌乱。主持人笑着顺势开口：“看来老天爷也怕我们聊太干，特意送来一阵伴奏雨，刚好让咱们坐近一点，聊聊今天这本温暖的书。”全场哈哈大笑，距离一下子拉近。',
    commonPitfall:
      '明明现场刚刚发生了个好玩的小插曲，自己却紧绷着脸硬按脑子里背好的官话开场，显得格格不入。',
    mantra: '眼前的事是最好的开场词，顺手一接就破冰。',
    exampleDialogue:
      '“刚才听大家讨论得这么热烈，我手里这杯茶都忘了喝。顺着刚才李姐提到的那个细节，我也想补一个一线看到的真实情况。”',
    xpReward: 8,
  },
  {
    id: 'book-impromptu-11',
    dimension: 'expression',
    source: 'builtin',
    sourceLabel: '精读 · 即兴演讲',
    bookId: 'book-impromptu',
    bookTitle: '即兴演讲',
    bookAuthor: '晴语原创精读 · 致敬朱迪思·汉弗莱',
    bookCoverColor: '#2E7D6B',
    chapterId: 'book-impromptu-ch-3',
    chapterIndex: 3,
    chapterTitle: '第三章 · 故事画面与临场连接',
    sectionIndex: 11,
    sectionTitle: '第三章 · 故事画面与临场连接',
    title: '聚餐祝酒与临时致谢三步法',
    summary: '用“点名主角 + 一件具体小事 + 真诚祝福”，饭局、婚礼、欢送会开口都得体走心。',
    coreMechanism:
      '临时被叫起来敬酒或致辞，最容易落入“祝大家身体健康万事如意”的空洞套话。加入一件只有你们共同经历过的具体小细节，情感浓度会瞬间拉满；控制在三十秒内举杯收尾，既不抢戏又让人心里暖融融。',
    lifeCase:
      '老同事调去外地分公司，欢送晚宴上大家突然起哄让嘉豪说几句。嘉豪举起茶杯，想起去年自己通宵改方案时老周默默帮他点了份热馄饨，说完这个细节再送上新程祝福，老周眼眶都红了，整桌气氛温暖极了。',
    commonPitfall:
      '一拿起酒杯就长篇大论讲十分钟人生感悟，或者全程干巴巴套用万能吉祥话，毫无个人温度。',
    mantra: '夸人要落具体事，致谢简洁暖人心。',
    exampleDialogue:
      '“这杯我敬老周。去年我刚接手大项目手忙脚乱，是你凌晨两点陪我核对完最后一版表格。祝你去新城市一切顺手，有空随时回来吃火锅！”',
    xpReward: 8,
  },
  {
    id: 'book-impromptu-12',
    dimension: 'expression',
    source: 'builtin',
    sourceLabel: '精读 · 即兴演讲',
    bookId: 'book-impromptu',
    bookTitle: '即兴演讲',
    bookAuthor: '晴语原创精读 · 致敬朱迪思·汉弗莱',
    bookCoverColor: '#2E7D6B',
    chapterId: 'book-impromptu-ch-3',
    chapterIndex: 3,
    chapterTitle: '第三章 · 故事画面与临场连接',
    sectionIndex: 12,
    sectionTitle: '第三章 · 故事画面与临场连接',
    title: '把抽象概念译成生活类比',
    summary: '遇到专业术语或复杂逻辑，用大家每天都见过的生活事物打个比方，三秒听懂。',
    coreMechanism:
      '大脑理解新信息靠的是挂靠在旧认知上。满口行业黑话只会筑起高墙，而一个贴切的生活类比（如把系统缓存比作厨房手边的调料架）能绕过专业门槛，让外行听出“原来如此”的爽感，也会觉得你洞察通透、极善沟通。',
    lifeCase:
      '向非技术出身的老板解释为什么要花一周重构底层代码时，后端工程师小赵没讲耦合度和架构债，而是比喻成“厨房灶台堆满没洗的锅，现在花一天归置干净，以后每道菜出餐都能快一倍”。老板笑着当场批了排期。',
    commonPitfall:
      '为了显得专业，对着跨部门听众连甩七八个英文缩写，结果大家礼貌点头却根本没听明白你想干嘛。',
    mantra: '用熟悉讲陌生，一个好比方顶半页说明书。',
    exampleDialogue:
      '“大家可以把这次流程优化想象成把早高峰的单一闸机改成三条通道，不用加人手，排队时间自然就降下来了。”',
    xpReward: 8,
  },
  {
    id: 'book-impromptu-13',
    dimension: 'expression',
    source: 'builtin',
    sourceLabel: '精读 · 即兴演讲',
    bookId: 'book-impromptu',
    bookTitle: '即兴演讲',
    bookAuthor: '晴语原创精读 · 致敬朱迪思·汉弗莱',
    bookCoverColor: '#2E7D6B',
    chapterId: 'book-impromptu-ch-4',
    chapterIndex: 4,
    chapterTitle: '第四章 · 临场救场与余韵收尾',
    sectionIndex: 13,
    sectionTitle: '第四章 · 临场救场与余韵收尾',
    title: '忘词卡壳的优雅圆场术',
    summary: '突然卡壳绝不慌张连声说抱歉，用停顿喝水、复述上一句或轻自嘲自然接回主线。',
    coreMechanism:
      '听众其实并不知道你原本下一句想说什么，他们感知到尴尬，往往是因为你露出了惊慌失措的反应。保持微笑停顿两秒，借复述刚才的关键词重启思路，或者坦然自嘲一句，能把潜在的翻车现场变成展现松弛感的加分时刻。',
    lifeCase:
      '读书分享讲到第三个故事时，悦然突然忘了书里人物的名字，卡了两秒。她没有脸红结巴，而是笑着顺手翻了下书签：“名字暂时躲猫猫了，不过他当时做的那个决定特别有意思——”台下听众会心一笑，完全没觉得突兀。',
    commonPitfall:
      '一忘词就拍脑门连说“哎呀不好意思我太紧张了，我刚刚想说什么来着，完了全忘了”，把小插曲演成大型社死。',
    mantra: '听众不知你的稿，微笑复述就过桥。',
    exampleDialogue:
      '（停顿一秒，坦然一笑）“刚才聊到核心落地这一步，其实最关键的不是工具多复杂，而是我们先迈出第一小步。”',
    xpReward: 8,
  },
  {
    id: 'book-impromptu-14',
    dimension: 'expression',
    source: 'builtin',
    sourceLabel: '精读 · 即兴演讲',
    bookId: 'book-impromptu',
    bookTitle: '即兴演讲',
    bookAuthor: '晴语原创精读 · 致敬朱迪思·汉弗莱',
    bookCoverColor: '#2E7D6B',
    chapterId: 'book-impromptu-ch-4',
    chapterIndex: 4,
    chapterTitle: '第四章 · 临场救场与余韵收尾',
    sectionIndex: 14,
    sectionTitle: '第四章 · 临场救场与余韵收尾',
    title: '面对尖锐追问的缓冲接招',
    summary: '遇到挑刺或难题先稳住呼吸肯定对方关切，再限定范围作答，拿不准就大方约后续。',
    coreMechanism:
      '面对尖锐提问时，立刻反驳会点燃火药味，硬编答案又会埋下信任隐患。先用一句中性肯定接住对方背后的合理担忧（如“您特别关心成本边界，这点确实非常关键”），既缓和了气压，又让自己站到了并肩看问题的理性高度。',
    lifeCase:
      '季度汇报里，财务同事突然质疑活动预算水分太大。安琪没有急着辩解，而是稳稳回应：“这个成本核算点问得特别细，大头主要在场地和物料，明细表里有一项折扣我怕记错数字，会后十分钟我直接发您精确核算单。”全场对她的专业度印象极佳。',
    commonPitfall:
      '被追问立刻提高嗓门顶回去“你没看懂我的方案”，或者为了面子当场瞎编一个事后圆不回来的数字。',
    mantra: '先接关切不硬顶，会答讲清、不确约后。',
    exampleDialogue:
      '“你提到落地风险这一点确实很关键。我们目前先拿一个小区试跑两周，把成本控制在预算的一成以内，验证稳妥再扩大。”',
    xpReward: 8,
  },
  {
    id: 'book-impromptu-15',
    dimension: 'expression',
    source: 'builtin',
    sourceLabel: '精读 · 即兴演讲',
    bookId: 'book-impromptu',
    bookTitle: '即兴演讲',
    bookAuthor: '晴语原创精读 · 致敬朱迪思·汉弗莱',
    bookCoverColor: '#2E7D6B',
    chapterId: 'book-impromptu-ch-4',
    chapterIndex: 4,
    chapterTitle: '第四章 · 临场救场与余韵收尾',
    sectionIndex: 15,
    sectionTitle: '第四章 · 临场救场与余韵收尾',
    title: '被打断时的从容控场话术',
    summary: '发言被插话不赌气也不慌张，用“肯定插话 + 温和拉回主线”优雅保住表达权。',
    coreMechanism:
      '会议里经常有人忍不住中途插嘴，如果直接被带偏，你的核心观点就会夭折；如果生气呛声，又会显得气量小。礼貌记下对方的提醒并明确告知“我用三十秒说完这点立刻接您的视角”，既显大度又能牢牢守住发言节奏。',
    lifeCase:
      '方案评审才讲到一半，一位爱表现的同事突然插话聊起另一个分支功能。明远微笑点头说：“你补充的联动场景很有价值，我先记在白板上，给我二十秒把主路径讲完，咱们马上专门展开你那块。”既保住了全场节奏，也没伤和气。',
    commonPitfall:
      '被打断后声音越说越小直接放弃，或者沉下脸冷冷甩一句“等我说完行不行”，把会议气氛瞬间冻住。',
    mantra: '先收下他的好意，再把话筒稳稳拿回来。',
    exampleDialogue:
      '“这个补充挺有意思，我先记下来。给我半分钟把这最后一条逻辑收完，咱们紧接着就重点聊你刚才提的点。”',
    xpReward: 8,
  },
  {
    id: 'book-impromptu-16',
    dimension: 'expression',
    source: 'builtin',
    sourceLabel: '精读 · 即兴演讲',
    bookId: 'book-impromptu',
    bookTitle: '即兴演讲',
    bookAuthor: '晴语原创精读 · 致敬朱迪思·汉弗莱',
    bookCoverColor: '#2E7D6B',
    chapterId: 'book-impromptu-ch-4',
    chapterIndex: 4,
    chapterTitle: '第四章 · 临场救场与余韵收尾',
    sectionIndex: 16,
    sectionTitle: '第四章 · 临场救场与余韵收尾',
    title: '金句收尾与行动呼吁留余韵',
    summary: '别用“好啦我说完了”草草泄气，用一句回扣主题的短句或清晰行动邀约稳稳落幕。',
    coreMechanism:
      '根据峰终定律，听众对一场即兴发言的整体印象，极大取决于最后十秒的落点。草率地用“嗯大概就这样吧”结尾会稀释整段精彩；放慢语速，用一句简洁有力的金句或下一步小行动做句尾降调收束，能把好印象牢牢刻在大家心里。',
    lifeCase:
      '新员工培训结业发言，前面几位同学都以“我就说这么多，谢谢”匆匆下台。轮到语桐时，她把最后一句放慢：“今天我们记住的不是一页页制度，而是身旁愿意搭把手的伙伴。明天回到岗位，愿我们都能成为彼此靠谱的队友。”掌声整整响了十秒。',
    commonPitfall:
      '精彩内容讲完了却不知道怎么停，原地重复绕圈，最后心虚地嘟囔一句“反正就是这个意思吧，没了”。',
    mantra: '放慢最后十个字，收在画面或行动上。',
    exampleDialogue:
      '“好的沟通从来不是口若悬河，而是让人听得见诚意。明天早会，咱们就先从提前把结论说清楚开始。”',
    xpReward: 8,
  },

  // =========================================================================
  // 第 8 本：《认知觉醒》（book-cognitive）— 16 知识点（含锚定卡 kb-10）
  // =========================================================================
  {
    id: 'kb-10',
    dimension: 'cognition',
    source: 'builtin',
    sourceLabel: '内置精华 · 认知偏误',
    bookId: 'book-cognitive',
    bookTitle: '认知觉醒',
    bookAuthor: '晴语原创精读 · 致敬周岭',
    bookCoverColor: '#5B5F8D',
    chapterId: 'book-cognitive-ch-1',
    chapterIndex: 1,
    chapterTitle: '第一章 · 读懂三重大脑与认知偏误',
    sectionIndex: 1,
    sectionTitle: '第一章 · 读懂三重大脑与认知偏误',
    title: '多假设思维与汉隆剃刀',
    summary: '在信息不全时列出三个中性可能，避免把忙碌误读成恶意。',
    coreMechanism:
      '人脑在面对沉默或简短回复时，容易陷入“敌意归因偏差”或“个人化联想”，以为一切都针对自己。主动套用多假设原则（先列出至少 3 个与对方自身忙碌/疏忽相关的中性解释），能迅速稳住判断力并做出体面回应。',
    lifeCase:
      '周三下午小陆发消息约合租室友平摊水电，对方已读两小时没回。他差点脑补室友是不是对自己有意见，转念列出三个中性可能：正在开会、手机没电、想等下班回家核对账单。晚上室友果然带着水果回家顺手转了账。',
    commonPitfall: '只盯着最坏的一种猜测反复推演，结果提前摆出冷战或试探姿态。',
    mantra: '凡事能用“对方在忙或疏忽”解释的，先不急着归结为恶意。',
    exampleDialogue: '“他刚才会议里没接我话，可能只是在记下一条议程，会后我发条简短文字对齐一下就好。”',
    xpReward: 8,
  },
  {
    id: 'book-cognitive-2',
    dimension: 'cognition',
    source: 'builtin',
    sourceLabel: '精读 · 认知觉醒',
    bookId: 'book-cognitive',
    bookTitle: '认知觉醒',
    bookAuthor: '晴语原创精读 · 致敬周岭',
    bookCoverColor: '#5B5F8D',
    chapterId: 'book-cognitive-ch-1',
    chapterIndex: 1,
    chapterTitle: '第一章 · 读懂三重大脑与认知偏误',
    sectionIndex: 2,
    sectionTitle: '第一章 · 读懂三重大脑与认知偏误',
    title: '本能脑、情绪脑与理智脑对话',
    summary: '刷手机停不下来不是你意志差，学会安抚古老本能、顺势引导，比死磕自责管用十倍。',
    coreMechanism:
      '大脑里的本能脑和情绪脑掌管避难与即时快乐，力气远大于后进化出的理智脑。一味靠咬牙硬扛和自我辱骂去对抗天性，很快就会耗干自控力；真正聪明的理智脑像温和的骑手，通过拆小难度、减少诱惑和及时犒赏，哄着情绪脑一起往前走。',
    lifeCase:
      '以前每次下班刷短视频停不下来，阿楠就会痛骂自己“真没出息”，结果越焦虑越想刷。后来她明白这是大脑疲惫后的节能本能，改成了回家先洗把脸、把手机放去客厅充电，再给自己泡杯热茶看十页书，坚持起来居然毫不费劲。',
    commonPitfall:
      '制定反人性的魔鬼计划，一旦没做到就全盘自责“我天生就是个懒人”，陷入越愧疚越摆烂的死循环。',
    mantra: '不跟天性硬碰硬，哄着情绪脑帮理智脑干活。',
    exampleDialogue:
      '“我现在特别想躺着刷手机，是因为忙了一天大脑在求省电。那我先舒舒服服歇十五分钟，再花十分钟把明天要用的提纲理完。”',
    xpReward: 8,
  },
  {
    id: 'book-cognitive-3',
    dimension: 'cognition',
    source: 'builtin',
    sourceLabel: '精读 · 认知觉醒',
    bookId: 'book-cognitive',
    bookTitle: '认知觉醒',
    bookAuthor: '晴语原创精读 · 致敬周岭',
    bookCoverColor: '#5B5F8D',
    chapterId: 'book-cognitive-ch-1',
    chapterIndex: 1,
    chapterTitle: '第一章 · 读懂三重大脑与认知偏误',
    sectionIndex: 3,
    sectionTitle: '第一章 · 读懂三重大脑与认知偏误',
    title: '情绪上头时的 10 秒刹车术',
    summary: '被戳痛或被激怒时先别秒回，用十秒慢呼吸把方向盘从情绪脑交回理智脑。',
    coreMechanism:
      '杏仁核劫持通常在刺激出现的前几秒达到峰值，此时说出的话几乎全是攻击、防御或事后懊悔的气话。主动按下 10 秒暂停键——拉长呼气、松开紧咬的牙关、心里默数到十——血液会重新流回前额叶，让你做出保护长远利益的选择。',
    lifeCase:
      '工作群里同事把延期的锅隐晦推到了小苏头上，小苏血压瞬间飙升，手指已经在打长篇反击小作文了。他强迫自己放下手机去接了半杯温水，回来后删掉带刺的句子，改成附上时间戳记录客观对齐事实，既保住了专业体面又洗清了误会。',
    commonPitfall:
      '把“忍一时越想越气”当成立刻发飙的借口，三秒内发出带刺回复，事后花三天修补关系。',
    mantra: '情绪上头慢十秒，先缓呼吸再开口。',
    exampleDialogue:
      '“这个问题涉及两边交接，我先把完整时间线核对一下，十分钟后在群里发个清晰版本，咱们按事实把卡点解决。”',
    xpReward: 8,
  },
  {
    id: 'book-cognitive-4',
    dimension: 'cognition',
    source: 'builtin',
    sourceLabel: '精读 · 认知觉醒',
    bookId: 'book-cognitive',
    bookTitle: '认知觉醒',
    bookAuthor: '晴语原创精读 · 致敬周岭',
    bookCoverColor: '#5B5F8D',
    chapterId: 'book-cognitive-ch-1',
    chapterIndex: 1,
    chapterTitle: '第一章 · 读懂三重大脑与认知偏误',
    sectionIndex: 4,
    sectionTitle: '第一章 · 读懂三重大脑与认知偏误',
    title: '识别大脑的“求快避难”本能',
    summary: '焦虑往往来自想同时搞定太多大事，把庞大目标拆成眼前具体一步，慌乱立刻退潮。',
    coreMechanism:
      '原始大脑天然偏好立刻见效的快感和一眼望到底的简单任务，一旦面对模糊、耗时的大工程，就会分泌焦虑信号诱使你逃避拖延。消除焦虑的秘诀不是拼命想结果，而是把大问题具象成“此刻能看清、二十分钟能完成”的清晰小步。',
    lifeCase:
      '面对下个月要交的年度述职报告，子谦拖了一周越想越心慌。后来他停止空想“怎么写出惊艳全场的大作”，只在纸上写下今天唯一任务：打开文档，列出今年干成的三个项目名字。写完这三行后，心里的巨石瞬间轻了一大半。',
    commonPitfall:
      '一边定下“一个月彻底逆袭”的焦虑大目标，一边因为迟迟看不到立刻变化而陷入刷手机麻痹自己。',
    mantra: '焦虑源于模糊求快，看清眼前一步心就定。',
    exampleDialogue:
      '“先把整本方案放一边，我今天晚上只做一件事：把第一页的核心问题用三句话写清楚。”',
    xpReward: 8,
  },
  {
    id: 'book-cognitive-5',
    dimension: 'cognition',
    source: 'builtin',
    sourceLabel: '精读 · 认知觉醒',
    bookId: 'book-cognitive',
    bookTitle: '认知觉醒',
    bookAuthor: '晴语原创精读 · 致敬周岭',
    bookCoverColor: '#5B5F8D',
    chapterId: 'book-cognitive-ch-2',
    chapterIndex: 2,
    chapterTitle: '第二章 · 唤醒元认知与内在觉察',
    sectionIndex: 5,
    sectionTitle: '第二章 · 唤醒元认知与内在觉察',
    title: '元认知视角旁观当下情绪',
    summary: '把“我很烦、我好怕”换成“我注意到自己此刻正在烦躁”，一句话就能跳出情绪漩涡。',
    coreMechanism:
      '元认知就是“对思考的再思考”，像在头顶架一台安静的无人机观察自己。当你沉浸在情绪里时，你就是风暴本身；而当你轻轻加上一句“我觉察到自己现在有点委屈”，大脑就会立刻激活观察者视角，情绪的掌控力随之大幅下降。',
    lifeCase:
      '上台前五分钟，静宜手心冒汗、心跳乱撞。她没有拼命催眠自己“我不紧张”，而是在心里轻声说：“我注意到自己的心跳变快了，这是身体在帮我调动能量准备表达。”接纳这股感觉后，紧绷的肩膀反而慢慢松弛了下来。',
    commonPitfall:
      '被负面情绪彻底裹挟，甚至为自己的焦虑二次焦虑（“我怎么这么脆弱又开始慌了”），越挣扎陷得越深。',
    mantra: '给自己架台观察机，看见情绪就不被它拖着走。',
    exampleDialogue:
      '“我注意到刚才听到那句评价时，我心里一下子冒出防卫和委屈。先缓一缓，看看对方话里有没有对我真正有用的部分。”',
    xpReward: 8,
  },
  {
    id: 'book-cognitive-6',
    dimension: 'cognition',
    source: 'builtin',
    sourceLabel: '精读 · 认知觉醒',
    bookId: 'book-cognitive',
    bookTitle: '认知觉醒',
    bookAuthor: '晴语原创精读 · 致敬周岭',
    bookCoverColor: '#5B5F8D',
    chapterId: 'book-cognitive-ch-2',
    chapterIndex: 2,
    chapterTitle: '第二章 · 唤醒元认知与内在觉察',
    sectionIndex: 6,
    sectionTitle: '第二章 · 唤醒元认知与内在觉察',
    title: '深度反思日记三问法',
    summary: '每天花三分钟问自己“发生了什么、触动了什么、下次微调什么”，把经历变成经验。',
    coreMechanism:
      '经历本身不会自动带来成长，只有经过复盘提炼的经历才会改写大脑的神经回路。睡前用极简三问记录当天最有波动的一件小事，既能清空脑海里的反刍杂念，又能让相似的沟通或工作场景在下一次发生时自动弹出更优解。',
    lifeCase:
      '浩宇以前总觉得自己每天忙忙碌碌却没长进。后来他每天睡前在备忘录花三分钟写三行字：今天和客户沟通卡在哪、当时为什么着急、下次怎么先停顿提问。坚持一个月后，他明显发现自己在会议上沉稳了许多。',
    commonPitfall:
      '把复盘写成流水账或者自我批判大会，写完不仅没找到具体改进动作，心情还更差了。',
    mantra: '记一件触动小事，问清因果，定一个下次微调。',
    exampleDialogue:
      '“今天开会打断了小陈说话，是因为我怕时间不够太急躁；下次我先把想说的话记在纸上，等他讲完再补充。”',
    xpReward: 8,
  },
  {
    id: 'book-cognitive-7',
    dimension: 'cognition',
    source: 'builtin',
    sourceLabel: '精读 · 认知觉醒',
    bookId: 'book-cognitive',
    bookTitle: '认知觉醒',
    bookAuthor: '晴语原创精读 · 致敬周岭',
    bookCoverColor: '#5B5F8D',
    chapterId: 'book-cognitive-ch-2',
    chapterIndex: 2,
    chapterTitle: '第二章 · 唤醒元认知与内在觉察',
    sectionIndex: 7,
    sectionTitle: '第二章 · 唤醒元认知与内在觉察',
    title: '觉察潜意识里的隐形脚本',
    summary: '很多莫名委屈和迎合，源自早年写进潜意识的旧规则；把它写出来晒晒太阳就会失效。',
    coreMechanism:
      '潜意识里藏着许多未经检验的自动假设，例如“拒绝别人就会被讨厌”“做不到满分就是失败”。只要它们藏在暗处，就会不断左右你的沟通姿态。一旦你把这些隐形念头白纸黑字写下来，用成年人的理性逐条审视，就能亲手改写更健康的新信念。',
    lifeCase:
      '同事每次请晚晴帮忙做份外杂活，她明知自己忙不过来还是嘴上答应，事后又暗暗委屈。做完觉察练习后，她才发现心里藏着一句旧脚本“说不就是自私”。看清这点后，她试着温和拒绝了一次，结果同事完全没生气，反而更尊重她的时间。',
    commonPitfall:
      '以为“我性格天生就这样，改不了”，任由潜意识的讨好或防备模式一次次重演相同困境。',
    mantra: '把心里那句“我必须”写出来，问它一句：真的吗？',
    exampleDialogue:
      '“我刚才差点又硬着头皮答应帮忙，其实是怕拒绝会显得不合群。但我今天确实有紧急交付，坦诚说明情况才是对彼此负责。”',
    xpReward: 8,
  },
  {
    id: 'book-cognitive-8',
    dimension: 'cognition',
    source: 'builtin',
    sourceLabel: '精读 · 认知觉醒',
    bookId: 'book-cognitive',
    bookTitle: '认知觉醒',
    bookAuthor: '晴语原创精读 · 致敬周岭',
    bookCoverColor: '#5B5F8D',
    chapterId: 'book-cognitive-ch-2',
    chapterIndex: 2,
    chapterTitle: '第二章 · 唤醒元认知与内在觉察',
    sectionIndex: 8,
    sectionTitle: '第二章 · 唤醒元认知与内在觉察',
    title: '区分真正重要的事与紧急噪音',
    summary: '别用狂回零碎消息和整理桌面，来掩盖对真正核心难题的逃避。',
    coreMechanism:
      '完成简单琐事会立刻释放多巴胺，让人产生“我很努力”的假象，这种现象叫低效勤奋。每天开工前先用元认知问一句“今天只做成哪一件事，这一天就算值了”，把精力最饱满的前两小时留给它，生活与工作的掌控感会陡然提升。',
    lifeCase:
      '以前每天一到工位，晨曦就先清邮件、回群聊、调表格格式，忙到下午四点才发现最关键的方案一个字没写。后来他每天上午九点到十点半先关掉非紧急弹窗，专心啃下最硬的骨头，下午整个人既轻松又踏实。',
    commonPitfall:
      '把待办清单填满二十件鸡毛蒜皮的小事，勾掉十八个却唯独把最重要、最难的那两件拖到明天。',
    mantra: '先啃今天最值钱的那块骨头，再清零碎噪音。',
    exampleDialogue:
      '“上午十一点前我先专心把核心方案框架定下来，群里非紧急的消息十一点半统一回复大家。”',
    xpReward: 8,
  },
  {
    id: 'book-cognitive-9',
    dimension: 'cognition',
    source: 'builtin',
    sourceLabel: '精读 · 认知觉醒',
    bookId: 'book-cognitive',
    bookTitle: '认知觉醒',
    bookAuthor: '晴语原创精读 · 致敬周岭',
    bookCoverColor: '#5B5F8D',
    chapterId: 'book-cognitive-ch-3',
    chapterIndex: 3,
    chapterTitle: '第三章 · 专注力与深度学习闭环',
    sectionIndex: 9,
    sectionTitle: '第三章 · 专注力与深度学习闭环',
    title: '注意力聚焦与切断精神内耗',
    summary: '一边做事一边惦记别的事最耗电量；收回散落的注意力，回到当下手头这一件。',
    coreMechanism:
      '人的工作记忆像内存条，每在脑海里多开一个“担心明天、懊悔昨天、惦记手机”的后台窗口，当下的思考质量就会断崖下跌。用“单任务计时 + 杂念暂存纸”把脑子里突然冒出的念头随手记到纸上，能立刻释放内存、切断无意义内耗。',
    lifeCase:
      '晚上看书时，沐阳总忍不住想起白天说错的一句话，半小时翻不完两页。后来他在书桌旁放了张便签纸，脑海里一冒出杂念就花五秒写下来告诉自己“等会九点统一想”，注意力立刻稳稳回到了书页上。',
    commonPitfall:
      '以为多任务并行很高效，一边听朋友倾诉一边偷偷回微信，结果两头都没做好还觉得精疲力竭。',
    mantra: '杂念落纸暂存，此刻只做眼前这一件。',
    exampleDialogue:
      '“这二十分钟我把手机扣过去，专心陪你把这件事聊透，其他工作消息等咱们聊完再看。”',
    xpReward: 8,
  },
  {
    id: 'book-cognitive-10',
    dimension: 'cognition',
    source: 'builtin',
    sourceLabel: '精读 · 认知觉醒',
    bookId: 'book-cognitive',
    bookTitle: '认知觉醒',
    bookAuthor: '晴语原创精读 · 致敬周岭',
    bookCoverColor: '#5B5F8D',
    chapterId: 'book-cognitive-ch-3',
    chapterIndex: 3,
    chapterTitle: '第三章 · 专注力与深度学习闭环',
    sectionIndex: 10,
    sectionTitle: '第三章 · 专注力与深度学习闭环',
    title: '舒适区边缘的拉伸练习',
    summary: '太简单没长进，太难会劝退；把每次练习卡在“稍微有点吃力但够得着”的拉伸区。',
    coreMechanism:
      '能力真正生长的区域既不在闭着眼都会的舒适区，也不在令人绝望的恐慌区，而在两者的交界带——拉伸区。针对自己刚好卡壳的薄弱环节（如语音里总爱说口头禅）做刻意小练，进步速度会远超盲目重复一百遍老套路。',
    lifeCase:
      '小宁想练公开表达，一开始直接报名百人脱口秀开放麦，吓得临场逃跑；后来只敢在脑海里默念又毫无长进。调整到拉伸区后，她先从五人小组会上主动发言一分钟练起，两周后就敢在三十人周会上自然分享了。',
    commonPitfall:
      '要么一直刷自己早就懂的鸡汤视频假装在学习，要么一上来就挑战高难度任务受挫后彻底放弃。',
    mantra: '踮踮脚刚好够得着，才是长本事的黄金区。',
    exampleDialogue:
      '“今天我不强求一口气脱稿讲十分钟，先挑战在晨会上不用‘那个、然后’稳稳讲完两分钟进度。”',
    xpReward: 8,
  },
  {
    id: 'book-cognitive-11',
    dimension: 'cognition',
    source: 'builtin',
    sourceLabel: '精读 · 认知觉醒',
    bookId: 'book-cognitive',
    bookTitle: '认知觉醒',
    bookAuthor: '晴语原创精读 · 致敬周岭',
    bookCoverColor: '#5B5F8D',
    chapterId: 'book-cognitive-ch-3',
    chapterIndex: 3,
    chapterTitle: '第三章 · 专注力与深度学习闭环',
    sectionIndex: 11,
    sectionTitle: '第三章 · 专注力与深度学习闭环',
    title: '用输出倒逼输入（费曼表达法）',
    summary: '划线收藏不算学会，能合上书用自己的大白话讲给朋友听懂，知识才真正长在你身上。',
    coreMechanism:
      '被动阅读和听课会制造“我好像懂了”的流畅错觉，一到真实场景依然大脑空白。当你尝试用通俗语言把一个概念讲给外行听、甚至写出一个生活案例时，所有模糊卡壳的地方都会立刻暴露出来，强迫大脑完成深度编码与内化。',
    lifeCase:
      '以前阿泽收藏夹里存了几百篇高情商干货，吵架时还是只会发脾气。后来他每学完一个知识点，就语音发一段三十秒的“人话版总结”给读书搭子听。讲着讲着，这些方法居然在真实聊天里自然而然脱口而出了。',
    commonPitfall:
      '沉迷于买课、囤书、做精美摘抄，却从不合上书自己复述一遍，也不在生活里开口用一次。',
    mantra: '收藏不是你的，讲得明白、用得出来才是。',
    exampleDialogue:
      '“我刚读到一个特好用的法子，用大白话说就是聊天前先听懂对方情绪再给建议——举个咱俩的例子你就明白了……”',
    xpReward: 8,
  },
  {
    id: 'book-cognitive-12',
    dimension: 'cognition',
    source: 'builtin',
    sourceLabel: '精读 · 认知觉醒',
    bookId: 'book-cognitive',
    bookTitle: '认知觉醒',
    bookAuthor: '晴语原创精读 · 致敬周岭',
    bookCoverColor: '#5B5F8D',
    chapterId: 'book-cognitive-ch-3',
    chapterIndex: 3,
    chapterTitle: '第三章 · 专注力与深度学习闭环',
    sectionIndex: 12,
    sectionTitle: '第三章 · 专注力与深度学习闭环',
    title: '关联旧知与场景化迁移',
    summary: '孤立的道理最容易忘，每学一个新招就绑定一个明天会遇到的具体场景，记忆瞬间翻倍。',
    coreMechanism:
      '大脑记忆像一张蛛网，新知识点挂靠的旧经验和真实情景越多，需要时就越容易被自动提取。读完一条技巧后立刻问自己：“这跟我以前哪次经历有关？明天哪个场合能试着用一次？”就能把书本知识直接接入现实行为系统。',
    lifeCase:
      '读完“句尾降调”后，若溪立刻联想到自己每次跟房东或甲方谈价格时总不自觉尾音上扬显得心虚。她马上在便签里写下“明天和供应商对报价单时，说完数字后把尾音稳稳压低”，第二天实战一次成功，从此再也没忘过。',
    commonPitfall:
      '只是赞叹“说得真有道理”，合上手机继续按老习惯生活，新旧知识之间毫无连接。',
    mantra: '学完立刻问一句：明天哪一幕我能用上它？',
    exampleDialogue:
      '“刚学的这个缓冲话术，刚好可以绑定到明天下午的需求评审会上，遇到质疑时我就先复述对方的顾虑。”',
    xpReward: 8,
  },
  {
    id: 'book-cognitive-13',
    dimension: 'cognition',
    source: 'builtin',
    sourceLabel: '精读 · 认知觉醒',
    bookId: 'book-cognitive',
    bookTitle: '认知觉醒',
    bookAuthor: '晴语原创精读 · 致敬周岭',
    bookCoverColor: '#5B5F8D',
    chapterId: 'book-cognitive-ch-4',
    chapterIndex: 4,
    chapterTitle: '第四章 · 微习惯复利与行动力',
    sectionIndex: 13,
    sectionTitle: '第四章 · 微习惯复利与行动力',
    title: '降低启动阻力的两分钟点火法',
    summary: '万事开头最费劲，把目标缩成小到不可能失败的两分钟动作，动起来惯性就会接管。',
    coreMechanism:
      '拖延的本质不是懒，而是大脑对“启动那一刻的高耗能”产生了畏难情绪。心理学中的蔡格尼克效应表明，一旦你开始做了某个微小动作（比如只打开文档写标题、只开口练三十秒语音），大脑就会自动产生想继续推进的惯性。',
    lifeCase:
      '思哲一直想养成晚上阅读半小时的习惯，但下班一瘫沙发就起不来。他把目标改成“每天只翻开书读一页，读完就可以合上”。结果因为毫无心理压力，他每天都能轻松开始，而且一旦翻开，十次里有八次都会顺手读完半小时。',
    commonPitfall:
      '总想着“等我状态满格、有一整块两小时空闲再开始”，结果一周过去一次也没启动。',
    mantra: '把第一步缩到两分钟，先点火再谈加速。',
    exampleDialogue:
      '“今天太累了不想大练，我就只花两分钟打开语音练习录一句自我介绍，录完就算今天打卡成功！”',
    xpReward: 8,
  },
  {
    id: 'book-cognitive-14',
    dimension: 'cognition',
    source: 'builtin',
    sourceLabel: '精读 · 认知觉醒',
    bookId: 'book-cognitive',
    bookTitle: '认知觉醒',
    bookAuthor: '晴语原创精读 · 致敬周岭',
    bookCoverColor: '#5B5F8D',
    chapterId: 'book-cognitive-ch-4',
    chapterIndex: 4,
    chapterTitle: '第四章 · 微习惯复利与行动力',
    sectionIndex: 14,
    sectionTitle: '第四章 · 微习惯复利与行动力',
    title: '每日微习惯与复利曲线耐心',
    summary: '成长前期像竹子扎根看似平缓，熬过拐点前不急着求立竿见影，微小积累终会爆发。',
    coreMechanism:
      '任何深层能力——无论口才、共情还是情绪稳定——都遵循复利曲线：前 80% 的时间变化细微，容易让人怀疑“到底有没有用”。懂得复利规律的人不会在平缓期焦虑弃坑，而是稳稳守住每天的最小剂量，静待量变跨过临界点。',
    lifeCase:
      '刚练习每天记录三件好事和一句沟通复盘时，小晴第一周觉得好像没啥变化。她没有放弃，坚持到第六周某天面对客户临时发难，她惊讶地发现自己居然本能地先安抚情绪再条理拆解，那一刻她真切体会到了复利的魔力。',
    commonPitfall:
      '练了三天没变成社交达人，就得出“这些方法对我没用”的结论，转身又去寻找下一个速成秘籍。',
    mantra: '平缓期都在扎根，每天推进一点点，时间自会给复利。',
    exampleDialogue:
      '“沟通习惯不可能三天就脱胎换骨，我只要保证每天练一个小场景，三个月后再回头看一定会不一样。”',
    xpReward: 8,
  },
  {
    id: 'book-cognitive-15',
    dimension: 'cognition',
    source: 'builtin',
    sourceLabel: '精读 · 认知觉醒',
    bookId: 'book-cognitive',
    bookTitle: '认知觉醒',
    bookAuthor: '晴语原创精读 · 致敬周岭',
    bookCoverColor: '#5B5F8D',
    chapterId: 'book-cognitive-ch-4',
    chapterIndex: 4,
    chapterTitle: '第四章 · 微习惯复利与行动力',
    sectionIndex: 15,
    sectionTitle: '第四章 · 微习惯复利与行动力',
    title: '即时反馈与过程奖励设计',
    summary: '别等遥远的大目标才夸自己，每完成一次小练习就给自己一点看得见的即时正反馈。',
    coreMechanism:
      '情绪脑之所以爱刷手机，是因为每一秒都有点赞、画面等即时奖赏；而成长类事情的回报往往延迟很久。人为给练习加上微小的即时反馈——比如打卡打钩、听回放夸自己一句语速稳了、练完泡杯喜欢的饮品——能让大脑把成长和愉悦绑定在一起。',
    lifeCase:
      '以前准备英语和中文演讲时，宇航总盯着“还有哪里没背熟”，越练越痛苦。后来他每次录完一段 60 秒练习，都会先找出一个比昨天好的小细节夸自己一句，再在日历上画颗小星星，练表达居然成了每天下班后的小期待。',
    commonPitfall:
      '全程苦大仇深地逼迫自己坚持，做对了觉得理所当然，稍微没做好就猛烈批评，彻底磨光了内在动力。',
    mantra: '做完小步立刻给颗糖，大脑才会爱上成长。',
    exampleDialogue:
      '“刚才这段一分钟复盘比昨天少了四个口头禅，进步特别明显！记上一笔，奖励自己去冲杯桂花乌龙。”',
    xpReward: 8,
  },
  {
    id: 'book-cognitive-16',
    dimension: 'cognition',
    source: 'builtin',
    sourceLabel: '精读 · 认知觉醒',
    bookId: 'book-cognitive',
    bookTitle: '认知觉醒',
    bookAuthor: '晴语原创精读 · 致敬周岭',
    bookCoverColor: '#5B5F8D',
    chapterId: 'book-cognitive-ch-4',
    chapterIndex: 4,
    chapterTitle: '第四章 · 微习惯复利与行动力',
    sectionIndex: 16,
    sectionTitle: '第四章 · 微习惯复利与行动力',
    title: '接纳反复与长期主义自洽',
    summary: '断卡一天不是前功尽弃，遵循“绝不连续错过两次”的原则，轻轻松松重启就是高手。',
    coreMechanism:
      '心理学把“破罐破摔”称为“那又怎样效应”：完美主义者一旦漏掉一次打卡，就觉得全盘毁了干脆彻底放弃。真正走得远的人深知状态一定有起伏，他们把“断档后能笑着接上”当成核心能力，而不是追求脆弱的 100% 完美记录。',
    lifeCase:
      '连着加班出差三天，一诺的每日复盘和早睡计划全都断了。换成以前，她肯定直接卸载打卡软件；这次她笑着对自己说“忙完这阵太正常了，今晚重新开始记第一行就行”，轻松接上了原本的好节奏。',
    commonPitfall:
      '因为生病或加班中断了两天计划，就自我否定“我就知道我坚持不了”，把之前三十天的积累全都弃之不顾。',
    mantra: '允许偶尔断档，笑着重启的人永远不会输。',
    exampleDialogue:
      '“这周忙飞了断了两天没关系，以前练出来的底子都在。今晚重新花三分钟记一条，稳稳接上就好。”',
    xpReward: 8,
  },

  // =========================================================================
  // 第 9 本：《人性的弱点》（book-friends）— 16 知识点（含锚定卡 kb-3）
  // =========================================================================
  {
    id: 'kb-3',
    dimension: 'charm',
    source: 'builtin',
    sourceLabel: '内置精华 · 自然吸引',
    bookId: 'book-friends',
    bookTitle: '人性的弱点',
    bookAuthor: '晴语原创精读 · 致敬戴尔·卡耐基',
    bookCoverColor: '#B84B59',
    chapterId: 'book-friends-ch-1',
    chapterIndex: 1,
    chapterTitle: '第一章 · 破冰好感与看见他人',
    sectionIndex: 1,
    sectionTitle: '第一章 · 破冰好感与看见他人',
    title: '观察-猜想-邀请纠正（健康冷读）',
    summary: '不装读心术，用真诚观察制造默契与轻松笑点。',
    coreMechanism:
      '连续直接提问容易像查户口，而基于眼前真实细节给出一个善意、可推翻的小猜想，能瞬间激活对方的表达欲——猜中了有“被看见”的默契惊喜，猜错了对方也会笑着纠正你，对话自然流动。',
    lifeCase:
      '周末手冲咖啡体验课上，同桌男生一坐下就把所有器具按高低排得整整齐齐。欣妍笑着打趣：“看你把滤杯和温度计摆得这么规整，平时做事是不是特别讲究条理，我猜对了吗？”男生眼睛一亮，两人瞬间聊开了。',
    commonPitfall: '套用星座式泛化话术，或把私下翻看过的隐私假装成直觉，反而引发不适。',
    mantra: '只从现场细节取材，猜得轻松，也欢迎被推翻。',
    exampleDialogue: '“看你点单这么干脆，平时做决定是不是也不爱拖泥带水，我猜对了吗？”',
    xpReward: 8,
  },
  {
    id: 'book-friends-2',
    dimension: 'charm',
    source: 'builtin',
    sourceLabel: '精读 · 人性的弱点',
    bookId: 'book-friends',
    bookTitle: '人性的弱点',
    bookAuthor: '晴语原创精读 · 致敬戴尔·卡耐基',
    bookCoverColor: '#B84B59',
    chapterId: 'book-friends-ch-1',
    chapterIndex: 1,
    chapterTitle: '第一章 · 破冰好感与看见他人',
    sectionIndex: 2,
    sectionTitle: '第一章 · 破冰好感与看见他人',
    title: '不轻易批评、指责与抱怨',
    summary: '直接指责很少让人变好，只会瞬间启动辩护本能；把评判换成好奇与理解，沟通大门才会敞开。',
    coreMechanism:
      '人性底层都有强烈的自尊保护机制，一旦听到批评和抱怨，大脑会立刻把精力花在“找借口证明我没错”上，根本听不进改进建议。克制住脱口而出的责怪，先试着理解对方当时的局限，反而更容易让对方主动反思和配合。',
    lifeCase:
      '策划小吴把活动物料少印了两百份，现场发现时负责人阿涛差点脱口骂人。他硬生生咽回去，改成温和问：“是不是临时改版通知晚了？没关系，咱们先看看附近快印店来不来得及补印。”小吴又愧疚又感激，二十分钟就高效补救回来。',
    commonPitfall:
      '出了小纰漏就忙着翻旧账数落“你怎么连这点小事都办不好”，结果问题没解决，关系先结了冰。',
    mantra: '责备只会招来防卫，先稳住人再一起修事。',
    exampleDialogue:
      '“这次交接确实有点赶，中间可能信息漏同步了。咱们先不纠结前面，看看现在怎么补上最省事？”',
    xpReward: 8,
  },
  {
    id: 'book-friends-3',
    dimension: 'charm',
    source: 'builtin',
    sourceLabel: '精读 · 人性的弱点',
    bookId: 'book-friends',
    bookTitle: '人性的弱点',
    bookAuthor: '晴语原创精读 · 致敬戴尔·卡耐基',
    bookCoverColor: '#B84B59',
    chapterId: 'book-friends-ch-1',
    chapterIndex: 1,
    chapterTitle: '第一章 · 破冰好感与看见他人',
    sectionIndex: 3,
    sectionTitle: '第一章 · 破冰好感与看见他人',
    title: '真诚记住并自然唤出对方名字',
    summary: '一个人的名字是他听过最悦耳的声音；在打招呼和道别时轻轻带出对方名字，好感立刻翻倍。',
    coreMechanism:
      '名字承载着一个人的独特身份认同。在初次见面复述一遍对方名字，不仅能帮你牢牢记住，还能在心理层面释放“我真正在意你这个人，而不是把你当背景板”的温暖信号，迅速消融陌生人之间的客套距离。',
    lifeCase:
      '刚入职新公司第一周，明哲每次跟物业保洁阿姨、前端同事和财务打招呼都会笑着叫出对方的称呼或名字。不到一个月，全楼层的人都觉得他特别亲切靠谱，跨组找人协作时大家都乐意第一时间帮他。',
    commonPitfall:
      '听完对方自我介绍敷衍点点头就忘了，之后全靠“哎、那个谁”含糊带过，或者一分钟连喊五遍名字显得像推销员。',
    mantra: '见字记在心，招呼与告别时自然轻唤一声。',
    exampleDialogue:
      '“你好林然，刚才听你分享那个案例挺受启发的。下次有空再细聊，今天先祝你回去路上顺顺利利，林然。”',
    xpReward: 8,
  },
  {
    id: 'book-friends-4',
    dimension: 'charm',
    source: 'builtin',
    sourceLabel: '精读 · 人性的弱点',
    bookId: 'book-friends',
    bookTitle: '人性的弱点',
    bookAuthor: '晴语原创精读 · 致敬戴尔·卡耐基',
    bookCoverColor: '#B84B59',
    chapterId: 'book-friends-ch-1',
    chapterIndex: 1,
    chapterTitle: '第一章 · 破冰好感与看见他人',
    sectionIndex: 4,
    sectionTitle: '第一章 · 破冰好感与看见他人',
    title: '舒展微笑与开放式初见礼仪',
    summary: '在嘴还没开口前，眼角带笑和舒展的姿态就已经替你递出了“我很高兴见到你”的信号。',
    coreMechanism:
      '情绪具有高度传染性，大脑的情绪系统会优先扫描对方的微表情来判断是否安全。带点眼角笑意的真诚微笑（杜乡微笑）能瞬间降低对方的戒备阈值，哪怕隔着电话线，带着笑意说话时声带共鸣也会显得格外明朗动听。',
    lifeCase:
      '以前去陌生客户公司拜访，思语因为紧张总板着一张严肃脸，客户以为她很难相处。后来进门前她会先想一件开心小事、让眼角自然弯起来再挥手打招呼，好几位客户合作完都说：“第一眼见你笑起来，就觉得这单能合作得很愉快。”',
    commonPitfall:
      '进门紧锁眉头、抱臂低头看手机，或者只在嘴角挤出僵硬的职业假笑，眼神里却透着疏离和不耐烦。',
    mantra: '话未出口笑先行，眼角带暖自带亲和力。',
    exampleDialogue:
      '（迎上去眼神柔和带笑，微微点头）“张哥您好！终于线下见到面了，一路过来挺顺畅的吧？”',
    xpReward: 8,
  },
  {
    id: 'book-friends-5',
    dimension: 'charm',
    source: 'builtin',
    sourceLabel: '精读 · 人性的弱点',
    bookId: 'book-friends',
    bookTitle: '人性的弱点',
    bookAuthor: '晴语原创精读 · 致敬戴尔·卡耐基',
    bookCoverColor: '#B84B59',
    chapterId: 'book-friends-ch-2',
    chapterIndex: 2,
    chapterTitle: '第二章 · 让对方在对话中闪光',
    sectionIndex: 5,
    sectionTitle: '第二章 · 让对方在对话中闪光',
    title: '聊对方真正关心的事',
    summary: '想让一个人觉得你特别会聊天，秘诀不是拼命展示自己多厉害，而是聊进他眼里的光。',
    coreMechanism:
      '每个人都对自己投入了心血的兴趣、作品、宠物或得意经历抱有天然热情。当你把话题重心稳稳放到对方在乎的领域并顺势好奇，对方大脑会释放愉悦的多巴胺，并把这种聊得尽兴的爽感自然关联到你身上。',
    lifeCase:
      '聚会上遇见一位平时寡言的资深工程师，大家聊八卦他全接不上话。小川注意到他表盘上是登山海拔图，随口问起他最难忘的一条徒步路线，对方瞬间打开话匣子眉飞色舞聊了半小时，散场还主动邀小川周末一起去爬山。',
    commonPitfall:
      '不管对方说什么，两句话就拐回“我之前也买过一个更贵的”“我跟你讲我那次更厉害”，把聊天变成个人炫耀秀。',
    mantra: '顺着他眼里的光聊下去，你就是最受欢迎的聊伴。',
    exampleDialogue:
      '“听说你最近迷上了胶片摄影？太酷了，你一般喜欢拍街景还是人像呀，第一卷冲出来是不是特别有成就感？”',
    xpReward: 8,
  },
  {
    id: 'book-friends-6',
    dimension: 'charm',
    source: 'builtin',
    sourceLabel: '精读 · 人性的弱点',
    bookId: 'book-friends',
    bookTitle: '人性的弱点',
    bookAuthor: '晴语原创精读 · 致敬戴尔·卡耐基',
    bookCoverColor: '#B84B59',
    chapterId: 'book-friends-ch-2',
    chapterIndex: 2,
    chapterTitle: '第二章 · 让对方在对话中闪光',
    sectionIndex: 6,
    sectionTitle: '第二章 · 让对方在对话中闪光',
    title: '真诚欣赏对方的独特之处',
    summary: '阿谀奉承让人浑身发毛，而看见别人默默下过功夫的细节并由衷说出口，最能直击人心。',
    coreMechanism:
      '奉承是空洞的（“你真厉害”），带着讨好目的；真诚欣赏是具体的（“你刚才把那么乱的意见三句话理出重点，节奏把控真稳”），源自细心观察。人们极少抗拒被真正看懂，一句走心的具体赞美足以让人开心一整周。',
    lifeCase:
      '活动结束后大家都忙着夸舞台效果，只有嘉宁私信负责后勤签到的实习生：“我注意到今天下雨，你提前在签到台摆了擦雨伞的纸巾和干毛巾，来宾进门都夸贴心，你想得真周到！”那个实习生感动得差点落泪。',
    commonPitfall:
      '逢人就夸“美女真漂亮”“大佬太牛了”，说得既笼统又敷衍，对方不仅不领情，反而觉得你太油滑。',
    mantra: '不夸人尽皆知的皮毛，去夸他默默用心的细节。',
    exampleDialogue:
      '“刚才看你安抚那位着急的阿姨时，语速特意放慢了还先递了杯温水，那种稳得住场面的分寸感真让人佩服。”',
    xpReward: 8,
  },
  {
    id: 'book-friends-7',
    dimension: 'charm',
    source: 'builtin',
    sourceLabel: '精读 · 人性的弱点',
    bookId: 'book-friends',
    bookTitle: '人性的弱点',
    bookAuthor: '晴语原创精读 · 致敬戴尔·卡耐基',
    bookCoverColor: '#B84B59',
    chapterId: 'book-friends-ch-2',
    chapterIndex: 2,
    chapterTitle: '第二章 · 让对方在对话中闪光',
    sectionIndex: 7,
    sectionTitle: '第二章 · 让对方在对话中闪光',
    title: '做专注的接球者让对方畅所欲言',
    summary: '高魅力聊天者往往说得不多，却总能用眼神、点头和一个贴切追问，把对方的故事托起来。',
    coreMechanism:
      '现代生活里人人都急着表达，真正全神贯注倾听的人极其稀缺。当你身体微微前倾、不急着抢话、抓住对方话里的关键情绪词顺手追问一句“当时你怎么想到的？”，对方会在酣畅淋漓的倾诉里觉得你格外懂他、极具魅力。',
    lifeCase:
      '一次行业晚宴上，文博话并不多，只是认真听同桌创业者聊起踩坑经历，并在关键处问了两个很走心的问题。结果晚宴结束后，那位前辈逢人就夸文博“见识深、特别聊得来”，还主动给他介绍了重要资源。',
    commonPitfall:
      '对方正讲到兴头上，你眼神飘去刷手机，或者急着插话纠正一个小无关紧要的年份细节，把兴致彻底打断。',
    mantra: '少抢麦、多接球，用好奇追问把对方托成主角。',
    exampleDialogue:
      '“哇，听起来那一步特别惊险！后来你是怎么在那么短时间里稳住大家心气的呀？”',
    xpReward: 8,
  },
  {
    id: 'book-friends-8',
    dimension: 'charm',
    source: 'builtin',
    sourceLabel: '精读 · 人性的弱点',
    bookId: 'book-friends',
    bookTitle: '人性的弱点',
    bookAuthor: '晴语原创精读 · 致敬戴尔·卡耐基',
    bookCoverColor: '#B84B59',
    chapterId: 'book-friends-ch-2',
    chapterIndex: 2,
    chapterTitle: '第二章 · 让对方在对话中闪光',
    sectionIndex: 8,
    sectionTitle: '第二章 · 让对方在对话中闪光',
    title: '赋予对方适度的重视感',
    summary: '向别人诚恳请教一个小问题或征询他的拿手意见，是最自然拉近关系的高级礼貌。',
    coreMechanism:
      '心理学中的富兰克林效应与价值感需求表明：被他人真心请教和需要，会唤起人们内心的自豪感与善意。请教对方擅长的具体小事（而非丢大麻烦），等于温柔告诉对方“我很看重你的眼光与经验”，对方往往乐意倾囊相助。',
    lifeCase:
      '刚搬到新小区，晚晴想和隔壁种满绿植的邻居熟络起来，却不知道怎么搭话。某天在走廊遇见，她真诚请教：“看您家阳台琴叶榕养得油亮亮的，我刚买一盆老黄叶，是不是浇水太勤了呀？”阿姨立刻热情传授秘籍，从此两家处得像亲戚。',
    commonPitfall:
      '出于客气或者怕麻烦别人，什么都自己闷头硬扛，或者请教时伸手要对方替自己把整件事全包了。',
    mantra: '向他请教他拿手的小事，就是最高级的尊重。',
    exampleDialogue:
      '“知道你对选咖啡豆特别有研究，我想给朋友挑一款不酸、带坚果香的当礼物，你平时最推荐哪款呀？”',
    xpReward: 8,
  },
  {
    id: 'book-friends-9',
    dimension: 'charm',
    source: 'builtin',
    sourceLabel: '精读 · 人性的弱点',
    bookId: 'book-friends',
    bookTitle: '人性的弱点',
    bookAuthor: '晴语原创精读 · 致敬戴尔·卡耐基',
    bookCoverColor: '#B84B59',
    chapterId: 'book-friends-ch-3',
    chapterIndex: 3,
    chapterTitle: '第三章 · 把争辩变成温和共创',
    sectionIndex: 9,
    sectionTitle: '第三章 · 把争辩变成温和共创',
    title: '赢得争论不如赢得人心',
    summary: '在嘴上把对方辩得哑口无言，赢了面子却输了合作；跳出输赢对抗，先问“我们想要什么结果”。',
    coreMechanism:
      '在日常社交与合作中，争论一旦升级为自尊保卫战，逻辑就彻底失效了——即使对方理亏，心里也会记恨你的咄咄逼人。主动松开非要压对方一头的胜负欲，把对话焦点拉回共同目标，既显格局又更容易达成实质结果。',
    lifeCase:
      '家庭聚餐时，舅舅对新能源车提出一些过时看法，表弟差点拿数据逐条怼回去。旁边的书瑶笑着圆场：“舅舅担心冬天续航确实实在，老司机看问题就是稳；现在新款快充比前几年方便多了，回头咱去试驾感受下就知道。”全场其乐融融。',
    commonPitfall:
      '饭局或群聊里为了一个无关大局的小观点非要查百度自证正确，把轻松聚会硬生生吵成辩论赛。',
    mantra: '赢了嘴上输了关系最不划算，松开胜负欲格局更大。',
    exampleDialogue:
      '“其实咱们争半天都是想让这次活动效果更好，不用非分谁对谁错，咱看看把两边的优点揉一块儿行不行？”',
    xpReward: 8,
  },
  {
    id: 'book-friends-10',
    dimension: 'charm',
    source: 'builtin',
    sourceLabel: '精读 · 人性的弱点',
    bookId: 'book-friends',
    bookTitle: '人性的弱点',
    bookAuthor: '晴语原创精读 · 致敬戴尔·卡耐基',
    bookCoverColor: '#B84B59',
    chapterId: 'book-friends-ch-3',
    chapterIndex: 3,
    chapterTitle: '第三章 · 把争辩变成温和共创',
    sectionIndex: 10,
    sectionTitle: '第三章 · 把争辩变成温和共创',
    title: '尊重对方观点避免直接说“你错了”',
    summary: '当众说“你不对”等于直接打对方耳光；换成“我原本也这么想，不过后来发现另一个角度”，对方立刻听得进去。',
    coreMechanism:
      '正面否定会直接触发面子威胁，哪怕你讲的句句是真理，对方也会为了捍卫尊严而死扛到底。用“尊重你的判断 + 补充一个新信息/新视角”做缓冲，相当于帮对方体面升级观点而非推翻他本人，沟通阻力能降掉八成。',
    lifeCase:
      '讨论门店选址时，合伙人坚持看中街角一家租金便宜的铺子。林峰没说“你这想法太外行了”，而是说：“租金确实划算，一开始我也动心；不过我昨晚蹲点看了下，那边傍晚行人全走马路对面，咱要不要再去实测一晚？”合伙人欣然同意。',
    commonPitfall:
      '一听不同意见就脱口而出“不对不对、你根本没搞懂、让我来告诉你真相”，瞬间点燃对抗情绪。',
    mantra: '绝不迎头泼冷水，用“补充一个视角”柔化分歧。',
    exampleDialogue:
      '“你从稳定性角度考虑挺有道理的。我这边刚好看到一组新用户反馈，想补充一个视角，咱一块儿评估下？”',
    xpReward: 8,
  },
  {
    id: 'book-friends-11',
    dimension: 'charm',
    source: 'builtin',
    sourceLabel: '精读 · 人性的弱点',
    bookId: 'book-friends',
    bookTitle: '人性的弱点',
    bookAuthor: '晴语原创精读 · 致敬戴尔·卡耐基',
    bookCoverColor: '#B84B59',
    chapterId: 'book-friends-ch-3',
    chapterIndex: 3,
    chapterTitle: '第三章 · 把争辩变成温和共创',
    sectionIndex: 11,
    sectionTitle: '第三章 · 把争辩变成温和共创',
    title: '先找双方都点头的共识起步',
    summary: '谈分歧别一上来就啃硬骨头，先聊两件双方都认可的小共识，让身体和心态进入“点头频道”。',
    coreMechanism:
      '人一旦在谈话开头连着说“不”，整个心理状态就会锁死在防御模式里；相反，如果在前两句先对齐彼此共同认可的价值观或目标（“咱们都希望交付稳妥、都不想返工”），大脑会进入开放协作状态，后面的分歧就容易谈拢得多。',
    lifeCase:
      '开发和测试因为上线时间吵得不可开交。项目协调人小芸开口先问：“咱们是不是都希望这版发出去别半夜报警？也都想按时下班过周末？”两边齐刷刷点头。紧接着她提议先砍掉一个非核心动效保主流程，五分钟就达成了一致。',
    commonPitfall:
      '一坐下就直奔双方分歧最尖锐的条款互不相让，三分钟把谈判桌聊成战壕。',
    mantra: '先找两点共同认可，进入同频再谈分歧。',
    exampleDialogue:
      '“咱们都觉得这次老客户口碑最重要，也都希望预算花在刀刃上，对吧？在这个前提下，咱们来对比下这两个方案。”',
    xpReward: 8,
  },
  {
    id: 'book-friends-12',
    dimension: 'charm',
    source: 'builtin',
    sourceLabel: '精读 · 人性的弱点',
    bookId: 'book-friends',
    bookTitle: '人性的弱点',
    bookAuthor: '晴语原创精读 · 致敬戴尔·卡耐基',
    bookCoverColor: '#B84B59',
    chapterId: 'book-friends-ch-3',
    chapterIndex: 3,
    chapterTitle: '第三章 · 把争辩变成温和共创',
    sectionIndex: 12,
    sectionTitle: '第三章 · 把争辩变成温和共创',
    title: '换位感受对方的处境与顾虑',
    summary: '说服别人之前，先真正站在对方的鞋子里走一圈，替他说出他没好意思明说的难处。',
    coreMechanism:
      '每个人做决定都是从自己的利益和处境出发的。当你一直强调“我需要你帮我”，对方只会感到压力；而当你先真诚说出对方眼下的难处，并把你的提议翻译成能帮他减负、避险或加分的方案，合作就会水到渠成。',
    lifeCase:
      '想请法务同事加急审一份合同，以前小赵总发“我这边领导催得急，拜托今天一定看完”，经常被排到最后。后来他改成先体谅法务月底单子堆成山，并提前把有变动的三个条款标黄附上对比表，法务二十分钟就帮他审完了。',
    commonPitfall:
      '满嘴都是“我好急、我好难、你帮帮我吧”，丝毫不关心对方手头有多忙、帮了你会不会承担风险。',
    mantra: '先替对方算清难处与好处，合作自然水到渠成。',
    exampleDialogue:
      '“知道你们月底封账特别忙，我提前把差异项全标成黄色了，这样你只要核对这三处就行，能省不少时间，你看方便下午顺手过一下吗？”',
    xpReward: 8,
  },
  {
    id: 'book-friends-13',
    dimension: 'charm',
    source: 'builtin',
    sourceLabel: '精读 · 人性的弱点',
    bookId: 'book-friends',
    bookTitle: '人性的弱点',
    bookAuthor: '晴语原创精读 · 致敬戴尔·卡耐基',
    bookCoverColor: '#B84B59',
    chapterId: 'book-friends-ch-4',
    chapterIndex: 4,
    chapterTitle: '第四章 · 柔化建议与留足体面',
    sectionIndex: 13,
    sectionTitle: '第四章 · 柔化建议与留足体面',
    title: '先承认自身小失误再提建议',
    summary: '指出别人疏漏前，先自曝一个自己当年也踩过的同类小坑，瞬间卸掉居高临下的说教味。',
    coreMechanism:
      '当一个人觉得你在俯视他时，就算建议再好他也会排斥。先轻描淡写承认“我刚接手这块时也老犯同一个错”，能把“审视者与被审视者”的关系变成“并肩过关的同路人”，大幅缓解对方的羞愧感，让建议听起来格外入耳。',
    lifeCase:
      '实习生发对外邮件忘了抄送关键接口人，紧张得直搓衣角。导师陈姐笑着安慰：“别慌，我头一年干这行还把客户姓氏打错过呢，后来我就养成发邮件前最后填收件人的习惯，你要不要也试试这招？”实习生瞬间松了口气，从此再也没漏过。',
    commonPitfall:
      '摆出一副“我从来不犯这种低级错误”的老师姿态训人，让人又尴尬又抵触。',
    mantra: '先聊自己踩过的坑，再递避坑小妙招。',
    exampleDialogue:
      '“我刚做汇报时也老把字号放太小，后排根本看不清。你这页逻辑已经很棒了，要是把标题放大两号，明天全场一眼就能抓住重点。”',
    xpReward: 8,
  },
  {
    id: 'book-friends-14',
    dimension: 'charm',
    source: 'builtin',
    sourceLabel: '精读 · 人性的弱点',
    bookId: 'book-friends',
    bookTitle: '人性的弱点',
    bookAuthor: '晴语原创精读 · 致敬戴尔·卡耐基',
    bookCoverColor: '#B84B59',
    chapterId: 'book-friends-ch-4',
    chapterIndex: 4,
    chapterTitle: '第四章 · 柔化建议与留足体面',
    sectionIndex: 14,
    sectionTitle: '第四章 · 柔化建议与留足体面',
    title: '用商量提问替代居高临下的命令',
    summary: '把“你把这儿改了”换成“咱们试试这样调一下，你觉得会不会更顺？”，尊重感拉满、执行力更高。',
    coreMechanism:
      '没有人喜欢被当成没有思想的执行工具。直接下命令会剥夺对方的自主权，激发隐性敷衍；改成开放式商量提问，既清晰传递了修改方向，又邀请对方贡献智慧——人们永远更愿意把“自己参与定下的主意”做到极致。',
    lifeCase:
      '搬家整理客厅时，以前阿远总指挥家人“把书架放左边、纸箱赶紧拆了”，结果大家越干越气。这次他改口商量：“你看书架靠窗放会不会光线更好？还是你觉得留出通道更方便？”家人兴致勃勃一起出谋划策，半天就收拾得温馨又敞亮。',
    commonPitfall:
      '哪怕心里出发点很好，出口却全是“你必须、你赶紧、照我说的做”，把协作伙伴逼成消极怠工者。',
    mantra: '少下硬邦邦的命令，多用“你觉得这样如何”请他共创。',
    exampleDialogue:
      '“我感觉如果把这段开场挪到案例后面，大家代入感可能会更强，你觉得这么调顺不顺，或者有更好的想法？”',
    xpReward: 8,
  },
  {
    id: 'book-friends-15',
    dimension: 'charm',
    source: 'builtin',
    sourceLabel: '精读 · 人性的弱点',
    bookId: 'book-friends',
    bookTitle: '人性的弱点',
    bookAuthor: '晴语原创精读 · 致敬戴尔·卡耐基',
    bookCoverColor: '#B84B59',
    chapterId: 'book-friends-ch-4',
    chapterIndex: 4,
    chapterTitle: '第四章 · 柔化建议与留足体面',
    sectionIndex: 15,
    sectionTitle: '第四章 · 柔化建议与留足体面',
    title: '给对方留足体面台阶',
    summary: '当众不拆台、私下温和说，哪怕对方犯了错也递上一块好下的台阶，这份体面他会记很久。',
    coreMechanism:
      '面子是人在群体里的心理安全衣。当众揭短或把人逼进死胡同，只会换来破罐破摔或长期心结；而主动替对方留个缓冲台阶（如归因到临时信息变化或沟通匆忙），对方心里其实一清二楚，不仅会悄悄改正，还会对你心生极深敬意。',
    lifeCase:
      '跨部门大群里，合作方同学把旧版报价单发错给了大家，刚发出去就撤不回了。小晴立刻在群里温和接话：“感谢同步初版参考，刚才咱们电话里刚敲定了最新一版折扣，我顺手把更新表补发在下面方便大家核对。”对方私信连声道谢。',
    commonPitfall:
      '在众人面前大声喊“你发错了！连版本都没核对清楚吗？”，图一时痛快却彻底伤了合作情分。',
    mantra: '公开保面子，私下对细节，递出的台阶最值钱。',
    exampleDialogue:
      '“刚才会上节奏太快，那组数据可能还是上周的旧口径，咱俩私下对一下最新数，明天发纪要时顺手更新上去就好。”',
    xpReward: 8,
  },
  {
    id: 'book-friends-16',
    dimension: 'charm',
    source: 'builtin',
    sourceLabel: '精读 · 人性的弱点',
    bookId: 'book-friends',
    bookTitle: '人性的弱点',
    bookAuthor: '晴语原创精读 · 致敬戴尔·卡耐基',
    bookCoverColor: '#B84B59',
    chapterId: 'book-friends-ch-4',
    chapterIndex: 4,
    chapterTitle: '第四章 · 柔化建议与留足体面',
    sectionIndex: 16,
    sectionTitle: '第四章 · 柔化建议与留足体面',
    title: '肯定微小进步激发正向改变',
    summary: '别等对方做到 100 分才吝啬表扬，第一时间看见并点名他的微小改善，他会越来越想做好。',
    coreMechanism:
      '行为心理学里的正向强化规律指出：被及时看见和肯定的好行为，重复出现的概率会成倍增加。无论是带新人、和伴侣磨合还是与朋友相处，抓住对方比上次多努力的一小步真诚夸出口，比反复唠叨一百遍缺点管用得多。',
    lifeCase:
      '伴侣平时总忘把洗完的杯子归位，有天晚饭后顺手把厨房台面擦得干干净净。晓岚没有阴阳怪气说“太阳打西边出来了”，而是眼睛一亮夸道：“哇，台面擦得这么亮，晚上进来倒水心情都变好了！”从那以后伴侣收拾得越来越勤快。',
    commonPitfall:
      '对方刚有一点改善，却泼冷水说“早干嘛去了”“这才哪到哪，离我要求差远了”，直接浇灭改变的火苗。',
    mantra: '看见一点好就及时点亮，人会朝着被夸的方向生长。',
    exampleDialogue:
      '“你这周的周报比上周清晰太多了，结论一眼就能看见！照这个节奏走，下个月汇报肯定特别稳。”',
    xpReward: 8,
  },

  // =========================================================================
  // 第 10 本：《掌控谈话》（book-never-split）— 16 知识点（含锚定卡 kb-11）
  // =========================================================================
  {
    id: 'kb-11',
    dimension: 'charm',
    source: 'builtin',
    sourceLabel: '内置精华 · 社交魅力',
    bookId: 'book-never-split',
    bookTitle: '掌控谈话',
    bookAuthor: '晴语原创精读 · 致敬克里斯·沃斯',
    bookCoverColor: '#9A4658',
    chapterId: 'book-never-split-ch-1',
    chapterIndex: 1,
    chapterTitle: '第一章 · 声音节奏与情绪同频',
    sectionIndex: 1,
    sectionTitle: '第一章 · 声音节奏与情绪同频',
    title: '细节赞美与低压力邀约校准',
    summary: '夸具体审美与选择，邀约给明确画面并大方保留退出权。',
    coreMechanism:
      '泛泛的夸赞容易显得客套，而夸赞对方的“选择、品味或状态细节”会让人觉得被用心欣赏；同理，发出邀约时给出清晰轻量场景（时间 + 轻松项目）并附带无压力台阶，对方答得轻松，拒绝也不尴尬，关系更有韧性。',
    lifeCase:
      '设计沙龙散场后，林深想约聊得来的新朋友周末看展。他没有发模糊的“改天有空约饭”，而是夸了对方分享时选的暖色配色方案，接着提议周日下午去美术馆看半小时插画展顺路喝茶，并笑着补一句“要是想宅家充电也完全没事”，对方爽快答应了。',
    commonPitfall: '只说“有空一起吃饭”，或者对方犹豫时继续追问“那你到底哪天有空”。',
    mantra: '赞美落到具体选择，邀约给出轻松画面与体面台阶。',
    exampleDialogue:
      '“你今天挑的这条焦糖色围巾跟暖光好搭。下周六下午要是有空，去试试那家安静的手冲？要是想在家补觉也完全没关系。”',
    xpReward: 8,
  },
  {
    id: 'book-never-split-2',
    dimension: 'charm',
    source: 'builtin',
    sourceLabel: '精读 · 掌控谈话',
    bookId: 'book-never-split',
    bookTitle: '掌控谈话',
    bookAuthor: '晴语原创精读 · 致敬克里斯·沃斯',
    bookCoverColor: '#9A4658',
    chapterId: 'book-never-split-ch-1',
    chapterIndex: 1,
    chapterTitle: '第一章 · 声音节奏与情绪同频',
    sectionIndex: 2,
    sectionTitle: '第一章 · 声音节奏与情绪同频',
    title: '深夜电台式低沉平稳声线',
    summary: '遇上情绪激动或紧张博弈时，主动放慢语速、压低音调、句尾柔和下落，瞬间稳住对方神经。',
    coreMechanism:
      '人类听觉系统对尖锐急促的声音会本能拉响警报，而像深夜电台主持人那样缓慢、温润、偏低沉的声线会直接触发副交感神经，向对方大脑传递“这里很安全、我在稳稳听你说”的信号，不用争辩就能把现场火药味降下一半。',
    lifeCase:
      '物业大厅里，一位业主因为快递寄错大声发火，前台越解释越大声，场面差点失控。值班经理走过来刻意把语速放慢三成，用低沉平缓的嗓音说：“陈先生，您先坐这儿喘口气，这事我陪您查清楚。”不到一分钟，业主的音量也跟着降了下来。',
    commonPitfall:
      '对方一嗓门拔高，自己下意识也跟着提速抢话飙高音，结果两个人的情绪像叠罗汉一样越吵越炸。',
    mantra: '对方越急我越慢，深夜电台声线稳全局。',
    exampleDialogue:
      '（放慢语速，音调沉稳柔和）“我明白这件事耽误您进度了。咱们先不急，一点一点把眼下最紧要的环节理顺。”',
    xpReward: 8,
  },
  {
    id: 'book-never-split-3',
    dimension: 'charm',
    source: 'builtin',
    sourceLabel: '精读 · 掌控谈话',
    bookId: 'book-never-split',
    bookTitle: '掌控谈话',
    bookAuthor: '晴语原创精读 · 致敬克里斯·沃斯',
    bookCoverColor: '#9A4658',
    chapterId: 'book-never-split-ch-1',
    chapterIndex: 1,
    chapterTitle: '第一章 · 声音节奏与情绪同频',
    sectionIndex: 3,
    sectionTitle: '第一章 · 声音节奏与情绪同频',
    title: '镜像重复最后三个关键词',
    summary: '用轻柔带好奇的微升调复述对方话尾的一到三个关键词，不用追问就能撬出藏在背后的真心话。',
    coreMechanism:
      '人们天生喜爱与自己相似、同频的沟通节奏。当你轻轻镜像重复对方最核心的尾词（例如对方说“我最近实在扛不住这些琐事了”，你轻问“这些琐事？”），对方会瞬间感到被专注倾听，并自然而然地补充更多平时不肯轻易说出的关键信息。',
    lifeCase:
      '谈薪续约时，主管说：“今年部门整体节奏挺紧的，加薪空间不好说。”佳宁没有急着反驳，而是温和镜像了一句：“整体节奏挺紧的？”主管愣了一下，接着主动倒出了真实信息：“主要是上半年预算压在新品上了，等七月复盘倒是有调档名额。”',
    commonPitfall:
      '把镜像做成一字不漏的复读机，或者用冷嘲热讽的语气质问，反而让对方觉得你在阴阳怪气。',
    mantra: '轻声复述关键尾词，带着好奇让对方自己展开。',
    exampleDialogue:
      '对方：“我觉得这版排期风险有点大。” 你（温和微升调）：“风险有点大？”',
    xpReward: 8,
  },
  {
    id: 'book-never-split-4',
    dimension: 'charm',
    source: 'builtin',
    sourceLabel: '精读 · 掌控谈话',
    bookId: 'book-never-split',
    bookTitle: '掌控谈话',
    bookAuthor: '晴语原创精读 · 致敬克里斯·沃斯',
    bookCoverColor: '#9A4658',
    chapterId: 'book-never-split-ch-1',
    chapterIndex: 1,
    chapterTitle: '第一章 · 声音节奏与情绪同频',
    sectionIndex: 4,
    sectionTitle: '第一章 · 声音节奏与情绪同频',
    title: '停顿四秒的黄金留白法则',
    summary: '抛出镜像词或关键问题后，安静微笑数四秒绝不抢话，沉默会温柔替你把真话请出来。',
    coreMechanism:
      '大脑加工深层想法需要两到四秒的缓冲期。很多人害怕安静，问完问题两秒没人接就赶紧替对方填空或改口让步，结果亲手打断了对方的思考；稳稳守住四秒友善的沉默，对方往往会在第三秒吐露出最真实的底牌和顾虑。',
    lifeCase:
      '二手房议价时，中介报完价后，老周只说了一句“这个总价比我们心里预期高了一截”，随后安静地喝了口水停顿四秒。没等老周再开口，中介自己先松口了：“其实房东急着置换，如果您全款节奏快，我再去帮您磨磨价。”',
    commonPitfall:
      '一遇上两秒冷场就浑身难受，慌忙自己打圆场说“呃，要是您觉得不行那按您的来也行”，白白丢掉主动权。',
    mantra: '问完笑笑静待四秒，让沉默替你把真话请出来。',
    exampleDialogue:
      '“听下来这个交付周期确实挺紧的……”（保持温和眼神，安静停顿四秒，等对方主动说明真实底线）',
    xpReward: 8,
  },
  {
    id: 'book-never-split-5',
    dimension: 'charm',
    source: 'builtin',
    sourceLabel: '精读 · 掌控谈话',
    bookId: 'book-never-split',
    bookTitle: '掌控谈话',
    bookAuthor: '晴语原创精读 · 致敬克里斯·沃斯',
    bookCoverColor: '#9A4658',
    chapterId: 'book-never-split-ch-2',
    chapterIndex: 2,
    chapterTitle: '第二章 · 战术共情与负面排雷',
    sectionIndex: 5,
    sectionTitle: '第二章 · 战术共情与负面排雷',
    title: '情绪标注：“听起来你觉得……”',
    summary: '用“听起来……”“感觉你挺在意……”温柔点出对方情绪，不必同意对方立场也能瞬间消融对抗。',
    coreMechanism:
      '脑科学实验证实，当负面情绪被准确命名（情感标注）时，杏仁核的活跃度会迅速下降，前额叶的理性思考随之恢复。用第三人称中性句式（“看起来这件事让你压力不小”）代替“我理解你”，能避免显得敷衍，让对方觉得真正被看懂。',
    lifeCase:
      '合作供应商因为结款流程变长在电话里语气极差。采购经理苏然没争辩公司制度，只温和说了一句：“听起来您特别担心这笔回款耽误月底发工资，心里挺焦急的。”对方瞬间软了下来：“对，就是怕工人拿不到钱，其实咱合作三年我信得过你们。”',
    commonPitfall:
      '说“我完全懂你，但是公司规定没办法”，这句“但是”会把前面所有的理解瞬间清零。',
    mantra: '多用“听起来/看起来”，点亮情绪不加“但是”。',
    exampleDialogue:
      '“听起来你挺担心这个方案临时改动，会让你们之前两周的投入白费，对吗？”',
    xpReward: 8,
  },
  {
    id: 'book-never-split-6',
    dimension: 'charm',
    source: 'builtin',
    sourceLabel: '精读 · 掌控谈话',
    bookId: 'book-never-split',
    bookTitle: '掌控谈话',
    bookAuthor: '晴语原创精读 · 致敬克里斯·沃斯',
    bookCoverColor: '#9A4658',
    chapterId: 'book-never-split-ch-2',
    chapterIndex: 2,
    chapterTitle: '第二章 · 战术共情与负面排雷',
    sectionIndex: 6,
    sectionTitle: '第二章 · 战术共情与负面排雷',
    title: '提前做负面清单排雷',
    summary: '汇报坏消息或谈棘手事之前，先抢一步说出对方心里最怕、最想吐槽的槽点，把炸药包提前拆掉。',
    coreMechanism:
      '对方憋在心里没说出口的负面猜测，往往比事实本身可怕十倍。当你坦荡抢先替他说出来（“你现在可能觉得我们不够靠谱、临近上线还掉链子”），对方准备好的火气瞬间无处发泄，反而会出于人性温和一面安慰你“也没那么严重，说说怎么解决吧”。',
    lifeCase:
      '因为上游素材延误，设计交付不得不晚两天。子恒给客户打电话一开口就先排雷：“张姐，您听完肯定会觉得我们时间把控不够稳，耽误了您的预热节奏，换成我也着急。”客户居然温和回应：“没事，理解你们也很拼，两天内能保质就行。”',
    commonPitfall:
      '遮遮掩掩、先铺垫五分钟无关好消息，或者拼命给自己找客观借口，结果把对方的火气彻底点燃。',
    mantra: '先替对方说出最坏吐槽，抢先排雷反而得体谅。',
    exampleDialogue:
      '“这次临时调整排期，你可能觉得特别突然、打乱了你原本的节奏，甚至觉得我们沟通不够早。我先把最现实的补救方案带过来了……”',
    xpReward: 8,
  },
  {
    id: 'book-never-split-7',
    dimension: 'charm',
    source: 'builtin',
    sourceLabel: '精读 · 掌控谈话',
    bookId: 'book-never-split',
    bookTitle: '掌控谈话',
    bookAuthor: '晴语原创精读 · 致敬克里斯·沃斯',
    bookCoverColor: '#9A4658',
    chapterId: 'book-never-split-ch-2',
    chapterIndex: 2,
    chapterTitle: '第二章 · 战术共情与负面排雷',
    sectionIndex: 7,
    sectionTitle: '第二章 · 战术共情与负面排雷',
    title: '追求“你说得对”而非敷衍的“好的”',
    summary: '“行吧、你是对的”往往只是想赶紧结束对话；只有当对方脱口而出“你说得太对了”，信任才真正达成。',
    coreMechanism:
      '职场和生活里充满了假性答应——嘴上说“好的没问题”，转头根本不执行。当你用自己的话把对方的处境、难处与真实诉求完整复述出来，精准戳中他心里最隐秘的痒处时，他发自内心的那句“没错，就是这样”，才是真正愿意跟你并肩推进的起点。',
    lifeCase:
      '团队推行新工时工具遭到集体抵触，大家嘴上答应“好的”，私下全没人用。主管阿明停下催促，复述了大家的处境：“大伙不是不想透明，是每天下班本来就累，再填十几个繁琐选项实在让人崩溃，感觉像被监视一样。”同事齐声说：“对！就是这个意思！”随后共同砍掉了多余字段，推进立刻顺畅了。',
    commonPitfall:
      '听到对方敷衍回一句“行吧你说了算”就沾沾自喜以为谈成了，事后才发现处处卡壳。',
    mantra: '别信敷衍的“好的”，复述到对方点头说“就是这样”。',
    exampleDialogue:
      '“听下来，你最在意的其实不是多干这点活，而是临时变动没人提前商量，让你觉得努力没被尊重，对吗？”',
    xpReward: 8,
  },
  {
    id: 'book-never-split-8',
    dimension: 'charm',
    source: 'builtin',
    sourceLabel: '精读 · 掌控谈话',
    bookId: 'book-never-split',
    bookTitle: '掌控谈话',
    bookAuthor: '晴语原创精读 · 致敬克里斯·沃斯',
    bookCoverColor: '#9A4658',
    chapterId: 'book-never-split-ch-2',
    chapterIndex: 2,
    chapterTitle: '第二章 · 战术共情与负面排雷',
    sectionIndex: 8,
    sectionTitle: '第二章 · 战术共情与负面排雷',
    title: '用温和幽默稀释僵硬气压',
    summary: '谈判或沟通僵住时，一句轻巧自嘲或不伤人的俏皮话，能在不让步的前提下瞬间解冻氛围。',
    coreMechanism:
      '持续紧绷的对抗会让双方陷入隧道视野，只顾着寸步不让。恰到好处的轻幽默能瞬间释放紧张皮质醇，把“你死我活的对手”拉回“都是普通人在商量事”的松弛氛围里，让你笑着守住原则，别人还讨厌不起来。',
    lifeCase:
      '租房谈价格时房东咬死一分不降，气氛僵了半分钟。小宇笑着眨眨眼说：“叔，我连您楼下煎饼摊大妈都混熟了，这回要是搬走我早上都没地儿加双蛋去，您看咱折个中、我直接签两年长约行不行？”房东哈哈大笑，痛快便宜了两百块。',
    commonPitfall:
      '拿对方的痛点或短板开玩笑，或者在对方极度伤心愤怒时强行讲冷笑话，反而显得轻浮没分寸。',
    mantra: '微笑自嘲松气氛，守住底线也留春风。',
    exampleDialogue:
      '“要是按这个通宵节奏干下去，下周复盘会我俩就只能比谁黑眼圈更深啦。不如咱们先保核心两项，把质量稳住？”',
    xpReward: 8,
  },
  {
    id: 'book-never-split-9',
    dimension: 'charm',
    source: 'builtin',
    sourceLabel: '精读 · 掌控谈话',
    bookId: 'book-never-split',
    bookTitle: '掌控谈话',
    bookAuthor: '晴语原创精读 · 致敬克里斯·沃斯',
    bookCoverColor: '#9A4658',
    chapterId: 'book-never-split-ch-3',
    chapterIndex: 3,
    chapterTitle: '第三章 · 用“不”与校准提问掌舵',
    sectionIndex: 9,
    sectionTitle: '第三章 · 用“不”与校准提问掌舵',
    title: '允许对方先说“不”获得安全感',
    summary: '把“现在方便聊吗”换成“现在聊五分钟是不是不太方便”，给对方说“不”的权利，反而更易打开话门。',
    coreMechanism:
      '人们被逼着说“是”的时候，心里往往充满警惕，生怕一答应就被套牢；而当被允许说“不”时，大脑瞬间获得自主掌控感与安全感，戒备卸下后反而更容易坦诚回应，哪怕在失联很久的沟通里也能迅速重启回复。',
    lifeCase:
      '合作客户发完报价后消失了一周，小琳发了两条“您考虑得怎么样了”全都石沉大海。她换了一句允许说“不”的消息：“李总，这个项目您是不是暂时不打算推进了？”不到十分钟，对方立刻回电解释内部在走审批，下周一就能签约。',
    commonPitfall:
      '步步紧逼连环发问“你觉得我这个提议对不对？是不是挺合理的？”，把对方逼得只想立刻逃跑。',
    mantra: '给对方说“不”的安全感，真诚对话才算开始。',
    exampleDialogue:
      '“周三下午对一下方案，这个时间是不是刚好和你别的安排撞车了？”',
    xpReward: 8,
  },
  {
    id: 'book-never-split-10',
    dimension: 'charm',
    source: 'builtin',
    sourceLabel: '精读 · 掌控谈话',
    bookId: 'book-never-split',
    bookTitle: '掌控谈话',
    bookAuthor: '晴语原创精读 · 致敬克里斯·沃斯',
    bookCoverColor: '#9A4658',
    chapterId: 'book-never-split-ch-3',
    chapterIndex: 3,
    chapterTitle: '第三章 · 用“不”与校准提问掌舵',
    sectionIndex: 10,
    sectionTitle: '第三章 · 用“不”与校准提问掌舵',
    title: '用“如何/什么”替代“为什么”',
    summary: '问“为什么”总带着审问和指责味，换成“是什么让你有顾虑”“我们如何一起解决”，瞬间转成同盟。',
    coreMechanism:
      '从小到大，“你为什么这么做”常常伴随着被批评和问责的记忆，很容易让人立刻进入防御狡辩状态。改用开放式的“什么”和“如何”校准提问，不仅毫无攻击性，还能温和引导对方把注意力放回现实困难和解决方案上。',
    lifeCase:
      '搭档突然提出想退出筹备已久的活动小组，阿峰差点脱口问“你为什么突然撂挑子啊”。他及时转念温和问：“是最近手头哪块压力太大，让你觉得这块不好兼顾了吗？”搭档立刻敞开心扉，原来是家里老人住院，两人很快调整了分工。',
    commonPitfall:
      '情绪一急就甩出“你为什么不早说”“你怎么能这么想”，把原本能解决的问题聊成互相指责。',
    mantra: '少问带刺的“为什么”，多用“什么/如何”并肩解题。',
    exampleDialogue:
      '“目前这个方案里，是什么地方让你觉得落地起来最拿不准？咱们一起来看看怎么把风险降下来。”',
    xpReward: 8,
  },
  {
    id: 'book-never-split-11',
    dimension: 'charm',
    source: 'builtin',
    sourceLabel: '精读 · 掌控谈话',
    bookId: 'book-never-split',
    bookTitle: '掌控谈话',
    bookAuthor: '晴语原创精读 · 致敬克里斯·沃斯',
    bookCoverColor: '#9A4658',
    chapterId: 'book-never-split-ch-3',
    chapterIndex: 3,
    chapterTitle: '第三章 · 用“不”与校准提问掌舵',
    sectionIndex: 11,
    sectionTitle: '第三章 · 用“不”与校准提问掌舵',
    title: '温柔拒绝对方的“如何做到”反问',
    summary: '遇到不合理硬塞的需求，别硬邦邦喊“不行”，用一句真诚的“您看这怎么能做得到呢”把球温柔交回对方。',
    coreMechanism:
      '直接说“我做不到”容易被贴上“不配合”的标签，而用平稳温和的语气反问“我手头还有两个明天上线的大版本，您看我要怎么安排才能同时保质完成这件呢？”，等于请对方亲自面对现实约束，让对方自己主动松口减压或调整优先级。',
    lifeCase:
      '周五下班前，临时插单要求把三天的设计活压缩到今晚交付。设计师夏桐没硬顶着吵，而是摊开排期表温和问：“我很想帮活动赶出来，不过现在主视觉还没定稿，您看我要怎么做才能既保质量又不耽误主流程上线？”对方看了看表，立刻改口说周一中午交就行。',
    commonPitfall:
      '要么咬牙硬吞下来熬通宵憋一肚子火，要么冷冰冰顶一句“没空，爱找谁找谁”，把合作关系搞僵。',
    mantra: '不硬顶也不硬扛，一句“我该怎么做得到”交回现实题。',
    exampleDialogue:
      '“我很希望能帮咱们把成本压下来，但目前原材料就已经占了八成，您看这个预算下我们怎么才能既不降品质又做出来呢？”',
    xpReward: 8,
  },
  {
    id: 'book-never-split-12',
    dimension: 'charm',
    source: 'builtin',
    sourceLabel: '精读 · 掌控谈话',
    bookId: 'book-never-split',
    bookTitle: '掌控谈话',
    bookAuthor: '晴语原创精读 · 致敬克里斯·沃斯',
    bookCoverColor: '#9A4658',
    chapterId: 'book-never-split-ch-3',
    chapterIndex: 3,
    chapterTitle: '第三章 · 用“不”与校准提问掌舵',
    sectionIndex: 12,
    sectionTitle: '第三章 · 用“不”与校准提问掌舵',
    title: '识别“公平”标签背后的情绪信号',
    summary: '当对方突然说“这不公平”时，别急着被愧疚感牵着让步，停下来请对方具体说说哪块觉得委屈。',
    coreMechanism:
      '“公平”是谈判和日常争执中最具情感冲击力的词，常会让人出于自证善良而仓促妥协。面对这句话时，稳住心态回应“我一直希望咱们处得公平，如果哪里让你觉得不对等，随时告诉我咱们停下来重新理一理”，就能瞬间把情绪施压转回客观事实。',
    lifeCase:
      '合伙做副业分红时，搭档突然冒出一句：“按现在比例分，我觉得对我不太公平。”明杰没有被激怒也没慌忙让利，而是平静地说：“咱们合伙最看重透明公平，你具体说说哪块投入你觉得没算进去，咱们摊开账本重新核。”聊透后发现只是一笔外包垫款漏记了。',
    commonPitfall:
      '一听对方喊“不公平”就心虚立刻退让，或者气急败坏回呛“我还觉得我不公平呢”，让误会越滚越大。',
    mantra: '听见“公平”先停顿，温和请对方指出具体哪一项。',
    exampleDialogue:
      '“我绝对不想让你觉得吃亏。咱们先停一下，你告诉我具体是哪一块让你觉得不公平，我们当场核清楚。”',
    xpReward: 8,
  },
  {
    id: 'book-never-split-13',
    dimension: 'charm',
    source: 'builtin',
    sourceLabel: '精读 · 掌控谈话',
    bookId: 'book-never-split',
    bookTitle: '掌控谈话',
    bookAuthor: '晴语原创精读 · 致敬克里斯·沃斯',
    bookCoverColor: '#9A4658',
    chapterId: 'book-never-split-ch-4',
    chapterIndex: 4,
    chapterTitle: '第四章 · 合作式协商与守住边界',
    sectionIndex: 13,
    sectionTitle: '第四章 · 合作式协商与守住边界',
    title: '锚定预期与区间报价策略',
    summary: '谈薪、报价或定时间别只报一个光秃秃的底价，给出合理的市场参考区间，更有余地也显专业。',
    coreMechanism:
      '心理学的锚定效应表明，先出现的数字区间会成为对方衡量高低的标尺。用真实市场行情或同类案例给出一个合理范围（将你的目标值放在区间偏下沿或中段），既显得客观有依据，又给双方留出了温和协商而不伤感情的弹性空间。',
    lifeCase:
      '自由插画师小禾接商业绘本约稿，以前怕吓跑甲方总一上来就报最低价，结果对方还继续砍。后来她先分享行业同类精细度的报价区间，再结合本次工期给出清晰档位选项，甲方爽快选了中档，比她以前拿到的单价高了三成。',
    commonPitfall:
      '不好意思谈钱而含糊说“您看着给就行”，或者漫天乱叫价毫无依据，让对方失去信任感。',
    mantra: '用客观区间定锚点，既有底气又留协商余地。',
    exampleDialogue:
      '“按目前市场里同类定制项目的标准，一般区间在八千到一万二左右；咱们这次周期紧一点，我给您按九千五含两轮微调来排，您看合适吗？”',
    xpReward: 8,
  },
  {
    id: 'book-never-split-14',
    dimension: 'charm',
    source: 'builtin',
    sourceLabel: '精读 · 掌控谈话',
    bookId: 'book-never-split',
    bookTitle: '掌控谈话',
    bookAuthor: '晴语原创精读 · 致敬克里斯·沃斯',
    bookCoverColor: '#9A4658',
    chapterId: 'book-never-split-ch-4',
    chapterIndex: 4,
    chapterTitle: '第四章 · 合作式协商与守住边界',
    sectionIndex: 14,
    sectionTitle: '第四章 · 合作式协商与守住边界',
    title: '发现非金钱类的低成本高价值筹码',
    summary: '谈不拢时别只死磕价格或输赢，去寻找对你成本极低、但对对方特别值钱的交换条件。',
    coreMechanism:
      '僵局往往是因为双方只盯着单一维度（如价格、工期）做零和拉锯。把桌面扩大——加入付款周期、交付顺序、宣传署名、灵活弹性或后续优先权等非金钱筹码——常常能用极小代价换来对方痛快点头，把“折中妥协”变成真正的双赢。',
    lifeCase:
      '求职谈薪时，公司受限于职级带宽实在无法再加两千元月薪。林涛没有僵持，而是温和提议：“月薪可以按职级上限来，那能不能帮我争取入职满半年一次绩效调薪评估，加上每周一天远程办公？”HR 与主管欣然同意，双方都很满意。',
    commonPitfall:
      '只认死理盯着唯一条件互相消耗，最后要么谈崩散伙，要么一方委屈吞下苦果。',
    mantra: '跳出单一条件拉锯，用低成本高价值筹码换双赢。',
    exampleDialogue:
      '“单价实在已经是底线了，不过如果您这周能确定排期，我可以免费多送您一套适配手机端的延展尺寸，帮您省下二次外包费。”',
    xpReward: 8,
  },
  {
    id: 'book-never-split-15',
    dimension: 'charm',
    source: 'builtin',
    sourceLabel: '精读 · 掌控谈话',
    bookId: 'book-never-split',
    bookTitle: '掌控谈话',
    bookAuthor: '晴语原创精读 · 致敬克里斯·沃斯',
    bookCoverColor: '#9A4658',
    chapterId: 'book-never-split-ch-4',
    chapterIndex: 4,
    chapterTitle: '第四章 · 合作式协商与守住边界',
    sectionIndex: 15,
    sectionTitle: '第四章 · 合作式协商与守住边界',
    title: '核实落地细节防止口头空头支票',
    summary: '口头说好不算真正落地，收尾顺手问一句“接下来具体怎么衔接、谁容易卡壳”，把承诺锁实。',
    coreMechanism:
      '很多约定在会上气氛融洽地答应了，会后却因为涉及第三方的阻力或执行细节没对齐而黄掉。在收尾用两句轻松的“如何执行”校准提问，把时间节点、责任人和潜在卡点当场说透，既不显得不信任对方，又能把翻车率降到最低。',
    lifeCase:
      '装修师傅口头打包票“下周五肯定装完橱柜”，以前吃过亏的阿凯这次笑着追问了一句：“师傅，那板材周三能进场吗？要是电梯预约或者物业手续那边卡住了，咱怎么提前防着点？”师傅一拍脑袋想起还要提前报备尺寸，避免了一整周的延误。',
    commonPitfall:
      '谈完气氛一好就急着握手散场，不好意思确认交付时间与责任人，事后扯皮谁也说不清。',
    mantra: '口头答应不算完，追问一步落地细节才算数。',
    exampleDialogue:
      '“太好了，方向咱们完全对齐了！为了后面顺顺当当的，您看周三前咱们怎么确认初稿？中间还有没有其他部门需要提前打招呼？”',
    xpReward: 8,
  },
  {
    id: 'book-never-split-16',
    dimension: 'charm',
    source: 'builtin',
    sourceLabel: '精读 · 掌控谈话',
    bookId: 'book-never-split',
    bookTitle: '掌控谈话',
    bookAuthor: '晴语原创精读 · 致敬克里斯·沃斯',
    bookCoverColor: '#9A4658',
    chapterId: 'book-never-split-ch-4',
    chapterIndex: 4,
    chapterTitle: '第四章 · 合作式协商与守住边界',
    sectionIndex: 16,
    sectionTitle: '第四章 · 合作式协商与守住边界',
    title: '温和而坚定的底线守候',
    summary: '真正有魅力的协商不是一味迁就，不成交好过委屈成交；态度永远春风化雨，底线稳如磐石。',
    coreMechanism:
      '害怕谈崩而不断退让底线，最终换来的往往是充满怨气的糟糕合作。在谈话前先明确自己的底线与替代方案，沟通中保持极高善意与尊重，但触及原则时微笑着稳稳站住——敢于体面离开的人，反而最能赢得对方的长期敬重。',
    lifeCase:
      '朋友介绍一个私单，对方要求免费先出三套完整方案试稿再谈价格。设计师若岚没有生硬拉黑，而是微笑回复：“特别理解您想看风格匹配度，这是我过往类似案例集供您参考；完整定制方案投入很大，咱们定好基础定金我就全力帮您画，要是暂时不合适也没关系，以后有机会再合作。”对方反而觉得她专业靠谱，爽快付了定金。',
    commonPitfall:
      '要么为了维持表面和气不断突破底线事后委屈爆炸，要么一守底线就脸色难看、语气充满攻击性。',
    mantra: '语气如春风般温和，底线像山石般稳当。',
    exampleDialogue:
      '“特别珍惜跟您合作的机会，不过这个周期确实超出了我们能保证品质的底线。如果这次时间实在凑不上，咱们留着下次充裕些再合作，绝不糊弄您。”',
    xpReward: 8,
  },

  // =========================================================================
  // 第 11 本：《亲密关系》（book-intimate）— 16 知识点（含锚定卡 kb-5）
  // =========================================================================
  {
    id: 'kb-5',
    dimension: 'care',
    source: 'builtin',
    sourceLabel: '内置精华 · 边界与体贴',
    bookId: 'book-intimate',
    bookTitle: '亲密关系',
    bookAuthor: '晴语原创精读 · 致敬罗兰·米勒',
    bookCoverColor: '#6D7F53',
    chapterId: 'book-intimate-ch-1',
    chapterIndex: 1,
    chapterTitle: '第一章 · 边界安全与依恋觉察',
    sectionIndex: 1,
    sectionTitle: '第一章 · 边界安全与依恋觉察',
    title: '课题分离与互惠压力释放',
    summary: '真正的体贴是尊重边界、释放压力，而不是包办与委屈自己。',
    coreMechanism:
      '分清“什么是我的课题，什么是对方的课题”。真诚表达善意与提供选择是我的课题；对方是否接受、按什么节奏回应是对方的课题。在对方精力低谷时主动撤掉人情或邀约压力，反而最能建立长期信任。',
    lifeCase:
      '好友刚换新工作忙得焦头烂额，周末临时取消了原定的聚餐。林溪没有追问“是不是不想见我了”，也没有硬要跑去对方楼下送饭，而是轻松回了一句让对方先按自己节奏缓一缓。两周后好友忙完，第一时间约她去喝了最爱的手冲。',
    commonPitfall: '对方客气推辞后还坚持硬塞，或嘴上说“没事”却暗中期待回报，让关心变成负担。',
    mantra: '我真诚递出温暖，也大方尊重你的节奏。',
    exampleDialogue: '“好呀，那你先按自己节奏来，哪天想喝咖啡随时喊我。”',
    xpReward: 8,
  },
  {
    id: 'book-intimate-2',
    dimension: 'care',
    source: 'builtin',
    sourceLabel: '精读 · 亲密关系',
    bookId: 'book-intimate',
    bookTitle: '亲密关系',
    bookAuthor: '晴语原创精读 · 致敬罗兰·米勒',
    bookCoverColor: '#6D7F53',
    chapterId: 'book-intimate-ch-1',
    chapterIndex: 1,
    chapterTitle: '第一章 · 边界安全与依恋觉察',
    sectionIndex: 2,
    sectionTitle: '第一章 · 边界安全与依恋觉察',
    title: '依恋类型觉察与安全基地',
    summary: '读懂焦虑型渴望确认、回避型需要透气空间，不再把彼此的防御模式误解为“不爱了”。',
    coreMechanism:
      '亲密关系心理学指出，面对压力时，偏焦虑的人会靠不停确认和靠近来找安全感，偏回避的人则会靠退回独处来给情绪降温。看懂这只是两种不同的自我保护习惯，主动约定“给你独处但不失联”的规则，就能一起长出稳固的安全基地。',
    lifeCase:
      '小冉每次吵架都想立刻聊透，伴侣阿哲却总想先安静半小时，过去两人因此互相指责“你不爱我”和“你逼太紧”。后来他们聊透了各自的依恋习惯，约定阿哲需要安静时必须先抱一下小冉并说清半小时后回来，安全感瞬间稳了很多。',
    commonPitfall:
      '把回避型的短暂沉默当成蓄意冷暴力，或者把焦虑型的反复求确认当成无理取闹，互相贴上坏标签。',
    mantra: '看见彼此的依恋习惯，给确认也给透气空间。',
    exampleDialogue:
      '“我知道你累的时候需要安静放空一会儿，我不催你；你只要提前跟我说一声大概几点聊，我心里就踏实了。”',
    xpReward: 8,
  },
  {
    id: 'book-intimate-3',
    dimension: 'care',
    source: 'builtin',
    sourceLabel: '精读 · 亲密关系',
    bookId: 'book-intimate',
    bookTitle: '亲密关系',
    bookAuthor: '晴语原创精读 · 致敬罗兰·米勒',
    bookCoverColor: '#6D7F53',
    chapterId: 'book-intimate-ch-1',
    chapterIndex: 1,
    chapterTitle: '第一章 · 边界安全与依恋觉察',
    sectionIndex: 3,
    sectionTitle: '第一章 · 边界安全与依恋觉察',
    title: '保持独立自我与共同成长',
    summary: '好的亲密关系不是把自己完全融进对方生活里，而是像并肩扎根的两棵树，各自丰盈又彼此照耀。',
    coreMechanism:
      '过度捆绑会让伴侣承受“必须为我所有情绪负责”的沉重压力，也会让关系逐渐失去新鲜氧气。保留各自的朋友圈、独处爱好与个人成长节奏，不仅能让彼此把外面的鲜活故事带回家里，更能在关系里稳住从容不迫的底气。',
    lifeCase:
      '谈恋爱第一年，诗涵几乎推掉了所有闺蜜聚会和画画课，整天盯着伴侣下班时间，反而越来越焦虑。后来她重新捡起周六上午的水彩课和每周一次朋友下午茶，伴侣不仅没觉得疏远，还笑着说：“看你画画发光的样子，我每天都更喜欢你了。”',
    commonPitfall:
      '为了证明在乎而放弃一切个人爱好与社交，或者要求伴侣 24 小时事事同步，把亲密过成窒息。',
    mantra: '亲密不等于捆绑，各自丰盈才能相伴长久。',
    exampleDialogue:
      '“周六上午你放心去和球友打球，我正好去上陶艺课，下午四点咱们在老地方汇合吃晚饭！”',
    xpReward: 8,
  },
  {
    id: 'book-intimate-4',
    dimension: 'care',
    source: 'builtin',
    sourceLabel: '精读 · 亲密关系',
    bookId: 'book-intimate',
    bookTitle: '亲密关系',
    bookAuthor: '晴语原创精读 · 致敬罗兰·米勒',
    bookCoverColor: '#6D7F53',
    chapterId: 'book-intimate-ch-1',
    chapterIndex: 1,
    chapterTitle: '第一章 · 边界安全与依恋觉察',
    sectionIndex: 4,
    sectionTitle: '第一章 · 边界安全与依恋觉察',
    title: '期待显性化：告别“你应该懂我”',
    summary: '再爱你的人也没有读心术；把藏在心里的委屈和小愿望大方说出来，比默默生闷气幸福一百倍。',
    coreMechanism:
      '心理学里的“透明错觉”会让我们误以为伴侣理应一眼看穿我们的心思，一旦对方没猜中，就会得出“你不够在乎我”的伤人结论。把隐形期待直接翻译成温和、具体的请求，相当于递给对方一张清晰的“让我开心说明书”。',
    lifeCase:
      '生日前一周，若彤其实很想吃那家新开的法式甜品店，却什么也不说等着伴侣自己发现。以前因此闹过好几次不愉快，今年她笑着直接发了店铺链接过去：“今年生日特别想和你去吃这家开心果蛋糕，你帮我订个窗边位好不好？”两个人过得甜极了。',
    commonPitfall:
      '嘴上赌气说“我没事、随便你、不用管我”，心里却期待对方猜出八层潜台词，猜错就立刻冷脸。',
    mantra: '爱不是猜谜考试，想要什么就温柔直说。',
    exampleDialogue:
      '“今天在公司有点委屈，我现在不需要讲道理，就想你抱我五分钟，听我吐槽完再一起去吃碗热面。”',
    xpReward: 8,
  },
  {
    id: 'book-intimate-5',
    dimension: 'care',
    source: 'builtin',
    sourceLabel: '精读 · 亲密关系',
    bookId: 'book-intimate',
    bookTitle: '亲密关系',
    bookAuthor: '晴语原创精读 · 致敬罗兰·米勒',
    bookCoverColor: '#6D7F53',
    chapterId: 'book-intimate-ch-2',
    chapterIndex: 2,
    chapterTitle: '第二章 · 打破追逃与脆弱表达',
    sectionIndex: 5,
    sectionTitle: '第二章 · 打破追逃与脆弱表达',
    title: '识别争吵中的“追逃循环”',
    summary: '很多争吵不是谁变坏了，而是陷入“你越逃我越追、你越追我越逃”的怪圈；先喊停把循环当共同敌人。',
    coreMechanism:
      '情绪取向疗法发现，八成伴侣冲突本质都是同一个剧本：一方因为害怕失去联结而不断追问指责（追），另一方因为害怕被批评搞砸而沉默躲开（逃），双方行为恰好互相坐实了对方的恐惧。只要有一方先点破“咱们又掉进追逃怪圈啦”，对抗就会立刻瓦解。',
    lifeCase:
      '每次聊到过年去哪家，佳琪一着急语速就飙升连环发问，丈夫越听越压力大直接沉默刷手机，佳琪更崩溃。后来他们给这个模式起了个外号叫“老剧本”。某次刚要吵起来，丈夫突然苦笑说：“停一下，老剧本又上线了，其实我不是敷衍，是怕说错让你生气。”两人瞬间破功笑出声。',
    commonPitfall:
      '只盯着对方的反应指责（“你为什么总躲着”“你为什么总逼我”），完全没看见彼此其实都在求安全感。',
    mantra: '敌人不是对方，而是那个“一追一逃”的旧循环。',
    exampleDialogue:
      '“等等，我发现我刚才又开始连环追问，你又快想躲进壳里了。咱们先停两秒，我不是想指责你，只是有点着急想跟你站在一起。”',
    xpReward: 8,
  },
  {
    id: 'book-intimate-6',
    dimension: 'care',
    source: 'builtin',
    sourceLabel: '精读 · 亲密关系',
    bookId: 'book-intimate',
    bookTitle: '亲密关系',
    bookAuthor: '晴语原创精读 · 致敬罗兰·米勒',
    bookCoverColor: '#6D7F53',
    chapterId: 'book-intimate-ch-2',
    chapterIndex: 2,
    chapterTitle: '第二章 · 打破追逃与脆弱表达',
    sectionIndex: 6,
    sectionTitle: '第二章 · 打破追逃与脆弱表达',
    title: '脆弱表达替代冷战与尖刺防御',
    summary: '愤怒和冷脸只是穿在最外面的刺猬盔甲，卸下盔甲说出底下的害怕和在乎，最能软化对方的心。',
    coreMechanism:
      '愤怒是一种次级保护情绪，它底下藏着的往往是更柔软的原发感受——比如孤单、担心、害怕不被重视。当你用尖刺攻击或冷战惩罚时，对方只能举盾反击；而当你坦诚说出底层脆弱，伴侣的保护欲与共情本能会被瞬间唤醒。',
    lifeCase:
      '伴侣聚会晚归又忘了发消息，小雯气得想等他进门就甩脸色锁卧室门。门开那一刻她深吸一口气，没有讽刺“你还知道回来啊”，而是红着眼眶轻声说：“十一点还没见你消息，我特别怕你路上出事，一个人等得有点心慌。”伴侣瞬间愧疚地紧紧抱住她连声道歉。',
    commonPitfall:
      '越是在乎、越是难过，嘴上偏偏说得越狠越绝情（“爱回不回，反正你心里也没我”），把爱人越推越远。',
    mantra: '脱掉尖刺盔甲，说出愤怒底下的害怕与在乎。',
    exampleDialogue:
      '“我刚才语气冲不是想跟你吵架，其实是看你这两天没怎么跟我说话，心里有点孤单，怕咱们慢慢生分了。”',
    xpReward: 8,
  },
  {
    id: 'book-intimate-7',
    dimension: 'care',
    source: 'builtin',
    sourceLabel: '精读 · 亲密关系',
    bookId: 'book-intimate',
    bookTitle: '亲密关系',
    bookAuthor: '晴语原创精读 · 致敬罗兰·米勒',
    bookCoverColor: '#6D7F53',
    chapterId: 'book-intimate-ch-2',
    chapterIndex: 2,
    chapterTitle: '第二章 · 打破追逃与脆弱表达',
    sectionIndex: 7,
    sectionTitle: '第二章 · 打破追逃与脆弱表达',
    title: '把“你总是”换成“我需要”',
    summary: '“你总是、你从来不”自带全盘否定和翻旧账属性；换成“这件事让我有点……我希望咱们……”，对方才愿意配合。',
    coreMechanism:
      '绝对化指控（“你永远只顾着自己”）会让大脑瞬间启动反证程序，对方会立刻翻出一百件反例来跟你辩论，彻底偏离当下问题。改用“我”开头的具体陈述加正向小需求，能把审判席变成合作桌，清晰指出怎么调整就能让你舒服。',
    lifeCase:
      '周末原本说好一起大扫除，伴侣吃完午饭又躺回沙发刷手机。以前晓明会直接开火：“你总是光说不练，每次都指望我干！”这次他换了说法：“今天家里确实挺乱，我一个人收拾有点累，你帮我把客厅吸完地，咱们半小时就能一块儿出门看电影。”伴侣二话不说起身干活。',
    commonPitfall:
      '一旦有小不满就把半年前的陈芝麻烂谷子全抖出来，贴上“你这人一直就这样”的终极标签。',
    mantra: '戒掉“你总是”，直说此刻的感受与具体需要。',
    exampleDialogue:
      '“今天出门前临时改计划让我有点手忙脚乱，我希望下次变动前哪怕提前半小时跟我通个气，我心里好有准备。”',
    xpReward: 8,
  },
  {
    id: 'book-intimate-8',
    dimension: 'care',
    source: 'builtin',
    sourceLabel: '精读 · 亲密关系',
    bookId: 'book-intimate',
    bookTitle: '亲密关系',
    bookAuthor: '晴语原创精读 · 致敬罗兰·米勒',
    bookCoverColor: '#6D7F53',
    chapterId: 'book-intimate-ch-2',
    chapterIndex: 2,
    chapterTitle: '第二章 · 打破追逃与脆弱表达',
    sectionIndex: 8,
    sectionTitle: '第二章 · 打破追逃与脆弱表达',
    title: '温柔开场决定 90% 的对话走向',
    summary: '婚姻研究发现，一次谈话的结局在前三分钟就已定调；去掉讽刺和叹气，温和切入就是成功了一大半。',
    coreMechanism:
      '如果开场第一句带着讥讽、质问或高声指责（苛刻开场），对方的心率会在几十秒内飙升进入生理战斗模式，后面再怎么补救都很难收场。先肯定对方的辛苦或善意，再轻声引入想商量的具体小事，整场沟通就会稳稳走在建设性轨道上。',
    lifeCase:
      '想和伴侣商量控制一下双十一冲动下单，思羽没有一上来就摔账单质问“你又乱买一堆破烂”，而是泡好两杯热茶坐到旁边说：“知道你最近忙着挑家里用的东西挺费心，我想跟你好商量下下个月的预算安排，咱留出一笔旅游基金怎么样？”两人愉快敲定了预算表。',
    commonPitfall:
      '憋了一星期不说话，最后忍无可忍挑对方刚进门最累的瞬间冷嘲热讽炸开锅。',
    mantra: '开场前三句不带刺，九成矛盾都能和平谈拢。',
    exampleDialogue:
      '“我知道你最近加班特别累，有件关于下周安排的小事我想跟你商量一下，等你喝完水歇会儿咱们聊五分钟好吗？”',
    xpReward: 8,
  },
  {
    id: 'book-intimate-9',
    dimension: 'care',
    source: 'builtin',
    sourceLabel: '精读 · 亲密关系',
    bookId: 'book-intimate',
    bookTitle: '亲密关系',
    bookAuthor: '晴语原创精读 · 致敬罗兰·米勒',
    bookCoverColor: '#6D7F53',
    chapterId: 'book-intimate-ch-3',
    chapterIndex: 3,
    chapterTitle: '第三章 · 冲突降温与有效修补',
    sectionIndex: 9,
    sectionTitle: '第三章 · 冲突降温与有效修补',
    title: '冲突暂停 20 分钟冷静协议',
    summary: '心跳飙升快说狠话时立刻喊暂停，但必须约定“20 分钟后回来继续聊”，降温不等于冷战逃避。',
    coreMechanism:
      '生理学研究表明，当争吵导致心率超过 100 次/分时，人体肾上腺素激增，前额叶共情和理性能力几乎离线，至少需要 20 分钟脱离刺激才能平复。提前约定“暂停暗号 + 明确回归时间 + 暂停期间不想对方坏话”，能有效阻止伤人狠话脱口而出。',
    lifeCase:
      '装修选瓷砖颜色时，夫妻俩在客厅越说越急、嗓门越来越高。丈夫突然举手比了个暂停手势：“我现在脑子有点发热，怕说出伤你的话。咱俩先各自去喝杯水冷静二十分钟，八点半我来阳台找你接着商量，不是要冷战哦。”二十分钟后再聊，五分钟就选出了两人都满意的米白色。',
    commonPitfall:
      '一言不合直接摔门而出或彻夜拉黑不回消息，留下对方一个人在不安里越想越寒心。',
    mantra: '情绪过载先停二十分钟，说清回来时间绝不冷战。',
    exampleDialogue:
      '“我现在情绪有点太上头了，很怕说出后悔的话。我先去洗把脸安静二十分钟，八点准时回来跟你好好把这件事聊完。”',
    xpReward: 8,
  },
  {
    id: 'book-intimate-10',
    dimension: 'care',
    source: 'builtin',
    sourceLabel: '精读 · 亲密关系',
    bookId: 'book-intimate',
    bookTitle: '亲密关系',
    bookAuthor: '晴语原创精读 · 致敬罗兰·米勒',
    bookCoverColor: '#6D7F53',
    chapterId: 'book-intimate-ch-3',
    chapterIndex: 3,
    chapterTitle: '第三章 · 冲突降温与有效修补',
    sectionIndex: 10,
    sectionTitle: '第三章 · 冲突降温与有效修补',
    title: '发出并接住微小的修补信号',
    summary: '吵架中递一杯温水、拉一下衣角、说一句“我们别吵啦”，都是珍贵的求和暗号；别端着架子把它拍掉。',
    coreMechanism:
      '决定一段关系能否长久的，从来不是“从不吵架”，而是“冲突中能否及时刹住并修补”。修补尝试往往很笨拙、很小声，如果另一方愿意放下输赢架子顺势接住这个台阶，争吵的能量就会瞬间转化成“吵不散”的深层信任。',
    lifeCase:
      '两口子因为旅行攻略拌了半小时嘴，车里一片死寂。开到服务区，男生默默买了女生最爱的热豆浆递过去小声说：“刚才我说话太急了，先喝口热的暖暖胃吧。”女生本来还憋着气，转念一想顺势接过豆浆笑了笑：“好吧，我刚才也有点较真。”一路又恢复了欢声笑语。',
    commonPitfall:
      '对方好不容易拉下脸递出台阶，自己偏要冷哼一声“现在讨好晚了！”，把原本的破冰信号亲手浇灭。',
    mantra: '敢先递台阶是成熟，愿接住台阶是深情。',
    exampleDialogue:
      '“刚刚我声音太大了，对不起。其实我挺在乎你的，咱们先抱一下，冷静下来再接着商量好不好？”',
    xpReward: 8,
  },
  {
    id: 'book-intimate-11',
    dimension: 'care',
    source: 'builtin',
    sourceLabel: '精读 · 亲密关系',
    bookId: 'book-intimate',
    bookTitle: '亲密关系',
    bookAuthor: '晴语原创精读 · 致敬罗兰·米勒',
    bookCoverColor: '#6D7F53',
    chapterId: 'book-intimate-ch-3',
    chapterIndex: 3,
    chapterTitle: '第三章 · 冲突降温与有效修补',
    sectionIndex: 11,
    sectionTitle: '第三章 · 冲突降温与有效修补',
    title: '对事不对人：警惕批评与轻蔑毒药',
    summary: '可以吐槽具体某件事没做好，但绝不翻白眼、嘲讽人品或贬低尊严——轻蔑是亲密关系的头号杀手。',
    coreMechanism:
      '长期关系研究指出，在所有争吵表现里，居高临下的讥讽、嘲笑与人身攻击（轻蔑）对感情的杀伤力最大，它传递的是“我看不起你”，会留下很难愈合的心理裂痕。严守“只谈眼前这一件事，绝不给伴侣人格定性”的底线，吵完才不会伤根基。',
    lifeCase:
      '伴侣开车走错出口绕了十分钟，副驾上的林凯刚想脱口骂“你脑子怎么长的”，立刻咬住舌头改口说：“哎呀这岔口标得太迷糊了，没事咱们慢点开，刚好听完这首歌就到了。”伴侣不仅没紧张，后面一路开得稳稳当当。',
    commonPitfall:
      '一吵架就口不择言人身攻击（“你跟你爸一样自私”“真瞎了眼找你”），哪怕事后道歉，伤口也会留很久。',
    mantra: '只说眼下这一件事，绝不碰人格和尊严底线。',
    exampleDialogue:
      '“这次忘了缴水电费确实挺麻烦的，我们顺手设个自动代扣吧，省得以后谁忙起来又漏掉。”',
    xpReward: 8,
  },
  {
    id: 'book-intimate-12',
    dimension: 'care',
    source: 'builtin',
    sourceLabel: '精读 · 亲密关系',
    bookId: 'book-intimate',
    bookTitle: '亲密关系',
    bookAuthor: '晴语原创精读 · 致敬罗兰·米勒',
    bookCoverColor: '#6D7F53',
    chapterId: 'book-intimate-ch-3',
    chapterIndex: 3,
    chapterTitle: '第三章 · 冲突降温与有效修补',
    sectionIndex: 12,
    sectionTitle: '第三章 · 冲突降温与有效修补',
    title: '吵架后的三步情感复盘',
    summary: '风波过去后别装作没发生，挑个轻松时刻各自说感受、各认领 10% 责任、定一条下次改进小约定。',
    coreMechanism:
      '每次争吵如果不复盘就草草翻篇，未解的心结就会沉进水底，下次一点火星就会再次炸开。在彼此都平静温暖的晚饭后，花十分钟做温和复盘——每人主动认领自己那小小的一部分责任，能把一次痛苦冲突变成加深了解的成长地图。',
    lifeCase:
      '周三晚上因为晚归吵了一架，周四两人和好后，晚饭散步时子瑶轻声提议复盘一下。她说自己当时太焦急语气冲了，伴侣也主动承认手机静音没及时报备不对，两人顺手约定以后聚餐超十点就提前发条语音，同类争吵从此再也没发生过。',
    commonPitfall:
      '吵完只靠买顿饭糊弄翻篇，从不聊清楚彼此真正介意什么，导致同一件小事一年反复吵十回。',
    mantra: '风平浪静再复盘，各认一分责，定个新约定。',
    exampleDialogue:
      '“昨天那件事我回头想了想，我一着急就打断你确实不好；你当时是不是也觉得挺憋屈的？下次咱俩约个小信号，谁觉得急了就捏捏对方手背。”',
    xpReward: 8,
  },
  {
    id: 'book-intimate-13',
    dimension: 'care',
    source: 'builtin',
    sourceLabel: '精读 · 亲密关系',
    bookId: 'book-intimate',
    bookTitle: '亲密关系',
    bookAuthor: '晴语原创精读 · 致敬罗兰·米勒',
    bookCoverColor: '#6D7F53',
    chapterId: 'book-intimate-ch-4',
    chapterIndex: 4,
    chapterTitle: '第四章 · 日常滋养与长期保鲜',
    sectionIndex: 13,
    sectionTitle: '第四章 · 日常滋养与长期保鲜',
    title: '定期进行关系温度检查',
    summary: '别等小委屈攒成大爆发才谈心；每月挑一个放松的夜晚喝杯小茶，轻松聊聊“最近感觉舒服吗”。',
    coreMechanism:
      '就像汽车需要定期保养，亲密关系也需要温和的“常规体检”。在没吵架、心情好的时候聊聊三个小问题：最近哪件事让你觉得被爱了？有没有什么小地方让你有点累？下个月我们一起做件什么好玩的事？能把 90% 的隐形矛盾化解在萌芽里。',
    lifeCase:
      '结婚第三年，阿宁和伴侣定了个“月底茶话会”习惯：每月最后一个周日晚上买盒水果，关掉电视聊半小时。结果很多平时不好意思提的小习惯（比如睡前灯光太亮、周末想多留半天独处）都在笑声里轻松对齐了，感情越处越舒坦。',
    commonPitfall:
      '觉得“好好的干嘛专门谈感情，显得太矫情”，结果小别扭积压半年一次性爆发，双方措手不及。',
    mantra: '感情顺的时候做保养，半小时聊透胜过半年闷气。',
    exampleDialogue:
      '“今晚挺放松的，咱们来个五分钟小体检吧——这周我做的哪件小事让你最开心？还有没有哪儿觉得可以调得更舒服？”',
    xpReward: 8,
  },
  {
    id: 'book-intimate-14',
    dimension: 'care',
    source: 'builtin',
    sourceLabel: '精读 · 亲密关系',
    bookId: 'book-intimate',
    bookTitle: '亲密关系',
    bookAuthor: '晴语原创精读 · 致敬罗兰·米勒',
    bookCoverColor: '#6D7F53',
    chapterId: 'book-intimate-ch-4',
    chapterIndex: 4,
    chapterTitle: '第四章 · 日常滋养与长期保鲜',
    sectionIndex: 14,
    sectionTitle: '第四章 · 日常滋养与长期保鲜',
    title: '积极回应伴侣的“联结邀请”',
    summary: '对方随口说“你看窗外晚霞真美”或发来一张搞笑图，都是在伸手求联结；抬头接一句，比节日大礼更养感情。',
    coreMechanism:
      '关系研究发现，稳固伴侣与疏离伴侣最大的分水岭，不在惊天动地的浪漫，而在于面对日常琐碎的“情感呼唤”（比如分享一只流浪猫、吐槽一句堵车）时，是选择“转向对方”热情接话，还是低头敷衍“嗯、哦”。每一次被接住的废话，都是感情的粘合剂。',
    lifeCase:
      '下班路上伴侣拍了一朵形状像小狗的云发过来，以前忙着的陈铭常扫一眼就不回。后来他刻意养成习惯，再忙也会花十秒回复一句“太像啦，左边那团还像翘着尾巴呢”。伴侣开心地说：“跟你分享废话都能被接住，真的特别幸福。”',
    commonPitfall:
      '觉得伴侣聊的鸡毛蒜皮“没营养”，头也不抬敷衍一句“这有什么好看的”，久而久之对方彻底闭嘴不再分享。',
    mantra: '接住对方随口递来的废话，就是最高频的深爱。',
    exampleDialogue:
      '（放下手机转过身看一眼）“哇，还真是！这片粉紫色晚霞好治愈，快拍下来留着，咱周末去江边再看一次。”',
    xpReward: 8,
  },
  {
    id: 'book-intimate-15',
    dimension: 'care',
    source: 'builtin',
    sourceLabel: '精读 · 亲密关系',
    bookId: 'book-intimate',
    bookTitle: '亲密关系',
    bookAuthor: '晴语原创精读 · 致敬罗兰·米勒',
    bookCoverColor: '#6D7F53',
    chapterId: 'book-intimate-ch-4',
    chapterIndex: 4,
    chapterTitle: '第四章 · 日常滋养与长期保鲜',
    sectionIndex: 15,
    sectionTitle: '第四章 · 日常滋养与长期保鲜',
    title: '主动积极建设性回应好消息',
    summary: '比患难与共更能预测幸福的，是对方分享喜悦时你能否真心跟着高兴、并兴致勃勃追问细节。',
    coreMechanism:
      '积极心理学将回应好消息分为四种模式，其中唯有“主动建设性回应”——露出喜悦、真诚肯定对方付出、追问背后的有趣过程——能双倍放大快乐并显著提升亲密感；相反，冷淡敷衍或泼冷水（“升职那以后岂不是更累”）会瞬间浇灭分享欲。',
    lifeCase:
      '女友兴冲冲说自己写的公众号文章第一次破了十万阅读。男友立刻放下游戏手柄击掌欢呼：“太棒了！你前两周熬夜改了三遍选题，果然被大家看见了！快给我讲讲哪段评论最让你开心，今晚我请你吃顿大餐庆祝！”女友笑得眼睛弯成月牙。',
    commonPitfall:
      '对方开心分享好消息时，脱口泼冷水“别高兴太早，小心后面压力大”，或心不在焉只回一个“挺好的，晚上吃啥”。',
    mantra: '对方报喜时热情鼓掌、追问细节，让快乐翻倍。',
    exampleDialogue:
      '“真的吗？太替你开心了！你为这个项目攒了这么久劲儿，拿到这个结果实至名归，快跟我讲讲宣布那一刻大家什么反应！”',
    xpReward: 8,
  },
  {
    id: 'book-intimate-16',
    dimension: 'care',
    source: 'builtin',
    sourceLabel: '精读 · 亲密关系',
    bookId: 'book-intimate',
    bookTitle: '亲密关系',
    bookAuthor: '晴语原创精读 · 致敬罗兰·米勒',
    bookCoverColor: '#6D7F53',
    chapterId: 'book-intimate-ch-4',
    chapterIndex: 4,
    chapterTitle: '第四章 · 日常滋养与长期保鲜',
    sectionIndex: 16,
    sectionTitle: '第四章 · 日常滋养与长期保鲜',
    title: '共同创造微小新鲜感与日常仪式',
    summary: '不必花大钱制造惊喜，每周一起探索一家没去过的小店或睡前拥抱三十秒，就能温柔对抗平淡期。',
    coreMechanism:
      '自我扩展理论指出，伴侣一起体验微小的新鲜活动（新菜谱、新散步路线、一起拼一幅拼图）会重新激发热恋期的多巴胺分泌；而稳定轻量的日常小仪式（出门吻别、周五电影夜）则会筑起厚实的安全锚点，让关系既有烟火气又有心动感。',
    lifeCase:
      '在一起五年后，小宇和伴侣觉得下班回家各玩手机有点闷。他们发明了一个“周三盲盒散步”：每周三晚饭后轮流选一条没走过的老街逛四十分钟，顺手买一杯没试过的饮品。零成本却让每周中间多了一个小小的甜蜜盼头。',
    commonPitfall:
      '以为老夫老妻或稳定关系就不需要用心经营，把所有空闲时间交给各自刷屏，让默契悄悄变成麻木。',
    mantra: '小仪式稳住安全感，小新鲜点亮日常心动。',
    exampleDialogue:
      '“这周五晚上咱俩别点老三样外卖了，一起去菜场挑两种从没做过的菜，回家边放音乐边折腾一顿新晚餐怎么样？”',
    xpReward: 8,
  },

  // =========================================================================
  // 第 12 本：《爱的五种语言》（book-love-languages）— 16 知识点（含锚定卡 kb-12）
  // =========================================================================
  {
    id: 'kb-12',
    dimension: 'care',
    source: 'builtin',
    sourceLabel: '内置精华 · 用心关系',
    bookId: 'book-love-languages',
    bookTitle: '爱的五种语言',
    bookAuthor: '晴语原创精读 · 致敬盖瑞·查普曼',
    bookCoverColor: '#4E7A62',
    chapterId: 'book-love-languages-ch-1',
    chapterIndex: 1,
    chapterTitle: '第一章 · 读懂主爱语与情感账户',
    sectionIndex: 1,
    sectionTitle: '第一章 · 读懂主爱语与情感账户',
    title: '提前半步的无压体贴',
    summary: '记住微小偏好，在对方开口前轻巧托底，做完不邀功。',
    coreMechanism:
      '真正让人心头一暖的照顾，往往不在宏大仪式，而在“我居然被默默记住了”的细微处——比如提前订避风位、记得不吃香菜、在对方熬夜前留一句不用回复的关心。提前半步但不越界，既体贴又保有松弛分寸。',
    lifeCase:
      '知道伴侣换季容易喉咙干、出差总忘带润唇膏，静文在对方出发前夜顺手把一支润唇膏和两包罗汉果茶塞进洗漱包侧袋，什么也没特意提。第二天伴侣在酒店翻到时，专门发来一条带着满满笑意的语音说心里暖透了。',
    commonPitfall: '事无巨细地替对方做主，或帮完小忙后反复强调自己有多辛苦。',
    mantra: '记在平时的细节里，落在需要前半步，做完轻轻一笑。',
    exampleDialogue: '“看天气傍晚江边起风，我顺手把位置换到了靠里避风那桌，你路上别急，慢慢来。”',
    xpReward: 8,
  },
  {
    id: 'book-love-languages-2',
    dimension: 'care',
    source: 'builtin',
    sourceLabel: '精读 · 爱的五种语言',
    bookId: 'book-love-languages',
    bookTitle: '爱的五种语言',
    bookAuthor: '晴语原创精读 · 致敬盖瑞·查普曼',
    bookCoverColor: '#4E7A62',
    chapterId: 'book-love-languages-ch-1',
    chapterIndex: 1,
    chapterTitle: '第一章 · 读懂主爱语与情感账户',
    sectionIndex: 2,
    sectionTitle: '第一章 · 读懂主爱语与情感账户',
    title: '识别伴侣与家人的主要爱语',
    summary: '听对方最常抱怨什么、最常请求什么、平时怎么对你好，三把钥匙就能精准破译他的主爱语。',
    coreMechanism:
      '每个人接收爱意的主频道各不相同（肯定言词、精心时刻、礼物、服务行动、身体接触）。当一个人频繁抱怨“你从来不夸我”或“你回家就看手机”，其实正是在大声告诉你他的主爱语是什么；同时，人们也往往习惯用自己最渴望的方式去爱别人。',
    lifeCase:
      '以前阿泽总不明白为什么妈妈每次通电话都要念叨“菜做得累没人夸”，还总爱给他寄一大箱老家特产。读懂爱语后他才恍然大悟：妈妈吃的是“肯定言词”和“礼物惦记”。后来每次收到包裹他都认真拍照夸妈妈手艺好，妈妈在电话那头开心得像孩子。',
    commonPitfall:
      '把对方的抱怨当成无理挑剔，完全没听出抱怨底下藏着的正是“我希望你这样爱我”的求助信号。',
    mantra: '听他的抱怨、看他的付出，就能破译他最懂的爱语。',
    exampleDialogue:
      '“我发现你每次帮我修好东西或者顺手带杯热饮时都特别开心，而最在意的是周末能专心一起待半天，我猜对你的主爱语了吗？”',
    xpReward: 8,
  },
  {
    id: 'book-love-languages-3',
    dimension: 'care',
    source: 'builtin',
    sourceLabel: '精读 · 爱的五种语言',
    bookId: 'book-love-languages',
    bookTitle: '爱的五种语言',
    bookAuthor: '晴语原创精读 · 致敬盖瑞·查普曼',
    bookCoverColor: '#4E7A62',
    chapterId: 'book-love-languages-ch-1',
    chapterIndex: 1,
    chapterTitle: '第一章 · 读懂主爱语与情感账户',
    sectionIndex: 3,
    sectionTitle: '第一章 · 读懂主爱语与情感账户',
    title: '情感账户日常微存款机制',
    summary: '别把所有爱意都攒到纪念日一次性大额转账，日常每天三件不起眼的小存款，才最抗风浪。',
    coreMechanism:
      '心理学把关系里的信任和好感比作“情感爱箱”：平时每一次温暖肯定、顺手分担、专心倾听都是微存款，而争吵、疏忽、急躁则是取款。只有日常把爱箱存得满满当当，遇到生活压力和分歧消耗时，关系才不会轻易透支见底。',
    lifeCase:
      '工作特别忙的季末，宇恒没时间安排周末短途游，但他坚持每天出门前给伴侣留句暖心便签、午休发条两句语音问候、睡前花十分钟专心听对方聊聊日常。哪怕整月连轴转，伴侣依然觉得被稳稳捧在手心里。',
    commonPitfall:
      '平时冷冰冰零互动、任由爱箱空转，等到吵架或对方彻底寒心时才匆忙买个大礼物试图一键挽回。',
    mantra: '日常微存款不断档，爱箱满格才不怕风浪。',
    exampleDialogue:
      '“今天忙了一天可能没顾上多聊，睡前先存一笔小夸奖：早上看你把早餐摆得那么齐整，我出门一整天心情都超好。”',
    xpReward: 8,
  },
  {
    id: 'book-love-languages-4',
    dimension: 'care',
    source: 'builtin',
    sourceLabel: '精读 · 爱的五种语言',
    bookId: 'book-love-languages',
    bookTitle: '爱的五种语言',
    bookAuthor: '晴语原创精读 · 致敬盖瑞·查普曼',
    bookCoverColor: '#4E7A62',
    chapterId: 'book-love-languages-ch-1',
    chapterIndex: 1,
    chapterTitle: '第一章 · 读懂主爱语与情感账户',
    sectionIndex: 4,
    sectionTitle: '第一章 · 读懂主爱语与情感账户',
    title: '跳出“我以为你好”的爱语错位',
    summary: '拼命付出却不被领情，往往不是对方不懂感恩，而是你用你的母语在说，对方根本没收到频段。',
    coreMechanism:
      '如果伴侣渴望的是放下手机散步聊天（精心时刻），而你拼命加班赚钱买包（礼物）或默默把屋子擦得一尘不染（服务行动），结果就是你委屈喊“我付出这么多”，对方难过说“你根本不陪我”。学会切换成对方的爱语频道，爱才真正流通起来。',
    lifeCase:
      '丈夫习惯靠闷头干家务表达爱，从不说好听话；妻子主爱语却是肯定言词，总觉得丈夫对自己冷漠。一次敞开聊完后，丈夫每天睡前都会认真夸妻子一句当天做得很棒的事，妻子也开始把丈夫修家电、倒垃圾的付出大声夸出来，两人瞬间甜度翻倍。',
    commonPitfall:
      '固执地认为“我都默默为你做了这么多，你凭什么还要我嘴上说出来”，在错位频道里互相内耗。',
    mantra: '爱要给对方想收的频道，别只在自我感动里打转。',
    exampleDialogue:
      '“以前我总觉得帮你把事干完就是最实在的爱，现在明白你更想听我亲口说出来——以后我学着多说给你听，你也随时提醒我。”',
    xpReward: 8,
  },
  {
    id: 'book-love-languages-5',
    dimension: 'care',
    source: 'builtin',
    sourceLabel: '精读 · 爱的五种语言',
    bookId: 'book-love-languages',
    bookTitle: '爱的五种语言',
    bookAuthor: '晴语原创精读 · 致敬盖瑞·查普曼',
    bookCoverColor: '#4E7A62',
    chapterId: 'book-love-languages-ch-2',
    chapterIndex: 2,
    chapterTitle: '第二章 · 肯定言词与精心时刻',
    sectionIndex: 5,
    sectionTitle: '第二章 · 肯定言词与精心时刻',
    title: '肯定的言词：夸到具体付出与品格',
    summary: '把笼统的“你真好”升级为“具体细节 + 你的好品格 + 带给我的温暖”，一句话顶十句敷衍赞美。',
    coreMechanism:
      '肯定言词不仅是甜言蜜语，更包含对伴侣、家人努力与品格的真诚看见。当你指出一件具体的小事（“你刚才特别耐心地教爸妈用新手机”）并点出背后的闪光品格（“你真的很温柔有耐心”），对方会感到深层价值被确认，整个人都亮起来。',
    lifeCase:
      '周日家庭聚会后，妻子没有只说“今天辛苦了”，而是看着伴侣眼睛认真说：“今天看你一直在厨房帮我妈打下手，还主动陪我爸下完两盘棋，我觉得你特别细心又有担当，嫁给你真安心。”伴侣嘴上说“应该的”，嘴角却一整晚都没落下来。',
    commonPitfall:
      '觉得“老夫老妻夸什么夸太肉麻”，或者只在对方做错时才开口点评，平时做好了全当空气。',
    mantra: '夸具体小事，点背后品格，说出它带给你的暖。',
    exampleDialogue:
      '“你今天做完这个新菜不仅味道绝了，还特意把我不吃的葱挑得干干净净，你这份细致真的让我觉得特别被宠着。”',
    xpReward: 8,
  },
  {
    id: 'book-love-languages-6',
    dimension: 'care',
    source: 'builtin',
    sourceLabel: '精读 · 爱的五种语言',
    bookId: 'book-love-languages',
    bookTitle: '爱的五种语言',
    bookAuthor: '晴语原创精读 · 致敬盖瑞·查普曼',
    bookCoverColor: '#4E7A62',
    chapterId: 'book-love-languages-ch-2',
    chapterIndex: 2,
    chapterTitle: '第二章 · 肯定言词与精心时刻',
    sectionIndex: 6,
    sectionTitle: '第二章 · 肯定言词与精心时刻',
    title: '把日常感谢大大方方说出口',
    summary: '关系最容易变淡的瞬间，是把对方日复一日的付出当成理所当然；常说“谢谢你”，温暖永不褪色。',
    coreMechanism:
      '越是亲近的人，我们越容易省掉礼貌与感激——对外人递张纸巾都会说谢谢，对天天做饭接送的家人伴侣却默不作声。把心里的感谢大声念出来，能立刻打破“习以为常”的钝感，让付出者清晰感到自己的辛苦被珍视，而非被理所当然地消耗。',
    lifeCase:
      '以前每天早上妈妈早起煮好热粥，小航端起来喝完就匆忙出门。后来他每天出门前都会专门回头笑一声：“妈，今天这碗小米粥熬得太香了，谢谢你早起帮我煮！”妈妈脸上瞬间泛起满足的笑容，逢人就夸儿子越来越贴心。',
    commonPitfall:
      '心里明明很感激，却觉得“一家人说谢谢太生分”，结果对方只感受到冷漠和被忽视。',
    mantra: '最亲的人最不该省掉“谢谢”，把习以为常说成珍贵。',
    exampleDialogue:
      '“谢谢你下班绕路帮我把干洗店的大衣取回来，外面风那么大还惦记着这事，辛苦啦！”',
    xpReward: 8,
  },
  {
    id: 'book-love-languages-7',
    dimension: 'care',
    source: 'builtin',
    sourceLabel: '精读 · 爱的五种语言',
    bookId: 'book-love-languages',
    bookTitle: '爱的五种语言',
    bookAuthor: '晴语原创精读 · 致敬盖瑞·查普曼',
    bookCoverColor: '#4E7A62',
    chapterId: 'book-love-languages-ch-2',
    chapterIndex: 2,
    chapterTitle: '第二章 · 肯定言词与精心时刻',
    sectionIndex: 7,
    sectionTitle: '第二章 · 肯定言词与精心时刻',
    title: '精心的时刻：放下手机的专注陪伴',
    summary: '坐在同一张沙发上各自刷屏不叫陪伴；把手机静音放远二十分钟，眼神和心全给对方，胜过敷衍一整天。',
    coreMechanism:
      '“精心时刻”的核心货币不是物理同处一室，而是“毫无分心的注意力”。当你把屏幕朝下扣在远处、专心看着对方说话、点头回应时，传递的是极其稀缺的深层讯息：“此时此刻，世界上没有什么事比你更重要。”',
    lifeCase:
      '以前周六两人整天宅在一起，伴侣却总说“感觉我们好久没好好待一起了”，明辉很不解。直到有天晚饭后他把两部手机都放进客厅充电盒，陪伴侣在阳台吹风聊了半小时天，伴侣长舒一口气说：“这二十分钟比之前一整个周末都开心！”',
    commonPitfall:
      '一边答应陪对方看电影或吃饭，一边每隔三分钟就低头回群消息、刷短视频，让人觉得自己不如一块屏幕重要。',
    mantra: '人在心在才是陪伴，手机扣远二十分钟抵过一整晚。',
    exampleDialogue:
      '“这半小时我把手机放卧室静音了，谁找都先不管，咱们泡壶茶专心聊聊你这周遇到的新鲜事吧。”',
    xpReward: 8,
  },
  {
    id: 'book-love-languages-8',
    dimension: 'care',
    source: 'builtin',
    sourceLabel: '精读 · 爱的五种语言',
    bookId: 'book-love-languages',
    bookTitle: '爱的五种语言',
    bookAuthor: '晴语原创精读 · 致敬盖瑞·查普曼',
    bookCoverColor: '#4E7A62',
    chapterId: 'book-love-languages-ch-2',
    chapterIndex: 2,
    chapterTitle: '第二章 · 肯定言词与精心时刻',
    sectionIndex: 8,
    sectionTitle: '第二章 · 肯定言词与精心时刻',
    title: '同频高质量对话与共同体验',
    summary: '精心时刻不止是面对面聊天，也可以是一起逛菜场、拼模型、散步看展，在共同专注里攒下专属回忆。',
    coreMechanism:
      '对于不擅长长篇倾诉的伴侣或长辈，并肩完成一件轻松的小事（例如一起做顿晚饭、去公园快走、共同挑选一盆绿植）往往比正襟危坐“谈心”更容易自然敞开心扉。共同体验中的笑声与默契，会直接沉淀为长久的情感底蕴。',
    lifeCase:
      '爸爸平时话很少，每次回老家坐客厅看电视气氛都有点干。书瑶不再硬找话题尬聊，而是主动拉着爸爸一起去早市挑鱼、回家打下手学做爸爸拿手的红烧鱼，父女俩边切菜边聊起了好多老故事，气氛温馨得不得了。',
    commonPitfall:
      '把约会和陪伴压缩成“默默吃完饭、默默刷各自手机、默默睡觉”，零交流也零共同参与感。',
    mantra: '一起做件轻松小事，并肩的默契最养人心。',
    exampleDialogue:
      '“周日下午天气预报大晴天，咱俩别宅家刷剧啦，一起去植物园认认秋天的树叶、顺便拍几张合照怎么样？”',
    xpReward: 8,
  },
  {
    id: 'book-love-languages-9',
    dimension: 'care',
    source: 'builtin',
    sourceLabel: '精读 · 爱的五种语言',
    bookId: 'book-love-languages',
    bookTitle: '爱的五种语言',
    bookAuthor: '晴语原创精读 · 致敬盖瑞·查普曼',
    bookCoverColor: '#4E7A62',
    chapterId: 'book-love-languages-ch-3',
    chapterIndex: 3,
    chapterTitle: '第三章 · 服务行动、礼物与身体接触',
    sectionIndex: 9,
    sectionTitle: '第三章 · 服务行动、礼物与身体接触',
    title: '服务的行动：主动分担日常琐事',
    summary: '看见对方默默扛着的隐形家务，不等催促就动手分担并善始善终，是对“行动派”最动人的情话。',
    coreMechanism:
      '对于主爱语是“服务的行动”的人来说，甜言蜜语如果缺乏实际分担就会显得轻飘飘；相反，当你主动记住换净水滤芯、收完衣服顺手叠好、在对方忙碌周包揽做饭洗碗，对方会直接感受到“你愿意替我扛起生活里的重量”。',
    lifeCase:
      '妻子连续一周赶季度汇报每天九点才到家，以前丈夫只会发微信安慰“别太累早点休息”。这周他下班提前买菜煲好暖胃排骨汤、把脏衣服全洗净烘干叠好，妻子推开门闻到饭香的那一刻，所有的疲惫瞬间烟消云散。',
    commonPitfall:
      '嘴上喊着“有需要随时叫我”，却从不主动睁眼看家里哪些活需要干，或者洗了碗却把灶台弄得满地水渍让人返工。',
    mantra: '不等开口就顺手分担，做到位就是最踏实的情话。',
    exampleDialogue:
      '“这周你赶项目太辛苦了，家里买菜做饭和遛狗的事我全包了，你回家直接吃饭歇着就行，别操心这些。”',
    xpReward: 8,
  },
  {
    id: 'book-love-languages-10',
    dimension: 'care',
    source: 'builtin',
    sourceLabel: '精读 · 爱的五种语言',
    bookId: 'book-love-languages',
    bookTitle: '爱的五种语言',
    bookAuthor: '晴语原创精读 · 致敬盖瑞·查普曼',
    bookCoverColor: '#4E7A62',
    chapterId: 'book-love-languages-ch-3',
    chapterIndex: 3,
    chapterTitle: '第三章 · 服务行动、礼物与身体接触',
    sectionIndex: 10,
    sectionTitle: '第三章 · 服务行动、礼物与身体接触',
    title: '贴心小礼物：被惦记的轻量仪式感',
    summary: '礼物的动人之处从来不在价格标签，而在“我路过这里、看见这件小物，第一时间想到了你”。',
    coreMechanism:
      '对看重礼物爱语的人而言，一份小礼物是“被惦记”的可触摸凭证——可以是一支对方提过的护手霜、出差带回来的特色小点心、甚至路边顺手买的一小束应季鲜花。轻盈、契合对方喜好且毫无压力的小心意，最能点亮平凡工作日。',
    lifeCase:
      '午休路过一家新开的烘焙铺，嘉豪看到橱窗里刚出炉的芋泥司康，想起女友上个月随口提过最爱芋泥味。他花十几块钱买了一个带回家，女友打开纸袋那一刻惊喜得直拍手：“你怎么连我随口说的一句话都记得呀！”',
    commonPitfall:
      '觉得买小东西没必要、要送就等过节憋个昂贵的盲猜大礼，或者临时随便抓一件根本不符合对方审美的东西敷衍交差。',
    mantra: '贵重不如走心，小礼物说的是“我一直惦记着你”。',
    exampleDialogue:
      '“今天路过花店看这几支向日葵开得特别精神，一下就想到你最近赶方案挺辛苦，带回来摆桌上给你加加油！”',
    xpReward: 8,
  },
  {
    id: 'book-love-languages-11',
    dimension: 'care',
    source: 'builtin',
    sourceLabel: '精读 · 爱的五种语言',
    bookId: 'book-love-languages',
    bookTitle: '爱的五种语言',
    bookAuthor: '晴语原创精读 · 致敬盖瑞·查普曼',
    bookCoverColor: '#4E7A62',
    chapterId: 'book-love-languages-ch-3',
    chapterIndex: 3,
    chapterTitle: '第三章 · 服务行动、礼物与身体接触',
    sectionIndex: 11,
    sectionTitle: '第三章 · 服务行动、礼物与身体接触',
    title: '温暖的身体接触与肢体安抚',
    summary: '一个踏实的十秒拥抱、散步时自然牵手、疲惫时轻拍肩背，能瞬间释放催产素，比讲十句道理都安神。',
    coreMechanism:
      '皮肤是人体最大的感官器官，温柔、善意的日常身体接触会直接促使大脑分泌催产素、降低皮质醇（压力激素）。当伴侣或亲人沮丧受挫时，先递上一个稳稳的拥抱或轻抚后背，能让紧绷的神经系统在几秒内获得“我不是一个人”的安全锚定。',
    lifeCase:
      '项目汇报失利那天，林悦回到家强装没事，眼里却藏着委屈。伴侣没有急着帮她复盘分析，只是走过去张开双臂稳稳抱了她半分钟，轻轻拍着她的背说“今天受委屈了，我在呢”。那一刻林悦瞬间松开紧绷，心里彻底踏实了。',
    commonPitfall:
      '觉得拥抱和牵手是热恋期才干的事，相处久了连出门道别和伤心安慰都只剩隔空干巴巴几句话。',
    mantra: '语言够不到的安抚，一个踏实拥抱就能直达心底。',
    exampleDialogue:
      '（走过去轻轻抱住对方肩膀停几秒）“先别想那些烦心事了，靠着歇一会儿，等缓过劲儿咱再去吃顿好吃的。”',
    xpReward: 8,
  },
  {
    id: 'book-love-languages-12',
    dimension: 'care',
    source: 'builtin',
    sourceLabel: '精读 · 爱的五种语言',
    bookId: 'book-love-languages',
    bookTitle: '爱的五种语言',
    bookAuthor: '晴语原创精读 · 致敬盖瑞·查普曼',
    bookCoverColor: '#4E7A62',
    chapterId: 'book-love-languages-ch-3',
    chapterIndex: 3,
    chapterTitle: '第三章 · 服务行动、礼物与身体接触',
    sectionIndex: 12,
    sectionTitle: '第三章 · 服务行动、礼物与身体接触',
    title: '尊重触碰偏好与节奏边界',
    summary: '同样的身体接触，在不同人、不同场合感受完全不同；留意对方的舒适边界，亲近才会变成享受而非压力。',
    coreMechanism:
      '每个人对肢体距离的敏感度不一样：有人喜欢随时挽胳膊靠肩，有人在公众场合或刚吵完架时更希望先保持半步距离。学会观察微反应并用温柔询问确认（“现在想抱抱，还是先坐旁边陪你歇会儿？”），既是体贴也是对边界的最高尊重。',
    lifeCase:
      '安然在外面人多时不太习惯过分亲昵，但回家看电影时特别喜欢靠在伴侣肩上。两人聊开这个习惯后，出门散步伴侣就自然轻牵她的手，回家沙发上再大方靠在一起，彼此都觉得既亲密又毫无负担。',
    commonPitfall:
      '不顾对方正烦躁或明确表示不舒服，仍强行按自己的方式拉扯或开过火肢体玩笑，让亲近变成冒犯。',
    mantra: '亲密建在舒适之上，留意对方节奏才最让人放松。',
    exampleDialogue:
      '“看你今天累得不想说话，我现在给你按按肩膀好不好，还是先安静陪你靠一会儿更舒服？”',
    xpReward: 8,
  },
  {
    id: 'book-love-languages-13',
    dimension: 'care',
    source: 'builtin',
    sourceLabel: '精读 · 爱的五种语言',
    bookId: 'book-love-languages',
    bookTitle: '爱的五种语言',
    bookAuthor: '晴语原创精读 · 致敬盖瑞·查普曼',
    bookCoverColor: '#4E7A62',
    chapterId: 'book-love-languages-ch-4',
    chapterIndex: 4,
    chapterTitle: '第四章 · 分歧期续航与双向滋养',
    sectionIndex: 13,
    sectionTitle: '第四章 · 分歧期续航与双向滋养',
    title: '用温和请求替代带刺抱怨',
    summary: '要求会逼出抗拒，请求才唤起爱意；教对方“如果你这样做我会超开心”，比抱怨“你从来都不……”管用一百倍。',
    coreMechanism:
      '爱只能在自由选择中自然流淌，一旦变成居高临下的命令或满腹怨气的指责，就算对方照做了，心里也只剩应付和委屈。把隐藏需求包装成带甜味的邀请式请求，相当于给对方指了一条“轻松就能让你笑起来”的捷径。',
    lifeCase:
      '思瑶很希望伴侣偶尔也能夸夸她的新穿搭，以前她总赌气说“你眼睛是不是只长在游戏上，我换新裙子你都没看见”。后来她转个圈笑着撒娇：“快夸夸我今天这条新裙子嘛，听你夸一句我今天能开心到飞起！”伴侣笑着认真夸了好几句，以后也越来越会主动观察了。',
    commonPitfall:
      '把表达爱的需求说成道德审判（“别人家男朋友都会准备惊喜，你看看你”），直接浇灭对方主动付出的热情。',
    mantra: '少用比较和指责逼爱，大方教他怎么哄你最开心。',
    exampleDialogue:
      '“这周六下午咱俩留两小时不开电脑，一起去湖边走走好不好？有你专心陪我待一会儿，我这周的电就全充满了。”',
    xpReward: 8,
  },
  {
    id: 'book-love-languages-14',
    dimension: 'care',
    source: 'builtin',
    sourceLabel: '精读 · 爱的五种语言',
    bookId: 'book-love-languages',
    bookTitle: '爱的五种语言',
    bookAuthor: '晴语原创精读 · 致敬盖瑞·查普曼',
    bookCoverColor: '#4E7A62',
    chapterId: 'book-love-languages-ch-4',
    chapterIndex: 4,
    chapterTitle: '第四章 · 分歧期续航与双向滋养',
    sectionIndex: 14,
    sectionTitle: '第四章 · 分歧期续航与双向滋养',
    title: '在分歧与忙碌期持续小额存款',
    summary: '顺境里说爱很容易，在闹别扭或忙到焦头烂额的谷底仍留一分善意体贴，才最能让对方彻底安心。',
    coreMechanism:
      '人们在分歧期最怕的不是观点不同，而是“一吵架你就收回所有爱”。哪怕眼下问题还没完全谈拢，依然顺手给对方倒杯温水、出门前提醒带伞或发一句“事咱们晚上再慢慢商量，白天记得好好吃饭”，能牢牢守住“无论如何我都站在你这边”的情感底盘。',
    lifeCase:
      '两人因为春节出行计划意见不合，睡前气氛还有点僵。第二天一早下雨，先出门的丈夫还是把折叠伞和温热的燕麦奶摆在了玄关鞋柜上，贴了张便利贴：“路上滑慢慢走，晚上下班回来咱们再好好商量行程。”妻子看到后眼眶一暖，晚上两人几分钟就达成了双赢方案。',
    commonPitfall:
      '一有分歧就立刻开启全面冷战惩罚，连基本关心和问候全部断供，把小摩擦硬生生拖成信任危机。',
    mantra: '事可以慢慢商量，低谷里的那一分暖绝不断供。',
    exampleDialogue:
      '“虽然刚才那件事咱们还没完全统一，但你明天一早要赶高铁，我先把充电宝和眼罩帮你放桌上了，路上一定注意安全。”',
    xpReward: 8,
  },
  {
    id: 'book-love-languages-15',
    dimension: 'care',
    source: 'builtin',
    sourceLabel: '精读 · 爱的五种语言',
    bookId: 'book-love-languages',
    bookTitle: '爱的五种语言',
    bookAuthor: '晴语原创精读 · 致敬盖瑞·查普曼',
    bookCoverColor: '#4E7A62',
    chapterId: 'book-love-languages-ch-4',
    chapterIndex: 4,
    chapterTitle: '第四章 · 分歧期续航与双向滋养',
    sectionIndex: 15,
    sectionTitle: '第四章 · 分歧期续航与双向滋养',
    title: '把爱语延伸到父母与挚友关系',
    summary: '爱语不只是恋爱秘籍：给父母多打一通专心视频、替忙翻的挚友顺手搭把手，每段重要关系都能升温。',
    coreMechanism:
      '人类对被看见、被陪伴和被惦记的需求贯穿所有亲近关系。许多亲子隔阂和友情变淡，根源同样是表达频道错位——父母嘴硬心软却渴望被肯定被陪伴，老友嘴上说没事却最感动顺手的小惦记。用对爱语，身边的温暖支持网会越来越厚实。',
    lifeCase:
      '离家工作后，小晨发现每次给爸妈转红包他们嘴上都说“别乱花钱”，反而因为自己很少视频有点失落。后来她把大红包换成每周三晚十五分钟固定视频聊天，再顺手给爸爸买副防蓝光老花镜，爸妈整个人精气神都亮了不少。',
    commonPitfall:
      '以为给家里打钱、给朋友群发节日祝福就算尽心了，忽略了真正能直击对方心坎的那一种在乎。',
    mantra: '对爱人、父母和挚友，都用他最暖的那种方式去爱。',
    exampleDialogue:
      '“妈，我这会儿刚吃完晚饭不忙，专门打视频陪你聊二十分钟！你上次阳台种的小番茄结果了吗，快给我看看！”',
    xpReward: 8,
  },
  {
    id: 'book-love-languages-16',
    dimension: 'care',
    source: 'builtin',
    sourceLabel: '精读 · 爱的五种语言',
    bookId: 'book-love-languages',
    bookTitle: '爱的五种语言',
    bookAuthor: '晴语原创精读 · 致敬盖瑞·查普曼',
    bookCoverColor: '#4E7A62',
    chapterId: 'book-love-languages-ch-4',
    chapterIndex: 4,
    chapterTitle: '第四章 · 分歧期续航与双向滋养',
    sectionIndex: 16,
    sectionTitle: '第四章 · 分歧期续航与双向滋养',
    title: '建立专属彼此的“爱意清单”',
    summary: '平时随手记下最让对方眼睛发亮的五件小事——爱喝的口味、喜欢的夸法、最解压的陪伴——随时取用不翻车。',
    coreMechanism:
      '人的记忆在忙碌时极其不可靠，再深厚的情感也敌不过天天遗忘。把伴侣、家人或挚友随口提过的偏好和“一做就开心的小动作”悄悄记进手机备忘录或晴语用心档案里，让细水长流的体贴变成可复用、零负担的长期幸福力。',
    lifeCase:
      '林川在手机里建了个“让她开心的小事清单”：生理期前备好红糖姜茶、逛街走累时主动找安静咖啡馆歇脚、听她吐槽时先抱一下不急着给方案。交往三年，朋友总问他怎么一直那么体贴，他笑着说：“不是记性好，是用心记下来了。”',
    commonPitfall:
      '全凭脑子临时回想，结果每次重要日子都抓瞎，或者在一起三年还记不住对方忌口和尺码。',
    mantra: '好记性不如暖心档案，记下他的欢喜，随时就能给满分体贴。',
    exampleDialogue:
      '“我记得你上次说过秋天最想喝桂花酒酿拿铁，刚好路过就买了少冰不加糖的，快趁热尝尝！”',
    xpReward: 8,
  },
];
