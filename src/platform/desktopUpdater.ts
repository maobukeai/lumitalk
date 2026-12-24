import {
  invokeDesktop,
  isTauriDesktop,
  listenDesktopEvent,
} from './desktopRuntime';
import type { ApkDownloadProgress, ReleaseAssetInfo } from './appUpdater';

export interface DesktopDownloadedInstaller {
  filePath: string;
  fileName: string;
  sizeBytes: number;
  sha256: string;
  checksumVerified: boolean;
}

interface DesktopProgressEvent {
  bytesWritten?: number;
  totalBytes?: number;
  percent?: number | null;
  fileName?: string;
  speedBps?: number | null;
  sourceLabel?: string | null;
}

const PROGRESS_EVENT_NAME = 'updater://progress';

/** 读取 Tauri 桌面壳真实版本号（非桌面端返回 `null`）。 */
export async function getDesktopAppVersion(): Promise<string | null> {
  if (!isTauriDesktop()) return null;
  try {
    const version = await invokeDesktop<string>('app_get_version');
    return typeof version === 'string' && version.trim().length > 0
      ? version.trim()
      : null;
  } catch {
    return null;
  }
}

/** 通过 Tauri 后端调用系统默认浏览器打开可信 GitHub HTTPS 链接。 */
export async function openDesktopExternalUrl(url: string): Promise<void> {
  await invokeDesktop<void>('open_external_url', { url });
}

/** GitHub REST API 限流时，经由 Rust 直连发布页及 expanded_assets 获取最新版本与安装包列表。 */
export async function checkDesktopUpdateFallback(): Promise<unknown> {
  return invokeDesktop<unknown>('updater_check_latest_fallback');
}

/** 下载 Windows 安装包（.exe / .msi）到受控目录并做流式 SHA-256 校验。 */
export async function downloadDesktopWindowsInstaller(params: {
  asset: ReleaseAssetInfo;
  checksumAsset?: ReleaseAssetInfo | null;
  onProgress?: (progress: ApkDownloadProgress) => void;
}): Promise<
  | { status: 'downloaded'; installer: DesktopDownloadedInstaller }
  | { status: 'cancelled' }
  | { status: 'error'; message: string }
> {
  const unlisten = await listenDesktopEvent<DesktopProgressEvent>(
    PROGRESS_EVENT_NAME,
    (evt) => {
      if (!evt || typeof evt.bytesWritten !== 'number') return;
      const totalBytes =
        typeof evt.totalBytes === 'number' ? evt.totalBytes : -1;
      const percent =
        typeof evt.percent === 'number' && Number.isFinite(evt.percent)
          ? Math.min(100, Math.max(0, Math.round(evt.percent)))
          : totalBytes > 0
            ? Math.min(
                100,
                Math.max(0, Math.round((evt.bytesWritten / totalBytes) * 100))
              )
            : null;
      params.onProgress?.({
        bytesWritten: evt.bytesWritten,
        totalBytes,
        percent,
        speedBps: typeof evt.speedBps === 'number' ? evt.speedBps : null,
        sourceLabel: typeof evt.sourceLabel === 'string' ? evt.sourceLabel : null,
      });
    }
  );
  try {
    const installer = await invokeDesktop<DesktopDownloadedInstaller>(
      'updater_download_windows_installer',
      {
        url: params.asset.downloadUrl,
        fileName: params.asset.name,
        checksumUrl: params.checksumAsset?.downloadUrl ?? null,
        expectedSize:
          params.asset.sizeBytes > 0 ? Math.round(params.asset.sizeBytes) : null,
        expectedSha256: params.asset.sha256 ?? null,
      }
    );
    return { status: 'downloaded', installer };
  } catch (error) {
    const raw = String(error ?? '');
    if (raw.includes('__CANCELLED__')) {
      return { status: 'cancelled' };
    }
    const clean = raw
      .replace(/^Error:\s*/i, '')
      .replace(/^invoke\s+failed:\s*/i, '')
      .trim();
    return {
      status: 'error',
      message: clean || '下载 Windows 安装包失败，请重试或前往 GitHub 下载。',
    };
  } finally {
    unlisten();
  }
}

/** 取消正在进行的桌面端安装包下载。 */
export async function cancelDesktopWindowsDownload(): Promise<void> {
  if (!isTauriDesktop()) return;
  try {
    await invokeDesktop<void>('updater_cancel_download');
  } catch {
    // ignore cancel errors
  }
}

/** 释放后台服务并启动已下载的 Windows 安装包，默认退出当前主进程以便覆盖安装。 */
export async function launchDesktopWindowsInstaller(
  fileName: string,
  exitAfterLaunch = true
): Promise<void> {
  await invokeDesktop<void>('updater_launch_windows_installer', {
    fileName,
    exitAfterLaunch,
  });
}

/** 在 Windows 资源管理器中打开并选中已下载的安装包。 */
export async function revealDesktopDownloadedFile(
  fileName: string
): Promise<void> {
  await invokeDesktop<void>('updater_reveal_downloaded_file', { fileName });
}
