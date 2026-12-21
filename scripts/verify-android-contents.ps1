#requires -Version 7.2
# Check a local, trusted build before release signing. No signing key needed.
[CmdletBinding()]
param(
    [string]$Apk = (Join-Path $PSScriptRoot '../android/app/build/outputs/apk/release/app-release-unsigned.apk'),
    [string]$Bundle = (Join-Path $PSScriptRoot '../android/app/build/outputs/bundle/release/app-release.aab'),
    [string]$Arm64Apk = (Join-Path $PSScriptRoot '../android/app/build/outputs/apk/release/app-arm64-v8a-release-unsigned.apk')
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Assert-LumiElfAlignment([byte[]]$Bytes, [string]$Name) {
    # Android's 16 KiB page requirement applies to the 64-bit ABIs.
    # Read p_align for every PT_LOAD segment. zipalign checks only the outer ZIP.
    if ($Bytes.Length -lt 64 -or [BitConverter]::ToUInt32($Bytes, 0) -ne 0x464C457F -or
        $Bytes[4] -ne 2 -or $Bytes[5] -ne 1) { throw "Expected little-endian ELF64 in $Name" }
    $offset = [BitConverter]::ToUInt64($Bytes, 32)
    $width = [BitConverter]::ToUInt16($Bytes, 54)
    $count = [BitConverter]::ToUInt16($Bytes, 56)
    if ($width -lt 56 -or $offset -gt $Bytes.Length -or
        $offset + [long]$width * $count -gt $Bytes.Length) { throw "Bad ELF program headers in $Name" }
    $loads = 0
    for ($i = 0; $i -lt $count; $i++) {
        $start = [int]($offset + $i * $width)
        if ([BitConverter]::ToUInt32($Bytes, $start) -ne 1) { continue }
        $loads++
        $alignment = [BitConverter]::ToUInt64($Bytes, $start + 48)
        $fileOffset = [BitConverter]::ToUInt64($Bytes, $start + 8)
        $address = [BitConverter]::ToUInt64($Bytes, $start + 16)
        if ($alignment -lt 16384 -or ($fileOffset % 16384) -ne ($address % 16384)) {
            throw "16 KiB page alignment failed in $Name"
        }
    }
    if ($loads -eq 0) { throw "Missing ELF load segment in $Name" }
}

# AAB resources use different paths and encodings. The two APKs, however,
# must share all packaged assets, compiled resources and application code.
$sharedEntries = '^(assets/(index\.android\.bundle|app\.config)|lib/[^/]+/[^/]+\.so)$'
$apkResources = '^(assets/.+|res/.+|resources\.arsc|classes\d*\.dex)$'
function Get-LumiArchiveContents([string]$File, [string]$Prefix, [string[]]$ExpectedAbis) {
    $archive = [IO.Compression.ZipFile]::OpenRead([IO.Path]::GetFullPath($File))
    # Resource names compressed by aapt can differ only by case.
    $hashes = [hashtable]::new([StringComparer]::Ordinal)
    $abis = @{}
    try {
        foreach ($entry in $archive.Entries) {
            $path = $entry.FullName
            if ($path -match '(^|/)(\.env($|\.)|.*\.(keystore|dpapi|jks|p12|epub|sqlite3?|pem|key)$|network_security_config\.xml$|catalog\.json$|google-services\.json$)') {
                throw "Unexpected private asset or test configuration in $path"
            }
            if (-not $path.StartsWith($Prefix, [StringComparison]::Ordinal)) { continue }
            $name = $path.Substring($Prefix.Length)
            if ($name.EndsWith('/')) { continue }
            if ($name -clike 'lib/*') {
                if ($name -cnotmatch '^lib/([^/]+)/[^/]+\.so$' -or $Matches[1] -cnotin $ExpectedAbis) {
                    throw "Unexpected native entry $name in $File"
                }
            }
            if ($hashes.ContainsKey($name)) { throw "Duplicate Android entry $name" }
            if ($name -cnotmatch $sharedEntries) {
                if ($Prefix -ne '' -or $name -cnotmatch $apkResources) { continue }
                $stream = $entry.Open()
                $sha = [System.Security.Cryptography.SHA256]::Create()
                try { $hashes[$name] = [Convert]::ToHexString($sha.ComputeHash($stream)) }
                finally { $sha.Dispose(); $stream.Dispose() }
                continue
            }
            if ($entry.Length -le 0 -or $entry.Length -gt 128MB) { throw "Review the size of $name" }
            $reader = [IO.BinaryReader]::new($entry.Open())
            try { $bytes = $reader.ReadBytes([int]$entry.Length) } finally { $reader.Dispose() }
            if ($bytes.Length -ne $entry.Length) { throw "Truncated entry $name" }
            if ($name -match '^lib/([^/]+)/') {
                $abi = $Matches[1]
                $abis[$abi] = $true
                if ($abi -in @('arm64-v8a', 'x86_64')) { Assert-LumiElfAlignment $bytes $name }
            }
            $strings = [Text.Encoding]::Latin1.GetString($bytes)
            if ($strings -match '(?:[A-Za-z]:[/\\]Users[/\\]|/Users/|/home/)[^/\\\x00]+[/\\](?:\.gradle|\.android|AppData|Desktop|Documents)[/\\]') {
                throw "Personal build path found in $name"
            }
            if ($name.StartsWith('assets/') -and $strings -cmatch 'AIza[A-Za-z0-9_-]{35}|github_pat_[A-Za-z0-9_]{30,}|-----BEGIN (?:RSA |EC )?PRIVATE KEY-----') {
                throw "Possible credential in $name"
            }
            $hashes[$name] = [Convert]::ToHexString([System.Security.Cryptography.SHA256]::HashData($bytes))
        }
    } finally { $archive.Dispose() }
    foreach ($abi in $ExpectedAbis) {
        if (-not $abis.ContainsKey($abi)) { throw "Missing $abi in $File" }
    }
    foreach ($asset in @('assets/index.android.bundle', 'assets/app.config')) {
        if (-not $hashes.ContainsKey($asset)) { throw "Missing $asset" }
    }
    return $hashes
}

function Assert-LumiMatchingContents([hashtable]$Universal, [hashtable]$Other, [string]$Include, [string]$Label) {
    $names = @($Universal.Keys -cmatch $Include)
    if ($names.Count -ne $Other.Count) { throw "Universal APK and $Label contain different entry counts." }
    foreach ($name in $names) {
        if ($Universal[$name] -cne $Other[$name]) { throw "Universal APK and $Label differ in $name" }
    }
    Write-Output "Verified $($names.Count) matching entries in $Label, including 16 KiB ELF checks."
}

$allAbis = @('arm64-v8a', 'armeabi-v7a', 'x86', 'x86_64')
$packageEntries = Get-LumiArchiveContents $Apk '' $allAbis
$bundleEntries = Get-LumiArchiveContents $Bundle 'base/' $allAbis
Assert-LumiMatchingContents $packageEntries $bundleEntries $sharedEntries 'AAB'
$arm64Entries = Get-LumiArchiveContents $Arm64Apk '' @('arm64-v8a')
Assert-LumiMatchingContents $packageEntries $arm64Entries '^(?!lib/)|^lib/arm64-v8a/' 'arm64-v8a APK'
