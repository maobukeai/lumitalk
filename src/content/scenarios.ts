/**
 * 晴语（LumiTalk）v2.0 — 12 套多分支情景闯关关卡包
 * 严格覆盖 6 大能力维度（每维 2 套），每套 2–3 轮多分支递进节点，每节点严格 3 个选项。
 * 纯 TypeScript，零 React / RN / IO 依赖；结构 100% 严格对齐 ScenarioPackSchema.strict()。
 */

export type Dimension =
  | 'sunshine'
  | 'expression'
  | 'empathy'
  | 'cognition'
  | 'charm'
  | 'care';

export type OptionQuality = 'optimal' | 'good' | 'risky';

export interface ScenarioOption {
  id: string;
  label: string;
  quality: OptionQuality;
  otherPartyFeeling: string;
  psychologyPrinciple: string;
  betterExample: string;
  xpReward: number;
  nextNodeId: string | null;
}

export interface ScenarioNode {
  id: string;
  speaker: string;
  prompt: string;
  options: [ScenarioOption, ScenarioOption, ScenarioOption];
}

export interface ScenarioPack {
  id: string;
  dimension: Dimension;
  title: string;
  subtitle: string;
  estimatedMinutes: number;
  context: string;
  startNodeId: string;
  baseXp?: number;
  nodes: ScenarioNode[];
}

export type Scenario = ScenarioPack;

export const SCENARIO_RECOMMENDED_KNOWLEDGE_IDS: Readonly<Record<string, readonly string[]>> = {
  "sc-sunshine-1": [
    "kb-4",
    "kb-8"
  ],
  "sc-sunshine-2": [
    "kb-7",
    "kb-5"
  ],
  "sc-expression-1": [
    "kb-6",
    "kb-8"
  ],
  "sc-expression-2": [
    "kb-6",
    "kb-1"
  ],
  "sc-empathy-1": [
    "kb-9",
    "kb-1"
  ],
  "sc-empathy-2": [
    "kb-5",
    "kb-1"
  ],
  "sc-cognition-1": [
    "kb-2",
    "kb-10",
    "kb-5"
  ],
  "sc-cognition-2": [
    "kb-10",
    "kb-5",
    "kb-4"
  ],
  "sc-charm-1": [
    "kb-3",
    "kb-11"
  ],
  "sc-charm-2": [
    "kb-11",
    "kb-3"
  ],
  "sc-care-1": [
    "kb-12",
    "kb-5"
  ],
  "sc-care-2": [
    "kb-12",
    "kb-5"
  ]
};

