# Installs Clara Frames Studio for the current Windows user. No administrator rights needed.
param([switch]$NoStart)
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"

$uvUrl = "https://github.com/astral-sh/uv/releases/download/0.14.0/uv-x86_64-pc-windows-msvc.zip"
$uvHash = "4599e5fcab7f4eb1c1524c2ead0a95f825971b5d32015cdc22477193b4b7e27f"
$app = Join-Path $env:LOCALAPPDATA "Clara Frames Studio"
$python = Join-Path $app ".venv\Scripts\python.exe"
$program = Join-Path $app ".venv\Scripts\pythonw.exe"   # without a console window

function Run($exe) {
    & $exe @args
    if ($LASTEXITCODE -ne 0) { throw "$exe stopped with error $LASTEXITCODE" }
}

try {
    if (-not (Test-Path (Join-Path $PSScriptRoot "clara_studio"))) {
        throw "Unpack the whole zip file first (right click, Extract All), then start the installer again."
    }
    if (Get-Process python, pythonw -ErrorAction SilentlyContinue | Where-Object { $_.Path -in $python, $program }) {
        throw "Clara Frames Studio is still running. Close its window first, then start the installer again."
    }
    New-Item -ItemType Directory -Force $app | Out-Null

    $uv = Join-Path $app "uv.exe"
    Write-Host "Downloading... (about 200 MB the first time)"
    $zip = Join-Path $env:TEMP "clara-studio-uv.zip"
    Invoke-WebRequest $uvUrl -OutFile $zip -UseBasicParsing
    if ((Get-FileHash $zip -Algorithm SHA256).Hash -ne $uvHash) { throw "The download is damaged. Try again." }
    Expand-Archive $zip $app -Force
    Remove-Item $zip

    $code = Join-Path $app "clara_studio"
    if (Test-Path $code) { Remove-Item $code -Recurse -Force }
    Copy-Item (Join-Path $PSScriptRoot "clara_studio") $code -Recurse
    Copy-Item (Join-Path $PSScriptRoot "requirements.txt") $app -Force

    $env:UV_PYTHON_INSTALL_DIR = Join-Path $app "python"
    Run $uv venv --quiet --allow-existing --managed-python --python 3.13 (Join-Path $app ".venv")
    Run $uv pip install --quiet --python $python -r (Join-Path $app "requirements.txt")

    $shell = New-Object -ComObject WScript.Shell
    foreach ($folder in "Programs", "Desktop") {
        $link = $shell.CreateShortcut((Join-Path ([Environment]::GetFolderPath($folder)) "Clara Frames Studio.lnk"))
        $link.TargetPath = $program
        $link.IconLocation = Join-Path $code "window\studio.ico"
        $link.Arguments = "-m clara_studio"
        $link.WorkingDirectory = $app
        $link.Save()
    }
    Write-Host "Clara Frames Studio is installed. You can also start it from the Start menu."
    if (-not $NoStart) { Start-Process $program "-m clara_studio" -WorkingDirectory $app }
}
catch {
    Write-Host ""
    Write-Host "The installation did not finish: $($_.Exception.Message)" -ForegroundColor Red
    exit 1
}
