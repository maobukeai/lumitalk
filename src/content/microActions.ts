/**
 * 晴语（LumiTalk）v2.0 — 每日 5 分钟低阻力微行动池（30 条）
 * 严格覆盖 6 大能力维度（每维 5 条），零外部依赖。
 */

export type Dimension =
  | 'sunshine'
  | 'expression'
  | 'empathy'
  | 'cognition'
  | 'charm'
  | 'care';

export interface MicroAction {
  id: string;
  dimension: Dimension;
  title: string;
  tip: string;
}

export const MICRO_ACTIONS_POOL: readonly MicroAction[] = [
  // ==================== 阳光心态（sunshine · 5 条） ====================
  {
    id: 'act-1',
    dimension: 'sunshine',
    title: '午后离开屏幕 10 分钟，去窗边或楼下感受自然光线与深呼吸',
    tip: '情绪稳定往往从生理节律的微调开始，抬头看看天空或绿植，肩膀会自然松下来。',
  },
  {
    id: 'act-2',
    dimension: 'sunshine',
    title: '挑一件今天完成的小事，用“我做到了……”给自己一句具体肯定',
    tip: '比如“我准时收尾了上午的邮件”，把注意力从还没做完的清单拉回已积累的掌控感。',
  },
  {
    id: 'act-3',
    dimension: 'sunshine',
    title: '今天遇到一个微小卡顿或小失误时，试着笑着轻带过而不是反复懊恼',
    tip: '记住聚光灯效应：大家五分钟后就已经忘了，你的松弛反应反而更让人舒服。',
  },
  {
    id: 'act-4',
    dimension: 'sunshine',
    title: '快走或拉伸 5 分钟，同时把下巴微抬、放慢呼气节奏',
    tip: '用身体状态带动情绪复位，4 秒吸气、6 秒缓呼能很快给紧绷的神经降温。',
  },
  {
    id: 'act-5',
    dimension: 'sunshine',
    title: '找出今天一件不算顺利的小事，写下一个“还在我可控范围内”的正向角度',
    tip: '把“今天全毁了”改写为“虽然临时改期，但我正好空出一小时去吃顿热饭”。',
  },

  // ==================== 表达逻辑（expression · 5 条） ====================
  {
    id: 'act-6',
    dimension: 'expression',
    title: '用 30 秒练习一次 PREP 结构，开口复述今天最想分享的一件事',
    tip: '结论先行（P）→ 1 个理由（R）→ 1 个具体画面（E）→ 一句话收束（P）。',
  },
  {
    id: 'act-7',
    dimension: 'expression',
    title: '发一条重要消息前，把铺垫删掉一半，让第一句话就亮出核心意思',
    tip: '删去“那个、其实吧、就是说”，重点前置会让对方觉得你清晰又好沟通。',
  },
  {
    id: 'act-8',
    dimension: 'expression',
    title: '大声朗读一段 100 字的短文，刻意在每个句号后停顿半秒、句尾自然降调',
    tip: '不急着抢下一句、句尾稳住不上扬，声音听起来立刻更有笃定感与温度。',
  },
  {
    id: 'act-9',
    dimension: 'expression',
    title: '今天向同事或朋友转述一件事时，只抓“背景一句话 + 核心结论 + 下一步”',
    tip: '用三段式替代流水账，对方不用费力猜重点，也会更愿意听你继续说。',
  },
  {
    id: 'act-10',
    dimension: 'expression',
    title: '找一个安静角落开口说 45 秒今日复盘，留意并减少“然后、就是、嗯”',
    tip: '想词的时候宁可用 0.5 秒安静停顿代替语气词，留白比填满更有气场。',
  },

  // ==================== 共情情商（empathy · 5 条） ====================
  {
    id: 'act-11',
    dimension: 'empathy',
    title: '聊天时先复述对方的一句感受，再接着给建议或延伸话题',
    tip: '“听起来你这两天确实绷得很紧”往往比直接给方案更有温度，也更能让人卸下防备。',
  },
  {
    id: 'act-12',
    dimension: 'empathy',
    title: '对方吐槽或倾诉时，忍住前 30 秒不讲“我上次也这样”，把舞台留给对方',
    tip: '顺着对方提到的细节轻问一句“后来你怎么扛过来的？”，会让对方感到真正被听见。',
  },
  {
    id: 'act-13',
    dimension: 'empathy',
    title: '遇到自己不方便答应的小请求时，用“理解你 + 清晰界限”温和说不',
    tip: '比如“这个需求挺急的，不过我今晚排满了实在腾不出手，明天上午看看行吗？”',
  },
  {
    id: 'act-14',
    dimension: 'empathy',
    title: '把今天原本想用“你怎么又……”开头的一句话，改写成“我刚才看到……我有点……”',
    tip: '少贴标签、多说具体观察与自身感受，对方立刻从防御模式切回沟通模式。',
  },
  {
    id: 'act-15',
    dimension: 'empathy',
    title: '准备给朋友提建议前，先轻问一句“你是想先吐吐槽，还是想一起想想办法？”',
    tip: '把选择权交给对方，既显得细心体贴，又避免好心办坏事。',
  },

  // ==================== 认知洞察（cognition · 5 条） ====================
  {
    id: 'act-16',
    dimension: 'cognition',
    title: '挑一件今天让你略微在意的小事，区分「客观事实」和「脑补猜测」',
    tip: '把“他冷淡我”还原为“他 2 小时未回消息”，脑海里的噪音会立刻下降一半。',
  },
  {
    id: 'act-17',
    dimension: 'cognition',
    title: '遇到对方态度平淡或回复简短时，强制自己写出 3 个与你无关的中性可能',
    tip: '比如“正在开会”“刚通勤进地铁”“电量见底”，帮大脑跳出单一负面归因。',
  },
  {
    id: 'act-18',
    dimension: 'cognition',
    title: '为一件事感到隐隐纠结时，花 2 分钟划分“我的课题”与“对方的课题”',
    tip: '真诚表达是我的课题，对方怎么回应是对方的课题；不替别人的情绪背锅。',
  },
  {
    id: 'act-19',
    dimension: 'cognition',
    title: '回想今天一次轻微的情绪波动，给它起一个准确的名字（如焦虑、委屈、疲惫）',
    tip: '情绪命名本身就能让理性脑重新上线，避免把疲惫错当成对某人的不满。',
  },
  {
    id: 'act-20',
    dimension: 'cognition',
    title: '把今天学到或看到的一条沟通启发，用自己的话改写成一句 15 字内口诀',
    tip: '能用自己的大白话讲出来的认知，才会在真实对话里脱口而出。',
  },

  // ==================== 魅力互动（charm · 5 条） ====================
  {
    id: 'act-21',
    dimension: 'charm',
    title: '给今天遇到的一位朋友，发一句具体到细节的真诚夸赞',
    tip: '比如“你今天挑的这家店光线好舒服”，夸品味与选择比泛泛的“你真好”动人得多。',
  },
  {
    id: 'act-22',
    dimension: 'charm',
    title: '和熟人或新朋友闲聊时，练习一次“观察 + 轻松猜想 + 邀请纠正”',
    tip: '例如“看你喝咖啡不加糖，平时是不是也偏爱清爽利落的风格，我猜对了吗？”',
  },
  {
    id: 'act-23',
    dimension: 'charm',
    title: '随手拍一张今天觉得舒服的生活小画面，配一句轻松感想分享给想聊的人',
    tip: '不带追问的日常分享最没有压迫感，对方有空自然会顺着画面接话。',
  },
  {
    id: 'act-24',
    dimension: 'charm',
    title: '发完邀请或聊天进入兴致高点时，练习大方给对方留台阶并体面收尾',
    tip: '比如“你先忙，回头有空再约”，保持自身生活节奏就是最舒服的松弛感。',
  },
  {
    id: 'act-25',
    dimension: 'charm',
    title: '聊天里遇到对方轻轻调侃你，试着用一句自嘲微笑接住而不是急着辩解',
    tip: '敢于接住善意玩笑的人显得大度又有趣，轻松把气氛带暖。',
  },

  // ==================== 用心照顾（care · 5 条） ====================
  {
    id: 'act-26',
    dimension: 'care',
    title: '给一位近期忙碌的家人或朋友，提前帮 TA 省去一个小麻烦',
    tip: '顺手发一段天气降温提醒、路线或订位信息，不邀功、不施压。',
  },
  {
    id: 'act-27',
    dimension: 'care',
    title: '把近期聊天中别人随口提到的一个喜好或忌口，顺手记进「用心」档案',
    tip: '好记性不如轻笔记，下次点单自然避开忌口或选对饮品，体贴会落到实处。',
  },
  {
    id: 'act-28',
    dimension: 'care',
    title: '向一位最近在赶项目或备考的亲友，发一句不要求立刻回复的暖心打气',
    tip: '加上一句“不用回我，忙完记得吃口热饭”，瞬间撤掉对方的社交回复负担。',
  },
  {
    id: 'act-29',
    dimension: 'care',
    title: '翻看一次重要日期列表，为接下来 7 天内的生日或节点提前想好一个小安排',
    tip: '提前半步的准备从容又真诚，不需要贵重礼物，一句走心的记得就很珍贵。',
  },
  {
    id: 'act-30',
    dimension: 'care',
    title: '复盘最近一次和重要之人的相处，写下 1 个对方明显放松或开心的瞬间',
    tip: '读懂让对方舒服的频率，比盲目按自己的方式付出更能滋养长久关系。',
  },
];

export const MICRO_ACTIONS_BY_DIMENSION: Readonly<Record<Dimension, readonly MicroAction[]>> = {
  sunshine: MICRO_ACTIONS_POOL.filter((item) => item.dimension === 'sunshine'),
  expression: MICRO_ACTIONS_POOL.filter((item) => item.dimension === 'expression'),
  empathy: MICRO_ACTIONS_POOL.filter((item) => item.dimension === 'empathy'),
  cognition: MICRO_ACTIONS_POOL.filter((item) => item.dimension === 'cognition'),
  charm: MICRO_ACTIONS_POOL.filter((item) => item.dimension === 'charm'),
  care: MICRO_ACTIONS_POOL.filter((item) => item.dimension === 'care'),
};
