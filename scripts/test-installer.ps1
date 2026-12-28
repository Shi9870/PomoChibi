# Run after "npx tauri build" in the project-local environment.
# Compile the actual rendered template with unique test-only product/data names.
# Optional: use a previous release's exe as payload, never launch it.
param([string]$PreviousExe)
$ErrorActionPreference = 'Stop'
$target = (Resolve-Path (Join-Path $PSScriptRoot '..\.tools\cargo-target')).Path
$compiler = Get-ChildItem "$target\.tauri\NSIS-*\makensis.exe" | Sort-Object LastWriteTime -Descending | Select-Object -First 1
$template = Get-Content -Raw -Encoding utf8 -LiteralPath "$target\release\nsis\x64\installer.nsi"
if (!$compiler -or $template.Contains('{{') -or !$template.Contains('!define BUNDLEID "com.pomochibi.desktop"')) {
    throw 'Build the production installer first.'
}

$oldVersion = '0.1.0'
$newVersion = '0.1.1'
$currentExe = Join-Path $target 'release\pomo-chibi.exe'
if ($PreviousExe) {
    $previous = Get-Item -LiteralPath $PreviousExe
    $oldVersion = $previous.VersionInfo.FileVersion
    $newVersion = (Get-Item -LiteralPath $currentExe).VersionInfo.FileVersion
    foreach ($v in @($oldVersion, $newVersion)) {
        if ($v -notmatch '^\d+\.\d+\.\d+(-(alpha|beta|rc)\.\d+)?$') { throw 'Unexpected release version' }
    }
    if ($oldVersion -eq $newVersion -or !$template.Contains('"' + $currentExe + '"') -or
        !$template.Contains('VIAddVersionKey "FileVersion" "' + $newVersion + '"')) { throw 'Check previous and current builds.' }
    Write-Host "Testing upgrade from $oldVersion to $newVersion"
}

$id = [guid]::NewGuid().ToString('N').Substring(0, 12)
$name = "PomoChibi-Test-$id"
$bundle = "com.pomochibi.test.$id"
$work = Join-Path $target $name
$install = "$env:LOCALAPPDATA\Programs\$name"
$data = "$env:LOCALAPPDATA\$bundle"
$profile = "$data\EBWebView"
$settings = "$profile\Default\Local Storage\leveldb"
$shortcut = Join-Path ([Environment]::GetFolderPath('Programs')) "$name.lnk"
$key = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\$name"
$uninstall = "$install\uninstall.exe"
foreach ($path in @($work, $install, $data, $shortcut, $key)) {
    if (Test-Path -LiteralPath $path) { throw "Unexpected existing test path: $path" }
}
New-Item -ItemType Directory -Path $work | Out-Null
Write-Host "Testing $name ($bundle)"

function New-TestInstaller([string]$version) {
    $source = $template.Replace('!define NAME "PomoChibi"', "!define NAME `"$name`"").Replace('com.pomochibi.desktop', $bundle)
    $source = $source.Replace('nsis-output.exe', "setup-$version.exe")
    if ($PreviousExe -and $version -eq $oldVersion) {
        # Only the payload and display version change. VIProductVersion must stay numeric.
        $source = $source.Replace('"' + $currentExe + '"', '"' + "$work\previous.exe" + '"')
    }
    $source = $source -replace '(?m)^(VIAddVersionKey "FileVersion"|  WriteRegStr HKCU .* "DisplayVersion") "\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?', ('${1} "' + $version)
    if (!$source.Contains("!define NAME `"$name`"") -or !$source.Contains("!define BUNDLEID `"$bundle`"") -or
        $source.Contains('com.pomochibi.desktop') -or $source.Contains('!define NAME "PomoChibi"')) {
        throw 'Test cannot use production identifiers.'
    }
    Set-Content -LiteralPath "$work\test.nsi" -Value $source -Encoding utf8
    & $compiler.FullName /INPUTCHARSET UTF8 /V2 "$work\test.nsi" | Out-Host
    if ($LASTEXITCODE) { throw 'Test package compilation failed.' }
    return "$work\setup-$version.exe"
}

function Invoke-Package([string]$file, [string]$flags = '/S') {
    $result = Start-Process -FilePath $file -ArgumentList $flags -WindowStyle Hidden -Wait -PassThru
    if ($result.ExitCode -ne 0) { throw "$file $flags failed: $($result.ExitCode)" }
}

function Assert-Path([string]$path, [bool]$exists = $true) {
    if ((Test-Path -LiteralPath $path) -ne $exists) { throw "Expected existence=$exists for $path" }
}

function Assert-Installed([bool]$expected) {
    foreach ($path in @($uninstall, "$install\pomo-chibi.exe", $key, $shortcut)) { Assert-Path $path $expected }
}

function Assert-Retained {
    if ((Get-Content -Raw -LiteralPath "$settings\fixture.log") -ne 'preferences') { throw 'Settings lost' }
    Assert-Path "$data\art.png"
}

if ($PreviousExe) { Copy-Item -LiteralPath $previous.FullName -Destination "$work\previous.exe" }
$first = New-TestInstaller $oldVersion
$second = New-TestInstaller $newVersion
Invoke-Package $first
Assert-Installed $true
if ($PreviousExe -and ((Get-Item -LiteralPath "$install\pomo-chibi.exe").VersionInfo.FileVersion -ne $oldVersion -or
    (Get-ItemPropertyValue -LiteralPath $key -Name DisplayVersion) -ne $oldVersion)) { throw 'Wrong starting version' }
