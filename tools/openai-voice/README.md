# 晴语 OpenAI 语音凭证服务

这个服务为晴语 Android 版的实时通话和在线朗读签发 60 秒有效的 OpenAI Realtime 客户端凭证，并转发用户主动提交的短句跟读分析。部署者使用自己的 OpenAI 项目密钥和额度。晴语的语音设置只需填写 HTTPS 服务地址和独立的访问码。

## 运行

需要 Node.js 22 或更新版本。通过进程管理器注入环境变量，或将下面的变量写入仓库外仅服务账户可读的环境文件。

| 环境变量 | 值 |
| --- | --- |
| `OPENAI_API_KEY` | 服务端 OpenAI 项目密钥 |
| `QINGYU_VOICE_ACCESS_TOKEN` | 单独生成的随机访问凭据，建议使用至少 32 字节随机值编码。晴语使用这个值向服务鉴权 |
| `QINGYU_VOICE_HOST` | 默认 `127.0.0.1` |
| `QINGYU_VOICE_PORT` | 默认 `8788` |

```sh
node --env-file=/private/path/qingyu-voice.env tools/openai-voice/server.mjs
```

在同一主机上使用 HTTPS 反向代理，让 Android 真机访问可信证书的域名。把下面两个 POST 路由转发到 `http://127.0.0.1:8788`，保留 `Authorization` 头和 `Cache-Control: no-store`。在代理上为这两个路由设置速率限制，并关闭请求头、请求体和响应体记录。Node 端口保留在回环地址或代理可访问的私有网络内。

## 接口

`POST /v1/realtime/client-secret` 接收空请求体和 `Authorization: Bearer <服务访问凭据>`。成功时返回 JSON 对象，其字段为 `value` 和 `expires_at`。`expires_at` 是 Unix 秒级时间戳。Android 设置页填写 HTTPS 根地址（例如 `https://voice.example.com`）和服务访问码，晴语会追加接口路径。

`POST /v1/pronunciation/feedback` 使用同一个服务访问码。用户点「分析这次跟读」后，应用才上传一条参考短句和一次最长 15 秒的 M4A 录音。服务把录音以内联方式发送给 OpenAI Responses API，并用 `store: false` 请求。接口返回一条发音建议、清楚或无法判断的提示。每个服务进程允许连续接受 3 个有效分析请求，之后每 10 秒恢复一个名额。达到限制时返回 `429` 和 `Retry-After`。使用这项功能前，项目需要能调用 `gpt-6.3-astra`。 [OpenAI 音频理解文档](https://developers.openai.com/api/docs/guides/audio-understanding)

## Android 真机验证

1. 打开「设置 → 语音 → 实时语音通话」，选择「OpenAI Realtime」。填入连接信息后检查并保存，确认当前语音服务显示 OpenAI。
2. 回到对话页拨打，先说一句话，再在 AI 回答时开口插话。确认旧回复停止，新回复可以继续播放。分别用扬声器、听筒和已连接的蓝牙设备验证。
3. 静音、取消静音并挂断，在通话记录里分别回听自己的声音和 AI 的声音。
4. 在「声音与朗读」对比 Marin 和 Cedar，选择后开启新通话确认声音已更新。打开允许在线使用的文字章节，从「朗读与跟读」开始 OpenAI 朗读，核对所选音色、分段、跳转、暂停和续播。
5. 在同一章节录制 15 秒以内的短句，先在本机回听，再点击「分析这次跟读」。检查返回的建议。将章节改回仅本机后，验证设备朗读和回听仍可使用。

`401` 表示访问凭据错误。`502` 表示 OpenAI 请求失败或返回无效凭证。`504` 表示等待 OpenAI 超时。

服务为 `gpt-realtime-2.1-mini` 创建语音会话凭证。OpenAI 允许在凭证到期前创建多个会话，也允许客户端覆盖部分会话配置。访问凭据应只发给获准试用的用户，账单限额和凭证签发速率由部署方管理。[OpenAI 短期凭证文档](https://developers.openai.com/api/reference/resources/realtime/subresources/client_secrets/methods/create)

```sh
node --test tools/openai-voice/server.test.mjs
```
