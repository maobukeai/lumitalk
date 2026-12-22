import { AI_PROVIDER_TEMPLATE_MAP } from '../content/coachPresets';
import { isGoogleVoiceEndpoint } from '../domain/serviceAddress';
import type { EndpointConfig } from '../domain/types';
import type { EndpointConfigStore, SecretStore } from '../ports/secretStore';
import type { SettingsUseCases, SaveVoiceEndpointConfigInput } from './settingsUseCases';

const google = AI_PROVIDER_TEMPLATE_MAP['gemini-live']!;
export class GoogleSetupError extends Error {}

type Options = {
  choice: 'voice' | 'text' | 'both';
  credential: { key: string } | { useSavedVoice: true };
  text: EndpointConfig | null;
  voice: EndpointConfig | null;
  signal: AbortSignal;
};
type Access = {
  endpointConfigStore: Pick<EndpointConfigStore, 'getActiveVoiceEndpoint' | 'getActiveEndpoint'>;
  secretStore: Pick<SecretStore, 'getApiKey'>;
  checkLive: (key: string, signal: AbortSignal) => Promise<void>;
  testText: SettingsUseCases['testEndpointConnection'];
  saveText: SettingsUseCases['saveEndpointAndKey'];
  saveVoice: (input: SaveVoiceEndpointConfigInput) => Promise<unknown>;
  onStep: (step: 'voice' | 'text' | 'saving') => void;
};

function sameVersion(a: EndpointConfig | null, b: EndpointConfig | null) {
  return a?.id === b?.id && a?.updatedAt === b?.updatedAt && a?.baseUrl === b?.baseUrl &&
    a?.wsBaseUrl === b?.wsBaseUrl && a?.providerId === b?.providerId && a?.model === b?.model;
}

/** Never route a relay key into a Google probe. Only reuse a saved direct key
 * on an explicit request, without passing it through form state. */
export async function configureGoogle(options: Options, access: Access) {
  const { choice, credential, signal, text, voice } = options;
  const checkContext = async () => {
    if (signal.aborted) throw new GoogleSetupError('已取消验证。');
    const [currentVoice, currentText] = await Promise.all([
      access.endpointConfigStore.getActiveVoiceEndpoint(), access.endpointConfigStore.getActiveEndpoint(),
    ]);
    if (!sameVersion(voice, currentVoice) || !sameVersion(text, currentText)) {
      throw new GoogleSetupError('服务已发生变化，请重新打开连接设置。');
    }
    if (signal.aborted) throw new GoogleSetupError('已取消验证。');
  };
  let key: string;
  if ('useSavedVoice' in credential) {
    if (choice !== 'text' || !isGoogleVoiceEndpoint(voice)) {
      throw new GoogleSetupError('仅可使用直接连接 Google 的语音密钥。');
    }
    await checkContext();
    key = (await access.secretStore.getApiKey(voice.id))?.trim() ?? '';
  } else key = credential.key.trim();
  if (key.length < 16 || /\s/.test(key)) {
    throw new GoogleSetupError('请粘贴完整的 Google API 密钥，检查是否有多余空格。');
  }
  await checkContext();
  if (choice !== 'text') {
    access.onStep('voice');
    await access.checkLive(key, signal);
    await checkContext();
  }
  const input = {
    providerId: google.id, baseUrl: google.baseUrl,
    model: google.model, requiresApiKey: true, apiKey: key,
  };
  if (choice !== 'voice') {
    access.onStep('text');
    const result = await access.testText({ ...input, signal, timeoutMs: 15_000 });
    await checkContext();
    if (!result.ok) {
      const advice = result.errorCode === 'RATE_LIMITED' ? '文字额度不足或请求频繁，请稍后再试。'
        : result.errorCode === 'UNAUTHORIZED' ? '文字服务未通过验证，请检查密钥和模型权限。'
        : result.errorCode === 'TIMEOUT' ? '文字连接超时，请稍后重试。'
        : '未收到文字模型的有效回复，请检查网络和模型权限。';
      throw new GoogleSetupError(advice + (choice === 'both'
        ? '语音验证已通过。关闭文字选项后可单独连接语音。' : ''));
    }
  }
  access.onStep('saving');
  // Split legacy shared endpoint IDs even when the user chooses a single channel.
  const shared = voice?.id === text?.id;
  try {
    if (choice !== 'text') {
      await access.saveVoice({
        ...input, id: !shared && voice?.providerId === google.id ? voice.id : undefined,
        name: 'Gemini Live', capabilities: [...google.capabilities],
        wsBaseUrl: google.wsBaseUrl, model: google.voiceModel,
        targetChannel: 'gemini_live', alsoActivateForText: false,
      });
    }
    if (choice !== 'voice') {
      await access.saveText({
        ...input, id: shared && choice === 'text' ? undefined : text?.id,
        name: 'Gemini', isActive: true, capabilities: ['text'],
      });
    }
  } catch {
    throw new GoogleSetupError('服务已连通，设置未完全保存。请在高级设置里检查连接。');
  }
}
