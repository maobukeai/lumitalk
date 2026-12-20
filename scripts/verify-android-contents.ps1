#requires -Version 7.2
# Check a local, trusted build before release signing. No signing key needed.
[CmdletBinding()]
param(
    [string]$Apk = (Join-Path $PSScriptRoot '../android/app/build/outputs/apk/release/app-release-unsigned.apk'),
    [string]$Bundle = (Join-Path $PSScriptRoot '../android/app/build/outputs/bundle/release/app-release.aab')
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

function Get-LumiArchiveContents([string]$File, [string]$Prefix) {
    $archive = [IO.Compression.ZipFile]::OpenRead([IO.Path]::GetFullPath($File))
    $hashes = @{}
    $abis = @{}
    try {
        foreach ($entry in $archive.Entries) {
            $path = $entry.FullName
            if ($path -match '(^|/)(\.env($|\.)|.*\.(keystore|dpapi|jks|p12|epub|sqlite3?|pem|key)$|network_security_config\.xml$|catalog\.json$|google-services\.json$)') {
                throw "Unexpected private asset or test configuration in $path"
            }
            if (-not $path.StartsWith($Prefix, [StringComparison]::Ordinal)) { continue }
            $name = $path.Substring($Prefix.Length)
            if ($name -notmatch '^(assets/(index\.android\.bundle|app\.config)|lib/[^/]+/[^/]+\.so)$') { continue }
            if ($hashes.ContainsKey($name)) { throw "Duplicate Android entry $name" }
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
    foreach ($abi in @('arm64-v8a', 'armeabi-v7a', 'x86', 'x86_64')) {
        if (-not $abis.ContainsKey($abi)) { throw "Missing $abi" }
    }
    foreach ($asset in @('assets/index.android.bundle', 'assets/app.config')) {
        if (-not $hashes.ContainsKey($asset)) { throw "Missing $asset" }
    }
    return $hashes
}

$packageEntries = Get-LumiArchiveContents $Apk ''
$bundleEntries = Get-LumiArchiveContents $Bundle 'base/'
if ($packageEntries.Count -ne $bundleEntries.Count) { throw 'APK and AAB contain different entry counts.' }
foreach ($name in $packageEntries.Keys) {
    if ($packageEntries[$name] -ne $bundleEntries[$name]) { throw "APK and AAB differ in $name" }
}
Write-Output "Verified $($packageEntries.Count) matching native and app entries, including 16 KiB ELF checks."
