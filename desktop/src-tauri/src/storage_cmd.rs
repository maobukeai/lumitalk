use base64::{engine::general_purpose::STANDARD, Engine as _};

use crate::paths;

const MAX_COMIC_PAGE_BYTES: usize = 30 * 1024 * 1024;
const MAX_AUDIO_CLIP_BYTES: usize = 50 * 1024 * 1024;

fn mime_to_image_ext(mime: &str) -> &'static str {
    let lower = mime.to_ascii_lowercase();
    if lower.contains("png") {
        "png"
    } else if lower.contains("webp") {
        "webp"
    } else if lower.contains("gif") {
        "gif"
    } else if lower.contains("avif") {
        "avif"
    } else if lower.contains("bmp") {
        "bmp"
    } else {
        "jpg"
    }
}

fn mime_to_audio_ext(mime: &str) -> &'static str {
    let lower = mime.to_ascii_lowercase();
    if lower.contains("mp4") || lower.contains("m4a") {
        "m4a"
    } else if lower.contains("ogg") {
        "ogg"
    } else if lower.contains("mpeg") || lower.contains("mp3") {
        "mp3"
    } else {
        "webm"
    }
}

#[tauri::command]
pub async fn comic_asset_save(
    book_id: String,
    asset_key: String,
    mime_type: String,
    data_base64: String,
) -> Result<String, String> {
    let bytes = STANDARD
        .decode(data_base64.trim())
        .map_err(|e| format!("解码漫画图片失败: {e}"))?;
    if bytes.is_empty() || bytes.len() > MAX_COMIC_PAGE_BYTES {
        return Err("漫画图片体积异常（超过 30MB 上限）。".to_string());
    }
    let dir = paths::comic_assets_dir().join(paths::sanitize_segment(&book_id));
    tokio::fs::create_dir_all(&dir)
        .await
        .map_err(|e| format!("创建漫画目录失败: {e}"))?;
    let ext = mime_to_image_ext(&mime_type);
    let file = dir.join(format!("{}.{ext}", paths::sanitize_segment(&asset_key)));
    tokio::fs::write(&file, &bytes)
        .await
        .map_err(|e| format!("写入漫画图片失败: {e}"))?;
    Ok(file.to_string_lossy().into_owned())
}

#[tauri::command]
pub async fn comic_asset_get_path(
    book_id: String,
    asset_key: String,
) -> Result<Option<String>, String> {
    let dir = paths::comic_assets_dir().join(paths::sanitize_segment(&book_id));
    let base = paths::sanitize_segment(&asset_key);
    for ext in ["jpg", "png", "webp", "gif", "avif", "bmp"] {
        let candidate = dir.join(format!("{base}.{ext}"));
        if let Ok(meta) = tokio::fs::metadata(&candidate).await {
            if meta.is_file() && meta.len() > 0 {
                return Ok(Some(candidate.to_string_lossy().into_owned()));
            }
        }
    }
    Ok(None)
}

#[tauri::command]
pub async fn comic_asset_delete_book(book_id: String) -> Result<(), String> {
    let dir = paths::comic_assets_dir().join(paths::sanitize_segment(&book_id));
    if dir.exists() {
        tokio::fs::remove_dir_all(&dir)
            .await
            .map_err(|e| format!("清理漫画缓存失败: {e}"))?;
    }
    Ok(())
}

#[tauri::command]
pub async fn comic_asset_clear_all() -> Result<(), String> {
    let dir = paths::comic_assets_dir();
    if dir.exists() {
        tokio::fs::remove_dir_all(&dir)
            .await
            .map_err(|e| format!("清空漫画缓存失败: {e}"))?;
    }
    Ok(())
}

#[tauri::command]
pub async fn audio_clip_save(
    id: String,
    mime_type: String,
    data_base64: String,
) -> Result<String, String> {
    let bytes = STANDARD
        .decode(data_base64.trim())
        .map_err(|e| format!("解码录音数据失败: {e}"))?;
    if bytes.is_empty() || bytes.len() > MAX_AUDIO_CLIP_BYTES {
        return Err("录音文件体积异常（超过 50MB 上限）。".to_string());
    }
    let dir = paths::audio_clips_dir();
    tokio::fs::create_dir_all(&dir)
        .await
        .map_err(|e| format!("创建录音目录失败: {e}"))?;
    let ext = mime_to_audio_ext(&mime_type);
    let file = dir.join(format!("{}.{ext}", paths::sanitize_segment(&id)));
    tokio::fs::write(&file, &bytes)
        .await
        .map_err(|e| format!("保存录音文件失败: {e}"))?;
    Ok(file.to_string_lossy().into_owned())
}
