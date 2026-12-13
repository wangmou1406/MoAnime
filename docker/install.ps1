# ============================================================
#  动漫下载机 · Docker 一键部署（Windows / Docker Desktop）
#  ------------------------------------------------------------
#  默认拉发布镜像 ghcr.io/wangmou1406/moanime:3.3.0：
#
#     .\install.ps1
#     .\install.ps1 -Port 18848 -Downloads D:\Anime -DataDir D:\moanime-data
#
#  从当前源码构建（需要仓库里的 source\）：
#
#     .\install.ps1 -Build
#
#  脚本只做四件事：检查 docker、建目录、写 .env、compose up -d，
#  然后等健康检查通过并打印访问地址。
# ============================================================
param(
    [int]$Port = 8848,
    [string]$Downloads = "",
    [string]$DataDir = "",
    [string]$Tag = "3.3.0",
    [string]$Name = "anime-downloader",
    [switch]$Build,
    [string]$Dir = ""
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$ScriptDir = $PSScriptRoot
$RepoRoot = Split-Path -Parent $ScriptDir

if ([string]::IsNullOrWhiteSpace($Dir)) {
    $Dir = Join-Path (Get-Location) 'moanime'
}
$WorkDir = [IO.Path]::GetFullPath($Dir)
New-Item -ItemType Directory -Force -Path $WorkDir | Out-Null

if ([string]::IsNullOrWhiteSpace($Downloads)) {
    $Downloads = Join-Path $WorkDir 'downloads'
}
if ([string]::IsNullOrWhiteSpace($DataDir)) {
    $DataDir = Join-Path $WorkDir 'data'
}
$Downloads = [IO.Path]::GetFullPath($Downloads)
$DataDir = [IO.Path]::GetFullPath($DataDir)
New-Item -ItemType Directory -Force -Path $Downloads | Out-Null
New-Item -ItemType Directory -Force -Path $DataDir | Out-Null

# ------------------------------------------------------------ 环境检查
if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
    throw '没有找到 docker。先安装 Docker Desktop，再回来跑这个脚本。'
}

$composeOk = $false
try {
    & docker compose version *> $null
    if ($LASTEXITCODE -eq 0) { $composeOk = $true }
} catch {
    $composeOk = $false
}
if (-not $composeOk) {
    throw 'docker 已安装，但缺少 compose 插件（docker compose）。Docker Desktop 通常自带。'
}

if ($Build) {
    if (-not (Test-Path (Join-Path $RepoRoot 'source'))) {
        throw "-Build 需要仓库源码，但找不到 $RepoRoot\source。"
    }
    $ComposeFile = Join-Path $ScriptDir 'docker-compose.yml'
} else {
    $ComposeFile = Join-Path $ScriptDir 'compose.release.yml'
}

# ------------------------------------------------------------ 写 .env（UTF-8 无 BOM）
$EnvFile = Join-Path $WorkDir '.env'
$envLines = @(
    '# 由 docker\install.ps1 生成；改路径/端口后重新跑一次脚本即可',
    "AD_TAG=$Tag",
    "AD_HOST_PORT=$Port",
    "AD_CONTAINER_NAME=$Name",
    "AD_DATA_HOST=$DataDir",
    "AD_DOWNLOAD_HOST=$Downloads",
    'AD_IN_DOWNLOAD=/downloads',
    'AD_CONCURRENT_TASKS=3',
    'AD_SEGMENT_THREADS=8',
    'AD_LOG_LEVEL=INFO',
    'AD_THEME=light'
)
[IO.File]::WriteAllLines($EnvFile, $envLines, (New-Object System.Text.UTF8Encoding $false))

Write-Host "安装目录：$WorkDir"
Write-Host "视频目录：$Downloads"
Write-Host "数据目录：$DataDir"
Write-Host "镜像标签：$Tag"
Write-Host "端口：$Port"

# ------------------------------------------------------------ 启动
Write-Host '正在启动容器…'
$composeArgs = @('compose', '-f', $ComposeFile, '--env-file', $EnvFile,
                 '--project-directory', $WorkDir, 'up', '-d')
if ($Build) { $composeArgs += '--build' }
& docker @composeArgs
if ($LASTEXITCODE -ne 0) {
    throw "docker compose 启动失败（退出码 $LASTEXITCODE）"
}

# ------------------------------------------------------------ 等健康检查
$status = 'unknown'
for ($i = 0; $i -lt 60; $i++) {
    $status = (& docker inspect -f '{{.State.Health.Status}}' $Name 2>$null)
    if ($LASTEXITCODE -ne 0) { $status = 'missing' }
    if ($status -eq 'healthy') { break }
    if ($status -eq 'unhealthy') {
        Write-Host '容器健康检查失败，最近 40 行日志：'
        & docker logs --tail 40 $Name 2>&1
        throw '部署失败：容器处于 unhealthy 状态。'
    }
    Start-Sleep -Seconds 2
}
if ($status -ne 'healthy') {
    Write-Host '容器还没通过健康检查，用下面的命令看日志：'
    Write-Host "    docker logs -f $Name"
    throw '部署超时。'
}

Write-Host ''
Write-Host "部署完成：http://localhost:$Port"
Write-Host "查看日志：docker logs -f $Name"
Write-Host ('停止服务：docker compose -f "' + $ComposeFile + '" --env-file "' + $EnvFile + '" down')
