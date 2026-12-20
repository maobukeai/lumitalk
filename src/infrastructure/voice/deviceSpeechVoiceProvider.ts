/**
 * 晴语（LumiTalk）v2.1 语音通道 3：设备原生语音兜底引擎（DeviceSpeechVoiceProvider）
 *
 * 严格遵循设计规格说明书 v2.1 安全与体验要求：
 * - 无网 / 无 API Key 零成本兜底，绝对零网络请求
 * - 优先适配 Web Speech API（`window.speechSynthesis`）或通过 `nativeModules` 动态加载 `expo-speech`
 * - 彻底移除“无论导入什么文档都回复慢热破冰固定台词”的问题：
 *   紧扣当前 `systemInstruction` / 加载的 `KnowledgeItem` 主题、核心原理、口诀与示范句生成离线引导回复
 * - 严禁在用户输入为空时自动代填假发言
 */

import { hasDirectChapterMethod } from '../../content/dialogueScenarios';
import { searchKnowledge } from '../../domain/knowledgeEngine';
import type {
  KnowledgeItem,
  VoiceAudioMimeType,
  VoiceConversationTopic,
  VoiceConversationTopicId,
  VoiceMode,
} from '../../domain/types';
import {
  analyzePracticeUtterance,
  buildScenarioPracticeDemo,
  classifyUserUtteranceIntent,
  formatKnowledgeCitationLabel,
  isConcatenatedTocSnippet,
  MAX_BOUND_PASSAGE_INJECTION_LENGTH,
  resolveActionableMantraOrTip,
  splitCoachingTipFromText,
  VOICE_CONVERSATION_TOPICS,
  type BoundPracticePassage,
  type UserUtteranceIntent,
  type VoiceBookScope,
} from '../../domain/voiceSessionEngine';
export {
  classifyUserUtteranceIntent,
  isConcatenatedTocSnippet,
  type UserUtteranceIntent,
};
import {
  speakCleanChunkedText,
  stopCleanSpeech,
} from '../../platform/ttsEngine';
import type { DialogueTurn, OfflineCoach } from '../../ports/coach';
import type {
  VoiceConnectConfig,
  VoiceProvider,
  VoiceSessionHandle,
} from '../../ports/voiceProvider';
import { LocalOfflineCoach } from '../ai/offlineCoach';

export interface DeviceSpeechAdapter {
  speak(
    text: string,
    options?: {
      language?: string;
      rate?: number;
      pitch?: number;
      requireLocalVoiceOnly?: boolean;
    }
  ): void | Promise<void>;
  stop(): void | Promise<void>;
}

export interface DeviceSpeechSubmitOptions {
  /** 显式强制按向书本/知识库提问处理（如 UI「问原文」快捷开关） */
  forceAskBookQuestion?: boolean;
}

export interface DeviceSpeechSessionHandle extends VoiceSessionHandle {
  /** 直接朗读一段知识卡片或提示词文本 */
  speakText(text: string): Promise<void>;
  /** 离线口语演练：提交用户口述/文字并获得离线教练语音回应（空输入严禁代填） */
  submitSpokenText(
    userText: string,
    options?: DeviceSpeechSubmitOptions
  ): Promise<string>;
  sendTextTurn?(
    text: string,
    options?: DeviceSpeechSubmitOptions
  ): Promise<void> | void;
}

export interface DeviceSpeechBookContext {
  bookTitle: string;
  chapterTitle?: string | null;
  practiceScenario?: string | null;
  openingPrompt?: string | null;
  scenarioRole?: string | null;
  sampleExpression?: string | null;
  localOnly?: boolean;
}

export interface DeviceSpeechScenarioContext {
  scenarioRole?: string | null;
  scenarioPrompt?: string | null;
  sampleExpression?: string | null;
}

export interface DeviceSpeechScopeConfig {
  bookScope: VoiceBookScope;
  scopedBookId?: string | null;
  scopedChapterId?: string | null;
  scopedCardId?: string | null;
}

export interface DeviceSpeechVoiceProviderOptions {
  /** 仅当明确指定角色扮演预设时使用，不再默认回退慢热破冰 */
  presetId?: string;
  voiceMode?: VoiceMode;
  loadedKnowledge?: readonly KnowledgeItem[];
  /** 动态读取最新本地知识库的回调（确保会话开场后新导入卡片立即可被检索，无需重启会话） */
  getKnowledgeBase?: () =>
    | Promise<readonly KnowledgeItem[]>
    | readonly KnowledgeItem[];
  /** 指定图书/章节实战陪练上下文（v3.0 成长图书馆） */
  bookContext?: DeviceSpeechBookContext | null;
  /** 完整绑定的阅读选段（v5.0，严禁截断为 160 字） */
  boundPassage?: BoundPracticePassage | null;
  /** 情景角色扮演上下文（v5.0） */
  scenarioRole?: string | null;
  scenarioPrompt?: string | null;
  sampleExpression?: string | null;
  /** 严格书籍/章节范围配置（v5.0 Fail-Closed） */
  bookScopeConfig?: DeviceSpeechScopeConfig | null;
  openingPrompt?: string;
  language?: string;
  rate?: number;
  offlineCoach?: OfflineCoach;
  speechAdapter?: DeviceSpeechAdapter;
}

interface ParsedDocumentContext {
  id?: string;
  title: string;
  summary: string;
  mantra: string;
  coreMechanism: string;
  commonPitfall: string;
  exampleDialogue: string;
  mode: VoiceMode | null;
  localOnly: boolean;
}

function extractLineAfterLabel(text: string, label: string): string {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`${escaped}[：:]\\s*([^\\n]+)`).exec(text);
  return match?.[1]?.trim() ?? '';
}

function parseVoiceModeFromInstruction(
  systemInstruction: string
): VoiceMode | null {
  const instruction = systemInstruction.trim();
  if (instruction.includes('doc_quiz')) return 'doc_quiz';
  if (instruction.includes('kb_rag')) return 'kb_rag';
  if (instruction.includes('free_talk')) return 'free_talk';
  return null;
}

function parseLiveCoachingEnabledFromInstruction(
  systemInstruction: string
): boolean {
  const instruction = systemInstruction.trim();
  if (
    !instruction.includes('晴语（LumiTalk）') ||
    !instruction.includes('当前模式：')
  ) {
    return true;
  }
  return instruction.includes('边聊边指正');
}

function parseDocumentContextFromInstruction(
  systemInstruction: string,
  loadedKnowledge?: readonly KnowledgeItem[]
): ParsedDocumentContext | null {
  const instruction = systemInstruction.trim();
  const mode = parseVoiceModeFromInstruction(instruction);

  // 全库军师（kb_rag）严禁锁死到某一张预热卡或第 1 张卡，每轮必须按用户提问动态检索全库
  if (mode === 'kb_rag') {
    return null;
  }

  // 1. 优先解析 systemInstruction 中显式注入的当前文档（支持 updateContext 实时切篇）
  const idFromHeader = /ID=([^\s|\n]+)/.exec(instruction)?.[1]?.trim() ?? '';
  const titleFromHeader = /标题=([^\n|]+)/.exec(instruction)?.[1]?.trim() ?? '';
  const titleFromWarmup =
    /当前预热主题参考：([^（(\n、]+)/.exec(instruction)?.[1]?.trim() ?? '';
  const titleFromTopic =
    /可选练习主题参考：([^（(\n]+)/.exec(instruction)?.[1]?.trim() ?? '';
  const titleFromQuotes = /《([^》]{1,80})》/.exec(instruction)?.[1]?.trim() ?? '';

  const parsedTitle =
    titleFromHeader || titleFromWarmup || titleFromTopic || titleFromQuotes;

  const summary = extractLineAfterLabel(instruction, '摘要');
  const mantra =
    extractLineAfterLabel(instruction, '落地口诀') ||
    /口诀[：:]\s*([^）)\n]+)/.exec(instruction)?.[1]?.trim() ||
    '';
  const coreMechanism = extractLineAfterLabel(instruction, '核心机制');
  const commonPitfall = extractLineAfterLabel(instruction, '常见误区');
  const exampleDialogue = extractLineAfterLabel(instruction, '示范表达');

  // 如果 loadedKnowledge 存在且与 systemInstruction ID/标题一致（或 instruction 未携带完整字段），补全字段
  const matchedDoc =
    loadedKnowledge && loadedKnowledge.length > 0
      ? (idFromHeader
          ? loadedKnowledge.find((k) => k.id.trim() === idFromHeader)
          : undefined) ??
        (parsedTitle
          ? loadedKnowledge.find((k) => k.title.trim() === parsedTitle)
          : undefined) ??
        (mode === 'free_talk' ? undefined : loadedKnowledge[0])
      : undefined;

  if (parsedTitle) {
    const useDocMeta =
      matchedDoc &&
      ((idFromHeader && matchedDoc.id.trim() === idFromHeader) ||
        matchedDoc.title.trim() === parsedTitle)
        ? matchedDoc
        : null;
    return {
      id: idFromHeader || useDocMeta?.id,
      title: parsedTitle,
      summary: summary || useDocMeta?.summary.trim() || '',
      mantra: mantra || useDocMeta?.mantra.trim() || '',
      coreMechanism: coreMechanism || useDocMeta?.coreMechanism.trim() || '',
      commonPitfall: commonPitfall || useDocMeta?.commonPitfall.trim() || '',
      exampleDialogue:
        exampleDialogue || useDocMeta?.exampleDialogue.trim() || '',
      mode,
      localOnly: useDocMeta?.localOnly === true,
    };
  }

  if (matchedDoc) {
    return {
      id: matchedDoc.id,
      title: matchedDoc.title.trim(),
      summary: matchedDoc.summary.trim(),
      mantra: matchedDoc.mantra.trim(),
      coreMechanism: matchedDoc.coreMechanism.trim(),
      commonPitfall: matchedDoc.commonPitfall.trim(),
      exampleDialogue: matchedDoc.exampleDialogue.trim(),
      mode,
      localOnly: matchedDoc.localOnly === true,
    };
  }

  return null;
}

function extractKeyTerms(text: string): string[] {
  const cleaned = text
    .replace(/[《》「」『』【】（）()，。！？、；：:,.!?\s]/g, ' ')
    .trim();
  if (!cleaned) return [];
  const segments = cleaned.split(/\s+/).filter((s) => s.length >= 2);
  const terms: string[] = [];
  for (const seg of segments) {
    terms.push(seg);
    if (seg.length >= 4) {
      terms.push(seg.slice(0, 2), seg.slice(2, 4));
    }
  }
  return Array.from(new Set(terms)).slice(0, 12);
}

interface KbRagRetrievalResult {
  matchedCards: KnowledgeItem[];
  missingQuotedTitle: string | null;
}

const KB_RAG_PHRASE_STOPWORDS_REGEX =
  /(?:请帮我|麻烦帮我|麻烦你帮我|麻烦你|请问一下|请问|帮我|给我|能不能帮我|能否帮我|你可以帮我|请讲讲|请说说|讲一下|讲讲|说说|聊聊|查一下|找一下|搜索一下|介绍一下|解释一下|怎么解释|怎样解释|如何解释|能否解释|可以解释|帮我解释|这一节|本节|这一章|本章|这本书|本书|书里|书中|书上|这一段|这段原文|原文里|选段里|什么是|是什么|有没有提及|有没有提到|是否提到|是否提及|提没提到|有没有讲到?|讲没讲|讲的是什么|讲了什么|说了什么|写了什么|有没有关于|有没有|怎么样|怎么|怎样|如何|为什么|为何|哪些|相关内容|相关|内容|一下|关于|里面有|里面|里的|中的)/g;

const KB_RAG_CHAR_STOPWORD_SPLIT_REGEX =
  /[的了里帮我请讲说问查找看你他她它们是在有和与就也都挺很这那个吧吗呢啊呀哦嗯把被给让对向从到着过地得上下中《》「」『』【】（）()，。！？、；：:,.!?\s]+/;

function extractQuestionTopicLabel(userText: string): string {
  const quoted = /《([^》]{1,40})》/.exec(userText)?.[1]?.trim();
  if (quoted) return quoted;
  const stripped = userText
    .replace(KB_RAG_PHRASE_STOPWORDS_REGEX, ' ')
    .split(KB_RAG_CHAR_STOPWORD_SPLIT_REGEX)
    .map((part) => part.trim())
    .filter((part) => part.length >= 2);
  if (stripped.length === 0) return '';
  return stripped.slice(0, 2).join('·').slice(0, 24);
}

function extractKbRagContentChunks(query: string): string[] {
  const stripped = query.replace(KB_RAG_PHRASE_STOPWORDS_REGEX, ' ').trim();
  if (!stripped) return [];

  const rawParts = stripped
    .split(KB_RAG_CHAR_STOPWORD_SPLIT_REGEX)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);

  const chunks: string[] = [];
  for (const part of rawParts) {
    // 英文/数字词块（至少 2 个字符）
    const alphaMatches = part.match(/[A-Za-z0-9]{2,}/g) ?? [];
    for (const word of alphaMatches) {
      chunks.push(word.toLowerCase());
    }
    // 中文实义词块（过滤单字虚词后保留 >= 2 字词块及其 2-gram）
    const zhOnly = part.replace(/[^一-龥]/g, '');
    if (zhOnly.length >= 2) {
      chunks.push(zhOnly);
      if (zhOnly.length >= 3) {
        for (let i = 0; i <= zhOnly.length - 2; i += 1) {
          chunks.push(zhOnly.slice(i, i + 2));
        }
      }
    }
  }

  return Array.from(new Set(chunks));
}

