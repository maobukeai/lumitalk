#requires -Version 7.2
# Run only once. Existing key material is never overwritten.
. (Join-Path $PSScriptRoot 'android-signing-common.ps1')

if (Test-Path -LiteralPath $signingRoot) {
    throw 'Signing directory already exists. Retain it for all future updates. No changes made.'
}
[void][IO.Directory]::CreateDirectory($signingRoot)
$acl = Get-Acl -LiteralPath $signingRoot
$acl.SetOwner($sid)
$acl.SetAccessRuleProtection($true, $false)
$acl.AddAccessRule([System.Security.AccessControl.FileSystemAccessRule]::new(
    $sid, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow'
))
Set-Acl -LiteralPath $signingRoot -AclObject $acl
Assert-LumiSigningFolder

$secretBytes = [System.Security.Cryptography.RandomNumberGenerator]::GetBytes(48)
try {
    $encrypted = [System.Security.Cryptography.ProtectedData]::Protect($secretBytes, $null, $scope)
    [IO.File]::WriteAllBytes($passwordFile, $encrypted)
    $keyArgs = @('-keystore', $keyFile, '-storetype', 'PKCS12', '-storepass:env', 'LUMITALK_KS_PASS', '-alias', $keyName)
    Invoke-LumiKeyTool 'keytool' (@(
        '-genkeypair', '-keyalg', 'RSA', '-keysize', '4096', '-sigalg', 'SHA256withRSA',
        '-validity', '10950', '-dname', 'CN=LumiTalk Android, O=LumiTalk'
    ) + $keyArgs) $secretBytes
    Invoke-LumiKeyTool 'keytool' (@('-exportcert', '-file', $certificateFile) + $keyArgs) $secretBytes
    Assert-LumiSigningFolder
    Write-Output "Local signing material created in $signingRoot"
    Write-Output "Certificate SHA-256 $((Get-FileHash -Algorithm SHA256 -LiteralPath $certificateFile).Hash)"
} finally {
    [Array]::Clear($secretBytes, 0, $secretBytes.Length)
}
