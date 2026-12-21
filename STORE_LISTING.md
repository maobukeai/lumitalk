# 晴语 Android 商店资料草案

此页用于准备开发者审核材料。GitHub 发行包供自行评估，公开商店投放需先完成下方核对。

## 中文商品详情

**应用名称**　晴语 LumiTalk

**简短说明**　选一段书，听示范、录下自己的声音，再和 AI 练习复述、问答和工作沟通。

**完整说明**

工作汇报总是绕远，读完一本书又说不出重点？挑一小段，先讲给晴语听。

- **把书带进通话**　在对话首页选好材料，练一场面试或工作讨论。你可以随时插话，想整理思路就静音，也能用文字继续。
- **把同一段多讲几遍**　从书中细节开始问答，再试试半分钟复述。换一个角度，用自己的话讲清楚。
- **先听再读**　按段听示范，自己录一遍并回听。也可以进入实时朗读指导，逐句练习停顿和重音。
- **留住有用的表达**　回看最近练习、搜索对话、收藏喜欢的句子，或从上次读到的地方继续。

支持导入 EPUB、文本型 PDF、DOCX、CBZ 漫画、Markdown 和 TXT，也可连接个人在线书源。请仅使用已获授权的材料。

本机阅读和跟读录音无需 AI 密钥。实时对话、在线朗读和 AI 反馈需要联网及自行配置有效的服务，服务商可能收费。Google 接口限符合服务条款的成年开发者用于专业或商业场景。服务可用性受地区、账户、模型和额度限制。AI 生成内容可能有误，请核实重要信息。

## 素材和链接

- [512 × 512 商店图标](assets/brand/play.png) 与 [1024 × 500 中文展示图](assets/brand/feature.zh-CN.png)
- [对话首页](docs/screenshots/home.png)、[书城](docs/screenshots/store.png)、[阅读](docs/screenshots/reader.png)、[跟读](docs/screenshots/recitation.png)、[朗读指导](docs/screenshots/practice.png)、[夜间阅读](docs/screenshots/night.png) 和 [声音设置](docs/screenshots/voices.png)
- [隐私政策](https://github.com/maobukeai/lumitalk/blob/main/PRIVACY.md) 和 [公开问题区](https://github.com/maobukeai/lumitalk/issues)
- [Google Play 商品详情素材规范](https://support.google.com/googleplay/android-developer/answer/9866151)

## 送审前由发布方确认

- [ ] 核实开发者身份、支持邮箱、隐私联络渠道、应用 ID 所有权和上传签名。建立可恢复的密钥备份。
- [ ] 逐一审核分发地区、使用对象、账号及计费条件和模型授权。按 [Google 服务条款](https://ai.google.dev/gemini-api/terms) 评估成年专业用户范围和限制，欧洲经济区、英国和瑞士还需注意付费服务条件。无法满足时先调整提供服务的方式和分发范围。
- [ ] 核实精读内容、书封、图标、字体、第三方软件和商店展示资料的权利。新增书源须另行许可。
- [ ] 按 [Google Play 用户数据要求](https://support.google.com/googleplay/android-developer/answer/10144311) 核对应用内披露、隐私链接、数据安全表、内容分级和麦克风用途。在正式域名检查政策可访问性和内容。
- [ ] 根据 [AI 生成内容政策](https://support.google.com/googleplay/android-developer/answer/13985936) 核实内容防护、反馈入口和人工处理流程。当前反馈由用户确认后进入 GitHub 公开草稿。需核实登录要求与应用内处理是否满足审核，并准备私密投诉渠道。
- [ ] 提供审核所需的合法服务访问方式。使用自有测试密钥，在真实 Android 手机、耳机、免提、弱网和中断恢复等环境复核。覆盖 16 KiB 页设备和不同厂商离线语音包。
- [ ] 在 Play Console 完成内部测试、预发布报告、安装与升级核验、商店文案审核和适用的测试要求，再决定正式投放。