export const SCENARIOS: readonly ScenarioPack[] = [
  {
    "id": "sc-sunshine-1",
    "dimension": "sunshine",
    "title": "聚会忘词卡壳，如何笑着松弛化解",
    "subtitle": "走出聚光灯效应，用轻盈自嘲稳住呼吸与场子",
    "estimatedMinutes": 3,
    "context": "周五晚上受邀参加朋友组织的小型饭局，席间有几位新认识的伙伴。轮到你分享最近去过最喜欢的地方时，你突然忘了那座古镇的名字，空气安静了三秒。",
    "startNodeId": "n1",
    "nodes": [
      {
        "id": "n1",
        "speaker": "同桌新朋友（微笑看着你）",
        "prompt": "“听起来挺有意思的，你说的那个小城叫什么来着？”",
        "options": [
          {
            "id": "s1-n1-a",
            "label": "“不好意思不好意思，我这记性太差了，一紧张就脑子空白，平时真不这样，让我翻下手机相册……”",
            "quality": "risky",
            "otherPartyFeeling": "原本只是一秒钟的小卡壳，你连续道歉反而让大家跟着有点替你尴尬。",
            "psychologyPrinciple": "聚光灯效应（Spotlight Effect）：过度自我监控和反复解释会把微小失误放大成焦点。",
            "betterExample": "“哈哈刚才脑子突然断网两秒，名字卡在嘴边了——就是洱海北边那个特别安静的小镇。”",
            "xpReward": 4,
            "nextNodeId": "n2b"
          },
          {
            "id": "s1-n1-b",
            "label": "“哈哈刚才脑子突然断网两秒，名字卡在嘴边了，反正就在洱海北边，傍晚风吹过稻田特别舒服。”",
            "quality": "optimal",
            "otherPartyFeeling": "大家被你的轻盈自嘲逗笑，瞬间放松下来，注意力立刻被你描述的画面吸引走。",
            "psychologyPrinciple": "幽默解构 + 画面转移：大大方方接纳小卡壳，能展现出高安全感与松弛气场。",
            "betterExample": "保持微笑和半秒停顿，顺势把话题聊回旅行感受，大家只会记住你的有趣。",
            "xpReward": 10,
            "nextNodeId": "n2a"
          },
          {
            "id": "s1-n1-c",
            "label": "“哎呀一时想不起来了，算了算了，你们先聊别的吧，别等我。”",
            "quality": "good",
            "otherPartyFeeling": "礼貌解围但略显仓促，对方会感觉你有点不好意思，话题稍微冷了一下。",
            "psychologyPrinciple": "回避式退场虽能止损，但错失了用松弛感赢得好感的机会。",
            "betterExample": "“地名一时卡壳了，不过那边清晨的咖啡香我记得特清楚，你们去大理有爱去的角落吗？”",
            "xpReward": 6,
            "nextNodeId": "n2a"
          }
        ]
      },
      {
        "id": "n2a",
        "speaker": "桌对面的女生（笑着接话）",
        "prompt": "“哈哈我猜你说的是喜洲或者沙溪吧？我也超爱那种傍晚能看稻田的地方！”",
        "options": [
          {
            "id": "s1-n2a-a",
            "label": "“对对对，就是沙溪！太懂了，你是不是也是那种旅行比起打卡景点，更爱发呆闲逛的类型？”",
            "quality": "optimal",
            "otherPartyFeeling": "感觉不仅帮到了你，还和你迅速对上了同频的生活审美，聊兴大增。",
            "psychologyPrinciple": "正向承接 + 轻猜想延展：把小插曲顺理成章转化为双方的共同话题。",
            "betterExample": "顺着“慢旅行”聊两句，自然就能让整桌氛围暖起来。",
            "xpReward": 10,
            "nextNodeId": "n3"
          },
          {
            "id": "s1-n2a-b",
            "label": "“是沙溪！你看我刚才居然连沙溪两个字都忘了，真是太丢人了。”",
            "quality": "risky",
            "otherPartyFeeling": "刚被带轻松的气氛又被拉回了自我批评，对方不得不客气地安慰你“没事没事”。",
            "psychologyPrinciple": "反刍式自责会消耗社交能量，让原本已经翻篇的小尴尬重新回到台面。",
            "betterExample": "“对就是沙溪！多亏你救场，那边傍晚的古戏台你去过没？”",
            "xpReward": 4,
            "nextNodeId": "n3"
          },
          {
            "id": "s1-n2a-c",
            "label": "“对，就是沙溪，那边风景挺不错的，推荐有空去看看。”",
            "quality": "good",
            "otherPartyFeeling": "回应自然得体，不过语气偏收束，需要对方再主动抛出下一句。",
            "psychologyPrinciple": "稳妥回应后可轻轻抛回一个低门槛问题，让对话像传球一样流动。",
            "betterExample": "“就是沙溪！你上次去是哪个季节呀？听说秋天稻田金黄更好看。”",
            "xpReward": 6,
            "nextNodeId": "n3"
          }
        ]
      },
      {
        "id": "n2b",
        "speaker": "组织聚会的好友（递过茶杯打圆场）",
        "prompt": "“哈哈没事儿，喝口茶慢点想，咱们这儿又不是背地名比赛。”",
        "options": [
          {
            "id": "s1-n2b-a",
            "label": "“确实太认真了哈哈，不翻手机了，反正就是大理旁边一个安静古镇，最难忘的是那儿的晚风。”",
            "quality": "optimal",
            "otherPartyFeeling": "立刻感受到你的松弛回归，好友也暗自松了口气，全桌重新聊热。",
            "psychologyPrinciple": "顺坡下驴的自我校准：接住善意台阶并放下完美主义，最显大度从容。",
            "betterExample": "放下手机抬头微笑，把注意力从“表现完美”切回“享受当下”。",
            "xpReward": 10,
            "nextNodeId": "n3"
          },
          {
            "id": "s1-n2b-b",
            "label": "“不行，我强迫症犯了，必须找到那张照片给你们看，等我两分钟啊。”",
            "quality": "risky",
            "otherPartyFeeling": "你埋头翻手机脱离了席间对话，大家只能尴尬地另起话题。",
            "psychologyPrinciple": "过度纠结细节会打断当下真实联结，错失现场互动。",
            "betterExample": "“哈哈先放过自己，回头想起发群里，现在先听听大家最近去过哪儿好玩。”",
            "xpReward": 4,
            "nextNodeId": "n3"
          },
          {
            "id": "s1-n2b-c",
            "label": "“谢啦，喝口茶缓一下，等会儿想起来再跟大家说。”",
            "quality": "good",
            "otherPartyFeeling": "自然体面地把节奏稳住了，不过还可以顺手把话题抛给旁边的新朋友。",
            "psychologyPrinciple": "礼貌接台阶能稳住情绪，主动关注他人则能迅速恢复社交松弛度。",
            "betterExample": "“谢啦！那先听听你最近有没有挖到什么宝藏小城？”",
            "xpReward": 6,
            "nextNodeId": "n3"
          }
        ]
      },
      {
        "id": "n3",
        "speaker": "散场后回家的路上（内心复盘）",
        "prompt": "聚会整体聊得很愉快，临走大家还约了下周一起看展。但你脑海里突然又闪过刚才忘词的那三秒，你会怎么对自己说？",
        "options": [
          {
            "id": "s1-n3-a",
            "label": "“今晚整体聊得特别顺，刚才那三秒小卡壳反而引出了沙溪的同频话题，大家根本没人在意小插曲。”",
            "quality": "optimal",
            "otherPartyFeeling": "（内在状态）身心彻底舒展，带着晴朗与成就感入睡，下次社交更加自信。",
            "psychologyPrinciple": "正向复盘与认知重评：用完整事实取代局部放大，持续加固社交安全感。",
            "betterExample": "顺手把今晚聊得投缘的小细节记进「睡前三件好事」，强化正向反馈回路。",
            "xpReward": 10,
            "nextNodeId": null
          },
          {
            "id": "s1-n3-b",
            "label": "“其实没啥大不了的，睡一觉明天就不想了。”",
            "quality": "good",
            "otherPartyFeeling": "（内在状态）情绪平稳过渡，不过如果能顺手肯定今晚的亮点，自信积累会更快。",
            "psychologyPrinciple": "情绪抽离有助于止损，加入具体正向肯定能更好巩固自我效能感。",
            "betterExample": "“没啥大不了的，而且我今晚把气氛接得挺舒服，算是一次不错的练习。”",
            "xpReward": 6,
            "nextNodeId": null
          },
          {
            "id": "s1-n3-c",
            "label": "“刚才那个忘词还是挺尴尬的，新朋友肯定觉得我表达不太灵光。”",
            "quality": "risky",
            "otherPartyFeeling": "（内在状态）睡前反复内耗，平白抹掉了整场愉快相处的正面记忆。",
            "psychologyPrinciple": "事后反刍（Post-Event Processing）是社交焦虑的核心维持机制，需用事实及时打断。",
            "betterExample": "“大家临走还主动约看展，这才是摄像机拍到的真实反馈。”",
            "xpReward": 4,
            "nextNodeId": null
          }
        ]
      }
    ]
  },
  {
    "id": "sc-sunshine-2",
    "dimension": "sunshine",
    "title": "计划被打乱，如何快速稳住阳光心态",
    "subtitle": "用局部可控归因替代烦躁内耗，把一天重新握回手里",
    "estimatedMinutes": 2,
    "context": "周六上午你原本计划好去公园慢跑再看一本喜欢的书，结果刚出门就下起大雨，同时同事发来一条紧急消息，希望你帮忙核对一份 15 分钟能搞定的数据。",
    "startNodeId": "n1",
    "nodes": [
      {
        "id": "n1",
        "speaker": "项目同事（发来微信）",
        "prompt": "“实在不好意思周末打扰！客户周一早会临时要核对这页数字，你有空帮看一眼来源吗？不急，下午前就行。”",
        "options": [
          {
            "id": "s2-n1-a",
            "label": "（对着雨天叹气）“怎么偏偏今天下雨又来活，真是喝凉水都塞牙，这周末彻底废了。”先冷着不回，越想越憋闷。",
            "quality": "risky",
            "otherPartyFeeling": "自己陷入烦躁循环，消息悬而未决反而一直占着心理带宽，连看书都静不下心。",
            "psychologyPrinciple": "普遍化负面归因 + 蔡格尼克效应：把局部打扰放大为“整天毁了”会持续消耗精力。",
            "betterExample": "先给同事一个清晰的时间边界，同时把跑步灵活换成室内拉伸或泡杯热茶看书。",
            "xpReward": 4,
            "nextNodeId": "n2b"
          },
          {
            "id": "s2-n1-b",
            "label": "“收到，我刚好下雨没出门，十一点前帮你核完发你，核完我就开启周末离线模式啦。”",
            "quality": "optimal",
            "otherPartyFeeling": "同事既感激你的靠谱，又清清楚楚收到你的时间边界，完全不会再继续打扰。",
            "psychologyPrinciple": "可控归因 + 清晰边界：把不可控的雨天顺势转化为高效收尾，同时稳稳守住个人休息权。",
            "betterExample": "15 分钟利落收尾后彻底放下手机，冲杯热咖啡听雨看书，照样是高质量周末。",
            "xpReward": 10,
            "nextNodeId": "n2a"
          },
          {
            "id": "s2-n1-c",
            "label": "“好吧，我现在打开电脑看看。”心里有点闷闷的，但还是默默打开了表格。",
            "quality": "good",
            "otherPartyFeeling": "同事觉得你很配合，但你没说清时间边界，自己心里也留着一点小委屈。",
            "psychologyPrinciple": "有边界的善意更持久，温柔说明自己的安排能避免隐性消耗。",
            "betterExample": "“没问题，我现在花一刻钟帮你看完，弄完我就去忙自己的周末安排啦。”",
            "xpReward": 6,
            "nextNodeId": "n2a"
          }
        ]
      },
      {
        "id": "n2a",
        "speaker": "上午 11:00（数据已核完，窗外依然下着小雨）",
        "prompt": "同事回了一句“太救命了，周末愉快不打扰你啦！”。现在距离午饭还有一小时，原本的户外慢跑去不成了，你怎么安排？",
        "options": [
          {
            "id": "s2-n2a-a",
            "label": "在窗边做 10 分钟拉伸，泡一杯热茶听着雨声翻开书，晚上记一条“意外解锁雨天阅读时光”。",
            "quality": "optimal",
            "otherPartyFeeling": "（内在状态）原本的小波折变成一段格外治愈的慢时光，情绪基线既稳又暖。",
            "psychologyPrinciple": "心理弹性（Psychological Flexibility）+ 微光复盘：灵活切换计划比死磕原方案更滋养心态。",
            "betterExample": "这种把“意外”过成“彩蛋”的习惯，会让你在工作和亲密关系里都自带阳光感。",
            "xpReward": 10,
            "nextNodeId": null
          },
          {
            "id": "s2-n2a-b",
            "label": "刷会儿短视频消磨时间，等雨停了再看下午干嘛。",
            "quality": "good",
            "otherPartyFeeling": "（内在状态）短时间放松没问题，但容易不知不觉刷过头，之后反而觉得有点空虚。",
            "psychologyPrinciple": "被动娱乐恢复度有限，选择一个 10 分钟的微行动更能找回掌控感。",
            "betterExample": "定个 10 分钟闹钟放松后，顺手做点轻拉伸或看十页书，精力回血更快。",
            "xpReward": 6,
            "nextNodeId": null
          },
          {
            "id": "s2-n2a-c",
            "label": "一直刷天气预报懊恼没跑成步，觉得今天健身计划断了干脆躺平算了。",
            "quality": "risky",
            "otherPartyFeeling": "（内在状态）被“非黑即白”的完美主义困住，白白消耗了一整个上午的好心情。",
            "psychologyPrinciple": "全或无思维（All-or-Nothing Thinking）会把 80 分的一天误判成 0 分。",
            "betterExample": "“户外跑换成室内 10 分钟拉伸，同样是照顾身体，节奏一点没断。”",
            "xpReward": 4,
            "nextNodeId": null
          }
        ]
      },
      {
        "id": "n2b",
        "speaker": "半小时后（你依然看着未读消息发呆）",
        "prompt": "你发现不回消息反而让自己坐立不安，连手里的书都看不进去。此时最能帮你快速复位的一步是什么？",
        "options": [
          {
            "id": "s2-n2b-a",
            "label": "深呼一口气，区分“烦雨天”和“帮同事 15 分钟”，立刻回一句清晰时间并利落收尾，把剩下的周末完整还给自己。",
            "quality": "optimal",
            "otherPartyFeeling": "（内在状态）按下烦躁暂停键，15 分钟后彻底卸下心理挂念，整个人重新轻快起来。",
            "psychologyPrinciple": "情绪解耦 + 微行动破局：用一个小而确定的行动终止悬念，是走出低气压的最快方式。",
            "betterExample": "做完后去窗边深呼吸 5 次，夸自己一句“情绪复位很快”。",
            "xpReward": 10,
            "nextNodeId": null
          },
          {
            "id": "s2-n2b-b",
            "label": "带点情绪回复：“周末呢，能不能周一再说啊，我今天有安排。”",
            "quality": "risky",
            "otherPartyFeeling": "虽然拒掉了任务，但带刺语气让同事尴尬，自己发完心里也容易犯嘀咕。",
            "psychologyPrinciple": "带着怨气表达边界容易伤关系；温和清晰地拒绝或限时协助会更体面。",
            "betterExample": "“周末我在外面不太方便开电脑，周一上午九点一到工位我第一时间帮你核。”",
            "xpReward": 4,
            "nextNodeId": null
          },
          {
            "id": "s2-n2b-c",
            "label": "直接温和说明：“不好意思今天周末电脑不在身边，周一上午九点我第一时间帮你核对。”",
            "quality": "good",
            "otherPartyFeeling": "大方清晰、不带怨气，既守住了周末休息权，也给了同事明确预期。",
            "psychologyPrinciple": "温和而坚定的边界表达能保护精力，且不损害协作信任。",
            "betterExample": "说完就安心把工作软件静音，专心享受属于自己的雨天上午。",
            "xpReward": 6,
            "nextNodeId": null
          }
        ]
      }
    ]
  },
  {
    "id": "sc-expression-1",
    "dimension": "expression",
    "title": "周会突击提问：PREP 30 秒讲清观点",
    "subtitle": "告别绕圈子铺垫，用结论先行与留白节奏赢得信任",
    "estimatedMinutes": 3,
    "context": "周一例会上，项目主管突然点名问你：“时间挺紧的，下周这个新功能到底先上简化版，还是推迟一周做全量？”会议室里六七双眼睛齐刷刷看着你。",
    "startNodeId": "n1",
    "nodes": [
      {
        "id": "n1",
        "speaker": "项目主管（看着白板排期）",
        "prompt": "“我们还有三分钟进入下一项，你直接说说你的判断吧。”",
        "options": [
          {
            "id": "ex1-n1-a",
            "label": "“其实两个方案各有优缺点，全量虽然完整但测试不一定来得及，简化版呢我又怕大家觉得功能少，要不我们再讨论下？”",
            "quality": "risky",
            "otherPartyFeeling": "听完依然不知道你的立场，会觉得你在回避判断，增加了整个团队的决策成本。",
            "psychologyPrinciple": "缺乏结论锚点的发散表达会显著提高听众的认知负荷。",
            "betterExample": "先亮立场再补边界：“我建议先上简化版，同时把缺失项排进下下周迭代。”",
            "xpReward": 4,
            "nextNodeId": "n2b"
          },
          {
            "id": "ex1-n1-b",
            "label": "“我建议下周先上简化版。原因有两个：核心路径已测通，且能提前一周拿到真实反馈；就像上个月搜索页先上基础版反而帮我们少走了弯路。所以先发简化版更稳妥。”",
            "quality": "optimal",
            "otherPartyFeeling": "主管眼前一亮，30 秒内就抓住了你的立场、依据与历史证据，觉得你思路清晰、靠谱稳重。",
            "psychologyPrinciple": "PREP 结构（Point → Reason → Example → Point）高度契合听众的工作记忆曲线。",
            "betterExample": "抛出“我建议下周先上简化版”后留半秒停顿，句尾轻降调，分量感会更强。",
            "xpReward": 10,
            "nextNodeId": "n2a"
          },
          {
            "id": "ex1-n1-c",
            "label": "“我倾向先上简化版，因为时间确实不太够，测试同学压力也挺大的。”",
            "quality": "good",
            "otherPartyFeeling": "立场明确，但只讲了内部困难、少了业务收益与案例支撑，说服力还可以再扎实一格。",
            "psychologyPrinciple": "结论先行是好习惯，补充“用户/业务价值 + 具体案例”能让观点更有说服力。",
            "betterExample": "补上一句：“不仅测试稳，还能提前一周验证核心流程，类似上月搜索页的打法。”",
            "xpReward": 6,
            "nextNodeId": "n2a"
          }
        ]
      },
      {
        "id": "n2a",
        "speaker": "运营同事（举手追问）",
        "prompt": "“先上简化版没问题，但我担心第一批用户觉得导出功能缺失，会不会影响体验？”",
        "options": [
          {
            "id": "ex1-n2a-a",
            "label": "“这个担心很关键。我们可以把导出入口先标成‘下周开放’并收集需求点击，既透明不误导，又能顺手验证多少人真需要导出。”",
            "quality": "optimal",
            "otherPartyFeeling": "运营觉得自己的专业担忧被认真听见了，而且你顺手把风险变成了产品验证机会。",
            "psychologyPrinciple": "先肯定关切（Validation）+ 轻量兜底方案：化解质疑而不引发跨部门对立。",
            "betterExample": "说完把目光轻轻转向主管，等待拍板或补充。",
            "xpReward": 10,
            "nextNodeId": "n3"
          },
          {
            "id": "ex1-n2a-b",
            "label": "“第一批用户量又不大，应该没几个人会点导出吧，先不管应该没事。”",
            "quality": "risky",
            "otherPartyFeeling": "运营觉得你轻视了用户体验和她的职责，可能会进一步强硬坚持全量延期。",
            "psychologyPrinciple": "否定对方合理风险点会触发立场防御，把合作讨论变成输赢争论。",
            "betterExample": "“有道理，那我们在按钮旁加一行灰度预告文案，同时把导出排进下一周第一优先级。”",
            "xpReward": 4,
            "nextNodeId": "n3"
          },
          {
            "id": "ex1-n2a-c",
            "label": "“确实有可能，那我们在公告里提前跟大家说明一下简化版范围吧。”",
            "quality": "good",
            "otherPartyFeeling": "务实且尊重意见，能有效缓解大部分担忧；如果再明确下一版上线节奏会更让人放心。",
            "psychologyPrinciple": "给出可预期的时间锚点，能大幅提升跨团队协作的安全感。",
            "betterExample": "“公告说明范围，同时明确下周五补齐导出功能，大家心里就都有底了。”",
            "xpReward": 6,
            "nextNodeId": "n3"
          }
        ]
      },
      {
        "id": "n2b",
        "speaker": "项目主管（微微皱眉，轻敲桌面）",
        "prompt": "“利弊我们都知道，但现在要拍板。如果让你负责推这件事，你押哪一边？”",
        "options": [
          {
            "id": "ex1-n2b-a",
            "label": "（稳住呼吸停顿半秒）“我押先上简化版。核心功能已就绪，先上线能提前拿到真实反馈；欠缺的导出项我排进下下周，风险可控。”",
            "quality": "optimal",
            "otherPartyFeeling": "主管脸色立刻舒缓，觉得你在压力下能迅速收束思路、敢于给出清晰判断。",
            "psychologyPrinciple": "高压下的“停顿半秒 + 结论前置”能迅速重建专业可信度。",
            "betterExample": "语速放慢 10%，结尾稳稳降调，不要用“行不行呀”结尾。",
            "xpReward": 10,
            "nextNodeId": "n3"
          },
          {
            "id": "ex1-n2b-b",
            "label": "“那……要不还是按您之前的习惯来？您觉得稳一点就延期，急一点就先上。”",
            "quality": "risky",
            "otherPartyFeeling": "把决策球踢回给主管，让人感觉缺少担当和独立思考。",
            "psychologyPrinciple": "向上沟通最怕只抛问题不带建议；即便最终由主管拍板，也应先给清晰推荐项。",
            "betterExample": "“我推荐先上简化版，如果您这边更看重首版完整度，我也可以马上出延期一周的排期表。”",
            "xpReward": 4,
            "nextNodeId": "n3"
          },
          {
            "id": "ex1-n2b-c",
            "label": "“那我选简化版吧，至少下周能按时交差。”",
            "quality": "good",
            "otherPartyFeeling": "亮明了态度，不过“按时交差”听起来略偏被动，换成“提前拿到市场反馈”会更有格局。",
            "psychologyPrinciple": "用正向业务目标框架替代“交差”措辞，能立刻提升表达格局。",
            "betterExample": "“我选简化版，核心流程先跑起来拿到反馈，迭代方向会更准。”",
            "xpReward": 6,
            "nextNodeId": "n3"
          }
        ]
      },
      {
        "id": "n3",
        "speaker": "项目主管（点头认可）",
        "prompt": "“行，那就按简化版先上。散会前还有什么要同步大家的吗？”",
        "options": [
          {
            "id": "ex1-n3-a",
            "label": "“今天下班前我把简化版验收清单和下周补齐计划发群里，大家核对没问题明天就冻结范围。”",
            "quality": "optimal",
            "otherPartyFeeling": "全员觉得事情落到了地上，既清晰又有闭环，主管对你的信任度直线上升。",
            "psychologyPrinciple": "行动闭环收尾（谁 + 何时 + 交付什么）：把好观点直接转化为执行确定性。",
            "betterExample": "简短、笃定、有时间节点，是职场表达最加分的收尾方式。",
            "xpReward": 10,
            "nextNodeId": null
          },
          {
            "id": "ex1-n3-b",
            "label": "“没有了，我回头抓紧弄。”",
            "quality": "good",
            "otherPartyFeeling": "干脆利落不拖沓，不过顺带报一个具体交付时间会让协作方更安心。",
            "psychologyPrinciple": "补充明确的时间点可以避免后续反复催问。",
            "betterExample": "“没问题，今天六点前我把简化版范围清单同步到群里。”",
            "xpReward": 6,
            "nextNodeId": null
          },
          {
            "id": "ex1-n3-c",
            "label": "“那万一后面产品又临时加需求，我可不敢保证下周能发啊。”",
            "quality": "risky",
            "otherPartyFeeling": "原本已经敲定的轻松收尾突然添了一丝防御火药味，让产品同事有点不舒服。",
            "psychologyPrinciple": "用“规则前置”代替“带刺警告”：同样是守边界，正向约定更容易被接受。",
            "betterExample": "“为了保下周节奏，明天中午咱们一起锁一下这版范围，新点子都顺延进下周池子。”",
            "xpReward": 4,
            "nextNodeId": null
          }
        ]
      }
    ]
  },
  {
    "id": "sc-expression-2",
    "dimension": "expression",
    "title": "观点分歧时，温和有力地说出不同意见",
    "subtitle": "先锚定共同目标，再结构化补充视角，不抬杠也不沉默",
    "estimatedMinutes": 3,
    "context": "你和两位好友计划国庆一起自驾川西。擅长做攻略的朋友阿杰兴奋地甩出一份“每天开 7 小时、打卡 9 个景点”的超满行程，你觉得太赶了根本玩不痛快。",
    "startNodeId": "n1",
    "nodes": [
      {
        "id": "n1",
        "speaker": "好友阿杰（发来行程表）",
        "prompt": "“搞定！这份攻略把精华景点全串起来了，虽然每天起早一点，但一趟值回票价，怎么样？”",
        "options": [
          {
            "id": "ex2-n1-a",
            "label": "“这也太特种兵了吧！每天开七小时车是在赶集吗，我可受不了这么累。”",
            "quality": "risky",
            "otherPartyFeeling": "阿杰熬夜做的攻略被当头泼冷水，瞬间委屈又委屈地想回怼“那你来做啊”。",
            "psychologyPrinciple": "情绪化反驳会把“优化方案”变成“否定付出”，直接触发自我防御。",
            "betterExample": "先肯定阿杰做攻略的用心，再温和提出“节奏留白”的新视角。",
            "xpReward": 4,
            "nextNodeId": "n2b"
          },
          {
            "id": "ex2-n1-b",
            "label": "“阿杰太给力了，路线串得特别顺！我有个小建议：咱把必去景点保留 4 个、每天车程压在 4 小时内，路上遇到好看的垭口还能停下来喝杯咖啡，大家玩得更松弛，你觉得呢？”",
            "quality": "optimal",
            "otherPartyFeeling": "阿杰感到自己的努力被看见了，同时你给出的具体数字与美好画面让他立刻觉得有道理。",
            "psychologyPrinciple": "“肯定用心 + 具体替代方案 + 美好画面”：用共同愿景替代单纯挑刺。",
            "betterExample": "不评判原方案“太累”，而是描绘调整后“停下来看雪山喝咖啡”的体验增量。",
            "xpReward": 10,
            "nextNodeId": "n2a"
          },
          {
            "id": "ex2-n1-c",
            "label": "“辛苦啦，路线挺全的，就是感觉稍微有点赶，要不删一两个？”",
            "quality": "good",
            "otherPartyFeeling": "语气很礼貌，不过建议稍微有点笼统，阿杰一时不知道该删哪几个才合大家心意。",
            "psychologyPrinciple": "在分歧中给出 1 个清晰的筛选标准（如每天车程上限），比泛泛提议更容易推进共识。",
            "betterExample": "“辛苦啦！路线逻辑特棒，如果每天车程控制在 4 小时内，你最想保留哪两三个精华点？”",
            "xpReward": 6,
            "nextNodeId": "n2a"
          }
        ]
      },
      {
        "id": "n2a",
        "speaker": "好友阿杰（若有所思）",
        "prompt": "“嗯你这么一说也有道理，高原开车确实容易累。就是稻城和鱼子西我都挺舍不得删的，有点纠结。”",
        "options": [
          {
            "id": "ex2-n2a-a",
            "label": "“那咱直接按‘最舍不得的优先’排！鱼子西留给日落，稻城留足一整天慢慢逛，路上顺路的小观景台就随缘，我来帮你算一下两段车程。”",
            "quality": "optimal",
            "otherPartyFeeling": "既保住了他最在意的核心心愿，又有人主动分担计算细节，协作感满分。",
            "psychologyPrinciple": "保核心 + 主动共担：分歧解决最快的方法是守住对方最看重的价值点并一起落子。",
            "betterExample": "把“挑毛病的人”转变成“一起打磨方案的搭档”。",
            "xpReward": 10,
            "nextNodeId": "n3"
          },
          {
            "id": "ex2-n2a-b",
            "label": "“稻城太远了，去过的朋友都说折腾，不如干脆别去了。”",
            "quality": "risky",
            "otherPartyFeeling": "刚建立的协作氛围又卡住了，阿杰觉得自己的核心期待被轻易否决。",
            "psychologyPrinciple": "直接否定他人核心期待会重新拉起对抗；应先对齐优先级再共同权衡。",
            "betterExample": "“稻城确实美，咱看看如果去稻城，前面哪一站可以精简出来把时间腾给它。”",
            "xpReward": 4,
            "nextNodeId": "n3"
          },
          {
            "id": "ex2-n2a-c",
            "label": "“没事不着急，咱今晚语音 10 分钟一起划一下优先级，把你最想去的都放前面。”",
            "quality": "good",
            "otherPartyFeeling": "很温和也有诚意，语音对齐比在群里反复打字效率高得多。",
            "psychologyPrinciple": "复杂分歧及时升级为短时语音对齐，能大幅减少文字误读。",
            "betterExample": "顺手提前把“每人选 2 个必去点”的规则提出来，10 分钟就能定稿。",
            "xpReward": 6,
            "nextNodeId": "n3"
          }
        ]
      },
      {
        "id": "n2b",
        "speaker": "好友阿杰（语气明显冷下来）",
        "prompt": "“我就想着难得去一趟多看点嘛，你要是觉得不行，那你来重新排一版吧。”",
        "options": [
          {
            "id": "ex2-n2b-a",
            "label": "“抱歉刚才话说太急了！你查那么多资料真挺费心的。我主要是怕高原连续开太久大家吃不消，我基于你这版帮忙做个轻量版，咱俩对照着挑？”",
            "quality": "optimal",
            "otherPartyFeeling": "阿杰气消了一大半，感受到你的真诚与尊重，愿意重新一起商量。",
            "psychologyPrinciple": "及时修复关系 + 站在对方成果上迭代：不推翻原稿，最能护住对方自尊。",
            "betterExample": "先为语气道歉，再澄清初衷（关心大家精力），最后主动接手迭代。",
            "xpReward": 10,
            "nextNodeId": "n3"
          },
          {
            "id": "ex2-n2b-b",
            "label": "“我没别的意思，就是实话实说嘛，你别这么敏感。”",
            "quality": "risky",
            "otherPartyFeeling": "被贴上“敏感”标签后彻底寒心，这趟旅行还没出发就先蒙上阴影。",
            "psychologyPrinciple": "“实话实说”与“你太敏感”是典型的二次伤害，会直接阻断沟通修复。",
            "betterExample": "“是我刚才没注意语气，没否定你做的功课，咱一起把节奏调舒服点。”",
            "xpReward": 4,
            "nextNodeId": "n3"
          },
          {
            "id": "ex2-n2b-c",
            "label": "“别生气啦，行吧那我晚上改一版发群里大家看。”",
            "quality": "good",
            "otherPartyFeeling": "矛盾暂时压下去了，但阿杰心里还是略微介意，补一句肯定原攻略的话会更暖。",
            "psychologyPrinciple": "情绪未完全疏通时，一句真诚的认可比单纯让步更能修复信任。",
            "betterExample": "“别介意呀，你挑的几个景点眼光超好，我照着你这份调松一点发你把关。”",
            "xpReward": 6,
            "nextNodeId": "n3"
          }
        ]
      },
      {
        "id": "n3",
        "speaker": "另一位同行好友（在群里冒头）",
        "prompt": "“太好了！我平时也不太敢提意见怕扫兴，看你们俩这么商量完，新版本我一百个赞成！”",
        "options": [
          {
            "id": "ex2-n3-a",
            "label": "“哈哈出门玩本来就是大家一起舒服最重要，你也有啥想吃的想逛的直接往里加，咱按‘松弛优先’微调！”",
            "quality": "optimal",
            "otherPartyFeeling": "整趟旅程的心理安全感瞬间拉满，每个人都敢真实表达自己的喜好。",
            "psychologyPrinciple": "心理安全感（Psychological Safety）邀请：主动欢迎不同声音，让协作更健康。",
            "betterExample": "清晰表达不同意见的同时护住关系，这就是高阶表达力。",
            "xpReward": 10,
            "nextNodeId": null
          },
          {
            "id": "ex2-n3-b",
            "label": "“嗯嗯那就这么愉快定了，我去订酒店啦。”",
            "quality": "good",
            "otherPartyFeeling": "高效推进，但别忘了也给这位慢热朋友留出提一个小期待的空间。",
            "psychologyPrinciple": "共识收尾时顺手照顾安静成员的需求，会让团队氛围更均衡。",
            "betterExample": "“那咱基本定版，你对住宿有没有啥偏好？我一起看着订。”",
            "xpReward": 6,
            "nextNodeId": null
          },
          {
            "id": "ex2-n3-c",
            "label": "“你看吧，我就说太赶了大家都不喜欢，早说出来多好。”",
            "quality": "risky",
            "otherPartyFeeling": "阿杰刚平复的情绪又被扎了一下，觉得你在借别人证明自己赢了。",
            "psychologyPrinciple": "达成共识后切忌“邀功或证明我对你错”，赢了辩论却容易输了关系。",
            "betterExample": "“多亏阿杰先搭好了大框架，咱们微调一下就完美了！”",
            "xpReward": 4,
            "nextNodeId": null
          }
        ]
      }
    ]
  },
  {
    "id": "sc-empathy-1",
    "dimension": "empathy",
    "title": "好友深夜吐槽“好累”，如何先接情绪",
    "subtitle": "收起“立刻给方案”的说教欲，用高价值倾听让对方感到被听见",
    "estimatedMinutes": 3,
    "context": "晚上九点半，平时很要好的朋友突然发来消息，字里行间透着明显的疲惫和委屈。",
    "startNodeId": "n1",
    "nodes": [
      {
        "id": "n1",
        "speaker": "好友",
        "prompt": "“今天改了四版方案，结果最后还是用回第一版，真的好累啊，感觉自己在白忙活。”",
        "options": [
          {
            "id": "em1-n1-a",
            "label": "“你早该先找老板对齐需求再动手嘛，下次记得留书面确认，不然白干。”",
            "quality": "risky",
            "otherPartyFeeling": "本来就委屈疲惫，现在还被教育了一顿，只想立刻结束对话。",
            "psychologyPrinciple": "情绪高涨期理智脑离线，过早给“事后诸葛亮”建议会被感知为指责。",
            "betterExample": "“连改四版最后回原点，换谁都得泄气，你今天肯定憋了一肚子火。”",
            "xpReward": 4,
            "nextNodeId": "n2b"
          },
          {
            "id": "em1-n1-b",
            "label": "“改了四版又退回第一版，那种被反复消耗的无力感太折磨人了。现在离开工位吃上热饭了吗？”",
            "quality": "optimal",
            "otherPartyFeeling": "紧绷感瞬间松了一半，觉得你真的听懂了她的委屈，还温柔地把她拉回照顾自己。",
            "psychologyPrinciple": "情绪命名效应（Affect Labeling）+ 具象关怀：帮对方说出感受能直接降低情绪警报。",
            "betterExample": "先接住情绪，等对方吐完槽气顺了，再轻问需不需要一起想办法。",
            "xpReward": 10,
            "nextNodeId": "n2a"
          },
          {
            "id": "em1-n1-c",
            "label": "“摸摸头，别难过了，职场都这样，早点睡吧。”",
            "quality": "good",
            "otherPartyFeeling": "能感受到善意，但略显泛泛，好像没有真正听进她今天的具体遭遇。",
            "psychologyPrinciple": "泛化安慰缺少具体共鸣，加入一句复述对方处境的话会让共情立刻落地。",
            "betterExample": "“反复折腾四版确实太消耗人了，今晚先别想工作了，去吃点热乎的吧。”",
            "xpReward": 6,
            "nextNodeId": "n2a"
          }
        ]
      },
      {
        "id": "n2a",
        "speaker": "好友（情绪松动了不少，打字变长）",
        "prompt": "“刚叫了碗热汤面，其实我也知道甲方的想法一直在变，就是觉得自己一整天的努力没人看见，特别泄气。”",
        "options": [
          {
            "id": "em1-n2a-a",
            "label": "“你第一版就能一次切中最终答案，其实说明你一开始判断就特别准。今晚先安心吃面，你是想再吐槽会儿，还是明天想聊聊怎么防反复？”",
            "quality": "optimal",
            "otherPartyFeeling": "眼眶一热，被你一句话把“白忙活”重新点亮成了“一开始就很准”，还完全不觉得被说教。",
            "psychologyPrinciple": "价值看见 + 延迟征询建议：既重塑了对方自我价值感，又把是否讨论方案的决定权交给她。",
            "betterExample": "这种温柔又有力量的承接，是亲密友情里最珍贵的情绪托底。",
            "xpReward": 10,
            "nextNodeId": "n3"
          },
          {
            "id": "em1-n2a-b",
            "label": "“那确实，其实你可以每改一版都抄送大群，这样老板就能看见你的工作量了。”",
            "quality": "good",
            "otherPartyFeeling": "建议很实用，不过刚说完“觉得不被看见”就切进方法论，节奏稍微快了一点点。",
            "psychologyPrinciple": "先多停留一拍在“看见对方感受”，再征询是否需要建议，体验会更柔和。",
            "betterExample": "“辛辛苦苦折腾一天还没被看见确实委屈。等吃完面要是有精力，我分享你个留痕小招。”",
            "xpReward": 6,
            "nextNodeId": "n3"
          },
          {
            "id": "em1-n2a-c",
            "label": "“哎呀我上周也是，连改六版ppt呢，比你还惨，干这行就这样。”",
            "quality": "risky",
            "otherPartyFeeling": "话锋突然转到你身上，对方只好反过来安慰你，自己的委屈瞬间没处放了。",
            "psychologyPrinciple": "对话劫持（Conversational Narcissism）：比惨会迅速抽走对方的倾诉安全感。",
            "betterExample": "把舞台留给对方：“被反复拉扯还感觉不被看见，真的太耗心气了。”",
            "xpReward": 4,
            "nextNodeId": "n3"
          }
        ]
      },
      {
        "id": "n2b",
        "speaker": "好友（回了一句很短的话）",
        "prompt": "“嗯，知道，我就是随便发发牢骚，不打扰你了。”",
        "options": [
          {
            "id": "em1-n2b-a",
            "label": "“等等，刚才是我太急着讲道理了，连改四版回原点换谁都憋屈死了，真不是在说你。今晚先吃点热乎的，想吐槽随时发我。”",
            "quality": "optimal",
            "otherPartyFeeling": "原本关上的心门立刻重新敞开，觉得你不仅在意她，还特别真诚坦荡。",
            "psychologyPrinciple": "即时觉察与道歉修复：愿意承认自己太快给建议，本身就是极高情商的表现。",
            "betterExample": "真诚认个小错 + 补上迟到的情绪承接，关系反而会更近一步。",
            "xpReward": 10,
            "nextNodeId": "n3"
          },
          {
            "id": "em1-n2b-b",
            "label": "“我也是为你好嘛，怕你下次再吃亏，别多想。”",
            "quality": "risky",
            "otherPartyFeeling": "听到“为你好”和“别多想”反而更堵心，彻底不想再分享真实情绪。",
            "psychologyPrinciple": "辩护初衷会忽略对方当下感受，加剧情感疏离。",
            "betterExample": "“刚才我嘴快光顾着出主意了，其实我知道你今天是真的委屈累坏了。”",
            "xpReward": 4,
            "nextNodeId": "n3"
          },
          {
            "id": "em1-n2b-c",
            "label": "“没有打扰，你早点休息，明天会好起来的。”",
            "quality": "good",
            "otherPartyFeeling": "礼貌温和，缓和了尴尬，但前面那句说教留下的小小隔阂还没完全化开。",
            "psychologyPrinciple": "轻点一句“刚才我不该先讲道理”能让修复更彻底。",
            "betterExample": "“哪有打扰，刚才我太急着给建议啦，你先好好歇歇，明天顺顺心心的。”",
            "xpReward": 6,
            "nextNodeId": "n3"
          }
        ]
      },
      {
        "id": "n3",
        "speaker": "好友（发来一个轻松表情）",
        "prompt": "“呼，跟你聊完舒服多啦！我先趁热吃面，明天满血复活。”",
        "options": [
          {
            "id": "em1-n3-a",
            "label": "“慢点吃，手机放旁边好好享受热汤面，不用回我啦，晚安。”",
            "quality": "optimal",
            "otherPartyFeeling": "彻底卸下聊天与工作双重负担，心里暖暖的，记住你是那个特别让人安心的朋友。",
            "psychologyPrinciple": "无压收尾（互惠压力释放）：主动结束对话让对方安心吃饭休息，极具分寸感。",
            "betterExample": "“不用回我啦”五个字在深夜特别有治愈力。",
            "xpReward": 10,
            "nextNodeId": null
          },
          {
            "id": "em1-n3-b",
            "label": "“好呀，吃完面早点睡！”",
            "quality": "good",
            "otherPartyFeeling": "轻快温暖，很舒服的自然收尾。",
            "psychologyPrinciple": "简洁真诚的祝福能把对话停留在温暖的高点。",
            "betterExample": "已经很好，加一句“别看工作群啦”更添亲切感。",
            "xpReward": 6,
            "nextNodeId": null
          },
          {
            "id": "em1-n3-c",
            "label": "“那你明天一记得按我说的写确认邮件啊，发之前可以给我把把关。”",
            "quality": "risky",
            "otherPartyFeeling": "刚轻松下来又被拉回工作任务，隐隐觉得有点被盯着管教的压力。",
            "psychologyPrinciple": "深夜收尾应保留情绪温暖，避免重新引入任务压力。",
            "betterExample": "“今晚彻底离线休息，明天要是有需要随时喊我。”",
            "xpReward": 4,
            "nextNodeId": null
          }
        ]
      }
    ]
  },
  {
    "id": "sc-empathy-2",
    "dimension": "empathy",
    "title": "温和而坚定地拒绝越界请求",
    "subtitle": "不找敷衍借口、不内耗委屈，守住边界依然不伤和气",
    "estimatedMinutes": 3,
    "context": "周五傍晚刚准备下班，平时不算特别熟的隔壁组同事发来消息，想让你周末“顺手”帮忙把一份 30 页的 PPT 排版美化一下，但你这周末已经安排好休息与充电。",
    "startNodeId": "n1",
    "nodes": [
      {
        "id": "n1",
        "speaker": "隔壁组同事",
        "prompt": "“这周末能不能帮我把那份 30 页的资料顺手排版一下呀？你做得最快最好看了，周一上午要交，拜托拜托！”",
        "options": [
          {
            "id": "em2-n1-a",
            "label": "“不好意思呀，我这周末实在抽不出整块时间，这 30 页确实帮不上忙。我可以把我常用的排版模板发你，套用起来会快很多。”",
            "quality": "optimal",
            "otherPartyFeeling": "虽然没能让你代劳，但感受到你的坦诚与善意支持，既没有被冷脸拒绝，也不会再纠缠。",
            "psychologyPrinciple": "清晰边界 + 低成本替代善意（“说不 + 递工具”）：守住底线的同时保持体面互助。",
            "betterExample": "理由简短真实即可，不需要编造“我要带家里猫看病”这类容易露馅的借口。",
            "xpReward": 10,
            "nextNodeId": "n2a"
          },
          {
            "id": "em2-n1-b",
            "label": "“哎呀，这周末其实我也挺累的，要不你先发我看看多不多……实在不行我周日挤点时间？”",
            "quality": "risky",
            "otherPartyFeeling": "对方听出你松口了，立刻把 30 页文档发过来并默认你接下了，你周末彻底泡汤。",
            "psychologyPrinciple": "模糊边界会释放“只要再求一下就会答应”的信号，导致持续被越界。",
            "betterExample": "不想接时第一轮就温柔且明确地说“这周末腾不出手”，避免拖延和内耗。",
            "xpReward": 4,
            "nextNodeId": "n2b"
          },
          {
            "id": "em2-n1-c",
            "label": "“真不巧，我这周末回老家不带电脑，实在帮不了你哦。”",
            "quality": "good",
            "otherPartyFeeling": "礼貌拒掉了，对方不会追问；但编造具体借口万一发朋友圈或遇上容易尴尬。",
            "psychologyPrinciple": "用“我周末有安排腾不出时间”替代虚构细节，更坦荡、心理负担更轻。",
            "betterExample": "“周末个人安排满了实在腾不出手，真不好意思，祝你周一汇报顺利。”",
            "xpReward": 6,
            "nextNodeId": "n2a"
          }
        ]
      },
      {
        "id": "n2a",
        "speaker": "隔壁组同事（试图再争取一下）",
        "prompt": "“哎呀模板我套不太顺手，你不用全改，就帮我调前 15 页行不行？下周我请你喝奶茶！”",
        "options": [
          {
            "id": "em2-n2a-a",
            "label": "“心意领啦，不过这周末我确实安排满了，前 15 页也没法接哦。我给你标两个模板里最好用的版式页，你直接替换文字半小时就能搞定。”",
            "quality": "optimal",
            "otherPartyFeeling": "清晰收到你的坚定底线，同时拿到了实操指引，彻底打消继续软磨硬泡的念头。",
            "psychologyPrinciple": "破唱片技术（Broken Record Technique）：保持温和语调重复核心边界，不辩论也不动摇。",
            "betterExample": "态度越平和、立场越稳，对方越尊重你的时间。",
            "xpReward": 10,
            "nextNodeId": "n3"
          },
          {
            "id": "em2-n2a-b",
            "label": "“行吧行吧，那就只调前 15 页，你周六中午发我。”",
            "quality": "risky",
            "otherPartyFeeling": "对方开心了，但你守了一半的边界崩塌，心里满是不甘与自我怀疑。",
            "psychologyPrinciple": "“登门槛”式软磨硬泡若被妥协，下次类似越界请求只会来得更频繁。",
            "betterExample": "礼貌笑纳好意但稳住界限：“奶茶留着下次平白喝，这周末真腾不出手啦。”",
            "xpReward": 4,
            "nextNodeId": "n3"
          },
          {
            "id": "em2-n2a-c",
            "label": "“真的不行，这是你自己的工作，我周末也要休息的。”",
            "quality": "good",
            "otherPartyFeeling": "底线守住了，但后半句略带一点点冲劲，关系可能会短暂变僵。",
            "psychologyPrinciple": "拒绝的力度来自“笃定”而非“生硬”，省去评判句会更显从容。",
            "betterExample": "“这周末真的完全排满了没法帮忙，抱歉啦，加油！”",
            "xpReward": 6,
            "nextNodeId": "n3"
          }
        ]
      },
      {
        "id": "n2b",
        "speaker": "隔壁组同事（秒发来一个 80MB 的压缩包）",
        "prompt": "“太感谢啦！我就知道你最好说话，文件发你了，周日晚上十点前发我就行，辛苦辛苦！”",
        "options": [
          {
            "id": "em2-n2b-a",
            "label": "“等等，刚才我没说清楚抱歉哈——我翻了下周末日程确实排满了，这 30 页我接不下来，不能耽误你周一用，你赶紧先安排着，我把现成模板发你参考。”",
            "quality": "optimal",
            "otherPartyFeeling": "虽然略有落差，但趁周五傍晚及时说清反而没耽误他找别人或自己动手，保住了你的周末。",
            "psychologyPrinciple": "及时止损边界校准：发现自己过度承诺后越早温和撤回，对双方伤害越小。",
            "betterExample": "不拖到周日才说做不完，主动道歉“刚才没看清日程”并清晰撤回，既负责又护己。",
            "xpReward": 10,
            "nextNodeId": "n3"
          },
          {
            "id": "em2-n2b-b",
            "label": "咬咬牙回一句“好吧”，然后整个周末边改 PPT 边在心里生闷气。",
            "quality": "risky",
            "otherPartyFeeling": "对方以为你很乐意帮忙，你却积攒了满满委屈与隐性怨气。",
            "psychologyPrinciple": "过度讨好（People-Pleasing）会用短期避免尴尬换取长期情绪透支。",
            "betterExample": "承认自己刚才口快，立刻坦诚说明接不了，比委屈硬扛健康得多。",
            "xpReward": 4,
            "nextNodeId": "n3"
          },
          {
            "id": "em2-n2b-c",
            "label": "“我周末顶多能帮你看看目录页结构，具体 30 页排版确实来不及哦，先说清楚免得耽误你。”",
            "quality": "good",
            "otherPartyFeeling": "明确缩窄了帮忙范围，既没彻底丢脸也守住了绝大部分周末时间。",
            "psychologyPrinciple": "缩小承诺范围（Scope Limiting）是补救模糊答应的实用折中方案。",
            "betterExample": "“我花 10 分钟帮你定个封面和目录版式，其余页按这个套很快，正好不耽误你。”",
            "xpReward": 6,
            "nextNodeId": "n3"
          }
        ]
      },
      {
        "id": "n3",
        "speaker": "周一早茶间（你们迎面碰上）",
        "prompt": "你端着咖啡遇到这位同事，空气稍微有一丝丝微妙。怎么自然打招呼最显大方松弛？",
        "options": [
          {
            "id": "em2-n3-a",
            "label": "笑着自然点点头：“早呀！今天那份资料顺不顺利？”",
            "quality": "optimal",
            "otherPartyFeeling": "发现你完全没把周末的小插曲放在心上，尴尬瞬间烟消云散，反而更敬重你的大方。",
            "psychologyPrinciple": "课题分离 + 行为一致性：拒绝请求不等于拒绝关系，平常心互动是最好的边界示范。",
            "betterExample": "不刻意躲避，也不反复为拒绝道歉，落落大方就是最高级的情商。",
            "xpReward": 10,
            "nextNodeId": null
          },
          {
            "id": "em2-n3-b",
            "label": "微笑挥挥手说声“早呀”，各自去忙工作。",
            "quality": "good",
            "otherPartyFeeling": "自然体面、没有负担，稳稳翻篇。",
            "psychologyPrinciple": "日常礼貌如常，能有效向对方传达“边界清晰但关系友好”的信号。",
            "betterExample": "保持这份松弛感就好，你不需要为守护自己的休息时间感到愧疚。",
            "xpReward": 6,
            "nextNodeId": null
          },
          {
            "id": "em2-n3-c",
            "label": "赶紧低下头假装看手机绕过去，或者凑上去又道歉一遍“周末真不好意思没帮上你”。",
            "quality": "risky",
            "otherPartyFeeling": "要么觉得你在躲他，要么被你二次道歉弄得不知所措，反而把小事弄沉重了。",
            "psychologyPrinciple": "过度内疚会削弱边界的正当性；正常拒绝不需要反复补偿。",
            "betterExample": "抬头自然一笑说句“早呀”，轻盈翻篇。",
            "xpReward": 4,
            "nextNodeId": null
          }
        ]
      }
    ]
  },
  {
    "id": "sc-cognition-1",
    "dimension": "cognition",
    "title": "对方三小时才回且说加班：拆解脑补",
    "subtitle": "把摄像机事实和脑补故事拆开，用松弛回应守住吸引力",
    "estimatedMinutes": 3,
    "context": "昨晚你给有好感的新朋友发了周末看展的邀约。过了三个多小时，对方才回复说这周临时要赶方案加班，心里顿时泛起一阵失落与猜测。",
    "startNodeId": "n1",
    "nodes": [
      {
        "id": "n1",
        "speaker": "对方（三小时后发来消息）",
        "prompt": "“刚从会议室出来才看到手机！这周突然加了个急稿要加班，周末估计抽不开身啦，不好意思呀。”",
        "options": [
          {
            "id": "cg1-n1-a",
            "label": "“没事没事，你是不是不太喜欢看展呀？或者这周实在不方便的话下周六有空吗？还是周日？”",
            "quality": "risky",
            "otherPartyFeeling": "本来加班就累，又收到一连串试探与排期追问，瞬间产生沉重的社交压迫感。",
            "psychologyPrinciple": "情绪脑补驱动的“求确认行为”会把焦虑转嫁给对方，破坏松弛感。",
            "betterExample": "先拆分事实（刚出会议室、本周加急稿），再给出撤掉压力的温和回应。",
            "xpReward": 4,
            "nextNodeId": "n2b"
          },
          {
            "id": "cg1-n1-b",
            "label": "“刚开完会辛苦啦！急稿先紧着来，展期还长呢，这周好好收尾歇一歇，等有空再约。”",
            "quality": "optimal",
            "otherPartyFeeling": "如释重负！觉得你情绪特别稳定、大度体贴，不仅毫无愧疚感，反而对你更有好感。",
            "psychologyPrinciple": "事实/猜测分离 + 互惠压力释放：不把忙碌解读为拒绝，主动撤压最显魅力。",
            "betterExample": "发完就把注意力拉回自己的周末计划，不盯着对话框等回复。",
            "xpReward": 10,
            "nextNodeId": "n2a"
          },
          {
            "id": "cg1-n1-c",
            "label": "“哦哦好的，那你先忙吧。”",
            "quality": "good",
            "otherPartyFeeling": "礼貌不纠缠，但略显平淡生硬，对方可能会稍微嘀咕你是不是有点小失落。",
            "psychologyPrinciple": "加上一句轻松关心（如“辛苦啦，忙完好好歇歇”），就能既松弛又有温度。",
            "betterExample": "“辛苦啦，那这周先专心忙方案，忙完好好补觉，后面再约。”",
            "xpReward": 6,
            "nextNodeId": "n2a"
          }
        ]
      },
      {
        "id": "n2a",
        "speaker": "对方（十分钟后轻快回复）",
        "prompt": "“谢谢理解呀！感觉跟你说话好轻松。下周三交完稿我就解放了，到时候请你喝杯咖啡赔罪。”",
        "options": [
          {
            "id": "cg1-n2a-a",
            "label": "“哈哈赔罪就免啦，记着欠我一杯好喝的手冲就行。下周三加油，早点歇着！”",
            "quality": "optimal",
            "otherPartyFeeling": "被你的幽默和松弛逗笑，同时感受到清晰的好感回流，对接下来的见面满怀期待。",
            "psychologyPrinciple": "轻巧承接好感信号 + 高点体面收尾：不急着立刻锁定分钟级排期，保持轻盈期待感。",
            "betterExample": "顺势把对话停在愉快高点，下周四再自然发一条轻松消息接续即可。",
            "xpReward": 10,
            "nextNodeId": "n3"
          },
          {
            "id": "cg1-n2a-b",
            "label": "“太好了！那咱就定下周四晚上七点吧，去哪家店？我现在先查好定位？”",
            "quality": "risky",
            "otherPartyFeeling": "对方刚松下来的一口气又被突然提速的安排拉紧，节奏略显急切。",
            "psychologyPrinciple": "好感信号出现时保持半拍从容，比立刻急于锁死时间更有安全感。",
            "betterExample": "“先放过排期表，等你周三顺利交稿了我们再挑家舒服的店。”",
            "xpReward": 4,
            "nextNodeId": "n3"
          },
          {
            "id": "cg1-n2a-c",
            "label": "“不用赔罪啦，那等你下周三交完稿再看时间呀。”",
            "quality": "good",
            "otherPartyFeeling": "大方稳妥、毫无压力，就是稍微少了一点点轻松玩笑的化学反应。",
            "psychologyPrinciple": "稳重之余加入一点轻巧调侃，能让互动更有记忆点。",
            "betterExample": "“赔罪不用，换一杯你私藏的好喝咖啡就够啦，这周加油！”",
            "xpReward": 6,
            "nextNodeId": "n3"
          }
        ]
      },
      {
        "id": "n2b",
        "speaker": "对方（语气略微变客气）",
        "prompt": "“没有不喜欢啦，就是下周排期也还没定，到时候看看吧，我先去改稿了哈。”",
        "options": [
          {
            "id": "cg1-n2b-a",
            "label": "“哈哈刚才问太急啦，你先专心忙稿子，不用管排期的事，加油！”",
            "quality": "optimal",
            "otherPartyFeeling": "感受到你的自我觉察与大度撤压，紧绷感瞬间化解，好感度成功止跌回稳。",
            "psychologyPrinciple": "敏锐校准节奏：察觉对方节奏变慢时立刻收回追问，是极其加分的成熟表现。",
            "betterExample": "发完后安心过好自己的三五天，不做额外解释或二次试探。",
            "xpReward": 10,
            "nextNodeId": "n3"
          },
          {
            "id": "cg1-n2b-b",
            "label": "“你是不是嫌我太烦了？我就随便问问，你要是不想去直说没关系的。”",
            "quality": "risky",
            "otherPartyFeeling": "瞬间觉得解释不清且压力山大，很可能从此渐行渐远。",
            "psychologyPrinciple": "反向逼问（“嫌我烦你就直说”）属于焦虑投射，会快速透支关系好感。",
            "betterExample": "用 4 步认知排雷先安抚自己，给对方发一句轻巧的“先专心忙，加油”即可。",
            "xpReward": 4,
            "nextNodeId": "n3"
          },
          {
            "id": "cg1-n2b-c",
            "label": "“好，你先忙。”",
            "quality": "good",
            "otherPartyFeeling": "及时刹住了车，没有继续施加压力，稳住了基本体面。",
            "psychologyPrinciple": "懂得及时止步已经胜过继续追问，再带一点微笑感就更从容。",
            "betterExample": "“好嘞，先专心赶稿，祝顺顺利利！”",
            "xpReward": 6,
            "nextNodeId": "n3"
          }
        ]
      },
      {
        "id": "n3",
        "speaker": "接下来的两天（内在认知复盘）",
        "prompt": "放下手机后，你隐约还有一丝“如果她下周还是没空怎么办”的念头冒出来。你怎么给自己的大脑降噪？",
        "options": [
          {
            "id": "cg1-n3-a",
            "label": "记一条认知排雷：我已真诚发出邀请也大方给了空间，对方是否赴约是对方的课题；这两天我约挚友看展、跑跑步，把自己的生活过饱满。",
            "quality": "optimal",
            "otherPartyFeeling": "（内在状态）内心踏实丰盈，不把快乐押在别人的回复速度上，整个人散发自然的松弛魅力。",
            "psychologyPrinciple": "课题分离 + 自我丰盈：高吸引力从来不是算计出来的，而是稳稳过好自己生活的结果。",
            "betterExample": "若对方下周主动接续就顺势推进，若持续冷淡就体面放缓节奏，进退皆自如。",
            "xpReward": 10,
            "nextNodeId": null
          },
          {
            "id": "cg1-n3-b",
            "label": "先不去想这事，看看电影转移一下注意力。",
            "quality": "good",
            "otherPartyFeeling": "（内在状态）短期有效转移了注意力，若能再理清一下课题边界，下次遇到类似情况会更稳。",
            "psychologyPrinciple": "注意力转移能缓解焦虑，结合认知澄清则能治本。",
            "betterExample": "看电影前顺手告诉自己：“我的善意表达到位了，剩下的随缘看节奏。”",
            "xpReward": 6,
            "nextNodeId": null
          },
          {
            "id": "cg1-n3-c",
            "label": "每隔半小时看一眼她的朋友圈有没有更新，琢磨她到底是真的忙还是在找借口。",
            "quality": "risky",
            "otherPartyFeeling": "（内在状态）越琢磨越内耗，情绪完全被对方牵着走，下次聊天也更容易紧绷失态。",
            "psychologyPrinciple": "过度搜证与反刍会不断放大敌意/拒绝归因偏差。",
            "betterExample": "把手机放远半小时，做一件让自己有成就感的小事，马上找回重心。",
            "xpReward": 4,
            "nextNodeId": null
          }
        ]
      }
    ]
  },
  {
    "id": "sc-cognition-2",
    "dimension": "cognition",
    "title": "面对带刺调侃，稳住心态冷静校准",
    "subtitle": "区分对方的情绪课题，不急着自证也不陷入对抗",
    "estimatedMinutes": 2,
    "context": "跨部门项目收尾聚餐上，一位平时爱抖机灵的同事当着几个人的面笑着对你来了一句：“哟，你这回方案写得这么细，平时是不是挺闲、光顾着扣字眼啦？”",
    "startNodeId": "n1",
    "nodes": [
      {
        "id": "n1",
        "speaker": "隔壁组爱调侃的同事",
        "prompt": "“哈哈别介意啊，我就觉得你做得比别人慢半拍但特别细，是不是平时时间挺宽裕的？”",
        "options": [
          {
            "id": "cg2-n1-a",
            "label": "“哪有很闲啊！我每天加班到九点你没看见吗，我写细点是为了少出 Bug，不是没事干！”",
            "quality": "risky",
            "otherPartyFeeling": "你的急切自证反而落入了对方设下的节奏，饭桌气氛瞬间有点紧绷。",
            "psychologyPrinciple": "防御性自证（Defensive Justification）会让人把解释权拱手让给挑衅方。",
            "betterExample": "稳住笑意，不接“闲不闲”的茬，轻巧把焦点锚定在“少返工、质量稳”上。",
            "xpReward": 4,
            "nextNodeId": "n2b"
          },
          {
            "id": "cg2-n1-b",
            "label": "（微笑不急着反驳，停顿半秒）“哈哈前面花半小时扣细一点，后面上线就不用半夜救火了，省心才是真效率。”",
            "quality": "optimal",
            "otherPartyFeeling": "同桌几位同事纷纷点头赞同，对方也没法再顺着抖机灵，对你生出几分佩服。",
            "psychologyPrinciple": "情绪脱钩 + 重构框架（Reframing）：把对方暗讽的“慢”轻巧定义为“省心的高效”。",
            "betterExample": "语气轻缓带笑、句尾稳住降调，不卑不亢最有气场。",
            "xpReward": 10,
            "nextNodeId": "n2a"
          },
          {
            "id": "cg2-n1-c",
            "label": "“哈哈也没那么闲，就是习惯做细致点。”说完低头喝茶。",
            "quality": "good",
            "otherPartyFeeling": "温和化解了冲突，没有把场子弄僵，不过可以再多一分从容笃定的气场。",
            "psychologyPrinciple": "平静接招已经守住了情绪底盘，附带一句正向价值表达会更亮眼。",
            "betterExample": "“习惯前面多想一步，上线稳稳的大家都踏实。”",
            "xpReward": 6,
            "nextNodeId": "n2a"
          }
        ]
      },
      {
        "id": "n2a",
        "speaker": "项目负责人（笑着接话）",
        "prompt": "“说得太对了，这次上线零回滚全靠前期细节兜住了。来来来，大家动筷子！”",
        "options": [
          {
            "id": "cg2-n2a-a",
            "label": "笑着顺势举杯：“也是大家联调配合得好，这顿庆功饭吃得踏实！”",
            "quality": "optimal",
            "otherPartyFeeling": "格局大、不计较、懂分享功劳，全场对你的好感与信任瞬间拉满。",
            "psychologyPrinciple": "赢而不傲（Graceful Closure）：把小风波顺势化作团队正向凝聚力。",
            "betterExample": "既没被带刺评价影响心情，又体面把场子带暖，真正的高认知松弛感。",
            "xpReward": 10,
            "nextNodeId": null
          },
          {
            "id": "cg2-n2a-b",
            "label": "瞄一眼刚才调侃的同事：“听见没，零回滚可不是闲出来的。”",
            "quality": "risky",
            "otherPartyFeeling": "原本已经大胜收场，多补的这一句反击反而显得格局小了一截，饭桌又尴尬了。",
            "psychologyPrinciple": "已经赢得认可时再追打，会消耗刚刚建立起的从容形象。",
            "betterExample": "轻轻一笑顺着负责人把话题带到美食和团队协作上，大度远比嘴赢更有力量。",
            "xpReward": 4,
            "nextNodeId": null
          },
          {
            "id": "cg2-n2a-c",
            "label": "笑笑点点头：“谢谢认可，大家快吃菜吧。”",
            "quality": "good",
            "otherPartyFeeling": "大方得体、不抢风头，饭局氛围回归轻松愉快。",
            "psychologyPrinciple": "平静接纳正向肯定，不卑不亢。",
            "betterExample": "稳妥舒服，若顺带提一句团队配合会更有亲和力。",
            "xpReward": 6,
            "nextNodeId": null
          }
        ]
      },
      {
        "id": "n2b",
        "speaker": "爱调侃的同事（打圆场带点敷衍）",
        "prompt": "“哎哟开个玩笑嘛，别当真呀，干嘛这么严肃。”",
        "options": [
          {
            "id": "cg2-n2b-a",
            "label": "深吸一口气换上微笑：“哈哈确实，一聊到上线质量我就容易较真，不过少返工大家早下班才是真的，来吃菜。”",
            "quality": "optimal",
            "otherPartyFeeling": "瞬间把刚才那点僵硬融化掉，既保住了专业立场，又重新拿回从容主动权。",
            "psychologyPrinciple": "主动降噪 + 自嘲收尾：承认“对质量较真”这个正向特质，体面结束无意义拉扯。",
            "betterExample": "记住：别人的口无遮拦是对方的课题，守住自己的好心情才是你的主场。",
            "xpReward": 10,
            "nextNodeId": null
          },
          {
            "id": "cg2-n2b-b",
            "label": "“这种玩笑一点也不好笑，以后说话注意分寸。”说完沉着脸吃完剩下的饭。",
            "quality": "risky",
            "otherPartyFeeling": "当众翻脸让整桌人如坐针毡，虽然出了口恶气，但自己一整晚也被坏情绪绑架。",
            "psychologyPrinciple": "在公开轻松场合直接硬刚，往往让旁观者误把焦点移到你的情绪失控上。",
            "betterExample": "当场用幽默轻轻挡回，若真有必要私下再平静表达界限，更体面有效。",
            "xpReward": 4,
            "nextNodeId": null
          },
          {
            "id": "cg2-n2b-c",
            "label": "“没事，就是说明一下，吃菜吃菜。”",
            "quality": "good",
            "otherPartyFeeling": "及时把情绪收住了，饭桌恢复正常节奏；事后别再反复内耗这句玩笑就好。",
            "psychologyPrinciple": "及时止损不缠斗，避免把精力浪费在消耗型对话上。",
            "betterExample": "散场后告诉自己：“那是他的表达习惯，我的工作成果实打实在那儿。”",
            "xpReward": 6,
            "nextNodeId": null
          }
        ]
      }
    ]
  },
  {
    "id": "sc-charm-1",
    "dimension": "charm",
    "title": "刚加微信破冰，告别“查户口”",
    "subtitle": "从真实生活细节切入，用“观察-猜想-邀请纠正”自然开聊",
    "estimatedMinutes": 3,
    "context": "朋友聚会刚认识的女生通过了你的好友申请。她的朋友圈封面是一张胶片拍的雨后便利店，最近一条动态晒了一杯自己做的手冲咖啡。",
    "startNodeId": "n1",
    "nodes": [
      {
        "id": "n1",
        "speaker": "对方（刚通过好友）",
        "prompt": "“你好呀，刚才在聚会上聊得挺开心的，通过啦。”",
        "options": [
          {
            "id": "ch1-n1-a",
            "label": "“哈哈好呀，你平时做什么工作？家住哪边？周末一般干嘛呀？”",
            "quality": "risky",
            "otherPartyFeeling": "瞬间产生“被面试查户口”的防御感，回复意愿骤降，只想草草礼貌敷衍。",
            "psychologyPrinciple": "连续闭合式盘问会消耗对方社交能量，且缺少共鸣钩子。",
            "betterExample": "“通过就好！看你封面那张雨后便利店很有电影感，平时是不是也爱随手拍胶片？”",
            "xpReward": 4,
            "nextNodeId": "n2b"
          },
          {
            "id": "ch1-n1-b",
            "label": "“通过就好！看你封面那张雨后便利店很有电影感，感觉你平时眼光挺细腻，我猜对了吗？”",
            "quality": "optimal",
            "otherPartyFeeling": "觉得你真的在认真欣赏她的审美细节，轻松被看见，且“猜对了吗”特别好接话。",
            "psychologyPrinciple": "健康冷读（观察事实 + 善意猜想 + 邀请纠正）：猜对有默契，猜错也能笑着互动。",
            "betterExample": "保持只聊 1 个聚焦细节的轻盈节奏，不急着一次性把朋友圈全夸完。",
            "xpReward": 10,
            "nextNodeId": "n2a"
          },
          {
            "id": "ch1-n1-c",
            "label": "“嗯嗯我也是，到家早点休息哦。”",
            "quality": "good",
            "otherPartyFeeling": "礼貌稳妥、完全不冒犯，但话题直接被句号收住，下次再找她聊会略显生硬。",
            "psychologyPrinciple": "零压力礼貌安全，顺手留一个轻量兴趣锚点会让下次开场自然很多。",
            "betterExample": "“今晚挺尽兴的，看你最近也玩手冲，改天向你请教豆子呀，先早点休息。”",
            "xpReward": 6,
            "nextNodeId": "n2a"
          }
        ]
      },
      {
        "id": "n2a",
        "speaker": "对方（语气明显轻快起来）",
        "prompt": "“哇你好眼尖！那张是去年在厦门躲雨的时候拍的，平时不算专业，就爱瞎拍。”",
        "options": [
          {
            "id": "ch1-n2a-a",
            "label": "“躲雨顺手拍的反而最有故事感，那你最近那杯手冲也是自己在家慢悠悠琢磨的？”",
            "quality": "optimal",
            "otherPartyFeeling": "被真诚肯定又自然过渡到她近期喜欢的小爱好，聊起天来毫无压力、越聊越顺。",
            "psychologyPrinciple": "情绪承接 + 细节延展：先接住当下分享，再轻抛一个低门槛新线索。",
            "betterExample": "聊 5–8 句后顺势在兴致高点体面道晚安，留出下次接着聊的余温。",
            "xpReward": 10,
            "nextNodeId": "n3"
          },
          {
            "id": "ch1-n2a-b",
            "label": "“厦门我去过三次，鼓浪屿太商业化了，我觉得拍照还是得用全画幅相机才出片……”",
            "quality": "risky",
            "otherPartyFeeling": "注意力被强行拉走，感觉对方急于展示懂行和说教，分享欲一下子掉了一半。",
            "psychologyPrinciple": "对话劫持与说教欲会打断对方的愉悦表达，降低亲切感。",
            "betterExample": "“雨天躲进便利店的松弛感最难得了，难怪那张色调看着特别安静。”",
            "xpReward": 4,
            "nextNodeId": "n3"
          },
          {
            "id": "ch1-n2a-c",
            "label": "“厦门挺好玩的，你拍得确实不错呀。”",
            "quality": "good",
            "otherPartyFeeling": "很礼貌舒服，不过没有接续的画面或新话题，需要对方自己想下一句说什么。",
            "psychologyPrinciple": "赞美后补一个轻松具体的画面联想，能让对方接话更省力。",
            "betterExample": "“拍得真有氛围，躲雨时听着雨声按快门感觉特别治愈。”",
            "xpReward": 6,
            "nextNodeId": "n3"
          }
        ]
      },
      {
        "id": "n2b",
        "speaker": "对方（回复简短，带点礼貌距离）",
        "prompt": "“哈哈做设计的，平时就随便逛逛啦，刚到家准备洗漱了。”",
        "options": [
          {
            "id": "ch1-n2b-a",
            "label": "“哈哈刚才一连三问像采访了，难怪你封面那张雨后便利店构图那么有电影感，设计师的眼光藏不住。快去洗漱吧，晚安！”",
            "quality": "optimal",
            "otherPartyFeeling": "被你的坦率自嘲逗笑，瞬间卸下防备，睡前对你的印象直接由平转暖！",
            "psychologyPrinciple": "幽默自纠 + 细节赞美 + 尊重退出信号：读懂对方要休息立刻体面收尾，最显高情商。",
            "betterExample": "读懂“准备洗漱”就是礼貌退出信号，大方放行反而赢得下次好感。",
            "xpReward": 10,
            "nextNodeId": "n3"
          },
          {
            "id": "ch1-n2b-b",
            "label": "“做设计很辛苦吧，你们公司经常加班吗？平时用什么软件多呀？”",
            "quality": "risky",
            "otherPartyFeeling": "明明已经提示要洗漱了却还在被连环追问，压力骤增，干脆已读不回。",
            "psychologyPrinciple": "忽略对方的收尾信号并继续发问，会迅速消耗初识好感。",
            "betterExample": "“好嘞快去歇着，改天有空再聊你那张很有感觉的雨后胶片，晚安！”",
            "xpReward": 4,
            "nextNodeId": "n3"
          },
          {
            "id": "ch1-n2b-c",
            "label": "“好呀，那你先忙，早点休息晚安。”",
            "quality": "good",
            "otherPartyFeeling": "很有礼貌地接住了收尾信号，没有扣分，保住了体面。",
            "psychologyPrinciple": "懂得见好就收是健康社交的基础，若顺手留一句具体夸赞会更有余味。",
            "betterExample": "“好嘞早点歇着，顺便说一句封面那张雨后照片挺有电影感，晚安！”",
            "xpReward": 6,
            "nextNodeId": "n3"
          }
        ]
      },
      {
        "id": "n3",
        "speaker": "对方（发来一条轻松语音或文字）",
        "prompt": "“哈哈被你看穿啦，最近沉迷浅烘果香豆，就是偶尔会冲偏酸。时间不早了，我先去歇着啦，晚安！”",
        "options": [
          {
            "id": "ch1-n3-a",
            "label": "“哈哈浅烘冲偏酸多半是水温稍微保守了点，下次有机会交流一下豆子，晚安好梦！”",
            "quality": "optimal",
            "otherPartyFeeling": "既有趣又有干货还不卖弄，悄悄埋下了下次自然聊咖啡的轻巧伏笔，睡前心情很轻快。",
            "psychologyPrinciple": "高点收尾 + 轻量伏笔（Zeigarnik Hook）：在愉快瞬间体面收场，自然延续下次互动。",
            "betterExample": "简洁一句收尾，不必再补长篇手冲教程，把精彩留给下次。",
            "xpReward": 10,
            "nextNodeId": null
          },
          {
            "id": "ch1-n3-b",
            "label": "“晚安，早点休息！”",
            "quality": "good",
            "otherPartyFeeling": "干净利落、松弛不粘人，很有分寸感。",
            "psychologyPrinciple": "清爽的晚安远胜过依依不舍的拖尾聊天。",
            "betterExample": "已经很舒服，顺手记下“喜欢浅烘果香豆”到「用心」档案，下次用得上。",
            "xpReward": 6,
            "nextNodeId": null
          },
          {
            "id": "ch1-n3-c",
            "label": "“冲偏酸我特别懂！你先别睡，你用的是什么磨豆机和粉水比？我给你写个参数表！”",
            "quality": "risky",
            "otherPartyFeeling": "已经道了晚安却被强行拉住上课，原本的轻松好感被好为人师的紧绷感冲淡。",
            "psychologyPrinciple": "尊重对方时间边界比展示专业知识重要得多。",
            "betterExample": "“晚安啦！参数的事改天清醒时候再切磋，快去睡吧。”",
            "xpReward": 4,
            "nextNodeId": null
          }
        ]
      }
    ]
  },
  {
    "id": "sc-charm-2",
    "dimension": "charm",
    "title": "咖啡厅初约：具体夸赞与低压力续约",
    "subtitle": "夸审美不油腻、顺着画面聊，在兴致高点发出留有台阶的下次邀约",
    "estimatedMinutes": 3,
    "context": "周六下午，你和之前微信聊得很投缘的林微第一次线下见面，约在一家阳光柔和的独立咖啡馆。她穿着米白针织衫、戴了一条焦糖色围巾，很快点好了一杯温热的浅烘手冲。",
    "startNodeId": "n1",
    "nodes": [
      {
        "id": "n1",
        "speaker": "林微（笑着环顾四周，把围巾轻轻搭在椅背）",
        "prompt": "“这家店比照片里还安静呢，阳光照在木桌上真舒服，你平时周末都喜欢找这种角落待着吗？”",
        "options": [
          {
            "id": "ch2-n1-a",
            "label": "“你今天本人比照片好看太多了！尤其是皮肤真白，你平时怎么保养的呀？”",
            "quality": "risky",
            "otherPartyFeeling": "初见面被直白打量外貌，略显客套甚至有一点点油腻与不自在。",
            "psychologyPrinciple": "初约阶段泛泛夸颜值容易触发防备；赞美具体穿搭审美或选择则显得真诚有品位。",
            "betterExample": "“是呀，我特别爱找光线安静的小店。对了，你今天这条焦糖围巾跟这儿的暖光好搭。”",
            "xpReward": 4,
            "nextNodeId": "n2b"
          },
          {
            "id": "ch2-n1-b",
            "label": "“对，平时忙完一周就爱找这种光线安静的地方放空。你今天这条焦糖色围巾跟这桌暖光好搭，很会挑颜色。”",
            "quality": "optimal",
            "otherPartyFeeling": "眼睛微微一亮，觉得你的夸赞细腻真诚、完全不油腻，整个人立刻放松进聊天节奏里。",
            "psychologyPrinciple": "先自然回答 + 具体审美细节赞美：夸“选择与眼光”比夸“外貌”更有高级松弛感。",
            "betterExample": "夸完自然端起温水轻啜一口，不盯着对方等反应，留出舒适空间。",
            "xpReward": 10,
            "nextNodeId": "n2a"
          },
          {
            "id": "ch2-n1-c",
            "label": "“嗯，平时偶尔来，这家店评价挺高的，所以选了这儿。”",
            "quality": "good",
            "otherPartyFeeling": "诚实稳重，但略显拘谨，氛围还需要再加一点生活感和小温度才能暖起来。",
            "psychologyPrinciple": "分享一点个人真实感受（比如“喜欢午后阳光照在木桌上的松弛感”）更能拉近距离。",
            "betterExample": "“嗯，上次路过被窗边这片阳光戳中了，觉得很适合周末慢聊。”",
            "xpReward": 6,
            "nextNodeId": "n2a"
          }
        ]
      },
      {
        "id": "n2a",
        "speaker": "林微（眉眼弯弯，聊兴渐浓）",
        "prompt": "“哈哈你观察好细！这条围巾还是去年去京都小巷里淘的。对了，你刚才说这杯豆子有柑橘尾韵，平时自己也爱研究风味吗？”",
        "options": [
          {
            "id": "ch2-n2a-a",
            "label": "“谈不上研究，就是图个喝着开心。听你提起京都小巷眼睛都在发光，那次旅行是不是遇到什么特别难忘的小店了？”",
            "quality": "optimal",
            "otherPartyFeeling": "完全被你看见了眼里的热爱，开心地顺势讲起京都雨夜小咖啡馆的故事，互动渐入佳境。",
            "psychologyPrinciple": "谦和松弛 + 捕捉情绪闪光点追问：顺着对方眼中有光的细节延伸，最易产生深度共鸣。",
            "betterExample": "倾听时保持温和眼神接触和轻微笑意，偶尔复述一个画面细节。",
            "xpReward": 10,
            "nextNodeId": "n3"
          },
          {
            "id": "ch2-n2a-b",
            "label": "“我研究可深了，从水洗日晒到厌氧发酵我都玩过，待会儿我给你科普下萃取曲线。”",
            "quality": "risky",
            "otherPartyFeeling": "原本轻松的下午茶瞬间变成单方面知识输出，失去了双向流动的乐趣。",
            "psychologyPrinciple": "过度表现与说教（Mansplaining）会削弱初约的平等轻松氛围。",
            "betterExample": "“略懂一点皮毛，比起参数我更在乎喝起来顺不顺口。你这杯喝着顺口吗？”",
            "xpReward": 4,
            "nextNodeId": "n3"
          },
          {
            "id": "ch2-n2a-c",
            "label": "“还行，平时自己在家偶尔手冲，确实挺解压的。”",
            "quality": "good",
            "otherPartyFeeling": "真实谦虚，聊得挺舒服；顺手把球轻轻传回她的京都小巷故事会更顺畅。",
            "psychologyPrinciple": "自我分享后留一个对对方经历的好奇钩子，对话自然延续。",
            "betterExample": "“平时在家瞎冲图个解压。你在京都淘围巾那条小巷听着就好有画面感。”",
            "xpReward": 6,
            "nextNodeId": "n3"
          }
        ]
      },
      {
        "id": "n2b",
        "speaker": "林微（略微不好意思地笑了一下，低头搅咖啡）",
        "prompt": "“哈哈过奖啦，没有没有，可能今天店里光线好吧。”",
        "options": [
          {
            "id": "ch2-n2b-a",
            "label": "“哈哈确实，而且你点单特别干脆，十秒就定了浅烘手冲，平时做事是不是也不爱纠结的类型，我猜对了吗？”",
            "quality": "optimal",
            "otherPartyFeeling": "刚才那一丝客套尴尬立刻消散，她笑着接话“哎还真被你猜中一半”，气氛重新活络。",
            "psychologyPrinciple": "轻巧转场 + 观察-猜想-邀请纠正：用轻松有趣的性格小猜想替代停留在外貌上的客套。",
            "betterExample": "自然把注意力从外表切到个性与生活细节，高级感瞬间回来。",
            "xpReward": 10,
            "nextNodeId": "n3"
          },
          {
            "id": "ch2-n2b-b",
            "label": "“真的不谦虚，我平时很少夸人的，你确实特别有气质。”",
            "quality": "risky",
            "otherPartyFeeling": "连续加码的夸赞让她更不知道怎么接，只能继续尴尬微笑。",
            "psychologyPrinciple": "对方略显拘谨时继续叠加夸赞会增加社交压力，应迅速转向轻松内容。",
            "betterExample": "笑着自然带过，聊回手冲风味或今天店里的安静氛围。",
            "xpReward": 4,
            "nextNodeId": "n3"
          },
          {
            "id": "ch2-n2b-c",
            "label": "“嗯光线确实很舒服，你尝尝这杯浅烘顺不顺口？”",
            "quality": "good",
            "otherPartyFeeling": "很自然地帮双方解了围，回到手边的咖啡话题，松弛了不少。",
            "psychologyPrinciple": "顺着现场手边实物切入，是最稳妥的降温转场方式。",
            "betterExample": "“光线是加分项哈哈，试试这杯果香是不是你喜欢的酸度？”",
            "xpReward": 6,
            "nextNodeId": "n3"
          }
        ]
      },
      {
        "id": "n3",
        "speaker": "傍晚五点（两小时轻松聊完，临近起身道别）",
        "prompt": "夕阳斜照进来，你们聊得很投机，她看着表说“哎呀不知不觉都五点了，今天聊得好开心”。此时怎么发出下次邀约最体面迷人？",
        "options": [
          {
            "id": "ch2-n3-a",
            "label": "“我今天也聊得很松弛。记得你刚才提过喜欢胶片展，下周六下午要是有空可以一起去逛逛？要是下周想在家补觉也完全没关系，路上注意安全。”",
            "quality": "optimal",
            "otherPartyFeeling": "心里暖暖的，既记住了她的喜好又有明确轻量安排，还大方留出退出台阶，好感度满分！",
            "psychologyPrinciple": "情绪共鸣 + 细节呼应 + 低压力具体邀约（保留退出权）：松弛而有诚意的最高示范。",
            "betterExample": "说完笑着一起走出店门，不强求当下必须给确定答复。",
            "xpReward": 10,
            "nextNodeId": null
          },
          {
            "id": "ch2-n3-b",
            "label": "“我也很开心！以后有空常出来坐坐呀。”",
            "quality": "good",
            "otherPartyFeeling": "温和礼貌毫无压力，不过“以后有空”略显模糊，后续再约需要重新找切入点。",
            "psychologyPrinciple": "具体的小锚点（例如刚聊到的展览或餐厅）比泛泛的“以后有空”更容易促成下次见面。",
            "betterExample": "“今天特别开心，下次有机会一起去试试你提过的那家书店咖啡！”",
            "xpReward": 6,
            "nextNodeId": null
          },
          {
            "id": "ch2-n3-c",
            "label": "“那太好了，下周六咱们必须再见一面，你现在打开日历先定下来吧，别鸽我哦！”",
            "quality": "risky",
            "otherPartyFeeling": "原本愉快的松弛感被突然逼定日程打断，心里会升起轻微的压迫与警惕。",
            "psychologyPrinciple": "尊重退出权是健康吸引力的基石；任何带催促或半强迫的邀约都会折损好感。",
            "betterExample": "“下周六刚好有个小胶片展，回去看下排期，有空再一起去逛逛。”",
            "xpReward": 4,
            "nextNodeId": null
          }
        ]
      }
    ]
  },
  {
    "id": "sc-care-1",
    "dimension": "care",
    "title": "对方生病疲惫时，送出有分寸的体贴",
    "subtitle": "告别“多喝热水”和过度包办，用提前半步的无压关怀暖到心里",
    "estimatedMinutes": 3,
    "context": "你很在乎的一位亲友（或正在升温的心动对象）昨晚吹风着凉发烧，今早发消息说刚退一点烧，但嗓子哑得厉害、整个人没力气做饭。",
    "startNodeId": "n1",
    "nodes": [
      {
        "id": "n1",
        "speaker": "对方（声音沙哑地发来文字）",
        "prompt": "“刚量完体温降到 37.4 了，就是嗓子还是又干又哑，浑身懒洋洋的啥也不想吃。”",
        "options": [
          {
            "id": "ca1-n1-a",
            "label": "“那你多喝热水，记得按时吃药盖好被子，别玩手机了快睡！”",
            "quality": "risky",
            "otherPartyFeeling": "虽然知道是关心，但听起来像例行公事的模板叮嘱，甚至带点催促感。",
            "psychologyPrinciple": "泛化指令（多喝热水/快睡）缺乏具体观察与情绪共鸣，关怀感很弱。",
            "betterExample": "“烧退了一点真好，嗓子干哑最难受了。你想喝温润清淡的雪梨粥还是润喉温水，我顺手帮你点一份放门口？”",
            "xpReward": 4,
            "nextNodeId": "n2b"
          },
          {
            "id": "ca1-n1-b",
            "label": "“烧稍微退了点真让人松口气，嗓子又干又哑确实最折磨人。家附近有家清淡的温热白粥配润喉梨汤，你要是想喝我顺手点一份挂门把手上，不用出来拿，不想吃也没关系。”",
            "quality": "optimal",
            "otherPartyFeeling": "瞬间心里一暖！既精准照顾到嗓子哑和不想社交的状态，又留了“不想吃也没关系”的退路。",
            "psychologyPrinciple": "提前半步 + 零社交压力选择权：把关心具体化、轻量化，同时完全不强加于人。",
            "betterExample": "顺手注意对方平时忌口（例如不放葱花香菜），无声的细节最动人。",
            "xpReward": 10,
            "nextNodeId": "n2a"
          },
          {
            "id": "ca1-n1-c",
            "label": "“退烧一点就好啦，难受的话今天啥也别干，好好躺着歇一天，需要买啥药或者吃的随时喊我。”",
            "quality": "good",
            "otherPartyFeeling": "温柔体贴、没有压迫感；不过对方生病没力气时，给出 1 个轻巧具体的选项会更省她的决策精力。",
            "psychologyPrinciple": "生病时认知电量偏低，把开放题“需要啥随时说”换成轻选择题更显细心。",
            "betterExample": "“好好躺着歇着！要是懒得翻外卖，我顺手帮你点碗清淡热粥放门口？”",
            "xpReward": 6,
            "nextNodeId": "n2a"
          }
        ]
      },
      {
        "id": "n2a",
        "speaker": "对方（隔了几分钟回复）",
        "prompt": "“哇你也太贴心了，刚好正想喝口温热的梨汤，又怕麻烦你不好意思开口呢。”",
        "options": [
          {
            "id": "ca1-n2a-a",
            "label": "“一点不麻烦，顺手的事儿。我备注了少糖温热、不放忌口，骑手快到我发你一声，你先闭眼养神不用回我啦。”",
            "quality": "optimal",
            "otherPartyFeeling": "毫无愧疚感，只剩下被稳稳记住、被温柔托住的安心感，整个人舒坦地闭眼休息。",
            "psychologyPrinciple": "去人情负担化（“顺手的事”）+ 细节落地 + 撤掉回复义务：顶级的无压照顾。",
            "betterExample": "做完好事轻轻带过，不邀功、不连环发问“喝了没、好点没”。",
            "xpReward": 10,
            "nextNodeId": "n3"
          },
          {
            "id": "ca1-n2a-b",
            "label": "“客气啥，我挑了半小时评价最高的店呢，等会儿到了记得趁热全喝完，回头拍张照给我检查！”",
            "quality": "risky",
            "otherPartyFeeling": "原本的温暖一下子掺进了“欠了很大一份人情 + 还要交差打卡”的小压力。",
            "psychologyPrinciple": "强调付出成本或要求反馈打卡，会把纯粹善意异化成隐形情感债。",
            "betterExample": "“顺手点好啦，待会儿放门口你按自己节奏慢慢喝，喝不完也没事。”",
            "xpReward": 4,
            "nextNodeId": "n3"
          },
          {
            "id": "ca1-n2a-c",
            "label": "“不客气呀，已经下单啦，预计 25 分钟送到。”",
            "quality": "good",
            "otherPartyFeeling": "利落靠谱、不粘人，让人觉得很舒服；再补一句“不用回我，先闭眼歇会儿”更暖。",
            "psychologyPrinciple": "生病期间主动帮对方免除礼貌回复压力，体验会立刻升级。",
            "betterExample": "“下单啦大概 25 分钟到，我让放门口，你先眯一会儿不用回我。”",
            "xpReward": 6,
            "nextNodeId": "n3"
          }
        ]
      },
      {
        "id": "n2b",
        "speaker": "对方（淡淡回了一个表情）",
        "prompt": "“嗯嗯知道啦，那我先眯一会儿。”",
        "options": [
          {
            "id": "ca1-n2b-a",
            "label": "“哈哈刚才那句太像标准台词了，其实看你嗓子哑挺心疼的。你先好好睡，醒了要是懒得弄吃的告诉我，我帮你点碗温热白粥梨汤放门口。”",
            "quality": "optimal",
            "otherPartyFeeling": "被你的坦率自嘲逗笑，瞬间感受到那份真实温度，心情轻快不少。",
            "psychologyPrinciple": "轻盈自嘲修正模板化关心，把关怀拉回真诚、具体、不打扰的轨道。",
            "betterExample": "说完就静静等对方睡醒，不再连续发消息吵醒她。",
            "xpReward": 10,
            "nextNodeId": "n3"
          },
          {
            "id": "ca1-n2b-b",
            "label": "半小时后没忍住又发两条消息：“睡着了吗？退烧了没？要不要我直接打车过来照顾你？”",
            "quality": "risky",
            "otherPartyFeeling": "刚迷糊睡着就被消息震醒，而且生病素颜疲惫期突然上门反而带来巨大心理负担。",
            "psychologyPrinciple": "未经同意的“过度关怀”本质是满足自己的焦虑，容易侵犯对方脆弱期边界。",
            "betterExample": "尊重对方“先眯一会儿”的信号，傍晚再轻发一句低压力问候即可。",
            "xpReward": 4,
            "nextNodeId": "n3"
          },
          {
            "id": "ca1-n2b-c",
            "label": "“好嘞，好好睡一觉，醒了有需要再找我。”",
            "quality": "good",
            "otherPartyFeeling": "不打扰就是很好的体贴，让人安心睡了个好觉。",
            "psychologyPrinciple": "克制打扰冲动本身就是珍贵的边界感。",
            "betterExample": "等傍晚对方睡醒自然回消息时，再送上具体的小关怀。",
            "xpReward": 6,
            "nextNodeId": "n3"
          }
        ]
      },
      {
        "id": "n3",
        "speaker": "傍晚六点（对方发来消息）",
        "prompt": "“睡了一大觉彻底退烧啦，嗓子也润多了，今天真的谢谢你呀！”",
        "options": [
          {
            "id": "ca1-n3-a",
            "label": "“太好啦！彻底退烧就放心了，这两天还是以清淡温热为主，等你彻底满血复活我们再约顿好吃的。”",
            "quality": "optimal",
            "otherPartyFeeling": "温暖又松弛，既收到了你的开心与细心，又对康复后的轻松小聚充满期待。",
            "psychologyPrinciple": "正向收束 + 轻巧未来锚点：把一次细心照顾自然转化为长期关系的信任存款。",
            "betterExample": "顺手在「用心」档案里记一条今天的互动复盘，积累彼此舒服的相处方式。",
            "xpReward": 10,
            "nextNodeId": null
          },
          {
            "id": "ca1-n3-b",
            "label": "“退烧了就好，这几天别着凉啦。”",
            "quality": "good",
            "otherPartyFeeling": "温和自然、毫无压力，简单舒服。",
            "psychologyPrinciple": "真诚简洁的回应同样很耐人回味。",
            "betterExample": "简洁清爽，已经很棒了。",
            "xpReward": 6,
            "nextNodeId": null
          },
          {
            "id": "ca1-n3-c",
            "label": "“谢啥呀，那你病好了可要请我吃顿大餐报答我哦！”",
            "quality": "risky",
            "otherPartyFeeling": "虽然像是开玩笑，但刚受完照顾就被提“报答”，心里微妙地少了一分纯粹感。",
            "psychologyPrinciple": "体贴不附带条件，才是让人发自内心想要回馈你的底层原因。",
            "betterExample": "“退烧了比啥都强！等完全好了咱一起去吃顿热乎的庆祝满血复活。”",
            "xpReward": 4,
            "nextNodeId": null
          }
        ]
      }
    ]
  },
  {
    "id": "sc-care-2",
    "dimension": "care",
    "title": "记住微小细节，恰如其分地送上体贴",
    "subtitle": "把平时留心的喜好忌口化在日常里，温暖落到实处却不显山露水",
    "estimatedMinutes": 2,
    "context": "你和认识半年多的好友（或伴侣）约在一家人气川菜馆吃晚饭。你平时记得对方不吃香菜、空调房容易手脚冰凉，而且这周刚完成一个大提案特别辛苦。你提前十分钟到了店里。",
    "startNodeId": "n1",
    "nodes": [
      {
        "id": "n1",
        "speaker": "店员（引导你入座）",
        "prompt": "“先生您好，窗边刚空出一桌但空调出风口正对着，里侧卡座稍微安静暖和一点，您坐哪桌？需要先帮您点菜吗？”",
        "options": [
          {
            "id": "ca2-n1-a",
            "label": "选里侧暖和卡座，先要一壶温热大麦茶，给对方发消息：“我到啦在里侧暖和卡座，你路上慢慢来，等你到了一起挑爱吃的。”",
            "quality": "optimal",
            "otherPartyFeeling": "对方还没进门就先松了口气，觉得你既细心照顾到怕冷又把点菜的快乐留给两个人。",
            "psychologyPrinciple": "环境托底 + 保留参与权：提前搞定舒适度细节，把喜好选择留给对方共同参与。",
            "betterExample": "等点菜时再顺口叮嘱服务员免香菜，自然流畅不刻意。",
            "xpReward": 10,
            "nextNodeId": "n2a"
          },
          {
            "id": "ca2-n1-b",
            "label": "直接把六道招牌菜全点好并让服务员先上，发消息说：“我怕你饿已经全替你点完啦，还特意叮嘱不要香菜，快夸我细心！”",
            "quality": "risky",
            "otherPartyFeeling": "虽然知道你好意，但全权包办点菜加上明着求夸，让人略感被安排和有点压力。",
            "psychologyPrinciple": "过度代劳与邀功心理会让原本美好的细心折扣一半。",
            "betterExample": "最多只先点一壶热茶或一道大家都爱的开胃菜，把主菜选择留着一起翻菜单。",
            "xpReward": 4,
            "nextNodeId": "n2b"
          },
          {
            "id": "ca2-n1-c",
            "label": "随便坐窗边空桌刷手机，等对方到了再一起看座位和点菜。",
            "quality": "good",
            "otherPartyFeeling": "一切正常礼貌，但错失了把平时记住的“怕吹风”细节变成惊喜暖意的机会。",
            "psychologyPrinciple": "用心的区别往往就在“提前半步多看一眼环境”。",
            "betterExample": "既然早到十分钟，顺手换个避风位、倒好温茶，体验会立刻不一样。",
            "xpReward": 6,
            "nextNodeId": "n2a"
          }
        ]
      },
      {
        "id": "n2a",
        "speaker": "对方（落座喝了口温茶，惊讶又开心）",
        "prompt": "“哇这位置居然一点不吹空调，还有热茶！而且你刚才跟服务员说免香菜的时候我都愣了一下，居然还记得呀？”",
        "options": [
          {
            "id": "ca2-n2a-a",
            "label": "笑着轻描淡写：“你上次提过一次嘛，顺手就记着了。这周提案收尾辛苦啦，今晚咱好好吃一顿庆祝一下！”",
            "quality": "optimal",
            "otherPartyFeeling": "心头涌起极大的被重视感与松弛愉悦，觉得和你在一起既踏实又温暖。",
            "psychologyPrinciple": "轻描淡写的长期记忆（Effortless Care）+ 节点庆祝：最能滋养深度关系信任。",
            "betterExample": "把对方的微小偏好记在平时、落在实际、说完轻轻一笑，这就是用心的最高境界。",
            "xpReward": 10,
            "nextNodeId": null
          },
          {
            "id": "ca2-n2a-b",
            "label": "“那当然，我专门拿备忘录记了一整页你的喜好呢，下次你也记得给我带礼物哦。”",
            "quality": "risky",
            "otherPartyFeeling": "把温柔细节瞬间变成了“记账式互换”，让对方隐隐产生被考察或欠人情的负担。",
            "psychologyPrinciple": "真挚的细心不索取即时回报，刻意亮出“账本”会破坏纯粹感。",
            "betterExample": "“哈哈因为跟你聊天记得住嘛，快看看还想加哪道菜！”",
            "xpReward": 4,
            "nextNodeId": null
          },
          {
            "id": "ca2-n2a-c",
            "label": "“嗯记着呢，快看看菜单还想吃什么。”",
            "quality": "good",
            "otherPartyFeeling": "低调务实、很舒服；顺手带一句祝贺对方这周提案圆满结束会更暖人心。",
            "psychologyPrinciple": "把生活细节照顾和近期重要节点结合起来，温暖感会加倍。",
            "betterExample": "“顺手记着啦，恭喜这周提案大功告成，今晚你来主点！”",
            "xpReward": 6,
            "nextNodeId": null
          }
        ]
      },
      {
        "id": "n2b",
        "speaker": "对方（坐下看着满桌已经端上来的菜，微微一愣）",
        "prompt": "“哇点这么多呀，谢谢你记得我不吃香菜，其实我刚才路上还挺想吃一份清炒时蔬的……”",
        "options": [
          {
            "id": "ca2-n2b-a",
            "label": "“哈哈刚才光顾着替你点招牌菜忘了留空位，马上加一份清炒时蔬！下次咱一定等你来了再一起挑。”",
            "quality": "optimal",
            "otherPartyFeeling": "立刻感受到你的爽朗与尊重，没有丝毫固执，晚餐重新变得轻松愉快。",
            "psychologyPrinciple": "及时纠偏 + 尊重对方真实意愿：好的体贴永远围绕“对方此刻真正想要什么”。",
            "betterExample": "顺手把服务员喊来加一道时蔬，笑着碰个杯庆祝提案结束。",
            "xpReward": 10,
            "nextNodeId": null
          },
          {
            "id": "ca2-n2b-b",
            "label": "“这几道都是排名前三的必点菜，比时蔬好吃多了，先吃这些吧，我挑了好久呢。”",
            "quality": "risky",
            "otherPartyFeeling": "感觉自己的真实喜好被忽略了，所谓的“体贴”更像是在按你的标准安排她。",
            "psychologyPrinciple": "以自我为中心的付出容易让人感到被控制而非被照顾。",
            "betterExample": "立刻顺着她的心意加上时蔬，大方笑着承认下次一起点。",
            "xpReward": 4,
            "nextNodeId": null
          },
          {
            "id": "ca2-n2b-c",
            "label": "“那赶紧再加一道清炒时蔬，吃不完打包也没事。”",
            "quality": "good",
            "otherPartyFeeling": "很爽快地满足了需求，氛围顺利回暖；再轻松补一句下次一起点就更周到了。",
            "psychologyPrinciple": "爽快响应对方当下小需求，比坚持原计划更显体贴。",
            "betterExample": "“马上加！顺便庆祝你这周提案收尾，今晚按你想吃的来。”",
            "xpReward": 6,
            "nextNodeId": null
          }
        ]
      }
    ]
  }
];

export const SCENARIO_MAP: Readonly<Record<string, ScenarioPack>> = Object.fromEntries(
  SCENARIOS.map((scenario) => [scenario.id, scenario]),
);
