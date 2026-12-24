use std::collections::BTreeSet;
use std::path::PathBuf;

use keyring::Entry;

use crate::paths;

const KEYRING_SERVICE: &str = "com.lumitalk.secrets";
const KEY_PREFIX: &str = "lumitalk.apikey.";

/// 与前端 `buildSecureStoreKey` 完全对齐的键名编码。
fn encode_key(endpoint_id: &str) -> Result<String, String> {
    let clean = endpoint_id.trim();
    if clean.is_empty() {
        return Err("endpointId 不能为空。".to_string());
    }
    let mut safe = String::with_capacity(KEY_PREFIX.len() + clean.len());
    safe.push_str(KEY_PREFIX);
    for ch in clean.chars() {
        if ch.is_ascii_alphanumeric() || ch == '.' || ch == '-' {
            safe.push(ch);
        } else {
            safe.push_str(&format!("_x{:x}_", ch as u32));
        }
    }
    Ok(safe)
}

/// 仅记录已写入凭据管理器的非敏感键名索引，供 `secret_clear_all` 彻底清理（绝不存明文 Key）。
fn index_file() -> PathBuf {
    paths::app_data_root().join("secret_index.json")
}

fn read_index() -> BTreeSet<String> {
    let path = index_file();
    std::fs::read_to_string(path)
        .ok()
        .and_then(|s| serde_json::from_str::<BTreeSet<String>>(&s).ok())
        .unwrap_or_default()
}

fn write_index(keys: &BTreeSet<String>) {
    let path = index_file();
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    if let Ok(json) = serde_json::to_string(keys) {
        let _ = std::fs::write(path, json);
    }
}

fn entry_for(encoded_key: &str) -> Result<Entry, String> {
    Entry::new(KEYRING_SERVICE, encoded_key).map_err(|_| "无法访问系统凭据管理器。".to_string())
}

#[tauri::command]
pub fn secret_get(endpoint_id: String) -> Result<Option<String>, String> {
    let key = encode_key(&endpoint_id)?;
    let entry = entry_for(&key)?;
    match entry.get_password() {
        Ok(val) if !val.is_empty() => Ok(Some(val)),
        Ok(_) => Ok(None),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(_) => Err("读取系统凭据失败。".to_string()),
    }
}

#[tauri::command]
pub fn secret_set(endpoint_id: String, api_key: String) -> Result<(), String> {
    let clean_key = api_key.trim();
    if clean_key.is_empty() {
        return Err("API Key 不能为空。".to_string());
    }
    let key = encode_key(&endpoint_id)?;
    let entry = entry_for(&key)?;
    entry
        .set_password(clean_key)
        .map_err(|_| "写入系统凭据失败。".to_string())?;
    let mut idx = read_index();
    idx.insert(key);
    write_index(&idx);
    Ok(())
}

#[tauri::command]
pub fn secret_delete(endpoint_id: String) -> Result<(), String> {
    let key = encode_key(&endpoint_id)?;
    let entry = entry_for(&key)?;
    match entry.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => {}
        Err(_) => return Err("删除系统凭据失败。".to_string()),
    }
    let mut idx = read_index();
    if idx.remove(&key) {
        write_index(&idx);
    }
    Ok(())
}

#[tauri::command]
pub fn secret_has(endpoint_id: String) -> Result<bool, String> {
    Ok(secret_get(endpoint_id)?.is_some())
}

#[tauri::command]
pub fn secret_clear_all() -> Result<(), String> {
    let idx = read_index();
    for key in idx {
        if let Ok(entry) = entry_for(&key) {
            let _ = entry.delete_credential();
        }
    }
    write_index(&BTreeSet::new());
    Ok(())
}
