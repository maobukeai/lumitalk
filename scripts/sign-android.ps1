#requires -Version 7.2
[CmdletBinding()]
param(
    [string]$OutputDirectory = (Join-Path $PSScriptRoot '../release'),
    [string]$BuildToolsVersion = '37.0.0'
)
. (Join-Path $PSScriptRoot 'android-signing-common.ps1')

$root = Split-Path $PSScriptRoot -Parent
$expo = (Get-Content -LiteralPath (Join-Path $root 'app.json') -Raw -Encoding utf8 | ConvertFrom-Json).expo
if ($expo.version -notmatch '^\d+\.\d+\.\d+$') { throw 'Use a numeric x.y.z version.' }
$unsignedApk = Join-Path $root 'android/app/build/outputs/apk/release/app-release-unsigned.apk'
$unsignedBundle = Join-Path $root 'android/app/build/outputs/bundle/release/app-release.aab'
$sdk = $env:ANDROID_HOME ?? $env:ANDROID_SDK_ROOT
$toolsDir = Join-Path $sdk "build-tools/$BuildToolsVersion"
$apkSigner = Join-Path $toolsDir 'lib/apksigner.jar'
$javaPath = Join-Path $env:JAVA_HOME 'bin/java.exe'
$buildName = "LumiTalk-$($expo.version)"
$out = [IO.Path]::GetFullPath($OutputDirectory)
$apk = Join-Path $out "$buildName.apk"
$bundle = Join-Path $out "$buildName.aab"
$checksums = Join-Path $out 'SHA256SUMS.txt'

foreach ($path in @($unsignedApk, $unsignedBundle, $keyFile, $passwordFile, $certificateFile, $apkSigner, $javaPath)) {
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { throw "Missing $path" }
}
foreach ($path in @($apk, $bundle, $checksums)) {
    if (Test-Path -LiteralPath $path) { throw "Use an empty output directory. Keeping $path" }
}
Assert-LumiSigningFolder

foreach ($artifact in @($unsignedApk, $unsignedBundle)) {
    $zip = [IO.Compression.ZipFile]::OpenRead($artifact)
    try {
        if ($zip.Entries.FullName -match '^META-INF/.*\.(RSA|DSA|EC|SF)$') { throw 'Expected unsigned Android artifacts.' }
    } finally { $zip.Dispose() }
}
& (Join-Path $PSScriptRoot 'verify-android-contents.ps1') -Apk $unsignedApk -Bundle $unsignedBundle
$badging = & (Join-Path $toolsDir 'aapt2.exe') dump badging $unsignedApk
$identity = "package: name='$($expo.android.package)' versionCode='$($expo.android.versionCode)' versionName='$($expo.version)'"
if ($LASTEXITCODE -ne 0 -or -not $badging[0].StartsWith($identity) -or $badging -match '^application-debuggable') {
    throw 'Unexpected package, version or debug flag.'
}
& (Join-Path $toolsDir 'zipalign.exe') -c -P 16 4 $unsignedApk
if ($LASTEXITCODE -ne 0) { throw 'Rebuild with native 16 KiB alignment.' }

[void][IO.Directory]::CreateDirectory($out)
$secretBytes = [System.Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($passwordFile), $null, $scope)
try {
    Invoke-LumiKeyTool 'java' @(
        '-jar', $apkSigner, 'sign', '--ks', $keyFile, '--ks-key-alias', $keyName,
        '--ks-pass', 'env:LUMITALK_KS_PASS', '--v4-signing-enabled', 'false', '--out', $apk, $unsignedApk
    ) $secretBytes
    Invoke-LumiKeyTool 'jarsigner' @(
        '-keystore', $keyFile, '-storepass:env', 'LUMITALK_KS_PASS',
        '-sigalg', 'SHA256withRSA', '-digestalg', 'SHA-256', '-signedjar', $bundle, $unsignedBundle, $keyName
    ) $secretBytes
    Invoke-LumiKeyTool 'jarsigner' @(
        '-verify', '-strict', '-keystore', $keyFile, '-storepass:env', 'LUMITALK_KS_PASS', $bundle, $keyName
    ) $secretBytes
} finally {
    [Array]::Clear($secretBytes, 0, $secretBytes.Length)
}
$certHash = (Get-FileHash -Algorithm SHA256 -LiteralPath $certificateFile).Hash
# Build Tools can label the same signer "Signer #1" or "V3.0 Signer".
# Compare the DER bytes of the one PEM certificate from each verified package.
function Assert-LumiReleaseCertificate {
    param([string[]]$Lines, [string]$Artifact)
    $pattern = '-----BEGIN CERTIFICATE-----\s*([a-zA-Z0-9+/=\s]+?)\s*-----END CERTIFICATE-----'
    $blocks = [regex]::Matches(($Lines -join [char]10), $pattern)
    if ($blocks.Count -ne 1) { throw "Expected one $Artifact signing certificate." }
    $der = [Convert]::FromBase64String($blocks[0].Groups[1].Value)
    $digest = [Convert]::ToHexString([System.Security.Cryptography.SHA256]::HashData($der))
    if ($digest -ne $certHash) { throw "Unexpected $Artifact certificate." }
}
$verified = & $javaPath -jar $apkSigner verify --verbose --print-certs-pem $apk
if ($LASTEXITCODE -ne 0) { throw 'APK verification failed.' }
Assert-LumiReleaseCertificate $verified 'APK'
$certs = & (Join-Path $env:JAVA_HOME 'bin/keytool.exe') -printcert -jarfile $bundle -rfc
if ($LASTEXITCODE -ne 0) { throw 'Cannot read AAB certificate.' }
Assert-LumiReleaseCertificate $certs 'AAB'
& (Join-Path $toolsDir 'zipalign.exe') -c -P 16 4 $apk
if ($LASTEXITCODE -ne 0) { throw 'Alignment check failed after signing.' }

$lines = foreach ($path in @($apk, $bundle)) {
    $sum = (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash.ToLowerInvariant()
    "$sum  $([IO.Path]::GetFileName($path))"
}
[IO.File]::WriteAllText($checksums, ($lines -join [char]10) + [char]10)
Write-Output "Verified $identity"
Write-Output "Certificate SHA-256 $certHash"
Write-Output $lines
