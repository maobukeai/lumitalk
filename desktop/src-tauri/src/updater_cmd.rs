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
const GITHUB_LATEST_MANIFEST_URL: &str =
    "https://github.com/maobukeai/lumitalk/releases/latest/download/latest.json";
const GITHUB_EXPANDED_ASSETS_PREFIX: &str =
    "https://github.com/maobukeai/lumitalk/releases/expanded_assets/";
const GITHUB_RELEASE_DOWNLOAD_PREFIX: &str =
    "https://github.com/maobukeai/lumitalk/releases/download/";
const GITHUB_DOWNLOAD_MIRROR_PREFIXES: &[&str] = &[
    "https://gh-proxy.com/",
    "https://ghfast.top/",
];
const MAX_REDIRECTS: usize = 8;
const MAX_INSTALLER_BYTES: u64 = 300 * 1024 * 1024;
const MAX_CHECKSUM_BYTES: usize = 256 * 1024;
const MAX_MANIFEST_BYTES: usize = 512 * 1024;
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
    pub speed_bps: Option<u64>,
    pub source_label: Option<String>,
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

#[derive(Debug, Clone, Serialize, serde::Deserialize)]
pub struct FallbackReleaseAsset {
    pub name: String,
    pub browser_download_url: String,
    #[serde(default)]
    pub size: u64,
    #[serde(default)]
    pub content_type: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub digest: Option<String>,
}

#[derive(Debug, Clone, Serialize, serde::Deserialize)]
pub struct FallbackReleasePayload {
    pub tag_name: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub body: String,
    #[serde(default)]
    pub published_at: Option<String>,
    #[serde(default)]
    pub html_url: String,
    #[serde(default)]
    pub draft: bool,
    #[serde(default)]
    pub prerelease: bool,
    #[serde(default)]
    pub assets: Vec<FallbackReleaseAsset>,
}

#[derive(Debug, Clone)]
struct DownloadCandidate {
    url: String,
    label: String,
    is_mirror: bool,
}

fn is_valid_sha256_hex(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    let stripped = trimmed
        .strip_prefix("sha256:")
        .or_else(|| trimmed.strip_prefix("SHA256:"))
        .unwrap_or(trimmed);
    if stripped.len() == 64 && stripped.bytes().all(|b| b.is_ascii_hexdigit()) {
        Some(stripped.to_ascii_lowercase())
    } else {
        None
    }
}

fn build_download_candidates(github_url: &str, allow_mirrors: bool) -> Vec<DownloadCandidate> {
    let trimmed = github_url.trim();
    if !is_trusted_github_url(trimmed) {
        return Vec::new();
    }
    let direct = DownloadCandidate {
        url: trimmed.to_string(),
        label: "GitHub 直连".to_string(),
        is_mirror: false,
    };
    if !allow_mirrors
        || !trimmed
            .to_ascii_lowercase()
            .starts_with(&GITHUB_RELEASE_DOWNLOAD_PREFIX.to_ascii_lowercase())
    {
        return vec![direct];
    }
    let mut list: Vec<DownloadCandidate> = GITHUB_DOWNLOAD_MIRROR_PREFIXES
        .iter()
        .enumerate()
        .map(|(idx, prefix)| DownloadCandidate {
            url: format!("{prefix}{trimmed}"),
            label: format!("加速线路 {}", idx + 1),
            is_mirror: true,
        })
        .collect();
    list.push(direct);
    list
}

fn is_allowed_download_hop_url(raw: &str, allow_mirror_hosts: bool) -> bool {
    if is_trusted_github_url(raw) {
        return true;
    }
    if !allow_mirror_hosts {
        return false;
    }
    let Ok(parsed) = Url::parse(raw.trim()) else {
        return false;
    };
    if parsed.scheme() != "https" || !parsed.username().is_empty() || parsed.password().is_some() {
        return false;
    }
    let Some(host) = parsed.host_str().map(|h| h.to_ascii_lowercase()) else {
        return false;
    };
    if host == "gh-proxy.com" || host == "ghfast.top" {
        return true;
    }
    // 镜像站重定向后可能落回 Cloudflare / GitHub CDN / 公共对象存储 HTTPS 节点，
    // 仅允许在已具备权威 SHA-256 校验的前提下跟随公网 HTTPS。
    host.ends_with(".githubusercontent.com")
        || host.ends_with(".r2.cloudflarestorage.com")
        || host.ends_with(".cloudfront.net")
        || host.ends_with(".github.com")
}

