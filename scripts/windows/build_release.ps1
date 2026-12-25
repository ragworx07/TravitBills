param(
  [switch]$SkipPreflight,
  # GitHub Actions builds the installer without changing the live database.
  [switch]$SkipMigrate,
  # Builds an installer without the signed in-app update feed.
  [switch]$NoUpdater
)

$ErrorActionPreference = "Stop"

function Invoke-Native {
  param(
    [Parameter(Mandatory = $true)]
    [string]$FilePath,
    [Parameter(ValueFromRemainingArguments = $true)]
    [string[]]$Arguments
  )

  & $FilePath @Arguments
  if ($LASTEXITCODE -ne 0) {
    throw "Command failed with exit code ${LASTEXITCODE}: $FilePath $($Arguments -join ' ')"
  }
}

Write-Host "== Business ERP: Windows release build =="

$root = (Resolve-Path (Join-Path $PSScriptRoot "../..")).Path
Set-Location $root
$backendDir = Join-Path $root "backend"
$frontendDir = Join-Path $root "frontend"
$backendBundleSrc = Join-Path $backendDir "dist/kkr-backend"
$backendBundleDest = Join-Path $frontendDir "backend-dist/kkr-backend"
$tauriMsiDir = Join-Path $frontendDir "src-tauri/target/release/bundle/msi"
$tauriNsisDir = Join-Path $frontendDir "src-tauri/target/release/bundle/nsis"
$distRoot = Join-Path $root "dist/windows"
$rootEnv = Join-Path $root ".env"

if (-not (Test-Path $backendDir) -or -not (Test-Path $frontendDir)) {
  Write-Error "Run this script from repository root."
}
if (-not (Test-Path $rootEnv)) {
  Write-Error "Missing root .env. Copy .env.example to .env and fill in the required values."
}

