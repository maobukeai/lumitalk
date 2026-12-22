/**
 * 晴语（LumiTalk）v2.0 语音优先引擎端口定义
 * 严格对齐设计规格说明书 v2.0 第 6.1 节，统一适配：
 * - gemini_live   (Web & 原生 Dev Build 实时 WebSocket PCM 双向流)
 * - openai_realtime (Android 实时 WebSocket PCM 双向流)
 * - turn_audio    (Expo Go 调试期分段音频理解 + TTS)
 * - device_speech (无网 / 无 Key 零成本系统原生语音)
 */

import type { VoiceAudioMimeType, VoiceTransport } from '../domain/types';

export type VoiceToolName = 'search_knowledge_base' | 'update_mastery';

export interface VoiceToolCall {
  id: string;
  name: VoiceToolName;
  args: Record<string, unknown>;
}

export interface VoiceToolDeclaration {
  name: VoiceToolName;
  description: string;
  parameters: Record<string, unknown>;
}

export interface VoiceError {
  code: string;
  message: string;
}

export interface VoiceConnectConfig {
  systemInstruction: string;
  tools: unknown[];
  /** 可返回 false 表示这一帧未送入播放队列。 */
  onAudioOut: (pcm24Base64: string, responseId?: string) => unknown;
  /** 正在生成的字幕，只供当前通话显示，不作为已完成的回合。 */
  onCaption?: (role: 'user' | 'assistant', text: string) => void;
  /** typed 只标明键盘发送的回显。服务端转写不能与键盘回显共享录音。 */
  onTranscript: (role: 'user' | 'assistant', text: string, source?: 'typed', responseId?: string) => void;
  /** Frames confirmed by the native output for this reply's original-audio archive. */
  onAssistantPlayback?: (responseId: string, playedFrames: number, interrupted: boolean) => void;
  onToolCall: (call: VoiceToolCall) => void;
  onError: (err: VoiceError) => void;
  onTurnComplete?: () => void;
  onInterrupted?: () => void;
  onDisconnect?: (reason?: string) => void;
  signal?: AbortSignal;
  beforeSendSetup?: () => Promise<boolean> | boolean;
  beforeFollowUpRequest?: () => Promise<boolean> | boolean;
}

export interface VoiceSessionHandle {
  readonly transport: VoiceTransport;
  sendAudioChunk(audioBase64: string, mimeType?: VoiceAudioMimeType): void;
  sendToolResponse(callId: string, name: string, result: unknown): void;
  /** 在线/离线手输文字真正发给当前会话 */
  sendTextTurn?(text: string): Promise<void> | void;
  /** 请求对方先开口，不伪造用户的发言或转写。 */
  greet?(resume?: { lastUserLine?: string }): void;
  /** VAD 通道静音时向服务端明确结束当前音频流。 */
  endAudioStream?(): void;
  /** TurnAudio 按整段发言提交，而非每音频块发一次请求 */
  commitUtterance?(): Promise<void> | void;
  /** 切换文档后即时刷新模型上下文 */
  updateContext?(systemInstruction: string): Promise<void> | void;
  /** 将已缓存但尚未 turnComplete 的流式转写立即刷出，避免中途结束复盘时丢失部分回复 */
  flushPending?(): void;
  interrupt(): void;
  close(): Promise<void>;
}

export interface VoiceProvider {
  readonly transport: VoiceTransport;
  connect(config: VoiceConnectConfig): Promise<VoiceSessionHandle>;
}
