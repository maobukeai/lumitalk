#requires -Version 7.2
# Use a clean checkout in a short ASCII path on Windows.
# Produces UNSIGNED APK + AAB. No credentials are required for compilation.
[CmdletBinding()]
param([ValidateRange(1,32)][int]$Workers = 5)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if (-not $IsWindows) { throw 'For macOS or Linux see RELEASE.md.' }
$project = Split-Path $PSScriptRoot -Parent
if (Test-Path -LiteralPath (Join-Path $project 'android')) {
    throw 'Use a clean source directory without android/. No generated project will be deleted by this script.'
}
if (-not (Test-Path -LiteralPath (Join-Path $project 'node_modules/.bin/expo.cmd'))) {
    throw 'Run npm ci first.'
}

Push-Location -LiteralPath $project
try {
    $env:CI = '1'
    $env:NODE_ENV = 'production'
    $env:EXPO_NO_DOTENV = '1'
    $env:EXPO_NO_TELEMETRY = '1'
    Get-ChildItem Env:EXPO_PUBLIC_* | ForEach-Object {
        [Environment]::SetEnvironmentVariable($_.Name, $null, 'Process')
    }
    $env:ANDROID_HOME = $env:ANDROID_HOME ?? $env:ANDROID_SDK_ROOT ?? (Join-Path $env:LOCALAPPDATA 'Android/Sdk')
    & .\node_modules\.bin\expo.cmd prebuild --platform android --no-install
    if ($LASTEXITCODE -ne 0) { throw 'Expo prebuild failed.' }
    $file = Join-Path $project 'android/gradle/wrapper/gradle-wrapper.properties'
    $wrapper = Get-Content -LiteralPath $file -Raw
    if ($wrapper -notmatch 'gradle-9\.4\.1-bin\.zip') {
        throw 'Check the new Gradle wrapper and set its official distribution checksum.'
    }
    # https://services.gradle.org/distributions/gradle-9.4.1-bin.zip.sha256
    $sum = '2ab2958f2a1e51120c326cad6f385153bb11ee93b3c216c5fccebfdfbb7ec6cb'
    if ($wrapper -notmatch 'distributionSha256Sum') {
        $wrapper = $wrapper.TrimEnd() + [char]10 + "distributionSha256Sum=$sum" + [char]10
    }
    if ($wrapper -notmatch "distributionSha256Sum=$sum") { throw 'Unexpected Gradle checksum.' }
    [IO.File]::WriteAllText($file, ($wrapper -replace 'networkTimeout=10000\b', 'networkTimeout=120000'))
    Set-Location -LiteralPath ./android
    $arguments = @(
        ':app:assembleRelease', ':app:bundleRelease', '--console=plain', "--max-workers=$Workers",
        '-Dorg.gradle.jvmargs=-Xmx4608m -XX:MaxMetaspaceSize=1g -Dfile.encoding=UTF-8',
        '-Pexpo.android.cmakeObjectPathMax=235', '-Pandroid.cmakeVersion=3.30.5'
    )
    & .\gradlew.bat @arguments
    if ($LASTEXITCODE -ne 0) { throw 'Android build failed.' }
    foreach ($artifact in @('apk/release/app-release-unsigned.apk', 'bundle/release/app-release.aab')) {
        $artifactPath = Join-Path $project "android/app/build/outputs/$artifact"
        if (-not (Test-Path -LiteralPath $artifactPath)) { throw "Missing unsigned output $artifact" }
        Write-Output $artifactPath
    }
} finally {
    Pop-Location
}
