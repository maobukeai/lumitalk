# 晴语版本记录

## 5.24.0

2026-12-30 发布。Android 包名为 `com.lumitalk.app`，版本码为 `52400`；Windows 桌面端标识为 `com.lumitalk.desktop`（Tauri 2.0 + WebView2）。

### 离线阅读、GB18030 编码与批量导入升级（双端同步）

- **GB18030 编码与文档解析增强**：新增 `src/infrastructure/documents/gb18030.ts`、`gb18030-index.json`、`bookTextEncoding.ts` 与 `scripts/build-gb18030-index.mjs`；升级 `documentParser.ts`、`sqliteRepository.ts`、`indexedDbRepository.ts` 与 `knowledgeUseCases.ts`。
- **目录批量导入与离线外壳加固**：新增 `importDirectory.ts`、`ImportDirectory.tsx`、`importSelection.ts` 与 `docs/offline-reader-validation.md`；升级 `browserShell.ts`、`offline-app-worker.js`、`app/(tabs)/knowledge.tsx` 与 `useAppStore.ts`。

### HLS 点播缓冲与播放稳定性优化

- **分段缓冲与传输调优**：优化 `hlsVodBuffer.ts`、`hlsSegmentTransfer.ts`、`videoPlaybackTuning.ts` 与 `VideoPlayer.web.tsx`，并补齐回归单测。

### 漫画目录、阅读复习与语音对话体验打磨

- **阅读与复习联动**：新增 `useComicDirectory.ts`、`ReadingReviewDateSheet.tsx`、`ReaderWindow.tsx` 与 `comicDirectory.test.ts`；升级双端 `ComicReader`、`WeReadFoliateReader`、`app/book/[id].tsx`、`app/quiz/index.tsx`、`checkinUseCases.ts`、`knowledgeEngine.ts`、`libraryEngine.ts` 与 `voiceSessionEngine.ts`。
- **核验与门禁脚本**：新增 `check-text-import.mjs`、`check-offline-downloads.mjs`、`check-reader-webview.mjs`、`check-comic-toc.mjs`、`check-comic-backup.mjs` 与 `check-offline-review.mjs`；全量 `npm test` 通过 214 个测试文件 / 2,148 项用例。

## 5.23.0

2026-12-29 发布。Android 包名为 `com.lumitalk.app`，版本码为 `52300`；Windows 桌面端标识为 `com.lumitalk.desktop`（Tauri 2.0 + WebView2）。

### 画质增强与超分渲染引擎（双端同步）

- **原生与 Web 画质增强**：新增 Android 原生渲染模块 `modules/qingyu-detail`（`DetailSurface.kt` / `QingyuDetailModule.kt`）与 Web/桌面端 `mediaSharpen.web.ts`、`animeWeights.web.ts`、`videoDetailRenderer.web.ts`（附 `assets/licenses/anime4k.txt` 许可说明）。
- **视频与漫画清晰度控制**：新增 `VideoQualityPanel.tsx`、`DownloadQualityBar.tsx`、`videoQuality.ts`、`detailBudget.ts`、`comicClarity.ts`、`useComicClarity.ts`、`NativeComicImage.tsx`、`docs/media-picture-quality.md` 与 `docs/media-quality-validation.md`。

### HLS 缓冲、离线下载与播放器体验升级

- **原生离线模块与分段缓冲**：新增 `modules/qingyu-offline/android`、`hlsVodBuffer.ts`、`hlsSegmentTransfer.ts`、`nativePlaybackStatus.ts`、`nativeVideoProgress.ts` 与 `src/infrastructure/offline/videoQuality.ts`；升级双端 `VideoPlayer`、`VideoLoadingOverlay.tsx`、`ShortDramaPlayerSheet.tsx`、`VideoDetailSheet.tsx`、`VideoEpisodePanel.tsx` 与 `DownloadPicker.tsx`。

### 漫画续读、数据备份与发布校验加固

- **阅读与备份增强**：新增 `comicAutoNextLogic.ts`、`comicChapterResume.ts`、`comicBackup.ts`、`narrationSession.ts`、`readingAnchor.ts`、`useReaderAnchor.ts` 与 `preferenceWrites.ts`；升级双端 `ComicReader`、`OnlineComicReader.tsx`、`foliateBookAdapter.ts`、`comicAssetStore.ts`、`secretStore.ts` 与 `useAppStore.ts`。
- **工程与质量门禁**：新增 `scripts/check-release-source.mjs`、`.github/workflows/verify.yml` 及画质/性能基准脚本与回归探测测试（196 个测试文件 / 1,967 项用例通过）。

## 5.22.0

2026-12-28 发布。Android 包名为 `com.lumitalk.app`，版本码为 `52200`；Windows 桌面端标识为 `com.lumitalk.desktop`（Tauri 2.0 + WebView2）。

### 影视播放与进度预览全面打磨（双端同步）

- **选集面板与叠加控制重构**：大幅升级 `VideoEpisodePanel.tsx`、`VideoPlayerOverlay.tsx`、`VideoGestureSurface.tsx`，新增 `useVideoOverlayControls.ts` 与 `mobileControlState.test.ts`；优化 `VideoSeekPreview.tsx`、`seekPreview.ts`、`VideoSpeedMicroBadge.tsx` 与双端 `VideoPlayer`。
- **短剧连滑与预热调优**：完善 `ShortDramaPlayerSheet.tsx`、`VideoDetailSheet.tsx`、`dramaOpening.ts`、`nativeDramaQueue.ts`、`videoPlaybackTuning.ts` 与 `videoPlaybackWarmup.ts`。