function buildKnowledgeSearchHaystack(item: KnowledgeItem): string {
  return [
    item.title,
    item.bookTitle ?? '',
    item.bookAuthor ?? '',
    item.chapterTitle ?? '',
    item.sourceLabel,
    item.sectionTitle,
    item.summary,
    item.mantra,
    item.coreMechanism,
    item.lifeCase ?? '',
    item.commonPitfall,
    item.exampleDialogue,
    item.rawSourceText,
    item.userNote,
  ]
    .join('\n')
    .toLowerCase();
}

function retrieveKnowledgeForKbRag(
  pool: readonly KnowledgeItem[],
  userText: string
): KbRagRetrievalResult {
  const trimmed = userText.trim();
  if (!trimmed) {
    return { matchedCards: [], missingQuotedTitle: null };
  }
  const lowerQuery = trimmed.toLowerCase();

  // 1. 最高优先级：提取书名号《...》进行标题与原文精确/包含匹配；若库中无任何卡片包含该书名号主题，直接诚实判定未命中
  const quotedTitles: string[] = [];
  const quoteRegex = /《([^》]{1,100})》/g;
  let quoteMatch: RegExpExecArray | null;
  while ((quoteMatch = quoteRegex.exec(trimmed)) !== null) {
    const candidate = quoteMatch[1]?.trim();
    if (candidate) {
      quotedTitles.push(candidate);
    }
  }

  if (quotedTitles.length > 0) {
    if (pool.length === 0) {
      return { matchedCards: [], missingQuotedTitle: quotedTitles[0]! };
    }

    const exactQuotedHits: KnowledgeItem[] = [];
    const partialQuotedHits: KnowledgeItem[] = [];
    const contentQuotedHits: KnowledgeItem[] = [];
    const seenIds = new Set<string>();

    for (const qTitle of quotedTitles) {
      const qLower = qTitle.toLowerCase();
      for (const item of pool) {
        const itemTitle = item.title.trim().toLowerCase();
        const itemBookTitle = (item.bookTitle ?? '').trim().toLowerCase();
        if (seenIds.has(item.id)) continue;
        if (
          (itemTitle && itemTitle === qLower) ||
          (itemBookTitle && itemBookTitle === qLower)
        ) {
          seenIds.add(item.id);
          exactQuotedHits.push(item);
        }
      }
    }
    if (exactQuotedHits.length > 0) {
      return {
        matchedCards: exactQuotedHits.slice(0, 3),
        missingQuotedTitle: null,
      };
    }

    for (const qTitle of quotedTitles) {
      const qLower = qTitle.toLowerCase();
      if (qLower.length < 2) continue;
      for (const item of pool) {
        const itemTitle = item.title.trim().toLowerCase();
        if (!itemTitle || seenIds.has(item.id)) continue;
        if (itemTitle.includes(qLower) || qLower.includes(itemTitle)) {
          seenIds.add(item.id);
          partialQuotedHits.push(item);
        }
      }
    }
    if (partialQuotedHits.length > 0) {
      return {
        matchedCards: partialQuotedHits.slice(0, 3),
        missingQuotedTitle: null,
      };
    }

    for (const qTitle of quotedTitles) {
      const qLower = qTitle.toLowerCase();
      if (qLower.length < 2) continue;
      for (const item of pool) {
        if (seenIds.has(item.id)) continue;
        const haystack = buildKnowledgeSearchHaystack(item);
        if (haystack.includes(qLower)) {
          seenIds.add(item.id);
          contentQuotedHits.push(item);
        }
      }
    }
    if (contentQuotedHits.length > 0) {
      return {
        matchedCards: contentQuotedHits.slice(0, 3),
        missingQuotedTitle: null,
      };
    }

    // 书名号明确指定的主题在全库标题与原文均未收录：严禁落回模糊虚词匹配强答无关卡片
    return { matchedCards: [], missingQuotedTitle: quotedTitles[0]! };
  }

  if (pool.length === 0) {
    return { matchedCards: [], missingQuotedTitle: null };
  }

  // 2. 次高优先级：检测是否有知识卡标题被用户提问直接包含（标题越长优先）
  const directTitleHits = pool
    .filter((item) => {
      const t = item.title.trim().toLowerCase();
      return t.length >= 2 && lowerQuery.includes(t);
    })
    .sort((a, b) => b.title.trim().length - a.title.trim().length);
  if (directTitleHits.length > 0) {
    return {
      matchedCards: directTitleHits.slice(0, 3),
      missingQuotedTitle: null,
    };
  }

  // 3. 普通检索：先过滤虚词/停用词并提取真实内容词块，必须至少命中 1 个真实内容词块且相关度达标
  const contentChunks = extractKbRagContentChunks(trimmed);
  if (contentChunks.length === 0) {
    return { matchedCards: [], missingQuotedTitle: null };
  }

  const primarySegments = trimmed
    .replace(KB_RAG_PHRASE_STOPWORDS_REGEX, ' ')
    .split(KB_RAG_CHAR_STOPWORD_SPLIT_REGEX)
    .map((seg) => seg.trim().toLowerCase())
    .filter((seg) => seg.length >= 2);
  const cleanedForSearch = primarySegments.join(' ').trim();

  if (!cleanedForSearch) {
    return { matchedCards: [], missingQuotedTitle: null };
  }

  const searchHits = searchKnowledge(pool, cleanedForSearch, {
    limit: 5,
  }).filter((hit) => {
    if (hit.score < 5.0) return false;
    const haystack = buildKnowledgeSearchHaystack(hit.item);
    const matchedChunks = contentChunks.filter((chunk) =>
      haystack.includes(chunk)
    );
    if (matchedChunks.length === 0) return false;

    // 192 卡全库防误召回：当提问含多个长词块（>= 6 个词块/2-gram）时，
    // 禁止仅凭正文里偶然撞中 1 个泛化 2-gram（如“推导”撞进“推导量子纠缠”）强答无关卡
    if (contentChunks.length >= 6) {
      const hasFullSegmentMatch = primarySegments.some((seg) =>
        haystack.includes(seg)
      );
      if (hasFullSegmentMatch) return true;
      const coreHeaderHaystack = [
        hit.item.title,
        hit.item.bookTitle ?? '',
        hit.item.chapterTitle ?? '',
        hit.item.summary,
        hit.item.mantra,
      ]
        .join('\n')
        .toLowerCase();
      const matchedHeaderChunks = contentChunks.filter((chunk) =>
        coreHeaderHaystack.includes(chunk)
      );
      if (matchedHeaderChunks.length >= 2) return true;
      if (matchedChunks.length >= 2 && hit.score >= 8.0) return true;
      return false;
    }

    return true;
  });

  return {
    matchedCards: searchHits.slice(0, 3).map((hit) => hit.item),
    missingQuotedTitle: null,
  };
}

function sanitizeNonTocField(raw: string | null | undefined): string {
  const trimmed = raw?.trim() ?? '';
  if (!trimmed || isConcatenatedTocSnippet(trimmed)) {
    return '';
  }
  return trimmed;
}

function buildKbRagGroundedOfflineReply(
  userText: string,
  matchedCards: readonly KnowledgeItem[],
  missingQuotedTitle: string | null = null,
  bookScope?: VoiceBookScope | null
): string {
  if (matchedCards.length === 0) {
    if (bookScope === 'section_only') {
      return '这一节暂未提到该内容，可保持当前范围或手动放宽到全书/跨书。';
    }
    if (bookScope === 'book_only') {
      return '本书暂未提到该内容，可保持当前范围或手动放宽到全书/跨书。';
    }
    if (missingQuotedTitle) {
      return `本地知识库中暂未收录与《${missingQuotedTitle}》相关的内容，你可以先导入相关笔记后再向我提问。`;
    }
    return '在当前本地知识库中暂未找到与这个问题直接对应的知识卡。你可以换个更具体的关键词或明确书名号再问，也可以先在知识库导入相关主题笔记后再来检索。';
  }

  const primary = matchedCards[0]!;
  const titleLabel = `《${primary.title.trim()}》`;
  const bookTitle = primary.bookTitle?.trim() ?? '';
  const chapterTitle = primary.chapterTitle?.trim() ?? '';
  const bookSourcePrefix = bookTitle
    ? chapterTitle
      ? `《${bookTitle}》· ${chapterTitle} 的${titleLabel}`
      : `《${bookTitle}》的${titleLabel}`
    : titleLabel;
  const primaryTip = resolveActionableMantraOrTip(primary);
  const safeSummary = sanitizeNonTocField(primary.summary);
  const safeMechanism = sanitizeNonTocField(primary.coreMechanism);
  const safeExample = sanitizeNonTocField(primary.exampleDialogue);
  const leadBody = safeSummary || safeMechanism || primaryTip.text;
  const segments: string[] = [
    `结合本地知识库里${bookSourcePrefix}来看：${leadBody}`,
  ];
  if (primaryTip.isMantra) {
    segments.push(`落地口诀是：「${primaryTip.text}」。`);
  }
  if (safeExample) {
    segments.push(`具体示范表达可以参考：${safeExample}`);
  } else if (safeMechanism && safeMechanism !== leadBody) {
    segments.push(`核心要点在于：${safeMechanism}`);
  }
  if (bookTitle) {
    segments.push(
      `\n📖 关联知识：${formatKnowledgeCitationLabel(primary)}`
    );
  }
  if (matchedCards.length > 1 && !/《[^》]+》/.test(userText)) {
    const extraTitles = matchedCards
      .slice(1, 3)
      .map((card) =>
        card.bookTitle?.trim()
          ? `《${card.bookTitle.trim()}》·《${card.title.trim()}》`
          : `《${card.title.trim()}》`
      )
      .join('、');
    segments.push(`（相关延伸参考：${extraTitles}）`);
  }
  return segments.join('');
}

