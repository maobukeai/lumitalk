/**
 * 晴语（LumiTalk）v2.0 文字 AI 教练与离线兜底端口
 * 纯 TypeScript 接口，严禁引入网络/fetch 或 React 实现。
 */

import type { ZodType } from 'zod';
import type {
  AdvisorResult,
  ChatRole,
  DynamicScenarioTurn,
  IsoUtcString,
  RoleplayReview,
} from '../domain/types';

export type LLMMessageRole = 'system' | 'user' | 'assistant';

export interface LLMMessage {
  role: LLMMessageRole;
  content: string;
}

export interface DialogueTurn {
  turnId: string;
  role: ChatRole;
  content: string;
  createdAt?: IsoUtcString;
}

export interface AdvisorKnowledgeSnippet {
  sourceExcerpt?: boolean;
  id: string;
  title: string;
  mantra: string;
  summary: string;
  coreMechanism?: string;
}

export interface AdvisorInput {
  question: string;
  intent?: string;
  /** 用户外发前预览并确认过的脱敏人物摘要快照（未确认时必须为空） */
  confirmedProfileSummary?: string | null;
  /** 本地 KnowledgeEngine 检索命中的知识片段 */
  knowledgeSnippets: AdvisorKnowledgeSnippet[];
}

export type LLMErrorCode =
  | 'UNAUTHORIZED'
  | 'RATE_LIMITED'
  | 'NETWORK_ERROR'
  | 'TIMEOUT'
  | 'INVALID_RESPONSE'
  | 'BAD_REQUEST'
  | 'UNKNOWN';

export interface LLMErrorInfo {
  code: LLMErrorCode;
  message: string;
  statusCode?: number;
  retryable: boolean;
}

export interface LLMGenerateOptions {
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface LLMConnectionTestResult {
  ok: boolean;
  latencyMs: number;
  message: string;
  errorCode?: LLMErrorCode;
}

export interface LLMProvider {
  readonly id: string;
  chat(
    messages: LLMMessage[],
    options?: LLMGenerateOptions
  ): Promise<string>;
  generateStructured<T>(
    messages: LLMMessage[],
    schema: ZodType<T>,
    options?: LLMGenerateOptions
  ): Promise<T>;
  testConnection(options?: {
    timeoutMs?: number;
    signal?: AbortSignal;
  }): Promise<LLMConnectionTestResult>;
}

export interface DynamicScenarioInput {
  scenarioId: string;
  scenarioTitle: string;
  context: string;
  history: DialogueTurn[];
  knowledgeSnippets?: AdvisorKnowledgeSnippet[];
  nextRoundIndex?: number;
}

export interface OfflineCoach {
  replyRoleplay(
    presetId: string,
    history: DialogueTurn[],
    userInput: string
  ): Promise<string>;
  reviewRoleplay(
    presetId: string,
    history: DialogueTurn[]
  ): Promise<RoleplayReview>;
  advise(input: AdvisorInput): Promise<AdvisorResult>;
  generateDynamicScenarioTurn?(
    input: DynamicScenarioInput
  ): Promise<DynamicScenarioTurn>;
}
