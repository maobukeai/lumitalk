use std::io::{BufReader, BufWriter, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;

use aes::cipher::{block_padding::NoPadding, BlockDecryptMut, KeyIvInit};
use fqapi_core::device::MIN_POOL_SIZE;
use fqapi_core::dispatch::{self, Request, ResponseBody};
use fqapi_core::endpoints::video::apply_cenc_index;
use fqapi_core::runtime;
use fqapi_core::server::ListenMode;
use once_cell::sync::OnceCell;
use rand::RngCore;
use sha2::{Digest, Sha256};
use tokio::sync::Mutex;
use url::Url;

use crate::paths;

type Aes128CbcDec = cbc::Decryptor<aes::Aes128>;

const MAX_PLAIN_CACHE_BYTES: u64 = 280 * 1024 * 1024;
const MAX_COVER_CACHE_BYTES: u64 = 64 * 1024 * 1024;
const MAX_COVER_BYTES: usize = 10 * 1024 * 1024;
const STREAM_CHUNK_BYTES: usize = 1024 * 1024;
const REQUEST_TIMEOUT_SECS: u64 = 60;

const HUANGGUO_COVER_KEY: &[u8; 16] = b"f5d965df75336270";
const HUANGGUO_COVER_IV: &[u8; 16] = b"97b60394abc2fbe1";

static INIT_LOCK: OnceCell<Mutex<()>> = OnceCell::new();
static COVER_PRUNE_COUNTER: AtomicU64 = AtomicU64::new(0);

fn init_lock() -> &'static Mutex<()> {
    INIT_LOCK.get_or_init(|| Mutex::new(()))
}

fn write_if_missing(path: &Path, contents: &str) -> Result<(), String> {
    if path.exists() {
        return Ok(());
    }
    std::fs::write(path, contents).map_err(|e| format!("write {}: {e}", path.display()))
}

fn get_or_create_pool_key_hex(data_dir: &Path) -> Result<String, String> {
    let key_file = data_dir.join("pool.key");
    if key_file.is_file() {
        let existing = std::fs::read_to_string(&key_file)
            .map_err(|e| format!("read pool.key: {e}"))?;
        let trimmed = existing.trim();
        if trimmed.len() == 64 && trimmed.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Ok(trimmed.to_ascii_lowercase());
        }
    }
    let mut bytes = [0u8; 32];
    rand::rngs::OsRng.fill_bytes(&mut bytes);
    let hex_str = hex::encode(bytes);
    std::fs::create_dir_all(data_dir).map_err(|e| format!("mkdir {}: {e}", data_dir.display()))?;
    std::fs::write(&key_file, &hex_str).map_err(|e| format!("write pool.key: {e}"))?;
    Ok(hex_str)
}

fn is_safe_item_id(value: &str) -> bool {
    let len = value.len();
    (6..=24).contains(&len) && value.bytes().all(|b| b.is_ascii_digit())
}

fn json_error(status: u16, msg: &str) -> String {
    serde_json::json!({
        "status": status,
        "error": msg,
        "body": null,
    })
    .to_string()
}

pub async fn ensure_initialized() -> Result<(), String> {
    if runtime::server().await.is_some() {
        return Ok(());
    }
    let _guard = init_lock().lock().await;
    if runtime::server().await.is_some() {
        return Ok(());
    }

    let data_dir = paths::fqapi_data_dir();
    let config_dir = data_dir.join("config");
    std::fs::create_dir_all(&config_dir)
        .map_err(|e| format!("create {}: {e}", config_dir.display()))?;

    let config_path = config_dir.join("config.json");
    write_if_missing(&config_path, "{\"algorithm_type\":\"8404\",\"port\":0}\n")?;
    let filter_path = config_dir.join("filter.json");
    write_if_missing(&filter_path, "{\"routes\":{}}\n")?;
    let pool_path = config_dir.join("device_pool.json");

    let pool_key_hex = get_or_create_pool_key_hex(&data_dir)?;
    let key_bytes = hex::decode(pool_key_hex.trim())
        .map_err(|e| format!("invalid pool key hex: {e}"))?;
    if key_bytes.len() != 32 {
        return Err("pool key must be 32 bytes".to_string());
    }
    runtime::set_device_pool_key(key_bytes)?;

    runtime::init_core(
        config_path.to_string_lossy().into_owned(),
        pool_path.to_string_lossy().into_owned(),
        filter_path.to_string_lossy().into_owned(),
        data_dir.to_string_lossy().into_owned(),
        0,
        ListenMode::Disabled,
        None,
    )
    .await?;

    let legacy_plain_dir = paths::legacy_fqapi_plain_cache_dir();
    if legacy_plain_dir.exists() {
        let _ = std::fs::remove_dir_all(&legacy_plain_dir);
    }

    if let Some(server) = runtime::server().await {
        let pool = Arc::clone(&server.ctx.pool);
        tokio::spawn(async move {
            let missing = MIN_POOL_SIZE.saturating_sub(pool.count().await);
            if missing > 0 {
                let _ = pool.refill(missing).await;
            }
        });
    }
    Ok(())
}