fn parse_manifest_json(raw: &str) -> Option<FallbackReleasePayload> {
    let mut parsed: FallbackReleasePayload = serde_json::from_str(raw).ok()?;
    if parsed.draft || parsed.tag_name.trim().is_empty() {
        return None;
    }
    parsed.assets.retain(|a| is_trusted_github_url(&a.browser_download_url));
    if parsed.html_url.trim().is_empty() || !is_trusted_github_url(&parsed.html_url) {
        parsed.html_url = format!(
            "https://github.com/maobukeai/lumitalk/releases/tag/{}",
            parsed.tag_name.trim()
        );
    }
    if parsed.name.trim().is_empty() {
        let clean = parsed
            .tag_name
            .trim()
            .strip_prefix('v')
            .or_else(|| parsed.tag_name.trim().strip_prefix('V'))
            .unwrap_or(parsed.tag_name.trim());
        parsed.name = format!("晴语 v{clean}");
    }
    Some(parsed)
}

fn extract_release_notes_from_html(html: &str) -> String {
    let lower = html.to_ascii_lowercase();
    let Some(cls_pos) = lower.find("markdown-body") else {
        return String::new();
    };
    let Some(tag_end_rel) = html[cls_pos..].find('>') else {
        return String::new();
    };
    let content_start = cls_pos + tag_end_rel + 1;
    let rest = &html[content_start..];
    let rest_lower = rest.to_ascii_lowercase();
    let content_end = rest_lower.find("</div>").unwrap_or_else(|| rest.len().min(12_000));
    let fragment = &rest[..content_end];
    let mut out = String::with_capacity(fragment.len().min(4096));
    let mut in_tag = false;
    let mut tag_buf = String::new();
    for ch in fragment.chars() {
        if ch == '<' {
            in_tag = true;
            tag_buf.clear();
            continue;
        }
        if ch == '>' && in_tag {
            in_tag = false;
            let t = tag_buf.trim().to_ascii_lowercase();
            if t.starts_with("br")
                || t.starts_with("/p")
                || t.starts_with("/li")
                || t.starts_with("/h")
                || t.starts_with("/tr")
            {
                out.push('\n');
            } else if t.starts_with("li") {
                out.push_str("• ");
            }
            continue;
        }
        if in_tag {
            tag_buf.push(ch);
        } else {
            out.push(ch);
        }
    }
    let decoded = out
        .replace("&nbsp;", " ")
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'");
    let mut cleaned_lines = Vec::new();
    let mut prev_empty = false;
    for line in decoded.lines() {
        let trimmed = line.trim_end();
        if trimmed.trim().is_empty() {
            if !prev_empty && !cleaned_lines.is_empty() {
                cleaned_lines.push("");
            }
            prev_empty = true;
        } else {
            cleaned_lines.push(trimmed);
            prev_empty = false;
        }
    }
    let joined = cleaned_lines.join("\n").trim().to_string();
    joined.chars().take(4000).collect()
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
            digest: None,
        });
    }
    assets
}

async fn get_following_allowed_redirects(
    client: &Client,
    start_url: &str,
    accept: &str,
    allow_mirror_hosts: bool,
) -> Result<(reqwest::Response, Url), String> {
    let mut current = Url::parse(start_url.trim()).map_err(|_| "更新地址格式无效。".to_string())?;
    for _ in 0..=MAX_REDIRECTS {
        if !is_allowed_download_hop_url(current.as_str(), allow_mirror_hosts) {
            return Err("更新重定向域名不在可信白名单内。".to_string());
        }
        let resp = client
            .get(current.clone())
            .header(ACCEPT, accept)
            .send()
            .await
            .map_err(|e| format!("连接下载源失败: {e}"))?;
        if resp.status().is_redirection() {
            let Some(loc) = resp.headers().get(LOCATION).and_then(|v| v.to_str().ok()) else {
                return Err("重定向响应缺少 Location 头。".to_string());
            };
            let next = current
                .join(loc.trim())
                .map_err(|_| "重定向地址无效。".to_string())?;
            current = next;
            continue;
        }
        return Ok((resp, current));
    }
    Err("重定向次数过多。".to_string())
}

