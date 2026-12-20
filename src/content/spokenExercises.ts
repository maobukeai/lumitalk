import type { RoleplayPreset } from './coachPresets';
import type { Dimension } from '../domain/types';
import type { DialogueScenarioTemplate } from './dialogueScenarios';

export function voiceScenarioForPreset(preset: RoleplayPreset): DialogueScenarioTemplate {
  return {
    id: 'call-' + preset.id, dimension: preset.dimension, tag: preset.tag, interestIds: [],
    role: preset.title.split('·').at(-1)?.trim() || preset.tag,
    difficulty: 'gentle', promptLine1: preset.title + '。' + preset.personaPrompt,
    promptLine2: preset.userGoal, openingLine: preset.opening,
    practiceGoal: preset.userGoal, sampleExpression: preset.desc,
  };
}

export const spokenExercises = [
  { id: 'scene', label: '情景对话' },
  { id: 'recall', label: '读书问答' },
  { id: 'retell', label: '复述练习' },
  { id: 'recite', label: '朗读指导' },
] as const;
export type SpokenExercise = (typeof spokenExercises)[number]['id'];
type Drill = Exclude<SpokenExercise, 'scene'>;

const roles = { recall: '读书提问人', retell: '复述听众', recite: '朗读老师' } as const;

export function exerciseForRole(role: string): SpokenExercise {
  if (role === roles.recall) return 'recall';
  if (role === roles.retell) return 'retell';
  if (role === roles.recite) return 'recite';
  return 'scene';
}

/** Only the learning task is preset. All questions and feedback come from the connected call. */
export function readingInstruction(role: string) {
  switch (exerciseForRole(role)) {
    case 'recall':
      return '你是读书提问人。开场直接用所选材料的一个具体细节出一道开放题，按指定角度组织这道题，不照读练习提示。等用户回答后，依据原文简短指出答对的一点或遗漏，顺着对方的话追问新细节。每轮只提一个问题，不先说答案。';
    case 'recite':
      return '你是朗读老师。只练当前选段。先自然示范原文第一小句，邀请我跟读，然后停下来等我读。听完我读的声音后，指出一个确实听到的优点，针对这次练习重点给一条具体建议，示范同一句并请我重试。读顺后再带下一小句。不要出理解题或要求概括。若没听清就请我再读，禁止虚构发音、时长或分数。';
    case 'retell':
      return '你是复述听众。先用一句邀请请用户按指定方式复述当前材料。给用户留出组织语言的时间，别先概括内容。听完后对照原文谈一个具体亮点和一个可改进之处，给出一句更清楚的说法，请用户用自己的话重说。不要假设用户已经说过什么。';
    default: return '';
  }
}

const tasks = {
  recall: [
    ['本节的核心观点是什么？', '先说结论，再讲一个能支持它的细节。', '围绕原文的中心意思提问，追问一个相关细节。'],
    ['哪处细节最值得注意？', '听清问题，用原文中的事实作答。', '选择读者容易忽视的事实或细节发问。'],
    ['作者为什么这样说？', '试着把观点和理由连起来讲。', '请用户说明文中某个明确观点背后的理由。'],
    ['如果换成你，会怎么用？', '把书里的一个想法放进日常生活。', '从一个真实观点出发，问它在生活中可以怎么用。'],
    ['哪些地方容易被误解？', '用一个例子解释清楚其中的区别。', '找出一个容易误解的点，请用户澄清其含义。'],
  ],
  recite: [
    ['在哪里停一下更自然？', '先听一句，再试着按意思停顿。', '重点听句中的停连，用两种停顿示范差别。'],
    ['把最重要的词读出来', '不必加快语速，给关键词多一点分量。', '找一个适合强调的词，示范重音如何改变意思。'],
    ['像讲给朋友听一样读', '听听句尾的变化，再用自己的声音试一次。', '关注句尾的升降变化，引导我读得更像在交谈。'],
    ['试试一口气读完一个意思', '先找换气的位置，再读一遍。', '结合长句里的语义分组，示范如何换气。'],
    ['选一句，读出它的情绪', '想想这句话是说给谁听的。', '示范一句适合原文的语气，引导我读出细微情绪。'],
  ],
  retell: [
    ['能用三句话讲给我听吗？', '先说重点，再补充两个细节。', '请用户用三句话复述。'],
    ['假设我没读过这本书呢？', '少用术语，像跟朋友聊天一样讲。', '请用日常的话给第一次接触这本书的人解释。'],
    ['给你半分钟，怎么讲？', '先把最想让人记住的那句话说出来。', '请用户做一次半分钟左右的口头概括，不要虚报用时。'],
    ['能从一个例子讲起吗？', '从具体的事说起，再讲你读到的观点。', '请从例子切入，再回到原文的主要观点。'],
    ['最打动你的是什么？', '先复述那一段，再说自己的看法。', '请复述印象最深的一点，区分原文和个人感受。'],
  ],
} as const;

/** Draw without replacement for this exercise until every angle has been used. */
export function pickReadingExercise(
  mode: Drill, dimension: Dimension, recent: readonly string[], random = Math.random,
): DialogueScenarioTemplate {
  const options = tasks[mode].map((value, i) => ({value, id: `reading-${mode}-${i}`}));
  const lastIds = recent.filter(id => id.startsWith(`reading-${mode}-`)).slice(1 - options.length);
  const deck = options.filter(o => !lastIds.includes(o.id));
  const next = deck[Math.floor(random() * deck.length)] ?? deck[0]!;
  const [promptLine1, promptLine2, practiceGoal] = next.value;
  return {
    id: next.id, dimension, role: roles[mode], tag: spokenExercises.find(item => item.id === mode)!.label,
    difficulty: 'gentle', interestIds: [], openingLine: '', promptLine1, promptLine2, practiceGoal,
    sampleExpression: mode === 'recite' ? '请先示范一次，我听完再读。'
      : mode === 'recall' ? '我理解这一节的意思是……让我印象最深的细节是……'
      : '我想先说一个重点……书里举到……这让我想到……',
  };
}
