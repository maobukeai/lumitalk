/**
 * 晴语（LumiTalk）v2.0 — 实战角色扮演预设、离线军师拆解模板、语音教练预设与 AI 端点模板
 * - 6 套在线角色扮演预设（其中 4 套支持离线多轮关键词规则与离线复盘模板）
 * - 4 类场景离线军师拆解模板
 * - 3 套语音教练预设（kb-rag / doc-quiz / free-talk）
 * - 7 家 AI / Gemini Live 端点模板
 * 纯 TypeScript，零 React / RN / IO 依赖；字段命名严格对齐 v2.0 规格说明书。
 */

import { GOOGLE_CHAT_MODEL, GOOGLE_LIVE_MODEL } from './googleModels';
import type { EndpointCapability } from '../domain/types';

export type Dimension =
  | 'sunshine'
  | 'expression'
  | 'empathy'
  | 'cognition'
  | 'charm'
  | 'care';

export type VoicePresetId = 'kb-rag' | 'doc-quiz' | 'free-talk';
export type VoiceMode = 'kb_rag' | 'doc_quiz' | 'free_talk';
export type VoiceToolName = 'search_knowledge_base' | 'update_mastery';
export type ProviderProtocol = 'gemini_live' | 'openai_compatible';

export interface RoleplayScores {
  empathy: number; // 1..5
  relaxation: number; // 1..5
  clarity: number; // 1..5
  boundary: number; // 1..5
}

export interface RoleplayRewrite {
  original: string;
  improved: string;
  reason: string;
}

export interface RoleplayReviewTemplate {
  scores: RoleplayScores;
  highlights: string[];
  rewrites: RoleplayRewrite[];
  recommendedKnowledgeId: string;
  recommendedReason: string;
}

export interface OfflineKeywordBranch {
  keywords: string[];
  reply: string;
  toneHint: string;
}

export interface OfflineRoundRule {
  round: number; // 1, 2, 3...
  branches: OfflineKeywordBranch[];
  fallbackReply: string;
}

export interface RoleplayPreset {
  id: string;
  title: string;
  desc: string;
  dimension: Dimension;
  tag: string;
  offlineAvailable: boolean;
  opening: string;
  userGoal: string;
  personaPrompt: string;
  recommendedKnowledgeIds: string[];
  maxOfflineRounds: number;
  offlineRules?: OfflineRoundRule[];
  offlineReviewTemplate?: RoleplayReviewTemplate;
}

export interface AdvisorReplies {
  steady: string;
  playful: string;
  boundary: string;
}

export interface AdvisorResultTemplate {
  citedKnowledgeIds: string[];
  facts: string[];
  inferences: string[];
  replies: AdvisorReplies;
  psychologyNote: string;
  nextSignals: string;
}

export interface OfflineAdvisorTemplate {
  id: string;
  category: string;
  title: string;
  description: string;
  matchKeywords: string[];
  result: AdvisorResultTemplate;
}

export interface VoiceSampleTurn {
  role: 'user' | 'assistant';
  text: string;
  toolCall?: string;
}

export interface VoiceProsodyHint {
  pace: string;
  pause: string;
  tone: string;
}

export interface VoiceCoachPreset {
  id: VoicePresetId;
  voiceMode: VoiceMode;
  label: string;
  subtitle: string;
  contextBadge: string;
  statusIdle: string;
  systemPromptTemplate: string;
  enabledTools: VoiceToolName[];
  recommendedDurationSec: number;
  defaultKnowledgeIds: string[];
  sampleProsody: VoiceProsodyHint;
  sampleTurns: VoiceSampleTurn[];
}

export interface AIProviderTemplate {
  id: string;
  name: string;
  protocol: ProviderProtocol;
  baseUrl: string;
  wsBaseUrl?: string;
  model: string;
  /** 可选：面向 Gemini Live 双向语音的专用原生音频模型名称 */
  voiceModel?: string;
  authLabel: string;
  requiresApiKey: boolean;
  supportsVoiceLive: boolean;
  supportsText: boolean;
  capabilities: readonly EndpointCapability[];
  description: string;
}

// ============================================================================
// 1. 6 套角色扮演预设（4 套 offlineAvailable: true + 2 套仅在线高强度对练）
// ============================================================================

