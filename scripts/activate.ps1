$ErrorActionPreference = 'Stop'
$projectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$toolRoot = Join-Path $projectRoot '.tools'
$nodeRoot = Join-Path $toolRoot 'node'

if (-not (Test-Path -LiteralPath (Join-Path $nodeRoot 'node.exe'))) {
    throw "Project-local Node.js is missing: $nodeRoot. Place the Windows Node runtime in .tools/node before activating."
}

$env:PATH = "$nodeRoot;$env:PATH"
$env:npm_config_cache = Join-Path $toolRoot 'npm-cache'
$env:CARGO_HOME = Join-Path $toolRoot 'cargo'
$env:CARGO_TARGET_DIR = Join-Path $toolRoot 'cargo-target'

Write-Host "PomoChibi local toolchain active (Node $((& (Join-Path $nodeRoot 'node.exe') --version)))"
Write-Host "npm cache: $env:npm_config_cache"
Write-Host "Cargo home: $env:CARGO_HOME"
Write-Host "Cargo target: $env:CARGO_TARGET_DIR"