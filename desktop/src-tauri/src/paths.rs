use std::path::{Path, PathBuf};
use std::time::SystemTime;

/// 桌面端应用数据根目录（`%LOCALAPPDATA%/LumiTalk`）。
pub fn app_data_root() -> PathBuf {
    #[cfg(windows)]
    {
        if let Ok(local) = std::env::var("LOCALAPPDATA") {
            let trimmed = local.trim();
            if !trimmed.is_empty() {
                return PathBuf::from(trimmed).join("LumiTalk");
            }
        }
    }
    if let Ok(home) = std::env::var("HOME") {
        let trimmed = home.trim();
        if !trimmed.is_empty() {
            return PathBuf::from(trimmed).join(".local/share/LumiTalk");
        }
    }
    std::env::temp_dir().join("LumiTalk")
}

pub fn fqapi_data_dir() -> PathBuf {
    app_data_root().join("fqapi")
}

pub fn fqapi_plain_cache_dir() -> PathBuf {
    app_data_root().join("cache").join("fqapi_plain_v2")
}

pub fn legacy_fqapi_plain_cache_dir() -> PathBuf {
    app_data_root().join("cache").join("fqapi_plain")
}

pub fn huangguo_cover_cache_dir() -> PathBuf {
    app_data_root().join("cache").join("huangguo_covers")
}

pub fn comic_assets_dir() -> PathBuf {
    app_data_root().join("comic-assets")
}

pub fn audio_clips_dir() -> PathBuf {
    app_data_root().join("audio-clips")
}

pub fn updates_dir() -> PathBuf {
    app_data_root().join("updates")
}

/// 允许 `qingyu-media` 自定义协议读取的受控根目录白名单。
pub fn allowed_media_roots() -> Vec<PathBuf> {
    vec![
        fqapi_plain_cache_dir(),
        huangguo_cover_cache_dir(),
        comic_assets_dir(),
        audio_clips_dir(),
    ]
}

/// 净化单段文件/目录名，阻止路径穿越与非法字符。
pub fn sanitize_segment(raw: &str) -> String {
    let mut cleaned: String = raw
        .trim()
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
        cleaned = cleaned.replace("..", "_");
    }
    let trimmed = cleaned.trim_start_matches('.');
    let out: String = trimmed.chars().take(96).collect();
    if out.is_empty() {
        "item".to_string()
    } else {
        out
    }
}

/// 确保目标路径真实存在且位于白名单受控目录之内（防路径穿越与符号链接越界）。
pub fn resolve_allowed_media_path(raw_path: &str) -> Option<PathBuf> {
    let candidate = PathBuf::from(raw_path.trim());
    let canonical = std::fs::canonicalize(&candidate).ok()?;
    let meta = std::fs::metadata(&canonical).ok()?;
    if !meta.is_file() {
        return None;
    }
    for root in allowed_media_roots() {
        let Ok(canon_root) = std::fs::canonicalize(&root) else {
            continue;
        };
        if canonical.starts_with(&canon_root) {
            return Some(canonical);
        }
    }
    None
}

/// 按最久未修改顺序执行目录 LRU 清理，保留 `keep_path`。
pub async fn prune_cache_dir(dir: &Path, max_bytes: u64, keep_path: &Path) {
    let Ok(mut rd) = tokio::fs::read_dir(dir).await else {
        return;
    };
    let mut entries: Vec<(PathBuf, u64, SystemTime)> = Vec::new();
    let mut total: u64 = 0;
    while let Ok(Some(entry)) = rd.next_entry().await {
        let path = entry.path();
        let Ok(meta) = entry.metadata().await else {
            continue;
        };
        if !meta.is_file() {
            continue;
        }
        let len = meta.len();
        total = total.saturating_add(len);
        let modified = meta.modified().unwrap_or(SystemTime::UNIX_EPOCH);
        entries.push((path, len, modified));
    }
    if total <= max_bytes {
        return;
    }
    entries.sort_by_key(|(_, _, mtime)| *mtime);
    for (path, len, _) in entries {
        if total <= max_bytes {
            break;
        }
        if path == keep_path {
            continue;
        }
        if tokio::fs::remove_file(&path).await.is_ok() {
            total = total.saturating_sub(len);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitize_segment_blocks_traversal() {
        assert_eq!(sanitize_segment("../etc/passwd"), "__etc_passwd");
        assert_eq!(sanitize_segment("..hidden"), "_hidden");
        assert_eq!(sanitize_segment("  "), "item");
        assert_eq!(sanitize_segment("ch_01-page.02"), "ch_01-page.02");
    }
}