### 漫画阅读、电子书状态栏与下载中心升级

- **漫画滑动与阅读器手势**：新增 `NativeComicPageSlider.tsx`、`comicPageGesture.ts`、`useComicPageSwipe.ts`、`useReadingProgress.ts` 与 `readerStatusBarController.ts`；升级 `ComicReader`（双端）、`OnlineComicReader.tsx`、`ComicDetailHeroSheetContent.tsx`、`comicBuffer.ts`、`comicOpeningImage.ts`、`ReaderAaIsland.tsx`、`ReaderSettingsBentoSheet.tsx` 与 `WeReadFoliateReader`。
- **下载中心与缓存模式动效**：重做 `app/downloads.tsx`，新增 `CacheModeMotion.tsx`、`DownloadsMotion.tsx`、`downloadsScreenLogic.ts`、`episodeDownloadModeLogic.ts` 及对应单测。
- **书城与通用体验**：新增 `useGestureInterruption.ts`，升级 `store.tsx`、`storeSourcePrefs.ts`、`SourceMarketSheet.tsx`、`FollowedComicsSheet.tsx`、`FollowedMediaSheet.tsx`、`ScreenShell.tsx`、`AppLaunch.tsx` 与 `useAppTheme.ts`。

## 5.21.0

2026-12-28 发布。Android 包名为 `com.lumitalk.app`，版本码为 `52100`；Windows 桌面端标识为 `com.lumitalk.desktop`（Tauri 2.0 + WebView2）。

### 影视播放体验与移动端界面全面升级（双端同步）

- **3.0x 极速倍速与超薄横排倍速胶囊**：全端播放器（影视、短剧倍速循环、Web 端与历史倍速记忆）统一支持 `0.5x ~ 3.0x`；横屏/桌面倍速弹层重做为贴底单行横向半透胶囊条（`334×40px`），自带 `3.0x` 琥珀暖金高亮，竖屏抽屉同步收紧为 4 列紧凑网格。
- **Android 横屏透明断层修复与紧凑全览播放设置**：修复 Android 90° 旋转横屏下底栏与浮层毛玻璃出现半截透明断层的问题；横屏播放设置浮窗重构为单行全览紧凑面板（比例、自动连播、片头/片尾跳过、定时关闭一屏直达不截断）。
- **手机竖屏外置多行快选集与 3 列猜你喜欢**：手机竖屏播放页选集由单行横滑升级为外置自适应多行网格（每段 30 集 + 分段胶囊 + 正倒序切换 + 搜集入口）；「猜你喜欢 · 同源精选」在手机端调整为 3 列 × 2 行紧凑海报网格。
- **进度拖动预览与短剧原生连滑队列**：新增进度条拖动缩略预览 `VideoSeekPreview.tsx`、Android 原生连滑短剧播放舞台 `AndroidDramaStage.tsx` 与本地视频待命队列。

### 外观预设、动态图标、离线下载与漫画缓冲（双端同步）

- **外观预设与 6 款动态品牌图标**：新增 `app/appearance.tsx`、`modules/qingyu-appearance`（Android 原生图标切换插件）、6 套内置品牌图标与启动屏；全新重构应用更新弹窗（`AppUpdateModal.tsx` + `UpdateBrandMedallion.tsx`），品牌徽章实时同步当前设置图标；新增灵动音色声波图标 `LivingVoiceWaveIcon.tsx`。
- **离线下载中心与漫画双缓冲预加载**：新增 `app/downloads.tsx`、`modules/qingyu-offline`、`src/infrastructure/offline/` 与离线应用壳；新增漫画首图瞬开与双缓冲预加载引擎（`comicBuffer.ts` / `comicOpeningImage.ts`）以及书城横向筛选栏 `HorizontalChipRail.tsx`。

## 5.20.0

2026-12-27 发布。Android 包名为 `com.lumitalk.app`，版本码为 `52000`；Windows 桌面端标识为 `com.lumitalk.desktop`（Tauri 2.0 + WebView2）。

### 响应式布局与全端交互动效升级（双端同步）

- **视口自适应与滑动指示器**：新增 `src/theme/viewport.ts`、`SwitchIndicator.tsx`、`useSlidingIndicator.ts`、`preloadComponent.tsx`、`BookSourceWelcome.tsx`、`webControlKeys.ts` 与 `responsiveUi.test.ts`；全面升级 `store.tsx`、`CallHome.tsx`、`ScreenShell.tsx`、`knowledge.tsx`、`settings.tsx`、`care/[id].tsx` 与多标签页布局手感。

### 书库目录与视频播放性能重构

- **共享请求池与播放预热调优**：新增 `catalogBookIndex.ts`、`videoCatalogLoad.ts`、`catalogValidation.ts`、`catalogPreview.ts`、`sharedRequestPool.ts`、`yieldForInput.ts`、`playbackStandby.ts`、`PlaybackSheets.tsx`、`benchmark-playback.mjs` 与 `docs/playback-performance.md`。
- **客户端与播放器升级**：大幅优化 `videoPlaybackTuning.ts`、`videoPlaybackWarmup.ts`、`videoCatalogCache.ts`、`m3uPlaylistClient.ts`、`macCmsClient.ts`、双端 `VideoPlayer`、`ShortDramaPlayerSheet`、`VideoDetailSheet`、`bookSourceClient.ts` 与 `bookSourceStore.ts`。

### 阅读器选区与视觉体验打磨