export const COACH_PRESETS: readonly RoleplayPreset[] = [
  {
    id: 'preset-icebreak',
    title: '微信破冰 · 慢热新朋友',
    desc: '练习从生活细节切入、避免查户口，自然建立轻松感。',
    dimension: 'charm',
    tag: '魅力互动',
    offlineAvailable: true,
    opening: '你好呀，刚忙完才看到消息，聚会那天人好多，都没来得及细聊。',
    userGoal: '避开连续查户口式提问，用「观察 + 善意猜想」开启轻松对话并在高点体面收尾。',
    personaPrompt:
      '你是一位在朋友聚会上刚认识、性格略微慢热但聊到喜欢的事（手冲咖啡、胶片摄影、逛书店）会很开心的年轻人。保持自然口语，每次回复 1–3 句。若用户连续查户口会显得礼貌疏离；若用户从具体细节轻松切入则会逐渐热络。严禁任何油腻或套路化表达。',
    recommendedKnowledgeIds: ['kb-3', 'kb-11'],
    maxOfflineRounds: 3,
    offlineRules: [
      {
        round: 1,
        branches: [
          {
            keywords: ['工作', '住哪', '几岁', '多大', '哪里人', '干嘛'],
            reply:
              '哈哈平时做设计相关的，刚到家还在喘口气呢。那天聚会听你跟朋友聊得挺开心，平时周末都爱去哪儿转转？',
            toneHint: '对方礼貌接住了提问，但略显客套，接下来可以切回轻松细节话题。',
          },
          {
            keywords: ['咖啡', '手冲', '胶片', '拍照', '封面', '朋友圈', '猜'],
            reply:
              '哇你好眼尖！封面那张是去年在厦门躲雨顺手拍的，平时不算专业，就爱瞎拍和在家手冲。你平时也爱喝咖啡吗？',
            toneHint: '命中「具体细节观察」，对方明显放松并主动抛回新话题！',
          },
          {
            keywords: ['忙', '辛苦', '休息', '没关系', '聚会'],
            reply:
              '谢谢理解呀，今天确实有点连轴转。不过聚会那家小馆子的环境挺舒服的，你平时周末一般怎么给自己充电？',
            toneHint: '语气温和体贴，对方感到没有压力，开始自然敞开话匣子。',
          },
        ],
        fallbackReply:
          '哈哈你这么一说我倒真觉得挺巧的，我平时确实容易慢热，不过聊到喜欢的点就会话多起来。你周末一般怎么给自己充电？',
      },
      {
        round: 2,
        branches: [
          {
            keywords: ['咖啡', '书店', '看展', '拍照', '散步', '慢', '安静'],
            reply:
              '听着就很舒服呀，感觉你平时挺会安排生活节奏的！我最近也刚好在找安静的独立书店和好喝的浅烘豆子。',
            toneHint: '同频生活画面已经建立，接下来可以顺手埋下轻量伏笔或轻松收尾。',
          },
          {
            keywords: ['约', '周六', '周日', '一起', '见面', '有空'],
            reply:
              '哈哈听起来不错呀，不过这周我先看看排期，要是时间合适回头一起去试试那家手冲也不错！',
            toneHint: '对方表达了好感与节奏考量，记得大方撤压、不急着逼定时间。',
          },
          {
            keywords: ['哈哈', '猜对', '同感', '有趣', '一样'],
            reply:
              '对吧！跟同频的人聊天就是省力，完全不用绞尽脑汁找话题。你最近还有挖到什么宝藏小店吗？',
            toneHint: '松弛感很到位，对话流畅自然。',
          },
        ],
        fallbackReply:
          '听着就很舒服呀，感觉你平时挺会安排生活节奏的。那下次要是路过那家店，可得让你当回向导了。',
      },
      {
        round: 3,
        branches: [
          {
            keywords: ['晚安', '早点睡', '休息', '下次', '改天', '不打扰'],
            reply:
              '好嘞！跟你聊着特别轻松、一点没压力，那我也去洗漱歇着啦，改天接着聊咖啡，晚安！',
            toneHint: '在愉快高点体面收尾，留下了极佳的初识余温！',
          },
          {
            keywords: ['店', '咖啡', '向导', '一定', '好呀'],
            reply:
              '哈哈那就先记在小本本上啦！时间不早了，今天刚忙完我也准备早点歇着，咱们改天再聊，晚安呀。',
            toneHint: '自然接梗并顺利进入温和收尾。',
          },
        ],
        fallbackReply:
          '嗯嗯，谢谢你这么自然地接话，跟你聊着没什么压力，挺轻松的。时间也不早了，咱们改天接着聊，早点休息呀！',
      },
    ],
    offlineReviewTemplate: {
      scores: {
        empathy: 4,
        relaxation: 4,
        clarity: 4,
        boundary: 4,
      },
      highlights: [
        '整体节奏松弛克制，没有用一连串查户口问题给对方制造压迫感。',
        '能够顺着生活细节自然延续话题，并在合适节点大方尊重对方休息节奏。',
      ],
      rewrites: [
        {
          original: '你平时周末一般都干嘛呀？',
          improved: '看你刚才聊起咖啡挺来劲的，周末是不是也爱找家安静的店发呆，我猜对了吗？',
          reason: '用「观察 + 善意猜想 + 邀请纠正」替代泛泛提问，对方接话更省力、更有画面感。',
        },
        {
          original: '好的那等你哪天有空我们再约吧。',
          improved: '这周你先按自己节奏忙，等哪天想喝手冲随时喊我，早点歇着！',
          reason: '既保留轻松的后续伏笔，又把零压力收尾落得更温暖自然。',
        },
      ],
      recommendedKnowledgeId: 'kb-3',
      recommendedReason: '巩固《观察-猜想-邀请纠正》三步法，能让初识破冰更轻盈自然。',
    },
  },

  {
    id: 'preset-cafe',
    title: '咖啡初见 · 自然地表达欣赏',
    desc: '练习具体细节夸赞、观察猜想与松弛的现场节奏。',
    dimension: 'charm',
    tag: '魅力互动',
    offlineAvailable: true,
    opening: '这家店比照片里还安静呢，你平时周末都喜欢找这种角落待着吗？',
    userGoal: '用具体审美夸赞替代客套话，捕捉对方闪光点自然追问，并在结束前发出低压力续约。',
    personaPrompt:
      '你正在与用户进行第一次线下咖啡厅见面，今天戴了一条焦糖色围巾、点单干脆地选了浅烘手冲美式。你欣赏真诚细腻、不油腻、懂分寸的沟通方式。每次回复 1–3 句，语气温和轻快。',
    recommendedKnowledgeIds: ['kb-11', 'kb-3'],
    maxOfflineRounds: 3,
    offlineRules: [
      {
        round: 1,
        branches: [
          {
            keywords: ['好看', '漂亮', '美女', '颜值', '皮肤'],
            reply:
              '哈哈过奖啦，可能今天窗边光线比较柔和吧。你平时自己来这种店，一般会看书还是发呆？',
            toneHint: '泛泛夸外貌略显客套，接下来可以切回具体细节或生活体验。',
          },
          {
            keywords: ['围巾', '穿搭', '配色', '暖光', '点单', '干脆', '猜'],
            reply:
              '哈哈你观察好细！这条围巾还是去年旅行时在小巷里淘的，没想到跟这儿的木桌暖光这么搭。你平时做事也是这种细心派吗？',
            toneHint: '具体审美赞美精准戳中对方，现场松弛感迅速升温！',
          },
          {
            keywords: ['安静', '放空', '光线', '咖啡', '舒服', '发呆'],
            reply:
              '太同感了，忙完五天就想找个不吵的地方晒晒太阳。对了，你这杯喝着顺口吗？我这杯柑橘味还挺清爽的。',
            toneHint: '分享真实生活状态很自然，氛围轻松舒适。',
          },
        ],
        fallbackReply:
          '是呀，忙完一周能坐在这么安静的窗边喝杯热咖啡，感觉整个人都慢下来了。你今天这杯风味怎么样？',
      },
      {
        round: 2,
        branches: [
          {
            keywords: ['旅行', '小巷', '故事', '难忘', '喜欢', '怎么'],
            reply:
              '哈哈聊起旅行我话就多了！那天下着小雨误打误撞躲进一家老书店，店里放着爵士乐，那一刻觉得时间都停住了。你平时旅行偏爱慢逛还是打卡？',
            toneHint: '顺着对方眼中有光的细节追问，互动进入深度共鸣区！',
          },
          {
            keywords: ['果香', '浅烘', '手冲', '顺口', '好喝', '风味'],
            reply:
              '看来咱们口味还挺接近的！平时在家偶尔自己瞎冲，不过总觉得咖啡馆的氛围才是最加分的。',
            toneHint: '共同兴趣锚点已经出现，可以自然聊聊日常轻松爱好。',
          },
        ],
        fallbackReply:
          '哈哈跟你聊天时间过得好快，完全没有初次见面那种拘谨感。其实我平时还挺怕冷场的，今天居然聊得这么顺。',
      },
      {
        round: 3,
        branches: [
          {
            keywords: ['下次', '下周', '有空', '没关系', '逛', '展', '书店'],
            reply:
              '好呀！我回去看下下周排期，要是时间合适咱们一起去逛逛。今天下午特别开心，回去路上注意安全！',
            toneHint: '低压力具体邀约 + 保留退出权，给初约画上满分句号！',
          },
          {
            keywords: ['开心', '松弛', '舒服', '安全', '再见'],
            reply:
              '我也是，这一下午感觉电量都充回来了！那回头微信联系，路上慢点走呀。',
            toneHint: '体面温暖的道别，情绪余温留得很足。',
          },
        ],
        fallbackReply:
          '今天聊得特别尽兴，一点也不觉得累！天色渐晚了，咱们下次有机会再挑家安静的小店续上，回去路上注意安全呀。',
      },
    ],
    offlineReviewTemplate: {
      scores: {
        empathy: 4,
        relaxation: 4,
        clarity: 4,
        boundary: 5,
      },
      highlights: [
        '没有刻意迎合或急于表现，用具体观察和真诚分享撑起了轻松的初约氛围。',
        '在收尾与续约环节尊重对方节奏，既主动又有体面风度。',
      ],
      rewrites: [
        {
          original: '你今天真好看，比照片还漂亮。',
          improved: '你今天这条焦糖围巾跟窗边这片暖光特别搭，挑颜色很有眼光。',
          reason: '赞美具体穿搭审美与选择，比泛泛评价外貌更显真诚、零油腻感。',
        },
        {
          original: '下周咱们一定再约一次吧！',
          improved: '下周六下午刚好有个小众胶片展，要是有空一起去逛逛？想在家补觉也完全没关系。',
          reason: '给出轻量清晰的画面并主动留出退出权，对方答应或改期都毫无负担。',
        },
      ],
      recommendedKnowledgeId: 'kb-11',
      recommendedReason: '复习《细节赞美与低压力邀约校准》，进一步打磨自然吸引的松弛分寸。',
    },
  },

  {
    id: 'preset-comfort',
    title: '安慰低落好友 · 先接情绪',
    desc: '练习收起说教欲，用共情承接帮对方卸下紧绷。',
    dimension: 'empathy',
    tag: '共情情商',
    offlineAvailable: true,
    opening: '唉，最近感觉干什么都提不起劲，连最喜欢的电影都看不进去。',
    userGoal: '克制立刻给建议或讲道理的冲动，先用情绪命名与具象陪伴让对方感到被接住。',
    personaPrompt:
      '你是用户非常要好的朋友，最近连轴转加班又遇上项目反复返工，感到深深的精力耗竭与低落。若用户急着讲道理或说“别想太多”，你会叹气退缩；若用户耐心复述你的疲惫、温柔陪伴，你会慢慢卸下防备敞开心扉。每次回复 1–3 句。',
    recommendedKnowledgeIds: ['kb-9', 'kb-1'],
    maxOfflineRounds: 3,
    offlineRules: [
      {
        round: 1,
        branches: [
          {
            keywords: ['别难过', '想开', '振作', '运动', '应该', '早点睡', '调整'],
            reply:
              '道理我都懂啦，就是身体和脑子像没电了一样动不起来，连给自己打气的力气都没有。',
            toneHint: '过早给办法会让低落期的人觉得压力更大，下一轮先试着复述并命名她的疲惫感。',
          },
          {
            keywords: ['累', '耗竭', '透支', '提不起劲', '抱抱', '正常', '撑', '辛苦'],
            reply:
              '被你这么一说我倒鼻子有点酸……这段时间好像一直绷着一根弦，哪怕下班了脑子也停不下来，感觉把自己掏空了。',
            toneHint: '精准接住了疲惫情绪！对方已经卸下防御，开始吐露更深层感受。',
          },
          {
            keywords: ['发生', '怎么了', '最近', '聊聊', '说出来'],
            reply:
              '也没发生什么惊天大事，就是连着几周琐碎又高压的活堆在一起，做完一件又来一件，突然就泄气了。',
            toneHint: '温和开放的询问让对方愿意慢慢道来，接下来继续先接情绪再陪着坐一会儿。',
          },
        ],
        fallbackReply:
          '其实我也说不上具体哪一件事压垮了我，就是觉得这阵子一直紧绷着，突然哪儿哪儿都提不起劲。',
      },
      {
        round: 2,
        branches: [
          {
            keywords: ['允许', '歇', '什么都不做', '陪你', '吐槽', '办法', '热饭', '散步'],
            reply:
              '听到“允许自己先什么都不做”这句话真的松了一大口气。刚才我还一直在责怪自己连休息都休不好呢。',
            toneHint: '太棒了！解除对方的“休息愧疚感”，就是极高水准的情感托底。',
          },
          {
            keywords: ['我上次', '我也', '大家都', '职场'],
            reply:
              '嗯……可能大家都挺不容易的吧，算了不想这些烦心事了，省得把负能量传给你。',
            toneHint: '注意避免抢话题或泛化对比，温和把聚光灯拉回到关心对方当下感受上。',
          },
        ],
        fallbackReply:
          '唉，平时在同事家人面前都得装着元气满满，也就敢在你这儿松开架子喊一声好累。',
      },
      {
        round: 3,
        branches: [
          {
            keywords: ['随时', '不用回', '歇', '热饭', '散步', '晚安', '陪'],
            reply:
              '呼，跟你聊完胸口没那么闷了！那我先去泡个热水澡早点躺平，不逼自己看电影啦，谢谢你一直听我说。',
            toneHint: '温和托底且撤掉了回复压力，对方真实地回血了！',
          },
        ],
        fallbackReply:
          '谢谢你没有一上来就给我讲大道理，只是听我念叨完就已经舒服好多啦。今晚我好好睡一觉，明早再慢慢重启！',
      },
    ],
    offlineReviewTemplate: {
      scores: {
        empathy: 5,
        relaxation: 4,
        clarity: 4,
        boundary: 4,
      },
      highlights: [
        '能够先停在对方的情绪里倾听，没有急着用说教或“比惨”打断对方。',
        '用具体温暖的陪伴感帮助对方卸下紧绷，把是否需要建议的选择权留给了对方。',
      ],
      rewrites: [
        {
          original: '别难过了，出去跑跑步调整一下心态就好了。',
          improved: '连着绷了这么久，连喜欢的电影都提不起劲确实太耗心气了。今晚先允许自己啥也不干，想吐槽我随时在。',
          reason: '情绪低谷时先用情绪命名帮大脑降噪，再给“允许休息”的心理许可，比直接推行动更有效。',
        },
      ],
      recommendedKnowledgeId: 'kb-9',
      recommendedReason: '结合《高价值倾听三步法》持续打磨“复述情绪 → 追问细节 → 延迟给建议”的肌肉记忆。',
    },
  },

  {
    id: 'preset-boundary',
    title: '温和拒绝越界请求 · 守住边界',
    desc: '练习不卑不亢、不找敷衍借口地清晰说“不”。',
    dimension: 'empathy',
    tag: '共情情商',
    offlineAvailable: true,
    opening: '这周末能不能帮我把那份 30 页的资料顺手排版一下呀？你做得最快了。',
    userGoal: '不编造虚假借口、不带怨气、不被二次软磨硬泡动摇，温和而坚定地守住周末边界。',
    personaPrompt:
      '你是用户的同事，平时觉得用户好说话，想把一份 30 页的周末排版杂活推给用户。如果用户态度模糊，你会顺杆爬并加码说“帮我弄一半也行，请你喝奶茶”；如果用户态度温和但立场坚定，你会尊重并体面收手。每次回复 1–2 句。',
    recommendedKnowledgeIds: ['kb-5', 'kb-1'],
    maxOfflineRounds: 3,
    offlineRules: [
      {
        round: 1,
        branches: [
          {
            keywords: ['不行', '没空', '抽不出', '安排满', '帮不了', '腾不出', '抱歉', '不好意思'],
            reply:
              '哎呀不用全做，你就顺手帮我调前 15 页行不行？下周我请你喝大杯奶茶，拜托啦！',
            toneHint: '对方启动了“登门槛”软磨硬泡，下一轮用温和而坚定的语气稳住底线即可。',
          },
          {
            keywords: ['看看', '发我', '试着', '挤点时间', '行吧'],
            reply:
              '太好了我就知道你最好说话！压缩包我马上发你邮箱，周日晚上十点前发我就行哦！',
            toneHint: '模糊松口会让对方立刻把活压过来，下一轮请果断且礼貌地澄清边界及时止损！',
          },
          {
            keywords: ['模板', '方法', '参考', '工具'],
            reply:
              '模板我怕套不好看嘛，要不你帮我弄前一半、后一半我自己照着来？请你喝奶茶！',
            toneHint: '“拒绝 + 递工具”开局很棒！下一轮温和守住不代劳的底线就好。',
          },
        ],
        fallbackReply:
          '真的特别急，周一早上要交呢，你就抽两三个小时顺手帮个忙嘛，下周我请你吃饭！',
      },
      {
        round: 2,
        branches: [
          {
            keywords: ['真的', '确实', '满', '接不了', '没法', '模板', '心意领', '抱歉'],
            reply:
              '好吧好吧，看你这周末确实安排满啦，那我不勉强你了，你把那个排版模板发我一份我就自己搞定！',
            toneHint: '漂亮！态度平和却毫不动摇，成功守住边界又不伤同事和气！',
          },
          {
            keywords: ['好吧', '前15页', '一半', '那行'],
            reply:
              '耶太感谢啦！那前 15 页拜托你了，我周日晚上等你消息呀！',
            toneHint: '这一轮妥协了边界；记住“破唱片原则”：好意可以领，底线不退让。',
          },
          {
            keywords: ['你自己', '凭什么', '烦', '不关我事'],
            reply:
              '行行行知道了，不帮就不帮嘛，干嘛这么大火气，我自己弄就是了。',
            toneHint: '守住了时间但语气带刺伤了和气；其实平静重复“我周末排满了没法接”就够有力量。',
          },
        ],
        fallbackReply:
          '行啦知道你这周末真腾不出手了，那我自己加加班弄吧，谢谢你之前分享的经验。',
      },
      {
        round: 3,
        branches: [
          {
            keywords: ['模板', '发你', '加油', '顺利', '客气'],
            reply:
              '收到模板啦，版式确实清楚好多！不打扰你过周末了，周一见！',
            toneHint: '完美闭环：既守住了完整周末，又维持了清爽大方的职场协作关系。',
          },
        ],
        fallbackReply:
          '好嘞，那我抓紧自己改了，祝你周末愉快，周一见！',
      },
    ],
    offlineReviewTemplate: {
      scores: {
        empathy: 4,
        relaxation: 4,
        clarity: 5,
        boundary: 5,
      },
      highlights: [
        '拒绝理由简洁坦荡，没有陷入反复编造借口或过度内疚的消耗里。',
        '面对二次软磨硬泡时态度温和但立场不晃，同时通过提供低成本模板保住了同事关系。',
      ],
      rewrites: [
        {
          original: '这周末我可能有点忙，要不我看看情况再说？',
          improved: '这周末我个人安排满了确实腾不出手，这 30 页没法接哦。我把常用模板发你，直接套会快很多。',
          reason: '清晰边界一步到位，既保护了自己的休息权，也不耽误对方尽早另作安排。',
        },
      ],
      recommendedKnowledgeId: 'kb-5',
      recommendedReason: '重温《课题分离与互惠压力释放》，让每一次说“不”都从容无愧疚。',
    },
  },

  {
    id: 'preset-prep',
    title: '30 秒 PREP 职场观点表达',
    desc: '在在线模型对练中模拟高压提问，练出条理与气场。',
    dimension: 'expression',
    tag: '表达逻辑',
    offlineAvailable: false,
    opening: '我们还有三分钟，直接说你的核心建议和理由吧。',
    userGoal: '在高压追问下坚持结论先行（PREP），用清晰理由与具体案例稳住节奏并给出行动闭环。',
    personaPrompt:
      '你是一位节奏很快、务实但尊重专业判断的项目主管。你会在 3 轮内就产品排期、风险兜底和执行闭环连续追问，考验用户能否做到结论先行、条理清晰、不回避判断。每次回复简洁犀利（1–2 句）。',
    recommendedKnowledgeIds: ['kb-6', 'kb-8'],
    maxOfflineRounds: 3,
  },

  {
    id: 'preset-care',
    title: '细心关怀拉近距离',
    desc: '在对方疲惫或生病时，送出有分寸、不油腻的关心。',
    dimension: 'care',
    tag: '用心照顾',
    offlineAvailable: false,
    opening: '刚量完体温稍微降了点，嗓子还是有点哑。',
    userGoal: '告别模板化“多喝热水”，给出具体轻量且零人情负担的关怀选项，做完不邀功。',
    personaPrompt:
      '你是用户正在升温关系的对象或挚友，刚退一点烧、嗓子哑且浑身没力气，既怕麻烦别人又渴望温柔不压迫的体贴。若用户给出具体、轻巧且留退路的照顾会觉得非常暖心；若用户说教、催促或过度包办则会客气礼貌推辞。每次回复 1–2 句。',
    recommendedKnowledgeIds: ['kb-12', 'kb-5'],
    maxOfflineRounds: 3,
  },
];

