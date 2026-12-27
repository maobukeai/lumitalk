# 晴语 · 星光翻页

![晴语标志](signature.png)

杏色的笑脸太阳和四角星从书页后升起。左页由浅蓝过渡到靛蓝，右页由鸢尾紫过渡到深紫，左下角保留对话气泡的尾巴。品牌主色为杏色 `#FFB35F` 和鸢尾紫 `#8151EF`。

| 文件 | 尺寸 | 使用位置 |
| --- | --- | --- |
| `icon.png` | 1024 × 1024 | 带底色的 RGB 应用图标 |
| `play.png` | 512 × 512 | Google Play 的 RGBA 商店图标 |
| `feature.zh-CN.png` | 1024 × 500 | 中文展示横幅，源文件为 [feature.zh-CN.svg](feature.zh-CN.svg) |
| `adaptive.png` | 1024 × 1024 | Android 自适应前景 |
| `adaptive-background.png` | 1024 × 1024 | Android 自适应渐变背景，纯色回退为 `#F7F5FF` |
| `monochrome.png` | 432 × 432 | Android 主题图标蒙版 |
| `signature.png` | 384 × 384 | 透明品牌标志 |
| `splash.png` | 768 × 768 | 启动屏，背景色为 `#F7F5FF` |
| `favicon.png` | 96 × 96 | 浏览器页签 |
| `public/qingyu.svg` | 矢量 | 网页初始画面和支持 SVG 的浏览器页签 |
| `public/apple-touch-icon.png` | 180 × 180 | iPhone、iPad 网页添加到主屏幕时使用的图标 |
| `desktop/src-tauri/icons/` | 16 至 512 px | 桌面程序、任务栏及安装包图标 |

## 风格与图标

默认使用「鸢尾星光」与「星光翻页」。另外五枚图标的源稿在 [presets](presets) 下，文件名与 [风格配置](../../src/theme/presetData.json) 中的键对应。「青松暖纸」默认配绿色书页，「恢复原搭配」会在相同页面上使用鸢尾紫的「星光翻页」。

网页标签、应用内标志、开屏画面和桌面端运行窗口都使用选中的图标。安装程序和固定快捷方式保留主图标。Android 与 iOS 的桌面图标需要带 [原生模块](../../modules/qingyu-appearance) 和 [构建插件](../../scripts/with-appearance-icons.cjs) 的新安装包。

## 更新方法

修改 [mark.svg](mark.svg)、[备用图标源稿](presets)、[monochrome.svg](monochrome.svg) 或 [feature.zh-CN.svg](feature.zh-CN.svg) 后，在项目根目录执行 `npm run brand`。脚本同步导出所有图标、横幅、网页标志和开屏组件。检查横幅中文字体及小尺寸图标后，将源文件和生成文件一并提交。

- [mark.svg](mark.svg) 里的六个图层注释用于生成 [开屏组件](../../src/components/launch/markLayers.generated.tsx)。每个图层的渐变定义需放在该层内，动画节奏和锚点在 [LaunchArtwork.tsx](../../src/components/launch/LaunchArtwork.tsx) 中维护。
- Android 从桌面图标启动后连续更换两次图标，检查应用仍在前台、桌面只有一个入口、冷启动与之前保存的搭配一致。桌面别名指向 `LauncherActivity`，由它把系统启动屏交给固定的 `MainActivity`，以免停用旧别名时关掉用户正在看的页面。
- 自适应图标的前景和单色蒙版使用相同的留白。检查圆形、圆角方形和系统着色效果时，请使用系统图标遮罩预览。
- 鸢尾星光浅色启动图使用 `#F7F5FF` 底色。调整启动配色时同步核对 `app.json`、`public/index.html`、`public/appearance.js`、`AppLaunch.tsx` 和构建插件。运行 `npx vitest run tests/application/appearance.test.ts` 可检查 72 组风格、明暗模式和图标搭配。
- 商店和原生图标需要重新打包才能生效。网页导出后，应一起部署 `appearance.js`、`styles/`、`qingyu.svg`、`apple-touch-icon.png` 和 `favicon.ico`。
