/**
 * 晴语（LumiTalk）v2.1 全局 Zustand 状态库（useAppStore）
 *
 * 架构边界：
 * - UI 层只消费 `useAppStore` 的状态与 Action；
 * - Store 仅通过 `AppServices`、`AppRuntime` 与跨平台文档解析/选择器交互，严禁让 `app/` 页面直接接触 `src/infrastructure/`。
 */

import { readingAnchor, type ReadingAnchor } from '../domain/readingAnchor';
import { PreferenceWrites } from './preferenceWrites';
import { create } from 'zustand';
import { matchingCatalogBooks, normalizeBookTitleForCoverMatch } from '../application/catalogBookIndex';
import appConfig from '../../app.json';
import { isUnavailableCuratedSource } from '../content/curatedBookSources';
import {
  clearAllComicAssets,
  deleteComicAssetsForBooks,
} from '../infrastructure/storage/comicAssetStore';
import { getNativePrefsStorage } from '../infrastructure/storage/nativePrefsStorage';
import { clearAllComicWatchData } from '../infrastructure/bookSource/comicWatchHistory';
import { clearDramaFavorites } from '../infrastructure/video/dramaFavorites';
import { clearVideoWatchHistory } from '../infrastructure/video/videoWatchHistory';
import { resetBookHistoryHiddenMap } from '../application/storeMediaHistory';
import {
  adoptComicProgressStore,
  clearComicPageProgress,
  COMIC_PAGE_PROGRESS_STORAGE_KEY,
  comicProgressStoreForRestore,
  exportComicPageProgress,
  parseComicChapterManifest,
  removeComicPageProgress,
} from '../components/reader/comicManifest';
import { clearNoteHighlightStyles, loadNoteHighlightStyles } from '../components/reader/readerVisualPrefs';
import { noteHighlight, type NoteHighlightAppearance } from '../domain/noteHighlight';
import { bumpVoiceEndpointCacheEpoch } from '../infrastructure/voice/geminiVoices';
import {
  checkForGitHubUpdate,
  downloadAndInstallAndroidApk,
  getReleaseAssetForPlatform,
  isNewerVersion,
  openAndroidInstallPermissionSettings,
  openExternalGitHubUrl,
  reopenCachedAndroidApk,
  type ApkDownloadProgress,
  type FileSystemDownloadAdapter,
  type GitHubReleaseInfo,
  type UpdateCheckResult,
} from '../platform/appUpdater';
import { isTauriDesktop } from '../platform/desktopRuntime';
import {
  cancelDesktopWindowsDownload,
  checkDesktopUpdateFallback,
  downloadDesktopWindowsInstaller,
  getDesktopAppVersion,
  launchDesktopWindowsInstaller,
  revealDesktopDownloadedFile,
} from '../platform/desktopUpdater';
import { clearCaption, displayCaption } from './liveCaption';
import { practiceHistory, sessionOverview, textOnlyCall, type ConversationRecord } from '../domain/practiceHistory';
import { DIALOGUE_RESUME_KEY, readDialogue, rememberDialogue, resolveDialogue } from './dialogueResume';
import { distillKnowledgeOffline, sanitizeTextForExternal } from '../domain/knowledgeEngine';
import {
  estimateProsodyFromTranscript,
  findBookImportStatus,
  findImportedCatalogBookIds,
  isRealUserUtterance,
  isRealUserUtteranceText,
  LEGACY_BACKUP_READING_STATE_WARNING,
  previewBackupImportSummary,
  resolveFirstQuizQuestionMeta,
  resolveTodayLocalDate,
  selectKnowledgeItems,
  StaleCoachRequestError,
  type TodayStateSnapshot,
  VoiceLocalOnlyBlockedError,
  type AddCareNoteInput,
  type AllowOnlineReviewOption,
  type AskAboutBookPassageAction,
  type AskAboutBookPassageInput,
  type AskAboutBookPassageResult,
  type BackupImportSummaryPreview,
  type BackupReadingCounts,
  type BookImportStatus,
  type BookSourceListItem,
  type BoundPracticePassage,
  type ChannelDiagnostics,
  type CommitDocumentImportInput,
  type CommitDocumentImportResult,
  type CompleteScenarioAttemptInput,
  type CreateCareProfileInput,
  type CrossBookPassageMatch,
  type DistillSingleChapterInput,
  type DistillSingleChapterResult,
  type DownloadBookForPreviewResult,
  type ExportBackupResult,
  type FinishRoleplaySessionResult,
  type FetchAvailableModelsResult,
  type FirstQuizQuestionMeta,
  type GenerateDynamicScenarioTurnInput,
  type GenerateDynamicScenarioTurnResult,
  type GetQuizQuestionInput,
  type ImportBackupResult,
  type ImportKnowledgeNoteInput,
  type ImportKnowledgeNoteResult,
  type ListAvailableModelsInput,
  type OnlineReviewPreview,
  type PreviewDocumentImportInput,
  type PreviewDocumentImportResult,
  type RequestAdvisorReplyResult,
  type RewardSettlement,
  type SaveBookSourceInput,
  type SaveEndpointAndKeyInput,
  type SaveEndpointAndKeyResult,
  type SaveVoiceEndpointConfigInput,
  type SaveVoiceEndpointConfigResult,
  type SendRoleplayMessageResult,
  type SetBookLocalOnlyResult,
  type SubmitKnowledgeQuizInput,
  type SubmitKnowledgeQuizResult,
  type SubmitThoughtRecordInput,
  type SwitchEndpointModelInput,
  type SwitchEndpointModelResult,
  type SwitchSessionDocumentResult,
  type SwitchVoiceModeResult,
  type TestBookSourceConnectionInput,
  type TestEndpointConnectionInput,
  type TurnGroundingCitation,
  type TurnGroundingSnapshot,
  type TurnGroundingStatus,
  type UpdateCareProfilePatch,
  type VoiceBookScope,
  type VoiceToolExecutionResult,
  type VoiceTranscriptAudioMeta,
} from '../application';
import { extractErrorMessage } from '../application/helpers';
import {
  getAppRuntime,
  type AppRuntime,
  type AppRuntimeServices,
} from '../bootstrap';
import {
  DIALOGUE_SCENARIOS,
  firstBookExercise,
  getScenariosForBook,
  getScenariosForCategory,
  pickNextScenarioForBook,
  rankBooksByInterests,
  USER_INTEREST_IDS,
  USER_INTEREST_OPTIONS,
  type DialogueScenarioDifficulty,
  type DialogueScenarioTemplate,
  type UserInterestId,
  type UserInterestOption,
} from '../content/dialogueScenarios';
import { BUILTIN_BOOKS } from '../content/knowledgeBase';
import {
  buildBookShelf,
  updateBookReadingProgress,
  computeLibraryStats,
  isCustomCheckinTaskDueOnDate,
  LIBRARY_TOPICS,
  bookOwnerId,
  shelfGroupId,
  resolveContinueLearning,
  type BookChapterSummary,
  type BookPrivacyScope,
  type BookReadingProgressEntry,
  type BookReadingProgressMap,
  type BookShelfItem,
  type ContinueLearningState,
  type EnhancedBookChapterSummary,
  type EnhancedBookShelfItem,
  type LibraryStats,
} from '../domain';
import { getCardNonWhitespaceBodyLength, isBoilerplateContentCard } from '../domain/bookMatter';
import { resolveBookCategoryLabel } from '../domain/libraryEngine';
import { readingPracticeText } from '../domain/readingText';
import {
  buildProfileDraft,
  type ProfileDraftField,
} from '../domain/careEngine';
import type { StreakSummary } from '../domain/growthEngine';
import {
  resolvePrimaryQuizTypeForCard,
  type DynamicQuizMode,
  type DynamicQuizQuestion,
  type PrimaryQuizTypeDescriptor,
} from '../domain/knowledgeEngine';
import {
  isRealtimeVoiceTransport,
  OPENAI_REALTIME_TRANSPORT,
  DEFAULT_UI_DENSITY,
  DEFAULT_UI_PRESET,
  DEFAULT_UI_THEME,
  DEFAULT_VOICE_ORB_STYLE,
  type UiAppearance,
  type UiDensityMode,
  type UiThemeMode,
  DIMENSION_META,
  READER_FONT_FAMILY_PRESETS,
  READER_LINE_HEIGHT_PRESETS,
  type AdvisorResult,
  type BackupBookReadingProgress,
  type BackupFavoriteReplyItem,
  type BackupReaderPreferences,
  type BackupReadingNoteItem,
  type BackupReadingState,
  type BackupSnapshot,
  type BookSourceAuthType,
  type BookSourceBookItem,
  type BookSourceCatalog,
  type BookSourceCategory,
  type BookSourceConfig,
  type BookSourceCoversIndex,
  type BookSourceFormat,
  type BookSourceTestResult,
  type CareNote,
  type CareProfile,
  type CheckinTaskSlot,
  type CoachMessage,
  type CoachSession,
  type CurriculumProgress,
  type CustomCheckinSchedule,
  type CustomCheckinTask,
  type DailyCheckin,
  type DailyStudyRecommendation,
  type Dimension,
  type DimensionXpTotals,
  type EndpointConfig,
  type KnowledgeItem,
  type LocalDateString,
  type MicroAction,
  type MoodScore,
  type ProsodyMetrics,
  type RadarScores,
  type ReaderFontFamilyPreset,
  type ReaderLineHeightPreset,
  type RoleplayReview,
  type ThoughtRecord,
  type UpcomingDateReminder,
  type VoiceAudioMimeType,
  type VoiceConversationTopicId,
  type VoiceMode,
  type VoiceOrbStyle,
  type VoicePreferences,
  type VoiceSession,
  type VoiceTranscriptEntry,
  type VoiceTransport,
} from '../domain/types';
import {
  BackupFavoriteReplyItemSchema,
  BackupWebnovelDirectorySchema,
  CustomCheckinTaskSchema,
  isPersonalCoverUri,
  isSafeBookCoverUri,
  KnowledgeItemSchema,
  UiDensityModeSchema,
  UiPresetSchema,
  UiIconSchema,
  UiThemeModeSchema,
  VoiceOrbStylePreferenceSchema,
} from '../domain/schemas';
import { DEFAULT_FEATURED_LIVE_VOICE } from '../content/voicePalette';
import {
  DEFAULT_GEMINI_LIVE_VOICE,
  DEFAULT_TTS_RATE,
  DEFAULT_VOICE_SAMPLE_TEXT,
  normalizeTtsRate,
} from '../domain/speechFormatting';
import {
  buildWeeklyGrowthReport,
  resolveVoiceRoutingDecision,
  splitCoachingTipFromText,
  type SpeakingTrendSummary,
  type WeeklyGrowthReport,
} from '../domain/voiceSessionEngine';
import type { TextDelivery } from '../application/textReference';
import { initialLearningSnapshot } from '../application/seedService';
import { clearLearningCache } from '../platform/clearLearningCache';
import { comicBackupWarning } from '../infrastructure/backup/comicBackup';
import { mediaDownloads } from '../infrastructure/offline/queue';
import {
  parseAndValidateBackup,
  validateBackupPayload,
  type BackupValidationResult,
} from '../infrastructure/backup/backupSerializer';
import {
  buildBookSourceCatalogScopeFingerprint,
  resolveBookCoverUrl,
  sanitizeBookSourceErrorMessage,
} from '../infrastructure/bookSource';
import { getDefaultBookSourceFetch } from '../infrastructure/bookSource/bookSourceClient';
import {
  buildMainlandNovelContinuationTrailer,
  downloadMainlandNovelChapterBatch,
  fetchMainlandNovelFullDirectory,
  isMainlandNovelBookUrl,
  MAINLAND_NOVEL_IMPORT_CHAPTER_LIMIT,
  parseMainlandNovelContinuationHint,
  stripMainlandNovelTrailer,
  supportsMainlandNovelContinuation,
  type MainlandNovelChapterBatchResult,
  type MainlandNovelFullDirectory,
} from '../infrastructure/bookSource/mainlandNovelSources';
import {
  collectLoadedWebnovelChapterIndexes,
  type WebnovelDirectory,
} from '../domain/webnovelDirectory';
import { isComicProtocol } from '../domain/storeCurator';
import {
  parseDocument,
  splitDocumentTextIntoChapters,
  type ParsedDocumentChapter,
  type ParsedDocumentResult,
  type SupportedDocumentFormat,
} from '../infrastructure/documents/documentParser';
import {
  createBrowserLocalStorage,
  createMemoryKeyValueStorage,
  DEFAULT_CALL_AUDIO_KEY,
  DEFAULT_VOICE_PRIVACY_KEY,
  type KeyValueStorage,
} from '../infrastructure/storage/secretStore';
import {
  mergeStreamingTranscriptText,
  VoiceConnectAbortedError,
} from '../infrastructure/voice/geminiLiveVoiceProvider';
import {
  buildPcmWavDataUri,
  MAX_PCM_CONCAT_BYTES,
  PCM_INPUT_SAMPLE_RATE,
  PCM_OUTPUT_SAMPLE_RATE,
  type AudioCaptureHandle,
  type PreparedLiveCapture,
} from '../infrastructure/voice/webAudioBridge';
import { liveMeter, rememberPcm } from '../infrastructure/voice/liveMeter';
import { pickDocument } from '../platform/filePicker';
import {
  setRuntimeSpeechPreferences,
  speakCleanChunkedText,
  stopCleanSpeech,
} from '../platform/ttsEngine';
import {
  getSpeechRecognitionCapability,
  voiceClipRecorder,
  type RecordedVoiceClip,
  type SpeechRecognitionCapability,
  type SpeechRecognitionCapabilityMode,
} from '../platform/voiceClipRecorder';
import type {
  AdvisorKnowledgeSnippet,
  LLMConnectionTestResult,
} from '../ports/coach';
import type { KnowledgeListFilter } from '../ports/repository';
import type { VoiceSessionHandle } from '../ports/voiceProvider';
import {
  GOOD_THING_MAX_LENGTH,
  ROLEPLAY_MESSAGE_MAX_LENGTH,
  THOUGHT_FIELD_LABELS,
  THOUGHT_FIELD_MAX_LENGTH,
  toChineseGoodThingsErrorMessage,
  toChineseThoughtErrorMessage,
  validateGoodThingsInput,
  validateRoleplayMessageInput,
  validateThoughtRecordInput,
  type GoodThingsValidationFailure,
  type GoodThingsValidationResult,
  type GoodThingsValidationSuccess,
  type RoleplayMessageValidationFailure,
  type RoleplayMessageValidationResult,
  type RoleplayMessageValidationSuccess,
  type ThoughtFieldKey,
  type ThoughtRecordValidationFailure,
  type ThoughtRecordValidationResult,
  type ThoughtRecordValidationSuccess,
} from './storeInputValidation';
import {
  buildTrimmedUserPcmWavDataUri,
  trimLeadingTrailingSilencePcm16,
  type SilenceTrimOptions,
  type TrimPcmSilenceResult,
} from './pcmSilenceTrim';

// 拆分出去的纯函数模块，保持原有公开导出不变
export {
  GOOD_THING_MAX_LENGTH,
  ROLEPLAY_MESSAGE_MAX_LENGTH,
  THOUGHT_FIELD_LABELS,
  THOUGHT_FIELD_MAX_LENGTH,
  trimLeadingTrailingSilencePcm16,
  validateGoodThingsInput,
  validateRoleplayMessageInput,
  validateThoughtRecordInput,
};
export type {
  GoodThingsValidationFailure,
  GoodThingsValidationResult,
  GoodThingsValidationSuccess,
  RoleplayMessageValidationFailure,
  RoleplayMessageValidationResult,
  RoleplayMessageValidationSuccess,
  SilenceTrimOptions,
  ThoughtFieldKey,
  ThoughtRecordValidationFailure,
  ThoughtRecordValidationResult,
  ThoughtRecordValidationSuccess,
  TrimPcmSilenceResult,
};

export type ToastType = 'info' | 'success' | 'warning' | 'error';

export interface ToastMessage {
  id: number;
  type: ToastType;
  message: string;
}

export type VoiceLiveStatus =
  | 'idle'
  | 'connecting'
  | 'listening'
  | 'speaking'
  | 'error';

export interface StartVoiceSessionOptions {
  resumeAfter?: InterruptedVoiceSessionSnapshot;
  voiceMode?: VoiceMode;
  loadedKnowledgeIds?: string[];
  /** 指定聚焦练习的卡片/小节 ID（长章选第 2 节时确保置顶聚焦） */
  cardId?: string | null;
  /** 指定聚焦练习的卡片/小节 ID（与 cardId 等价，优先级高于 loadedKnowledgeIds[0]） */
  focusKnowledgeId?: string | null;
  /** 指定陪练的图书 ID（可选，如 'book-nvc'） */
  bookId?: string | null;
  /** 指定陪练的图书书名（可选，如 '非暴力沟通'） */
  bookTitle?: string | null;
  /** 指定陪练的章节 ID（可选，如 'book-nvc-ch-1'） */
  chapterId?: string | null;
  /** 指定陪练的章节标题（可选） */
  chapterTitle?: string | null;
  /** 语音知识库检索范围（按书/章启动默认 'book_only'，全库军师默认 'all'） */
  bookScope?: VoiceBookScope;
  /** v5.0 统一选段绑定（透传给 voice.startVoiceCoachSession） */
  boundPassage?: BoundPracticePassage | null;
  /** v5.0 情景对话角色与开场提示 */
  scenarioRole?: string | null;
  scenarioPrompt?: string | null;
  transport?: VoiceTransport;
  /** 真实生活对聊主题 ID（默认使用当前 Store 的 voiceTopicId） */
  topicId?: VoiceConversationTopicId;
  /** 是否开启边聊边指正实时纠偏提示（默认使用当前 Store 的 voiceLiveCoachingEnabled） */
  enableLiveCoachingTips?: boolean;
  /** 是否在支持麦克风的通道中自动启动采集（默认 false，由语音页面显式开启） */
  enableMicrophone?: boolean;
  /** 演示体验模式（不计入成长 XP，不生成虚假评分与复盘） */
  isDemo?: boolean;
}

export interface PreviewVoicePreferenceSampleOptions {
  voiceId?: string | null;
  rate?: number;
  text?: string;
}

export interface StartHoldToSpeakOptions {
  voiceMode?: VoiceMode;
  loadedKnowledgeIds?: string[];
  /** 指定聚焦练习的卡片/小节 ID */
  cardId?: string | null;
  /** 指定聚焦练习的卡片/小节 ID */
  focusKnowledgeId?: string | null;
  bookId?: string | null;
  bookTitle?: string | null;
  chapterId?: string | null;
  chapterTitle?: string | null;
  bookScope?: VoiceBookScope;
  boundPassage?: BoundPracticePassage | null;
  scenarioRole?: string | null;
  scenarioPrompt?: string | null;
  transport?: VoiceTransport;
  topicId?: VoiceConversationTopicId;
  enableLiveCoachingTips?: boolean;
  isDemo?: boolean;
}

export interface StartBookChapterVoicePracticeInput {
  bookId: string;
  bookTitle?: string | null;
  chapterId?: string | null;
  chapterTitle?: string | null;
  cardId?: string | null;
  focusKnowledgeId?: string | null;
  loadedKnowledgeIds?: string[];
  bookScope?: VoiceBookScope;
  boundPassage?: BoundPracticePassage | null;
  scenarioRole?: string | null;
  scenarioPrompt?: string | null;
  voiceMode?: VoiceMode;
  transport?: VoiceTransport;
  topicId?: VoiceConversationTopicId;
  enableLiveCoachingTips?: boolean;
  enableMicrophone?: boolean;
  isDemo?: boolean;
}

/** v5.0 原子书籍/章节/节范围目标（切到全库模式时保留，便于无损切回） */
export interface ScopedBookTarget {
  bookId: string;
  bookTitle: string;
  chapterId: string | null;
  chapterTitle: string | null;
  cardId: string | null;
  /** v5.5 可选书源原始分类 ID（如 '08-investing'），用于透传给场景匹配 */
  categoryId?: string | null;
}

/** v5.1/v5.3 原子切换对话目标可选参数（支持同时绑定阅读器选段与原子锁定预告场景） */
export interface SelectDialogueBookTargetOptions {
  boundPassage?: BoundPracticePassage | null;
  preferredScenario?: DialogueScenarioTemplate | null;
}

/** v5.1 书源统一导入入参（「加入书架」与「用这本对话」100% 唯一入口） */
export interface ImportBookFromBookSourceInput {
  sourceId: string;
  book: BookSourceBookItem;
  localOnly?: boolean;
}

/** v5.1 书源统一导入结果 */
export interface ImportBookFromBookSourceResult {
  ok: boolean;
  bookId?: string;
  bookTitle?: string;
  chapterCount?: number;
  sectionCount?: number;
  alreadyImported?: boolean;
  message?: string;
}

/** v5.2 旧版书城书籍结构偏差升级提示 */
export interface BookStructureUpgradeHint {
  needsUpgrade: boolean;
  existingBookId?: string;
  existingChapters: number;
  existingSections: number;
  catalogChapters: number;
}

/** v5.5 诚实多书签/已读/批注升级恢复清单 */
export interface UpgradeBookRecoverySummary {
  exactMatchedBookmarks: number;
  fallbackMergedBookmarks: number;
  exactMatchedCompleted: number;
  fallbackMergedCompleted: number;
  preservedNotes: number;
  unmatchedTitles: string[];
}

/** v5.2/v5.3/v5.5 书源原书结构无损升级结果 */
export interface UpgradeImportedBookStructureResult {
  ok: boolean;
  bookId?: string;
  preservedNotes: number;
  preservedBookmarks?: number;
  recoverySummary?: UpgradeBookRecoverySummary;
  message?: string;
}

/** v5.5 文字直发可选参数（支持 UI「问原文」快捷开关强制按向书本提问处理） */
export interface SendVoiceTextOptions {
  forceAskBookQuestion?: boolean;
}

/** v5.0/v5.1 UI 转写条（携带每轮独立 turnId 与逐轮独立引用的 turnGrounding 快照） */
export interface VoiceTranscriptItem extends VoiceTranscriptEntry {
  turnId?: string;
  turnGrounding?: TurnGroundingSnapshot | null;
}

/** v4.1 内存短期选段传递对象（「用这段练一句」，严禁写入 URL 或持久化存储） */
export interface PendingPracticePassage {
  passage: string;
  bookId: string | null;
  bookTitle: string | null;
  chapterId: string | null;
  chapterTitle: string | null;
  cardId: string | null;
  localOnly: boolean;
  createdAt: string;
}

export interface StopVoiceSessionOptions {
  /** 可选指定已有会话 ID（用于对已结束的离线会话执行显式确认后的在线复盘） */
  sessionId?: string;
  prosody?: ProsodyMetrics | null;
  preferOfflineReview?: boolean;
  /** 离线会话若需发起在线 AI 复盘，必须显式确认目标端点 ID */
  allowOnlineReview?: AllowOnlineReviewOption;
}

export interface FinishVoiceSessionStoreResult {
  session: VoiceSession;
  review: RoleplayReview | null;
  xpEarned: number;
  reward: RewardSettlement;
  usedOfflineFallback: boolean;
  fallbackReason?: string;
}

export type VoicePracticeMode = VoiceMode;

function voiceDestination(endpoint: EndpointConfig | null): string | undefined {
  if (!endpoint) return;
  return JSON.stringify([endpoint.id, endpoint.baseUrl, endpoint.wsBaseUrl ?? '']);
}

export interface InterruptedVoiceSessionSnapshot {
  /** 只在内存中检查地址一致性，绝不向另一个服务重发上一通的内容。 */
  destination?: string;
  transport?: VoiceTransport;
  endpointId?: string | null;
  bookScope?: VoiceBookScope;
  scenarioRole?: string | null;
  scenarioPrompt?: string | null;
  wasVoiceCall?: boolean;
  boundPassage?: BoundPracticePassage | null;
  sessionId: string;
  mode: VoicePracticeMode;
  kbId: string | null;
  topicId: string | null;
  bookId?: string | null;
  bookTitle?: string | null;
  chapterId?: string | null;
  chapterTitle?: string | null;
  transcript: VoiceTranscriptEntry[];
  durationSec: number;
  reason: string;
  interruptedAt: string;
}

export type DailyIntensityLevel = '1min' | '3min' | '10min';

export type FavoriteReplySource = 'voice' | 'advisor' | 'roleplay';

export interface FavoriteReplyItem {
  id: string;
  source: FavoriteReplySource;
  topicLabel: string;
  text: string;
  savedAt: string;
  cardId?: string;
  rawExcerpt?: string;
}

export type ToggleFavoriteReplyInput = Omit<
  FavoriteReplyItem,
  'id' | 'savedAt'
> & {
  id?: string;
  savedAt?: string;
};

export interface PersistedBookReadingProgress {
  bookId: string;
  cardId: string;
  chapterIndex: number;
  chapterTitle: string;
  scrollOffset: number;
  listeningParagraph?: number;
  readingAnchor?: ReadingAnchor;
  completedCardIds: string[];
  bookmarkedCardIds: string[];
  updatedAt: string;
}

/** 从 0 开始的节内朗读位置。没有进度时省略，兼容已有的本地数据和备份。 */
function listeningPosition(value: unknown): { listeningParagraph?: number } {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= 100_000
    ? { listeningParagraph: value } : {};
}

export interface SaveBookReadingPositionInput {
  bookId: string;
  cardId: string;
  chapterIndex: number;
  chapterTitle: string;
  scrollOffset?: number;
  listeningParagraph?: number;
  readingAnchor?: ReadingAnchor;
  markRead?: boolean;
}

export interface ReadingNoteItem {
  highlight?: NoteHighlightAppearance;
  id: string;
  bookId: string;
  bookTitle: string;
  chapterIndex: number;
  chapterTitle: string;
  cardId: string;
  passage: string;
  note: string;
  createdAt: string;
}

export type BookSourceDownloadStage =
  | 'idle'
  | 'catalog'
  | 'downloading'
  | 'verifying'
  | 'ready'
  | 'error';

export type BookSourceSummary = BookSourceListItem;

export interface BookSourceCatalogEntry {
  catalog: BookSourceCatalog;
  fetchedAt: string;
  fromCache: boolean;
  warning?: string;
}

interface BookSourceCatalogStatus {
  preview?: BookSourceCatalogEntry;
  loading: boolean;
  loadingMore: boolean;
  error: string | null;
}

interface BookSourceCatalogPage {
  catalog: BookSourceCatalog;
  addedCount: number;
  hasMore: boolean;
}

export interface BookDownloadProgressState {
  sourceId: string;
  bookId: string;
  title: string;
  format?: BookSourceFormat;
  loadedBytes: number;
  totalBytes: number | null;
  ratio: number | null;
  unit?: 'bytes' | 'chapters';
  stage?: BookSourceDownloadStage;
}

export interface WebnovelContinuationInfo {
  sourceUrl: string;
  loadedChapters: number;
  totalChapters: number | null;
  hasMore: boolean;
}

export interface LoadMoreWebnovelChaptersResult {
  ok: boolean;
  addedChapters: number;
  loadedChapters: number;
  totalChapters: number | null;
  hasMoreChapters: boolean;
  firstAddedCardId?: string;
  message?: string;
}

export type DownloadBookFromSourceResult = DownloadBookForPreviewResult & {
  parsed: ParsedDocumentResult;
};

export {
  BUILTIN_BOOKS,
  DIALOGUE_SCENARIOS,
  getScenariosForBook,
  getScenariosForCategory,
  getSpeechRecognitionCapability,
  LEGACY_BACKUP_READING_STATE_WARNING,
  LIBRARY_TOPICS,
  pickNextScenarioForBook,
  previewBackupImportSummary,
  rankBooksByInterests,
  READER_FONT_FAMILY_PRESETS,
  READER_LINE_HEIGHT_PRESETS,
  resolveBookCoverUrl,
  resolveFirstQuizQuestionMeta,
  resolvePrimaryQuizTypeForCard,
  USER_INTEREST_IDS,
  USER_INTEREST_OPTIONS,
  VoiceLocalOnlyBlockedError,
};
export type {
  AskAboutBookPassageAction,
  AskAboutBookPassageInput,
  AskAboutBookPassageResult,
  BackupImportSummaryPreview,
  BackupReaderPreferences,
  BackupReadingCounts,
  BackupReadingState,
  BackupValidationResult,
  BookChapterSummary,
  BookImportStatus,
  BookPrivacyScope,
  BookReadingProgressEntry,
  BookReadingProgressMap,
  BookShelfItem,
  BookSourceAuthType,
  BookSourceBookItem,
  BookSourceCatalog,
  BookSourceCategory,
  BookSourceConfig,
  BookSourceCoversIndex,
  BookSourceFormat,
  BookSourceTestResult,
  BoundPracticePassage,
  ContinueLearningState,
  CrossBookPassageMatch,
  DialogueScenarioDifficulty,
  DialogueScenarioTemplate,
  DistillSingleChapterInput,
  DistillSingleChapterResult,
  DownloadBookForPreviewResult,
  EnhancedBookChapterSummary,
  EnhancedBookShelfItem,
  FirstQuizQuestionMeta,
  LibraryStats,
  ParsedDocumentChapter,
  ParsedDocumentResult,
  PrimaryQuizTypeDescriptor,
  ReaderFontFamilyPreset,
  ReaderLineHeightPreset,
  SaveBookSourceInput,
  SpeechRecognitionCapability,
  SpeechRecognitionCapabilityMode,
  TestBookSourceConnectionInput,
  TurnGroundingCitation,
  TurnGroundingSnapshot,
  TurnGroundingStatus,
  UserInterestId,
  UserInterestOption,
  VoiceBookScope,
  VoiceOrbStyle,
  WeeklyGrowthReport,
};

export interface PickedParsedDocument {
  fileName: string;
  title: string;
  rawText: string;
  warning?: string;
  warnings: string[];
  format: SupportedDocumentFormat;
  charCount: number;
  bookTitle?: string;
  bookAuthor?: string;
  bookCoverUri?: string | null;
  totalRealChapters?: number;
  chapters?: ParsedDocumentChapter[];
  isTruncated?: boolean;
  truncatedPages?: number[];
  usedFallbackStreamScan?: boolean;
  requiresLocalReview?: boolean;
}

export type PickAndParseDocumentResult =
  | ({ status: 'picked' } & PickedParsedDocument)
  | { status: 'cancelled' }
  | { status: 'unsupported_format'; fileName: string; message: string }
  | { status: 'unavailable'; message: string };

export interface CommitDocumentImportStoreResult
  extends CommitDocumentImportResult {
  /** 本次导入归属的用户图书 ID（便于 UI 一键跳入图书详情页） */
  bookId: string | null;
}

export interface ImportKnowledgeNoteStoreResult
  extends ImportKnowledgeNoteResult {
  /** 所属用户图书 ID（零散笔记为 null） */
  bookId: string | null;
}

export interface GetDynamicQuizQuestionParams extends GetQuizQuestionInput {
  /** 可选传入动态题 ID（dyn:...）以还原对应题型与轮次 */
  quizId?: string;
}

export interface DeleteBookFromShelfOptions {
  /** 是否同时删除该书关联的划线笔记（默认 true） */
  deleteNotes?: boolean;
}

export interface DeleteBookFromShelfResult {
  bookId: string;
  deletedCardCount: number;
  deletedNoteCount: number;
}

export interface DeleteBooksFromShelfResult {
  bookIds: string[];
  deletedBookCount: number;
  deletedCardCount: number;
  deletedNoteCount: number;
}

export interface AppStoreState {
  // ---- 初始化与全局 ----
  initialized: boolean;
  loading: boolean;
  error: string | null;
  todayDate: LocalDateString;
  lastLoadedDate: LocalDateString;
  /** 备份恢复 / 重置数据集时递增的纪元号，供 UI 清理旧缓存状态 */
  datasetEpoch: number;

  // ---- 今日打卡与成长雷达 ----
  todayCheckin: DailyCheckin | null;
  recommendedAction: MicroAction | null;
  xpTotals: DimensionXpTotals;
  radarScores: RadarScores;
  streak: StreakSummary;
  recentThoughts: ThoughtRecord[];
  dailyStudyQueue: DailyStudyRecommendation[];
  studyShuffleSeed: number;
  previousHeroLessonId: string | null;
  dailyIntensity: DailyIntensityLevel;
  weeklyGrowthReport: WeeklyGrowthReport | null;
  favoriteReplies: FavoriteReplyItem[];
  goodThingsError: string | null;
  goodThingsFieldError: {
    itemIndex?: number;
    excessChars?: number;
    message: string;
  } | null;
  upcomingReminders: UpcomingDateReminder[];
  /** 用户自定义每日/工作日/一次性打卡清单 */
  customCheckinTasks: CustomCheckinTask[];

  // ---- 个人知识库与情景闯关 ----
  knowledgeItems: KnowledgeItem[];
  bookShelf: EnhancedBookShelfItem[];
  continueLearning: ContinueLearningState | null;
  libraryStats: LibraryStats;
  lastStudiedCardId: string | null;
  /** v4.0 持久化阅读位置、书签与已读节数（与答题掌握度彻底拆分） */
  readingProgressByBook: Record<string, PersistedBookReadingProgress>;
  /** v5.10 在线 TXT 网文完整章节目录（只存元数据，正文按批懒加载） */
  webnovelDirectoriesByBookId: Record<string, WebnovelDirectory>;
  /** v4.0 持久化阅读器排版偏好与个人中心开关 */
  readerFontSize: number;
  readerNightMode: boolean;
  showGrowthWidgets: boolean;
  voiceOrbStyle: VoiceOrbStyle;
  uiPreset: UiAppearance['uiPreset'];
  uiIcon: UiAppearance['uiIcon'];
  uiTheme: UiThemeMode;
  uiDensity: UiDensityMode;
  /** v4.1 持久化阅读器行距与字体预设 */
  readerLineHeight: ReaderLineHeightPreset;
  readerFontFamily: ReaderFontFamilyPreset;
  /** v4.0 持久化读书笔记 */
  readingNotes: ReadingNoteItem[];
  /** v4.1 内存短期选段传递（「用这段练一句」，严禁持久化或写入 URL） */
  pendingPracticePassage: PendingPracticePassage | null;
  /** v5.0 全通道统一选段绑定（语音/按住说话/文字首轮/失败重试统一读取） */
  activePracticePassage: BoundPracticePassage | null;
  /** v5.0 用户 7 大兴趣偏好（持久化并随备份恢复，仅影响推荐排序，绝不改动当前对话书） */
  userInterests: UserInterestId[];
  /** v5.0 用户是否已完成或跳过兴趣引导 */
  hasCompletedInterestOnboarding: boolean;
  /** v5.0 书籍真实封面 URI 映射（bookId -> safe coverUri，持久化并随备份恢复） */
  bookCoversByBookId: Record<string, string>;
  personalCoversByBookId: Record<string, string>;
  /** v5.5 书籍原始书源分类 ID 映射（bookId -> categoryId，如 '08-investing'，持久化保留书源精确分类） */
  bookCategoriesByBookId: Record<string, string>;
  /** v5.0 书源封面索引缓存（sourceId -> covers.json） */
  bookSourceCoversBySourceId: Record<string, BookSourceCoversIndex | null>;
  /** v5.2 私有鉴权书源封面内存 Data URL 缓存（`${sourceId}:${book.id}` -> safe data URI，绝不持久化到备份） */
  privateBookCoverDataUris: Record<string, string>;

  // ---- GitHub 自动更新与版本提醒 ----
  appRuntimeVersion: string | null;
  autoCheckUpdates: boolean;
  ignoredUpdateVersion: string | null;
  lastUpdateCheckedAt: string | null;
  updateCheckStatus: 'idle' | 'checking' | 'available' | 'up_to_date' | 'no_release' | 'error';
  updateRelease: GitHubReleaseInfo | null;
  updateErrorMessage: string | null;
  updatePromptVisible: boolean;
  updateDownloadStatus:
    | 'idle'
    | 'downloading'
    | 'downloaded'
    | 'permission_required'
    | 'installing'
    | 'error';
  updateDownloadProgress: ApkDownloadProgress | null;
  updateDownloadError: string | null;
  updateDownloadedFileName: string | null;
  updateDownloadedFilePath: string | null;
  updateChecksumVerified: boolean;
  knowledgeFilter: KnowledgeListFilter;
  knowledgeQuery: string;
  selectedKnowledgeId: string | null;
  curriculumProgress: CurriculumProgress[];
  lastQuizResult: SubmitKnowledgeQuizResult | null;

  // ---- 开口实时语音状态 ----
  voiceScreenFocused: boolean;
  voiceQuietTextMode: boolean;
  voiceCapturePaused: boolean;
  voiceBookScope: VoiceBookScope;
  /** v5.0 最近一次明确选中的书/章/节目标（切至全库模式 all 时绝不清空，切回限当前书时原子恢复） */
  lastScopedBookTarget: ScopedBookTarget | null;
  /** v5.0 当前情景对话场景与最近轮换记录（换场景不换书） */
  activeDialogueScenario: DialogueScenarioTemplate | null;
  recentDialogueScenarioIds: string[];
  /** v5.10 按章节生成的定制口语场景本机缓存（key = bookId::ch::chapterId） */
  chapterScenariosCache: Record<string, DialogueScenarioTemplate[]>;
  /** v5.10 是否正在按当前章节正文生成定制口语场景 */
  generatingChapterScenarios: boolean;
  /** v5.0 最近一轮的逐轮独立引用快照 */
  lastTurnGrounding: TurnGroundingSnapshot | null;
  interruptedVoiceSession: InterruptedVoiceSessionSnapshot | null;
  voiceMode: VoiceMode;
  voiceTopicId: VoiceConversationTopicId;
  voiceLiveCoachingEnabled: boolean;
  voiceBookId: string | null;
  voiceBookTitle: string | null;
  voiceChapterId: string | null;
  voiceChapterTitle: string | null;
  voiceOpeningPrompt: string | null;
  voiceStatus: VoiceLiveStatus;
  voiceTransport: VoiceTransport | null;
  voiceIsDemo: boolean;
  voiceMuted: boolean;
  voiceMicActive: boolean;
  voiceDurationSec: number;
  voiceError: string | null;
  voiceErrorMessage: string | null;
  activeVoiceSessionId: string | null;
  voiceLoadedKnowledgeIds: string[];
  voiceTranscript: VoiceTranscriptItem[];
  voiceCitedKnowledgeIds: string[];
  voiceProsody: ProsodyMetrics | null;
  voiceSessions: VoiceSession[];
  recentVoiceSessions: VoiceSession[];
  /** v4.0 只读历史语音记录查看态（严禁污染当前活跃会话与在线复盘上下文） */
  viewingHistoryVoiceSession: VoiceSession | null;
  voiceHistoryVisible: boolean;
  setVoiceHistoryVisible(visible: boolean): void;
  /** 最近一次已完成复盘的语音会话 */
  lastFinishedVoiceSession: VoiceSession | null;
  /** v4.0 当前语音练习是否因 localOnly 被强制切换至设备离线通道 */
  voiceForcedOfflineForLocalOnly: boolean;
  /** v4.0 localOnly 强制离线提示文案 */
  voiceLocalOnlyNotice: string | null;
  /** v5.1 语音识别能力自检状态（诚实区分 web_speech / native_stt / record_only） */
  voiceSpeechCapability: SpeechRecognitionCapability;
  speakingTrend: SpeakingTrendSummary;
  lastVoiceReview: RoleplayReview | null;
  isHoldRecording: boolean;
  holdRecordingSec: number;
  holdInterimTranscript: string;
  voiceSubmitting: boolean;
  pendingVoiceClip: RecordedVoiceClip | null;
  playingAudioKey: string | null;
  isPlayingFullSession: boolean;
  fullSessionPlayingIndex: number | null;
  /** v5.4 设置页「试听一句」本地音色/语速试听态 */
  isPreviewingVoiceTone: boolean;

  // ---- 安静文字对练与军师 ----
  coachSessions: CoachSession[];
  activeRoleplaySession: CoachSession | null;
  roleplayMessages: CoachMessage[];
  roleplayLoading: boolean;
  coachInputError: string | null;
  lastRoleplayReview: RoleplayReview | null;
  roleplayEndpointNotice: string | null;
  roleplayFallbackNotice: string | null;
  advisorLoading: boolean;
  advisorProfileId: string | null;
  advisorSelectedFields: ProfileDraftField[];
  advisorDraftSummary: string;
  advisorConfirmedSummary: string | null;
  lastAdvisorResult: AdvisorResult | null;
  lastAdvisorSnippets: AdvisorKnowledgeSnippet[];

  // ---- 人际细心档案 ----
  careProfiles: CareProfile[];
  selectedCareProfileId: string | null;
  careNotesByProfile: Record<string, CareNote[]>;

  // ---- 设置、独立文字/语音端点、通道诊断与备份 ----
  endpoints: EndpointConfig[];
  activeEndpoint: EndpointConfig | null;
  activeEndpointHasApiKey: boolean;
  voiceEndpoint: EndpointConfig | null;
  hasVoiceApiKey: boolean;
  channelDiagnostics: ChannelDiagnostics | null;
  voicePreferences: VoicePreferences;
  connectionTestResult: LLMConnectionTestResult | null;

  // ---- v3.1 私有在线书源（严禁存放明文 Token / 密码） ----
  bookSources: BookSourceSummary[];
  activeBookSourceId: string | null;
  bookSourceCatalogs: Record<string, BookSourceCatalogEntry>;
  bookSourceCatalogStatusById: Record<string, BookSourceCatalogStatus>;
  bookSourceLoading: boolean;
  bookSourceLoadingMore: boolean;
  bookSourceError: string | null;
  bookSourceTestResult: BookSourceTestResult | null;
  bookDownloadProgress: BookDownloadProgressState | null;
  /** v4.0 书源原书下载 4 阶段状态 */
  bookSourceDownloadStage: BookSourceDownloadStage;

  // ---- 全局 Toast ----
  toast: ToastMessage | null;

  // ---- Actions：初始化与全局 ----
  bootstrap(date?: LocalDateString): Promise<void>;
  refreshAll(date?: LocalDateString, initialSources?: Promise<boolean>): Promise<void>;
  refreshDateIfNeeded(dateOverride?: LocalDateString): Promise<boolean>;
  showToast(message: string, type?: ToastType): void;
  dismissToast(): void;

  // ---- Actions：今日打卡与排雷 ----
  setTodayMood(mood: MoodScore): Promise<void>;
  completeCheckinSlot(slot: CheckinTaskSlot, actionId?: string): Promise<void>;
  uncompleteCheckinSlot(slot: CheckinTaskSlot): Promise<void>;
  addCustomCheckinTask(input: {
    title: string;
    dimension: Dimension;
    schedule: CustomCheckinSchedule;
    targetDate?: LocalDateString;
  }): Promise<CustomCheckinTask | null>;
  updateCustomCheckinTask(
    id: string,
    patch: {
      title?: string;
      dimension?: Dimension;
      schedule?: CustomCheckinSchedule;
      targetDate?: LocalDateString | null;
    }
  ): Promise<CustomCheckinTask | null>;
  deleteCustomCheckinTask(id: string): Promise<boolean>;
  toggleCustomCheckinTask(taskId: string): Promise<void>;
  swapDailyMicroAction(): Promise<void>;
  shuffleTodayStudyCard(): Promise<DailyStudyRecommendation[]>;
  swapTodayLesson(): Promise<DailyStudyRecommendation[]>;
  undoSwapTodayLesson(): void;
  setDailyIntensity(level: DailyIntensityLevel): void;
  toggleFavoriteReply(item: ToggleFavoriteReplyInput): boolean;
  removeFavoriteReply(id: string): void;
  saveGoodThings(goodThings: string[]): Promise<boolean>;
  clearGoodThingsError(): void;
  submitThoughtRecord(input: SubmitThoughtRecordInput): Promise<boolean>;

  // ---- Actions：个人知识库、文档导入、v4.0 阅读持久化与阅读 AI 用例 ----
  reloadKnowledge(): Promise<void>;
  markCardStudied(cardId: string): void;
  getBookById(bookId: string): EnhancedBookShelfItem | null;
  saveBookReadingPosition(input: SaveBookReadingPositionInput): Promise<void>;
  /** 列表的移除按钮指定 false，防止重复点击或延迟的消息重新添加书签。 */
  toggleBookCardBookmark(bookId: string, cardId: string, desired?: boolean): Promise<boolean>;
  markBookCardRead(bookId: string, cardId: string): Promise<void>;
  setReaderFontSize(size: number): Promise<void>;
  toggleReaderNightMode(): Promise<void>;
  setShowGrowthWidgets(visible: boolean): Promise<void>;
  setVoiceOrbStyle(style: VoiceOrbStyle): Promise<void>;
  setAppearance(appearance: UiAppearance): Promise<boolean>;
  setUiTheme(theme: UiThemeMode): Promise<void>;
  toggleUiTheme(): Promise<void>;
  setUiDensity(density: UiDensityMode): Promise<void>;
  setReaderLineHeight(preset: ReaderLineHeightPreset): Promise<void>;
  setReaderFontFamily(preset: ReaderFontFamilyPreset): Promise<void>;
  setPendingPracticePassage(
    item: Omit<PendingPracticePassage, 'createdAt'> | null
  ): void;
  setActivePracticePassage(passage: BoundPracticePassage | null): void;
  clearActivePracticePassage(): Promise<void>;
  consumePendingPracticePassage(): PendingPracticePassage | null;
  setUserInterests(interests: UserInterestId[]): Promise<void>;
  toggleUserInterest(interest: UserInterestId): Promise<void>;
  dismissInterestOnboarding(): Promise<void>;
  setPersonalCover(bookId: string, coverUri: string | null): Promise<void>;
  setBookCoverUri(bookId: string, coverUri: string | null): Promise<void>;
  getCoverUriForCatalogBook(
    sourceId: string,
    book: BookSourceBookItem
  ): string | null;
  addReadingNote(
    input: Omit<ReadingNoteItem, 'id' | 'createdAt'>
  ): Promise<ReadingNoteItem>;
  editReadingNote(id: string, note: string, original?: string, appearance?: NoteHighlightAppearance): Promise<void>;
  deleteReadingNote(id: string, original?: string): Promise<void>;
  askAboutBookPassage(
    input: AskAboutBookPassageInput
  ): Promise<AskAboutBookPassageResult>;
  distillSingleChapter(
    input: DistillSingleChapterInput
  ): Promise<DistillSingleChapterResult>;
  setKnowledgeFilter(filter: KnowledgeListFilter): Promise<void>;
  setKnowledgeQuery(query: string): Promise<void>;
  selectKnowledge(knowledgeId: string | null): void;
  pickAndParseDocumentFile(): Promise<PickAndParseDocumentResult>;
  previewDocumentImport(
    input: PreviewDocumentImportInput
  ): Promise<PreviewDocumentImportResult>;
  commitDocumentImport(
    input: CommitDocumentImportInput & { bookCoverUri?: string | null },
    options?: { showSuccessToast?: boolean }
  ): Promise<CommitDocumentImportStoreResult>;
  importKnowledgeNote(
    input: ImportKnowledgeNoteInput
  ): Promise<ImportKnowledgeNoteStoreResult>;
  saveKnowledgeNote(knowledgeId: string, userNote: string): Promise<void>;
  toggleKnowledgeBookmark(knowledgeId: string): Promise<void>;
  deleteBookFromShelf(
    bookId: string,
    options?: DeleteBookFromShelfOptions
  ): Promise<DeleteBookFromShelfResult>;
  deleteBooksFromShelf(
    bookIds: readonly string[],
    options?: DeleteBookFromShelfOptions
  ): Promise<DeleteBooksFromShelfResult>;
  setKnowledgeLocalOnly(
    knowledgeId: string,
    localOnly: boolean
  ): Promise<KnowledgeItem>;
  setBookLocalOnly(
    bookId: string,
    localOnly: boolean
  ): Promise<SetBookLocalOnlyResult>;
  generateChapterScenarios(options?: {
    bookId?: string;
    chapterId?: string | null;
    cardId?: string | null;
    bookTitle?: string | null;
    chapterTitle?: string | null;
    force?: boolean;
    signal?: AbortSignal;
  }): Promise<{
    ok: boolean;
    scenarios: DialogueScenarioTemplate[];
    fromCache: boolean;
    message?: string;
    needsTextSetup?: boolean;
    blockedByLocalOnly?: boolean;
  }>;
  markKnowledgeUnderstood(knowledgeId: string, expected?: KnowledgeItem): Promise<void>;
  rescheduleReadingReview(current: KnowledgeItem, nextReviewAt: LocalDateString, selectedOn?: LocalDateString): Promise<void>;
  getFirstQuizPreviewMeta(
    knowledgeId: string,
    options?: {
      quizId?: string;
      attemptIndex?: number;
      mode?: DynamicQuizMode;
    }
  ): FirstQuizQuestionMeta | null;
  openKnowledgeQuiz(
    knowledgeId: string,
    options?: {
      quizId?: string;
      attemptIndex?: number;
      mode?: DynamicQuizMode;
      preferOffline?: boolean;
      signal?: AbortSignal;
    }
  ): Promise<DynamicQuizQuestion>;
  getDynamicQuizQuestion(
    params: GetDynamicQuizQuestionParams
  ): Promise<DynamicQuizQuestion>;
  submitKnowledgeQuiz(
    input: SubmitKnowledgeQuizInput, display?: 'inline' | 'toast'
  ): Promise<SubmitKnowledgeQuizResult>;
  generateDynamicScenarioTurn(
    input: GenerateDynamicScenarioTurnInput
  ): Promise<GenerateDynamicScenarioTurnResult>;
  completeScenarioAttempt(
    input: CompleteScenarioAttemptInput
  ): Promise<void>;

  // ---- Actions：开口实时语音 ----
  setVoiceScreenFocused(focused: boolean): void;
  pauseVoiceCapture(): Promise<void>;
  resumeVoiceCapture(): Promise<boolean>;
  continueInterruptedVoiceSession(): Promise<void>;
  saveInterruptedVoiceSession(options?: {
    preferOfflineReview?: boolean;
  }): Promise<void>;
  dismissInterruptedVoiceSession(): void;
  setVoiceMode(mode: VoiceMode): void;
  setVoiceBookScope(scope: VoiceBookScope): Promise<void>;
  selectDialogueBookTarget(
    target: ScopedBookTarget,
    scope?: Exclude<VoiceBookScope, 'all'>,
    options?: SelectDialogueBookTargetOptions
  ): Promise<void>;
  shuffleDialogueScenario(book?: {
    id?: string;
    title: string;
    dimension: Dimension;
    chapterTitle?: string;
    categoryId?: string | null;
  }): DialogueScenarioTemplate;
  selectDialogueScenario(scenario: DialogueScenarioTemplate): void;
  switchVoiceMode(
    nextMode: VoiceMode,
    options?: { loadedKnowledgeIds?: string[] }
  ): Promise<SwitchVoiceModeResult | null>;
  setVoiceTopicId(topicId: VoiceConversationTopicId): Promise<void> | void;
  setVoiceLiveCoachingEnabled(enabled: boolean): Promise<void> | void;
  startVoiceSession(options?: StartVoiceSessionOptions): Promise<void>;
  startBookChapterVoicePractice(
    input: StartBookChapterVoicePracticeInput
  ): Promise<void>;
  sendVoiceAudioChunk(
    pcm16Base64: string,
    mimeType?: VoiceAudioMimeType
  ): void;
  sendVoiceText(
    text: string,
    audioMeta?: VoiceTranscriptAudioMeta,
    options?: SendVoiceTextOptions
  ): Promise<string | null>;
  sendVoiceSpokenText(
    text: string,
    audioMeta?: VoiceTranscriptAudioMeta,
    options?: SendVoiceTextOptions
  ): Promise<string | null>;
  startHoldToSpeak(options?: StartHoldToSpeakOptions): Promise<boolean>;
  releaseHoldToSpeak(): Promise<RecordedVoiceClip | null>;
  retryPendingVoiceClip(): Promise<boolean>;
  sendPendingClipAsText(overrideText?: string): Promise<boolean>;
  cancelHoldToSpeak(): Promise<void>;
  clearPendingVoiceClip(): void;
  discardPendingVoiceClip(): void;
  togglePlayVoiceClip(key: string, audioUri: string): Promise<void>;
  toggleSpeakCoachReply(key: string, text: string): void;
  togglePlayFullSessionReplay(
    entries: readonly VoiceTranscriptEntry[]
  ): Promise<void>;
  loadRecentVoiceSessions(limit?: number): Promise<VoiceSession[]>;
  loadVoiceSessionHistory(limit?: number): Promise<VoiceSession[]>;
  readPracticeHistory(): Promise<ConversationRecord[]>;
  stopHistoryPlayback(): void;
  stopReviewPlayback(): void;
  removeViewedCallAudio(session: VoiceSession): Promise<boolean>;
  openHistoryVoiceSession(
    sessionIdOrSession: string | VoiceSession
  ): Promise<VoiceSession | null>;
  openVoiceSessionFromHistory(
    sessionIdOrSession: string | VoiceSession
  ): Promise<VoiceSession | null>;
  closeHistoryVoiceSession(): void;
  openHistoricalVoiceSession(sessionId: string): Promise<VoiceSession | null>;
  pauseOrStopVoiceForViewSwitch(reason?: string): Promise<void>;
  switchToQuietText(reason?: string): Promise<void>;
  switchBackToVoiceFromQuietText(): void;
  commitVoiceUtterance(): Promise<void>;
  switchVoiceDocument(
    knowledgeId: string
  ): Promise<SwitchSessionDocumentResult | null>;
  stopVoiceCaptureOnLeave(): Promise<void>;
  getVoiceOnlineReviewPreview(
    sessionId: string,
    endpointId?: string
  ): Promise<OnlineReviewPreview>;
  interruptVoice(): void;
  toggleVoiceMute(): void;
  /** v5.4 全局一键静音开关（仅控制语音回复自动播放，与麦克风静音 voiceMuted 完全独立） */
  toggleVoiceAutoSpeak(): Promise<boolean>;
  /** v5.4 设置页「试听一句」本地语音音色/语速预览 */
  previewVoicePreferenceSample(
    options?: PreviewVoicePreferenceSampleOptions
  ): void;
  /** v5.4 停止设置页音色试听（供页面卸载时调用） */
  stopVoiceTonePreview(): void;
  enableLiveMic(): Promise<boolean>;
  invalidateActiveOnlineVoiceSession(reason: string): Promise<boolean>;
  resetVoiceReviewState(): void;
  finishVoiceSession(
    options?: StopVoiceSessionOptions
  ): Promise<FinishVoiceSessionStoreResult | null>;
  stopVoiceSession(
    options?: StopVoiceSessionOptions
  ): Promise<VoiceSession | null>;

  // ---- Actions：文字对练与军师 ----
  startRoleplay(presetId: string, preferOffline?: boolean, focusCardId?: string | null, approval?: TextDelivery): Promise<void>;
  sendRoleplayMessage(
    content: string
  ): Promise<SendRoleplayMessageResult | null>;
  clearCoachInputError(): void;
  finishRoleplay(
    preferOffline?: boolean
  ): Promise<FinishRoleplaySessionResult | null>;
  selectAdvisorProfile(profileId: string | null): void;
  setAdvisorSelectedFields(fields: ProfileDraftField[]): void;
  confirmAdvisorProfileSummary(editedSummary?: string): void;
  clearAdvisorProfileSummary(): void;
  requestAdvisorReply(input: {
    approval?: TextDelivery;
    question: string;
    intent?: string;
    preferOffline?: boolean;
  }): Promise<RequestAdvisorReplyResult>;

  // ---- Actions：人际档案 ----
  loadCareProfiles(includeArchived?: boolean): Promise<void>;
  selectCareProfile(profileId: string | null): Promise<void>;
  loadCareNotes(profileId: string): Promise<CareNote[]>;
  createCareProfile(input: CreateCareProfileInput): Promise<CareProfile>;
  updateCareProfile(
    id: string,
    patch: UpdateCareProfilePatch
  ): Promise<CareProfile>;
  archiveCareProfile(id: string, archived?: boolean): Promise<void>;
  addCareNote(input: AddCareNoteInput): Promise<void>;

  // ---- Actions：设置、独立语音端点与备份 ----
  saveEndpointAndKey(
    input: SaveEndpointAndKeyInput
  ): Promise<SaveEndpointAndKeyResult>;
  saveVoiceEndpoint(
    input: SaveVoiceEndpointConfigInput
  ): Promise<SaveVoiceEndpointConfigResult>;
  deleteVoiceEndpoint(endpointId?: string): Promise<void>;
  setActiveEndpoint(endpointId: string): Promise<void>;
  clearEndpointApiKey(endpointId: string): Promise<void>;
  saveVoicePreferences(
    prefs: Partial<VoicePreferences>
  ): Promise<VoicePreferences>;
  testEndpointConnection(
    input?: TestEndpointConnectionInput
  ): Promise<LLMConnectionTestResult>;
  listAvailableModels(
    input: ListAvailableModelsInput
  ): Promise<FetchAvailableModelsResult>;
  switchEndpointModel(
    input: SwitchEndpointModelInput
  ): Promise<SwitchEndpointModelResult>;
  exportBackup(options?: { omitAudio?: boolean; omitComicAssets?: boolean }): Promise<ExportBackupResult>;
  resetLearningData(options?: { retryCleanup?: boolean }): Promise<'cleared' | 'partial' | 'failed'>;
  previewBackup(rawJsonOrSnapshot: string | unknown): BackupValidationResult;
  importBackup(
    rawJsonOrSnapshot: string | BackupSnapshot,
    options?: { forReset?: boolean }
  ): Promise<ImportBackupResult>;

  // ---- Actions：GitHub 自动更新 ----
  checkForAppUpdate(options?: {
    manual?: boolean;
    currentVersionOverride?: string;
    fetchImpl?: typeof fetch;
  }): Promise<UpdateCheckResult>;
  setAutoCheckUpdates(enabled: boolean): Promise<void>;
  openUpdatePrompt(): void;
  dismissUpdatePrompt(ignoreVersion?: boolean): Promise<void>;
  startUpdateDownload(options?: {
    fileSystemAdapter?: FileSystemDownloadAdapter;
    platformOverride?: 'web' | 'ios' | 'android' | 'desktop-windows';
  }): Promise<void>;
  reopenDownloadedUpdate(): Promise<void>;
  openInstallPermissionSettings(): void;
  revealDownloadedUpdate(): Promise<void>;
  cancelUpdateDownload(): void;

  // ---- Actions：私有在线书源 ----
  loadBookSources(): Promise<BookSourceSummary[]>;
  selectBookSource(sourceId: string | null): void;
  saveBookSource(
    input: SaveBookSourceInput
  ): Promise<BookSourceSummary | null>;
  deleteBookSource(sourceId: string): Promise<boolean>;
  testBookSourceConnection(
    input: TestBookSourceConnectionInput
  ): Promise<BookSourceTestResult>;
  clearBookSourceTestResult(): void;
  loadBookSourceCatalog(
    sourceId?: string,
    options?: { forceRefresh?: boolean }
  ): Promise<BookSourceCatalog | null>;
  loadMoreBookSourceCatalog(
    sourceId?: string,
    options?: { categoryId?: string }
  ): Promise<BookSourceCatalogPage | null>;
  searchBookSourceRemote(
    sourceId: string,
    query: string,
    options?: { silent?: boolean; signal?: AbortSignal }
  ): Promise<{ books: BookSourceBookItem[]; catalog: BookSourceCatalog } | null>;
  findBookImportStatusForCatalogBook(
    book: BookSourceBookItem,
    sourceId?: string | null
  ): BookImportStatus;
  findImportedBookIdForCatalogBook(
    book: BookSourceBookItem,
    sourceId?: string | null
  ): string | null;
  findImportedCatalogBookIds(
    books: readonly BookSourceBookItem[],
    sourceId?: string | null
  ): Set<string>;
  resetBookSourceDownloadStage(): void;
  downloadBookFromSource(input: {
    sourceId: string;
    book: BookSourceBookItem;
    catalog?: BookSourceCatalog;
  }): Promise<DownloadBookFromSourceResult | null>;
  importBookFromBookSource(
    input: ImportBookFromBookSourceInput
  ): Promise<ImportBookFromBookSourceResult>;
  getWebnovelContinuationForBook(bookId: string): WebnovelContinuationInfo | null;
  loadWebnovelDirectoryForBook(bookId: string): Promise<WebnovelDirectory | null>;
  prefetchWebnovelChapter(bookId: string, targetChapterIndex: number): void;
  loadMoreWebnovelChapters(
    bookId: string,
    options?: { batchSize?: number; targetChapterIndex?: number; afterChapterIndex?: number }
  ): Promise<LoadMoreWebnovelChaptersResult>;
  resolvePrivateBookCover(
    sourceId: string,
    book: BookSourceBookItem,
    options?: { forceRetry?: boolean }
  ): Promise<string | null>;
  getBookStructureUpgradeHint(
    sourceId: string,
    book: BookSourceBookItem
  ): BookStructureUpgradeHint | null;
  upgradeImportedBookStructure(input: {
    sourceId: string;
    book: BookSourceBookItem;
  }): Promise<UpgradeImportedBookStructureResult>;
  ensureCatalogBookReadyForDialogue(
    sourceId: string,
    book: BookSourceBookItem,
    options?: { preferredScenario?: DialogueScenarioTemplate | null }
  ): Promise<{
    ok: boolean;
    bookId?: string;
    cardId?: string;
    message?: string;
  }>;
}

const ZERO_XP_TOTALS: DimensionXpTotals = {
  sunshine: 0,
  expression: 0,
  empathy: 0,
  cognition: 0,
  charm: 0,
  care: 0,
};

const ZERO_RADAR_SCORES: RadarScores = {
  sunshine: 0,
  expression: 0,
  empathy: 0,
  cognition: 0,
  charm: 0,
  care: 0,
};

const EMPTY_STREAK: StreakSummary = {
  currentStreak: 0,
  longestStreak: 0,
  todayCompleted: false,
  lastActiveDate: null,
};

const EMPTY_TREND: SpeakingTrendSummary = {
  totalMinutes: 0,
  sessionCount: 0,
  avgWordsPerMin: null,
  avgRelaxationScore: null,
  dailyMinutes: [0, 0, 0, 0, 0, 0, 0],
  dates: [],
  relaxationDelta: null,
};

const EMPTY_LIBRARY_STATS: LibraryStats = {
  totalCards: 0,
  dueReviewCount: 0,
  bookmarkedCount: 0,
  totalBooks: 0,
  learnedCards: 0,
};

const READING_PROGRESS_STORAGE_KEY = 'lumitalk.v4.reading_progress.v1';
const WEBNOVEL_DIRECTORIES_STORAGE_KEY = 'lumitalk.v5.webnovel_directories.v1';
const WEBNOVEL_DIRECTORY_PREFETCH_TIMEOUT_MS = 90_000;
const READER_PREFS_STORAGE_KEY = 'lumitalk.v4.reader_prefs.v1';
const READING_NOTES_STORAGE_KEY = 'lumitalk.v4.reading_notes.v1';
const FAVORITE_REPLIES_STORAGE_KEY = 'lumitalk.v4.favorite_replies.v1';
const USER_INTERESTS_STORAGE_KEY = 'lumitalk.v5.user_interests.v1';
const PERSONAL_COVERS_KEY = 'lumitalk.v5.personal_covers.v1';
const BOOK_COVERS_STORAGE_KEY = 'lumitalk.v5.book_covers.v1';
const BOOK_CATEGORIES_STORAGE_KEY = 'lumitalk.v55.book_categories.v1';
const VOICE_PREFS_STORAGE_KEY = 'lumitalk.v2.voice_preferences';
const APP_UPDATE_PREFS_STORAGE_KEY = 'lumitalk.v5.app_update_prefs.v1';
const CHAPTER_SCENARIOS_CACHE_KEY = 'lumitalk.v5.chapter_scenarios.v1';
const MAX_CACHED_CHAPTER_SCENARIO_KEYS = 40;
export const CUSTOM_CHECKIN_TASKS_STORAGE_KEY = 'lumitalk.v5.custom_checkin_tasks.v1';
export const MAX_CUSTOM_CHECKIN_TASKS = 12;
export const CUSTOM_CHECKIN_TITLE_MAX_LENGTH = 60;
const AUTO_UPDATE_CHECK_COOLDOWN_MS = 30 * 60 * 1000;
const AUTO_UPDATE_ERROR_COOLDOWN_MS = 5 * 60 * 1000;
const FALLBACK_APP_VERSION = appConfig.expo.version;
const VALID_USER_INTEREST_SET = new Set<string>(USER_INTEREST_IDS);

const DEFAULT_READER_FONT_SIZE = 18;
const MIN_READER_FONT_SIZE = 16;
const MAX_READER_FONT_SIZE = 30;
const DEFAULT_READER_LINE_HEIGHT: ReaderLineHeightPreset = 'standard';
const DEFAULT_READER_FONT_FAMILY: ReaderFontFamilyPreset = 'sans';
const LOCAL_ONLY_FORCED_OFFLINE_TOAST =
  '本节为「仅本机」。允许本节在线使用后，可以发起 AI 通话。';

function clampReaderFontSize(size: number): number {
  if (typeof size !== 'number' || !Number.isFinite(size)) {
    return DEFAULT_READER_FONT_SIZE;
  }
  return Math.min(
    MAX_READER_FONT_SIZE,
    Math.max(MIN_READER_FONT_SIZE, Math.round(size))
  );
}

function normalizeReaderLineHeight(value: unknown): ReaderLineHeightPreset {
  if (
    value === 'compact' ||
    value === 'standard' ||
    value === 'relaxed'
  ) {
    return value;
  }
  return DEFAULT_READER_LINE_HEIGHT;
}

function normalizeReaderFontFamily(value: unknown): ReaderFontFamilyPreset {
  if (value === 'sans' || value === 'serif') {
    return value;
  }
  return DEFAULT_READER_FONT_FAMILY;
}

function dedupeCleanStrings(values: readonly unknown[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const val of values) {
    if (typeof val !== 'string') continue;
    const trimmed = val.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

const runtimePreferencesStorageCache = new WeakMap<
  AppRuntime,
  KeyValueStorage
>();
let testPreferencesStorageOverride: KeyValueStorage | null = null;

function isKeyValueStorageLike(value: unknown): value is KeyValueStorage {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.getItem === 'function' &&
    typeof candidate.setItem === 'function' &&
    typeof candidate.removeItem === 'function'
  );
}

function tryExtractStorageFromStore(store: unknown): KeyValueStorage | null {
  if (!store || typeof store !== 'object') return null;
  const candidate = (store as { storage?: unknown }).storage;
  return isKeyValueStorageLike(candidate) ? candidate : null;
}

function createNativeAppPrefsStorage(): KeyValueStorage | null {
  return getNativePrefsStorage();
}

function getPreferencesStorage(): KeyValueStorage {
  if (testPreferencesStorageOverride) {
    return testPreferencesStorageOverride;
  }
  const runtime = getRuntime();
  const cached = runtimePreferencesStorageCache.get(runtime);
  if (cached) {
    return cached;
  }
  let resolved: KeyValueStorage | null = null;
  if (runtime.platform === 'web') {
    resolved =
      createBrowserLocalStorage() ??
      tryExtractStorageFromStore(runtime.endpointConfigStore) ??
      tryExtractStorageFromStore(runtime.bookSourceStore);
  } else {
    resolved =
      createNativeAppPrefsStorage() ??
      tryExtractStorageFromStore(runtime.endpointConfigStore) ??
      tryExtractStorageFromStore(runtime.bookSourceStore);
  }
  if (!resolved) {
    resolved = createMemoryKeyValueStorage();
  }
  runtimePreferencesStorageCache.set(runtime, resolved);
  return resolved;
}

/** 供单元测试注入或重置阅读偏好/进度持久化 KeyValueStorage */
export function setAppPreferencesStorageForTests(
  storage: KeyValueStorage | null
): void {
  testPreferencesStorageOverride = storage;
}

type StoredReaderPreferences = Required<BackupReaderPreferences>;

interface StoredAppUpdatePreferences {
  autoCheckUpdates: boolean;
  ignoredUpdateVersion: string | null;
  lastUpdateCheckedAt: string | null;
  cachedRelease?: GitHubReleaseInfo | null;
}

function parseCachedReleaseRecord(raw: unknown): GitHubReleaseInfo | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const tagName = typeof obj.tagName === 'string' ? obj.tagName.trim() : '';
  const version = typeof obj.version === 'string' ? obj.version.trim() : '';
  const htmlUrl = typeof obj.htmlUrl === 'string' ? obj.htmlUrl.trim() : '';
  if (!tagName || !version || !htmlUrl) return null;
  return {
    tagName,
    version,
    name: typeof obj.name === 'string' ? obj.name : `晴语 v${version}`,
    body: typeof obj.body === 'string' ? obj.body : '',
    publishedAt: typeof obj.publishedAt === 'string' ? obj.publishedAt : null,
    htmlUrl,
    prerelease: obj.prerelease === true,
    apkAsset:
      obj.apkAsset && typeof obj.apkAsset === 'object'
        ? (obj.apkAsset as GitHubReleaseInfo['apkAsset'])
        : null,
    windowsAsset:
      obj.windowsAsset && typeof obj.windowsAsset === 'object'
        ? (obj.windowsAsset as GitHubReleaseInfo['windowsAsset'])
        : null,
    checksumAsset:
      obj.checksumAsset && typeof obj.checksumAsset === 'object'
        ? (obj.checksumAsset as GitHubReleaseInfo['checksumAsset'])
        : null,
  };
}

function getCurrentAppVersionSafe(): string {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('expo-constants') as {
      default?: { expoConfig?: { version?: string } };
      expoConfig?: { version?: string };
    };
    const version =
      mod?.default?.expoConfig?.version ?? mod?.expoConfig?.version ?? '';
    if (typeof version === 'string' && version.trim().length > 0) {
      return version.trim();
    }
  } catch {
    // Node/Vitest 环境无 expo-constants，安全回退默认版本号
  }
  return FALLBACK_APP_VERSION;
}

async function readStoredAppUpdatePreferences(): Promise<StoredAppUpdatePreferences | null> {
  try {
    const raw = await getPreferencesStorage().getItem(
      APP_UPDATE_PREFS_STORAGE_KEY
    );
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null;
    }
    const obj = parsed as Record<string, unknown>;
    return {
      autoCheckUpdates: obj.autoCheckUpdates !== false,
      ignoredUpdateVersion:
        typeof obj.ignoredUpdateVersion === 'string' &&
        obj.ignoredUpdateVersion.trim().length > 0
          ? obj.ignoredUpdateVersion.trim()
          : null,
      lastUpdateCheckedAt:
        typeof obj.lastUpdateCheckedAt === 'string' &&
        obj.lastUpdateCheckedAt.trim().length > 0
          ? obj.lastUpdateCheckedAt.trim()
          : null,
      cachedRelease: parseCachedReleaseRecord(obj.cachedRelease),
    };
  } catch {
    return null;
  }
}

async function saveStoredAppUpdatePreferences(
  prefs: StoredAppUpdatePreferences
): Promise<void> {
  try {
    await getPreferencesStorage().setItem(
      APP_UPDATE_PREFS_STORAGE_KEY,
      JSON.stringify(prefs)
    );
  } catch {
    // 忽略本地存储写入失败（如隐私模式配额限制）
  }
}

async function readStoredCustomCheckinTasks(): Promise<CustomCheckinTask[] | null> {
  try {
    const raw = await getPreferencesStorage().getItem(
      CUSTOM_CHECKIN_TASKS_STORAGE_KEY
    );
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    const valid: CustomCheckinTask[] = [];
    const seen = new Set<string>();
    for (const item of parsed) {
      const check = CustomCheckinTaskSchema.safeParse(item);
      if (!check.success) continue;
      if (seen.has(check.data.id)) continue;
      seen.add(check.data.id);
      valid.push(check.data);
      if (valid.length >= MAX_CUSTOM_CHECKIN_TASKS) break;
    }
    return valid;
  } catch {
    return null;
  }
}

// 同一键按变更顺序落盘，恢复时等待旧数据集的异步写入（包括无需等待的收藏、目录）完成。
const pendingReadingWrites = new PreferenceWrites();
function writeReadingPreference(key: string, value: string | null | (() => string)): Promise<void> {
  const storage = getPreferencesStorage();
  return pendingReadingWrites.run(key, async () => {
    if (value === null) await storage.removeItem(key);
    else await storage.setItem(key, typeof value === 'function' ? value() : value);
  });
}

let inFlightAppUpdateCheck: Promise<UpdateCheckResult> | null = null;
let activeUpdateDownloadController: AbortController | null = null;
let lastSessionAutoCheckMs = 0;
let lastSessionAutoErrorMs = 0;
let updateDownloadRunSeq = 0;

async function readStoredReadingProgress(): Promise<Record<
  string,
  PersistedBookReadingProgress
> | null> {
  try {
    const raw = await getPreferencesStorage().getItem(
      READING_PROGRESS_STORAGE_KEY
    );
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null;
    }
    const result: Record<string, PersistedBookReadingProgress> = {};
    for (const [key, val] of Object.entries(
      parsed as Record<string, unknown>
    )) {
      if (!val || typeof val !== 'object' || Array.isArray(val)) continue;
      const obj = val as Record<string, unknown>;
      const bookId =
        typeof obj.bookId === 'string' && obj.bookId.trim().length > 0
          ? obj.bookId.trim()
          : key.trim();
      if (!bookId) continue;
      const cardId = typeof obj.cardId === 'string' ? obj.cardId.trim() : '';
      const chapterIndex =
        typeof obj.chapterIndex === 'number' &&
        Number.isFinite(obj.chapterIndex) &&
        obj.chapterIndex >= 0
          ? Math.floor(obj.chapterIndex)
          : 0;
      const chapterTitle =
        typeof obj.chapterTitle === 'string' ? obj.chapterTitle.trim() : '';
      const scrollOffset =
        typeof obj.scrollOffset === 'number' &&
        Number.isFinite(obj.scrollOffset) &&
        obj.scrollOffset >= 0
          ? obj.scrollOffset
          : 0;
      const completedCardIds = Array.isArray(obj.completedCardIds)
        ? dedupeCleanStrings(obj.completedCardIds)
        : [];
      const bookmarkedCardIds = Array.isArray(obj.bookmarkedCardIds)
        ? dedupeCleanStrings(obj.bookmarkedCardIds)
        : [];
      const updatedAt =
        typeof obj.updatedAt === 'string' && obj.updatedAt.trim().length > 0
          ? obj.updatedAt.trim()
          : new Date(0).toISOString();
      result[bookId] = {
        bookId,
        cardId,
        chapterIndex,
        chapterTitle,
        scrollOffset,
        ...readingAnchor(obj.readingAnchor),
        ...listeningPosition(obj.listeningParagraph),
        completedCardIds,
        bookmarkedCardIds,
        updatedAt,
      };
    }
    return result;
  } catch {
    return null;
  }
}

async function writeStoredReadingProgress(
  map: Record<string, PersistedBookReadingProgress> | (() => Record<string, PersistedBookReadingProgress>),
  options?: { throwOnError?: boolean }
): Promise<void> {
  try {
    await writeReadingPreference(
      READING_PROGRESS_STORAGE_KEY,
      () => JSON.stringify(typeof map === 'function' ? map() : map)
    );
  } catch (err) {
    if (options?.throwOnError) {
      throw err;
    }
    // 忽略本地偏好写入失败（如浏览器隐私模式配额受限），避免阻断主阅读交互
  }
}

function sanitizeStoredWebnovelDirectory(raw: unknown): WebnovelDirectory | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const sourceUrl = typeof obj.sourceUrl === 'string' ? obj.sourceUrl.trim() : '';
  if (!/^https:\/\//i.test(sourceUrl)) return null;
  if (!Array.isArray(obj.chapters) || obj.chapters.length === 0) return null;
  const chapters: WebnovelDirectory['chapters'] = [];
  for (const value of obj.chapters) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const row = value as Record<string, unknown>;
    const index = typeof row.index === 'number' && Number.isFinite(row.index) ? Math.floor(row.index) : NaN;
    const id = typeof row.id === 'string' ? row.id.trim() : '';
    const title = typeof row.title === 'string' ? row.title.trim() : '';
    const url = typeof row.url === 'string' ? row.url.trim() : '';
    if (!Number.isFinite(index) || index !== chapters.length + 1 || !id || !title || !/^https:\/\//i.test(url)) {
      return null;
    }
    chapters.push({ index, id: id.slice(0, 120), title: title.slice(0, 200), url });
  }
  const totalChapters =
    typeof obj.totalChapters === 'number' && Number.isFinite(obj.totalChapters)
      ? Math.floor(obj.totalChapters)
      : chapters.length;
  if (totalChapters !== chapters.length) return null;
  return {
    version: 1,
    sourceUrl,
    sourceLabel: typeof obj.sourceLabel === 'string' ? obj.sourceLabel.trim().slice(0, 80) : '网文',
    bookTitle: typeof obj.bookTitle === 'string' ? obj.bookTitle.trim().slice(0, 120) : '',
    bookAuthor: typeof obj.bookAuthor === 'string' ? obj.bookAuthor.trim().slice(0, 80) : '',
    totalChapters,
    fetchedAt:
      typeof obj.fetchedAt === 'string' && obj.fetchedAt.trim().length > 0
        ? obj.fetchedAt.trim()
        : new Date(0).toISOString(),
    chapters,
  };
}

async function readStoredWebnovelDirectories(): Promise<Record<string, WebnovelDirectory> | null> {
  try {
    const raw = await getPreferencesStorage().getItem(WEBNOVEL_DIRECTORIES_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const result: Record<string, WebnovelDirectory> = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      const bookId = key.trim();
      if (!bookId) continue;
      const directory = sanitizeStoredWebnovelDirectory(value);
      if (directory) result[bookId] = directory;
    }
    return result;
  } catch {
    return null;
  }
}

function writeStoredWebnovelDirectories(
  map: Record<string, WebnovelDirectory>
): Promise<void> {
  return writeReadingPreference(
    WEBNOVEL_DIRECTORIES_STORAGE_KEY, Object.keys(map).length ? JSON.stringify(map) : null
  ).catch(() => undefined);
}

function toStoredWebnovelDirectory(directory: MainlandNovelFullDirectory): WebnovelDirectory {
  return {
    version: 1,
    sourceUrl: directory.sourceUrl,
    sourceLabel: directory.sourceLabel,
    bookTitle: directory.bookTitle,
    bookAuthor: directory.bookAuthor,
    totalChapters: directory.chapters.length,
    fetchedAt: new Date().toISOString(),
    chapters: directory.chapters.map((chapter) => ({
      index: chapter.index,
      id: chapter.id,
      title: chapter.title,
      url: chapter.url,
    })),
  };
}

async function prefetchMainlandNovelDirectory(rawUrl: string): Promise<MainlandNovelFullDirectory | null> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  parsed.searchParams.delete('lumitalk_preview');
  if (parsed.search) return null;
  const cleanUrl = `${parsed.origin}${parsed.pathname}`;
  if (!isMainlandNovelBookUrl(cleanUrl) || !supportsMainlandNovelContinuation(cleanUrl)) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), WEBNOVEL_DIRECTORY_PREFETCH_TIMEOUT_MS);
  try {
    return await fetchMainlandNovelFullDirectory({
      url: cleanUrl,
      fetchImpl: getDefaultBookSourceFetch(),
      signal: controller.signal,
    });
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function resolveWebnovelLoadedChapterCount(
  book: { chapters: readonly { chapterIndex: number }[] },
  directory: WebnovelDirectory
): number {
  const loaded = collectLoadedWebnovelChapterIndexes(book.chapters);
  let count = 0;
  for (const index of loaded) {
    if (index >= 1 && index <= directory.totalChapters) count += 1;
  }
  return count;
}

function resolveNextMissingWebnovelChapterIndex(
  book: { chapters: readonly { chapterIndex: number }[] },
  directory: WebnovelDirectory,
  afterChapterIndex = 0
): number | null {
  const loaded = collectLoadedWebnovelChapterIndexes(book.chapters);
  const startFrom = Math.max(1, Math.floor(afterChapterIndex) + 1);
  for (let chapterIndex = startFrom; chapterIndex <= directory.totalChapters; chapterIndex += 1) {
    if (!loaded.has(chapterIndex)) return chapterIndex;
  }
  for (let chapterIndex = 1; chapterIndex < startFrom && chapterIndex <= directory.totalChapters; chapterIndex += 1) {
    if (!loaded.has(chapterIndex)) return chapterIndex;
  }
  return null;
}

// 外观与排版共用一条记录。读、写及备份只提取允许持久化的字段。
function readerPrefsSnapshot(
  prefs: Partial<Record<keyof StoredReaderPreferences, unknown>>
): StoredReaderPreferences {
  return {
    readerFontSize: clampReaderFontSize(
      typeof prefs.readerFontSize === 'number' ? prefs.readerFontSize : DEFAULT_READER_FONT_SIZE
    ),
    readerNightMode: prefs.readerNightMode === true,
    showGrowthWidgets: prefs.showGrowthWidgets !== false,
    readerLineHeight: normalizeReaderLineHeight(prefs.readerLineHeight),
    readerFontFamily: normalizeReaderFontFamily(prefs.readerFontFamily),
    voiceOrbStyle: VoiceOrbStylePreferenceSchema.parse(prefs.voiceOrbStyle),
    uiPreset: UiPresetSchema.parse(prefs.uiPreset),
    uiIcon: UiIconSchema.parse(prefs.uiIcon),
    uiTheme: UiThemeModeSchema.parse(prefs.uiTheme),
    uiDensity: UiDensityModeSchema.parse(prefs.uiDensity),
  };
}

// 静态启动图过渡到首帧前只读外观，不等待数据库迁移、网络或其他业务数据。
function initialAppearance(): Partial<UiAppearance> {
  if (typeof process !== 'undefined' && process.env?.VITEST) return {};
  try {
    const storage = typeof navigator !== 'undefined' && navigator.product === 'ReactNative'
      ? getNativePrefsStorage() : createBrowserLocalStorage();
    const raw = storage?.getItem(READER_PREFS_STORAGE_KEY);
    if (typeof raw !== 'string') return {};
    const { uiPreset, uiIcon, uiTheme } = readerPrefsSnapshot(JSON.parse(raw));
    return { uiPreset, uiIcon, uiTheme };
  } catch {
    return {};
  }
}

async function readStoredReaderPrefs(): Promise<StoredReaderPreferences | null> {
  try {
    const raw = await getPreferencesStorage().getItem(READER_PREFS_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null;
    }
    return readerPrefsSnapshot(parsed);
  } catch {
    return null;
  }
}

async function writeStoredReaderPrefs(
  prefs: StoredReaderPreferences
): Promise<boolean> {
  try {
    await getPreferencesStorage().setItem(
      READER_PREFS_STORAGE_KEY,
      JSON.stringify(prefs)
    );
    return true;
  } catch {
    return false;
  }
}

async function readStoredReadingNotes(): Promise<ReadingNoteItem[] | null> {
  try {
    const raw = await getPreferencesStorage().getItem(
      READING_NOTES_STORAGE_KEY
    );
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    const notes: ReadingNoteItem[] = [];
    let legacyStyles: ReturnType<typeof loadNoteHighlightStyles> | undefined;
    for (const item of parsed) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const obj = item as Record<string, unknown>;
      const id = typeof obj.id === 'string' ? obj.id.trim() : '';
      const bookId = typeof obj.bookId === 'string' ? obj.bookId.trim() : '';
      const cardId = typeof obj.cardId === 'string' ? obj.cardId.trim() : '';
      const note = typeof obj.note === 'string' ? obj.note.trim() : '';
      if (!id || !bookId || !note) continue;
      const highlight = noteHighlight('highlight' in obj
        ? obj.highlight
        : (legacyStyles ??= loadNoteHighlightStyles())[id]);
      notes.push({
        id,
        bookId,
        ...(highlight ? { highlight } : {}),
        bookTitle:
          typeof obj.bookTitle === 'string' ? obj.bookTitle.trim() : '',
        chapterIndex:
          typeof obj.chapterIndex === 'number' &&
          Number.isFinite(obj.chapterIndex) &&
          obj.chapterIndex >= 0
            ? Math.floor(obj.chapterIndex)
            : 0,
        chapterTitle:
          typeof obj.chapterTitle === 'string' ? obj.chapterTitle.trim() : '',
        cardId,
        passage: typeof obj.passage === 'string' ? obj.passage.trim() : '',
        note,
        createdAt:
          typeof obj.createdAt === 'string' && obj.createdAt.trim().length > 0
            ? obj.createdAt.trim()
            : new Date(0).toISOString(),
      });
    }
    return notes;
  } catch {
    return null;
  }
}

// 旧版把样式单独存在偏好里。只对缺字段的旧数据补读，导入的同名笔记不能继承其他书库的划线。
function storedReadingNotes(notes: readonly ReadingNoteItem[]) {
  return notes.map(note => note.highlight ? note : { ...note, highlight: null });
}

async function writeStoredReadingNotes(
  notes: readonly ReadingNoteItem[],
  options?: { throwOnError?: boolean }
): Promise<void> {
  try {
    await getPreferencesStorage().setItem(
      READING_NOTES_STORAGE_KEY,
      JSON.stringify(storedReadingNotes(notes))
    );
  } catch (err) {
    if (options?.throwOnError) {
      throw err;
    }
    // ignore storage quota errors
  }
}

async function readStoredFavoriteReplies(): Promise<FavoriteReplyItem[] | null> {
  try {
    const raw = await getPreferencesStorage().getItem(
      FAVORITE_REPLIES_STORAGE_KEY
    );
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    const list: FavoriteReplyItem[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const obj = item as Record<string, unknown>;
      const id = typeof obj.id === 'string' ? obj.id.trim() : '';
      const text = typeof obj.text === 'string' ? obj.text.trim() : '';
      const source = obj.source;
      if (
        !id ||
        !text ||
        (source !== 'voice' && source !== 'advisor' && source !== 'roleplay')
      ) {
        continue;
      }
      list.push({
        id,
        source,
        topicLabel:
          typeof obj.topicLabel === 'string' && obj.topicLabel.trim().length > 0
            ? obj.topicLabel.trim()
            : '日常表达',
        text,
        savedAt:
          typeof obj.savedAt === 'string' && obj.savedAt.trim().length > 0
            ? obj.savedAt.trim()
            : new Date(0).toISOString(),
        ...(typeof obj.cardId === 'string' && obj.cardId.trim().length > 0
          ? { cardId: obj.cardId.trim() }
          : {}),
        ...(typeof obj.rawExcerpt === 'string' &&
        obj.rawExcerpt.trim().length > 0
          ? { rawExcerpt: obj.rawExcerpt.trim() }
          : {}),
      });
    }
    return list;
  } catch {
    return null;
  }
}

function writeStoredFavoriteReplies(
  items: readonly FavoriteReplyItem[]
): Promise<void> {
  return writeReadingPreference(FAVORITE_REPLIES_STORAGE_KEY, JSON.stringify(items)).catch(() => undefined);
}

function currentScenarioTarget(state: AppStoreState) {
  const previous = state.lastScopedBookTarget;
  return {
    bookId: state.voiceBookId?.trim() || previous?.bookId?.trim() || '',
    chapterId: state.voiceChapterId?.trim() || previous?.chapterId?.trim() || null,
    cardId: previous?.cardId?.trim() || state.selectedKnowledgeId?.trim() || null,
  };
}

function buildChapterScenarioCacheKey(
  bookId: string | null | undefined,
  chapterId?: string | null,
  cardId?: string | null
): string | null {
  const cleanBookId = bookId?.trim() || '';
  if (!cleanBookId) return null;
  const cleanChapterId = chapterId?.trim() || '';
  if (cleanChapterId) return `${cleanBookId}::ch::${cleanChapterId}`;
  const cleanCardId = cardId?.trim() || '';
  if (cleanCardId) return `${cleanBookId}::card::${cleanCardId}`;
  return `${cleanBookId}::book`;
}

function getCachedChapterScenariosForTarget(
  cache: Record<string, DialogueScenarioTemplate[]>,
  bookId: string | null | undefined,
  chapterId?: string | null,
  cardId?: string | null
): DialogueScenarioTemplate[] {
  const cleanBookId = bookId?.trim() || '';
  if (!cleanBookId) return [];
  const candidates: string[] = [];
  const cleanChapterId = chapterId?.trim() || '';
  const cleanCardId = cardId?.trim() || '';
  if (cleanChapterId) candidates.push(`${cleanBookId}::ch::${cleanChapterId}`);
  if (cleanCardId) candidates.push(`${cleanBookId}::card::${cleanCardId}`);
  candidates.push(`${cleanBookId}::book`);
  for (const key of candidates) {
    const list = cache[key];
    if (Array.isArray(list) && list.length > 0) {
      return list;
    }
  }
  return [];
}

function normalizeStoredChapterScenarios(
  raw: unknown
): Record<string, DialogueScenarioTemplate[]> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, DialogueScenarioTemplate[]> = {};
  const entries = Object.entries(raw as Record<string, unknown>).slice(
    -MAX_CACHED_CHAPTER_SCENARIO_KEYS
  );
  for (const [key, value] of entries) {
    const cleanKey = key.trim();
    if (!cleanKey || !Array.isArray(value)) continue;
    const validList: DialogueScenarioTemplate[] = [];
    for (const item of value) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Partial<DialogueScenarioTemplate>;
      if (
        typeof rec.id !== 'string' ||
        !rec.id.trim() ||
        typeof rec.role !== 'string' ||
        !rec.role.trim() ||
        typeof rec.openingLine !== 'string' ||
        !rec.openingLine.trim() ||
        typeof rec.promptLine1 !== 'string' ||
        typeof rec.promptLine2 !== 'string' ||
        typeof rec.practiceGoal !== 'string' ||
        typeof rec.sampleExpression !== 'string'
      ) {
        continue;
      }
      validList.push({
        id: rec.id.trim(),
        dimension: rec.dimension ?? 'expression',
        tag: typeof rec.tag === 'string' && rec.tag.trim() ? rec.tag.trim() : '本章情景',
        role: rec.role.trim(),
        promptLine1: rec.promptLine1.trim(),
        promptLine2: rec.promptLine2.trim(),
        openingLine: rec.openingLine.trim(),
        practiceGoal: rec.practiceGoal.trim(),
        sampleExpression: rec.sampleExpression.trim(),
        difficulty:
          rec.difficulty === 'gentle' ||
          rec.difficulty === 'realistic' ||
          rec.difficulty === 'challenging'
            ? rec.difficulty
            : 'realistic',
        interestIds: Array.isArray(rec.interestIds)
          ? rec.interestIds.filter(
              (id): id is UserInterestId =>
                typeof id === 'string' && VALID_USER_INTEREST_SET.has(id)
            )
          : [],
        ...(Array.isArray(rec.bookTitleKeywords)
          ? {
              bookTitleKeywords: rec.bookTitleKeywords.filter(
                (k): k is string => typeof k === 'string' && k.trim().length > 0
              ),
            }
          : {}),
      });
    }
    if (validList.length > 0) {
      out[cleanKey] = validList.slice(0, 3);
    }
  }
  return out;
}

async function readStoredChapterScenarios(): Promise<Record<
  string,
  DialogueScenarioTemplate[]
> | null> {
  try {
    const raw = await getPreferencesStorage().getItem(CHAPTER_SCENARIOS_CACHE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return normalizeStoredChapterScenarios(parsed);
  } catch {
    return null;
  }
}

function writeStoredChapterScenarios(
  map: Record<string, DialogueScenarioTemplate[]>
): Promise<void> {
  try {
    const trimmedEntries = Object.entries(map).slice(-MAX_CACHED_CHAPTER_SCENARIO_KEYS);
    const payload = Object.fromEntries(trimmedEntries);
    return Promise.resolve(
      writeReadingPreference(
        CHAPTER_SCENARIOS_CACHE_KEY,
        JSON.stringify(payload)
      )
    ).catch(() => undefined);
  } catch {
    return Promise.resolve();
  }
}

type CleanupTask = () => void | Promise<void>;
let pendingLearningCleanup: { epoch: number; tasks: CleanupTask[] } | undefined;

function prepareReadingRestore(reading: BackupReadingState | undefined, current: AppStoreState) {
  const comicProgress = comicProgressStoreForRestore(reading?.comicPageProgress ?? []);
  const readingProgressByBook = normalizeRestoredReadingProgress(reading?.readingProgressByBook ?? {});
  const readingNotes = normalizeRestoredReadingNotes(reading?.readingNotes ?? []);
  const favoriteReplies = normalizeRestoredFavoriteReplies(reading?.favoriteReplies ?? []);
  const webnovelDirectoriesByBookId = reading?.webnovelDirectoriesByBookId ?? {};
  const bookCoversByBookId = normalizeBookCoversMap(reading?.bookCoversByBookId ?? {});
  const personalCoversByBookId = normalizeBookCoversMap(reading?.personalCoversByBookId ?? {}, true);
  const customCheckinTasks = reading?.customCheckinTasks?.slice(0, MAX_CUSTOM_CHECKIN_TASKS) ?? [];
  const userInterests = normalizeUserInterests(reading?.userInterests ?? []);
  const completed = userInterests.length > 0 || current.hasCompletedInterestOnboarding;
  const readerPrefs = reading?.readerPreferences
    ? readerPrefsSnapshot({ ...readerPrefsSnapshot(current), ...reading.readerPreferences })
    : undefined;

  // null 表示移除旧数据集的记录。旧备份中缺少的设备偏好则沿用当前设置。
  const values: Record<string, unknown> = {
    [READING_PROGRESS_STORAGE_KEY]: reading ? readingProgressByBook : null,
    [COMIC_PAGE_PROGRESS_STORAGE_KEY]: reading?.comicPageProgress?.length ? comicProgress : null,
    [WEBNOVEL_DIRECTORIES_STORAGE_KEY]: Object.keys(webnovelDirectoriesByBookId).length
      ? webnovelDirectoriesByBookId : null,
    [READING_NOTES_STORAGE_KEY]: reading ? storedReadingNotes(readingNotes) : null,
    [FAVORITE_REPLIES_STORAGE_KEY]: reading ? favoriteReplies : null,
    [PERSONAL_COVERS_KEY]: reading ? personalCoversByBookId : null,
    [BOOK_COVERS_STORAGE_KEY]: reading ? bookCoversByBookId : null,
    [BOOK_CATEGORIES_STORAGE_KEY]: null,
    [CUSTOM_CHECKIN_TASKS_STORAGE_KEY]: customCheckinTasks.length ? customCheckinTasks : null,
    [CHAPTER_SCENARIOS_CACHE_KEY]: null,
  };
  if (reading) values[USER_INTERESTS_STORAGE_KEY] = { interests: userInterests, completed };
  if (readerPrefs) values[READER_PREFS_STORAGE_KEY] = readerPrefs;

  return {
    values,
    comicProgress,
    patch: {
      readingProgressByBook, readingNotes, favoriteReplies, webnovelDirectoriesByBookId,
      bookCoversByBookId, personalCoversByBookId, customCheckinTasks,
      bookCategoriesByBookId: {}, chapterScenariosCache: {}, generatingChapterScenarios: false,
      ...(reading ? { userInterests, hasCompletedInterestOnboarding: completed } : {}),
      ...readerPrefs,
    },
  };
}

// 偏好存储不支持事务。先逐项写入并回读，再提交 SQLite 事务，任一步失败按相反顺序还原原值。
async function importWithReadingPreferences(
  snapshot: BackupSnapshot,
  values: Record<string, unknown>
): Promise<ImportBackupResult> {
  const storage = getPreferencesStorage();
  const undo: [string, string | null][] = [];
  const write = async (key: string, value: string | null) => {
    if (value === null) await storage.removeItem(key);
    else await storage.setItem(key, value);
    if ((await storage.getItem(key)) !== value) throw new Error('阅读数据写入后校验失败。');
  };

  let committed = false;
  try {
    try {
      for (const [key, value] of Object.entries(values)) {
        const before = await storage.getItem(key);
        const after = value === null ? null : JSON.stringify(value);
        if (before === after) continue;
        undo.push([key, before]);
        await write(key, after);
      }
    } catch {
      throw new Error('无法写入本机阅读数据，请检查存储空间后重试。');
    }
    const result = await getServices().settings.importAppBackup(snapshot);
    committed = result.ok;
    return result;
  } finally {
    if (!committed) {
      let failed = false;
      for (const [key, before] of undo.reverse()) {
        try {
          if ((await storage.getItem(key)) !== before) await write(key, before);
        } catch {
          failed = true;
        }
      }
      if (failed) throw new Error('原有阅读数据未能完整还原，请保留备份并检查存储空间。');
    }
  }
}

function normalizeUserInterests(raw: unknown): UserInterestId[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<UserInterestId>();
  const out: UserInterestId[] = [];
  for (const val of raw) {
    if (typeof val !== 'string') continue;
    const trimmed = val.trim();
    if (!VALID_USER_INTEREST_SET.has(trimmed)) continue;
    const id = trimmed as UserInterestId;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

function normalizeBookCoversMap(raw: unknown, personal = false): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, string> = {};
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    const bookId = key.trim();
    if (!bookId || typeof val !== 'string') continue;
    const uri = val.trim();
    if (!uri || !(personal ? isPersonalCoverUri(uri) : isSafeBookCoverUri(uri))) continue;
    out[bookId] = uri;
  }
  return out;
}

interface StoredUserInterestsPayload {
  interests: UserInterestId[];
  completed: boolean;
}

async function readStoredUserInterests(): Promise<StoredUserInterestsPayload | null> {
  try {
    const raw = await getPreferencesStorage().getItem(USER_INTERESTS_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      const interests = normalizeUserInterests(parsed);
      return { interests, completed: interests.length > 0 };
    }
    if (!parsed || typeof parsed !== 'object') return null;
    const obj = parsed as Record<string, unknown>;
    const interests = normalizeUserInterests(obj.interests);
    const completed = obj.completed === true || interests.length > 0;
    return { interests, completed };
  } catch {
    return null;
  }
}

async function writeStoredUserInterests(
  interests: readonly UserInterestId[],
  completed: boolean
): Promise<void> {
  try {
    await writeReadingPreference(
      USER_INTERESTS_STORAGE_KEY,
      JSON.stringify({ interests: [...interests], completed })
    );
  } catch {
    // ignore storage quota errors
  }
}

async function readStoredBookCovers(personal = false): Promise<Record<string, string> | null> {
  try {
    const raw = await getPreferencesStorage().getItem(personal ? PERSONAL_COVERS_KEY : BOOK_COVERS_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return normalizeBookCoversMap(parsed, personal);
  } catch {
    return null;
  }
}

async function writeStoredBookCovers(
  covers: Record<string, string>
): Promise<void> {
  try {
    await writeReadingPreference(
      BOOK_COVERS_STORAGE_KEY,
      JSON.stringify(covers)
    );
  } catch {
    // ignore storage quota errors
  }
}

function normalizeBookCategoriesMap(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const result: Record<string, string> = {};
  for (const [bookId, categoryId] of Object.entries(
    raw as Record<string, unknown>
  )) {
    const cleanBookId = bookId.trim();
    const cleanCatId =
      typeof categoryId === 'string' ? categoryId.trim() : '';
    if (!cleanBookId || !cleanCatId) continue;
    result[cleanBookId] = cleanCatId;
  }
  return result;
}

async function readStoredBookCategories(): Promise<Record<string, string> | null> {
  try {
    const raw = await getPreferencesStorage().getItem(
      BOOK_CATEGORIES_STORAGE_KEY
    );
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return normalizeBookCategoriesMap(parsed);
  } catch {
    return null;
  }
}

async function writeStoredBookCategories(
  categories: Record<string, string>
): Promise<void> {
  try {
    await writeReadingPreference(
      BOOK_CATEGORIES_STORAGE_KEY,
      JSON.stringify(categories)
    );
  } catch {
    // ignore storage quota errors
  }
}

function normalizeRestoredReadingProgress(
  raw: Record<string, BackupBookReadingProgress>
): Record<string, PersistedBookReadingProgress> {
  const result: Record<string, PersistedBookReadingProgress> = {};
  for (const [key, entry] of Object.entries(raw)) {
    if (!entry || typeof entry !== 'object') continue;
    const bookId = entry.bookId.trim() || key.trim();
    if (!bookId) continue;
    result[bookId] = {
      bookId,
      cardId: entry.cardId.trim(),
      chapterIndex:
        typeof entry.chapterIndex === 'number' &&
        Number.isFinite(entry.chapterIndex) &&
        entry.chapterIndex >= 0
          ? Math.floor(entry.chapterIndex)
          : 0,
      chapterTitle: entry.chapterTitle.trim(),
      scrollOffset:
        typeof entry.scrollOffset === 'number' &&
        Number.isFinite(entry.scrollOffset) &&
        entry.scrollOffset >= 0
          ? entry.scrollOffset
          : 0,
      ...readingAnchor(entry.readingAnchor),
      ...listeningPosition(entry.listeningParagraph),
      completedCardIds: dedupeCleanStrings(entry.completedCardIds),
      bookmarkedCardIds: dedupeCleanStrings(entry.bookmarkedCardIds),
      updatedAt: entry.updatedAt.trim() || new Date(0).toISOString(),
    };
  }
  return result;
}

function normalizeRestoredReadingNotes(
  items: readonly BackupReadingNoteItem[]
): ReadingNoteItem[] {
  return items
    .filter((item) => Boolean(item.id.trim() && item.bookId.trim() && item.note.trim()))
    .map((item) => ({
      id: item.id.trim(),
      bookId: item.bookId.trim(),
      bookTitle: item.bookTitle.trim(),
      chapterIndex:
        typeof item.chapterIndex === 'number' &&
        Number.isFinite(item.chapterIndex) &&
        item.chapterIndex >= 0
          ? Math.floor(item.chapterIndex)
          : 0,
      chapterTitle: item.chapterTitle.trim(),
      cardId: item.cardId.trim(),
      passage: item.passage.trim(),
      note: item.note.trim(),
      ...(item.highlight ? { highlight: item.highlight } : {}),
      createdAt: item.createdAt.trim() || new Date(0).toISOString(),
    }));
}

function normalizeRestoredFavoriteReplies(
  items: readonly BackupFavoriteReplyItem[]
): FavoriteReplyItem[] {
  const out: FavoriteReplyItem[] = [];
  for (const item of items) {
    const id = item.id.trim();
    const text = item.text.trim();
    if (!id || !text) continue;
    const source: FavoriteReplySource =
      item.source === 'voice' ||
      item.source === 'advisor' ||
      item.source === 'roleplay'
        ? item.source
        : 'voice';
    out.push({
      id,
      source,
      topicLabel: item.topicLabel?.trim() || '日常表达',
      text,
      savedAt: item.savedAt.trim() || new Date(0).toISOString(),
      ...(item.cardId?.trim() ? { cardId: item.cardId.trim() } : {}),
      ...(item.rawExcerpt?.trim() ? { rawExcerpt: item.rawExcerpt.trim() } : {}),
    });
  }
  return out;
}

function resolveMostRecentReadingCardId(
  readingProgressByBook: Record<string, PersistedBookReadingProgress>,
  allItems: readonly KnowledgeItem[]
): string | null {
  const validCardIds = new Set(allItems.map((it) => it.id));
  let bestCardId: string | null = null;
  let bestUpdatedAt = '';
  for (const entry of Object.values(readingProgressByBook)) {
    const cid = entry.cardId.trim();
    if (!cid || (validCardIds.size > 0 && !validCardIds.has(cid))) {
      continue;
    }
    if (!bestCardId || entry.updatedAt > bestUpdatedAt) {
      bestCardId = cid;
      bestUpdatedAt = entry.updatedAt;
    }
  }
  return bestCardId;
}

interface CatalogCoverLookupContext {
  bookSources: readonly BookSourceSummary[];
  bookSourceCatalogs: Record<string, BookSourceCatalogEntry>;
  bookSourceCoversBySourceId: Record<string, BookSourceCoversIndex | null>;
  privateBookCoverDataUris?: Record<string, string>;
  personalCoversByBookId?: Record<string, string>;
  bookCategoriesByBookId?: Record<string, string>;
}

function findCatalogCategoryMetaForShelfBook(
  shelfBook: EnhancedBookShelfItem,
  lookup?: CatalogCoverLookupContext
): { categoryId: string; categoryLabel?: string } | null {
  if (!lookup) return null;
  const directCategoryId = lookup.bookCategoriesByBookId?.[shelfBook.id]?.trim();
  const normalizedTitle = normalizeBookTitleForCoverMatch(shelfBook.title);
  const allowTitleMatch = !(
    shelfBook.source === 'user' && !shelfBook.id.startsWith('booksource:')
  );

  for (const source of lookup.bookSources) {
    const entry = lookup.bookSourceCatalogs[source.id];
    if (!entry?.catalog?.books?.length) continue;
    const matches = matchingCatalogBooks(
      entry.catalog.books, source.id, shelfBook.id, allowTitleMatch ? normalizedTitle : ''
    );
    for (const catalogBook of matches) {
      const catId = directCategoryId || catalogBook.categoryId?.trim() || '';
      if (!catId) continue;
      const catEntry = entry.catalog.categories?.find(
        (c) => c.id.trim().toLowerCase() === catId.toLowerCase()
      );
      return {
        categoryId: catId,
        categoryLabel: catEntry?.label?.trim() || undefined,
      };
    }
  }

  if (directCategoryId) {
    return { categoryId: directCategoryId };
  }
  return null;
}

function findCatalogCoverUriForShelfBook(
  shelfBook: EnhancedBookShelfItem,
  lookup?: CatalogCoverLookupContext
): string | null {
  if (!lookup) return null;
  // v5.3：用户自建普通文档（非书源原书）严禁按同名标题借用书城原书封面，让书架同名笔记与书城原书天然区隔
  const allowTitleMatch = !(
    shelfBook.source === 'user' && !shelfBook.id.startsWith('booksource:')
  );
  const normalizedTitle = normalizeBookTitleForCoverMatch(shelfBook.title);
  for (const source of lookup.bookSources) {
    const entry = lookup.bookSourceCatalogs[source.id];
    if (!entry?.catalog?.books?.length) continue;
    const coversIndex = lookup.bookSourceCoversBySourceId[source.id] ?? null;
    const isPrivateAuthSource = source.authType !== 'none';
    const matches = matchingCatalogBooks(
      entry.catalog.books, source.id, shelfBook.id, allowTitleMatch ? normalizedTitle : ''
    );
    for (const catalogBook of matches) {
      if (isPrivateAuthSource) {
        const cachedDataUri =
          lookup.privateBookCoverDataUris?.[`${source.id}:${catalogBook.id}`];
        if (cachedDataUri && isSafeBookCoverUri(cachedDataUri)) {
          return cachedDataUri;
        }
        // 私有鉴权书源严禁回退暴露原始未鉴权 HTTP 封面 URL（会导致 401 破图）
        continue;
      }
      const resolved = resolveBookCoverUrl(
        source.catalogUrl,
        catalogBook,
        entry.catalog,
        coversIndex
      );
      if (resolved && isSafeBookCoverUri(resolved)) {
        return resolved;
      }
    }
  }
  return null;
}

function deriveReadingChange(
  state: AppStoreState,
  bookId: string,
  progress: Record<string, PersistedBookReadingProgress>,
  recentCardId: string | null,
) {
  const previous = state.readingProgressByBook[bookId];
  const bookShelf = state.bookShelf.map(book => book.id === bookId
    ? updateBookReadingProgress(book, progress[bookId]!, previous)
    : book);
  const recent = recentCardId ?? resolveMostRecentReadingCardId(progress,
    allKnowledgeItemsSnapshot.length ? allKnowledgeItemsSnapshot : state.knowledgeItems);
  return {
    bookShelf,
    continueLearning: resolveContinueLearning(bookShelf, recent, progress),
    readingProgressByBook: progress,
  };
}

function deriveLibraryStats(
  items: readonly KnowledgeItem[],
  today: LocalDateString,
  favoriteRepliesCount: number,
): LibraryStats {
  const stats = computeLibraryStats(items, today);
  return { ...stats, bookmarkedCount: stats.bookmarkedCount + favoriteRepliesCount };
}

function deriveLibraryState(
  allItems: readonly KnowledgeItem[],
  today: LocalDateString,
  lastStudiedCardId: string | null,
  favoriteRepliesCount: number,
  readingProgressByBook: Record<string, PersistedBookReadingProgress> = {},
  bookCoversByBookId: Record<string, string> = {},
  catalogCoverLookup?: CatalogCoverLookupContext
): {
  bookShelf: EnhancedBookShelfItem[];
  continueLearning: ContinueLearningState | null;
  libraryStats: LibraryStats;
} {
  const rawBookShelf = buildBookShelf(
    allItems,
    BUILTIN_BOOKS,
    readingProgressByBook
  );
  const bookShelf: EnhancedBookShelfItem[] = rawBookShelf.map((book) => {
    const directCover = bookCoversByBookId[book.id];
    const personal = book.source === 'user' ? catalogCoverLookup?.personalCoversByBookId?.[book.id] : null;
    const resolvedCover =
      (directCover && isSafeBookCoverUri(directCover) ? directCover : null) ??
      findCatalogCoverUriForShelfBook(book, catalogCoverLookup) ??
      book.coverUri ??
      null;
    const catMeta = findCatalogCategoryMetaForShelfBook(
      book,
      catalogCoverLookup
    );
    const resolvedCategoryId = catMeta?.categoryId || book.categoryId;
    const resolvedCategoryLabel = resolvedCategoryId
      ? resolveBookCategoryLabel(
          resolvedCategoryId,
          catMeta?.categoryLabel,
          book.dimension
        )
      : book.categoryLabel;
    return {
      ...book,
      ...(resolvedCategoryId ? { categoryId: resolvedCategoryId } : {}),
      categoryLabel: resolvedCategoryLabel,
      ...(personal && isPersonalCoverUri(personal)
        ? { sourceCoverUri: resolvedCover, coverUri: personal }
        : { coverUri: resolvedCover }),
    };
  });
  const effectiveRecentCardId =
    lastStudiedCardId ??
    resolveMostRecentReadingCardId(readingProgressByBook, allItems);
  const continueLearning = resolveContinueLearning(
    bookShelf,
    effectiveRecentCardId,
    readingProgressByBook
  );
  return {
    bookShelf,
    continueLearning,
    libraryStats: deriveLibraryStats(allItems, today, favoriteRepliesCount),
  };
}

interface DeviceSpeechCapableHandle extends VoiceSessionHandle {
  submitSpokenText?: (
    userText: string,
    options?: { forceAskBookQuestion?: boolean }
  ) => Promise<string>;
  sendTextTurn?: (
    text: string,
    options?: { forceAskBookQuestion?: boolean }
  ) => Promise<void> | void;
  clearHistory?: () => void;
}

type VoiceAudioChunkHandler = (
  audioBase64: string,
  mimeType?: VoiceAudioMimeType
) => void;

type RestartableAudioBridge = Omit<
  NonNullable<AppRuntime['audioBridge']>,
  'startCapture' | 'stopCapture'
> & {
  isRecording?: boolean;
  startCapture(
    onAudioChunk: VoiceAudioChunkHandler,
    onCommit?: () => Promise<void> | void
  ): Promise<AudioCaptureHandle | void>;
  stopCapture?(options?: {
    commit?: boolean;
    captureId?: number;
  }): Promise<string | null | void>;
  restartCapture?(
    onAudioChunk?: VoiceAudioChunkHandler,
    onCommit?: () => Promise<void> | void
  ): Promise<void>;
  stopPlayback?(): void;
};

// 非序列化实时句柄保存在模块私有闭包中，避免破坏 Zustand 不可变状态快照
let activeVoiceHandle: DeviceSpeechCapableHandle | null = null;
let activeStartTransport: VoiceTransport | null = null;
let voiceCaptureEnabledForSession = false;
/** 独立递增序号 1：会话/连接 token（仅在开新会话、离页、关闭、取消或恢复备份时递增） */
let voiceStartToken = 0;
/** v5.3 单调上下文版本号：选段清除/范围切换/目标切换/隐私变更时立即递增，封堵准备期与在途检索竞态 */
let voiceContextVersion = 0;
/** v5.3 当前处于准备期/建连在途的 startVoiceSessionInternal 代际号（首行赋值、finally 清理） */
let voiceStartInFlightGen: number | null = null;
/** v5.3 追踪本在线会话已发送给模型的全部卡片 ID（系统指令 + wireTextToSend + search_knowledge_base 工具结果） */
const sessionSentCardIds = new Set<string>();
let sessionSentCardIdsSessionId: string | null = null;
/** v5.5 按 cardId 记录本会话实际发送给模型的文本指纹（防同前缀 32 字不同段落误判已发送） */
const sessionSentExcerptFingerprintsByCardId = new Map<string, Set<string>>();
/** v5.5 当前活跃在线会话启动时的隐私授权快照（用于发送前比对跨标签撤权） */
let activeOnlineSessionUserNoteAllowed: boolean | null = null;
/** v5.5 Web 跨标签页 storage 撤权监听器引用（防止重复绑定） */
let voicePrefsStorageListener: ((event: StorageEvent) => void) | null = null;
let voicePrefsStorageSyncQueue: Promise<void> = Promise.resolve();
/** v5.5 Gemini Live 多轮异步回包 FIFO 队列（彻底解决连发两轮引用串轮） */
interface PendingLiveTurnEntry {
  turnId: string;
  sessionId: string;
  snapshot: TurnGroundingSnapshot | null;
}
const pendingLiveTurnQueue: PendingLiveTurnEntry[] = [];
/** v5.3 已收尾的语音轮次 ID 集合，防早到工具调用回退污染已完成的上一轮 */
const completedVoiceTurnIds = new Set<string>();
/** v5.3 私有书源配置版本号守卫：切换地址/凭据或删除书源后递增，丢弃旧请求迟到缓存结果 */
const bookSourceConfigVersionById = new Map<string, number>();

function getBookSourceConfigVersion(sourceId: string): number {
  return bookSourceConfigVersionById.get(sourceId.trim()) ?? 0;
}

function bumpBookSourceConfigVersion(sourceId: string): number {
  const clean = sourceId.trim();
  if (!clean) return 0;
  const next = (bookSourceConfigVersionById.get(clean) ?? 0) + 1;
  bookSourceConfigVersionById.set(clean, next);
  return next;
}

function clearSessionSentCardIds(): void {
  sessionSentCardIds.clear();
  sessionSentCardIdsSessionId = null;
  sessionSentExcerptFingerprintsByCardId.clear();
  activeOnlineSessionUserNoteAllowed = null;
}

function clearPendingLiveTurnQueue(): void {
  pendingLiveTurnQueue.length = 0;
}

function buildExcerptFingerprint(compactExcerpt: string): string {
  if (compactExcerpt.length <= 80) {
    return compactExcerpt;
  }
  const head = compactExcerpt.slice(0, 32);
  const midStart = Math.floor((compactExcerpt.length - 24) / 2);
  const mid = compactExcerpt.slice(midStart, midStart + 24);
  const tail = compactExcerpt.slice(-32);
  return `${head}::${mid}::${tail}`;
}

function recordSessionSentCardExcerpts(
  sessionId: string | null | undefined,
  citations: Iterable<TurnGroundingCitation>
): void {
  const cleanSid = sessionId?.trim() || '';
  if (!cleanSid) return;
  if (sessionSentCardIdsSessionId && sessionSentCardIdsSessionId !== cleanSid) {
    sessionSentCardIds.clear();
    sessionSentExcerptFingerprintsByCardId.clear();
  }
  sessionSentCardIdsSessionId = cleanSid;
  for (const citation of citations) {
    const cid = citation.cardId?.trim();
    const compact = (citation.excerpt || '').replace(/\s+/g, '');
    if (!cid || !compact) continue;
    sessionSentCardIds.add(cid);
    const fp = buildExcerptFingerprint(compact);
    let setForCard = sessionSentExcerptFingerprintsByCardId.get(cid);
    if (!setForCard) {
      setForCard = new Set<string>();
      sessionSentExcerptFingerprintsByCardId.set(cid, setForCard);
    }
    setForCard.add(fp);
  }
}

function recordSessionSentCardIds(
  sessionId: string | null | undefined,
  cardIds: Iterable<string | null | undefined>
): void {
  const cleanSid = sessionId?.trim() || '';
  if (!cleanSid) return;
  if (sessionSentCardIdsSessionId && sessionSentCardIdsSessionId !== cleanSid) {
    sessionSentCardIds.clear();
    sessionSentExcerptFingerprintsByCardId.clear();
  }
  sessionSentCardIdsSessionId = cleanSid;
  for (const raw of cardIds) {
    const id = raw?.trim();
    if (id) {
      sessionSentCardIds.add(id);
    }
  }
}

export function isCitationExcerptInInstruction(
  citation: TurnGroundingCitation,
  systemInstruction: string | null | undefined,
  sessionId?: string | null
): boolean {
  const compactExcerpt = (citation.excerpt || '').replace(/\s+/g, '');
  if (!compactExcerpt) {
    return false;
  }
  if (!systemInstruction || !systemInstruction.trim()) {
    return false;
  }
  const compactInstr = systemInstruction.replace(/\s+/g, '');
  if (!compactInstr) return false;
  const matched =
    compactExcerpt.length <= 80
      ? compactInstr.includes(compactExcerpt)
      : (() => {
          const head = compactExcerpt.slice(0, 32);
          const midStart = Math.floor((compactExcerpt.length - 24) / 2);
          const mid = compactExcerpt.slice(midStart, midStart + 24);
          const tail = compactExcerpt.slice(-32);
          return (
            compactInstr.includes(head) &&
            compactInstr.includes(mid) &&
            compactInstr.includes(tail)
          );
        })();
  if (matched && sessionId) {
    recordSessionSentCardExcerpts(sessionId, [citation]);
  }
  return matched;
}
/** 独立递增序号 2：话题/设置序号（仅在切换话题或纠偏开关时递增，不被按住说话误伤） */
let voiceSettingsSeq = 0;
let syncedVoiceSettingsSeq = 0;
let syncedVoiceSettingsSessionId: string | null = null;
let syncedVoiceTopicId: VoiceConversationTopicId | null = null;
/** 模式切换代际序号：用于拦截离页或 1006 断线后仍在途的 switchVoiceMode 重连任务 */
let voiceModeSwitchSeq = 0;
/** 按住说话采集代际序号（与连接 token 分离，避免同一会话内按住说话把在途话题同步判定过期） */
let latestHoldStartGen = 0;
/** 独立递增序号 3：用户/助手发言轮次序号 */
let userTurnSeq = 0;
let assistantTurnSeq = 0;
let expectedAssistantTurnSeq: number | null = null;
/** v5.1 每轮对话独立递增 turnId 与先检索后回复缓存 */
let voiceTurnSeq = 0;
let activeVoiceTurnId: string | null = null;
let pendingSendTurnId: string | null = null;
let pendingSendTurnGrounding: {
  turnId: string;
  sessionId: string;
  snapshot: TurnGroundingSnapshot;
} | null = null;
let datasetEpoch = 0;
let bootstrapInFlight: { key: string; epoch: number; promise: Promise<void> } | null = null;
let careLoadSeq = 0;
let careNotesLoadSeq = 0;
let favoriteReplySeq = 0;
let readingNoteSeq = 0;
/** 放弃待重试语音片段代际令牌：discard/clear/cancel/leave/restore 时立即递增，发送前严格校验 */
let pendingVoiceClipDiscardSeq = 0;
let bookSourceTestSeq = 0;
let bookSourceCatalogLoadSeq = 0;
let bookSourceSelectionSeq = 0;
interface BookSourceCatalogRequestScope {
  epoch: number;
  scope: string;
  configVersion: number;
}
type BookSourceCatalogRequest = BookSourceCatalogRequestScope & (
  | { kind: 'load' | 'refresh'; load: Promise<BookSourceCatalog | null> }
  | { kind: 'page'; load: Promise<BookSourceCatalogPage | null> }
);
const bookSourceCatalogRequests = new Map<string, BookSourceCatalogRequest>();

function getBookSourceCatalogRequestScope(source: BookSourceSummary): BookSourceCatalogRequestScope {
  return {
    epoch: datasetEpoch,
    scope: buildBookSourceCatalogScopeFingerprint(source),
    configVersion: getBookSourceConfigVersion(source.id),
  };
}

function isCurrentBookSourceCatalogScope(
  request: BookSourceCatalogRequestScope,
  source: BookSourceSummary | null | undefined
): boolean {
  if (!source || request.epoch !== datasetEpoch) return false;
  return request.configVersion === getBookSourceConfigVersion(source.id) &&
    request.scope === buildBookSourceCatalogScopeFingerprint(source);
}

let bookDownloadRunSeq = 0;
let activeBookDownloadAbortController: AbortController | null = null;
const webnovelContinuationsInFlight = new Map<string, AbortController>();
const webnovelDirectoryLoadsInFlight = new Map<string, Promise<WebnovelDirectory | null>>();
/** 阅读中静默预取下一章的内存缓存（不触碰 store 状态，避免阅读引擎中途重载闪烁） */
const MAX_WEBNOVEL_PREFETCH_CACHE = 8;
const webnovelPrefetchedChapters = new Map<string, Promise<MainlandNovelChapterBatchResult | null>>();

function invalidateWebnovelRequests(bookId?: string) {
  for (const [id, controller] of webnovelContinuationsInFlight) {
    if (bookId && bookId !== id) continue;
    webnovelContinuationsInFlight.delete(id);
    controller.abort();
  }
  if (!bookId) {
    webnovelDirectoryLoadsInFlight.clear();
    webnovelPrefetchedChapters.clear();
  } else {
    webnovelDirectoryLoadsInFlight.delete(bookId);
    for (const key of webnovelPrefetchedChapters.keys()) {
      if (key.slice(0, key.lastIndexOf('#')) === bookId) webnovelPrefetchedChapters.delete(key);
    }
  }
}

let allKnowledgeItemsSnapshot: KnowledgeItem[] = [];
let lastObservedWallDate: LocalDateString = resolveTodayLocalDate();
let datePinnedByExplicitArg = false;
let previousStudyQueueForUndo: DailyStudyRecommendation[] | null = null;
let skippedDueReviewIds: string[] = [];
const pendingCoverUriByBookId = new Map<string, string>();
const pendingCoverUriByTitle = new Map<string, string>();
const inFlightPrivateBookCoverLoads = new Map<string, Promise<string | null>>();
const failedPrivateBookCoverKeys = new Set<string>();
const inFlightTurnGroundingByKey = new Map<
  string,
  Promise<TurnGroundingSnapshot | null>
>();
const turnToolCitationsByTurnId = new Map<string, TurnGroundingCitation[]>();
let latestToolCitationsForSession: {
  sessionId: string;
  turnId: string | null;
  citations: TurnGroundingCitation[];
} | null = null;
let voiceContextSyncSeq = 0;

const TURN_GROUNDING_WIRE_MARKER = '\n\n[本轮知识库参考依据·仅模型可见]\n';

function mergeTurnCitationsUnique(
  existing: readonly TurnGroundingCitation[] | undefined,
  incoming: readonly TurnGroundingCitation[]
): TurnGroundingCitation[] {
  const out: TurnGroundingCitation[] = [];
  const seen = new Set<string>();
  for (const item of [...(existing ?? []), ...incoming]) {
    const key = item.cardId.trim();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

function stripUiTranscriptFields(
  entries: readonly VoiceTranscriptItem[]
): VoiceTranscriptEntry[] {
  return entries.map(
    ({ turnGrounding: _ignored, turnId: _ignoredTurnId, ...rest }) => rest
  );
}

function allocateVoiceTurnId(sessionId: string | null): string {
  voiceTurnSeq += 1;
  const sid = sessionId?.trim() || 'session';
  return `turn_${sid}_${voiceTurnSeq}`;
}

function resolveCurrentTurnUserUtterance(
  transcript: readonly VoiceTranscriptItem[],
  assistantIdx: number
): string | null {
  const assistantMsg = transcript[assistantIdx];
  if (!assistantMsg || assistantMsg.role !== 'assistant') {
    return null;
  }
  for (let i = assistantIdx - 1; i >= 0; i -= 1) {
    const candidate = transcript[i];
    if (!candidate) continue;
    // 严格止步于上一条助手消息：绝不跨轮借用上一轮用户的旧问题
    if (candidate.role === 'assistant') {
      break;
    }
    if (candidate.role === 'user') {
      if (
        assistantMsg.turnId &&
        candidate.turnId &&
        assistantMsg.turnId !== candidate.turnId
      ) {
        break;
      }
      if (isRealUserUtterance(candidate)) {
        return candidate.text.trim();
      }
    }
  }
  return null;
}
let pendingVoiceConnectAbortController: AbortController | null = null;
let activeVoiceSessionAbortController: AbortController | null = null;
const inFlightCoachAbortControllers = new Set<AbortController>();
const closedVoiceHandles = new WeakSet<VoiceSessionHandle>();

async function closeVoiceHandleOnce(
  handle: VoiceSessionHandle | null | undefined
): Promise<void> {
  if (!handle || closedVoiceHandles.has(handle)) {
    return;
  }
  closedVoiceHandles.add(handle);
  try {
    await handle.close();
  } catch {
    // ignore close error
  }
}
let pendingVoiceSettingsSync: Promise<unknown> = Promise.resolve();
let activeLiveTurnRole: 'user' | 'assistant' | null = null;
let voiceDurationTimer: ReturnType<typeof setInterval> | null = null;
let holdRecordingTimer: ReturnType<typeof setInterval> | null = null;
let pendingOutgoingAudioMeta: VoiceTranscriptAudioMeta | null = null;
let liveUserPcmChunks: string[] = [];
let liveAssistantPcmChunks: string[] = [];
const openAIAssistantPcm = new Map<string, { chunks: string[]; encodedLength: number } | null>();
const OPENAI_INTERRUPTED_PLAYBACK_TEXT = '语音回应（播放已中断）';
let pendingLiveUserWav: VoiceTranscriptAudioMeta | null = null;
let pendingLiveAssistantWav: {
  meta: VoiceTranscriptAudioMeta;
  turnSeq: number;
} | null = null;
let activeAssistantTurnSeq: number | null = null;
let liveAssistantTurnOpen = false;
const assistantTurnSeqByIndex = new Map<number, number>();
let voicePersistQueue: Promise<unknown> = Promise.resolve();
let fullSessionPlaybackRunId = 0;
let cancelFullSessionWaiter: (() => void) | null = null;
/** v5.4 音色试听单调序号，防止旧试听回调误清新一轮 isPreviewingVoiceTone */
let voiceTonePreviewSeq = 0;
let toastCounter = 0;

interface HoldRecordingBinding {
  boundSessionId: string;
  boundTransport: VoiceTransport;
  boundHandle: DeviceSpeechCapableHandle | null;
  boundToken: number;
  boundHoldGen: number;
  boundEpoch: number;
}

interface PendingVoiceClipOwner {
  sessionId: string | null;
  epoch: number;
  gen: number;
}

let activeHoldRecordingBinding: HoldRecordingBinding | null = null;
let pendingVoiceClipOwner: PendingVoiceClipOwner | null = null;

function abortPendingVoiceConnect(): void {
  const controller = pendingVoiceConnectAbortController;
  pendingVoiceConnectAbortController = null;
  if (controller && !controller.signal.aborted) {
    controller.abort();
  }
}

function abortActiveVoiceSessionSignal(): void {
  const controller = activeVoiceSessionAbortController;
  activeVoiceSessionAbortController = null;
  if (controller && !controller.signal.aborted) {
    controller.abort();
  }
}

function abortActiveBookDownload(): void {
  const controller = activeBookDownloadAbortController;
  activeBookDownloadAbortController = null;
  if (controller && !controller.signal.aborted) {
    controller.abort();
  }
}

function isSelectableReadingSource(source: BookSourceSummary): boolean {
  return source.enabled && source.mediaKind !== 'video' && source.mediaKind !== 'drama' &&
    !isUnavailableCuratedSource(source);
}

function resolveActiveBookSourceId(
  sources: readonly BookSourceSummary[],
  currentActiveId: string | null,
  preferredId?: string | null
): string | null {
  const isBookKind = (s: BookSourceSummary) =>
    (!s.mediaKind || s.mediaKind === 'book') && isSelectableReadingSource(s);
  if (
    preferredId &&
    sources.some((s) => s.id === preferredId && isBookKind(s))
  ) {
    return preferredId;
  }
  if (
    currentActiveId &&
    sources.some((s) => s.id === currentActiveId && isSelectableReadingSource(s))
  ) {
    return currentActiveId;
  }
  return sources.find(isBookKind)?.id ?? null;
}

function resolveMimeTypeForBookFormat(format: BookSourceFormat): string {
  switch (format) {
    case 'epub':
      return 'application/epub+zip';
    case 'pdf':
      return 'application/pdf';
    case 'docx':
      return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    case 'md':
      return 'text/markdown';
    case 'txt':
      return 'text/plain';
    case 'cbz':
      return 'application/vnd.comicbook+zip';
    case 'comic':
      return 'application/vnd.lumitalk.comic+json';
  }
}

function createTrackedCoachRequest(): {
  epoch: number;
  controller: AbortController;
  isEpochCurrent: () => boolean;
  cleanup: () => void;
} {
  const epoch = datasetEpoch;
  const controller = new AbortController();
  inFlightCoachAbortControllers.add(controller);
  return {
    epoch,
    controller,
    isEpochCurrent: () => epoch === datasetEpoch && !controller.signal.aborted,
    cleanup: () => {
      inFlightCoachAbortControllers.delete(controller);
    },
  };
}

function abortAllInFlightCoachRequests(): void {
  for (const controller of inFlightCoachAbortControllers) {
    if (!controller.signal.aborted) {
      controller.abort();
    }
  }
  inFlightCoachAbortControllers.clear();
}

interface PendingTurnAudioState {
  turnSeq: number;
  sessionId: string | null;
  originHandle: DeviceSpeechCapableHandle | null;
  originGen: number;
  originEpoch: number;
  clip: RecordedVoiceClip;
  audioMeta: VoiceTranscriptAudioMeta;
  recognizedText: string;
  consumed: boolean;
  toolCallActive: boolean;
  completed: boolean;
  resolveWaiter: () => void;
}

let turnAudioSeqCounter = 0;
let pendingTurnAudioState: PendingTurnAudioState | null = null;

function resetLivePcmBuffers(): void {
  clearCaption();
  liveMeter.reset();
  liveUserPcmChunks = [];
  liveAssistantPcmChunks = [];
  openAIAssistantPcm.clear();
  pendingLiveUserWav = null;
  pendingLiveAssistantWav = null;
  activeAssistantTurnSeq = null;
  expectedAssistantTurnSeq = null;
  liveAssistantTurnOpen = false;
  assistantTurnSeqByIndex.clear();
}

function rememberOpenAIAssistantPcm(responseId: string, pcm: string, save: boolean): void {
  if (!save) {
    openAIAssistantPcm.set(responseId, null);
    return;
  }
  if (!openAIAssistantPcm.has(responseId)) {
    openAIAssistantPcm.set(responseId, { chunks: [], encodedLength: 0 });
  }
  const audio = openAIAssistantPcm.get(responseId);
  if (audio && audio.encodedLength < Math.ceil(MAX_PCM_CONCAT_BYTES / 3) * 4) {
    audio.chunks.push(pcm);
    audio.encodedLength += pcm.length;
  }
}

function discardUnsavedCallAudio(): void {
  liveUserPcmChunks = [];
  liveAssistantPcmChunks = [];
  pendingLiveUserWav = null;
  pendingLiveAssistantWav = null;
  for (const responseId of openAIAssistantPcm.keys()) openAIAssistantPcm.set(responseId, null);
}

function clearPendingVoiceClipOwner(): void {
  pendingVoiceClipOwner = null;
}

function cancelFullSessionReplayLoop(): void {
  fullSessionPlaybackRunId += 1;
  if (cancelFullSessionWaiter) {
    const cancel = cancelFullSessionWaiter;
    cancelFullSessionWaiter = null;
    cancel();
  }
}

function enqueueVoicePersist(
  task: () => Promise<unknown>,
  capturedEpoch = datasetEpoch
): void {
  voicePersistQueue = voicePersistQueue
    .then(() => {
      if (capturedEpoch !== datasetEpoch) {
        return undefined;
      }
      return task();
    })
    .catch(() => undefined);
}

function stopVoiceDurationTimer(): void {
  if (voiceDurationTimer !== null) {
    clearInterval(voiceDurationTimer);
    voiceDurationTimer = null;
  }
}

function stopHoldRecordingTimer(): void {
  if (holdRecordingTimer !== null) {
    clearInterval(holdRecordingTimer);
    holdRecordingTimer = null;
  }
}

function getRuntime(): AppRuntime {
  return getAppRuntime();
}

function getServices(): AppRuntimeServices {
  return getRuntime().services;
}

function resolveVoiceSpeechCapability(): SpeechRecognitionCapability {
  try {
    return (
      voiceClipRecorder.getSpeechRecognitionCapability?.() ??
      getSpeechRecognitionCapability()
    );
  } catch {
    return getSpeechRecognitionCapability();
  }
}

function createInitialDataState() {
  const initialDate = resolveTodayLocalDate();
  return {
    initialized: false,
    loading: false,
    error: null as string | null,
    todayDate: initialDate,
    lastLoadedDate: initialDate,
    datasetEpoch,

    todayCheckin: null as DailyCheckin | null,
    recommendedAction: null as MicroAction | null,
    xpTotals: { ...ZERO_XP_TOTALS },
    radarScores: { ...ZERO_RADAR_SCORES },
    streak: { ...EMPTY_STREAK },
    recentThoughts: [] as ThoughtRecord[],
    dailyStudyQueue: [] as DailyStudyRecommendation[],
    studyShuffleSeed: 0,
    previousHeroLessonId: null as string | null,
    dailyIntensity: '3min' as DailyIntensityLevel,
    weeklyGrowthReport: null as WeeklyGrowthReport | null,
    favoriteReplies: [] as FavoriteReplyItem[],
    goodThingsError: null as string | null,
    goodThingsFieldError: null as {
      itemIndex?: number;
      excessChars?: number;
      message: string;
    } | null,
    upcomingReminders: [] as UpcomingDateReminder[],

    knowledgeItems: [] as KnowledgeItem[],
    customCheckinTasks: [] as CustomCheckinTask[],
    bookShelf: [] as EnhancedBookShelfItem[],
    continueLearning: null as ContinueLearningState | null,
    libraryStats: { ...EMPTY_LIBRARY_STATS },
    lastStudiedCardId: null as string | null,
    readingProgressByBook: {} as Record<string, PersistedBookReadingProgress>,
  webnovelDirectoriesByBookId: {} as Record<string, WebnovelDirectory>,
    readerFontSize: DEFAULT_READER_FONT_SIZE,
    readerNightMode: false,
    showGrowthWidgets: true,
    voiceOrbStyle: DEFAULT_VOICE_ORB_STYLE,
    uiPreset: DEFAULT_UI_PRESET,
    uiIcon: 'auto' as const,
    uiTheme: DEFAULT_UI_THEME,
    uiDensity: DEFAULT_UI_DENSITY,
    readerLineHeight: DEFAULT_READER_LINE_HEIGHT,
    readerFontFamily: DEFAULT_READER_FONT_FAMILY,
    readingNotes: [] as ReadingNoteItem[],
    pendingPracticePassage: null as PendingPracticePassage | null,
    activePracticePassage: null as BoundPracticePassage | null,
    userInterests: [] as UserInterestId[],
    hasCompletedInterestOnboarding: false,
    bookCoversByBookId: {} as Record<string, string>,
    personalCoversByBookId: {} as Record<string, string>,
    bookCategoriesByBookId: {} as Record<string, string>,
    bookSourceCoversBySourceId: {} as Record<
      string,
      BookSourceCoversIndex | null
    >,
    privateBookCoverDataUris: {} as Record<string, string>,
    appRuntimeVersion: null as string | null,
    autoCheckUpdates: true,
    ignoredUpdateVersion: null as string | null,
    lastUpdateCheckedAt: null as string | null,
    updateCheckStatus: 'idle' as
      | 'idle'
      | 'checking'
      | 'available'
      | 'up_to_date'
      | 'no_release'
      | 'error',
    updateRelease: null as GitHubReleaseInfo | null,
    updateErrorMessage: null as string | null,
    updatePromptVisible: false,
    updateDownloadStatus: 'idle' as
      | 'idle'
      | 'downloading'
      | 'downloaded'
      | 'permission_required'
      | 'installing'
      | 'error',
    updateDownloadProgress: null as ApkDownloadProgress | null,
    updateDownloadError: null as string | null,
    updateDownloadedFileName: null as string | null,
    updateDownloadedFilePath: null as string | null,
    updateChecksumVerified: false,
    knowledgeFilter: {} as KnowledgeListFilter,
    knowledgeQuery: '',
    selectedKnowledgeId: null as string | null,
    curriculumProgress: [] as CurriculumProgress[],
    lastQuizResult: null as SubmitKnowledgeQuizResult | null,

    voiceScreenFocused: true,
    voiceQuietTextMode: false,
    voiceCapturePaused: false,
    voiceBookScope: 'all' as VoiceBookScope,
    lastScopedBookTarget: null as ScopedBookTarget | null,
    activeDialogueScenario: null as DialogueScenarioTemplate | null,
    recentDialogueScenarioIds: [] as string[],
    chapterScenariosCache: {} as Record<string, DialogueScenarioTemplate[]>,
    generatingChapterScenarios: false,
    lastTurnGrounding: null as TurnGroundingSnapshot | null,
    interruptedVoiceSession: null as InterruptedVoiceSessionSnapshot | null,
    voiceMode: 'kb_rag' as VoiceMode,
    voiceTopicId: 'free_chat' as VoiceConversationTopicId,
    voiceLiveCoachingEnabled: true,
    voiceBookId: null as string | null,
    voiceBookTitle: null as string | null,
    voiceChapterId: null as string | null,
    voiceChapterTitle: null as string | null,
    voiceOpeningPrompt: null as string | null,
    voiceStatus: 'idle' as VoiceLiveStatus,
    voiceTransport: null as VoiceTransport | null,
    voiceIsDemo: false,
    voiceMuted: false,
    voiceMicActive: false,
    voiceDurationSec: 0,
    voiceError: null as string | null,
    voiceErrorMessage: null as string | null,
    activeVoiceSessionId: null as string | null,
    voiceLoadedKnowledgeIds: [] as string[],
    voiceTranscript: [] as VoiceTranscriptItem[],
    voiceCitedKnowledgeIds: [] as string[],
    voiceProsody: null as ProsodyMetrics | null,
    voiceSessions: [] as VoiceSession[],
    recentVoiceSessions: [] as VoiceSession[],
    viewingHistoryVoiceSession: null as VoiceSession | null,
    voiceHistoryVisible: false,
    lastFinishedVoiceSession: null as VoiceSession | null,
    voiceForcedOfflineForLocalOnly: false,
    voiceLocalOnlyNotice: null as string | null,
    voiceSpeechCapability: resolveVoiceSpeechCapability(),
    speakingTrend: { ...EMPTY_TREND },
    lastVoiceReview: null as RoleplayReview | null,
    isHoldRecording: false,
    holdRecordingSec: 0,
    holdInterimTranscript: '',
    voiceSubmitting: false,
    pendingVoiceClip: null as RecordedVoiceClip | null,
    playingAudioKey: null as string | null,
    isPlayingFullSession: false,
    fullSessionPlayingIndex: null as number | null,
    isPreviewingVoiceTone: false,

    coachSessions: [] as CoachSession[],
    activeRoleplaySession: null as CoachSession | null,
    roleplayMessages: [] as CoachMessage[],
    roleplayLoading: false,
    coachInputError: null as string | null,
    lastRoleplayReview: null as RoleplayReview | null,
    roleplayEndpointNotice: null as string | null,
    roleplayFallbackNotice: null as string | null,
    advisorLoading: false,
    advisorProfileId: null as string | null,
    advisorSelectedFields: [] as ProfileDraftField[],
    advisorDraftSummary: '',
    advisorConfirmedSummary: null as string | null,
    lastAdvisorResult: null as AdvisorResult | null,
    lastAdvisorSnippets: [] as AdvisorKnowledgeSnippet[],

    careProfiles: [] as CareProfile[],
    selectedCareProfileId: null as string | null,
    careNotesByProfile: {} as Record<string, CareNote[]>,

    endpoints: [] as EndpointConfig[],
    activeEndpoint: null as EndpointConfig | null,
    activeEndpointHasApiKey: false,
    voiceEndpoint: null as EndpointConfig | null,
    hasVoiceApiKey: false,
    channelDiagnostics: null as ChannelDiagnostics | null,
    voicePreferences: {
      channel: 'auto',
      voiceEndpointId: null,
      allowUserNoteInVoiceTools: false,
      geminiVoiceName: DEFAULT_GEMINI_LIVE_VOICE,
      geminiLiveVoiceId: DEFAULT_FEATURED_LIVE_VOICE,
      autoMatchRoleVoice: false,
      localTtsVoiceId: null,
      ttsRate: DEFAULT_TTS_RATE,
      autoSpeakReplies: true,
    } as VoicePreferences,
    connectionTestResult: null as LLMConnectionTestResult | null,

    bookSources: [] as BookSourceSummary[],
    activeBookSourceId: null as string | null,
    bookSourceCatalogs: {} as Record<string, BookSourceCatalogEntry>,
    bookSourceCatalogStatusById: {} as Record<string, BookSourceCatalogStatus>,
    bookSourceLoading: false,
    bookSourceLoadingMore: false,
    bookSourceError: null as string | null,
    bookSourceTestResult: null as BookSourceTestResult | null,
    bookDownloadProgress: null as BookDownloadProgressState | null,
    bookSourceDownloadStage: 'idle' as BookSourceDownloadStage,

    toast: null as ToastMessage | null,
  };
}

export const useAppStore = create<AppStoreState>((set, get) => {
  let historyOpenSeq = 0;
  let scenarioRequestSeq = 0;
  let pendingScenarioRequest: AbortController | null = null;
  const cancelScenarioRequest = () => {
    if (!pendingScenarioRequest) return;
    scenarioRequestSeq += 1;
    pendingScenarioRequest.abort();
    pendingScenarioRequest = null;
    set({ generatingChapterScenarios: false });
  };
  const pushToast = (message: string, type: ToastType = 'info') => {
    const cleaned = message.trim();
    if (!cleaned) return;
    toastCounter += 1;
    // 单全局提示槽位：新提示立即替换旧提示，绝不重复堆叠
    set({ toast: { id: toastCounter, type, message: cleaned } });
  };

  // 切换时立即更新预览，异步存储按点击顺序写入，避免慢写回覆盖后续选择。
  let readerPrefsWrites = Promise.resolve();
  let lastSavedPrefs: StoredReaderPreferences | undefined;
  const updateReaderPrefs = (patch: Partial<StoredReaderPreferences>) => {
    lastSavedPrefs ??= readerPrefsSnapshot(get());
    set(patch);
    const prefs = readerPrefsSnapshot(get());
    const write = readerPrefsWrites.then(async () => {
      const saved = await writeStoredReaderPrefs(prefs);
      if (readerPrefsWrites !== write) {
        if (saved) lastSavedPrefs = prefs;
        return;
      }
      const fallback = lastSavedPrefs;
      lastSavedPrefs = undefined;
      if (saved || !fallback) return;
      const changedAppearance = prefs.uiPreset !== fallback.uiPreset ||
        prefs.uiIcon !== fallback.uiIcon || prefs.uiTheme !== fallback.uiTheme;
      if (changedAppearance || prefs.voiceOrbStyle !== fallback.voiceOrbStyle) {
        const { uiPreset, uiIcon, uiTheme, voiceOrbStyle } = fallback;
        set({ uiPreset, uiIcon, uiTheme, voiceOrbStyle });
        pushToast(changedAppearance
          ? '风格未能保存，已恢复之前的搭配。'
          : '语音球样式未能保存，请检查设备存储空间。', 'warning');
      }
    });
    readerPrefsWrites = write;
    return write;
  };

  // Commit the full note collection once per edit. A quota failure must keep
  // the previous UI snapshot and must not discard the next queued edit.
  let noteWrites = Promise.resolve();
  let noteLocks = 0;
  const commitCheckins = async (before: CustomCheckinTask[], next: CustomCheckinTask[]) => {
    const epoch = datasetEpoch;
    try {
      await pendingReadingWrites.run(CUSTOM_CHECKIN_TASKS_STORAGE_KEY, async () => {
        if (noteLocks || epoch !== datasetEpoch || before !== get().customCheckinTasks) {
          throw new Error('打卡列表已变化');
        }
        await getPreferencesStorage().setItem(CUSTOM_CHECKIN_TASKS_STORAGE_KEY, JSON.stringify(next));
        if (epoch !== datasetEpoch) throw new Error('数据已切换');
        set({ customCheckinTasks: next });
      });
      return true;
    } catch {
      pushToast('打卡更改未保存，请检查本机存储后重试。', 'error');
      return false;
    }
  };
  const withoutNoteEdits = <Args extends unknown[], R>(run: (...args: Args) => Promise<R>) =>
    async (...args: Args): Promise<R> => {
      noteLocks++;
      try { return await run(...args); }
      finally { noteLocks--; }
    };

  // 从读取待删卡片开始，到刷新书架结束，不允许同一本书再发起续抓。
  const deletingBooks = new Set<string>();
  const withBookRemoval = (remove: AppStoreState['deleteBooksFromShelf']): AppStoreState['deleteBooksFromShelf'] =>
    async (bookIds, options) => {
      const ids = [...new Set(bookIds.map(id => id.trim()).filter(Boolean))];
      if (noteLocks || ids.some(id => deletingBooks.has(id))) throw new Error('正在更新书库，请稍后重试。');
      for (const id of ids) {
        deletingBooks.add(id);
        invalidateWebnovelRequests(id);
      }
      try { return await remove(ids, options); }
      finally { for (const id of ids) deletingBooks.delete(id); }
    };

  const changeNotes = (edit: (notes: ReadingNoteItem[]) => ReadingNoteItem[]) => {
    if (noteLocks) throw new Error('正在更新书库，请稍后重试。');
    const epoch = datasetEpoch;
    const commit = noteWrites.then(async () => {
      const stale = '书库已更新，请重新打开这条笔记。';
      if (epoch !== datasetEpoch) throw new Error(stale);
      const before = get().readingNotes;
      const next = edit(before);
      if (next === before) return;
      try {
        await writeStoredReadingNotes(next, { throwOnError: true });
      } catch {
        throw new Error('未能写入本机，请检查可用空间后重试。');
      }
      if (epoch !== datasetEpoch || before !== get().readingNotes) throw new Error(stale);
      set({ readingNotes: next });
    });
    noteWrites = commit.catch(() => undefined);
    return commit;
  };

  const computeWeeklyGrowthReport = async (
    today: LocalDateString,
    xpTotals: DimensionXpTotals,
    knowledgeItemsOverride?: KnowledgeItem[],
    voiceSessionsOverride?: VoiceSession[]
  ): Promise<WeeklyGrowthReport | null> => {
    try {
      const repo = getRuntime().repository;
      const [checkins, xpLedger, rewardEvents, voiceSessions, knowledgeItems] =
        await Promise.all([
          repo.growthRepo.listCheckins(),
          repo.growthRepo.listXpLedger(),
          repo.growthRepo.listRewardEvents(),
          voiceSessionsOverride
            ? Promise.resolve(voiceSessionsOverride)
            : repo.voiceRepo.listSessions({summary: true}),
          knowledgeItemsOverride
            ? Promise.resolve(knowledgeItemsOverride)
            : repo.knowledgeRepo.listItems(),
        ]);
      return buildWeeklyGrowthReport({
        checkins,
        voiceSessions,
        knowledgeItems,
        xpTotals,
        today,
        xpLedger,
        rewardEvents,
      });
    } catch {
      return null;
    }
  };

  // 同一批数据内，先发起的慢请求不能覆盖已呈现的新记录。单独刷新书库和今日互不取消。
  let refreshSequence = 0;
  let libraryPublished = 0;
  let growthPublished = 0;
  let fullPublished = 0;

  const growthFields = (snapshot: TodayStateSnapshot, weeklyGrowthReport: WeeklyGrowthReport | null) => {
    const { date, ...fields } = snapshot;
    return { ...fields, todayDate: date, lastLoadedDate: date, weeklyGrowthReport };
  };

  const refreshTodayAndGrowth = async (
    dateOverride?: LocalDateString,
    shuffleSeedOverride?: number,
    sharedKnowledge = getServices().knowledge.listKnowledge()
  ) => {
    const seq = ++refreshSequence;
    const capturedEpoch = datasetEpoch;
    const services = getServices();
    const targetDate = dateOverride ?? get().todayDate;
    const shuffleSeed =
      shuffleSeedOverride !== undefined
        ? shuffleSeedOverride
        : get().studyShuffleSeed;
    const [todayState, knowledgeItems] = await Promise.all([
      services.checkin.loadTodayState(targetDate, { shuffleSeed, sharedKnowledge }),
      sharedKnowledge,
    ]);
    if (capturedEpoch !== datasetEpoch || seq < growthPublished) {
      return;
    }
    const weeklyGrowthReport = await computeWeeklyGrowthReport(
      todayState.date,
      todayState.xpTotals,
      knowledgeItems
    );
    if (capturedEpoch !== datasetEpoch || seq < growthPublished) {
      return;
    }
    const latestItems = seq < libraryPublished ? allKnowledgeItemsSnapshot : knowledgeItems;
    const libraryStats = deriveLibraryStats(latestItems, todayState.date, get().favoriteReplies.length);
    growthPublished = seq;
    set({ ...growthFields(todayState, weeklyGrowthReport), libraryStats });
  };

  const getCatalogCoverLookup = (
    override?: Partial<CatalogCoverLookupContext>
  ): CatalogCoverLookupContext => {
    const s = get();
    return {
      bookSources: override?.bookSources ?? s.bookSources,
      bookSourceCatalogs: override?.bookSourceCatalogs ?? s.bookSourceCatalogs,
      bookSourceCoversBySourceId:
        override?.bookSourceCoversBySourceId ?? s.bookSourceCoversBySourceId,
      privateBookCoverDataUris:
        override?.privateBookCoverDataUris ?? s.privateBookCoverDataUris,
      personalCoversByBookId: override?.personalCoversByBookId ?? s.personalCoversByBookId,
      bookCategoriesByBookId:
        override?.bookCategoriesByBookId ?? s.bookCategoriesByBookId,
    };
  };

  const clearPrivateBookCoverCacheForSource = (sourceId: string): void => {
    const cleanSourceId = sourceId.trim();
    const prefix = `${cleanSourceId}:`;
    if (prefix === ':') return;
    bumpBookSourceConfigVersion(cleanSourceId);
    for (const key of Array.from(inFlightPrivateBookCoverLoads.keys())) {
      if (key.startsWith(prefix)) {
        inFlightPrivateBookCoverLoads.delete(key);
      }
    }
    for (const key of Array.from(failedPrivateBookCoverKeys.values())) {
      if (key.startsWith(prefix)) {
        failedPrivateBookCoverKeys.delete(key);
      }
    }
    set((state) => {
      let changed = false;
      const next: Record<string, string> = {};
      for (const [k, v] of Object.entries(state.privateBookCoverDataUris)) {
        if (k.startsWith(prefix)) {
          changed = true;
        } else {
          next[k] = v;
        }
      }
      return changed ? { privateBookCoverDataUris: next } : state;
    });
  };

  const resolveValidBoundPassage = (
    explicitPassage: BoundPracticePassage | null | undefined,
    targetBookId: string | null
  ): BoundPracticePassage | null => {
    const state = get();
    const candidate: BoundPracticePassage | null =
      explicitPassage ??
      state.activePracticePassage ??
      (state.pendingPracticePassage
        ? {
            passage: state.pendingPracticePassage.passage,
            bookId: state.pendingPracticePassage.bookId,
            bookTitle: state.pendingPracticePassage.bookTitle,
            chapterId: state.pendingPracticePassage.chapterId,
            chapterTitle: state.pendingPracticePassage.chapterTitle,
            cardId: state.pendingPracticePassage.cardId,
            paragraphIndex: null,
            localOnly: state.pendingPracticePassage.localOnly,
          }
        : null);
    if (!candidate || !candidate.passage.trim()) {
      return null;
    }
    if (
      candidate.bookId &&
      targetBookId &&
      candidate.bookId.trim() !== targetBookId.trim()
    ) {
      return null;
    }
    return candidate;
  };

  const isTargetLocalOnly = (params: {
    bookId: string | null;
    chapterId: string | null;
    cardId: string | null;
    boundPassage?: BoundPracticePassage | null;
  }): boolean => {
    if (params.boundPassage?.localOnly === true) {
      return true;
    }
    const items =
      allKnowledgeItemsSnapshot.length > 0
        ? allKnowledgeItemsSnapshot
        : get().knowledgeItems;
    // v5.3 与 voiceUseCases.ts 对齐：指定明确 cardId 且在库中找到该卡时，以该卡自身 localOnly 为准，
    // 不因同章存在另一张 localOnly 兄弟卡就误杀允许联网的 C1（在线指令与工具检索均会过滤兄弟 localOnly 卡）。
    if (params.cardId) {
      const card = items.find((item) => item.id === params.cardId);
      if (card && (!params.bookId || shelfGroupId(card) === params.bookId)) {
        return card.localOnly === true;
      }
    }
    if (params.bookId && params.chapterId) {
      const chapterCards = items.filter(
        (item) =>
          shelfGroupId(item) === params.bookId && item.chapterId?.trim() === params.chapterId
      );
      if (
        chapterCards.length > 0 &&
        chapterCards.every((item) => item.localOnly === true)
      ) {
        return true;
      }
      return false;
    }
    if (params.bookId && !params.chapterId && !params.cardId) {
      const bookCards = items.filter((item) => shelfGroupId(item) === params.bookId);
      if (
        bookCards.length > 0 &&
        bookCards.every((item) => item.localOnly === true)
      ) {
        return true;
      }
      const book = get().getBookById(params.bookId);
      if (book && book.totalCards > 0 && book.localOnlyCount >= book.totalCards) {
        return true;
      }
    }
    return false;
  };

  const isCurrentTargetLocalOnlyForActiveVoice = (): boolean => {
    const cur = get();
    if (cur.voiceForcedOfflineForLocalOnly) {
      return true;
    }
    if (cur.activePracticePassage?.localOnly === true) {
      return true;
    }
    const items =
      allKnowledgeItemsSnapshot.length > 0
        ? allKnowledgeItemsSnapshot
        : cur.knowledgeItems;
    if (cur.voiceLoadedKnowledgeIds.length > 0) {
      for (const id of cur.voiceLoadedKnowledgeIds) {
        const card = items.find((item) => item.id === id);
        if (card?.localOnly === true) {
          return true;
        }
      }
    }
    const scopedBookId = cur.voiceBookId?.trim() || null;
    if (scopedBookId) {
      const scopedChapterId = cur.voiceChapterId?.trim() || null;
      const scopedCardId =
        cur.voiceLoadedKnowledgeIds[0]?.trim() ||
        (cur.lastScopedBookTarget?.bookId === scopedBookId
          ? cur.lastScopedBookTarget.cardId?.trim() || null
          : null) ||
        cur.selectedKnowledgeId?.trim() ||
        null;
      return isTargetLocalOnly({
        bookId: scopedBookId,
        chapterId: scopedChapterId,
        cardId: scopedCardId,
        boundPassage: cur.activePracticePassage,
      });
    }
    return false;
  };

  const extractToolCitationsFromResult = (
    result: VoiceToolExecutionResult
  ): TurnGroundingCitation[] => {
    const extracted: TurnGroundingCitation[] = [];
    const seenCardIds = new Set<string>();
    const allItems =
      allKnowledgeItemsSnapshot.length > 0
        ? allKnowledgeItemsSnapshot
        : get().knowledgeItems;
    const itemById = new Map<string, KnowledgeItem>();
    for (const it of allItems) {
      itemById.set(it.id, it);
    }

    const rawItems = Array.isArray(result.response?.items)
      ? (result.response.items as Array<Record<string, unknown>>)
      : [];
    for (const raw of rawItems) {
      const cid =
        (typeof raw.cardId === 'string' && raw.cardId.trim()) ||
        (typeof raw.id === 'string' && raw.id.trim()) ||
        '';
      if (!cid || seenCardIds.has(cid)) continue;
      seenCardIds.add(cid);
      const localItem = itemById.get(cid);
      const bookId =
        (typeof raw.bookId === 'string' && raw.bookId.trim()) ||
        bookOwnerId(localItem);
      const bookTitle =
        (typeof raw.bookTitle === 'string' && raw.bookTitle.trim()) ||
        localItem?.bookTitle?.trim() ||
        localItem?.sourceLabel?.trim() ||
        '';
      const chapterTitle =
        (typeof raw.chapterTitle === 'string' && raw.chapterTitle.trim()) ||
        localItem?.chapterTitle?.trim() ||
        '';
      const cardTitle =
        (typeof raw.title === 'string' && raw.title.trim()) ||
        localItem?.title?.trim() ||
        '知识卡';
      const excerpt =
        (typeof raw.rawExcerpt === 'string' && raw.rawExcerpt.trim()) ||
        (typeof raw.summary === 'string' && raw.summary.trim()) ||
        (typeof raw.coreMechanism === 'string' && raw.coreMechanism.trim()) ||
        readingPracticeText(localItem?.rawSourceText).slice(0, 220) ||
        localItem?.summary?.trim() ||
        '';
      extracted.push({
        cardId: cid,
        bookId,
        bookTitle,
        chapterTitle,
        cardTitle,
        excerpt: excerpt.slice(0, 220),
      });
    }

    for (const cidRaw of result.citedKnowledgeIds) {
      const cid = cidRaw.trim();
      if (!cid || seenCardIds.has(cid)) continue;
      seenCardIds.add(cid);
      const localItem = itemById.get(cid);
      if (!localItem) continue;
      extracted.push({
        cardId: localItem.id,
        bookId: bookOwnerId(localItem),
        bookTitle:
          localItem.bookTitle?.trim() || localItem.sourceLabel?.trim() || '',
        chapterTitle: localItem.chapterTitle?.trim() || '',
        cardTitle: localItem.title?.trim() || '知识卡',
        excerpt: (
          readingPracticeText(localItem.rawSourceText) ||
          localItem.coreMechanism?.trim() ||
          localItem.summary?.trim() ||
          ''
        ).slice(0, 220),
      });
    }

    return extracted;
  };

  const filterAllowedOnlineCitations = (
    citations: readonly TurnGroundingCitation[]
  ): TurnGroundingCitation[] => {
    const allItems =
      allKnowledgeItemsSnapshot.length > 0
        ? allKnowledgeItemsSnapshot
        : get().knowledgeItems;
    const localOnlyIdSet = new Set<string>();
    for (const it of allItems) {
      if (it.localOnly === true) {
        localOnlyIdSet.add(it.id);
      }
    }
    return citations.filter(
      (c) =>
        Boolean(c.cardId?.trim()) && !localOnlyIdSet.has(c.cardId.trim())
    );
  };

  const buildGroundingWirePayload = (
    userText: string,
    citations: readonly TurnGroundingCitation[]
  ): string => {
    const lines = citations
      .slice(0, 3)
      .map((c, idx) => {
        const sourceLabel = [c.bookTitle, c.chapterTitle]
          .filter((part) => Boolean(part && part.trim()))
          .join(' · ');
        const excerptClean = (c.excerpt || '')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 180);
        const titlePrefix = sourceLabel ? `《${sourceLabel}》` : '';
        const cardLabel = c.cardTitle?.trim() ? `「${c.cardTitle.trim()}」` : '';
        return `${idx + 1}. ${titlePrefix}${cardLabel}：${excerptClean}`;
      })
      .join('\n');
    if (!lines) return userText;
    return `${userText}${TURN_GROUNDING_WIRE_MARKER}${lines}\n[请严格基于上述参考依据或知识库工具检索结果作答，严禁编造未提供的原书内容]`;
  };

  const resolveToolCitationsForTurn = (
    sessionId: string | null | undefined,
    turnId?: string | null
  ): TurnGroundingCitation[] => {
    if (turnId && turnToolCitationsByTurnId.has(turnId)) {
      return turnToolCitationsByTurnId.get(turnId) ?? [];
    }
    if (
      latestToolCitationsForSession &&
      sessionId &&
      latestToolCitationsForSession.sessionId === sessionId &&
      (!turnId ||
        !latestToolCitationsForSession.turnId ||
        latestToolCitationsForSession.turnId === turnId)
    ) {
      return latestToolCitationsForSession.citations;
    }
    return [];
  };

  const buildToolRetrievedSnapshot = (
    toolCitations: readonly TurnGroundingCitation[],
    scope: VoiceBookScope,
    boundPassageText?: string | null
  ): TurnGroundingSnapshot => ({
    status: 'grounded',
    scope,
    citations: [...toolCitations],
    toolCitations: [...toolCitations],
    evidenceKind: 'tool_retrieved',
    sentToModel: true,
    ...(boundPassageText ? { boundPassage: boundPassageText } : {}),
  });

  const applyTurnGroundingToAssistantIndex = (params: {
    assistantEntryIndex: number;
    snapshot: TurnGroundingSnapshot;
    turnId?: string;
  }): void => {
    set((cur) => {
      const idx = params.assistantEntryIndex;
      const target = cur.voiceTranscript[idx];
      const nextTranscript =
        target && target.role === 'assistant'
          ? cur.voiceTranscript.map((item, i) =>
              i === idx
                ? {
                    ...item,
                    ...(params.turnId ? { turnId: params.turnId } : {}),
                    turnGrounding: params.snapshot,
                  }
                : item
            )
          : cur.voiceTranscript;
      const nextCited =
        params.snapshot.citations.length > 0
          ? dedupeCleanStrings([
              ...cur.voiceCitedKnowledgeIds,
              ...params.snapshot.citations.map((c) => c.cardId),
            ])
          : cur.voiceCitedKnowledgeIds;
      return {
        voiceTranscript: nextTranscript,
        lastTurnGrounding: params.snapshot,
        voiceCitedKnowledgeIds: nextCited,
      };
    });
  };

  const attachTurnGroundingToSessionTurn = async (params: {
    sessionId: string;
    userUtterance: string;
    assistantEntryIndex: number;
    capturedEpoch: number;
    capturedToken: number;
    turnId?: string;
    sentCitationsToModel?: boolean;
  }): Promise<TurnGroundingSnapshot | null> => {
    const utterance = params.userUtterance.trim();
    const state = get();
    const toolCitations = resolveToolCitationsForTurn(
      params.sessionId,
      params.turnId
    );
    const scopedBookId = state.voiceBookId;
    const scopedChapterId = state.voiceChapterId;
    const scopedCardId =
      state.selectedKnowledgeId ?? state.lastScopedBookTarget?.cardId ?? null;
    const boundPassage = resolveValidBoundPassage(null, scopedBookId);
    const isOffline = state.voiceTransport === 'device_speech';

    if (toolCitations.length > 0) {
      const toolSnapshot = buildToolRetrievedSnapshot(
        toolCitations,
        state.voiceBookScope,
        boundPassage?.passage?.trim() || null
      );
      if (
        params.capturedEpoch !== datasetEpoch ||
        params.capturedToken !== voiceStartToken ||
        get().activeVoiceSessionId !== params.sessionId
      ) {
        return null;
      }
      applyTurnGroundingToAssistantIndex({
        assistantEntryIndex: params.assistantEntryIndex,
        snapshot: toolSnapshot,
        turnId: params.turnId,
      });
      return toolSnapshot;
    }

    if (!utterance) return null;
    const turnKey = `${params.sessionId}:${params.assistantEntryIndex}`;
    const existingPromise = inFlightTurnGroundingByKey.get(turnKey);
    if (existingPromise) {
      return existingPromise;
    }
    const task = (async (): Promise<TurnGroundingSnapshot | null> => {
      try {
        const latestToolCits = resolveToolCitationsForTurn(
          params.sessionId,
          params.turnId
        );
        const rawSnapshot = await getServices().voice.resolveTurnGrounding({
          sessionId: params.sessionId,
          userUtterance: utterance,
          bookScope: state.voiceBookScope,
          scopedBookId,
          scopedChapterId,
          scopedCardId,
          boundPassage,
          isOffline,
          ...(latestToolCits.length > 0
            ? { toolCitations: latestToolCits }
            : {}),
        });
        if (
          params.capturedEpoch !== datasetEpoch ||
          params.capturedToken !== voiceStartToken ||
          get().activeVoiceSessionId !== params.sessionId
        ) {
          return null;
        }
        const postToolCits = resolveToolCitationsForTurn(
          params.sessionId,
          params.turnId
        );
        let finalSnapshot: TurnGroundingSnapshot = rawSnapshot;
        if (postToolCits.length > 0) {
          finalSnapshot = buildToolRetrievedSnapshot(
            postToolCits,
            state.voiceBookScope,
            rawSnapshot.boundPassage ?? boundPassage?.passage?.trim() ?? null
          );
        } else if (
          !isOffline &&
          params.sentCitationsToModel === false &&
          rawSnapshot.status === 'grounded' &&
          !rawSnapshot.boundPassage
        ) {
          // 在线模式既未随请求发送参考上下文，也未触发工具检索，绝不谎称模型已读该引用
          finalSnapshot = {
            ...rawSnapshot,
            status: 'scenario_only',
            citations: [],
            evidenceKind: 'scenario_only',
            sentToModel: false,
          };
        } else if (!isOffline && params.sentCitationsToModel === false) {
          finalSnapshot = {
            ...rawSnapshot,
            sentToModel: false,
            evidenceKind:
              rawSnapshot.status === 'not_found_in_scope'
                ? 'not_found_in_scope'
                : rawSnapshot.boundPassage
                  ? 'model_context'
                  : 'scenario_only',
          };
        }
        applyTurnGroundingToAssistantIndex({
          assistantEntryIndex: params.assistantEntryIndex,
          snapshot: finalSnapshot,
          turnId: params.turnId,
        });
        return finalSnapshot;
      } catch {
        inFlightTurnGroundingByKey.delete(turnKey);
        return null;
      }
    })();
    inFlightTurnGroundingByKey.set(turnKey, task);
    return task;
  };

  const refreshKnowledge = async (sharedKnowledge = getServices().knowledge.listKnowledge()) => {
    const seq = ++refreshSequence;
    const capturedEpoch = datasetEpoch;
    const services = getServices();
    const [allItems, curriculumProgress] = await Promise.all([
      sharedKnowledge, services.knowledge.listCurriculumProgress(),
    ]);
    if (capturedEpoch !== datasetEpoch || seq < libraryPublished) {
      return;
    }
    libraryPublished = seq;
    allKnowledgeItemsSnapshot = [...allItems];
    const currentState = get();
    const knowledgeItems = selectKnowledgeItems(allItems, {
      filter: currentState.knowledgeFilter, query: currentState.knowledgeQuery,
    });
    const libraryDerived = deriveLibraryState(
      allItems,
      currentState.todayDate,
      currentState.lastStudiedCardId,
      currentState.favoriteReplies.length,
      currentState.readingProgressByBook,
      currentState.bookCoversByBookId,
      getCatalogCoverLookup()
    );
    set({
      knowledgeItems,
      curriculumProgress,
      ...libraryDerived,
    });
    // v5.3 跨客户端撤权防护：若活跃在线会话曾发送过的卡片在最新库中变为 localOnly，立即断线或清空历史阻断重传
    if (capturedEpoch === datasetEpoch && hasActiveOnlineVoiceSession()) {
      await enforceSessionSentCardsPrivacyGuard({
        reason: '检测到知识卡已设为仅本机使用，已自动断开或清理在线上下文以防内容重传',
      });
    }
  };

  const refreshLibraryAndGrowth = async (today?: LocalDateString) => {
    const sharedKnowledge = getServices().knowledge.listKnowledge();
    await Promise.all([
      refreshKnowledge(sharedKnowledge),
      refreshTodayAndGrowth(today, undefined, sharedKnowledge),
    ]);
  };

  const refreshVoiceHistory = async (dateOverride?: LocalDateString) => {
    const capturedEpoch = datasetEpoch;
    const services = getServices();
    const targetDate = dateOverride ?? get().todayDate;
    const [voiceSessions, speakingTrend] = await Promise.all([
      services.voice.listVoiceSessions(undefined, true),
      services.voice.getSpeakingTrend(targetDate),
    ]);
    if (capturedEpoch !== datasetEpoch) {
      return;
    }
    set({
      voiceSessions,
      recentVoiceSessions: voiceSessions.slice(0, 5),
      speakingTrend,
    });
  };

  const ensureCurrentLocalDate = async (): Promise<LocalDateString> => {
    const liveToday = resolveTodayLocalDate();
    const wallDateChanged = liveToday !== lastObservedWallDate;
    if (wallDateChanged) {
      lastObservedWallDate = liveToday;
      datePinnedByExplicitArg = false;
    }
    if (datePinnedByExplicitArg && !wallDateChanged) {
      return get().todayDate;
    }
    if (liveToday !== get().todayDate || liveToday !== get().lastLoadedDate) {
      previousStudyQueueForUndo = null;
      set({ studyShuffleSeed: 0, previousHeroLessonId: null });
      await Promise.all([
        refreshTodayAndGrowth(liveToday, 0),
        refreshVoiceHistory(liveToday),
      ]);
    }
    return liveToday;
  };

  const ensureLatestVoiceSettingsSynced = async (
    sessionId: string,
    handle: DeviceSpeechCapableHandle,
    capturedEpoch: number
  ): Promise<boolean> => {
    await pendingVoiceSettingsSync.catch(() => undefined);
    if (
      capturedEpoch !== datasetEpoch ||
      get().activeVoiceSessionId !== sessionId ||
      activeVoiceHandle !== handle
    ) {
      return false;
    }

    const latestTopic = get().voiceTopicId;
    const targetSeq = voiceSettingsSeq;
    const needsSync =
      syncedVoiceSettingsSessionId !== sessionId ||
      syncedVoiceSettingsSeq < targetSeq ||
      syncedVoiceTopicId !== latestTopic;

    if (!needsSync) {
      return true;
    }

    const forceSyncTask = pendingVoiceSettingsSync
      .catch(() => undefined)
      .then(async () => {
        if (
          capturedEpoch !== datasetEpoch ||
          get().activeVoiceSessionId !== sessionId ||
          activeVoiceHandle !== handle
        ) {
          return;
        }
        const cur = get();
        const appliedSeq = voiceSettingsSeq;
        const appliedTopic = cur.voiceTopicId;
        await getServices().voice.updateVoiceSessionSettings(sessionId, {
          topicId: appliedTopic,
          enableLiveCoachingTips: cur.voiceLiveCoachingEnabled,
          handle,
        });
        if (
          capturedEpoch === datasetEpoch &&
          get().activeVoiceSessionId === sessionId &&
          activeVoiceHandle === handle
        ) {
          syncedVoiceSettingsSessionId = sessionId;
          syncedVoiceSettingsSeq = Math.max(syncedVoiceSettingsSeq, appliedSeq);
          syncedVoiceTopicId = appliedTopic;
        }
      });

    pendingVoiceSettingsSync = forceSyncTask;
    await forceSyncTask.catch(() => undefined);

    return (
      capturedEpoch === datasetEpoch &&
      get().activeVoiceSessionId === sessionId &&
      activeVoiceHandle === handle
    );
  };

  const attachLiveWavToTranscript = (
    role: 'user' | 'assistant',
    wav: VoiceTranscriptAudioMeta,
    sessionIdOverride?: string | null,
    targetAssistantTurnSeq?: number | null
  ): boolean => {
    let attached = false;
    let targetSessionId: string | null = sessionIdOverride ?? null;

    set((state) => {
      targetSessionId = state.activeVoiceSessionId ?? targetSessionId;
      let targetIdx = -1;
      for (let i = state.voiceTranscript.length - 1; i >= 0; i -= 1) {
        const item = state.voiceTranscript[i]!;
        // 用户原声只能补给当前这句。不能跳过键盘消息、助手回复或已有原声去找旧句。
        if (role === 'user' && (item.role !== 'user' || item.inputSource === 'typed' || item.audioUri)) break;
        if (item.role !== role || item.audioUri) {
          continue;
        }
        if (
          role === 'assistant' &&
          typeof targetAssistantTurnSeq === 'number'
        ) {
          const entryTurnSeq = assistantTurnSeqByIndex.get(i);
          if (entryTurnSeq !== targetAssistantTurnSeq) {
            continue;
          }
        }
        targetIdx = i;
        break;
      }
      if (targetIdx === -1) {
        return state;
      }

      attached = true;
      const target = state.voiceTranscript[targetIdx]!;
      const updatedEntry: VoiceTranscriptEntry = {
        ...target,
        audioUri: wav.audioUri,
        audioDurationSec: wav.audioDurationSec,
        audioMimeType: wav.audioMimeType,
      };
      const nextTranscript = state.voiceTranscript.map((item, idx) =>
        idx === targetIdx ? updatedEntry : item
      );

      let nextProsody = state.voiceProsody;
      if (
        role === 'user' &&
        !state.voiceIsDemo &&
        nextTranscript.some((item) => isRealUserUtterance(item))
      ) {
        const realTranscript = nextTranscript.filter(
          (item) => item.role !== 'user' || isRealUserUtterance(item)
        );
        nextProsody = estimateProsodyFromTranscript(
          realTranscript,
          Math.max(state.voiceDurationSec, wav.audioDurationSec ?? 0)
        );
      }

      return {
        voiceTranscript: nextTranscript,
        voiceProsody: nextProsody,
      };
    });

    if (attached && targetSessionId && wav.audioUri) {
      const sid = targetSessionId;
      const capturedEpoch = datasetEpoch;
      enqueueVoicePersist(
        () => getServices().voice.attachAudioToLatestTurn(sid, role, wav),
        capturedEpoch
      );
    }

    return attached;
  };

  const flushLiveUserPcm = (sessionIdOverride?: string | null): void => {
    if (liveUserPcmChunks.length === 0) return;
    const chunksSnapshot = liveUserPcmChunks;
    liveUserPcmChunks = [];
    const wav = buildTrimmedUserPcmWavDataUri(
      chunksSnapshot,
      PCM_INPUT_SAMPLE_RATE
    );
    if (!wav) return;

    const meta: VoiceTranscriptAudioMeta = {
      audioUri: wav.audioUri,
      audioDurationSec: wav.durationSec,
      audioMimeType: wav.mimeType,
    };
    const attached = attachLiveWavToTranscript('user', meta, sessionIdOverride);
    if (!attached) {
      pendingLiveUserWav = meta;
    }
  };

  const flushLiveAssistantPcm = (
    sessionIdOverride?: string | null,
    options?: {
      discardIfUnattached?: boolean;
      targetTurnSeq?: number | null;
      createInterruptedFallbackEntry?: boolean;
    }
  ): void => {
    if (liveAssistantPcmChunks.length === 0) return;
    const chunksSnapshot = liveAssistantPcmChunks;
    liveAssistantPcmChunks = [];
    const wav = buildPcmWavDataUri(chunksSnapshot, PCM_OUTPUT_SAMPLE_RATE);
    if (!wav) return;

    const effectiveTurnSeq =
      options?.targetTurnSeq !== undefined
        ? options.targetTurnSeq
        : activeAssistantTurnSeq;
    const meta: VoiceTranscriptAudioMeta = {
      audioUri: wav.audioUri,
      audioDurationSec: wav.durationSec,
      audioMimeType: wav.mimeType,
    };
    const attached = attachLiveWavToTranscript(
      'assistant',
      meta,
      sessionIdOverride,
      effectiveTurnSeq
    );
    if (!attached) {
      if (options?.createInterruptedFallbackEntry) {
        const timestamp = new Date().toISOString();
        const fallbackText = '语音回应（已中断）';
        const fallbackEntry: VoiceTranscriptEntry = {
          role: 'assistant',
          text: fallbackText,
          timestamp,
          audioUri: meta.audioUri,
          audioDurationSec: meta.audioDurationSec,
          audioMimeType: meta.audioMimeType,
        };
        let sidToPersist: string | null = sessionIdOverride ?? null;
        let durationForPersist = 0;
        set((state) => {
          sidToPersist = state.activeVoiceSessionId ?? sidToPersist;
          durationForPersist = Math.max(
            state.voiceDurationSec,
            meta.audioDurationSec ?? 0
          );
          const nextIdx = state.voiceTranscript.length;
          if (typeof effectiveTurnSeq === 'number') {
            assistantTurnSeqByIndex.set(nextIdx, effectiveTurnSeq);
          }
          return {
            voiceTranscript: [...state.voiceTranscript, fallbackEntry],
          };
        });
        if (sidToPersist) {
          const sid = sidToPersist;
          const capturedEpoch = datasetEpoch;
          enqueueVoicePersist(
            () =>
              getServices().voice.appendTranscript({
                sessionId: sid,
                role: 'assistant',
                text: fallbackText,
                timestamp,
                audioUri: meta.audioUri,
                audioDurationSec: meta.audioDurationSec,
                audioMimeType: meta.audioMimeType,
                durationSec: durationForPersist,
              }),
            capturedEpoch
          );
        }
        return;
      }
      if (!options?.discardIfUnattached && typeof effectiveTurnSeq === 'number') {
        pendingLiveAssistantWav = { meta, turnSeq: effectiveTurnSeq };
      }
    }
  };

  const beginNewUserTurnEpoch = (sessionIdOverride?: string | null): void => {
    const isRealtime = isRealtimeVoiceTransport(get().voiceTransport);
    if (isRealtime) {
      if (liveAssistantPcmChunks.length > 0 && activeAssistantTurnSeq !== null) {
        flushLiveAssistantPcm(sessionIdOverride, {
          targetTurnSeq: activeAssistantTurnSeq,
          discardIfUnattached: true,
        });
      }
      activeAssistantTurnSeq = null;
      liveAssistantTurnOpen = false;
      pendingLiveAssistantWav = null;
      activeLiveTurnRole = null;
    }
    userTurnSeq += 1;
    assistantTurnSeq += 1;
    expectedAssistantTurnSeq = assistantTurnSeq;
  };

  /**
   * 统一封口当前未完成助手轮次的 PCM 缓冲并通知底层 provider 打断：
   * - 先快照清空当前 PCM 缓冲，按当前轮次 ID 封装 WAV（若转写已在列表中则直接挂载；否则暂存为绑定该轮次 ID 的 pending WAV）；
   * - 再调用 `activeVoiceHandle.interrupt()`（若 provider 同步刷出该轮转写，会精确认领对应轮次 ID 的 WAV）；
   * - 立即推进 `assistantTurnSeq` 并丢弃未认领的残留 WAV，彻底杜绝连续打断时第 2 轮音频挂到第 1 轮或两轮混拼。
   */
  const sealAndInterruptActiveVoiceHandle = (
    sessionIdOverride?: string | null
  ): void => {
    const isRealtime = isRealtimeVoiceTransport(get().voiceTransport);
    const targetSessionId = sessionIdOverride ?? get().activeVoiceSessionId;

    if (isRealtime) {
      const hadChunks = liveAssistantPcmChunks.length > 0;
      const chunksSnapshot = liveAssistantPcmChunks;
      liveAssistantPcmChunks = [];

      if (hadChunks) {
        const turnSeqToSeal =
          activeAssistantTurnSeq ??
          expectedAssistantTurnSeq ??
          ++assistantTurnSeq;
        if (activeAssistantTurnSeq === null) {
          activeAssistantTurnSeq = turnSeqToSeal;
          expectedAssistantTurnSeq = null;
        }
        const wav = buildPcmWavDataUri(chunksSnapshot, PCM_OUTPUT_SAMPLE_RATE);
        if (wav) {
          const meta: VoiceTranscriptAudioMeta = {
            audioUri: wav.audioUri,
            audioDurationSec: wav.durationSec,
            audioMimeType: wav.mimeType,
          };
          const attached = attachLiveWavToTranscript(
            'assistant',
            meta,
            targetSessionId,
            turnSeqToSeal
          );
          if (!attached) {
            pendingLiveAssistantWav = { meta, turnSeq: turnSeqToSeal };
          }
        }
      }
    }

    try {
      activeVoiceHandle?.interrupt();
    } catch {
      // ignore provider interrupt errors
    }

    if (isRealtime) {
      activeAssistantTurnSeq = null;
      assistantTurnSeq += 1;
      expectedAssistantTurnSeq = null;
      liveAssistantTurnOpen = false;
      activeLiveTurnRole = null;
      pendingLiveAssistantWav = null;
    } else {
      activeLiveTurnRole = null;
    }
  };

  /**
   * v5.5 P0-2：统一停止所有单句朗读、全程回听、录音回放、试听与实时扬声器播报，
   * 并原子清空 playingAudioKey / isPlayingFullSession / fullSessionPlayingIndex / isPreviewingVoiceTone。
   */
  const stopAllCoachAndReplayAudio = (options?: {
    resetSpeakingToListening?: boolean;
  }): void => {
    cancelFullSessionReplayLoop();
    stopCleanSpeech();
    try {
      voiceClipRecorder.stopAudioPlayback();
    } catch {
      // ignore
    }
    try {
      voiceClipRecorder.stopCoachSpeech();
    } catch {
      // ignore
    }
    try {
      liveMeter.interrupt();
      if (activeVoiceHandle?.transport === OPENAI_REALTIME_TRANSPORT) {
        // The provider must measure the native queue before it is flushed.
        activeVoiceHandle.interrupt();
      } else {
        getRuntime().audioBridge?.interruptPlayback();
      }
    } catch {
      // ignore
    }
    if (get().isPreviewingVoiceTone) {
      voiceTonePreviewSeq += 1;
    }
    const cur = get();
    const shouldResetSpeaking =
      options?.resetSpeakingToListening === true &&
      Boolean(cur.activeVoiceSessionId) &&
      cur.voiceStatus === 'speaking';
    if (
      cur.playingAudioKey !== null ||
      cur.isPlayingFullSession ||
      cur.fullSessionPlayingIndex !== null ||
      cur.isPreviewingVoiceTone ||
      shouldResetSpeaking
    ) {
      set((state) => ({
        playingAudioKey: null,
        isPlayingFullSession: false,
        fullSessionPlayingIndex: null,
        isPreviewingVoiceTone: false,
        ...(options?.resetSpeakingToListening === true &&
        state.activeVoiceSessionId &&
        state.voiceStatus === 'speaking'
          ? { voiceStatus: 'listening' }
          : {}),
      }));
    }
  };

  /**
   * v5.5 P0-1：跨标签页实时核验落盘隐私授权。
   * 在在线发送（sendVoiceText / submitTurnAudioClip）真正发包前调用：
   * 若会话启动时允许私人批注外发（或内存旧态为 true），但最新落盘隐私键已被他标签撤权为 false，
   * 立即同步内存偏好、断开并净化旧在线会话，拦截本次在线发送。
   */
  const ensureOnlineUserNotePrivacyNotRevoked = async (
    originSessionId: string
  ): Promise<boolean> => {
    const runtime = getRuntime();
    const latestPrefs = await runtime.endpointConfigStore
      .getVoicePreferences()
      .catch(() => null);
    if (!latestPrefs) {
      return true;
    }
    const prevAllowed =
      activeOnlineSessionUserNoteAllowed ??
      (get().voicePreferences.allowUserNoteInVoiceTools === true);
    const nextAllowed = latestPrefs.allowUserNoteInVoiceTools === true;
    const prevPrefs = get().voicePreferences;
    if (
      prevPrefs.allowUserNoteInVoiceTools !== latestPrefs.allowUserNoteInVoiceTools ||
      prevPrefs.autoSpeakReplies !== latestPrefs.autoSpeakReplies ||
      prevPrefs.saveCallAudio !== latestPrefs.saveCallAudio ||
      prevPrefs.ttsRate !== latestPrefs.ttsRate ||
      prevPrefs.localTtsVoiceId !== latestPrefs.localTtsVoiceId ||
      prevPrefs.channel !== latestPrefs.channel ||
      prevPrefs.voiceEndpointId !== latestPrefs.voiceEndpointId
    ) {
      if (latestPrefs.saveCallAudio === false) {
        discardUnsavedCallAudio();
      }
      set({ voicePreferences: latestPrefs });
      syncRuntimeSpeechPreferences(latestPrefs);
    }
    if (prevAllowed && !nextAllowed) {
      if (
        get().activeVoiceSessionId === originSessionId ||
        hasActiveOnlineVoiceSession()
      ) {
        await invalidateActiveOnlineVoiceSession(
          '检测到其他标签页已关闭语音工具个人批注外发权限，已自动断开旧在线语音会话并拦截本次发送',
          { force: true }
        );
      }
      return false;
    }
    return true;
  };

  /**
   * v5.5 P0-1：Web 跨标签页 storage 撤权监听（仅绑定一次，resetAppStoreForTests 时自动解绑）。
   */
  const ensureVoicePrefsStorageListenerBound = (): void => {
    if (
      voicePrefsStorageListener ||
      typeof window === 'undefined' ||
      typeof window.addEventListener !== 'function'
    ) {
      return;
    }
    const handler = (event: StorageEvent) => {
      const key = event?.key ?? null;
      if (
        key !== null &&
        key !== DEFAULT_VOICE_PRIVACY_KEY &&
        key !== DEFAULT_CALL_AUDIO_KEY &&
        key !== VOICE_PREFS_STORAGE_KEY
      ) {
        return;
      }
      const capturedEpoch = datasetEpoch;
      voicePrefsStorageSyncQueue = voicePrefsStorageSyncQueue
        .then(async () => {
          if (capturedEpoch !== datasetEpoch) return;
          let latestPrefs: VoicePreferences;
          try {
            latestPrefs = await getRuntime().endpointConfigStore.getVoicePreferences();
          } catch {
            return;
          }
          if (capturedEpoch !== datasetEpoch) return;
          const prevAllowed =
            activeOnlineSessionUserNoteAllowed ??
            (get().voicePreferences.allowUserNoteInVoiceTools === true);
          const nextAllowed = latestPrefs.allowUserNoteInVoiceTools === true;
          const prevAutoSpeak = get().voicePreferences.autoSpeakReplies !== false;
          const nextAutoSpeak = latestPrefs.autoSpeakReplies !== false;

          if (latestPrefs.saveCallAudio === false) {
            discardUnsavedCallAudio();
          }
          set({ voicePreferences: latestPrefs });
          syncRuntimeSpeechPreferences(latestPrefs);

          if (prevAutoSpeak && !nextAutoSpeak) {
            stopAllCoachAndReplayAudio({ resetSpeakingToListening: true });
          }

          if (prevAllowed && !nextAllowed && hasActiveOnlineVoiceSession()) {
            await invalidateActiveOnlineVoiceSession(
              '检测到其他标签页已关闭语音工具个人批注外发权限，已自动断开旧在线语音会话以防批注外发',
              { force: true }
            );
          }
        })
        .catch(() => undefined);
    };
    voicePrefsStorageListener = handler;
    window.addEventListener('storage', handler);
  };

  const syncRuntimeSpeechPreferences = (prefs: VoicePreferences): void => {
    setRuntimeSpeechPreferences({
      localTtsVoiceId: prefs.localTtsVoiceId ?? null,
      ttsRate: prefs.ttsRate ?? DEFAULT_TTS_RATE,
      autoSpeakReplies: prefs.autoSpeakReplies ?? true,
    });
  };

  const refreshSettings = async () => {
    const capturedEpoch = datasetEpoch;
    const services = getServices();
    const [settings, voiceState, channelDiagnostics] = await Promise.all([
      services.settings.loadSettingsState(),
      services.settings.getVoiceEndpointState(),
      services.settings.getChannelDiagnostics(),
    ]);
    if (capturedEpoch !== datasetEpoch) {
      return;
    }
    set({
      endpoints: settings.endpoints,
      activeEndpoint: settings.activeEndpoint,
      activeEndpointHasApiKey: settings.activeEndpointHasApiKey,
      voiceEndpoint: voiceState.voiceEndpoint,
      hasVoiceApiKey: voiceState.hasVoiceApiKey,
      voicePreferences: voiceState.voicePreferences,
      channelDiagnostics,
    });
    syncRuntimeSpeechPreferences(voiceState.voicePreferences);
  };

  const settlePendingTurnAudio = (options?: {
    allowFallback?: boolean;
    preserveClipOnError?: boolean;
  }): void => {
    const current = pendingTurnAudioState;
    if (!current) return;
    pendingTurnAudioState = null;

    if (pendingOutgoingAudioMeta === current.audioMeta) {
      pendingOutgoingAudioMeta = null;
    }

    const isOriginStillActive =
      Boolean(current.sessionId) &&
      get().activeVoiceSessionId === current.sessionId &&
      current.originEpoch === datasetEpoch &&
      current.originGen === voiceStartToken &&
      current.originHandle === activeVoiceHandle;

    if (!isOriginStillActive) {
      current.resolveWaiter();
      return;
    }

    if (options?.preserveClipOnError && !current.consumed) {
      pendingVoiceClipOwner = {
        sessionId: current.sessionId,
        epoch: current.originEpoch,
        gen: current.originGen,
      };
      set({ pendingVoiceClip: current.clip });
      current.resolveWaiter();
      return;
    }

    if (options?.allowFallback && !current.consumed && activeVoiceHandle) {
      const { recognizedText, sessionId, clip, audioMeta } = current;
      if (
        recognizedText &&
        isRealUserUtteranceText(recognizedText) &&
        sessionId
      ) {
        const timestamp = new Date().toISOString();
        const fallbackEntry: VoiceTranscriptEntry = {
          role: 'user',
          text: recognizedText,
          timestamp,
          audioUri: clip.audioUri,
          audioDurationSec: clip.durationSec,
          audioMimeType: clip.mimeType,
        };
        set((state) => {
          const nextTranscript = [...state.voiceTranscript, fallbackEntry];
          const nextProsody = state.voiceIsDemo
            ? null
            : estimateProsodyFromTranscript(
                nextTranscript.filter(
                  (item) => item.role !== 'user' || isRealUserUtterance(item)
                ),
                Math.max(state.voiceDurationSec, clip.durationSec)
              );
          return {
            voiceTranscript: nextTranscript,
            voiceProsody: nextProsody,
          };
        });
        enqueueVoicePersist(
          () =>
            getServices().voice.recordUserUtterance({
              sessionId,
              text: recognizedText,
              timestamp,
              audioUri: audioMeta.audioUri,
              audioDurationSec: audioMeta.audioDurationSec,
              audioMimeType: audioMeta.audioMimeType,
              durationSec: Math.max(get().voiceDurationSec, clip.durationSec),
            }),
          current.originEpoch
        );
      } else {
        pendingVoiceClipOwner = {
          sessionId: current.sessionId,
          epoch: current.originEpoch,
          gen: current.originGen,
        };
        set({ pendingVoiceClip: clip });
      }
    }

    current.resolveWaiter();
  };

  const submitTurnAudioClip = async (
    finalClip: RecordedVoiceClip,
    recognizedText: string,
    originOverride?: {
      sessionId: string;
      handle: DeviceSpeechCapableHandle;
      gen: number;
      epoch: number;
      expectedDiscardSeq?: number;
    }
  ): Promise<boolean> => {
    const originSessionId =
      originOverride?.sessionId ?? get().activeVoiceSessionId;
    const originHandle = originOverride?.handle ?? activeVoiceHandle;
    const originGen = originOverride?.gen ?? voiceStartToken;
    const originEpoch = originOverride?.epoch ?? datasetEpoch;
    const expectedDiscardSeq =
      originOverride?.expectedDiscardSeq ?? pendingVoiceClipDiscardSeq;

    const isOriginCurrent = (): boolean =>
      Boolean(originSessionId) &&
      Boolean(originHandle) &&
      get().voiceScreenFocused &&
      get().activeVoiceSessionId === originSessionId &&
      activeVoiceHandle === originHandle &&
      voiceStartToken === originGen &&
      datasetEpoch === originEpoch &&
      pendingVoiceClipDiscardSeq === expectedDiscardSeq;

    if (!originSessionId || !originHandle) {
      return false;
    }
    // 发送前二次隐私护栏：严禁把 localOnly 目标音频发往非 device_speech 在线通道
    if (
      originHandle.transport !== 'device_speech' &&
      isCurrentTargetLocalOnlyForActiveVoice()
    ) {
      pushToast(LOCAL_ONLY_FORCED_OFFLINE_TOAST, 'warning');
      return false;
    }
    const synced = await ensureLatestVoiceSettingsSynced(
      originSessionId,
      originHandle,
      originEpoch
    );
    if (!synced || !isOriginCurrent()) {
      return false;
    }
    if (
      originHandle.transport !== 'device_speech' &&
      isCurrentTargetLocalOnlyForActiveVoice()
    ) {
      pushToast(LOCAL_ONLY_FORCED_OFFLINE_TOAST, 'warning');
      return false;
    }
    if (originHandle.transport !== 'device_speech') {
      const userNoteStillAuthorized =
        await ensureOnlineUserNotePrivacyNotRevoked(originSessionId);
      if (!userNoteStillAuthorized || !isOriginCurrent()) {
        return false;
      }
      const privacyGuardResult = await enforceSessionSentCardsPrivacyGuard({
        reason: '检测到知识卡已撤回联网权限，已阻断在线音频提交以防历史重传',
        checkRepoDirectly: true,
      });
      if (privacyGuardResult === 'invalidated' || !isOriginCurrent()) {
        return false;
      }
    }

    beginNewUserTurnEpoch(originSessionId);

    const handle = originHandle!;
    const sessionId = originSessionId!;
    if (!finalClip.audioBase64) {
      pendingVoiceClipOwner = {
        sessionId,
        epoch: originEpoch,
        gen: originGen,
      };
      set({ pendingVoiceClip: finalClip });
      return false;
    }

    const audioMeta: VoiceTranscriptAudioMeta = {
      audioUri: finalClip.audioUri,
      audioDurationSec: finalClip.durationSec,
      audioMimeType: finalClip.mimeType,
    };

    const cleanRecognizedText = recognizedText.trim();
    const audioTurnId = allocateVoiceTurnId(sessionId);
    let precomputedAudioGrounding: TurnGroundingSnapshot | null = null;
    if (cleanRecognizedText) {
      try {
        const stateBeforeAudio = get();
        const scopedBookId = stateBeforeAudio.voiceBookId;
        const scopedChapterId = stateBeforeAudio.voiceChapterId;
        const scopedCardId =
          stateBeforeAudio.selectedKnowledgeId ??
          stateBeforeAudio.lastScopedBookTarget?.cardId ??
          null;
        const boundPassage = resolveValidBoundPassage(null, scopedBookId);
        const isOffline = handle.transport === 'device_speech';
        const resolved = await getServices().voice.resolveTurnGrounding({
          sessionId,
          userUtterance: cleanRecognizedText,
          bookScope: stateBeforeAudio.voiceBookScope,
          scopedBookId,
          scopedChapterId,
          scopedCardId,
          boundPassage,
          isOffline,
        });
        if (isOffline) {
          precomputedAudioGrounding = {
            ...resolved,
            sentToModel: false,
            evidenceKind:
              resolved.status === 'grounded'
                ? 'local_offline'
                : (resolved.evidenceKind ?? resolved.status),
          };
        } else {
          // v5.3：语音分段提交仅发送音频帧与已注入系统指令的绑定选段；
          // 只有 boundPassage 对应的 A 卡（或确已注入系统指令的引用）才可标 sentToModel: true，
          // 绝不把未发送正文的跨书命中卡 B 混标为 sentToModel: true！
          const activeInstruction =
            getServices().voice.getActiveSystemInstruction(sessionId);
          const allowedCitations = filterAllowedOnlineCitations(
            resolved.citations
          );
          if (resolved.boundPassage) {
            const boundCardId = boundPassage?.cardId?.trim() || null;
            const sentAudioCitations = allowedCitations.filter(
              (c) =>
                (boundCardId && c.cardId.trim() === boundCardId) ||
                isCitationExcerptInInstruction(c, activeInstruction, sessionId)
            );
            precomputedAudioGrounding = {
              ...resolved,
              citations: sentAudioCitations,
              evidenceKind: 'model_context',
              sentToModel: true,
            };
          } else {
            precomputedAudioGrounding = {
              ...resolved,
              sentToModel: false,
              evidenceKind:
                resolved.status === 'not_found_in_scope'
                  ? 'not_found_in_scope'
                  : resolved.status === 'grounded'
                    ? 'local_offline'
                    : 'scenario_only',
            };
          }
        }
      } catch {
        precomputedAudioGrounding = null;
      }
      if (!isOriginCurrent()) {
        return false;
      }
    }

    pendingSendTurnId = audioTurnId;
    activeVoiceTurnId = audioTurnId;
    pendingSendTurnGrounding = precomputedAudioGrounding
      ? {
          turnId: audioTurnId,
          sessionId,
          snapshot: precomputedAudioGrounding,
        }
      : null;

    settlePendingTurnAudio({ allowFallback: false });
    turnAudioSeqCounter += 1;
    const myTurnSeq = turnAudioSeqCounter;
    let resolveTurnWaiter!: () => void;
    const turnDonePromise = new Promise<void>((resolve) => {
      resolveTurnWaiter = resolve;
    });

    pendingTurnAudioState = {
      turnSeq: myTurnSeq,
      sessionId,
      originHandle: handle,
      originGen,
      originEpoch,
      clip: finalClip,
      audioMeta,
      recognizedText,
      consumed: false,
      toolCallActive: false,
      completed: false,
      resolveWaiter: resolveTurnWaiter,
    };
    pendingOutgoingAudioMeta = audioMeta;
    clearPendingVoiceClipOwner();

    set((state) => ({
      voiceSubmitting: true,
      pendingVoiceClip: null,
      voiceError: null,
      voiceErrorMessage: null,
      ...(state.voiceStatus === 'error' ? { voiceStatus: 'listening' } : {}),
    }));

    try {
      handle.sendAudioChunk(finalClip.audioBase64, finalClip.mimeType);
      await handle.commitUtterance?.();

      if (!isOriginCurrent()) {
        return false;
      }

      if (
        pendingTurnAudioState &&
        pendingTurnAudioState.turnSeq === myTurnSeq
      ) {
        if (
          pendingTurnAudioState.toolCallActive &&
          !pendingTurnAudioState.completed
        ) {
          await turnDonePromise;
        } else if (!pendingTurnAudioState.completed) {
          await Promise.resolve();
          if (
            isOriginCurrent() &&
            pendingTurnAudioState &&
            pendingTurnAudioState.turnSeq === myTurnSeq &&
            pendingTurnAudioState.toolCallActive &&
            !pendingTurnAudioState.completed
          ) {
            await turnDonePromise;
          }
        }
      }
    } catch (err) {
      if (!isOriginCurrent()) {
        if (
          pendingTurnAudioState &&
          pendingTurnAudioState.turnSeq === myTurnSeq
        ) {
          settlePendingTurnAudio({ allowFallback: false });
        }
        return false;
      }
      const msg = extractErrorMessage(err);
      if (
        pendingTurnAudioState &&
        pendingTurnAudioState.turnSeq === myTurnSeq
      ) {
        settlePendingTurnAudio({
          allowFallback: false,
          preserveClipOnError: true,
        });
      } else {
        pendingVoiceClipOwner = {
          sessionId,
          epoch: originEpoch,
          gen: originGen,
        };
        set({ pendingVoiceClip: finalClip });
      }
      set({
        voiceStatus: 'error',
        voiceError: msg,
        voiceErrorMessage: msg,
      });
      pushToast(msg, 'warning');
      return false;
    } finally {
      if (pendingSendTurnId === audioTurnId) {
        pendingSendTurnId = null;
      }
      if (pendingSendTurnGrounding?.turnId === audioTurnId) {
        pendingSendTurnGrounding = null;
      }
      if (activeVoiceTurnId === audioTurnId) {
        activeVoiceTurnId = null;
      }
      if (
        pendingTurnAudioState &&
        pendingTurnAudioState.turnSeq === myTurnSeq
      ) {
        settlePendingTurnAudio({ allowFallback: isOriginCurrent() });
      } else if (pendingOutgoingAudioMeta === audioMeta) {
        pendingOutgoingAudioMeta = null;
      }
      if (isOriginCurrent()) {
        set({ voiceSubmitting: false });
      }
    }

    if (!isOriginCurrent()) {
      return false;
    }
    const afterState = get();
    return Boolean(!afterState.voiceErrorMessage && !afterState.pendingVoiceClip);
  };

  const resolveEffectiveVoiceTransport = (
    explicitTransport?: VoiceTransport,
    isDemo = false
  ): VoiceTransport => {
    if (isDemo) return 'device_speech';
    if (explicitTransport) return explicitTransport;
    const state = get();
    const diagTransport =
      state.channelDiagnostics?.voice.routingDecision?.effectiveTransport ??
      state.channelDiagnostics?.voice.effectiveTransport;
    if (diagTransport) return diagTransport;
    return resolveVoiceRoutingDecision({
      voicePreferences: state.voicePreferences,
      voiceEndpoint: state.voiceEndpoint,
      voiceEndpointHasApiKey: state.hasVoiceApiKey,
      textEndpoint: state.activeEndpoint,
      platform: getRuntime().platform,
      nativeSupportsPcmStreaming: getRuntime().audioBridge?.supportsPcmStreaming === true,
    }).effectiveTransport;
  };

  const hasActiveOnlineVoiceSession = (): boolean => {
    const state = get();
    if (
      activeVoiceHandle &&
      (isRealtimeVoiceTransport(activeVoiceHandle.transport) ||
        activeVoiceHandle.transport === 'turn_audio')
    ) {
      return true;
    }
    if (
      state.activeVoiceSessionId &&
      (isRealtimeVoiceTransport(state.voiceTransport) ||
        state.voiceTransport === 'turn_audio')
    ) {
      return true;
    }
    if (
      (state.voiceStatus === 'connecting' ||
        pendingVoiceConnectAbortController !== null) &&
      activeStartTransport !== 'device_speech'
    ) {
      return true;
    }
    return false;
  };

  const invalidateActiveOnlineVoiceSession = async (
    reason: string,
    options?: { force?: boolean }
  ): Promise<boolean> => {
    const hadOnlineSession = hasActiveOnlineVoiceSession();
    if (!hadOnlineSession && !options?.force) {
      return false;
    }

    const runtime = getRuntime();
    voiceStartToken += 1;
    voiceContextVersion += 1;
    voiceModeSwitchSeq += 1;
    voiceStartInFlightGen = null;
    clearSessionSentCardIds();
    clearPendingLiveTurnQueue();
    completedVoiceTurnIds.clear();
    activeVoiceTurnId = null;
    pendingSendTurnId = null;
    pendingSendTurnGrounding = null;
    abortPendingVoiceConnect();
    abortActiveVoiceSessionSignal();
    activeHoldRecordingBinding = null;
    clearPendingVoiceClipOwner();
    pendingVoiceSettingsSync = Promise.resolve();
    syncedVoiceSettingsSessionId = null;
    syncedVoiceTopicId = null;
    activeStartTransport = null;
    activeLiveTurnRole = null;
    settlePendingTurnAudio({ allowFallback: false });
    pendingOutgoingAudioMeta = null;
    voiceCaptureEnabledForSession = false;
    resetLivePcmBuffers();
    stopVoiceDurationTimer();
    stopHoldRecordingTimer();
    cancelFullSessionReplayLoop();

    const oldHandle = activeVoiceHandle;
    activeVoiceHandle = null;

    set({
      activeVoiceSessionId: null,
      voiceTransport: null,
      voiceStatus: 'idle',
      voiceBookId: null,
      voiceBookTitle: null,
      voiceChapterId: null,
      voiceChapterTitle: null,
      voiceOpeningPrompt: null,
      voiceMicActive: false,
      voiceCapturePaused: false,
      voiceMuted: false,
      voiceError: reason,
      voiceErrorMessage: reason,
      isHoldRecording: false,
      holdRecordingSec: 0,
      holdInterimTranscript: '',
      voiceSubmitting: false,
      pendingVoiceClip: null,
      playingAudioKey: null,
      isPlayingFullSession: false,
      fullSessionPlayingIndex: null,
    });

    // 先同时启动本轮清理，不让晚返回的旧连接在重拨后关闭新麦克风。
    const cleanupToken = voiceStartToken;
    await Promise.allSettled([
      (async () => oldHandle?.close())(),
      (async () => voiceClipRecorder.stopAll())(),
      (async () => runtime.audioBridge?.close())(),
    ]);
    if (cleanupToken === voiceStartToken) pushToast(reason, 'warning');
    return true;
  };

  const stopBridgePlaybackNow = (runtime: AppRuntime): void => {
    const bridge = runtime.audioBridge as RestartableAudioBridge | null;
    if (!bridge) return;
    try {
      bridge.stopPlayback?.();
    } catch {
      // ignore
    }
    try {
      liveMeter.interrupt();
      bridge.interruptPlayback();
    } catch {
      // ignore
    }
  };

  // 音频设备和页面的前后台通知先后不固定。只接收当前句柄的中断，和撤销授权的硬中止分开处理。
  type LiveCallContext = Pick<InterruptedVoiceSessionSnapshot,
    'sessionId' | 'wasVoiceCall' | 'scenarioRole' | 'scenarioPrompt' | 'boundPassage' | 'destination' | 'endpointId'>;
  const liveCallContexts = new WeakMap<DeviceSpeechCapableHandle, LiveCallContext>();
  const suspendVoiceSession = (audioFailure?: string) => {
    const runtime = getRuntime();
    const handle = activeVoiceHandle;
    const call = handle ? liveCallContexts.get(handle) : undefined;
    // Native 可能在开麦和发布 activeVoiceSessionId 之间先中断。
    const leavingSessionId = get().activeVoiceSessionId ?? call?.sessionId;
    const leavingTransport = get().voiceTransport ?? handle?.transport;
    const assistantSeq = activeAssistantTurnSeq;
    if (leavingSessionId && isRealtimeVoiceTransport(leavingTransport)) {
      try {
        handle?.flushPending?.();
      } catch {
        // 最后一条字幕不可用时仍需关闭设备并保存已收到的内容。
      }
    }
    // Detach before abort as some providers synchronously report disconnect on abort.
    activeVoiceHandle = null;
    const leavingState = get();
    const leavingDuration = leavingState.voiceDurationSec;
    const leavingCitedIds = [...leavingState.voiceCitedKnowledgeIds];
    const capturedEpoch = datasetEpoch;

    set({
      voiceScreenFocused: audioFailure ? leavingState.voiceScreenFocused : false,
      voiceCapturePaused: true,
      voiceMicActive: false,
    });
    voiceStartToken += 1;
    clearSessionSentCardIds();
    clearPendingLiveTurnQueue();
    completedVoiceTurnIds.clear();
    activeVoiceTurnId = null;
    pendingSendTurnId = null;
    pendingSendTurnGrounding = null;
    voiceModeSwitchSeq += 1;
    latestHoldStartGen += 1;
    abortPendingVoiceConnect();
    abortActiveVoiceSessionSignal();
    activeHoldRecordingBinding = null;
    clearPendingVoiceClipOwner();
    pendingVoiceSettingsSync = Promise.resolve();
    syncedVoiceSettingsSessionId = null;
    syncedVoiceTopicId = null;
    activeStartTransport = null;
    activeLiveTurnRole = null;
    settlePendingTurnAudio({ allowFallback: false });
    pendingOutgoingAudioMeta = null;
    voiceCaptureEnabledForSession = false;
    stopVoiceDurationTimer();
    stopHoldRecordingTimer();
    cancelFullSessionReplayLoop();

    if (isRealtimeVoiceTransport(leavingTransport) && leavingSessionId) {
      flushLiveUserPcm(leavingSessionId);
      flushLiveAssistantPcm(leavingSessionId, {
        targetTurnSeq: assistantSeq ?? activeAssistantTurnSeq,
        createInterruptedFallbackEntry: true,
      });
    }
    resetLivePcmBuffers();

    if (handle) {
      try {
        handle.interrupt();
      } catch {
        // ignore
      }
      void closeVoiceHandleOnce(handle);
    }

    try {
      voiceClipRecorder.stopAudioPlayback();
      voiceClipRecorder.stopCoachSpeech();
      void voiceClipRecorder.stopAll().catch(() => undefined);
    } catch {
      // ignore
    }

    if (runtime.audioBridge) {
      try {
        stopBridgePlaybackNow(runtime);
        runtime.audioBridge.setMuted(true);
        if (typeof runtime.audioBridge.stopCapture === 'function') {
          void runtime.audioBridge
            .stopCapture({ commit: false })
            .catch(() => undefined);
        }
        void runtime.audioBridge.close().catch(() => undefined);
      } catch {
        // ignore
      }
    }

    if (leavingSessionId) {
      const leavingTranscript = [...get().voiceTranscript];
      if (isRealtimeVoiceTransport(leavingTransport) && (leavingTranscript.length || leavingDuration > 0)) {
        set({ interruptedVoiceSession: {
          sessionId: leavingSessionId, mode: leavingState.voiceMode,
          kbId: leavingState.voiceLoadedKnowledgeIds[0] ?? leavingState.selectedKnowledgeId,
          topicId: leavingState.voiceTopicId, bookId: leavingState.voiceBookId,
          bookTitle: leavingState.voiceBookTitle, chapterId: leavingState.voiceChapterId,
          chapterTitle: leavingState.voiceChapterTitle, bookScope: leavingState.voiceBookScope,
          transport: leavingTransport,
          ...call,
          transcript: stripUiTranscriptFields(leavingTranscript), durationSec: leavingDuration,
          reason: audioFailure || '离开通话页，已关闭麦克风', interruptedAt: new Date().toISOString(),
        } });
      }
      enqueueVoicePersist(
        () => runtime.services.voice.markVoiceSessionInterrupted(leavingSessionId, {
          durationSec: leavingDuration,
          transcript: stripUiTranscriptFields(leavingTranscript),
          citedKnowledgeIds: leavingCitedIds,
          reason: audioFailure || '离开语音练习页',
          discardIfEmpty: true,
          isEpochCurrent: () => datasetEpoch === capturedEpoch,
        }), capturedEpoch
      );
    }

    set({
      voiceScreenFocused: audioFailure ? leavingState.voiceScreenFocused : false,
      activeVoiceSessionId: null,
      voiceTransport: null,
      voiceBookId: null,
      voiceBookTitle: null,
      voiceChapterId: null,
      voiceChapterTitle: null,
      voiceOpeningPrompt: null,
      voiceStatus: audioFailure ? 'error' : 'idle',
      ...(audioFailure ? { voiceError: audioFailure, voiceErrorMessage: audioFailure } : {}),
      voiceMicActive: false,
      voiceCapturePaused: false,
      voiceMuted: true,
      isHoldRecording: false,
      holdRecordingSec: 0,
      holdInterimTranscript: '',
      voiceSubmitting: false,
      pendingVoiceClip: null,
      playingAudioKey: null,
      isPlayingFullSession: false,
      fullSessionPlayingIndex: null,
    });
  };

  const startContinuousLiveMicCapture = async (
    runtime: AppRuntime,
    handle: DeviceSpeechCapableHandle,
    sessionId: string,
    gen: number,
    prepared?: PreparedLiveCapture
  ): Promise<'started' | 'cancelled'> => {
    const beforeCap = get();
    if (
      !beforeCap.voiceScreenFocused ||
      beforeCap.voiceQuietTextMode ||
      beforeCap.voiceCapturePaused ||
      gen !== voiceStartToken
    ) {
      return 'cancelled';
    }
    const captureBridge = runtime.audioBridge as RestartableAudioBridge | null;
    if (!captureBridge) {
      return 'started';
    }

    // 新建采集前显式解除静音，避免此前离页触发的 setMuted(true) 导致新通话 0 PCM 帧外发
    captureBridge.setMuted(false);
    if (get().voiceMuted || get().voiceCapturePaused) {
      set({ voiceMuted: false, voiceCapturePaused: false });
    }

    const forwardAudio = (audioBase64: string, mimeType?: VoiceAudioMimeType) => {
        if (!activeVoiceHandle || activeVoiceHandle !== handle) return;
        const cur = get();
        if (
          !cur.voiceScreenFocused ||
          cur.voiceQuietTextMode ||
          cur.viewingHistoryVoiceSession !== null ||
          cur.voiceMuted ||
          cur.voiceCapturePaused
        ) {
          return;
        }
        if (isRealtimeVoiceTransport(handle.transport)) {
          if (audioBase64.trim().length > 0) {
            // 麦克风连续发帧（包含静音），不能据此宣告新轮次或截断 AI 正在播放的回复。
            liveMeter.feed('mic', audioBase64);
            if (cur.voicePreferences.saveCallAudio !== false) rememberPcm(liveUserPcmChunks, audioBase64);
            activeVoiceHandle.sendAudioChunk(audioBase64, 'audio/pcm');
            if (cur.activeVoiceSessionId === sessionId) {
              if (cur.voiceStatus === 'connecting' || !cur.voiceMicActive) {
                set({
                  voiceMicActive: true,
                  voiceCapturePaused: false,
                  ...(cur.voiceStatus === 'connecting'
                    ? { voiceStatus: 'listening' }
                    : {}),
                });
              }
            }
          }
          return;
        }
        activeVoiceHandle.sendAudioChunk(audioBase64, mimeType);
    };
    const captureHandle = prepared
      ? prepared.activate(forwardAudio)
      : isRealtimeVoiceTransport(handle.transport) && captureBridge.startLiveCapture
        ? await captureBridge.startLiveCapture(forwardAudio, (message) => {
            if (activeVoiceHandle !== handle) return;
            suspendVoiceSession(message);
          })
        : await captureBridge.startCapture(forwardAudio, () => activeVoiceHandle?.commitUtterance?.());

    const afterCap = get();
    if (
      gen !== voiceStartToken ||
      activeVoiceHandle !== handle ||
      !afterCap.voiceScreenFocused ||
      afterCap.voiceQuietTextMode ||
      afterCap.viewingHistoryVoiceSession !== null ||
      afterCap.voiceMuted ||
      afterCap.voiceCapturePaused
    ) {
      // 过期旧授权清理必须严格隔离：仅停止本次捕获自身拿到的句柄，绝不调用无参 stopCapture 误杀新会话麦克风！
      if (captureHandle && typeof captureHandle.stop === 'function') {
        try {
          await captureHandle.stop();
        } catch {
          // ignore
        }
      } else if (gen === voiceStartToken) {
        try {
          await captureBridge.stopCapture?.({ commit: false });
        } catch {
          // ignore
        }
      }
      if (gen === voiceStartToken) {
        voiceCaptureEnabledForSession = false;
      }
      return 'cancelled';
    }

    voiceCaptureEnabledForSession = true;
    return 'started';
  };

  const startVoiceSessionInternal = async (
    options?: StartVoiceSessionOptions,
    inheritedGen?: number,
    internalFlags?: { preservePendingClipDiscardSeq?: boolean }
  ): Promise<void> => {
    if (!get().voiceScreenFocused || get().voiceQuietTextMode) {
      return;
    }
    const myGen = inheritedGen ?? ++voiceStartToken;
    const initialEndpoint = get().voiceEndpoint;
    const resumeLive = isRealtimeVoiceTransport(options?.resumeAfter?.transport) ? options?.resumeAfter ?? null : null;
    const startDatasetEpoch = datasetEpoch;
    const startToken = myGen;
    const startContextVersion = voiceContextVersion;
    const initialSettingsSeq = voiceSettingsSeq;
    let preparedMic: PreparedLiveCapture | undefined;
    // v5.3 P0-B-4：首行（任何 await 之前）立即登记在途代际并挂接 AbortController，
    // 确保准备期（await stopAll / oldHandle.close）切 localOnly B 或清除选段能第一时间中断本连接！
    voiceStartInFlightGen = myGen;
    abortPendingVoiceConnect();
    abortActiveVoiceSessionSignal();
    const connectAbortController = new AbortController();
    pendingVoiceConnectAbortController = connectAbortController;
    activeVoiceSessionAbortController = connectAbortController;

    const isStartStillValid = (): boolean => {
      const cur = get();
      return (
        myGen === voiceStartToken &&
        startDatasetEpoch === datasetEpoch &&
        startContextVersion === voiceContextVersion &&
        !connectAbortController.signal.aborted &&
        cur.voiceScreenFocused &&
        !cur.voiceQuietTextMode &&
        !cur.voiceCapturePaused
      );
    };
    if (get().voiceCapturePaused) {
      set({ voiceCapturePaused: false });
    }
    const runtime = getRuntime();
    const mode = options?.voiceMode ?? get().voiceMode;
    const topicId = options?.topicId ?? get().voiceTopicId;
    const enableLiveCoachingTips =
      options?.enableLiveCoachingTips ?? get().voiceLiveCoachingEnabled;
    const loadedIds = options?.loadedKnowledgeIds ?? [];
    const requestedCardId = options?.cardId?.trim() || null;
    const requestedFocusKnowledgeId =
      options?.focusKnowledgeId?.trim() || requestedCardId || null;
    const requestedBookId = options?.bookId?.trim() || null;
    const requestedBookTitle = options?.bookTitle?.trim() || null;
    const requestedChapterId = options?.chapterId?.trim() || null;
    const requestedChapterTitle = options?.chapterTitle?.trim() || null;
    const hasBookContextRequest = Boolean(
      requestedBookId ||
        requestedBookTitle ||
        requestedChapterId ||
        requestedChapterTitle
    );
    const requestedBookScope: VoiceBookScope =
      options?.bookScope !== undefined
        ? options.bookScope
        : requestedBookId || requestedChapterId
          ? requestedCardId
            ? 'section_only'
            : 'book_only'
          : mode === 'kb_rag'
            ? 'all'
            : get().voiceBookScope;
    const fallbackScopedTarget =
      requestedBookScope !== 'all' && !requestedBookId
        ? get().lastScopedBookTarget
        : null;
    const effectiveBookId = requestedBookId ?? fallbackScopedTarget?.bookId ?? null;
    const effectiveBookTitle =
      requestedBookTitle ?? fallbackScopedTarget?.bookTitle ?? null;
    const effectiveChapterId =
      requestedChapterId ?? fallbackScopedTarget?.chapterId ?? null;
    const effectiveChapterTitle =
      requestedChapterTitle ?? fallbackScopedTarget?.chapterTitle ?? null;
    const effectiveCardId =
      requestedCardId ??
      (requestedBookScope === 'section_only'
        ? fallbackScopedTarget?.cardId ?? null
        : null);
    const effectiveBoundPassage = resolveValidBoundPassage(
      options?.boundPassage,
      effectiveBookId
    );
    const effectiveScenarioRole =
      options?.scenarioRole ?? get().activeDialogueScenario?.role ?? null;
    const effectiveScenarioPrompt =
      options?.scenarioPrompt ??
      (get().activeDialogueScenario
        ? `${get().activeDialogueScenario!.promptLine1} ${get().activeDialogueScenario!.promptLine2}`.trim()
        : null);
    const initialSelectedCardId =
      requestedFocusKnowledgeId ??
      effectiveCardId ??
      loadedIds[0] ??
      get().selectedKnowledgeId ??
      null;
    const isDemo = options?.isDemo === true;

    activeStartTransport = resolveEffectiveVoiceTransport(
      options?.transport,
      isDemo
    );

    const expectedBookId = effectiveBookId;
    const expectedCardId =
      effectiveCardId ?? requestedFocusKnowledgeId ?? loadedIds[0] ?? null;
    const expectedLocalOnly =
      isTargetLocalOnly({
        bookId: expectedBookId,
        chapterId: effectiveChapterId,
        cardId: expectedCardId,
        boundPassage: effectiveBoundPassage,
      }) ||
      loadedIds.some((id) =>
        isTargetLocalOnly({
          bookId: null,
          chapterId: null,
          cardId: id,
        })
      );

    const isConnectTargetStillValid = (
      resolvedTransportCandidate?: VoiceTransport | null
    ): boolean => {
      if (
        !isStartStillValid() ||
        startToken !== voiceStartToken ||
        startContextVersion !== voiceContextVersion ||
        connectAbortController.signal.aborted
      ) {
        return false;
      }
      const cur = get();
      const latestBookId = cur.voiceBookId?.trim() || null;
      const latestChapterId = cur.voiceChapterId?.trim() || null;
      const latestCardId = latestBookId
        ? (cur.voiceLoadedKnowledgeIds[0]?.trim() ||
            (cur.lastScopedBookTarget?.bookId === latestBookId
              ? cur.lastScopedBookTarget.cardId?.trim() || null
              : null) ||
            cur.selectedKnowledgeId?.trim() ||
            null)
        : (cur.voiceLoadedKnowledgeIds[0]?.trim() ||
            cur.selectedKnowledgeId?.trim() ||
            null);
      if (expectedBookId && latestBookId && latestBookId !== expectedBookId) {
        return false;
      }
      if (!expectedBookId && latestBookId && cur.voiceBookScope !== 'all') {
        return false;
      }
      const latestLocalOnly =
        cur.voiceForcedOfflineForLocalOnly ||
        cur.activePracticePassage?.localOnly === true ||
        (latestBookId !== null
          ? isTargetLocalOnly({
              bookId: latestBookId,
              chapterId: latestChapterId,
              cardId: latestCardId,
              boundPassage: cur.activePracticePassage,
            })
          : !expectedLocalOnly &&
            latestCardId !== null &&
            isTargetLocalOnly({
              bookId: null,
              chapterId: null,
              cardId: latestCardId,
              boundPassage: cur.activePracticePassage,
            }));
      // 握手返回后：若当前目标为 localOnly，严禁落地任何非 device_speech 在线通道
      if (
        resolvedTransportCandidate &&
        resolvedTransportCandidate !== 'device_speech' &&
        latestLocalOnly
      ) {
        return false;
      }
      // 握手进行中（尚未返回降级后的 transport）：仅当隐私由非 localOnly 突变为 localOnly 时中止在线建连
      if (
        !resolvedTransportCandidate &&
        !expectedLocalOnly &&
        latestLocalOnly &&
        activeStartTransport !== 'device_speech'
      ) {
        return false;
      }
      return true;
    };

    try {
      // 若已有未关闭会话或等待中的握手连接，先清理旧状态、PCM 缓冲、回放与麦克风采集
      activeHoldRecordingBinding = null;
      if (!internalFlags?.preservePendingClipDiscardSeq) {
        pendingVoiceClipDiscardSeq += 1;
      }
      clearPendingVoiceClipOwner();
      clearSessionSentCardIds();
      clearPendingLiveTurnQueue();
      completedVoiceTurnIds.clear();
      pendingVoiceSettingsSync = Promise.resolve();
      syncedVoiceSettingsSessionId = null;
      syncedVoiceTopicId = null;
      voiceCaptureEnabledForSession = false;
      activeLiveTurnRole = null;
      settlePendingTurnAudio({ allowFallback: false });
      pendingOutgoingAudioMeta = null;
      inFlightTurnGroundingByKey.clear();
      turnToolCitationsByTurnId.clear();
      latestToolCitationsForSession = null;
      activeVoiceTurnId = null;
      pendingSendTurnId = null;
      pendingSendTurnGrounding = null;
      resetLivePcmBuffers();
      cancelFullSessionReplayLoop();
      voicePersistQueue = Promise.resolve();
      stopHoldRecordingTimer();
      try {
        await voiceClipRecorder.stopAll();
      } catch {
        // ignore
      }
      if (!isConnectTargetStillValid()) {
        return;
      }
      if (activeVoiceHandle) {
        const oldHandle = activeVoiceHandle;
        activeVoiceHandle = null;
        try {
          await oldHandle.close();
        } catch {
          // ignore
        }
        if (!isConnectTargetStillValid()) {
          return;
        }
      }
      if (runtime.audioBridge) {
        try {
          await runtime.audioBridge.close();
        } catch {
          // ignore
        }
      }
      stopVoiceDurationTimer();

      if (!isConnectTargetStillValid()) {
        return;
      }

    if (runtime.audioBridge) {
      try {
        runtime.audioBridge.setMuted(false);
      } catch {
        // ignore
      }
    }

    set({
      voiceMode: mode,
      voiceTopicId: topicId,
      voiceLiveCoachingEnabled: enableLiveCoachingTips,
      voiceBookId: effectiveBookId,
      voiceBookTitle: effectiveBookTitle,
      voiceChapterId: effectiveChapterId,
      voiceChapterTitle: effectiveChapterTitle,
      voiceBookScope: requestedBookScope,
      ...(effectiveBookId
        ? {
            lastScopedBookTarget: {
              bookId: effectiveBookId,
              bookTitle: effectiveBookTitle ?? '',
              chapterId: effectiveChapterId,
              chapterTitle: effectiveChapterTitle,
              cardId: effectiveCardId ?? requestedFocusKnowledgeId ?? null,
            },
          }
        : {}),
      voiceOpeningPrompt: null,
      lastTurnGrounding: null,
      viewingHistoryVoiceSession: null,
      voiceForcedOfflineForLocalOnly: false,
      voiceLocalOnlyNotice: null,
      voiceStatus: 'connecting',
      voiceTransport: null,
      voiceIsDemo: isDemo,
      voiceError: null,
      voiceErrorMessage: null,
      voiceMuted: false,
      voiceCapturePaused: false,
      voiceMicActive: false,
      voiceDurationSec: resumeLive?.durationSec ?? 0,
      activeVoiceSessionId: null,
      interruptedVoiceSession: null,
      voiceLoadedKnowledgeIds: loadedIds,
      voiceTranscript: resumeLive ? [...resumeLive.transcript] : [],
      voiceCitedKnowledgeIds: [],
      voiceProsody: null,
      lastVoiceReview: null,
      isHoldRecording: false,
      holdRecordingSec: 0,
      holdInterimTranscript: '',
      voiceSubmitting: false,
      pendingVoiceClip: null,
      playingAudioKey: null,
      isPlayingFullSession: false,
      fullSessionPlayingIndex: null,
    });

    let resolvedSessionId: string | null = null;
    let resolvedTransport: VoiceTransport | null = options?.transport ?? null;
    let sessionHandle: DeviceSpeechCapableHandle | null = null;
    let errorNotifiedForStart = false;
    let disconnectedDuringStart = false;
    let disconnectReasonDuringStart: string | undefined;
    const openAITranscriptTimestamps = new Map<string, string>();
    let lastOpenAITranscriptTime = Date.parse(resumeLive?.transcript.at(-1)?.timestamp ?? '') || 0;

    const isCurrentStartToken = (): boolean =>
      startDatasetEpoch === datasetEpoch &&
      (sessionHandle !== null
        ? activeVoiceHandle === sessionHandle
        : startToken === voiceStartToken);

    const isCurrentConnectedHandle = (): boolean =>
      startDatasetEpoch === datasetEpoch &&
      !connectAbortController.signal.aborted &&
      sessionHandle !== null &&
      activeVoiceHandle === sessionHandle;
    const isActiveConnectedHandle = (): boolean => get().voiceScreenFocused && isCurrentConnectedHandle();

    try {
      // Browser permission and input availability must be resolved before the
      // provider receives a book excerpt. Keyboard sessions never request audio.
      if (options?.enableMicrophone && runtime.platform === 'web' &&
          activeStartTransport !== 'device_speech' && !expectedLocalOnly &&
          runtime.audioBridge?.prepareLiveCapture) {
        preparedMic = await runtime.audioBridge.prepareLiveCapture(connectAbortController.signal);
        if (!isConnectTargetStillValid()) return;
      }
      const started = await runtime.services.voice.startVoiceCoachSession({
        voiceMode: mode,
        resumeInterruptedId: resumeLive?.sessionId,
        ownsInterruption: true,
        loadedKnowledgeIds: loadedIds,
        cardId: effectiveCardId,
        focusKnowledgeId: requestedFocusKnowledgeId ?? effectiveCardId,
        bookId: effectiveBookId,
        bookTitle: effectiveBookTitle,
        chapterId: effectiveChapterId,
        chapterTitle: effectiveChapterTitle,
        ...(requestedBookScope === 'section_only'
          ? { scopedCardId: effectiveCardId }
          : {}),
        bookScope: requestedBookScope,
        boundPassage: effectiveBoundPassage,
        scenarioRole: effectiveScenarioRole,
        scenarioPrompt: effectiveScenarioPrompt,
        transport: options?.transport,
        topicId,
        enableLiveCoachingTips,
        isDemo,
        signal: connectAbortController.signal,
        isEpochCurrent: () => datasetEpoch === startDatasetEpoch,
        shouldProceed: () => isConnectTargetStillValid(),
        callbacks: {
          onAudioOut: (pcm24Base64, responseId) => {
            if (!isActiveConnectedHandle()) return false;
            const curView = get();
            if (
              curView.voiceQuietTextMode ||
              !curView.voiceScreenFocused ||
              curView.viewingHistoryVoiceSession !== null
            ) {
              return false;
            }
            const effectiveTransport =
              resolvedTransport ?? curView.voiceTransport;
            if (isRealtimeVoiceTransport(effectiveTransport)) {
              if (!liveAssistantTurnOpen && liveUserPcmChunks.length > 0) {
                flushLiveUserPcm(resolvedSessionId);
              }
              if (pcm24Base64.trim().length > 0) {
                if (activeAssistantTurnSeq === null) {
                  if (expectedAssistantTurnSeq !== null) {
                    activeAssistantTurnSeq = expectedAssistantTurnSeq;
                    expectedAssistantTurnSeq = null;
                  } else {
                    assistantTurnSeq += 1;
                    activeAssistantTurnSeq = assistantTurnSeq;
                  }
                }
                liveAssistantTurnOpen = true;
                if (effectiveTransport !== OPENAI_REALTIME_TRANSPORT && curView.voicePreferences.saveCallAudio !== false) {
                  rememberPcm(liveAssistantPcmChunks, pcm24Base64);
                }
              }
            }
            if (curView.voiceHistoryVisible || curView.voicePreferences.autoSpeakReplies === false) {
              return false;
            }
            if (effectiveTransport === OPENAI_REALTIME_TRANSPORT) {
              try {
                if (runtime.audioBridge?.playTrackedAudioChunk?.(pcm24Base64) !== true) return false;
                if (responseId) {
                  rememberOpenAIAssistantPcm(responseId, pcm24Base64, curView.voicePreferences.saveCallAudio !== false);
                }
                if (curView.voiceStatus !== 'speaking') set({ voiceStatus: 'speaking' });
                liveMeter.feed('speaker', pcm24Base64);
                return true;
              } catch {
                return false;
              }
            }
            if (curView.voiceStatus !== 'speaking') set({ voiceStatus: 'speaking' });
            try {
              liveMeter.feed('speaker', pcm24Base64);
              runtime.audioBridge?.playAudioChunk(pcm24Base64);
            } catch {
              // 忽略实时扬声器播放异常（如无 Web Audio 环境），绝不阻断原声缓冲与 turnComplete
            }
          },
          onCaption: (role, text) => {
            if (!isActiveConnectedHandle()) return;
            const state = get();
            if (!state.voiceScreenFocused || state.voiceQuietTextMode || state.viewingHistoryVoiceSession) return;
            displayCaption(role, text);
          },
          onAssistantPlayback: (responseId, playedFrames, interrupted) => {
            const timestamp = openAITranscriptTimestamps.get(responseId);
            openAITranscriptTimestamps.delete(responseId);
            const audio = openAIAssistantPcm.get(responseId);
            openAIAssistantPcm.delete(responseId);
            if (!timestamp || !isCurrentConnectedHandle()) return;
            const current = get();
            const sid = current.activeVoiceSessionId ?? resolvedSessionId;
            if (!sid) return;
            // Native playback may have stopped inside a PCM chunk. Keep only its heard prefix.
            const wav = audio && playedFrames > 0 && current.voicePreferences.saveCallAudio !== false
              ? buildPcmWavDataUri(audio.chunks, PCM_OUTPUT_SAMPLE_RATE, Math.min(playedFrames * 2, MAX_PCM_CONCAT_BYTES))
              : null;
            if (!wav && !interrupted) return;
            const audioMeta = wav ? {
              audioUri: wav.audioUri, audioDurationSec: wav.durationSec, audioMimeType: wav.mimeType,
            } : {};
            const replacementText = interrupted ? OPENAI_INTERRUPTED_PLAYBACK_TEXT : undefined;
            set((state) => ({
              voiceTranscript: state.voiceTranscript.map((entry) =>
                entry.role === 'assistant' && entry.timestamp === timestamp
                  ? {
                      ...entry,
                      ...audioMeta,
                      ...(replacementText ? { text: replacementText, coachingTip: undefined } : {}),
                    }
                  : entry
              ),
            }));
            enqueueVoicePersist(
              () => runtime.services.voice.attachAudioToLatestTurn(sid, 'assistant', audioMeta, { timestamp, replacementText }),
              startDatasetEpoch
            );
          },
          onTranscript: (role, text, source, responseId) => {
            if (responseId ? !isCurrentConnectedHandle() : !isActiveConnectedHandle()) return;
            clearCaption(role);
            const rawCleaned = text.trim();
            if (!rawCleaned) return;
            const wireMarkerIdx =
              role === 'user'
                ? rawCleaned.indexOf(TURN_GROUNDING_WIRE_MARKER)
                : -1;
            const cleaned =
              wireMarkerIdx >= 0
                ? rawCleaned.slice(0, wireMarkerIdx).trim()
                : rawCleaned;
            if (!cleaned) return;

            const effectiveTransport =
              resolvedTransport ?? get().voiceTransport;
            let attachedAudio: VoiceTranscriptAudioMeta | null = null;
            let currentAssistantTurnSeq: number | null = null;

            const keyboardEcho = role === 'user' && source === 'typed';
            if (role === 'user') {
              if (keyboardEcho) {
                // Gemini 在回显文字前已提交当前语音转写。丢弃无归属的环境音，
                // 后续的迟到语音也不能挂到本条键盘消息上。
                liveUserPcmChunks = [];
                pendingLiveUserWav = null;
              }
              if (pendingOutgoingAudioMeta) {
                attachedAudio = pendingOutgoingAudioMeta;
                pendingOutgoingAudioMeta = null;
                if (pendingTurnAudioState) {
                  pendingTurnAudioState.consumed = true;
                }
              } else if (pendingLiveUserWav) {
                // 助手先发了音频，迟到的用户转写应使用切换到助手之前的那段。
                attachedAudio = pendingLiveUserWav;
                pendingLiveUserWav = null;
              } else if (
                isRealtimeVoiceTransport(effectiveTransport) &&
                liveUserPcmChunks.length > 0
              ) {
                const chunksSnapshot = liveUserPcmChunks;
                liveUserPcmChunks = [];
                const wav = buildTrimmedUserPcmWavDataUri(
                  chunksSnapshot,
                  PCM_INPUT_SAMPLE_RATE
                );
                if (wav) {
                  attachedAudio = {
                    audioUri: wav.audioUri,
                    audioDurationSec: wav.durationSec,
                    audioMimeType: wav.mimeType,
                  };
                }
              }
            } else if (role === 'assistant') {
              if (isRealtimeVoiceTransport(effectiveTransport)) {
                if (activeAssistantTurnSeq === null) {
                  if (expectedAssistantTurnSeq !== null) {
                    activeAssistantTurnSeq = expectedAssistantTurnSeq;
                    expectedAssistantTurnSeq = null;
                  } else {
                    assistantTurnSeq += 1;
                    activeAssistantTurnSeq = assistantTurnSeq;
                  }
                }
                currentAssistantTurnSeq = activeAssistantTurnSeq;
                liveAssistantTurnOpen = true;
              }
              if (
                pendingLiveAssistantWav &&
                (currentAssistantTurnSeq === null ||
                  pendingLiveAssistantWav.turnSeq === currentAssistantTurnSeq)
              ) {
                attachedAudio = pendingLiveAssistantWav.meta;
                pendingLiveAssistantWav = null;
              }
            }

            let displayText = cleaned;
            let coachingTip: string | undefined;
            if (role === 'assistant') {
              const split = splitCoachingTipFromText(cleaned);
              displayText = split.spokenReply || cleaned;
              coachingTip = split.coachingTip ?? undefined;
            }

            if (responseId) lastOpenAITranscriptTime = Math.max(Date.now(), lastOpenAITranscriptTime + 1);
            const timestamp = new Date(responseId ? lastOpenAITranscriptTime : Date.now()).toISOString();
            const safeDuration =
              typeof attachedAudio?.audioDurationSec === 'number' &&
              Number.isFinite(attachedAudio.audioDurationSec) &&
              attachedAudio.audioDurationSec > 0
                ? Math.max(
                    1,
                    Math.min(3600, Math.round(attachedAudio.audioDurationSec))
                  )
                : undefined;

            const entry: VoiceTranscriptItem = {
              role,
              ...(keyboardEcho && !attachedAudio ? { inputSource: 'typed' as const } : {}),
              text: displayText,
              timestamp,
              ...(coachingTip ? { coachingTip } : {}),
              ...(attachedAudio?.audioUri
                ? { audioUri: attachedAudio.audioUri }
                : {}),
              ...(safeDuration !== undefined
                ? { audioDurationSec: safeDuration }
                : {}),
              ...(attachedAudio?.audioMimeType
                ? { audioMimeType: attachedAudio.audioMimeType }
                : {}),
            };

            let sessionIdToPersist: string | null = null;
            let durationForPersist = 0;
            let mergedSameTurn = false;
            let didUpdateTranscript = false;

            set((state) => {
              // 防止离线开场情景被 provider 与建连收口重复追加为两条相同首轮转写
              if (
                role === 'assistant' && !responseId &&
                state.voiceTranscript.length === 1 &&
                state.voiceTranscript[0]!.role === 'assistant' &&
                state.voiceOpeningPrompt &&
                state.voiceTranscript[0]!.text.trim() === displayText.trim()
              ) {
                const openingBody =
                  splitCoachingTipFromText(state.voiceOpeningPrompt)
                    .spokenReply || state.voiceOpeningPrompt.trim();
                if (
                  state.voiceOpeningPrompt.trim() === displayText.trim() ||
                  openingBody === displayText.trim()
                ) {
                  return state;
                }
              }

              didUpdateTranscript = true;
              const prevEntry = state.voiceTranscript.at(-1);
              const prevAssistantTurnSeq =
                state.voiceTranscript.length > 0
                  ? assistantTurnSeqByIndex.get(state.voiceTranscript.length - 1)
                  : undefined;
              const shouldMergeSameTurn =
                isRealtimeVoiceTransport(effectiveTransport) &&
                !responseId &&
                Boolean(prevEntry) &&
                prevEntry!.role === role &&
                activeLiveTurnRole === role &&
                !keyboardEcho && prevEntry?.inputSource !== 'typed' &&
                (role !== 'assistant' ||
                  currentAssistantTurnSeq === null ||
                  prevAssistantTurnSeq === currentAssistantTurnSeq) &&
                !(
                  prevEntry!.audioUri &&
                  entry.audioUri &&
                  prevEntry!.audioUri !== entry.audioUri
                );

              let resolvedTurnId: string;
              const liveHeadTurn =
                isRealtimeVoiceTransport(effectiveTransport)
                  ? pendingLiveTurnQueue.find(
                      (q) =>
                        q.sessionId ===
                        (state.activeVoiceSessionId ?? resolvedSessionId)
                    ) ?? null
                  : null;
              if (shouldMergeSameTurn && prevEntry?.turnId) {
                resolvedTurnId = prevEntry.turnId;
              } else if (role === 'user') {
                const reusableEarlyToolTurnId =
                  activeVoiceTurnId &&
                  !completedVoiceTurnIds.has(activeVoiceTurnId) &&
                  !state.voiceTranscript.some(
                    (item) => item.turnId === activeVoiceTurnId
                  )
                    ? activeVoiceTurnId
                    : null;
                resolvedTurnId =
                  pendingSendTurnId ??
                  reusableEarlyToolTurnId ??
                  allocateVoiceTurnId(
                    state.activeVoiceSessionId ?? resolvedSessionId
                  );
                activeVoiceTurnId = resolvedTurnId;
              } else {
                // assistant 优先按 Gemini Live FIFO 队首归属，其次继承当前轮用户发言的 turnId；严禁跨轮共用
                if (liveHeadTurn) {
                  resolvedTurnId = liveHeadTurn.turnId;
                } else if (prevEntry?.role === 'user' && prevEntry.turnId) {
                  resolvedTurnId = prevEntry.turnId;
                } else if (pendingSendTurnId) {
                  resolvedTurnId = pendingSendTurnId;
                } else if (activeVoiceTurnId) {
                  resolvedTurnId = activeVoiceTurnId;
                } else {
                  resolvedTurnId = allocateVoiceTurnId(
                    state.activeVoiceSessionId ?? resolvedSessionId
                  );
                }
              }

              const matchedToolCitations =
                role === 'assistant'
                  ? resolveToolCitationsForTurn(
                      state.activeVoiceSessionId ?? resolvedSessionId,
                      resolvedTurnId
                    )
                  : [];

              const queuedGroundingSnapshot =
                role === 'assistant' &&
                liveHeadTurn &&
                liveHeadTurn.turnId === resolvedTurnId
                  ? liveHeadTurn.snapshot
                  : null;

              const matchedPrecomputedGrounding =
                role === 'assistant' && matchedToolCitations.length > 0
                  ? buildToolRetrievedSnapshot(
                      matchedToolCitations,
                      state.voiceBookScope,
                      resolveValidBoundPassage(null, state.voiceBookId)?.passage?.trim() ||
                        null
                    )
                  : queuedGroundingSnapshot
                    ? queuedGroundingSnapshot
                    : role === 'assistant' &&
                        pendingSendTurnGrounding &&
                        pendingSendTurnGrounding.turnId === resolvedTurnId &&
                        pendingSendTurnGrounding.sessionId ===
                          (state.activeVoiceSessionId ?? resolvedSessionId)
                      ? pendingSendTurnGrounding.snapshot
                      : null;

              const stampedEntry: VoiceTranscriptItem = {
                ...entry,
                turnId: resolvedTurnId,
                ...(matchedPrecomputedGrounding
                  ? { turnGrounding: matchedPrecomputedGrounding }
                  : {}),
              };

              let nextTranscript: VoiceTranscriptItem[];
              if (shouldMergeSameTurn && prevEntry) {
                mergedSameTurn = true;
                const combinedRaw = mergeStreamingTranscriptText(
                  prevEntry.text,
                  cleaned
                );
                let mergedText = combinedRaw;
                let mergedTip =
                  entry.coachingTip ?? prevEntry.coachingTip ?? undefined;
                if (role === 'assistant') {
                  const split = splitCoachingTipFromText(combinedRaw);
                  mergedText = split.spokenReply || combinedRaw;
                  if (split.coachingTip) {
                    mergedTip = split.coachingTip;
                  }
                }
                const mergedEntry: VoiceTranscriptItem = {
                  ...prevEntry,
                  text: mergedText,
                  timestamp,
                  turnId: resolvedTurnId,
                  ...(matchedPrecomputedGrounding
                    ? { turnGrounding: matchedPrecomputedGrounding }
                    : {}),
                  ...(mergedTip ? { coachingTip: mergedTip } : {}),
                  ...(entry.audioUri ?? prevEntry.audioUri
                    ? { audioUri: entry.audioUri ?? prevEntry.audioUri }
                    : {}),
                  ...(entry.audioDurationSec ?? prevEntry.audioDurationSec
                    ? {
                        audioDurationSec:
                          entry.audioDurationSec ?? prevEntry.audioDurationSec,
                      }
                    : {}),
                  ...(entry.audioMimeType ?? prevEntry.audioMimeType
                    ? {
                        audioMimeType:
                          entry.audioMimeType ?? prevEntry.audioMimeType,
                      }
                    : {}),
                };
                if (role === 'assistant' && currentAssistantTurnSeq !== null) {
                  assistantTurnSeqByIndex.set(
                    state.voiceTranscript.length - 1,
                    currentAssistantTurnSeq
                  );
                }
                nextTranscript = [
                  ...state.voiceTranscript.slice(0, -1),
                  mergedEntry,
                ];
              } else {
                if (role === 'assistant' && currentAssistantTurnSeq !== null) {
                  assistantTurnSeqByIndex.set(
                    state.voiceTranscript.length,
                    currentAssistantTurnSeq
                  );
                }
                nextTranscript = [...state.voiceTranscript, stampedEntry];
              }

              if (isRealtimeVoiceTransport(effectiveTransport)) {
                activeLiveTurnRole = role;
              }

              let nextProsody = state.voiceProsody;
              if (
                !state.voiceIsDemo &&
                nextTranscript.some((item) => isRealUserUtterance(item))
              ) {
                const realTranscript = nextTranscript.filter(
                  (item) => item.role !== 'user' || isRealUserUtterance(item)
                );
                nextProsody = estimateProsodyFromTranscript(
                  realTranscript,
                  Math.max(state.voiceDurationSec, safeDuration ?? 0)
                );
              }
              sessionIdToPersist =
                state.activeVoiceSessionId ?? resolvedSessionId;
              durationForPersist = Math.max(
                state.voiceDurationSec,
                safeDuration ?? 0
              );
              const nextCitedFromPrecomputed =
                matchedPrecomputedGrounding &&
                matchedPrecomputedGrounding.citations.length > 0
                  ? dedupeCleanStrings([
                      ...state.voiceCitedKnowledgeIds,
                      ...matchedPrecomputedGrounding.citations.map(
                        (c) => c.cardId
                      ),
                    ])
                  : state.voiceCitedKnowledgeIds;
              return {
                voiceTranscript: nextTranscript,
                voiceProsody: nextProsody,
                ...(matchedPrecomputedGrounding
                  ? {
                      lastTurnGrounding: matchedPrecomputedGrounding,
                      voiceCitedKnowledgeIds: nextCitedFromPrecomputed,
                    }
                  : {}),
                voiceStatus:
                  role === 'assistant' &&
                  state.voiceStatus !== 'connecting' &&
                  state.voiceStatus !== 'error'
                    ? 'listening'
                    : state.voiceStatus,
              };
            });

            if (didUpdateTranscript && sessionIdToPersist) {
              if (responseId) openAITranscriptTimestamps.set(responseId, timestamp);
              const sid = sessionIdToPersist;
              enqueueVoicePersist(
                () =>
                  runtime.services.voice.appendTranscript({
                    sessionId: sid,
                    role,
                    text: displayText,
                    inputSource: entry.inputSource,
                    coachingTip,
                    timestamp,
                    audioUri: entry.audioUri,
                    audioDurationSec: entry.audioDurationSec,
                    audioMimeType: entry.audioMimeType,
                    durationSec: durationForPersist,
                    mergeWithPreviousSameRole: mergedSameTurn,
                  }),
                startDatasetEpoch
              );
            }
          },
          onToolCall: () => {
            if (!isActiveConnectedHandle()) return;
            if (pendingTurnAudioState) {
              pendingTurnAudioState.toolCallActive = true;
            }
          },
          onTurnComplete: () => {
            if (!isActiveConnectedHandle()) return;
            clearCaption();
            const effectiveTransport =
              resolvedTransport ?? get().voiceTransport;
            if (isRealtimeVoiceTransport(effectiveTransport)) {
              const targetSeq = activeAssistantTurnSeq;
              flushLiveAssistantPcm(resolvedSessionId, {
                targetTurnSeq: targetSeq,
                discardIfUnattached: true,
              });
              activeAssistantTurnSeq = null;
              assistantTurnSeq += 1;
              expectedAssistantTurnSeq = null;
              liveAssistantTurnOpen = false;
              activeLiveTurnRole = null;
              pendingLiveAssistantWav = null;
              pendingLiveUserWav = null;
            }
            if (effectiveTransport === 'turn_audio' && pendingTurnAudioState) {
              pendingTurnAudioState.completed = true;
              pendingTurnAudioState.toolCallActive = false;
              settlePendingTurnAudio({ allowFallback: true });
            }
            set((state) =>
              state.voiceStatus === 'speaking'
                ? { voiceStatus: 'listening' }
                : state
            );
            // 逐轮独立引用：优先按 Gemini Live FIFO 队首出队，其次归集本轮真实工具检索命中；严禁跨轮借用旧问题！
            const curState = get();
            const curSid = curState.activeVoiceSessionId ?? resolvedSessionId;
            let shiftedLiveTurn: PendingLiveTurnEntry | null = null;
            if (isRealtimeVoiceTransport(effectiveTransport)) {
              const idxInQueue = pendingLiveTurnQueue.findIndex(
                (q) => q.sessionId === curSid
              );
              if (idxInQueue >= 0) {
                shiftedLiveTurn =
                  pendingLiveTurnQueue.splice(idxInQueue, 1)[0] ?? null;
              }
            }
            const finishedTurnId =
              shiftedLiveTurn?.turnId ?? activeVoiceTurnId ?? pendingSendTurnId;
            const pendingGroundingAtTurnEnd =
              shiftedLiveTurn?.snapshot
                ? {
                    turnId: shiftedLiveTurn.turnId,
                    sessionId: shiftedLiveTurn.sessionId,
                    snapshot: shiftedLiveTurn.snapshot,
                  }
                : pendingSendTurnGrounding;
            if (activeVoiceTurnId === finishedTurnId || !shiftedLiveTurn) {
              activeVoiceTurnId = null;
            }
            if (pendingSendTurnId === finishedTurnId) {
              pendingSendTurnId = null;
            }
            if (pendingSendTurnGrounding?.turnId === finishedTurnId) {
              pendingSendTurnGrounding = null;
            }
            if (curSid && curState.voiceTranscript.length >= 1) {
              const lastIdx = curState.voiceTranscript.length - 1;
              const lastMsg = curState.voiceTranscript[lastIdx];
              const effectiveTurnId =
                shiftedLiveTurn?.turnId ??
                lastMsg?.turnId ??
                finishedTurnId ??
                undefined;
              if (effectiveTurnId) {
                completedVoiceTurnIds.add(effectiveTurnId);
              }
              const toolCitsForTurn = resolveToolCitationsForTurn(
                curSid,
                effectiveTurnId
              );
              if (lastMsg?.role === 'assistant' && toolCitsForTurn.length > 0) {
                const boundPassageText =
                  resolveValidBoundPassage(null, curState.voiceBookId)?.passage?.trim() ||
                  null;
                applyTurnGroundingToAssistantIndex({
                  assistantEntryIndex: lastIdx,
                  turnId: effectiveTurnId,
                  snapshot: buildToolRetrievedSnapshot(
                    toolCitsForTurn,
                    curState.voiceBookScope,
                    boundPassageText
                  ),
                });
              } else if (
                lastMsg?.role === 'assistant' &&
                !lastMsg.turnGrounding &&
                pendingGroundingAtTurnEnd &&
                pendingGroundingAtTurnEnd.sessionId === curSid &&
                (!effectiveTurnId ||
                  pendingGroundingAtTurnEnd.turnId === effectiveTurnId)
              ) {
                applyTurnGroundingToAssistantIndex({
                  assistantEntryIndex: lastIdx,
                  turnId: effectiveTurnId,
                  snapshot: pendingGroundingAtTurnEnd.snapshot,
                });
              } else if (
                lastMsg?.role === 'assistant' &&
                !lastMsg.turnGrounding &&
                curState.voiceTranscript.length >= 2
              ) {
                const currentTurnUserText = resolveCurrentTurnUserUtterance(
                  curState.voiceTranscript,
                  lastIdx
                );
                if (currentTurnUserText) {
                  void attachTurnGroundingToSessionTurn({
                    sessionId: curSid,
                    userUtterance: currentTurnUserText,
                    assistantEntryIndex: lastIdx,
                    capturedEpoch: startDatasetEpoch,
                    capturedToken: startToken,
                    turnId: effectiveTurnId,
                    sentCitationsToModel:
                      effectiveTransport === 'device_speech'
                        ? undefined
                        : false,
                  });
                } else {
                  applyTurnGroundingToAssistantIndex({
                    assistantEntryIndex: lastIdx,
                    turnId: effectiveTurnId,
                    snapshot: {
                      status: 'scenario_only',
                      scope: curState.voiceBookScope,
                      citations: [],
                      boundPassage: null,
                      evidenceKind: 'scenario_only',
                      sentToModel: false,
                      notice:
                        '本轮未收到有效文字转写，已按当前情景对话处理，不借用上一轮引用。',
                    },
                  });
                }
              }
            }
          },
          onInterrupted: () => {
            if (!isActiveConnectedHandle()) return;
            clearCaption();
            const effectiveTransport =
              resolvedTransport ?? get().voiceTransport;
            if (isRealtimeVoiceTransport(effectiveTransport)) {
              // 打断瞬间立刻把已收到的当前轮 AI 24kHz PCM 封装挂载到当前助手轮次 ID，绝不合并或错挂到其他轮次
              const targetSeq = activeAssistantTurnSeq;
              flushLiveAssistantPcm(resolvedSessionId, {
                targetTurnSeq: targetSeq,
                discardIfUnattached: true,
              });
              activeAssistantTurnSeq = null;
              assistantTurnSeq += 1;
              expectedAssistantTurnSeq = null;
              liveAssistantTurnOpen = false;
              activeLiveTurnRole = null;
              pendingLiveAssistantWav = null;
            }
            try {
              liveMeter.interrupt();
              // OpenAI already stopped playback and measured this queue epoch.
              if (effectiveTransport !== OPENAI_REALTIME_TRANSPORT) runtime.audioBridge?.interruptPlayback();
            } catch {
              // ignore
            }
            set((state) =>
              state.voiceStatus === 'speaking'
                ? { voiceStatus: 'listening' }
                : state
            );
            // 逐轮独立引用：优先归集本轮真实工具检索命中；其次保留异步回包预计算依据；严禁跨轮借用旧问题！
            const curState = get();
            const curSid = curState.activeVoiceSessionId ?? resolvedSessionId;
            let shiftedLiveTurnAtInterrupt: PendingLiveTurnEntry | null = null;
            if (isRealtimeVoiceTransport(effectiveTransport)) {
              const idxInQueue = pendingLiveTurnQueue.findIndex(
                (q) => q.sessionId === curSid
              );
              if (idxInQueue >= 0) {
                shiftedLiveTurnAtInterrupt =
                  pendingLiveTurnQueue.splice(idxInQueue, 1)[0] ?? null;
              }
            }
            const interruptedTurnId =
              shiftedLiveTurnAtInterrupt?.turnId ??
              activeVoiceTurnId ??
              pendingSendTurnId;
            const pendingGroundingAtInterrupt =
              shiftedLiveTurnAtInterrupt?.snapshot
                ? {
                    turnId: shiftedLiveTurnAtInterrupt.turnId,
                    sessionId: shiftedLiveTurnAtInterrupt.sessionId,
                    snapshot: shiftedLiveTurnAtInterrupt.snapshot,
                  }
                : pendingSendTurnGrounding;
            if (
              activeVoiceTurnId === interruptedTurnId ||
              !shiftedLiveTurnAtInterrupt
            ) {
              activeVoiceTurnId = null;
            }
            if (pendingSendTurnId === interruptedTurnId) {
              pendingSendTurnId = null;
            }
            if (pendingSendTurnGrounding?.turnId === interruptedTurnId) {
              pendingSendTurnGrounding = null;
            }
            if (curSid && curState.voiceTranscript.length >= 1) {
              const lastIdx = curState.voiceTranscript.length - 1;
              const lastMsg = curState.voiceTranscript[lastIdx];
              const effectiveTurnId =
                shiftedLiveTurnAtInterrupt?.turnId ??
                lastMsg?.turnId ??
                interruptedTurnId ??
                undefined;
              if (effectiveTurnId) {
                completedVoiceTurnIds.add(effectiveTurnId);
              }
              const toolCitsForTurn = resolveToolCitationsForTurn(
                curSid,
                effectiveTurnId
              );
              if (lastMsg?.role === 'assistant' && toolCitsForTurn.length > 0) {
                const boundPassageText =
                  resolveValidBoundPassage(null, curState.voiceBookId)?.passage?.trim() ||
                  null;
                applyTurnGroundingToAssistantIndex({
                  assistantEntryIndex: lastIdx,
                  turnId: effectiveTurnId,
                  snapshot: buildToolRetrievedSnapshot(
                    toolCitsForTurn,
                    curState.voiceBookScope,
                    boundPassageText
                  ),
                });
              } else if (
                lastMsg?.role === 'assistant' &&
                !lastMsg.turnGrounding &&
                pendingGroundingAtInterrupt &&
                pendingGroundingAtInterrupt.sessionId === curSid &&
                (!effectiveTurnId ||
                  pendingGroundingAtInterrupt.turnId === effectiveTurnId)
              ) {
                applyTurnGroundingToAssistantIndex({
                  assistantEntryIndex: lastIdx,
                  turnId: effectiveTurnId,
                  snapshot: pendingGroundingAtInterrupt.snapshot,
                });
              } else if (
                lastMsg?.role === 'assistant' &&
                !lastMsg.turnGrounding &&
                curState.voiceTranscript.length >= 2
              ) {
                const currentTurnUserText = resolveCurrentTurnUserUtterance(
                  curState.voiceTranscript,
                  lastIdx
                );
                if (currentTurnUserText) {
                  void attachTurnGroundingToSessionTurn({
                    sessionId: curSid,
                    userUtterance: currentTurnUserText,
                    assistantEntryIndex: lastIdx,
                    capturedEpoch: startDatasetEpoch,
                    capturedToken: startToken,
                    turnId: effectiveTurnId,
                    sentCitationsToModel:
                      effectiveTransport === 'device_speech'
                        ? undefined
                        : false,
                  });
                } else {
                  applyTurnGroundingToAssistantIndex({
                    assistantEntryIndex: lastIdx,
                    turnId: effectiveTurnId,
                    snapshot: {
                      status: 'scenario_only',
                      scope: curState.voiceBookScope,
                      citations: [],
                      boundPassage: null,
                      evidenceKind: 'scenario_only',
                      sentToModel: false,
                      notice:
                        '本轮未收到有效文字转写，已按当前情景对话处理，不借用上一轮引用。',
                    },
                  });
                }
              }
            }
          },
          onToolCallResult: (call, result) => {
            if (!isActiveConnectedHandle()) return;
            // v5.3 P1-B-2：仅当 call.name === 'search_knowledge_base' 才归集 toolCitations 与 tool_retrieved；
            // update_mastery 绝不再伪造「工具检索」标识！
            if (call.name === 'search_knowledge_base') {
              const extractedToolCitations = extractToolCitationsFromResult(result);
              const curState = get();
              const sid = curState.activeVoiceSessionId ?? resolvedSessionId;
              const effectiveTransport =
                resolvedTransport ?? curState.voiceTransport;
              if (result.citedKnowledgeIds.length > 0) {
                set((state) => ({
                  voiceCitedKnowledgeIds: Array.from(
                    new Set([
                      ...state.voiceCitedKnowledgeIds,
                      ...result.citedKnowledgeIds,
                    ])
                  ),
                }));
              }
              if (effectiveTransport !== 'device_speech' && sid) {
                recordSessionSentCardIds(sid, [
                  ...result.citedKnowledgeIds,
                  ...extractedToolCitations.map((c) => c.cardId),
                ]);
              }
              if (extractedToolCitations.length > 0) {
                const lastIdx = curState.voiceTranscript.length - 1;
                const lastMsg =
                  lastIdx >= 0 ? curState.voiceTranscript[lastIdx] : undefined;
                const isLastMsgFromCompletedTurn = Boolean(
                  lastMsg &&
                    ((lastMsg.turnId &&
                      completedVoiceTurnIds.has(lastMsg.turnId)) ||
                      (lastMsg.role === 'assistant' &&
                        activeVoiceTurnId === null &&
                        pendingSendTurnId === null))
                );
                const queuedLiveHeadForTool =
                  isRealtimeVoiceTransport(effectiveTransport)
                    ? pendingLiveTurnQueue.find((q) => q.sessionId === sid) ??
                      null
                    : null;
                let targetTurnId =
                  queuedLiveHeadForTool?.turnId ??
                  activeVoiceTurnId ??
                  pendingSendTurnId ??
                  null;
                if (!targetTurnId) {
                  if (lastMsg?.turnId && !isLastMsgFromCompletedTurn) {
                    targetTurnId = lastMsg.turnId;
                  } else if (sid) {
                    // v5.3 P1-B-4：Turn 2 工具调用早于转写到达且上一轮已结束时，绝不回退污染 Turn 1，
                    // 立即分配新的 turnId 写入 activeVoiceTurnId 与 turnToolCitationsByTurnId，待 Turn 2 到达自动绑定！
                    targetTurnId = allocateVoiceTurnId(sid);
                    activeVoiceTurnId = targetTurnId;
                  }
                }
                if (targetTurnId) {
                  const merged = mergeTurnCitationsUnique(
                    turnToolCitationsByTurnId.get(targetTurnId),
                    extractedToolCitations
                  );
                  turnToolCitationsByTurnId.set(targetTurnId, merged);
                  if (sid) {
                    latestToolCitationsForSession = {
                      sessionId: sid,
                      turnId: targetTurnId,
                      citations: merged,
                    };
                  }
                  if (
                    !isLastMsgFromCompletedTurn &&
                    lastMsg?.role === 'assistant' &&
                    (!lastMsg.turnId || lastMsg.turnId === targetTurnId)
                  ) {
                    const boundPassageText =
                      resolveValidBoundPassage(null, curState.voiceBookId)?.passage?.trim() ||
                      null;
                    applyTurnGroundingToAssistantIndex({
                      assistantEntryIndex: lastIdx,
                      turnId: targetTurnId,
                      snapshot: buildToolRetrievedSnapshot(
                        merged,
                        curState.voiceBookScope,
                        boundPassageText
                      ),
                    });
                  }
                } else if (sid) {
                  const merged = mergeTurnCitationsUnique(
                    latestToolCitationsForSession?.sessionId === sid
                      ? latestToolCitationsForSession.citations
                      : undefined,
                    extractedToolCitations
                  );
                  latestToolCitationsForSession = {
                    sessionId: sid,
                    turnId: null,
                    citations: merged,
                  };
                }
              }
            }
            if (call.name === 'update_mastery' && result.updatedItem) {
              const updated = result.updatedItem;
              const prevAll =
                allKnowledgeItemsSnapshot.length > 0
                  ? allKnowledgeItemsSnapshot
                  : get().knowledgeItems;
              const hasInAll = prevAll.some((item) => item.id === updated.id);
              allKnowledgeItemsSnapshot = hasInAll
                ? prevAll.map((item) =>
                    item.id === updated.id ? updated : item
                  )
                : [...prevAll, updated];
              set((state) => {
                const libraryDerived = deriveLibraryState(
                  allKnowledgeItemsSnapshot,
                  state.todayDate,
                  updated.id,
                  state.favoriteReplies.length,
                  state.readingProgressByBook,
                  state.bookCoversByBookId,
                  getCatalogCoverLookup()
                );
                return {
                  knowledgeItems: state.knowledgeItems.map((item) =>
                    item.id === updated.id ? updated : item
                  ),
                  lastStudiedCardId: updated.id,
                  ...libraryDerived,
                };
              });
              pushToast(
                `语音抽查已更新《${updated.title}》掌握度`,
                'success'
              );
            }
          },
          onError: (err) => {
            if (!isCurrentStartToken()) return;
            errorNotifiedForStart = true;
            if (pendingTurnAudioState) {
              // TurnAudio 单轮提交遇 503/网络/限流失败时，保留本轮刚录好的原声草稿供重试，不摧毁会话本身
              settlePendingTurnAudio({
                allowFallback: false,
                preserveClipOnError: sessionHandle !== null,
              });
            }
            set({
              voiceStatus: 'error',
              voiceError: err.message,
              voiceErrorMessage: err.message,
              voiceSubmitting: false,
              ...(sessionHandle === null
                ? {
                    activeVoiceSessionId: null,
                    voiceTransport: null,
                    voiceMicActive: false,
                  }
                : {}),
            });
            pushToast(err.message, 'warning');
          },
          onDisconnect: (reason) => {
            if (!isCurrentStartToken()) return;
            // 任何意外断线都立即失效在途模式切换重连任务，防止 1006 断线后旧任务自动重开麦
            voiceModeSwitchSeq += 1;
            if (sessionHandle === null) {
              // 建连成功与写入会话记录返回之间已断线：标记本 startToken 断线，立即阻断后续开麦
              disconnectedDuringStart = true;
              disconnectReasonDuringStart = reason;
              return;
            }
            if (activeVoiceHandle === sessionHandle) {
              if (isRealtimeVoiceTransport(resolvedTransport)) {
                flushLiveUserPcm(resolvedSessionId);
                flushLiveAssistantPcm(resolvedSessionId, {
                  targetTurnSeq: activeAssistantTurnSeq,
                  createInterruptedFallbackEntry: true,
                });
              }

              const stateAtDisconnect = get();
              const capturedTranscript = [...stateAtDisconnect.voiceTranscript];
              const capturedDurationSec = stateAtDisconnect.voiceDurationSec;
              const capturedCitedIds = [
                ...stateAtDisconnect.voiceCitedKnowledgeIds,
              ];
              const capturedMode = stateAtDisconnect.voiceMode;
              const capturedKbId =
                stateAtDisconnect.voiceLoadedKnowledgeIds[0] ??
                stateAtDisconnect.selectedKnowledgeId ??
                null;
              const capturedTopicId = stateAtDisconnect.voiceTopicId ?? null;
              const existingError = stateAtDisconnect.voiceErrorMessage?.trim();
              const disconnectMsg =
                existingError ||
                (reason?.trim()
                  ? `实时语音连接已断开（${reason.trim()}），请重新连接。`
                  : '实时语音连接已断开，请检查网络后重新连接。');

              const hasRecoverableContent =
                Boolean(resolvedSessionId) &&
                (capturedTranscript.length > 0 || capturedDurationSec > 0);
              const interruptedSnapshot: InterruptedVoiceSessionSnapshot | null =
                hasRecoverableContent && resolvedSessionId
                  ? {
                      sessionId: resolvedSessionId,
                      transport: resolvedTransport ?? undefined,
                      endpointId: initialEndpoint?.id,
                      destination: voiceDestination(initialEndpoint),
                      bookScope: stateAtDisconnect.voiceBookScope,
                      wasVoiceCall: options?.enableMicrophone === true,
                      scenarioRole: effectiveScenarioRole,
                      scenarioPrompt: effectiveScenarioPrompt,
                      boundPassage: effectiveBoundPassage,
                      mode: capturedMode,
                      kbId: capturedKbId,
                      topicId: capturedTopicId,
                      bookId: stateAtDisconnect.voiceBookId,
                      bookTitle: stateAtDisconnect.voiceBookTitle,
                      chapterId: stateAtDisconnect.voiceChapterId,
                      chapterTitle: stateAtDisconnect.voiceChapterTitle,
                      transcript: stripUiTranscriptFields(capturedTranscript),
                      durationSec: capturedDurationSec,
                      reason: disconnectMsg,
                      interruptedAt: new Date().toISOString(),
                    }
                  : null;

              voiceStartToken += 1;
              clearSessionSentCardIds();
              clearPendingLiveTurnQueue();
              completedVoiceTurnIds.clear();
              activeVoiceTurnId = null;
              pendingSendTurnId = null;
              pendingSendTurnGrounding = null;
              activeLiveTurnRole = null;
              settlePendingTurnAudio({ allowFallback: false });
              resetLivePcmBuffers();
              activeVoiceHandle = null;
              activeStartTransport = null;
              syncedVoiceSettingsSessionId = null;
              syncedVoiceTopicId = null;
              voiceCaptureEnabledForSession = false;
              stopVoiceDurationTimer();
              stopHoldRecordingTimer();
              if (runtime.audioBridge) {
                void runtime.audioBridge.close().catch(() => {
                  // ignore
                });
              }

              // 收口数据库 active 僵尸行：异常断线时明确调用 markVoiceSessionInterrupted
              if (resolvedSessionId && startDatasetEpoch === datasetEpoch) {
                const sid = resolvedSessionId;
                const capturedEpochForInterrupt = startDatasetEpoch;
                enqueueVoicePersist(
                  () =>
                    runtime.services.voice.markVoiceSessionInterrupted(sid, {
                      discardIfEmpty: !resumeLive,
                      durationSec: capturedDurationSec,
                      transcript: stripUiTranscriptFields(capturedTranscript),
                      citedKnowledgeIds: capturedCitedIds,
                      reason: disconnectMsg,
                      isEpochCurrent: () =>
                        datasetEpoch === capturedEpochForInterrupt,
                    }),
                  capturedEpochForInterrupt
                );
              }

              set({
                activeVoiceSessionId: null,
                voiceTransport: null,
                voiceBookId: null,
                voiceBookTitle: null,
                voiceChapterId: null,
                voiceChapterTitle: null,
                voiceOpeningPrompt: null,
                voiceMicActive: false,
                voiceCapturePaused: false,
                voiceMuted: false,
                voiceStatus: 'error',
                voiceError: disconnectMsg,
                voiceErrorMessage: disconnectMsg,
                interruptedVoiceSession: interruptedSnapshot,
                isHoldRecording: false,
                holdRecordingSec: 0,
                holdInterimTranscript: '',
                voiceSubmitting: false,
              });
              if (!errorNotifiedForStart && get().voiceScreenFocused) {
                pushToast(disconnectMsg, 'warning');
              }
            }
          },
        },
      });

      if (pendingVoiceConnectAbortController === connectAbortController) {
        pendingVoiceConnectAbortController = null;
      }

      // 代际、目标与隐私防竞态：建连期间若已离页/切安静文字/切目标书或切至 localOnly/取消/静音/重启/恢复备份，
      // 必须静默关闭迟到握手句柄、零状态写入，绝不劫持新目标或误关新会话共享的 audioBridge！
      if (!isConnectTargetStillValid(started.handle.transport)) {
        const isSupersededByNewerStart =
          myGen !== voiceStartToken &&
          get().voiceScreenFocused &&
          !get().voiceQuietTextMode &&
          !get().voiceCapturePaused;
        if (activeVoiceHandle === started.handle) {
          activeVoiceHandle = null;
        }
        if (!isSupersededByNewerStart) {
          stopBridgePlaybackNow(runtime);
          if (runtime.audioBridge) {
            try {
              await runtime.audioBridge.stopCapture?.({ commit: false });
            } catch {
              // ignore
            }
            if (myGen === voiceStartToken) {
              try {
                await runtime.audioBridge.close();
              } catch {
                // ignore
              }
            }
          }
        }
        await closeVoiceHandleOnce(started.handle);
        if (startDatasetEpoch === datasetEpoch) {
          void runtime.services.voice
            .markVoiceSessionInterrupted(started.session.id, {
              discardIfEmpty: !resumeLive,
              durationSec: 0,
              transcript: [],
              reason: '连接完成前已离页、切换目标或取消',
              isEpochCurrent: () => datasetEpoch === startDatasetEpoch,
            })
            .catch(() => undefined);
        }
        // v5.3 P0-B-5：校验失败且未被新连接接管时，显式复位 connecting 状态，杜绝永久卡死「连接中」
        if (
          !isSupersededByNewerStart &&
          get().voiceStatus === 'connecting' &&
          !get().activeVoiceSessionId
        ) {
          activeStartTransport = null;
          set({
            voiceStatus: 'idle',
            voiceMicActive: false,
            voiceSubmitting: false,
          });
        }
        return;
      }

      // 建连成功但落库返回前已断线：立刻中止开麦流程（0 启动麦克风采集）并关闭连接与收口数据库行
      if (disconnectedDuringStart) {
        activeVoiceHandle = null;
        activeStartTransport = null;
        voiceCaptureEnabledForSession = false;
        activeLiveTurnRole = null;
        resetLivePcmBuffers();
        stopVoiceDurationTimer();
        stopHoldRecordingTimer();
        try {
          await started.handle.close();
        } catch {
          // ignore
        }
        const existingError = get().voiceErrorMessage?.trim();
        const disconnectMsg =
          existingError ||
          (disconnectReasonDuringStart?.trim()
            ? `实时语音连接已断开（${disconnectReasonDuringStart.trim()}），请重新连接。`
            : '实时语音连接已断开，请检查网络后重新连接。');
        if (startDatasetEpoch === datasetEpoch) {
          void runtime.services.voice
            .markVoiceSessionInterrupted(started.session.id, {
              discardIfEmpty: !resumeLive,
              durationSec: 0,
              transcript: [],
              reason: disconnectMsg,
              isEpochCurrent: () => datasetEpoch === startDatasetEpoch,
            })
            .catch(() => undefined);
        }
        set({
          activeVoiceSessionId: null,
          voiceTransport: null,
          voiceBookId: null,
          voiceBookTitle: null,
          voiceChapterId: null,
          voiceChapterTitle: null,
          voiceOpeningPrompt: null,
          voiceMicActive: false,
          voiceCapturePaused: false,
          voiceMuted: false,
          voiceStatus: 'error',
          voiceError: disconnectMsg,
          voiceErrorMessage: disconnectMsg,
          isHoldRecording: false,
          holdRecordingSec: 0,
          holdInterimTranscript: '',
          voiceSubmitting: false,
        });
        if (!errorNotifiedForStart && get().voiceScreenFocused) {
          pushToast(disconnectMsg, 'warning');
        }
        return;
      }

      resolvedSessionId = started.session.id;
      resolvedTransport = started.handle.transport;
      activeStartTransport = started.handle.transport;
      sessionHandle = started.handle as DeviceSpeechCapableHandle;
      activeVoiceHandle = sessionHandle;
      if (isRealtimeVoiceTransport(started.handle.transport)) {
        liveCallContexts.set(sessionHandle, {
          sessionId: started.session.id,
          scenarioRole: effectiveScenarioRole,
          scenarioPrompt: effectiveScenarioPrompt,
          boundPassage: effectiveBoundPassage,
          endpointId: initialEndpoint?.id,
          destination: voiceDestination(initialEndpoint),
          wasVoiceCall: options?.enableMicrophone === true,
        });
      }
      syncedVoiceSettingsSessionId = started.session.id;
      syncedVoiceSettingsSeq = initialSettingsSeq;
      syncedVoiceTopicId = topicId;
      completedVoiceTurnIds.clear();
      clearPendingLiveTurnQueue();
      if (started.handle.transport !== 'device_speech') {
        activeOnlineSessionUserNoteAllowed =
          get().voicePreferences.allowUserNoteInVoiceTools === true;
        recordSessionSentCardIds(started.session.id, [
          ...started.loadedKnowledge.map((k) => k.id),
          ...started.session.loadedKnowledgeIds,
          effectiveBoundPassage?.cardId,
        ]);
      } else {
        clearSessionSentCardIds();
      }
      let micActivated = false;

      // P0：麦克风采集失败（如 MIC_PERMISSION_DENIED）或代际/焦点/安静文字过期必须立即关闭会话，绝不伪装成 listening
      if (
        options?.enableMicrophone &&
        started.handle.transport !== 'device_speech' &&
        runtime.audioBridge
      ) {
        if (!isConnectTargetStillValid(started.handle.transport)) {
          const isSupersededByNewerStart =
            myGen !== voiceStartToken &&
            get().voiceScreenFocused &&
            !get().voiceQuietTextMode &&
            !get().voiceCapturePaused;
          if (activeVoiceHandle === started.handle) {
            activeVoiceHandle = null;
          }
          if (!isSupersededByNewerStart) {
            stopBridgePlaybackNow(runtime);
          }
          await closeVoiceHandleOnce(started.handle);
          return;
        }
        try {
          const captureResult = await startContinuousLiveMicCapture(
            runtime,
            activeVoiceHandle,
            started.session.id,
            myGen,
            preparedMic
          );
          if (
            captureResult === 'cancelled' ||
            !isConnectTargetStillValid(started.handle.transport)
          ) {
            const isSameGeneration = myGen === voiceStartToken;
            const isSupersededByNewerStart =
              !isSameGeneration &&
              get().voiceScreenFocused &&
              !get().voiceQuietTextMode &&
              !get().voiceCapturePaused;
            if (activeVoiceHandle === started.handle) {
              activeVoiceHandle = null;
            }
            if (!isSupersededByNewerStart) {
              stopBridgePlaybackNow(runtime);
              try {
                await runtime.audioBridge.stopCapture?.({ commit: false });
              } catch {
                // ignore
              }
            }
            await closeVoiceHandleOnce(started.handle);
            if (isSameGeneration) {
              activeStartTransport = null;
              voiceCaptureEnabledForSession = false;
              resetLivePcmBuffers();
              stopVoiceDurationTimer();
              try {
                await runtime.audioBridge.close();
              } catch {
                // ignore
              }
            }
            return;
          }
          micActivated = true;
        } catch (micErr) {
          if (!isStartStillValid()) {
            if (activeVoiceHandle === started.handle) {
              activeVoiceHandle = null;
            }
            await closeVoiceHandleOnce(started.handle);
            return;
          }
          const msg = extractErrorMessage(micErr);
          activeVoiceHandle = null;
          activeStartTransport = null;
          voiceCaptureEnabledForSession = false;
          resetLivePcmBuffers();
          stopVoiceDurationTimer();
          try {
            await started.handle.close();
          } catch {
            // ignore
          }
          try {
            await runtime.audioBridge.close();
          } catch {
            // ignore
          }
          try {
            await runtime.services.voice.markVoiceSessionInterrupted(started.session.id, {
              durationSec: resumeLive?.durationSec ?? 0,
              transcript: resumeLive?.transcript ?? [],
              reason: '麦克风未能启动',
              discardIfEmpty: !resumeLive,
              isEpochCurrent: () => datasetEpoch === startDatasetEpoch,
              isSessionAndEpochValid: () => datasetEpoch === startDatasetEpoch,
            });
          } catch {
            // ignore
          }
          set({
            voiceStatus: 'error',
            voiceError: msg,
            voiceErrorMessage: msg,
            activeVoiceSessionId: null,
            voiceTransport: null,
            voiceBookId: null,
            voiceBookTitle: null,
            voiceChapterId: null,
            voiceChapterTitle: null,
            voiceOpeningPrompt: null,
            voiceMicActive: false,
            voiceCapturePaused: false,
            voiceProsody: null,
          });
          pushToast(msg, 'error');
          return;
        }
      }

      if (!isConnectTargetStillValid(started.handle.transport)) {
        const isSupersededByNewerStart =
          myGen !== voiceStartToken &&
          get().voiceScreenFocused &&
          !get().voiceQuietTextMode &&
          !get().voiceCapturePaused;
        if (activeVoiceHandle === started.handle) {
          activeVoiceHandle = null;
        }
        if (!isSupersededByNewerStart) {
          stopBridgePlaybackNow(runtime);
          try {
            await runtime.audioBridge?.stopCapture?.({ commit: false });
          } catch {
            // ignore
          }
        }
        await closeVoiceHandleOnce(started.handle);
        if (myGen === voiceStartToken && runtime.audioBridge) {
          try {
            await runtime.audioBridge.close();
          } catch {
            // ignore
          }
        }
        if (
          !isSupersededByNewerStart &&
          get().voiceStatus === 'connecting' &&
          !get().activeVoiceSessionId
        ) {
          activeStartTransport = null;
          set({
            voiceStatus: 'idle',
            voiceMicActive: false,
            voiceSubmitting: false,
          });
        }
        return;
      }

      voiceDurationTimer = setInterval(() => {
        set((state) => ({
          voiceDurationSec: state.voiceDurationSec + 1,
        }));
      }, 1000);

      const resolvedOpeningPrompt = started.openingPrompt?.trim() || null;
      const resolvedBookTitle =
        started.bookTitle?.trim() || effectiveBookTitle || null;
      const resolvedChapterTitle =
        started.chapterTitle?.trim() || effectiveChapterTitle || null;
      const resolvedBookId =
        effectiveBookId ??
        (hasBookContextRequest
          ? bookOwnerId(started.loadedKnowledge[0])
          : null);
      const resolvedChapterId =
        effectiveChapterId ??
        (hasBookContextRequest && resolvedChapterTitle
          ? (started.loadedKnowledge[0]?.chapterId ?? null)
          : null);

      const openingTimestamp = new Date().toISOString();
      const openingSplit = resolvedOpeningPrompt
        ? splitCoachingTipFromText(resolvedOpeningPrompt)
        : null;
      const openingDisplayText = resolvedOpeningPrompt
        ? openingSplit?.spokenReply || resolvedOpeningPrompt
        : null;
      const openingCoachingTip = openingSplit?.coachingTip ?? undefined;
      let appendedOfflineOpening = false;

      const resolvedBookScope: VoiceBookScope =
        started.bookScope ?? (resolvedBookId ? requestedBookScope : 'all');

      set((state) => {
        let nextTranscript = state.voiceTranscript;
        if (
          openingDisplayText &&
          started.handle.transport === 'device_speech'
        ) {
          const alreadyHasOpening = state.voiceTranscript.some(
            (entry) =>
              entry.role === 'assistant' &&
              entry.text.trim() === openingDisplayText.trim()
          );
          if (!alreadyHasOpening) {
            appendedOfflineOpening = true;
            const openingEntry: VoiceTranscriptEntry = {
              role: 'assistant',
              text: openingDisplayText,
              timestamp: openingTimestamp,
              ...(openingCoachingTip
                ? { coachingTip: openingCoachingTip }
                : {}),
            };
            nextTranscript = [...state.voiceTranscript, openingEntry];
          }
        }
        return {
          activeVoiceSessionId: started.session.id,
          voiceTransport: started.handle.transport,
          voiceLoadedKnowledgeIds: started.session.loadedKnowledgeIds,
          voiceIsDemo: started.session.isDemo === true,
          voiceBookId: resolvedBookId,
          voiceBookTitle: resolvedBookTitle,
          voiceChapterId: resolvedChapterId,
          voiceChapterTitle: resolvedChapterTitle,
          voiceBookScope: resolvedBookScope,
          voiceOpeningPrompt: resolvedOpeningPrompt,
          voiceForcedOfflineForLocalOnly:
            started.forcedOfflineForLocalOnly === true,
          voiceLocalOnlyNotice:
            started.forcedOfflineForLocalOnly === true
              ? LOCAL_ONLY_FORCED_OFFLINE_TOAST
              : null,
          voiceTranscript: nextTranscript,
          voiceMicActive: micActivated,
          voiceCapturePaused: false,
          voiceProsody: null,
          voiceStatus: 'listening',
        };
      });

      if (started.forcedOfflineForLocalOnly === true) {
        pushToast(LOCAL_ONLY_FORCED_OFFLINE_TOAST, 'info');
      }

      if (appendedOfflineOpening && openingDisplayText) {
        const sid = started.session.id;
        enqueueVoicePersist(
          () =>
            runtime.services.voice.appendTranscript({
              sessionId: sid,
              role: 'assistant',
              text: openingDisplayText,
              coachingTip: openingCoachingTip,
              timestamp: openingTimestamp,
              durationSec: 0,
            }),
          startDatasetEpoch
        );
      }

      // 握手建连期间若用户切换了主题、实时纠偏开关或伴学卡片，建连完成后立刻同步至会话与底层 provider
      const latestAfterConnect = get();
      const topicChangedDuringConnect =
        latestAfterConnect.voiceTopicId !== topicId;
      const coachingChangedDuringConnect =
        latestAfterConnect.voiceLiveCoachingEnabled !== enableLiveCoachingTips;
      const cardChangedDuringConnect =
        mode === 'doc_quiz' &&
        Boolean(latestAfterConnect.selectedKnowledgeId) &&
        latestAfterConnect.selectedKnowledgeId !== initialSelectedCardId;

      if (
        topicChangedDuringConnect ||
        coachingChangedDuringConnect ||
        cardChangedDuringConnect
      ) {
        const syncTask = pendingVoiceSettingsSync
          .catch(() => undefined)
          .then(async () => {
            const cur = get();
            if (
              myGen !== voiceStartToken ||
              startDatasetEpoch !== datasetEpoch ||
              !cur.voiceScreenFocused ||
              cur.activeVoiceSessionId !== started.session.id ||
              activeVoiceHandle !== sessionHandle
            ) {
              return;
            }
            try {
              if (topicChangedDuringConnect || coachingChangedDuringConnect) {
                const appliedSeq = voiceSettingsSeq;
                const appliedTopic = cur.voiceTopicId;
                await runtime.services.voice.updateVoiceSessionSettings(
                  started.session.id,
                  {
                    topicId: appliedTopic,
                    enableLiveCoachingTips: cur.voiceLiveCoachingEnabled,
                    handle: sessionHandle ?? undefined,
                  }
                );
                if (
                  startDatasetEpoch === datasetEpoch &&
                  get().activeVoiceSessionId === started.session.id &&
                  activeVoiceHandle === sessionHandle
                ) {
                  syncedVoiceSettingsSessionId = started.session.id;
                  syncedVoiceSettingsSeq = Math.max(
                    syncedVoiceSettingsSeq,
                    appliedSeq
                  );
                  syncedVoiceTopicId = appliedTopic;
                }
              }
              if (
                cardChangedDuringConnect &&
                cur.selectedKnowledgeId &&
                myGen === voiceStartToken &&
                startDatasetEpoch === datasetEpoch &&
                get().voiceScreenFocused &&
                get().activeVoiceSessionId === started.session.id &&
                activeVoiceHandle === sessionHandle
              ) {
                const switched =
                  await runtime.services.voice.switchSessionDocument(
                    started.session.id,
                    cur.selectedKnowledgeId,
                    sessionHandle ?? undefined
                  );
                if (
                  myGen === voiceStartToken &&
                  startDatasetEpoch === datasetEpoch &&
                  get().activeVoiceSessionId === started.session.id
                ) {
                  set({
                    voiceLoadedKnowledgeIds:
                      switched.session.loadedKnowledgeIds,
                  });
                }
              }
            } catch {
              // 忽略建连后同步期间会话已关闭产生的异常
            }
          });
        pendingVoiceSettingsSync = syncTask;
        await syncTask;
      }
      if (isRealtimeVoiceTransport(started.handle.transport) && micActivated &&
          myGen === voiceStartToken && isActiveConnectedHandle() &&
          get().voiceScreenFocused && !get().voiceMuted && !get().voiceQuietTextMode) {
        const resume = options?.resumeAfter;
        const sameProvider = resume?.endpointId && resume.endpointId === started.session.endpointId;
        const previousLine = sameProvider && isRealtimeVoiceTransport(resume.transport)
          ? resume.transcript.filter(isRealUserUtterance).at(-1)?.text?.trim()
          : null;
        started.handle.greet?.(resume ? {
          ...(previousLine ? { lastUserLine: sanitizeTextForExternal(previousLine).slice(0, 200) } : {}),
        } : undefined);
      }
    } catch (err) {
      if (pendingVoiceConnectAbortController === connectAbortController) {
        pendingVoiceConnectAbortController = null;
      }
      if (
        myGen !== voiceStartToken ||
        startDatasetEpoch !== datasetEpoch ||
        startContextVersion !== voiceContextVersion ||
        !get().voiceScreenFocused ||
        get().voiceQuietTextMode ||
        get().voiceCapturePaused ||
        connectAbortController.signal.aborted ||
        err instanceof VoiceConnectAbortedError || (err instanceof Error && err.name === 'AbortError')
      ) {
        const isSupersededByNewerStart =
          myGen !== voiceStartToken &&
          get().voiceScreenFocused &&
          !get().voiceQuietTextMode &&
          !get().voiceCapturePaused;
        if (myGen === voiceStartToken || !isSupersededByNewerStart) {
          activeStartTransport = null;
          activeLiveTurnRole = null;
          voiceCaptureEnabledForSession = false;
          resetLivePcmBuffers();
          stopVoiceDurationTimer();
          set((state) =>
            state.voiceStatus === 'connecting' && !state.activeVoiceSessionId
              ? {
                  voiceStatus: 'idle',
                  voiceMicActive: false,
                  voiceSubmitting: false,
                }
              : state
          );
        }
        return;
      }
      const msg = extractErrorMessage(err);
      activeVoiceHandle = null;
      activeStartTransport = null;
      voiceCaptureEnabledForSession = false;
      activeLiveTurnRole = null;
      resetLivePcmBuffers();
      stopVoiceDurationTimer();
      if (runtime.audioBridge) {
        try {
          await runtime.audioBridge.close();
        } catch {
          // ignore
        }
      }
      set({
        voiceStatus: 'error',
        voiceError: msg,
        voiceErrorMessage: msg,
        activeVoiceSessionId: null,
        voiceTransport: null,
        voiceBookId: null,
        voiceBookTitle: null,
        voiceChapterId: null,
        voiceChapterTitle: null,
        voiceOpeningPrompt: null,
        voiceMicActive: false,
        voiceCapturePaused: false,
        voiceProsody: null,
      });
      if (!errorNotifiedForStart) {
        pushToast(msg, 'error');
      }
    }
    } finally {
      // Activated streams belong to the session. Otherwise release on all exits.
      if (preparedMic) await preparedMic.release();
      if (voiceStartInFlightGen === myGen) {
        voiceStartInFlightGen = null;
      }
      if (pendingVoiceConnectAbortController === connectAbortController) {
        pendingVoiceConnectAbortController = null;
      }
    }
  };

  const reconnectVoiceSessionWithCurrentContext = async (
    originSessionId: string,
    originHandle: DeviceSpeechCapableHandle | null,
    originToken: number,
    originEpoch: number,
    opts?: { clearBoundPassage?: boolean }
  ): Promise<void> => {
    const cur = get();
    if (
      datasetEpoch !== originEpoch ||
      voiceStartToken !== originToken ||
      cur.activeVoiceSessionId !== originSessionId
    ) {
      return;
    }
    const runtime = getRuntime();
    const prevTransport = originHandle?.transport ?? cur.voiceTransport;
    const prevMode = cur.voiceMode;
    const prevLoadedIds = [...cur.voiceLoadedKnowledgeIds];
    const prevBookId = cur.voiceBookId;
    const prevBookTitle = cur.voiceBookTitle;
    const prevChapterId = cur.voiceChapterId;
    const prevChapterTitle = cur.voiceChapterTitle;
    const prevBookScope = cur.voiceBookScope;
    const prevTopicId = cur.voiceTopicId;
    const prevLiveCoaching = cur.voiceLiveCoachingEnabled;
    const prevIsDemo = cur.voiceIsDemo;
    const prevDuration = cur.voiceDurationSec;
    const prevTranscript = [...cur.voiceTranscript];
    const prevCitedIds = [...cur.voiceCitedKnowledgeIds];
    const wasMicActive = cur.voiceMicActive && !cur.voiceCapturePaused;
    const nextCardId =
      cur.lastScopedBookTarget?.cardId ??
      cur.selectedKnowledgeId ??
      prevLoadedIds[0] ??
      null;
    const nextBoundPassage = opts?.clearBoundPassage
      ? null
      : cur.activePracticePassage;

    voiceStartToken += 1;
    const reconnectGen = voiceStartToken;
    abortPendingVoiceConnect();
    abortActiveVoiceSessionSignal();
    activeStartTransport = null;
    activeLiveTurnRole = null;
    voiceCaptureEnabledForSession = false;
    stopVoiceDurationTimer();
    stopHoldRecordingTimer();
    resetLivePcmBuffers();
    if (runtime.audioBridge) {
      try {
        stopBridgePlaybackNow(runtime);
        await runtime.audioBridge.stopCapture?.({ commit: false });
      } catch {
        // ignore
      }
    }
    if (activeVoiceHandle === originHandle) {
      activeVoiceHandle = null;
    }
    if (originHandle) {
      try {
        originHandle.interrupt();
      } catch {
        // ignore
      }
      await closeVoiceHandleOnce(originHandle);
    }
    try {
      await runtime.services.voice.markVoiceSessionInterrupted(
        originSessionId,
        {
          durationSec: prevDuration,
          transcript: stripUiTranscriptFields(prevTranscript),
          citedKnowledgeIds: prevCitedIds,
          reason: opts?.clearBoundPassage
            ? '清除绑定选段，平滑重连会话'
            : '更新书籍检索范围，平滑重连会话',
          isEpochCurrent: () => datasetEpoch === originEpoch,
        }
      );
    } catch {
      // ignore
    }

    if (
      datasetEpoch !== originEpoch ||
      voiceStartToken !== reconnectGen ||
      !get().voiceScreenFocused ||
      get().voiceQuietTextMode
    ) {
      if (datasetEpoch === originEpoch && voiceStartToken === reconnectGen) {
        set({
          activeVoiceSessionId: null,
          voiceTransport: null,
          voiceStatus: 'idle',
          voiceMicActive: false,
          voiceCapturePaused: false,
          voiceSubmitting: false,
        });
      }
      return;
    }

    const effectiveTransport =
      isCurrentTargetLocalOnlyForActiveVoice()
        ? 'device_speech'
        : prevTransport ?? undefined;

    await startVoiceSessionInternal(
      {
        voiceMode: prevMode,
        loadedKnowledgeIds: prevLoadedIds,
        cardId: nextCardId,
        focusKnowledgeId: nextCardId,
        bookId: prevBookId,
        bookTitle: prevBookTitle,
        chapterId: prevChapterId,
        chapterTitle: prevChapterTitle,
        bookScope: prevBookScope,
        boundPassage: nextBoundPassage,
        transport: effectiveTransport,
        topicId: prevTopicId,
        enableLiveCoachingTips: prevLiveCoaching,
        enableMicrophone:
          isRealtimeVoiceTransport(effectiveTransport) ? wasMicActive : false,
        isDemo: prevIsDemo,
      },
      reconnectGen
    );
  };

  /**
   * v5.3 P0-B-3：撤回联网权限（含跨客户端 refreshKnowledge）隐私阻断守卫。
   * - 若当前在线会话已发送过的卡片变为 localOnly：
   *   1) 属于当前目标书/章/卡 -> 立即 invalidateActiveOnlineVoiceSession 断开旧在线会话；
   *   2) 属于跨书引用卡片 B -> TurnAudio 立即重建指令并清空历史（0 次重传 B 原文），Gemini Live 平滑重连重建干净上下文。
   */
  const enforceSessionSentCardsPrivacyGuard = async (options: {
    reason: string;
    checkRepoDirectly?: boolean;
    extraCardIds?: readonly string[];
  }): Promise<'ok' | 'invalidated' | 'sanitized'> => {
    const cur = get();
    const activeSid = cur.activeVoiceSessionId;
    const handle = activeVoiceHandle;
    const transport = handle?.transport ?? cur.voiceTransport;
    if (!activeSid || !handle || transport === 'device_speech') {
      return 'ok';
    }
    const extraCleanIds = (options.extraCardIds ?? [])
      .map((id) => id?.trim() || '')
      .filter((id) => id.length > 0);
    const hasTrackedSessionCards =
      sessionSentCardIdsSessionId === activeSid && sessionSentCardIds.size > 0;
    if (!hasTrackedSessionCards && extraCleanIds.length === 0) {
      return 'ok';
    }

    const trackedIds = Array.from(
      new Set([
        ...(hasTrackedSessionCards ? Array.from(sessionSentCardIds) : []),
        ...extraCleanIds,
      ])
    );
    const localOnlyIdSet = new Set<string>();
    const allItems =
      allKnowledgeItemsSnapshot.length > 0
        ? allKnowledgeItemsSnapshot
        : cur.knowledgeItems;
    const itemById = new Map<string, KnowledgeItem>();
    for (const item of allItems) {
      itemById.set(item.id, item);
      if (item.localOnly === true) {
        localOnlyIdSet.add(item.id);
      }
    }

    if (options.checkRepoDirectly) {
      const repo = getRuntime().repository.knowledgeRepo;
      const freshItems = await Promise.all(
        trackedIds.map((id) => repo.getItem(id).catch(() => null))
      );
      let snapshotNeedsUpdate = false;
      for (const item of freshItems) {
        if (!item) continue;
        const prev = itemById.get(item.id);
        if (!prev || prev.localOnly !== item.localOnly) {
          snapshotNeedsUpdate = true;
        }
        itemById.set(item.id, item);
        if (item.localOnly === true) {
          localOnlyIdSet.add(item.id);
        }
      }
      if (snapshotNeedsUpdate && allKnowledgeItemsSnapshot.length > 0) {
        allKnowledgeItemsSnapshot = allKnowledgeItemsSnapshot.map(
          (it) => itemById.get(it.id) ?? it
        );
      }
    }

    const revokedIds = trackedIds.filter((id) => localOnlyIdSet.has(id));
    if (revokedIds.length === 0) {
      return 'ok';
    }

    const revokedSet = new Set(revokedIds);
    const affectsCurrentTarget =
      isCurrentTargetLocalOnlyForActiveVoice() ||
      cur.voiceLoadedKnowledgeIds.some((id) => revokedSet.has(id)) ||
      Boolean(
        cur.activePracticePassage?.cardId &&
          revokedSet.has(cur.activePracticePassage.cardId)
      ) ||
      Boolean(
        cur.voiceBookId &&
          revokedIds.some((id) => {
            const item = itemById.get(id);
            return item && shelfGroupId(item) === cur.voiceBookId;
          })
      );

    if (affectsCurrentTarget) {
      await invalidateActiveOnlineVoiceSession(options.reason, { force: true });
      return 'invalidated';
    }

    // 跨书引用卡片 B 撤权：先从本会话发送集合、引用列表与工具缓存中移除 B
    for (const id of revokedIds) {
      sessionSentCardIds.delete(id);
      sessionSentExcerptFingerprintsByCardId.delete(id);
    }
    for (const [tid, list] of turnToolCitationsByTurnId.entries()) {
      const filtered = list.filter((c) => !revokedSet.has(c.cardId.trim()));
      if (filtered.length !== list.length) {
        if (filtered.length === 0) {
          turnToolCitationsByTurnId.delete(tid);
        } else {
          turnToolCitationsByTurnId.set(tid, filtered);
        }
      }
    }
    if (latestToolCitationsForSession?.sessionId === activeSid) {
      latestToolCitationsForSession = {
        ...latestToolCitationsForSession,
        citations: latestToolCitationsForSession.citations.filter(
          (c) => !revokedSet.has(c.cardId.trim())
        ),
      };
    }
    set((state) => ({
      voiceCitedKnowledgeIds: state.voiceCitedKnowledgeIds.filter(
        (id) => !revokedSet.has(id)
      ),
    }));

    if (isRealtimeVoiceTransport(transport)) {
      const originToken = voiceStartToken;
      const originEpoch = datasetEpoch;
      await reconnectVoiceSessionWithCurrentContext(
        activeSid,
        handle,
        originToken,
        originEpoch,
        {}
      );
      return 'sanitized';
    }

    const scopedCardId =
      cur.voiceBookScope === 'section_only'
        ? (cur.lastScopedBookTarget?.cardId ?? cur.selectedKnowledgeId ?? null)
        : undefined;
    try {
      await getServices().voice.updateSessionBookScope(
        activeSid,
        {
          bookScope: cur.voiceBookScope,
          scopedBookId: cur.voiceBookScope === 'all' ? null : cur.voiceBookId,
          scopedChapterId:
            cur.voiceBookScope === 'all' ? null : cur.voiceChapterId,
          ...(scopedCardId !== undefined ? { scopedCardId } : {}),
        },
        handle
      );
    } catch {
      // 忽略指令同步异常，下方继续防御性清空历史
    }
    if (typeof handle.clearHistory === 'function') {
      try {
        handle.clearHistory();
      } catch {
        // ignore
      }
    }
    return 'sanitized';
  };

  return {
    ...createInitialDataState(),
    ...initialAppearance(),

    showToast(message, type = 'info') {
      pushToast(message, type);
    },

    dismissToast() {
      set({ toast: null });
    },

    async bootstrap(date) {
      const bootKey = date ?? '';
      if (bootstrapInFlight && bootstrapInFlight.key === bootKey && bootstrapInFlight.epoch === datasetEpoch) {
        return bootstrapInFlight.promise;
      }
      const bootEpoch = datasetEpoch;
      const run = (async () => {
        set({
          loading: true,
          error: null,
          voiceSpeechCapability: resolveVoiceSpeechCapability(),
        });
        try {
          const runtime = getRuntime();
          // 源配置只依赖本地偏好和凭据，不必等待知识库建表与种子数据写入。
          const before = get().bookSources;
          const initialSources = !get().initialized && !before.length
            ? runtime.services.bookSource.listBookSources().then((sources) => {
                const state = get();
                if (bootEpoch !== datasetEpoch || !state.loading || state.initialized || state.bookSources !== before) return false;
                set((state) => ({
                  bookSources: sources,
                  activeBookSourceId: resolveActiveBookSourceId(sources, state.activeBookSourceId),
                }));
                return true;
              }).catch(() => false)
            : undefined;
          await runtime.initialize();
          ensureVoicePrefsStorageListenerBound();
          const openingEpoch = datasetEpoch;
          await get().refreshAll(date, bootEpoch === openingEpoch ? initialSources : undefined);
          if (!get().initialized && openingEpoch === datasetEpoch) {
            const saved = await readDialogue(getPreferencesStorage());
            const state = get();
            if (saved && openingEpoch === datasetEpoch && !state.initialized &&
                !state.lastScopedBookTarget && !state.voiceBookId && !state.activeVoiceSessionId &&
                !state.activePracticePassage && !state.pendingPracticePassage) {
              const resume = resolveDialogue(saved, state.bookShelf, state.userInterests);
              if (resume) {
                const prevId = saved.recent.at(-1) ?? '';
                const isReadingDrill =
                  prevId.startsWith('reading-recite-') ||
                  prevId.startsWith('reading-retell-') ||
                  prevId.startsWith('reading-recall-');
                const cachedResumeScenarios = !isReadingDrill
                  ? getCachedChapterScenariosForTarget(
                      state.chapterScenariosCache,
                      resume.target.bookId,
                      resume.target.chapterId,
                      resume.target.cardId
                    )
                  : [];
                const preferredOnResume =
                  cachedResumeScenarios.length > 0
                    ? (cachedResumeScenarios.find((sc) => sc.id === prevId) ??
                        cachedResumeScenarios[0]!)
                    : resume.next;
                set({ recentDialogueScenarioIds: saved.recent });
                await get().selectDialogueBookTarget(resume.target, resume.scope, {
                  preferredScenario: preferredOnResume,
                });
              } else {
                await rememberDialogue(getPreferencesStorage(), null, '', []);
              }
            }
          }
          syncRuntimeSpeechPreferences(get().voicePreferences);
          const storedUpdatePrefs = await readStoredAppUpdatePreferences();
          const runtimeVer = get().appRuntimeVersion || getCurrentAppVersionSafe();
          const hydratedCachedRelease = storedUpdatePrefs?.cachedRelease ?? null;
          const hydratedUpdateStatus = hydratedCachedRelease
            ? isNewerVersion(hydratedCachedRelease.version, runtimeVer)
              ? ('available' as const)
              : ('up_to_date' as const)
            : undefined;
          set({
            initialized: true,
            loading: false,
            voiceSpeechCapability: resolveVoiceSpeechCapability(),
            ...(storedUpdatePrefs
              ? {
                  autoCheckUpdates: storedUpdatePrefs.autoCheckUpdates,
                  ignoredUpdateVersion: storedUpdatePrefs.ignoredUpdateVersion,
                  lastUpdateCheckedAt: storedUpdatePrefs.lastUpdateCheckedAt,
                  ...(hydratedCachedRelease && hydratedUpdateStatus
                    ? {
                        updateRelease: hydratedCachedRelease,
                        updateCheckStatus: hydratedUpdateStatus,
                      }
                    : null),
                }
              : null),
          });
        } catch (err) {
          const msg = extractErrorMessage(err);
          set({ loading: false, error: msg });
          pushToast(`初始化失败：${msg}`, 'error');
        }
      })();
      bootstrapInFlight = { key: bootKey, epoch: bootEpoch, promise: run };
      try {
        await run;
      } finally {
        if (bootstrapInFlight?.promise === run) {
          bootstrapInFlight = null;
        }
      }
    },

    async refreshAll(date, initialSources) {
      const seq = ++refreshSequence;
      const capturedEpoch = datasetEpoch;
      const pendingPrefs = readerPrefsWrites;
      const pendingNotes = noteWrites;
      const pendingReading = Promise.all([...pendingReadingWrites.values()]);
      const start = get();
      const services = getServices();
      lastObservedWallDate = resolveTodayLocalDate();
      if (date !== undefined) {
        datePinnedByExplicitArg = true;
      } else {
        datePinnedByExplicitArg = false;
      }
      const targetDate = date ?? lastObservedWallDate;
      const { studyShuffleSeed } = get();
      const sharedKnowledge = services.knowledge.listKnowledge();

      const [
        todayState,
        allKnowledgeItems,
        curriculumProgress,
        careProfiles,
        coachSessions,
        voiceSessions,
        speakingTrend,
        settings,
        voiceState,
        channelDiagnostics,
        loadedSources,
        storedReadingProgress,
        storedReaderPrefs,
        storedReadingNotes,
        storedFavoriteReplies,
        storedUserInterests,
        storedBookCovers,
        storedPersonalCovers,
        storedBookCategories,
        storedCustomCheckinTasks,
        storedChapterScenarios,
        storedWebnovelDirectories,
      ] = await Promise.all([
        services.checkin.loadTodayState(targetDate, {
          shuffleSeed: studyShuffleSeed,
          sharedKnowledge,
        }),
        sharedKnowledge,
        services.knowledge.listCurriculumProgress(),
        services.care.listCareProfiles({ includeArchived: false }),
        services.coach.listCoachSessions(),
        services.voice.listVoiceSessions(undefined, true),
        services.voice.getSpeakingTrend(targetDate),
        services.settings.loadSettingsState(),
        services.settings.getVoiceEndpointState(),
        services.settings.getChannelDiagnostics(),
        initialSources
          ? initialSources.then((ready) => ready ? null : services.bookSource.listBookSources())
          : services.bookSource.listBookSources(),
        pendingReading.then(readStoredReadingProgress),
        pendingPrefs.then(readStoredReaderPrefs),
        pendingNotes.then(readStoredReadingNotes),
        pendingReading.then(readStoredFavoriteReplies),
        readStoredUserInterests(),
        readStoredBookCovers(),
        readStoredBookCovers(true),
        readStoredBookCategories(),
        readStoredCustomCheckinTasks(),
        readStoredChapterScenarios(),
        readStoredWebnovelDirectories(),
      ]);

      if (capturedEpoch !== datasetEpoch || seq < fullPublished) {
        return;
      }

      const weeklyGrowthReport = await computeWeeklyGrowthReport(
        todayState.date,
        todayState.xpTotals,
        allKnowledgeItems,
        voiceSessions
      );

      if (capturedEpoch !== datasetEpoch || seq < fullPublished) {
        return;
      }

      const currentState = get();
      const keepLibrary = seq < libraryPublished;
      const keepGrowth = seq < growthPublished;
      const cards = keepLibrary ? allKnowledgeItemsSnapshot : allKnowledgeItems;
      const knowledgeItems = selectKnowledgeItems(cards, {
        filter: currentState.knowledgeFilter, query: currentState.knowledgeQuery,
      });
      // 启动期间可能已经通过源管理增删过配置，不能用较早的结果回写。
      const bookSources = loadedSources ?? currentState.bookSources;
      const hydratedReadingProgress =
        start.readingProgressByBook === currentState.readingProgressByBook && storedReadingProgress !== null
          ? storedReadingProgress
          : currentState.readingProgressByBook;
      const hydratedReadingNotes =
        pendingNotes === noteWrites && start.readingNotes === currentState.readingNotes && storedReadingNotes !== null
          ? storedReadingNotes
          : currentState.readingNotes;
      const hydratedFavoriteReplies =
        start.favoriteReplies === currentState.favoriteReplies && storedFavoriteReplies !== null
          ? storedFavoriteReplies
          : currentState.favoriteReplies;
      const hydratedUserInterests =
        storedUserInterests !== null
          ? storedUserInterests.interests
          : currentState.userInterests;
      const hydratedCompletedInterestOnboarding =
        storedUserInterests !== null
          ? storedUserInterests.completed
          : currentState.hasCompletedInterestOnboarding;
      const hydratedBookCovers =
        storedBookCovers !== null
          ? storedBookCovers
          : currentState.bookCoversByBookId;
      const hydratedPersonalCovers = storedPersonalCovers ?? currentState.personalCoversByBookId;
      const hydratedBookCategories =
        storedBookCategories !== null
          ? storedBookCategories
          : currentState.bookCategoriesByBookId;
      const hydratedCustomCheckinTasks =
        storedCustomCheckinTasks !== null
          ? storedCustomCheckinTasks
          : currentState.customCheckinTasks;
      const hydratedChapterScenarios =
        storedChapterScenarios !== null
          ? storedChapterScenarios
          : currentState.chapterScenariosCache;
      const hydratedWebnovelDirectories =
        storedWebnovelDirectories !== null
          ? storedWebnovelDirectories
          : currentState.webnovelDirectoriesByBookId;

      const libraryDerived = deriveLibraryState(
        cards,
        keepGrowth ? currentState.todayDate : todayState.date,
        currentState.lastStudiedCardId,
        hydratedFavoriteReplies.length,
        hydratedReadingProgress,
        hydratedBookCovers,
        getCatalogCoverLookup({
          bookSources,
          personalCoversByBookId: hydratedPersonalCovers,
          bookCategoriesByBookId: hydratedBookCategories,
        })
      );

      fullPublished = seq;
      if (!keepLibrary) {
        libraryPublished = seq;
        allKnowledgeItemsSnapshot = [...allKnowledgeItems];
      }
      if (!keepGrowth) growthPublished = seq;
      set({
        ...(!keepGrowth && growthFields(todayState, weeklyGrowthReport)),
        favoriteReplies: hydratedFavoriteReplies,
        knowledgeItems,
        readingProgressByBook: hydratedReadingProgress,
        webnovelDirectoriesByBookId: hydratedWebnovelDirectories,
        ...(pendingPrefs === readerPrefsWrites ? storedReaderPrefs : null),
        readingNotes: hydratedReadingNotes,
        userInterests: hydratedUserInterests,
        hasCompletedInterestOnboarding: hydratedCompletedInterestOnboarding,
        bookCoversByBookId: hydratedBookCovers,
        personalCoversByBookId: hydratedPersonalCovers,
        bookCategoriesByBookId: hydratedBookCategories,
        customCheckinTasks: hydratedCustomCheckinTasks,
        chapterScenariosCache: hydratedChapterScenarios,
        ...libraryDerived,
        curriculumProgress: keepLibrary ? currentState.curriculumProgress : curriculumProgress,
        careProfiles,
        coachSessions,
        voiceSessions,
        recentVoiceSessions: voiceSessions.slice(0, 5),
        speakingTrend,
        endpoints: settings.endpoints,
        activeEndpoint: settings.activeEndpoint,
        activeEndpointHasApiKey: settings.activeEndpointHasApiKey,
        voiceEndpoint: voiceState.voiceEndpoint,
        hasVoiceApiKey: voiceState.hasVoiceApiKey,
        voicePreferences: voiceState.voicePreferences,
        channelDiagnostics,
        bookSources,
        activeBookSourceId: resolveActiveBookSourceId(
          bookSources,
          currentState.activeBookSourceId
        ),
      });
      syncRuntimeSpeechPreferences(voiceState.voicePreferences);
    },

    async refreshDateIfNeeded(dateOverride) {
      if (!get().initialized) {
        return false;
      }
      const currentDate = dateOverride ?? resolveTodayLocalDate();
      if (
        currentDate === get().lastLoadedDate &&
        currentDate === get().todayDate
      ) {
        return false;
      }
      try {
        previousStudyQueueForUndo = null;
        skippedDueReviewIds = [];
        set({ studyShuffleSeed: 0, previousHeroLessonId: null });
        await Promise.all([
          refreshTodayAndGrowth(currentDate, 0),
          refreshVoiceHistory(currentDate),
        ]);
        return true;
      } catch {
        return false;
      }
    },

    // ---- 今日打卡与排雷 ----

    async setTodayMood(mood) {
      try {
        const currentDate = await ensureCurrentLocalDate();
        const checkin = await getServices().checkin.setTodayMood(
          mood,
          currentDate
        );
        set({ todayCheckin: checkin });
        pushToast('今日状态已记录', 'success');
      } catch (err) {
        pushToast(extractErrorMessage(err), 'error');
      }
    },

    async completeCheckinSlot(slot, actionId) {
      try {
        const currentDate = await ensureCurrentLocalDate();
        const res = await getServices().checkin.completeCheckinSlot(slot, {
          date: currentDate,
          actionId,
        });
        await refreshTodayAndGrowth(res.checkin.date);
        if (res.reward.awarded) {
          pushToast(`打卡完成 +${res.reward.totalXp} XP`, 'success');
        } else {
          pushToast('今日该项已完成', 'info');
        }
      } catch (err) {
        pushToast(extractErrorMessage(err), 'error');
      }
    },

    async uncompleteCheckinSlot(slot) {
      try {
        const currentDate = await ensureCurrentLocalDate();
        const checkin = await getServices().checkin.uncompleteCheckinSlot(slot, {
          date: currentDate,
        });
        await refreshTodayAndGrowth(checkin.date);
        pushToast('已撤销该项今日打卡', 'info');
      } catch (err) {
        pushToast(extractErrorMessage(err), 'error');
      }
    },

    async addCustomCheckinTask(input) {
      const title = input.title.trim();
      if (!title) {
        pushToast('请填写打卡内容', 'warning');
        return null;
      }
      if (title.length > CUSTOM_CHECKIN_TITLE_MAX_LENGTH) {
        pushToast(`打卡内容请控制在 ${CUSTOM_CHECKIN_TITLE_MAX_LENGTH} 字以内`, 'warning');
        return null;
      }
      const existing = get().customCheckinTasks;
      if (existing.length >= MAX_CUSTOM_CHECKIN_TASKS) {
        pushToast(`最多可添加 ${MAX_CUSTOM_CHECKIN_TASKS} 项自定义打卡`, 'warning');
        return null;
      }
      const nowIso = new Date().toISOString();
      const today = await ensureCurrentLocalDate();
      const id = `custom-task-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
      const parsed = CustomCheckinTaskSchema.safeParse({
        id,
        title,
        dimension: input.dimension,
        schedule: input.schedule,
        targetDate:
          input.schedule === 'once' ? (input.targetDate ?? today) : null,
        createdAt: nowIso,
        updatedAt: nowIso,
      });
      if (!parsed.success) {
        pushToast('打卡信息格式有误，请检查后重试', 'warning');
        return null;
      }
      const next = [...existing, parsed.data];
      if (!await commitCheckins(existing, next)) return null;
      let dueToday = true;
      try {
        dueToday = isCustomCheckinTaskDueOnDate(parsed.data, today);
      } catch {
        dueToday = true;
      }
      pushToast(
        !dueToday && parsed.data.schedule === 'weekdays'
          ? '已添加工作日打卡，周一至周五自动显示'
          : '已添加自定义打卡',
        'success'
      );
      return parsed.data;
    },

    async updateCustomCheckinTask(id, patch) {
      const existing = get().customCheckinTasks;
      const idx = existing.findIndex((item) => item.id === id);
      if (idx < 0) return null;
      const current = existing[idx]!;
      const nextTitle =
        patch.title !== undefined ? patch.title.trim() : current.title;
      if (!nextTitle) {
        pushToast('请填写打卡内容', 'warning');
        return null;
      }
      if (nextTitle.length > CUSTOM_CHECKIN_TITLE_MAX_LENGTH) {
        pushToast(`打卡内容请控制在 ${CUSTOM_CHECKIN_TITLE_MAX_LENGTH} 字以内`, 'warning');
        return null;
      }
      const nextSchedule = patch.schedule ?? current.schedule;
      const today = await ensureCurrentLocalDate();
      const nextTargetDate =
        nextSchedule === 'once'
          ? (patch.targetDate ?? current.targetDate ?? today)
          : null;
      const parsed = CustomCheckinTaskSchema.safeParse({
        ...current,
        title: nextTitle,
        dimension: patch.dimension ?? current.dimension,
        schedule: nextSchedule,
        targetDate: nextTargetDate,
        updatedAt: new Date().toISOString(),
      });
      if (!parsed.success) {
        pushToast('打卡信息格式有误，请检查后重试', 'warning');
        return null;
      }
      const next = existing.map((item, i) => (i === idx ? parsed.data : item));
      if (!await commitCheckins(existing, next)) return null;
      pushToast('已更新自定义打卡', 'success');
      return parsed.data;
    },

    async deleteCustomCheckinTask(id) {
      const existing = get().customCheckinTasks;
      const next = existing.filter((item) => item.id !== id);
      if (next.length === existing.length) return false;
      if (!await commitCheckins(existing, next)) return false;
      pushToast('已删除自定义打卡', 'info');
      return true;
    },

    async toggleCustomCheckinTask(taskId) {
      const task = get().customCheckinTasks.find((item) => item.id === taskId);
      if (!task) return;
      try {
        await ensureCurrentLocalDate();
        const res = await getServices().checkin.toggleCustomCheckinTask({
          taskId: task.id,
          title: task.title,
          dimension: task.dimension,
        });
        await refreshTodayAndGrowth(res.checkin.date);
        const isCompleted = Boolean(
          res.checkin.tasks.customCompletions?.[task.id]?.completed
        );
        if (isCompleted) {
          if (res.reward.awarded) {
            pushToast(
              `已完成「${task.title}」，${DIMENSION_META[task.dimension].label} +${res.reward.totalXp} XP`,
              'success'
            );
          } else {
            pushToast(`已完成「${task.title}」（今日该项 XP 已计入）`, 'info');
          }
        } else {
          pushToast(`已撤销「${task.title}」今日打卡`, 'info');
        }
      } catch (err) {
        pushToast(extractErrorMessage(err), 'error');
      }
    },

    async swapDailyMicroAction() {
      try {
        const currentDate = await ensureCurrentLocalDate();
        const res = await getServices().checkin.swapDailyMicroAction(
          currentDate
        );
        set({
          todayCheckin: res.checkin,
          recommendedAction: res.action,
        });
        pushToast('已为你换一条新的微行动', 'info');
      } catch (err) {
        pushToast(extractErrorMessage(err), 'error');
      }
    },

    async shuffleTodayStudyCard() {
      const prevQueue = get().dailyStudyQueue;
      const prevDisplayed =
        prevQueue.find((rec) => rec.kind === 'review') ??
        prevQueue.find((rec) => rec.kind === 'new') ??
        prevQueue[0] ??
        null;
      const prevPrimaryId = prevDisplayed?.item.id ?? null;
      const nextSeed = get().studyShuffleSeed + 1;
      const excludeNewIds = prevQueue
        .filter((rec) => rec.kind === 'new')
        .map((rec) => rec.item.id);
      if (prevDisplayed?.kind === 'review') {
        skippedDueReviewIds = [
          ...skippedDueReviewIds.filter((id) => id !== prevDisplayed.item.id),
          prevDisplayed.item.id,
        ];
      }
      try {
        const rawNextQueue = await getServices().knowledge.getDailyStudyQueue({
          todayDate: get().todayDate,
          shuffleSeed: nextSeed,
          excludeNewIds,
          excludeDueIds: [...skippedDueReviewIds],
        });
        let nextQueue = rawNextQueue;
        if (skippedDueReviewIds.length > 0) {
          const skippedSet = new Set(skippedDueReviewIds);
          const unskippedReviews = rawNextQueue.filter(
            (rec) => rec.kind === 'review' && !skippedSet.has(rec.item.id)
          );
          const newRecs = rawNextQueue.filter((rec) => rec.kind === 'new');
          const skippedReviews = rawNextQueue
            .filter(
              (rec) => rec.kind === 'review' && skippedSet.has(rec.item.id)
            )
            .sort(
              (a, b) =>
                skippedDueReviewIds.indexOf(a.item.id) -
                skippedDueReviewIds.indexOf(b.item.id)
            );
          if (unskippedReviews.length > 0) {
            nextQueue = [...unskippedReviews, ...newRecs, ...skippedReviews];
          } else if (newRecs.length > 0) {
            const otherNewRecs = prevPrimaryId
              ? newRecs.filter((rec) => rec.item.id !== prevPrimaryId)
              : newRecs;
            if (prevDisplayed?.kind === 'new' && otherNewRecs.length === 0) {
              // 混合队列循环修复：上一轮已把所有到期卡跳过并走到最后一张新卡 X，
              // 再点「换一题」时重置 skippedDueReviewIds 并绕回首张到期卡（避开 X），形成 A->B->C->X->A 完整循环
              skippedDueReviewIds = [];
              const cycledQueue =
                await getServices().knowledge.getDailyStudyQueue({
                  todayDate: get().todayDate,
                  shuffleSeed: nextSeed,
                  excludeNewIds: prevPrimaryId ? [prevPrimaryId] : [],
                  excludeDueIds: [],
                });
              const nonPrevRecs = prevPrimaryId
                ? cycledQueue.filter((rec) => rec.item.id !== prevPrimaryId)
                : cycledQueue;
              const prevRecs = prevPrimaryId
                ? cycledQueue.filter((rec) => rec.item.id === prevPrimaryId)
                : [];
              nextQueue =
                nonPrevRecs.length > 0
                  ? [...nonPrevRecs, ...prevRecs]
                  : cycledQueue;
            } else if (otherNewRecs.length > 0) {
              nextQueue = [
                ...otherNewRecs,
                ...newRecs.filter((rec) => rec.item.id === prevPrimaryId),
              ];
            } else {
              // 当所有到期复习卡都已跳过一轮且存在新知卡时，优先推进到新知卡，避免 UI 停滞在到期卡
              nextQueue = [...newRecs];
            }
          } else if (skippedReviews.length > 0) {
            // 仅剩到期卡且已绕完一轮：采用 knowledgeEngine 按 excludeDueIds 轮换选出的非重复首位卡
            nextQueue = [...skippedReviews];
          }
        }
        const nextDisplayed =
          nextQueue.find((rec) => rec.kind === 'review') ??
          nextQueue.find((rec) => rec.kind === 'new') ??
          nextQueue[0] ??
          null;
        const nextPrimaryId = nextDisplayed?.item.id ?? null;
        const didSwitchDisplayed = Boolean(
          prevPrimaryId && nextPrimaryId && prevPrimaryId !== nextPrimaryId
        );
        if (didSwitchDisplayed) {
          previousStudyQueueForUndo = [...prevQueue];
        }
        set({
          studyShuffleSeed: nextSeed,
          dailyStudyQueue: nextQueue,
          previousHeroLessonId: didSwitchDisplayed
            ? prevPrimaryId
            : get().previousHeroLessonId,
        });
        if (didSwitchDisplayed && nextDisplayed) {
          pushToast(`已换一篇推荐：《${nextDisplayed.item.title}》`, 'info');
        } else if (nextDisplayed) {
          pushToast(
            nextDisplayed.kind === 'review'
              ? '当前只有这一张待复习卡片'
              : '当前只有这一张待学习卡片',
            'info'
          );
        }
        return nextQueue;
      } catch (err) {
        pushToast(extractErrorMessage(err), 'error');
        return get().dailyStudyQueue;
      }
    },

    async swapTodayLesson() {
      return get().shuffleTodayStudyCard();
    },

    undoSwapTodayLesson() {
      const prevId = get().previousHeroLessonId;
      if (!prevId) return;

      const restoredFromSnapshot = previousStudyQueueForUndo;
      previousStudyQueueForUndo = null;

      if (
        restoredFromSnapshot &&
        restoredFromSnapshot.some((rec) => rec.item.id === prevId)
      ) {
        set((state) => ({
          dailyStudyQueue: [...restoredFromSnapshot],
          previousHeroLessonId: null,
          studyShuffleSeed: Math.max(0, state.studyShuffleSeed - 1),
        }));
        pushToast('已切回上一篇推荐', 'info');
        return;
      }

      const targetItem = get().knowledgeItems.find((k) => k.id === prevId);
      if (!targetItem) {
        set({ previousHeroLessonId: null });
        return;
      }

      set((state) => {
        const currentRest = state.dailyStudyQueue.filter(
          (rec) => rec.kind !== 'new' && rec.item.id !== prevId
        );
        const restoredRec: DailyStudyRecommendation = {
          kind: 'new',
          reason: '已切回上一篇今日推荐',
          item: targetItem,
        };
        return {
          dailyStudyQueue: [restoredRec, ...currentRest],
          previousHeroLessonId: null,
          studyShuffleSeed: Math.max(0, state.studyShuffleSeed - 1),
        };
      });
      pushToast('已切回上一篇推荐', 'info');
    },

    setDailyIntensity(level) {
      if (level !== '1min' && level !== '3min' && level !== '10min') {
        return;
      }
      set({ dailyIntensity: level });
    },

    toggleFavoriteReply(item) {
      if (noteLocks) {
        pushToast('正在更新书库，请稍后重试。', 'warning');
        return false;
      }
      const cleanedText = item.text.trim();
      if (!cleanedText) {
        return false;
      }
      const topicLabel = item.topicLabel.trim() || '日常表达';
      const existing = get().favoriteReplies.find(
        (entry) =>
          (item.id && entry.id === item.id) ||
          (entry.source === item.source && entry.text === cleanedText)
      );
      if (existing) {
        let nextFavoritesToPersist: FavoriteReplyItem[] = [];
        set((state) => {
          const nextFavoriteReplies = state.favoriteReplies.filter(
            (entry) => entry.id !== existing.id
          );
          nextFavoritesToPersist = nextFavoriteReplies;
          const allItems =
            allKnowledgeItemsSnapshot.length > 0
              ? allKnowledgeItemsSnapshot
              : state.knowledgeItems;
          const libraryStats = deriveLibraryStats(allItems, state.todayDate, nextFavoriteReplies.length);
          return {
            favoriteReplies: nextFavoriteReplies,
            libraryStats,
          };
        });
        void writeStoredFavoriteReplies(nextFavoritesToPersist);
        pushToast('已取消收藏该句', 'info');
        return false;
      }

      const nextItem: FavoriteReplyItem = {
        id: item.id?.trim() || `fav_${Date.now()}_${++favoriteReplySeq}`,
        source: item.source,
        topicLabel,
        text: cleanedText,
        savedAt: item.savedAt ?? new Date().toISOString(),
        ...(item.cardId ? { cardId: item.cardId } : {}),
        ...(item.rawExcerpt ? { rawExcerpt: item.rawExcerpt } : {}),
      };
      if (!BackupFavoriteReplyItemSchema.safeParse(nextItem).success) {
        pushToast('这条回复的长度或格式超出收藏范围，未能收藏。', 'warning');
        return false;
      }
      let nextFavoritesToPersist: FavoriteReplyItem[] = [];
      set((state) => {
        const nextFavoriteReplies = [nextItem, ...state.favoriteReplies];
        nextFavoritesToPersist = nextFavoriteReplies;
        const allItems =
          allKnowledgeItemsSnapshot.length > 0
            ? allKnowledgeItemsSnapshot
            : state.knowledgeItems;
        const libraryStats = deriveLibraryStats(allItems, state.todayDate, nextFavoriteReplies.length);
        return {
          favoriteReplies: nextFavoriteReplies,
          libraryStats,
        };
      });
      void writeStoredFavoriteReplies(nextFavoritesToPersist);
      pushToast('已收藏该句，可按主题重练', 'success');
      return true;
    },

    removeFavoriteReply(id) {
      if (noteLocks) return;
      const cleanId = id.trim();
      if (!cleanId) return;
      let nextFavoritesToPersist: FavoriteReplyItem[] = [];
      set((state) => {
        const nextFavoriteReplies = state.favoriteReplies.filter(
          (entry) => entry.id !== cleanId
        );
        nextFavoritesToPersist = nextFavoriteReplies;
        const allItems =
          allKnowledgeItemsSnapshot.length > 0
            ? allKnowledgeItemsSnapshot
            : state.knowledgeItems;
        const libraryStats = deriveLibraryStats(allItems, state.todayDate, nextFavoriteReplies.length);
        return {
          favoriteReplies: nextFavoriteReplies,
          libraryStats,
        };
      });
      void writeStoredFavoriteReplies(nextFavoritesToPersist);
    },

    clearGoodThingsError() {
      set({ goodThingsError: null, goodThingsFieldError: null });
    },

    async saveGoodThings(goodThings) {
      const validation = validateGoodThingsInput(goodThings);
      if (!validation.ok) {
        set({
          goodThingsError: validation.error,
          goodThingsFieldError: {
            itemIndex: validation.itemIndex,
            excessChars: validation.excessChars,
            message: validation.error,
          },
        });
        pushToast(validation.error, 'warning');
        return false;
      }

      set({ goodThingsError: null, goodThingsFieldError: null });
      try {
        const currentDate = await ensureCurrentLocalDate();
        const res = await getServices().checkin.saveGoodThings(
          validation.cleaned,
          {
            date: currentDate,
          }
        );
        await refreshTodayAndGrowth(res.checkin.date);
        if (res.reward.awarded) {
          pushToast(`三件好事已保存 +${res.reward.totalXp} XP`, 'success');
        } else {
          pushToast('三件好事已保存', 'success');
        }
        return true;
      } catch (err) {
        const msg = toChineseGoodThingsErrorMessage(err);
        set({
          goodThingsError: msg,
          goodThingsFieldError: { message: msg },
        });
        pushToast(msg, 'error');
        return false;
      }
    },

    async submitThoughtRecord(input) {
      const validation = validateThoughtRecordInput(input);
      if (!validation.ok) {
        pushToast(validation.message, 'warning');
        return false;
      }
      try {
        const currentDate = await ensureCurrentLocalDate();
        const res = await getServices().checkin.submitThoughtRecord({
          ...input,
          ...validation.cleaned,
          date: input.date ?? currentDate,
        });
        await refreshTodayAndGrowth(res.record.date);
        pushToast(
          res.reward.awarded
            ? `手账已保存 +${res.reward.totalXp} 认知 XP`
            : '手账已保存',
          'success'
        );
        return true;
      } catch (err) {
        pushToast(toChineseThoughtErrorMessage(err), 'error');
        return false;
      }
    },

    // ---- 个人知识库、文档导入与情景闯关 ----

    async reloadKnowledge() {
      await refreshKnowledge();
    },

    markCardStudied(cardId) {
      const cleanId = cardId.trim();
      if (!cleanId) return;
      set((state) => ({
        lastStudiedCardId: cleanId,
        continueLearning: resolveContinueLearning(
          state.bookShelf,
          cleanId,
          state.readingProgressByBook
        ),
      }));
    },

    getBookById(bookId) {
      const cleanId = bookId.trim();
      if (!cleanId) return null;
      return get().bookShelf.find((book) => book.id === cleanId) ?? null;
    },

    async saveBookReadingPosition(input) {
      const cleanBookId = input.bookId.trim();
      const cleanCardId = input.cardId.trim();
      if (!cleanBookId || !cleanCardId || noteLocks || deletingBooks.has(cleanBookId)) return;

      const cleanChapterTitle = input.chapterTitle.trim();
      const safeChapterIndex =
        typeof input.chapterIndex === 'number' &&
        Number.isFinite(input.chapterIndex) &&
        input.chapterIndex >= 0
          ? Math.floor(input.chapterIndex)
          : 0;
      const nowIso = new Date().toISOString();

      set((state) => {
        const existing = state.readingProgressByBook[cleanBookId];
        const safeScrollOffset =
          typeof input.scrollOffset === 'number' &&
          Number.isFinite(input.scrollOffset) &&
          input.scrollOffset >= 0
            ? input.scrollOffset
            : (existing?.scrollOffset ?? 0);
        const prevCompleted = existing?.completedCardIds ?? [];
        const nextCompleted = input.markRead && !prevCompleted.includes(cleanCardId)
          ? [...prevCompleted, cleanCardId] : prevCompleted;
        const nextEntry: PersistedBookReadingProgress = {
          bookId: cleanBookId,
          cardId: cleanCardId,
          chapterIndex: safeChapterIndex,
          chapterTitle: cleanChapterTitle,
          scrollOffset: safeScrollOffset,
          ...readingAnchor(input.readingAnchor ??
            (existing?.cardId === cleanCardId ? existing.readingAnchor : undefined)),
          ...listeningPosition(input.listeningParagraph ??
            (existing?.cardId === cleanCardId ? existing.listeningParagraph : undefined)),
          completedCardIds: nextCompleted,
          bookmarkedCardIds: existing?.bookmarkedCardIds ?? [],
          updatedAt: nowIso,
        };
        const nextMap: Record<string, PersistedBookReadingProgress> = {
          ...state.readingProgressByBook,
          [cleanBookId]: nextEntry,
        };

        // v4.1 关键性能优化与防草稿重置：纯滚动仅更新 readingProgressByBook 并持久化，绝不重建 bookShelf 对象引用
        if (
          existing?.cardId === cleanCardId &&
          existing?.chapterIndex === safeChapterIndex &&
          nextCompleted === prevCompleted
        ) {
          return {
            readingProgressByBook: nextMap,
          };
        }

        return {
          ...deriveReadingChange(state, cleanBookId, nextMap, cleanCardId),
          lastStudiedCardId: cleanCardId,
        };
      });

      await writeStoredReadingProgress(() => get().readingProgressByBook);
    },

    async toggleBookCardBookmark(bookId, cardId, desired) {
      const cleanBookId = bookId.trim();
      const cleanCardId = cardId.trim();
      const epoch = datasetEpoch;
      const blocked = () => !cleanBookId || !cleanCardId || noteLocks ||
        deletingBooks.has(cleanBookId) || epoch !== datasetEpoch;
      try {
        return await pendingReadingWrites.run(READING_PROGRESS_STORAGE_KEY, async () => {
          if (blocked()) throw new Error('书库已变化');
          const map = get().readingProgressByBook;
          const entry = map[cleanBookId] ?? {
            bookId: cleanBookId, cardId: '', chapterIndex: 0, chapterTitle: '',
            scrollOffset: 0, completedCardIds: [], bookmarkedCardIds: [],
            updatedAt: new Date(0).toISOString(),
          };
          const previous = entry.bookmarkedCardIds;
          const present = previous.includes(cleanCardId);
          if (desired === present) return present;
          const adding = !present;
          const bookmarkedCardIds = adding
            ? dedupeCleanStrings([...previous, cleanCardId])
            : previous.filter(id => id !== cleanCardId);
          await getPreferencesStorage().setItem(READING_PROGRESS_STORAGE_KEY, JSON.stringify({
            ...map, [cleanBookId]: { ...entry, bookmarkedCardIds },
          }));
          if (epoch !== datasetEpoch || (map[cleanBookId] && !get().readingProgressByBook[cleanBookId])) {
            throw new Error('书库已变化');
          }
          // 滚动、朗读可能在写入期间推进，合并书签时保留最新位置。
          set(({ readingProgressByBook: latest }) => ({
            readingProgressByBook: {
              ...latest, [cleanBookId]: { ...(latest[cleanBookId] ?? entry), bookmarkedCardIds },
            },
          }));
          return adding;
        });
      } catch (error) {
        pushToast('书签更改未保存，请稍后重试。', 'error');
        throw error;
      }
    },

    async markBookCardRead(bookId, cardId) {
      const cleanBookId = bookId.trim();
      const cleanCardId = cardId.trim();
      if (!cleanBookId || !cleanCardId || noteLocks || deletingBooks.has(cleanBookId)) return;

      set((state) => {
        const existing = state.readingProgressByBook[cleanBookId];
        const prevCompleted = existing?.completedCardIds ?? [];
        if (prevCompleted.includes(cleanCardId)) return state;
        const nextCompleted = [...prevCompleted, cleanCardId];

        // 仅追加 completedCardIds 并重算阅读进度，绝不改动 mastery / 不刷 XP
        const nextEntry: PersistedBookReadingProgress = {
          bookId: cleanBookId,
          cardId: existing?.cardId ?? '',
          chapterIndex: existing?.chapterIndex ?? 0,
          chapterTitle: existing?.chapterTitle ?? '',
          scrollOffset: existing?.scrollOffset ?? 0,
          ...readingAnchor(existing?.readingAnchor),
          ...listeningPosition(existing?.listeningParagraph),
          completedCardIds: nextCompleted,
          bookmarkedCardIds: existing?.bookmarkedCardIds ?? [],
          updatedAt: existing?.updatedAt ?? new Date().toISOString(),
        };
        const nextMap: Record<string, PersistedBookReadingProgress> = {
          ...state.readingProgressByBook,
          [cleanBookId]: nextEntry,
        };

        return deriveReadingChange(state, cleanBookId, nextMap, state.lastStudiedCardId);
      });

      await writeStoredReadingProgress(() => get().readingProgressByBook);
    },

    setReaderFontSize(size) {
      return updateReaderPrefs({ readerFontSize: clampReaderFontSize(size) });
    },

    toggleReaderNightMode() {
      return updateReaderPrefs({ readerNightMode: !get().readerNightMode });
    },

    setShowGrowthWidgets(visible) {
      return updateReaderPrefs({ showGrowthWidgets: Boolean(visible) });
    },

    setVoiceOrbStyle(style) {
      return updateReaderPrefs({ voiceOrbStyle: VoiceOrbStylePreferenceSchema.parse(style) });
    },

    async setAppearance(appearance) {
      const uiPreset = UiPresetSchema.parse(appearance.uiPreset);
      const uiIcon = UiIconSchema.parse(appearance.uiIcon);
      const uiTheme = UiThemeModeSchema.parse(appearance.uiTheme);
      await updateReaderPrefs({ uiPreset, uiIcon, uiTheme });
      const current = get();
      return current.uiPreset === uiPreset && current.uiIcon === uiIcon && current.uiTheme === uiTheme;
    },

    setUiTheme(theme) {
      return updateReaderPrefs({ uiTheme: UiThemeModeSchema.parse(theme) });
    },

    toggleUiTheme() {
      const next: UiThemeMode = get().uiTheme === 'obsidian' ? 'dawn' : 'obsidian';
      return updateReaderPrefs({ uiTheme: next });
    },

    setUiDensity(density) {
      return updateReaderPrefs({ uiDensity: UiDensityModeSchema.parse(density) });
    },

    setReaderLineHeight(preset) {
      return updateReaderPrefs({ readerLineHeight: normalizeReaderLineHeight(preset) });
    },

    setReaderFontFamily(preset) {
      return updateReaderPrefs({ readerFontFamily: normalizeReaderFontFamily(preset) });
    },

    setPendingPracticePassage(item) {
      if (!item) {
        set({
          pendingPracticePassage: null,
          activePracticePassage: null,
        });
        return;
      }
      const cleanPassage = item.passage.trim();
      if (!cleanPassage) {
        set({
          pendingPracticePassage: null,
          activePracticePassage: null,
        });
        return;
      }
      const normalizedBookId = item.bookId?.trim() || null;
      const normalizedBookTitle = item.bookTitle?.trim() || null;
      const normalizedChapterId = item.chapterId?.trim() || null;
      const normalizedChapterTitle = item.chapterTitle?.trim() || null;
      const normalizedCardId = item.cardId?.trim() || null;
      const isLocalOnly = item.localOnly === true;
      set({
        pendingPracticePassage: {
          passage: cleanPassage,
          bookId: normalizedBookId,
          bookTitle: normalizedBookTitle,
          chapterId: normalizedChapterId,
          chapterTitle: normalizedChapterTitle,
          cardId: normalizedCardId,
          localOnly: isLocalOnly,
          createdAt: new Date().toISOString(),
        },
        activePracticePassage: {
          passage: cleanPassage,
          bookId: normalizedBookId,
          bookTitle: normalizedBookTitle,
          chapterId: normalizedChapterId,
          chapterTitle: normalizedChapterTitle,
          cardId: normalizedCardId,
          paragraphIndex: null,
          localOnly: isLocalOnly,
        },
      });
    },

    setActivePracticePassage(passage) {
      if (!passage || !passage.passage.trim()) {
        set({
          activePracticePassage: null,
          pendingPracticePassage: null,
        });
        return;
      }
      const normalized: BoundPracticePassage = {
        passage: passage.passage.trim(),
        bookId: passage.bookId?.trim() || null,
        bookTitle: passage.bookTitle?.trim() || null,
        chapterId: passage.chapterId?.trim() || null,
        chapterTitle: passage.chapterTitle?.trim() || null,
        cardId: passage.cardId?.trim() || null,
        paragraphIndex:
          typeof passage.paragraphIndex === 'number' &&
          Number.isFinite(passage.paragraphIndex)
            ? passage.paragraphIndex
            : null,
        localOnly: passage.localOnly === true,
      };
      set({
        activePracticePassage: normalized,
        pendingPracticePassage: {
          passage: normalized.passage,
          bookId: normalized.bookId,
          bookTitle: normalized.bookTitle,
          chapterId: normalized.chapterId,
          chapterTitle: normalized.chapterTitle,
          cardId: normalized.cardId,
          localOnly: normalized.localOnly,
          createdAt: new Date().toISOString(),
        },
      });
    },

    clearActivePracticePassage() {
      // v5.3 P0-B-1：立即递增 voiceContextVersion，即使尚在 connecting / 准备期也能 0 帧阻断旧选段入 setup
      voiceContextVersion += 1;
      const stateBefore = get();
      const sessionId = stateBefore.activeVoiceSessionId;
      const originHandle = activeVoiceHandle;
      const originToken = voiceStartToken;
      const originEpoch = datasetEpoch;
      const hasInFlightConnect = Boolean(
        !sessionId &&
          (stateBefore.voiceStatus === 'connecting' ||
            pendingVoiceConnectAbortController !== null ||
            voiceStartInFlightGen !== null)
      );

      if (hasInFlightConnect) {
        voiceStartToken += 1;
        voiceModeSwitchSeq += 1;
        abortPendingVoiceConnect();
        abortActiveVoiceSessionSignal();
        activeStartTransport = null;
      }

      set((cur) => ({
        activePracticePassage: null,
        pendingPracticePassage: null,
        ...(cur.lastTurnGrounding?.boundPassage
          ? {
              lastTurnGrounding: {
                ...cur.lastTurnGrounding,
                boundPassage: null,
              },
            }
          : {}),
        ...(hasInFlightConnect
          ? {
              activeVoiceSessionId: null,
              voiceTransport: null,
              voiceStatus: 'idle' as VoiceLiveStatus,
              voiceMicActive: false,
              voiceSubmitting: false,
            }
          : {}),
      }));

      if (!sessionId) {
        return Promise.resolve();
      }

      const syncSeq = (voiceContextSyncSeq += 1);
      const syncTask = pendingVoiceSettingsSync
        .catch(() => undefined)
        .then(async () => {
          if (
            datasetEpoch !== originEpoch ||
            voiceStartToken !== originToken ||
            get().activeVoiceSessionId !== sessionId
          ) {
            return;
          }
          try {
            const syncRes = await getServices().voice.clearSessionBoundPassage(
              sessionId,
              originHandle
            );
            if (
              datasetEpoch !== originEpoch ||
              voiceStartToken !== originToken ||
              voiceContextSyncSeq !== syncSeq ||
              get().activeVoiceSessionId !== sessionId
            ) {
              return;
            }
            if (syncRes.needsReconnect) {
              await reconnectVoiceSessionWithCurrentContext(
                sessionId,
                originHandle,
                originToken,
                originEpoch,
                { clearBoundPassage: true }
              );
            }
          } catch {
            // 忽略会话已关闭时的清理异常
          }
        });
      pendingVoiceSettingsSync = syncTask;
      return syncTask;
    },

    consumePendingPracticePassage() {
      const current = get().pendingPracticePassage;
      if (current !== null || get().activePracticePassage !== null) {
        set({
          pendingPracticePassage: null,
          activePracticePassage: null,
        });
      }
      return current;
    },

    async setUserInterests(interests) {
      const normalized = normalizeUserInterests(interests);
      // 仅调整推荐排序，绝不改动用户当前正在对话的 voiceBookId / lastScopedBookTarget
      set({
        userInterests: normalized,
        hasCompletedInterestOnboarding: true,
      });
      await writeStoredUserInterests(normalized, true);
    },

    async toggleUserInterest(interest) {
      if (!VALID_USER_INTEREST_SET.has(interest)) return;
      const cur = get().userInterests;
      const exists = cur.includes(interest);
      const next = exists
        ? cur.filter((id) => id !== interest)
        : [...cur, interest];
      await get().setUserInterests(next);
    },

    async dismissInterestOnboarding() {
      const cur = get().userInterests;
      set({ hasCompletedInterestOnboarding: true });
      await writeStoredUserInterests(cur, true);
    },

    async setPersonalCover(bookId, coverUri) {
      const epoch = datasetEpoch;
      const current = get();
      if (!current.bookShelf.some(book => book.id === bookId && book.source === 'user')) {
        throw new Error('无法修改这本书的封面。');
      }
      if (coverUri !== null && !isPersonalCoverUri(coverUri)) throw new Error('不支持的封面格式。');
      const next = { ...current.personalCoversByBookId };
      if (coverUri === null) delete next[bookId];
      else next[bookId] = coverUri;
      if (Object.keys(next).length > 2000) throw new Error('自选封面已达上限。');
      // Save before publishing the preview. A quota error must leave the old cover visible.
      await writeReadingPreference(PERSONAL_COVERS_KEY, JSON.stringify(next));
      if (epoch !== datasetEpoch) throw new Error('书架已更新，请重新选择。');
      set(state => ({
        personalCoversByBookId: next,
        ...deriveLibraryState(
          allKnowledgeItemsSnapshot.length ? allKnowledgeItemsSnapshot : state.knowledgeItems,
          state.todayDate, state.lastStudiedCardId, state.favoriteReplies.length,
          state.readingProgressByBook, state.bookCoversByBookId,
          getCatalogCoverLookup({ personalCoversByBookId: next })
        ),
      }));
    },

    async setBookCoverUri(bookId, coverUri) {
      const cleanBookId = bookId.trim();
      if (!cleanBookId) return;
      const cleanUri = typeof coverUri === 'string' ? coverUri.trim() : '';
      if (cleanUri && !isSafeBookCoverUri(cleanUri)) {
        return;
      }
      // 私有鉴权书源严禁落库原始 HTTP/HTTPS 封面 URL（会导致 401 破图并污染备份）
      if (cleanUri && /^https?:\/\//i.test(cleanUri)) {
        const lowerId = cleanBookId.toLowerCase();
        if (lowerId.startsWith('booksource:')) {
          const rest = cleanBookId.slice('booksource:'.length);
          const sepIdx = rest.indexOf(':');
          const sourceIdPart = sepIdx > 0 ? rest.slice(0, sepIdx).trim() : '';
          if (sourceIdPart) {
            const matchedSource = get().bookSources.find(
              (s) => s.id === sourceIdPart
            );
            if (matchedSource && matchedSource.authType !== 'none') {
              return;
            }
          }
        }
      }
      let nextCoversToPersist: Record<string, string> = {};
      set((state) => {
        const nextCovers = { ...state.bookCoversByBookId };
        if (cleanUri) {
          nextCovers[cleanBookId] = cleanUri;
        } else {
          delete nextCovers[cleanBookId];
        }
        nextCoversToPersist = nextCovers;
        const allItems =
          allKnowledgeItemsSnapshot.length > 0
            ? allKnowledgeItemsSnapshot
            : state.knowledgeItems;
        const libraryDerived = deriveLibraryState(
          allItems,
          state.todayDate,
          state.lastStudiedCardId,
          state.favoriteReplies.length,
          state.readingProgressByBook,
          nextCovers,
          getCatalogCoverLookup()
        );
        return {
          bookCoversByBookId: nextCovers,
          ...libraryDerived,
        };
      });
      await writeStoredBookCovers(nextCoversToPersist);
    },

    getCoverUriForCatalogBook(sourceId, book) {
      const cleanSourceId = sourceId.trim();
      if (!cleanSourceId) return null;
      const state = get();
      const source = state.bookSources.find((s) => s.id === cleanSourceId);
      if (!source) return null;
      const catalog = state.bookSourceCatalogs[cleanSourceId]?.catalog ??
        state.bookSourceCatalogStatusById[cleanSourceId]?.preview?.catalog;
      const coversIndex = state.bookSourceCoversBySourceId[cleanSourceId] ?? null;
      return resolveBookCoverUrl(source.catalogUrl, book, catalog, coversIndex);
    },

    async addReadingNote(input) {
      const cleanBookId = input.bookId.trim();
      const cleanCardId = input.cardId.trim();
      const cleanNote = input.note.trim();
      if (!cleanBookId || !cleanNote) {
        throw new Error('读书笔记内容与所属图书不能为空。');
      }
      if (cleanNote.length > 4000 || input.passage.trim().length > 4000) {
        throw new Error('原文和笔记各限 4000 字，请缩短后再保存。');
      }
      const highlight = noteHighlight(input.highlight);
      const nextNote: ReadingNoteItem = {
        id: `note_${Date.now()}_${++readingNoteSeq}`,
        bookId: cleanBookId,
        bookTitle: input.bookTitle.trim(),
        chapterIndex:
          typeof input.chapterIndex === 'number' &&
          Number.isFinite(input.chapterIndex) &&
          input.chapterIndex >= 0
            ? Math.floor(input.chapterIndex)
            : 0,
        chapterTitle: input.chapterTitle.trim(),
        cardId: cleanCardId,
        passage: input.passage.trim(),
        note: cleanNote,
        ...(highlight ? { highlight } : {}),
        createdAt: new Date().toISOString(),
      };
      // 回执迟到或同一划线连续保存时复用已提交的记录。只有精确位置、原文与样式都相同才合并。
      let saved = nextNote;
      await changeNotes(notes => {
        const duplicate = highlight?.cfi && notes.find(n =>
          n.cardId === cleanCardId && n.bookId === cleanBookId && n.passage === nextNote.passage &&
          n.note === cleanNote && n.highlight?.cfi === highlight.cfi &&
          n.highlight?.color === highlight.color && n.highlight.style === highlight.style
        );
        if (!duplicate) return [nextNote, ...notes];
        saved = duplicate;
        return notes;
      });
      pushToast('读书笔记已保存', 'success');
      return saved;
    },

    async editReadingNote(id, note, original, appearance) {
      const content = note.trim();
      if (!content || content.length > 4000) throw new Error('笔记需填写 1 至 4000 字。');
      await changeNotes(notes => {
        const previous = notes.find(row => row.id === id.trim());
        if (!previous) throw new Error('这条笔记已移除，请返回列表。');
        const before = previous.highlight;
        const highlight = noteHighlight(appearance && {
          ...appearance, cfi: appearance.cfi ?? before?.cfi,
        }) ?? before;
        if (previous.note === content && highlight?.color === before?.color &&
            highlight?.style === before?.style && highlight?.cfi === before?.cfi) return notes;
        if (original !== undefined && previous.note !== original) {
          throw new Error('这条笔记已变化，请重新打开后编辑。');
        }
        const next = { ...previous, note: content, ...(highlight ? { highlight } : {}) };
        return notes.map(row => row === previous ? next : row);
      });
    },

    async deleteReadingNote(id, original) {
      const cleanId = id.trim();
      if (!cleanId) return;
      await changeNotes(notes => {
        const previous = notes.find(row => row.id === cleanId);
        if (!previous) return notes;
        if (original !== undefined && previous.note !== original) {
          throw new Error('这条笔记已变化，请重新打开后删除。');
        }
        return notes.filter(row => row !== previous);
      });
    },

    async askAboutBookPassage(input) {
      // The reader displays errors with a retry button and owns cancellation.
      return getServices().knowledge.askAboutBookPassage(input);
    },

    async distillSingleChapter(input) {
      try {
        const res = await getServices().knowledge.distillSingleChapter(input);
        await refreshKnowledge();
        if (res.usedOnlineModel) {
          pushToast(`已精炼 ${res.updatedItems.length} 节`, 'success');
        } else if (res.fallbackReason) {
          pushToast(res.fallbackReason, 'info');
        } else {
          pushToast('未精炼任何小节，原文与笔记已保留。', 'info');
        }
        return res;
      } catch (err) {
        if (!input.signal?.aborted) pushToast(extractErrorMessage(err), 'error');
        throw err;
      }
    },

    async setKnowledgeFilter(filter) {
      set({ knowledgeFilter: filter });
      await refreshKnowledge();
    },

    async setKnowledgeQuery(query) {
      set({ knowledgeQuery: query });
      await refreshKnowledge();
    },

    selectKnowledge(knowledgeId) {
      set({ selectedKnowledgeId: knowledgeId });
    },

    async pickAndParseDocumentFile() {
      const picked = await pickDocument();
      if (picked.status === 'cancelled') {
        return { status: 'cancelled' };
      }
      if (picked.status === 'unsupported_format') {
        pushToast(picked.message, 'warning');
        return {
          status: 'unsupported_format',
          fileName: picked.fileName,
          message: picked.message,
        };
      }
      if (picked.status === 'unavailable') {
        pushToast(picked.message, 'warning');
        return {
          status: 'unavailable',
          message: picked.message,
        };
      }
      try {
        const parsed = await parseDocument({
          fileName: picked.fileName,
          mimeType: picked.mimeType,
          bytes: picked.bytes,
        });
        if (parsed.warning) {
          pushToast(parsed.warning, 'warning');
        }
        return {
          status: 'picked',
          fileName: picked.fileName,
          title: parsed.title,
          rawText: parsed.text,
          warning: parsed.warning,
          warnings: parsed.warnings,
          format: parsed.format,
          charCount: parsed.charCount,
          bookTitle: parsed.bookTitle,
          bookAuthor: parsed.bookAuthor,
          bookCoverUri: parsed.coverImageUri ?? null,
          totalRealChapters: parsed.totalRealChapters,
          chapters: parsed.chapters,
          isTruncated: parsed.isTruncated,
          truncatedPages: parsed.truncatedPages,
          usedFallbackStreamScan: parsed.usedFallbackStreamScan,
          requiresLocalReview: parsed.requiresLocalReview,
        };
      } catch (err) {
        pushToast(extractErrorMessage(err), 'error');
        throw err;
      }
    },

    async previewDocumentImport(input) {
      try {
        const preview = await getServices().knowledge.previewDocumentImport(
          input
        );
        if (
          !input.signal?.aborted &&
          preview.bookId &&
          preview.bookCoverUri &&
          isSafeBookCoverUri(preview.bookCoverUri)
        ) {
          pendingCoverUriByBookId.set(preview.bookId, preview.bookCoverUri);
        }
        return preview;
      } catch (err) {
        if (!input.signal?.aborted) pushToast(extractErrorMessage(err), 'error');
        throw err;
      }
    },

    async commitDocumentImport(input, options) {
      try {
        const res = await getServices().knowledge.commitDocumentImport(input);
        await refreshLibraryAndGrowth();
        const resolvedBookId =
          res.createdItems[0]?.bookId ??
          (input.bookId?.trim() || null) ??
          (input.cards[0]?.bookId?.trim() || null) ??
          (res.sourceGroupId ? `book-user-${res.sourceGroupId}` : null);
        if (resolvedBookId) {
          const resolvedTitle =
            input.bookTitle?.trim() ||
            res.createdItems[0]?.bookTitle?.trim() ||
            input.cards[0]?.bookTitle?.trim() ||
            '';
          const normalizedTitleKey = resolvedTitle
            ? normalizeBookTitleForCoverMatch(resolvedTitle)
            : '';
          const candidateCoverUri =
            (typeof input.bookCoverUri === 'string' &&
            input.bookCoverUri.trim() &&
            isSafeBookCoverUri(input.bookCoverUri.trim())
              ? input.bookCoverUri.trim()
              : null) ??
            pendingCoverUriByBookId.get(resolvedBookId) ??
            (input.bookId ? pendingCoverUriByBookId.get(input.bookId.trim()) : null) ??
            (normalizedTitleKey
              ? pendingCoverUriByTitle.get(normalizedTitleKey)
              : null) ??
            null;
          pendingCoverUriByBookId.delete(resolvedBookId);
          if (input.bookId) {
            pendingCoverUriByBookId.delete(input.bookId.trim());
          }
          if (normalizedTitleKey) {
            pendingCoverUriByTitle.delete(normalizedTitleKey);
          }
          if (candidateCoverUri) {
            await get().setBookCoverUri(resolvedBookId, candidateCoverUri);
          }
        }
        if (res.createdItems.length > 0) {
          set({ selectedKnowledgeId: res.createdItems[0]!.id });
          // The import sheet already presents a detailed success summary.
          if (options?.showSuccessToast !== false || !resolvedBookId) {
            const skipSuffix =
              res.skippedCount > 0 ? `（已跳过 ${res.skippedCount} 节重复内容）` : '';
            pushToast(`已导入 ${res.createdItems.length} 节${skipSuffix}`, 'success');
          }
        } else if (res.skippedCount > 0) {
          pushToast(`已跳过 ${res.skippedCount} 节重复内容`, 'info');
        }
        return {
          ...res,
          bookId: resolvedBookId,
        };
      } catch (err) {
        pushToast(extractErrorMessage(err), 'error');
        throw err;
      }
    },

    async importKnowledgeNote(input) {
      const res = await getServices().knowledge.importKnowledgeNote(input);
      await refreshLibraryAndGrowth();
      set({ selectedKnowledgeId: res.item.id });
      pushToast(
        res.usedOfflineFallback
          ? `已离线提炼并加入知识库：《${res.item.title}》`
          : `已 AI 提炼并加入知识库：《${res.item.title}》`,
        'success'
      );
      return {
        ...res,
        bookId: res.item.bookId ?? null,
      };
    },

    async saveKnowledgeNote(knowledgeId, userNote) {
      await getServices().knowledge.saveKnowledgeNote(knowledgeId, userNote);
      await refreshKnowledge();
      pushToast('个人批注已保存', 'success');
    },

    async toggleKnowledgeBookmark(knowledgeId) {
      const updated =
        await getServices().knowledge.toggleKnowledgeBookmark(knowledgeId);
      await refreshKnowledge();
      pushToast(updated.bookmarked ? '已加入收藏' : '已取消收藏', 'info');
    },

    deleteBooksFromShelf: withBookRemoval(async (cleanBookIds, options) => {
      if (cleanBookIds.length === 0) {
        return {
          bookIds: [],
          deletedBookCount: 0,
          deletedCardCount: 0,
          deletedNoteCount: 0,
        };
      }
      const cleanBookIdSet = new Set(cleanBookIds);
      const deleteNotes = options?.deleteNotes !== false;
      await noteWrites;

      const runtime = getRuntime();
      const existingItems = await runtime.repository.knowledgeRepo.listItems();
      const matchedItems = existingItems.filter(item =>
        (item.source === 'user' || item.bookId?.trim() || item.sourceGroupId?.trim()) &&
        cleanBookIdSet.has(shelfGroupId(item)));

      const deletedCardIds = matchedItems.map((item) => item.id);
      const deletedCardIdSet = new Set(deletedCardIds);
      const shelfById = new Map(get().bookShelf.map((b) => [b.id, b]));
      const singleBookTitle =
        cleanBookIds.length === 1
          ? shelfById.get(cleanBookIds[0]!)?.title ||
            matchedItems.find((item) => item.bookTitle?.trim())?.bookTitle?.trim() ||
            ''
          : '';

      // 若当前有活跃/建连中的语音会话涉及被删书籍，先安全中断并清理
      const stateBefore = get();
      const affectsVoiceSession =
        (stateBefore.voiceBookId !== null && cleanBookIdSet.has(stateBefore.voiceBookId)) ||
        stateBefore.voiceLoadedKnowledgeIds.some((id) => deletedCardIdSet.has(id)) ||
        stateBefore.voiceCitedKnowledgeIds.some((id) => deletedCardIdSet.has(id));
      if (
        affectsVoiceSession &&
        (stateBefore.activeVoiceSessionId || stateBefore.voiceStatus === 'connecting')
      ) {
        voiceContextVersion += 1;
        abortPendingVoiceConnect();
        await invalidateActiveOnlineVoiceSession(
          singleBookTitle
            ? `《${singleBookTitle}》已从本机删除，已结束当前语音会话`
            : '所选图书已从本机删除，已结束当前语音会话',
          { force: true }
        );
      }

      // 1. 单事务原子批量删除数据库中的全部章节卡片
      if (deletedCardIds.length > 0) {
        await runtime.repository.runInTransaction(async (tx) => {
          if (typeof tx.knowledgeRepo.deleteItems !== 'function') {
            throw new Error('当前仓储未实现 deleteItems，无法彻底删除本书。');
          }
          await tx.knowledgeRepo.deleteItems(deletedCardIds);
        });
      }

      // 同一个本地漫画资源可能被多个版本引用，最后一本移除后才清理。
      const comicAssetIdsToDelete = new Set<string>(cleanBookIds);
      for (const item of matchedItems) {
        const comicAssetBookId = parseComicChapterManifest(item.rawSourceText)?.assetBookId;
        if (comicAssetBookId) comicAssetIdsToDelete.add(comicAssetBookId);
      }
      for (const item of existingItems) {
        if (!comicAssetIdsToDelete.size) break;
        if (deletedCardIdSet.has(item.id)) continue;
        comicAssetIdsToDelete.delete(shelfGroupId(item));
        const sharedId = parseComicChapterManifest(item.rawSourceText)?.assetBookId;
        if (sharedId) comicAssetIdsToDelete.delete(sharedId);
      }
      const assetsCleaned = await deleteComicAssetsForBooks(comicAssetIdsToDelete).then(() => true, () => false);

      // 2. 一次性清理本机偏好存储中的阅读进度、封面映射与书源分类映射
      const curState = get();
      const nextProgress = { ...curState.readingProgressByBook };
      const nextDirectories = { ...curState.webnovelDirectoriesByBookId };
      let hadDirectory = false;
      let hadProgress = false;
      const nextBookCovers = { ...curState.bookCoversByBookId };
      let hadBookCover = false;
      const nextPersonalCovers = { ...curState.personalCoversByBookId };
      let hadPersonalCover = false;
      const nextBookCategories = { ...curState.bookCategoriesByBookId };
      let hadBookCategory = false;

      for (const id of cleanBookIds) {
        if (Object.prototype.hasOwnProperty.call(nextDirectories, id)) {
          delete nextDirectories[id];
          hadDirectory = true;
        }
        if (Object.prototype.hasOwnProperty.call(nextProgress, id)) {
          delete nextProgress[id];
          hadProgress = true;
        }
        if (Object.prototype.hasOwnProperty.call(nextBookCovers, id)) {
          delete nextBookCovers[id];
          hadBookCover = true;
        }
        if (Object.prototype.hasOwnProperty.call(nextPersonalCovers, id)) {
          delete nextPersonalCovers[id];
          hadPersonalCover = true;
        }
        if (Object.prototype.hasOwnProperty.call(nextBookCategories, id)) {
          delete nextBookCategories[id];
          hadBookCategory = true;
        }
      }

      const clearsScopedTarget =
        Boolean(
          curState.lastScopedBookTarget?.bookId &&
            cleanBookIdSet.has(curState.lastScopedBookTarget.bookId)
        ) ||
        Boolean(
          curState.lastScopedBookTarget?.cardId &&
            deletedCardIdSet.has(curState.lastScopedBookTarget.cardId)
        );
      const clearsVoiceTarget =
        Boolean(curState.voiceBookId && cleanBookIdSet.has(curState.voiceBookId)) ||
        curState.voiceLoadedKnowledgeIds.some((id) => deletedCardIdSet.has(id));
      const clearsActivePassage =
        Boolean(
          curState.activePracticePassage?.bookId &&
            cleanBookIdSet.has(curState.activePracticePassage.bookId)
        ) ||
        Boolean(
          curState.activePracticePassage?.cardId &&
            deletedCardIdSet.has(curState.activePracticePassage.cardId)
        );
      const clearsPendingPassage =
        Boolean(
          curState.pendingPracticePassage?.bookId &&
            cleanBookIdSet.has(curState.pendingPracticePassage.bookId)
        ) ||
        Boolean(
          curState.pendingPracticePassage?.cardId &&
            deletedCardIdSet.has(curState.pendingPracticePassage.cardId)
        );
      const clearsInterrupted = Boolean(
        curState.interruptedVoiceSession?.bookId &&
          cleanBookIdSet.has(curState.interruptedVoiceSession.bookId)
      );
      const clearsLastStudied =
        curState.lastStudiedCardId !== null &&
        deletedCardIdSet.has(curState.lastStudiedCardId);
      const clearsSelectedKnowledge =
        curState.selectedKnowledgeId !== null &&
        deletedCardIdSet.has(curState.selectedKnowledgeId);

      set({
        readingProgressByBook: nextProgress,
        webnovelDirectoriesByBookId: nextDirectories,
        bookCoversByBookId: nextBookCovers,
        personalCoversByBookId: nextPersonalCovers,
        bookCategoriesByBookId: nextBookCategories,
        ...(clearsScopedTarget ? { lastScopedBookTarget: null } : {}),
        ...(clearsVoiceTarget
          ? {
              voiceBookId: null,
              voiceBookTitle: null,
              voiceChapterId: null,
              voiceChapterTitle: null,
              voiceLoadedKnowledgeIds: [],
              voiceForcedOfflineForLocalOnly: false,
              voiceLocalOnlyNotice: null,
            }
          : {}),
        ...(clearsActivePassage ? { activePracticePassage: null } : {}),
        ...(clearsPendingPassage ? { pendingPracticePassage: null } : {}),
        ...(clearsInterrupted ? { interruptedVoiceSession: null } : {}),
        ...(clearsLastStudied ? { lastStudiedCardId: null } : {}),
        ...(clearsSelectedKnowledge ? { selectedKnowledgeId: null } : {}),
      });

      const persistTasks: Promise<unknown>[] = [];
      if (hadDirectory) persistTasks.push(writeReadingPreference(WEBNOVEL_DIRECTORIES_STORAGE_KEY,
        Object.keys(nextDirectories).length ? JSON.stringify(nextDirectories) : null));
      if (hadProgress) persistTasks.push(writeStoredReadingProgress(() => get().readingProgressByBook, { throwOnError: true }));
      if (hadBookCover) persistTasks.push(writeReadingPreference(BOOK_COVERS_STORAGE_KEY, JSON.stringify(nextBookCovers)));
      if (hadPersonalCover) {
        persistTasks.push(writeReadingPreference(PERSONAL_COVERS_KEY, JSON.stringify(nextPersonalCovers)));
      }
      if (hadBookCategory) persistTasks.push(writeReadingPreference(BOOK_CATEGORIES_STORAGE_KEY,
        JSON.stringify(nextBookCategories)));
      if (clearsScopedTarget) {
        persistTasks.push(rememberDialogue(getPreferencesStorage(), null, '', []));
      }
      const saved = await Promise.allSettled(persistTasks);
      const warnings: string[] = [];
      if (!assetsCleaned) warnings.push('部分漫画页图未能清理');
      if (!removeComicPageProgress(cleanBookIdSet)) warnings.push('部分漫画页码未能清理');
      if (saved.some(r => r.status === 'rejected')) warnings.push('部分阅读记录或封面信息未能清理');

      // 3. 正文已经提交删除。附属存储失败时保留笔记，仍要刷新书架并报告实际结果。
      let deletedNoteCount = 0;
      if (deleteNotes) {
        try {
          await changeNotes((notes) => {
            const remaining = notes.filter(
              (n) => !cleanBookIdSet.has(n.bookId) && !deletedCardIdSet.has(n.cardId)
            );
            deletedNoteCount = notes.length - remaining.length;
            return deletedNoteCount ? remaining : notes;
          });
        } catch {
          deletedNoteCount = 0;
          warnings.push('关联笔记未能删除，可在「笔记」中重试');
        }
      }

      // 4. 刷新内存书架、统计与今日队列（书城同步恢复为未下载状态）
      await refreshLibraryAndGrowth();

      const deletedBookCount = new Set(matchedItems.map(shelfGroupId)).size;

      if (warnings.length) {
        pushToast('正文已从书架删除。' + warnings.join('。') + '。', 'warning');
      } else if (deletedCardIds.length > 0 || deletedNoteCount > 0) {
        pushToast(
          cleanBookIds.length === 1
            ? singleBookTitle
              ? `已彻底删除《${singleBookTitle}》的本机数据`
              : '已彻底删除本书的本机数据'
            : `已彻底删除 ${deletedBookCount || cleanBookIds.length} 本书的本机数据`,
          'success'
        );
      }

      return {
        bookIds: [...cleanBookIds],
        deletedBookCount,
        deletedCardCount: deletedCardIds.length,
        deletedNoteCount,
      };
    }),

    async deleteBookFromShelf(bookId, options) {
      const res = await get().deleteBooksFromShelf([bookId], options);
      return {
        bookId: res.bookIds[0] ?? '',
        deletedCardCount: res.deletedCardCount,
        deletedNoteCount: res.deletedNoteCount,
      };
    },

    async setKnowledgeLocalOnly(knowledgeId, localOnly) {
      try {
        const stateBefore = get();
        if (localOnly) {
          cancelScenarioRequest();
          voiceContextVersion += 1;
        }
        const affectsOnlineBefore =
          localOnly &&
          hasActiveOnlineVoiceSession() &&
          (stateBefore.voiceLoadedKnowledgeIds.includes(knowledgeId) ||
            stateBefore.voiceCitedKnowledgeIds.includes(knowledgeId) ||
            sessionSentCardIds.has(knowledgeId) ||
            stateBefore.voiceMode === 'doc_quiz' ||
            stateBefore.voiceMode === 'kb_rag');
        if (affectsOnlineBefore) {
          // 慢握手建连期间切 localOnly：第一时间中止待发送 setup 的在途连接
          abortPendingVoiceConnect();
        }

        const updated = await getServices().knowledge.setKnowledgeLocalOnly(
          knowledgeId,
          localOnly
        );
        await refreshLibraryAndGrowth();

        // The initial selection can predate the permission sheet. Refresh the
        // idle call gate from the committed card, never from an unrelated grant.
        set((cur) => {
          const targetId = cur.voiceLoadedKnowledgeIds[0] ?? cur.lastScopedBookTarget?.cardId;
          if (cur.activeVoiceSessionId || cur.voiceStatus === 'connecting' ||
              targetId !== knowledgeId || updated.id !== knowledgeId ||
              cur.voiceLoadedKnowledgeIds.some(id => id !== knowledgeId) ||
              (cur.activePracticePassage && cur.activePracticePassage.cardId !== knowledgeId)) {
            return cur;
          }
          const latest = allKnowledgeItemsSnapshot.find(item => item.id === knowledgeId);
          if (!latest || latest.localOnly !== updated.localOnly) return cur;
          const locked = latest.localOnly === true;
          return {
            voiceForcedOfflineForLocalOnly: locked,
            voiceLocalOnlyNotice: locked ? LOCAL_ONLY_FORCED_OFFLINE_TOAST : null,
            ...(cur.activePracticePassage
              ? { activePracticePassage: { ...cur.activePracticePassage, localOnly: locked } }
              : {}),
          };
        });

        let invalidated = false;
        if (updated.localOnly && (hasActiveOnlineVoiceSession() || affectsOnlineBefore)) {
          const state = get();
          const affectsActiveSession =
            affectsOnlineBefore ||
            state.voiceLoadedKnowledgeIds.includes(knowledgeId) ||
            state.voiceCitedKnowledgeIds.includes(knowledgeId) ||
            state.voiceMode === 'doc_quiz' ||
            state.voiceMode === 'kb_rag';
          if (affectsActiveSession) {
            invalidated = await invalidateActiveOnlineVoiceSession(
              '卡片已设为仅本机使用，已自动断开旧在线语音会话以防内容外发',
              { force: affectsOnlineBefore }
            );
          }
        }

        if (!invalidated) {
          pushToast(
            updated.localOnly
              ? '本节已设为仅本机使用'
              : '已允许 AI 使用本节，其他小节权限不变',
            'success'
          );
        }
        return updated;
      } catch (err) {
        pushToast(extractErrorMessage(err), 'error');
        throw err;
      }
    },

    async setBookLocalOnly(bookId, localOnly) {
      const cleanBookId = bookId.trim();
      if (!cleanBookId) {
        throw new Error('请提供有效的书目 ID。');
      }
      try {
        const stateBefore = get();
        if (localOnly) {
          cancelScenarioRequest();
          voiceContextVersion += 1;
        }
        const affectsOnlineBefore =
          localOnly &&
          hasActiveOnlineVoiceSession() &&
          (stateBefore.voiceBookId?.trim() === cleanBookId ||
            stateBefore.lastScopedBookTarget?.bookId?.trim() === cleanBookId ||
            stateBefore.voiceMode === 'doc_quiz' ||
            stateBefore.voiceMode === 'kb_rag');
        if (affectsOnlineBefore) {
          abortPendingVoiceConnect();
        }

        const res = await getServices().knowledge.setBookLocalOnly(
          cleanBookId,
          localOnly
        );
        await refreshLibraryAndGrowth();

        set((cur) => {
          if (cur.activeVoiceSessionId || cur.voiceStatus === 'connecting') {
            return cur;
          }
          const currentBookId =
            cur.voiceBookId?.trim() || cur.lastScopedBookTarget?.bookId?.trim() || '';
          if (currentBookId !== cleanBookId) {
            return cur;
          }
          const locked = Boolean(localOnly);
          return {
            voiceForcedOfflineForLocalOnly: locked,
            voiceLocalOnlyNotice: locked ? LOCAL_ONLY_FORCED_OFFLINE_TOAST : null,
            ...(cur.activePracticePassage &&
            cur.activePracticePassage.bookId?.trim() === cleanBookId
              ? {
                  activePracticePassage: {
                    ...cur.activePracticePassage,
                    localOnly: locked,
                  },
                }
              : {}),
          };
        });

        let invalidated = false;
        if (localOnly && (hasActiveOnlineVoiceSession() || affectsOnlineBefore)) {
          const state = get();
          const affectsActiveSession =
            affectsOnlineBefore ||
            state.voiceBookId?.trim() === cleanBookId ||
            state.lastScopedBookTarget?.bookId?.trim() === cleanBookId ||
            state.voiceMode === 'doc_quiz' ||
            state.voiceMode === 'kb_rag';
          if (affectsActiveSession) {
            invalidated = await invalidateActiveOnlineVoiceSession(
              '整本书已设为仅本机使用，已自动断开旧在线语音会话以防内容外发',
              { force: affectsOnlineBefore }
            );
          }
        }

        if (!invalidated) {
          const shelfBook = get().getBookById(cleanBookId);
          const bookLabel = shelfBook?.title ? `《${shelfBook.title}》` : '本书';
          const totalCards = shelfBook?.totalCards ?? res.updatedCount;
          pushToast(
            localOnly
              ? `${bookLabel}已设为仅本机使用`
              : `已允许 AI 在线使用${bookLabel}全部 ${totalCards} 节`,
            'success'
          );
        }
        return res;
      } catch (err) {
        pushToast(extractErrorMessage(err), 'error');
        throw err;
      }
    },

    async generateChapterScenarios(options) {
      const cancelled = { ok: false, scenarios: [], fromCache: false, message: '场景请求已取消。' };
      if (options?.signal?.aborted) return cancelled;
      cancelScenarioRequest();
      const state = get();
      const selection = currentScenarioTarget(state);
      const targetBookId = options?.bookId?.trim() || selection.bookId;
      const targetCardId = options?.cardId?.trim() || selection.cardId;
      const matchedCard = targetCardId
        ? allKnowledgeItemsSnapshot.find((it) => it.id === targetCardId) ?? null
        : null;
      const targetChapterId =
        options?.chapterId?.trim() ||
        selection.chapterId ||
        matchedCard?.chapterId?.trim() ||
        null;
      const shelfBook = targetBookId ? get().getBookById(targetBookId) : null;
      const targetBookTitle =
        options?.bookTitle?.trim() ||
        state.voiceBookTitle?.trim() ||
        state.lastScopedBookTarget?.bookTitle?.trim() ||
        shelfBook?.title ||
        matchedCard?.bookTitle ||
        null;
      const targetChapterTitle =
        options?.chapterTitle?.trim() ||
        state.voiceChapterTitle?.trim() ||
        state.lastScopedBookTarget?.chapterTitle?.trim() ||
        matchedCard?.chapterTitle ||
        matchedCard?.title ||
        null;

      if (!targetBookId && !targetCardId) {
        const msg = '请先选择一本书和章节后再生成场景。';
        pushToast(msg, 'warning');
        return { ok: false, scenarios: [], fromCache: false, message: msg };
      }

      const cacheKey = buildChapterScenarioCacheKey(
        targetBookId || bookOwnerId(matchedCard) || 'book',
        targetChapterId,
        targetCardId
      );

      if (!options?.force && cacheKey) {
        const cached = state.chapterScenariosCache[cacheKey];
        if (Array.isArray(cached) && cached.length > 0) {
          const picked = cached[0]!;
          set((cur) => ({
            activeDialogueScenario: picked,
            recentDialogueScenarioIds: [
              ...cur.recentDialogueScenarioIds.filter((id) => id !== picked.id),
              picked.id,
            ].slice(-20),
          }));
          return { ok: true, scenarios: cached, fromCache: true };
        }
      }

      const request = createTrackedCoachRequest();
      const seq = ++scenarioRequestSeq;
      pendingScenarioRequest = request.controller;
      const cancel = () => {
        if (seq === scenarioRequestSeq) cancelScenarioRequest();
      };
      options?.signal?.addEventListener('abort', cancel, { once: true });
      const isCurrent = () => {
        const latest = currentScenarioTarget(get());
        return request.isEpochCurrent() && seq === scenarioRequestSeq &&
          latest.bookId === selection.bookId && latest.chapterId === selection.chapterId &&
          latest.cardId === selection.cardId;
      };
      set({ generatingChapterScenarios: true });
      try {
        const activeEp = get().activeEndpoint;
        const res = await getServices().knowledge.generateChapterScenarios({
          bookId: targetBookId,
          chapterId: targetChapterId,
          cardId: targetCardId,
          bookTitle: targetBookTitle,
          chapterTitle: targetChapterTitle,
          confirmedService: activeEp
            ? {
                id: activeEp.id,
                baseUrl: activeEp.baseUrl,
                model: activeEp.model,
              }
            : undefined,
          signal: request.controller.signal,
        });

        if (!isCurrent()) return cancelled;
        if (res.scenarios.length > 0) {
          const picked = res.scenarios[0]!;
          const previousBatchIds = new Set(
            cacheKey
              ? (get().chapterScenariosCache[cacheKey] ?? []).map((sc) => sc.id)
              : []
          );
          let nextCache = get().chapterScenariosCache;
          if (cacheKey) {
            const withoutKey = Object.fromEntries(
              Object.entries(nextCache).filter(([k]) => k !== cacheKey)
            );
            const entries = [
              ...Object.entries(withoutKey),
              [cacheKey, res.scenarios] as const,
            ].slice(-MAX_CACHED_CHAPTER_SCENARIO_KEYS);
            nextCache = Object.fromEntries(entries);
            void writeStoredChapterScenarios(nextCache);
          }
          set((cur) => ({
            chapterScenariosCache: nextCache,
            activeDialogueScenario: picked,
            recentDialogueScenarioIds: [
              ...cur.recentDialogueScenarioIds.filter(
                (id) => id !== picked.id && !previousBatchIds.has(id)
              ),
              picked.id,
            ].slice(-20),
          }));
          pushToast(
            `已按本章内容生成 ${res.scenarios.length} 个定制场景（已缓存本机）`,
            'success'
          );
          return { ok: true, scenarios: res.scenarios, fromCache: false };
        }

        const reason = res.fallbackReason || '未能按本章生成定制场景，已保留现有场景。';
        const blockedByLocalOnly = reason.includes('仅本机');
        const needsTextSetup = reason.includes('文字 AI');
        pushToast(reason, 'warning');
        return {
          ok: false,
          scenarios: [],
          fromCache: false,
          message: reason,
          needsTextSetup,
          blockedByLocalOnly,
        };
      } catch (err) {
        if (!isCurrent()) return cancelled;
        const msg = extractErrorMessage(err);
        pushToast(`生成本章场景失败：${msg}`, 'warning');
        return { ok: false, scenarios: [], fromCache: false, message: msg };
      } finally {
        options?.signal?.removeEventListener('abort', cancel);
        request.cleanup();
        if (seq === scenarioRequestSeq) {
          pendingScenarioRequest = null;
          if (request.epoch === datasetEpoch) set({ generatingChapterScenarios: false });
        }
      }
    },

    async rescheduleReadingReview(current, nextReviewAt, selectedOn) {
      const today = await ensureCurrentLocalDate();
      if (selectedOn && selectedOn !== today) throw new Error('日期已更新，请重新选择。');
      await getServices().knowledge.rescheduleReadingReview(current, nextReviewAt, today);
      await refreshLibraryAndGrowth(today);
    },

    async markKnowledgeUnderstood(knowledgeId, expected) {
      const res = await getServices().knowledge.markKnowledgeUnderstood(
        knowledgeId,
        await ensureCurrentLocalDate(),
        expected
      );
      set({ lastStudiedCardId: knowledgeId });
      await refreshLibraryAndGrowth();
      const nextReview = res.item.nextReviewAt;
      const plan = nextReview ? '下次复习 ' + nextReview : '已更新学习记录';
      pushToast(plan + (res.reward.awarded ? '  ·  +' + res.reward.totalXp + ' XP' : ''), 'success');
    },

    getFirstQuizPreviewMeta(knowledgeId, options) {
      const item =
        get().knowledgeItems.find((k) => k.id === knowledgeId) ?? null;
      if (!item) {
        const fallbackType = resolvePrimaryQuizTypeForCard(
          { id: knowledgeId, reviewCount: 0 },
          options?.attemptIndex ?? 0
        );
        return resolveFirstQuizQuestionMeta(
          { id: knowledgeId, reviewCount: 0 },
          {
            quizId: options?.quizId,
            attemptIndex: options?.attemptIndex,
            mode: options?.mode ?? fallbackType.mode,
          }
        );
      }
      return getServices().knowledge.getFirstQuizPreviewMeta(item, options);
    },

    async openKnowledgeQuiz(knowledgeId, options) {
      set({ selectedKnowledgeId: knowledgeId });
      return get().getDynamicQuizQuestion({ ...options, knowledgeId });
    },

    async getDynamicQuizQuestion(params) {
      return getServices().knowledge.getQuizQuestion(params);
    },

    async submitKnowledgeQuiz(input, display) {
      const res = await getServices().knowledge.submitKnowledgeQuiz({
        ...input,
        todayDate: input.todayDate ?? await ensureCurrentLocalDate(),
      });
      set({ lastQuizResult: res, lastStudiedCardId: input.knowledgeId });
      await refreshLibraryAndGrowth();
      if (display !== 'inline') {
        const alreadyAdvanced = res.alreadyAdvancedToday || res.evaluation.alreadyAdvancedToday;
        if (res.evaluation.inconclusive) {
          pushToast('暂时无法判定，掌握度和复习计划保持不变。', 'info');
        } else if (alreadyAdvanced) {
          pushToast(res.item.nextReviewAt
            ? `今日已完成进度推进，下次复习仍保持 ${res.item.nextReviewAt}`
            : '今日已完成进度推进，本次为巩固练习', 'info');
        } else if (res.evaluation.passed) {
          pushToast(res.reward.awarded ? `回答正确，获得 ${res.reward.totalXp} XP` : '已更新复习计划', 'success');
        } else {
          pushToast(res.item.nextReviewAt ? `下次复习安排在 ${res.item.nextReviewAt}` : '这节可以再练一次', 'info');
        }
      }
      return res;
    },

    async generateDynamicScenarioTurn(input) {
      return getServices().coach.generateDynamicScenarioTurn(input);
    },

    async completeScenarioAttempt(input) {
      const res = await getServices().knowledge.completeScenarioAttempt(input);
      await refreshLibraryAndGrowth();
      if (res.reward.awarded) {
        const label = res.scenarioReward.isFirstCompletion ? '首通' : '复练';
        pushToast(`情景${label}完成 +${res.reward.totalXp} XP`, 'success');
      }
    },

    // ---- 开口实时语音 ----

    setVoiceScreenFocused(focused) {
      if (focused) {
        // 回到页面仅恢复焦点标记，严禁自动重开麦或自动重连，必须由用户主动点击
        set({ voiceScreenFocused: true });
        return;
      }

      cancelScenarioRequest();
      suspendVoiceSession();
    },

    async pauseVoiceCapture() {
      const runtime = getRuntime();
      voiceStartToken += 1;
      voiceCaptureEnabledForSession = false;
      activeHoldRecordingBinding = null;
      stopHoldRecordingTimer();

      try {
        if (voiceClipRecorder.isRecording) {
          await voiceClipRecorder.cancelHoldRecording();
        }
      } catch {
        // ignore
      }

      if (runtime.audioBridge) {
        try {
          runtime.audioBridge.setMuted(true);
          if (typeof runtime.audioBridge.stopCapture === 'function') {
            await runtime.audioBridge.stopCapture({ commit: false });
          }
        } catch {
          // ignore
        }
      }

      set({
        voiceCapturePaused: true,
        voiceMuted: true,
        voiceMicActive: false,
        isHoldRecording: false,
        holdRecordingSec: 0,
        holdInterimTranscript: '',
      });
    },

    async resumeVoiceCapture() {
      if (!get().voiceScreenFocused || get().voiceQuietTextMode) {
        return false;
      }
      const state = get();
      if (!state.activeVoiceSessionId || !activeVoiceHandle) {
        set({ voiceCapturePaused: false });
        return false;
      }

      const runtime = getRuntime();
      set({ voiceCapturePaused: false, voiceMuted: false });

      if (isRealtimeVoiceTransport(state.voiceTransport)) {
        const ok = await get().enableLiveMic();
        if (!ok && get().activeVoiceSessionId === state.activeVoiceSessionId) {
          set({ voiceCapturePaused: true, voiceMicActive: false });
        }
        return ok;
      }

      runtime.audioBridge?.setMuted(false);
      set({
        voiceCapturePaused: false,
        voiceMuted: false,
        voiceStatus: 'listening',
      });
      return true;
    },

    async continueInterruptedVoiceSession() {
      const snapshot = get().interruptedVoiceSession;
      if (!snapshot || !get().voiceScreenFocused) {
        return;
      }

      const targetTopicId =
        (snapshot.topicId as VoiceConversationTopicId | null) ??
        get().voiceTopicId;
      const loadedIds = snapshot.kbId ? [snapshot.kbId] : [];
      const priorTranscript = [...snapshot.transcript];
      const priorDurationSec = snapshot.durationSec;

      const resumedEpoch = datasetEpoch;
      const resumeToken = voiceStartToken;
      // 等原通话的最后一段音频和中断状态一并落盘。双击、切页、恢复备份都会使旧请求失效。
      await voicePersistQueue.catch(() => undefined);
      if (datasetEpoch !== resumedEpoch || resumeToken !== voiceStartToken ||
          get().interruptedVoiceSession !== snapshot || !get().voiceScreenFocused) return;
      if (snapshot.destination && snapshot.destination !== voiceDestination(get().voiceEndpoint)) {
        pushToast('语音服务已切换，请先保存这段通话，再开始新通话。', 'warning');
        return;
      }
      await startVoiceSessionInternal({
        resumeAfter: snapshot,
        voiceMode: snapshot.mode,
        transport: snapshot.transport,
        cardId: snapshot.kbId,
        focusKnowledgeId: snapshot.kbId,
        bookScope: snapshot.bookScope,
        scenarioRole: snapshot.scenarioRole,
        scenarioPrompt: snapshot.scenarioPrompt,
        boundPassage: snapshot.boundPassage,
        loadedKnowledgeIds: loadedIds,
        bookId: snapshot.bookId ?? null,
        bookTitle: snapshot.bookTitle ?? null,
        chapterId: snapshot.chapterId ?? null,
        chapterTitle: snapshot.chapterTitle ?? null,
        topicId: targetTopicId,
        enableLiveCoachingTips: get().voiceLiveCoachingEnabled,
        enableMicrophone: snapshot.wasVoiceCall === true,
        isDemo: false,
      });

      if (datasetEpoch !== resumedEpoch) return;
      const newSessionId = get().activeVoiceSessionId;
      if (!newSessionId) {
        // Failed handshakes must leave the previous transcript and recovery actions available.
        if (!get().interruptedVoiceSession && !get().voiceSubmitting) {
          set({ interruptedVoiceSession: snapshot, voiceTranscript: priorTranscript, voiceDurationSec: priorDurationSec });
        }
        return;
      }
      set({ interruptedVoiceSession: null });
      if (newSessionId === snapshot.sessionId) return;
      if (priorTranscript.length > 0) {
        set((state) => {
          const openingTrimmed = state.voiceOpeningPrompt?.trim() || '';
          const dedupedNewEntries = state.voiceTranscript.filter((entry) => {
            if (
              entry.role !== 'assistant' ||
              !openingTrimmed ||
              entry.text.trim() !== openingTrimmed
            ) {
              return true;
            }
            return !priorTranscript.some(
              (prev) =>
                prev.role === 'assistant' &&
                prev.text.trim() === entry.text.trim()
            );
          });
          return {
            voiceTranscript: [...priorTranscript, ...dedupedNewEntries],
            voiceDurationSec: priorDurationSec + state.voiceDurationSec,
          };
        });
      }
    },

    async saveInterruptedVoiceSession(options) {
      const snapshot = get().interruptedVoiceSession;
      if (!snapshot) {
        return;
      }
      const capturedEpoch = datasetEpoch;
      try {
        await voicePersistQueue;
      } catch {
        // ignore
      }
      if (datasetEpoch !== capturedEpoch) {
        return;
      }

      try {
        const finished = await getServices().voice.finishVoiceSession({
          sessionId: snapshot.sessionId,
          durationSec: snapshot.durationSec,
          transcript: snapshot.transcript,
          preferOfflineReview: options?.preferOfflineReview ?? true,
          isEpochCurrent: () => datasetEpoch === capturedEpoch,
          isSessionAndEpochValid: () => datasetEpoch === capturedEpoch,
        });
        if (datasetEpoch !== capturedEpoch) {
          return;
        }
        const xpEarned =
          finished.session.isDemo || !finished.reward.awarded
            ? 0
            : finished.reward.totalXp;
        set({
          interruptedVoiceSession: null,
          voiceStatus: 'idle',
          voiceError: null,
          voiceErrorMessage: null,
          voiceTranscript: finished.session.transcript,
          voiceProsody: finished.session.prosody,
          lastVoiceReview: finished.session.review,
          lastFinishedVoiceSession: finished.session,
        });
        await Promise.all([
          refreshVoiceHistory(),
          refreshLibraryAndGrowth(),
        ]);
        if (xpEarned > 0) {
          pushToast(`中断练习已复盘保存 +${xpEarned} XP`, 'success');
        } else {
          pushToast('中断练习内容已保存至历史记录', 'success');
        }
      } catch (err) {
        if (
          datasetEpoch !== capturedEpoch ||
          err instanceof VoiceConnectAbortedError
        ) {
          return;
        }
        pushToast(`保存中断练习失败：${extractErrorMessage(err)}`, 'error');
      }
    },

    dismissInterruptedVoiceSession() {
      if (!get().activeVoiceSessionId && get().interruptedVoiceSession) get().resetVoiceReviewState();
      set({ interruptedVoiceSession: null });
    },

    setVoiceMode(mode) {
      set({ voiceMode: mode });
    },

    setVoiceBookScope(scope) {
      const normalized: VoiceBookScope =
        scope === 'section_only' || scope === 'book_only' ? scope : 'all';
      const stateBefore = get();
      const sessionId = stateBefore.activeVoiceSessionId;
      const originHandle = activeVoiceHandle;
      const originToken = voiceStartToken;
      const originEpoch = datasetEpoch;
      const didScopeActuallyChange = stateBefore.voiceBookScope !== normalized;
      if (didScopeActuallyChange) {
        voiceContextVersion += 1;
      }

      const scheduleAsyncScopeSync = (
        payload: {
          bookScope: VoiceBookScope;
          scopedBookId: string | null;
          scopedChapterId: string | null;
          scopedCardId?: string | null;
        },
        toastLabel?: string
      ): Promise<void> => {
        if (!sessionId) {
          return Promise.resolve();
        }
        const syncSeq = (voiceContextSyncSeq += 1);
        const syncTask = pendingVoiceSettingsSync
          .catch(() => undefined)
          .then(async () => {
            if (
              datasetEpoch !== originEpoch ||
              voiceStartToken !== originToken ||
              get().activeVoiceSessionId !== sessionId
            ) {
              return;
            }
            try {
              const syncRes = await getServices().voice.updateSessionBookScope(
                sessionId,
                payload,
                originHandle
              );
              if (
                datasetEpoch !== originEpoch ||
                voiceStartToken !== originToken ||
                voiceContextSyncSeq !== syncSeq ||
                get().activeVoiceSessionId !== sessionId
              ) {
                return;
              }
              if (syncRes.needsReconnect) {
                await reconnectVoiceSessionWithCurrentContext(
                  sessionId,
                  originHandle,
                  originToken,
                  originEpoch,
                  {}
                );
                if (
                  toastLabel &&
                  datasetEpoch === originEpoch &&
                  voiceContextSyncSeq === syncSeq
                ) {
                  pushToast(`${toastLabel}，已平滑重连生效`, 'info');
                }
              } else if (syncRes.updated && toastLabel && didScopeActuallyChange) {
                pushToast(toastLabel, 'info');
              }
            } catch {
              // 忽略会话已关闭时的同步异常
            }
          });
        pendingVoiceSettingsSync = syncTask;
        return syncTask;
      };

      if (normalized === 'all') {
        // 切至全库模式时绝不清空 lastScopedBookTarget，便于随时无损切回
        set({ voiceBookScope: 'all' });
        const allPayload = {
          bookScope: 'all' as VoiceBookScope,
          scopedBookId: null,
          scopedChapterId: null,
        };
        if (sessionId) {
          getServices().voice.setSessionBookScope(sessionId, allPayload);
        }
        return scheduleAsyncScopeSync(allPayload, '已放宽至全库跨书检索');
      }

      const fallback = stateBefore.lastScopedBookTarget;
      const targetBookId =
        stateBefore.voiceBookId?.trim() || fallback?.bookId?.trim() || null;
      const targetBookTitle =
        stateBefore.voiceBookTitle?.trim() ||
        fallback?.bookTitle?.trim() ||
        null;
      const targetChapterId =
        stateBefore.voiceChapterId?.trim() ||
        fallback?.chapterId?.trim() ||
        null;
      const targetChapterTitle =
        stateBefore.voiceChapterTitle?.trim() ||
        fallback?.chapterTitle?.trim() ||
        null;
      const targetCardId =
        fallback?.cardId?.trim() ||
        stateBefore.selectedKnowledgeId?.trim() ||
        null;

      if (!targetBookId) {
        // Fail-Closed：从未选过任何书时绝不放开检索
        set({ voiceBookScope: normalized });
        const missingTargetPayload = {
          bookScope: normalized,
          scopedBookId: null,
          scopedChapterId: null,
          ...(normalized === 'section_only' ? { scopedCardId: null } : {}),
        };
        if (sessionId) {
          getServices().voice.setSessionBookScope(
            sessionId,
            missingTargetPayload
          );
        }
        pushToast('请先选择要围绕对话的书籍', 'warning');
        return scheduleAsyncScopeSync(missingTargetPayload);
      }

      const isNarrowingFromAll = stateBefore.voiceBookScope === 'all';
      const allItems =
        allKnowledgeItemsSnapshot.length > 0
          ? allKnowledgeItemsSnapshot
          : stateBefore.knowledgeItems;
      const cardBookById = new Map<string, string | null>();
      for (const item of allItems) {
        cardBookById.set(item.id, shelfGroupId(item));
      }
      const nextCitedIds = isNarrowingFromAll
        ? stateBefore.voiceCitedKnowledgeIds.filter(
            (id) => cardBookById.get(id) === targetBookId
          )
        : stateBefore.voiceCitedKnowledgeIds;

      const restoredTarget: ScopedBookTarget = {
        bookId: targetBookId,
        bookTitle: targetBookTitle ?? '',
        chapterId: targetChapterId,
        chapterTitle: targetChapterTitle,
        cardId: targetCardId,
      };

      set({
        voiceBookScope: normalized,
        voiceBookId: targetBookId,
        voiceBookTitle: targetBookTitle,
        voiceChapterId: targetChapterId,
        voiceChapterTitle: targetChapterTitle,
        lastScopedBookTarget: restoredTarget,
        voiceCitedKnowledgeIds: nextCitedIds,
        ...(isNarrowingFromAll ? { lastTurnGrounding: null } : {}),
      });

      const scopedPayload = {
        bookScope: normalized,
        scopedBookId: targetBookId,
        scopedChapterId: targetChapterId,
        ...(normalized === 'section_only'
          ? { scopedCardId: targetCardId }
          : {}),
      };
      if (sessionId) {
        getServices().voice.setSessionBookScope(sessionId, scopedPayload);
      }
      return scheduleAsyncScopeSync(
        scopedPayload,
        normalized === 'section_only'
          ? '已限定仅围绕当前节检索'
          : '已限定仅围绕当前书检索'
      );
    },

    async selectDialogueBookTarget(target, scope, options) {
      const cleanBookId = target.bookId.trim();
      if (!cleanBookId) return;
      const shelfBook = get().getBookById(cleanBookId);
      const cleanBookTitle =
        target.bookTitle.trim() || shelfBook?.title || '';
      const cleanChapterId = target.chapterId?.trim() || null;
      const cleanChapterTitle = target.chapterTitle?.trim() || null;
      const cleanCardId = target.cardId?.trim() || null;
      const resolvedScope: Exclude<VoiceBookScope, 'all'> =
        scope ?? (cleanCardId ? 'section_only' : 'book_only');

      const stateBefore = get();
      const prevBookId =
        stateBefore.voiceBookId?.trim() ||
        stateBefore.lastScopedBookTarget?.bookId?.trim() ||
        null;
      const prevChapterId =
        stateBefore.voiceChapterId?.trim() ||
        stateBefore.lastScopedBookTarget?.chapterId?.trim() ||
        null;
      const prevCardId =
        stateBefore.lastScopedBookTarget?.cardId?.trim() ||
        stateBefore.selectedKnowledgeId?.trim() ||
        null;

      const hasExplicitBoundPassageArg = Boolean(
        options && 'boundPassage' in options
      );
      const rawExplicitBoundPassage = options?.boundPassage ?? null;
      const normalizedExplicitBoundPassage: BoundPracticePassage | null =
        rawExplicitBoundPassage && rawExplicitBoundPassage.passage.trim()
          ? {
              ...rawExplicitBoundPassage,
              passage: rawExplicitBoundPassage.passage.trim().slice(0, 1200),
              bookId: rawExplicitBoundPassage.bookId ?? cleanBookId,
              bookTitle:
                rawExplicitBoundPassage.bookTitle ?? (cleanBookTitle || null),
              chapterId: rawExplicitBoundPassage.chapterId ?? cleanChapterId,
              chapterTitle:
                rawExplicitBoundPassage.chapterTitle ?? cleanChapterTitle,
              cardId: rawExplicitBoundPassage.cardId ?? cleanCardId,
            }
          : null;

      const bookChanged = Boolean(prevBookId && prevBookId !== cleanBookId);
      const chapterChanged = Boolean(
        (prevChapterId ?? null) !== (cleanChapterId ?? null)
      );
      const cardChanged = Boolean(
        (prevCardId ?? null) !== (cleanCardId ?? null)
      );

      const targetLocalOnly = isTargetLocalOnly({
        bookId: cleanBookId,
        chapterId: cleanChapterId,
        cardId: cleanCardId,
        boundPassage: normalizedExplicitBoundPassage,
      });
      const prevLocalOnly =
        stateBefore.voiceForcedOfflineForLocalOnly ||
        isTargetLocalOnly({
          bookId: prevBookId,
          chapterId: prevChapterId,
          cardId: prevCardId,
          boundPassage: stateBefore.activePracticePassage,
        });
      const privacyChanged = targetLocalOnly !== prevLocalOnly;

      const hasTargetIdentityChange =
        bookChanged || chapterChanged || cardChanged;
      const hasAnyTargetChange = hasTargetIdentityChange || privacyChanged;
      const hadActiveSession = Boolean(stateBefore.activeVoiceSessionId);
      const hasConnectingOrActiveSession = Boolean(
        stateBefore.activeVoiceSessionId ||
          stateBefore.voiceStatus === 'connecting' ||
          pendingVoiceConnectAbortController ||
          voiceStartInFlightGen !== null ||
          activeVoiceHandle
      );

      // v5.3 P0-B-4：只要目标或隐私发生变化，无论是否已进入 connecting（含准备期 await stopAll），
      // 必须无条件立即递增 voiceStartToken + voiceContextVersion 并 abort 在途连接，绝不被旧目标 A 劫持！
      if (hasAnyTargetChange) {
        cancelScenarioRequest();
        voiceStartToken += 1;
        voiceContextVersion += 1;
        voiceModeSwitchSeq += 1;
        latestHoldStartGen += 1;
        abortPendingVoiceConnect();
        abortActiveVoiceSessionSignal();
      }

      // 严格 4 步原子切换顺序：
      // 无论当前是活跃会话还是正在 connecting / 准备期，只要目标或隐私变更，
      // 立即停麦 + 收束旧会话并释放残余句柄，彻底封堵迟到握手劫持！
      if (hasConnectingOrActiveSession && hasAnyTargetChange) {
        // Step 1：立即清理在途录制/同步与停止麦克风采集
        clearSessionSentCardIds();
        clearPendingLiveTurnQueue();
        completedVoiceTurnIds.clear();
        activeHoldRecordingBinding = null;
        clearPendingVoiceClipOwner();
        pendingVoiceSettingsSync = Promise.resolve();
        syncedVoiceSettingsSessionId = null;
        syncedVoiceTopicId = null;
        activeStartTransport = null;
        activeLiveTurnRole = null;
        settlePendingTurnAudio({ allowFallback: false });
        pendingOutgoingAudioMeta = null;
        voiceCaptureEnabledForSession = false;
        stopVoiceDurationTimer();
        stopHoldRecordingTimer();
        cancelFullSessionReplayLoop();
        resetLivePcmBuffers();
        await get().pauseVoiceCapture();

        // Step 2：若已有活跃会话，在修改任何目标书/章/范围状态之前，以旧会话原始范围安全收束并关闭旧会话
        if (hadActiveSession) {
          await get().finishVoiceSession({ preferOfflineReview: true });
        }

        // 兜底确保旧句柄已彻底关闭释放，杜绝任何消息继续写入旧在线通道
        if (activeVoiceHandle) {
          const lingeringHandle = activeVoiceHandle;
          activeVoiceHandle = null;
          try {
            lingeringHandle.interrupt();
          } catch {
            // ignore
          }
          await closeVoiceHandleOnce(lingeringHandle);
        }
      }

      const resolvedCategoryId =
        target.categoryId?.trim() ||
        shelfBook?.categoryId?.trim() ||
        get().bookCategoriesByBookId[cleanBookId]?.trim() ||
        undefined;

      const normalizedTarget: ScopedBookTarget = {
        bookId: cleanBookId,
        bookTitle: cleanBookTitle,
        chapterId: cleanChapterId,
        chapterTitle: cleanChapterTitle,
        cardId: cleanCardId,
        ...(resolvedCategoryId ? { categoryId: resolvedCategoryId } : {}),
      };

      const explicitPreferredScenario = options?.preferredScenario ?? null;
      const cachedChapterScenarios = getCachedChapterScenariosForTarget(
        get().chapterScenariosCache,
        cleanBookId,
        cleanChapterId,
        cleanCardId
      );
      const cachedPick =
        cachedChapterScenarios.find(
          (sc) => !get().recentDialogueScenarioIds.includes(sc.id)
        ) ??
        cachedChapterScenarios[0] ??
        null;
      const firstScenario =
        explicitPreferredScenario ??
        cachedPick ??
        firstBookExercise(
          {
            source: shelfBook?.source,
            title: cleanBookTitle || '沟通练习',
            dimension: shelfBook?.dimension ?? 'empathy',
            chapterTitle: cleanChapterTitle ?? undefined,
            ...(resolvedCategoryId ? { categoryId: resolvedCategoryId } : {}),
            userInterests: get().userInterests,
          },
          get().recentDialogueScenarioIds
        );

      // Step 3 & Step 4：一次性原子写入新目标、隐私状态、选段与场景（若传入 preferredScenario 则原子锁定）
      set((cur) => {
        const shouldResetScenario =
          Boolean(explicitPreferredScenario) ||
          bookChanged ||
          chapterChanged ||
          cardChanged ||
          cur.activeDialogueScenario === null;

        const passagePatch: Partial<AppStoreState> =
          hasExplicitBoundPassageArg
            ? normalizedExplicitBoundPassage
              ? {
                  activePracticePassage: normalizedExplicitBoundPassage,
                  pendingPracticePassage: {
                    passage: normalizedExplicitBoundPassage.passage,
                    bookId: normalizedExplicitBoundPassage.bookId,
                    bookTitle: normalizedExplicitBoundPassage.bookTitle,
                    chapterId: normalizedExplicitBoundPassage.chapterId,
                    chapterTitle: normalizedExplicitBoundPassage.chapterTitle,
                    cardId: normalizedExplicitBoundPassage.cardId,
                    localOnly: normalizedExplicitBoundPassage.localOnly,
                    createdAt: new Date().toISOString(),
                  },
                }
              : {
                  activePracticePassage: null,
                  pendingPracticePassage: null,
                }
            : hasTargetIdentityChange
              ? {
                  activePracticePassage: null,
                  pendingPracticePassage: null,
                }
              : {};

        return {
          lastScopedBookTarget: normalizedTarget,
          voiceBookScope: resolvedScope,
          voiceBookId: cleanBookId,
          voiceBookTitle: cleanBookTitle || null,
          voiceChapterId: cleanChapterId,
          voiceChapterTitle: cleanChapterTitle,
          selectedKnowledgeId: cleanCardId ?? cur.selectedKnowledgeId,
          voiceLoadedKnowledgeIds: cleanCardId
            ? [cleanCardId]
            : bookChanged || chapterChanged
              ? []
              : cur.voiceLoadedKnowledgeIds,
          ...passagePatch,
          ...(hasAnyTargetChange
            ? {
                voiceTranscript: [],
                voiceCitedKnowledgeIds: [],
                lastTurnGrounding: null,
                voiceOpeningPrompt: null,
                ...(hasConnectingOrActiveSession
                  ? {
                      activeVoiceSessionId: null,
                      voiceTransport: null,
                      voiceStatus: 'idle' as VoiceLiveStatus,
                      voiceMicActive: false,
                      voiceCapturePaused: false,
                      voiceMuted: false,
                      voiceSubmitting: false,
                    }
                  : {}),
                voiceForcedOfflineForLocalOnly: targetLocalOnly,
                voiceLocalOnlyNotice: targetLocalOnly
                  ? LOCAL_ONLY_FORCED_OFFLINE_TOAST
                  : null,
              }
            : targetLocalOnly
              ? {
                  voiceForcedOfflineForLocalOnly: true,
                  voiceLocalOnlyNotice: LOCAL_ONLY_FORCED_OFFLINE_TOAST,
                }
              : {}),
          ...(shouldResetScenario
            ? {
                activeDialogueScenario: firstScenario,
                recentDialogueScenarioIds: firstScenario
                  ? [...cur.recentDialogueScenarioIds.filter(id => id !== firstScenario.id), firstScenario.id].slice(-20)
                  : [],
              }
            : {}),
        };
      });

      // 仅当未发生书/章/卡/隐私变化（例如同目标下仅微调 scope）且原会话仍存活时，才同步更新范围
      const activeSid = get().activeVoiceSessionId;
      if (activeSid && !hasAnyTargetChange) {
        getServices().voice.setSessionBookScope(activeSid, {
          bookScope: resolvedScope,
          scopedBookId: cleanBookId,
          scopedChapterId: cleanChapterId,
          ...(resolvedScope === 'section_only'
            ? { scopedCardId: cleanCardId }
            : {}),
        });
      }
    },

    shuffleDialogueScenario(book) {
      cancelScenarioRequest();
      const state = get();
      const targetBookId =
        book?.id?.trim() ||
        state.voiceBookId?.trim() ||
        state.lastScopedBookTarget?.bookId?.trim() ||
        null;
      const shelfBook = targetBookId ? get().getBookById(targetBookId) : null;
      const resolvedCategoryId =
        book?.categoryId?.trim() ||
        shelfBook?.categoryId?.trim() ||
        state.lastScopedBookTarget?.categoryId?.trim() ||
        (targetBookId ? state.bookCategoriesByBookId[targetBookId]?.trim() : '') ||
        undefined;
      const scenarioBook = book
        ? {
            ...book,
            ...(resolvedCategoryId ? { categoryId: resolvedCategoryId } : {}),
            userInterests: state.userInterests,
          }
        : {
            title:
              state.voiceBookTitle?.trim() ||
              state.lastScopedBookTarget?.bookTitle?.trim() ||
              shelfBook?.title ||
              '沟通练习',
            dimension: shelfBook?.dimension ?? 'empathy',
            chapterTitle:
              state.voiceChapterTitle?.trim() ||
              state.lastScopedBookTarget?.chapterTitle?.trim() ||
              undefined,
            ...(resolvedCategoryId ? { categoryId: resolvedCategoryId } : {}),
            userInterests: state.userInterests,
          };
      const targetChapterId =
        state.voiceChapterId?.trim() ||
        state.lastScopedBookTarget?.chapterId?.trim() ||
        null;
      const targetCardId =
        state.lastScopedBookTarget?.cardId?.trim() ||
        state.selectedKnowledgeId?.trim() ||
        null;
      const cachedChapterScenarios = getCachedChapterScenariosForTarget(
        state.chapterScenariosCache,
        targetBookId,
        targetChapterId,
        targetCardId
      );
      const currentScenarioId = state.activeDialogueScenario?.id ?? null;
      let next: DialogueScenarioTemplate | null = null;
      if (cachedChapterScenarios.length > 0) {
        const recentSet = new Set(state.recentDialogueScenarioIds);
        const unseenCached = cachedChapterScenarios.find(
          (sc) => sc.id !== currentScenarioId && !recentSet.has(sc.id)
        );
        if (unseenCached) {
          next = unseenCached;
        } else if (cachedChapterScenarios.length >= 2) {
          const otherCached = cachedChapterScenarios.filter(
            (sc) => sc.id !== currentScenarioId
          );
          if (otherCached.length > 0) {
            otherCached.sort(
              (a, b) =>
                state.recentDialogueScenarioIds.indexOf(a.id) -
                state.recentDialogueScenarioIds.indexOf(b.id)
            );
            next = otherCached[0]!;
          }
        } else if (
          cachedChapterScenarios.length === 1 &&
          cachedChapterScenarios[0]!.id !== currentScenarioId
        ) {
          next = cachedChapterScenarios[0]!;
        }
      }
      if (!next) {
        next = pickNextScenarioForBook(
          { ...scenarioBook, source: shelfBook?.source },
          state.recentDialogueScenarioIds,
          currentScenarioId
        );
      }
      // 严禁修改 voiceBookId / lastScopedBookTarget：换场景绝不换书
      set((cur) => ({
        activeDialogueScenario: next,
        recentDialogueScenarioIds: [
          ...cur.recentDialogueScenarioIds.filter((id) => id !== next.id),
          next.id,
        ].slice(-20),
      }));
      return next;
    },

    selectDialogueScenario(scenario) {
      cancelScenarioRequest();
      set((cur) => ({
        activeDialogueScenario: scenario,
        recentDialogueScenarioIds: [
          ...cur.recentDialogueScenarioIds.filter((id) => id !== scenario.id),
          scenario.id,
        ].slice(-20),
      }));
    },

    async switchVoiceMode(nextMode, options) {
      const stateBefore = get();
      const sessionId = stateBefore.activeVoiceSessionId;
      const modeLabel =
        nextMode === 'doc_quiz'
          ? '文档抽查'
          : nextMode === 'kb_rag'
            ? '全库军师'
            : '口语对练';

      if (!sessionId || !activeVoiceHandle) {
        const nextLoadedIds =
          nextMode === 'free_talk'
            ? []
            : options?.loadedKnowledgeIds !== undefined
              ? [...options.loadedKnowledgeIds]
              : nextMode === 'doc_quiz' && stateBefore.selectedKnowledgeId
                ? [stateBefore.selectedKnowledgeId]
                : stateBefore.voiceLoadedKnowledgeIds;
        const shouldClearBookContext = nextMode !== 'doc_quiz';
        set({
          voiceMode: nextMode,
          voiceLoadedKnowledgeIds: nextLoadedIds,
          ...(shouldClearBookContext
            ? {
                voiceBookId: null,
                voiceBookTitle: null,
                voiceChapterId: null,
                voiceChapterTitle: null,
                voiceBookScope: 'all' as VoiceBookScope,
                voiceOpeningPrompt: null,
              }
            : {}),
        });
        return null;
      }

      if (!stateBefore.voiceScreenFocused) {
        return null;
      }

      const mySwitchSeq = ++voiceModeSwitchSeq;
      const originToken = voiceStartToken;
      const originEpoch = datasetEpoch;
      const originHandle = activeVoiceHandle;

      const isSwitchStillValidBeforeFinish = (): boolean =>
        get().voiceScreenFocused &&
        voiceModeSwitchSeq === mySwitchSeq &&
        voiceStartToken === originToken &&
        datasetEpoch === originEpoch &&
        activeVoiceHandle === originHandle &&
        get().activeVoiceSessionId === sessionId;

      // 切换模式前主动取消任何挂起的 turnComplete 等待器与在途提交态，避免卡死
      settlePendingTurnAudio({ allowFallback: false });
      pendingOutgoingAudioMeta = null;
      set({ voiceSubmitting: false });

      const targetLoadedIds =
        nextMode === 'free_talk'
          ? []
          : options?.loadedKnowledgeIds !== undefined
            ? [...options.loadedKnowledgeIds]
            : nextMode === 'doc_quiz'
              ? stateBefore.selectedKnowledgeId
                ? [stateBefore.selectedKnowledgeId]
                : stateBefore.voiceLoadedKnowledgeIds
              : [];

      try {
        const res = await getServices().voice.switchVoiceMode({
          sessionId,
          nextMode,
          loadedKnowledgeIds: targetLoadedIds,
          topicId: stateBefore.voiceTopicId,
          enableLiveCoachingTips: stateBefore.voiceLiveCoachingEnabled,
          handle: originHandle ?? undefined,
        });

        // 严格防竞态：模式切换等待期间若已离页、触发 1006 断线或恢复备份，立刻退出（0 新建连、0 重开麦）
        if (!isSwitchStillValidBeforeFinish()) {
          return null;
        }

        if (res.contextUpdated) {
          const shouldClearBookContext = res.voiceMode !== 'doc_quiz';
          if (shouldClearBookContext) {
            getServices().voice.setSessionBookScope(sessionId, {
              bookScope: 'all',
              scopedBookId: null,
              scopedChapterId: null,
            });
          }
          set((state) => ({
            voiceMode: res.voiceMode,
            voiceLoadedKnowledgeIds: res.session.loadedKnowledgeIds,
            ...(shouldClearBookContext
              ? {
                  voiceBookId: null,
                  voiceBookTitle: null,
                  voiceChapterId: null,
                  voiceChapterTitle: null,
                  voiceBookScope: 'all' as VoiceBookScope,
                  voiceOpeningPrompt: null,
                }
              : {}),
            voiceSubmitting: false,
            voiceError: null,
            voiceErrorMessage: null,
            ...(state.activeVoiceSessionId === sessionId &&
            (state.voiceStatus === 'speaking' || state.voiceStatus === 'error')
              ? { voiceStatus: 'listening' }
              : {}),
          }));
          pushToast(`已切换语音模式：${modeLabel}`, 'info');
          return res;
        }

        // 不支持热切换上下文的通道（如 Gemini Live）：干净收束旧会话并以新模式启动新会话
        const prevTransport = stateBefore.voiceTransport ?? undefined;
        const prevMicActive = stateBefore.voiceMicActive;
        const prevTopicId = get().voiceTopicId;
        const prevLiveCoaching = get().voiceLiveCoachingEnabled;
        const prevIsDemo = stateBefore.voiceIsDemo;

        await get().finishVoiceSession({ preferOfflineReview: true });

        // finishVoiceSession 期间若离页、触发 1006 断线或产生更新模式切换，绝不再重建连接或开麦！
        if (
          !get().voiceScreenFocused ||
          voiceModeSwitchSeq !== mySwitchSeq ||
          datasetEpoch !== originEpoch
        ) {
          return null;
        }

        await startVoiceSessionInternal({
          voiceMode: nextMode,
          loadedKnowledgeIds: res.session.loadedKnowledgeIds,
          transport: prevTransport,
          topicId: prevTopicId,
          enableLiveCoachingTips: prevLiveCoaching,
          enableMicrophone:
            prevMicActive &&
            isRealtimeVoiceTransport(prevTransport) &&
            get().voiceScreenFocused &&
            !get().voiceCapturePaused,
          isDemo: prevIsDemo,
        });

        if (
          !get().voiceScreenFocused ||
          voiceModeSwitchSeq !== mySwitchSeq ||
          datasetEpoch !== originEpoch
        ) {
          return null;
        }

        pushToast(`已切换至「${modeLabel}」并重新连接语音会话`, 'info');
        return res;
      } catch (err) {
        if (
          !get().voiceScreenFocused ||
          voiceModeSwitchSeq !== mySwitchSeq ||
          datasetEpoch !== originEpoch
        ) {
          return null;
        }
        pushToast(extractErrorMessage(err), 'error');
        throw err;
      }
    },

    setVoiceTopicId(topicId) {
      const mySettingsSeq = ++voiceSettingsSeq;
      set({ voiceTopicId: topicId });
      const sessionId = get().activeVoiceSessionId;
      const handle = activeVoiceHandle;
      if (!sessionId || !handle) {
        return;
      }
      const syncEpoch = datasetEpoch;
      const syncTask = pendingVoiceSettingsSync
        .catch(() => undefined)
        .then(async () => {
          const cur = get();
          if (
            syncEpoch !== datasetEpoch ||
            cur.activeVoiceSessionId !== sessionId ||
            activeVoiceHandle !== handle
          ) {
            return;
          }
          // 若已有更新的设置序号排队在后，让最新序号直接提交最新 topicId，避免冗余旧值覆盖
          if (mySettingsSeq < voiceSettingsSeq) {
            return;
          }
          try {
            const appliedTopic = cur.voiceTopicId;
            const appliedSeq = voiceSettingsSeq;
            await getServices().voice.updateVoiceSessionSettings(sessionId, {
              topicId: appliedTopic,
              enableLiveCoachingTips: cur.voiceLiveCoachingEnabled,
              handle,
            });
            if (
              syncEpoch === datasetEpoch &&
              get().activeVoiceSessionId === sessionId &&
              activeVoiceHandle === handle
            ) {
              syncedVoiceSettingsSessionId = sessionId;
              syncedVoiceSettingsSeq = Math.max(
                syncedVoiceSettingsSeq,
                appliedSeq
              );
              syncedVoiceTopicId = appliedTopic;
            }
          } catch {
            // ignore sync errors if session closed
          }
        });
      pendingVoiceSettingsSync = syncTask;
      return syncTask;
    },

    setVoiceLiveCoachingEnabled(enabled) {
      const mySettingsSeq = ++voiceSettingsSeq;
      set({ voiceLiveCoachingEnabled: enabled });
      const sessionId = get().activeVoiceSessionId;
      const handle = activeVoiceHandle;
      if (!sessionId || !handle) {
        return;
      }
      const syncEpoch = datasetEpoch;
      const syncTask = pendingVoiceSettingsSync
        .catch(() => undefined)
        .then(async () => {
          const cur = get();
          if (
            syncEpoch !== datasetEpoch ||
            cur.activeVoiceSessionId !== sessionId ||
            activeVoiceHandle !== handle
          ) {
            return;
          }
          if (mySettingsSeq < voiceSettingsSeq) {
            return;
          }
          try {
            const appliedTopic = cur.voiceTopicId;
            const appliedSeq = voiceSettingsSeq;
            await getServices().voice.updateVoiceSessionSettings(sessionId, {
              topicId: appliedTopic,
              enableLiveCoachingTips: cur.voiceLiveCoachingEnabled,
              handle,
            });
            if (
              syncEpoch === datasetEpoch &&
              get().activeVoiceSessionId === sessionId &&
              activeVoiceHandle === handle
            ) {
              syncedVoiceSettingsSessionId = sessionId;
              syncedVoiceSettingsSeq = Math.max(
                syncedVoiceSettingsSeq,
                appliedSeq
              );
              syncedVoiceTopicId = appliedTopic;
            }
          } catch {
            // ignore sync errors if session closed
          }
        });
      pendingVoiceSettingsSync = syncTask;
      return syncTask;
    },

    async startVoiceSession(options) {
      if (!get().voiceScreenFocused || get().voiceQuietTextMode) {
        return;
      }
      await startVoiceSessionInternal(options);
    },

    async startBookChapterVoicePractice(input) {
      if (!get().voiceScreenFocused || get().voiceQuietTextMode) {
        return;
      }
      const cleanBookId = input.bookId.trim();
      const cleanCardId = input.cardId?.trim() || null;
      const cleanFocusId = input.focusKnowledgeId?.trim() || cleanCardId;
      const cleanChapterId = input.chapterId?.trim() || null;

      const shelfBook = cleanBookId ? get().getBookById(cleanBookId) : null;
      const matchedChapter = shelfBook
        ? (cleanChapterId
            ? shelfBook.chapters.find((ch) => ch.chapterId === cleanChapterId)
            : cleanFocusId
              ? shelfBook.chapters.find((ch) =>
                  ch.cards.some((c) => c.id === cleanFocusId)
                )
              : null) ?? shelfBook.chapters[0] ?? null
        : null;

      const candidateIds: string[] = [];
      if (cleanFocusId) {
        candidateIds.push(cleanFocusId);
      }
      if (input.loadedKnowledgeIds && input.loadedKnowledgeIds.length > 0) {
        for (const id of input.loadedKnowledgeIds) {
          const trimmed = id.trim();
          if (trimmed && !candidateIds.includes(trimmed)) {
            candidateIds.push(trimmed);
          }
        }
      } else if (matchedChapter) {
        for (const card of matchedChapter.cards) {
          if (!candidateIds.includes(card.id)) {
            candidateIds.push(card.id);
          }
        }
      }

      if (cleanFocusId) {
        set({ selectedKnowledgeId: cleanFocusId });
      }

      await startVoiceSessionInternal({
        voiceMode: input.voiceMode ?? 'doc_quiz',
        loadedKnowledgeIds: candidateIds,
        cardId: cleanCardId ?? cleanFocusId,
        focusKnowledgeId: cleanFocusId,
        bookId: cleanBookId || null,
        bookTitle:
          input.bookTitle !== undefined
            ? input.bookTitle
            : (shelfBook?.title ?? null),
        chapterId:
          cleanChapterId ?? matchedChapter?.chapterId ?? null,
        chapterTitle:
          input.chapterTitle !== undefined
            ? input.chapterTitle
            : (matchedChapter?.chapterTitle ?? null),
        bookScope: input.bookScope ?? 'book_only',
        boundPassage: input.boundPassage,
        scenarioRole: input.scenarioRole,
        scenarioPrompt: input.scenarioPrompt,
        transport: input.transport,
        topicId: input.topicId,
        enableLiveCoachingTips: input.enableLiveCoachingTips,
        enableMicrophone: input.enableMicrophone,
        isDemo: input.isDemo,
      });
    },

    sendVoiceAudioChunk(pcm16Base64, mimeType) {
      const cur = get();
      if (
        !activeVoiceHandle ||
        !cur.voiceScreenFocused ||
        cur.voiceQuietTextMode ||
        cur.viewingHistoryVoiceSession !== null ||
        cur.voiceMuted ||
        cur.voiceCapturePaused
      ) {
        return;
      }
      if (
        isRealtimeVoiceTransport(activeVoiceHandle.transport) &&
        pcm16Base64.trim().length > 0
      ) {
        if (
          liveUserPcmChunks.length === 0 &&
          expectedAssistantTurnSeq === null &&
          (activeLiveTurnRole === 'assistant' ||
            (activeAssistantTurnSeq !== null &&
              cur.voiceTranscript.some((e) => e.role === 'assistant')))
        ) {
          beginNewUserTurnEpoch(cur.activeVoiceSessionId);
        }
        liveMeter.feed('mic', pcm16Base64);
        if (cur.voicePreferences.saveCallAudio !== false) rememberPcm(liveUserPcmChunks, pcm16Base64);
      }
      activeVoiceHandle.sendAudioChunk(pcm16Base64, mimeType);
    },

    async sendVoiceText(text, optionalAudioMeta, options) {
      const cleaned = text.trim();
      // 严禁对空字符串代填假发言
      if (!cleaned) return null;
      if (!get().voiceScreenFocused) return null;

      // 捕获发起时刻的会话标识、连接句柄、连接 token 与数据集纪元，防止跨会话串写
      const originSessionId = get().activeVoiceSessionId;
      const originHandle = activeVoiceHandle;
      const originToken = voiceStartToken;
      const originDatasetEpoch = datasetEpoch;

      if (!originHandle || !originSessionId) {
        pushToast('请先开启语音会话后再发送内容', 'warning');
        return null;
      }

      // v5.4/v5.5 说话/发消息即零延迟打断正在播报的本地 TTS、全程回听与实时扬声器音频，并统一清空播放态
      stopAllCoachAndReplayAudio();

      // 隐私硬熔断：若当前目标已锁定仅本机离线（或任一目标卡/章节/选段为 localOnly），严禁向任何非 device_speech 在线通道发送消息
      if (
        originHandle.transport !== 'device_speech' &&
        isCurrentTargetLocalOnlyForActiveVoice()
      ) {
        pushToast(LOCAL_ONLY_FORCED_OFFLINE_TOAST, 'warning');
        return null;
      }

      const isOriginStillCurrent = (): boolean =>
        get().voiceScreenFocused &&
        activeVoiceHandle === originHandle &&
        get().activeVoiceSessionId === originSessionId &&
        voiceStartToken === originToken &&
        datasetEpoch === originDatasetEpoch;

      const synced = await ensureLatestVoiceSettingsSynced(
        originSessionId,
        originHandle,
        originDatasetEpoch
      );

      // await 恢复后强制复查：只要已离页、切换会话、已结束、已恢复备份或目标变为 localOnly，立刻中止
      if (!synced || !isOriginStillCurrent()) {
        return null;
      }
      if (
        originHandle.transport !== 'device_speech' &&
        isCurrentTargetLocalOnlyForActiveVoice()
      ) {
        pushToast(LOCAL_ONLY_FORCED_OFFLINE_TOAST, 'warning');
        return null;
      }

      // v5.5 P0-1 & v5.3 P0-B-3：在线发送前实时核验落盘隐私授权（跨标签撤权）与曾发送卡片撤权状态
      if (originHandle.transport !== 'device_speech') {
        const userNoteStillAuthorized =
          await ensureOnlineUserNotePrivacyNotRevoked(originSessionId);
        if (!userNoteStillAuthorized || !isOriginStillCurrent()) {
          return null;
        }
        const privacyGuardResult = await enforceSessionSentCardsPrivacyGuard({
          reason: '检测到知识卡已撤回联网权限，已阻断在线发送以防历史重传',
          checkRepoDirectly: true,
        });
        if (privacyGuardResult === 'invalidated' || !isOriginStillCurrent()) {
          return null;
        }
      }

      // 开启全新发言轮次世代并期望独立 assistantTurnSeq，彻底避免后续早到音频错挂上一轮
      beginNewUserTurnEpoch(originSessionId);

      const rawPendingClip = get().pendingVoiceClip;
      const pendingClipBelongsToOrigin =
        Boolean(rawPendingClip) &&
        (!pendingVoiceClipOwner ||
          (pendingVoiceClipOwner.sessionId === originSessionId &&
            pendingVoiceClipOwner.epoch === originDatasetEpoch));
      const pendingClip = pendingClipBelongsToOrigin ? rawPendingClip : null;
      const effectiveAudioMeta: VoiceTranscriptAudioMeta | null =
        optionalAudioMeta ??
        (pendingClip
          ? {
              audioUri: pendingClip.audioUri,
              audioDurationSec: pendingClip.durationSec,
              audioMimeType: pendingClip.mimeType,
            }
          : null);

      // v5.5 P1-2：绝不在请求发出前提前清空 pendingVoiceClip！
      // 仅记录匹配的草稿 audioUri，待本次发送成功拿到非空回复且无 voiceError 后再原子清理，
      // 遇 503/断网/失败完整保留原声草稿供用户点击「重试发送原声」。
      const consumedClipAudioUriToClearOnSuccess =
        pendingClip &&
        (!optionalAudioMeta ||
          (effectiveAudioMeta?.audioUri &&
            pendingClip.audioUri === effectiveAudioMeta.audioUri))
          ? pendingClip.audioUri
          : null;

      const clearConsumedPendingClipOnSuccess = (): void => {
        if (!consumedClipAudioUriToClearOnSuccess) return;
        const currentClip = get().pendingVoiceClip;
        if (
          currentClip &&
          currentClip.audioUri === consumedClipAudioUriToClearOnSuccess
        ) {
          clearPendingVoiceClipOwner();
          if (get().playingAudioKey === 'pending-clip') {
            voiceClipRecorder.stopAudioPlayback();
            set({ pendingVoiceClip: null, playingAudioKey: null });
          } else {
            set({ pendingVoiceClip: null });
          }
        }
      };

      const prevLen = get().voiceTranscript.length;
      const turnId = allocateVoiceTurnId(originSessionId);
      pendingSendTurnId = turnId;
      activeVoiceTurnId = turnId;
      pendingOutgoingAudioMeta = effectiveAudioMeta;
      set((state) => ({
        voiceSubmitting: true,
        voiceError: null,
        voiceErrorMessage: null,
        ...(state.voiceStatus === 'error' ? { voiceStatus: 'listening' } : {}),
      }));

      const effectiveTransport =
        originHandle.transport ?? get().voiceTransport ?? 'device_speech';
      let hasAssistantReplyForTurn = false;
      let sendAbortedOrFailed = false;
      let liveTurnEnqueued = false;

      const removeLiveTurnFromQueue = (): void => {
        if (!liveTurnEnqueued) return;
        const idx = pendingLiveTurnQueue.findIndex(
          (item) => item.turnId === turnId && item.sessionId === originSessionId
        );
        if (idx >= 0) {
          pendingLiveTurnQueue.splice(idx, 1);
        }
        liveTurnEnqueued = false;
      };

      try {
        // v5.1/v5.2/v5.3 先检索后回复：先执行 resolveTurnGrounding 获取本轮真实 groundingSnapshot，
        // 并在检索返回后复核范围/上下文版本变化（all -> section_only 在途缩范围必须重算与二次归属过滤），
        // 在线通道核验 getActiveSystemInstruction 仅把真实发送的允许外发摘录标 sentToModel: true！
        const isOffline = effectiveTransport === 'device_speech';
        let precomputedGrounding: TurnGroundingSnapshot | null = null;
        let wireTextToSend = cleaned;
        let sentCitationsToModel = false;
        let allowedOnlineCitations: TurnGroundingCitation[] = [];
        let sentCardIdsForThisTurn: string[] = [];
        let sentCitationsForFingerprint: TurnGroundingCitation[] = [];

        const isCitationWithinCurrentScope = (
          citation: TurnGroundingCitation,
          scopeState: {
            bookScope: VoiceBookScope;
            scopedBookId: string | null;
            scopedChapterId: string | null;
            scopedCardId: string | null;
          }
        ): boolean => {
          const allItems =
            allKnowledgeItemsSnapshot.length > 0
              ? allKnowledgeItemsSnapshot
              : get().knowledgeItems;
          const card = allItems.find((it) => it.id === citation.cardId.trim());
          if (card?.localOnly === true) {
            return false;
          }
          if (scopeState.bookScope === 'all') {
            return true;
          }
          const targetBookId = scopeState.scopedBookId?.trim() || null;
          if (!targetBookId) {
            return false;
          }
          const cardBookId = card ? shelfGroupId(card) : citation.bookId?.trim();
          if (cardBookId !== targetBookId) {
            return false;
          }
          if (scopeState.bookScope === 'section_only') {
            const targetCardId = scopeState.scopedCardId?.trim() || null;
            if (targetCardId) {
              return citation.cardId.trim() === targetCardId;
            }
            const targetChapterId = scopeState.scopedChapterId?.trim() || null;
            if (targetChapterId && card?.chapterId) {
              return card.chapterId.trim() === targetChapterId;
            }
          }
          return true;
        };

        try {
          let resolvedGrounding: TurnGroundingSnapshot | null = null;
          let latestScopeSnapshot: {
            bookScope: VoiceBookScope;
            scopedBookId: string | null;
            scopedChapterId: string | null;
            scopedCardId: string | null;
            boundPassage: BoundPracticePassage | null;
          } | null = null;

          for (let attempt = 0; attempt < 3; attempt += 1) {
            const stateBeforeTurn = get();
            const originScope = stateBeforeTurn.voiceBookScope;
            const originContextVersion = voiceContextVersion;
            const scopedBookId = stateBeforeTurn.voiceBookId;
            const scopedChapterId = stateBeforeTurn.voiceChapterId;
            const scopedCardId =
              stateBeforeTurn.lastScopedBookTarget?.cardId ??
              stateBeforeTurn.selectedKnowledgeId ??
              null;
            const boundPassage = resolveValidBoundPassage(null, scopedBookId);
            latestScopeSnapshot = {
              bookScope: originScope,
              scopedBookId,
              scopedChapterId,
              scopedCardId,
              boundPassage,
            };

            resolvedGrounding = await getServices().voice.resolveTurnGrounding({
              sessionId: originSessionId,
              userUtterance: cleaned,
              bookScope: originScope,
              scopedBookId,
              scopedChapterId,
              scopedCardId,
              boundPassage,
              isOffline,
              ...(options?.forceAskBookQuestion !== undefined
                ? { forceAskBookQuestion: options.forceAskBookQuestion }
                : {}),
            });
            await pendingVoiceSettingsSync.catch(() => undefined);
            if (!isOriginStillCurrent()) {
              sendAbortedOrFailed = true;
              return null;
            }
            const stateAfterResolve = get();
            if (
              stateAfterResolve.voiceBookScope === originScope &&
              voiceContextVersion === originContextVersion
            ) {
              break;
            }
          }

          if (resolvedGrounding && latestScopeSnapshot) {
            if (isOffline) {
              precomputedGrounding = {
                ...resolvedGrounding,
                sentToModel: false,
                evidenceKind:
                  resolvedGrounding.status === 'grounded'
                    ? 'local_offline'
                    : (resolvedGrounding.evidenceKind ??
                        resolvedGrounding.status),
              };
            } else {
              const latestState = get();
              const finalScopeCheck = {
                bookScope: latestState.voiceBookScope,
                scopedBookId: latestState.voiceBookId,
                scopedChapterId: latestState.voiceChapterId,
                scopedCardId:
                  latestState.lastScopedBookTarget?.cardId ??
                  latestState.selectedKnowledgeId ??
                  null,
              };
              allowedOnlineCitations = filterAllowedOnlineCitations(
                resolvedGrounding.citations
              ).filter((c) => isCitationWithinCurrentScope(c, finalScopeCheck));

              // v5.5 P1-2：拼接 wireTextToSend 前，将本轮新检索到的引用 cardId 全部纳入直查数据库撤权核验！
              if (allowedOnlineCitations.length > 0) {
                const freshGuardResult =
                  await enforceSessionSentCardsPrivacyGuard({
                    reason:
                      '检测到本轮检索命中的知识卡已撤回联网权限，已阻断在线外发',
                    checkRepoDirectly: true,
                    extraCardIds: allowedOnlineCitations.map((c) => c.cardId),
                  });
                if (
                  freshGuardResult === 'invalidated' ||
                  !isOriginStillCurrent()
                ) {
                  sendAbortedOrFailed = true;
                  return null;
                }
                // 直查后二次剔除所有已在库中变为 localOnly 的卡片
                allowedOnlineCitations = filterAllowedOnlineCitations(
                  allowedOnlineCitations
                ).filter((c) => isCitationWithinCurrentScope(c, finalScopeCheck));
              }

              if (
                resolvedGrounding.status === 'grounded' &&
                allowedOnlineCitations.length > 0 &&
                !isCurrentTargetLocalOnlyForActiveVoice()
              ) {
                // v5.3 P1-B-1 & v5.5 P1-2：核验精确摘录三段指纹（开头32+中段24+末尾32）是否已注入系统指令或本会话已发送集合，
                // 杜绝同前缀 32 字但后半段不同的 A 摘要与 B 原文误判为已发送！
                const activeInstruction =
                  getServices().voice.getActiveSystemInstruction(
                    originSessionId
                  );
                const alreadyInSystemCitations: TurnGroundingCitation[] = [];
                const uninjectedCitations: TurnGroundingCitation[] = [];
                for (const citation of allowedOnlineCitations) {
                  if (
                    isCitationExcerptInInstruction(
                      citation,
                      activeInstruction,
                      originSessionId
                    )
                  ) {
                    alreadyInSystemCitations.push(citation);
                  } else {
                    uninjectedCitations.push(citation);
                  }
                }
                const sentViaWireCitations = uninjectedCitations.slice(0, 3);
                if (sentViaWireCitations.length > 0) {
                  wireTextToSend = buildGroundingWirePayload(
                    cleaned,
                    sentViaWireCitations
                  );
                }
                const trulySentCitations = mergeTurnCitationsUnique(
                  alreadyInSystemCitations,
                  sentViaWireCitations
                );
                if (trulySentCitations.length > 0) {
                  sentCitationsToModel = true;
                  sentCitationsForFingerprint = sentViaWireCitations;
                  sentCardIdsForThisTurn = trulySentCitations.map(
                    (c) => c.cardId
                  );
                  if (latestScopeSnapshot.boundPassage?.cardId) {
                    sentCardIdsForThisTurn.push(
                      latestScopeSnapshot.boundPassage.cardId
                    );
                  }
                  precomputedGrounding = {
                    ...resolvedGrounding,
                    citations: trulySentCitations,
                    evidenceKind: 'model_context',
                    sentToModel: true,
                  };
                } else {
                  precomputedGrounding = {
                    ...resolvedGrounding,
                    status: 'scenario_only',
                    citations: [],
                    evidenceKind: 'scenario_only',
                    sentToModel: false,
                  };
                }
              } else if (
                resolvedGrounding.status === 'not_found_in_scope' ||
                (resolvedGrounding.status === 'grounded' &&
                  allowedOnlineCitations.length === 0 &&
                  finalScopeCheck.bookScope !== 'all')
              ) {
                precomputedGrounding = {
                  ...resolvedGrounding,
                  status: 'not_found_in_scope',
                  scope: finalScopeCheck.bookScope,
                  citations: [],
                  evidenceKind: 'not_found_in_scope',
                  sentToModel: false,
                };
              } else {
                // 在线通道未带入任何卡片依据时，诚实标记 sentToModel: false（待模型若调用工具则自动升级为 tool_retrieved）
                precomputedGrounding = {
                  ...resolvedGrounding,
                  status: 'scenario_only',
                  citations: [],
                  evidenceKind: 'scenario_only',
                  sentToModel: false,
                };
              }
            }
          }
        } catch {
          precomputedGrounding = null;
        }

        if (!isOriginStillCurrent()) {
          sendAbortedOrFailed = true;
          return null;
        }
        // 真正外发前最后一次隐私核验：目标变为 localOnly 或落盘隐私撤权绝不外发
        if (originHandle.transport !== 'device_speech') {
          if (isCurrentTargetLocalOnlyForActiveVoice()) {
            sendAbortedOrFailed = true;
            pushToast(LOCAL_ONLY_FORCED_OFFLINE_TOAST, 'warning');
            return null;
          }
          const finalUserNoteAllowed =
            await ensureOnlineUserNotePrivacyNotRevoked(originSessionId);
          if (!finalUserNoteAllowed || !isOriginStillCurrent()) {
            sendAbortedOrFailed = true;
            return null;
          }
        }

        if (
          originHandle.transport !== 'device_speech' &&
          sentCardIdsForThisTurn.length > 0
        ) {
          recordSessionSentCardIds(originSessionId, sentCardIdsForThisTurn);
          if (sentCitationsForFingerprint.length > 0) {
            recordSessionSentCardExcerpts(
              originSessionId,
              sentCitationsForFingerprint
            );
          }
        }

        pendingSendTurnGrounding = precomputedGrounding
          ? {
              turnId,
              sessionId: originSessionId,
              snapshot: precomputedGrounding,
            }
          : null;

        if (isRealtimeVoiceTransport(effectiveTransport)) {
          pendingLiveTurnQueue.push({
            turnId,
            sessionId: originSessionId,
            snapshot: precomputedGrounding,
          });
          liveTurnEnqueued = true;
        }

        const finalizeAssistantGrounding = async (
          latestAssistantIdx: number
        ): Promise<void> => {
          if (latestAssistantIdx < 0) return;
          const toolCits = resolveToolCitationsForTurn(originSessionId, turnId);
          if (toolCits.length > 0) {
            const boundPassageText =
              resolveValidBoundPassage(null, get().voiceBookId)?.passage?.trim() ||
              null;
            applyTurnGroundingToAssistantIndex({
              assistantEntryIndex: latestAssistantIdx,
              snapshot: buildToolRetrievedSnapshot(
                toolCits,
                get().voiceBookScope,
                boundPassageText
              ),
              turnId,
            });
            return;
          }
          if (precomputedGrounding) {
            applyTurnGroundingToAssistantIndex({
              assistantEntryIndex: latestAssistantIdx,
              snapshot: precomputedGrounding,
              turnId,
            });
          } else {
            await attachTurnGroundingToSessionTurn({
              sessionId: originSessionId,
              userUtterance: cleaned,
              assistantEntryIndex: latestAssistantIdx,
              capturedEpoch: originDatasetEpoch,
              capturedToken: originToken,
              turnId,
              sentCitationsToModel: isOffline ? undefined : sentCitationsToModel,
            });
          }
        };

        if (typeof originHandle.sendTextTurn === 'function') {
          if (isOffline && options?.forceAskBookQuestion !== undefined) {
            await originHandle.sendTextTurn(cleaned, {
              forceAskBookQuestion: options.forceAskBookQuestion,
            });
          } else {
            await originHandle.sendTextTurn(isOffline ? cleaned : wireTextToSend);
          }
          if (!isOriginStillCurrent()) {
            sendAbortedOrFailed = true;
            removeLiveTurnFromQueue();
            return null;
          }
          const curTranscript = get().voiceTranscript;
          let latestAssistantIdx = -1;
          for (let i = curTranscript.length - 1; i >= prevLen; i -= 1) {
            if (curTranscript[i]?.role === 'assistant') {
              latestAssistantIdx = i;
              break;
            }
          }
          hasAssistantReplyForTurn = latestAssistantIdx >= 0;
          await finalizeAssistantGrounding(latestAssistantIdx);
          const latestAssistant =
            latestAssistantIdx >= 0
              ? get().voiceTranscript[latestAssistantIdx]
              : undefined;
          const replyText = latestAssistant?.text ?? null;
          const hasErrorAfterSend = Boolean(
            get().voiceError || get().voiceStatus === 'error'
          );
          // 同步通道（turn_audio / device_speech）必须拿到非空回复且无错误才清理草稿；
          // Gemini Live 为异步回包（sendTextTurn 返回时尚无助手消息），无报错即视为已发出并清理草稿。
          if (
            !hasErrorAfterSend &&
            ((replyText && replyText.trim().length > 0) ||
              isRealtimeVoiceTransport(effectiveTransport))
          ) {
            clearConsumedPendingClipOnSuccess();
          }
          return replyText;
        }

        if (typeof originHandle.submitSpokenText === 'function') {
          const reply = await originHandle.submitSpokenText(
            cleaned,
            options?.forceAskBookQuestion !== undefined
              ? { forceAskBookQuestion: options.forceAskBookQuestion }
              : undefined
          );
          if (!isOriginStillCurrent()) {
            sendAbortedOrFailed = true;
            return null;
          }
          const curTranscript = get().voiceTranscript;
          let latestAssistantIdx = -1;
          for (let i = curTranscript.length - 1; i >= prevLen; i -= 1) {
            if (curTranscript[i]?.role === 'assistant') {
              latestAssistantIdx = i;
              break;
            }
          }
          hasAssistantReplyForTurn = latestAssistantIdx >= 0;
          await finalizeAssistantGrounding(latestAssistantIdx);
          if (
            !get().voiceError &&
            get().voiceStatus !== 'error' &&
            reply &&
            reply.trim().length > 0
          ) {
            clearConsumedPendingClipOnSuccess();
          }
          return reply;
        }

        sendAbortedOrFailed = true;
        removeLiveTurnFromQueue();
        pushToast('当前语音通道暂不支持文字直发', 'warning');
        return null;
      } catch (err) {
        sendAbortedOrFailed = true;
        removeLiveTurnFromQueue();
        throw err;
      } finally {
        // v5.3 P1-B-4 & v5.5 P1-2：Gemini Live 异步回包（sendTextTurn 返回时尚未收到助手转写）时，
        // 保留 pendingLiveTurnQueue 队项与 pendingSendTurnId / pendingSendTurnGrounding 至 onTurnComplete / onInterrupted / onDisconnect 按 FIFO 消费！
        const keepPendingForLiveAsyncReply =
          isRealtimeVoiceTransport(effectiveTransport) &&
          !hasAssistantReplyForTurn &&
          !sendAbortedOrFailed &&
          isOriginStillCurrent();
        if (!keepPendingForLiveAsyncReply) {
          removeLiveTurnFromQueue();
          if (pendingSendTurnId === turnId) {
            pendingSendTurnId = null;
          }
          if (pendingSendTurnGrounding?.turnId === turnId) {
            pendingSendTurnGrounding = null;
          }
          if (activeVoiceTurnId === turnId) {
            activeVoiceTurnId = null;
          }
        }
        if (pendingOutgoingAudioMeta === effectiveAudioMeta) {
          pendingOutgoingAudioMeta = null;
        }
        if (isOriginStillCurrent()) {
          set({ voiceSubmitting: false });
        }
      }
    },

    async sendVoiceSpokenText(text, optionalAudioMeta, options) {
      return get().sendVoiceText(text, optionalAudioMeta, options);
    },

    async startHoldToSpeak(options) {
      if (!get().voiceScreenFocused || get().voiceQuietTextMode) {
        return false;
      }
      const holdGen = ++latestHoldStartGen;
      // 停止任何正在播放的回放、全程回听、试听或教练语音，统一清空播报态，避免录入扬声器杂音
      stopAllCoachAndReplayAudio();

      const hasActiveSession = Boolean(
        get().activeVoiceSessionId && activeVoiceHandle
      );
      // 仅在无活跃会话时才分配新连接 token；若已有活跃会话，保持当前 voiceStartToken 不变，避免误伤正在同步的设置序号！
      const sessionToken = hasActiveSession
        ? voiceStartToken
        : ++voiceStartToken;
      // 严禁把上一场已结束演示会话的 voiceIsDemo 延续到新的普通练习；仅明确传 isDemo: true 时才进入演示模式
      const isDemoForStart = hasActiveSession
        ? get().voiceIsDemo
        : options?.isDemo === true;
      const targetTransport = hasActiveSession
        ? (get().voiceTransport ?? 'device_speech')
        : resolveEffectiveVoiceTransport(options?.transport, isDemoForStart);

      // Gemini Live：严禁走 skipMicCapture + voiceClipRecorder，直接走唯一连续 WebAudioBridge 16kHz PCM 采集流
      if (isRealtimeVoiceTransport(targetTransport)) {
        if (!hasActiveSession) {
          const targetBookId =
            options?.bookId !== undefined ? options.bookId : get().voiceBookId;
          await startVoiceSessionInternal(
            {
              voiceMode: options?.voiceMode ?? get().voiceMode,
              loadedKnowledgeIds:
                options?.loadedKnowledgeIds ?? get().voiceLoadedKnowledgeIds,
              cardId: options?.cardId ?? null,
              focusKnowledgeId:
                options?.focusKnowledgeId ?? options?.cardId ?? null,
              bookId: targetBookId,
              bookTitle:
                options?.bookTitle !== undefined
                  ? options.bookTitle
                  : get().voiceBookTitle,
              chapterId:
                options?.chapterId !== undefined
                  ? options.chapterId
                  : get().voiceChapterId,
              chapterTitle:
                options?.chapterTitle !== undefined
                  ? options.chapterTitle
                  : get().voiceChapterTitle,
              bookScope:
                options?.bookScope ??
                (options?.bookId ? 'book_only' : targetBookId ? get().voiceBookScope : 'all'),
              boundPassage: options?.boundPassage,
              scenarioRole: options?.scenarioRole,
              scenarioPrompt: options?.scenarioPrompt,
              transport: targetTransport,
              topicId: options?.topicId ?? get().voiceTopicId,
              enableLiveCoachingTips:
                options?.enableLiveCoachingTips ??
                get().voiceLiveCoachingEnabled,
              enableMicrophone: true,
              isDemo: false,
            },
            sessionToken
          );
          if (
            holdGen !== latestHoldStartGen ||
            sessionToken !== voiceStartToken ||
            !get().voiceScreenFocused ||
            get().voiceQuietTextMode ||
            get().voiceCapturePaused
          ) {
            return false;
          }
          return Boolean(
            get().activeVoiceSessionId &&
              activeVoiceHandle &&
              get().voiceStatus !== 'error'
          );
        }

        if (
          !get().voiceMicActive ||
          get().voiceMuted ||
          get().voiceCapturePaused
        ) {
          return await get().enableLiveMic();
        } else if (get().voiceStatus === 'speaking') {
          get().interruptVoice();
        }
        return (
          holdGen === latestHoldStartGen &&
          sessionToken === voiceStartToken &&
          get().voiceScreenFocused &&
          !get().voiceQuietTextMode &&
          !get().voiceCapturePaused &&
          Boolean(get().activeVoiceSessionId && activeVoiceHandle)
        );
      }

      if (!hasActiveSession) {
        const targetBookId =
          options?.bookId !== undefined ? options.bookId : get().voiceBookId;
        await startVoiceSessionInternal(
          {
            voiceMode: options?.voiceMode ?? get().voiceMode,
            loadedKnowledgeIds:
              options?.loadedKnowledgeIds ?? get().voiceLoadedKnowledgeIds,
            cardId: options?.cardId ?? null,
            focusKnowledgeId:
              options?.focusKnowledgeId ?? options?.cardId ?? null,
            bookId: targetBookId,
            bookTitle:
              options?.bookTitle !== undefined
                ? options.bookTitle
                : get().voiceBookTitle,
            chapterId:
              options?.chapterId !== undefined
                ? options.chapterId
                : get().voiceChapterId,
            chapterTitle:
              options?.chapterTitle !== undefined
                ? options.chapterTitle
                : get().voiceChapterTitle,
            bookScope:
              options?.bookScope ??
              (options?.bookId ? 'book_only' : targetBookId ? get().voiceBookScope : 'all'),
            boundPassage: options?.boundPassage,
            scenarioRole: options?.scenarioRole,
            scenarioPrompt: options?.scenarioPrompt,
            transport: options?.transport,
            topicId: options?.topicId ?? get().voiceTopicId,
            enableLiveCoachingTips:
              options?.enableLiveCoachingTips ?? get().voiceLiveCoachingEnabled,
            enableMicrophone: false,
            isDemo: isDemoForStart,
          },
          sessionToken
        );
      }

      // 代际与焦点防竞态：等待建连期间若已离页/切安静文字/取消/结束，立刻中止绝不启动录音
      if (
        holdGen !== latestHoldStartGen ||
        sessionToken !== voiceStartToken ||
        !get().voiceScreenFocused ||
        get().voiceQuietTextMode ||
        get().voiceCapturePaused
      ) {
        return false;
      }

      if (
        !get().activeVoiceSessionId ||
        !activeVoiceHandle ||
        (!hasActiveSession && get().voiceStatus === 'error')
      ) {
        return false;
      }

      // 录音前确保最新话题/纠偏设置已同步至当前会话与 provider
      const preRecordSessionId = get().activeVoiceSessionId!;
      const preRecordHandle = activeVoiceHandle!;
      const preRecordEpoch = datasetEpoch;
      const settingsSynced = await ensureLatestVoiceSettingsSynced(
        preRecordSessionId,
        preRecordHandle,
        preRecordEpoch
      );
      if (
        !settingsSynced ||
        holdGen !== latestHoldStartGen ||
        sessionToken !== voiceStartToken ||
        !get().voiceScreenFocused ||
        get().voiceQuietTextMode ||
        get().voiceCapturePaused
      ) {
        return false;
      }

      // 活跃会话在上一轮发生临时错误（如 TurnAudio 503）后，再次按住说话直接清除错误态并开始新一轮录音
      if (get().voiceStatus === 'error' || get().voiceErrorMessage) {
        set({
          voiceStatus: 'listening',
          voiceError: null,
          voiceErrorMessage: null,
        });
      }

      // 若实际建连结果落到了 gemini_live，同样绝不启动 voiceClipRecorder，改为直接开启连续 WebAudioBridge 采集
      if (isRealtimeVoiceTransport(get().voiceTransport)) {
        const runtime = getRuntime();
        if (!voiceCaptureEnabledForSession && runtime.audioBridge) {
          try {
            const cap = await startContinuousLiveMicCapture(
              runtime,
              activeVoiceHandle,
              get().activeVoiceSessionId!,
              sessionToken
            );
            if (
              cap === 'cancelled' ||
              holdGen !== latestHoldStartGen ||
              sessionToken !== voiceStartToken ||
              !get().voiceScreenFocused ||
              get().voiceQuietTextMode ||
              get().voiceCapturePaused
            ) {
              return false;
            }
            set({
              voiceMicActive: true,
              voiceCapturePaused: false,
              voiceMuted: false,
              voiceStatus: 'listening',
            });
          } catch (micErr) {
            if (
              holdGen !== latestHoldStartGen ||
              sessionToken !== voiceStartToken
            ) {
              return false;
            }
            const msg = extractErrorMessage(micErr);
            set({
              voiceMicActive: false,
              voiceStatus: 'error',
              voiceError: msg,
              voiceErrorMessage: msg,
            });
            pushToast(msg, 'error');
            return false;
          }
        }
        return (
          holdGen === latestHoldStartGen &&
          sessionToken === voiceStartToken &&
          get().voiceScreenFocused
        );
      }

      // 若教练正在播报，先封口助手缓冲再立即打断后进入收音
      try {
        sealAndInterruptActiveVoiceHandle(get().activeVoiceSessionId);
        liveMeter.interrupt();
        getRuntime().audioBridge?.interruptPlayback();
      } catch {
        // ignore
      }

      stopHoldRecordingTimer();
      clearPendingVoiceClipOwner();
      set({
        pendingVoiceClip: null,
        holdInterimTranscript: '',
        holdRecordingSec: 0,
        voiceCapturePaused: false,
        voiceMuted: false,
      });

      const boundSessionId = get().activeVoiceSessionId;
      const boundTransport = get().voiceTransport;
      const boundHandle = activeVoiceHandle;
      if (!boundSessionId || !boundTransport || !boundHandle) {
        return false;
      }

      const holdBinding: HoldRecordingBinding = {
        boundSessionId,
        boundTransport,
        boundHandle,
        boundToken: sessionToken,
        boundHoldGen: holdGen,
        boundEpoch: datasetEpoch,
      };
      activeHoldRecordingBinding = holdBinding;

      const stateForHold = get();
      const requireLocalOnly =
        boundTransport === 'device_speech' ||
        stateForHold.voiceForcedOfflineForLocalOnly ||
        stateForHold.voicePreferences.channel === 'device_speech' ||
        isCurrentTargetLocalOnlyForActiveVoice();

      try {
        await voiceClipRecorder.startHoldRecording({
          language: 'zh-CN',
          requireLocalOnly,
          onInterimTranscript: (interimText) => {
            if (
              holdGen !== latestHoldStartGen ||
              sessionToken !== voiceStartToken ||
              !get().voiceScreenFocused
            ) {
              return;
            }
            set({ holdInterimTranscript: interimText });
          },
          onError: (err) => {
            if (
              holdGen !== latestHoldStartGen ||
              sessionToken !== voiceStartToken
            ) {
              return;
            }
            if (activeHoldRecordingBinding === holdBinding) {
              activeHoldRecordingBinding = null;
            }
            const msg = extractErrorMessage(err);
            stopHoldRecordingTimer();
            set({
              isHoldRecording: false,
              holdRecordingSec: 0,
              holdInterimTranscript: '',
              voiceStatus: 'error',
              voiceError: msg,
              voiceErrorMessage: msg,
            });
            pushToast(msg, 'error');
          },
        });

        // 代际防竞态：等待麦克风授权期间若已离页/取消/结束，或期间已启动更新一轮按住录音：
        // 当已有更新一轮录音开始（latestHoldStartGen !== holdGen）时，严禁调用全局 cancelHoldRecording() 误杀新录音；
        // 底层 voiceClipRecorder 已在自身代际守卫中精确释放过期的那条 stream，此处静默丢弃即可。
        if (
          holdGen !== latestHoldStartGen ||
          sessionToken !== voiceStartToken ||
          !get().voiceScreenFocused ||
          get().voiceQuietTextMode ||
          get().voiceCapturePaused ||
          datasetEpoch !== holdBinding.boundEpoch ||
          get().activeVoiceSessionId !== holdBinding.boundSessionId ||
          get().voiceTransport !== holdBinding.boundTransport
        ) {
          if (activeHoldRecordingBinding === holdBinding) {
            activeHoldRecordingBinding = null;
          }
          if (latestHoldStartGen === holdGen) {
            stopHoldRecordingTimer();
            try {
              await voiceClipRecorder.cancelHoldRecording();
            } catch {
              // ignore
            }
            set({
              isHoldRecording: false,
              holdRecordingSec: 0,
              holdInterimTranscript: '',
            });
          }
          return false;
        }

        set({
          isHoldRecording: true,
          holdRecordingSec: 0,
          voiceStatus: 'listening',
          voiceError: null,
          voiceErrorMessage: null,
        });

        holdRecordingTimer = setInterval(() => {
          set((state) =>
            state.isHoldRecording
              ? { holdRecordingSec: state.holdRecordingSec + 1 }
              : state
          );
        }, 1000);

        return true;
      } catch (err) {
        if (activeHoldRecordingBinding === holdBinding) {
          activeHoldRecordingBinding = null;
        }
        if (
          holdGen !== latestHoldStartGen ||
          sessionToken !== voiceStartToken
        ) {
          if (latestHoldStartGen === holdGen) {
            stopHoldRecordingTimer();
          }
          return false;
        }
        const msg = extractErrorMessage(err);
        stopHoldRecordingTimer();
        set({
          isHoldRecording: false,
          holdRecordingSec: 0,
          holdInterimTranscript: '',
          voiceStatus: 'error',
          voiceError: msg,
          voiceErrorMessage: msg,
        });
        pushToast(msg, 'error');
        return false;
      }
    },

    async releaseHoldToSpeak() {
      stopHoldRecordingTimer();
      const interimSnapshot = get().holdInterimTranscript.trim();
      const wasRecording = get().isHoldRecording || voiceClipRecorder.isRecording;
      if (!wasRecording) {
        activeHoldRecordingBinding = null;
        set({
          isHoldRecording: false,
          holdRecordingSec: 0,
          holdInterimTranscript: '',
        });
        return null;
      }

      const binding: HoldRecordingBinding = activeHoldRecordingBinding ?? {
        boundSessionId: get().activeVoiceSessionId ?? '',
        boundTransport: get().voiceTransport ?? 'device_speech',
        boundHandle: activeVoiceHandle,
        boundToken: voiceStartToken,
        boundHoldGen: latestHoldStartGen,
        boundEpoch: datasetEpoch,
      };
      activeHoldRecordingBinding = null;

      const isBindingStillValid = (): boolean => {
        const cur = get();
        return (
          cur.voiceScreenFocused &&
          Boolean(binding.boundSessionId) &&
          cur.activeVoiceSessionId === binding.boundSessionId &&
          cur.voiceTransport === binding.boundTransport &&
          voiceStartToken === binding.boundToken &&
          latestHoldStartGen === binding.boundHoldGen &&
          datasetEpoch === binding.boundEpoch &&
          activeVoiceHandle !== null &&
          (binding.boundHandle === null ||
            activeVoiceHandle === binding.boundHandle) &&
          activeVoiceHandle.transport === binding.boundTransport
        );
      };

      set({ isHoldRecording: false });

      let clip: RecordedVoiceClip | null = null;
      try {
        clip = await voiceClipRecorder.stopHoldRecording();
      } catch (err) {
        if (!isBindingStillValid()) {
          return null;
        }
        const msg = extractErrorMessage(err);
        set({
          holdRecordingSec: 0,
          holdInterimTranscript: '',
          voiceStatus: 'error',
          voiceError: msg,
          voiceErrorMessage: msg,
        });
        pushToast(msg, 'error');
        return null;
      }

      // 异步读取录音字节返回后严格核验绑定快照：若期间已离页、切换会话、切通道或恢复备份，立刻丢弃（0 音频请求发出）
      if (!isBindingStillValid()) {
        if (latestHoldStartGen === binding.boundHoldGen) {
          set({
            holdRecordingSec: 0,
            holdInterimTranscript: '',
          });
        }
        return null;
      }

      set({
        holdRecordingSec: 0,
        holdInterimTranscript: '',
      });

      if (!clip) {
        if (
          interimSnapshot &&
          isRealUserUtteranceText(interimSnapshot) &&
          activeVoiceHandle
        ) {
          const synced = await ensureLatestVoiceSettingsSynced(
            binding.boundSessionId,
            activeVoiceHandle,
            binding.boundEpoch
          );
          if (!synced || !isBindingStillValid()) {
            return null;
          }
          await get().sendVoiceText(interimSnapshot);
        }
        return null;
      }

      const recognizedText = clip.recognizedText.trim() || interimSnapshot;
      const finalClip: RecordedVoiceClip = {
        ...clip,
        recognizedText,
      };

      if (activeVoiceHandle) {
        const synced = await ensureLatestVoiceSettingsSynced(
          binding.boundSessionId,
          activeVoiceHandle,
          binding.boundEpoch
        );
        if (!synced || !isBindingStillValid()) {
          return null;
        }
      } else if (!isBindingStillValid()) {
        return null;
      }

      const transport = get().voiceTransport;

      // 1. 在线回合语音（turn_audio）：每次松手仅提交 1 轮，且必须等到本轮 onTurnComplete（含工具调用后的最终回复）后再清理录音缓冲
      if (transport === 'turn_audio' && activeVoiceHandle) {
        if (isCurrentTargetLocalOnlyForActiveVoice()) {
          pushToast(LOCAL_ONLY_FORCED_OFFLINE_TOAST, 'warning');
          return finalClip;
        }
        if (finalClip.audioBase64) {
          await submitTurnAudioClip(finalClip, recognizedText, {
            sessionId: binding.boundSessionId,
            handle: activeVoiceHandle,
            gen: binding.boundToken,
            epoch: binding.boundEpoch,
          });
        } else {
          pendingVoiceClipOwner = {
            sessionId: binding.boundSessionId,
            epoch: binding.boundEpoch,
            gen: binding.boundToken,
          };
          set({ pendingVoiceClip: finalClip });
        }
        return finalClip;
      }

      // 2. 设备离线语音（或支持文字回合的通道）：若本机识别出了真实文本，直接发送并挂载真实录音以便回放
      if (
        recognizedText &&
        isRealUserUtteranceText(recognizedText) &&
        activeVoiceHandle
      ) {
        clearPendingVoiceClipOwner();
        set({ pendingVoiceClip: null });
        await get().sendVoiceText(recognizedText, {
          audioUri: finalClip.audioUri,
          audioDurationSec: finalClip.durationSec,
          audioMimeType: finalClip.mimeType,
        });
        return finalClip;
      }

      // 3. 离线环境未自动转写文字：妥善保留真实原声录音卡供立即回放或补一句文字发送，绝不伪造假台词与假 XP！
      pendingVoiceClipOwner = {
        sessionId: binding.boundSessionId,
        epoch: binding.boundEpoch,
        gen: binding.boundToken,
      };
      set({ pendingVoiceClip: finalClip });
      pushToast(
        finalClip.notice?.trim() ||
          `已录好 ${finalClip.durationSec}" 原声，点击即可回放，或补充一句文字发给教练`,
        'info'
      );
      return finalClip;
    },

    async retryPendingVoiceClip() {
      if (!get().voiceScreenFocused) {
        return false;
      }
      const clip = get().pendingVoiceClip;
      const clipRecognizedText = clip?.recognizedText?.trim() ?? '';
      if (!clip || (!clip.audioBase64 && !clipRecognizedText)) {
        pushToast('当前没有可重试发送的原声草稿', 'info');
        return false;
      }

      const originSessionId = get().activeVoiceSessionId;
      const originHandle = activeVoiceHandle;
      const originGen = voiceStartToken;
      const originEpoch = datasetEpoch;
      const retryDiscardSeq = pendingVoiceClipDiscardSeq;

      // 校验草稿归属：如果草稿来自旧纪元或旧会话，严禁跨会话重发到新会话
      if (pendingVoiceClipOwner) {
        if (pendingVoiceClipOwner.epoch !== originEpoch) {
          clearPendingVoiceClipOwner();
          set({ pendingVoiceClip: null });
          return false;
        }
        if (
          originSessionId &&
          pendingVoiceClipOwner.sessionId &&
          pendingVoiceClipOwner.sessionId !== originSessionId
        ) {
          clearPendingVoiceClipOwner();
          set({ pendingVoiceClip: null });
          return false;
        }
      }

      // 场景 1：已有活跃会话 -> 绑定原会话 ID / 句柄 / 代数 / 纪元 / 放弃令牌，await 后严格复查
      if (originHandle && originSessionId) {
        // 发送前二次隐私护栏：localOnly 目标严禁发往在线通道
        if (
          originHandle.transport !== 'device_speech' &&
          isCurrentTargetLocalOnlyForActiveVoice()
        ) {
          pushToast(LOCAL_ONLY_FORCED_OFFLINE_TOAST, 'warning');
          return false;
        }

        const synced = await ensureLatestVoiceSettingsSynced(
          originSessionId,
          originHandle,
          originEpoch
        );

        if (
          !synced ||
          !get().voiceScreenFocused ||
          datasetEpoch !== originEpoch ||
          voiceStartToken !== originGen ||
          pendingVoiceClipDiscardSeq !== retryDiscardSeq ||
          get().activeVoiceSessionId !== originSessionId ||
          activeVoiceHandle !== originHandle
        ) {
          return false;
        }

        if (
          originHandle.transport !== 'device_speech' &&
          isCurrentTargetLocalOnlyForActiveVoice()
        ) {
          pushToast(LOCAL_ONLY_FORCED_OFFLINE_TOAST, 'warning');
          return false;
        }

        // v5.3 P1-A-1：turn_audio 且 clip.audioBase64 存在时，重试原声始终真重发音频，绝不偷偷改成 sendVoiceText 纯文字！
        if (get().voiceTransport === 'turn_audio' && clip.audioBase64) {
          return await submitTurnAudioClip(clip, clipRecognizedText, {
            sessionId: originSessionId,
            handle: originHandle,
            gen: originGen,
            epoch: originEpoch,
            expectedDiscardSeq: retryDiscardSeq,
          });
        }

        // 非 turn_audio（如离线设备语音）或无 audioBase64 但带有效识别文字时走文本兜底
        if (clipRecognizedText && isRealUserUtteranceText(clipRecognizedText)) {
          const reply = await get().sendVoiceText(clipRecognizedText, {
            audioUri: clip.audioUri,
            audioDurationSec: clip.durationSec,
            audioMimeType: clip.mimeType,
          });
          return reply !== null;
        }

        pendingVoiceClipOwner = {
          sessionId: originSessionId,
          epoch: originEpoch,
          gen: originGen,
        };
        set({ pendingVoiceClip: clip });
        pushToast(
          '当前语音会话未就绪，无法重发原声，可改发文字或转设备离线语音',
          'warning'
        );
        return false;
      }

      // 场景 2：会话已断开需要重连 -> 若当前目标为 localOnly，严禁重连在线 turn_audio
      if (isCurrentTargetLocalOnlyForActiveVoice()) {
        pushToast(LOCAL_ONLY_FORCED_OFFLINE_TOAST, 'warning');
        return false;
      }

      const retryStartGen = ++voiceStartToken;
      await startVoiceSessionInternal(
        {
          voiceMode: get().voiceMode,
          loadedKnowledgeIds: get().voiceLoadedKnowledgeIds,
          bookId: get().voiceBookId,
          bookTitle: get().voiceBookTitle,
          chapterId: get().voiceChapterId,
          chapterTitle: get().voiceChapterTitle,
          bookScope: get().voiceBookScope,
          boundPassage: get().activePracticePassage,
          transport: 'turn_audio',
          topicId: get().voiceTopicId,
          enableLiveCoachingTips: get().voiceLiveCoachingEnabled,
          enableMicrophone: false,
          isDemo: get().voiceIsDemo,
        },
        retryStartGen,
        { preservePendingClipDiscardSeq: true }
      );

      if (
        !get().voiceScreenFocused ||
        datasetEpoch !== originEpoch ||
        voiceStartToken !== retryStartGen ||
        pendingVoiceClipDiscardSeq !== retryDiscardSeq
      ) {
        return false;
      }

      const reconnectedSessionId = get().activeVoiceSessionId;
      const reconnectedHandle = activeVoiceHandle;
      if (
        !reconnectedHandle ||
        !reconnectedSessionId ||
        get().voiceTransport !== 'turn_audio'
      ) {
        pendingVoiceClipOwner = {
          sessionId: reconnectedSessionId,
          epoch: originEpoch,
          gen: retryStartGen,
        };
        set({ pendingVoiceClip: clip });
        pushToast('当前语音会话未就绪，无法重发原声，可转设备离线语音', 'warning');
        return false;
      }

      if (isCurrentTargetLocalOnlyForActiveVoice()) {
        pushToast(LOCAL_ONLY_FORCED_OFFLINE_TOAST, 'warning');
        return false;
      }

      if (clip.audioBase64) {
        return await submitTurnAudioClip(clip, clipRecognizedText, {
          sessionId: reconnectedSessionId,
          handle: reconnectedHandle,
          gen: retryStartGen,
          epoch: originEpoch,
          expectedDiscardSeq: retryDiscardSeq,
        });
      }

      if (clipRecognizedText && isRealUserUtteranceText(clipRecognizedText)) {
        const reply = await get().sendVoiceText(clipRecognizedText, {
          audioUri: clip.audioUri,
          audioDurationSec: clip.durationSec,
          audioMimeType: clip.mimeType,
        });
        return reply !== null;
      }

      return false;
    },

    async sendPendingClipAsText(overrideText) {
      if (!get().voiceScreenFocused) {
        return false;
      }
      const clip = get().pendingVoiceClip;
      const originSessionId = get().activeVoiceSessionId;
      const originEpoch = datasetEpoch;
      if (pendingVoiceClipOwner) {
        if (pendingVoiceClipOwner.epoch !== originEpoch) {
          clearPendingVoiceClipOwner();
          set({ pendingVoiceClip: null });
          return false;
        }
        if (
          originSessionId &&
          pendingVoiceClipOwner.sessionId &&
          pendingVoiceClipOwner.sessionId !== originSessionId
        ) {
          clearPendingVoiceClipOwner();
          set({ pendingVoiceClip: null });
          return false;
        }
      }
      const textToSend = (overrideText ?? clip?.recognizedText ?? '').trim();
      if (!textToSend) {
        pushToast('当前原声草稿没有可改发的文字内容', 'info');
        return false;
      }
      try {
        const reply = await get().sendVoiceText(
          textToSend,
          clip
            ? {
                audioUri: clip.audioUri,
                audioDurationSec: clip.durationSec,
                audioMimeType: clip.mimeType,
              }
            : undefined
        );
        return (
          reply !== null &&
          reply.trim().length > 0 &&
          !get().voiceError &&
          get().voiceStatus !== 'error'
        );
      } catch (err) {
        const msg = extractErrorMessage(err);
        set({
          voiceStatus: 'error',
          voiceError: msg,
          voiceErrorMessage: msg,
        });
        pushToast(msg || '改发文字失败，已保留原声草稿供重试', 'warning');
        return false;
      }
    },

    async cancelHoldToSpeak() {
      voiceStartToken += 1;
      pendingVoiceClipDiscardSeq += 1;
      abortPendingVoiceConnect();
      activeHoldRecordingBinding = null;
      stopHoldRecordingTimer();
      try {
        await voiceClipRecorder.cancelHoldRecording();
      } catch {
        // ignore
      }
      set((state) => ({
        isHoldRecording: false,
        holdRecordingSec: 0,
        holdInterimTranscript: '',
        voiceSubmitting: false,
        ...(!state.activeVoiceSessionId && state.voiceStatus === 'connecting'
          ? { voiceStatus: 'idle' }
          : {}),
      }));
    },

    clearPendingVoiceClip() {
      get().discardPendingVoiceClip();
    },

    discardPendingVoiceClip() {
      pendingVoiceClipDiscardSeq += 1;
      clearPendingVoiceClipOwner();
      const recoverErrorState = Boolean(
        get().activeVoiceSessionId &&
          (get().voiceStatus === 'error' || get().voiceErrorMessage)
      );
      if (get().playingAudioKey === 'pending-clip') {
        voiceClipRecorder.stopAudioPlayback();
        set({
          pendingVoiceClip: null,
          playingAudioKey: null,
          ...(recoverErrorState
            ? {
                voiceStatus: 'listening',
                voiceError: null,
                voiceErrorMessage: null,
              }
            : {}),
        });
        return;
      }
      set({
        pendingVoiceClip: null,
        ...(recoverErrorState
          ? {
              voiceStatus: 'listening',
              voiceError: null,
              voiceErrorMessage: null,
            }
          : {}),
      });
    },

    async togglePlayVoiceClip(key, audioUri) {
      const cleanUri = audioUri.trim();
      if (!cleanUri) return;

      cancelFullSessionReplayLoop();

      if (get().playingAudioKey === key && !get().isPlayingFullSession) {
        voiceClipRecorder.stopAudioPlayback();
        voiceClipRecorder.stopCoachSpeech();
        set({
          playingAudioKey: null,
          isPlayingFullSession: false,
          fullSessionPlayingIndex: null,
        });
        return;
      }

      // 互斥播放：停止其他录音回放与教练语音
      voiceClipRecorder.stopAudioPlayback();
      voiceClipRecorder.stopCoachSpeech();
      try {
        sealAndInterruptActiveVoiceHandle(get().activeVoiceSessionId);
        liveMeter.interrupt();
        getRuntime().audioBridge?.interruptPlayback();
      } catch {
        // ignore
      }

      set({
        playingAudioKey: key,
        isPlayingFullSession: false,
        fullSessionPlayingIndex: null,
      });
      await voiceClipRecorder.playAudioUri(cleanUri, {
        onEnded: () => {
          if (get().playingAudioKey === key) {
            set({ playingAudioKey: null });
          }
        },
        onError: (err) => {
          if (get().playingAudioKey === key) {
            set({ playingAudioKey: null });
          }
          pushToast(extractErrorMessage(err) || '录音回放失败，请重试', 'warning');
        },
      });
    },

    toggleSpeakCoachReply(key, text) {
      const cleaned = text.trim();
      if (!cleaned) return;

      cancelFullSessionReplayLoop();

      if (get().playingAudioKey === key && !get().isPlayingFullSession) {
        stopCleanSpeech();
        voiceClipRecorder.stopCoachSpeech();
        set({
          playingAudioKey: null,
          isPlayingFullSession: false,
          fullSessionPlayingIndex: null,
        });
        return;
      }

      stopCleanSpeech();
      voiceClipRecorder.stopAudioPlayback();
      voiceClipRecorder.stopCoachSpeech();
      if (get().isPreviewingVoiceTone) {
        voiceTonePreviewSeq += 1;
      }
      try {
        sealAndInterruptActiveVoiceHandle(get().activeVoiceSessionId);
        liveMeter.interrupt();
        getRuntime().audioBridge?.interruptPlayback();
      } catch {
        // ignore
      }

      set({
        playingAudioKey: key,
        isPlayingFullSession: false,
        fullSessionPlayingIndex: null,
        isPreviewingVoiceTone: false,
      });
      const speechPrefs = get().voicePreferences;
      const curStateForSpeech = get();
      const allCardsForSpeech =
        allKnowledgeItemsSnapshot.length > 0
          ? allKnowledgeItemsSnapshot
          : curStateForSpeech.knowledgeItems;
      const keyCardLocalOnly = (() => {
        const transcriptMatch = curStateForSpeech.voiceTranscript.find(
          (item, idx) =>
            `coach-${idx}` === key ||
            `assistant-${idx}` === key ||
            (item.turnId && key.includes(item.turnId)) ||
            (item.role === 'assistant' && item.text.trim() === cleaned)
        );
        const citedIds =
          transcriptMatch?.turnGrounding?.citations?.map((c) => c.cardId) ?? [];
        return citedIds.some(
          (cid) => allCardsForSpeech.find((k) => k.id === cid)?.localOnly === true
        );
      })();
      const requireLocalVoiceOnly = Boolean(
        curStateForSpeech.viewingHistoryVoiceSession ||
        curStateForSpeech.voiceForcedOfflineForLocalOnly ||
          isCurrentTargetLocalOnlyForActiveVoice() ||
          keyCardLocalOnly
      );
      voiceClipRecorder.speakCoachText(cleaned, {
        language: 'zh-CN',
        rate: speechPrefs.ttsRate ?? DEFAULT_TTS_RATE,
        voiceId: speechPrefs.localTtsVoiceId ?? null,
        requireLocalVoiceOnly,
        respectAutoSpeak: false,
        onEnded: () => {
          if (get().playingAudioKey === key) {
            set({ playingAudioKey: null });
          }
        },
        onError: () => {
          if (get().playingAudioKey === key) {
            set({ playingAudioKey: null });
          }
        },
      });
    },

    async togglePlayFullSessionReplay(entries) {
      // 若正在全程连续回放，点击立即停止并清理状态
      if (get().isPlayingFullSession) {
        cancelFullSessionReplayLoop();
        voiceClipRecorder.stopAudioPlayback();
        voiceClipRecorder.stopCoachSpeech();
        set({
          isPlayingFullSession: false,
          fullSessionPlayingIndex: null,
          playingAudioKey: null,
        });
        return;
      }

      if (!Array.isArray(entries) || entries.length === 0) {
        return;
      }

      cancelFullSessionReplayLoop();
      voiceClipRecorder.stopAudioPlayback();
      voiceClipRecorder.stopCoachSpeech();
      try {
        sealAndInterruptActiveVoiceHandle(get().activeVoiceSessionId);
        liveMeter.interrupt();
        getRuntime().audioBridge?.interruptPlayback();
      } catch {
        // ignore
      }

      const runId = ++fullSessionPlaybackRunId;
      set({
        isPlayingFullSession: true,
        fullSessionPlayingIndex: null,
        playingAudioKey: null,
      });

      const hasRealEntryAudio = (entry: VoiceTranscriptEntry): boolean =>
        Boolean(entry.audioUri?.trim()) &&
        (entry.audioDurationSec === undefined || entry.audioDurationSec > 0);

      const playSingleEntry = (
        entry: VoiceTranscriptEntry,
        index: number
      ): Promise<void> => {
        const audioUri = hasRealEntryAudio(entry) ? entry.audioUri!.trim() : '';
        // 严禁对已有真实原声的合并 assistant 转写先 TTS 再播 WAV；无原声模型轮次走本机朗读（绝不误当原声播放或卡死）
        const speakText =
          !audioUri && entry.role === 'assistant' ? entry.text.trim() : '';
        if (!audioUri && !speakText) {
          return Promise.resolve();
        }

        const replayKey = `full-replay-${index}`;
        set({
          fullSessionPlayingIndex: index,
          playingAudioKey: replayKey,
        });

        return new Promise<void>((resolve) => {
          let settled = false;
          const finish = () => {
            if (settled) return;
            settled = true;
            if (cancelFullSessionWaiter === finish) {
              cancelFullSessionWaiter = null;
            }
            resolve();
          };
          cancelFullSessionWaiter = finish;

          if (audioUri) {
            try {
              const playPromise = voiceClipRecorder.playAudioUri(audioUri, {
                onEnded: finish,
                onError: finish,
              });
              if (playPromise && typeof playPromise.catch === 'function') {
                void playPromise.catch(finish);
              }
            } catch {
              finish();
            }
          } else {
            try {
              const speechPrefs = get().voicePreferences;
              const curStateForReplay = get();
              const allCardsForReplay =
                allKnowledgeItemsSnapshot.length > 0
                  ? allKnowledgeItemsSnapshot
                  : curStateForReplay.knowledgeItems;
              const entryCitations =
                (entry as VoiceTranscriptItem).turnGrounding?.citations ?? [];
              const entryHasLocalOnlyCard = entryCitations.some(
                (c) =>
                  allCardsForReplay.find((k) => k.id === c.cardId)?.localOnly ===
                  true
              );
              const requireLocalVoiceOnly = Boolean(
                curStateForReplay.viewingHistoryVoiceSession ||
                curStateForReplay.voiceForcedOfflineForLocalOnly ||
                  isCurrentTargetLocalOnlyForActiveVoice() ||
                  entryHasLocalOnlyCard
              );
              voiceClipRecorder.speakCoachText(speakText, {
                language: 'zh-CN',
                rate: speechPrefs.ttsRate ?? DEFAULT_TTS_RATE,
                voiceId: speechPrefs.localTtsVoiceId ?? null,
                requireLocalVoiceOnly,
                respectAutoSpeak: false,
                onEnded: finish,
                onError: finish,
              });
            } catch {
              finish();
            }
          }
        });
      };

      try {
        let lastPlayedAudioUri: string | null = null;
        for (let i = 0; i < entries.length; i += 1) {
          if (fullSessionPlaybackRunId !== runId) {
            return;
          }
          const entry = entries[i]!;
          const audioUri = hasRealEntryAudio(entry)
            ? entry.audioUri!.trim()
            : '';
          if (audioUri && audioUri === lastPlayedAudioUri) {
            continue;
          }
          // 若遇到未合并的同轮前导 assistant 碎片（无真实原声，紧随一条带真实原声的同轮 assistant 合并转写），跳过重复 TTS
          if (!audioUri && entry.role === 'assistant') {
            const nextEntry = entries[i + 1];
            const nextAudioUri =
              nextEntry && hasRealEntryAudio(nextEntry)
                ? nextEntry.audioUri!.trim()
                : '';
            if (nextEntry && nextEntry.role === 'assistant' && nextAudioUri) {
              const curText = entry.text.trim();
              const nextText = nextEntry.text.trim();
              const curTs = entry.timestamp ? Date.parse(entry.timestamp) : NaN;
              const nextTs = nextEntry.timestamp
                ? Date.parse(nextEntry.timestamp)
                : NaN;
              const withinSameTurn =
                (curText.length > 0 && nextText.includes(curText)) ||
                (Number.isFinite(curTs) &&
                  Number.isFinite(nextTs) &&
                  Math.abs(nextTs - curTs) <= 2000);
              if (withinSameTurn) {
                continue;
              }
            }
          }
          await playSingleEntry(entry, i);
          if (audioUri) {
            lastPlayedAudioUri = audioUri;
          }
        }
      } finally {
        if (fullSessionPlaybackRunId === runId) {
          cancelFullSessionWaiter = null;
          set({
            isPlayingFullSession: false,
            fullSessionPlayingIndex: null,
            playingAudioKey: null,
          });
        }
      }
    },

    async loadRecentVoiceSessions(limit = 5) {
      const sessions =
        await getServices().voice.listRecentVoiceSessions(limit);
      set({ recentVoiceSessions: sessions });
      return sessions;
    },

    async loadVoiceSessionHistory(limit = 5) {
      return get().loadRecentVoiceSessions(limit);
    },

    async pauseOrStopVoiceForViewSwitch(_reason) {
      const runtime = getRuntime();
      const endStream = voiceCaptureEnabledForSession && isRealtimeVoiceTransport(activeVoiceHandle?.transport);
      // v4.1 第一时间无条件递增 voiceStartToken / 失效在途启动、按住说话与模式切换任务，杜绝清理阶段（如 audioBridge.close 挂起）竞态漏网
      voiceStartToken += 1;
      voiceModeSwitchSeq += 1;
      latestHoldStartGen += 1;
      abortPendingVoiceConnect();

      voiceCaptureEnabledForSession = false;
      activeHoldRecordingBinding = null;
      stopHoldRecordingTimer();
      cancelFullSessionReplayLoop();

      // 同步落盘暂停与静音态，确保任何并发 await 边界立即感知
      set((state) => ({
        voiceCapturePaused: true,
        voiceMuted: Boolean(state.activeVoiceSessionId || activeVoiceHandle)
          ? true
          : state.voiceMuted,
        voiceMicActive: false,
        isHoldRecording: false,
        holdRecordingSec: 0,
        holdInterimTranscript: '',
        voiceSubmitting: false,
        playingAudioKey: null,
        isPlayingFullSession: false,
        fullSessionPlayingIndex: null,
      }));

      if (activeVoiceHandle) {
        try {
          if (endStream) activeVoiceHandle.endAudioStream?.();
          activeVoiceHandle.interrupt();
        } catch {
          // ignore
        }
      }

      try {
        voiceClipRecorder.stopAudioPlayback();
        voiceClipRecorder.stopCoachSpeech();
        if (voiceClipRecorder.isRecording) {
          await voiceClipRecorder.cancelHoldRecording();
        }
      } catch {
        // ignore
      }

      if (runtime.audioBridge) {
        try {
          runtime.audioBridge.setMuted(true);
          stopBridgePlaybackNow(runtime);
          if (typeof runtime.audioBridge.stopCapture === 'function') {
            await runtime.audioBridge.stopCapture({ commit: false });
          }
        } catch {
          // ignore
        }
      }

      set((state) => {
        const stillHasActive = Boolean(
          state.activeVoiceSessionId || activeVoiceHandle
        );
        return {
          voiceCapturePaused: stillHasActive || state.voiceQuietTextMode,
          voiceMuted: stillHasActive,
          voiceMicActive: false,
          isHoldRecording: false,
          holdRecordingSec: 0,
          holdInterimTranscript: '',
          voiceSubmitting: false,
          playingAudioKey: null,
          isPlayingFullSession: false,
          fullSessionPlayingIndex: null,
          ...(!stillHasActive && state.voiceStatus === 'connecting'
            ? { voiceStatus: 'idle' }
            : stillHasActive && state.voiceStatus === 'speaking'
              ? { voiceStatus: 'listening' }
              : {}),
        };
      });
    },

    async switchToQuietText(reason) {
      const runtime = getRuntime();
      // 第一时间标记安静文字模式并递增 token、阻断一切在途启动与迟到播放
      voiceStartToken += 1;
      voiceModeSwitchSeq += 1;
      latestHoldStartGen += 1;
      abortPendingVoiceConnect();
      stopBridgePlaybackNow(runtime);
      try {
        voiceClipRecorder.stopAudioPlayback();
        voiceClipRecorder.stopCoachSpeech();
      } catch {
        // ignore
      }
      set({
        voiceQuietTextMode: true,
        voiceCapturePaused: true,
        voiceMicActive: false,
      });
      await get().pauseOrStopVoiceForViewSwitch(
        reason ?? '切换至安静文字模式'
      );
    },

    switchBackToVoiceFromQuietText() {
      const runtime = getRuntime();
      set((state) => {
        const hasActive = Boolean(
          state.activeVoiceSessionId && activeVoiceHandle
        );
        if (!hasActive) {
          try {
            runtime.audioBridge?.setMuted(false);
          } catch {
            // ignore
          }
          return {
            voiceScreenFocused: true,
            voiceQuietTextMode: false,
            viewingHistoryVoiceSession: null,
            voiceCapturePaused: false,
            voiceMuted: false,
            voiceMicActive: false,
            isHoldRecording: false,
            holdRecordingSec: 0,
            holdInterimTranscript: '',
            voiceSubmitting: false,
            ...(state.voiceStatus === 'connecting' ||
            state.voiceStatus === 'error'
              ? {
                  voiceStatus: 'idle',
                  voiceError: null,
                  voiceErrorMessage: null,
                }
              : {}),
          };
        }
        return {
          voiceScreenFocused: true,
          voiceQuietTextMode: false,
          viewingHistoryVoiceSession: null,
          voiceSubmitting: false,
          ...(state.voiceStatus === 'error'
            ? {
                voiceStatus: 'listening',
                voiceError: null,
                voiceErrorMessage: null,
              }
            : {}),
        };
      });
    },

    setVoiceHistoryVisible(visible) {
      set({ voiceHistoryVisible: visible });
    },

    stopReviewPlayback() {
      const state = get();
      if (state.activeVoiceSessionId || state.voiceSubmitting) return;
      if (state.playingAudioKey !== null || state.isPlayingFullSession || state.isPreviewingVoiceTone) {
        stopAllCoachAndReplayAudio();
      }
    },

    stopHistoryPlayback() {
      if (!get().viewingHistoryVoiceSession) return;
      cancelFullSessionReplayLoop();
      voiceClipRecorder.stopAudioPlayback();
      voiceClipRecorder.stopCoachSpeech();
      set({ playingAudioKey: null, isPlayingFullSession: false, fullSessionPlayingIndex: null });
    },

    async removeViewedCallAudio(session) {
      const epoch = datasetEpoch;
      const usable = () => datasetEpoch === epoch && get().viewingHistoryVoiceSession === session &&
        get().interruptedVoiceSession?.sessionId !== session.id &&
        !get().activeVoiceSessionId && !get().voiceSubmitting && session.status !== 'active';
      if (!usable()) return false;
      get().stopHistoryPlayback();
      await voicePersistQueue.catch(() => undefined);
      if (!usable()) return false;
      const updated = await getRuntime().repository.runInTransaction(async ({voiceRepo}) => {
        const latest = await voiceRepo.getSession(session.id);
        if (!usable() || !latest || latest.status === 'active' || latest.createdAt !== session.createdAt ||
            latest.updatedAt !== session.updatedAt || !latest.transcript.some(t => !!t.audioUri)) return null;
        const result = textOnlyCall(latest);
        result.updatedAt = new Date(Math.max(Date.now(), Date.parse(latest.updatedAt) + 1)).toISOString();
        // Only manipulate our database. A backup may contain references to other files.
        await voiceRepo.upsertSession(result);
        return result;
      });
      if (!updated || epoch !== datasetEpoch) return false;
      const overview = sessionOverview(updated);
      const replace = (v: VoiceSession) => v.id === session.id ? overview : v;
      set(state => ({
        voiceSessions: state.voiceSessions.map(replace),
        recentVoiceSessions: state.recentVoiceSessions.map(replace),
        ...(state.viewingHistoryVoiceSession?.id === session.id ? { viewingHistoryVoiceSession: updated } : {}),
        ...(state.lastFinishedVoiceSession?.id === session.id ? {
          lastFinishedVoiceSession: updated,
          ...(!state.activeVoiceSessionId && !state.interruptedVoiceSession && state.voiceStatus !== 'connecting'
            ? { voiceTranscript: updated.transcript } : {}),
        } : {}),
      }));
      return true;
    },

    async readPracticeHistory() {
      const epoch = datasetEpoch;
      const { voiceRepo, coachRepo } = getRuntime().repository;
      const [voices, sessions, messages] = await Promise.all([
        voiceRepo.listSessions({summary: true}), coachRepo.listSessions(), coachRepo.listMessages(),
      ]);
      if (epoch !== datasetEpoch) return [];
      const activeId = get().activeVoiceSessionId;
      return practiceHistory(voices.filter(v => v.id !== activeId), sessions, messages,
        allKnowledgeItemsSnapshot.length ? allKnowledgeItemsSnapshot : get().knowledgeItems);
    },

    async openHistoryVoiceSession(sessionIdOrSession) {
      const opening = ++historyOpenSeq;
      const epoch = datasetEpoch;
      const runtime = getRuntime();
      voiceStartToken += 1;
      voiceModeSwitchSeq += 1;
      latestHoldStartGen += 1;
      abortPendingVoiceConnect();
      stopBridgePlaybackNow(runtime);
      set({
        voiceCapturePaused: true,
        voiceMicActive: false,
      });
      await get().pauseOrStopVoiceForViewSwitch('查看历史语音记录');

      let session: VoiceSession | null = null;
      if (typeof sessionIdOrSession === 'string') {
        const cleanId = sessionIdOrSession.trim();
        if (!cleanId) return null;
        const fromStore =
          get().recentVoiceSessions.find((s) => s.id === cleanId) ??
          get().voiceSessions.find((s) => s.id === cleanId) ??
          null;
        session =
          (await getServices().voice.getVoiceSession(cleanId)) ?? fromStore;
      } else if (sessionIdOrSession && typeof sessionIdOrSession === 'object') {
        const cleanId = sessionIdOrSession.id?.trim() ?? '';
        session =
          (cleanId
            ? await getServices().voice.getVoiceSession(cleanId)
            : null) ?? sessionIdOrSession;
      }

      if (opening !== historyOpenSeq || epoch !== datasetEpoch) return null;
      if (!session) {
        pushToast('找不到指定的历史语音记录', 'warning');
        return null;
      }

      // 严格只读隔离：仅写入 viewingHistoryVoiceSession，严禁覆盖当前活跃会话转写、会话 ID 与复盘状态
      set({
        viewingHistoryVoiceSession: session,
        playingAudioKey: null,
        isPlayingFullSession: false,
        fullSessionPlayingIndex: null,
      });

      return session;
    },

    async openVoiceSessionFromHistory(sessionIdOrSession) {
      return get().openHistoryVoiceSession(sessionIdOrSession);
    },

    closeHistoryVoiceSession() {
      historyOpenSeq++;
      cancelFullSessionReplayLoop();
      voiceClipRecorder.stopAudioPlayback();
      voiceClipRecorder.stopCoachSpeech();
      set({
        viewingHistoryVoiceSession: null,
        playingAudioKey: null,
        isPlayingFullSession: false,
        fullSessionPlayingIndex: null,
      });
    },

    async openHistoricalVoiceSession(sessionId) {
      const cleanId = sessionId.trim();
      if (!cleanId) return null;

      const runtime = getRuntime();
      voiceStartToken += 1;
      voiceModeSwitchSeq += 1;
      latestHoldStartGen += 1;
      abortPendingVoiceConnect();
      stopBridgePlaybackNow(runtime);
      set({
        voiceCapturePaused: true,
        voiceMicActive: false,
      });
      await get().pauseOrStopVoiceForViewSwitch('查看历史语音记录');

      const fromStore =
        get().recentVoiceSessions.find((s) => s.id === cleanId) ??
        get().voiceSessions.find((s) => s.id === cleanId) ??
        null;
      const session =
        (await getServices().voice.getVoiceSession(cleanId)) ?? fromStore;

      if (!session) {
        pushToast('找不到指定的历史语音记录', 'warning');
        return null;
      }

      // 若当前存在活跃在线会话，严格只写只读历史态，绝不覆盖活跃会话转写与在线复盘上下文
      if (get().activeVoiceSessionId !== null || activeVoiceHandle !== null) {
        set({
          viewingHistoryVoiceSession: session,
          playingAudioKey: null,
          isPlayingFullSession: false,
          fullSessionPlayingIndex: null,
        });
        return session;
      }

      // 空闲态向后兼容原有历史回放调用方，同时确保 activeVoiceSessionId 仍为 null 避免混入在线复盘
      set({
        viewingHistoryVoiceSession: session,
        voiceMode: session.voiceMode,
        voiceTransport: session.transport,
        voiceIsDemo: session.isDemo === true,
        voiceBookId: null,
        voiceBookTitle: null,
        voiceChapterId: null,
        voiceChapterTitle: null,
        voiceOpeningPrompt: null,
        voiceDurationSec: session.durationSec,
        voiceLoadedKnowledgeIds: session.loadedKnowledgeIds,
        voiceTranscript: session.transcript,
        voiceCitedKnowledgeIds: session.citedKnowledgeIds,
        voiceProsody: session.prosody,
        lastVoiceReview: session.review,
        voiceError: null,
        voiceErrorMessage: null,
        playingAudioKey: null,
        isPlayingFullSession: false,
        fullSessionPlayingIndex: null,
      });

      return session;
    },

    async commitVoiceUtterance() {
      const runtime = getRuntime();
      const sessionId = get().activeVoiceSessionId;
      const handleSnapshot = activeVoiceHandle;
      const commitGen = voiceStartToken;
      const bridgeWithState = runtime.audioBridge as
        | RestartableAudioBridge
        | null;

      const forwardChunk: VoiceAudioChunkHandler = (audioBase64, mimeType) => {
        const cur = get();
        if (
          cur.voiceScreenFocused &&
          !cur.voiceQuietTextMode &&
          cur.viewingHistoryVoiceSession === null &&
          !cur.voiceMuted &&
          !cur.voiceCapturePaused &&
          activeVoiceHandle === handleSnapshot
        ) {
          if (
            isRealtimeVoiceTransport(activeVoiceHandle?.transport) &&
            audioBase64.trim().length > 0
          ) {
            liveMeter.feed('mic', audioBase64);
            if (cur.voicePreferences.saveCallAudio !== false) rememberPcm(liveUserPcmChunks, audioBase64);
            activeVoiceHandle.sendAudioChunk(audioBase64, 'audio/pcm');
            return;
          }
          activeVoiceHandle?.sendAudioChunk(audioBase64, mimeType);
        }
      };
      const forwardCommit = () => activeVoiceHandle?.commitUtterance?.();

      let stoppedRecording = false;
      if (
        bridgeWithState?.isRecording &&
        typeof bridgeWithState.stopCapture === 'function'
      ) {
        stoppedRecording = true;
        await bridgeWithState.stopCapture({ commit: true });
      } else if (activeVoiceHandle?.commitUtterance) {
        await activeVoiceHandle.commitUtterance();
      }

      // 连续多轮录音：若当前语音会话仍处于活跃态、未静音、未暂停且页面保持焦点，自动重启下一轮采集
      const latestState = get();
      const stillActiveSession =
        commitGen === voiceStartToken &&
        latestState.voiceScreenFocused &&
        !latestState.voiceQuietTextMode &&
        latestState.viewingHistoryVoiceSession === null &&
        !latestState.voiceCapturePaused &&
        Boolean(sessionId) &&
        latestState.activeVoiceSessionId === sessionId &&
        activeVoiceHandle === handleSnapshot &&
        latestState.voiceStatus !== 'error' &&
        latestState.voiceTransport !== 'device_speech' &&
        !latestState.voiceMuted;

      if (
        stillActiveSession &&
        bridgeWithState &&
        (stoppedRecording || voiceCaptureEnabledForSession)
      ) {
        try {
          if (typeof bridgeWithState.restartCapture === 'function') {
            await bridgeWithState.restartCapture(forwardChunk, forwardCommit);
          } else if (
            stoppedRecording &&
            typeof bridgeWithState.startCapture === 'function'
          ) {
            await bridgeWithState.startCapture(forwardChunk, forwardCommit);
          }
          if (
            commitGen !== voiceStartToken ||
            !get().voiceScreenFocused ||
            get().voiceQuietTextMode ||
            get().viewingHistoryVoiceSession !== null ||
            get().voiceCapturePaused
          ) {
            await bridgeWithState.stopCapture?.({ commit: false });
          }
        } catch (restartErr) {
          if (commitGen !== voiceStartToken) return;
          const msg = extractErrorMessage(restartErr);
          set({
            voiceStatus: 'error',
            voiceError: msg,
            voiceErrorMessage: msg,
          });
          pushToast(`下一轮录音重启失败：${msg}`, 'warning');
        }
      }
    },

    async switchVoiceDocument(knowledgeId) {
      const cleanId = knowledgeId.trim();
      if (!cleanId) return null;

      const runtime = getRuntime();
      const stateBefore = get();
      const prevSelectedKnowledgeId = stateBefore.selectedKnowledgeId;
      const sessionId = stateBefore.activeVoiceSessionId;

      let targetCard: KnowledgeItem | null = null;
      try {
        targetCard = await runtime.repository.knowledgeRepo.getItem(cleanId);
      } catch {
        targetCard = null;
      }
      if (!targetCard) {
        targetCard =
          allKnowledgeItemsSnapshot.find((item) => item.id === cleanId) ??
          stateBefore.knowledgeItems.find((item) => item.id === cleanId) ??
          null;
      }

      const prevBookIdForSwitch =
        stateBefore.voiceBookId?.trim() ||
        stateBefore.lastScopedBookTarget?.bookId?.trim() ||
        null;
      const prevChapterIdForSwitch =
        stateBefore.voiceChapterId?.trim() ||
        stateBefore.lastScopedBookTarget?.chapterId?.trim() ||
        null;
      const nextBookIdForSwitch = bookOwnerId(targetCard);
      const nextChapterIdForSwitch = targetCard?.chapterId?.trim() || null;
      const switchedToDifferentBook = Boolean(
        prevBookIdForSwitch &&
          nextBookIdForSwitch &&
          prevBookIdForSwitch !== nextBookIdForSwitch
      );
      const switchedChapter =
        (prevChapterIdForSwitch ?? null) !== (nextChapterIdForSwitch ?? null);
      const switchedCard = Boolean(
        prevSelectedKnowledgeId && prevSelectedKnowledgeId !== cleanId
      );
      const switchedTarget =
        switchedToDifferentBook || switchedChapter || switchedCard;
      const targetBookForScenario = nextBookIdForSwitch
        ? get().getBookById(nextBookIdForSwitch)
        : null;
      const nextFirstScenario =
        switchedToDifferentBook || switchedChapter
          ? firstBookExercise({
              source: targetCard?.source ?? targetBookForScenario?.source,
              title:
                targetCard?.bookTitle?.trim() ||
                targetBookForScenario?.title ||
                '沟通练习',
              dimension:
                targetCard?.dimension ??
                targetBookForScenario?.dimension ??
                'empathy',
              chapterTitle: targetCard?.chapterTitle?.trim() || undefined,
              ...(targetBookForScenario?.categoryId ||
              (nextBookIdForSwitch
                ? get().bookCategoriesByBookId[nextBookIdForSwitch]
                : undefined)
                ? {
                    categoryId:
                      targetBookForScenario?.categoryId ??
                      (nextBookIdForSwitch
                        ? get().bookCategoriesByBookId[nextBookIdForSwitch]
                        : undefined),
                  }
                : {}),
              userInterests: get().userInterests,
            }, get().recentDialogueScenarioIds)
          : null;

      const hasConnectingOrResidualHandle = Boolean(
        stateBefore.voiceStatus === 'connecting' ||
          pendingVoiceConnectAbortController ||
          voiceStartInFlightGen !== null ||
          activeVoiceHandle
      );

      if (!sessionId) {
        const targetIsLocalOnly = targetCard?.localOnly === true;
        const privacyChangedWithoutSession =
          targetIsLocalOnly !== stateBefore.voiceForcedOfflineForLocalOnly;
        const hasAnyDocChange =
          switchedTarget || privacyChangedWithoutSession || targetIsLocalOnly;
        // v5.3 P0-B-4：无论当前是否已进入 connecting（含准备期 await stopAll），目标或隐私变化立即无条件推进 token + contextVersion + abort！
        if (hasAnyDocChange) {
          voiceStartToken += 1;
          voiceContextVersion += 1;
          voiceModeSwitchSeq += 1;
          latestHoldStartGen += 1;
          abortPendingVoiceConnect();
          abortActiveVoiceSessionSignal();
        }
        if (hasConnectingOrResidualHandle && hasAnyDocChange) {
          clearSessionSentCardIds();
          completedVoiceTurnIds.clear();
          activeHoldRecordingBinding = null;
          clearPendingVoiceClipOwner();
          pendingVoiceSettingsSync = Promise.resolve();
          syncedVoiceSettingsSessionId = null;
          syncedVoiceTopicId = null;
          activeStartTransport = null;
          activeLiveTurnRole = null;
          settlePendingTurnAudio({ allowFallback: false });
          pendingOutgoingAudioMeta = null;
          voiceCaptureEnabledForSession = false;
          stopVoiceDurationTimer();
          stopHoldRecordingTimer();
          cancelFullSessionReplayLoop();
          resetLivePcmBuffers();
          await get().pauseVoiceCapture();
          if (activeVoiceHandle) {
            const lingeringHandle = activeVoiceHandle;
            activeVoiceHandle = null;
            try {
              lingeringHandle.interrupt();
            } catch {
              // ignore
            }
            await closeVoiceHandleOnce(lingeringHandle);
          }
        }
        set({
          selectedKnowledgeId: cleanId,
          voiceLoadedKnowledgeIds: [cleanId],
          voiceBookId: nextBookIdForSwitch,
          voiceBookTitle: targetCard?.bookTitle?.trim() || null,
          voiceChapterId: nextChapterIdForSwitch,
          voiceChapterTitle: targetCard?.chapterTitle?.trim() || null,
          voiceOpeningPrompt: null,
          voiceForcedOfflineForLocalOnly: targetIsLocalOnly,
          voiceLocalOnlyNotice: targetIsLocalOnly
            ? LOCAL_ONLY_FORCED_OFFLINE_TOAST
            : null,
          ...(hasConnectingOrResidualHandle
            ? {
                activeVoiceSessionId: null,
                voiceTransport: null,
                voiceStatus: 'idle' as VoiceLiveStatus,
                voiceMicActive: false,
                voiceCapturePaused: false,
                voiceMuted: false,
                voiceSubmitting: false,
              }
            : {}),
          ...(nextBookIdForSwitch
            ? {
                lastScopedBookTarget: {
                  bookId: nextBookIdForSwitch,
                  bookTitle: targetCard?.bookTitle?.trim() || '',
                  chapterId: nextChapterIdForSwitch,
                  chapterTitle: targetCard?.chapterTitle?.trim() || null,
                  cardId: cleanId,
                },
              }
            : {}),
          ...(switchedTarget
            ? {
                activePracticePassage: null,
                pendingPracticePassage: null,
                lastTurnGrounding: null,
              }
            : {}),
          ...(nextFirstScenario
            ? {
                activeDialogueScenario: nextFirstScenario,
                recentDialogueScenarioIds: [nextFirstScenario.id],
              }
            : {}),
        });
        return null;
      }

      const activeTransport =
        activeVoiceHandle?.transport ?? stateBefore.voiceTransport;
      const isActiveOnlineSession =
        Boolean(sessionId) && activeTransport !== 'device_speech';

      // v4.1 防状态错位：活跃在线会话切至 localOnly 卡片时，先停麦关旧在线会话 -> 再启动离线设备会话 -> 仅在离线会话真正就绪后才更新 selectedKnowledgeId 与离线提示
      if (isActiveOnlineSession && targetCard?.localOnly === true) {
        const capturedEpoch = datasetEpoch;
        const prevMode = stateBefore.voiceMode;
        const prevTopicId = stateBefore.voiceTopicId;
        const prevLiveCoaching = stateBefore.voiceLiveCoachingEnabled;
        const prevIsDemo = stateBefore.voiceIsDemo;
        const prevDuration = stateBefore.voiceDurationSec;
        const prevTranscript = [...stateBefore.voiceTranscript];
        const prevCitedIds = [...stateBefore.voiceCitedKnowledgeIds];
        const prevBookScope = stateBefore.voiceBookScope;

        // 第一步：立即停止在线麦克风采集并关闭/结束旧在线会话，绝不保留旧 WS 收音
        voiceStartToken += 1;
        voiceModeSwitchSeq += 1;
        latestHoldStartGen += 1;
        abortPendingVoiceConnect();
        abortActiveVoiceSessionSignal();
        activeHoldRecordingBinding = null;
        clearPendingVoiceClipOwner();
        pendingVoiceSettingsSync = Promise.resolve();
        syncedVoiceSettingsSessionId = null;
        syncedVoiceTopicId = null;
        activeStartTransport = null;
        activeLiveTurnRole = null;
        settlePendingTurnAudio({ allowFallback: false });
        pendingOutgoingAudioMeta = null;
        voiceCaptureEnabledForSession = false;
        stopVoiceDurationTimer();
        stopHoldRecordingTimer();
        cancelFullSessionReplayLoop();
        resetLivePcmBuffers();

        if (runtime.audioBridge) {
          try {
            runtime.audioBridge.setMuted(true);
            stopBridgePlaybackNow(runtime);
            if (typeof runtime.audioBridge.stopCapture === 'function') {
              await runtime.audioBridge.stopCapture({ commit: false });
            }
          } catch {
            // ignore
          }
        }
        try {
          voiceClipRecorder.stopAudioPlayback();
          voiceClipRecorder.stopCoachSpeech();
          await voiceClipRecorder.stopAll();
        } catch {
          // ignore
        }

        const oldOnlineHandle = activeVoiceHandle;
        activeVoiceHandle = null;
        if (oldOnlineHandle) {
          try {
            oldOnlineHandle.interrupt();
          } catch {
            // ignore
          }
          await closeVoiceHandleOnce(oldOnlineHandle);
        }

        try {
          await runtime.services.voice.markVoiceSessionInterrupted(sessionId, {
            durationSec: prevDuration,
            transcript: stripUiTranscriptFields(prevTranscript),
            citedKnowledgeIds: prevCitedIds,
            reason: '切换至仅本机卡片，已结束在线语音会话',
            isEpochCurrent: () => datasetEpoch === capturedEpoch,
          });
        } catch {
          // ignore
        }

        // 先清掉旧在线会话态与旧选段，但此时仍保持 selectedKnowledgeId 为旧值，绝不提前展示离线提示
        set({
          activeVoiceSessionId: null,
          voiceTransport: null,
          voiceMicActive: false,
          voiceCapturePaused: false,
          voiceMuted: false,
          voiceSubmitting: false,
          voiceForcedOfflineForLocalOnly: false,
          voiceLocalOnlyNotice: null,
          voiceStatus: 'idle',
          ...(switchedTarget
            ? {
                activePracticePassage: null,
                pendingPracticePassage: null,
                lastTurnGrounding: null,
              }
            : {}),
        });

        // 第二步：以目标 localOnly 卡启动设备离线语音会话（device_speech）
        const targetBookId = bookOwnerId(targetCard);
        await startVoiceSessionInternal({
          voiceMode: prevMode === 'free_talk' ? 'doc_quiz' : prevMode,
          loadedKnowledgeIds: [cleanId],
          cardId: cleanId,
          focusKnowledgeId: cleanId,
          bookId: targetBookId,
          bookTitle: targetCard.bookTitle?.trim() || null,
          chapterId: targetCard.chapterId ?? null,
          chapterTitle: targetCard.chapterTitle?.trim() || null,
          bookScope: targetBookId ? prevBookScope : 'all',
          boundPassage: null,
          transport: 'device_speech',
          topicId: prevTopicId,
          enableLiveCoachingTips: prevLiveCoaching,
          enableMicrophone: false,
          isDemo: prevIsDemo,
        });

        const afterOfflineStart = get();
        const currentHandleAfterOffline =
          activeVoiceHandle as DeviceSpeechCapableHandle | null;
        const offlineReady = Boolean(
          afterOfflineStart.activeVoiceSessionId &&
            currentHandleAfterOffline &&
            currentHandleAfterOffline.transport === 'device_speech' &&
            afterOfflineStart.voiceTransport === 'device_speech' &&
            afterOfflineStart.voiceStatus !== 'error'
        );

        if (!offlineReady) {
          // 离线启动失败：明确回退 selectedKnowledgeId，绝不展示假离线提示，展示真实通道与错误
          const failMsg =
            afterOfflineStart.voiceErrorMessage?.trim() ||
            '切换至设备离线语音失败，已停止原在线语音会话，请重试。';
          set({
            selectedKnowledgeId: prevSelectedKnowledgeId,
            voiceForcedOfflineForLocalOnly: false,
            voiceLocalOnlyNotice: null,
            activeVoiceSessionId: null,
            voiceTransport: null,
            voiceMicActive: false,
            voiceSubmitting: false,
            voiceStatus: 'error',
            voiceError: failMsg,
            voiceErrorMessage: failMsg,
          });
          if (!afterOfflineStart.voiceErrorMessage?.trim()) {
            pushToast(failMsg, 'error');
          }
          return null;
        }

        // 第三步：仅当离线会话真正就绪后，才提交 selectedKnowledgeId 与离线提示
        set({
          selectedKnowledgeId: cleanId,
          voiceForcedOfflineForLocalOnly: true,
          voiceLocalOnlyNotice: LOCAL_ONLY_FORCED_OFFLINE_TOAST,
        });
        if (!afterOfflineStart.voiceForcedOfflineForLocalOnly) {
          pushToast(LOCAL_ONLY_FORCED_OFFLINE_TOAST, 'info');
        }

        const newSession =
          (await runtime.services.voice.getVoiceSession(
            afterOfflineStart.activeVoiceSessionId!
          )) ?? null;
        if (newSession) {
          return {
            session: newSession,
            knowledgeItem: targetCard,
            systemInstruction: '',
            contextUpdated: true,
            needsReconnect: false,
          };
        }
        return null;
      }

      // 换篇前主动释放任何挂起的 TurnAudio turnComplete 等待器与提交态，绝不卡死在「正在准备麦克风」或锁死「结束复盘」
      settlePendingTurnAudio({ allowFallback: false });
      pendingOutgoingAudioMeta = null;
      set({ voiceSubmitting: false });

      try {
        const res = await getServices().voice.switchSessionDocument(
          sessionId,
          cleanId,
          activeVoiceHandle ?? undefined
        );
        // 仅在 switchSessionDocument 成功后才写入 selectedKnowledgeId，保持与底层会话 100% 一致
        const switchedBookId = bookOwnerId(res.knowledgeItem);
        const switchedBook = Boolean(
          prevBookIdForSwitch &&
            switchedBookId &&
            prevBookIdForSwitch !== switchedBookId
        );
        const switchedChapterRes =
          (prevChapterIdForSwitch ?? null) !==
          (res.knowledgeItem.chapterId?.trim() || null);
        const switchedAnyRes =
          switchedBook || switchedChapterRes || switchedCard;
        set((state) => ({
          selectedKnowledgeId: cleanId,
          voiceLoadedKnowledgeIds: res.session.loadedKnowledgeIds,
          voiceBookId: switchedBookId,
          voiceBookTitle: res.knowledgeItem.bookTitle?.trim() || null,
          voiceChapterId: res.knowledgeItem.chapterId ?? null,
          voiceChapterTitle: res.knowledgeItem.chapterTitle?.trim() || null,
          voiceBookScope: switchedBookId ? state.voiceBookScope : 'all',
          voiceOpeningPrompt: null,
          voiceSubmitting: false,
          ...(switchedBookId
            ? {
                lastScopedBookTarget: {
                  bookId: switchedBookId,
                  bookTitle: res.knowledgeItem.bookTitle?.trim() || '',
                  chapterId: res.knowledgeItem.chapterId ?? null,
                  chapterTitle: res.knowledgeItem.chapterTitle?.trim() || null,
                  cardId: cleanId,
                },
              }
            : {}),
          ...(switchedAnyRes
            ? {
                activePracticePassage: null,
                pendingPracticePassage: null,
                lastTurnGrounding: null,
              }
            : {}),
          ...(nextFirstScenario
            ? {
                activeDialogueScenario: nextFirstScenario,
                recentDialogueScenarioIds: [nextFirstScenario.id],
              }
            : {}),
          ...(state.activeVoiceSessionId === sessionId &&
          (state.voiceStatus === 'speaking' || state.voiceStatus === 'error')
            ? {
                voiceStatus: 'listening',
                voiceError: null,
                voiceErrorMessage: null,
              }
            : {}),
        }));
        if (res.contextUpdated) {
          pushToast(`已切换伴学文档：《${res.knowledgeItem.title}》`, 'info');
        } else if (res.needsReconnect) {
          pushToast(
            res.reason ??
              `已选择《${res.knowledgeItem.title}》，请重新连线加载上下文`,
            'warning'
          );
        }
        return res;
      } catch (err) {
        // VoiceLocalOnlyBlockedError 或任何失败：绝不修改 selectedKnowledgeId
        set({
          selectedKnowledgeId: prevSelectedKnowledgeId,
          voiceSubmitting: false,
        });
        pushToast(extractErrorMessage(err), 'error');
        throw err;
      }
    },

    async stopVoiceCaptureOnLeave() {
      voiceStartToken += 1;
      voiceModeSwitchSeq += 1;
      pendingVoiceClipDiscardSeq += 1;
      abortPendingVoiceConnect();
      abortActiveVoiceSessionSignal();
      activeHoldRecordingBinding = null;
      clearPendingVoiceClipOwner();
      const runtime = getRuntime();
      stopHoldRecordingTimer();
      stopVoiceDurationTimer();
      cancelFullSessionReplayLoop();
      settlePendingTurnAudio({ allowFallback: false });
      pendingOutgoingAudioMeta = null;
      voiceCaptureEnabledForSession = false;

      if (isRealtimeVoiceTransport(get().voiceTransport) && get().activeVoiceSessionId) {
        flushLiveUserPcm(get().activeVoiceSessionId);
        flushLiveAssistantPcm(get().activeVoiceSessionId, {
          targetTurnSeq: activeAssistantTurnSeq,
          discardIfUnattached: true,
        });
      }
      resetLivePcmBuffers();

      const oldHandle = activeVoiceHandle;
      activeVoiceHandle = null;
      if (oldHandle) {
        try {
          oldHandle.interrupt();
        } catch {
          // ignore
        }
        await closeVoiceHandleOnce(oldHandle);
      }

      try {
        voiceClipRecorder.stopAudioPlayback();
        voiceClipRecorder.stopCoachSpeech();
        await voiceClipRecorder.stopAll();
      } catch {
        // ignore
      }
      if (runtime.audioBridge) {
        try {
          if (typeof runtime.audioBridge.stopCapture === 'function') {
            await runtime.audioBridge.stopCapture({ commit: false });
          }
          runtime.audioBridge.setMuted(true);
          liveMeter.interrupt();
          runtime.audioBridge.interruptPlayback();
          if (runtime.audioBridge.supportsPcmStreaming) await runtime.audioBridge.close();
        } catch {
          // 忽略离页清理时的音频释放异常
        }
      }
      set((state) => ({
        isHoldRecording: false,
        holdRecordingSec: 0,
        holdInterimTranscript: '',
        voiceSubmitting: false,
        pendingVoiceClip: null,
        playingAudioKey: null,
        isPlayingFullSession: false,
        fullSessionPlayingIndex: null,
        voiceMicActive: false,
        voiceCapturePaused: false,
        ...(state.activeVoiceSessionId
          ? {
              voiceMuted: true,
              voiceStatus: oldHandle
                ? 'idle'
                : state.voiceStatus === 'speaking'
                  ? 'listening'
                  : state.voiceStatus === 'connecting'
                    ? 'idle'
                    : state.voiceStatus,
            }
          : state.voiceStatus === 'connecting'
            ? { voiceStatus: 'idle' }
            : {}),
      }));
    },

    async getVoiceOnlineReviewPreview(sessionId, endpointId) {
      return getServices().voice.getOnlineReviewPreview(sessionId, endpointId);
    },

    interruptVoice() {
      cancelFullSessionReplayLoop();
      stopCleanSpeech();
      voiceClipRecorder.stopAudioPlayback();
      voiceClipRecorder.stopCoachSpeech();
      if (get().isPreviewingVoiceTone) {
        voiceTonePreviewSeq += 1;
      }
      sealAndInterruptActiveVoiceHandle(get().activeVoiceSessionId);
      liveMeter.interrupt();
      getRuntime().audioBridge?.interruptPlayback();
      set((state) => ({
        playingAudioKey: null,
        isPlayingFullSession: false,
        fullSessionPlayingIndex: null,
        isPreviewingVoiceTone: false,
        ...(state.activeVoiceSessionId ? { voiceStatus: 'listening' } : {}),
      }));
    },

    async toggleVoiceAutoSpeak() {
      const currentAutoSpeak = get().voicePreferences.autoSpeakReplies !== false;
      const nextAutoSpeak = !currentAutoSpeak;
      if (!nextAutoSpeak) {
        stopAllCoachAndReplayAudio({ resetSpeakingToListening: true });
      }
      const saved = await get().saveVoicePreferences({
        autoSpeakReplies: nextAutoSpeak,
      });
      const resolvedNext = saved.autoSpeakReplies !== false;
      pushToast(
        resolvedNext
          ? '已恢复自动语音播报'
          : '已开启静音模式（仅看字幕，可单句点播朗读）',
        'info'
      );
      return resolvedNext;
    },

    stopVoiceTonePreview() {
      voiceTonePreviewSeq += 1;
      stopCleanSpeech();
      try {
        voiceClipRecorder.stopCoachSpeech();
      } catch {
        // ignore
      }
      if (get().isPreviewingVoiceTone) {
        set({ isPreviewingVoiceTone: false });
      }
    },

    previewVoicePreferenceSample(options) {
      const hasOverrideParams =
        options !== undefined &&
        (options.voiceId !== undefined ||
          options.rate !== undefined ||
          options.text !== undefined);

      if (get().isPreviewingVoiceTone && !hasOverrideParams) {
        get().stopVoiceTonePreview();
        return;
      }

      cancelFullSessionReplayLoop();
      stopCleanSpeech();
      try {
        voiceClipRecorder.stopAudioPlayback();
        voiceClipRecorder.stopCoachSpeech();
      } catch {
        // ignore
      }
      try {
        liveMeter.interrupt();
        getRuntime().audioBridge?.interruptPlayback();
      } catch {
        // ignore
      }

      const prefs = get().voicePreferences;
      const resolvedVoiceId =
        options?.voiceId !== undefined
          ? options.voiceId
          : (prefs.localTtsVoiceId ?? null);
      const resolvedRate =
        options?.rate !== undefined
          ? normalizeTtsRate(options.rate)
          : normalizeTtsRate(prefs.ttsRate);
      const sampleText =
        typeof options?.text === 'string' && options.text.trim().length > 0
          ? options.text.trim()
          : DEFAULT_VOICE_SAMPLE_TEXT;

      const runSeq = ++voiceTonePreviewSeq;
      set({
        isPreviewingVoiceTone: true,
        playingAudioKey: null,
        isPlayingFullSession: false,
        fullSessionPlayingIndex: null,
      });

      const handleFinish = () => {
        if (voiceTonePreviewSeq === runSeq && get().isPreviewingVoiceTone) {
          set({ isPreviewingVoiceTone: false });
        }
      };

      speakCleanChunkedText(sampleText, {
        language: 'zh-CN',
        voiceId: resolvedVoiceId,
        rate: resolvedRate,
        respectAutoSpeak: false,
        onEnded: handleFinish,
        onError: handleFinish,
      });
    },

    toggleVoiceMute() {
      const runtime = getRuntime();
      const nextMuted = !get().voiceMuted;
      if (nextMuted) {
        voiceStartToken += 1;
        voiceCaptureEnabledForSession = false;
        runtime.audioBridge?.setMuted(true);
        if (isRealtimeVoiceTransport(activeVoiceHandle?.transport)) activeVoiceHandle?.endAudioStream?.();
        if (
          isRealtimeVoiceTransport(get().voiceTransport) &&
          typeof runtime.audioBridge?.stopCapture === 'function'
        ) {
          void runtime.audioBridge.stopCapture({ commit: false }).catch(() => {
            // ignore
          });
        }
        set({
          voiceMuted: true,
          voiceCapturePaused: true,
          voiceMicActive: false,
        });
        return;
      }

      if (!get().voiceScreenFocused) {
        return;
      }

      runtime.audioBridge?.setMuted(false);
      set({ voiceMuted: false, voiceCapturePaused: false });

      const activeId = get().activeVoiceSessionId;
      const handleSnap = activeVoiceHandle;
      if (
        activeId &&
        handleSnap &&
        isRealtimeVoiceTransport(get().voiceTransport) &&
        runtime.audioBridge &&
        !voiceCaptureEnabledForSession
      ) {
        const resumeGen = ++voiceStartToken;
        void startContinuousLiveMicCapture(
          runtime,
          handleSnap,
          activeId,
          resumeGen
        )
          .then((res) => {
            if (
              res === 'started' &&
              resumeGen === voiceStartToken &&
              get().voiceScreenFocused &&
              get().activeVoiceSessionId === activeId &&
              !get().voiceMuted &&
              !get().voiceCapturePaused
            ) {
              set({ voiceMicActive: true, voiceStatus: 'listening' });
            }
          })
          .catch((err) => {
            if (resumeGen !== voiceStartToken || activeVoiceHandle !== handleSnap) return;
            const msg = extractErrorMessage(err);
            if (isRealtimeVoiceTransport(handleSnap.transport)) {
              suspendVoiceSession(msg);
            } else {
              set({ voiceMicActive: false, voiceStatus: 'error', voiceError: msg, voiceErrorMessage: msg });
              pushToast(msg, 'error');
            }
          });
      }
    },

    async enableLiveMic() {
      const runtime = getRuntime();
      const state = get();
      const sessionId = state.activeVoiceSessionId;
      const handleSnap = activeVoiceHandle;

      if (
        !state.voiceScreenFocused ||
        !sessionId ||
        !handleSnap ||
        !isRealtimeVoiceTransport(state.voiceTransport)
      ) {
        return false;
      }

      if (!runtime.audioBridge) {
        const msg =
          '当前环境不支持实时麦克风采集，请使用文字输入或设备语音模式。';
        set({
          voiceMicActive: false,
          voiceStatus: 'error',
          voiceError: msg,
          voiceErrorMessage: msg,
        });
        pushToast(msg, 'warning');
        return false;
      }

      const enableGen = ++voiceStartToken;
      try {
        runtime.audioBridge.setMuted(false);
        set({
          voiceMuted: false,
          voiceCapturePaused: false,
          voiceError: null,
          voiceErrorMessage: null,
        });

        const captureResult = await startContinuousLiveMicCapture(
          runtime,
          handleSnap,
          sessionId,
          enableGen
        );

        if (
          captureResult !== 'started' ||
          enableGen !== voiceStartToken ||
          !get().voiceScreenFocused ||
          activeVoiceHandle !== handleSnap ||
          get().activeVoiceSessionId !== sessionId ||
          get().voiceMuted ||
          get().voiceCapturePaused
        ) {
          set({ voiceMicActive: false });
          return false;
        }

        set({
          voiceMicActive: true,
          voiceCapturePaused: false,
          voiceMuted: false,
          voiceStatus: 'listening',
          voiceError: null,
          voiceErrorMessage: null,
        });
        return true;
      } catch (err) {
        if (enableGen !== voiceStartToken) {
          return false;
        }
        const msg = extractErrorMessage(err);
        voiceCaptureEnabledForSession = false;
        set({
          voiceMicActive: false,
          voiceStatus: 'error',
          voiceError: msg,
          voiceErrorMessage: msg,
        });
        pushToast(msg, 'error');
        return false;
      }
    },

    async invalidateActiveOnlineVoiceSession(reason) {
      return invalidateActiveOnlineVoiceSession(reason);
    },

    resetVoiceReviewState() {
      cancelFullSessionReplayLoop();
      pendingVoiceClipDiscardSeq += 1;
      clearPendingVoiceClipOwner();
      voiceClipRecorder.stopAudioPlayback();
      voiceClipRecorder.stopCoachSpeech();
      const hasActive = Boolean(get().activeVoiceSessionId);
      set({
        voiceIsDemo: false,
        voiceError: null,
        voiceErrorMessage: null,
        voiceForcedOfflineForLocalOnly: false,
        voiceLocalOnlyNotice: null,
        pendingVoiceClip: null,
        playingAudioKey: null,
        isPlayingFullSession: false,
        fullSessionPlayingIndex: null,
        ...(hasActive
          ? {}
          : {
              voiceStatus: 'idle',
              voiceTransport: null,
              voiceBookId: null,
              voiceBookTitle: null,
              voiceChapterId: null,
              voiceChapterTitle: null,
              voiceOpeningPrompt: null,
              voiceDurationSec: 0,
              voiceTranscript: [],
              voiceCitedKnowledgeIds: [],
              voiceProsody: null,
              lastVoiceReview: null,
              lastFinishedVoiceSession: null,
            }),
      });
    },

    async finishVoiceSession(options) {
      const runtime = getRuntime();
      const capturedEpoch = datasetEpoch;
      const isEpochStillCurrent = (): boolean =>
        datasetEpoch === capturedEpoch && get().datasetEpoch === capturedEpoch;
      const currentActiveId = get().activeVoiceSessionId;
      const explicitSessionId = options?.sessionId?.trim();

      // 场景 A：对已结束的会话执行二次确认后的在线 AI 复盘
      if (explicitSessionId && explicitSessionId !== currentActiveId) {
        try {
          const reviewed = await runtime.services.voice.reviewVoiceSession({
            sessionId: explicitSessionId,
            prosody: options?.prosody,
            preferOfflineReview: options?.preferOfflineReview,
            allowOnlineReview: options?.allowOnlineReview,
            isEpochCurrent: isEpochStillCurrent,
            isSessionAndEpochValid: isEpochStillCurrent,
          });

          if (!isEpochStillCurrent()) {
            return null;
          }

          if (!get().activeVoiceSessionId && get().lastFinishedVoiceSession?.id === explicitSessionId) {
            set({
              voiceProsody: reviewed.session.prosody,
              lastVoiceReview: reviewed.session.review,
              lastFinishedVoiceSession: reviewed.session,
            });
          }

          await Promise.all([
            refreshVoiceHistory(),
            refreshLibraryAndGrowth(),
          ]);

          if (!isEpochStillCurrent()) {
            return null;
          }

          const xpEarned = reviewed.reward.awarded
            ? reviewed.reward.totalXp
            : 0;

          if (reviewed.session.review?.source === 'ai') {
            pushToast('在线 AI 复盘已生成', 'success');
          } else if (reviewed.fallbackReason) {
            pushToast(reviewed.fallbackReason, 'info');
          }

          return {
            session: reviewed.session,
            review: reviewed.session.review,
            xpEarned,
            reward: reviewed.reward,
            usedOfflineFallback: reviewed.usedOfflineFallback,
            fallbackReason: reviewed.fallbackReason,
          };
        } catch (err) {
          if (
            !isEpochStillCurrent() ||
            err instanceof VoiceConnectAbortedError
          ) {
            return null;
          }
          const msg = extractErrorMessage(err);
          pushToast(`语音复盘失败：${msg}`, 'error');
          return null;
        }
      }

      // 场景 B：结束当前活跃语音会话
      // 第一步：在关闭 handle 与清理缓冲前，先同步刷出 provider 中尚未 turnComplete 的流式转写
      const hadIncompleteAssistantTurnBeforeFlush = Boolean(
        liveAssistantTurnOpen ||
          liveAssistantPcmChunks.length > 0 ||
          get().voiceStatus === 'speaking'
      );
      const assistantTurnSeqBeforeFlush = activeAssistantTurnSeq;
      const transportBeforeFinish = get().voiceTransport;

      if (activeVoiceHandle) {
        try {
          activeVoiceHandle.flushPending?.();
        } catch {
          // 保护外部 flushPending 异常，确保后续音频封口与落库继续完成
        }
      }

      // 第二步：把尚未封口的用户/助手 PCM 缓冲编码为 WAV 绑定到对应轮次，并为未完成的助手回复补齐「（已中断）」标记
      if (isRealtimeVoiceTransport(transportBeforeFinish)) {
        flushLiveUserPcm(currentActiveId);
        flushLiveAssistantPcm(currentActiveId, {
          targetTurnSeq: assistantTurnSeqBeforeFlush ?? activeAssistantTurnSeq,
          createInterruptedFallbackEntry: true,
        });
      }

      if (hadIncompleteAssistantTurnBeforeFlush && transportBeforeFinish !== OPENAI_REALTIME_TRANSPORT) {
        let updatedInterruptedText: string | null = null;
        set((state) => {
          const lastIdx = state.voiceTranscript.length - 1;
          if (lastIdx < 0) return state;
          const lastEntry = state.voiceTranscript[lastIdx]!;
          if (lastEntry.role !== 'assistant') return state;
          const trimmedText = lastEntry.text.trim();
          if (!trimmedText || trimmedText.endsWith('（已中断）')) {
            return state;
          }
          updatedInterruptedText = `${trimmedText}（已中断）`;
          const nextTranscript = state.voiceTranscript.map((item, idx) =>
            idx === lastIdx ? { ...item, text: updatedInterruptedText! } : item
          );
          return { voiceTranscript: nextTranscript };
        });
        if (updatedInterruptedText && currentActiveId) {
          const sid = currentActiveId;
          const finalInterruptedText = updatedInterruptedText;
          enqueueVoicePersist(
            () =>
              runtime.services.voice.appendTranscript({
                sessionId: sid,
                role: 'assistant',
                text: finalInterruptedText,
                durationSec: get().voiceDurationSec,
                mergeWithPreviousSameRole: true,
              }),
            capturedEpoch
          );
        }
      }

      // 第三步：再推进连接 token、关闭底层句柄、清理内存缓冲并落库复盘
      voiceStartToken += 1;
      abortPendingVoiceConnect();
      activeHoldRecordingBinding = null;
      clearPendingVoiceClipOwner();
      pendingVoiceSettingsSync = Promise.resolve();
      syncedVoiceSettingsSessionId = null;
      syncedVoiceTopicId = null;
      activeStartTransport = null;
      activeLiveTurnRole = null;
      settlePendingTurnAudio({ allowFallback: false });
      stopVoiceDurationTimer();
      stopHoldRecordingTimer();
      cancelFullSessionReplayLoop();
      pendingOutgoingAudioMeta = null;
      voiceCaptureEnabledForSession = false;
      resetLivePcmBuffers();

      try {
        await voiceClipRecorder.stopAll();
      } catch {
        // ignore
      }

      const handle = activeVoiceHandle;
      activeVoiceHandle = null;
      if (handle) {
        try {
          await handle.close();
        } catch {
          // ignore
        }
      }
      if (runtime.audioBridge) {
        try {
          await runtime.audioBridge.close();
        } catch {
          // ignore
        }
      }

      try {
        await voicePersistQueue;
      } catch {
        // ignore
      }

      if (!isEpochStillCurrent()) {
        return null;
      }

      const {
        activeVoiceSessionId,
        voiceDurationSec,
        voiceTranscript,
        voiceCitedKnowledgeIds,
      } = get();

      if (!activeVoiceSessionId) {
        set({
          voiceStatus: 'idle',
          voiceBookId: null,
          voiceBookTitle: null,
          voiceChapterId: null,
          voiceChapterTitle: null,
          voiceOpeningPrompt: null,
          activePracticePassage: null,
          pendingPracticePassage: null,
          voiceMicActive: false,
          voiceCapturePaused: false,
          isPlayingFullSession: false,
          fullSessionPlayingIndex: null,
          playingAudioKey: null,
        });
        return null;
      }

      try {
        const finished = await runtime.services.voice.finishVoiceSession({
          sessionId: activeVoiceSessionId,
          durationSec: voiceDurationSec,
          transcript: stripUiTranscriptFields(voiceTranscript),
          citedKnowledgeIds: voiceCitedKnowledgeIds,
          prosody: options?.prosody,
          preferOfflineReview: options?.preferOfflineReview,
          allowOnlineReview: options?.allowOnlineReview,
          isEpochCurrent: isEpochStillCurrent,
          isSessionAndEpochValid: isEpochStillCurrent,
        });

        // 恢复备份跨纪元拦截：旧复盘返回后绝不覆盖新数据集状态或弹出旧提示
        if (!isEpochStillCurrent()) {
          return null;
        }

        const xpEarned =
          finished.session.isDemo || !finished.reward.awarded
            ? 0
            : finished.reward.totalXp;

        set({
          voiceStatus: 'idle',
          activeVoiceSessionId: null,
          interruptedVoiceSession: null,
          voiceBookId: null,
          voiceBookTitle: null,
          voiceChapterId: null,
          voiceChapterTitle: null,
          voiceOpeningPrompt: null,
          activePracticePassage: null,
          pendingPracticePassage: null,
          voiceForcedOfflineForLocalOnly: false,
          voiceLocalOnlyNotice: null,
          voiceMicActive: false,
          voiceCapturePaused: false,
          voiceIsDemo: finished.session.isDemo === true,
          voiceError: null,
          voiceErrorMessage: null,
          voiceTranscript: finished.session.transcript,
          voiceProsody: finished.session.prosody,
          lastVoiceReview: finished.session.review,
          lastFinishedVoiceSession: finished.session,
          isHoldRecording: false,
          holdRecordingSec: 0,
          holdInterimTranscript: '',
          voiceSubmitting: false,
          pendingVoiceClip: null,
          playingAudioKey: null,
          isPlayingFullSession: false,
          fullSessionPlayingIndex: null,
        });

        await Promise.all([
          refreshVoiceHistory(),
          refreshLibraryAndGrowth(),
        ]);

        if (!isEpochStillCurrent()) {
          return null;
        }

        if (finished.session.isDemo) {
          pushToast('体验演示已结束（不计入成长 XP）', 'info');
        } else if (finished.session.review === null) {
          if (finished.fallbackReason) pushToast(finished.fallbackReason, 'info');
        } else if (xpEarned > 0) {
          pushToast(`语音练习已复盘保存 +${xpEarned} XP`, 'success');
        } else {
          pushToast('语音练习已保存', 'success');
        }

        return {
          session: finished.session,
          review: finished.session.review,
          xpEarned,
          reward: finished.reward,
          usedOfflineFallback: finished.usedOfflineFallback,
          fallbackReason: finished.fallbackReason,
        };
      } catch (err) {
        if (
          !isEpochStillCurrent() ||
          err instanceof VoiceConnectAbortedError
        ) {
          return null;
        }
        const msg = err instanceof Error && err.name === 'ZodError'
          ? '通话记录格式异常，请在历史记录中查看已保存的部分。'
          : '未能完整保存，请检查设备的可用空间，并在历史记录中查看进度。';
        set({
          voiceStatus: 'idle',
          activeVoiceSessionId: null,
          voiceBookId: null,
          voiceBookTitle: null,
          voiceChapterId: null,
          voiceChapterTitle: null,
          voiceOpeningPrompt: null,
          voiceMicActive: false,
          voiceCapturePaused: false,
          voiceError: msg,
          voiceErrorMessage: msg,
          isHoldRecording: false,
          holdRecordingSec: 0,
          holdInterimTranscript: '',
          voiceSubmitting: false,
          pendingVoiceClip: null,
          playingAudioKey: null,
        });
        pushToast(msg, 'error');
        return null;
      }
    },

    async stopVoiceSession(options) {
      const result = await get().finishVoiceSession(options);
      return result?.session ?? null;
    },

    // ---- 安静文字对练与军师 ----

    async startRoleplay(presetId, preferOffline, focusCardId, approval) {
      const voiceBefore = get();
      if (
        voiceBefore.voiceMicActive ||
        voiceBefore.isHoldRecording ||
        voiceBefore.voiceStatus === 'connecting' ||
        voiceBefore.voiceStatus === 'speaking' ||
        voiceCaptureEnabledForSession
      ) {
        await get().pauseOrStopVoiceForViewSwitch('切换至安静文字对练');
      }
      const req = createTrackedCoachRequest();
      set({
        roleplayLoading: true,
        lastRoleplayReview: null,
        roleplayEndpointNotice: null,
        roleplayFallbackNotice: null,
      });
      try {
        const res = await getServices().coach.startRoleplaySession({
          presetId,
          focusCardId,
          approval,
          preferOffline,
          signal: req.controller.signal,
          isEpochCurrent: req.isEpochCurrent,
        });
        if (!req.isEpochCurrent()) {
          return;
        }
        const coachSessions = await getServices().coach.listCoachSessions();
        if (!req.isEpochCurrent()) {
          return;
        }
        set({
          activeRoleplaySession: res.session,
          roleplayMessages: res.messages,
          coachSessions,
          roleplayLoading: false,
        });
      } catch (err) {
        if (!req.isEpochCurrent() || err instanceof StaleCoachRequestError) {
          if (req.epoch === datasetEpoch) {
            set({ roleplayLoading: false });
          }
          return;
        }
        set({ roleplayLoading: false });
        pushToast(extractErrorMessage(err), 'error');
      } finally {
        req.cleanup();
      }
    },

    clearCoachInputError() {
      set({ coachInputError: null });
    },

    async sendRoleplayMessage(content) {
      const validation = validateRoleplayMessageInput(content);
      if (!validation.ok) {
        set({ coachInputError: validation.error });
        pushToast(validation.error, 'warning');
        return null;
      }

      const session = get().activeRoleplaySession;
      if (!session) {
        const msg = '请先选择一个对练场景开始对话';
        set({ coachInputError: msg });
        pushToast(msg, 'warning');
        return null;
      }

      const req = createTrackedCoachRequest();
      set({ roleplayLoading: true, coachInputError: null });
      try {
        const res = await getServices().coach.sendRoleplayMessage({
          sessionId: session.id,
          content: validation.cleaned,
          signal: req.controller.signal,
          isEpochCurrent: req.isEpochCurrent,
        });
        if (!req.isEpochCurrent()) {
          return null;
        }
        set((state) => ({
          roleplayMessages: [
            ...state.roleplayMessages,
            res.userMessage,
            res.assistantMessage,
          ],
          roleplayEndpointNotice: res.endpointLockedNotice ?? null,
          roleplayFallbackNotice: res.fallbackReason ?? null,
          coachInputError: null,
          roleplayLoading: false,
        }));
        if (res.fallbackReason) {
          pushToast('在线响应异常，已平滑切换离线教练接续', 'info');
        }
        return res;
      } catch (err) {
        if (!req.isEpochCurrent() || err instanceof StaleCoachRequestError) {
          if (req.epoch === datasetEpoch) {
            set({ roleplayLoading: false });
          }
          return null;
        }
        const msg = extractErrorMessage(err);
        set({ roleplayLoading: false, coachInputError: msg });
        pushToast(msg, 'error');
        return null;
      } finally {
        req.cleanup();
      }
    },

    async finishRoleplay(preferOffline) {
      const session = get().activeRoleplaySession;
      if (!session) return null;

      const req = createTrackedCoachRequest();
      set({ roleplayLoading: true });
      try {
        const res = await getServices().coach.finishRoleplaySession({
          sessionId: session.id,
          preferOffline,
          signal: req.controller.signal,
          isEpochCurrent: req.isEpochCurrent,
        });
        if (!req.isEpochCurrent()) {
          return null;
        }
        const coachSessions = await getServices().coach.listCoachSessions();
        if (!req.isEpochCurrent()) {
          return null;
        }
        set({
          activeRoleplaySession: res.session,
          lastRoleplayReview: res.review,
          roleplayEndpointNotice: res.endpointLockedNotice ?? null,
          roleplayFallbackNotice: res.noUserUtterance
            ? null
            : (res.fallbackReason ?? null),
          coachSessions,
          roleplayLoading: false,
        });
        await refreshTodayAndGrowth();
        if (!req.isEpochCurrent()) {
          return null;
        }
        if (res.noUserUtterance) {
          pushToast(
            '尚未发出有效发言，本次结束不计能力分、经验值与连胜',
            'info'
          );
        } else if (res.reward?.awarded) {
          pushToast(`对练复盘完成 +${res.reward.totalXp} XP`, 'success');
        }
        return res;
      } catch (err) {
        if (!req.isEpochCurrent() || err instanceof StaleCoachRequestError) {
          if (req.epoch === datasetEpoch) {
            set({ roleplayLoading: false });
          }
          return null;
        }
        set({ roleplayLoading: false });
        pushToast(extractErrorMessage(err), 'error');
        return null;
      } finally {
        req.cleanup();
      }
    },

    selectAdvisorProfile(profileId) {
      const prevProfileId = get().advisorProfileId;
      const profile =
        profileId !== null
          ? get().careProfiles.find((p) => p.id === profileId) ?? null
          : null;
      const nextProfileId = profile ? profile.id : null;
      // 切换选中人物时立即清空上一人物已勾选的外发字段列表，杜绝把人物 A 的字段带给人物 B
      const fields =
        profile && nextProfileId === prevProfileId
          ? get().advisorSelectedFields
          : [];
      set({
        advisorProfileId: nextProfileId,
        advisorSelectedFields: fields,
        advisorDraftSummary: buildProfileDraft(profile, fields),
        // 切换关联档案必须清空已确认摘要，强制重新预览确认
        advisorConfirmedSummary: null,
      });
    },

    setAdvisorSelectedFields(fields) {
      const profileId = get().advisorProfileId;
      const profile =
        profileId !== null
          ? get().careProfiles.find((p) => p.id === profileId) ?? null
          : null;
      set({
        advisorSelectedFields: [...fields],
        advisorDraftSummary: buildProfileDraft(profile, fields),
        advisorConfirmedSummary: null,
      });
    },

    confirmAdvisorProfileSummary(editedSummary) {
      const candidate = (
        editedSummary !== undefined ? editedSummary : get().advisorDraftSummary
      ).trim();
      set({
        advisorConfirmedSummary: candidate.length > 0 ? candidate : null,
      });
      if (candidate.length > 0) {
        pushToast('已确认本次军师附带的脱敏人物摘要', 'info');
      }
    },

    clearAdvisorProfileSummary() {
      set({
        advisorSelectedFields: [],
        advisorDraftSummary: '',
        advisorConfirmedSummary: null,
      });
    },

    async requestAdvisorReply(input) {
      const req = createTrackedCoachRequest();
      set({ advisorLoading: true });
      try {
        const { advisorProfileId, advisorConfirmedSummary } = get();
        const res = await getServices().coach.requestAdvisorReply({
          question: input.question,
          intent: input.intent,
          approval: input.approval,
          profileId: advisorConfirmedSummary ? advisorProfileId : null,
          confirmedProfileSummary: advisorConfirmedSummary,
          preferOffline: input.preferOffline,
          signal: req.controller.signal,
          isEpochCurrent: req.isEpochCurrent,
        });
        if (!req.isEpochCurrent()) {
          throw new StaleCoachRequestError();
        }
        const coachSessions = await getServices().coach.listCoachSessions();
        if (!req.isEpochCurrent()) {
          throw new StaleCoachRequestError();
        }
        set({
          lastAdvisorResult: res.result,
          lastAdvisorSnippets: res.retrievedSnippets,
          coachSessions,
          advisorLoading: false,
        });
        return res;
      } catch (err) {
        if (!req.isEpochCurrent() || err instanceof StaleCoachRequestError) {
          if (req.epoch === datasetEpoch) {
            set({ advisorLoading: false });
          }
          throw err;
        }
        set({ advisorLoading: false });
        pushToast(extractErrorMessage(err), 'error');
        throw err;
      } finally {
        req.cleanup();
      }
    },

    // ---- 人际细心档案 ----

    async loadCareProfiles(includeArchived = false) {
      const capturedEpoch = datasetEpoch;
      const mySeq = ++careLoadSeq;
      const profiles = await getServices().care.listCareProfiles({
        includeArchived,
      });
      if (capturedEpoch !== datasetEpoch || mySeq !== careLoadSeq) {
        return;
      }
      const upcomingReminders = await getServices().care.getUpcomingReminders(
        get().todayDate,
        7
      );
      if (capturedEpoch !== datasetEpoch || mySeq !== careLoadSeq) {
        return;
      }
      set({ careProfiles: profiles, upcomingReminders });
    },

    async selectCareProfile(profileId) {
      const capturedEpoch = datasetEpoch;
      const mySeq = ++careNotesLoadSeq;
      const prevProfileId = get().selectedCareProfileId;
      const switchedPerson = prevProfileId !== profileId;
      set((state) => ({
        selectedCareProfileId: profileId,
        // 切换选中人物时立即清空上一人物已勾选的外发字段列表与未确认草稿
        ...(switchedPerson
          ? {
              advisorSelectedFields: [],
              advisorDraftSummary: '',
              advisorConfirmedSummary: null,
              ...(state.advisorProfileId !== null &&
              state.advisorProfileId !== profileId
                ? { advisorProfileId: null }
                : {}),
            }
          : {}),
      }));
      if (!profileId) return;
      const notes = await getServices().care.listCareNotes(profileId);
      if (
        capturedEpoch !== datasetEpoch ||
        mySeq !== careNotesLoadSeq ||
        get().selectedCareProfileId !== profileId
      ) {
        return;
      }
      set((state) => ({
        careNotesByProfile: {
          ...state.careNotesByProfile,
          [profileId]: notes,
        },
      }));
    },

    async loadCareNotes(profileId) {
      const cleanId = profileId.trim();
      if (!cleanId) return [];
      const capturedEpoch = datasetEpoch;
      const mySeq = ++careNotesLoadSeq;
      const notes = await getServices().care.listCareNotes(cleanId);
      if (capturedEpoch !== datasetEpoch || mySeq !== careNotesLoadSeq) {
        return [];
      }
      set((state) => ({
        careNotesByProfile: {
          ...state.careNotesByProfile,
          [cleanId]: notes,
        },
      }));
      return notes;
    },

    async createCareProfile(input) {
      const created = await getServices().care.createCareProfile(input);
      await get().loadCareProfiles(false);
      set({ selectedCareProfileId: created.id });
      pushToast(`已创建「${created.nickname}」的人际档案`, 'success');
      return created;
    },

    async updateCareProfile(id, patch) {
      const updated = await getServices().care.updateCareProfile(id, patch);
      await get().loadCareProfiles(false);
      pushToast('人际档案已更新', 'success');
      return updated;
    },

    async archiveCareProfile(id, archived = true) {
      await getServices().care.updateCareProfile(id, { archived });
      await get().loadCareProfiles(false);
      if (archived && get().selectedCareProfileId === id) {
        set({ selectedCareProfileId: null });
      }
      pushToast(archived ? '档案已归档' : '档案已恢复', 'info');
    },

    async addCareNote(input) {
      const capturedEpoch = datasetEpoch;
      const res = await getServices().care.addCareNote(input);
      if (capturedEpoch !== datasetEpoch) {
        return;
      }
      const notes = await getServices().care.listCareNotes(input.profileId);
      if (capturedEpoch !== datasetEpoch) {
        return;
      }
      set((state) => ({
        careNotesByProfile: {
          ...state.careNotesByProfile,
          [input.profileId]: notes,
        },
      }));
      await refreshTodayAndGrowth();
      if (res.reward.awarded) {
        pushToast(`贴心行动已记录 +${res.reward.totalXp} 照顾 XP`, 'success');
      } else {
        pushToast('细心观察已记录', 'success');
      }
    },

    // ---- 设置、独立语音端点与备份 ----

    async saveEndpointAndKey(input) {
      const prevVoiceEndpointId =
        get().voiceEndpoint?.id ?? get().voicePreferences.voiceEndpointId;
      const affectsVoiceBefore = Boolean(
        prevVoiceEndpointId &&
          input.id === prevVoiceEndpointId &&
          hasActiveOnlineVoiceSession()
      );
      if (affectsVoiceBefore) {
        abortPendingVoiceConnect();
      }
      const res = await getServices().settings.saveEndpointAndKey(input);
      await refreshSettings();
      let invalidated = false;
      if (
        prevVoiceEndpointId &&
        (res.config.id === prevVoiceEndpointId ||
          res.previousEndpointId === prevVoiceEndpointId ||
          input.id === prevVoiceEndpointId)
      ) {
        invalidated = await invalidateActiveOnlineVoiceSession(
          '关联语音端点配置或密钥已更新，已自动断开旧在线语音会话，请重新连线',
          { force: affectsVoiceBefore }
        );
      }
      if (!invalidated) {
        if (res.rotated) {
          pushToast(
            '已更新端点配置版本并清空旧端点密钥，请确认新密钥状态',
            'info'
          );
        } else {
          pushToast('AI 端点配置已保存', 'success');
        }
      }
      return res;
    },

    async saveVoiceEndpoint(input) {
      try {
        const hadOnlineBefore = hasActiveOnlineVoiceSession();
        if (hadOnlineBefore) {
          abortPendingVoiceConnect();
        }
        // 严格隔离：默认 alsoActivateForText: false，严禁覆盖当前文字端点
        const res = await getServices().settings.saveVoiceEndpointConfig({
          ...input,
          alsoActivateForText: input.alsoActivateForText ?? false,
        });
        bumpVoiceEndpointCacheEpoch();
        await refreshSettings();
        const invalidated = await invalidateActiveOnlineVoiceSession(
          res.rotated
            ? '独立语音端点地址或密钥已轮换，已自动断开旧在线语音会话，请重新连线'
            : '独立语音端点配置已更新，已自动断开旧在线语音会话，请重新连线',
          { force: hadOnlineBefore }
        );
        if (!invalidated) {
          if (res.rotated) {
            pushToast(
              '已更新独立语音端点版本并清空旧密钥，请确认新密钥状态',
              'info'
            );
          } else {
            pushToast('独立语音端点配置已保存', 'success');
          }
        }
        return res;
      } catch (err) {
        pushToast(extractErrorMessage(err), 'error');
        throw err;
      }
    },

    async deleteVoiceEndpoint(endpointId) {
      const runtime = getRuntime();
      const targetId = endpointId?.trim() || get().voiceEndpoint?.id || '';
      if (!targetId) {
        return;
      }
      try {
        const hadOnlineBefore = hasActiveOnlineVoiceSession();
        if (hadOnlineBefore) {
          abortPendingVoiceConnect();
        }
        const [activeTextEndpoint, currentPrefs] = await Promise.all([
          runtime.endpointConfigStore.getActiveEndpoint(),
          runtime.endpointConfigStore.getVoicePreferences(),
        ]);

        // 先解绑独立语音端点引用，确保不遗留悬空 voiceEndpointId（仅局部 patch，不回写隐私键）
        if (currentPrefs.voiceEndpointId === targetId) {
          await runtime.services.settings.saveVoicePreferences({
            voiceEndpointId: null,
          });
        }

        // 仅当目标端点不是当前文字激活端点时才删除端点及其密钥，严禁破坏文字端点！
        if (!activeTextEndpoint || activeTextEndpoint.id !== targetId) {
          await runtime.services.settings.clearEndpointApiKey(targetId);
          await runtime.endpointConfigStore.deleteEndpoint(targetId);
        }

        bumpVoiceEndpointCacheEpoch();
        await refreshSettings();
        const invalidated = await invalidateActiveOnlineVoiceSession(
          '独立语音端点已移除，已自动断开旧在线语音会话',
          { force: hadOnlineBefore }
        );
        if (!invalidated) {
          pushToast('已移除独立语音端点配置', 'info');
        }
      } catch (err) {
        pushToast(extractErrorMessage(err), 'error');
        throw err;
      }
    },

    async setActiveEndpoint(endpointId) {
      await getServices().settings.setActiveEndpoint(endpointId);
      await refreshSettings();
      pushToast('已切换当前激活的 AI 端点', 'success');
    },

    async clearEndpointApiKey(endpointId) {
      const currentVoiceEpId =
        get().voiceEndpoint?.id ?? get().voicePreferences.voiceEndpointId;
      const affectsVoiceBefore = Boolean(
        currentVoiceEpId &&
          endpointId === currentVoiceEpId &&
          hasActiveOnlineVoiceSession()
      );
      if (affectsVoiceBefore) {
        abortPendingVoiceConnect();
      }
      await getServices().settings.clearEndpointApiKey(endpointId);
      await refreshSettings();
      let invalidated = false;
      if (currentVoiceEpId && endpointId === currentVoiceEpId) {
        invalidated = await invalidateActiveOnlineVoiceSession(
          '语音端点密钥已清除，已自动断开旧在线语音会话',
          { force: affectsVoiceBefore }
        );
      }
      if (!invalidated) {
        pushToast('已清除该端点的 API Key', 'info');
      }
    },

    async saveVoicePreferences(prefs) {
      const current = get().voicePreferences;
      // v5.5 P0-1：彻底取消用页面旧内存态 current 补全未传入字段！
      // 仅将调用方显式传入的 !== undefined 字段打包为局部 patch，避免多标签页旧内存覆盖他端撤权！
      const patch: Partial<VoicePreferences> = {};
      if (prefs.channel !== undefined) {
        patch.channel = prefs.channel;
      }
      if (prefs.voiceEndpointId !== undefined) {
        patch.voiceEndpointId = prefs.voiceEndpointId;
      }
      if (prefs.allowUserNoteInVoiceTools !== undefined) {
        patch.allowUserNoteInVoiceTools = prefs.allowUserNoteInVoiceTools;
      }
      if (prefs.geminiVoiceName !== undefined) {
        patch.geminiVoiceName = prefs.geminiVoiceName;
      }
      if (prefs.geminiLiveVoiceId !== undefined) {
        patch.geminiLiveVoiceId = prefs.geminiLiveVoiceId;
      }
      if (prefs.openAIRealtimeVoiceId !== undefined) {
        patch.openAIRealtimeVoiceId = prefs.openAIRealtimeVoiceId;
      }
      if (prefs.saveCallAudio !== undefined) {
        patch.saveCallAudio = prefs.saveCallAudio;
      }
      if (prefs.autoMatchRoleVoice !== undefined) {
        patch.autoMatchRoleVoice = prefs.autoMatchRoleVoice;
      }
      if (prefs.localTtsVoiceId !== undefined) {
        patch.localTtsVoiceId = prefs.localTtsVoiceId;
      }
      if (prefs.ttsRate !== undefined) {
        patch.ttsRate = normalizeTtsRate(prefs.ttsRate);
      }
      if (prefs.autoSpeakReplies !== undefined) {
        patch.autoSpeakReplies = prefs.autoSpeakReplies;
      }
      if (prefs.bookNarrationEngine !== undefined) {
        patch.bookNarrationEngine = prefs.bookNarrationEngine;
      }
      if (prefs.bookNarrationScope !== undefined) {
        patch.bookNarrationScope = prefs.bookNarrationScope;
      }

      const willTurnOffUserNote = prefs.allowUserNoteInVoiceTools === false;
      const willChangeChannelOrEndpoint =
        (prefs.channel !== undefined && prefs.channel !== current.channel) ||
        (prefs.voiceEndpointId !== undefined &&
          (prefs.voiceEndpointId ?? null) !== (current.voiceEndpointId ?? null));
      const affectsOnlineBefore =
        (willTurnOffUserNote || willChangeChannelOrEndpoint) &&
        hasActiveOnlineVoiceSession();
      if (affectsOnlineBefore) {
        abortPendingVoiceConnect();
      }

      const saved = await getServices().settings.saveVoicePreferences(patch);
      await refreshSettings();
      syncRuntimeSpeechPreferences(saved);

      if (saved.saveCallAudio === false) {
        discardUnsavedCallAudio();
      }
      const nextAutoSpeak = saved.autoSpeakReplies !== false;
      if (prefs.autoSpeakReplies === false || !nextAutoSpeak) {
        stopAllCoachAndReplayAudio({ resetSpeakingToListening: true });
      }

      const turnedOffUserNote =
        prefs.allowUserNoteInVoiceTools === false ||
        ((activeOnlineSessionUserNoteAllowed === true ||
          (current.allowUserNoteInVoiceTools ?? false) === true) &&
          saved.allowUserNoteInVoiceTools !== true);
      const channelOrEndpointChanged =
        (prefs.channel !== undefined && current.channel !== saved.channel) ||
        (prefs.voiceEndpointId !== undefined &&
          (current.voiceEndpointId ?? null) !== (saved.voiceEndpointId ?? null));

      let invalidated = false;
      if (turnedOffUserNote) {
        invalidated = await invalidateActiveOnlineVoiceSession(
          '已关闭语音工具个人批注外发权限，已自动断开旧在线语音会话以防批注外发',
          { force: affectsOnlineBefore }
        );
      } else if (channelOrEndpointChanged) {
        invalidated = await invalidateActiveOnlineVoiceSession(
          '语音通道或绑定端点已变更，已自动断开旧在线语音会话，请重新连线',
          { force: affectsOnlineBefore }
        );
      }

      const touchedChannelOrSecurity =
        prefs.channel !== undefined ||
        prefs.voiceEndpointId !== undefined ||
        prefs.allowUserNoteInVoiceTools !== undefined;
      const touchedVoiceToneOrRate =
        prefs.geminiVoiceName !== undefined ||
        prefs.geminiLiveVoiceId !== undefined ||
        prefs.openAIRealtimeVoiceId !== undefined ||
        prefs.autoMatchRoleVoice !== undefined ||
        prefs.localTtsVoiceId !== undefined ||
        prefs.ttsRate !== undefined;

      if (!invalidated) {
        if (touchedChannelOrSecurity) {
          pushToast('语音通道偏好已保存', 'success');
        } else if (touchedVoiceToneOrRate) {
          pushToast('语音播报偏好已保存', 'success');
        }
      }
      return saved;
    },

    async testEndpointConnection(input) {
      const result = await getServices().settings.testEndpointConnection(input);
      if (input?.signal?.aborted) return result;
      set({ connectionTestResult: result });
      pushToast(result.message, result.ok ? 'success' : 'warning');
      return result;
    },

    async listAvailableModels(input) {
      return getServices().settings.listAvailableModels(input);
    },

    async switchEndpointModel(input) {
      try {
        const hadOnlineBefore =
          input.channel === 'voice' && hasActiveOnlineVoiceSession();
        if (hadOnlineBefore) {
          abortPendingVoiceConnect();
        }
        const res = await getServices().settings.switchEndpointModel(input);
        await refreshSettings();
        let invalidated = false;
        if (input.channel === 'voice') {
          invalidated = await invalidateActiveOnlineVoiceSession(
            `实时语音模型已切换为 ${res.config.model}，请重新连线`,
            { force: hadOnlineBefore }
          );
        }
        if (!invalidated) {
          pushToast(
            `${input.channel === 'voice' ? '语音' : '文字'}模型已切换为 ${res.config.model}`,
            'success'
          );
        }
        return res;
      } catch (err) {
        pushToast(extractErrorMessage(err), 'error');
        throw err;
      }
    },

    async exportBackup(options) {
      await Promise.all([noteWrites, readerPrefsWrites]);
      const state = get();
      const [storedPrefs, dbItems] = await Promise.all([
        readStoredReaderPrefs(),
        allKnowledgeItemsSnapshot.length > 0
          ? Promise.resolve(allKnowledgeItemsSnapshot)
          : getServices().knowledge.listKnowledge().catch(() => state.knowledgeItems),
      ]);

      const validKnowledgeIds = new Set(dbItems.map((it) => it.id));
      const validBookIds = new Set<string>();
      for (const it of dbItems) {
        if (it.bookId?.trim()) validBookIds.add(it.bookId.trim());
        else if (it.sourceGroupId?.trim()) validBookIds.add(it.sourceGroupId.trim());
        else if (it.source === 'user') validBookIds.add('book-user-loose-notes');
        else validBookIds.add('book-builtin-essentials');
        if (it.sourceGroupId?.trim()) validBookIds.add(it.sourceGroupId.trim());
      }

      const readingProgressByBook: Record<string, BackupBookReadingProgress> = {};
      for (const [key, entry] of Object.entries(state.readingProgressByBook)) {
        const bookId = entry.bookId.trim() || key.trim();
        if (!bookId) continue;
        const cleanCardId =
          entry.cardId.trim() && validKnowledgeIds.has(entry.cardId.trim())
            ? entry.cardId.trim()
            : '';
        const completedCardIds = entry.completedCardIds.filter((id) =>
          validKnowledgeIds.has(id)
        );
        const bookmarkedCardIds = entry.bookmarkedCardIds.filter((id) =>
          validKnowledgeIds.has(id)
        );
        if (
          !cleanCardId &&
          completedCardIds.length === 0 &&
          bookmarkedCardIds.length === 0 &&
          !validBookIds.has(bookId)
        ) {
          continue;
        }
        readingProgressByBook[bookId] = {
          bookId,
          cardId: cleanCardId,
          chapterIndex: Math.max(0, Math.floor(entry.chapterIndex)),
          chapterTitle: entry.chapterTitle,
          scrollOffset:
            typeof entry.scrollOffset === 'number' &&
            Number.isFinite(entry.scrollOffset) &&
            entry.scrollOffset >= 0
              ? entry.scrollOffset
              : 0,
          ...readingAnchor(cleanCardId && cleanCardId === entry.cardId ? entry.readingAnchor : undefined),
          ...listeningPosition(cleanCardId && cleanCardId === entry.cardId ? entry.listeningParagraph : undefined),
          completedCardIds: dedupeCleanStrings(completedCardIds),
          bookmarkedCardIds: dedupeCleanStrings(bookmarkedCardIds),
          updatedAt: entry.updatedAt || new Date().toISOString(),
        };
      }

      const readingNotes: BackupReadingNoteItem[] = state.readingNotes
        .filter(
          (note) =>
            note.id.trim().length > 0 &&
            note.bookId.trim().length > 0 &&
            note.note.trim().length > 0
        )
        .map((note) => ({
          id: note.id.trim(),
          bookId: note.bookId.trim(),
          bookTitle: note.bookTitle,
          chapterIndex: Math.max(0, Math.floor(note.chapterIndex)),
          chapterTitle: note.chapterTitle,
          cardId: validKnowledgeIds.has(note.cardId.trim()) ? note.cardId.trim() : '',
          passage: note.passage,
          note: note.note.trim(),
          ...(note.highlight ? { highlight: note.highlight } : {}),
          createdAt: note.createdAt || new Date().toISOString(),
        }));

      const favoriteReplies: BackupFavoriteReplyItem[] = state.favoriteReplies
        .filter((fav) => fav.id.trim().length > 0 && fav.text.trim().length > 0)
        .map((fav) => ({
          id: fav.id.trim(),
          text: fav.text.trim(),
          source: fav.source,
          savedAt: fav.savedAt || new Date().toISOString(),
          ...(fav.topicLabel ? { topicLabel: fav.topicLabel } : {}),
          ...(fav.cardId?.trim() ? { cardId: fav.cardId.trim() } : {}),
          ...(fav.rawExcerpt ? { rawExcerpt: fav.rawExcerpt } : {}),
        }));

      const hasCustomizedReaderPrefs =
        storedPrefs !== null ||
        state.readerFontSize !== DEFAULT_READER_FONT_SIZE ||
        state.readerNightMode !== false ||
        state.showGrowthWidgets !== true ||
        state.voiceOrbStyle !== DEFAULT_VOICE_ORB_STYLE ||
        state.uiPreset !== DEFAULT_UI_PRESET ||
        state.uiIcon !== 'auto' ||
        state.uiTheme !== DEFAULT_UI_THEME ||
        state.uiDensity !== DEFAULT_UI_DENSITY ||
        state.readerLineHeight !== DEFAULT_READER_LINE_HEIGHT ||
        state.readerFontFamily !== DEFAULT_READER_FONT_FAMILY;

      const safeBookCoversForBackup = normalizeBookCoversMap(
        state.bookCoversByBookId
      );
      const personalCovers = normalizeBookCoversMap(state.personalCoversByBookId, true);
      const safeUserInterestsForBackup = normalizeUserInterests(
        state.userInterests
      );

      const directories: Record<string, WebnovelDirectory> = {};
      for (const [bookId, raw] of Object.entries(state.webnovelDirectoriesByBookId)) {
        if (!validBookIds.has(bookId) || !supportsMainlandNovelContinuation(raw.sourceUrl)) continue;
        const parsed = BackupWebnovelDirectorySchema.safeParse(sanitizeStoredWebnovelDirectory(raw));
        if (parsed.success) directories[bookId] = parsed.data;
      }
      const comicPageProgress = exportComicPageProgress(dbItems);
      const readingState: BackupReadingState = {
        readingProgressByBook,
        ...(comicPageProgress.length ? { comicPageProgress } : {}),
        ...(Object.keys(directories).length ? { webnovelDirectoriesByBookId: directories } : {}),
        readingNotes,
        favoriteReplies,
        ...(hasCustomizedReaderPrefs ? { readerPreferences: readerPrefsSnapshot(state) } : {}),
        ...(safeUserInterestsForBackup.length > 0
          ? { userInterests: safeUserInterestsForBackup }
          : {}),
        ...(Object.keys(personalCovers).length ? { personalCoversByBookId: personalCovers } : {}),
        ...(Object.keys(safeBookCoversForBackup).length > 0
          ? { bookCoversByBookId: safeBookCoversForBackup }
          : {}),
        ...(state.customCheckinTasks.length > 0
          ? { customCheckinTasks: state.customCheckinTasks }
          : {}),
      };

      return getServices().settings.exportAppBackup({
        readingState, omitAudio: options?.omitAudio, omitComicAssets: options?.omitComicAssets,
      });
    },

    previewBackup(rawJsonOrSnapshot) {
      return parseAndValidateBackup(rawJsonOrSnapshot);
    },

    async resetLearningData(options) {
      let tasks: CleanupTask[];
      if (options?.retryCleanup) {
        if (pendingLearningCleanup?.epoch !== datasetEpoch) return 'failed';
        tasks = pendingLearningCleanup.tasks;
      } else {
        // 主库提交成功后，失败重试仅处理遗留项目，不再覆盖数据库。
        const result = await get().importBackup(initialLearningSnapshot(), { forReset: true });
        if (!result.ok) return 'failed';
        const storage = getPreferencesStorage();
        const { platform } = getRuntime();
        tasks = [
          () => clearLearningCache(platform),
          clearAllComicAssets,
          () => platform === 'web' && typeof indexedDB === 'undefined' ? undefined : mediaDownloads.clear(),
          () => clearVideoWatchHistory({ verify: true }),
          clearAllComicWatchData, clearDramaFavorites, resetBookHistoryHiddenMap,
          clearComicPageProgress, clearNoteHighlightStyles,
          ...[
            READING_PROGRESS_STORAGE_KEY, READING_NOTES_STORAGE_KEY, FAVORITE_REPLIES_STORAGE_KEY,
            PERSONAL_COVERS_KEY, BOOK_COVERS_STORAGE_KEY, BOOK_CATEGORIES_STORAGE_KEY,
            USER_INTERESTS_STORAGE_KEY, DIALOGUE_RESUME_KEY, CUSTOM_CHECKIN_TASKS_STORAGE_KEY,
            CHAPTER_SCENARIOS_CACHE_KEY, 'lumitalk.shelf.hiddenBookIds.v1',
            'lumitalk.reader.search_history.v1', 'lumitalk.comic.pageProgress.v1',
            'lumitalk.reader.noteHighlightStyles.v1', 'lumitalk.v2.recent_recommended_history',
          ].map(key => async () => {
            const stores = new Set([storage, globalThis.localStorage, getNativePrefsStorage()]);
            for (const target of stores) {
              if (!target) continue;
              await target.removeItem(key);
              if (await target.getItem(key) !== null) throw new Error('本机记录清除后校验失败。');
            }
          }),
        ];
        if (result.refreshFailed) tasks.push(() => get().refreshAll());
        set({
          userInterests: [], hasCompletedInterestOnboarding: false,
          bookCategoriesByBookId: {}, customCheckinTasks: [],
          chapterScenariosCache: {}, generatingChapterScenarios: false,
        });
      }
      const epoch = datasetEpoch;
      const cleanup = await Promise.allSettled(tasks.map(async run => run()));
      const remaining = tasks.filter((_, index) => cleanup[index]?.status === 'rejected');
      if (epoch !== datasetEpoch) return 'partial';
      if (remaining.length) {
        pendingLearningCleanup = { epoch, tasks: remaining };
        pushToast('主记录已清除，部分本机数据清理或界面刷新未完成。请重试。', 'warning');
        return 'partial';
      }
      pendingLearningCleanup = undefined;
      pushToast('已清除本机的学习记录，保留了连接设置', 'success');
      return 'cleared';
    },

    async checkForAppUpdate(options) {
      const manual = options?.manual === true;
      const isDesktop = isTauriDesktop();
      let currentVersion =
        options?.currentVersionOverride?.trim() ||
        get().appRuntimeVersion ||
        getCurrentAppVersionSafe();
      if (!options?.currentVersionOverride?.trim() && isDesktop) {
        const nativeVersion = await getDesktopAppVersion();
        if (nativeVersion) {
          currentVersion = nativeVersion;
          if (get().appRuntimeVersion !== nativeVersion) {
            set({ appRuntimeVersion: nativeVersion });
          }
        }
      }
      const state = get();

      if (!manual && (!state.autoCheckUpdates ||
          (typeof navigator !== 'undefined' && navigator.onLine === false))) {
        return {
          status: state.updateCheckStatus === 'available' ? 'available' : 'up_to_date',
          currentVersion,
          ...(state.updateRelease
            ? { release: state.updateRelease }
            : {
                release: {
                  tagName: `v${currentVersion}`,
                  version: currentVersion,
                  name: `晴语 v${currentVersion}`,
                  body: '',
                  publishedAt: null,
                  htmlUrl: 'https://github.com/maobukeai/lumitalk/releases/latest',
                  prerelease: false,
                  apkAsset: null,
                  checksumAsset: null,
                },
              }),
          checkedAt: state.lastUpdateCheckedAt ?? new Date().toISOString(),
        } as UpdateCheckResult;
      }

      const persistedCheckedMs =
        !options?.fetchImpl && state.lastUpdateCheckedAt
          ? Date.parse(state.lastUpdateCheckedAt)
          : Number.NaN;
      const effectiveLastCheckMs = Math.max(
        lastSessionAutoCheckMs,
        Number.isFinite(persistedCheckedMs) ? persistedCheckedMs : 0
      );

      if (
        !manual &&
        effectiveLastCheckMs > 0 &&
        Date.now() - effectiveLastCheckMs < AUTO_UPDATE_CHECK_COOLDOWN_MS &&
        state.updateRelease &&
        (state.updateCheckStatus === 'available' ||
          state.updateCheckStatus === 'up_to_date')
      ) {
        return {
          status: state.updateCheckStatus,
          currentVersion,
          release: state.updateRelease,
          checkedAt: state.lastUpdateCheckedAt ?? new Date().toISOString(),
        };
      }

      // 若上次自动检查失败（如断网或 GitHub API 限流），5 分钟内切换窗口不重复请求以免加重限流
      if (
        !manual &&
        lastSessionAutoErrorMs > 0 &&
        Date.now() - lastSessionAutoErrorMs < AUTO_UPDATE_ERROR_COOLDOWN_MS &&
        (state.updateCheckStatus === 'error' ||
          state.updateCheckStatus === 'no_release')
      ) {
        return {
          status: state.updateCheckStatus,
          currentVersion,
          checkedAt: state.lastUpdateCheckedAt ?? new Date().toISOString(),
          message: state.updateErrorMessage ?? '请稍后重试。',
        } as UpdateCheckResult;
      }

      if (inFlightAppUpdateCheck) {
        return inFlightAppUpdateCheck;
      }

      set({
        updateCheckStatus: 'checking',
        updateErrorMessage: null,
      });

      const task = (async (): Promise<UpdateCheckResult> => {
        try {
          const result = await checkForGitHubUpdate({
            currentVersion,
            fetchImpl: options?.fetchImpl,
            desktopFallback: isDesktop ? checkDesktopUpdateFallback : undefined,
          });
          const latest = get();
          if (result.status === 'available') {
            lastSessionAutoCheckMs = Date.now();
            lastSessionAutoErrorMs = 0;
            const shouldPrompt =
              manual ||
              (result.release.version !== latest.ignoredUpdateVersion &&
                !latest.activeVoiceSessionId);
            set({
              updateCheckStatus: 'available',
              updateRelease: result.release,
              updateErrorMessage: null,
              lastUpdateCheckedAt: result.checkedAt,
              updatePromptVisible: shouldPrompt ? true : latest.updatePromptVisible,
            });
            await saveStoredAppUpdatePreferences({
              autoCheckUpdates: latest.autoCheckUpdates,
              ignoredUpdateVersion: latest.ignoredUpdateVersion,
              lastUpdateCheckedAt: result.checkedAt,
              cachedRelease: result.release,
            });
            return result;
          }

          if (result.status === 'up_to_date') {
            lastSessionAutoCheckMs = Date.now();
            lastSessionAutoErrorMs = 0;
            set({
              updateCheckStatus: 'up_to_date',
              updateRelease: result.release,
              updateErrorMessage: null,
              lastUpdateCheckedAt: result.checkedAt,
            });
            await saveStoredAppUpdatePreferences({
              autoCheckUpdates: latest.autoCheckUpdates,
              ignoredUpdateVersion: latest.ignoredUpdateVersion,
              lastUpdateCheckedAt: result.checkedAt,
              cachedRelease: result.release,
            });
            if (manual) {
              pushToast(`当前已是最新版本 v${result.currentVersion}`, 'success');
            }
            return result;
          }

          if (result.status === 'no_release') {
            lastSessionAutoErrorMs = Date.now();
            set({
              updateCheckStatus: 'no_release',
              updateErrorMessage: result.message,
              lastUpdateCheckedAt: result.checkedAt,
            });
            await saveStoredAppUpdatePreferences({
              autoCheckUpdates: latest.autoCheckUpdates,
              ignoredUpdateVersion: latest.ignoredUpdateVersion,
              lastUpdateCheckedAt: result.checkedAt,
            });
            if (manual) {
              pushToast(result.message, 'warning');
            }
            return result;
          }

          lastSessionAutoErrorMs = Date.now();
          set({
            updateCheckStatus: 'error',
            updateErrorMessage: result.message,
            lastUpdateCheckedAt: result.checkedAt,
          });
          await saveStoredAppUpdatePreferences({
            autoCheckUpdates: latest.autoCheckUpdates,
            ignoredUpdateVersion: latest.ignoredUpdateVersion,
            lastUpdateCheckedAt: result.checkedAt,
          });
          if (manual) {
            pushToast(result.message, 'warning');
          }
          return result;
        } finally {
          inFlightAppUpdateCheck = null;
        }
      })();

      inFlightAppUpdateCheck = task;
      return task;
    },

    async setAutoCheckUpdates(enabled) {
      const next = enabled === true;
      set({ autoCheckUpdates: next });
      const latest = get();
      await saveStoredAppUpdatePreferences({
        autoCheckUpdates: next,
        ignoredUpdateVersion: latest.ignoredUpdateVersion,
        lastUpdateCheckedAt: latest.lastUpdateCheckedAt,
        cachedRelease: latest.updateRelease,
      });
    },

    openUpdatePrompt() {
      if (!get().updateRelease) return;
      set({
        updatePromptVisible: true,
        updateDownloadError: null,
      });
    },

    async dismissUpdatePrompt(ignoreVersion) {
      const latest = get();
      const targetIgnore =
        ignoreVersion === true && latest.updateRelease
          ? latest.updateRelease.version
          : latest.ignoredUpdateVersion;
      set({
        updatePromptVisible: false,
        ignoredUpdateVersion: targetIgnore,
      });
      if (ignoreVersion === true && latest.updateRelease) {
        await saveStoredAppUpdatePreferences({
          autoCheckUpdates: latest.autoCheckUpdates,
          ignoredUpdateVersion: targetIgnore,
          lastUpdateCheckedAt: latest.lastUpdateCheckedAt,
          cachedRelease: latest.updateRelease,
        });
        pushToast(`已忽略 v${latest.updateRelease.version}，有更高版本时会再提醒`, 'info');
      }
    },

    async startUpdateDownload(options) {
      const release = get().updateRelease;
      if (!release) return;
      const targetPlatform: 'android' | 'desktop-windows' | 'web' | 'ios' =
        options?.platformOverride ??
        (isTauriDesktop() ? 'desktop-windows' : getRuntime().platform);

      const { asset, isWindows } = getReleaseAssetForPlatform(release, targetPlatform);
      if (!asset) {
        try {
          await openExternalGitHubUrl(release.htmlUrl);
        } catch {
          set({
            updateDownloadStatus: 'error',
            updateDownloadError: '未能打开浏览器，请手动前往 GitHub Releases 下载。',
          });
          pushToast('未能打开浏览器，请前往 GitHub 查看更新', 'warning');
        }
        return;
      }

      if (isWindows) {
        const winAsset = asset;
        if (activeUpdateDownloadController) {
          return;
        }
        const controller = new AbortController();
        const runSeq = ++updateDownloadRunSeq;
        activeUpdateDownloadController = controller;
        set({
          updateDownloadStatus: 'downloading',
          updateDownloadProgress: {
            bytesWritten: 0,
            totalBytes: winAsset.sizeBytes > 0 ? winAsset.sizeBytes : -1,
            percent: 0,
          },
          updateDownloadError: null,
          updateDownloadedFileName: null,
          updateDownloadedFilePath: null,
          updateChecksumVerified: false,
        });
        try {
          const result = await downloadDesktopWindowsInstaller({
            asset: winAsset,
            checksumAsset: release.checksumAsset,
            onProgress: (progress) => {
              if (runSeq !== updateDownloadRunSeq) return;
              set({ updateDownloadProgress: progress });
            },
          });
          if (runSeq !== updateDownloadRunSeq) return;
          if (result.status === 'downloaded') {
            set({
              updateDownloadStatus: 'downloaded',
              updateDownloadProgress: {
                bytesWritten: result.installer.sizeBytes,
                totalBytes: result.installer.sizeBytes,
                percent: 100,
              },
              updateDownloadError: null,
              updateDownloadedFileName: result.installer.fileName,
              updateDownloadedFilePath: result.installer.filePath,
              updateChecksumVerified: result.installer.checksumVerified,
            });
            pushToast(
              result.installer.checksumVerified
                ? '安装包已下载并通过 SHA-256 校验，点击即可安装升级'
                : '安装包已下载完成，点击即可安装升级',
              'success'
            );
            return;
          }
          if (result.status === 'cancelled') {
            set({
              updateDownloadStatus: 'idle',
              updateDownloadProgress: null,
              updateDownloadError: null,
            });
            return;
          }
          set({
            updateDownloadStatus: 'error',
            updateDownloadError: result.message,
          });
          pushToast(result.message, 'warning');
        } finally {
          if (activeUpdateDownloadController === controller) {
            activeUpdateDownloadController = null;
          }
        }
        return;
      }

      const apkAsset = asset;

      if (activeUpdateDownloadController) {
        return;
      }

      const controller = new AbortController();
      const runSeq = ++updateDownloadRunSeq;
      activeUpdateDownloadController = controller;
      set({
        updateDownloadStatus: 'downloading',
        updateDownloadProgress: {
          bytesWritten: 0,
          totalBytes: apkAsset.sizeBytes > 0 ? apkAsset.sizeBytes : -1,
          percent: 0,
        },
        updateDownloadError: null,
        updateDownloadedFileName: null,
        updateDownloadedFilePath: null,
        updateChecksumVerified: false,
      });

      try {
        const result = await downloadAndInstallAndroidApk({
          asset: apkAsset,
          checksumAsset: release.checksumAsset,
          signal: controller.signal,
          fileSystemAdapter: options?.fileSystemAdapter,
          onProgress: (progress) => {
            if (runSeq !== updateDownloadRunSeq) return;
            set({ updateDownloadProgress: progress });
          },
        });

        if (runSeq !== updateDownloadRunSeq) return;

        if (result.status === 'opened') {
          set({
            updateDownloadStatus: 'downloaded',
            updateDownloadProgress: {
              bytesWritten: apkAsset.sizeBytes,
              totalBytes: apkAsset.sizeBytes,
              percent: 100,
            },
            updateDownloadError: null,
            updateDownloadedFileName: result.fileName,
            updateDownloadedFilePath: result.fileUri,
            updateChecksumVerified: result.checksumVerified === true,
          });
          pushToast('安装包已下载，正在打开系统安装器', 'success');
          return;
        }

        if (result.status === 'permission_required') {
          set({
            updateDownloadStatus: 'permission_required',
            updateDownloadProgress: {
              bytesWritten: apkAsset.sizeBytes,
              totalBytes: apkAsset.sizeBytes,
              percent: 100,
            },
            updateDownloadError: result.message,
            updateDownloadedFileName: result.fileName,
            updateDownloadedFilePath: result.fileUri,
          });
          pushToast('请先允许晴语安装未知应用，返回后点“直接安装”', 'warning');
          return;
        }

        if (result.status === 'downloaded_open_failed') {
          set({
            updateDownloadStatus: 'error',
            updateDownloadError: result.message,
            updateDownloadedFileName: result.fileName,
            updateDownloadedFilePath: result.fileUri,
          });
          pushToast('安装包已下载，请改用浏览器下载或允许安装未知应用', 'warning');
          return;
        }

        if (result.status === 'cancelled') {
          set({
            updateDownloadStatus: 'idle',
            updateDownloadProgress: null,
            updateDownloadError: null,
          });
          return;
        }

        set({
          updateDownloadStatus: 'error',
          updateDownloadError: result.message,
        });
        pushToast(result.message, 'warning');
      } finally {
        if (activeUpdateDownloadController === controller) {
          activeUpdateDownloadController = null;
        }
      }
    },

    async reopenDownloadedUpdate() {
      const { updateDownloadedFileName, updateDownloadedFilePath } = get();
      if (!updateDownloadedFileName) return;

      if (isTauriDesktop()) {
        set({ updateDownloadStatus: 'installing', updateDownloadError: null });
        try {
          await launchDesktopWindowsInstaller(updateDownloadedFileName, true);
        } catch (error) {
          const msg =
            error instanceof Error
              ? error.message
              : '启动安装程序失败，请点击打开文件夹手动运行。';
          set({
            updateDownloadStatus: 'downloaded',
            updateDownloadError: msg,
          });
          pushToast(msg, 'warning');
        }
        return;
      }

      if (!updateDownloadedFilePath) return;
      const result = await reopenCachedAndroidApk(
        updateDownloadedFilePath,
        updateDownloadedFileName
      );
      if (result.status === 'opened') {
        set({
          updateDownloadStatus: 'downloaded',
          updateDownloadError: null,
        });
        pushToast('正在打开系统安装器', 'success');
      } else if (result.status === 'permission_required') {
        set({
          updateDownloadStatus: 'permission_required',
          updateDownloadError: result.message,
        });
        pushToast('请先允许晴语安装未知应用', 'warning');
      } else {
        set({
          updateDownloadStatus: 'error',
          updateDownloadError:
            result.status === 'downloaded_open_failed' || result.status === 'error'
              ? result.message
              : '未能打开系统安装器。',
        });
      }
    },

    openInstallPermissionSettings() {
      const opened = openAndroidInstallPermissionSettings();
      if (!opened) {
        pushToast('未能自动打开系统设置，请手动到应用详情中开启“安装未知应用”', 'warning');
      }
    },

    async revealDownloadedUpdate() {
      const { updateDownloadedFileName } = get();
      if (!updateDownloadedFileName || !isTauriDesktop()) return;
      try {
        await revealDesktopDownloadedFile(updateDownloadedFileName);
      } catch {
        pushToast('未能打开安装包所在文件夹', 'warning');
      }
    },

    cancelUpdateDownload() {
      updateDownloadRunSeq += 1;
      if (activeUpdateDownloadController) {
        const ctrl = activeUpdateDownloadController;
        activeUpdateDownloadController = null;
        ctrl.abort();
      }
      if (isTauriDesktop()) {
        void cancelDesktopWindowsDownload();
      }
      set({
        updateDownloadStatus: 'idle',
        updateDownloadProgress: null,
        updateDownloadError: null,
      });
    },

    importBackup: withoutNoteEdits(async (
      rawJsonOrSnapshot: string | BackupSnapshot,
      options?: { forReset?: boolean },
    ): Promise<ImportBackupResult> => {
      if (noteLocks > 1 || deletingBooks.size) {
        const message = '正在更新书库，请稍后重试。';
        pushToast(message, 'error');
        return { ok: false, message, issues: [message] };
      }
      // 1. 预览与正式恢复统一调用 `validateBackupPayload`（`parseAndValidateBackup`）执行 1:1 事件-流水强校验
      const validation = validateBackupPayload(rawJsonOrSnapshot);

      if (!validation.ok) {
        const failRes: ImportBackupResult = {
          ok: false,
          message: validation.message,
          issues: validation.issues,
        };
        pushToast(failRes.message, 'error');
        return failRes;
      }

      // 2. 校验通过、执行恢复写入之前：立刻递增数据集纪元、失效全部迟到档案读取与模式切换、中止所有在途军师/陪练/语音建连请求
      const runtime = getRuntime();
      datasetEpoch += 1;
      invalidateWebnovelRequests();
      runtime.services.coach.clearTextConsent?.();
      careLoadSeq += 1;
      careNotesLoadSeq += 1;
      voiceModeSwitchSeq += 1;
      pendingVoiceClipDiscardSeq += 1;
      bookSourceTestSeq += 1;
      bookSourceCatalogLoadSeq += 1;
      bookSourceCatalogRequests.clear();
      bookDownloadRunSeq += 1;
      previousStudyQueueForUndo = null;
      skippedDueReviewIds = [];
      pendingCoverUriByBookId.clear();
      pendingCoverUriByTitle.clear();
      inFlightPrivateBookCoverLoads.clear();
      failedPrivateBookCoverKeys.clear();
      inFlightTurnGroundingByKey.clear();
      turnToolCitationsByTurnId.clear();
      latestToolCitationsForSession = null;
      voiceContextSyncSeq += 1;
      abortAllInFlightCoachRequests();
      abortPendingVoiceConnect();
      abortActiveVoiceSessionSignal();
      abortActiveBookDownload();
      activeHoldRecordingBinding = null;
      clearPendingVoiceClipOwner();
      pendingVoiceSettingsSync = Promise.resolve();
      syncedVoiceSettingsSessionId = null;
      syncedVoiceTopicId = null;
      await invalidateActiveOnlineVoiceSession(
        '正在恢复备份，已自动关闭当前语音会话'
      );

      voiceStartToken += 1;
      activeStartTransport = null;
      activeLiveTurnRole = null;
      settlePendingTurnAudio({ allowFallback: false });
      pendingOutgoingAudioMeta = null;
      voiceCaptureEnabledForSession = false;
      resetLivePcmBuffers();
      stopVoiceDurationTimer();
      stopHoldRecordingTimer();
      cancelFullSessionReplayLoop();

      const remainingHandle = activeVoiceHandle;
      activeVoiceHandle = null;
      if (remainingHandle) {
        try {
          await remainingHandle.close();
        } catch {
          // ignore
        }
      }
      try {
        await voiceClipRecorder.stopAll();
      } catch {
        // ignore
      }
      if (runtime.audioBridge) {
        try {
          await runtime.audioBridge.close();
        } catch {
          // ignore
        }
      }
      try {
        await voicePersistQueue;
      } catch {
        // ignore
      }
      voicePersistQueue = Promise.resolve();
      await Promise.all([noteWrites, readerPrefsWrites, ...pendingReadingWrites.values()]);
      allKnowledgeItemsSnapshot = [];

      set({
        datasetEpoch,
        knowledgeQuery: '',
        knowledgeFilter: {},
        previousHeroLessonId: null,
        goodThingsError: null,
        goodThingsFieldError: null,
        coachInputError: null,
        bookShelf: [],
        continueLearning: null,
        libraryStats: { ...EMPTY_LIBRARY_STATS },
        lastStudiedCardId: null,
        generatingChapterScenarios: false,
        pendingPracticePassage: null,
        activePracticePassage: null,
        privateBookCoverDataUris: {},
        activeVoiceSessionId: null,
        interruptedVoiceSession: null,
        viewingHistoryVoiceSession: null,
        lastFinishedVoiceSession: null,
        voiceForcedOfflineForLocalOnly: false,
        voiceLocalOnlyNotice: null,
        voiceQuietTextMode: false,
        voiceBookScope: 'all',
        lastScopedBookTarget: null,
        activeDialogueScenario: null,
        recentDialogueScenarioIds: [],
        lastTurnGrounding: null,
        voiceTransport: null,
        voiceBookId: null,
        voiceBookTitle: null,
        voiceChapterId: null,
        voiceChapterTitle: null,
        voiceOpeningPrompt: null,
        voiceStatus: 'idle',
        voiceIsDemo: false,
        voiceMuted: false,
        voiceCapturePaused: false,
        voiceMicActive: false,
        voiceDurationSec: 0,
        voiceError: null,
        voiceErrorMessage: null,
        voiceLoadedKnowledgeIds: [],
        voiceTranscript: [],
        voiceCitedKnowledgeIds: [],
        voiceProsody: null,
        lastVoiceReview: null,
        isHoldRecording: false,
        holdRecordingSec: 0,
        holdInterimTranscript: '',
        voiceSubmitting: false,
        pendingVoiceClip: null,
        playingAudioKey: null,
        isPlayingFullSession: false,
        fullSessionPlayingIndex: null,
        activeRoleplaySession: null,
        roleplayMessages: [],
        roleplayLoading: false,
        lastRoleplayReview: null,
        roleplayEndpointNotice: null,
        roleplayFallbackNotice: null,
        advisorLoading: false,
        advisorProfileId: null,
        advisorSelectedFields: [],
        advisorDraftSummary: '',
        advisorConfirmedSummary: null,
        lastAdvisorResult: null,
        lastAdvisorSnippets: [],
        selectedCareProfileId: null,
        careNotesByProfile: {},
        selectedKnowledgeId: null,
        lastQuizResult: null,
        bookSourceTestResult: null,
        bookDownloadProgress: null,
        bookSourceDownloadStage: 'idle',
        bookSourceError: null,
        bookSourceLoading: false,
        bookSourceLoadingMore: false,
        bookSourceCatalogStatusById: {},
      });

      // 3. 阅读数据与数据库共同恢复，失败后从保留的数据集重新加载。
      let res: ImportBackupResult;
      let prepared: ReturnType<typeof prepareReadingRestore>;
      try {
        prepared = prepareReadingRestore(validation.snapshot.readingState, get());
        res = await importWithReadingPreferences(validation.snapshot, prepared.values);
        if (!res.ok) {
          await get().refreshAll().catch(() => undefined);
          pushToast(res.message, 'error');
          return res;
        }
      } catch (err) {
        const msg = extractErrorMessage(err);
        await get()
          .refreshAll()
          .catch(() => undefined);
        set({ careNotesByProfile: {}, selectedCareProfileId: null });
        pushToast(`恢复备份失败：${msg}`, 'error');
        return {
          ok: false,
          message: `恢复备份失败：${msg}`,
          issues: [msg],
        };
      }

      // 数据库已经提交。此后只重试界面读取，不再导入，更不能让清除流程提前退出。
      pendingLearningCleanup = undefined;
      adoptComicProgressStore(prepared.comicProgress);
      set(prepared.patch);
      await rememberDialogue(getPreferencesStorage(), null, '', []);
      try {
        await get().refreshAll();
      } catch {
        try { await get().refreshAll(); }
        catch { res = { ...res, refreshFailed: true }; }
      }
      set({ careNotesByProfile: {}, selectedCareProfileId: null, viewingHistoryVoiceSession: null });
      if (options?.forReset) return res;
      const warnings = [
        res.refreshFailed ? '书架刷新失败，请重新打开应用。' : null,
        res.cleanupFailed ? '部分旧漫画页图未能清理。' : null,
        comicBackupWarning(res.snapshot),
      ].filter(Boolean);
      if (warnings.length) pushToast('备份已恢复。' + warnings.join(''), 'warning');
      else if (!res.hasReadingState) pushToast('旧版备份不含阅读进度/书签/笔记/收藏，11 项成长记录已恢复', 'warning');
      else pushToast('已恢复备份中的学习和阅读记录', 'success');
      return res;
    }),

    // ---- v3.1 私有在线书源 ----

    async loadBookSources() {
      const capturedEpoch = datasetEpoch;
      try {
        const sources = await getServices().bookSource.listBookSources();
        if (capturedEpoch !== datasetEpoch) {
          return sources;
        }
        set((state) => ({
          bookSources: sources,
          activeBookSourceId: resolveActiveBookSourceId(
            sources,
            state.activeBookSourceId
          ),
          bookSourceError: null,
        }));
        return sources;
      } catch (err) {
        const safeMsg = sanitizeBookSourceErrorMessage(
          extractErrorMessage(err)
        );
        if (capturedEpoch === datasetEpoch) {
          set({ bookSourceError: safeMsg });
        }
        return [];
      }
    },

    selectBookSource(sourceId) {
      const nextId = sourceId?.trim() || null;
      const source = get().bookSources.find((item) => item.id === nextId);
      if (source && isUnavailableCuratedSource(source)) return;
      if (nextId !== get().activeBookSourceId) bookSourceSelectionSeq += 1;
      set({
        activeBookSourceId: nextId,
        bookSourceError: null,
      });
    },

    async saveBookSource(input) {
      const targetId = input.id?.trim() || '';
      const prevSource = targetId
        ? get().bookSources.find((s) => s.id === targetId) ?? null
        : null;
      const catalogUrlChanged =
        prevSource !== null &&
        prevSource.catalogUrl.trim() !== input.catalogUrl.trim();
      const usernameChanged =
        prevSource !== null &&
        (prevSource.username?.trim() ?? '') !== (input.username?.trim() ?? '');
      const authTypeChanged =
        prevSource !== null && prevSource.authType !== input.authType;
      const secretChanged =
        Boolean(input.secret?.trim()) || input.clearSecret === true;
      const shouldInvalidateCatalogCache =
        prevSource !== null &&
        (catalogUrlChanged ||
          usernameChanged ||
          authTypeChanged ||
          secretChanged);

      if (shouldInvalidateCatalogCache && targetId) {
        bookSourceCatalogLoadSeq += 1;
        bookSourceCatalogRequests.delete(targetId);
        clearPrivateBookCoverCacheForSource(targetId);
        set((state) => {
          const nextCatalogs = { ...state.bookSourceCatalogs };
          delete nextCatalogs[targetId];
          const statuses = { ...state.bookSourceCatalogStatusById };
          delete statuses[targetId];
          return {
            bookSourceCatalogs: nextCatalogs,
            bookSourceCatalogStatusById: statuses,
            bookSourceLoading: true,
            bookSourceLoadingMore: Object.values(statuses).some((status) => status.loadingMore),
            bookSourceError: null,
          };
        });
      } else {
        set({ bookSourceLoading: true, bookSourceError: null });
      }

      try {
        const saved = await getServices().bookSource.saveBookSource(input);
        const sources = await getServices().bookSource.listBookSources();
        bookSourceTestSeq += 1;
        const currentState = get();
        const prevActiveStillEnabled =
          currentState.activeBookSourceId !== null &&
          sources.some(
            (s) => s.id === currentState.activeBookSourceId && s.enabled
          );
        const nextActiveId = prevActiveStillEnabled
          ? currentState.activeBookSourceId
          : resolveActiveBookSourceId(
              sources,
              null,
              saved.enabled ? saved.id : null
            );

        let nextCatalogs = currentState.bookSourceCatalogs;
        const savedIdentityChanged =
          shouldInvalidateCatalogCache ||
          (prevSource !== null &&
            (prevSource.catalogUrl !== saved.catalogUrl ||
              (prevSource.username ?? '') !== (saved.username ?? '') ||
              prevSource.authType !== saved.authType ||
              prevSource.credentialRevision !== saved.credentialRevision));
        if (savedIdentityChanged) {
          bookSourceCatalogLoadSeq += 1;
          clearPrivateBookCoverCacheForSource(saved.id);
          if (targetId && targetId !== saved.id) {
            clearPrivateBookCoverCacheForSource(targetId);
          }
          if (nextCatalogs[saved.id] || (targetId && nextCatalogs[targetId])) {
            nextCatalogs = { ...nextCatalogs };
            delete nextCatalogs[saved.id];
            if (targetId) {
              delete nextCatalogs[targetId];
            }
          }
        }

        set({
          bookSources: sources,
          activeBookSourceId: nextActiveId,
          bookSourceCatalogs: nextCatalogs,
          bookSourceTestResult: null,
          bookSourceError: null,
          bookSourceLoading: false,
        });
        pushToast(`书源「${saved.name}」已保存`, 'success');
        return saved;
      } catch (err) {
        const safeMsg = sanitizeBookSourceErrorMessage(
          extractErrorMessage(err),
          [
            input.secret,
            input.username && input.secret
              ? `${input.username}:${input.secret}`
              : null,
          ]
        );
        let syncedSources: BookSourceSummary[] | null = null;
        try {
          syncedSources = await getServices().bookSource.listBookSources();
        } catch {
          // ignore secondary list sync error
        }
        if (shouldInvalidateCatalogCache && targetId) {
          bookSourceCatalogLoadSeq += 1;
        }
        set((state) => {
          let nextCatalogs = state.bookSourceCatalogs;
          if (
            shouldInvalidateCatalogCache &&
            targetId &&
            nextCatalogs[targetId]
          ) {
            nextCatalogs = { ...nextCatalogs };
            delete nextCatalogs[targetId];
          }
          return {
            ...(syncedSources !== null
              ? {
                  bookSources: syncedSources,
                  activeBookSourceId: resolveActiveBookSourceId(
                    syncedSources,
                    state.activeBookSourceId
                  ),
                }
              : {}),
            bookSourceCatalogs: nextCatalogs,
            bookSourceError: safeMsg,
            bookSourceLoading: false,
          };
        });
        pushToast(safeMsg, 'error');
        return null;
      }
    },

    async deleteBookSource(sourceId) {
      const cleanId = sourceId.trim();
      if (!cleanId) {
        const msg = '书源 ID 不能为空。';
        set({ bookSourceError: msg });
        pushToast(msg, 'error');
        return false;
      }
      // v5.3：删除入口即递增书源配置版本号，立刻丢弃在途私有封面请求的迟到写入
      bumpBookSourceConfigVersion(cleanId);
      bookSourceCatalogRequests.delete(cleanId);
      set((state) => {
        const statuses = { ...state.bookSourceCatalogStatusById };
        delete statuses[cleanId];
        return {
          bookSourceCatalogStatusById: statuses,
          bookSourceLoading: true,
          bookSourceLoadingMore: Object.values(statuses).some((status) => status.loadingMore),
          bookSourceError: null,
        };
      });
      try {
        if (get().bookDownloadProgress?.sourceId === cleanId) {
          bookDownloadRunSeq += 1;
          abortActiveBookDownload();
        }
        await getServices().bookSource.deleteBookSource(cleanId);
        const sources = await getServices().bookSource.listBookSources();
        bookSourceTestSeq += 1;
        bookSourceCatalogLoadSeq += 1;
        clearPrivateBookCoverCacheForSource(cleanId);
        const currentState = get();
        const nextCatalogs = { ...currentState.bookSourceCatalogs };
        delete nextCatalogs[cleanId];
        const nextActiveId = resolveActiveBookSourceId(
          sources,
          currentState.activeBookSourceId === cleanId
            ? null
            : currentState.activeBookSourceId
        );
        set({
          bookSources: sources,
          activeBookSourceId: nextActiveId,
          bookSourceCatalogs: nextCatalogs,
          bookSourceTestResult: null,
          bookDownloadProgress:
            currentState.bookDownloadProgress?.sourceId === cleanId
              ? null
              : currentState.bookDownloadProgress,
          ...(currentState.bookDownloadProgress?.sourceId === cleanId
            ? { bookSourceDownloadStage: 'idle' as BookSourceDownloadStage }
            : {}),
          bookSourceError: null,
          bookSourceLoading: false,
        });
        pushToast('已移除该私有书源', 'info');
        return true;
      } catch (err) {
        const safeMsg = sanitizeBookSourceErrorMessage(
          extractErrorMessage(err)
        );
        set({ bookSourceError: safeMsg, bookSourceLoading: false });
        pushToast(safeMsg, 'error');
        return false;
      }
    },

    async testBookSourceConnection(input) {
      const capturedEpoch = datasetEpoch;
      const testSeq = (bookSourceTestSeq += 1);
      const startedAt = Date.now();
      set({ bookSourceError: null });
      try {
        const result =
          await getServices().bookSource.testBookSourceConnection(input);
        if (!input.signal?.aborted && capturedEpoch === datasetEpoch && testSeq === bookSourceTestSeq) {
          set({ bookSourceTestResult: result });
          pushToast(result.message, result.ok ? 'success' : 'warning');
        }
        return result;
      } catch (err) {
        const safeMsg = sanitizeBookSourceErrorMessage(
          extractErrorMessage(err),
          [
            input.secret,
            input.username && input.secret
              ? `${input.username}:${input.secret}`
              : null,
          ]
        );
        const fallbackResult: BookSourceTestResult = {
          ok: false,
          ...(input.sourceId?.trim() ? { sourceId: input.sourceId.trim() } : {}),
          latencyMs: Math.max(0, Date.now() - startedAt),
          message: safeMsg,
        };
        if (!input.signal?.aborted && capturedEpoch === datasetEpoch && testSeq === bookSourceTestSeq) {
          set({
            bookSourceTestResult: fallbackResult,
            bookSourceError: safeMsg,
          });
          pushToast(safeMsg, 'warning');
        }
        return fallbackResult;
      }
    },

    clearBookSourceTestResult() {
      bookSourceTestSeq += 1;
      set({ bookSourceTestResult: null });
    },

    async loadBookSourceCatalog(sourceId, options) {
      const targetId =
        sourceId?.trim() ||
        resolveActiveBookSourceId(get().bookSources, get().activeBookSourceId) ||
        get().bookSources.find(isSelectableReadingSource)?.id ||
        null;
      if (!targetId) {
        const msg = '请先添加并启用一个私有书源。';
        set({ bookSourceError: msg, bookSourceLoading: false });
        return null;
      }
      const initialSource = get().bookSources.find((s) => s.id === targetId);
      if (!initialSource) return null;
      const scope = getBookSourceCatalogRequestScope(initialSource);
      const pending = bookSourceCatalogRequests.get(targetId);
      if (pending && isCurrentBookSourceCatalogScope(pending, initialSource)) {
        if (!options?.forceRefresh && pending.kind === 'page') return (await pending.load)?.catalog ?? null;
        if (pending.kind !== 'page' && (!options?.forceRefresh || pending.kind === 'refresh')) {
          return pending.load;
        }
        await pending.load;
        const current = get().bookSources.find((s) => s.id === targetId);
        if (!isCurrentBookSourceCatalogScope(scope, current)) return null;
        return get().loadBookSourceCatalog(targetId, options);
      }
      const loadSeq = (bookSourceCatalogLoadSeq += 1);
      const selectionSeq = bookSourceSelectionSeq;
      const shouldReport = () => loadSeq === bookSourceCatalogLoadSeq && selectionSeq === bookSourceSelectionSeq;

      const run = async () => {
        let error: string | null = null;
        try {
          const res = await getServices().bookSource.loadCatalog(targetId, {
            ...options,
            onCatalogReady: (preview) => {
              const state = get();
              if (state.bookSourceCatalogs[targetId] || bookSourceCatalogRequests.get(targetId)?.load !== load ||
                  !isCurrentBookSourceCatalogScope(scope, state.bookSources.find((s) => s.id === targetId))) return;
              set({
                bookSourceCatalogStatusById: {
                  ...state.bookSourceCatalogStatusById,
                  [targetId]: { loading: true, loadingMore: false, error: null, preview },
                },
              });
            },
          });
          const refreshedTarget = await getServices().bookSource.getBookSource(targetId);
          const liveTarget = get().bookSources.find((s) => s.id === targetId);
          if (!refreshedTarget || !isCurrentBookSourceCatalogScope(scope, refreshedTarget) ||
              !isCurrentBookSourceCatalogScope(scope, liveTarget)) return null;

          const entry: BookSourceCatalogEntry = {
            catalog: res.catalog,
            fetchedAt: res.fetchedAt,
            fromCache: res.fromCache,
            ...(res.warning !== undefined ? { warning: res.warning } : {}),
          };
          set((state) => {
            const updatedSources = state.bookSources.map((source) => source.id === targetId ? refreshedTarget : source);
            const nextCatalogs = {
              ...state.bookSourceCatalogs,
              [targetId]: entry,
            };
            const nextCoversBySource = {
              ...state.bookSourceCoversBySourceId,
              [targetId]: res.coversIndex ?? null,
            };
            const allItems =
              allKnowledgeItemsSnapshot.length > 0
                ? allKnowledgeItemsSnapshot
                : state.knowledgeItems;
            const libraryPatch =
              allItems.length > 0
                ? deriveLibraryState(
                    allItems,
                    state.todayDate,
                    state.lastStudiedCardId,
                    state.favoriteReplies.length,
                    state.readingProgressByBook,
                    state.bookCoversByBookId,
                    {
                      bookSources: updatedSources,
                      bookSourceCatalogs: nextCatalogs,
                      bookSourceCoversBySourceId: nextCoversBySource,
                    }
                  )
                : {};
            return {
              bookSources: updatedSources,
              activeBookSourceId: resolveActiveBookSourceId(
                updatedSources,
                state.activeBookSourceId,
                state.activeBookSourceId ? undefined : targetId
              ),
              bookSourceCatalogs: nextCatalogs,
              bookSourceCoversBySourceId: nextCoversBySource,
              ...libraryPatch,
            };
          });
          if (res.warning && shouldReport()) {
            pushToast(res.warning, 'warning');
          }
          return res.catalog;
        } catch (err) {
          const liveTarget = get().bookSources.find((s) => s.id === targetId);
          if (isCurrentBookSourceCatalogScope(scope, liveTarget)) {
            error = sanitizeBookSourceErrorMessage(extractErrorMessage(err));
            if (shouldReport()) pushToast(error, 'error');
          }
          return null;
        } finally {
          if (bookSourceCatalogRequests.get(targetId)?.load === load) {
            bookSourceCatalogRequests.delete(targetId);
            set((state) => ({
              bookSourceCatalogStatusById: {
                ...state.bookSourceCatalogStatusById,
                [targetId]: { loading: false, loadingMore: false, error },
              },
              ...(shouldReport() ? { bookSourceError: error } : {}),
              ...(loadSeq === bookSourceCatalogLoadSeq ? { bookSourceLoading: false } : {}),
            }));
          }
        }
      };
      const load = Promise.resolve().then(run);
      bookSourceCatalogRequests.set(targetId, { ...scope, kind: options?.forceRefresh ? 'refresh' : 'load', load });
      set((state) => ({
        bookSourceLoading: true,
        bookSourceError: null,
        bookSourceCatalogStatusById: {
          ...state.bookSourceCatalogStatusById,
          [targetId]: { loading: true, loadingMore: false, error: null },
        },
      }));
      return load;
    },

    async loadMoreBookSourceCatalog(sourceId, options) {
      const targetId =
        sourceId?.trim() ||
        get().activeBookSourceId ||
        get().bookSources.find((s) => s.enabled)?.id ||
        null;
      if (!targetId) return null;
      const initialSource = get().bookSources.find((s) => s.id === targetId);
      if (!initialSource) return null;
      const pending = bookSourceCatalogRequests.get(targetId);
      if (pending && isCurrentBookSourceCatalogScope(pending, initialSource)) {
        return pending.kind === 'page' ? pending.load : null;
      }
      const scope = getBookSourceCatalogRequestScope(initialSource);
      const selectionSeq = bookSourceSelectionSeq;
      const loadSeq = bookSourceCatalogLoadSeq;
      const shouldReport = () => selectionSeq === bookSourceSelectionSeq &&
        loadSeq === bookSourceCatalogLoadSeq && get().activeBookSourceId === targetId;

      const run = async () => {
        let error: string | null = null;
        try {
          const res = await getServices().bookSource.loadMoreCatalog(targetId, options);
          const refreshedTarget = await getServices().bookSource.getBookSource(targetId);
          const liveTarget = get().bookSources.find((s) => s.id === targetId);
          if (!refreshedTarget || !isCurrentBookSourceCatalogScope(scope, refreshedTarget) ||
              !isCurrentBookSourceCatalogScope(scope, liveTarget)) return null;

          const entry: BookSourceCatalogEntry = {
            catalog: res.catalog,
            fetchedAt: res.fetchedAt,
            fromCache: false,
          };
          set((state) => ({
            bookSources: state.bookSources.map((source) => source.id === targetId ? refreshedTarget : source),
            bookSourceCatalogs: { ...state.bookSourceCatalogs, [targetId]: entry },
          }));
          if (shouldReport()) {
            if (res.addedCount > 0) {
              if (initialSource.mediaKind !== 'comic' && !isComicProtocol(res.catalog.protocol)) {
                pushToast(`已追加 ${res.addedCount} 项（共 ${res.catalog.books.length} 项）`, 'success');
              }
            } else {
              pushToast(res.hasMore ? '当前页没有新增内容，可以继续加载' : '已到达该来源目录末尾', 'info');
            }
          }
          return {
            catalog: res.catalog,
            addedCount: res.addedCount,
            hasMore: res.hasMore,
          };
        } catch (err) {
          const liveTarget = get().bookSources.find((s) => s.id === targetId);
          if (isCurrentBookSourceCatalogScope(scope, liveTarget)) {
            error = sanitizeBookSourceErrorMessage(extractErrorMessage(err));
            if (shouldReport()) pushToast(error, 'error');
          }
          return null;
        } finally {
          if (bookSourceCatalogRequests.get(targetId)?.load === load) {
            bookSourceCatalogRequests.delete(targetId);
            set((state) => {
              const statuses = {
                ...state.bookSourceCatalogStatusById,
                [targetId]: { loading: false, loadingMore: false, error },
              };
              return {
                bookSourceCatalogStatusById: statuses,
                bookSourceLoadingMore: Object.values(statuses).some((status) => status.loadingMore),
                ...(shouldReport() ? { bookSourceError: error } : {}),
              };
            });
          }
        }
      };
      const load = Promise.resolve().then(run);
      bookSourceCatalogRequests.set(targetId, { ...scope, kind: 'page', load });
      set((state) => ({
        bookSourceLoadingMore: true,
        bookSourceError: null,
        bookSourceCatalogStatusById: {
          ...state.bookSourceCatalogStatusById,
          [targetId]: { loading: false, loadingMore: true, error: null },
        },
      }));
      return load;
    },

    async searchBookSourceRemote(sourceId, query, options) {
      const cleanSourceId = sourceId.trim();
      const cleanQuery = query.trim();
      if (!cleanSourceId || !cleanQuery) return null;
      try {
        const res = await getServices().bookSource.searchRemoteCatalog(
          cleanSourceId,
          cleanQuery,
          options?.signal ? { signal: options.signal } : undefined
        );
        return { books: res.books, catalog: res.catalog };
      } catch (err) {
        if (options?.signal?.aborted) return null;
        if (!options?.silent) {
          const safeMsg = sanitizeBookSourceErrorMessage(
            extractErrorMessage(err)
          );
          pushToast(safeMsg, 'error');
        }
        return null;
      }
    },

    findBookImportStatusForCatalogBook(book, sourceId) {
      const state = get();
      const resolvedSourceId =
        sourceId?.trim() || state.activeBookSourceId?.trim() || undefined;
      const items: KnowledgeItem[] =
        allKnowledgeItemsSnapshot.length > 0
          ? [...allKnowledgeItemsSnapshot]
          : [...state.knowledgeItems];
      if (
        allKnowledgeItemsSnapshot.length > 0 &&
        state.knowledgeItems.length > 0
      ) {
        const seen = new Set(items.map((it) => it.id));
        for (const it of state.knowledgeItems) {
          if (!seen.has(it.id)) {
            items.push(it);
          }
        }
      }
      return findBookImportStatus(items, book, resolvedSourceId);
    },

    findImportedBookIdForCatalogBook(book, sourceId) {
      return get().findBookImportStatusForCatalogBook(book, sourceId)
        .importedBookId;
    },

    findImportedCatalogBookIds(books, sourceId) {
      if (books.length === 0) return new Set();
      const state = get();
      const resolvedSourceId =
        sourceId?.trim() || state.activeBookSourceId?.trim() || undefined;
      const items: KnowledgeItem[] =
        allKnowledgeItemsSnapshot.length > 0
          ? [...allKnowledgeItemsSnapshot]
          : [...state.knowledgeItems];
      if (
        allKnowledgeItemsSnapshot.length > 0 &&
        state.knowledgeItems.length > 0
      ) {
        const seen = new Set(items.map((it) => it.id));
        for (const it of state.knowledgeItems) {
          if (!seen.has(it.id)) {
            items.push(it);
          }
        }
      }
      return findImportedCatalogBookIds(items, books, resolvedSourceId);
    },

    resetBookSourceDownloadStage() {
      set({ bookSourceDownloadStage: 'idle' });
    },

    async downloadBookFromSource(input) {
      const cleanSourceId = input.sourceId.trim();
      if (!cleanSourceId) {
        const msg = '书源 ID 不能为空。';
        set({
          bookSourceError: msg,
          bookSourceDownloadStage: 'error',
        });
        pushToast(msg, 'error');
        return null;
      }

      let catalog = input.catalog ?? get().bookSourceCatalogs[cleanSourceId]?.catalog ??
        get().bookSourceCatalogStatusById[cleanSourceId]?.preview?.catalog;
      if (!catalog) {
        set({ bookSourceDownloadStage: 'catalog', bookSourceError: null });
        catalog =
          (await get().loadBookSourceCatalog(cleanSourceId)) ?? undefined;
      }
      if (!catalog) {
        set({ bookSourceDownloadStage: 'error' });
        return null;
      }

      const capturedEpoch = datasetEpoch;
      const runSeq = (bookDownloadRunSeq += 1);
      abortActiveBookDownload();
      const controller = new AbortController();
      activeBookDownloadAbortController = controller;

      set({
        bookSourceError: null,
        bookSourceDownloadStage: 'downloading',
        bookDownloadProgress: {
          sourceId: cleanSourceId,
          bookId: input.book.id,
          title: input.book.title,
          format: input.book.format,
          loadedBytes: 0,
          totalBytes: input.book.sizeBytes > 0 ? input.book.sizeBytes : null,
          ratio: input.book.sizeBytes > 0 ? 0 : null,
          unit: 'bytes',
          stage: 'downloading',
        },
      });

      let lastProgressEmitAt = 0;
      try {
        const downloadResult =
          await getServices().bookSource.downloadBookForPreview({
            sourceId: cleanSourceId,
            book: input.book,
            catalog,
            coversIndex: get().bookSourceCoversBySourceId[cleanSourceId] ?? null,
            signal: controller.signal,
            onProgress: (progress) => {
              if (
                capturedEpoch !== datasetEpoch ||
                runSeq !== bookDownloadRunSeq
              ) {
                return;
              }
              const now = Date.now();
              const isBoundary =
                progress.ratio === 0 ||
                (progress.ratio !== null && progress.ratio >= 1);
              if (!isBoundary && now - lastProgressEmitAt < 100) {
                return;
              }
              lastProgressEmitAt = now;
              set({
                bookSourceDownloadStage: 'downloading',
                bookDownloadProgress: {
                  sourceId: cleanSourceId,
                  bookId: input.book.id,
                  title: input.book.title,
                  format: input.book.format,
                  loadedBytes: progress.loadedBytes,
                  totalBytes: progress.totalBytes,
                  ratio: progress.ratio,
                  unit: progress.unit ?? 'bytes',
                  stage: 'downloading',
                },
              });
            },
          });

        if (capturedEpoch !== datasetEpoch || runSeq !== bookDownloadRunSeq) {
          return null;
        }

        set((state) => ({
          bookSourceDownloadStage: 'verifying',
          ...(state.bookDownloadProgress
            ? {
                bookDownloadProgress: {
                  ...state.bookDownloadProgress,
                  stage: 'verifying',
                },
              }
            : {}),
        }));

        const parsed = await parseDocument({
          fileName: downloadResult.fileName,
          bytes: downloadResult.bytes,
          mimeType: resolveMimeTypeForBookFormat(input.book.format),
        });

        if (capturedEpoch !== datasetEpoch || runSeq !== bookDownloadRunSeq) {
          return null;
        }

        if (parsed.warning) {
          pushToast(parsed.warning, 'warning');
        }

        const sourceForDownload =
          get().bookSources.find((s) => s.id === cleanSourceId) ??
          (await getRuntime().bookSourceStore
            .getSource(cleanSourceId)
            .catch(() => null));
        const isPrivateAuthSourceForDownload = Boolean(
          sourceForDownload && sourceForDownload.authType !== 'none'
        );
        const cachedPrivateCoverDataUri =
          get().privateBookCoverDataUris[
            `${cleanSourceId}:${input.book.id.trim()}`
          ] ?? null;
        const safeEmbeddedCover =
          parsed.coverImageUri && isSafeBookCoverUri(parsed.coverImageUri)
            ? parsed.coverImageUri
            : null;
        const safeDownloadCover =
          downloadResult.coverUri && isSafeBookCoverUri(downloadResult.coverUri)
            ? downloadResult.coverUri
            : null;
        const safeCatalogCover = get().getCoverUriForCatalogBook(
          cleanSourceId,
          input.book
        );

        let resolvedCoverUri: string | null = null;
        if (isPrivateAuthSourceForDownload) {
          // 私有鉴权书源：严禁把未鉴权 HTTP URL 写入 pendingCoverUriByBookId / pendingCoverUriByTitle！
          resolvedCoverUri =
            (cachedPrivateCoverDataUri &&
            isSafeBookCoverUri(cachedPrivateCoverDataUri)
              ? cachedPrivateCoverDataUri
              : null) ??
            (safeDownloadCover && !/^https?:\/\//i.test(safeDownloadCover)
              ? safeDownloadCover
              : null) ??
            safeEmbeddedCover;
        } else {
          resolvedCoverUri =
            safeDownloadCover ?? safeEmbeddedCover ?? safeCatalogCover;
        }

        if (resolvedCoverUri) {
          const titleKey = normalizeBookTitleForCoverMatch(input.book.title);
          if (titleKey) {
            pendingCoverUriByTitle.set(titleKey, resolvedCoverUri);
          }
          pendingCoverUriByBookId.set(
            `booksource:${cleanSourceId}:${input.book.id.trim()}`,
            resolvedCoverUri
          );
        }

        set({ bookSourceDownloadStage: 'ready' });

        return {
          ...downloadResult,
          coverUri: resolvedCoverUri,
          parsed,
        };
      } catch (err) {
        if (capturedEpoch !== datasetEpoch || runSeq !== bookDownloadRunSeq) {
          return null;
        }
        const safeMsg = sanitizeBookSourceErrorMessage(
          extractErrorMessage(err)
        );
        set({
          bookSourceError: safeMsg,
          bookSourceDownloadStage: 'error',
        });
        pushToast(safeMsg, 'error');
        return null;
      } finally {
        if (activeBookDownloadAbortController === controller) {
          activeBookDownloadAbortController = null;
        }
        if (runSeq === bookDownloadRunSeq) {
          set({ bookDownloadProgress: null });
        }
      }
    },

    async importBookFromBookSource(input) {
      const importEpoch = datasetEpoch;
      const cleanSourceId = input.sourceId.trim();
      const { book } = input;

      // 1. 若原书已入架，直接返回已有 bookId，完整保留书签/笔记/隐私与学习记录，绝不覆盖
      const existingStatus = get().findBookImportStatusForCatalogBook(
        book,
        cleanSourceId
      );
      if (existingStatus.importedBookId) {
        const cleanCatId = book.categoryId?.trim() || '';
        if (
          cleanCatId &&
          get().bookCategoriesByBookId[existingStatus.importedBookId] !==
            cleanCatId
        ) {
          const nextCategories = {
            ...get().bookCategoriesByBookId,
            [existingStatus.importedBookId]: cleanCatId,
          };
          const allItems =
            allKnowledgeItemsSnapshot.length > 0
              ? allKnowledgeItemsSnapshot
              : get().knowledgeItems;
          const libraryDerived = deriveLibraryState(
            allItems,
            get().todayDate,
            get().lastStudiedCardId,
            get().favoriteReplies.length,
            get().readingProgressByBook,
            get().bookCoversByBookId,
            getCatalogCoverLookup({ bookCategoriesByBookId: nextCategories })
          );
          set({
            bookCategoriesByBookId: nextCategories,
            ...libraryDerived,
          });
          await writeStoredBookCategories(nextCategories);
        }
        if (
          book.format === 'txt' &&
          typeof book.downloadUrl === 'string' &&
          book.downloadUrl.trim() &&
          !get().webnovelDirectoriesByBookId[existingStatus.importedBookId]
        ) {
          // 旧版本导入的网文没有完整目录：后台补抓一次，不阻塞本次返回
          void get().loadWebnovelDirectoryForBook(existingStatus.importedBookId);
        }
        const existingBook = get().getBookById(existingStatus.importedBookId);
        return {
          ok: true,
          bookId: existingStatus.importedBookId,
          bookTitle: existingBook?.title ?? book.title,
          chapterCount: existingBook?.chapters.length,
          sectionCount: existingBook?.totalCards,
          alreadyImported: true,
        };
      }

      if (!cleanSourceId) {
        return {
          ok: false,
          message: '请先配置并选择一个可用的书源后再尝试。',
        };
      }

      // 导入时先并行预取「只含章节标题/链接」的完整目录；失败不影响正文导入
      const directoryPrefetchPromise =
        book.format === 'txt' && typeof book.downloadUrl === 'string' && book.downloadUrl.trim()
          ? prefetchMainlandNovelDirectory(book.downloadUrl.trim())
          : Promise.resolve(null);

      // 2. 统一唯一书源下载与解析路径（严禁传 rawText 覆盖二进制目录结构）
      const downloaded = await get().downloadBookFromSource({
        sourceId: cleanSourceId,
        book,
      });
      if (!downloaded) {
        return {
          ok: false,
          message:
            get().bookSourceError ||
            `下载《${book.title}》失败，请检查网络或书源后重试。`,
        };
      }

      const parsed = downloaded.parsed;
      if (parsed.isEmpty || parsed.text.trim().length === 0) {
        return {
          ok: false,
          message: `未能从《${book.title}》提取到可阅读正文，可能是扫描版 PDF 或 DRM 加密文件，请换一本书试试。`,
        };
      }

      const resolvedTitle =
        book.title.trim() ||
        downloaded.bookTitle.trim() ||
        parsed.bookTitle?.trim() ||
        parsed.title;
      const resolvedAuthor =
        book.author.trim() ||
        downloaded.bookAuthor.trim() ||
        parsed.bookAuthor?.trim() ||
        '';
      const resolvedDim: Dimension =
        book.dimension ?? downloaded.dimension ?? 'cognition';
      const resolvedColor =
        book.coverColor?.trim() ||
        LIBRARY_TOPICS.find((t) => t.key === resolvedDim)?.coverColor ||
        '#2F8F6B';
      const resolvedMime = resolveMimeTypeForBookFormat(book.format);
      const warnings =
        parsed.warnings.length > 0
          ? [...parsed.warnings]
          : parsed.warning
            ? [parsed.warning]
            : [];
      const hasRisk =
        parsed.requiresLocalReview === true ||
        parsed.usedFallbackStreamScan === true ||
        parsed.isTruncated === true ||
        book.parseStatus === 'drm' ||
        warnings.some((w) =>
          /(DRM|扫描|截断|编码|回退|乱码|受保护|风险)/i.test(w)
        );
      const requestedLocalOnly = input.localOnly ?? true;
      const initialLocalOnly = hasRisk ? true : requestedLocalOnly;

      try {
        const preview = await get().previewDocumentImport({
          title: resolvedTitle,
          bookTitle: resolvedTitle,
          bookAuthor: resolvedAuthor || undefined,
          bookCoverColor: resolvedColor,
          fileName: downloaded.fileName,
          mimeType: resolvedMime,
          bytes: downloaded.bytes,
          dimension: resolvedDim,
          preferOffline: true,
          localOnly: initialLocalOnly,
          requiresLocalReview: Boolean(
            parsed.requiresLocalReview || book.parseStatus === 'drm'
          ),
          usedFallbackStreamScan: Boolean(parsed.usedFallbackStreamScan),
          isTruncated: Boolean(parsed.isTruncated),
          warnings,
          sourceLabel: `书源 · ${resolvedTitle}`,
        });

        if (preview.cards.length === 0) {
          return {
            ok: false,
            message: `《${resolvedTitle}》未解析出可用正文内容，请换一本书试试。`,
          };
        }

        const effectiveLocalOnly =
          hasRisk ||
          preview.forcedLocalOnly === true ||
          preview.requiresLocalReview === true
            ? true
            : requestedLocalOnly;

        const canonicalBookId = `booksource:${cleanSourceId}:${book.id.trim()}`;
        const embeddedFallbackCover =
          (preview.bookCoverUri && isSafeBookCoverUri(preview.bookCoverUri)
            ? preview.bookCoverUri
            : null) ??
          (parsed.coverImageUri && isSafeBookCoverUri(parsed.coverImageUri)
            ? parsed.coverImageUri
            : null);

        const sourceFromState = get().bookSources.find(
          (s) => s.id === cleanSourceId
        );
        const sourceConfig =
          sourceFromState ??
          (await getRuntime().bookSourceStore
            .getSource(cleanSourceId)
            .catch(() => null));
        const isPrivateAuthSource = Boolean(
          sourceConfig && sourceConfig.authType !== 'none'
        );

        const rawCoverCandidate =
          downloaded.coverUri ??
          get().getCoverUriForCatalogBook(cleanSourceId, book) ??
          embeddedFallbackCover;

        let resolvedCoverUri: string | null = rawCoverCandidate;
        if (isPrivateAuthSource) {
          const privateCacheKey = `${cleanSourceId}:${book.id.trim()}`;
          const existingCachedDataUri =
            get().privateBookCoverDataUris[privateCacheKey] ?? null;
          if (existingCachedDataUri && isSafeBookCoverUri(existingCachedDataUri)) {
            resolvedCoverUri = existingCachedDataUri;
          } else if (
            rawCoverCandidate &&
            /^https?:\/\//i.test(rawCoverCandidate.trim()) &&
            sourceConfig
          ) {
            let isSameOrigin = false;
            try {
              isSameOrigin =
                new URL(sourceConfig.catalogUrl).origin ===
                new URL(rawCoverCandidate.trim()).origin;
            } catch {
              isSameOrigin = false;
            }
            if (isSameOrigin) {
              try {
                const cachedDataUri =
                  await getServices().bookSource.fetchBookCoverDataUri({
                    sourceId: cleanSourceId,
                    coverUrl: rawCoverCandidate.trim(),
                  });
                if (cachedDataUri && isSafeBookCoverUri(cachedDataUri)) {
                  resolvedCoverUri = cachedDataUri;
                  set((state) => ({
                    privateBookCoverDataUris: {
                      ...state.privateBookCoverDataUris,
                      [privateCacheKey]: cachedDataUri,
                    },
                  }));
                } else {
                  resolvedCoverUri = embeddedFallbackCover;
                }
              } catch {
                resolvedCoverUri = embeddedFallbackCover;
              }
            } else {
              // 私有鉴权书源跨源链接或拉取失败：严禁回退写入原始 HTTP URL，仅允许内嵌安全封面或 null
              resolvedCoverUri = embeddedFallbackCover;
            }
          } else if (
            resolvedCoverUri &&
            /^https?:\/\//i.test(resolvedCoverUri.trim())
          ) {
            resolvedCoverUri = embeddedFallbackCover;
          }
        }
        if (resolvedCoverUri && !isSafeBookCoverUri(resolvedCoverUri)) {
          resolvedCoverUri = embeddedFallbackCover;
        }
        if (
          isPrivateAuthSource &&
          resolvedCoverUri &&
          /^https?:\/\//i.test(resolvedCoverUri.trim())
        ) {
          resolvedCoverUri = null;
        }

        if (importEpoch !== datasetEpoch || deletingBooks.has(canonicalBookId)) {
          return { ok: false, message: '书库已更新，已取消本次导入。' };
        }
        const committed = await get().commitDocumentImport({
          sourceGroupId: preview.sourceGroupId,
          bookId: canonicalBookId,
          bookTitle: preview.bookTitle,
          bookAuthor: preview.bookAuthor,
          bookCoverColor: preview.bookCoverColor || resolvedColor,
          bookCoverUri: resolvedCoverUri,
          cards: preview.cards,
          skipDuplicates: false,
          localOnly: effectiveLocalOnly,
        });

        const finalBookId = committed.bookId ?? canonicalBookId;
        const cleanCatId = book.categoryId?.trim() || '';
        if (cleanCatId) {
          const nextCategories = {
            ...get().bookCategoriesByBookId,
            [finalBookId]: cleanCatId,
          };
          const allItems =
            allKnowledgeItemsSnapshot.length > 0
              ? allKnowledgeItemsSnapshot
              : get().knowledgeItems;
          const libraryDerived = deriveLibraryState(
            allItems,
            get().todayDate,
            get().lastStudiedCardId,
            get().favoriteReplies.length,
            get().readingProgressByBook,
            get().bookCoversByBookId,
            getCatalogCoverLookup({ bookCategoriesByBookId: nextCategories })
          );
          set({
            bookCategoriesByBookId: nextCategories,
            ...libraryDerived,
          });
          await writeStoredBookCategories(nextCategories);
        }
        const persistPrefetchedDirectory = async (fetched: MainlandNovelFullDirectory | null) => {
          if (!fetched || importEpoch !== datasetEpoch || deletingBooks.has(finalBookId)) return;
          const firstCardId = committed.createdItems[0]?.id;
          const current = get().getBookById(finalBookId);
          if (!firstCardId || !current?.chapters.some(ch => ch.cards.some(c => c.id === firstCardId))) return;
          const storedDirectory = toStoredWebnovelDirectory(fetched);
          const nextDirectories = {
            ...get().webnovelDirectoriesByBookId,
            [finalBookId]: storedDirectory,
          };
          set({ webnovelDirectoriesByBookId: nextDirectories });
          await writeStoredWebnovelDirectories(nextDirectories);
        };
        // 快速等待完整目录最多 1.2s，超时则先让读者秒开第 1 章、目录在后台异步落库
        const fastDirResult = await Promise.race([
          directoryPrefetchPromise.then((dir) => ({ settled: true as const, dir })),
          new Promise<{ settled: false }>((resolve) =>
            setTimeout(() => resolve({ settled: false }), 1200)
          ),
        ]);
        if (fastDirResult.settled) {
          await persistPrefetchedDirectory(fastDirResult.dir);
        } else {
          void directoryPrefetchPromise
            .then((dir) => persistPrefetchedDirectory(dir))
            .catch(() => {});
        }
        const importedBook = get().getBookById(finalBookId);
        const chapterCount =
          importedBook?.chapters.length ??
          new Set(
            committed.createdItems.map(
              (c) => c.chapterId ?? `ch-${c.chapterIndex ?? 1}`
            )
          ).size;
        const sectionCount =
          importedBook?.totalCards ?? committed.createdItems.length;

        return {
          ok: true,
          bookId: finalBookId,
          bookTitle: importedBook?.title ?? preview.bookTitle,
          chapterCount,
          sectionCount,
          alreadyImported: false,
        };
      } catch (err) {
        return {
          ok: false,
          message: `导入《${resolvedTitle}》失败：${extractErrorMessage(err)}`,
        };
      }
    },

    getWebnovelContinuationForBook(bookId) {
      const book = get().getBookById(bookId);
      if (!book || book.chapters.length === 0) return null;
      const directory = get().webnovelDirectoriesByBookId[book.id] ?? null;
      if (directory) {
        const loadedChapters = resolveWebnovelLoadedChapterCount(book, directory);
        return {
          sourceUrl: directory.sourceUrl,
          loadedChapters,
          totalChapters: directory.totalChapters,
          hasMore: loadedChapters < directory.totalChapters,
        };
      }
      const lastChapter = book.chapters[book.chapters.length - 1];
      const lastCard = lastChapter?.cards[lastChapter.cards.length - 1];
      if (!lastCard?.rawSourceText) return null;
      const hint = parseMainlandNovelContinuationHint(lastCard.rawSourceText);
      if (!hint || !supportsMainlandNovelContinuation(hint.sourceUrl)) return null;
      return {
        sourceUrl: hint.sourceUrl,
        loadedChapters: hint.loadedChapters,
        totalChapters: hint.totalChapters ?? null,
        hasMore:
          hint.totalChapters === undefined
            ? true
            : hint.totalChapters > hint.loadedChapters,
      };
    },

    async loadWebnovelDirectoryForBook(bookId) {
      const cleanId = bookId.trim();
      if (!cleanId || deletingBooks.has(cleanId) || noteLocks) return null;
      const existing = get().webnovelDirectoriesByBookId[cleanId];
      if (existing) return existing;
      const inFlight = webnovelDirectoryLoadsInFlight.get(cleanId);
      if (inFlight) return inFlight;
      const book = get().getBookById(cleanId);
      if (!book || book.chapters.length === 0) return null;

      // 兼容升级前导入的书籍：从续读尾注里找原始作品地址，再补抓完整目录。
      let sourceUrl = '';
      for (const chapter of book.chapters) {
        for (const card of chapter.cards) {
          if (!card.rawSourceText) continue;
          const hint = parseMainlandNovelContinuationHint(card.rawSourceText);
          if (hint?.sourceUrl && supportsMainlandNovelContinuation(hint.sourceUrl)) {
            sourceUrl = hint.sourceUrl;
            break;
          }
        }
        if (sourceUrl) break;
      }
      if (!sourceUrl) return null;

      const task: Promise<WebnovelDirectory | null> = prefetchMainlandNovelDirectory(sourceUrl).then(async (fetched) => {
        if (!fetched || webnovelDirectoryLoadsInFlight.get(cleanId) !== task) return null;
        const stored = toStoredWebnovelDirectory(fetched);
        const nextDirectories = {
          ...get().webnovelDirectoriesByBookId,
          [cleanId]: stored,
        };
        set({ webnovelDirectoriesByBookId: nextDirectories });
        await writeStoredWebnovelDirectories(nextDirectories);
        return stored;
      })
        .catch(() => null)
        .finally(() => {
          if (webnovelDirectoryLoadsInFlight.get(cleanId) === task) webnovelDirectoryLoadsInFlight.delete(cleanId);
        });
      webnovelDirectoryLoadsInFlight.set(cleanId, task);
      return task;
    },

    prefetchWebnovelChapter(bookId, targetChapterIndex) {
      const cleanId = bookId.trim();
      const target = Math.floor(targetChapterIndex);
      if (!cleanId || deletingBooks.has(cleanId) || noteLocks || !Number.isFinite(target) || target < 1) return;
      const book = get().getBookById(cleanId);
      const directory = get().webnovelDirectoriesByBookId[cleanId] ?? null;
      if (!book || !directory || target > directory.totalChapters) return;
      if (!supportsMainlandNovelContinuation(directory.sourceUrl)) return;
      const loadedIndexes = collectLoadedWebnovelChapterIndexes(book.chapters);
      if (loadedIndexes.has(target)) return;

      const cacheKey = `${cleanId}#${target}`;
      if (webnovelPrefetchedChapters.has(cacheKey)) return;
      while (webnovelPrefetchedChapters.size >= MAX_WEBNOVEL_PREFETCH_CACHE) {
        const oldest = webnovelPrefetchedChapters.keys().next().value;
        if (oldest === undefined) break;
        webnovelPrefetchedChapters.delete(oldest);
      }

      const task = downloadMainlandNovelChapterBatch({
        url: directory.sourceUrl,
        startChapterIndex: target - 1,
        chapterCount: 1,
        knownDirectory: directory,
        fetchImpl: getDefaultBookSourceFetch(),
      }).catch(() => {
        if (webnovelPrefetchedChapters.get(cacheKey) === task) webnovelPrefetchedChapters.delete(cacheKey);
        return null;
      });
      webnovelPrefetchedChapters.set(cacheKey, task);
    },

    async loadMoreWebnovelChapters(bookId, options) {
      const book = get().getBookById(bookId);
      if (!book || book.chapters.length === 0 || deletingBooks.has(book.id) || noteLocks) {
        return {
          ok: false,
          addedChapters: 0,
          loadedChapters: 0,
          totalChapters: null,
          hasMoreChapters: false,
          message: '找不到这本书的本地记录。',
        };
      }
      const directory = get().webnovelDirectoriesByBookId[book.id] ?? null;
      const explicitBatchSize =
        typeof options?.batchSize === 'number' && Number.isFinite(options.batchSize)
          ? Math.max(1, Math.min(48, Math.floor(options.batchSize)))
          : null;
      const requestedTarget =
        typeof options?.targetChapterIndex === 'number' && Number.isFinite(options.targetChapterIndex)
          ? Math.floor(options.targetChapterIndex)
          : null;
      const afterChapterIndex =
        typeof options?.afterChapterIndex === 'number' && Number.isFinite(options.afterChapterIndex)
          ? Math.floor(options.afterChapterIndex)
          : 0;
      // 目录模式下默认实时单章按需加载（点哪章抓哪章）；未预取目录的历史书保留兼容批量大小
      const blockSize = explicitBatchSize ?? (directory ? 1 : MAINLAND_NOVEL_IMPORT_CHAPTER_LIMIT);

      const lastChapter = book.chapters[book.chapters.length - 1]!;
      const prevLastCard = lastChapter.cards[lastChapter.cards.length - 1];
      if (!prevLastCard) {
        return {
          ok: false,
          addedChapters: 0,
          loadedChapters: book.chapters.length,
          totalChapters: directory?.totalChapters ?? null,
          hasMoreChapters: false,
          message: '这本书不支持在线加载后续章节。',
        };
      }

      const directoryLoadedBefore = directory
        ? resolveWebnovelLoadedChapterCount(book, directory)
        : 0;
      let sourceUrl = '';
      let startChapterIndex = 0;
      let chapterCount = blockSize;
      let legacyHint: ReturnType<typeof parseMainlandNovelContinuationHint> = null;

      if (directory) {
        const loadedIndexes = collectLoadedWebnovelChapterIndexes(book.chapters);
        if (requestedTarget !== null) {
          if (requestedTarget < 1 || requestedTarget > directory.totalChapters) {
            return {
              ok: false,
              addedChapters: 0,
              loadedChapters: directoryLoadedBefore,
              totalChapters: directory.totalChapters,
              hasMoreChapters: directoryLoadedBefore < directory.totalChapters,
              message: '该章节不在当前目录中。',
            };
          }
          if (loadedIndexes.has(requestedTarget)) {
            return {
              ok: true,
              addedChapters: 0,
              loadedChapters: directoryLoadedBefore,
              totalChapters: directory.totalChapters,
              hasMoreChapters: directoryLoadedBefore < directory.totalChapters,
              message: '这一章已经载入。',
            };
          }
          // 按需精确加载目标章节，不再向上取整强抓整块 24 章
          startChapterIndex = requestedTarget - 1;
        } else {
          const nextChapter = resolveNextMissingWebnovelChapterIndex(book, directory, afterChapterIndex);
          if (nextChapter === null) {
            return {
              ok: true,
              addedChapters: 0,
              loadedChapters: directoryLoadedBefore,
              totalChapters: directory.totalChapters,
              hasMoreChapters: false,
              message: '已到达原站最新章节，暂无更多章节。',
            };
          }
          startChapterIndex = nextChapter - 1;
        }
        chapterCount = Math.max(1, Math.min(blockSize, directory.totalChapters - startChapterIndex));
        sourceUrl = directory.sourceUrl;
        if (!supportsMainlandNovelContinuation(sourceUrl) || webnovelContinuationsInFlight.has(book.id)) {
          return {
            ok: false,
            addedChapters: 0,
            loadedChapters: directoryLoadedBefore,
            totalChapters: directory.totalChapters,
            hasMoreChapters: directoryLoadedBefore < directory.totalChapters,
            message: webnovelContinuationsInFlight.has(book.id)
              ? '正在加载章节，请稍候。'
              : '该来源的在线加载尚未验证。',
          };
        }
      } else {
        if (!prevLastCard.rawSourceText) {
          return {
            ok: false,
            addedChapters: 0,
            loadedChapters: book.chapters.length,
            totalChapters: null,
            hasMoreChapters: false,
            message: '这本书不支持在线加载后续章节。',
          };
        }
        legacyHint = parseMainlandNovelContinuationHint(prevLastCard.rawSourceText);
        if (!legacyHint) {
          return {
            ok: false,
            addedChapters: 0,
            loadedChapters: book.chapters.length,
            totalChapters: null,
            hasMoreChapters: false,
            message: '已加载到最新章节，没有更多可加载章节。',
          };
        }
        if (!supportsMainlandNovelContinuation(legacyHint.sourceUrl) || webnovelContinuationsInFlight.has(book.id)) {
          return {
            ok: false,
            addedChapters: 0,
            loadedChapters: legacyHint.loadedChapters,
            totalChapters: legacyHint.totalChapters ?? null,
            hasMoreChapters: supportsMainlandNovelContinuation(legacyHint.sourceUrl),
            message: webnovelContinuationsInFlight.has(book.id)
              ? '正在加载章节，请稍候。'
              : '该来源的在线加载尚未验证。',
          };
        }
        sourceUrl = legacyHint.sourceUrl;
        startChapterIndex = legacyHint.loadedChapters;
        chapterCount = blockSize;
      }

      const controller = new AbortController();
      const epoch = datasetEpoch;
      webnovelContinuationsInFlight.set(book.id, controller);
      const ensureCurrent = () => {
        if (epoch !== datasetEpoch || controller.signal.aborted ||
            webnovelContinuationsInFlight.get(book.id) !== controller) {
          throw new Error('书库已更新，已取消本次加载。');
        }
      };
      try {
        const prefetchKey = directory && chapterCount === 1 ? `${book.id}#${startChapterIndex + 1}` : null;
        let batch: MainlandNovelChapterBatchResult | null = null;
        if (prefetchKey && webnovelPrefetchedChapters.has(prefetchKey)) {
          const cachedPromise = webnovelPrefetchedChapters.get(prefetchKey)!;
          webnovelPrefetchedChapters.delete(prefetchKey);
          batch = await cachedPromise;
          ensureCurrent();
        }
        if (!batch) {
          batch = await downloadMainlandNovelChapterBatch({
            url: sourceUrl,
            startChapterIndex,
            chapterCount,
            signal: controller.signal,
            ...(directory ? { knownDirectory: directory } : {}),
            fetchImpl: getDefaultBookSourceFetch(),
          });
        }

        ensureCurrent();
        const nowIso = new Date().toISOString();
        const persistChapters = async (items: KnowledgeItem[]) => {
          await getRuntime().repository.runInTransaction(async (tx) => {
            const current = await tx.knowledgeRepo.getItem(prevLastCard.id);
            ensureCurrent();
            if (!current || current.bookId !== prevLastCard.bookId ||
                current.rawSourceText !== prevLastCard.rawSourceText) {
              throw new Error('书籍内容已更新，请重新打开后再加载。');
            }
            // 等待下载期间可能已有收藏、批注等更新，仅从最新卡片中移除续读尾注。
            const cleaned = current.rawSourceText && stripMainlandNovelTrailer(current.rawSourceText);
            const changes = items.map(item => ({ ...item, localOnly: current.localOnly }));
            if (cleaned !== current.rawSourceText) {
              changes.unshift(KnowledgeItemSchema.parse({ ...current, rawSourceText: cleaned, updatedAt: nowIso }));
            }
            if (changes.length) await tx.knowledgeRepo.upsertItems(changes);
            ensureCurrent();
          });
          ensureCurrent();
          await refreshKnowledge();
          ensureCurrent();
        };

        if (batch.chapters.length === 0) {
          await persistChapters([]);
          const hasMore = directory
            ? directoryLoadedBefore < directory.totalChapters
            : false;
          return {
            ok: !hasMore,
            addedChapters: 0,
            loadedChapters: directory ? directoryLoadedBefore : batch.totalChapters,
            totalChapters: directory ? directory.totalChapters : batch.totalChapters,
            hasMoreChapters: hasMore,
            message: hasMore ? '本批暂无可提取正文，请稍后重试。' : '已到达原站最新章节，暂无更多章节。',
          };
        }

        const existingMaxChapterIndex = book.chapters.reduce(
          (max, ch) => Math.max(max, ch.chapterIndex),
          0
        );
        const existingMaxSectionIndex = book.chapters.reduce(
          (max, ch) =>
            ch.cards.reduce((m, c) => Math.max(m, c.sectionIndex ?? 0), max),
          0
        );
        const seed = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
        const newItems: KnowledgeItem[] = [];
        const addedChapterIndexes = new Set<number>();
        let nextSectionIndex = existingMaxSectionIndex + 1;

        if (directory) {
          // 目录模式：按目录块懒加载，允许非连续块；每章单独切分，保证 chapterIndex 与原书目录严格一致。
          const existingIndexes = collectLoadedWebnovelChapterIndexes(book.chapters);
          for (const fetched of batch.chapters) {
            const targetChapterIndex = fetched.chapterIndex;
            if (!Number.isFinite(targetChapterIndex) || targetChapterIndex < 1 ||
              existingIndexes.has(targetChapterIndex)) continue;
            const perChapter = splitDocumentTextIntoChapters(
              book.title,
              `${fetched.title}\n\n${fetched.body}`,
              1800
            );
            let subIndex = 1;
            for (const parsedSec of perChapter.chapters) {
              const rawSourceText = (parsedSec.rawSourceText || parsedSec.content || '').trim();
              if (!rawSourceText) continue;
              const chapterTitle =
                fetched.title.trim() || parsedSec.chapterTitle.trim() || `第 ${targetChapterIndex} 章`;
              const secTitle = parsedSec.sectionTitle.trim() || chapterTitle;
              const offline = distillKnowledgeOffline(
                secTitle,
                prevLastCard.dimension,
                rawSourceText,
                prevLastCard.sourceLabel
              );
              const item = KnowledgeItemSchema.parse({
                id: `kb-user-cont-${seed}-${nextSectionIndex}`,
                title: offline.title || secTitle,
                dimension: prevLastCard.dimension,
                source: 'user',
                sourceLabel: prevLastCard.sourceLabel,
                summary: offline.summary,
                coreMechanism: offline.coreMechanism,
                commonPitfall: offline.commonPitfall,
                mantra: offline.mantra,
                exampleDialogue: offline.exampleDialogue,
                userNote: '',
                mastery: 'new',
                nextReviewAt: null,
                reviewCount: 0,
                bookmarked: false,
                createdAt: nowIso,
                updatedAt: nowIso,
                rawSourceText,
                sourceGroupId: prevLastCard.sourceGroupId,
                sectionTitle: secTitle,
                sectionIndex: nextSectionIndex,
                contentHash: `cont-${book.id}-${targetChapterIndex}-${subIndex}`,
                lastReviewedDate: null,
                localOnly: prevLastCard.localOnly,
                bookId: book.id,
                bookTitle: prevLastCard.bookTitle || book.title,
                bookAuthor: prevLastCard.bookAuthor || book.author,
                bookCoverColor: prevLastCard.bookCoverColor || book.coverColor,
                chapterId: `${book.id}-ch-${targetChapterIndex}`,
                chapterIndex: targetChapterIndex,
                chapterTitle,
                lifeCase: '',
              });
              newItems.push(item);
              addedChapterIndexes.add(targetChapterIndex);
              nextSectionIndex += 1;
              subIndex += 1;
            }
          }
        } else {
          // 旧尾注模式（未预取目录的历史书籍）：保持原有连续续抓逻辑
          const trailer = buildMainlandNovelContinuationTrailer({
            loadedChapters: startChapterIndex + batch.fetchedChapterCount,
            totalChapters: batch.totalChapters,
            cleanUrl: batch.cleanUrl,
            isPreview: false,
          });
          const batchText = `${batch.chapters
            .map((ch) => `${ch.title}\n\n${ch.body}`)
            .join('\n\n')}${trailer}`;
          const structured = splitDocumentTextIntoChapters(book.title, batchText, 1800);

          for (let idx = 0; idx < structured.chapters.length; idx += 1) {
            const parsedSec = structured.chapters[idx]!;
            const targetChapterIndex =
              existingMaxChapterIndex + Math.max(1, parsedSec.chapterIndex);
            const chapterId = `${book.id}-ch-${targetChapterIndex}`;
            const chapterTitle =
              parsedSec.chapterTitle.trim() || `第 ${targetChapterIndex} 章`;
            const secTitle = parsedSec.sectionTitle.trim() || chapterTitle;
            const rawSourceText = (parsedSec.rawSourceText || parsedSec.content || '').trim();
            if (!rawSourceText) continue;
            const offline = distillKnowledgeOffline(
              secTitle,
              prevLastCard.dimension,
              rawSourceText,
              prevLastCard.sourceLabel
            );
            const item = KnowledgeItemSchema.parse({
              id: `kb-user-cont-${seed}-${nextSectionIndex}`,
              title: offline.title || secTitle,
              dimension: prevLastCard.dimension,
              source: 'user',
              sourceLabel: prevLastCard.sourceLabel,
              summary: offline.summary,
              coreMechanism: offline.coreMechanism,
              commonPitfall: offline.commonPitfall,
              mantra: offline.mantra,
              exampleDialogue: offline.exampleDialogue,
              userNote: '',
              mastery: 'new',
              nextReviewAt: null,
              reviewCount: 0,
              bookmarked: false,
              createdAt: nowIso,
              updatedAt: nowIso,
              rawSourceText,
              sourceGroupId: prevLastCard.sourceGroupId,
              sectionTitle: secTitle,
              sectionIndex: nextSectionIndex,
              contentHash: `cont-${book.id}-${targetChapterIndex}-${parsedSec.subSectionIndex}`,
              lastReviewedDate: null,
              localOnly: prevLastCard.localOnly,
              bookId: book.id,
              bookTitle: prevLastCard.bookTitle || book.title,
              bookAuthor: prevLastCard.bookAuthor || book.author,
              bookCoverColor: prevLastCard.bookCoverColor || book.coverColor,
              chapterId,
              chapterIndex: targetChapterIndex,
              chapterTitle,
              lifeCase: '',
            });
            newItems.push(item);
            addedChapterIndexes.add(targetChapterIndex);
            nextSectionIndex += 1;
          }
        }

        if (newItems.length === 0) {
          return {
            ok: false,
            addedChapters: 0,
            loadedChapters: directory ? directoryLoadedBefore : legacyHint!.loadedChapters,
            totalChapters: directory ? directory.totalChapters : batch.totalChapters,
            hasMoreChapters: directory
              ? directoryLoadedBefore < directory.totalChapters
              : batch.hasMoreChapters,
            message: '后续章节未提取到可阅读正文，请稍后再试。',
          };
        }

        await persistChapters(newItems);

        if (directory) {
          const addedChapters = addedChapterIndexes.size;
          const loadedAfter = directoryLoadedBefore + addedChapters;
          return {
            ok: true,
            addedChapters,
            loadedChapters: loadedAfter,
            totalChapters: directory.totalChapters,
            hasMoreChapters: loadedAfter < directory.totalChapters,
            firstAddedCardId: newItems[0]?.id,
          };
        }
        return {
          ok: true,
          addedChapters: batch.chapters.length,
          loadedChapters: startChapterIndex + batch.fetchedChapterCount,
          totalChapters: batch.totalChapters,
          hasMoreChapters: batch.hasMoreChapters,
          firstAddedCardId: newItems[0]?.id,
        };
      } catch (err) {
        return {
          ok: false,
          addedChapters: 0,
          loadedChapters: directory ? directoryLoadedBefore : legacyHint!.loadedChapters,
          totalChapters: directory ? directory.totalChapters : (legacyHint!.totalChapters ?? null),
          hasMoreChapters: directory ? directoryLoadedBefore < directory.totalChapters : true,
          message: sanitizeBookSourceErrorMessage(extractErrorMessage(err)),
        };
      } finally {
        if (webnovelContinuationsInFlight.get(book.id) === controller) webnovelContinuationsInFlight.delete(book.id);
      }
    },

    async resolvePrivateBookCover(sourceId, book, options) {
      const cleanSourceId = sourceId.trim();
      const cleanBookId = book.id.trim();
      if (!cleanSourceId || !cleanBookId) return null;
      const cacheKey = `${cleanSourceId}:${cleanBookId}`;
      const forceRetry = options?.forceRetry === true;

      if (!forceRetry) {
        const cached = get().privateBookCoverDataUris[cacheKey];
        if (cached && isSafeBookCoverUri(cached)) {
          return cached;
        }
        if (failedPrivateBookCoverKeys.has(cacheKey)) {
          return null;
        }
      }

      const existingInFlight = inFlightPrivateBookCoverLoads.get(cacheKey);
      if (existingInFlight) {
        return existingInFlight;
      }

      const sourceConfig =
        get().bookSources.find((s) => s.id === cleanSourceId) ??
        (await getRuntime().bookSourceStore
          .getSource(cleanSourceId)
          .catch(() => null));
      if (!sourceConfig || sourceConfig.authType === 'none') {
        return null;
      }

      const catalog = get().bookSourceCatalogs[cleanSourceId]?.catalog ??
        get().bookSourceCatalogStatusById[cleanSourceId]?.preview?.catalog;
      const coversIndex =
        get().bookSourceCoversBySourceId[cleanSourceId] ?? null;
      const rawCoverUrl = resolveBookCoverUrl(
        sourceConfig.catalogUrl,
        book,
        catalog,
        coversIndex
      );
      if (!rawCoverUrl || !/^https?:\/\//i.test(rawCoverUrl.trim())) {
        return null;
      }

      let isSameOrigin = false;
      try {
        isSameOrigin =
          new URL(sourceConfig.catalogUrl).origin ===
          new URL(rawCoverUrl.trim()).origin;
      } catch {
        isSameOrigin = false;
      }
      if (!isSameOrigin) {
        return null;
      }

      const capturedEpoch = datasetEpoch;
      const capturedSourceVersion = getBookSourceConfigVersion(cleanSourceId);
      const expectedCatalogUrl = sourceConfig.catalogUrl;
      const expectedAuthType = sourceConfig.authType;
      const expectedUsername = sourceConfig.username ?? '';
      const expectedCredentialRevision = sourceConfig.credentialRevision;
      let task!: Promise<string | null>;
      task = (async (): Promise<string | null> => {
        try {
          const dataUri =
            await getServices().bookSource.fetchBookCoverDataUri({
              sourceId: cleanSourceId,
              coverUrl: rawCoverUrl.trim(),
            });
          if (
            capturedEpoch !== datasetEpoch ||
            capturedSourceVersion !== getBookSourceConfigVersion(cleanSourceId)
          ) {
            return null;
          }
          const latestSource = get().bookSources.find(
            (s) => s.id === cleanSourceId
          );
          if (
            !latestSource ||
            latestSource.catalogUrl !== expectedCatalogUrl ||
            latestSource.authType !== expectedAuthType ||
            (latestSource.username ?? '') !== expectedUsername ||
            latestSource.credentialRevision !== expectedCredentialRevision
          ) {
            return null;
          }
          if (
            dataUri &&
            isSafeBookCoverUri(dataUri) &&
            !/^https?:\/\//i.test(dataUri.trim())
          ) {
            failedPrivateBookCoverKeys.delete(cacheKey);
            set((state) => {
              const nextPrivateCovers = {
                ...state.privateBookCoverDataUris,
                [cacheKey]: dataUri,
              };
              // 仅在书架上确实存在缺少该封面的书籍时，做局部增量更新（彻底避免每下载 1 张封面重算整库 deriveLibraryState）
              const coverLookup = getCatalogCoverLookup({
                privateBookCoverDataUris: nextPrivateCovers,
              });
              let shelfChanged = false;
              const nextBookShelf = state.bookShelf.map((entry) => {
                if (entry.coverUri) return entry;
                const matched = findCatalogCoverUriForShelfBook(entry, coverLookup);
                if (matched && matched !== entry.coverUri) {
                  shelfChanged = true;
                  return { ...entry, coverUri: matched };
                }
                return entry;
              });
              return shelfChanged
                ? {
                    privateBookCoverDataUris: nextPrivateCovers,
                    bookShelf: nextBookShelf,
                  }
                : { privateBookCoverDataUris: nextPrivateCovers };
            });
            return dataUri;
          }
          if (
            capturedEpoch === datasetEpoch &&
            capturedSourceVersion === getBookSourceConfigVersion(cleanSourceId)
          ) {
            failedPrivateBookCoverKeys.add(cacheKey);
          }
          return null;
        } catch {
          if (
            capturedEpoch === datasetEpoch &&
            capturedSourceVersion === getBookSourceConfigVersion(cleanSourceId)
          ) {
            failedPrivateBookCoverKeys.add(cacheKey);
          }
          return null;
        } finally {
          if (inFlightPrivateBookCoverLoads.get(cacheKey) === task) {
            inFlightPrivateBookCoverLoads.delete(cacheKey);
          }
        }
      })();

      inFlightPrivateBookCoverLoads.set(cacheKey, task);
      return task;
    },

    getBookStructureUpgradeHint(sourceId, book) {
      const cleanSourceId = sourceId.trim();
      const status = get().findBookImportStatusForCatalogBook(
        book,
        cleanSourceId || undefined
      );
      if (!status.importedBookId) {
        return null;
      }
      const shelfBook = get().getBookById(status.importedBookId);
      if (!shelfBook) {
        return null;
      }
      const existingChapters = shelfBook.chapters.length;
      const existingSections = shelfBook.totalCards;
      const catalogChapters =
        typeof book.chapterCount === 'number' &&
        Number.isFinite(book.chapterCount) &&
        book.chapterCount > 0
          ? Math.floor(book.chapterCount)
          : 0;

      let needsUpgrade = false;
      if (catalogChapters >= 3) {
        const minExpectedChapters = Math.max(
          2,
          Math.floor(catalogChapters * 0.5)
        );
        const maxExpectedChapters = Math.max(
          Math.ceil(catalogChapters * 2.5),
          catalogChapters + 15
        );
        const chapterDiffThreshold = Math.max(
          2,
          Math.ceil(catalogChapters * 0.15)
        );
        if (
          existingChapters <= 1 ||
          existingChapters < minExpectedChapters ||
          existingChapters > maxExpectedChapters ||
          existingSections < minExpectedChapters ||
          Math.abs(existingChapters - catalogChapters) >= chapterDiffThreshold
        ) {
          needsUpgrade = true;
        }
      } else if (
        catalogChapters === 0 &&
        existingChapters <= 1 &&
        existingSections >= 8
      ) {
        needsUpgrade = true;
      }

      return {
        needsUpgrade,
        existingBookId: shelfBook.id,
        existingChapters,
        existingSections,
        catalogChapters,
      };
    },

    upgradeImportedBookStructure: withoutNoteEdits(async (
      input: Parameters<AppStoreState['upgradeImportedBookStructure']>[0]
    ): ReturnType<AppStoreState['upgradeImportedBookStructure']> => {
      await noteWrites;
      const cleanSourceId = input.sourceId.trim();
      const { book } = input;
      if (!cleanSourceId) {
        return {
          ok: false,
          preservedNotes: 0,
          preservedBookmarks: 0,
          message: '请先选择有效的书源后再执行结构升级。',
        };
      }

      const existingStatus = get().findBookImportStatusForCatalogBook(
        book,
        cleanSourceId
      );
      const existingBookId = existingStatus.importedBookId;
      if (!existingBookId) {
        return {
          ok: false,
          preservedNotes: 0,
          preservedBookmarks: 0,
          message: `尚未在书架找到《${book.title}》的书源原书，无需升级。`,
        };
      }

      const runtime = getRuntime();
      const initialRepoItems = await runtime.repository.knowledgeRepo.listItems();
      const initialOldBookItems = initialRepoItems.filter(
        (item) =>
          item.source === 'user' &&
          (item.bookId === existingBookId || item.id === existingBookId)
      );
      if (initialOldBookItems.length === 0) {
        return {
          ok: false,
          preservedNotes: 0,
          preservedBookmarks: 0,
          message: `未找到《${book.title}》的本地章节记录，无法执行升级。`,
        };
      }

      // 初始隐私偏好（仅用于 preview 阶段；真正提交前会二次刷新数据库最新快照，确保多端并发写 localOnly 绝不回滚！）
      const initialOldPrefersLocalOnly = initialOldBookItems.some(
        (item) => item.localOnly === true
      );

      // 走当前统一二进制下载与解析路径重新解析全书结构
      const downloaded = await get().downloadBookFromSource({
        sourceId: cleanSourceId,
        book,
      });
      if (!downloaded) {
        return {
          ok: false,
          preservedNotes: 0,
          preservedBookmarks: 0,
          message:
            get().bookSourceError ||
            `重新下载《${book.title}》失败，已完整保留原有内容。`,
        };
      }

      const parsed = downloaded.parsed;
      if (parsed.isEmpty || parsed.text.trim().length === 0) {
        return {
          ok: false,
          preservedNotes: 0,
          preservedBookmarks: 0,
          message: `重新解析《${book.title}》未提取到有效正文，已保留原有内容。`,
        };
      }

      const resolvedTitle =
        book.title.trim() ||
        downloaded.bookTitle.trim() ||
        parsed.bookTitle?.trim() ||
        parsed.title;
      const resolvedAuthor =
        book.author.trim() ||
        downloaded.bookAuthor.trim() ||
        parsed.bookAuthor?.trim() ||
        '';
      const resolvedDim: Dimension =
        book.dimension ?? downloaded.dimension ?? initialOldBookItems[0]!.dimension;
      const resolvedColor =
        book.coverColor?.trim() ||
        initialOldBookItems[0]!.bookCoverColor?.trim() ||
        LIBRARY_TOPICS.find((t) => t.key === resolvedDim)?.coverColor ||
        '#2F8F6B';
      const resolvedMime = resolveMimeTypeForBookFormat(book.format);
      const warnings =
        parsed.warnings.length > 0
          ? [...parsed.warnings]
          : parsed.warning
            ? [parsed.warning]
            : [];
      const hasRisk =
        parsed.requiresLocalReview === true ||
        parsed.usedFallbackStreamScan === true ||
        parsed.isTruncated === true ||
        book.parseStatus === 'drm' ||
        warnings.some((w) =>
          /(DRM|扫描|截断|编码|回退|乱码|受保护|风险)/i.test(w)
        );
      const previewLocalOnly = hasRisk ? true : initialOldPrefersLocalOnly;

      let oldTargetItemsSnapshot: KnowledgeItem[] | null = null;
      let committedNewItemIds: string[] = [];
      let previousMemoryProgressMap: Record<
        string,
        PersistedBookReadingProgress
      > | null = null;
      let previousStoredBookProgress: PersistedBookReadingProgress | null | undefined =
        undefined;
      let previousMemoryNotes: ReadingNoteItem[] | null = null;
      let previousStoredBookNotes: ReadingNoteItem[] | null = null;
      let dbBookCommitted = false;
      let didWriteProgress = false;
      let didWriteNotes = false;

      try {
        const preview = await get().previewDocumentImport({
          title: resolvedTitle,
          bookTitle: resolvedTitle,
          bookAuthor: resolvedAuthor || undefined,
          bookCoverColor: resolvedColor,
          fileName: downloaded.fileName,
          mimeType: resolvedMime,
          bytes: downloaded.bytes,
          dimension: resolvedDim,
          preferOffline: true,
          localOnly: previewLocalOnly,
          requiresLocalReview: Boolean(
            parsed.requiresLocalReview || book.parseStatus === 'drm'
          ),
          usedFallbackStreamScan: Boolean(parsed.usedFallbackStreamScan),
          isTruncated: Boolean(parsed.isTruncated),
          warnings,
          sourceLabel: `书源 · ${resolvedTitle}`,
        });

        if (preview.cards.length === 0) {
          return {
            ok: false,
            preservedNotes: 0,
            preservedBookmarks: 0,
            message: `重新解析《${resolvedTitle}》未得到可用章节，已保留原有内容。`,
          };
        }

        // 先读取提交前持久化阅读进度与划线笔记快照用于事务内匹配参考（写入前会再次读取并按书合并）
        const [preTxStoredProgressMap, preTxStoredNotes] = await Promise.all([
          readStoredReadingProgress(),
          readStoredReadingNotes(),
        ]);

        const curStateAtCommit = get();
        previousMemoryProgressMap = { ...curStateAtCommit.readingProgressByBook };
        previousStoredBookProgress =
          preTxStoredProgressMap?.[existingBookId] ?? null;
        previousMemoryNotes = [...curStateAtCommit.readingNotes];
        previousStoredBookNotes = (preTxStoredNotes ?? []).filter(
          (n) => n.bookId === existingBookId
        );

        const preTxMemBookProgress =
          curStateAtCommit.readingProgressByBook[existingBookId];
        const preTxStoredBookProgress =
          preTxStoredProgressMap?.[existingBookId];
        let latestOldProgress: PersistedBookReadingProgress | undefined;
        if (preTxMemBookProgress && preTxStoredBookProgress) {
          const preferStored =
            preTxStoredBookProgress.updatedAt >= preTxMemBookProgress.updatedAt;
          const primary = preferStored
            ? preTxStoredBookProgress
            : preTxMemBookProgress;
          latestOldProgress = {
            ...primary,
            completedCardIds: dedupeCleanStrings([
              ...preTxMemBookProgress.completedCardIds,
              ...preTxStoredBookProgress.completedCardIds,
            ]),
            bookmarkedCardIds: dedupeCleanStrings([
              ...preTxMemBookProgress.bookmarkedCardIds,
              ...preTxStoredBookProgress.bookmarkedCardIds,
            ]),
          };
        } else {
          latestOldProgress = preTxStoredBookProgress ?? preTxMemBookProgress;
        }

        const latestReadingNotesForMatch: ReadingNoteItem[] = [];
        const seenMatchNoteIds = new Set<string>();
        for (const n of preTxStoredNotes ?? []) {
          if (!seenMatchNoteIds.has(n.id)) {
            seenMatchNoteIds.add(n.id);
            latestReadingNotesForMatch.push(n);
          }
        }
        for (const n of curStateAtCommit.readingNotes) {
          if (!seenMatchNoteIds.has(n.id)) {
            seenMatchNoteIds.add(n.id);
            latestReadingNotesForMatch.push(n);
          }
        }

        const normalizeKey = (raw: string | null | undefined): string =>
          (raw ?? '')
            .trim()
            .toLowerCase()
            .replace(/[\s\u3000·•\-—_:：()（）【】[\]《》]/g, '');

        const oldProgressBookmarkedSet = new Set(
          latestOldProgress?.bookmarkedCardIds ?? []
        );
        const oldProgressCompletedSet = new Set(
          latestOldProgress?.completedCardIds ?? []
        );
        const oldNotesCardSet = new Set(
          latestReadingNotesForMatch
            .filter((n) => n.bookId === existingBookId)
            .map((n) => n.cardId)
        );
        const scoreOldCard = (old: KnowledgeItem): number =>
          (old.userNote.trim().length > 0 ? 10 : 0) +
          (old.bookmarked || oldProgressBookmarkedSet.has(old.id) ? 8 : 0) +
          (oldNotesCardSet.has(old.id) ? 6 : 0) +
          (oldProgressCompletedSet.has(old.id) ? 4 : 0) +
          Math.min(old.reviewCount, 5);

        const nowIso = new Date().toISOString();
        const upgradeSeed = Date.now().toString(36);

        interface NewCardCandidate {
          idx: number;
          card: PreviewDocumentImportResult['cards'][number];
          rawChapterIndex: number;
          targetHash: string;
          targetChKey: string;
          targetSecKey: string;
          rawSourceText: string;
          compactBody: string;
          isBoilerplate: boolean;
        }

        const candidates: NewCardCandidate[] = preview.cards.map((card, idx) => {
          const rawChapterIndex =
            typeof card.chapterIndex === 'number' && card.chapterIndex > 0
              ? Math.floor(card.chapterIndex)
              : Math.max(1, Math.floor(card.sectionIndex || idx + 1));
          const rawSourceText = card.rawSourceText
            .replace(/\r\n/g, '\n')
            .replace(/\r/g, '\n')
            .trim();
          const probeItem = {
            title: card.title.trim() || card.sectionTitle.trim() || '学习笔记',
            chapterTitle:
              card.chapterTitle?.trim() ||
              card.sectionTitle.trim() ||
              card.title.trim(),
            rawSourceText,
            coreMechanism: card.coreMechanism.trim(),
            summary: card.summary.trim(),
          } as KnowledgeItem;
          return {
            idx,
            card,
            rawChapterIndex,
            targetHash: (card.contentHash ?? '').trim().toLowerCase(),
            targetChKey: normalizeKey(card.chapterTitle),
            targetSecKey: normalizeKey(card.sectionTitle || card.title),
            rawSourceText,
            compactBody: rawSourceText.replace(/\s+/g, ''),
            isBoilerplate: isBoilerplateContentCard(probeItem),
          };
        });

        // v5.5 P0-3：在单一书级事务内实时读取该书最新数据库卡片、计算 Pass 1~5 迁移并仅删插本书，
        // 绝对不调用整库 importSnapshot，绝对不碰任何其他书与其他 10 张表！
        const txResult = await runtime.repository.runInTransaction(async (tx) => {
          const txAllUserItems = await tx.knowledgeRepo.listItems({
            source: 'user',
          });
          const latestOldBookItems = txAllUserItems.filter(
            (item) =>
              item.source === 'user' &&
              (item.bookId === existingBookId || item.id === existingBookId)
          );
          if (latestOldBookItems.length === 0) {
            return { abortedEmpty: true as const };
          }

          const latestOldPrefersLocalOnly = latestOldBookItems.some(
            (item) => item.localOnly === true
          );
          const effectiveLocalOnly = hasRisk ? true : latestOldPrefersLocalOnly;

          const oldCompactBodyById = new Map<string, string>();
          for (const old of latestOldBookItems) {
            oldCompactBodyById.set(
              old.id,
              (old.rawSourceText || '').replace(/\s+/g, '')
            );
          }

          // 全局多轮优先级匹配（Pass 1 ~ Pass 5）
          const usedOldIds = new Set<string>();
          const matchedOldByNewIdx = new Map<number, KnowledgeItem>();

          const pickBestOld = (matches: KnowledgeItem[]): KnowledgeItem | null => {
            if (matches.length === 0) return null;
            if (matches.length === 1) return matches[0]!;
            return [...matches].sort(
              (a, b) => scoreOldCard(b) - scoreOldCard(a)
            )[0]!;
          };

          // Pass 1（全局）：精确 contentHash 匹配
          for (const cand of candidates) {
            if (!cand.targetHash) continue;
            const matches = latestOldBookItems.filter(
              (old) =>
                !usedOldIds.has(old.id) &&
                (old.contentHash ?? '').trim().toLowerCase() === cand.targetHash
            );
            const best = pickBestOld(matches);
            if (best) {
              usedOldIds.add(best.id);
              matchedOldByNewIdx.set(cand.idx, best);
            }
          }

          // Pass 2（全局）：归一化 chapterTitle + sectionTitle 精确匹配
          for (const cand of candidates) {
            if (matchedOldByNewIdx.has(cand.idx)) continue;
            if (!cand.targetChKey || !cand.targetSecKey) continue;
            const matches = latestOldBookItems.filter(
              (old) =>
                !usedOldIds.has(old.id) &&
                normalizeKey(old.chapterTitle) === cand.targetChKey &&
                normalizeKey(old.sectionTitle || old.title) === cand.targetSecKey
            );
            const best = pickBestOld(matches);
            if (best) {
              usedOldIds.add(best.id);
              matchedOldByNewIdx.set(cand.idx, best);
            }
          }

          // Pass 3（全局）：归一化 chapterTitle 或 title 匹配
          for (const cand of candidates) {
            if (matchedOldByNewIdx.has(cand.idx)) continue;
            if (!cand.targetChKey) continue;
            const matches = latestOldBookItems.filter(
              (old) =>
                !usedOldIds.has(old.id) &&
                (normalizeKey(old.chapterTitle) === cand.targetChKey ||
                  normalizeKey(old.title) === cand.targetChKey)
            );
            const best = pickBestOld(matches);
            if (best) {
              usedOldIds.add(best.id);
              matchedOldByNewIdx.set(cand.idx, best);
            }
          }
          for (const cand of candidates) {
            if (matchedOldByNewIdx.has(cand.idx)) continue;
            if (!cand.targetSecKey) continue;
            const matches = latestOldBookItems.filter(
              (old) =>
                !usedOldIds.has(old.id) &&
                (normalizeKey(old.title) === cand.targetSecKey ||
                  normalizeKey(old.sectionTitle) === cand.targetSecKey)
            );
            const best = pickBestOld(matches);
            if (best) {
              usedOldIds.add(best.id);
              matchedOldByNewIdx.set(cand.idx, best);
            }
          }

          // Pass 4（全局）：正文片段双向包含匹配
          for (const cand of candidates) {
            if (matchedOldByNewIdx.has(cand.idx) || cand.isBoilerplate) continue;
            if (cand.compactBody.length < 12) continue;
            const newHead = cand.compactBody.slice(0, 60);
            const matches = latestOldBookItems.filter((old) => {
              if (usedOldIds.has(old.id)) return false;
              const oldCompact = oldCompactBodyById.get(old.id) ?? '';
              if (oldCompact.length < 12) return false;
              const oldHead = oldCompact.slice(0, 60);
              return (
                cand.compactBody.includes(oldHead) ||
                oldCompact.includes(newHead)
              );
            });
            const best = pickBestOld(matches);
            if (best) {
              usedOldIds.add(best.id);
              matchedOldByNewIdx.set(cand.idx, best);
            }
          }

          // Pass 5（全局）：仅对非前置页，在章数接近时做 chapterIndex 兜底
          const oldDistinctChapters = new Set(
            latestOldBookItems.map((it) => it.chapterIndex ?? 1)
          ).size;
          const newNonBoilerplateChapters = new Set(
            candidates
              .filter((c) => !c.isBoilerplate)
              .map((c) => c.rawChapterIndex)
          ).size;
          const chapterCountClose =
            oldDistinctChapters > 0 &&
            newNonBoilerplateChapters > 0 &&
            Math.abs(oldDistinctChapters - newNonBoilerplateChapters) <=
              Math.max(
                3,
                Math.ceil(
                  Math.max(oldDistinctChapters, newNonBoilerplateChapters) * 0.35
                )
              );
          if (chapterCountClose) {
            for (const cand of candidates) {
              if (matchedOldByNewIdx.has(cand.idx) || cand.isBoilerplate) continue;
              if (cand.rawChapterIndex <= 0) continue;
              const matches = latestOldBookItems.filter(
                (old) =>
                  !usedOldIds.has(old.id) &&
                  old.chapterIndex === cand.rawChapterIndex
              );
              const best = pickBestOld(matches);
              if (best) {
                usedOldIds.add(best.id);
                matchedOldByNewIdx.set(cand.idx, best);
              }
            }
          }

          const oldToNewCardIdMap = new Map<string, string>();
          const exactMatchedOldIds = new Set<string>();
          let preservedNotes = 0;
          const newItems: KnowledgeItem[] = [];

          for (const cand of candidates) {
            const { idx, card, rawChapterIndex, rawSourceText } = cand;
            const matchedOld = matchedOldByNewIdx.get(idx) ?? null;
            const newId = `kb-user-upg-${upgradeSeed}-${idx + 1}`;
            if (matchedOld) {
              oldToNewCardIdMap.set(matchedOld.id, newId);
              exactMatchedOldIds.add(matchedOld.id);
              if (matchedOld.userNote.trim().length > 0) {
                preservedNotes += 1;
              }
            }

            const newItem = KnowledgeItemSchema.parse({
              id: newId,
              title: card.title.trim() || card.sectionTitle.trim() || '学习笔记',
              dimension: card.dimension,
              source: 'user',
              sourceLabel: card.sourceLabel.trim() || `书源 · ${resolvedTitle}`,
              summary: card.summary.trim(),
              coreMechanism: card.coreMechanism.trim(),
              commonPitfall: card.commonPitfall.trim(),
              mantra: card.mantra.trim(),
              exampleDialogue: card.exampleDialogue.trim(),
              userNote:
                matchedOld?.userNote?.trim() || (card.userNote ?? '').trim(),
              mastery: matchedOld?.mastery ?? 'new',
              nextReviewAt: matchedOld?.nextReviewAt ?? null,
              reviewCount: matchedOld?.reviewCount ?? 0,
              bookmarked: matchedOld?.bookmarked ?? false,
              createdAt: matchedOld?.createdAt ?? nowIso,
              updatedAt: nowIso,
              rawSourceText,
              sourceGroupId: preview.sourceGroupId,
              sectionTitle: card.sectionTitle.trim() || card.title.trim(),
              sectionIndex: Math.max(0, Math.floor(card.sectionIndex)),
              contentHash: card.contentHash?.trim() || '',
              lastReviewedDate: matchedOld?.lastReviewedDate ?? null,
              localOnly: effectiveLocalOnly,
              bookId: existingBookId,
              bookTitle: preview.bookTitle || resolvedTitle,
              bookAuthor: preview.bookAuthor || resolvedAuthor || '我的导入',
              bookCoverColor: preview.bookCoverColor || resolvedColor,
              chapterId: `${existingBookId}-ch-${rawChapterIndex}`,
              chapterIndex: rawChapterIndex,
              chapterTitle:
                card.chapterTitle?.trim() ||
                card.sectionTitle.trim() ||
                card.title.trim(),
              lifeCase: (card.lifeCase ?? '').trim().slice(0, 800),
            });
            newItems.push(newItem);
          }

          // 确定全书真实正文首卡 realContentAnchor
          const pickedFirst = pickFirstContentCardForBook(null, {
            fallbackItems: newItems,
            preferReadingProgress: false,
          });
          const anchorIdx = Math.max(
            0,
            pickedFirst.cardId
              ? newItems.findIndex((it) => it.id === pickedFirst.cardId)
              : 0
          );
          const realContentAnchor = newItems[anchorIdx]!;

          const USER_NOTE_MAX_LEN = 4000;
          const overflowReadingNotes: ReadingNoteItem[] = [];
          const unmatchedTitles: string[] = [];
          let anchorNoteBody = realContentAnchor.userNote.trim();
          let anchorBookmarked = realContentAnchor.bookmarked;

          for (const old of latestOldBookItems) {
            if (usedOldIds.has(old.id)) continue;
            oldToNewCardIdMap.set(old.id, realContentAnchor.id);
            const chLabel = old.chapterTitle?.trim() || old.title.trim() || '';
            if (
              chLabel &&
              (old.bookmarked ||
                oldProgressBookmarkedSet.has(old.id) ||
                oldProgressCompletedSet.has(old.id) ||
                old.userNote.trim().length > 0)
            ) {
              unmatchedTitles.push(chLabel);
            }
            if (old.bookmarked || oldProgressBookmarkedSet.has(old.id)) {
              anchorBookmarked = true;
            }
            const noteText = old.userNote.trim();
            if (noteText.length > 0) {
              preservedNotes += 1;
              const prefixedNote = chLabel ? `[${chLabel}] ${noteText}` : noteText;
              const candidateCombined = anchorNoteBody
                ? `${anchorNoteBody}\n\n${prefixedNote}`
                : prefixedNote;
              if (candidateCombined.length <= USER_NOTE_MAX_LEN) {
                anchorNoteBody = candidateCombined;
              } else {
                readingNoteSeq += 1;
                overflowReadingNotes.push({
                  id: `rnote-upg-${upgradeSeed}-${readingNoteSeq}`,
                  bookId: existingBookId,
                  bookTitle: resolvedTitle,
                  chapterIndex: Math.max(
                    0,
                    (realContentAnchor.chapterIndex ?? 1) - 1
                  ),
                  chapterTitle:
                    chLabel || realContentAnchor.chapterTitle || resolvedTitle,
                  cardId: realContentAnchor.id,
                  passage: chLabel
                    ? `目录升级自动回迁批注（原属：${chLabel}）`
                    : '目录升级自动回迁批注',
                  note: noteText,
                  createdAt: old.updatedAt || nowIso,
                });
              }
            }
          }

          for (const cid of latestOldProgress?.bookmarkedCardIds ?? []) {
            if (!oldToNewCardIdMap.has(cid)) {
              oldToNewCardIdMap.set(cid, realContentAnchor.id);
              anchorBookmarked = true;
            }
          }
          for (const cid of latestOldProgress?.completedCardIds ?? []) {
            if (!oldToNewCardIdMap.has(cid)) {
              oldToNewCardIdMap.set(cid, realContentAnchor.id);
            }
          }

          newItems[anchorIdx] = {
            ...realContentAnchor,
            userNote: anchorNoteBody,
            bookmarked: anchorBookmarked,
          };

          // 诚实统计精确恢复 vs 回迁合并书签与已读清单
          const oldBookmarkedUnion = new Set<string>([
            ...latestOldBookItems
              .filter((it) => it.bookmarked)
              .map((it) => it.id),
            ...(latestOldProgress?.bookmarkedCardIds ?? []),
          ]);
          let exactMatchedBookmarks = 0;
          let fallbackMergedBookmarks = 0;
          for (const oldCid of oldBookmarkedUnion) {
            if (exactMatchedOldIds.has(oldCid)) {
              exactMatchedBookmarks += 1;
            } else {
              fallbackMergedBookmarks += 1;
            }
          }

          const oldCompletedUnion = new Set<string>(
            latestOldProgress?.completedCardIds ?? []
          );
          let exactMatchedCompleted = 0;
          let fallbackMergedCompleted = 0;
          for (const oldCid of oldCompletedUnion) {
            if (exactMatchedOldIds.has(oldCid)) {
              exactMatchedCompleted += 1;
            } else {
              fallbackMergedCompleted += 1;
            }
          }

          const mappedBookmarkedCardIds = Array.from(
            new Set(
              Array.from(oldBookmarkedUnion).map(
                (cid) => oldToNewCardIdMap.get(cid) ?? realContentAnchor.id
              )
            )
          );
          const mappedBookmarkedSet = new Set(mappedBookmarkedCardIds);
          for (let i = 0; i < newItems.length; i += 1) {
            if (
              mappedBookmarkedSet.has(newItems[i]!.id) &&
              !newItems[i]!.bookmarked
            ) {
              newItems[i] = {
                ...newItems[i]!,
                bookmarked: true,
              };
            }
          }
          const preservedBookmarks = oldBookmarkedUnion.size;
          const recoverySummary: UpgradeBookRecoverySummary = {
            exactMatchedBookmarks,
            fallbackMergedBookmarks,
            exactMatchedCompleted,
            fallbackMergedCompleted,
            preservedNotes,
            unmatchedTitles: dedupeCleanStrings(unmatchedTitles),
          };

          const oldTargetIds = latestOldBookItems.map((it) => it.id);
          if (typeof tx.knowledgeRepo.deleteItems !== 'function') {
            throw new Error(
              '当前仓储未实现 deleteItems，无法执行安全书级原子升级。'
            );
          }
          await tx.knowledgeRepo.deleteItems(oldTargetIds);
          await tx.knowledgeRepo.upsertItems(newItems);

          return {
            abortedEmpty: false as const,
            oldTargetItemsSnapshot: latestOldBookItems,
            newItems,
            realContentAnchor,
            oldToNewCardIdMap,
            overflowReadingNotes,
            mappedBookmarkedCardIds,
            preservedNotes,
            preservedBookmarks,
            recoverySummary,
            effectiveLocalOnly,
          };
        });

        if (txResult.abortedEmpty) {
          return {
            ok: false,
            preservedNotes: 0,
            preservedBookmarks: 0,
            message: `《${resolvedTitle}》在升级期间已被移除，已取消写入。`,
          };
        }

        oldTargetItemsSnapshot = txResult.oldTargetItemsSnapshot;
        const {
          newItems,
          realContentAnchor,
          oldToNewCardIdMap,
          overflowReadingNotes,
          mappedBookmarkedCardIds,
          preservedNotes,
          preservedBookmarks,
          recoverySummary,
          effectiveLocalOnly,
        } = txResult;
        committedNewItemIds = newItems.map((it) => it.id);
        dbBookCommitted = true;

        const oldIdSet = new Set(oldTargetItemsSnapshot.map((it) => it.id));

        // 写入阅读进度前重新读取最新持久化 JSON，只更新目标 existingBookId（完整保留同期其他标签写入的别本书进度！）
        if (latestOldProgress || mappedBookmarkedCardIds.length > 0) {
          const freshStoredProgress = await readStoredReadingProgress();
          previousStoredBookProgress =
            freshStoredProgress?.[existingBookId] ?? null;
          const baseProgressMap: Record<string, PersistedBookReadingProgress> = {
            ...get().readingProgressByBook,
            ...(freshStoredProgress ?? {}),
          };
          const freshBookProgress = freshStoredProgress?.[existingBookId];
          const mergedCompletedUnion = dedupeCleanStrings([
            ...(latestOldProgress?.completedCardIds ?? []),
            ...(freshBookProgress?.completedCardIds ?? []),
          ]);
          const mergedBookmarkUnion = dedupeCleanStrings([
            ...mappedBookmarkedCardIds,
            ...(freshBookProgress?.bookmarkedCardIds ?? []).map(
              (cid) => oldToNewCardIdMap.get(cid) ?? realContentAnchor.id
            ),
          ]);
          const sourceCardId =
            freshBookProgress &&
            (!latestOldProgress ||
              freshBookProgress.updatedAt >= latestOldProgress.updatedAt)
              ? freshBookProgress.cardId
              : latestOldProgress?.cardId;
          const mappedCardId = sourceCardId
            ? (oldToNewCardIdMap.get(sourceCardId) ?? realContentAnchor.id)
            : realContentAnchor.id;
          const mappedItem =
            newItems.find((it) => it.id === mappedCardId) ?? realContentAnchor;
          const mappedCompletedCardIds = Array.from(
            new Set(
              mergedCompletedUnion.map(
                (cid) => oldToNewCardIdMap.get(cid) ?? realContentAnchor.id
              )
            )
          );
          const nextProgressMap: Record<string, PersistedBookReadingProgress> = {
            ...baseProgressMap,
            [existingBookId]: {
              bookId: existingBookId,
              cardId: mappedItem.id,
              chapterIndex: Math.max(1, mappedItem.chapterIndex ?? 1),
              ...readingAnchor(freshBookProgress?.cardId === mappedItem.id ? freshBookProgress.readingAnchor : undefined),
              ...listeningPosition(freshBookProgress?.cardId === mappedItem.id ? freshBookProgress.listeningParagraph : undefined),
              chapterTitle:
                mappedItem.chapterTitle?.trim() ||
                freshBookProgress?.chapterTitle ||
                latestOldProgress?.chapterTitle ||
                '',
              scrollOffset:
                freshBookProgress?.scrollOffset ??
                latestOldProgress?.scrollOffset ??
                0,
              completedCardIds: mappedCompletedCardIds,
              bookmarkedCardIds: mergedBookmarkUnion,
              updatedAt: nowIso,
            },
          };
          await writeStoredReadingProgress(nextProgressMap, {
            throwOnError: true,
          });
          didWriteProgress = true;
          set({ readingProgressByBook: nextProgressMap });
        }

        // 写入划线笔记前重新读取最新持久化 JSON，只重映射目标书的旧 cardId，完整保留别本书与本书同期新增划线！
        const freshStoredNotes = await readStoredReadingNotes();
        previousStoredBookNotes = (freshStoredNotes ?? []).filter(
          (n) => n.bookId === existingBookId
        );
        const mergedFreshNotes: ReadingNoteItem[] = [];
        const seenFreshNoteIds = new Set<string>();
        for (const n of freshStoredNotes ?? []) {
          if (!seenFreshNoteIds.has(n.id)) {
            seenFreshNoteIds.add(n.id);
            mergedFreshNotes.push(n);
          }
        }
        for (const n of get().readingNotes) {
          if (!seenFreshNoteIds.has(n.id)) {
            seenFreshNoteIds.add(n.id);
            mergedFreshNotes.push(n);
          }
        }
        const notesNeedRemap = mergedFreshNotes.some(
          (n) => n.bookId === existingBookId && oldIdSet.has(n.cardId)
        );
        if (notesNeedRemap || overflowReadingNotes.length > 0) {
          const remappedExisting = mergedFreshNotes.map((n) =>
            n.bookId === existingBookId && oldIdSet.has(n.cardId)
              ? {
                  ...n,
                  cardId:
                    oldToNewCardIdMap.get(n.cardId) ?? realContentAnchor.id,
                }
              : n
          );
          const nextNotes = [...remappedExisting, ...overflowReadingNotes];
          await writeStoredReadingNotes(nextNotes, { throwOnError: true });
          didWriteNotes = true;
          set({ readingNotes: nextNotes });
        } else if (freshStoredNotes && freshStoredNotes.length > 0) {
          set({ readingNotes: mergedFreshNotes });
        }

        await refreshLibraryAndGrowth();

        // v5.3 P0-A-5：升级后同步刷新对话目标、选段与场景，杜绝继续指向已删除旧卡/旧章！
        const curAfterRefresh = get();
        const upgradedBook = curAfterRefresh.getBookById(existingBookId);
        const updatedProgress =
          curAfterRefresh.readingProgressByBook[existingBookId] ?? null;
        const fallbackPicked = pickFirstContentCardForBook(upgradedBook, {
          fallbackItems: newItems,
          readingProgress: updatedProgress,
          preferReadingProgress: true,
        });
        const fallbackCard =
          (fallbackPicked.cardId
            ? newItems.find((it) => it.id === fallbackPicked.cardId)
            : undefined) ?? realContentAnchor;
        const resolveUpgradedCard = (
          oldCardId: string | null | undefined
        ): KnowledgeItem => {
          const mappedId = oldCardId ? oldToNewCardIdMap.get(oldCardId) : null;
          if (mappedId) {
            const found = newItems.find((it) => it.id === mappedId);
            if (found) return found;
          }
          return fallbackCard;
        };

        const postUpgradePatch: Partial<AppStoreState> = {};
        if (
          curAfterRefresh.selectedKnowledgeId &&
          oldIdSet.has(curAfterRefresh.selectedKnowledgeId)
        ) {
          postUpgradePatch.selectedKnowledgeId = resolveUpgradedCard(
            curAfterRefresh.selectedKnowledgeId
          ).id;
        }

        let scenarioChapterTitle: string | undefined;
        let shouldRefreshDialogueScenario = false;

        if (curAfterRefresh.voiceBookId === existingBookId) {
          shouldRefreshDialogueScenario = true;
          const prevVoiceCardId =
            curAfterRefresh.voiceLoadedKnowledgeIds[0] ??
            (curAfterRefresh.lastScopedBookTarget?.bookId === existingBookId
              ? curAfterRefresh.lastScopedBookTarget.cardId
              : null) ??
            curAfterRefresh.selectedKnowledgeId;
          const nextVoiceCard = resolveUpgradedCard(prevVoiceCardId);
          scenarioChapterTitle = nextVoiceCard.chapterTitle?.trim() || undefined;
          const remappedLoadedIds =
            curAfterRefresh.voiceLoadedKnowledgeIds.length > 0
              ? Array.from(
                  new Set(
                    curAfterRefresh.voiceLoadedKnowledgeIds.map((id) =>
                      oldIdSet.has(id)
                        ? resolveUpgradedCard(id).id
                        : id
                    )
                  )
                )
              : [nextVoiceCard.id];
          postUpgradePatch.voiceBookTitle =
            upgradedBook?.title ?? resolvedTitle;
          postUpgradePatch.voiceChapterId = nextVoiceCard.chapterId ?? null;
          postUpgradePatch.voiceChapterTitle =
            nextVoiceCard.chapterTitle?.trim() || null;
          postUpgradePatch.voiceLoadedKnowledgeIds = remappedLoadedIds;
          postUpgradePatch.voiceForcedOfflineForLocalOnly = effectiveLocalOnly;
          postUpgradePatch.voiceLocalOnlyNotice = effectiveLocalOnly
            ? LOCAL_ONLY_FORCED_OFFLINE_TOAST
            : null;
        }

        if (
          curAfterRefresh.lastScopedBookTarget?.bookId === existingBookId
        ) {
          shouldRefreshDialogueScenario = true;
          const nextScopedCard = resolveUpgradedCard(
            curAfterRefresh.lastScopedBookTarget.cardId
          );
          if (!scenarioChapterTitle) {
            scenarioChapterTitle =
              nextScopedCard.chapterTitle?.trim() || undefined;
          }
          postUpgradePatch.lastScopedBookTarget = {
            bookId: existingBookId,
            bookTitle: upgradedBook?.title ?? resolvedTitle,
            chapterId: nextScopedCard.chapterId ?? null,
            chapterTitle: nextScopedCard.chapterTitle?.trim() || null,
            cardId: nextScopedCard.id,
          };
        }

        if (
          curAfterRefresh.activePracticePassage?.bookId === existingBookId
        ) {
          const nextPassageCard = resolveUpgradedCard(
            curAfterRefresh.activePracticePassage.cardId
          );
          postUpgradePatch.activePracticePassage = {
            ...curAfterRefresh.activePracticePassage,
            bookTitle: upgradedBook?.title ?? resolvedTitle,
            chapterId: nextPassageCard.chapterId ?? null,
            chapterTitle: nextPassageCard.chapterTitle?.trim() || null,
            cardId: nextPassageCard.id,
            localOnly: effectiveLocalOnly,
          };
        }

        if (
          curAfterRefresh.pendingPracticePassage?.bookId === existingBookId
        ) {
          const nextPendingCard = resolveUpgradedCard(
            curAfterRefresh.pendingPracticePassage.cardId
          );
          postUpgradePatch.pendingPracticePassage = {
            ...curAfterRefresh.pendingPracticePassage,
            bookTitle: upgradedBook?.title ?? resolvedTitle,
            chapterId: nextPendingCard.chapterId ?? null,
            chapterTitle: nextPendingCard.chapterTitle?.trim() || null,
            cardId: nextPendingCard.id,
            localOnly: effectiveLocalOnly,
          };
        }

        if (shouldRefreshDialogueScenario) {
          const refreshedCatId =
            book.categoryId?.trim() ||
            upgradedBook?.categoryId?.trim() ||
            curAfterRefresh.bookCategoriesByBookId[existingBookId]?.trim() ||
            undefined;
          const refreshedScenario =
            firstBookExercise({
              source: 'user',
              title: upgradedBook?.title ?? resolvedTitle,
              dimension: upgradedBook?.dimension ?? resolvedDim,
              chapterTitle: scenarioChapterTitle,
              ...(refreshedCatId ? { categoryId: refreshedCatId } : {}),
              userInterests: curAfterRefresh.userInterests,
            }, curAfterRefresh.recentDialogueScenarioIds);
          if (refreshedScenario) {
            postUpgradePatch.activeDialogueScenario = refreshedScenario;
            postUpgradePatch.recentDialogueScenarioIds = [refreshedScenario.id];
          }
        }

        if (Object.keys(postUpgradePatch).length > 0) {
          set(postUpgradePatch);
        }

        const bookmarkToastPart =
          recoverySummary.fallbackMergedBookmarks > 0
            ? recoverySummary.exactMatchedBookmarks > 0
              ? `，精确恢复 ${recoverySummary.exactMatchedBookmarks} 处书签、${recoverySummary.fallbackMergedBookmarks} 处回迁合并至正文锚点`
              : `，${recoverySummary.fallbackMergedBookmarks} 处旧书签已回迁合并至正文锚点`
            : recoverySummary.exactMatchedBookmarks > 0
              ? `，精确恢复 ${recoverySummary.exactMatchedBookmarks} 处书签`
              : '';

        pushToast(
          `《${resolvedTitle}》目录结构已升级（${upgradedBook?.chapters.length ?? newItems.length} 章），保留 ${preservedNotes} 条批注${bookmarkToastPart}`,
          'success'
        );

        return {
          ok: true,
          bookId: existingBookId,
          preservedNotes,
          preservedBookmarks,
          recoverySummary,
        };
      } catch (err) {
        // v5.5 P0-3：书级原子事务回滚（删除 newItemIds、恢复 oldTargetItemsSnapshot），绝不调用 importSnapshot 抹掉其他标签页同期写入的新书！
        if (dbBookCommitted && oldTargetItemsSnapshot) {
          try {
            await runtime.repository.runInTransaction(async (tx) => {
              if (
                committedNewItemIds.length > 0 &&
                typeof tx.knowledgeRepo.deleteItems === 'function'
              ) {
                await tx.knowledgeRepo.deleteItems(committedNewItemIds);
              }
              await tx.knowledgeRepo.upsertItems(oldTargetItemsSnapshot!);
            });
          } catch {
            // 尽力回滚本书记录
          }
        }
        if (didWriteProgress) {
          try {
            const latestStoredForRollback = await readStoredReadingProgress();
            const restoredProgressMap: Record<
              string,
              PersistedBookReadingProgress
            > = {
              ...(latestStoredForRollback ?? previousMemoryProgressMap ?? {}),
            };
            if (previousStoredBookProgress) {
              restoredProgressMap[existingBookId] = previousStoredBookProgress;
            } else if (previousMemoryProgressMap?.[existingBookId]) {
              restoredProgressMap[existingBookId] =
                previousMemoryProgressMap[existingBookId]!;
            } else {
              delete restoredProgressMap[existingBookId];
            }
            await writeStoredReadingProgress(restoredProgressMap);
            set({ readingProgressByBook: restoredProgressMap });
          } catch {
            if (previousMemoryProgressMap) {
              set({ readingProgressByBook: previousMemoryProgressMap });
            }
          }
        } else if (previousMemoryProgressMap) {
          set({ readingProgressByBook: previousMemoryProgressMap });
        }
        if (didWriteNotes) {
          try {
            const latestNotesForRollback = await readStoredReadingNotes();
            const otherBooksNotes = (latestNotesForRollback ?? []).filter(
              (n) => n.bookId !== existingBookId
            );
            const restoredBookNotes =
              previousStoredBookNotes ??
              (previousMemoryNotes ?? []).filter(
                (n) => n.bookId === existingBookId
              );
            const restoredAllNotes = [...otherBooksNotes, ...restoredBookNotes];
            await writeStoredReadingNotes(restoredAllNotes);
            set({ readingNotes: restoredAllNotes });
          } catch {
            if (previousMemoryNotes) {
              set({ readingNotes: previousMemoryNotes });
            }
          }
        } else if (previousMemoryNotes) {
          set({ readingNotes: previousMemoryNotes });
        }
        if (dbBookCommitted) {
          await refreshLibraryAndGrowth().catch(
            () => undefined
          );
        }

        const errName =
          err && typeof err === 'object' && 'name' in err
            ? String((err as { name?: unknown }).name ?? '')
            : '';
        const errMsg = extractErrorMessage(err);
        const isStorageQuotaFailure =
          /QuotaExceededError/i.test(errName) ||
          /quota|storage|空间|配额/i.test(errMsg) ||
          dbBookCommitted;
        return {
          ok: false,
          preservedNotes: 0,
          preservedBookmarks: 0,
          message: isStorageQuotaFailure
            ? '升级失败：本地存储空间不足，已回滚原书记录且不影响其他书籍'
            : `升级《${resolvedTitle}》结构失败：${errMsg}`,
        };
      }
    }),

    async ensureCatalogBookReadyForDialogue(sourceId, book, options) {
      const cleanSourceId = sourceId.trim();

      // 唯一真相：100% 复用 importBookFromBookSource 完成去重检查 / 下载 / 解析 / 入架
      const imported = await get().importBookFromBookSource({
        sourceId: cleanSourceId,
        book,
      });
      if (!imported.ok || !imported.bookId) {
        return {
          ok: false,
          message:
            imported.message ||
            `导入《${book.title}》失败，请检查网络或书源后重试。`,
        };
      }

      const finalBookId = imported.bookId;
      const importedBook = get().getBookById(finalBookId);
      const fallbackCards = importedBook
        ? undefined
        : (allKnowledgeItemsSnapshot.length > 0
            ? allKnowledgeItemsSnapshot
            : get().knowledgeItems
          ).filter((item) => item.bookId === finalBookId);
      const readingProgress = get().readingProgressByBook[finalBookId] ?? null;
      const picked = pickFirstContentCardForBook(importedBook, {
        fallbackItems: fallbackCards,
        readingProgress,
        preferReadingProgress: true,
      });

      const resolvedCategoryId =
        book.categoryId?.trim() ||
        importedBook?.categoryId?.trim() ||
        get().bookCategoriesByBookId[finalBookId]?.trim() ||
        undefined;

      await get().selectDialogueBookTarget(
        {
          bookId: finalBookId,
          bookTitle: importedBook?.title ?? imported.bookTitle ?? book.title,
          chapterId: picked.chapterId,
          chapterTitle: picked.chapterTitle,
          cardId: picked.cardId,
          ...(resolvedCategoryId ? { categoryId: resolvedCategoryId } : {}),
        },
        undefined,
        options?.preferredScenario
          ? { preferredScenario: options.preferredScenario }
          : undefined
      );

      return {
        ok: true,
        bookId: finalBookId,
        ...(picked.cardId ? { cardId: picked.cardId } : {}),
      };
    },
  };
});

export interface PickFirstContentCardOptions {
  fallbackItems?: readonly KnowledgeItem[];
  readingProgress?: PersistedBookReadingProgress | null;
  preferReadingProgress?: boolean;
}

export interface PickedFirstContentCard {
  cardId: string | null;
  chapterId: string | null;
  chapterTitle: string | null;
}

const FIRST_CHAPTER_HEADING_REGEX =
  /^(?:第\s*(?:1|01|一)\s*[章节回讲篇部课]|chapter\s*(?:0?1|one)\b|0?1[\.、\s])/i;

const MAIN_CHAPTER_HEADING_REGEX =
  /^(?:第[一二三四五六七八九十百千万\d]+[章节回讲篇部课]|chapter\b|part\b|\d+[\.、\s]|(?:习惯|法则|原则)[一二三四五六七八九十百\d：:\s]?)/i;

function isFirstChapterHeadingCard(card: KnowledgeItem): boolean {
  const chTitle = (card.chapterTitle || '').trim();
  const cardTitle = (card.title || '').trim();
  return (
    (chTitle.length > 0 && FIRST_CHAPTER_HEADING_REGEX.test(chTitle)) ||
    (cardTitle.length > 0 && FIRST_CHAPTER_HEADING_REGEX.test(cardTitle))
  );
}

function isMainChapterHeadingCard(card: KnowledgeItem): boolean {
  const chTitle = (card.chapterTitle || '').trim();
  const cardTitle = (card.title || '').trim();
  return (
    (chTitle.length > 0 && MAIN_CHAPTER_HEADING_REGEX.test(chTitle)) ||
    (cardTitle.length > 0 && MAIN_CHAPTER_HEADING_REGEX.test(cardTitle))
  );
}

/**
 * v5.2 书籍首张真实正文卡挑选器（纯函数，可直接用于单元测试与 520 本全库批量校验）：
 * - 彻底跳过 CIP 编目、版权页、作者简介、带空格序言（如 `前 言`、`自 序`、`内 容 提 要`）、本书赞誉、目录与纯图短占位页；
 * - 优先级：0. 用户当前阅读进度卡（若允许且非前置占位页） -> 1. 非前置页 + 主章标题 + 正文>=80字 -> 2. 非前置页 + 正文>=80字 -> 3. 非前置页 + 正文>=30字 -> 兜底最长卡。
 */
export function pickFirstContentCardForBook(
  shelfBook: EnhancedBookShelfItem | null,
  options?: PickFirstContentCardOptions
): PickedFirstContentCard {
  const cards: KnowledgeItem[] = shelfBook
    ? shelfBook.chapters.flatMap((ch) => ch.cards)
    : [...(options?.fallbackItems ?? [])];
  if (cards.length === 0) {
    return { cardId: null, chapterId: null, chapterTitle: null };
  }

  // 第 0 优先：遵循用户阅读进度（仅当指向真实非前置、非极短占位卡）
  if (options?.preferReadingProgress !== false && options?.readingProgress?.cardId) {
    const progressCardId = options.readingProgress.cardId.trim();
    if (progressCardId) {
      const progressCard = cards.find((c) => c.id === progressCardId);
      if (
        progressCard &&
        !isBoilerplateContentCard(progressCard) &&
        getCardNonWhitespaceBodyLength(progressCard) >= 40
      ) {
        return {
          cardId: progressCard.id,
          chapterId: progressCard.chapterId ?? null,
          chapterTitle: progressCard.chapterTitle?.trim() || null,
        };
      }
    }
  }

  // 第 1a 优先：非前置页 + 显式第1章/第一章/01 开头 + 正文 >= 80 非空白字（防止跳到后面第7章）
  const priority1FirstChapter = cards.find(
    (c) =>
      !isBoilerplateContentCard(c) &&
      isFirstChapterHeadingCard(c) &&
      getCardNonWhitespaceBodyLength(c) >= 80
  );
  if (priority1FirstChapter) {
    return {
      cardId: priority1FirstChapter.id,
      chapterId: priority1FirstChapter.chapterId ?? null,
      chapterTitle: priority1FirstChapter.chapterTitle?.trim() || null,
    };
  }

  // 第 1b 优先：非前置页 + 标题像真正正文主章 + 正文 >= 80 非空白字（若前面已有非前置正文 >= 80 字的非序号序章如第1章正文但标题未写「第1章」，仅接受靠前主章，避免跨越大量正文直接跳到第7章）
  const firstBodyCardIdx = cards.findIndex(
    (c) =>
      !isBoilerplateContentCard(c) && getCardNonWhitespaceBodyLength(c) >= 80
  );
  const firstMainHeadingIdx = cards.findIndex(
    (c) =>
      !isBoilerplateContentCard(c) &&
      isMainChapterHeadingCard(c) &&
      getCardNonWhitespaceBodyLength(c) >= 80
  );
  if (
    firstMainHeadingIdx >= 0 &&
    (firstBodyCardIdx < 0 || firstMainHeadingIdx - firstBodyCardIdx <= 2)
  ) {
    const priority1 = cards[firstMainHeadingIdx]!;
    return {
      cardId: priority1.id,
      chapterId: priority1.chapterId ?? null,
      chapterTitle: priority1.chapterTitle?.trim() || null,
    };
  }

  // 第 2 优先：非前置页 + 正文 >= 80 非空白字
  const priority2 = cards.find(
    (c) =>
      !isBoilerplateContentCard(c) &&
      getCardNonWhitespaceBodyLength(c) >= 80
  );
  if (priority2) {
    return {
      cardId: priority2.id,
      chapterId: priority2.chapterId ?? null,
      chapterTitle: priority2.chapterTitle?.trim() || null,
    };
  }

  // 第 3 优先：非前置页 + 正文 >= 30 非空白字
  const priority3 = cards.find(
    (c) =>
      !isBoilerplateContentCard(c) &&
      getCardNonWhitespaceBodyLength(c) >= 30
  );
  if (priority3) {
    return {
      cardId: priority3.id,
      chapterId: priority3.chapterId ?? null,
      chapterTitle: priority3.chapterTitle?.trim() || null,
    };
  }

  // 兜底：非前置页中最长的一张（若全书均为前置页则取全书最长的一张）
  const nonBoilerplate = cards.filter((c) => !isBoilerplateContentCard(c));
  const pool = nonBoilerplate.length > 0 ? nonBoilerplate : cards;
  const fallback = pool.reduce((best, cur) =>
    getCardNonWhitespaceBodyLength(cur) > getCardNonWhitespaceBodyLength(best)
      ? cur
      : best
  );
  return {
    cardId: fallback?.id ?? null,
    chapterId: fallback?.chapterId ?? null,
    chapterTitle: fallback?.chapterTitle?.trim() || null,
  };
}

/** 书源统一导入便捷导出（与 `useAppStore.getState().importBookFromBookSource` 等价） */
export async function importBookFromBookSource(
  input: ImportBookFromBookSourceInput
): Promise<ImportBookFromBookSourceResult> {
  return useAppStore.getState().importBookFromBookSource(input);
}

// A single observer covers picker, reader, post-call advance and manual shuffles.
// Skip meter/transcript updates. Never revive a full-library scope on cold start.
useAppStore.subscribe((state, previous) => {
  if (!state.initialized || !state.lastScopedBookTarget ||
      (previous.initialized && previous.lastScopedBookTarget === state.lastScopedBookTarget &&
       previous.voiceBookScope === state.voiceBookScope &&
       previous.recentDialogueScenarioIds === state.recentDialogueScenarioIds)) return;
  void rememberDialogue(getPreferencesStorage(), state.lastScopedBookTarget,
    state.voiceBookScope, state.recentDialogueScenarioIds);
});

/** 供单元测试重置 Store 内存态与语音计时器 */
export function resetAppStoreForTests(): void {
  if (
    voicePrefsStorageListener &&
    typeof window !== 'undefined' &&
    typeof window.removeEventListener === 'function'
  ) {
    window.removeEventListener('storage', voicePrefsStorageListener);
    voicePrefsStorageListener = null;
  }
  voicePrefsStorageSyncQueue = Promise.resolve();
  voiceStartToken += 1;
  voiceContextVersion += 1;
  voiceStartInFlightGen = null;
  clearSessionSentCardIds();
  clearPendingLiveTurnQueue();
  completedVoiceTurnIds.clear();
  bookSourceConfigVersionById.clear();
  voiceSettingsSeq = 0;
  syncedVoiceSettingsSeq = 0;
  syncedVoiceSettingsSessionId = null;
  syncedVoiceTopicId = null;
  voiceModeSwitchSeq += 1;
  userTurnSeq = 0;
  assistantTurnSeq = 0;
  expectedAssistantTurnSeq = null;
  voiceTurnSeq = 0;
  activeVoiceTurnId = null;
  pendingSendTurnId = null;
  pendingSendTurnGrounding = null;
  datasetEpoch += 1;
  bootstrapInFlight = null;
  careLoadSeq += 1;
  careNotesLoadSeq += 1;
  favoriteReplySeq = 0;
  readingNoteSeq = 0;
  pendingVoiceClipDiscardSeq += 1;
  bookSourceTestSeq += 1;
  bookSourceCatalogLoadSeq += 1;
  bookSourceCatalogRequests.clear();
  bookDownloadRunSeq += 1;
  invalidateWebnovelRequests();
  pendingReadingWrites.clear();
  allKnowledgeItemsSnapshot = [];
  lastObservedWallDate = resolveTodayLocalDate();
  datePinnedByExplicitArg = false;
  previousStudyQueueForUndo = null;
  skippedDueReviewIds = [];
  pendingCoverUriByBookId.clear();
  pendingCoverUriByTitle.clear();
  inFlightPrivateBookCoverLoads.clear();
  failedPrivateBookCoverKeys.clear();
  inFlightTurnGroundingByKey.clear();
  turnToolCitationsByTurnId.clear();
  latestToolCitationsForSession = null;
  voiceContextSyncSeq += 1;
  abortPendingVoiceConnect();
  abortActiveVoiceSessionSignal();
  abortAllInFlightCoachRequests();
  abortActiveBookDownload();
  activeHoldRecordingBinding = null;
  clearPendingVoiceClipOwner();
  pendingVoiceSettingsSync = Promise.resolve();
  latestHoldStartGen = 0;
  activeStartTransport = null;
  activeLiveTurnRole = null;
  if (pendingTurnAudioState) {
    const waiter = pendingTurnAudioState.resolveWaiter;
    pendingTurnAudioState = null;
    waiter();
  }
  stopVoiceDurationTimer();
  stopHoldRecordingTimer();
  cancelFullSessionReplayLoop();
  voiceTonePreviewSeq += 1;
  stopCleanSpeech();
  setRuntimeSpeechPreferences({
    localTtsVoiceId: null,
    ttsRate: DEFAULT_TTS_RATE,
    autoSpeakReplies: true,
  });
  resetLivePcmBuffers();
  pendingOutgoingAudioMeta = null;
  voicePersistQueue = Promise.resolve();
  activeVoiceHandle = null;
  voiceCaptureEnabledForSession = false;
  inFlightAppUpdateCheck = null;
  lastSessionAutoCheckMs = 0;
  lastSessionAutoErrorMs = 0;
  updateDownloadRunSeq += 1;
  if (activeUpdateDownloadController) {
    activeUpdateDownloadController.abort();
    activeUpdateDownloadController = null;
  }
  useAppStore.setState(createInitialDataState());
}