function parseBookContextFromInstruction(
  systemInstruction: string
): DeviceSpeechBookContext | null {
  const match =
    /【指定书目章节实战陪练】书目=《([^》]+)》(?:\s*\|\s*章节=([^\n]+))?/.exec(
      systemInstruction
    );
  if (!match) return null;
  const bookTitle = match[1]?.trim() ?? '';
  if (!bookTitle) return null;
  const chapterTitle = match[2]?.trim() || null;
  const practiceScenario =
    extractLineAfterLabel(systemInstruction, '开场实战情景') || null;
  return {
    bookTitle,
    chapterTitle,
    practiceScenario,
  };
}

function parseBoundPassageFromInstruction(
  systemInstruction: string
): BoundPracticePassage | null {
  const sectionMatch =
    /【当前选段原文（最高优先围绕本段对话）】\s*([\s\S]*?)(?:\n【|\n请直接围绕上述完整选段原文|$)/.exec(
      systemInstruction
    );
  if (!sectionMatch) return null;
  const block = sectionMatch[1] ?? '';
  const passageMatch = /选段原文[：:]\s*([\s\S]+)$/.exec(block);
  const rawPassage = passageMatch?.[1]?.trim() ?? '';
  if (!rawPassage) return null;

  const sourceLine = extractLineAfterLabel(block, '选段出处');
  const bookTitleMatch = /《([^》]+)》/.exec(sourceLine);
  const bookTitle = bookTitleMatch?.[1]?.trim() || null;
  const chapterTitle = sourceLine
    .replace(/《[^》]+》/, '')
    .replace(/^\s*·\s*/, '')
    .trim() || null;

  return {
    passage: rawPassage.slice(0, MAX_BOUND_PASSAGE_INJECTION_LENGTH),
    bookId: null,
    bookTitle,
    chapterId: null,
    chapterTitle,
    cardId: null,
    localOnly: false,
  };
}

function parseScenarioContextFromInstruction(
  systemInstruction: string
): DeviceSpeechScenarioContext | null {
  const sectionMatch =
    /【当前情景角色扮演】\s*([\s\S]*?)(?:\n【|\n请直接代入该角色|$)/.exec(
      systemInstruction
    );
  if (!sectionMatch) return null;
  const block = sectionMatch[1] ?? '';
  const scenarioRole = extractLineAfterLabel(block, '扮演角色') || null;
  const scenarioPrompt = extractLineAfterLabel(block, '情景设定') || null;
  const sampleExpression =
    extractLineAfterLabel(block, '练习示范') ||
    extractLineAfterLabel(block, '参考示范') ||
    null;
  if (!scenarioRole && !scenarioPrompt && !sampleExpression) return null;
  return { scenarioRole, scenarioPrompt, sampleExpression };
}

function filterKnowledgePoolByScope(
  pool: readonly KnowledgeItem[],
  scopeConfig: DeviceSpeechScopeConfig | null
): { missingTarget: boolean; items: KnowledgeItem[] } {
  if (!scopeConfig || scopeConfig.bookScope === 'all') {
    return { missingTarget: false, items: [...pool] };
  }
  const scopedCardId = scopeConfig.scopedCardId?.trim() || null;
  const scopedChapterId = scopeConfig.scopedChapterId?.trim() || null;
  const scopedBookId = scopeConfig.scopedBookId?.trim() || null;

  if (scopeConfig.bookScope === 'section_only') {
    if (!scopedCardId && !scopedChapterId) {
      return { missingTarget: true, items: [] };
    }
    const items = pool.filter((item) =>
      scopedCardId
        ? item.id === scopedCardId
        : item.chapterId?.trim() === scopedChapterId
    );
    return { missingTarget: false, items };
  }

  // book_only
  if (!scopedBookId) {
    return { missingTarget: true, items: [] };
  }
  const items = pool.filter((item) => item.bookId?.trim() === scopedBookId);
  return { missingTarget: false, items };
}

function locatePassageExcerptForReply(
  passage: string,
  userText: string
): string {
  const trimmed = passage.trim().slice(0, MAX_BOUND_PASSAGE_INJECTION_LENGTH);
  if (trimmed.length <= 240) {
    return trimmed;
  }
  const terms = extractKeyTerms(userText);
  const lowerPassage = trimmed.toLowerCase();
  for (const term of terms) {
    const idx = lowerPassage.indexOf(term.toLowerCase());
    if (idx >= 0) {
      const start = Math.max(0, idx - 90);
      const end = Math.min(trimmed.length, idx + term.length + 110);
      const prefix = start > 0 ? '…' : '';
      const suffix = end < trimmed.length ? '…' : '';
      return `${prefix}${trimmed.slice(start, end).trim()}${suffix}`;
    }
  }
  // 默认保留完整选段（<= 1200 字），确保长选段末尾关键词不会在离线首轮丢失
  return trimmed;
}

interface ScopedQuestionRetrievalResult {
  missingTarget: boolean;
  matchedCards: KnowledgeItem[];
  matchedPassageExcerpt: string | null;
  matchedFallbackDoc: ParsedDocumentContext | null;
  missingQuotedTitle: string | null;
  topicLabel: string;
}

function matchesQuestionInText(
  haystackLower: string,
  userText: string
): boolean {
  const contentChunks = extractKbRagContentChunks(userText);
  if (contentChunks.length === 0) {
    return false;
  }
  const primarySegments = userText
    .replace(KB_RAG_PHRASE_STOPWORDS_REGEX, ' ')
    .split(KB_RAG_CHAR_STOPWORD_SPLIT_REGEX)
    .map((seg) => seg.trim().toLowerCase())
    .filter((seg) => seg.length >= 2);
  if (primarySegments.some((seg) => haystackLower.includes(seg))) {
    return true;
  }
  const matchedChunks = contentChunks.filter((chunk) =>
    haystackLower.includes(chunk)
  );
  if (contentChunks.length >= 6) {
    return matchedChunks.length >= 2;
  }
  return matchedChunks.length > 0;
}

function retrieveInCurrentScopeForQuestion(params: {
  userText: string;
  rawPool: readonly KnowledgeItem[];
  loadedKnowledge: readonly KnowledgeItem[];
  scopeConfig: DeviceSpeechScopeConfig | null;
  boundPassage: BoundPracticePassage | null;
  fallbackDoc: ParsedDocumentContext | null;
}): ScopedQuestionRetrievalResult {
  const {
    userText,
    rawPool,
    loadedKnowledge,
    scopeConfig,
    boundPassage,
    fallbackDoc,
  } = params;
  const topicLabel = extractQuestionTopicLabel(userText);
  const hasBoundPassage = Boolean(boundPassage?.passage?.trim());

  let candidatePool: readonly KnowledgeItem[] = [];
  if (scopeConfig && scopeConfig.bookScope !== 'all') {
    const filtered = filterKnowledgePoolByScope(rawPool, scopeConfig);
    if (filtered.missingTarget && !hasBoundPassage) {
      return {
        missingTarget: true,
        matchedCards: [],
        matchedPassageExcerpt: null,
        matchedFallbackDoc: null,
        missingQuotedTitle: null,
        topicLabel,
      };
    }
    candidatePool = filtered.items;
  } else if (scopeConfig?.bookScope === 'all') {
    candidatePool = rawPool.length > 0 ? rawPool : loadedKnowledge;
  } else {
    candidatePool = loadedKnowledge.length > 0 ? loadedKnowledge : rawPool;
  }

  // 1. 先查当前允许范围内的知识卡（严格受限于 section_only / book_only / 当前载入卡）
  const cardRetrieval = retrieveKnowledgeForKbRag(candidatePool, userText);
  if (cardRetrieval.matchedCards.length > 0) {
    return {
      missingTarget: false,
      matchedCards: cardRetrieval.matchedCards,
      matchedPassageExcerpt: null,
      matchedFallbackDoc: null,
      missingQuotedTitle: null,
      topicLabel,
    };
  }

  // 2. 若未命中卡片且存在绑定选段，检查选段原文是否真正包含问题关键实词
  if (hasBoundPassage && !cardRetrieval.missingQuotedTitle) {
    const passageText = boundPassage!.passage
      .trim()
      .slice(0, MAX_BOUND_PASSAGE_INJECTION_LENGTH);
    if (matchesQuestionInText(passageText.toLowerCase(), userText)) {
      return {
        missingTarget: false,
        matchedCards: [],
        matchedPassageExcerpt: locatePassageExcerptForReply(
          passageText,
          userText
        ),
        matchedFallbackDoc: null,
        missingQuotedTitle: null,
        topicLabel,
      };
    }
  }

  // 3. 若候选卡池为空但系统指令内带有单篇 fallbackDoc，核验其正文是否真实命中关键实词
  if (
    candidatePool.length === 0 &&
    fallbackDoc &&
    !cardRetrieval.missingQuotedTitle
  ) {
    const docHaystack = [
      fallbackDoc.title,
      fallbackDoc.summary,
      fallbackDoc.mantra,
      fallbackDoc.coreMechanism,
      fallbackDoc.commonPitfall,
      fallbackDoc.exampleDialogue,
    ]
      .join('\n')
      .toLowerCase();
    if (matchesQuestionInText(docHaystack, userText)) {
      return {
        missingTarget: false,
        matchedCards: [],
        matchedPassageExcerpt: null,
        matchedFallbackDoc: fallbackDoc,
        missingQuotedTitle: null,
        topicLabel,
      };
    }
  }

  // 4. 全部未命中 -> 严禁假夸、严禁硬拼关联知识！
  return {
    missingTarget: false,
    matchedCards: [],
    matchedPassageExcerpt: null,
    matchedFallbackDoc: null,
    missingQuotedTitle: cardRetrieval.missingQuotedTitle,
    topicLabel,
  };
}

