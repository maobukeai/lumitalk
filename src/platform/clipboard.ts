import { setStringAsync } from 'expo-clipboard';

/** Called from an explicit copy gesture. Never read or log the device clipboard. */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text.trim()) return false;
  try {
    return await setStringAsync(text, { android: { isSensitive: true } });
  } catch {
    return false;
  }
}
