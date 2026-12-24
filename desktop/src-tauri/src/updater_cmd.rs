use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::{Duration, Instant};

use reqwest::header::{HeaderMap, HeaderValue, ACCEPT, LOCATION, USER_AGENT};
use reqwest::redirect::Policy;
use reqwest::Client;
use serde::Serialize;
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter};
use tokio::io::AsyncWriteExt;
use url::Url;

use crate::{fqapi_bridge, paths};

const GITHUB_LATEST_RELEASE_URL: &str = "https://github.com/maobukeai/lumitalk/releases/latest";
const GITHUB_EXPANDED_ASSETS_PREFIX: &str =
    "https://github.com/maobukeai/lumitalk/releases/expanded_assets/";
const MAX_REDIRECTS: usize = 8;
const MAX_INSTALLER_BYTES: u64 = 300 * 1024 * 1024;
const MAX_CHECKSUM_BYTES: usize = 256 * 1024;
const PROGRESS_EMIT_INTERVAL_MS: u64 = 120;
const PROGRESS_EVENT_NAME: &str = "updater://progress";

static DOWNLOAD_SEQ: AtomicU64 = AtomicU64::new(0);
static CANCEL_FLAG: AtomicBool = AtomicBool::new(false);

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProgressPayload {
    pub bytes_written: u64,
    pub total_bytes: i64,
    pub percent: Option<u8>,
    pub file_name: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadedInstallerResult {
    pub file_path: String,
    pub file_name: String,
    pub size_bytes: u64,
    pub sha256: String,
    pub checksum_verified: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct FallbackReleaseAsset {
    pub name: String,
    pub browser_download_url: String,
    pub size: u64,
    pub content_type: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct FallbackReleasePayload {
    pub tag_name: String,
    pub name: String,
    pub body: String,
    pub published_at: Option<String>,
    pub html_url: String,
    pub draft: bool,
    pub prerelease: bool,
    pub assets: Vec<FallbackReleaseAsset>,
}

fn build_updater_client(timeout_secs: u64) -> Result<Client, String> {
    let mut headers = HeaderMap::new();
    headers.insert(
        USER_AGENT,
        HeaderValue::from_static("LumiTalk-Desktop-Updater"),
    );
    Client::builder()
        .default_headers(headers)
        .redirect(Policy::none())
        .connect_timeout(Duration::from_secs(12))
        .timeout(Duration::from_secs(timeout_secs))
        .build()
        .map_err(|e| format!("初始化更新网络客户端失败: {e}"))
}

pub fn is_trusted_github_url(raw: &str) -> bool {
    let Ok(parsed) = Url::parse(raw.trim()) else {
        return false;
    };
    if parsed.scheme() != "https" {
        return false;
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return false;
    }
    let Some(host) = parsed.host_str().map(|h| h.to_ascii_lowercase()) else {
        return false;
    };
    host == "github.com" || host == "api.github.com" || host.ends_with(".githubusercontent.com")
}

pub fn sanitize_installer_name(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    let base = trimmed.rsplit(['/', '\\']).next().unwrap_or(trimmed);
    let mut cleaned: String = base
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '.' || c == '_' || c == '-' {
                c
            } else {
                '_'
            }
        })
        .collect();
    while cleaned.contains("..") {
        cleaned = cleaned.replace("..", ".");
    }
    let cleaned = cleaned.trim_start_matches('.').to_string();
    let lower = cleaned.to_ascii_lowercase();
    if cleaned.is_empty() || (!lower.ends_with(".exe") && !lower.ends_with(".msi")) {
        return None;
    }
    Some(cleaned)
}

fn resolve_update_file(raw_name: &str) -> Result<PathBuf, String> {
    let safe = sanitize_installer_name(raw_name)
        .ok_or_else(|| "安装包文件名不合法。".to_string())?;
    let dir = paths::updates_dir();
    let candidate = dir.join(&safe);
    let canon_dir =
        std::fs::canonicalize(&dir).map_err(|_| "未找到更新下载目录。".to_string())?;
    let meta = std::fs::symlink_metadata(&candidate)
        .map_err(|_| "未找到已下载的安装包文件。".to_string())?;
    if meta.file_type().is_symlink() || !meta.is_file() {
        return Err("安装包路径校验未通过。".to_string());
    }
    let canon_file =
        std::fs::canonicalize(&candidate).map_err(|_| "无法解析安装包路径。".to_string())?;
    if !canon_file.starts_with(&canon_dir) {
        return Err("安装包路径越界，已拒绝执行。".to_string());
    }
    Ok(canon_file)
}

fn parse_sha256_for_asset(sums_text: &str, asset_name: &str) -> Option<String> {
    let target = asset_name
        .trim()
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or(asset_name)
        .to_ascii_lowercase();
    if target.is_empty() {
        return None;
    }
    for raw_line in sums_text.lines() {
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let mut parts = line.split_whitespace();
        let Some(hash_raw) = parts.next() else {
            continue;
        };
        let Some(file_raw) = parts.next() else {
            continue;
        };
        if hash_raw.len() != 64 || !hash_raw.bytes().all(|b| b.is_ascii_hexdigit()) {
            continue;
        }
        let clean_file = file_raw
            .trim_start_matches('*')
            .rsplit(['/', '\\'])
            .next()
            .unwrap_or(file_raw)
            .to_ascii_lowercase();
        if clean_file == target {
            return Some(hash_raw.to_ascii_lowercase());
        }
    }
    None
}

fn percent_decode_basic(raw: &str) -> String {
    let bytes = raw.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(h), Some(l)) = (
                (bytes[i + 1] as char).to_digit(16),
                (bytes[i + 2] as char).to_digit(16),
            ) {
                out.push(((h << 4) | l) as u8);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn extract_tag_from_release_url(url: &str) -> Option<String> {
    let marker = "/releases/tag/";
    let idx = url.find(marker)?;
    let tail = &url[idx + marker.len()..];
    let tag_raw = tail.split(['?', '#', '/']).next()?;
    let decoded = percent_decode_basic(tag_raw).trim().to_string();
    if decoded.is_empty() {
        None
    } else {
        Some(decoded)
    }
}

fn parse_expanded_assets_html(html: &str) -> Vec<FallbackReleaseAsset> {
    let marker = "href=\"/maobukeai/lumitalk/releases/download/";
    let mut seen = std::collections::HashSet::new();
    let mut assets = Vec::new();
    let mut cursor = html;
    while let Some(pos) = cursor.find(marker) {
        let rest = &cursor[pos + "href=\"".len()..];
        let Some(end_quote) = rest.find('"') else {
            break;
        };
        let href = &rest[..end_quote];
        cursor = &rest[end_quote + 1..];
        let full_url = format!("https://github.com{href}");
        if !is_trusted_github_url(&full_url) {
            continue;
        }
        let Some(raw_name) = href.rsplit('/').next() else {
            continue;
        };
        let name = percent_decode_basic(raw_name.split(['?', '#']).next().unwrap_or(raw_name));
        if name.is_empty() || !seen.insert(name.clone()) {
            continue;
        }
        let lower = name.to_ascii_lowercase();
        let content_type = if lower.ends_with(".exe") {
            "application/vnd.microsoft.portable-executable"
        } else if lower.ends_with(".msi") {
            "application/x-msi"
        } else if lower.ends_with(".apk") {
            "application/vnd.android.package-archive"
        } else if lower.ends_with(".txt") {
            "text/plain"
        } else {
            "application/octet-stream"
        };
        assets.push(FallbackReleaseAsset {
            name,
            browser_download_url: full_url,
            size: 0,
            content_type: content_type.to_string(),
        });
    }
    assets
}

async fn get_following_trusted_github_redirects(
    client: &Client,
    start_url: &str,
    accept: &str,
) -> Result<(reqwest::Response, Url), String> {
    let mut current = Url::parse(start_url.trim()).map_err(|_| "更新地址格式无效。".to_string())?;
    for _ in 0..=MAX_REDIRECTS {
        if !is_trusted_github_url(current.as_str()) {
            return Err("更新重定向域名不在 GitHub 可信白名单内。".to_string());
        }
        let resp = client
            .get(current.clone())
            .header(ACCEPT, accept)
            .send()
            .await
            .map_err(|e| format!("连接 GitHub 失败: {e}"))?;
        if resp.status().is_redirection() {
            let Some(loc) = resp.headers().get(LOCATION).and_then(|v| v.to_str().ok()) else {
                return Err("GitHub 重定向响应缺少 Location 头。".to_string());
            };
            let next = current
                .join(loc.trim())
                .map_err(|_| "GitHub 重定向地址无效。".to_string())?;
            current = next;
            continue;
        }
        return Ok((resp, current));
    }
    Err("GitHub 重定向次数过多。".to_string())
}

async fn cleanup_old_update_files(dir: &Path, keep_name: &str) {
    let Ok(mut rd) = tokio::fs::read_dir(dir).await else {
        return;
    };
    while let Ok(Some(entry)) = rd.next_entry().await {
        let name = entry.file_name().to_string_lossy().into_owned();
        if name == keep_name {
            continue;
        }
        let lower = name.to_ascii_lowercase();
        if lower.starts_with("lumitalk-") || lower.ends_with(".part") {
            let _ = tokio::fs::remove_file(entry.path()).await;
        }
    }
}

#[tauri::command]
pub fn app_get_version(app: AppHandle) -> String {
    app.package_info().version.to_string()
}

#[tauri::command]
pub fn open_external_url(url: String) -> Result<(), String> {
    let trimmed = url.trim();
    if !is_trusted_github_url(trimmed) {
        return Err("仅支持打开可信的 GitHub HTTPS 链接。".to_string());
    }
    let parsed = Url::parse(trimmed).map_err(|_| "链接格式无效。".to_string())?;
    #[cfg(windows)]
    {
        Command::new("rundll32.exe")
            .arg("url.dll,FileProtocolHandler")
            .arg(parsed.as_str())
            .spawn()
            .map_err(|e| format!("无法打开系统浏览器: {e}"))?;
        return Ok(());
    }
    #[cfg(not(windows))]
    {
        let _ = parsed;
        Err("当前平台不支持从桌面壳直接打开外部链接。".to_string())
    }
}

#[tauri::command]
pub async fn updater_check_latest_fallback() -> Result<FallbackReleasePayload, String> {
    let client = build_updater_client(20)?;
    let resp = client
        .get(GITHUB_LATEST_RELEASE_URL)
        .header(ACCEPT, "text/html")
        .send()
        .await
        .map_err(|e| format!("连接 GitHub 发布页失败: {e}"))?;

    let redirected = resp
        .headers()
        .get(LOCATION)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.trim().to_string())
        .unwrap_or_else(|| resp.url().to_string());

    let tag = extract_tag_from_release_url(&redirected)
        .ok_or_else(|| "无法从 GitHub 发布页解析最新版本号。".to_string())?;
    let html_url = format!("https://github.com/maobukeai/lumitalk/releases/tag/{tag}");
    let expanded_url = format!("{GITHUB_EXPANDED_ASSETS_PREFIX}{tag}");

    let assets = match get_following_trusted_github_redirects(&client, &expanded_url, "text/html").await {
        Ok((assets_resp, _)) if assets_resp.status().is_success() => assets_resp
            .text()
            .await
            .map(|html| parse_expanded_assets_html(&html))
            .unwrap_or_default(),
        _ => Vec::new(),
    };

    let clean_ver = tag.strip_prefix('v').or_else(|| tag.strip_prefix('V')).unwrap_or(&tag);
    Ok(FallbackReleasePayload {
        tag_name: tag.clone(),
        name: format!("晴语 v{clean_ver}"),
        body: "当前 GitHub API 匿名请求已限流，已通过发布页直连获取最新版本与安装包链接。请点击安装或前往发布页查看完整更新说明。".to_string(),
        published_at: None,
        html_url,
        draft: false,
        prerelease: clean_ver.contains('-'),
        assets,
    })
}

#[tauri::command]
pub fn updater_cancel_download() {
    CANCEL_FLAG.store(true, Ordering::SeqCst);
}

#[tauri::command]
pub async fn updater_download_windows_installer(
    app: AppHandle,
    url: String,
    file_name: String,
    checksum_url: Option<String>,
    expected_size: Option<u64>,
) -> Result<DownloadedInstallerResult, String> {
    if !is_trusted_github_url(&url) {
        return Err("安装包下载地址未通过 GitHub 安全校验。".to_string());
    }
    let safe_name =
        sanitize_installer_name(&file_name).ok_or_else(|| "安装包文件名不合法。".to_string())?;
    if let Some(ref csum) = checksum_url {
        if !csum.trim().is_empty() && !is_trusted_github_url(csum) {
            return Err("校验文件地址未通过 GitHub 安全校验。".to_string());
        }
    }

    let run_id = DOWNLOAD_SEQ.fetch_add(1, Ordering::SeqCst) + 1;
    CANCEL_FLAG.store(false, Ordering::SeqCst);

    let dir = paths::updates_dir();
    tokio::fs::create_dir_all(&dir)
        .await
        .map_err(|e| format!("创建更新目录失败: {e}"))?;
    cleanup_old_update_files(&dir, &safe_name).await;

    let final_path = dir.join(&safe_name);
    let part_path = dir.join(format!("{safe_name}.part"));
    let _ = tokio::fs::remove_file(&part_path).await;

    let client = build_updater_client(600)?;
    let (mut resp, _) =
        get_following_trusted_github_redirects(&client, &url, "application/octet-stream").await?;
    if !resp.status().is_success() {
        return Err(format!("下载安装包失败（HTTP {}）。", resp.status().as_u16()));
    }

    let content_len = resp.content_length().unwrap_or(0);
    let total_bytes: i64 = if content_len > 0 {
        content_len as i64
    } else if let Some(exp) = expected_size.filter(|&s| s > 0) {
        exp as i64
    } else {
        -1
    };

    let mut file = tokio::fs::File::create(&part_path)
        .await
        .map_err(|e| format!("创建临时安装包失败: {e}"))?;
    let mut hasher = Sha256::new();
    let mut bytes_written: u64 = 0;
    let mut last_emit = Instant::now();

    let _ = app.emit(
        PROGRESS_EVENT_NAME,
        UpdateProgressPayload {
            bytes_written: 0,
            total_bytes,
            percent: if total_bytes > 0 { Some(0) } else { None },
            file_name: safe_name.clone(),
        },
    );

    loop {
        if CANCEL_FLAG.load(Ordering::SeqCst) || DOWNLOAD_SEQ.load(Ordering::SeqCst) != run_id {
            drop(file);
            let _ = tokio::fs::remove_file(&part_path).await;
            return Err("__CANCELLED__".to_string());
        }
        let chunk_opt = resp
            .chunk()
            .await
            .map_err(|e| {
                let msg = format!("下载过程中断: {e}");
                msg
            });
        let chunk = match chunk_opt {
            Ok(Some(c)) => c,
            Ok(None) => break,
            Err(err) => {
                drop(file);
                let _ = tokio::fs::remove_file(&part_path).await;
                return Err(err);
            }
        };
        bytes_written = bytes_written.saturating_add(chunk.len() as u64);
        if bytes_written > MAX_INSTALLER_BYTES {
            drop(file);
            let _ = tokio::fs::remove_file(&part_path).await;
            return Err("安装包体积异常（超过 300 MB 上限）。".to_string());
        }
        if let Err(e) = file.write_all(&chunk).await {
            drop(file);
            let _ = tokio::fs::remove_file(&part_path).await;
            return Err(format!("写入安装包失败: {e}"));
        }
        hasher.update(&chunk);

        if last_emit.elapsed() >= Duration::from_millis(PROGRESS_EMIT_INTERVAL_MS) {
            let percent = if total_bytes > 0 {
                Some(((bytes_written as f64 / total_bytes as f64) * 100.0).round().clamp(0.0, 100.0) as u8)
            } else {
                None
            };
            let _ = app.emit(
                PROGRESS_EVENT_NAME,
                UpdateProgressPayload {
                    bytes_written,
                    total_bytes,
                    percent,
                    file_name: safe_name.clone(),
                },
            );
            last_emit = Instant::now();
        }
    }

    if let Err(e) = file.flush().await {
        drop(file);
        let _ = tokio::fs::remove_file(&part_path).await;
        return Err(format!("刷新安装包缓存失败: {e}"));
    }
    drop(file);

    if bytes_written == 0 {
        let _ = tokio::fs::remove_file(&part_path).await;
        return Err("下载的安装包为空，请重试。".to_string());
    }

    let actual_sha256 = hex::encode(hasher.finalize());
    let mut checksum_verified = false;
    if let Some(csum_url) = checksum_url.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        if let Ok((csum_resp, _)) =
            get_following_trusted_github_redirects(&client, csum_url, "text/plain").await
        {
            if csum_resp.status().is_success() {
                if let Ok(bytes) = csum_resp.bytes().await {
                    if bytes.len() <= MAX_CHECKSUM_BYTES {
                        let text = String::from_utf8_lossy(&bytes);
                        if let Some(expected) = parse_sha256_for_asset(&text, &safe_name) {
                            if expected != actual_sha256 {
                                let _ = tokio::fs::remove_file(&part_path).await;
                                return Err(
                                    "安装包完整性校验失败（SHA-256 不匹配），已取消安装，请重试或前往 GitHub 下载。"
                                        .to_string(),
                                );
                            }
                            checksum_verified = true;
                        }
                    }
                }
            }
        }
    }

    let _ = tokio::fs::remove_file(&final_path).await;
    tokio::fs::rename(&part_path, &final_path)
        .await
        .map_err(|e| format!("保存安装包失败: {e}"))?;

    let _ = app.emit(
        PROGRESS_EVENT_NAME,
        UpdateProgressPayload {
            bytes_written,
            total_bytes: bytes_written as i64,
            percent: Some(100),
            file_name: safe_name.clone(),
        },
    );

    Ok(DownloadedInstallerResult {
        file_path: final_path.to_string_lossy().into_owned(),
        file_name: safe_name,
        size_bytes: bytes_written,
        sha256: actual_sha256,
        checksum_verified,
    })
}