- 新增 `selectionGeometry.ts`，升级 `WeReadFoliateReader.web.tsx`、`foliateBookAdapter.ts`、`readerVisualPrefs.ts`、`frostedGlass.ts` 与 `OrbArtwork.web.tsx`。

## 5.19.0

2026-12-26 发布。Android 包名为 `com.lumitalk.app`，版本码为 `51900`；Windows 桌面端标识为 `com.lumitalk.desktop`（Tauri 2.0 + WebView2）。

### 流式全站搜索与多源聚合提速（双端同步）

- **流式搜索引擎**：新增 `src/application/streamingSearchEngine.ts`（附单测），支持多影视/直播源并发检索与结果渐进渲染；同步升级 `macCmsClient.ts`、`m3uPlaylistClient.ts` 与 `app/(tabs)/store.tsx`。

### 全链路性能优化与稳定性加固

- **代理、缓存与渲染优化**：优化桌面端 `proxy_protocol.rs`、`fqapi_bridge.rs` 与 Android `QingyuFqapiModule.kt`，升级 `videoCatalogCache.ts`、`indexedDbRepository.ts`、`useAppStore.ts`、`metro.config.js`、`manwaImageDecoder.ts`、`comicAssetStore.ts`、`foliateBookAdapter.ts`、`BookCover.tsx`、`ComicPosterCard.tsx` 与 `VideoPosterCard.tsx`，新增 `performanceOptimizations.test.ts`。
- **播放器手势与亮度调节优化**：完善 `windowBrightness.ts`、`videoGestureEngine.ts`、`QingyuVoiceModule.kt`、`VideoDetailSheet.tsx`、`ShortDramaPlayerSheet.tsx` 与 `VideoPlayer.tsx`。

### 阅读器与多页面体验打磨

- 更新离线 WebView 阅读器内核（`readerWebViewHtml.ts` / `WeReadFoliateReader.tsx`），优化 `ReaderSettingsBentoSheet`、`BrightnessPillarSheet`、`ComicTocFloatingSheet`、`SourceMarketSheet`、`FrostedGlassBackdrop`、`ScreenShell`、`OrbArtwork.web`、`PracticeStudioView`、`knowledge`、`settings`、`speak`、`InCall` 与 `README.md`。

## 5.18.0

2026-12-26 发布。Android 包名为 `com.lumitalk.app`，版本码为 `51800`；Windows 桌面端标识为 `com.lumitalk.desktop`（Tauri 2.0 + WebView2）。

### 书城源切换动效、推荐排序与偏好记忆优化（双端同步）

- **丝滑源切换动效与逻辑**：新增 `SourceSwitcherMotion.tsx` 与 `sourceSwitcherLogic.ts`（附单测），优化 `SourceMarketSheet`、`SourceMarketFilters`、`store.tsx` 与 `storeSourcePrefs.ts` 的切换手感与状态记忆。
- **推荐引擎与引导升级**：完善 `sourceRecommendationEngine.ts`、`storeHeaderLogic.ts`、`storeOnboardingLogic.ts` 与 `StoreChannelOnboardingCard.tsx`。

### 视频倍速微徽章与手势体验优化

- **倍速微徽章**：新增 `VideoSpeedMicroBadge.tsx`（附单测），同步升级 `VideoGestureSurface`、`ShortDramaPlayerSheet`、`VideoDetailSheet`、`VideoPlayerOverlay` 与 `videoPlaybackTuning.ts`。

### 全端界面统一与移动端网页适配打磨

- 新增 `framedWebMobileSpec.test.ts` 规范校验；优化 `ScreenShell.tsx`、`CallHome.tsx`、`QuietTextStudioView.tsx`、`SettingsDataVaultCard.tsx`、`SettingsTextServiceCard.tsx`、`BookPickerSheet.tsx`、`GroundingScopeSheetContent.tsx`、`PracticeHistorySheet.tsx`、`WeReadFoliateReader`、`readingText.ts`、`careEngine.ts` 及多标签页体验细节。

## 5.17.0

2026-12-26 发布。Android 包名为 `com.lumitalk.app`，版本码为 `51700`；Windows 桌面端标识为 `com.lumitalk.desktop`（Tauri 2.0 + WebView2）。

### 阅读器与漫画体验全面升级（双端同步）

- **全新 Bento 阅读设置与亮度调节柱**：新增 `ReaderSettingsBentoSheet`、`BrightnessPillarSheet`、`ReaderAaIsland` 与 `windowBrightness`（支持系统级亮度调节），搭配磨砂玻璃材质（`FrostedGlassBackdrop` / `frostedGlass.ts`）与 `readerVisualPrefs`。
- **漫画目录浮层与追漫管理**：新增 `ComicTocFloatingSheet`、`ComicDetailHeroSheetContent`、`FollowedComicsSheet` 与 `comicSourceMetadata`；同步优化 `OnlineComicReader`、`ComicReader`、`ComicReader.web` 及离线 WebView 阅读器内核。
- **电子书详情与书源增强**：新增 `BookDetailHeroSheetContent` 与 `bookDetailLogic`，优化 `paginator.js` 翻页/自动阅读体验及 `mainlandNovelSources` / `luobaWebnovelSource` / `publicWebnovelSources`。

### 影视、短剧与手势播放升级