function buildBookQuestionGroundedOfflineReply(params: {
  userText: string;
  retrieval: ScopedQuestionRetrievalResult;
  scopeConfig: DeviceSpeechScopeConfig | null;
  boundPassage: BoundPracticePassage | null;
  bookContext: DeviceSpeechBookContext | null;
  fallbackDoc: ParsedDocumentContext | null;
}): { reply: string; matchedCard: KnowledgeItem | null; foundInScope: boolean } {
  const {
    userText,
    retrieval,
    scopeConfig,
    boundPassage,
    bookContext,
    fallbackDoc,
  } = params;

  if (retrieval.missingTarget) {
    return {
      reply:
        '请先选择要围绕练习的书籍或章节，当前处于严格范围模式，暂不跨书检索。',
      matchedCard: null,
      foundInScope: false,
    };
  }

  // 命中当前允许范围内的知识卡
  if (retrieval.matchedCards.length > 0) {
    const primary = retrieval.matchedCards[0]!;
    return {
      reply: buildKbRagGroundedOfflineReply(
        userText,
        retrieval.matchedCards,
        null,
        scopeConfig?.bookScope ?? null
      ),
      matchedCard: primary,
      foundInScope: true,
    };
  }

  // 命中当前绑定选段原文
  if (retrieval.matchedPassageExcerpt && boundPassage) {
    const bookTitle =
      boundPassage.bookTitle?.trim() ||
      bookContext?.bookTitle?.trim() ||
      '当前选读内容';
    const chapterTitle =
      boundPassage.chapterTitle?.trim() ||
      bookContext?.chapterTitle?.trim() ||
      '';
    const sourceLabel = chapterTitle
      ? `《${bookTitle}》· ${chapterTitle}`
      : `《${bookTitle}》`;
    return {
      reply: [
        `结合${sourceLabel}这段原文来看：「${retrieval.matchedPassageExcerpt}」。`,
        `📖 原文依据：${sourceLabel}`,
      ].join('\n'),
      matchedCard: null,
      foundInScope: true,
    };
  }

  // 命中当前载入文档上下文
  if (retrieval.matchedFallbackDoc) {
    const doc = retrieval.matchedFallbackDoc;
    const titleLabel = `《${doc.title}》`;
    const docTip = resolveActionableMantraOrTip(doc);
    const body =
      sanitizeNonTocField(doc.coreMechanism) ||
      sanitizeNonTocField(doc.summary) ||
      docTip.text;
    const mantraPart = docTip.isMantra ? `\n落地口诀：「${docTip.text}」。` : '';
    const bookTitle = bookContext?.bookTitle?.trim() ?? '';
    const chapterTitle = bookContext?.chapterTitle?.trim() ?? '';
    const citationLine = bookTitle
      ? `\n📖 关联知识：${formatKnowledgeCitationLabel({
          title: doc.title,
          bookTitle,
          chapterTitle,
        })}`
      : '';
    return {
      reply: `结合${titleLabel}来看：${body}${mantraPart}${citationLine}`,
      matchedCard: null,
      foundInScope: true,
    };
  }

  // 未命中：严格诚实作答，绝对禁止虚假夸奖与伪造关联知识引用！
  const scopePrefix =
    scopeConfig?.bookScope === 'section_only' ||
    (!scopeConfig?.bookScope &&
      Boolean(
        boundPassage?.passage?.trim() ||
          bookContext?.chapterTitle?.trim() ||
          fallbackDoc
      ))
      ? '这一节'
      : scopeConfig?.bookScope === 'book_only'
        ? '本书'
        : '当前范围';

  const topicDisplay =
    retrieval.missingQuotedTitle || retrieval.topicLabel || '';
  const topicPhrase = topicDisplay ? `「${topicDisplay}」相关内容` : '该内容';

  return {
    reply: `${scopePrefix}暂未提到${topicPhrase}，因此我不能替书作答。你可以继续围绕当前章节练习，或手动放宽范围到全书/跨书再查。`,
    matchedCard: null,
    foundInScope: false,
  };
}

function buildBoundPassageGroundedOfflineReply(
  userText: string,
  boundPassage: BoundPracticePassage,
  scenarioContext: DeviceSpeechScenarioContext | null,
  bookContext: DeviceSpeechBookContext | null,
  _turnIndex: number
): string {
  const bookTitle =
    boundPassage.bookTitle?.trim() ||
    bookContext?.bookTitle?.trim() ||
    '当前选读内容';
  const chapterTitle =
    boundPassage.chapterTitle?.trim() ||
    bookContext?.chapterTitle?.trim() ||
    '';
  const sourceLabel = chapterTitle
    ? `《${bookTitle}》· ${chapterTitle}`
    : `《${bookTitle}》`;
  const excerpt = locatePassageExcerptForReply(boundPassage.passage, userText);
  const rolePrefix = scenarioContext?.scenarioRole?.trim()
    ? `（角色：${scenarioContext.scenarioRole.trim()}）`
    : '';
  const snippet =
    userText.length > 28 ? `${userText.slice(0, 28)}…` : userText;
  const analysis = analyzePracticeUtterance(userText);

  if (analysis.blameSignals.length > 0) {
    const demo = buildScenarioPracticeDemo(
      `${userText} ${scenarioContext?.scenarioPrompt ?? ''} ${boundPassage.passage}`,
      null,
      {
        scenarioRole:
          scenarioContext?.scenarioRole ?? bookContext?.scenarioRole ?? null,
        sampleExpression:
          scenarioContext?.sampleExpression ??
          bookContext?.sampleExpression ??
          null,
      }
    );
    return [
      `${rolePrefix}你刚才说的「${snippet}」里带有「${analysis.blameSignals
        .slice(0, 2)
        .join('、')}」这类评判/指责词，容易让对方立刻产生防御。对照${sourceLabel}这段原文：「${excerpt}」。`,
      `示范说法（练习编写，非原书引文）：「${demo}」`,
      `📖 原文依据：${sourceLabel}`,
      '🎙️ 试着用客观事实 + 自己感受 + 具体小请求，换一种更温和的说法再试一遍。',
    ].join('\n');
  }

  const positiveParts: string[] = [];
  if (analysis.hasConcreteObservation) positiveParts.push('具体事实');
  if (analysis.hasFeelingExpression) positiveParts.push('真实感受');
  if (analysis.hasConcreteRequest) positiveParts.push('明确请求');

  if (positiveParts.length >= 2) {
    return [
      `${rolePrefix}你这句「${snippet}」已经兼顾了${positiveParts.join(
        '和'
      )}，语气清楚也不带评判（对应${sourceLabel}原文：「${excerpt}」）。`,
      `📖 原文依据：${sourceLabel}`,
      '🎙️ 可以继续顺着这段原文往下演练，或随时结束查看本轮复盘。',
    ].join('\n');
  }

  return [
    `${rolePrefix}收到你的试说「${snippet}」。我们紧扣${sourceLabel}这段原文来练：「${excerpt}」。`,
    `📖 原文依据：${sourceLabel}`,
    '🎙️ 试着把这段原文的核心意思换成你自己的自然口语，再补一句真实感受或具体小请求说一遍给我听。',
  ].join('\n');
}

function buildInCharacterRoleResponse(
  role: string,
  roleContext: string,
  snippet: string,
  tone: 'defensive' | 'receptive' | 'neutral'
): string {
  const ctx = `${role} ${roleContext}`;

  if (
    /(?:催婚|催促人生进度|人生进度|相亲|什么时候结婚|生娃|买房|父母|爸妈|家人|亲戚|过年)/.test(
      ctx
    )
  ) {
    if (tone === 'defensive') {
      return `（扮演：${role}）听你这么一说我心里也有点堵，我天天催你还不是怕你以后吃亏受委屈？你要是觉得我管得太紧，心平气和跟我说说你的打算就好。`;
    }
    if (tone === 'receptive') {
      return `（扮演：${role}）听你这么温和地把心里话说出来，我其实踏实多了。知道你心里有谱、也在按自己的节奏认真规划，那我也先不一直催你啦。`;
    }
    return `（扮演：${role}）我听见你说的了，其实我也只是担心你一个人太辛苦。你现在大概是怎么打算的，跟我说说让我心里有个底？`;
  }

  if (/(?:迟到|不守时|开会|早会|例会)/.test(ctx)) {
    if (tone === 'defensive') {
      return `（扮演：${role}）你一上来这么说我确实有点防御，我刚也不是故意想耽误大家。要是你直接告诉我这次晚到具体影响了哪块，我听着会更容易配合。`;
    }
    if (tone === 'receptive') {
      return `（扮演：${role}）行，你把时间和影响说得很清楚，也没有给我贴标签，确实是我没提前打招呼。下次真赶不上我提前五分钟在群里说一声。`;
    }
    return `（扮演：${role}）嗯，这次确实来晚了点，刚路上临时有点事。你希望我后面怎么配合大家的时间节奏？`;
  }

  if (/(?:室友|合租|噪音|外放|打游戏|戴耳机|半夜|作息|卫生|家务)/.test(ctx)) {
    if (tone === 'defensive') {
      return `（扮演：${role}）听你这语气我有点紧张，我也没意识到刚刚声音有那么吵。你可以直接说几点后希望我注意什么，我好调整。`;
    }
    if (tone === 'receptive') {
      return `（扮演：${role}）抱歉确实吵到你休息了，你这样直接跟我沟通挺舒服的。以后晚上十一点后我都戴耳机，尽量不打扰你。`;
    }
    return `（扮演：${role}）不好意思刚没太注意音量，你平时一般几点要睡呀，咱们把作息约定一下？`;
  }

  if (
    /(?:伴侣|另一半|恋人|老公|老婆|男友|女友|看手机|回消息|冷战|约会)/.test(ctx)
  ) {
    if (tone === 'defensive') {
      return `（扮演：${role}）你这么说让我有点委屈和防备，我真不是不在乎你。你可以直接告诉我你现在希望我怎么做吗？`;
    }
    if (tone === 'receptive') {
      return `（扮演：${role}）听你坦诚说出感受我挺心疼的，刚才确实顾着低头回消息忽略你了。我先把手机扣桌上，专心陪你聊聊。`;
    }
    return `（扮演：${role}）嗯我听见了，刚才确实有点分心。你想先聊聊今天发生的事，还是希望我先放下手机陪你一会儿？`;
  }

  if (
    /(?:谈判|议价|报价|砍价|降价|加薪|涨薪|薪资|底价|压价|预算|客户)/.test(ctx)
  ) {
    if (tone === 'defensive') {
      return `（扮演：${role}）这个语气听着有点僵，我们也不是非要压价，只是预算确实卡得紧。咱们不如把各自最看重的条件摊开对齐？`;
    }
    if (tone === 'receptive') {
      return `（扮演：${role}）你把边界和备选思路讲得很清楚，我能感受到合作诚意。那我们按你提的优先级再核一版合作条件。`;
    }
    return `（扮演：${role}）理解你们的成本考虑，不过我们这边预算也有红线。你觉得哪些范围或节奏上还有协商空间？`;
  }

  if (
    /(?:破冰|社交|聚会|初次见面|新朋友|搭话|尬聊|寒暄|咖啡馆|沙龙|活动)/.test(
      ctx
    )
  ) {
    if (tone === 'defensive') {
      return `（扮演：${role}）哈哈听起来有点严肃啦，其实我刚到这儿也挺慢热的。咱们先随便聊聊今天现场最吸引你的地方？`;
    }
    if (tone === 'receptive') {
      return `（扮演：${role}）哈哈听你这么一说一下就熟络起来了，你观察得真细！你平时周末也常参加这种轻松的小活动吗？`;
    }
    return `（扮演：${role}）嗯嗯我也是刚来一会儿，这边氛围还挺舒服的。你今天是第一次来这种活动吗？`;
  }

  if (
    /(?:汇报|项目进度|工作进度|需求进度|项目上线|方案评审|排期|卡点|联调|老板|领导|复盘|加班|需求|产品)/.test(
      ctx
    )
  ) {
    if (tone === 'defensive') {
      return `（扮演：${role}）先别急着顶回来，咱们目标都是把事办成。你直接把风险点和可行备选抛给我，我们一起定取舍。`;
    }
    if (tone === 'receptive') {
      return `（扮演：${role}）这个节奏清晰多了，事实和诉求都交代得很明确。那就按你建议的思路往下推进，有变化随时同步。`;
    }
    return `（扮演：${role}）收到你的想法了，那当前最核心的卡点和你希望我配合的具体节点是什么？`;
  }

  if (tone === 'defensive') {
    return `（扮演：${role}）你刚才说的「${snippet}」让我有点防备，听起来像在否定人而不是聊具体这件事。`;
  }
  if (tone === 'receptive') {
    return `（扮演：${role}）你刚才说的「${snippet}」听着很坦诚，没有给我贴标签，我更愿意和你一起把这件事处理好。`;
  }
  return `（扮演：${role}）我听见你说的「${snippet}」了，你可以再多说说你此刻的真实感受和希望我怎么配合。`;
}

