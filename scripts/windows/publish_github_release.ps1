param(
  [Parameter(Mandatory = $true)]
  [string]$Version
)

$ErrorActionPreference = "Stop"

$root = (Resolve-Path (Join-Path $PSScriptRoot "../..")).Path
Set-Location $root

$latestDir = Join-Path $root "dist/windows/latest"
if (-not (Test-Path $latestDir)) {
  throw "Release folder not found: $latestDir"
}

$assets = @(Get-ChildItem -Path $latestDir -File | Where-Object {
  $_.Name -eq "latest.json" -or
  $_.Name -eq "SHA256SUMS.txt" -or
  $_.Name -like "*-setup.exe" -or
  $_.Name -like "*-setup.exe.sig" -or
  $_.Name -like "*.msi"
})
if (-not ($assets | Where-Object { $_.Name -eq "latest.json" })) {
  throw "latest.json is missing from $latestDir"
}
if (-not ($assets | Where-Object { $_.Name -like "*-setup.exe" })) {
  throw "Windows setup.exe updater bundle is missing from $latestDir"
}

$tag = "v$Version"
$title = "Business ERP $Version"
$notes = @"
Desktop update published from GitHub main.

Installed copies can open Settings > Updates and install version $Version.
"@

$existing = gh release view $tag --json tagName 2>$null
if ($LASTEXITCODE -eq 0 -and $existing) {
  gh release upload $tag @($assets.FullName) --clobber
  if ($LASTEXITCODE -ne 0) { throw "Unable to upload assets to existing release $tag." }
  gh release edit $tag --title $title --notes $notes --latest
  if ($LASTEXITCODE -ne 0) { throw "Unable to update release $tag." }
} else {
  gh release create $tag @($assets.FullName) --title $title --notes $notes --latest
  if ($LASTEXITCODE -ne 0) { throw "Unable to create release $tag." }
}

Write-Host "Published GitHub release $tag"
Write-Host "Updater manifest: https://github.com/$($env:GITHUB_REPOSITORY)/releases/latest/download/latest.json"