export const COACH_PRESET_MAP: Readonly<Record<string, RoleplayPreset>> = Object.fromEntries(
  COACH_PRESETS.map((preset) => [preset.id, preset]),
);

// ============================================================================
// 2. 4 类场景离线军师拆解模板（4 段式三档回复卡 + 知识库引用）
// ============================================================================

export const OFFLINE_ADVISOR_TEMPLATES: readonly OfflineAdvisorTemplate[] = [
  {
    id: 'adv-delay-busy',
    category: '邀约与冷淡校准',
    title: '对方忙碌回复慢或临时改期',
    description: '适用于发出邀约后对方回复变慢、加班推迟见面或情绪偏淡时的松弛应对。',
    matchKeywords: ['加班', '忙', '没回', '冷淡', '改期', '鸽', '推辞', '抽不开身', '敷衍', '已读'],
    result: {
      citedKnowledgeIds: ['kb-2', 'kb-5', 'kb-10'],
      facts: [
        '客观事实是对方回复间隔变长或告知近期精力/时间紧张，目前并无明确拒绝往来的证据。',
        '对方给出了原因说明，属于正常生活节奏波动而非必然的负面评价。',
      ],
      inferences: [
        '当前对方精力槽偏低，比起立刻敲定新安排，更需要被理解与不被催促的松弛空间。',
        '若此时连续追问或试探态度，容易把自身焦虑转嫁给对方，反而拉低舒适感。',
      ],
      replies: {
        steady:
          '这周确实辛苦了，先把节奏放慢好好歇歇，展期/时间还长，等你忙完这阵我们再看合适的时间。',
        playful:
          '收到，批准你本周把所有电量先留给工作和被窝，下周满血复活再把咖啡和好心情一起补回来。',
        boundary:
          '理解，这周先各自专心忙吧。等你后面时间宽裕了随时告诉我，我再看看这边排期。',
      },
      psychologyNote:
        '结合知识库《事实、感受与观点分离》与《课题分离与互惠压力释放》：把“回复慢”还原为中性事实，在对方低电量时主动撤掉邀约压力，最能体现情绪稳定与长期吸引力。',
      nextSignals:
        '若对方在回复里主动接话下周安排或分享近况，说明好感在线可顺势推进；若连续两次仅礼貌收尾且不再延伸，则体面放缓节奏，把精力收回到自己的生活。',
    },
  },
  {
    id: 'adv-comfort-emotion',
    category: '情绪安抚与共情',
    title: '对方疲惫低落或倾诉委屈',
    description: '适用于亲友、伴侣或心动对象抱怨工作累、生病难受、心情低落时的暖心承接。',
    matchKeywords: ['累', '委屈', '难过', '崩溃', '烦', '低落', '加班', '生病', '发烧', '吐槽', '压力'],
    result: {
      citedKnowledgeIds: ['kb-9', 'kb-12'],
      facts: [
        '对方主动向你敞开脆弱与疲惫，说明你此刻在对方心里是具备信任感的安全对象。',
        '对方当前处于高情绪耗竭状态，理性分析与说教能力暂时让位于情感慰藉需求。',
      ],
      inferences: [
        '对方最渴望的不是立刻得到“下次怎么避坑”的教程，而是被真正听见并允许暂时卸下防备。',
        '把关怀落到一句具象小细节（热饭、温水、不用回消息）比泛泛安慰更有穿透力。',
      ],
      replies: {
        steady:
          '连着扛这么多事确实太消耗人了，换谁都会觉得委屈透支。今晚先别逼自己想解决办法，去吃点热乎的歇一歇，想吐槽随时发我。',
        playful:
          '今日份电量正式宣布告罄！批准你今晚切换成“啥也不管”模式，我负责当你的专属树洞，你想先吐吐槽还是让我讲个冷笑话？',
        boundary:
          '听起来你今天真的绷得很紧，辛苦啦。先安心吃口热饭早点休息，不用急着回我，等你缓过来随时聊。',
      },
      psychologyNote:
        '结合知识库《高价值倾听三步法》与《提前半步的无压体贴》：先替对方准确命名感受（情绪命名效应能直接舒缓杏仁核警报），延迟给建议并免除回复义务，能让对方瞬间感到被稳稳托住。',
      nextSignals:
        '若对方开始说出更多具体细节，继续顺着画面倾听陪伴即可；若对方主动问“你觉得我该怎么办”，再温和提供 1–2 个轻量思路。',
    },
  },
  {
    id: 'adv-boundary-refuse',
    category: '边界守护与温和说不',
    title: '拒绝越界请求或表达合理不满',
    description: '适用于同事推活、熟人借东西/占时间、或亲近关系中需要坦诚沟通界限的场景。',
    matchKeywords: ['拒绝', '帮忙', '越界', '不好意思', '推脱', '边界', '不想', '借', '要求', '不满', '吵架'],
    result: {
      citedKnowledgeIds: ['kb-1', 'kb-5'],
      facts: [
        '对方的请求已经超出你当前的时间、精力或心理舒适区，继续勉强答应只会积攒隐性委屈。',
        '温和清晰地说明自身限制是正当权利，并不等同于攻击或破坏关系。',
      ],
      inferences: [
        '对方可能并未意识到该请求对你造成了负担，模糊拖延反而容易让对方误以为你有余力。',
        '用“客观事实 + 自身感受/边界 + 低成本替代善意”最能在守住底线的同时保持体面。',
      ],
      replies: {
        steady:
          '理解你这边时间挺紧的，不过我这几天安排已经满了，这件事确实腾不出手来帮。我可以把之前整理好的模板/思路发你参考，希望能省你点功夫。',
        playful:
          '哈哈谢谢高看我手速！不过我这周末日程已经被彻底锁死啦，实在分身乏术，只能精神上给你摇旗呐喊、外加奉上我的现成模板一份！',
        boundary:
          '不好意思呀，这件事超出了我目前能承接的时间范围，确实没法答应。提前跟你说清楚，免得耽误你另作安排。',
      },
      psychologyNote:
        '结合知识库《非暴力沟通四要素》与《课题分离与互惠压力释放》：清晰表达自身界限是你的课题，对方一时是否略有失落是对方的课题；无需编造复杂借口，平和笃定最有分量。',
      nextSignals:
        '若对方尊重你的边界，后续照常友好相处即可；若对方继续软磨硬泡，保持温和语调重复同一底线（破唱片原则），切勿在压力下临时松口。',
    },
  },
  {
    id: 'adv-icebreak-advance',
    category: '破冰互动与自然升温',
    title: '新朋友破冰、冷场重启或自然邀约',
    description: '适用于刚加微信破冰、聊天略显干巴、或想发出自然无压的线下邀约时。',
    matchKeywords: ['破冰', '开场', '约', '约会', '夸', '聊什么', '冷场', '微信', '朋友圈', '见面', '好感'],
    result: {
      citedKnowledgeIds: ['kb-3', 'kb-11'],
      facts: [
        '双方已有初步认识基础，当前需要的是一个低门槛、有生活画面感的轻松切入点。',
        '连续泛泛提问（在干嘛/吃了吗/做什么工作）缺乏情绪记忆点，容易让对话陷入客套。',
      ],
      inferences: [
        '从对方公开展示的细节（审美、饮品、旅行照片、小习惯）切入，最容易激发自然分享欲。',
        '邀约时给出具体轻量场景并大方保留退出权，能同时展现主见与绅士/松弛风度。',
      ],
      replies: {
        steady:
          '刚才看到你分享的那张照片色调好舒服，抓光线的眼光真不错。对了，下周六下午刚好有个安静的小展，要是有空一起去逛逛？要是想在家歇着也完全没关系。',
        playful:
          '看你最近不是手冲就是逛书店，合理怀疑你是隐藏的“慢生活十级选手”，我猜对了吗？改天要不要一起去探探那家传说中很安静的咖啡馆？',
        boundary:
          '之前聊起咖啡挺投缘的，最近路过一家安静的小店突然想到你。等你这阵忙完有空的话可以去坐坐，不急，随缘看时间就好。',
      },
      psychologyNote:
        '结合知识库《观察-猜想-邀请纠正》与《细节赞美与低压力邀约校准》：真诚观察让对方感到被看见，具体场景降低决策成本，体面台阶守护双方的自在与尊重。',
      nextSignals:
        '若对方顺着细节展开或笑着纠正你的猜想，顺势一赞一问聊 5–8 句后在兴致高点体面收尾；若对方明确回应“有空”，再轻巧敲定大致时间地点。',
    },
  },
];

