#requires -Version 7.2
# Run inside a trusted PowerShell process on the Windows signing machine.
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if (-not $IsWindows) { throw 'The local signing helper uses Windows DPAPI.' }

$signingRoot = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'LumiTalk\Signing\v1'
$keyFile = Join-Path $signingRoot 'android-release.p12'
$passwordFile = Join-Path $signingRoot 'android-release.dpapi'
$certificateFile = Join-Path $signingRoot 'android-release.der'
$keyName = 'lumitalk-release'
$scope = [System.Security.Cryptography.DataProtectionScope]::CurrentUser
$sid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User

function Assert-LumiSigningFolder {
    foreach ($candidate in @($signingRoot, $keyFile, $passwordFile, $certificateFile)) {
        if (Test-Path -LiteralPath $candidate) {
            $item = Get-Item -LiteralPath $candidate -Force
            if ($item.Attributes.HasFlag([IO.FileAttributes]::ReparsePoint)) { throw 'Refusing a linked signing path.' }
            $acl = Get-Acl -LiteralPath $candidate
            $rules = $acl.GetAccessRules($true, $true, [System.Security.Principal.SecurityIdentifier])
            if ($acl.GetOwner([System.Security.Principal.SecurityIdentifier]) -ne $sid -or
                ($rules | Where-Object { $_.AccessControlType -eq 'Allow' -and $_.IdentityReference -ne $sid })) {
                throw 'The signing folder must belong to and be accessible only by the current user.'
            }
        }
    }
}

function Invoke-LumiKeyTool {
    param([string]$Program, [string[]]$Arguments, [byte[]]$Secret)
    $exe = Join-Path $env:JAVA_HOME "bin\$Program.exe"
    if (-not (Test-Path -LiteralPath $exe -PathType Leaf)) { throw "Missing $Program in JAVA_HOME" }
    $start = [System.Diagnostics.ProcessStartInfo]::new($exe)
    $start.UseShellExecute = $false
    $start.CreateNoWindow = $true
    foreach ($arg in $Arguments) { $start.ArgumentList.Add($arg) }
    # Never put passwords in argv, the Gradle daemon, or parent process environment.
    $start.Environment['LUMITALK_KS_PASS'] = [Convert]::ToBase64String($Secret)
    try {
        $process = [System.Diagnostics.Process]::Start($start)
        $process.WaitForExit()
        if ($process.ExitCode -ne 0) { throw "$Program failed ($($process.ExitCode))." }
    } finally {
        [void]$start.Environment.Remove('LUMITALK_KS_PASS')
        if (Test-Path variable:process) { $process.Dispose() }
    }
}