function buildScenarioGroundedOfflineReply(
  userText: string,
  scenarioContext: DeviceSpeechScenarioContext,
  bookContext: DeviceSpeechBookContext | null,
  cards: readonly KnowledgeItem[],
  fallbackDoc: ParsedDocumentContext | null,
  _turnIndex: number
): string {
  const role =
    scenarioContext.scenarioRole?.trim() ||
    bookContext?.scenarioRole?.trim() ||
    '情景对话伙伴';
  const resolvedSampleExpression =
    scenarioContext.sampleExpression?.trim() ||
    bookContext?.sampleExpression?.trim() ||
    null;
  const card = pickRelevantBookCard(userText, cards, fallbackDoc);
  const resolvedBookTitle =
    card?.bookTitle?.trim() || bookContext?.bookTitle?.trim() || '';
  const rawChapterTitle =
    card?.chapterTitle?.trim() || bookContext?.chapterTitle?.trim() || '';
  const resolvedChapterTitle = sanitizeNonTocField(rawChapterTitle);
  const safeCardTitle =
    sanitizeNonTocField(card?.title) || '本节核心要点';
  const snippet =
    userText.length > 28 ? `${userText.slice(0, 28)}…` : userText;
  const cardTip = card ? resolveActionableMantraOrTip(card) : null;
  const mantraHint = cardTip
    ? cardTip.isMantra
      ? `（口诀：${cardTip.text}）`
      : `（要点：${cardTip.text}）`
    : '';
  const hasRealCardMethod = Boolean(card && hasDirectChapterMethod(card));
  const citationLine =
    resolvedBookTitle && hasRealCardMethod
      ? `📖 关联知识：${formatKnowledgeCitationLabel({
          title: safeCardTitle,
          bookTitle: resolvedBookTitle,
          chapterTitle: resolvedChapterTitle,
        })}`
      : '';

  const analysis = analyzePracticeUtterance(userText);
  const roleContext = [
    scenarioContext.scenarioPrompt ?? '',
    bookContext?.practiceScenario ?? '',
  ]
    .filter(Boolean)
    .join(' ');
  const demoContext = [userText, role, roleContext].filter(Boolean).join(' ');
  const demoSentence = buildScenarioPracticeDemo(
    demoContext,
    card?.exampleDialogue,
    {
      scenarioRole: role,
      sampleExpression: resolvedSampleExpression,
    }
  );

  // 1. 检测到概括指责/命令/贴标签词：先以角色身份自然接话 1~2 句，再给 1 句压缩可执行的纠偏建议
  if (analysis.blameSignals.length > 0 || analysis.commandSignals.length > 0) {
    const flags = (
      analysis.blameSignals.length > 0
        ? analysis.blameSignals
        : analysis.commandSignals
    ).slice(0, 2);
    return [
      buildInCharacterRoleResponse(role, roleContext, snippet, 'defensive'),
      `建议：刚才的「${flags.join(
        '、'
      )}」容易触发防御，建议改用“具体事实 + 真实感受 + 一句小请求”来表达${mantraHint}。`,
      `示范说法（练习编写，非原书引文）：「${demoSentence}」`,
      ...(citationLine ? [citationLine] : []),
      '🎙️ 换你用自己的方式再试着回应我一句？',
    ].join('\n');
  }

  // 2. 真实做到了客观观察/温和表达感受/提出具体请求：角色自然接话 + 1 句具体反馈
  const strengths: string[] = [];
  if (analysis.hasConcreteObservation) strengths.push('交代了具体事实');
  if (analysis.hasFeelingExpression) strengths.push('坦诚说出了感受');
  if (analysis.hasConcreteRequest) strengths.push('给出了明确可配合的小请求');
  if (analysis.hasEmpathyOrBuffer) strengths.push('语气带了体谅与缓冲');

  if (
    strengths.length >= 2 ||
    (analysis.hasFeelingExpression && analysis.hasConcreteRequest)
  ) {
    return [
      buildInCharacterRoleResponse(role, roleContext, snippet, 'receptive'),
      `建议：这句已经做到${strengths.join('、')}，可以顺着这个温和有边界的节奏继续推进。`,
      ...(citationLine ? [citationLine] : []),
      '🎙️ 我们可以顺着这个节奏继续推进一轮，或者点击复盘查看本轮总结。',
    ].join('\n');
  }

  // 3. 语气克制但缺少感受或具体请求：先自然接话，再将纠偏压缩为 1 句可执行建议
  const missingHint =
    !analysis.hasFeelingExpression && !analysis.hasConcreteRequest
      ? '补上你当下的真实感受和一个具体可执行的小请求，对方会更清楚怎么配合'
      : !analysis.hasConcreteRequest
        ? '在感受后面顺手加一句具体可落地的小请求，更容易达成共识'
        : '在提出诉求前补一句具体事实或你的真实感受，语气会更柔和自然';

  return [
    buildInCharacterRoleResponse(role, roleContext, snippet, 'neutral'),
    `建议：${missingHint}${mantraHint}。`,
    `示范说法（练习编写，非原书引文）：「${demoSentence}」`,
    ...(citationLine ? [citationLine] : []),
    '🎙️ 换你用自己的方式再试着回应我一句？',
  ].join('\n');
}

function isTocOnlyCard(card: KnowledgeItem): boolean {
  const substantiveFields = [
    card.summary,
    card.coreMechanism,
    card.mantra,
    card.commonPitfall,
    card.exampleDialogue,
  ]
    .map((f) => f?.trim() ?? '')
    .filter((f) => f.length > 0);
  if (substantiveFields.length === 0) return false;
  return substantiveFields.every((f) => isConcatenatedTocSnippet(f));
}

function pickRelevantBookCard(
  userText: string,
  cards: readonly KnowledgeItem[],
  fallbackDoc: ParsedDocumentContext | null
): {
  title: string;
  bookTitle: string;
  chapterTitle: string;
  summary: string;
  coreMechanism: string;
  mantra: string;
  commonPitfall: string;
  exampleDialogue: string;
  lifeCase: string;
} | null {
  if (cards.length > 0) {
    const lower = userText.toLowerCase();
    const nonTocCards = cards.filter((c) => !isTocOnlyCard(c));
    const candidateCards = nonTocCards.length > 0 ? nonTocCards : cards;
    let best = candidateCards[0]!;
    let bestHits = -1;
    for (const card of candidateCards) {
      const terms = extractKeyTerms(
        `${card.title} ${sanitizeNonTocField(card.mantra)} ${sanitizeNonTocField(
          card.commonPitfall
        )} ${sanitizeNonTocField(card.summary)}`
      );
      const hits = terms.filter((t) => lower.includes(t.toLowerCase())).length;
      if (hits > bestHits) {
        bestHits = hits;
        best = card;
      }
    }
    return {
      title: best.title.trim(),
      bookTitle: best.bookTitle?.trim() ?? '',
      chapterTitle: best.chapterTitle?.trim() ?? '',
      summary: sanitizeNonTocField(best.summary),
      coreMechanism: sanitizeNonTocField(best.coreMechanism),
      mantra: sanitizeNonTocField(best.mantra),
      commonPitfall: sanitizeNonTocField(best.commonPitfall),
      exampleDialogue: sanitizeNonTocField(best.exampleDialogue),
      lifeCase: sanitizeNonTocField(best.lifeCase),
    };
  }
  if (fallbackDoc) {
    return {
      title: fallbackDoc.title.trim(),
      bookTitle: '',
      chapterTitle: '',
      summary: sanitizeNonTocField(fallbackDoc.summary),
      coreMechanism: sanitizeNonTocField(fallbackDoc.coreMechanism),
      mantra: sanitizeNonTocField(fallbackDoc.mantra),
      commonPitfall: sanitizeNonTocField(fallbackDoc.commonPitfall),
      exampleDialogue: sanitizeNonTocField(fallbackDoc.exampleDialogue),
      lifeCase: '',
    };
  }
  return null;
}

const BOOK_BLAME_OR_DEFENSIVE_REGEX =
  /(你总是|你每次|怎么又|从来不|你应该|你必须|敷衍|放鸽子|不重视|算了|随便你|太差|烦死了|不靠谱)/;