- **播放器手势与沉浸加载**：新增 `VideoGestureSurface`、`videoGestureEngine`（亮度/音量/进度手势）与 `VideoLoadingOverlay`；升级 `ShortDramaPlayerSheet`、`VideoDetailSheet`、`VideoPlayer` / `VideoPlayer.web` 与桌面代理 `proxy_protocol.rs`。
- **追剧/追漫管理与书城引导**：新增 `FollowedMediaSheet`、`StoreChannelOnboardingCard`、`sourceRecommendationEngine` 与 `storeHeaderLogic`。
- **原生模块更新**：同步更新 Android/iOS 原生模块 `QingyuVoiceModule` 与 `livePcm.ts`，新增 `RootOverlayPortal`。

### 对话、设置与学习工作台重构

- **选书与范围管理**：新增 `BookPickerSheet`、`GroundingScopeSheetContent`、`SectionConsentSheetContent` 及其纯逻辑模块与单测。
- **设置与练习工作台**：拆分 `SettingsTextServiceCard`、`SettingsDataVaultCard`、`QuietTextStudioView`、`PracticeStudioView` 与 `practiceHistoryViewLogic`，优化 `speak`、`settings`、`speech-settings`、`thought`、`care`、`knowledge`、`ProfileOverview` 与 `CallHome`。
- **更新检查与缓存**：优化 `appUpdater.ts`、`useAppStore.ts` 与 `videoCatalogCache.ts`；新增 17 套回归与纯逻辑单元测试。

## 5.16.0

2026-12-25 发布。Android 包名为 `com.lumitalk.app`，版本码为 `51600`；Windows 桌面端标识为 `com.lumitalk.desktop`（Tauri 2.0 + WebView2）。

### 统一离线阅读器内核（Android / iOS / 桌面端一致）

- **离线 WebView 阅读器打包脚本**：新增 `scripts/build-reader-webview.mjs`（`npm run reader:build-webview`），将网页/桌面端同一套 `WeReadFoliateReader.web.tsx` + `foliate-js` 引擎编译为完全离线的单文件 HTML（`src/components/reader/generated/readerWebViewHtml.ts`），零外部网络请求与本地端口，三端 UI 与排版引擎 100% 统一；同步补充主题/存储桥接垫片与 `unifiedReaderWebView` 单测。
- **漫画与电子书阅读器优化**：同步升级 `ComicReader`、`ComicReader.web`、`OnlineComicReader`、`ComicPageNavigator`、`ReaderAskAiSheet` 与 `WeReadFoliateReader`；更新桌面端 Tauri CSP `style-src` 支持 `blob:`/`data:`。

### 影视片单 SWR 秒开缓存与代理压缩加速（双端同步）

- **SWR 持久化片单快照**：新增 `src/infrastructure/video/videoCatalogCache.ts`（附单测），重启或切回近期看过的影视/短剧源时 10ms 内秒出上次片单与封面并后台静默刷新；有界 LRU（最多 8 个快照、单源 24 部、30 分钟有效期），隐私清空时一并清除。
- **桌面代理压缩与系统代理支持**：桌面端 `Cargo.toml` 为 `reqwest` 启用 `gzip` / `deflate` / `brotli` / `system-proxy`，同步优化 `proxy_protocol.rs`、`macCmsClient.ts`、`videoPlaybackTuning.ts` 与 `VideoPlayer.web.tsx`。

### 品牌图标重绘与多页面细节打磨

- 更新 `scripts/render-brand.mjs` 并重新生成全套应用与桌面端图标（`assets/brand/*`、`desktop/src-tauri/icons/*`）。
- 同步优化设置、语音设置、有声播放栏、书城筛选、历史弹窗、影视推荐、短剧播放器及多标签页界面细节。

## 5.15.0

2026-12-24 发布。Android 包名为 `com.lumitalk.app`，版本码为 `51500`；Windows 桌面端标识为 `com.lumitalk.desktop`（Tauri 2.0 + WebView2）。

### 免限流更新检查与加速镜像下载（桌面端与 Android 同步）

- **静态 `latest.json` 更新清单**：新增 `scripts/generate-release-manifest.mjs`，随 Release 发布包含完整更新日志、精确包体积与 SHA-256 摘要的 `latest.json`；客户端优先直读 `releases/latest/download/latest.json`，彻底绕开 GitHub API 每小时 60 次匿名限流。
- **加速镜像下载与严格防篡改校验**：仅在拿到权威 SHA-256 摘要（源自 `latest.json` 或 4s 超时预取的 `SHA256SUMS.txt`）时才启用 HTTPS 加速线路（`gh-proxy.com`、`ghfast.top`）；桌面端并发测速（4s HEAD 探测）优选最快节点，下载后严格核对 SHA-256，任意失败或校验不符自动丢弃并回退至 GitHub 官方直连。
- **更新体验优化**：更新弹窗实时展示下载速率（`MB/s`）与线路标签；发布页兜底支持从 HTML 提取更新说明正文并优化提示文案。

### 全端主题与页面视觉统一打磨

- 优化 `useAppTheme.ts` 与 `ScreenShell.tsx` 主题一致性，同步打磨对话、书城、书架、漫画/电子书阅读器、影视推荐、语音/模型设置、反馈、复习与个人页面等多处弹窗与卡片视觉细节。

## 5.14.0

2026-12-24 发布。Android 包名为 `com.lumitalk.app`，版本码为 `51400`；Windows 桌面端标识为 `com.lumitalk.desktop`（Tauri 2.0 + WebView2）。

### 书城源记忆、视频最高清起播与双端横竖屏体验升级

