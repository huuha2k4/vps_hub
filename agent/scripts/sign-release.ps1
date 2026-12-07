param(
    [switch]$InitializeSigningKey,
    [string]$OpenSsl = 'openssl'
)

$ErrorActionPreference = 'Stop'
$keyDirectory = Join-Path $env:LOCALAPPDATA 'VPSHub\release-signing'
$privateKey = Join-Path $keyDirectory 'agent-ed25519.pem'
$protectedPassphrase = Join-Path $keyDirectory 'agent-ed25519.passphrase.dpapi'
$passphraseEnv = 'VPSHUB_RELEASE_SIGNING_PASSPHRASE'

function Invoke-OpenSsl {
    $result = & $OpenSsl @args
    if ($LASTEXITCODE -ne 0) { throw "OpenSSL $($args[0]) failed." }
    $result
}

if ([Environment]::GetEnvironmentVariable($passphraseEnv)) {
    throw "Unset $passphraseEnv before running this script."
}

$keyExists = Test-Path -LiteralPath $privateKey -PathType Leaf
$passphraseExists = Test-Path -LiteralPath $protectedPassphrase -PathType Leaf
if ($keyExists -ne $passphraseExists) {
    throw 'Existing signing key is incomplete. Restore its protected files before proceeding.'
}

try {
    if (-not $keyExists) {
        if (-not $InitializeSigningKey) { throw 'No signing key exists for this Windows user.' }
        New-Item -ItemType Directory -Path $keyDirectory -Force | Out-Null
        $userSid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
        & icacls.exe $keyDirectory /inheritance:r /grant:r "*$($userSid):(OI)(CI)F" | Out-Null
        if ($LASTEXITCODE -ne 0) { throw 'Could not restrict access to the signing directory.' }

        $env:VPSHUB_RELEASE_SIGNING_PASSPHRASE = Invoke-OpenSsl rand -hex 32
        $protected = ConvertTo-SecureString $env:VPSHUB_RELEASE_SIGNING_PASSPHRASE -AsPlainText -Force |
            ConvertFrom-SecureString
        Invoke-OpenSsl genpkey -algorithm ED25519 -aes-256-cbc -pass "env:$passphraseEnv" -out $privateKey
        Set-Content -LiteralPath $protectedPassphrase -Value $protected -Encoding ASCII -NoNewline
    } else {
        $secure = (Get-Content -LiteralPath $protectedPassphrase -Raw).Trim() | ConvertTo-SecureString
        $env:VPSHUB_RELEASE_SIGNING_PASSPHRASE = ([pscredential]::new('VPSHub', $secure)).GetNetworkCredential().Password
    }

    $publicKey = Invoke-OpenSsl pkey -in $privateKey -passin "env:$passphraseEnv" -pubout
    if ($InitializeSigningKey) {
        $publicKey
        return
    }

    $agentDirectory = Split-Path -Parent $PSScriptRoot
    $assetDirectory = Join-Path $agentDirectory 'dist'
    $manifest = Join-Path $assetDirectory 'SHA256SUMS'
    $signature = Join-Path $assetDirectory 'SHA256SUMS.sig'
    $installers = @((Join-Path $PSScriptRoot 'install.sh'),
                    (Join-Path (Split-Path -Parent $agentDirectory) 'frontend/public/install.sh'))
    foreach ($installer in $installers) {
        $body = (Get-Content -LiteralPath $installer -Raw).Replace("`r`n", "`n")
        if (-not $body.Contains("EMBEDDED_RELEASE_PUBKEY='" + ($publicKey -join "`n") + "'")) {
            throw "Installer public key does not match the signing key: $installer"
        }
    }

    $assets = 'vpshub-agent-linux-amd64', 'vpshub-agent-linux-arm64'
    $expected = foreach ($asset in $assets) {
        $hash = (Get-FileHash -LiteralPath (Join-Path $assetDirectory $asset) -Algorithm SHA256).Hash.ToLowerInvariant()
        "$hash  $asset"
    }
    if (((Get-Content -LiteralPath $manifest) -join "`n") -cne ($expected -join "`n")) {
        throw 'SHA256SUMS does not exactly match the two Linux binaries. Rebuild before signing.'
    }

    Invoke-OpenSsl pkeyutl -sign -inkey $privateKey -passin "env:$passphraseEnv" -rawin -in $manifest -out $signature
    if ((Get-Item -LiteralPath $signature).Length -ne 64) { throw 'Expected a 64-byte Ed25519 signature.' }
    Write-Output "Signed $manifest"
} finally {
    Remove-Item -LiteralPath "Env:$passphraseEnv" -ErrorAction SilentlyContinue
}
