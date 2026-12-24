#requires -Version 5.1
# 从相邻仓库 ../fanqie-api-collection/crates/fqapi-android 交叉编译 4 个 Android ABI 的 libfqapi_embedded.so
# 并同步至 modules/qingyu-fqapi/android/src/main/jniLibs/<abi>/libfqapi_embedded.so
[CmdletBinding()]
param(
    [string[]]$Abis = @('arm64-v8a', 'armeabi-v7a', 'x86', 'x86_64'),
    [string]$Toolchain = 'stable-x86_64-pc-windows-msvc',
    [int]$MinApi = 24
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$projectRoot = Split-Path $PSScriptRoot -Parent
$crateDir = Join-Path (Split-Path $projectRoot -Parent) 'fanqie-api-collection\crates\fqapi-android'
if (-not (Test-Path -LiteralPath (Join-Path $crateDir 'Cargo.toml'))) {
    throw "未找到 fqapi-android 源码目录：$crateDir"
}

$sdkRoot = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } elseif ($env:ANDROID_SDK_ROOT) { $env:ANDROID_SDK_ROOT } else { Join-Path $env:LOCALAPPDATA 'Android\Sdk' }
$ndkDir = Get-ChildItem (Join-Path $sdkRoot 'ndk') -Directory | Sort-Object Name -Descending | Select-Object -First 1
if (-not $ndkDir) {
    throw "未在 $sdkRoot\ndk 下找到 Android NDK"
}
$llvmBin = Join-Path $ndkDir.FullName 'toolchains\llvm\prebuilt\windows-x86_64\bin'
$arExe = Join-Path $llvmBin 'llvm-ar.exe'
$stripExe = Join-Path $llvmBin 'llvm-strip.exe'
$readelfExe = Join-Path $llvmBin 'llvm-readelf.exe'
$nmExe = Join-Path $llvmBin 'llvm-nm.exe'

$abiMap = @{
    'arm64-v8a'   = @{ Target = 'aarch64-linux-android';   ClangPrefix = 'aarch64-linux-android';   EnvSuffix = 'aarch64_linux_android';   LinkerEnv = 'CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER' }
    'armeabi-v7a' = @{ Target = 'armv7-linux-androideabi'; ClangPrefix = 'armv7a-linux-androideabi'; EnvSuffix = 'armv7_linux_androideabi'; LinkerEnv = 'CARGO_TARGET_ARMV7_LINUX_ANDROIDEABI_LINKER' }
    'x86'         = @{ Target = 'i686-linux-android';      ClangPrefix = 'i686-linux-android';      EnvSuffix = 'i686_linux_android';      LinkerEnv = 'CARGO_TARGET_I686_LINUX_ANDROID_LINKER' }
    'x86_64'      = @{ Target = 'x86_64-linux-android';    ClangPrefix = 'x86_64-linux-android';    EnvSuffix = 'x86_64_linux_android';    LinkerEnv = 'CARGO_TARGET_X86_64_LINUX_ANDROID_LINKER' }
}

$jniShim = Join-Path $crateDir 'jni_shim.c'
$jniLibsRoot = Join-Path $projectRoot 'modules\qingyu-fqapi\android\src\main\jniLibs'

Write-Host "[fqapi-android] NDK: $($ndkDir.Name) | Toolchain: $Toolchain | MinApi: $MinApi"

Push-Location -LiteralPath $crateDir
try {
    foreach ($abi in $Abis) {
        if (-not $abiMap.ContainsKey($abi)) { throw "不支持的 ABI: $abi" }
        $cfg = $abiMap[$abi]
        $target = $cfg.Target
        $clangCmd = Join-Path $llvmBin ("{0}{1}-clang.cmd" -f $cfg.ClangPrefix, $MinApi)
        if (-not (Test-Path -LiteralPath $clangCmd)) {
            throw "未找到 NDK 编译器：$clangCmd"
        }

        [Environment]::SetEnvironmentVariable("CC_$($cfg.EnvSuffix)", $clangCmd, 'Process')
        [Environment]::SetEnvironmentVariable("AR_$($cfg.EnvSuffix)", $arExe, 'Process')
        [Environment]::SetEnvironmentVariable($cfg.LinkerEnv, $clangCmd, 'Process')

        $remapFlags = @()
        if ($env:USERPROFILE) { $remapFlags += "--remap-path-prefix=$($env:USERPROFILE)=/home/builder" }
        $cargoHome = if ($env:CARGO_HOME) { $env:CARGO_HOME } elseif ($env:USERPROFILE) { Join-Path $env:USERPROFILE '.cargo' } else { '' }
        if ($cargoHome) { $remapFlags += "--remap-path-prefix=$cargoHome=/cargo" }
        $parentRoot = Split-Path $projectRoot -Parent
        if ($parentRoot) { $remapFlags += "--remap-path-prefix=$parentRoot=/src" }
        $existingRustFlags = if ($env:RUSTFLAGS) { $env:RUSTFLAGS } else { '' }
        [Environment]::SetEnvironmentVariable('RUSTFLAGS', (($remapFlags + $existingRustFlags) -join ' ').Trim(), 'Process')

        Write-Host "[fqapi-android] >>> cargo build ($abi / $target)..."
        & cargo "+$Toolchain" build --release --target $target
        if ($LASTEXITCODE -ne 0) { throw "cargo build 失败：$target" }

        $staticLib = Join-Path $crateDir "target\$target\release\libfqapi_embedded.a"
        if (-not (Test-Path -LiteralPath $staticLib)) {
            throw "未生成静态库：$staticLib"
        }

        $outDir = Join-Path $jniLibsRoot $abi
        New-Item -ItemType Directory -Force -Path $outDir | Out-Null
        $outSo = Join-Path $outDir 'libfqapi_embedded.so'

        Write-Host "[fqapi-android] >>> link $outSo..."
        $linkArgs = @(
            '-shared', '-O2', '-fPIC',
            '-Wl,-soname,libfqapi_embedded.so',
            '-Wl,-z,max-page-size=16384',
            '-Wl,--gc-sections',
            '-Wl,--exclude-libs,ALL',
            $jniShim,
            $staticLib,
            '-llog', '-lz', '-lm', '-ldl',
            '-o', $outSo
        )
        & $clangCmd @linkArgs
        if ($LASTEXITCODE -ne 0) { throw "链接失败：$abi" }

        & $stripExe --strip-unneeded $outSo
        if ($LASTEXITCODE -ne 0) { throw "strip 失败：$abi" }

        # 验证导出 JNI 符号与 16KB 对齐
        $syms = & $nmExe -D --defined-only $outSo
        foreach ($need in @('Java_com_lumitalk_fqapi_QingyuFqapiModule_nativeInit', 'Java_com_lumitalk_fqapi_QingyuFqapiModule_nativeDispatchJson', 'Java_com_lumitalk_fqapi_QingyuFqapiModule_nativeMaterializeMp4', 'Java_com_lumitalk_fqapi_QingyuFqapiModule_nativeShutdown')) {
            if (-not ($syms | Select-String -SimpleMatch $need)) {
                throw "$abi 缺少导出符号：$need"
            }
        }
        $sizeMB = [math]::Round((Get-Item -LiteralPath $outSo).Length / 1MB, 2)
        $alignInfo = (& $readelfExe -lW $outSo | Select-String 'LOAD' | Select-Object -First 1).ToString().Trim()
        Write-Host "[fqapi-android] OK $abi ($sizeMB MB) | $alignInfo"
    }
} finally {
    Pop-Location
}