- **发现页频道与书源记忆**：新增 `storeSourcePrefs.ts`（附单测），跨会话记住上次使用的发现页频道、各频道上次选中的源 ID（含点播/直播分模式记忆）及图书全站聚合开关。
- **视频最高清起播与短剧横竖屏自适应**：
  - `videoResolution.ts` 新增 `selectBestHlsLevel`，在保留降级档位的前提下优先选取最高清 HLS 档位起播；同步更新桌面端 `proxy_protocol.rs` 与 `VideoPlayer` / `VideoPlayer.web` / `VideoPlaybackOptions` / `VideoEpisodePanel` / `VideoPlayerOverlay`。
  - `shortDramaPlayerLogic.ts` 新增横屏画幅自动识别（`isLandscapeVideoResolution`）、旋转满屏舞台布局（`resolveDramaStageLayout`）与智能比例适配；`app.json` `orientation` 改为 `default` 支持自动横竖屏。
- **主题与多页面打磨**：优化 `useAppTheme.ts` 及书城、对话、语音设置、书架、复习计划与个人总览页的排版与视觉细节。

## 5.13.0

2026-12-24 发布。Android 包名为 `com.lumitalk.app`，版本码为 `51300`；Windows 桌面端标识为 `com.lumitalk.desktop`（Tauri 2.0 + WebView2）。

### 影视与短剧全链路预热加速（桌面端与 Android 同步）

- **全链路预热调度器**：新增 `videoPlaybackWarmup.ts`，在目录刷新后自动预热 `hls.js`、提前预连接首屏 CDN（DNS/TLS）、冷启内置短剧引擎并预拉首推剧分集目录；点击影片瞬间与弹窗动画并行提前解析播放地址 / 清单；短剧沉浸播放空闲期轻量预热下一部剧首集元数据。
- **Android 内嵌短剧引擎升级**：重新编译四架构 `libfqapi_embedded.so`（均满足 16 KiB ELF 对齐），新增 `scripts/build-fqapi-android.ps1` 构建脚本，优化代理协议与短剧播放器衔接。

### Windows 桌面端与自动更新升级

- **桌面端应用内更新与独立构建**：新增 `desktop/src-tauri/src/updater_cmd.rs` 与 `src/platform/desktopUpdater.ts`，与 Android 统一平台下载目标选择；桌面端 CLI 锁定 `2.13.1` 并支持缺失自动安装，`fqapi_core` 改为固定引用上游 GitHub `v0.6.0` 提交（摆脱同级仓库依赖），Web 导出启用隔离 Metro 缓存。
- **界面与隐私透明度修复**：二级页面窗口控制栏独占一行避免最小窗口下遮挡状态文字；设置与隐私说明实时读取凭证适配器实际存储后端（Windows 凭据管理器 / 浏览器本地或会话存储 / 内存回退）。

### 全项目 22 项稳定性与数据安全修复

- **数据与书架**：修复删书后保留笔记迁移与失效引用清理、阅读数据写入串行回读与数据库失败回滚、删书/清除/恢复时取消旧续章任务、长收藏导出导入、网文目录备份与恢复、清除学习数据时一并清理追漫与短剧收藏。
- **漫画与短剧**：按来源/书籍/章节隔离阅读会话状态；清空历史保留追漫记录；原生漫画图片先落盘再提交书架；短剧按真实集号定位分集并独立管理预取取消与错误清理。
- **朗读、通话与周报**：非流式播放器自动按 200 字分段；大段实时音频分批播放并严格报错超限；区分主动取消与麦克风初始化失败；暂停/继续/调速复用当前播放器；周报排除纯键盘会话。
- **发布校验与许可清单**：升级 `scripts/check-release.mjs` 校验全端版本号、直接依赖许可与 Web 内嵌清单；基于 Android / iOS / Web 三端源映射重新生成第三方许可清单（74 个运行时包）。

## 5.12.0

2026-12-24 发布。Android 包名为 `com.lumitalk.app`，版本码为 `51200`；Windows 桌面端标识为 `com.lumitalk.desktop`（Tauri 2.0 + WebView2）。

### 新增 Windows 桌面端（Tauri 2.0）

- **独立 Windows 安装包（NSIS `x64`）**：基于 Tauri 2.0 + WebView2 构建，无边框自绘窗口控制栏（`DesktopWindowControls`：拖拽/最小化/最大化/关闭），最小化或失焦 15 秒自动降低内存占用。
- **内置跨源代理与安全存储**：注册 `qingyu-proxy://` 与 `qingyu-media://` 自定义协议解决桌面端封面/书源/媒体跨域问题；密钥与凭据接入 Windows 系统凭据库（`keyring`）；启用严格内容安全策略（CSP），禁止外部脚本与内联脚本。
- **内嵌短剧引擎**：桌面端与 Android 同步内嵌 `fqapi_core` 只读公开目录与媒体流能力（禁用账号路由），支持本地缓存上限自动清理与封面解密。
- **桌面端交互与排版适配**：补充 `desktopRuntime` 平台检测、宽屏 `ScreenShell` 布局适配与 `expo-router` Web 异步分包（`asyncRoutes: { web: true }`）。

### Android App 与多端同步更新

- **Android 内嵌短剧引擎模块**：新增原生模块 `modules/qingyu-fqapi`（包含 `arm64-v8a`、`armeabi-v7a`、`x86`、`x86_64` 四架构 `libfqapi_embedded.so`，全部通过 16 KiB ELF 对齐校验），与桌面端一致支持短剧目录、流解密与封面缓存。
- **播放器、漫画与书城体验优化**：
  - 优化视频预加载与代理转发、短剧播放页与详情页交互、漫画/视频海报卡片及布局规范（附 `designLayoutStandards` 与 `videoPrefetchAndProxy` 单测）；
  - 完善书源客户端、远程 EPUB 封面提取、漫画预览/阅读器与 `macCmsClient` 兼容性。