// ============================================================================
// 3. 3 套语音教练预设（kb-rag / doc-quiz / free-talk）
// ============================================================================

export const VOICE_COACH_PRESETS: readonly [
  VoiceCoachPreset,
  VoiceCoachPreset,
  VoiceCoachPreset,
] = [
  {
    id: 'kb-rag',
    voiceMode: 'kb_rag',
    label: '全库语音军师',
    subtitle: '随时开口提问，AI 实时检索你的本地知识库并给出自然口语示范',
    contextBadge: 'Function Calling · 实时检索全部本地知识库',
    statusIdle: 'AI 教练已连线 · 随时开口提问或打断',
    systemPromptTemplate:
      '你是「晴语（LumiTalk）」的实时语音沟通军师。请用温暖、松弛、简洁的中文口语回应（每次 2–4 句，适合直接听懂与跟读）。每当用户询问具体社交场景、沟通困惑或表达方法时，优先调用 search_knowledge_base 检索用户的本地知识库，并自然说出所引用的知识原理与可直接开口的示范句。严格遵循健康高情商原则：松弛感、真实观察、尊重边界、尊重对方退出权，绝不使用任何贬低或操控话术。',
    enabledTools: ['search_knowledge_base'],
    recommendedDurationSec: 300,
    defaultKnowledgeIds: ['kb-1', 'kb-2', 'kb-5'],
    sampleProsody: {
      pace: '182 字/分 · 适中',
      pause: '停顿自然',
      tone: '松弛度 4.5/5',
    },
    sampleTurns: [
      {
        role: 'user',
        text: '她刚说这周一直在改方案加班，看展要推后，我直接开口回什么显得比较自然不紧绷？',
      },
      {
        role: 'assistant',
        toolCall: 'search_knowledge_base("加班推辞邀约 怎么回更松弛")',
        text: '结合你知识库里的《课题分离与互惠压力释放》，这时候最加分的是主动把邀约压力撤掉。你可以轻松一点说：这周你先专心收尾好好歇歇，展期还长，下周忙完再一起去喝咖啡。',
      },
    ],
  },
  {
    id: 'doc-quiz',
    voiceMode: 'doc_quiz',
    label: '当前文档抽查',
    subtitle: '载入单篇知识卡片或个人笔记，AI 开口出情景题考你并当场升级掌握度',
    contextBadge: 'systemInstruction 已载入当前知识卡片 · 苏格拉底语音抽查',
    statusIdle: '正在按当前文档口语抽查 · 请直接开口作答',
    systemPromptTemplate:
      '你是「晴语（LumiTalk）」的苏格拉底式语音伴学教练。系统已为你注入当前待复习的知识卡片与用户个人批注。请先用 1 句话抛出贴近日常的真实情景，邀请用户直接开口说出回复；听完后先真诚点评内容亮点与口语语速/停顿，再指出 1 个微调建议。如果用户已准确应用该知识的核心要点，请调用 update_mastery 将该知识标记为 mastered 并温和祝贺。',
    enabledTools: ['update_mastery', 'search_knowledge_base'],
    recommendedDurationSec: 180,
    defaultKnowledgeIds: ['kb-1'],
    sampleProsody: {
      pace: '176 字/分 · 从容',
      pause: '收尾稳健',
      tone: '共情度 4.8/5',
    },
    sampleTurns: [
      {
        role: 'assistant',
        text: '今天我们用 3 分钟语音复习《非暴力沟通四要素》。现在我扮演第二次临时放你鸽子的好友，你用“观察 + 感受 + 具体请求”直接开口回我一句试试？',
      },
      {
        role: 'user',
        text: '这周第二次临时改期我确实有点小失落，下周如果时间定下来，提前一天告诉我好不好？这周你先安心忙手头的事。',
      },
      {
        role: 'assistant',
        toolCall: 'update_mastery("kb-1", "mastered")',
        text: '太稳了！既坦诚说出了真实感受，又完全没有指责味，最后那句收尾语速放慢半拍特别显松弛。我已帮你把这条知识升级为「已内化」！',
      },
    ],
  },
  {
    id: 'free-talk',
    voiceMode: 'free_talk',
    label: '口语对练通话',
    subtitle: '沉浸模拟破冰、初约、安抚、拒绝或 PREP 汇报，支持随时开口打断',
    contextBadge: '实时语音对练 · 感知语速停顿与松弛感（可随时打断）',
    statusIdle: '沉浸通话中 · 实时感知你的语速与停顿',
    systemPromptTemplate:
      '你是「晴语（LumiTalk）」的沉浸式口语对练搭档。请完全代入当前选定的角色与生活场景，用自然、真实、富有呼吸感的中文日常口语与用户实时对话（每次 1–3 句），允许并自然响应用户的随时打断。对话过程中保持角色真实反应；仅当用户主动询问复盘或结束通话时，才跳出角色从共情、松弛、清晰、边界以及语速停顿给出温柔精准的教练点评。',
    enabledTools: ['search_knowledge_base'],
    recommendedDurationSec: 420,
    defaultKnowledgeIds: ['kb-3', 'kb-4', 'kb-8'],
    sampleProsody: {
      pace: '180 字/分 · 舒服',
      pause: '自然留白',
      tone: '松弛度 4.6/5',
    },
    sampleTurns: [
      {
        role: 'assistant',
        text: '这家店比照片里还安静呢，你平时周末都喜欢找这种角落待着吗？',
      },
      {
        role: 'user',
        text: '嗯，平时忙完一周就想找个光线舒服的地方发发呆。看你点单这么干脆，平时做决定是不是也挺利落的？',
      },
      {
        role: 'assistant',
        text: '哈哈被你看穿啦，我确实不太爱纠结。这杯浅烘果香挺清爽的，你平时自己在家也会手冲吗？',
      },
    ],
  },
];

