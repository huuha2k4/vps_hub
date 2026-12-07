param([ValidateSet('current', 'legacy')][string]$Fixture = 'current')

$ErrorActionPreference = 'Stop'
function Invoke-FixtureDocker {
    & docker @args
    if ($LASTEXITCODE -ne 0) { throw 'Docker fixture command failed.' }
}

$directory = New-Item -ItemType Directory -Force (Join-Path $PSScriptRoot '../backend/.test-db/mqtt-broker')
$bind = "type=bind,source=$($directory.FullName),target=/fixture"
$cert = Join-Path $directory.FullName 'ca.pem'
$privateKey = Join-Path $directory.FullName 'key.pem'
if (!(Test-Path -LiteralPath $cert) -or !(Test-Path -LiteralPath $privateKey)) {
    Invoke-FixtureDocker run --rm --mount $bind golang:1.25-bookworm sh -ec 'openssl req -x509 -newkey rsa:2048 -nodes -keyout /fixture/key.pem -out /fixture/ca.pem -days 7 -subj /CN=mqtt-broker -addext subjectAltName=DNS:mqtt-broker,DNS:host.docker.internal,IP:127.0.0.1; chmod 644 /fixture/key.pem /fixture/ca.pem'
}
Set-Content -Encoding ASCII -LiteralPath (Join-Path $directory.FullName 'api-keys') -Value 'vpshub-e2e-api:e2e-api-secret-only-local'
$settings = @(
    'EMQX_AUTHENTICATION=[{mechanism=password_based,backend=built_in_database,user_id_type=clientid}]',
    'EMQX_AUTHORIZATION__SOURCES=[{type=built_in_database,enable=true}]',
    'EMQX_AUTHORIZATION__NO_MATCH=deny',
    'EMQX_AUTHORIZATION__DENY_ACTION=ignore',
    'EMQX_AUTHORIZATION__CACHE__ENABLE=false',
    'EMQX_LISTENERS__TCP__DEFAULT__ENABLE=false',
    'EMQX_LISTENERS__WS__DEFAULT__ENABLE=false',
    'EMQX_LISTENERS__WSS__DEFAULT__ENABLE=false',
    'EMQX_LISTENERS__SSL__DEFAULT__BIND=8883',
    'EMQX_LISTENERS__SSL__DEFAULT__SSL_OPTIONS__CERTFILE=/fixture/ca.pem',
    'EMQX_LISTENERS__SSL__DEFAULT__SSL_OPTIONS__KEYFILE=/fixture/key.pem',
    'EMQX_API_KEY__BOOTSTRAP_FILE=/fixture/api-keys'
)
$envFile = Join-Path $directory.FullName 'broker-fixture.env'
Set-Content -Encoding ASCII -LiteralPath $envFile -Value $settings

if ($Fixture -eq 'current') {
    $name = 'vpshub-mqtt-broker-current-test'
    $network = 'vpshub-mqtt-e2e-current'
    $image = 'emqx/emqx-enterprise:6.3.3'
    $apiPort = '127.0.0.1:59083:18083'
    $tlsPort = '127.0.0.1:59883:8883'
} else {
    $name = 'vpshub-mqtt-broker-test'
    $network = 'vpshub-mqtt-e2e'
    $image = 'emqx/emqx:5.8.8'
    $apiPort = '127.0.0.1:58083:18083'
    $tlsPort = '127.0.0.1:58883:8883'
}

if (!(Invoke-FixtureDocker network ls --filter "name=^${network}$" --format '{{.Name}}')) {
    Invoke-FixtureDocker network create $network | Out-Null
}
if (Invoke-FixtureDocker ps -a --filter "name=^${name}$" --format '{{.Names}}') {
    Invoke-FixtureDocker start $name | Out-Null
} else {
    Invoke-FixtureDocker run -d --name $name --network $network --network-alias mqtt-broker --env-file $envFile --mount "$bind,readonly" -p $apiPort -p $tlsPort $image | Out-Null
}
$existingRedis = Invoke-FixtureDocker ps --filter 'name=^vpshub-mqtt-redis-test$' --format '{{.Names}}'
if (!$existingRedis) {
    Invoke-FixtureDocker run --rm -d --name vpshub-mqtt-redis-test -p 127.0.0.1:56379:6379 redis:7-alpine | Out-Null
}
Write-Output "Started local MQTT fixture $name and Redis on port 56379."
