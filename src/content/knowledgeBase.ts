/**
 * 晴语（LumiTalk）知识库与抽查题库类型定义（内置精读图书已移除）
 *
 * 应用不再随包内置精读图书或固定题库；所有阅读与练习内容均来自用户本地导入或自配书源，
 * 抽查题目由领域引擎基于用户书籍动态生成。
 */

import type { BookCatalogMeta } from '../domain/types';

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

export const FLAGSHIP_BUILTIN_KNOWLEDGE_IDS: readonly string[] = [];

export const BUILTIN_BOOKS: readonly BookCatalogMeta[] = [];

export const BUILTIN_BOOK_MAP: Readonly<Record<string, BookCatalogMeta>> = {};

export const BUILTIN_KNOWLEDGE_BASE: readonly BuiltinKnowledgeItem[] = [];

export const BUILTIN_KNOWLEDGE_MAP: Readonly<Record<string, BuiltinKnowledgeItem>> = {};

export const AI_QUIZ_BANK: readonly QuizBankItem[] = [];