#[tauri::command]
pub async fn fqapi_init() -> Result<bool, String> {
    ensure_initialized().await?;
    Ok(true)
}

#[tauri::command]
pub async fn fqapi_dispatch_json(path: String, query: String) -> Result<String, String> {
    if let Err(e) = ensure_initialized().await {
        return Ok(json_error(503, &e));
    }
    let Some(server) = runtime::server().await else {
        return Ok(json_error(503, "嵌入式红果引擎尚未初始化"));
    };
    if !path.starts_with("/api/v1/") {
        return Ok(json_error(403, "Forbidden embedded path"));
    }
    // 嵌入式模式仅开放只读公开目录与播放接口，与 Android 保持一致
    if path.starts_with("/api/v1/account/") {
        return Ok(json_error(403, "Account routes disabled"));
    }
    let req = Request {
        method: "GET".to_string(),
        path,
        query,
        body: Vec::new(),
        headers: vec![("accept".to_string(), "application/json".to_string())],
    };
    let resp = match tokio::time::timeout(
        Duration::from_secs(REQUEST_TIMEOUT_SECS),
        dispatch::dispatch(&server, &req),
    )
    .await
    {
        Ok(r) => r,
        Err(_) => return Ok(json_error(504, "红果接口请求超时")),
    };
    let status = resp.status;
    let bytes = match resp.into_bytes().await {
        Ok(b) => b,
        Err(e) => return Ok(json_error(502, &e)),
    };
    let body_text = String::from_utf8_lossy(&bytes).into_owned();
    Ok(serde_json::json!({
        "status": status,
        "body": body_text,
    })
    .to_string())
}

