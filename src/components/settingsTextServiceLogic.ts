export function getTextProviderShortLabel(id: string, name: string): string {
  if (id === 'gemini-live') return 'Gemini';
  return name.trim() || id;
}

export function getTextProviderAccentColor(id: string): string {
  switch (id) {
    case 'gemini-live':
      return '#4285F4';
    case 'deepseek':
      return '#4D6BFE';
    case 'qwen':
      return '#6366F1';
    case 'siliconflow':
      return '#8B5CF6';
    case 'zhipu':
      return '#2563EB';
    case 'openai':
      return '#10A37F';
    case 'ollama':
    case 'custom':
    default:
      return '#C26728';
  }
}

export function isCustomTextProvider(id: string): boolean {
  return id === 'ollama' || id === 'custom';
}

function normalizeUrlCompare(raw?: string | null): string {
  return (raw ?? '')
    .trim()
    .replace(/\/+$/u, '')
    .toLowerCase();
}

export function extractEndpointHostDisplay(
  baseUrl?: string | null,
  fallbackUrl?: string | null
): string {
  const candidate = (baseUrl ?? '').trim() || (fallbackUrl ?? '').trim();
  if (!candidate) return '未填写接口地址';
  const stripped = candidate
    .replace(/^https?:\/\//iu, '')
    .replace(/\/+$/u, '');
  return stripped || candidate;
}

export function shouldAutoExpandTextAdvanced(input: {
  providerId: string;
  baseUrl?: string | null;
  templateBaseUrl?: string | null;
}): boolean {
  if (isCustomTextProvider(input.providerId)) return true;
  const current = normalizeUrlCompare(input.baseUrl);
  const template = normalizeUrlCompare(input.templateBaseUrl);
  if (current && template && current !== template) {
    return true;
  }
  return false;
}

export function getApiKeyPlaceholder(input: {
  requiresApiKey: boolean;
  canReuseTextKey: boolean;
  providerLabel: string;
}): string {
  if (!input.requiresApiKey) return '本地免密端点可留空';
  if (input.canReuseTextKey) return '留空可沿用当前已保存密钥';
  const label = input.providerLabel.trim();
  return label ? `粘贴 ${label} API 密钥` : '粘贴该服务的 API 密钥';
}
