import { IDBFactory } from 'fake-indexeddb';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createAppRuntime,
  resetAppRuntimeForTests,
  setAppRuntimeForTests,
} from '../../src/bootstrap';
import { IndexedDbRepository } from '../../src/infrastructure/database/indexedDbRepository';
import {
  createMemoryKeyValueStorage,
  LocalEndpointConfigStore,
  MemorySecretStore,
} from '../../src/infrastructure/storage/secretStore';
import {
  APP_AUTHOR,
  checkForGitHubUpdate,
  compareVersions,
  downloadAndInstallAndroidApk,
  formatByteSize,
  formatReleaseNotes,
  GITHUB_LATEST_RELEASE_API_URL,
  GITHUB_REPO_URL,
  isNewerVersion,
  isTrustedGitHubUrl,
  parseGitHubRelease,
  parseSemver,
  pickApkAsset,
  pickChecksumAsset,
  sanitizeApkFileName,
  type FileSystemDownloadAdapter,
  type ReleaseAssetInfo,
} from '../../src/platform/appUpdater';
import {
  resetAppStoreForTests,
  setAppPreferencesStorageForTests,
  useAppStore,
} from '../../src/state/useAppStore';

afterEach(async () => {
  setAppPreferencesStorageForTests(null);
  resetAppStoreForTests();
  await resetAppRuntimeForTests();
});

function makeReleasePayload(overrides: Record<string, unknown> = {}) {
  return {
    tag_name: 'v5.8.0',
    name: '晴语 5.8.0',
    body: '新增 GitHub 自动更新与安装包下载。',
    published_at: '2026-12-20T12:00:00Z',
    html_url: 'https://github.com/maobukeai/lumitalk/releases/tag/v5.8.0',
    draft: false,
    prerelease: false,
    assets: [
      {
        name: 'LumiTalk-5.8.0-debug.apk',
        browser_download_url:
          'https://github.com/maobukeai/lumitalk/releases/download/v5.8.0/LumiTalk-5.8.0-debug.apk',
        size: 50_000_000,
        content_type: 'application/vnd.android.package-archive',
      },
      {
        name: 'LumiTalk-5.8.0.apk',
        browser_download_url:
          'https://github.com/maobukeai/lumitalk/releases/download/v5.8.0/LumiTalk-5.8.0.apk',
        size: 68_500_000,
        content_type: 'application/vnd.android.package-archive',
      },
      {
        name: 'SHA256SUMS.txt',
        browser_download_url:
          'https://github.com/maobukeai/lumitalk/releases/download/v5.8.0/SHA256SUMS.txt',
        size: 256,
        content_type: 'text/plain',
      },
    ],
    ...overrides,
  };
}