#[tauri::command]
pub async fn fqapi_materialize_mp4(item_id: String, src_path: String) -> Result<String, String> {
    ensure_initialized().await?;
    if !is_safe_item_id(&item_id) {
        return Err("无效的视频 ID。".to_string());
    }
    if !src_path.starts_with("/src/") || src_path.contains("..") {
        return Err("无效的视频流路径。".to_string());
    }

    let out_dir = paths::fqapi_plain_cache_dir();
    tokio::fs::create_dir_all(&out_dir)
        .await
        .map_err(|e| format!("mkdir {}: {e}", out_dir.display()))?;
    let out: PathBuf = out_dir.join(format!("{item_id}.mp4"));

    if let Ok(meta) = tokio::fs::metadata(&out).await {
        if meta.is_file() && meta.len() > 1024 {
            return Ok(out.to_string_lossy().into_owned());
        }
    }

    let Some(server) = runtime::server().await else {
        return Err("嵌入式红果引擎尚未初始化".to_string());
    };
    let req = Request {
        method: "GET".to_string(),
        path: src_path,
        query: String::new(),
        body: Vec::new(),
        headers: Vec::new(),
    };
    let resp = tokio::time::timeout(
        Duration::from_secs(REQUEST_TIMEOUT_SECS),
        dispatch::dispatch(&server, &req),
    )
    .await
    .map_err(|_| "视频流解密超时".to_string())?;

    if resp.status >= 400 {
        let status = resp.status;
        let msg = resp
            .into_bytes()
            .await
            .map(|b| String::from_utf8_lossy(&b).into_owned())
            .unwrap_or_default();
        return Err(format!("视频流读取失败（HTTP {status}）：{msg}"));
    }

    let tmp_path = out.with_extension("mp4.tmp");
    let out_for_write = out.clone();
    let tmp_for_write = tmp_path.clone();
    let body = resp.body;

    tokio::task::spawn_blocking(move || -> Result<(), String> {
        let raw_dst = std::fs::File::create(&tmp_for_write)
            .map_err(|e| format!("create tmp: {e}"))?;
        let mut dst = BufWriter::with_capacity(STREAM_CHUNK_BYTES, raw_dst);

        let write_res: Result<(), String> = match body {
            ResponseBody::Bytes(bytes) => dst
                .write_all(&bytes)
                .map_err(|e| format!("write bytes: {e}")),
            ResponseBody::File {
                path,
                offset,
                length,
                ..
            } => {
                let raw_src =
                    std::fs::File::open(&path).map_err(|e| format!("open src: {e}"))?;
                let mut src = BufReader::with_capacity(STREAM_CHUNK_BYTES, raw_src);
                if offset > 0 {
                    src.seek(SeekFrom::Start(offset))
                        .map_err(|e| format!("seek src: {e}"))?;
                }
                let mut remaining = length;
                let mut buf = vec![0u8; STREAM_CHUNK_BYTES];
                let mut err: Option<String> = None;
                while remaining > 0 {
                    let want = (remaining as usize).min(buf.len());
                    match src.read_exact(&mut buf[..want]) {
                        Ok(_) => {
                            if let Err(e) = dst.write_all(&buf[..want]) {
                                err = Some(format!("write chunk: {e}"));
                                break;
                            }
                            remaining -= want as u64;
                        }
                        Err(e) => {
                            err = Some(format!("read src: {e}"));
                            break;
                        }
                    }
                }
                match err {
                    Some(e) => Err(e),
                    None => Ok(()),
                }
            }
            ResponseBody::FileDecrypted {
                path,
                offset,
                length,
                index,
                key,
                ..
            } => {
                let raw_src =
                    std::fs::File::open(&path).map_err(|e| format!("open enc src: {e}"))?;
                let mut src = BufReader::with_capacity(STREAM_CHUNK_BYTES, raw_src);
                if offset > 0 {
                    src.seek(SeekFrom::Start(offset))
                        .map_err(|e| format!("seek enc src: {e}"))?;
                }
                let mut cursor = offset;
                let mut remaining = length;
                let mut buf = vec![0u8; STREAM_CHUNK_BYTES];
                let mut err: Option<String> = None;
                while remaining > 0 {
                    let want = (remaining as usize).min(buf.len());
                    match src.read_exact(&mut buf[..want]) {
                        Ok(_) => {
                            if let Err(e) = apply_cenc_index(&mut buf[..want], cursor, &index, &key)
                            {
                                err = Some(format!("decrypt chunk: {e}"));
                                break;
                            }
                            if let Err(e) = dst.write_all(&buf[..want]) {
                                err = Some(format!("write dec chunk: {e}"));
                                break;
                            }
                            cursor += want as u64;
                            remaining -= want as u64;
                        }
                        Err(e) => {
                            err = Some(format!("read enc src: {e}"));
                            break;
                        }
                    }
                }
                match err {
                    Some(e) => Err(e),
                    None => Ok(()),
                }
            }
        };

        if let Err(e) = write_res {
            drop(dst);
            let _ = std::fs::remove_file(&tmp_for_write);
            return Err(e);
        }
        dst.flush().map_err(|e| format!("flush tmp: {e}"))?;
        drop(dst);
        std::fs::rename(&tmp_for_write, &out_for_write).map_err(|e| format!("rename mp4: {e}"))
    })
    .await
    .map_err(|e| format!("materialize join: {e}"))??;

    // 后台异步清理旧缓存，不阻塞返回播放地址
    let out_dir_prune = out_dir.clone();
    let out_prune = out.clone();
    let item_id_prune = item_id.clone();
    tokio::spawn(async move {
        paths::prune_cache_dir(&out_dir_prune, MAX_PLAIN_CACHE_BYTES, &out_prune).await;
        if let Some(enc_dir) = runtime::media_cache_dir() {
            let keep_enc = enc_dir.join(format!("{item_id_prune}.mp4"));
            paths::prune_cache_dir(&enc_dir, MAX_PLAIN_CACHE_BYTES, &keep_enc).await;
        }
    });

    Ok(out.to_string_lossy().into_owned())
}

fn detect_image_ext(buf: &[u8]) -> Option<&'static str> {
    if buf.len() < 12 {
        return None;
    }
    if buf[0] == 0xff && buf[1] == 0xd8 && buf[2] == 0xff {
        return Some("jpg");
    }
    if buf[0] == 0x89 && buf[1] == 0x50 && buf[2] == 0x4e && buf[3] == 0x47 {
        return Some("png");
    }
    if &buf[0..4] == b"RIFF" && &buf[8..12] == b"WEBP" {
        return Some("webp");
    }
    if &buf[0..4] == b"GIF8" {
        return Some("gif");
    }
    None
}

