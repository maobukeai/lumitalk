# 把自己的 EPUB 书库接入晴语

晴语可以直接在「书架 → 导入」打开文件。需要多台设备从同一个目录挑书时，再准备一个在线书源。请仅处理自己有权使用的书籍和封面，妥善保管目录、访问凭证和质检报告。

## 1. 整理图书

服务器需要 Node.js。以下命令在项目根目录运行。输入目录可放在项目外，使用唯一编号将封面与 EPUB 对应起来。

```text
library/
  01 口才表达/
    001 - 公园里的分享会 - 晴语示例（2026）.epub
  02 高情商沟通/
    002 - 怎样听见对方 - 晴语示例.epub
jackets/
  001.jpg
  002.png
```

```sh
npm run book-source:pack -- --input ./library --covers-dir ./jackets --output ./book-source-dist --source-name "我的书架"
```

- 打包工具递归读取 EPUB。文件名支持 1 至 5 位编号、书名、作者和可选年份。类别映射见 [打包脚本](../../scripts/pack-book-source.mjs)。
- 使用编号对应的 JPG、PNG、WebP 封面，也可从 EPUB 内提取。默认缩略图最大宽度 360 像素，JPEG 质量 80。需要保留原尺寸时指定 `--thumb-width 0`。
- `--link-mode copy` 为默认方式。`hardlink` 适用于同一磁盘，修改硬链接会影响原文件。`catalog-only` 适合文件已在目标位置的目录更新。
- 检查 `quality-report.md` 中的缺失封面、大小和正文问题。报告含本机路径，请勿公开。上线前确认 `catalog.json`、`covers.json`、`books/`、`covers/` 四项相互匹配。目录上限 5 MiB，封面索引 2 MiB，单本下载默认上限 30 MiB。

## 2. 在本机试读

```sh
npm run book-source:serve -- --dir ./book-source-dist
```

同一台电脑上运行 `npm run web`，到「我的 → 书源管理」填写名称、目录地址 `http://127.0.0.1:8788/catalog.json`，选择“无鉴权”并测试连接。无凭证时服务仅接受本机预览请求。端口可通过 `--port` 调整。

手机里的 `127.0.0.1` 指向手机自身。跨设备使用时，请给书源配置 HTTPS 域名和有效证书，并在服务进程中设置 `BOOK_SOURCE_TOKEN`，或同时设置 `BOOK_SOURCE_USER` 和 `BOOK_SOURCE_PASS`。本地 Node 服务提供 HTTP，可放在 HTTPS 反向代理后。切勿将密码放进 URL、前端环境变量或命令历史。

## 3. 在手机上使用

1. 在「书城 → 添加书源」或「我的 → 书源管理」填写完整的 HTTPS 目录地址。
2. 选择 Bearer Token 或 Basic 账号密码。Bearer 输入框只填令牌本身。测试通过后保存，已有目录可手动刷新。
3. 打开书城，搜索一本书，点详情并下载。目录和封面可以先浏览，正文按需下载。重新登录或更换服务地址后检查凭证。
4. 打开原文，选择段落，点「开口练」。本机材料默认限制在线使用。只有你允许相应小节后，才能将获准的内容用于在线练习。
5. 更换版本时先确认书名、章节和进度。删除书源与删除已入架的本机书籍分别操作。

如果返回 401，检查所选鉴权方式和凭证。目录能打开但缺少图片时，检查 `coversIndexPath`、`coversBasePath`、图片类型、编号和鉴权。请把受保护的文件放在同一个 HTTPS 站点，使用相对路径。网页端跨域请求还需要允许 `Authorization` 的 CORS 预检。

## 可选的 Cloudflare R2 部署

[Worker 模板](cloudflare-worker/worker.js) 从私有桶读取两份索引、EPUB 和封面。使用 [wrangler.toml](cloudflare-worker/wrangler.toml) 的 `BOOK_BUCKET` 绑定并配置独立的 Worker Secret `BOOK_SOURCE_TOKEN`。应用只需要书源访问令牌。R2 管理密钥留在上传端。

先在本地检查待传内容，以下命令不发起网络请求。

```sh
npm run book-source:upload-r2 -- --dir ./book-source-dist --dry-run
```

确认桶名、发布范围和目录内容后，在本地设置下列任一组环境变量，再去掉 `--dry-run` 上传到指定桶。

| 访问方式 | 上传端变量 |
| --- | --- |
| Cloudflare API | `CLOUDFLARE_ACCOUNT_ID`、`CLOUDFLARE_API_TOKEN`、`R2_BUCKET` |
| S3 兼容接口 | `R2_ENDPOINT`、`R2_ACCESS_KEY_ID`、`R2_SECRET_ACCESS_KEY`、`R2_BUCKET` |

按 [Cloudflare 的 R2 Worker 说明](https://developers.cloudflare.com/r2/api/workers/workers-api-usage/) 设置桶绑定并部署 Worker，保持桶的公共访问关闭。手机填写 Worker 域名下的 `/catalog.json`。上传端的令牌与读者使用的令牌应分别管理和轮换。