async fn get_following_trusted_github_redirects(
    client: &Client,
    start_url: &str,
    accept: &str,
) -> Result<(reqwest::Response, Url), String> {
    get_following_allowed_redirects(client, start_url, accept, false).await
}

async fn probe_candidate_order(candidates: Vec<DownloadCandidate>) -> Vec<DownloadCandidate> {
    if candidates.len() <= 1 {
        return candidates;
    }
    let Ok(probe_client) = build_updater_client(4) else {
        return candidates;
    };
    let mut handles = Vec::with_capacity(candidates.len());
    for (idx, cand) in candidates.iter().cloned().enumerate() {
        let client = probe_client.clone();
        handles.push(tokio::spawn(async move {
            let started = Instant::now();
            let resp = client
                .head(&cand.url)
                .send()
                .await;
            let ok = match resp {
                Ok(r) => r.status().is_success() || r.status().is_redirection(),
                Err(_) => false,
            };
            (idx, ok, started.elapsed())
        }));
    }
    let mut scores = Vec::with_capacity(candidates.len());
    for handle in handles {
        if let Ok(item) = handle.await {
            scores.push(item);
        }
    }
    scores.sort_by_key(|(idx, ok, elapsed)| (if *ok { 0u8 } else { 1u8 }, *elapsed, *idx));
    let mut ordered = Vec::with_capacity(candidates.len());
    for (idx, _, _) in scores {
        if let Some(c) = candidates.get(idx) {
            ordered.push(c.clone());
        }
    }
    if ordered.len() != candidates.len() {
        candidates
    } else {
        ordered
    }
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

    // 1. 优先拉取静态 latest.json（无 GitHub API 60 次/小时匿名限流，含完整更新说明与 SHA-256 摘要）
    if let Ok((manifest_resp, _)) =
        get_following_trusted_github_redirects(&client, GITHUB_LATEST_MANIFEST_URL, "application/json").await
    {
        if manifest_resp.status().is_success() {
            if let Ok(bytes) = manifest_resp.bytes().await {
                if bytes.len() <= MAX_MANIFEST_BYTES {
                    let text = String::from_utf8_lossy(&bytes);
                    if let Some(payload) = parse_manifest_json(&text) {
                        return Ok(payload);
                    }
                }
            }
        }
    }

    // 2. 若暂未附带 latest.json，回退直连 releases/latest 跳转页并解析更新日志与资产列表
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

    let html_notes = match get_following_trusted_github_redirects(&client, &html_url, "text/html").await {
        Ok((page_resp, _)) if page_resp.status().is_success() => page_resp
            .text()
            .await
            .map(|html| extract_release_notes_from_html(&html))
            .unwrap_or_default(),
        _ => String::new(),
    };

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
        body: if !html_notes.is_empty() {
            html_notes
        } else {
            "已获取最新版本与安装包链接，点击即可下载升级；完整更新说明可前往 GitHub 发布页查看。".to_string()
        },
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
    expected_sha256: Option<String>,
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

    // 1. 提前确定权威 SHA-256 摘要（来自 latest.json 或官方 SHA256SUMS.txt）
    let mut authoritative_sha256 = expected_sha256
        .as_deref()
        .and_then(is_valid_sha256_hex);
    if authoritative_sha256.is_none() {
        if let Some(csum_url) = checksum_url.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            if let Ok(short_client) = build_updater_client(8) {
                if let Ok((csum_resp, _)) =
                    get_following_trusted_github_redirects(&short_client, csum_url, "text/plain")
                        .await
                {
                    if csum_resp.status().is_success() {
                        if let Ok(bytes) = csum_resp.bytes().await {
                            if bytes.len() <= MAX_CHECKSUM_BYTES {
                                let text = String::from_utf8_lossy(&bytes);
                                authoritative_sha256 = parse_sha256_for_asset(&text, &safe_name);
                            }
                        }
                    }
                }
            }
        }
    }

    // 2. 仅在已取得权威 SHA-256 时启用镜像并做并发测速优选；否则严格只走 GitHub 直连
    let candidates = probe_candidate_order(build_download_candidates(
        &url,
        authoritative_sha256.is_some(),
    ))
    .await;

    let mut last_err = String::from("下载安装包失败，请检查网络或前往 GitHub 手动下载。");
    let mut hash_mismatch_seen = false;

    for candidate in candidates {
        if CANCEL_FLAG.load(Ordering::SeqCst) || DOWNLOAD_SEQ.load(Ordering::SeqCst) != run_id {
            let _ = tokio::fs::remove_file(&part_path).await;
            return Err("__CANCELLED__".to_string());
        }

        let _ = tokio::fs::remove_file(&part_path).await;
        let (mut resp, _) = match get_following_allowed_redirects(
            &client,
            &candidate.url,
            "application/octet-stream",
            candidate.is_mirror,
        )
        .await
        {
            Ok(pair) => pair,
            Err(err) => {
                last_err = err;
                continue;
            }
        };
        if !resp.status().is_success() {
            last_err = format!(
                "通过{}下载失败（HTTP {}）。",
                candidate.label,
                resp.status().as_u16()
            );
            continue;
        }

        let content_len = resp.content_length().unwrap_or(0);
        let total_bytes: i64 = if content_len > 0 {
            content_len as i64
        } else if let Some(exp) = expected_size.filter(|&s| s > 0) {
            exp as i64
        } else {
            -1
        };

        let mut file = match tokio::fs::File::create(&part_path).await {
            Ok(f) => f,
            Err(e) => return Err(format!("创建临时安装包失败: {e}")),
        };
        let mut hasher = Sha256::new();
        let mut bytes_written: u64 = 0;
        let started_at = Instant::now();
        let mut last_emit = Instant::now();

        let _ = app.emit(
            PROGRESS_EVENT_NAME,
            UpdateProgressPayload {
                bytes_written: 0,
                total_bytes,
                percent: if total_bytes > 0 { Some(0) } else { None },
                file_name: safe_name.clone(),
                speed_bps: None,
                source_label: Some(candidate.label.clone()),
            },
        );

        let mut stream_failed = false;
        loop {
            if CANCEL_FLAG.load(Ordering::SeqCst) || DOWNLOAD_SEQ.load(Ordering::SeqCst) != run_id {
                drop(file);
                let _ = tokio::fs::remove_file(&part_path).await;
                return Err("__CANCELLED__".to_string());
            }
            let chunk = match resp.chunk().await {
                Ok(Some(c)) => c,
                Ok(None) => break,
                Err(err) => {
                    last_err = format!("{}下载中断: {err}", candidate.label);
                    stream_failed = true;
                    break;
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
                let elapsed = started_at.elapsed().as_secs_f64();
                let speed_bps = if elapsed >= 0.25 && bytes_written > 0 {
                    Some((bytes_written as f64 / elapsed).round() as u64)
                } else {
                    None
                };
                let percent = if total_bytes > 0 {
                    Some(
                        ((bytes_written as f64 / total_bytes as f64) * 100.0)
                            .round()
                            .clamp(0.0, 100.0) as u8,
                    )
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
                        speed_bps,
                        source_label: Some(candidate.label.clone()),
                    },
                );
                last_emit = Instant::now();
            }
        }

        if stream_failed {
            drop(file);
            let _ = tokio::fs::remove_file(&part_path).await;
            continue;
        }
        if let Err(e) = file.flush().await {
            drop(file);
            let _ = tokio::fs::remove_file(&part_path).await;
            return Err(format!("刷新安装包缓存失败: {e}"));
        }
        drop(file);

        if bytes_written == 0 {
            let _ = tokio::fs::remove_file(&part_path).await;
            last_err = format!("{}返回空文件，已尝试切换线路。", candidate.label);
            continue;
        }

        let actual_sha256 = hex::encode(hasher.finalize());
        let mut checksum_verified = false;
        if let Some(ref expected) = authoritative_sha256 {
            if expected != &actual_sha256 {
                hash_mismatch_seen = true;
                let _ = tokio::fs::remove_file(&part_path).await;
                last_err = format!(
                    "{}校验失败（SHA-256 不匹配），已丢弃并切换备用线路。",
                    candidate.label
                );
                continue;
            }
            checksum_verified = true;
        }

        let _ = tokio::fs::remove_file(&final_path).await;
        tokio::fs::rename(&part_path, &final_path)
            .await
            .map_err(|e| format!("保存安装包失败: {e}"))?;

        let elapsed = started_at.elapsed().as_secs_f64();
        let final_speed_bps = if elapsed >= 0.1 {
            Some((bytes_written as f64 / elapsed).round() as u64)
        } else {
            None
        };
        let _ = app.emit(
            PROGRESS_EVENT_NAME,
            UpdateProgressPayload {
                bytes_written,
                total_bytes: bytes_written as i64,
                percent: Some(100),
                file_name: safe_name.clone(),
                speed_bps: final_speed_bps,
                source_label: Some(candidate.label),
            },
        );

        return Ok(DownloadedInstallerResult {
            file_path: final_path.to_string_lossy().into_owned(),
            file_name: safe_name,
            size_bytes: bytes_written,
            sha256: actual_sha256,
            checksum_verified,
        });
    }

    let _ = tokio::fs::remove_file(&part_path).await;
    if hash_mismatch_seen {
        Err(
            "安装包完整性校验失败（SHA-256 不匹配），已取消安装，请重试或前往 GitHub 下载。"
                .to_string(),
        )
    } else {
        Err(last_err)
    }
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

    #[test]
    fn parses_manifest_json_and_validates_digests() {
        let json = serde_json::json!({
            "tag_name": "v5.14.0",
            "name": "晴语 v5.14.0",
            "body": "### 本版更新\n- 修复限流",
            "published_at": "2026-12-24T13:00:00Z",
            "html_url": "https://github.com/maobukeai/lumitalk/releases/tag/v5.14.0",
            "draft": false,
            "prerelease": false,
            "assets": [
                {
                    "name": "LumiTalk-5.14.0-windows-x64-setup.exe",
                    "browser_download_url": "https://github.com/maobukeai/lumitalk/releases/download/v5.14.0/LumiTalk-5.14.0-windows-x64-setup.exe",
                    "size": 5435378,
                    "content_type": "application/vnd.microsoft.portable-executable",
                    "digest": "sha256:aa000e1966a617c932359bafdeeb46db0ea433c78b6a2e34f79c9a5b1eadec11"
                }
            ]
        })
        .to_string();
        let parsed = parse_manifest_json(&json).expect("manifest should parse");
        assert_eq!(parsed.tag_name, "v5.14.0");
        assert_eq!(parsed.assets.len(), 1);
        assert_eq!(
            parsed.assets[0].digest.as_deref().and_then(is_valid_sha256_hex),
            Some("aa000e1966a617c932359bafdeeb46db0ea433c78b6a2e34f79c9a5b1eadec11".to_string())
        );
    }

    #[test]
    fn builds_mirror_candidates_only_when_hash_verified() {
        let url = "https://github.com/maobukeai/lumitalk/releases/download/v5.14.0/LumiTalk-5.14.0-windows-x64-setup.exe";
        let direct_only = build_download_candidates(url, false);
        assert_eq!(direct_only.len(), 1);
        assert!(!direct_only[0].is_mirror);

        let accelerated = build_download_candidates(url, true);
        assert_eq!(accelerated.len(), 3);
        assert!(accelerated[0].is_mirror);
        assert!(accelerated[1].is_mirror);
        assert!(!accelerated[2].is_mirror);
    }

    #[test]
    fn extracts_release_notes_from_html() {
        let html = r#"<div data-pjax="true" class="markdown-body my-3"><h3>新特性</h3><ul><li>更新加速</li></ul></div>"#;
        let notes = extract_release_notes_from_html(html);
        assert!(notes.contains("新特性"));
        assert!(notes.contains("更新加速"));
    }
}
