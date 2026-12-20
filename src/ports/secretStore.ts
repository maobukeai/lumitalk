/**
 * 晴语（LumiTalk）v2.0 凭证隔离与非敏感端点配置端口
 *
 * 安全边界：
 * - SecretStore 仅在原生端写入系统安全存储（expo-secure-store），Web 端仅存进程内存；
 * - API Key 严禁进入 11 张业务表、EndpointConfigStore、日志或备份文件。
 */

import type { EndpointConfig, VoicePreferences } from '../domain/types';

export interface SecretStore {
  getApiKey(endpointId: string): Promise<string | null>;
  setApiKey(endpointId: string, apiKey: string): Promise<void>;
  deleteApiKey(endpointId: string): Promise<void>;
  hasApiKey(endpointId: string): Promise<boolean>;
  clearAll?(): Promise<void>;
}

export interface EndpointConfigStore {
  listEndpoints(): Promise<EndpointConfig[]>;
  getEndpoint(endpointId: string): Promise<EndpointConfig | null>;
  getActiveEndpoint(): Promise<EndpointConfig | null>;
  saveEndpoint(config: EndpointConfig): Promise<void>;
  setActiveEndpoint(endpointId: string): Promise<void>;
  deleteEndpoint(endpointId: string): Promise<void>;

  /** 独立语音端点读写（严禁默认复用非 Gemini 文字端点） */
  getActiveVoiceEndpoint(): Promise<EndpointConfig | null>;
  setActiveVoiceEndpoint(endpointId: string | null): Promise<void>;

  /** 按 YYYY-MM-DD 记录每日推荐过的新知 ID，用于近 3 天去重 */
  getRecentRecommendedHistory(): Promise<Record<string, string[]>>;
  saveRecentRecommendedHistory(history: Record<string, string[]>): Promise<void>;

  getVoicePreferences(): Promise<VoicePreferences>;
  saveVoicePreferences(prefs: VoicePreferences): Promise<void>;
}
