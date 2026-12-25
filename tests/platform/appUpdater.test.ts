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
  buildAcceleratedDownloadCandidates,
  checkForGitHubUpdate,
  clearUpdateApiCacheForTests,
  compareVersions,
  downloadAndInstallAndroidApk,
  extractReleaseNotesFromHtml,
  formatByteSize,
  formatReleaseNotes,
  getApkVariantInfo,
  getReleaseAssetForPlatform,
  GITHUB_LATEST_MANIFEST_URL,
  GITHUB_LATEST_RELEASE_API_URL,
  GITHUB_REPO_URL,
  isNewerVersion,
  isTrustedGitHubUrl,
  parseGitHubRelease,
  parseSemver,
  pickApkAsset,
  pickChecksumAsset,
  pickWindowsInstallerAsset,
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
  clearUpdateApiCacheForTests();
  vi.unstubAllGlobals();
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
  it('prefers static latest.json manifest to avoid GitHub API rate limits and parses asset digests', async () => {
    const manifestPayload = makeReleasePayload({
      assets: [
        {
          name: 'LumiTalk-5.8.0.apk',
          browser_download_url:
            'https://github.com/maobukeai/lumitalk/releases/download/v5.8.0/LumiTalk-5.8.0.apk',
          size: 68_500_000,
          content_type: 'application/vnd.android.package-archive',
          digest: `sha256:${'a'.repeat(64)}`,
        },
      ],
    });
    const fetchMock = vi.fn(async (url: string) => {
      if (url === GITHUB_LATEST_MANIFEST_URL) {
        return makeMockResponse(200, manifestPayload);
      }
      throw new Error(`Unexpected API call: ${url}`);
    });
    const result = await checkForGitHubUpdate({
      currentVersion: '5.7.0',
      fetchImpl: fetchMock as unknown as typeof fetch,
      now: () => new Date('2026-12-20T10:00:00Z'),
    });
    expect(result.status).toBe('available');
    if (result.status === 'available') {
      expect(result.release.version).toBe('5.8.0');
      expect(result.release.apkAsset?.name).toBe('LumiTalk-5.8.0.apk');
      expect(result.release.apkAsset?.sha256).toBe('a'.repeat(64));
      expect(result.checkedAt).toBe('2026-12-20T10:00:00.000Z');
    }
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [calledUrl, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(calledUrl).toBe(GITHUB_LATEST_MANIFEST_URL);
    expect((init.headers as Record<string, string>).Accept).toBe(
      'application/json'
    );
  });

  it('falls back to GitHub REST API when latest.json is unavailable', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url === GITHUB_LATEST_MANIFEST_URL) {
        return makeMockResponse(404, {});
      }
      return makeMockResponse(200, makeReleasePayload());
    });
    const result = await checkForGitHubUpdate({
      currentVersion: '5.7.0',
      fetchImpl: fetchMock as unknown as typeof fetch,
      now: () => new Date('2026-12-20T10:00:00Z'),
    });
    expect(result.status).toBe('available');
    if (result.status === 'available') {
      expect(result.release.version).toBe('5.8.0');
      expect(result.release.apkAsset?.name).toBe('LumiTalk-5.8.0.apk');
    }
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [apiCallUrl, init] = fetchMock.mock.calls[1] as unknown as [string, RequestInit];
    expect(apiCallUrl).toBe(GITHUB_LATEST_RELEASE_API_URL);
    expect((init.headers as Record<string, string>).Accept).toBe(
      'application/vnd.github+json'
    );
  });

  it('reports up_to_date, 404 no_release, rate limit, and network errors cleanly', async () => {
    const apiOnlyFetch = (status: number, body: unknown) =>
      (async (url: string) =>
        url === GITHUB_LATEST_MANIFEST_URL
          ? makeMockResponse(404, {})
          : makeMockResponse(status, body)) as unknown as typeof fetch;

    const sameRes = await checkForGitHubUpdate({
      currentVersion: '5.8.0',
      fetchImpl: apiOnlyFetch(200, makeReleasePayload()),
    });
    expect(sameRes.status).toBe('up_to_date');

    const notFound = await checkForGitHubUpdate({
      currentVersion: '5.7.0',
      fetchImpl: apiOnlyFetch(404, {}),
    });
    expect(notFound.status).toBe('no_release');

    const rateLimited = await checkForGitHubUpdate({
      currentVersion: '5.7.0',
      fetchImpl: apiOnlyFetch(429, {}),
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

  it('builds mirror candidates only when hash verification is enabled and extracts HTML notes', () => {
    const officialUrl =
      'https://github.com/maobukeai/lumitalk/releases/download/v5.14.0/LumiTalk-5.14.0-arm64-v8a.apk';
    expect(buildAcceleratedDownloadCandidates(officialUrl, false)).toHaveLength(1);
    const accelerated = buildAcceleratedDownloadCandidates(officialUrl, true);
    expect(accelerated.length).toBeGreaterThanOrEqual(2);
    expect(accelerated[0]?.isMirror).toBe(true);
    expect(accelerated[accelerated.length - 1]?.isMirror).toBe(false);
    expect(accelerated[accelerated.length - 1]?.url).toBe(officialUrl);

    const html =
      '<div class="markdown-body my-3"><h3>本版更新</h3><ul><li>下载加速</li></ul></div>';
    const notes = extractReleaseNotesFromHtml(html);
    expect(notes).toContain('本版更新');
    expect(notes).toContain('下载加速');
  });

  it('falls back from tampered mirror to official GitHub URL when SHA-256 mismatches', async () => {
    const expectedHash = 'b'.repeat(64);
    const attemptedUrls: string[] = [];
    const deletedCount = vi.fn();
    const previewCount = vi.fn(async () => {});
    const asset: ReleaseAssetInfo = {
      name: 'LumiTalk-5.14.0-arm64-v8a.apk',
      downloadUrl:
        'https://github.com/maobukeai/lumitalk/releases/download/v5.14.0/LumiTalk-5.14.0-arm64-v8a.apk',
      sizeBytes: 40_000_000,
      contentType: 'application/vnd.android.package-archive',
      sha256: expectedHash,
    };
    const adapter: FileSystemDownloadAdapter = {
      async downloadToCache({ url }) {
        attemptedUrls.push(url);
        const isMirror = !url.startsWith('https://github.com/');
        return {
          uri: `file:///cache/${asset.name}`,
          sha256: isMirror ? 'c'.repeat(64) : expectedHash,
          delete: deletedCount,
          preview: previewCount,
        };
      },
    };
    const res = await downloadAndInstallAndroidApk({
      asset,
      fileSystemAdapter: adapter,
    });
    expect(res.status).toBe('opened');
    if (res.status === 'opened') {
      expect(res.checksumVerified).toBe(true);
    }
    expect(attemptedUrls.length).toBeGreaterThanOrEqual(2);
    expect(attemptedUrls[attemptedUrls.length - 1]).toBe(asset.downloadUrl);
    expect(deletedCount).toHaveBeenCalled();
    expect(previewCount).toHaveBeenCalledTimes(1);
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
      checksumVerified: false,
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

  it.each(['web', 'ios'] as const)('opens the release page on %s even with both installers', async platform => {
    await setupStore();
    const payload = makeReleasePayload();
    const release = parseGitHubRelease({
      ...payload,
      assets: [...payload.assets, {
        name: 'LumiTalk-5.8.0-windows-x64-setup.exe',
        browser_download_url: GITHUB_REPO_URL + '/releases/download/v5.8.0/LumiTalk-5.8.0-windows-x64-setup.exe',
        size: 15_000_000,
      }],
    })!;
    expect(release.windowsAsset).toBeTruthy();
    expect(release.apkAsset).toBeTruthy();
    expect(getReleaseAssetForPlatform(release, platform).asset).toBeNull();
    expect(getReleaseAssetForPlatform({ ...release, apkAsset: null }, platform).asset).toBeNull();
    const open = vi.fn();
    vi.stubGlobal('window', { open });
    useAppStore.setState({ updateCheckStatus: 'available', updateRelease: release });
    await useAppStore.getState().startUpdateDownload({ platformOverride: platform });
    expect(open).toHaveBeenCalledOnce();
    expect(open.mock.calls[0]?.[0]).toBe(payload.html_url);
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
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: false, status: 404, text: async () => '' }))
    );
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

  it('distinguishes arm64-v8a standard vs universal compatible APKs and picks Windows x64 installer', () => {
    expect(getApkVariantInfo('LumiTalk-5.12.0-arm64-v8a.apk').label).toBe(
      'Android 标准版（arm64-v8a）'
    );
    expect(getApkVariantInfo('LumiTalk-5.12.0-universal.apk').label).toBe(
      'Android 兼容版（universal）'
    );
    expect(getApkVariantInfo('LumiTalk-5.12.0-armeabi-v7a.apk').label).toBe(
      'Android 32位版（armeabi-v7a）'
    );

    const payload = makeReleasePayload({
      tag_name: 'v5.12.0',
      assets: [
        {
          name: 'LumiTalk-5.12.0-arm64-v8a.apk',
          browser_download_url:
            'https://github.com/maobukeai/lumitalk/releases/download/v5.12.0/LumiTalk-5.12.0-arm64-v8a.apk',
          size: 42_300_000,
        },
        {
          name: 'LumiTalk-5.12.0-universal.apk',
          browser_download_url:
            'https://github.com/maobukeai/lumitalk/releases/download/v5.12.0/LumiTalk-5.12.0-universal.apk',
          size: 129_200_000,
        },
        {
          name: 'LumiTalk-5.12.0-windows-x64-setup.exe',
          browser_download_url:
            'https://github.com/maobukeai/lumitalk/releases/download/v5.12.0/LumiTalk-5.12.0-windows-x64-setup.exe',
          size: 5_350_000,
        },
        {
          name: 'LumiTalk-5.12.0-windows-x64-setup.exe.blockmap',
          browser_download_url:
            'https://github.com/maobukeai/lumitalk/releases/download/v5.12.0/LumiTalk-5.12.0-windows-x64-setup.exe.blockmap',
          size: 50_000,
        },
      ],
    });
    expect(pickWindowsInstallerAsset(payload.assets)?.name).toBe(
      'LumiTalk-5.12.0-windows-x64-setup.exe'
    );

    const release = parseGitHubRelease(payload, { supportedAbis: ['arm64-v8a'] })!;
    expect(getReleaseAssetForPlatform(release, 'android').label).toBe(
      'Android 标准版（arm64-v8a）'
    );
    expect(getReleaseAssetForPlatform(release, 'desktop-windows')).toMatchObject({
      isWindows: true,
      label: 'Windows 安装包（x64）',
      asset: { name: 'LumiTalk-5.12.0-windows-x64-setup.exe' },
    });
  });

  it('uses desktopFallback when GitHub REST API is rate limited (403/429)', async () => {
    const fallbackMock = vi.fn(async () =>
      makeReleasePayload({
        tag_name: 'v5.13.0',
        name: '晴语 v5.13.0',
        assets: [
          {
            name: 'LumiTalk-5.13.0-windows-x64-setup.exe',
            browser_download_url:
              'https://github.com/maobukeai/lumitalk/releases/download/v5.13.0/LumiTalk-5.13.0-windows-x64-setup.exe',
            size: 0,
          },
          {
            name: 'SHA256SUMS.txt',
            browser_download_url:
              'https://github.com/maobukeai/lumitalk/releases/download/v5.13.0/SHA256SUMS.txt',
            size: 0,
          },
        ],
      })
    );
    const result = await checkForGitHubUpdate({
      currentVersion: '5.12.0',
      fetchImpl: (async () => makeMockResponse(403, {})) as unknown as typeof fetch,
      desktopFallback: fallbackMock,
    });
    expect(fallbackMock).toHaveBeenCalledTimes(1);
    expect(result.status).toBe('available');
    if (result.status === 'available') {
      expect(result.release.version).toBe('5.13.0');
      expect(result.release.windowsAsset?.name).toBe(
        'LumiTalk-5.13.0-windows-x64-setup.exe'
      );
      expect(result.release.checksumAsset?.name).toBe('SHA256SUMS.txt');
    }
  });

  it('downloads and launches Windows installer via Tauri IPC with progress events', async () => {
    await setupStore();
    const g = globalThis as unknown as { window?: Record<string, unknown> };
    const prevWindow = g.window;
    let listenerCb: ((evt: unknown) => void) | null = null;
    const invokeCalls: Array<{ cmd: string; args?: Record<string, unknown> }> = [];
    g.window = {
      ...(prevWindow ?? {}),
      __TAURI_INTERNALS__: {
        transformCallback(cb: (evt: unknown) => void) {
          listenerCb = cb;
          return 42;
        },
        unregisterCallback() {
          listenerCb = null;
        },
        async invoke(cmd: string, args?: Record<string, unknown>) {
          invokeCalls.push({ cmd, args });
          if (cmd === 'plugin:event|listen') return 7;
          if (cmd === 'plugin:event|unlisten') return undefined;
          if (cmd === 'updater_download_windows_installer') {
            listenerCb?.({
              payload: {
                bytesWritten: 2_600_000,
                totalBytes: 5_200_000,
                percent: 50,
                fileName: 'LumiTalk-5.12.0-windows-x64-setup.exe',
              },
            });
            return {
              filePath: 'C:/Users/test/AppData/Local/LumiTalk/updates/LumiTalk-5.12.0-windows-x64-setup.exe',
              fileName: 'LumiTalk-5.12.0-windows-x64-setup.exe',
              sizeBytes: 5_200_000,
              sha256: 'a'.repeat(64),
              checksumVerified: true,
            };
          }
          if (cmd === 'updater_launch_windows_installer') return undefined;
          return undefined;
        },
      },
    };

    try {
      const release = parseGitHubRelease(
        makeReleasePayload({
          tag_name: 'v5.12.0',
          assets: [
            {
              name: 'LumiTalk-5.12.0-windows-x64-setup.exe',
              browser_download_url:
                'https://github.com/maobukeai/lumitalk/releases/download/v5.12.0/LumiTalk-5.12.0-windows-x64-setup.exe',
              size: 5_200_000,
            },
            {
              name: 'SHA256SUMS.txt',
              browser_download_url:
                'https://github.com/maobukeai/lumitalk/releases/download/v5.12.0/SHA256SUMS.txt',
              size: 256,
            },
          ],
        })
      );
      useAppStore.setState({
        updateCheckStatus: 'available',
        updateRelease: release,
      });

      await useAppStore.getState().startUpdateDownload({
        platformOverride: 'desktop-windows',
      });
      expect(useAppStore.getState().updateDownloadStatus).toBe('downloaded');
      expect(useAppStore.getState().updateChecksumVerified).toBe(true);
      expect(useAppStore.getState().updateDownloadedFileName).toBe(
        'LumiTalk-5.12.0-windows-x64-setup.exe'
      );

      await useAppStore.getState().reopenDownloadedUpdate();
      expect(
        invokeCalls.some(
          (c) =>
            c.cmd === 'updater_launch_windows_installer' &&
            c.args?.fileName === 'LumiTalk-5.12.0-windows-x64-setup.exe' &&
            c.args?.exitAfterLaunch === true
        )
      ).toBe(true);
    } finally {
      g.window = prevWindow;
    }
  });

  it('backs off automatic update retries for 5 minutes after an error while allowing manual checks', async () => {
    await setupStore();
    const failFetch = vi.fn(async () => makeMockResponse(503, {}));

    await useAppStore.getState().checkForAppUpdate({
      manual: false,
      currentVersionOverride: '5.12.0',
      fetchImpl: failFetch as unknown as typeof fetch,
    });
    expect(useAppStore.getState().updateCheckStatus).toBe('error');
    const callsAfterFirst = failFetch.mock.calls.length;
    expect(callsAfterFirst).toBeGreaterThanOrEqual(1);

    // 紧接着再次自动触发（如切回窗口 focus）应走冷却跳过
    await useAppStore.getState().checkForAppUpdate({
      manual: false,
      currentVersionOverride: '5.12.0',
      fetchImpl: failFetch as unknown as typeof fetch,
    });
    expect(failFetch).toHaveBeenCalledTimes(callsAfterFirst);

    // 手动触发应立即发起请求
    await useAppStore.getState().checkForAppUpdate({
      manual: true,
      currentVersionOverride: '5.12.0',
      fetchImpl: failFetch as unknown as typeof fetch,
    });
    expect(failFetch.mock.calls.length).toBeGreaterThan(callsAfterFirst);
  });

  it('recovers arm64-v8a APK and SHA256SUMS.txt via releases/expanded_assets when GitHub REST API returns 403 on mobile', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes('api.github.com')) {
        return makeMockResponse(403, {});
      }
      if (url.endsWith('/releases/latest')) {
        return {
          ok: true,
          status: 200,
          url: 'https://github.com/maobukeai/lumitalk/releases/tag/v5.13.0',
          headers: { get: () => null },
        } as unknown as Response;
      }
      if (url.includes('/releases/expanded_assets/v5.13.0')) {
        return {
          ok: true,
          status: 200,
          text: async () =>
            '<a href="/maobukeai/lumitalk/releases/download/v5.13.0/LumiTalk-5.13.0-arm64-v8a.apk">arm</a>' +
            '<a href="/maobukeai/lumitalk/releases/download/v5.13.0/LumiTalk-5.13.0-universal.apk">uni</a>' +
            '<a href="/maobukeai/lumitalk/releases/download/v5.13.0/SHA256SUMS.txt">sum</a>',
        } as unknown as Response;
      }
      return makeMockResponse(404, {});
    });

    const result = await checkForGitHubUpdate({
      currentVersion: '5.12.0',
      supportedAbis: ['arm64-v8a', 'armeabi-v7a'],
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(result.status).toBe('available');
    if (result.status === 'available') {
      expect(result.release.version).toBe('5.13.0');
      expect(result.release.apkAsset?.name).toBe('LumiTalk-5.13.0-arm64-v8a.apk');
      expect(result.release.checksumAsset?.name).toBe('SHA256SUMS.txt');
    }
  });

  it('uses CORS static latest.json mirror first in browser DOM to avoid GitHub API 60/hr rate limits', async () => {
    vi.stubGlobal('window', {});
    vi.stubGlobal('document', {});
    const calledUrls: string[] = [];
    const fetchMock = vi.fn(async (url: string) => {
      calledUrls.push(url);
      if (url.includes('latest.json') && url.startsWith('https://gh-proxy.com/')) {
        return makeMockResponse(200, makeReleasePayload({ tag_name: 'v5.16.1' }));
      }
      throw new Error(`Should not hit rate-limited GitHub API: ${url}`);
    });

    const result = await checkForGitHubUpdate({
      currentVersion: '5.16.0',
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(result.status).toBe('available');
    if (result.status === 'available') {
      expect(result.release.version).toBe('5.16.1');
    }
    expect(calledUrls).toHaveLength(1);
    expect(calledUrls[0]).toBe(`https://gh-proxy.com/${GITHUB_LATEST_MANIFEST_URL}`);
  });

  it('sends If-None-Match ETag and handles 304 Not Modified without consuming GitHub API quota', async () => {
    const etag = 'W/"lumitalk-test-etag"';
    let apiCalls = 0;
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('latest.json')) {
        return makeMockResponse(404, {});
      }
      apiCalls += 1;
      const headers = (init?.headers ?? {}) as Record<string, string>;
      if (apiCalls === 1) {
        return {
          ok: true,
          status: 200,
          headers: { get: (k: string) => (k.toLowerCase() === 'etag' ? etag : null) },
          json: async () => makeReleasePayload({ tag_name: 'v5.16.2' }),
        } as unknown as Response;
      }
      expect(headers['If-None-Match']).toBe(etag);
      return {
        ok: false,
        status: 304,
        headers: { get: () => null },
        json: async () => ({}),
      } as unknown as Response;
    });

    const first = await checkForGitHubUpdate({
      currentVersion: '5.16.0',
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(first.status).toBe('available');

    const second = await checkForGitHubUpdate({
      currentVersion: '5.16.0',
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(second.status).toBe('available');
    if (second.status === 'available') {
      expect(second.release.version).toBe('5.16.2');
    }
    expect(apiCalls).toBe(2);
  });

  it('prefers desktopFallback before calling GitHub REST API on Tauri desktop', async () => {
    const fetchMock = vi.fn(async () => {
      throw new Error('Desktop should use native static manifest first');
    });
    const fallbackMock = vi.fn(async () =>
      makeReleasePayload({ tag_name: 'v5.17.0' })
    );
    const result = await checkForGitHubUpdate({
      currentVersion: '5.16.0',
      fetchImpl: fetchMock as unknown as typeof fetch,
      desktopFallback: fallbackMock,
    });
    expect(fallbackMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.status).toBe('available');
  });
});
