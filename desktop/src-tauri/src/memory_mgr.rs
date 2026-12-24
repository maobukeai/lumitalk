use tauri::WebviewWindow;

/// 无感调整 WebView2 内存目标级别：
/// - 窗口最小化或失焦时设为 `Low`，让内核把空闲堆页主动还给 Windows；
/// - 回到前台立即恢复 `Normal`，不销毁页面、不丢滚动位置、不关毛玻璃。
#[cfg(windows)]
pub fn set_memory_target_low(window: &WebviewWindow, low: bool) {
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        ICoreWebView2_19, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW,
        COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL,
    };
    use windows_core::Interface;

    let _ = window.with_webview(move |webview| unsafe {
        if let Ok(core) = webview.controller().CoreWebView2() {
            if let Ok(core19) = core.cast::<ICoreWebView2_19>() {
                let level = if low {
                    COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW
                } else {
                    COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL
                };
                let _ = core19.SetMemoryUsageTargetLevel(level);
            }
        }
    });
}

#[cfg(not(windows))]
pub fn set_memory_target_low(_window: &WebviewWindow, _low: bool) {}