- **工程体检与安全加固**：
  - `crypto-js` 升至 `4.2.0`，通过 `overrides` 将 `domutils` 升至 `4.1.2`（`npm audit` **0 漏洞**）；
  - Expo SDK 58 补丁对齐（`expo-doctor` **20/20** 通过）；
  - 将开发代理拆分为 `scripts/metro-dev-proxy.js`，输入校验与 PCM 静音裁剪从 `useAppStore.ts` 拆分为独立模块。

## 5.11.0

2026-12-24 发布。Android 包名为 `com.lumitalk.app`，版本码为 `51100`。

### 在线网文实时按章加载、短剧频道与全站书漫源扩充

- **在线网文实时单章加载与静默预取**：
  - 首次打开连载小说改为仅先载入第 1 章并并行拉取完整章节目录（超过 1.2s 转后台落库不阻塞开读），告别干等整批 24 章；
  - 目录支持点击任意章节直接按 URL 精确单章直抓（缓存链接失效自动回退书页重抓），阅读当前章时后台静默预读下一章至内存缓存（LRU 8 章），章末翻页/手势划屏无缝衔接且防连点抢跑、防跨越未加载缺口。
- **书城移动端瘦身与二级分类全览**：
  - 移动端书城快捷入口改为单行 4 列布局，精简顶部历史条与推荐 Hero 高度，提升首屏内容密度（覆盖图书、漫画与影视）；
  - 影视分类升级为一级大类 + 二级联动 + 限高双栏全览（支持自动滚动选中项与筛选/全览互斥），修复窄屏封面角标截断与底部标题重叠。
- **新增短剧频道与多源生态扩充**：
  - 新增「短剧」主频道与竖屏沉浸播放器，支持热门短剧、AI 漫剧及分级筛选；
  - 大幅扩充并核验图书、轻小说、国漫、连载条漫与成人分级源（图书 42 源 / 漫画 18 源 / 影视 44 源 / 短剧 23 源，支持全站远程搜索与分类翻页）；
  - 修复 GitHub 书库匿名限流时的网页目录自动兜底与缓存，补充远程 EPUB HTTP Range 封面提取与多色精装兜底封面；
  - 修复妙书阁分类页（`/sort/all.html`）真实封面/总量/翻页解析，修复落吧、书海阁、缘起书屋贪婪 `src` 正则误吞真封面的问题，并优化「全部书库」计数展示。
- **OpenAI 实时语音与跟读发音反馈**：
  - 新增 OpenAI 语音接入设置、发音跟读反馈与 Android 实时语音连通性检查能力（可选配置，默认保留既有隐私与本机隔离边界）。
- **源市场质量标注与稳定性**：
  - 调整部分书源「优质」标识并修正 `ESJ Zone` 描述避免误命中 `18+` 搜索；同步更新源市场全套校验单测。
- **工程体检与安全加固**：
  - `crypto-js` 升级到 4.2.0（修复 4.1.x 严重漏洞），`@types/crypto-js` 移入 devDependencies；
  - 通过 `overrides` 把 `react-native-svg → css-select` 内部的 `domutils` 升至 4.1.2，`npm audit` 归零，并新增依赖覆盖守护单测；
  - Expo SDK 58 补丁版本对齐（`expo-doctor` 20/20 通过）；
  - 桌面端 Tauri 启用内容安全策略（CSP），禁止加载外部脚本与内联脚本；
  - 开发代理中间件从 `metro.config.js` 拆到 `scripts/metro-dev-proxy.js`，输入校验与 PCM 静音裁剪从 `useAppStore.ts` 拆为独立模块；
  - `.gitignore` 补充 Tauri `target/`、`gen/schemas/` 与 `.workbuddy/`。

## 5.10.1

2026-12-22 发布。Android 包名为 `com.lumitalk.app`，版本码为 `51001`。

### 书城切页流畅度、播放器进度拖拽与猜你喜欢多列排版修复

- **应用内更新按设备 ABI 优选轻量包**：本地原生模块新增 Android `Build.SUPPORTED_ABIS` 架构探测，64 位 ARM 手机应用内更新将优先匹配 `arm64-v8a` 轻量包（约 `34 MB`，较 `universal` 四架构通用包减少约 66% 下载体积），旧 32 位或其他架构设备仍自动安全回退至 `universal` 通用包，并保持 `SHA256SUMS.txt` 完整摘要校验。
- **书城切换卡顿深度优化**：
  - 将目录入架状态比对从逐书克隆快照的 `O(N×M)` 重构为 `O(N+M)` 索引批量判定（`findImportedCatalogBookIds`），无导入书时 `O(1)` 立即返回。
  - `SheetModal`、`SourceMarketSheet` 与 `StoreHistorySheet` 在关闭态直接短路不挂载隐藏 `Modal` 与磨砂层，消除隐藏弹窗的挂载与 `useMemo` 开销。
  - 优化书城 `useFocusEffect` 跳过首帧重复触发与无变化重渲染，首帧先绘顶栏与 Hero 再延后一帧挂载下方重区块，并为底部 `<Tabs>` 开启 `freezeOnBlur: true`。
