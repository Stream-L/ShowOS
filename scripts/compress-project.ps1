[CmdletBinding()]
param(
    [string]$ProjectRoot,
    [string]$OutputPath,
    [switch]$Force
)

$ErrorActionPreference = 'Stop'

if ([string]::IsNullOrWhiteSpace($ProjectRoot)) {
    $ProjectRoot = Split-Path -Parent $PSScriptRoot
}

$resolvedRoot = (Resolve-Path -LiteralPath $ProjectRoot).Path.TrimEnd('\')
$projectName = Split-Path -Leaf $resolvedRoot
$timestamp = Get-Date -Format 'yyyyMMdd-HHmmss'

if ([string]::IsNullOrWhiteSpace($OutputPath)) {
    $OutputPath = Join-Path (Split-Path -Parent $resolvedRoot) "$projectName-source-$timestamp.zip"
}

$outputFullPath = [IO.Path]::GetFullPath($OutputPath)
if ((Test-Path -LiteralPath $outputFullPath) -and -not $Force) {
    throw "Output archive already exists: $outputFullPath. Use -Force to replace it."
}

$excludedDirectories = @(
    '.git', '.agents', '.codex', '.codex-tmp', '.corepack', '.pnpm-store',
    'node_modules', 'dist', 'out', 'coverage', '.cache', '.vite', 'outputs'
)
$excludedDirectoryPatterns = @('*.showos')
$excludedFilePatterns = @('*.log', '*.zip', '*.showos')

$stagingParent = Join-Path ([IO.Path]::GetTempPath()) "showos-package-$([guid]::NewGuid().ToString('N'))"
$stagingRoot = Join-Path $stagingParent $projectName

try {
    New-Item -ItemType Directory -Path $stagingRoot -Force | Out-Null

    $files = Get-ChildItem -LiteralPath $resolvedRoot -File -Recurse -Force | Where-Object {
        $relativePath = $_.FullName.Substring($resolvedRoot.Length).TrimStart('\', '/')
        $parts = $relativePath -split '[\\/]'
        $directoryParts = if ($parts.Count -gt 1) { $parts[0..($parts.Count - 2)] } else { @() }
        $fileName = $parts[-1]
        -not ($directoryParts | Where-Object {
            $part = $_
            ($excludedDirectories -contains $part) -or
                [bool]($excludedDirectoryPatterns | Where-Object { $part -like $_ })
        }) -and
            -not ($excludedFilePatterns | Where-Object { $fileName -like $_ }) -and
            ($fileName -notlike '.env*' -or $fileName -eq '.env.example')
    }

    foreach ($file in $files) {
        $relativePath = $file.FullName.Substring($resolvedRoot.Length).TrimStart('\', '/')
        $destination = Join-Path $stagingRoot $relativePath
        $destinationDirectory = Split-Path -Parent $destination
        New-Item -ItemType Directory -Path $destinationDirectory -Force | Out-Null
        Copy-Item -LiteralPath $file.FullName -Destination $destination
    }

    $outputDirectory = Split-Path -Parent $outputFullPath
    New-Item -ItemType Directory -Path $outputDirectory -Force | Out-Null
    if (Test-Path -LiteralPath $outputFullPath) {
        Remove-Item -LiteralPath $outputFullPath -Force
    }
    Compress-Archive -LiteralPath $stagingRoot -DestinationPath $outputFullPath -CompressionLevel Optimal

    $fileCount = @($files).Count
    Write-Host "Created: $outputFullPath"
    Write-Host "Included files: $fileCount"
}
finally {
    if (Test-Path -LiteralPath $stagingParent) {
        Remove-Item -LiteralPath $stagingParent -Recurse -Force -ErrorAction SilentlyContinue
    }
}