New-Item -ItemType Directory -Path $settings, "$profile\Default\Cache", "$profile\GPUCache" -Force | Out-Null
Set-Content -NoNewline -LiteralPath "$settings\fixture.log" -Value 'preferences'
foreach ($file in @("$data\art.png", "$profile\Default\Cache\fixture", "$profile\GPUCache\fixture")) {
    Set-Content -LiteralPath $file -Value 'test'
}
Invoke-Package $first
Assert-Retained
Invoke-Package $second
Assert-Retained
if ((Get-ItemPropertyValue -LiteralPath $key -Name DisplayVersion) -ne $newVersion) { throw 'Upgrade failed' }
Assert-Path "$data\consent-generation" $false
if ($PreviousExe -and (Get-FileHash -LiteralPath "$install\pomo-chibi.exe").Hash -ne (Get-FileHash -LiteralPath $currentExe).Hash) {
    throw 'Installed binary is different from the new build'
}
Write-Host 'PASS install / repair / upgrade'

Invoke-Package $uninstall '/S /UPDATE /DELETEAPPDATA'
Assert-Installed $false
Assert-Retained
Assert-Path "$profile\GPUCache\fixture"
Assert-Path "$data\consent-generation" $false
Write-Host 'PASS update preserves the entire profile'

Invoke-Package $second
$handle = [IO.File]::Open("$settings\LOCK", 'CreateNew', 'ReadWrite', 'None')
try {
    Start-Process -FilePath $uninstall -ArgumentList '/S /DELETEAPPDATA' -WindowStyle Hidden -Wait
    Assert-Installed $true
    Assert-Retained
    Assert-Path "$profile\GPUCache\fixture"
} finally {
    $handle.Dispose()
}
Write-Host 'PASS shared profile in use blocks removal'

foreach ($generation in 1, 2) {
    Invoke-Package $second
    Invoke-Package $uninstall
    Assert-Installed $false
    Assert-Retained
    Assert-Path "$profile\GPUCache" $false
    Assert-Path "$profile\Default\Cache" $false
    if ((Get-Content -Raw -LiteralPath "$data\consent-generation") -ne "$generation") { throw 'Consent not reset' }
}
Write-Host 'PASS retain preferences / remove caches / invalidate previous consent twice'

Invoke-Package $second
Invoke-Package $uninstall '/S /DELETEAPPDATA'
Assert-Installed $false
Assert-Path $profile $false
Assert-Path "$data\consent-generation" $false
Assert-Path "$data\art.png"
Write-Host 'PASS remove profile / preserve unrelated file'

Invoke-Package $second
New-Item -ItemType Directory -Path $settings -Force | Out-Null
Set-Content -LiteralPath "$data\clear-data.pending" -Value ''
Invoke-Package $uninstall
Assert-Path "$data\clear-data.pending" $false
Assert-Path $profile $false
Write-Host 'PASS pending full clear takes precedence'

# A chosen folder (/D= when silent), with a file of the user's in it: a later
# install (an update) stays there, and removal leaves the user's file.
$custom = Join-Path $work 'chosen folder'
New-Item -ItemType Directory -Path $custom | Out-Null
Set-Content -LiteralPath "$custom\keep.txt" -Value 'user file'
Invoke-Package $first "/S /D=$custom"
Assert-Path "$custom\pomo-chibi.exe"
Assert-Path $install $false
if ((Get-ItemPropertyValue -LiteralPath $key -Name InstallLocation) -ne $custom) { throw 'Chosen folder not recorded' }
Invoke-Package $second
Assert-Path $install $false
if ((Get-ItemPropertyValue -LiteralPath $key -Name DisplayVersion) -ne $newVersion) { throw 'Update in the chosen folder failed' }
Invoke-Package "$custom\uninstall.exe" '/S /DELETEAPPDATA'
foreach ($path in @("$custom\pomo-chibi.exe", "$custom\uninstall.exe", $key, $shortcut)) { Assert-Path $path $false }
Assert-Path "$custom\keep.txt"
Write-Host 'PASS chosen folder kept by updates, removal leaves other files'

# A folder this account cannot write to is refused before anything is installed.
$denied = Start-Process -FilePath $first -ArgumentList "/S /D=$env:ProgramFiles\$name" -WindowStyle Hidden -Wait -PassThru
if ($denied.ExitCode -eq 0) { throw 'Unwritable folder accepted' }
foreach ($path in @("$env:ProgramFiles\$name", $key, $shortcut)) { Assert-Path $path $false }
Write-Host 'PASS unwritable folder refused'

if ((Resolve-Path -LiteralPath $data).Path -ne "$env:LOCALAPPDATA\com.pomochibi.test.$id") { throw 'Incorrect path' }
Remove-Item -LiteralPath "$data\art.png"
[IO.Directory]::Delete($data)
if ((Resolve-Path -LiteralPath $work).Path -ne "$target\PomoChibi-Test-$id") { throw 'Incorrect path' }
Remove-Item -LiteralPath "$custom\keep.txt"
[IO.Directory]::Delete($custom)
if ($PreviousExe) { Remove-Item -LiteralPath "$work\previous.exe" }
Remove-Item -LiteralPath "$work\test.nsi", $first, $second
[IO.Directory]::Delete($work)