function makeMockResponse(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

describe('appUpdater constants & semver helpers', () => {
  it('declares author as 猫步可爱 and points to the official GitHub repo', () => {
    expect(APP_AUTHOR).toBe('猫步可爱');
    expect(GITHUB_REPO_URL).toBe('https://github.com/maobukeai/lumitalk');
    expect(GITHUB_LATEST_RELEASE_API_URL).toBe(
      'https://api.github.com/repos/maobukeai/lumitalk/releases/latest'
    );
  });

  it('parses and compares semantic versions including v-prefix and prereleases', () => {
    expect(parseSemver('v5.7.10+build.1')).toEqual({
      major: 5,
      minor: 7,
      patch: 10,
      prerelease: [],
    });
    expect(parseSemver('invalid')).toBeNull();
    expect(compareVersions('5.7.10', '5.7.2')).toBe(1);
    expect(compareVersions('5.8.0', '5.8.0-beta.1')).toBe(1);
    expect(compareVersions('5.8.0-beta.2', '5.8.0-beta.10')).toBe(-1);
    expect(compareVersions('v5.7.0', '5.7.0')).toBe(0);
    expect(isNewerVersion('v5.8.0', '5.7.0')).toBe(true);
    expect(isNewerVersion('5.7.0', '5.7.0')).toBe(false);
    expect(isNewerVersion('5.6.9', '5.7.0')).toBe(false);
    expect(isNewerVersion('not-a-ver', '5.7.0')).toBe(false);
  });

  it('validates GitHub HTTPS URLs and sanitizes APK file names', () => {
    expect(isTrustedGitHubUrl('https://github.com/maobukeai/lumitalk')).toBe(true);
    expect(
      isTrustedGitHubUrl('https://objects.githubusercontent.com/file.apk')
    ).toBe(true);
    expect(isTrustedGitHubUrl('http://github.com/maobukeai/lumitalk')).toBe(false);
    expect(isTrustedGitHubUrl('https://evil.example.com/app.apk')).toBe(false);
    expect(sanitizeApkFileName('../../evil/LumiTalk 5.8.0.apk')).toBe(
      'LumiTalk_5.8.0.apk'
    );
    expect(formatByteSize(512)).toBe('512 B');
    expect(formatByteSize(2048)).toBe('2.0 KB');
    expect(formatByteSize(68_157_440)).toBe('65.0 MB');
  });

  it('cleans GitHub release Markdown into readable mobile notes', () => {
    expect(formatReleaseNotes('   ')).toContain('功能优化与问题修复');
    const formatted = formatReleaseNotes(
      '### 本次更新\r\n- **自动更新**：支持 `GitHub` 检查\r\n* 查看[发行说明](https://github.com/maobukeai/lumitalk)\n\n\n细节优化'
    );
    expect(formatted).toBe(
      '本次更新\n• 自动更新：支持 GitHub 检查\n• 查看发行说明\n\n细节优化'
    );
  });
});

describe('GitHub release parsing & asset selection', () => {
  function releaseAsset(name: string) {
    return { name, browser_download_url: `${GITHUB_REPO_URL}/releases/download/v5.9.0/${name}` };
  }

  it('selects the universal APK regardless of GitHub asset order', () => {
    const arm64 = releaseAsset('LumiTalk-5.9.0-arm64-v8a.apk');
    const universal = releaseAsset('LumiTalk-5.9.0-universal.apk');
    const bundle = releaseAsset('LumiTalk-5.9.0.aab');
    for (const assets of [[arm64, bundle, universal], [universal, bundle, arm64]]) {
      const release = parseGitHubRelease(makeReleasePayload({ tag_name: 'v5.9.0', assets }));
      expect(release?.apkAsset?.downloadUrl).toBe(universal.browser_download_url);
    }
  });

  it.each(['arm64-v8a', 'armeabi-v7a', 'x86', 'x86_64'])(
    'never assumes %s support when only a split APK is published',
    (abi) => {
      const split = releaseAsset(`LumiTalk-5.9.0-${abi}.apk`);
      const legacy = releaseAsset('LumiTalk-5.9.0.apk');
      expect(pickApkAsset([split])).toBeNull();
      expect(pickApkAsset([split, legacy])?.name).toBe(legacy.name);
    }
  );

  it('prefers the lightweight ABI-matched APK when device supportedAbis are provided, and falls back to universal otherwise', () => {
    const arm64 = releaseAsset('LumiTalk-5.10.1-arm64-v8a.apk');
    const universal = releaseAsset('LumiTalk-5.10.1-universal.apk');
    const unsignedArm64 = releaseAsset('LumiTalk-5.10.1-arm64-v8a-unsigned.apk');
    const assets = [universal, unsignedArm64, arm64];

    // 64-bit ARM device picks lightweight arm64-v8a (~34 MB) over universal (~101 MB)
    expect(pickApkAsset(assets, ['arm64-v8a', 'armeabi-v7a'])?.name).toBe(arm64.name);
    // 32-bit ARM device safely falls back to universal when no armeabi-v7a split exists
    expect(pickApkAsset(assets, ['armeabi-v7a'])?.name).toBe(universal.name);
    // x86_64 emulator safely falls back to universal
    expect(pickApkAsset(assets, ['x86_64', 'x86'])?.name).toBe(universal.name);
    // Unsigned split APK is never chosen even if ABI matches
    expect(pickApkAsset([unsignedArm64, universal], ['arm64-v8a'])?.name).toBe(universal.name);
    // parseGitHubRelease threads supportedAbis through cleanly
    const parsed = parseGitHubRelease(
      makeReleasePayload({ tag_name: 'v5.10.1', assets }),
      { supportedAbis: ['arm64-v8a'] }
    );
    expect(parsed?.apkAsset?.name).toBe(arm64.name);
  });

  it('picks universal release APK over debug APK and extracts checksum asset', () => {
    const payload = makeReleasePayload();
    const release = parseGitHubRelease(payload);
    expect(release).not.toBeNull();
    expect(release?.version).toBe('5.8.0');
    expect(release?.apkAsset?.name).toBe('LumiTalk-5.8.0.apk');
    expect(release?.checksumAsset?.name).toBe('SHA256SUMS.txt');

    expect(pickApkAsset(payload.assets)?.name).toBe('LumiTalk-5.8.0.apk');
    expect(pickChecksumAsset(payload.assets)?.name).toBe('SHA256SUMS.txt');
  });

  it('ignores draft releases, invalid tags, and untrusted asset URLs', () => {
    expect(parseGitHubRelease(makeReleasePayload({ draft: true }))).toBeNull();
    expect(parseGitHubRelease(makeReleasePayload({ tag_name: 'nightly' }))).toBeNull();

    const release = parseGitHubRelease(
      makeReleasePayload({
        html_url: 'https://evil.example.com/fake',
        assets: [
          {
            name: 'LumiTalk-5.8.0.apk',
            browser_download_url: 'https://evil.example.com/LumiTalk-5.8.0.apk',
            size: 123,
          },
        ],
      })
    );
    expect(release?.htmlUrl).toBe(
      'https://github.com/maobukeai/lumitalk/releases/latest'
    );
    expect(release?.apkAsset).toBeNull();
  });
});

describe('checkForGitHubUpdate', () => {
  it('reports available update when remote release is newer', async () => {
    const fetchMock = vi.fn(async () => makeMockResponse(200, makeReleasePayload()));
    const result = await checkForGitHubUpdate({
      currentVersion: '5.7.0',
      fetchImpl: fetchMock as unknown as typeof fetch,
      now: () => new Date('2026-12-20T10:00:00Z'),
    });
    expect(result.status).toBe('available');
    if (result.status === 'available') {
      expect(result.release.version).toBe('5.8.0');
      expect(result.release.apkAsset?.name).toBe('LumiTalk-5.8.0.apk');
      expect(result.checkedAt).toBe('2026-12-20T10:00:00.000Z');
    }
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect((init.headers as Record<string, string>).Accept).toBe(
      'application/vnd.github+json'
    );
  });

  it('reports up_to_date, 404 no_release, rate limit, and network errors cleanly', async () => {
    const sameRes = await checkForGitHubUpdate({
      currentVersion: '5.8.0',
      fetchImpl: (async () =>
        makeMockResponse(200, makeReleasePayload())) as unknown as typeof fetch,
    });
    expect(sameRes.status).toBe('up_to_date');

    const notFound = await checkForGitHubUpdate({
      currentVersion: '5.7.0',
      fetchImpl: (async () => makeMockResponse(404, {})) as unknown as typeof fetch,
    });
    expect(notFound.status).toBe('no_release');

    const rateLimited = await checkForGitHubUpdate({
      currentVersion: '5.7.0',
      fetchImpl: (async () => makeMockResponse(429, {})) as unknown as typeof fetch,
    });
    expect(rateLimited.status).toBe('error');
    if (rateLimited.status === 'error') {
      expect(rateLimited.rateLimited).toBe(true);
    }

    const netErr = await checkForGitHubUpdate({
      currentVersion: '5.7.0',
      fetchImpl: (async () => {
        throw new Error('offline');
      }) as unknown as typeof fetch,
    });
    expect(netErr.status).toBe('error');
  });
});

describe('downloadAndInstallAndroidApk', () => {
  const validAsset: ReleaseAssetInfo = {
    name: 'LumiTalk-5.8.0.apk',
    downloadUrl:
      'https://github.com/maobukeai/lumitalk/releases/download/v5.8.0/LumiTalk-5.8.0.apk',
    sizeBytes: 1000,
    contentType: 'application/vnd.android.package-archive',
  };

  it('reports progress and opens installer on success', async () => {
    const preview = vi.fn(async () => {});
    const adapter: FileSystemDownloadAdapter = {
      async downloadToCache({ onProgress }) {
        onProgress?.({ bytesWritten: 500, totalBytes: 1000 });
        onProgress?.({ bytesWritten: 1000, totalBytes: 1000 });
        return { uri: 'file:///cache/LumiTalk-5.8.0.apk', preview };
      },
    };
    const progressEvents: Array<number | null> = [];
    const res = await downloadAndInstallAndroidApk({
      asset: validAsset,
      fileSystemAdapter: adapter,
      onProgress: (p) => progressEvents.push(p.percent),
    });
    expect(res).toEqual({
      status: 'opened',
      fileUri: 'file:///cache/LumiTalk-5.8.0.apk',
      fileName: 'LumiTalk-5.8.0.apk',
    });
    expect(progressEvents).toEqual([50, 100]);
    expect(preview).toHaveBeenCalledWith({
      mimeType: 'application/vnd.android.package-archive',
    });
  });

  it('returns fallback status when installer preview fails, cancelled on abort, error on untrusted URL', async () => {
    const openFailAdapter: FileSystemDownloadAdapter = {
      async downloadToCache() {
        return {
          uri: 'file:///cache/LumiTalk-5.8.0.apk',
          preview: async () => {
            throw new Error('no handler');
          },
        };
      },
    };
    const fallback = await downloadAndInstallAndroidApk({
      asset: validAsset,
      fileSystemAdapter: openFailAdapter,
    });
    expect(fallback.status).toBe('downloaded_open_failed');

    const ctrl = new AbortController();
    ctrl.abort();
    const cancelAdapter: FileSystemDownloadAdapter = {
      async downloadToCache() {
        const err = new Error('aborted');
        err.name = 'AbortError';
        throw err;
      },
    };
    const cancelled = await downloadAndInstallAndroidApk({
      asset: validAsset,
      signal: ctrl.signal,
      fileSystemAdapter: cancelAdapter,
    });
    expect(cancelled.status).toBe('cancelled');

    const blocked = await downloadAndInstallAndroidApk({
      asset: {
        ...validAsset,
        downloadUrl: 'https://evil.example.com/LumiTalk-5.8.0.apk',
      },
    });
    expect(blocked.status).toBe('error');
  });
});

describe('useAppStore update workflow & persistence', () => {
  async function setupStore() {
    const storage = createMemoryKeyValueStorage();
    const runtime = createAppRuntime({
      platform: 'web',
      requireConnectedAI: true,
      repository: new IndexedDbRepository({
        indexedDB: new IDBFactory(),
        dbName: `updater-${Math.random().toString(36).slice(2)}`,
      }),
      endpointConfigStore: new LocalEndpointConfigStore({ storage }),
      secretStore: new MemorySecretStore(),
      defaultBookSource: null,
    });
    setAppRuntimeForTests(runtime);
    setAppPreferencesStorageForTests(storage);
    await useAppStore.getState().bootstrap();
    return { storage, runtime };
  }

  it('auto-prompts for new version, suppresses ignored version on auto check, re-prompts manually or on higher version, and preserves prefs on resetLearningData', async () => {
    await setupStore();
    const getState = useAppStore.getState;

    const v580Fetch = (async () =>
      makeMockResponse(200, makeReleasePayload())) as unknown as typeof fetch;

    // 1. 自动检查发现 v5.8.0，自动弹窗
    await getState().checkForAppUpdate({
      manual: false,
      currentVersionOverride: '5.7.0',
      fetchImpl: v580Fetch,
    });
    expect(getState().updateCheckStatus).toBe('available');
    expect(getState().updatePromptVisible).toBe(true);
    expect(getState().updateRelease?.version).toBe('5.8.0');

    // 2. 忽略 v5.8.0 并关闭弹窗
    await getState().dismissUpdatePrompt(true);
    expect(getState().updatePromptVisible).toBe(false);
    expect(getState().ignoredUpdateVersion).toBe('5.8.0');

    // 3. 重新 bootstrap 验证持久化，且清除学习记录不清除更新偏好
    await getState().setAutoCheckUpdates(false);
    expect(await getState().resetLearningData()).toBe('cleared');
    resetAppStoreForTests();
    await getState().bootstrap();
    expect(getState().ignoredUpdateVersion).toBe('5.8.0');
    expect(getState().autoCheckUpdates).toBe(false);

    // 4. 开启自动检查后，同一被忽略版本不会自动弹窗，但手动检查会弹出
    await getState().setAutoCheckUpdates(true);
    await getState().checkForAppUpdate({
      manual: false,
      currentVersionOverride: '5.7.0',
      fetchImpl: v580Fetch,
    });
    expect(getState().updatePromptVisible).toBe(false);

    await getState().checkForAppUpdate({
      manual: true,
      currentVersionOverride: '5.7.0',
      fetchImpl: v580Fetch,
    });
    expect(getState().updatePromptVisible).toBe(true);

    // 5. 关闭弹窗，更高版本 v5.9.0 自动检查重新弹窗
    await getState().dismissUpdatePrompt(false);
    resetAppStoreForTests();
    await getState().bootstrap();
    await getState().checkForAppUpdate({
      manual: false,
      currentVersionOverride: '5.7.0',
      fetchImpl: (async () =>
        makeMockResponse(
          200,
          makeReleasePayload({ tag_name: 'v5.9.0', name: '晴语 5.9.0' })
        )) as unknown as typeof fetch,
    });
    expect(getState().updatePromptVisible).toBe(true);
    expect(getState().updateRelease?.version).toBe('5.9.0');
  });

  it('does not interrupt an active voice call with an automatic update prompt', async () => {
    await setupStore();
    useAppStore.setState({ activeVoiceSessionId: 'active-call-1' });
    await useAppStore.getState().checkForAppUpdate({
      manual: false,
      currentVersionOverride: '5.7.0',
      fetchImpl: (async () =>
        makeMockResponse(200, makeReleasePayload())) as unknown as typeof fetch,
    });
    expect(useAppStore.getState().updateCheckStatus).toBe('available');
    expect(useAppStore.getState().updatePromptVisible).toBe(false);
  });

  it('downloads and opens Android APK through startUpdateDownload with progress updates', async () => {
    await setupStore();
    useAppStore.setState({
      updateCheckStatus: 'available',
      updateRelease: parseGitHubRelease(makeReleasePayload()),
    });
    const preview = vi.fn(async () => {});
    const adapter: FileSystemDownloadAdapter = {
      async downloadToCache({ onProgress }) {
        onProgress?.({ bytesWritten: 34_250_000, totalBytes: 68_500_000 });
        return { uri: 'file:///cache/LumiTalk-5.8.0.apk', preview };
      },
    };
    await useAppStore.getState().startUpdateDownload({
      platformOverride: 'android',
      fileSystemAdapter: adapter,
    });
    expect(useAppStore.getState().updateDownloadStatus).toBe('downloaded');
    expect(useAppStore.getState().updateDownloadedFileName).toBe(
      'LumiTalk-5.8.0.apk'
    );
    expect(preview).toHaveBeenCalledTimes(1);
  });
});
