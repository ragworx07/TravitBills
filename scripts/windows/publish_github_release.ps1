param(
  [Parameter(Mandatory = $true)]
  [string]$Version
)

$ErrorActionPreference = "Stop"

$root = (Resolve-Path (Join-Path $PSScriptRoot "../..")).Path
Set-Location $root

function Get-GitHubAssetName([string]$Name) {
  return ($Name -replace '[^A-Za-z0-9._-]', '.')
}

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

$uploadDir = Join-Path $root "dist/windows/github-assets"
if (Test-Path $uploadDir) {
  Remove-Item -Path $uploadDir -Recurse -Force
}
New-Item -ItemType Directory -Path $uploadDir -Force | Out-Null

$uploadPaths = @()
foreach ($asset in $assets) {
  $safeName = Get-GitHubAssetName $asset.Name
  $dest = Join-Path $uploadDir $safeName
  Copy-Item -Path $asset.FullName -Destination $dest -Force
  $uploadPaths += $dest
}

$manifestPath = Join-Path $uploadDir "latest.json"
$manifest = Get-Content -Path $manifestPath -Raw | ConvertFrom-Json
$setupAsset = Get-ChildItem -Path $uploadDir -File | Where-Object { $_.Name -like "*-setup.exe" } | Select-Object -First 1
$tag = "v$Version"
$manifest.platforms.'windows-x86_64'.url = "https://github.com/$($env:GITHUB_REPOSITORY)/releases/download/$tag/$($setupAsset.Name)"
($manifest | ConvertTo-Json -Depth 6) | Set-Content -Path $manifestPath -Encoding utf8

$title = "Business ERP $Version"
$notes = @"
Desktop update published from GitHub main.

Installed copies can open Settings > Updates and install version $Version.
"@

$existing = gh release view $tag --json tagName 2>$null
if ($LASTEXITCODE -eq 0 -and $existing) {
  gh release upload $tag @uploadPaths --clobber
  if ($LASTEXITCODE -ne 0) { throw "Unable to upload assets to existing release $tag." }
  gh release edit $tag --title $title --notes $notes --latest
  if ($LASTEXITCODE -ne 0) { throw "Unable to update release $tag." }
} else {
  gh release create $tag @uploadPaths --title $title --notes $notes --latest
  if ($LASTEXITCODE -ne 0) { throw "Unable to create release $tag." }
}

$published = gh release view $tag --json assets | ConvertFrom-Json
$publishedSetup = @($published.assets) | Where-Object { $_.name -like "*-setup.exe" } | Select-Object -First 1
if (-not $publishedSetup) {
  throw "Published release $tag is missing the Windows setup.exe asset."
}
$manifest.platforms.'windows-x86_64'.url = "https://github.com/$($env:GITHUB_REPOSITORY)/releases/download/$tag/$($publishedSetup.name)"
($manifest | ConvertTo-Json -Depth 6) | Set-Content -Path $manifestPath -Encoding utf8
gh release upload $tag $manifestPath --clobber
if ($LASTEXITCODE -ne 0) { throw "Unable to refresh latest.json on release $tag." }

Write-Host "Published GitHub release $tag"
Write-Host "Updater manifest: https://github.com/$($env:GITHUB_REPOSITORY)/releases/latest/download/latest.json"
Write-Host "Updater bundle: $($manifest.platforms.'windows-x86_64'.url)"
