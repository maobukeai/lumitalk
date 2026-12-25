import { describe, expect, it } from 'vitest';
import {
  extractEndpointHostDisplay,
  getApiKeyPlaceholder,
  getTextProviderAccentColor,
  getTextProviderShortLabel,
  isCustomTextProvider,
  shouldAutoExpandTextAdvanced,
} from '../../src/components/settingsTextServiceLogic';

describe('settingsTextServiceLogic 方案 A 文字服务极速连接台纯逻辑', () => {
  it('正确映射 7 家服务商简称、品牌色与自定义/本地端点判定', () => {
    expect(getTextProviderShortLabel('gemini-live', 'Google Gemini Live')).toBe('Gemini');
    expect(getTextProviderShortLabel('deepseek', 'DeepSeek')).toBe('DeepSeek');
    expect(getTextProviderAccentColor('gemini-live')).toBe('#4285F4');
    expect(getTextProviderAccentColor('openai')).toBe('#10A37F');
    expect(getTextProviderAccentColor('ollama')).toBe('#C26728');

    expect(isCustomTextProvider('ollama')).toBe(true);
    expect(isCustomTextProvider('custom')).toBe(true);
    expect(isCustomTextProvider('deepseek')).toBe(false);
  });

  it('清洗接口主机名、自动判定高级地址展开并生成对应密钥占位提示', () => {
    expect(
      extractEndpointHostDisplay('https://generativelanguage.googleapis.com/')
    ).toBe('generativelanguage.googleapis.com');
    expect(
      extractEndpointHostDisplay('', 'http://localhost:11434/v1/')
    ).toBe('localhost:11434/v1');
    expect(extractEndpointHostDisplay('', '')).toBe('未填写接口地址');

    expect(
      shouldAutoExpandTextAdvanced({
        providerId: 'gemini-live',
        baseUrl: 'https://generativelanguage.googleapis.com',
        templateBaseUrl: 'https://generativelanguage.googleapis.com/',
      })
    ).toBe(false);
    expect(
      shouldAutoExpandTextAdvanced({
        providerId: 'gemini-live',
        baseUrl: 'https://my-proxy.example.com/v1',
        templateBaseUrl: 'https://generativelanguage.googleapis.com',
      })
    ).toBe(true);
    expect(
      shouldAutoExpandTextAdvanced({
        providerId: 'ollama',
        baseUrl: 'http://localhost:11434/v1',
        templateBaseUrl: 'http://localhost:11434/v1',
      })
    ).toBe(true);

    expect(
      getApiKeyPlaceholder({
        requiresApiKey: false,
        canReuseTextKey: false,
        providerLabel: '自定义 / Ollama',
      })
    ).toBe('本地免密端点可留空');
    expect(
      getApiKeyPlaceholder({
        requiresApiKey: true,
        canReuseTextKey: true,
        providerLabel: 'Gemini',
      })
    ).toBe('留空可沿用当前已保存密钥');
    expect(
      getApiKeyPlaceholder({
        requiresApiKey: true,
        canReuseTextKey: false,
        providerLabel: 'DeepSeek',
      })
    ).toBe('粘贴 DeepSeek API 密钥');
  });
});
