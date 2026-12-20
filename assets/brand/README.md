# 晴语的图标与书封

![晴语标志](signature.png)

橙色朝阳从翻开的书里升起，绿色书页的右下角也是对话气泡的尾巴。主图由 [mark.svg](mark.svg) 绘制，应用、网页和启动页使用同一套轮廓。

| 文件 | 尺寸 | 使用位置 |
| --- | --- | --- |
| `icon.png` | 1024 × 1024 | 带底色的 RGB 应用图标 |
| `play.png` | 512 × 512 | Google Play 的 RGBA 商店图标 |
| `feature.zh-CN.png` | 1024 × 500 | 中文展示横幅，源文件为 [feature.zh-CN.svg](feature.zh-CN.svg) |
| `adaptive.png` | 1024 × 1024 | Android 自适应前景，背景色为 `#FFF4DF` |
| `monochrome.png` | 432 × 432 | Android 主题图标蒙版 |
| `signature.png` | 384 × 384 | 透明品牌标志 |
| `splash.png` | 768 × 768 | 启动屏，背景色为 `#FCF8EF` |
| `favicon.png` | 96 × 96 | 浏览器页签 |

修改矢量稿后在项目根目录执行 `node scripts/render-brand.mjs`。同时更新 12 张精读封面可运行 `npm run brand`。封面字形按系统中可用的 Microsoft YaHei、Noto Sans CJK SC 或 PingFang SC 渲染，重新生成时请检查汉字和换行。

[精读封面](../guides) 由 [render-guides.mjs](../../scripts/render-guides.mjs) 绘制，脚本同时生成[封面索引](../../src/components/guideJackets.ts)。书城在图片载入前使用相同的底色、书名和断行。导入的出版物使用各自的封面或书名排版。
