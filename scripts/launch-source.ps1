param(
    [string] $ProjectPath,
    [switch] $CheckOnly
)

$ErrorActionPreference = 'Stop'
$sourceRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$cacheRoot = [IO.Path]::GetFullPath((Join-Path $env:LOCALAPPDATA 'ShowOS\source-cache'))
$comparison = [StringComparison]::OrdinalIgnoreCase
if ($cacheRoot -eq $sourceRoot -or $cacheRoot.StartsWith($sourceRoot.TrimEnd('\') + '\', $comparison)) {
    throw 'The launcher cache must be outside the source directory.'
}

function Invoke-Checked {
    param([string] $Executable, [string[]] $CommandArgs)
    & $Executable @CommandArgs
    if ($LASTEXITCODE -ne 0) { throw "Command failed with exit code $LASTEXITCODE ($Executable)." }
}

function Test-NodeRuntime {
    param([string] $NodeExe)
    if (!$NodeExe -or !(Test-Path -LiteralPath $NodeExe -PathType Leaf)) { return $false }
    $npmCli = Join-Path (Split-Path -Parent $NodeExe) 'node_modules\npm\bin\npm-cli.js'
    if (!(Test-Path -LiteralPath $npmCli -PathType Leaf)) { return $false }
    try {
        $version = & $NodeExe --version 2>$null
        if ($LASTEXITCODE -ne 0 -or $version -notmatch '^v(22|23|24)\.') { return $false }
        # The electron-vite CLI must load ESM when invoked through the Windows pnpm shim.
        $requireModule = & $NodeExe -p 'process.features.require_module === true' 2>$null
        if ($LASTEXITCODE -ne 0 -or $requireModule -ne 'true') { return $false }
        $null = & $NodeExe $npmCli --version 2>$null
        return $LASTEXITCODE -eq 0
    } catch {
        return $false
    }
}

function Get-NodeRuntime {
    $installedNode = Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($installedNode -and (Test-NodeRuntime $installedNode.Source)) { return $installedNode.Source }

    $architecture = if ($env:PROCESSOR_ARCHITEW6432) { $env:PROCESSOR_ARCHITEW6432 } else { $env:PROCESSOR_ARCHITECTURE }
    $platform = switch ($architecture) {
        'AMD64' { 'x64' }
        'ARM64' { 'arm64' }
        default { throw 'A 64-bit Windows installation is required.' }
    }
    # Node.js 24.22.3 LTS, from the official release checksum list.
    $hashes = @{
        x64 = 'e612af99f626ab415ea225af6bce5c971feb448cb5cae250bb1c3fa50c5f7d9f'
        arm64 = 'b3cc74a295b39d4f273271e96f58c06dd2b35757ca12abec64c7d0598b434f14'
    }
    $distribution = "node-v24.22.3-win-$platform"
    $toolsRoot = Join-Path $cacheRoot 'tools'
    $nodeExe = Join-Path $toolsRoot "$distribution\node.exe"
    if (Test-NodeRuntime $nodeExe) { return $nodeExe }

    [void][IO.Directory]::CreateDirectory($toolsRoot)
    $archive = Join-Path $toolsRoot "$distribution.zip"
    Write-Host "Downloading Node.js 24.22.3 ($platform)..."
    try {
        $curlExe = Join-Path $env:SystemRoot 'System32\curl.exe'
        $downloaded = $false
        foreach ($baseUrl in @('https://nodejs.org/dist', 'https://r2.nodejs.org/download/release')) {
            & $curlExe --fail --silent --show-error --location --proto '=https' '--proto-redir' '=https' --retry 1 --connect-timeout 12 --max-time 180 --output $archive "$baseUrl/v24.22.3/$distribution.zip"
            if ($LASTEXITCODE -eq 0) { $downloaded = $true; break }
        }
        if (!$downloaded) { throw 'Unable to download Node.js from the official release servers.' }
        $hash = [Security.Cryptography.SHA256]::Create()
        $archiveStream = [IO.File]::OpenRead($archive)
        try {
            $actualHash = [BitConverter]::ToString($hash.ComputeHash($archiveStream)).Replace('-', '')
        } finally {
            $archiveStream.Dispose()
            $hash.Dispose()
        }
        if ($actualHash -ne $hashes[$platform]) { throw 'The Node.js archive failed its SHA-256 check.' }
        $tarExe = Join-Path $env:SystemRoot 'System32\tar.exe'
        Invoke-Checked $tarExe @('-xf', $archive, '-C', $toolsRoot)
    } finally {
        if (Test-Path -LiteralPath $archive) { Remove-Item -LiteralPath $archive -Force }
    }
    if (!(Test-NodeRuntime $nodeExe)) { throw 'The downloaded Node.js runtime could not start.' }
    return $nodeExe
}

function Get-PnpmCli {
    param([string] $NodeExe, [string] $Version)
    $toolRoot = Join-Path $cacheRoot "tools\pnpm-$Version"
    $cli = Join-Path $toolRoot 'node_modules\pnpm\bin\pnpm.cjs'
    if (Test-Path -LiteralPath $cli -PathType Leaf) {
        try {
            $haveVersion = & $NodeExe $cli --version 2>$null
            if ($LASTEXITCODE -eq 0 -and $haveVersion -eq $Version) { return $cli }
        } catch { }
    }

    [void][IO.Directory]::CreateDirectory($toolRoot)
    $npm = Join-Path (Split-Path -Parent $NodeExe) 'node_modules\npm\bin\npm-cli.js'
    $npmCache = Join-Path $cacheRoot 'npm'
    Write-Host "Downloading pnpm $Version..."
    Invoke-Checked $NodeExe @($npm, 'install', '--prefix', $toolRoot, '--cache', $npmCache, '--registry=https://registry.npmjs.org',
        '--ignore-scripts', '--no-audit', '--no-fund', '--no-package-lock', '--no-save', "pnpm@$Version") | Out-Host
    if (!(Test-Path -LiteralPath $cli -PathType Leaf)) { throw 'The pnpm download did not produce its CLI.' }
    return $cli
}

function Get-Fingerprint {
    param([string] $Path, [string] $Value)
    $hash = [Security.Cryptography.SHA256]::Create()
    try {
        if ($Path) {
            $stream = [IO.File]::OpenRead($Path)
            try { $digest = $hash.ComputeHash($stream) }
            finally { $stream.Dispose() }
        } else {
            $digest = $hash.ComputeHash([Text.Encoding]::UTF8.GetBytes($Value))
        }
        return [BitConverter]::ToString($digest).Replace('-', '')
    } finally {
        $hash.Dispose()
    }
}

function Get-SourceEntries {
    $entries = [Collections.Generic.List[string]]::new()
    foreach ($name in @('package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'tsconfig.base.json')) {
        $entries.Add($name)
    }
    foreach ($name in @('.npmrc', '.pnpmfile.cjs', 'block_words.txt')) {
        if ([IO.File]::Exists((Join-Path $sourceRoot $name))) { $entries.Add($name) }
    }

    $excluded = @('node_modules', 'dist', 'out', 'dist-web', 'coverage', '.git', '.corepack', '.cache', '.vite', '.pnpm-store')
    $directories = [Collections.Generic.Queue[string]]::new()
    $directories.Enqueue((Join-Path $sourceRoot 'apps'))
    $directories.Enqueue((Join-Path $sourceRoot 'packages'))
    while ($directories.Count -gt 0) {
        foreach ($item in Get-ChildItem -LiteralPath $directories.Dequeue() -Force) {
            if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $item.Name -eq '.env') { continue }
            if ($item.PSIsContainer) {
                if ($item.Name -notin $excluded -and $item.Name -notmatch '\.show(?:os)?$') {
                    $directories.Enqueue($item.FullName)
                }
            } else {
                $entries.Add($item.FullName.Substring($sourceRoot.Length + 1))
            }
        }
    }
    $entries.Sort([StringComparer]::OrdinalIgnoreCase)
    return $entries
}

function Sync-Workspace {
    param([string[]] $Entries, [hashtable] $Fingerprints, [string] $Manifest)
    $currentFiles = [Collections.Generic.HashSet[string]]::new($Entries, [StringComparer]::OrdinalIgnoreCase)
    if ([IO.File]::Exists($Manifest)) {
        $prefix = $workspace.TrimEnd('\') + '\'
        foreach ($previous in [IO.File]::ReadAllLines($Manifest)) {
            if (!$previous -or $currentFiles.Contains($previous)) { continue }
            $target = [IO.Path]::GetFullPath((Join-Path $workspace $previous))
            if ($target.StartsWith($prefix, $comparison) -and [IO.File]::Exists($target)) {
                Remove-Item -LiteralPath $target -Force
            }
        }
    }

    foreach ($entry in $Entries) {
        $target = Join-Path $workspace $entry
        if ([IO.File]::Exists($target) -and (Get-Fingerprint -Path $target) -eq $Fingerprints[$entry]) { continue }
        [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($target))
        Copy-Item -LiteralPath (Join-Path $sourceRoot $entry) -Destination $target -Force
        if ((Get-Fingerprint -Path $target) -ne $Fingerprints[$entry]) {
            throw "Source changed while preparing the cache ($entry). Run the launcher again."
        }
    }
    [IO.File]::WriteAllLines($Manifest, $Entries, [Text.UTF8Encoding]::new($false))
}

function Test-DependencyFiles {
    param($DesktopPackage)
    foreach ($name in @('node_modules\.modules.yaml', 'node_modules\.pnpm\lock.yaml',
            'apps\desktop\node_modules\.bin\electron-vite.cmd', 'apps\desktop\node_modules\electron\install.js')) {
        if (![IO.File]::Exists((Join-Path $workspace $name))) { return $false }
    }
    foreach ($dependency in $DesktopPackage.dependencies.PSObject.Properties.Name) {
        if (![IO.File]::Exists((Join-Path $desktop "node_modules\$dependency\package.json"))) { return $false }
    }
    return $true
}

function Test-ElectronFiles {
    foreach ($name in @('path.txt', 'dist\version', 'dist\electron.exe', 'dist\icudtl.dat',
            'dist\resources.pak', 'dist\ffmpeg.dll', 'dist\resources\default_app.asar')) {
        if (![IO.File]::Exists((Join-Path $electronPackage $name))) { return $false }
    }
    return $true
}

function Get-BuildFingerprint {
    foreach ($name in @('apps\desktop\package.json', 'apps\desktop\out\main\index.mjs',
            'apps\desktop\out\preload\index.mjs', 'apps\desktop\out\renderer\index.html',
            'packages\domain\dist\index.js', 'packages\project-store\dist\index.js', 'packages\protocol\dist\index.js')) {
        $file = [IO.FileInfo]::new((Join-Path $workspace $name))
        if (!$file.Exists -or $file.Length -eq 0) { return }
    }

    $outputs = [Collections.Generic.List[string]]::new()
    $outputs.Add((Join-Path $desktop 'package.json'))
    foreach ($directory in @('apps\desktop\out', 'packages\domain\dist', 'packages\project-store\dist', 'packages\protocol\dist')) {
        $outputs.AddRange([IO.Directory]::GetFiles((Join-Path $workspace $directory), '*', [IO.SearchOption]::AllDirectories))
    }
    $outputs.Sort([StringComparer]::OrdinalIgnoreCase)
    $lines = foreach ($file in $outputs) {
        $relative = $file.Substring($workspace.Length + 1)
        "$relative $(Get-Fingerprint -Path $file)"
    }
    return Get-Fingerprint -Value ($lines -join [char]10)
}

function Save-Fingerprint {
    param([string] $Path, [string] $Value)
    # The launcher holds the mutex and has already invalidated the preceding record.
    $temporary = "$Path.$PID.tmp"
    try {
        [IO.File]::WriteAllText($temporary, $Value)
        [IO.File]::Move($temporary, $Path)
    } finally {
        [IO.File]::Delete($temporary)
    }
}

if ($ProjectPath) {
    $ProjectPath = (Resolve-Path -LiteralPath $ProjectPath).ProviderPath
    if (!(Test-Path -LiteralPath $ProjectPath -PathType Container)) {
        throw 'Select a .show or .showos project directory.'
    }
}

$key = (Get-Fingerprint -Value $sourceRoot.ToUpperInvariant()).Substring(0, 20).ToLowerInvariant()
$workspace = Join-Path $cacheRoot "workspaces\$key"
$desktop = Join-Path $workspace 'apps\desktop'
$electronPackage = Join-Path $desktop 'node_modules\electron'
$electron = Join-Path $electronPackage 'dist\electron.exe'
$dependencyRecord = Join-Path $workspace '.dependency-fingerprint'
$buildRecord = Join-Path $workspace '.build-fingerprint'
$mutex = [Threading.Mutex]::new($false, 'Local\ShowOS.SourceBootstrap')
$held = $false
try {
    try { $held = $mutex.WaitOne([TimeSpan]::FromMinutes(15)) }
    catch [Threading.AbandonedMutexException] { $held = $true }
    if (!$held) { throw 'Another ShowOS launcher is still preparing the cache.' }

    $entries = @(Get-SourceEntries)
    $fingerprints = @{}
    $dependencyInputs = [Collections.Generic.List[string]]::new()
    $buildInputs = foreach ($entry in $entries) {
        $fingerprint = Get-Fingerprint -Path (Join-Path $sourceRoot $entry)
        $fingerprints[$entry] = $fingerprint
        $line = "$entry $fingerprint"
        if ($entry -match '(^|[\\/])(package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|\.npmrc|\.pnpmfile\.cjs)$') {
            $dependencyInputs.Add($line)
        }
        $line
    }
    $dependencyFingerprint = Get-Fingerprint -Value ($dependencyInputs -join [char]10)
    $launcherFingerprint = Get-Fingerprint -Path $PSCommandPath
    $sourceFingerprint = Get-Fingerprint -Value (@($launcherFingerprint) + $buildInputs -join [char]10)
    $desktopPackage = [IO.File]::ReadAllText((Join-Path $sourceRoot 'apps\desktop\package.json')) | ConvertFrom-Json

    $dependencyFilesExist = Test-DependencyFiles $desktopPackage
    $needsInstall = $CheckOnly -or !$dependencyFilesExist -or !(Test-ElectronFiles) -or
        ![IO.File]::Exists($dependencyRecord) -or [IO.File]::ReadAllText($dependencyRecord) -ne $dependencyFingerprint
    $cachedBuild = $null
    if (!$needsInstall -and [IO.File]::Exists($buildRecord)) {
        $cachedBuild = [IO.File]::ReadAllText($buildRecord)
    }
    $needsBuild = !$cachedBuild -or !$cachedBuild.StartsWith("$sourceFingerprint ") -or
        $cachedBuild -ne "$sourceFingerprint $(Get-BuildFingerprint)"

    if (!$needsBuild) {
        Write-Host 'Using cached ShowOS build.'
    } else {
        [void][IO.Directory]::CreateDirectory($workspace)
        [IO.File]::Delete($buildRecord)
        Set-Location -LiteralPath $workspace
        Sync-Workspace $entries $fingerprints (Join-Path $workspace '.source-files')
        $package = [IO.File]::ReadAllText((Join-Path $workspace 'package.json')) | ConvertFrom-Json
        if ($package.packageManager -notmatch '^pnpm@(\d+\.\d+\.\d+)$') { throw 'package.json must pin a pnpm release.' }
        $pnpmVersion = $Matches[1]
        $nodeExe = Get-NodeRuntime
        $env:Path = "$(Split-Path -Parent $nodeExe);$env:Path"
        $pnpm = Get-PnpmCli $nodeExe $pnpmVersion
        $env:ELECTRON_CACHE = Join-Path $cacheRoot 'electron'
        if ($needsInstall) {
            [IO.File]::Delete($dependencyRecord)
            $store = Join-Path $cacheRoot 'store'
            $installArgs = @($pnpm, '--filter', '@showos/desktop...', 'install', '--frozen-lockfile', '--prefer-offline', '--store-dir', $store)
            if (!$dependencyFilesExist -and [IO.File]::Exists((Join-Path $workspace 'node_modules\.modules.yaml'))) {
                $installArgs += '--force'
            }
            Write-Host "Checking desktop dependencies in $workspace..."
            Invoke-Checked $nodeExe $installArgs
            if (!(Test-ElectronFiles)) {
                # Electron's installer normally skips extraction when its executable and path.txt exist.
                [IO.File]::Delete((Join-Path $electronPackage 'path.txt'))
                Invoke-Checked $nodeExe @((Join-Path $electronPackage 'install.js'))
            }
            if (!(Test-DependencyFiles $desktopPackage) -or !(Test-ElectronFiles)) {
                throw 'Desktop dependency installation left missing files.'
            }
            Save-Fingerprint $dependencyRecord $dependencyFingerprint
        } else {
            Write-Host 'Using cached desktop dependencies.'
        }
        Write-Host 'Building the desktop application...'
        Invoke-Checked $nodeExe @($pnpm, '--filter', '@showos/desktop...', '--fail-if-no-match', 'run', 'build')
        $built = Get-BuildFingerprint
        if (!$built) { throw 'Desktop build left missing or empty entry files.' }
        Save-Fingerprint $buildRecord "$sourceFingerprint $built"
    }
} finally {
    if ($held) { $mutex.ReleaseMutex() }
    $mutex.Dispose()
}

if ($CheckOnly) {
    Write-Host "Launcher check passed. Desktop output: $desktop\out"
    exit 0
}

$env:SHOWOS_SOURCE_ROOT = $sourceRoot
$launchArgs = '. --terminal-host=0.0.0.0 --barrage-host=0.0.0.0'
if ($ProjectPath) { $launchArgs += ' "--show=' + $ProjectPath + '"' }
Write-Host 'Starting ShowOS. Keep this window open while it is running.'
$desktopProcess = Start-Process -FilePath $electron -ArgumentList $launchArgs -WorkingDirectory $desktop -Wait -PassThru
exit $desktopProcess.ExitCode