#[tauri::command]
pub async fn updater_launch_windows_installer(
    app: AppHandle,
    file_name: String,
    exit_after_launch: Option<bool>,
) -> Result<(), String> {
    let installer_path = resolve_update_file(&file_name)?;
    #[cfg(windows)]
    {
        fqapi_bridge::shutdown().await;
        let lower = installer_path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        let mut child = if lower.ends_with(".msi") {
            let mut cmd = Command::new("msiexec.exe");
            cmd.arg("/i").arg(&installer_path);
            cmd.spawn()
                .map_err(|e| format!("启动 MSI 安装程序失败: {e}"))?
        } else {
            Command::new(&installer_path)
                .spawn()
                .map_err(|e| format!("启动安装程序失败: {e}"))?
        };
        tokio::time::sleep(Duration::from_millis(300)).await;
        if let Ok(Some(status)) = child.try_wait() {
            if !status.success() {
                return Err(format!("安装程序未能正常启动（退出码 {:?}）。", status.code()));
            }
        }
        if exit_after_launch.unwrap_or(true) {
            app.exit(0);
        }
        return Ok(());
    }
    #[cfg(not(windows))]
    {
        let _ = (app, installer_path, exit_after_launch);
        Err("当前系统暂不支持直接运行 Windows 安装包。".to_string())
    }
}

