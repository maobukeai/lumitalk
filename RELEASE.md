# Android 与 Windows 桌面端构建和发布

5.23.0 的 Android 应用 ID 为 `com.lumitalk.app`，版本码为 `52300`（编译目标 API 37，运行目标 API 36，最低 API 24）；Windows 桌面端标识为 `com.lumitalk.desktop`（Tauri 2.0 + WebView2）。版本号见 [app.json](app.json)、[package.json](package.json) 与 [desktop/src-tauri/tauri.conf.json](desktop/src-tauri/tauri.conf.json)。

## 获取和校验发布包

前往 [GitHub Releases](https://github.com/maobukeai/lumitalk/releases) 下载同一版本的文件。

| 文件 | 用途 |
| --- | --- |
| `LumiTalk-5.23.0-arm64-v8a.apk` | Android 标准版，适合运行 64 位 ARM 系统的手机（应用内更新优先匹配） |
| `LumiTalk-5.23.0-universal.apk` | Android 兼容版，支持 arm64-v8a、armeabi-v7a、x86 和 x86_64，不确定架构时选此包 |
| `LumiTalk-5.23.0.aab` | 用于商店测试和分发的 Android App Bundle，手机直接安装请选 APK |
| `LumiTalk-5.23.0-windows-x64-setup.exe` | Windows 64 位桌面端安装程序（NSIS，基于 Tauri 2.0 + WebView2） |
| `SHA256SUMS.txt` | 以上全部发布文件的 SHA-256 摘要 |

两个 APK 使用相同的应用 ID、版本和签名。发布时保留兼容版的 `universal` 文件名标记，供已安装的旧版客户端识别。在 GitHub 草稿中上传全部文件并核对摘要后再公开。

在下载目录用 PowerShell 对照摘要。安装 Android SDK Build Tools 后，还可以通过 [apksigner](https://developer.android.com/tools/apksigner) 检查 APK 签名。

```powershell
Get-Content .\SHA256SUMS.txt
Get-FileHash -Algorithm SHA256 .\LumiTalk-5.23.0-*.apk, .\LumiTalk-5.23.0.aab, .\LumiTalk-5.23.0-windows-x64-setup.exe
Get-ChildItem .\LumiTalk-5.23.0-*.apk | ForEach-Object {
    & "$env:ANDROID_HOME\build-tools\37.0.0\apksigner.bat" verify --verbose --print-certs $_.FullName
}
```

本项目 GitHub 发布包的签名证书 SHA-256 为 `1219AA33F692169F75033E5C5B6424A998A4DBA6E3CD35A094A10194C954FA84`。文件摘要随版本变化。通过 [Play App Signing](https://developer.android.com/studio/publish/app-signing) 分发时，请分别核对上传证书和商店分发证书。安装来源的签名不同时可能无法覆盖升级，卸载旧应用前先导出需要保留的数据。

## 开始构建

验证环境使用 Windows、Node.js 24.14、npm 11、PowerShell 7.2 以上、JDK 21、Android SDK Platform 37、Build Tools 37.0.0、NDK 27.1.12297006、CMake 3.30.5、Gradle 9.4.1。确保用于构建的账号已安装相应 SDK 组件并设置 `JAVA_HOME` 和 `ANDROID_HOME`。Windows 下将项目放在短的纯英文路径可减少 C++ 中间文件路径问题。

从干净的源码目录开始。保留锁文件，勿复制自己的书库、服务地址、凭证或原生调试工程。

`npm run check:source -- --clean` 会拦截未纳管的构建输入以及和 HEAD 不一致的修改。如提示缺失，请逐项核对文件用途，在发布分支提交必要源码后从干净检出重试。修改阅读器后运行 `npm run reader:build-webview`，把生成文件随源码提交。在干净检出中重建后，使用 `npm run check:source -- --reader` 比对嵌入页。

[自动检查](.github/workflows/verify.yml) 覆盖拉取请求、合并队列和版本标签。发布前等待 Verify app and desktop 全部通过，并在仓库规则中将该检查设为合并必需。Web 目录每次都需重新导出并执行 `npm run check:release -- dist`。

```powershell
npm run check:source -- --clean
npm ci
npm run check:release
npm run typecheck
npm test
npm audit --registry=https://registry.npmjs.org
npx expo-doctor
npx expo install --check
npm run build:android
```

[Windows 脚本](scripts/build-android.ps1) 在子进程禁用 dotenv，清除继承的 `EXPO_PUBLIC_*`，生成原生工程、核对 Gradle 发行包摘要。先单独构建 ARM64，再生成四架构 APK 与 AAB，两次均启用 JavaScript 包压缩。检测到已有 `android/` 会停止，以免覆盖手写改动。未签名产物存放在以下路径。

- `android/app/build/outputs/apk/release/app-arm64-v8a-release-unsigned.apk`
- `android/app/build/outputs/apk/release/app-release-unsigned.apk`
- `android/app/build/outputs/bundle/release/app-release.aab`

在 macOS 或 Linux 上，可在无本地环境配置的全新源码目录先安装依赖、执行检查，再运行以下命令。请使用可靠来源的 SDK，检查 `android/gradle/wrapper/gradle-wrapper.properties` 的发行版和[官方 SHA-256](https://services.gradle.org/distributions/gradle-9.4.1-bin.zip.sha256)。

```sh
export NODE_ENV=production EXPO_NO_DOTENV=1 CI=1
npx expo prebuild --platform android --no-install
cd android
set -e
set -- --max-workers=5 -Pexpo.android.cmakeObjectPathMax=235 -Pandroid.cmakeVersion=3.30.5 -Pandroid.enableBundleCompression=true
./gradlew :app:assembleRelease -PreactNativeArchitectures=arm64-v8a "$@"
cp app/build/outputs/apk/release/app-release-unsigned.apk app/build/app-arm64-v8a-release-unsigned.apk
./gradlew :app:assembleRelease :app:bundleRelease -PreactNativeArchitectures=armeabi-v7a,arm64-v8a,x86,x86_64 "$@"
cp app/build/app-arm64-v8a-release-unsigned.apk app/build/outputs/apk/release/
```

原生工程由 Expo 和[本地语音模块](modules/qingyu-voice)生成。[签名插件](scripts/with-unsigned-release.cjs)移除模板给发行版使用的调试签名，[备份插件](scripts/with-private-data.cjs)将应用学习资料排除在 Android 自动备份和设备迁移之外。如单独构建提交 Google Play 的 AAB，可在 `expo prebuild` 前设置 `EXPO_PLAY_STORE_BUILD=1` 以自动剔除 `REQUEST_INSTALL_PACKAGES` 权限。

## 构建 Windows 桌面版

在独立的源码目录下安装 Node.js 24、npm 11、Rust 稳定版（MSVC 工具链）、Visual Studio C++ 构建工具、Windows SDK 和 WebView2。首次构建需要连接 npm、GitHub 和 Cargo 软件源。可在项目根目录运行以下命令。

```powershell
$env:CI = 'true'
npm ci
npm run desktop:setup
npm run check:release
cargo test --manifest-path desktop/src-tauri/Cargo.toml --locked --lib
npm run desktop:build
```

桌面 CLI 由 `desktop/package-lock.json` 锁定。直接运行 `npm run desktop:dev` 或 `npm run desktop:build` 时，桌面脚本会在 CLI 缺失或版本不符时执行安装。自动构建时请给 `CI` 设置 `true`，Tauri CLI 会拒绝数值 `1`。Cargo 从 [fqapi_core v0.6.0](https://github.com/Maicy0609/fanqie-api-collection/tree/692fea56f1b687b2cefee2abedf572f41cae7c0b) 的固定提交取源码，无需在同级目录另建仓库。本地对同级仓库的修改不会进入发布包。

打包会自动重建 Web 资源，禁用 dotenv、移除继承的 `EXPO_PUBLIC_*` 并使用独立的 Metro 临时缓存。打包前检查各平台版本与许可清单，打包时核对入口脚本内嵌的 Expo 版本。仅需 Web 产物时运行 `npm run build:web`，复查现有产物用 `npm run check:release -- dist`。每次发布前在没有同级源码仓库的目录完成一次桌面构建，检查 `desktop/src-tauri/target/release/bundle/nsis/` 下新生成的安装包。

## Windows 本机签名

在可信、受保护的 Windows 账号下操作。发布多个版本时必须续用同一份签名材料。自行创建的密钥只能签署自己的分发版本。

**仅首次为自己的发行线建立签名**时运行以下命令。已经持有密钥的维护者请跳过。

```powershell
pwsh -NoProfile -File .\scripts\init-android-signing.ps1
```

脚本创建独立的 RSA 4096 位 PKCS#12 文件、受当前 Windows 用户 DPAPI 保护的口令文件和公开证书。目录位于 `%LOCALAPPDATA%\LumiTalk\Signing\v1`，限制为当前用户访问，拒绝覆盖已有材料。请妥善备份并验证恢复流程。[DPAPI 的解密范围](https://learn.microsoft.com/windows/win32/api/dpapi/nf-dpapi-cryptprotectdata)与账号及环境有关，单纯把文件夹拷到另一台电脑可能无法恢复。更换设备或重装系统前，应通过可信方式为密钥制作可恢复的离线加密备份。请勿提交私钥、口令或任何凭据。

每次签署发行包时运行以下命令。输出目录须为空，也可通过 `-OutputDirectory` 指定新目录。

```powershell
pwsh -NoProfile -File .\scripts\sign-android.ps1
```

可在签名前单独执行 `pwsh -NoProfile -File .\scripts\verify-android-contents.ps1`。[内容检查脚本](scripts/verify-android-contents.ps1) 核对各包的架构、原生库、应用代码、64 位 ELF 加载段及部分常见的路径和凭据风险，并比对两个 APK 的资源和 DEX。还需独立检查源码、环境配置及其余资源。

签名脚本自动执行内容检查，并检查版本号、应用 ID、调试标记和 [16 KiB 对齐](https://developer.android.com/guide/practices/page-sizes)，通过单独子进程签署 APK 和 AAB，验证三个包的证书指纹并生成 `release/SHA256SUMS.txt`。其他平台可使用 [Android 官方签名流程](https://developer.android.com/studio/publish/app-signing)。

## 发布前检查

- 使用 [bundletool](https://developer.android.com/tools/bundletool) 的 `validate` 检查 AAB，并在不同设备安装生成的 APK 或拆分包。核对证书、版本、权限、原生库对齐和实际内容。
- 在干净设备验证首次启动、拒绝权限、重新授权、选段范围、导入、朗读、录音回放、通话、断网退出、数据清除和覆盖升级。对话联调仅使用测试者获准使用的服务和测试文本，避免在日志或截图中记录密钥。
- 变更依赖后，使用临时目录导出三端源映射并更新许可清单。源映射只用于本地核对，发布包不包含这些文件。

```powershell
$maps = Join-Path $env:TEMP ("lumitalk-maps-" + [guid]::NewGuid())
$env:EXPO_NO_DOTENV = '1'
Get-ChildItem Env:EXPO_PUBLIC_* | ForEach-Object { [Environment]::SetEnvironmentVariable($_.Name, $null, 'Process') }
npx expo export --platform all --source-maps external --output-dir $maps
node scripts/runtime-licenses.mjs $maps
npm run check:release
```
- [商店素材与送审清单](STORE_LISTING.md) 单列实际设备、隐私、内容反馈和开发者资料的待确认项。iOS 需独立的 macOS、Xcode、开发者签名和设备测试流程。