function buildBookChapterGroundedOfflineReply(
  userText: string,
  bookContext: DeviceSpeechBookContext,
  cards: readonly KnowledgeItem[],
  fallbackDoc: ParsedDocumentContext | null,
  turnIndex: number
): string {
  const card = pickRelevantBookCard(userText, cards, fallbackDoc);
  // 优先引用当前实际命中卡片所属的 bookTitle/chapterTitle，避免切书后沿用旧书名
  const resolvedBookTitle =
    card?.bookTitle?.trim() || bookContext.bookTitle.trim() || '当前精读书目';
  const resolvedChapterTitle = sanitizeNonTocField(
    card?.chapterTitle?.trim() || bookContext.chapterTitle?.trim() || ''
  );
  const safeCardTitle =
    sanitizeNonTocField(card?.title) || '核心实战要点';
  const citation = formatKnowledgeCitationLabel({
    title: safeCardTitle,
    bookTitle: resolvedBookTitle,
    chapterTitle: resolvedChapterTitle,
  });

  const compact = userText.replace(/\s+/g, '');
  const analysis = analyzePracticeUtterance(userText);
  const hasBlameSignal =
    BOOK_BLAME_OR_DEFENSIVE_REGEX.test(compact) ||
    analysis.blameSignals.length > 0;
  const pitfallText =
    sanitizeNonTocField(card?.commonPitfall) ||
    '避免把揣测、指责或贴标签混进第一句话里，那样会让对方瞬间进入防御状态。';
  const demoText = buildScenarioPracticeDemo(
    `${userText} ${bookContext.practiceScenario ?? ''}`,
    sanitizeNonTocField(card?.exampleDialogue) || null,
    {
      scenarioRole: bookContext.scenarioRole ?? null,
      sampleExpression: bookContext.sampleExpression ?? null,
    }
  );
  const cardTip = card ? resolveActionableMantraOrTip(card) : null;
  const mantraText =
    cardTip?.isMantra && !isConcatenatedTocSnippet(cardTip.text)
      ? cardTip.text
      : '';
  const actionableText =
    cardTip && !isConcatenatedTocSnippet(cardTip.text) ? cardTip.text : '';
  const hasRealCardMethod = Boolean(card && hasDirectChapterMethod(card));

  const citationOrContextLine = hasRealCardMethod
    ? `📖 关联知识：${citation}`
    : resolvedBookTitle && resolvedBookTitle !== '当前精读书目'
      ? `📚 当前演练：${citation}（通用情景练习）`
      : null;

  if (turnIndex === 0) {
    const feedbackLead = hasBlameSignal
      ? `先接住你此刻真实的委屈和情绪！不过直接这么说${
          analysis.blameSignals.length > 0
            ? `（含「${analysis.blameSignals.slice(0, 2).join('、')}」）`
            : ''
        }，对方很容易听成指责而下意识防御。避坑提醒：${pitfallText}`
      : `收到你的真实表达，已经迈出开口实战的第一步！围绕本节特别留意避坑点：${pitfallText}`;
    const demoLine = mantraText
      ? `示范说法（练习编写，非原书引文）：「${demoText}」（核心口诀：${mantraText}）`
      : actionableText
        ? `示范说法（练习编写，非原书引文）：「${demoText}」（表达要点：${actionableText}）`
        : `示范说法（练习编写，非原书引文）：「${demoText}」`;
    return [
      feedbackLead,
      demoLine,
      ...(citationOrContextLine ? [citationOrContextLine] : []),
      '🎙️ 现在换你用自己的方式再说一次，把客观事实、真实感受和具体小请求自然说出口。',
    ].join('\n');
  }

  const positiveSignals: string[] = [];
  if (analysis.hasConcreteObservation) positiveSignals.push('客观事实');
  if (analysis.hasFeelingExpression) positiveSignals.push('真实感受');
  if (analysis.hasConcreteRequest) positiveSignals.push('具体请求');

  const progressLead = hasBlameSignal
    ? `这一句中仍带有「${analysis.blameSignals
        .slice(0, 2)
        .join('、') || '评判语气'}」等容易引发防御的表达。避坑提醒：${pitfallText}\n示范说法（练习编写，非原书引文）：「${demoText}」`
    : positiveSignals.length >= 2
      ? `这一遍已经清晰包含${positiveSignals.join('与')}，语气更温和也有边界感！${
          mantraText
            ? `稳稳记牢口诀「${mantraText}」，`
            : actionableText
              ? `顺着「${actionableText}」的节奏，`
              : ''
        }也可以对照示范说法（练习编写，非原书引文）：「${demoText}」再微调节奏。`
      : `这句语气比直接指责克制了，还可以顺手补上具体事实或可执行的小请求。示范说法（练习编写，非原书引文）：「${demoText}」`;

  return [
    progressLead,
    ...(citationOrContextLine ? [citationOrContextLine] : []),
    '🎙️ 现在换你用自己的方式再说一次，或者直接点击复盘查看本轮实战总结。',
  ].join('\n');
}

function buildDocumentGroundedOfflineReply(
  userText: string,
  doc: ParsedDocumentContext,
  turnIndex: number
): string {
  const titleLabel = `《${doc.title}》`;
  const safeSummary = sanitizeNonTocField(doc.summary);
  const safeMechanism = sanitizeNonTocField(doc.coreMechanism);
  const safePitfall = sanitizeNonTocField(doc.commonPitfall);
  const safeExample = sanitizeNonTocField(doc.exampleDialogue);
  const keywords = extractKeyTerms(
    `${doc.title} ${sanitizeNonTocField(doc.mantra)} ${safeSummary} ${safeMechanism}`
  );
  const matchedKeywords = keywords.filter(
    (kw) => kw.length >= 2 && userText.includes(kw)
  );
  const snippet =
    userText.length > 26 ? `${userText.slice(0, 26)}…` : userText;

  const docTip = resolveActionableMantraOrTip(doc);

  if (turnIndex === 0) {
    const hitHint =
      matchedKeywords.length > 0
        ? `你提到了「${matchedKeywords.slice(0, 2).join('、')}」，已经贴近${titleLabel}的核心思路。`
        : `收到你围绕${titleLabel}的想法（“${snippet}”）。`;
    const principleHint = docTip.isMantra
      ? `这一篇的核心口诀是：「${docTip.text}」。`
      : `这一篇的练习要点是：「${docTip.text}」。`;
    const promptNext = safeExample
      ? `接下来试着用自己的话，把${titleLabel}里的要点放进一句具体生活场景里说出来吧。`
      : `你可以试着结合一个自己的真实小场景，再围绕${titleLabel}展开说 1-2 句。`;
    return [hitHint, principleHint, promptNext].filter(Boolean).join('');
  }

  if (turnIndex === 1) {
    const mechanismHint = safeMechanism
      ? `从${titleLabel}的原理来看：${safeMechanism}`
      : safeSummary
        ? `回到${titleLabel}的要点：${safeSummary}`
        : `你刚才围绕${titleLabel}的表达更有画面感了。`;
    const pitfallOrExample = safeExample
      ? `也可以参考这句示范表达来微调语气：${safeExample}`
      : safePitfall
        ? `练习时留意避开常见误区：${safePitfall}`
        : `保持自然停顿，试着用更松弛的一句话收尾。`;
    return `${mechanismHint}${pitfallOrExample}`;
  }

  const mantraClose = docTip.isMantra
    ? `记住${titleLabel}这句口诀：「${docTip.text}」。`
    : `记住这一篇的核心表达要点：「${docTip.text}」。`;
  return `围绕${titleLabel}这几轮练习很扎实！${mantraClose}你可以点击复盘查看本轮本地总结，或继续围绕${titleLabel}换个生活场景再练一句。`;
}

function parseTopicContextFromInstruction(
  systemInstruction: string
): VoiceConversationTopic | null {
  const idMatch = /【当前对聊主题】ID=([a-z_]+)/.exec(systemInstruction)?.[1];
  if (idMatch) {
    const found = VOICE_CONVERSATION_TOPICS.find(
      (topic) => topic.id === (idMatch as VoiceConversationTopicId)
    );
    if (found) return found;
  }
  return null;
}

const OFFLINE_FILLER_REGEX = /(那个|就是说|就是|然后|呃|嗯|啊|其实吧)/g;
const HARSH_TONE_REGEX =
  /(你必须|你应该|你怎么总是|算了|随便你|不想听|别烦我|太差|烦死了|不行吧|不行！)/;
const INTERVIEW_QUESTION_REGEX = /(干嘛|做什么工作|多大|几岁|住哪|有对象吗|工资)/;
const EMPATHY_OR_FEELING_REGEX =
  /(感受|觉得|理解|辛苦|担心|开心|委屈|压力|不容易|感谢|谢谢|抱歉|不好意思)/;
const WORK_STRUCTURE_REGEX = /(结论|重点|首先|第一|目前|进展|下一步|计划|需要)/;
const ADVICE_JUMP_REGEX = /(你应该|赶紧|别想了|没事的|早点|直接重写|想开点)/;

/**
 * 基于用户真实发言的离线微纠偏分析（严格基于真实文本信号，绝不空造虚假评分）。
 */
function buildOfflineCoachingTip(
  userText: string,
  doc: ParsedDocumentContext | null,
  topic: VoiceConversationTopic | null
): string {
  const compact = userText.replace(/\s+/g, '');
  const practiceAnalysis = analyzePracticeUtterance(userText);
  const fillerMatches = compact.match(OFFLINE_FILLER_REGEX);
  const fillerCount = fillerMatches ? fillerMatches.length : 0;

  if (
    practiceAnalysis.blameSignals.length > 0 ||
    practiceAnalysis.commandSignals.length > 0
  ) {
    const flagged = [
      ...practiceAnalysis.blameSignals,
      ...practiceAnalysis.commandSignals,
    ].slice(0, 2);
    return `刚才的「${flagged.join('、')}」容易触发对方防御，建议改用“具体事实 + 我的感受 + 一句小请求”重新表达。`;
  }

  if (fillerCount >= 2) {
    return `刚才出现了 ${fillerCount} 次口头禅，试着用半秒停顿替代语气词，听起来会更笃定从容。`;
  }

  if (HARSH_TONE_REGEX.test(compact)) {
    return '这句语气略显生硬，可以先用“我有点担心/我现在精力不太够”表达自身感受，再温和说明边界。';
  }

  if (compact.length < 6) {
    return '这句偏简短，顺手补一点你的真实感受或现场小细节，比如“我刚看到…感觉挺舒服的”，对方更容易接话。';
  }

  if (INTERVIEW_QUESTION_REGEX.test(compact)) {
    return '避免直接抛出查户口式问题，可以先分享一句自己的观察或小感受，再轻抛话题会更松弛。';
  }

  if (topic?.id === 'gentle_refusal' && !EMPATHY_OR_FEELING_REGEX.test(compact)) {
    return '温和拒绝可以先肯定对方辛苦，再清晰给边界与备选，比如“我知道你很急，不过我今晚排满了，明天上午可以帮你看”。';
  }

  if (topic?.id === 'comfort_empathy' && ADVICE_JUMP_REGEX.test(compact)) {
    return '安慰时别急着给方案或说“没事”，先复述对方的情绪，比如“忙了这么久被打回，换谁都会委屈和心累”。';
  }

  if (topic?.id === 'work_prep' && !WORK_STRUCTURE_REGEX.test(compact)) {
    return '职场汇报可以试试结论先行：先用 1 句说清当前结果，再补 1 个核心进展和下一步需要协调的点。';
  }

  if (doc) {
    const tip = resolveActionableMantraOrTip(doc);
    if (tip.isMantra) {
      return `表达挺自然的，下一句可以试着把《${doc.title}》的口诀「${tip.text}」自然融进对话里。`;
    }
    return `表达挺自然的，下一句可以试着把「${tip.text}」自然融进对话里。`;
  }

  if (topic && topic.id !== 'free_chat') {
    return `这轮接话挺顺畅，可以继续围绕「${topic.shortLabel}」重点留意：${topic.coachingFocus}。`;
  }

  if (!EMPATHY_OR_FEELING_REGEX.test(compact) && !/[？?]/.test(compact)) {
    return '信息很清楚，如果顺带加一句自己的真实感受或把话题轻轻抛给对方，聊天会更有来回感。';
  }

  return '语气和节奏都很自然，句尾留半拍停顿、把接话空间留给对方会更有松弛感。';
}

