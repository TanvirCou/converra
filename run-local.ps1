# Starts Converra for local development on Windows.
#   .\run-local.ps1          start everything
#   .\run-local.ps1 -NoApp   prepare containers and database only
param([switch]$NoApp)

Set-Location $PSScriptRoot

function Invoke-Step([string]$Title, [scriptblock]$Command) {
    Write-Host "`n> $Title" -ForegroundColor Cyan
    & $Command
    if ($LASTEXITCODE -ne 0) {
        Write-Host "FAILED: $Title" -ForegroundColor Red
        exit 1
    }
}

function Test-Docker {
    docker info *> $null
    return $LASTEXITCODE -eq 0
}

if (-not (Get-Command bun -ErrorAction SilentlyContinue)) {
    Write-Host "Bun is not installed. See https://bun.sh" -ForegroundColor Red
    exit 1
}
if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
    Write-Host "Docker Desktop is not installed." -ForegroundColor Red
    exit 1
}

if (-not (Test-Docker)) {
    Write-Host "Starting Docker Desktop..." -ForegroundColor Yellow
    $dockerApp = @(
        "$env:LOCALAPPDATA\Programs\DockerDesktop\Docker Desktop.exe",
        "$env:ProgramFiles\Docker\Docker\Docker Desktop.exe"
    ) | Where-Object { Test-Path $_ } | Select-Object -First 1
    if ($dockerApp) { Start-Process $dockerApp }
    for ($i = 0; $i -lt 60 -and -not (Test-Docker); $i++) { Start-Sleep -Seconds 2 }
    if (-not (Test-Docker)) {
        Write-Host "Docker is not running. Open Docker Desktop, then run this again." -ForegroundColor Red
        exit 1
    }
}

Invoke-Step "Installing packages" { bun install }
Invoke-Step "Preparing .env and development credentials" { bun run setup }
Invoke-Step "Writing the NATS configuration" {
    docker run --rm -v "${PSScriptRoot}\.dev-runtime:/run/dev" `
        -v "${PSScriptRoot}\infrastructure\nats:/config:ro" `
        -e NATS_SERVICE_PASSWORD_FILE=/run/dev/nats_service_password `
        -e NATS_WORKER_PASSWORD_FILE=/run/dev/nats_worker_password `
        -e NATS_CONFIG_OUTPUT=/run/dev/nats.conf `
        postgres:18-alpine sh /config/render-config.sh
}
Invoke-Step "Starting PostgreSQL, NATS, Centrifugo, Meilisearch and MinIO" {
    docker compose up -d --build --wait postgres nats centrifugo meilisearch minio
}
Invoke-Step "Creating the media bucket" { docker compose up minio-init }
Invoke-Step "Migrating the database" { bun run db:migrate }
Invoke-Step "Creating the WhatsApp worker's database login" {
    docker compose --profile setup run --rm worker-credential-provisioner
}
Invoke-Step "Starting the WhatsApp orchestrator" { docker compose up -d --build orchestrator }

Write-Host "`nWeb app        http://localhost:5444" -ForegroundColor Green
Write-Host "API            http://localhost:5445/api" -ForegroundColor Green
Write-Host "MinIO console  http://localhost:5453" -ForegroundColor Green
Write-Host "First time? Create your admin account: see README.md, step 3.`n" -ForegroundColor Yellow

if (-not $NoApp) { bun run dev }
