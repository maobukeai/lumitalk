mod fqapi_bridge;
mod media_protocol;
mod memory_mgr;
mod paths;
mod proxy_protocol;
mod secrets_cmd;
mod storage_cmd;
mod updater_cmd;
mod window_cmd;

use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

use tauri::{Manager, WindowEvent};

static FOCUS_EPOCH: AtomicU64 = AtomicU64::new(0);

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // 显式安装 rustls ring 加密提供者，保证 reqwest 与 fqapi_core 共用且不 panic
    let _ = rustls::crypto::ring::default_provider().install_default();

    tauri::Builder::default()
        .register_asynchronous_uri_scheme_protocol("qingyu-proxy", |_ctx, req, responder| {
            proxy_protocol::handle_scheme_request(req, responder);
        })
        .register_asynchronous_uri_scheme_protocol("qingyu-media", |_ctx, req, responder| {
            media_protocol::handle_scheme_request(req, responder);
        })
        .on_window_event(|window, event| {
            if let Some(webview_win) = window.app_handle().get_webview_window(window.label()) {
                match event {
                    WindowEvent::Focused(true) => {
                        FOCUS_EPOCH.fetch_add(1, Ordering::SeqCst);
                        memory_mgr::set_memory_target_low(&webview_win, false);
                    }
                    WindowEvent::Focused(false) => {
                        let epoch = FOCUS_EPOCH.fetch_add(1, Ordering::SeqCst) + 1;
                        let win_clone = webview_win.clone();
                        tauri::async_runtime::spawn(async move {
                            tokio::time::sleep(Duration::from_secs(15)).await;
                            if FOCUS_EPOCH.load(Ordering::SeqCst) == epoch {
                                memory_mgr::set_memory_target_low(&win_clone, true);
                            }
                        });
                    }
                    WindowEvent::Resized(_) => {
                        if webview_win.is_minimized().unwrap_or(false) {
                            FOCUS_EPOCH.fetch_add(1, Ordering::SeqCst);
                            memory_mgr::set_memory_target_low(&webview_win, true);
                        }
                    }
                    WindowEvent::CloseRequested { .. } => {
                        tauri::async_runtime::block_on(fqapi_bridge::shutdown());
                    }
                    _ => {}
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            fqapi_bridge::fqapi_init,
            fqapi_bridge::fqapi_dispatch_json,
            fqapi_bridge::fqapi_materialize_mp4,
            fqapi_bridge::fqapi_decrypt_huangguo_cover,
            secrets_cmd::secret_get,
            secrets_cmd::secret_set,
            secrets_cmd::secret_delete,
            secrets_cmd::secret_has,
            secrets_cmd::secret_clear_all,
            storage_cmd::comic_asset_save,
            storage_cmd::comic_asset_get_path,
            storage_cmd::comic_asset_delete_book,
            storage_cmd::comic_asset_clear_all,
            storage_cmd::audio_clip_save,
            window_cmd::window_start_drag,
            window_cmd::window_minimize,
            window_cmd::window_toggle_maximize,
            window_cmd::window_is_maximized,
            window_cmd::window_close,
            updater_cmd::app_get_version,
            updater_cmd::open_external_url,
            updater_cmd::updater_check_latest_fallback,
            updater_cmd::updater_download_windows_installer,
            updater_cmd::updater_cancel_download,
            updater_cmd::updater_launch_windows_installer,
            updater_cmd::updater_reveal_downloaded_file,
        ])
        .run(tauri::generate_context!())
        .expect("error while running LumiTalk desktop application");
}
