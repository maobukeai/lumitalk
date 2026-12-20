![晴语 LumiTalk](assets/brand/feature.zh-CN.png)

# 晴语 LumiTalk

读完一段书，试试把它讲给别人听。晴语把阅读、逐句跟读和实时语音对话放在一起，适合准备自我介绍、工作汇报、面试和日常沟通。作者：**猫步可爱**。

[GitHub 仓库](https://github.com/maobukeai/lumitalk) · [下载 Android 安装包](https://github.com/maobukeai/lumitalk/releases/latest) · [导入自己的书源](tools/book-source/README.md) · [隐私政策](PRIVACY.md) · [构建与验签](RELEASE.md)

<p>
  <img src="docs/screenshots/home.png" width="23%" alt="对话首页，可选书、练习方式和音色">
  <img src="docs/screenshots/store.png" width="23%" alt="书城的精读推荐与分类">
  <img src="docs/screenshots/reader.png" width="23%" alt="打开书中的一节">
  <img src="docs/screenshots/recitation.png" width="23%" alt="跟读录音与回听">
</p>

## 从一段话开始

1. 在「书城」添加并浏览你的在线书源，或到「书架」导入 EPUB、可提取文字的 PDF、DOCX、Markdown、TXT。也可以直接粘贴文字。扫描件、复杂排版或加密文件可能无法提取正文，建议先检查章节。
2. 找到想练的一段，打开「朗读与跟读」。可以先听示范，再录下自己读的声音，回听后重录。使用本机离线朗读需要设备具备合适的中文音色，自己录音无需 AI 密钥。
3. 想和 AI 轮流说，就点「开口练」或从「对话」进入。先确认书名和练习方式，首次连接请在自己的设备上验证语音服务。导入材料默认仅限本机，允许相应小节在线使用后才能送入对话。
4. 接通后直接开口，可插话、静音、看字幕或改用键盘。挂断后可回看文字、收藏好句、回听保留的原声，或确认使用文字服务进行复盘。

| 练习方式 | 可以怎么练 |
| --- | --- |
| 情景对话 | 让对方扮演同事或面试官，练习把书中的方法用在现场。 |
| 读书问答 | 听一个与材料有关的问题，用细节支持自己的回答。 |
| 复述练习 | 关掉原文，先用自己的话讲一遍，再根据反馈补充或重讲。 |
| 朗读指导 | 听一句、跟一句，尝试调整停顿、重音和语气。 |

## 读到哪，就练到哪

- **找回原句**　点阅读页顶部的放大镜，可以跨章节搜索正文。打开结果会定位到对应段落。底部麦克风用选中的段落练习，章节末尾的「开口练」使用整节。
- **留下自己的说法**　点一段原文，写下批注。可以从阅读页或「书架 → 笔记」修改、删除笔记，删除前会请你确认。
- **安排下次练习**　在精读章节末尾点「加入复习」，从「书架 → 笔记 → 复习计划」查看到期和之后的任务。阅读进度与复习安排各自保存。

<p>
  <img src="docs/screenshots/practice.png" width="26%" alt="带着一段原文开始朗读指导">
  <img src="docs/screenshots/voices.png" width="26%" alt="选择日常通话音色">
  <img src="docs/screenshots/night.png" width="26%" alt="在深松夜间模式下看书">
</p>

## 对话依据哪本书

你明确选定的书和选段优先。首次打开时，会从你的个人书架选书；如果还没有放书，可以先导入本地图书或连接在线书源。兴趣帮助排列推荐，切换场景或练习角度会保留当前选书。可以重新选书，也可以从阅读页把指定段落带进练习。

应用从允许使用的范围内检索相关片段，为这一轮模型请求提供上下文。个人批注是否参与语音检索可在设置中调整。练习角度会轮换，同一节材料有限，仍可能遇到相似的问题。AI 可能误读原意，请对照原文核实。

发行包不包含内置书库。出版物全文和个人书库由使用者自行准备，支持本地导入或通过[独立书源](tools/book-source/README.md)按需下载。请确保有权使用和分享相关材料。

## 连接与声音

- 晴语没有内置公用密钥。打开首页连接入口，可配置 Google Gemini Live，并选择是否同时配置文字问答和复盘。也可以在设置中单独管理兼容的文字接口和语音连接。密钥只应交给你信任的服务。
- 默认接口分别用于[实时通话、在线朗读和文字](src/content/googleModels.ts)。模型和额度互相独立。未连接、网络中断或服务拒绝请求时会提示处理，AI 对话需要真实在线服务。
- 应用提供柔和、清晰、沉稳三种常用音色，展开后还有轻快和有力。可固定音色，也可开启随角色换声。试听采用 Google 语音合成，实际对话韵律会随内容变化。验证、试听和使用服务可能产生费用。
- 连接前请阅读 [Gemini API 条款](https://ai.google.dev/gemini-api/terms) 和[支持地区](https://ai.google.dev/gemini-api/docs/available-regions)。该 API 限年满 18 岁的开发者用于专业或商业场景，分发范围和地区另有限制。请先确认你具备相应资格。
- 原生端凭证保存在系统安全存储，网页端刷新后需重新填写。默认在本机保留通话原声，可在「声音与朗读」关闭。备份文件未加密，请妥善保管。详见[隐私政策](PRIVACY.md)。

## 在本地运行

推荐 Node.js 24 和 npm 11，使用锁文件安装依赖。

```sh
npm ci
npm run typecheck
npm test
npm run web
```

网页使用麦克风需要受支持的浏览器和安全上下文，如本机 localhost 或 HTTPS。原生语音模块包含 Kotlin 和 Swift 代码，请使用原生构建。安装相应 SDK 后，分别用 `npm run android` 或在安装 Xcode 的 macOS 上用 `npm run ios`。修改原生插件或应用配置后，需在干净目录重新生成原生项目。

- [版本记录](CHANGELOG.md) 介绍新功能和已知限制。
- [构建与签名](RELEASE.md) 说明如何生成 APK 和 AAB，如何校验正式版本。
- [书源工具](tools/book-source/README.md) 支持 EPUB 目录打包、封面索引、鉴权和私有部署。
- [品牌文件](assets/brand/README.md) 提供图标、启动图、横幅和精读封面的源稿。
- [应用内第三方许可](src/content/runtimeLicenses.ts) 可离线查阅。

## 自动更新与反馈

应用支持直接从 GitHub Releases 自动检查更新（可在「设置 → 数据」开启或关闭），发现新版本时会提醒并支持 Android 应用内下载安装包；检查更新仅请求公开版本信息，不上传任何个人记录或密钥。

请从应用内「反馈 AI 内容」或[项目问题区](https://github.com/maobukeai/lumitalk/issues/new)提交。请说明版本、系统、操作步骤和期望结果。GitHub 问题公开可见，请隐去账号、语音、书摘、密钥、书源地址和其他私人资料。