#[tauri::command]
pub fn updater_reveal_downloaded_file(file_name: String) -> Result<(), String> {
    let file_path = resolve_update_file(&file_name)?;
    #[cfg(windows)]
    {
        Command::new("explorer.exe")
            .arg(format!("/select,{}", file_path.to_string_lossy()))
            .spawn()
            .map_err(|e| format!("打开文件所在文件夹失败: {e}"))?;
        return Ok(());
    }
    #[cfg(not(windows))]
    {
        let _ = file_path;
        Err("当前系统暂不支持定位安装包文件。".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_trusted_github_urls() {
        assert!(is_trusted_github_url(
            "https://github.com/maobukeai/lumitalk/releases/latest"
        ));
        assert!(is_trusted_github_url(
            "https://objects.githubusercontent.com/file.exe"
        ));
        assert!(!is_trusted_github_url("http://github.com/maobukeai/lumitalk"));
        assert!(!is_trusted_github_url("https://evil.example.com/setup.exe"));
        assert!(!is_trusted_github_url("https://user:pass@github.com/a"));
    }

    #[test]
    fn sanitizes_windows_installer_names() {
        assert_eq!(
            sanitize_installer_name("../../evil/LumiTalk-5.12.0-windows-x64-setup.exe"),
            Some("LumiTalk-5.12.0-windows-x64-setup.exe".to_string())
        );
        assert_eq!(
            sanitize_installer_name("LumiTalk-5.12.0.msi"),
            Some("LumiTalk-5.12.0.msi".to_string())
        );
        assert_eq!(sanitize_installer_name("LumiTalk-5.12.0.apk"), None);
        assert_eq!(sanitize_installer_name("evil.bat"), None);
    }

    #[test]
    fn parses_release_tag_and_sha256sums() {
        assert_eq!(
            extract_tag_from_release_url(
                "https://github.com/maobukeai/lumitalk/releases/tag/v5.12.0"
            ),
            Some("v5.12.0".to_string())
        );
        let sums = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa  LumiTalk-5.12.0-windows-x64-setup.exe\n";
        assert_eq!(
            parse_sha256_for_asset(sums, "LumiTalk-5.12.0-windows-x64-setup.exe"),
            Some("a".repeat(64))
        );
        assert_eq!(parse_sha256_for_asset(sums, "other.exe"), None);
    }

    #[test]
    fn parses_expanded_assets_html() {
        let html = r#"
          <a href="/maobukeai/lumitalk/releases/download/v5.12.0/LumiTalk-5.12.0-windows-x64-setup.exe">win</a>
          <a href="/maobukeai/lumitalk/releases/download/v5.12.0/LumiTalk-5.12.0-arm64-v8a.apk">arm</a>
          <a href="/maobukeai/lumitalk/releases/download/v5.12.0/SHA256SUMS.txt">sha</a>
          <a href="/maobukeai/lumitalk/releases/download/v5.12.0/SHA256SUMS.txt">dup</a>
        "#;
        let parsed = parse_expanded_assets_html(html);
        assert_eq!(parsed.len(), 3);
        assert_eq!(parsed[0].name, "LumiTalk-5.12.0-windows-x64-setup.exe");
        assert_eq!(parsed[1].name, "LumiTalk-5.12.0-arm64-v8a.apk");
        assert_eq!(parsed[2].name, "SHA256SUMS.txt");
    }
}