- **视频播放页进度条拖拽与点选修复**：
  - Web 端改用带 `setPointerCapture` 与 `touchAction: 'none'` 的自定义进度拖拽轨道，支持点击跳转、平滑拖拽预览与键盘方向键快进退；
  - 原生端扩大进度条触控热区至 `28px`、锁定拖拽手势防止父容器打断、`bottomDock` 阻止误触穿透，并支持普通横拖与 90° 旋转全屏拖拽坐标换算；同时修复缓冲瞬间 `ready` 抖动阻断 `seekTo` 的问题，预览气泡移至外层避免被圆角裁切。
- **影视「猜你喜欢」多列网格排版修复**：直接测量内层网格宽度并扣除卡片边框与内边距，改为显式按列分行布局（手机 2 列、平板 4 列、桌面 5 列），彻底消除窄屏因 2px 溢出折行成「一排只显示一个」的问题。

## 5.10.0

2026-12-21 发布。Android 包名为 `com.lumitalk.app`，版本码为 `51000`。

### 影视播放流畅度、横竖屏零重载与长按倍速

- **横竖屏与全屏零重载**：重构影视详情与播放器视图树为单一稳定渲染链路，手机端竖屏 ↔ 横屏、点击全屏以及桌面窄屏/宽屏/剧场模式切换时底层播放器不再卸载重启，进度与缓冲 100% 连续衔接。
- **长按倍速播放**：支持按住视频画面（260ms）临时触发 `2.0x` 极速倍速（若当前已为 `2.0x` 则升档至 `3.0x`），顶部悬浮磨砂胶囊提示「`2.0x 倍速播放中`」，原生端附带轻触震动反馈；松手即刻恢复原倍速且不触发误暂停、不覆写剧集常驻倍速偏好。
- **视频秒开与防卡顿全链路加速**：
  - 消除播放期间每 3 秒触发整个书城页重渲染的主线程卡顿尖峰（改为静默落盘、切集/退出时同步状态）。
  - Android / iOS 原生端配置快速起播缓冲策略（`minBufferForPlayback: 1.2s`、`preferredForwardBufferDuration: 35s`、`64MB` 上限与 `0.5s` 关键帧跳转容差），并将 HD 轨道探测定时间隔缩短至 `150ms`。
  - Web 端 HLS.js 启用 Web Worker 解封装、`startFragPrefetch` 分片预取、`45s–90s` 点播缓冲、自动跨时间洞修复、3 次网络/解码自动恢复（含音频编码切换），`loadeddata` 首帧立即起播并支持播放过半静默预热下一集清单。
  - 16:9 横屏视频就绪后自动卸载背后整屏高斯模糊海报层，HUD 淡出后自动卸载实时模糊胶囊层，大幅降低 GPU 合成开销。

### 全应用真实磨砂玻璃模糊升级（告别透明透字）

- 引入 Expo 官方一等原生模糊模块 `expo-blur`，构建跨平台统一组件 `FrostedGlassBackdrop`（Web 端 4 层 `backdrop-filter: blur(28px–38px) saturate(200%)`、iOS 原生 `UIVisualEffectView`、Android 原生 `BlurTargetView` + Dimezis `BlurView` / API 31+ `RenderEffect` 实时高斯模糊）。
- 全量覆盖影视播放器 4.0 圆角磨砂胶囊/浮层/底部展开抽屉、在线与本地漫画阅读器（目录/亮度/设置/跳页抽屉，修复设置抽屉在 `ScrollView` 上模糊失效问题）、小说阅读器（悬浮底栏/排版浮层/查找条/听书条与同窗口实时模糊目录抽屉）、全局 `SheetModal` 弹窗与书内搜索，彻底消除原生端无模糊半透明面板透出底层锐利文字的问题。
- 同步包含 `5.9.1` 内部审计阶段的稳定性、隐私、本地漫画存储、实时语音路由及更新器校验加固修复。

## 5.9.1

2026-12-21 发布。Android 包名为 `com.lumitalk.app`，版本码为 `50901`。

### 稳定性与数据完整性修复

- 修复阅读页 `/book/[id]` 在空书架或异步数据未就绪时触发的 React Hooks 顺序崩溃（P0），直接刷新任意书籍 URL 不再白屏。
- 重构原生本地漫画阅读器与资源存储：Android/iOS 本地 CBZ 漫画页图改为持久化到应用文档目录并以 `FlatList` 虚拟化按批加载，大幅降低大图内存占用与重启丢失风险；取消导入预览时不再产生孤儿图片缓存。
- 修复删除已学书籍后导出/恢复备份失败，以及同日已完成微行动后换一个动作导致跨维度校验失败的问题；自定义打卡项现支持完整备份导出与跨数据集隔离清理。
- 「清除本机学习记录」现同步清理本地漫画图片缓存、漫画/影视观看历史、页码进度、阅读高亮样式、搜索历史与残留更新安装包缓存。

### 语音、原生音频与离线朗读加固

- 修复 Android 实时通话停麦时的 `AudioRecord` 竞态隐患，扩大 Android/iOS 实时通话播放队列至 120 秒并防护 iOS 音频图重配置期间的误中断；改善 Android 12+ 扬声器路由回退判断。
- 修复原生端分段音频回退播放并发创建多个播放器的问题，改为有序 FIFO 队列播放并即时回收资源；补齐录音器 `release()` 释放与音色试听切页自动停止。
- 分段音频接口改用 `x-goog-api-key` 请求头鉴权并启用 HTTPS 强制校验，更新默认模型至最新配置；文字 AI 端点同步增加明文 HTTP 外发凭证防线。
- 修复浏览器首次打开时离线中文语音列表异步加载导致的误拦截，并区分系统打断与缺少离线语音包错误。

