const memMap = new Map<string, string>();

type PostFn = (msg: Record<string, unknown>) => void;
let postToHost: PostFn | null = null;

export function attachStorageBridge(post: PostFn): void {
  postToHost = post;
}

export function seedWebViewStorage(entries: Record<string, string | null | undefined>): void {
  for (const [key, val] of Object.entries(entries)) {
    if (typeof val === 'string') {
      memMap.set(key, val);
    } else if (val === null) {
      memMap.delete(key);
    }
  }
}

const memoryStorageBridge = {
  getItem(key: string): string | null {
    return memMap.has(key) ? memMap.get(key)! : null;
  },
  setItem(key: string, value: string): void {
    const str = String(value);
    memMap.set(key, str);
    postToHost?.({ type: 'storageSet', key, value: str });
  },
  removeItem(key: string): void {
    memMap.delete(key);
    postToHost?.({ type: 'storageRemove', key });
  },
  clear(): void {
    memMap.clear();
  },
  key(index: number): string | null {
    return Array.from(memMap.keys())[index] ?? null;
  },
  get length(): number {
    return memMap.size;
  },
};

export function getNativePrefsStorage() {
  return memoryStorageBridge;
}

export function installWebViewLocalStorageShim(): void {
  try {
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get: () => memoryStorageBridge,
    });
  } catch {
    // Fallback if non-configurable; readerVisualPrefs still imports getNativePrefsStorage shim
  }
}
