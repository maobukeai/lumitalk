import { IDBFactory } from 'fake-indexeddb';
import { afterEach, expect, it, vi } from 'vitest';
import { createAppRuntime, resetAppRuntimeForTests, setAppRuntimeForTests } from '../../src/bootstrap';
import { narrationLabel, narrationRecovery } from '../../src/components/reader/narrationSession';
import { OPENAI_REALTIME_PROVIDER_ID } from '../../src/domain/types';
import { IndexedDbRepository } from '../../src/infrastructure/database/indexedDbRepository';
import {
  createMemoryKeyValueStorage, DEFAULT_CALL_AUDIO_KEY, LocalEndpointConfigStore, MemorySecretStore,
} from '../../src/infrastructure/storage/secretStore';
import {
  WebAudioBridge, type WebAudioContextLike, type WebMediaStreamLike, type WebScriptProcessorLike,
} from '../../src/infrastructure/voice/webAudioBridge';
import { createBookReaderTtsController } from '../../src/platform/bookReaderTts';
import { resetAppStoreForTests, setAppPreferencesStorageForTests, useAppStore } from '../../src/state/useAppStore';
import { seedSampleKnowledgeItems } from '../helpers/sampleBooks';

const state = useAppStore.getState;

afterEach(async () => {
  vi.restoreAllMocks();
  setAppPreferencesStorageForTests(null);
  resetAppStoreForTests();
  await resetAppRuntimeForTests();
  vi.unstubAllGlobals();
});

it('旧版录音选择在修改语速后保留，跨实例写入及重启不改变关闭状态', async () => {
  const storage = createMemoryKeyValueStorage();
  await storage.setItem('lumitalk.v2.voice_preferences', JSON.stringify({ channel: 'auto', saveCallAudio: false }));
  const first = new LocalEndpointConfigStore({ storage });
  const second = new LocalEndpointConfigStore({ storage });
  expect((await first.patchVoicePreferences({ ttsRate: 1.1 })).saveCallAudio).toBe(false);
  await first.patchVoicePreferences({ saveCallAudio: true });
  await Promise.all([
    first.patchVoicePreferences({ saveCallAudio: false, autoSpeakReplies: false }),
    second.patchVoicePreferences({ autoMatchRoleVoice: true }),
  ]);
  const reopened = new LocalEndpointConfigStore({ storage });
  expect(await reopened.getVoicePreferences()).toMatchObject({
    saveCallAudio: false, ttsRate: 1.1, autoSpeakReplies: false, autoMatchRoleVoice: true,
  });
});

it('原声开关损坏或暂时不可读时，即使旧数据为 true 也暂停留存', async () => {
  const storage = createMemoryKeyValueStorage();
  await storage.setItem('lumitalk.v2.voice_preferences', JSON.stringify({ channel: 'auto', saveCallAudio: true }));
  await storage.setItem(DEFAULT_CALL_AUDIO_KEY, 'invalid');
  const prefs = new LocalEndpointConfigStore({ storage });
  expect((await prefs.getVoicePreferences()).saveCallAudio).toBe(false);
  const original = storage.getItem.bind(storage);
  vi.spyOn(storage, 'getItem').mockImplementation(key => {
    if (key === DEFAULT_CALL_AUDIO_KEY) throw new Error('read failed');
    return original(key);
  });
  expect((await prefs.getVoicePreferences()).saveCallAudio).toBe(false);
});

it.each(['live_realtime', 'tts_stream'] as const)('OpenAI %s 朗读中断时保留服务商和断点', engine => {
  const session = { providerId: OPENAI_REALTIME_PROVIDER_ID, engine, scope: 'paragraph' as const };
  const reader = createBookReaderTtsController({
    backend: {
      isAvailable: () => true, stop: vi.fn(),
      speak: (_text, callbacks) => callbacks.onError('网络已中断'),
    },
  });
  const onFailure = vi.fn((message: string) => narrationRecovery(session, message, reader.getSnapshot().currentIndex));
  reader.startParagraphs(['第一段', '第二段', '第三段'], { startIndex: 1, onError: onFailure });
  expect(narrationLabel(session, false)).toBe('OpenAI 朗读');
  expect(narrationLabel(session, true)).toContain('OpenAI');
  expect(onFailure).toHaveReturnedWith({
    openAI: true, title: 'OpenAI 朗读已暂停', index: 1, detail: expect.stringContaining('第 2 段'),
  });
  expect(narrationRecovery({ ...session, providerId: 'gemini-live' }, '已断开', 2).openAI).toBe(false);
  reader.dispose();
});