### 书城、阅读器、影视与更新器优化

- 生产版 Web 构建不再向不存在的 `/__dev_opds_proxy` 发起开发代理请求，修复 IPTV 直播频道等在线源在静态部署中的 404 问题；增强本地开发代理的 SSRF 重定向与地址校验。
- 修复在线漫画阅读器翻页报错时重试按钮被点击层遮挡、多话加载停滞、倒序定位偏移及多滑块互相覆盖宽度的问题；修复未启用漫源续看白屏、全源搜索竞态覆盖、影视首集前 3 秒跳过片头/倍速设置丢失与移动端 60+ 集选集截断。
- 强化 EPUB/DOCX 文档解析安全性（纯图片 EPUB 回退、Deflate 解压 64 MiB 内存上限、越界 XML 实体防护），支持 RFC 7617 空密码 Basic 鉴权。
- 应用内更新器严格过滤未签名 APK、支持校验 `SHA256SUMS.txt` 摘要、自动清理旧缓存包并在 GitHub API 匿名限流时回退检测最新 Release；补齐 `foliate-js` 开源许可与最新隐私政策披露，并支持 `EXPO_PLAY_STORE_BUILD=1` 生成移除安装包权限的商店用 AAB。

## 5.9.0

2026-12-21 发布。Android 包名为 `com.lumitalk.app`，版本码为 `50900`。

- 新增 ARM64 标准版 APK，保留四架构通用 APK 与商店用 AAB。应用内更新优先选择通用包，旧版无架构后缀的 APK 仍可识别。
- 「设置 → 语音球样式」支持预览和切换日落星环、碧波回声和小晴伴读。默认使用日落星环，选择自动保存。
- 书城集中展示图书、漫画与影视历史，支持继续阅读和播放。源市场增加分类、搜索与试读。
- 漫画目录支持分页加载，可通过缩略图跳页。影视支持按剧设置跳过片头片尾，在支持的设备上可使用画中画。

## 5.8.0

发布日期：2026-12-21。Android 包名为 `com.lumitalk.app`，版本码为 `50800`。

### 应用内检查更新

- 新增 GitHub Releases 自动与手动检查更新弹窗，发现新版本时提示更新内容。
- Android 支持在应用内直接下载安装包并拉起系统安装器。检查更新仅请求公开版本接口，不上传任何个人记录或密钥。

### 书城与源市场全面升级

- 扩展支持书籍（OPDS / GitHub EPUB 树）、漫画（含本地 CBZ 导入与在线漫画阅读器）及影视（高清点播与 IPTV 直播）。
- 新增优质画质复检标识、18+ 分级筛选、多源跨库检索与播放线路切换。

### 阅读与书架优化

- 移除内置精读静态包体，改由个人书架导入或源市场按需获取，精简应用体积。
- 网页端接入 WeRead 风格 Foliate.js 排版阅读引擎；支持书架删书、自定义打卡与更清晰的个人数据管理。

### AI 模型与音色扩展

- 新增可浏览选择的 AI 模型目录，以及完整的 Gemini 多角色中文描述音色库与试听设置。

## 5.7.0

这是晴语 LumiTalk 的首次 GitHub 公开发行。Android 包名为 `com.lumitalk.app`，版本码为 `50700`。

### 从书里选题，直接开口

- 首页可选书、选段、换练习角度和音色。情景对话、读书问答、复述练习和朗读指导都使用在线语音连接。
- 说话时可打断、静音、查看字幕或用键盘继续。挂断后可查找记录、收藏表达、回听原声和发起复盘。断线、切到后台或缺少权限时会显示当前状态。
- 常用音色收为柔和、清晰、沉稳三种，另有轻快和有力。支持主动试听、固定音色和按角色切换。实时对话、在线朗读与文字服务各自检查可用性。

### 从阅读到复习

- 更新书城、书架、阅读页和图标。内置 12 册精读的 192 张练习卡。可导入自己的电子书、文档或书源，查看封面和分章结果。
- 支持跨章节搜索、带着命中的原文练习、分段听书和跟读录音。单次跟读最长约 90 秒，可回听或重录。
- 阅读时可切换纸色、字号、行距和字体。夜间朗读、录音、连接服务也使用深色面板。进入阅读后，麦克风提示两次便静止。
- 点击原文写笔记，在阅读页或书架继续编辑。复习计划区分到期和之后的任务，可以抽查或直接开口练。

### 本机数据和分发

- 自行配置服务。首次连接前请核实使用资格、地区及费用。导入的个人材料默认留在本机，可按练习所需控制联网范围。
- 可关闭通话原声留存，或移除指定练习的录音。支持含录音的完整备份和省空间的轻量备份。备份文件未加密，请自行妥善保管。
- 提供签名的 Android 通用 APK、应用商店用 AAB 和 SHA-256 摘要。升级前请确认签名，必要时先备份。

### 使用边界

- 发布包不包含服务密钥或私人书库。通话、在线朗读和 AI 复盘需要相应服务。模型预览版可能调整，连接成功也不代表其余接口拥有相同额度。
- 离线示范受设备中文语音包限制。复杂排版、扫描页和加密电子书可能无法正确提取。语音识别和模型反馈也可能出错。
- 本次提供 Android 发行包。网页和 iOS 提供源码。真实手机、耳机、商店审核和分发资质的待核项目见[送审清单](STORE_LISTING.md)。