function buildTopicGroundedOfflineReply(
  userText: string,
  topic: VoiceConversationTopic,
  turnIndex: number
): string {
  const snippet =
    userText.length > 24 ? `${userText.slice(0, 24)}…` : userText;

  switch (topic.id) {
    case 'icebreaker':
      if (turnIndex === 0) {
        return `哈哈听你说到「${snippet}」，感觉你观察得挺细的！我刚才也在留意这边的环境，你平时周末也常参加这种轻松的小活动吗？`;
      }
      return `原来是这样呀，聊起来完全不觉得生疏呢。说到「${snippet}」，我之前也有点类似体验，后来还挺喜欢这种自在节奏的。`;
    case 'dating_coffee':
      if (turnIndex === 0) {
        return `听你提到「${snippet}」挺有意思的，这家店的氛围确实让人一下就放松下来了。你平时挑咖啡馆会更看重安静还是好喝？`;
      }
      return `哈哈这点我挺有共鸣的！感觉和你聊「${snippet}」节奏很舒服，待会喝完还可以顺路去附近逛逛书店。`;
    case 'work_prep':
      if (turnIndex === 0) {
        return `收到，我抓到你刚才关于「${snippet}」的重点了。那目前最需要我这边协助扫清的卡点是什么，预计什么节点能闭环？`;
      }
      return `这个推进思路清晰多了，风险和节奏也交代得很明确。那咱们就按你说的「${snippet}」这个方案先往前推，有变动随时同步我。`;
    case 'gentle_refusal':
      if (turnIndex === 0) {
        return `明白你的意思啦，你把「${snippet}」说得很坦诚，我完全能理解你今晚也不方便。那我自己先赶一版初稿，明天上午再麻烦你帮我把把关？`;
      }
      return `好呀，这样安排两边都踏实，谢谢你这么真诚地跟我商量，那你今晚先安心忙自己的事！`;
    case 'comfort_empathy':
      if (turnIndex === 0) {
        return `听你这么一说，心里真的松了好多……刚才一直觉得自己白费劲了，你提到「${snippet}」的时候我突然觉得被懂了。`;
      }
      return `谢谢你肯安静听我倒苦水，现在情绪平复不少了。明天我再整理下思路，有你刚才那句「${snippet}」陪着踏实多了。`;
    case 'free_chat':
    default:
      return buildNeutralOfflineReply(userText, turnIndex);
  }
}

function buildNeutralOfflineReply(userText: string, turnIndex: number): string {
  const snippet =
    userText.length > 24 ? `${userText.slice(0, 24)}…` : userText;
  if (turnIndex === 0) {
    return `听见你在说「${snippet}」。当前为设备离线语音模式，节奏挺自然的；试着把你最想让对方感受到的核心意思，用更短、更松弛的一句话再说一遍。`;
  }
  if (turnIndex === 1) {
    return `这句「${snippet}」比上一轮更清晰了。开口时可以在句尾刻意停顿半拍，把选择权温和留给对方，你想继续补充下一句，还是现在结束做本地复盘？`;
  }
  return `收到你的练习「${snippet}」！离线模式已完整记录你的真实表达，随时可以点击复盘查看本轮本地总结。`;
}

function createPlatformSpeechAdapter(): DeviceSpeechAdapter {
  return {
    speak: async (text, options) => {
      const ttsOptions = {
        language: options?.language,
        rate: options?.rate,
        pitch: options?.pitch,
        respectAutoSpeak: true,
        ...(options?.requireLocalVoiceOnly !== undefined
          ? { requireLocalVoiceOnly: options.requireLocalVoiceOnly }
          : {}),
      };
      speakCleanChunkedText(
        text,
        ttsOptions as Parameters<typeof speakCleanChunkedText>[1]
      );
    },
    stop: async () => {
      stopCleanSpeech();
    },
  };
}

export class DeviceSpeechVoiceProvider implements VoiceProvider {
  readonly transport = 'device_speech' as const;

  private readonly explicitPresetId?: string;
  private readonly defaultVoiceMode?: VoiceMode;
  private readonly openingPrompt?: string;
  private readonly language: string;
  private readonly explicitRate?: number;
  private readonly offlineCoach: OfflineCoach;
  private readonly speechAdapter: DeviceSpeechAdapter;
  private loadedKnowledge: readonly KnowledgeItem[];
  private knowledgeBase: readonly KnowledgeItem[];
  private bookContext: DeviceSpeechBookContext | null;
  private boundPassage: BoundPracticePassage | null;
  private boundPassageListeners = new Set<
    (passage: BoundPracticePassage | null) => void
  >();
  private scenarioContext: DeviceSpeechScenarioContext | null;
  private bookScopeConfig: DeviceSpeechScopeConfig | null;
  private getKnowledgeBaseFn?: () =>
    | Promise<readonly KnowledgeItem[]>
    | readonly KnowledgeItem[];

  constructor(options: DeviceSpeechVoiceProviderOptions = {}) {
    this.explicitPresetId = options.presetId?.trim() || undefined;
    this.defaultVoiceMode = options.voiceMode;
    this.loadedKnowledge = options.loadedKnowledge ?? [];
    this.knowledgeBase = options.loadedKnowledge ?? [];
    this.bookContext = options.bookContext ?? null;
    this.boundPassage = options.boundPassage ?? null;
    this.scenarioContext =
      options.scenarioRole || options.scenarioPrompt || options.sampleExpression
        ? {
            scenarioRole: options.scenarioRole?.trim() || null,
            scenarioPrompt: options.scenarioPrompt?.trim() || null,
            sampleExpression: options.sampleExpression?.trim() || null,
          }
        : null;
    this.bookScopeConfig = options.bookScopeConfig ?? null;
    this.getKnowledgeBaseFn = options.getKnowledgeBase;
    this.openingPrompt = options.openingPrompt;
    this.language = options.language ?? 'zh-CN';
    this.explicitRate = options.rate;
    this.offlineCoach = options.offlineCoach ?? new LocalOfflineCoach();
    this.speechAdapter =
      options.speechAdapter ?? createPlatformSpeechAdapter();
  }

  /** 由应用层在建连前注入当前会话载入的知识卡，确保离线回复紧扣当前文档 */
  setLoadedKnowledge(items: readonly KnowledgeItem[]): void {
    this.loadedKnowledge = items;
    if (this.knowledgeBase.length === 0 && items.length > 0) {
      this.knowledgeBase = items;
    }
    // 切换文档/书目时同步刷新或清空 bookContext，杜绝切书后继续沿用上一本书名
    if (items.length === 0) {
      this.bookContext = null;
    } else if (this.bookContext) {
      const lead = items[0]!;
      const leadBookTitle = lead.bookTitle?.trim() ?? '';
      if (!leadBookTitle) {
        this.bookContext = null;
      } else if (leadBookTitle !== this.bookContext.bookTitle.trim()) {
        this.bookContext = {
          bookTitle: leadBookTitle,
          chapterTitle: lead.chapterTitle?.trim() || null,
          practiceScenario: null,
          openingPrompt: null,
        };
      }
    }
  }

  /** 由应用层注入指定图书/章节陪练上下文，确保离线首轮与多轮回应包含避坑/示范/溯源/重说闭环 */
  setBookContext(context: DeviceSpeechBookContext | null): void {
    this.bookContext = context;
  }

  /** 由应用层注入完整绑定选段原文（上限 1200 字，绝不截断为 160 字） */
  setBoundPassage(passage: BoundPracticePassage | null): void {
    this.boundPassage = passage;
    for (const listener of this.boundPassageListeners) {
      listener(passage);
    }
  }

  /** 彻底清除当前离线会话绑定的选段原文，立即同步到进行中的会话句柄 */
  clearBoundPassage(): void {
    this.setBoundPassage(null);
  }

  /** 由应用层注入情景角色与提示，确保离线扮演严格贴合该角色与书籍 */
  setScenarioContext(context: DeviceSpeechScenarioContext | null): void {
    this.scenarioContext =
      context &&
      (context.scenarioRole?.trim() ||
        context.scenarioPrompt?.trim() ||
        context.sampleExpression?.trim())
        ? {
            scenarioRole: context.scenarioRole?.trim() || null,
            scenarioPrompt: context.scenarioPrompt?.trim() || null,
            sampleExpression: context.sampleExpression?.trim() || null,
          }
        : null;
  }

  /** 由应用层同步当前书籍/章节严格检索范围（Fail-Closed） */
  setBookScopeConfig(scope: DeviceSpeechScopeConfig | null): void {
    this.bookScopeConfig = scope ? { ...scope } : null;
  }

  /** 读取当前离线语音提供器持有的选段/情景/范围上下文快照（供测试与诊断核验） */
  getActiveContext(): {
    bookContext: DeviceSpeechBookContext | null;
    boundPassage: BoundPracticePassage | null;
    scenarioContext: DeviceSpeechScenarioContext | null;
    bookScopeConfig: DeviceSpeechScopeConfig | null;
  } {
    return {
      bookContext: this.bookContext ? { ...this.bookContext } : null,
      boundPassage: this.boundPassage ? { ...this.boundPassage } : null,
      scenarioContext: this.scenarioContext ? { ...this.scenarioContext } : null,
      bookScopeConfig: this.bookScopeConfig ? { ...this.bookScopeConfig } : null,
    };
  }

  /** 由应用层注入完整本地知识库列表，供离线「全库军师 (kb_rag)」按提问精准检索 */
  setKnowledgeBase(items: readonly KnowledgeItem[]): void {
    this.knowledgeBase = items;
  }

  /** 注入实时查库闭包：会话进行期间新导入的知识卡无需重启会话立即可被检索 */
  setKnowledgeBaseLoader(
    loader:
      | (() => Promise<readonly KnowledgeItem[]> | readonly KnowledgeItem[])
      | undefined
  ): void {
    this.getKnowledgeBaseFn = loader;
  }

