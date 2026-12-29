# 晴语画质提升方案

本文记录 5.22.0 画质改造前的技术调研与本地对照。已落地的功能、设备限制、实测数据和复测方法见[画质增强验收记录](./media-quality-validation.md)。

**优先做三件事。** 漫画让读者拿到可用的原图，并按屏幕实际像素显示。影视让播放和下载都能选到设备播得动的好版本。短剧先保住画面边缘和字幕，再给停留观看的低清视频增加处理。三者共用一个原图或原视频对照开关。

| 看到的问题 | 首选动作 | 何时需要更重的处理 |
| --- | --- | --- |
| 漫画小字糊、放大后发虚 | 查当前页是原图还是备用图，查源像素和绘制像素，放大时重新解码可见区域 | 只有小图且笔画尚可辨认，再试低降噪 2× 超分 |
| 黑白网点起波纹，线条出现白边 | 改缩小滤波，尽量只缩放一次，关锐化 | 先用局部原像素对照，避免 AI 抹掉网点 |
| 影视显示 1080P，运动中仍有方块 | 查实际轨道、同版本码率、在线与离线来源 | 只有重压缩源时，先去块、轻度降噪，再放大 |
| 短剧字幕缺字、人脸太大 | 选「完整适应」，电脑再试「切换横屏观看」 | 先解除裁切，只有实际绘制尺寸大于源时才考虑放大 |
| 视频暗部断层、肤色发灰 | 先查色域、视频范围、HDR 到 SDR 的映射和显示输出 | 确有色带再轻度去色带，关闭重复 HDR 转换 |

**什么能增加真实细节？** 更高质量的原稿、母版和编码能保留更多原始信息。减少裁剪、避免重复缩放、按物理像素解码能让已有信息显示出来。锐化和 AI 超分能改变输出像素及观感，也可能补错汉字和人脸。帧率插值主要改运动流畅度。建议把源尺寸、显示尺寸、增强处理分开标。

## 现在就能试

