/** Voice, narration and chat use separate APIs and model names. */
export const GOOGLE_CHAT_MODEL = 'gemini-3.5-flash-lite';
export const GOOGLE_LIVE_MODEL = 'gemini-4-live';
export const GOOGLE_NARRATION_MODEL = 'gemini-3.1-flash-tts-preview';
export const GOOGLE_NARRATION_STREAM_MODEL = 'gemini-3.8-flash-lite-tts';
export const GOOGLE_NARRATION_FALLBACK_MODELS = [
  'gemini-3.8-flash-lite-tts',
  'gemini-3.1-flash-tts-preview',
  'gemini-3.8-flash-tts',
] as const;