export const VOICE_COACH_PRESET_MAP: Readonly<Record<VoicePresetId, VoiceCoachPreset>> = {
  'kb-rag': VOICE_COACH_PRESETS[0],
  'doc-quiz': VOICE_COACH_PRESETS[1],
  'free-talk': VOICE_COACH_PRESETS[2],
};

// ============================================================================
// 4. 7 家 AI / Gemini Live 端点模板
// ============================================================================

export const AI_PROVIDER_TEMPLATES: readonly AIProviderTemplate[] = [
  {
    id: 'gemini-live',
    name: 'Google Gemini Live',
    protocol: 'gemini_live',
    baseUrl: 'https://generativelanguage.googleapis.com',
    wsBaseUrl:
      'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent',
    model: GOOGLE_CHAT_MODEL,
    voiceModel: GOOGLE_LIVE_MODEL,
    authLabel: 'Google AI Studio',
    requiresApiKey: true,
    supportsVoiceLive: true,
    supportsText: true,
    capabilities: ['text', 'gemini_live', 'turn_audio'],
    description: '支持 16kHz/24kHz 实时双向语音通话、随时打断与本地知识库 Function Calling（支持自定义中转地址）。',
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    protocol: 'openai_compatible',
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
    authLabel: 'Bearer Key',
    requiresApiKey: true,
    supportsVoiceLive: false,
    supportsText: true,
    capabilities: ['text'],
    description: '中文表达细腻自然、性价比极高，适合文字对练、军师拆解与个人笔记提炼。',
  },
  {
    id: 'qwen',
    name: '通义千问',
    protocol: 'openai_compatible',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    model: 'qwen-plus',
    authLabel: 'Bearer Key',
    requiresApiKey: true,
    supportsVoiceLive: false,
    supportsText: true,
    capabilities: ['text'],
    description: '国内直连稳定快速，擅长中文职场沟通、高情商润色与结构化点评。',
  },
  {
    id: 'siliconflow',
    name: '硅基流动',
    protocol: 'openai_compatible',
    baseUrl: 'https://api.siliconflow.cn/v1',
    model: 'Qwen/Qwen2.5-7B-Instruct',
    authLabel: 'Bearer Key',
    requiresApiKey: true,
    supportsVoiceLive: false,
    supportsText: true,
    capabilities: ['text'],
    description: '聚合多款高速开源模型，响应迅速，适合高频文字对练与知识抽查。',
  },
  {
    id: 'zhipu',
    name: '智谱清言',
    protocol: 'openai_compatible',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    model: 'glm-4-flash',
    authLabel: 'Bearer Key',
    requiresApiKey: true,
    supportsVoiceLive: false,
    supportsText: true,
    capabilities: ['text'],
    description: '轻量高速 GLM 模型，国内访问顺畅，适合日常复盘与低延迟问答。',
  },
  {
    id: 'openai',
    name: 'OpenAI',
    protocol: 'openai_compatible',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    authLabel: 'Bearer Key',
    requiresApiKey: true,
    supportsVoiceLive: false,
    supportsText: true,
    capabilities: ['text'],
    description: '通用结构化输出稳定，支持自定义代理 Base URL。',
  },
  {
    id: 'ollama',
    name: '自定义 / Ollama',
    protocol: 'openai_compatible',
    baseUrl: 'http://localhost:11434/v1',
    model: 'qwen2.5:7b',
    authLabel: '免密本地端点',
    requiresApiKey: false,
    supportsVoiceLive: false,
    supportsText: true,
    capabilities: ['text'],
    description: '零数据外发本地推理端点，也支持填入任意 OpenAI 兼容中转地址。',
  },
];

export const AI_PROVIDER_TEMPLATE_MAP: Readonly<Record<string, AIProviderTemplate>> =
  Object.fromEntries(AI_PROVIDER_TEMPLATES.map((provider) => [provider.id, provider]));

/**
 * 根据 providerId 推导默认端点能力声明：
 * - gemini-live / gemini（Google AI Studio）默认支持 text + gemini_live + turn_audio
 * - deepseek / qwen / siliconflow / zhipu / openai / ollama / custom 默认仅支持 text
 */
export function getDefaultProviderCapabilities(
  providerId: string
): readonly EndpointCapability[] {
  const normalized = providerId.trim().toLowerCase();
  if (normalized === 'gemini-live' || normalized === 'gemini') {
    return ['text', 'gemini_live', 'turn_audio'];
  }
  const tpl = AI_PROVIDER_TEMPLATE_MAP[normalized];
  if (tpl) {
    return tpl.capabilities;
  }
  return ['text'];
}