async function open(getUserMedia: () => Promise<WebMediaStreamLike>) {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Network disabled')));
  const storage = createMemoryKeyValueStorage();
  const processor: WebScriptProcessorLike = { onaudioprocess: null, connect: vi.fn(), disconnect: vi.fn() };
  const audioBridge = new WebAudioBridge({
    microphone: {
      getUserMedia,
      audioContextFactory: () => ({
        state: 'running', sampleRate: 16000, destination: {}, close: vi.fn(),
        createMediaStreamSource: () => ({ connect: vi.fn(), disconnect: vi.fn() }),
        createScriptProcessor: () => processor,
      } as unknown as WebAudioContextLike),
    },
  });
  const runtime = createAppRuntime({
    platform: 'web', requireConnectedAI: true, audioBridge,
    repository: new IndexedDbRepository({ indexedDB: new IDBFactory(), dbName: 'voice-regression' }),
    endpointConfigStore: new LocalEndpointConfigStore({ storage }),
    secretStore: new MemorySecretStore(), defaultBookSource: null,
  });
  setAppRuntimeForTests(runtime);
  setAppPreferencesStorageForTests(storage);
  await state().bootstrap();
  const start = vi.spyOn(runtime.services.voice, 'startVoiceCoachSession')
    .mockRejectedValue(new Error('simulated provider failure'));
  const dial = (enableMicrophone = true) => state().startVoiceSession({
    enableMicrophone, voiceMode: 'free_talk', transport: 'gemini_live',
  });
  return { runtime, start, dial, audioBridge, processor };
}

it('浏览器拒绝麦克风时不启用在线服务，改用键盘则无需再申请麦克风', async () => {
  const acquire = vi.fn().mockRejectedValue(new Error('NotAllowedError'));
  const { start, dial } = await open(acquire);
  await dial();
  expect(start).not.toHaveBeenCalled();
  expect(state().voiceErrorMessage).toContain('麦克风');
  await dial(false);
  expect(acquire).toHaveBeenCalledTimes(1);
  expect(start).toHaveBeenCalledTimes(1);
});

it('无有效音轨时不拨号，已取得的轨道会停止', async () => {
  const stop = vi.fn();
  const { start, dial } = await open(async () => ({ getTracks: () => [{ readyState: 'ended', stop }] }));
  await dial();
  expect(start).not.toHaveBeenCalled();
  expect(stop).toHaveBeenCalledTimes(1);
});

it('在线握手失败时立即释放预检音轨', async () => {
  const stop = vi.fn();
  const { start, dial, audioBridge } = await open(async () => ({ getTracks: () => [{ stop }] }));
  await dial();
  expect(start).toHaveBeenCalledTimes(1);
  expect(audioBridge.microphone.isActive).toBe(false);
  expect(stop).toHaveBeenCalledTimes(1);
});

it('取消待授权通话时不等待浏览器弹窗，迟到音轨立即释放', async () => {
  const stop = vi.fn();
  let grant!: (stream: WebMediaStreamLike) => void;
  const permission = new Promise<WebMediaStreamLike>(resolve => { grant = resolve; });
  const acquire = vi.fn(() => permission);
  const { start, dial } = await open(acquire);
  const calling = dial();
  await vi.waitFor(() => expect(acquire).toHaveBeenCalledTimes(1));
  await state().stopVoiceCaptureOnLeave();
  await calling;
  grant({ getTracks: () => [{ stop }] });
  await vi.waitFor(() => expect(stop).toHaveBeenCalledTimes(1));
  expect(start).not.toHaveBeenCalled();
  expect(state().voiceStatus).toBe('idle');
});

it('预检只申请一次音轨，握手前不转发，接管后可正常传输音频', async () => {
  const stop = vi.fn();
  const acquire = vi.fn(async () => ({ getTracks: () => [{ stop }] }));
  const { audioBridge, processor } = await open(acquire);
  const forward = vi.fn();
  const input = await audioBridge.prepareLiveCapture(new AbortController().signal);
  const sample = () => processor.onaudioprocess?.({ inputBuffer: { getChannelData: () => new Float32Array(320).fill(0.5) } });
  sample();
  expect(forward).not.toHaveBeenCalled();
  const handle = input.activate(forward);
  await input.release();
  expect(stop).not.toHaveBeenCalled();
  sample();
  expect(forward).toHaveBeenCalledTimes(1);
  expect(acquire).toHaveBeenCalledTimes(1);
  await handle.stop();
  expect(stop).toHaveBeenCalledTimes(1);
});

it('同一章再次生成时取消旧请求，撤回权限时也取消生成', async () => {
  const { runtime } = await open(vi.fn());
  await seedSampleKnowledgeItems(runtime.repository);
  await state().refreshAll();
  const book = state().bookShelf[0]!;
  const chapter = book.chapters[0]!;
  const cardId = chapter.cards[0]!.id;
  await state().selectDialogueBookTarget({
    bookId: book.id, bookTitle: book.title, chapterId: chapter.chapterId,
    chapterTitle: chapter.chapterTitle, cardId,
  }, 'section_only');
  const source = state().activeDialogueScenario;
  const service = vi.spyOn(runtime.services.knowledge, 'generateChapterScenarios')
    .mockImplementation(({ signal }) => new Promise((_, reject) => {
      signal!.addEventListener('abort', () => reject(new Error('cancelled')), { once: true });
    }));
  const old = state().generateChapterScenarios({ force: true });
  const newer = state().generateChapterScenarios({ force: true });
  expect(service.mock.calls[0]![0].signal?.aborted).toBe(true);
  await old;
  expect(state().generatingChapterScenarios).toBe(true);
  await state().setKnowledgeLocalOnly(cardId, true);
  expect(service.mock.calls[1]![0].signal?.aborted).toBe(true);
  await newer;
  expect(state().generatingChapterScenarios).toBe(false);
  expect(state().activeDialogueScenario).toEqual(source);
});