1. **Windows 显示与显卡。** 本机系统报告 RTX 5060、约 8 GiB 显存、当前输出 1920×1080。先核对 Windows「设置 → 系统 → 显示」中的推荐分辨率，保留适合阅读的系统缩放。对照时把浏览器页面缩放复位，避免额外放大。当前输出不一定是面板原生规格。[微软显示设置](https://support.microsoft.com/en-us/windows/hardware/display-graphics/change-your-screen-resolution-and-layout-in-windows)
2. **Windows 视频。** 在 NVIDIA App「系统 → 视频」试 RTX 视频超分辨率，质量先用「自动」。用同一段 540p 或 720p 横片放到 1080p 全屏，关闭其他增强，观察 NVIDIA App 的活动状态，再切开关看字幕边缘、头发与暗部。先用支持的 Chrome 或 Edge 做对照，单独检查晴语桌面窗口。官方列出的浏览器支持不能证明 Tauri 内嵌 WebView2 一定触发。它也不处理漫画页图。[NVIDIA 操作与状态说明](https://www.nvidia.com/en-us/geforce/news/nvidia-app-beta-update-rtx-vsr-hdr-controls-and-more/) · [支持的播放程序](https://blogs.nvidia.com/blog/ai-decoded-rtxvideo-firefox/)
3. **漫画。** 在提供双档的在线源上选「高清」。电脑读条漫先试「适中」再试「紧凑」，用同一行小字看线条是否更稳。宽度上限分别为 860、720 个布局单位，在窄手机上可能看不出差别。手机优先单页或条漫，双页会缩小字。小图不宜一律铺满，字太小则优先保证可读性。[条漫宽度设置](../src/components/reader/readerSettingsBentoLogic.ts#L14)
4. **短剧。** 手机点「详情 → 画面比例 → 完整适应」。电脑大窗口可再点右上角「切换横屏观看」，宽屏时会解除居中竖框限制。横屏窗口里看 9∶16 竖片仍保持竖向画幅。已有手动「全屏铺满」偏好时先改成完整适应。[设置入口](../src/components/video/ShortDramaPlayerSheet.tsx#L3191) · [画面比例](../src/components/video/ShortDramaPlayerSheet.tsx#L3595) · [横屏入口](../src/components/video/ShortDramaPlayerSheet.tsx#L2808)
5. **手机系统增强。** 支持分辨率切换的机型可以对照高分辨率与省电档。部分 Android 有系统视频增强。例如小米 15 官方说明为「显示与亮度 → AI 画质引擎 → 超分辨率」，限 720p 及以下、与 MEMC 互斥，应用适配有限。其他型号以厂商支持范围为准，未验证晴语在适配列表中。[小米说明](https://www.mi.com/global/support/faq/details/KA-543962/)
6. **如果考虑换硬件。** 对这台电脑，先用现有显卡验证。长时间读漫画和竖屏短剧，若显示器支架支持旋转，可用 1080×1920 竖向输出看 9∶16 内容。理想全屏下，一部 1080×1920 短剧可接近 1∶1，横放 1920×1080 时完整展示只能用约 608×1080。追求更大显示面积再借同尺寸 1440p 或 4K 屏比读同一页。更高像素密度的收益取决于原图、阅读距离与系统缩放。

## 项目里已经验证了什么

### 漫画

- 在线正文默认不省流。现有双档开关只覆盖 MangaDex、Pepper&Carrot 两个协议。预览、封面和正文是不同请求，不能用封面判断正文字体。[协议判断](../src/domain/comicSourceMetadata.ts#L17) · [正文设置](../src/components/reader/OnlineComicReader.tsx#L1482)
- 主图失败或超时可能使用备用图。MangaDex 高清缺失时可落到省流版，Pepper&Carrot 有高低两版。按钮仍显示用户偏好。离线虽请求非省流，也会顺序尝试备用地址，保存拿到的字节，记录的宽高可能仍来自原清单。其他备用地址也可能只是镜像。[页图选择](../src/infrastructure/bookSource/comicSourceParser.ts#L663) · [失败回退](../src/components/reader/OnlineComicReader.tsx#L1238) · [离线保存](../src/infrastructure/offline/requests.ts#L103)
- 在线网页使用 `img`，原生使用 React Native `Image`。本地 Web 的「原始尺寸」仍受视口宽度限制，放大还有 CSS transform。原生本地条漫缺元数据时按宽高比 0.7 估算。在线条漫高度最多为宽的 25 倍，1∶40 的图用 contain 显示时可能只占栏宽的 62.5%。这是极端比例的几何风险，未断言实际每页都被缩小。[在线页图](../src/components/reader/OnlineComicReader.tsx#L1333) · [本地 Web](../src/components/reader/ComicReader.web.tsx#L1668) · [本地原生](../src/components/reader/ComicReader.tsx#L255) · [高度计算](../src/components/reader/comicBuffer.ts#L141)
- [项目以往的抽样记录](./source-market-verification.md)有 800×1131、970×1373 的页图。若有效栏宽为 1080 物理像素，两者分别需要放大 1.35×、1.11×。按项目 [Find X9 预览规格](../src/components/ScreenShell.tsx#L88) 的 1256 像素宽满栏估算，分别是 1.57×、1.29×。它们是历史样本，未重新抓取外部内容。

### 影视与短剧

- 主入口对影视和短剧都传入 `enforceHd={false}`，保留非标准画幅和低清可播性。开启它会拦截部分视频，无法增加原片细节。当前「清晰度与播放线路」主要在切线路。红果存在固定 1080p 的线路名，客户端拿到单个视频地址时没有一组可直接切换的档位。[书城入口](../app/(tabs)/store.tsx#L9867) · [线路面板](../src/components/video/VideoDetailSheet.tsx#L889) · [红果标签](../src/infrastructure/video/fanqieDramaSource.ts#L117)
- 网页已有视频宽高记录，原生可读视频轨，缺当前轨时会用唯一候选作显示值。调用当前函数，1920×804 和 1720×720 都显示「1080P」，但另一套分层将二者归在 720p。宽银幕可能经过正常裁边，宜保留准确尺寸，避免误判。[网页](../src/components/video/VideoPlayer.web.tsx#L532) · [原生](../src/components/video/VideoPlayer.tsx#L513) · [显示分档](../src/components/video/videoPlaybackTuning.ts#L1487) · [源分档](../src/infrastructure/video/videoResolution.ts#L5)
- 普通网络下，hls.js 路径已尝试从最大像素面积起播，后续可自适应。把同编码同帧率 1080p 两档按 2、6 Mbps 传给当前函数，选中首个 2 Mbps。预热按原清单先后顺序选同面积首项，播放器收到的档位顺序可能已经改变。这个例子说明存在错配机会，未证明播放全程停在低码率。[起播](../src/components/video/VideoPlayer.web.tsx#L892) · [最大面积比较](../src/infrastructure/video/videoResolution.ts#L44) · [预热](../src/components/video/videoPlaybackTuning.ts#L1102)
- 离线先看编码兼容分，再比像素和带宽。兼容判断只匹配 `CODECS` 开头，无法反映实际设备。影视打开或切集时可能优先使用已下载文件，下载标识也没有档位。当前有意保留兼容路径，改造时应保留这个选择。[离线选档](../src/infrastructure/offline/hls.ts#L131) · [现有测试](../tests/application/offlineMedia.test.ts#L204) · [本地优先](../src/components/video/VideoDetailSheet.tsx#L436) · [离线标识](../src/infrastructure/offline/model.ts#L33)

**本次模拟清单复现。** 用内存回调调用项目 `planHls`。固定一个 AVC 1280×720、2.5 Mbps 的备选，另一个是 3840×2160、15 Mbps。没有访问网络或播放这些虚拟分片。

| 4K 档的 CODECS 字段 | 当前计划下载 | 判断 |
| --- | --- | --- |
| `hvc1.1.6.L153.B0,mp4a.40.2` | 720p | HEVC 在前，兼容分低 |
| `mp4a.40.2,hvc1.1.6.L153.B0` | 4K | 同一组编码，音频在前导致判断变化 |
| `av01.0.13M.08,mp4a.40.2` | 720p | AV1 在前，兼容分低 |

**短剧画面实算。** 输入 1080×1920 竖片，调用 [舞台与适配函数](../src/components/video/shortDramaPlayerLogic.ts#L177)。铺满时两侧合计裁切比例为 `1 − 舞台宽高比 / 视频宽高比`，只适用于舞台更窄的情形。实际应用应按内容区尺寸计算，避开窗框、旋转与安全区影响。

| 输入窗口，单位为布局像素 | 当前智能适配 | 选择完整显示 |
| --- | --- | --- |
| 390×844 手机 | 铺满，左右合计少 17.85% | 390×693，留出上下区域 |
| 360×791 项目 Find X9 预览 | 铺满，左右合计少 19.09% | 360×640 |
| 360×800 手机 | 铺满，左右合计少 20% | 360×640 |
| 1280×820 默认桌面窗口 | 竖框宽 440，左右合计少 4.61% | 框内约 440×782，切横屏约 461×820 |
| 1920×1080 桌面，DPR 1 | 竖框宽 540，左右合计少 11.11% | 框内 540×960，切横屏约 608×1080 |
| 2560×1440 桌面，DPR 1 | 竖框宽 540，画面 540×960，未裁切 | 切横屏可达 810×1440，显示面积是原来的 2.25 倍 |

选择完整适应能保住构图，代价是部分屏幕留空。显示面积的倍数只描述播放窗口，不能用作清晰度提升倍数。

## 22 个可选方案

成本按晴语现有架构估计。低表示主要改现有逻辑或设置，中表示需改媒体管线、数据结构或做机型适配，高表示涉及原生渲染、模型部署或播放器替换。优先级是工程建议，未做全机型性能排名。

### A. 漫画与条漫

| 方案 | 收益与适用情况 | 实现与取舍 | 成本 |
| --- | --- | --- | --- |
| 01 原图优先，按页补高清 | 原图失败后不长期停在低档，首选 | 分开记录请求档、实际候选、实际宽高和回退原因。备用图先读，网络稳定再补当前页。离线提供「补齐原图」，先验新图再替换 | 中 |
| 02 按物理像素选图 | 高分屏小字和线稿，首选 | 计算实际绘制宽度，选足够覆盖的最小原生档。提供「按屏宽」「像素 1∶1」「局部放大」，允许用户覆盖，遇窄原图不强制缩小字体 | 低至中 |
| 03 超长图分块解码 | 避免长图缩成细条、整图解码占用过大 | 先用文件头补尺寸，按阅读锚点重排。Android 试 [BitmapRegionDecoder](https://developer.android.com/reference/android/graphics/BitmapRegionDecoder)，iOS 用 [CATiledLayer](https://developer.apple.com/documentation/QuartzCore/CATiledLayer) 配分块数据源。Web 可用上游切片或本地预切，单纯裁切画布不保证节省源图解码内存 | 中至高 |
| 04 缩放结束后高清重绘 | 捏合、双页、窗口拖动、跨屏 | 手势中复用旧画面，停稳后从原图按新目标解码。Android 仅在测出采样不足时对比 [Image 的 resizeMethod 和 resizeMultiplier](https://reactnative.dev/docs/image#resizemethod)，避免全局强制按原尺寸解码 | 中 |
| 05 网点和文字保护 | 黑白漫画、密集排线 | 缩小时比较面积采样与带低通的高质量缩小。放大比较双三次或带抑振铃的 Lanczos。避免同时锐化文字、网点与噪声，检查滚动时的摩尔纹 | 中 |
| 06 Real-CUGAN 2× | 旧彩漫、轻度压缩的二次元线条，优先试 | 电脑用 [Real-CUGAN ncnn Vulkan](https://github.com/nihui/realcugan-ncnn-vulkan)，先比较 2× 无降噪和轻降噪。手机只处理视口附近，保留一键原图 | 中至高 |
| 07 waifu2x 或 Real-ESRGAN | 低清插画及彩色封面 | [waifu2x](https://github.com/nihui/waifu2x-ncnn-vulkan) 作保守对照，[RealESRGAN_x4plus_anime_6B](https://github.com/xinntao/Real-ESRGAN) 作插画对照。4× 中间图开销很大，中文正文、细网点和作者签名先排除 | 中至高 |

**像素怎么算。** 实际绘制宽度取图片内容区域，去掉留白。网页用布局宽度乘 [devicePixelRatio](https://developer.mozilla.org/en-US/docs/Web/API/Window/devicePixelRatio)，原生用 [PixelRatio.getPixelSizeForLayoutSize](https://reactnative.dev/docs/pixelratio.html)。额外阅读器放大倍数只计一次，若用变换后的测量值，就不要再乘同一次变换。例子为 720 CSS 像素 × 1.5 = 1080 物理像素。如果已有 1080 像素宽原图，原像素关系接近 1∶1。切到 860 后需要 1290 像素，图会更大但无新增原始笔画。

**资源预算。** 1200×6000 的 RGBA8 位图约 27.5 MiB，宽高各 2 倍后约 109.9 MiB，尚未计入输入图、GPU 纹理和推理中间层。当前[预载窗口](../src/components/reader/comicBuffer.ts#L190)原生约 36 MiB、常规 Web 约 60 MiB，属于调度预算。首轮可试 512×512 输入块、边缘重叠按模型感受野确定、一次只算一块，检查接缝。快速翻页取消过时任务。缓存键包含内容版本、区域、倍率、算法版本和强度。保留原文件，增强缓存独立清理。

**接入点。** 普通图复用 [readImageDimensions](../src/infrastructure/documents/cbzParser.ts#L95)。需要格式转换的图等现有阅读器取得有效图像后再记尺寸。对 [看漫的两种页图地址](../src/infrastructure/bookSource/kanmanComicSource.ts#L247) 先用同页授权样本核实尺寸、文字与压缩痕迹，文件名带 middle 还不足以证明备用图更好。移动端可评估 [ncnn](https://github.com/Tencent/ncnn)，Web 有兼容模型时再评估 [ONNX Runtime WebGPU](https://onnxruntime.ai/docs/tutorials/web/ep-webgpu.html)。推理框架本身不会提升画质。

### B. 影视、短剧和离线的共用改造

| 方案 | 收益与适用情况 | 实现与取舍 | 成本 |
| --- | --- | --- | --- |
| 08 实际画质面板 | 先分清是片源、缩放还是裁切，首选 | 分列线路、来源、当前轨、标称码率、实际显示尺寸、裁切和增强。例「在线 · 1920×804 · 约 4 Mb/s · 原比例 · 增强关」。缺失数据标未知，候选轨标为候选 | 低 |
| 09 真正的流内选档 | 多档 HLS 同片选清晰度，首选 | 显示自动、画质优先、节省流量、可支持的具体档。单文件、单码率清单只给换线和增强。预热与起播共用同一策略，保留自动降级 | 中 |
| 10 设备感知的离线下载 | 避免高配机只拿到兼容低档，首选 | 解析完整编码列表，按可播性、分辨率、帧率和同类码率排序。可选「兼容优先 / 本机最高可播 / 指定档」。下载前列出估算大小，旧下载保留，允许临时在线播 | 中 |
| 11 保护短剧字幕与构图 | 长屏手机与桌面，首选 | 试行自动模式裁掉任一方向合计超过 5% 就优先完整显示，手动铺满仍尊重用户。桌面增加「按高度看完整画面」。上下空白可容纳控件，避免挡字幕 | 低 |
| 12 短剧快滑和停留分开 | 保住现有秒开与连滑 | 快滑不推理，只预备相邻集。停留约 1.2 秒、缓冲稳定后再争取高档和增强。直接复用 [DRAMA_PREVIEW_MS](../src/components/video/videoPlaybackTuning.ts#L24) 作实验起点，弱网和倍速单独降载 | 中 |
| 13 色彩和动态范围校验 | 暗场、肤色、HDR 片源 | 用灰阶和已知色卡查全范围与有限范围、BT.709 与 BT.2020、PQ/HLG。优先系统颜色管理。只在必要处做一次色调映射，无法验证 HDR 的自绘通道回原生 | 中 |
| 14 自有内容从母版重出 | 真正有高质量母版或原稿时收益最大 | 漫画从原稿一次导出，线稿试无损 PNG/WebP，彩页对照高质量有损。视频从同一母版生成多档横竖版，关键帧与分段对齐，给复杂镜头更多码率。已有好文件能直接保存就不二压 | 中至高 |

**选档如何落地**

- **Web 和 Windows。** [hls.js startLevel](https://hlsjs.video-dev.org/api-docs/hls.js.hls.startlevel) 只管起播，手动选档可用 [nextLevel](https://hlsjs.video-dev.org/api-docs/hls.js.hls.nextlevel)，恢复自动传 -1。仅限实际使用 hls.js 的分支。按切档事件和视频尺寸变化更新「当前播放」，不要在点击瞬间就显示目标档。预热用可识别的变体信息匹配，不能把原清单序号当作播放器排序后的索引。
- **Android。** 当前安装的 expo-video 提供 `maxResolution`，它只设置上限。要对具体轨道手选，原生模块接 [Media3 TrackSelectionOverride](https://developer.android.com/media/media3/exoplayer/track-selection)，切集重建匹配并能清除覆盖。对竖视频按正确方向处理宽高。候播播放器升到前台也要套用相同偏好。
- **iOS。** [expo-video](https://docs.expo.dev/versions/latest/sdk/video/#maxresolution) 对 HLS 的最大分辨率是偏好值。[AVPlayerItem.preferredPeakBitRate](https://developer.apple.com/documentation/avfoundation/avplayeritem/preferredpeakbitrate) 提供带宽偏好。界面写「优先」或「最高至」，不能承诺固定在该档。
- **选择顺序。** 先保留同版本、正确音轨与字幕，再查解码、颜色输出和流畅性。Web 参考 [MediaCapabilities](https://developer.mozilla.org/en-US/docs/Web/API/MediaCapabilities/decodingInfo)，Android 结合轨道支持和 [MediaCodecInfo](https://developer.android.com/reference/android/media/MediaCodecInfo.VideoCapabilities) 进行实播验证。在同母版、编码、画幅、帧率相近的条件下才用平均码率打破平局。跨编码的峰值码率不能直接代表清晰度。自动模式要预留网络余量，并考虑 2× 播放消耗。
- **下载存量。** 给保存记录追加可选字段，保留旧记录读取。默认单集只保留一个完整版本，升级先校验再替换。如需多档共存，再为文件身份增加档位，观看进度仍跟随作品和剧集。能力未知时保留兼容档。大小估算用平均总码率乘时长再除以 8，例如 4 Mb/s 的 45 分钟约 1.35 GB，峰值带宽只能粗估。

### C. 需要额外开发的渲染与超分路线

| 方案 | 建议场景 | 在晴语里的接法与代价 | 成本 |
| --- | --- | --- | --- |
| 15 Windows 原生 RTX Video SDK | RTX 电脑，真人低清或压缩明显的影片 | 先做直接播放对照。若 WebView2 没有触发且需求稳定，另做原生解码纹理与 D3D11/12 输出的播放视图。需自己处理字幕、色彩、进度、手势、画中画和回退。[NVIDIA SDK](https://developer.nvidia.com/rtx-video-sdk) · [接入说明](https://developer.nvidia.com/blog/enhancing-low-resolution-sdr-video-with-the-nvidia-rtx-video-sdk/) | 高 |
| 16 mpv / libplacebo | 非 RTX 电脑、追求可控缩放与去色带 | 先在已有本地测试片上用 mpv 的 gpu-next 与 high-quality 配置作基准，比较 EWA Lanczos、轻去色带和抖动。集成 libmpv 前评估原生窗口叠层、构建与分发许可。[mpv 手册](https://mpv.io/manual/stable/) | 外部对照低，内嵌高 |
| 17 WebGPU 缩放与 Anime4K | Windows/Web 的动画、国漫和漫剧 | 原生视频负责播放与同步，符合条件时把当前帧送到 GPU。先试一次高质量缩放，再给动画单独试轻量 [Anime4K](https://github.com/bloc97/Anime4K) 或 [WebGPU 实现](https://github.com/Anime4KWebBoost/Anime4K-WebGPU)。真人默认关。需验证安全上下文、帧访问权限、功耗、画中画与全屏。[WebGPU 外部纹理](https://developer.mozilla.org/en-US/docs/Web/API/GPUDevice/importExternalTexture) | 中至高 |
| 18 Android 分场景选显示表面 | 普通影视长看、HDR、功耗 | 当前[集成播放器](../src/components/video/VideoPlayer.tsx#L815)多用 TextureView。普通长片可试 SurfaceView，比较帧时序、HDR 和耗电。短剧保留[现有纹理复用](../src/components/video/AndroidDramaStage.tsx#L25)，以免拖动、透明叠层、切集黑帧退化。更换表面本身不增加解码像素。[Android 官方对比](https://developer.android.com/media/media3/ui/surface) | 中 |
| 19 Android Media3 GPU 效果 | 中高端手机的 540p、720p SDR | 通过 Kotlin 接入 ExoPlayer 的 setVideoEffects 和自定义 GL 效果。只对前台试轻去块、缩放、有限幅度的亮度锐化，跳过不需要的步骤。不要逐帧传数据到 JS。[Media3 接口及限制](https://developer.android.com/reference/androidx/media3/exoplayer/ExoPlayer#setVideoEffects(java.util.List)) | 中至高 |
| 20 iOS VideoToolbox 低延迟超分 | 支持的 iOS 26 及以上设备 | 用 [VTLowLatencySuperResolutionScalerConfiguration](https://developer.apple.com/documentation/videotoolbox/vtlowlatencysuperresolutionscalerconfiguration) 查询支持情况与倍率，验证帧缓冲到 Metal 的定时输出。需原生帧通道和独立真机试验，保留 AVPlayer 直出。[Apple WWDC](https://developer.apple.com/videos/play/wwdc2025/300/) | 高 |
| 21 商用端侧超分 | 需要 Android、iOS 快速试商业方案 | [腾讯云终端极速高清](https://cloud.tencent.com/document/product/881/70829) 需播放器许可与增强插件。[阿里云端侧超分](https://help.aliyun.com/zh/vod/developer-reference/on-device-super-resolution) 该页标明实时输入最高 540p，不能据此承诺 720p、1080p。先拿目标机型和授权样片验效果，再核算许可、包体、数据处理与播放器迁移 | 中至高，另计许可 |
| 22 PC 离线多帧修复，手机读成品 | 确有保存与处理权限、值得反复看的低清内容 | 电脑按镜头离线试 [RealBasicVSR](https://github.com/ckkelvinchan/RealBasicVSR) 与 [FlashVSR](https://github.com/OpenImagingLab/FlashVSR)。后者项目列出的 768×1408 约 17 fps 用的是 A100，不能外推到本机或手机。保留原片、音轨、字幕和时间戳，单独保存增强副本，检查人脸漂移、字形和切镜闪烁 | 高 |

**组合建议。** 真人优先保留皮肤纹理，有压缩块才轻去块，锐化放在最后。动画优先保线与去色带，单独验证对白字幕。直播优先低延迟和硬解。不要把驱动超分、系统画质引擎、应用锐化和 AI 模型一齐开启。增强前先保留原生播放通道，跨域帧不可读、受保护内容、显卡不支持或效果失败时直接退回。

Android 本地依赖的 Media3 版本为 1.9.1，试验时 `media3-effect` 应与实际构建解析出的其他模块版本一致。按官方要求，首次设置需要早于 `prepare`，只支持指定的默认渲染路径且不支持 DRM 内容。复用的候播播放器要提前验证初始化成本，不能等它变成前台才首次安装效果。此约束也是先在普通长片试验的原因。

## 本机对照数据

运行 [复测脚本](../scripts/benchmark-picture-quality.mjs) 使用 Node 24.14.0、FFmpeg 9.0、libx264 medium、4 个编码线程。基准为 FFmpeg testsrc2，1920×1080、24 fps、2 秒。各档从同一参考生成，降采样用 Lanczos，编码一次，解码后统一到 1080p，与参考逐帧对齐。每行均检查了 48 帧。720p CRF 18 的四行复用同一份压缩数据。CRF 越高通常压缩越重。

| 源尺寸 | CRF | 显示处理 | VMAF-NEG | 亮度 SSIM |
| --- | ---: | --- | ---: | ---: |
| 1920×1080 | 18 | 原尺寸 | 96.83 | 0.99832 |
| 1920×1080 | 36 | 原尺寸 | 77.39 | 0.97157 |
| 1280×720 | 18 | 双线性 | 80.88 | 0.97267 |
| 1280×720 | 18 | 双三次 | 85.14 | 0.97484 |
| 1280×720 | 18 | Lanczos | 85.78 | 0.97525 |
| 1280×720 | 18 | Lanczos 后轻锐化 | 86.89 | 0.97538 |
| 1280×720 | 32 | Lanczos | 71.43 | 0.95990 |
| 960×540 | 18 | Lanczos | 79.93 | 0.96968 |

这个样本里，同为 720p 用 Lanczos 显示，编码质量变化对应约 14.34 分差距。同一份 720p 从双线性换到 Lanczos 约多 4.90 分，再加轻锐化约多 1.11 分。轻压缩 720p 甚至胜过重压缩 1080p，但前者的测试文件也更大，并非等码率比较。**据此优先改善版本选择，勿按分数承诺用户的主观提升比例。**

指标越高代表这组条件下与参考更接近。[Netflix 的 NEG 模式](https://github.com/Netflix/vmaf/blob/master/resource/doc/models_v0.md) 抑制增强带来的额外评分增益。合成图的边缘与运动不代表真人皮肤、漫画网点或细小汉字。脚本未调用晴语渲染器，也没有测 RTX、AI 模型、手机发热与真实片源。播放器当前实际缩放算法未经测定，不能把双线性那行当成晴语现状。[FFmpeg 滤镜说明](https://ffmpeg.org/ffmpeg-filters.html)

在项目根目录运行下列命令。第一条需要本机 FFmpeg 包含 libx264、libvmaf 和 ssim，测试数据只走内存。第二条是项目现有功能回归，本轮 5 个文件共 106 项通过。

```powershell
node scripts/benchmark-picture-quality.mjs
npm test -- tests/application/comicBuffer.test.ts tests/application/offlineMedia.test.ts tests/application/shortDramaPlayer.test.ts tests/application/videoPlaybackTuning.test.ts tests/application/videoPrefetchAndProxy.test.ts
```

## 推荐上线顺序与验收

1. **第一批，避免现有损失。** 先做 08、11、01，再统一 09 和 10 的选档规则。把「线路」「当前播放」「已下载」「画面增强」分开。对同一 HLS 清单调换音视频编码顺序，应该得到相同选择。能力不足时兼容档仍然能播。模拟高清页失败时应能识别备用图，补齐后翻页和续读不跳位。
2. **第二批，让大图和长看更稳。** 做 02 至 05 与 18，优先使用已有首图、清单和候播机制。用黑白网点、细汉字、竖长彩漫、双页和缺尺寸 CBZ 做盲比。测首图、放大停稳后的局部细节、翻页峰值内存与滚动锚点。
3. **第三批，按内容试增强。** 电脑漫画试 06，动画试 17，真人先验证驱动超分。安卓普通影片试 19，短剧最后接入 12。高成本原生、商业与离线模型路线先做短片对照，通过再决定是否投入。

**建议首轮试验门槛，均待真机校准。** 同一设备、亮度、片段、网速和播放速度，原样与增强交替至少三轮。测 Windows 实际 WebView2、Android 中端及高端各一部，有 iOS 发行计划再补 iPhone。每段看字幕、暗场、人脸、快速横移和镜头切换，连续播放 15 分钟并记录耗电与热状态。至少重复 20 次短剧切集、回看、旋转及画中画。增强若导致明确的错字、闪烁、黑帧或音画不同步就不发布。

建议记录首帧、达到目标档的时间、目标档停留占比、切档次数、重缓冲、掉帧、峰值内存、流量和切集延迟。Web 用 [播放质量计数器](https://developer.mozilla.org/en-US/docs/Web/API/VideoPlaybackQuality) 做区间差分。可从连续两个 5 秒窗口掉帧率超过 1% 时降级开始试验，热状态严重时立即关闭增强。弱网先减预载或视频档位，GPU 负载高先关效果。现有[播放基线](./playback-performance.md)和[连滑基线](./continuous-reading-playback.md)可复用场景与指标，但不能代替画质对照。

**交付边界。** 本轮只读检查代码、运行项目函数与合成测试，未开启显卡或手机设置，未安装模型，未上传内容，未更改现有播放器、阅读器、下载数据或保护策略。上线前需分别核对代码、模型权重和商业 SDK 的分发条件。可选模型与增强缓存宜按需安装、可单独清理。