# Check everything up front so a long build does not fail at the end.
$signingKey = Join-Path $frontendDir "src-tauri/.tauri/kkr-erp.key"
$problems = @()
if (-not (Get-Command uv -ErrorAction SilentlyContinue)) { $problems += "uv is missing. Install it with: py -m pip install uv" }
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { $problems += "Node.js 20 or newer is missing. Install it from https://nodejs.org" }
if (-not (Get-Command cargo -ErrorAction SilentlyContinue)) { $problems += "Rust is missing. Install it from https://rustup.rs" }
if (-not $NoUpdater) {
  if (-not $env:TAURI_SIGNING_PRIVATE_KEY -and -not $env:TAURI_SIGNING_PRIVATE_KEY_PATH -and -not (Test-Path $signingKey)) {
    $problems += "Updater signing key is missing at $signingKey. Set TAURI_SIGNING_PRIVATE_KEY_PATH, or build with -NoUpdater."
  }
  if (-not $env:UPDATE_GITHUB_REPO -and -not (Select-String -Path $rootEnv -Pattern '^\s*UPDATE_GITHUB_REPO\s*=\s*\S' -Quiet)) {
    $problems += "UPDATE_GITHUB_REPO is not set in .env. Set it to owner/name, or build with -NoUpdater."
  }
}
if ($problems.Count -gt 0) {
  throw "Cannot build yet:`n- $($problems -join "`n- ")"
}
if (Select-String -Path $rootEnv -Pattern '^\s*DATABASE_URL\s*=.*(@|//)(localhost|127\.0\.0\.1)[:/]' -Quiet) {
  Write-Warning "DATABASE_URL points to this computer. The installed app will not find that database on another PC."
}

Write-Host "Installing locked backend dependencies..."
Push-Location $backendDir
try {
  Invoke-Native uv sync --extra build --frozen
  if (-not $SkipMigrate) {
    Invoke-Native ./.venv/Scripts/alembic.exe -c alembic.ini upgrade head
  }
} finally {
  Pop-Location
}

if (-not $SkipPreflight) {
  Write-Host "Running preflight checks..."
  & (Join-Path $root "scripts/windows/preflight.ps1")
}

Write-Host "Verifying backend dependencies before bundling..."
Push-Location $backendDir
try {
  Invoke-Native ./.venv/Scripts/python.exe -c "import supabase, storage3; assert tuple(map(int, supabase.__version__.split('.')[:2])) >= (2, 30); print('Supabase Storage client:', supabase.__version__)"
} finally {
  Pop-Location
}

Write-Host "Building bundled backend..."
Push-Location $backendDir
try {
  Invoke-Native ./.venv/Scripts/python.exe -m PyInstaller --clean --noconfirm --log-level=WARN kkr-backend.spec
} finally {
  Pop-Location
}

if (-not (Test-Path $backendBundleSrc)) {
  Write-Error "Bundled backend folder not found: $backendBundleSrc"
}

$frontendFullPath = [System.IO.Path]::GetFullPath($frontendDir)
$backendBundleDestFullPath = [System.IO.Path]::GetFullPath($backendBundleDest)
if (-not $backendBundleDestFullPath.StartsWith($frontendFullPath, [System.StringComparison]::OrdinalIgnoreCase)) {
  Write-Error "Refusing to replace backend bundle outside frontend folder: $backendBundleDestFullPath"
}

if (Test-Path $backendBundleDest) {
  Remove-Item -LiteralPath $backendBundleDest -Recurse -Force
}
Copy-Item -LiteralPath $backendBundleSrc -Destination $backendBundleDest -Recurse -Force
Copy-Item -LiteralPath $rootEnv -Destination (Join-Path $backendBundleDest ".env") -Force

Write-Host "Building Tauri installer..."
$tauriBuildArgs = @((Join-Path $root "scripts/tauri_build.mjs"))
if ($NoUpdater) {
  $tauriBuildArgs += "--no-updater"
} elseif (-not $env:TAURI_SIGNING_PRIVATE_KEY -and -not $env:TAURI_SIGNING_PRIVATE_KEY_PATH) {
  $env:TAURI_SIGNING_PRIVATE_KEY_PATH = $signingKey
}
# Remove old installers so only this build is published.
foreach ($bundleDir in @($tauriMsiDir, $tauriNsisDir)) {
  if (Test-Path $bundleDir) { Remove-Item -LiteralPath $bundleDir -Recurse -Force }
}
Push-Location $frontendDir
try {
  if (-not (Test-Path (Join-Path $frontendDir "node_modules"))) {
    if (Test-Path (Join-Path $frontendDir "package-lock.json")) {
      Invoke-Native npm.cmd ci
    } else {
      Invoke-Native npm.cmd install
    }
  }
  Invoke-Native node @tauriBuildArgs
} finally {
  Pop-Location
}

$installerFiles = @()
if (Test-Path $tauriMsiDir) {
  $installerFiles += Get-ChildItem -Path $tauriMsiDir -Filter *.msi -File
}
if (Test-Path $tauriNsisDir) {
  $installerFiles += Get-ChildItem -Path $tauriNsisDir -Filter *.exe -File
}
$installerFiles = $installerFiles | Sort-Object LastWriteTime -Descending
if (-not $installerFiles -or $installerFiles.Count -eq 0) {
  Write-Error "No Windows installer was produced. Check the Tauri bundle output."
}

$tauriConfPath = Join-Path $frontendDir "src-tauri/tauri.conf.json"
$version = "unknown"
if (Test-Path $tauriConfPath) {
  $cfg = Get-Content $tauriConfPath -Raw | ConvertFrom-Json
  if ($cfg.version) {
    $version = [string]$cfg.version
  }
}

$releaseDir = Join-Path $distRoot $version
$latestDir = Join-Path $distRoot "latest"

New-Item -ItemType Directory -Path $releaseDir -Force | Out-Null
New-Item -ItemType Directory -Path $latestDir -Force | Out-Null

# Clean latest for deterministic output.
Get-ChildItem -Path $latestDir -File -ErrorAction SilentlyContinue | Remove-Item -Force

$hashLines = @()
foreach ($installer in $installerFiles) {
  $destVersion = Join-Path $releaseDir $installer.Name
  $destLatest = Join-Path $latestDir $installer.Name

  Copy-Item -Path $installer.FullName -Destination $destVersion -Force
  Copy-Item -Path $installer.FullName -Destination $destLatest -Force

  $hash = Get-FileHash -Path $destVersion -Algorithm SHA256
  $hashLines += "{0}  {1}" -f $hash.Hash, $installer.Name
}

$nsisUpdater = $installerFiles | Where-Object { $_.Extension -eq ".exe" -and $_.Name -like "*-setup.exe" } | Select-Object -First 1
if ($nsisUpdater -and -not $NoUpdater) {
  $updaterSig = "$($nsisUpdater.FullName).sig"
  if (Test-Path $updaterSig) {
    Copy-Item -Path $updaterSig -Destination (Join-Path $releaseDir (Split-Path $updaterSig -Leaf)) -Force
    Copy-Item -Path $updaterSig -Destination (Join-Path $latestDir (Split-Path $updaterSig -Leaf)) -Force
    $manifestScript = Join-Path $root "scripts/write_updater_manifest.mjs"
    $manifestName = (& node (Join-Path $root "scripts/github_release_config.mjs") manifestName).Trim()
    Invoke-Native node $manifestScript --version $version --platform "windows-x86_64" --bundle (Join-Path $releaseDir $nsisUpdater.Name) --signature $updaterSig --out (Join-Path $latestDir $manifestName)
    Copy-Item -Path (Join-Path $latestDir $manifestName) -Destination (Join-Path $releaseDir $manifestName) -Force
  } else {
    Write-Error "Signed Windows updater bundle was not produced."
  }
}

$hashFileVersion = Join-Path $releaseDir "SHA256SUMS.txt"
$hashFileLatest = Join-Path $latestDir "SHA256SUMS.txt"
$hashLines | Out-File -FilePath $hashFileVersion -Encoding ascii
$hashLines | Out-File -FilePath $hashFileLatest -Encoding ascii

Copy-Item -Path (Join-Path $root "deploy/windows/INSTALL.md") -Destination (Join-Path $releaseDir "INSTALL.md") -Force
Copy-Item -Path (Join-Path $root "deploy/windows/INSTALL.md") -Destination (Join-Path $latestDir "INSTALL.md") -Force

Write-Host "Release build complete."
Write-Host "Versioned folder: $releaseDir"
Write-Host "Latest folder:    $latestDir"
Write-Host "Installers are available in '$latestDir'."
Write-Warning "The installer contains the backend .env. Share it only with trusted internal users."