pub fn decrypt_huangguo_cover_bytes(raw: &[u8]) -> Option<(Vec<u8>, &'static str)> {
    if let Some(ext) = detect_image_ext(raw) {
        return Some((raw.to_vec(), ext));
    }
    if raw.is_empty() || raw.len() % 16 != 0 {
        return None;
    }
    let mut buf = raw.to_vec();
    let dec = Aes128CbcDec::new(HUANGGUO_COVER_KEY.into(), HUANGGUO_COVER_IV.into());
    dec.decrypt_padded_mut::<NoPadding>(&mut buf).ok()?;

    // 容错去除 PKCS7 padding
    if let Some(&pad) = buf.last() {
        let pad_len = pad as usize;
        if (1..=16).contains(&pad_len) && buf.len() >= pad_len {
            let valid = buf[buf.len() - pad_len..].iter().all(|&b| b == pad);
            if valid {
                buf.truncate(buf.len() - pad_len);
            }
        }
    }
    let ext = detect_image_ext(&buf)?;
    if ext == "jpg" {
        if let Some(pos) = buf.windows(2).rposition(|w| w == [0xff, 0xd9]) {
            buf.truncate(pos + 2);
        }
    }
    Some((buf, ext))
}

#[tauri::command]
pub async fn fqapi_decrypt_huangguo_cover(cover_url: String) -> Result<String, String> {
    let parsed = Url::parse(cover_url.trim()).map_err(|_| "无效的封面 URL。".to_string())?;
    let host = parsed.host_str().unwrap_or("").to_ascii_lowercase();
    if parsed.scheme() != "https" || !(host == "hfdqcn.cn" || host.ends_with(".hfdqcn.cn")) {
        return Ok(cover_url);
    }

    let cache_dir = paths::huangguo_cover_cache_dir();
    tokio::fs::create_dir_all(&cache_dir)
        .await
        .map_err(|e| format!("mkdir cover cache: {e}"))?;

    let mut hasher = Sha256::new();
    hasher.update(cover_url.as_bytes());
    let key_hex = hex::encode(hasher.finalize());

    for ext in ["jpg", "png", "webp", "gif"] {
        let candidate = cache_dir.join(format!("{key_hex}.{ext}"));
        if let Ok(meta) = tokio::fs::metadata(&candidate).await {
            if meta.is_file() && meta.len() > 128 {
                return Ok(candidate.to_string_lossy().into_owned());
            }
        }
    }

    // 复用全局连接池（TCP/TLS keep-alive），避免每张封面重建 reqwest::Client
    let client = crate::proxy_protocol::get_client(false)?;
    let resp = client
        .get(parsed.clone())
        .header("Referer", "https://huangguoai.com/")
        .header("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36")
        .send()
        .await
        .map_err(|e| format!("下载封面失败: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("封面下载失败（HTTP {}）", resp.status().as_u16()));
    }
    let raw = resp
        .bytes()
        .await
        .map_err(|e| format!("读取封面失败: {e}"))?;
    if raw.len() > MAX_COVER_BYTES {
        return Err("封面体积超过 10MB 上限。".to_string());
    }

    let (decoded, ext) = decrypt_huangguo_cover_bytes(&raw)
        .ok_or_else(|| "黄果封面解密失败。".to_string())?;
    let out = cache_dir.join(format!("{key_hex}.{ext}"));
    tokio::fs::write(&out, &decoded)
        .await
        .map_err(|e| format!("保存封面缓存失败: {e}"))?;
    // 每写入 40 张封面执行一次目录 LRU 淘汰，避免高频磁盘枚举阻塞滚动首帧
    if COVER_PRUNE_COUNTER.fetch_add(1, Ordering::Relaxed) % 40 == 0 {
        paths::prune_cache_dir(&cache_dir, MAX_COVER_CACHE_BYTES, &out).await;
    }
    Ok(out.to_string_lossy().into_owned())
}

pub async fn shutdown() {
    let _ = runtime::shutdown().await;
}

#[cfg(test)]
mod tests {
    use super::*;
    use aes::cipher::BlockEncryptMut;
    type Aes128CbcEnc = cbc::Encryptor<aes::Aes128>;

    #[test]
    fn decrypt_huangguo_roundtrip_jpeg() {
        let mut plain = vec![0xffu8, 0xd8, 0xff, 0xe0, 0, 16, b'J', b'F', b'I', b'F', 0, 1, 0x11, 0x22, 0xff, 0xd9];
        let pad_len = 16 - (plain.len() % 16);
        plain.extend(std::iter::repeat(pad_len as u8).take(pad_len));
        let mut enc_buf = plain.clone();
        let enc = Aes128CbcEnc::new(HUANGGUO_COVER_KEY.into(), HUANGGUO_COVER_IV.into());
        enc.encrypt_padded_mut::<NoPadding>(&mut enc_buf, plain.len())
            .expect("encrypt");

        let (dec, ext) = decrypt_huangguo_cover_bytes(&enc_buf).expect("decrypt");
        assert_eq!(ext, "jpg");
        assert_eq!(&dec[0..3], &[0xff, 0xd8, 0xff]);
        assert_eq!(&dec[dec.len() - 2..], &[0xff, 0xd9]);
    }
}