  async connect(
    config: VoiceConnectConfig
  ): Promise<DeviceSpeechSessionHandle> {
    let closed = false;
    let userTurnCount = 0;
    let currentSystemInstruction = config.systemInstruction;
    let currentVoiceMode =
      parseVoiceModeFromInstruction(currentSystemInstruction) ??
      this.defaultVoiceMode ??
      null;
    let liveCoachingEnabled = parseLiveCoachingEnabledFromInstruction(
      currentSystemInstruction
    );
    let currentDocContext = parseDocumentContextFromInstruction(
      currentSystemInstruction,
      this.loadedKnowledge
    );
    let currentTopicContext = parseTopicContextFromInstruction(
      currentSystemInstruction
    );
    let currentBookContext =
      this.bookContext ??
      parseBookContextFromInstruction(currentSystemInstruction);
    let currentBoundPassage =
      this.boundPassage ??
      parseBoundPassageFromInstruction(currentSystemInstruction);
    const syncBoundPassage = (nextPassage: BoundPracticePassage | null) => {
      currentBoundPassage = nextPassage;
    };
    this.boundPassageListeners.add(syncBoundPassage);
    let currentScenarioContext =
      this.scenarioContext ??
      parseScenarioContextFromInstruction(currentSystemInstruction);
    const history: DialogueTurn[] = [];

    const speak = async (text: string) => {
      if (closed || !text.trim()) return;
      const requireLocalVoiceOnly = Boolean(
        currentBoundPassage?.localOnly ||
          this.boundPassage?.localOnly ||
          currentDocContext?.localOnly ||
          this.loadedKnowledge.some((k) => k.localOnly === true) ||
          currentBookContext?.localOnly ||
          this.bookContext?.localOnly
      );
      await this.speechAdapter.speak(text, {
        language: this.language,
        ...(this.explicitRate !== undefined ? { rate: this.explicitRate } : {}),
        requireLocalVoiceOnly,
      });
    };

    const submitSpokenText = async (
      userText: string,
      submitOptions?: DeviceSpeechSubmitOptions
    ): Promise<string> => {
      if (closed) return '';
      const trimmed = userText.trim();
      // 严禁在用户输入为空时自动代填假发言
      if (!trimmed) return '';

      const turnIdx = userTurnCount;
      userTurnCount += 1;
      const turnId = `offline-turn-${history.length + 1}`;
      config.onTranscript('user', trimmed);

      let baseReply: string;
      let docContextForTip: ParsedDocumentContext | null = currentDocContext;
      let suppressCoachingTip = false;

      const loadRawKnowledgePool = async (): Promise<readonly KnowledgeItem[]> => {
        if (this.getKnowledgeBaseFn) {
          try {
            return await this.getKnowledgeBaseFn();
          } catch {
            return this.knowledgeBase.length > 0
              ? this.knowledgeBase
              : this.loadedKnowledge;
          }
        }
        return this.knowledgeBase.length > 0
          ? this.knowledgeBase
          : this.loadedKnowledge;
      };

      const utteranceIntent = classifyUserUtteranceIntent(trimmed, {
        forceAskBookQuestion: submitOptions?.forceAskBookQuestion,
      });
      const hasBookOrDocPracticeContext = Boolean(
        currentBoundPassage?.passage?.trim() ||
          (currentScenarioContext &&
            (currentScenarioContext.scenarioRole ||
              currentScenarioContext.scenarioPrompt)) ||
          currentBookContext ||
          currentDocContext ||
          (this.bookScopeConfig && this.bookScopeConfig.bookScope !== 'all')
      );

      if (currentVoiceMode === 'kb_rag') {
        const scopeCheck = filterKnowledgePoolByScope([], this.bookScopeConfig);
        if (scopeCheck.missingTarget) {
          baseReply = '请先选择要围绕练习的书籍或章节，当前处于严格范围模式，暂不跨书检索。';
          docContextForTip = null;
          suppressCoachingTip = true;
        } else {
          const rawPool = await loadRawKnowledgePool();
          const scopedResult = filterKnowledgePoolByScope(
            rawPool,
            this.bookScopeConfig
          );
          const kbPool = scopedResult.items;
          const { matchedCards, missingQuotedTitle } = retrieveKnowledgeForKbRag(
            kbPool,
            trimmed
          );
          baseReply = buildKbRagGroundedOfflineReply(
            trimmed,
            matchedCards,
            missingQuotedTitle,
            this.bookScopeConfig?.bookScope ?? null
          );

          if (matchedCards.length > 0) {
            const primary = matchedCards[0]!;
            docContextForTip = {
              id: primary.id,
              title: primary.title.trim(),
              summary: primary.summary.trim(),
              mantra: primary.mantra.trim(),
              coreMechanism: primary.coreMechanism.trim(),
              commonPitfall: primary.commonPitfall.trim(),
              exampleDialogue: primary.exampleDialogue.trim(),
              mode: 'kb_rag',
              localOnly: primary.localOnly === true,
            };
            try {
              await Promise.resolve(
                config.onToolCall({
                  id: `offline-kb-search-${turnIdx + 1}`,
                  name: 'search_knowledge_base',
                  args: {
                    query: primary.title.trim(),
                    limit: 1,
                  },
                })
              );
            } catch {
              // 忽略离线工具回调异常，确保正常返回回答
            }
          } else {
            docContextForTip = null;
            suppressCoachingTip = true;
          }
        }
      } else if (
        utteranceIntent === 'asking_book_question' &&
        hasBookOrDocPracticeContext
      ) {
        // 先检索后回复：用户明显在向书/节提问时，先按当前严格范围检索核验，未命中绝不假夸或伪造引用！
        const rawPool = await loadRawKnowledgePool();
        const retrieval = retrieveInCurrentScopeForQuestion({
          userText: trimmed,
          rawPool,
          loadedKnowledge: this.loadedKnowledge,
          scopeConfig: this.bookScopeConfig,
          boundPassage: currentBoundPassage,
          fallbackDoc: currentDocContext,
        });
        const questionReply = buildBookQuestionGroundedOfflineReply({
          userText: trimmed,
          retrieval,
          scopeConfig: this.bookScopeConfig,
          boundPassage: currentBoundPassage,
          bookContext: currentBookContext,
          fallbackDoc: currentDocContext,
        });
        baseReply = questionReply.reply;
        suppressCoachingTip = true;
        if (!questionReply.foundInScope) {
          docContextForTip = null;
        }
      } else if (currentBoundPassage?.passage?.trim()) {
        baseReply = buildBoundPassageGroundedOfflineReply(
          trimmed,
          currentBoundPassage,
          currentScenarioContext,
          currentBookContext,
          turnIdx
        );
      } else if (
        currentScenarioContext &&
        (currentScenarioContext.scenarioRole ||
          currentScenarioContext.scenarioPrompt)
      ) {
        const scopedCards = filterKnowledgePoolByScope(
          this.loadedKnowledge,
          this.bookScopeConfig
        ).items;
        baseReply = buildScenarioGroundedOfflineReply(
          trimmed,
          currentScenarioContext,
          currentBookContext,
          scopedCards,
          currentDocContext,
          turnIdx
        );
      } else if (currentBookContext) {
        const scopedCards = filterKnowledgePoolByScope(
          this.loadedKnowledge,
          this.bookScopeConfig
        ).items;
        baseReply = buildBookChapterGroundedOfflineReply(
          trimmed,
          currentBookContext,
          scopedCards,
          currentDocContext,
          turnIdx
        );
      } else if (currentDocContext) {
        baseReply = buildDocumentGroundedOfflineReply(
          trimmed,
          currentDocContext,
          turnIdx
        );
      } else if (this.explicitPresetId) {
        baseReply = await this.offlineCoach.replyRoleplay(
          this.explicitPresetId,
          history,
          trimmed
        );
      } else if (currentTopicContext && currentTopicContext.id !== 'free_chat') {
        baseReply = buildTopicGroundedOfflineReply(
          trimmed,
          currentTopicContext,
          turnIdx
        );
      } else {
        baseReply = buildNeutralOfflineReply(trimmed, turnIdx);
      }

      const reply =
        liveCoachingEnabled && !suppressCoachingTip
          ? `${baseReply}\n[教练提示：${buildOfflineCoachingTip(
              trimmed,
              docContextForTip,
              currentTopicContext
            )}]`
          : baseReply;

      history.push({ turnId, role: 'user', content: trimmed });
      history.push({
        turnId: `${turnId}-reply`,
        role: 'assistant',
        content: baseReply,
      });

      config.onTranscript('assistant', reply);
      const { spokenReply } = splitCoachingTipFromText(reply);
      await speak(spokenReply || baseReply);
      config.onTurnComplete?.();
      return reply;
    };

    const handle: DeviceSpeechSessionHandle = {
      transport: 'device_speech',
      sendAudioChunk: (
        pcm16Base64: string,
        _mimeType?: VoiceAudioMimeType
      ) => {
        if (closed || !pcm16Base64.trim()) return;
        const topicCue = currentBookContext
          ? `已收到你的离线开口练习！当前围绕《${currentBookContext.bookTitle}》${
              currentBookContext.chapterTitle
                ? `· ${currentBookContext.chapterTitle}`
                : ''
            }实战陪练，直接输入或口述你的回应即可。`
          : currentDocContext
            ? `已收到你的离线开口练习！当前为设备离线语音模式，可以围绕《${currentDocContext.title}》输入或口述你的想法。`
            : '已收到你的离线开口练习！当前为设备离线语音模式（零网络外发），可直接输入文字或口述继续练习。';
        config.onTranscript('assistant', topicCue);
        void speak(topicCue);
      },
      sendToolResponse: (_callId: string, _name: string, _result: unknown) => {
        // 设备本地离线模式无远端工具循环，保持幂等空操作
      },
      sendTextTurn: async (
        text: string,
        submitOptions?: DeviceSpeechSubmitOptions
      ) => {
        await submitSpokenText(text, submitOptions);
      },
      commitUtterance: () => {
        // 设备本地离线模式无远端分段上传，保持幂等空操作
      },
      updateContext: (systemInstruction: string) => {
        const trimmed = systemInstruction.trim();
        if (!trimmed) return;
        currentSystemInstruction = trimmed;
        currentVoiceMode =
          parseVoiceModeFromInstruction(currentSystemInstruction) ??
          this.defaultVoiceMode ??
          null;
        liveCoachingEnabled = parseLiveCoachingEnabledFromInstruction(
          currentSystemInstruction
        );
        currentDocContext = parseDocumentContextFromInstruction(
          currentSystemInstruction,
          this.loadedKnowledge
        );
        currentTopicContext = parseTopicContextFromInstruction(
          currentSystemInstruction
        );
        const parsedBound = parseBoundPassageFromInstruction(
          currentSystemInstruction
        );
        currentBoundPassage = parsedBound ?? this.boundPassage;
        const parsedScenario = parseScenarioContextFromInstruction(
          currentSystemInstruction
        );
        currentScenarioContext = parsedScenario ?? this.scenarioContext;
        const parsedBookCtx = parseBookContextFromInstruction(
          currentSystemInstruction
        );
        if (parsedBookCtx) {
          this.bookContext = parsedBookCtx;
          currentBookContext = parsedBookCtx;
        } else if (
          currentVoiceMode === 'free_talk' ||
          currentVoiceMode === 'kb_rag'
        ) {
          // 切换到自由对聊或全库军师时彻底清除旧书上下文
          this.bookContext = null;
          currentBookContext = null;
        } else {
          // 切换文档时按当前实际命中卡片同步覆盖或清空 bookContext，绝不沿用上一本书名
          const matchedCard =
            (currentDocContext?.id
              ? this.loadedKnowledge.find(
                  (c) => c.id.trim() === currentDocContext!.id
                )
              : undefined) ??
            (currentDocContext?.title
              ? this.loadedKnowledge.find(
                  (c) => c.title.trim() === currentDocContext!.title
                )
              : undefined) ??
            this.loadedKnowledge[0];
          const matchedBookTitle = matchedCard?.bookTitle?.trim() ?? '';
          if (matchedBookTitle) {
            currentBookContext = {
              bookTitle: matchedBookTitle,
              chapterTitle: matchedCard?.chapterTitle?.trim() || null,
              practiceScenario: null,
              openingPrompt: null,
            };
            this.bookContext = currentBookContext;
          } else {
            this.bookContext = null;
            currentBookContext = null;
          }
        }
      },
      interrupt: () => {
        void this.speechAdapter.stop();
      },
      close: async () => {
        closed = true;
        this.boundPassageListeners.delete(syncBoundPassage);
        await this.speechAdapter.stop();
        history.length = 0;
      },
      speakText: async (text: string) => {
        if (closed || !text.trim()) return;
        config.onTranscript('assistant', text.trim());
        await speak(text.trim());
      },
      submitSpokenText,
    };

    const fallbackBoundPassageOpening =
      !this.openingPrompt?.trim() &&
      !currentBookContext?.openingPrompt?.trim() &&
      currentBoundPassage?.passage?.trim()
        ? `当前已绑定原文选段：「${currentBoundPassage.passage
            .trim()
            .slice(
              0,
              MAX_BOUND_PASSAGE_INJECTION_LENGTH
            )}」。结合这段原文，直接开口说说你的想法或练习回应。`
        : undefined;
    const effectiveOpeningPrompt =
      this.openingPrompt?.trim() ||
      currentBookContext?.openingPrompt?.trim() ||
      fallbackBoundPassageOpening;
    if (effectiveOpeningPrompt) {
      config.onTranscript('assistant', effectiveOpeningPrompt);
      await speak(effectiveOpeningPrompt);
    }

    return handle;
  }
}
