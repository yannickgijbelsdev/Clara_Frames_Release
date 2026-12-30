# Builds the installer on GitHub: Python, all packages and the program in one .exe. Nobody runs this on their own computer.
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
Set-Location $PSScriptRoot

$uvUrl = "https://github.com/astral-sh/uv/releases/download/0.14.0/uv-x86_64-pc-windows-msvc.zip"
$uvHash = "4599e5fcab7f4eb1c1524c2ead0a95f825971b5d32015cdc22477193b4b7e27f"

function Run($exe) {
    & $exe @args
    if ($LASTEXITCODE -ne 0) { throw "$exe stopped with error $LASTEXITCODE" }
}

$version = (Select-String -Path ..\clara_playout\__init__.py -Pattern '__version__ = "([\d.]+)"').Matches[0].Groups[1].Value
Invoke-WebRequest $uvUrl -OutFile uv.zip
if ((Get-FileHash uv.zip -Algorithm SHA256).Hash -ne $uvHash) { throw "The download of uv is damaged" }
Expand-Archive uv.zip uv -Force

Run uv\uv.exe python install --quiet --install-dir pythons 3.13
$python = Get-ChildItem pythons -Directory | Where-Object { $_.LinkType -eq $null -and $_.Name -like "cpython-3.13.*" } | Select-Object -First 1
New-Item -ItemType Directory -Force app | Out-Null
Copy-Item $python.FullName app\python -Recurse
Remove-Item app\python\Lib\EXTERNALLY-MANAGED -ErrorAction SilentlyContinue
Run uv\uv.exe pip install --quiet --python app\python\python.exe --system --link-mode copy -r ..\requirements.txt
# The pages, the same ones as in Clara Frames.
Push-Location ..\ui
Run npm.cmd ci --no-fund --no-audit
Run node build.mjs
Pop-Location
Copy-Item ..\clara_playout app\clara_playout -Recurse
# Only these parts of Clara Frames Studio are used.
New-Item -ItemType Directory -Force app\clara_studio | Out-Null
foreach ($file in "__init__.py", "gst.py", "link.py", "processing.py") { Copy-Item "..\..\studio\clara_studio\$file" app\clara_studio }
Get-ChildItem app -Recurse -Directory -Filter __pycache__ | Remove-Item -Recurse -Force

$csc = "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
Run $csc /nologo /target:winexe /platform:x64 /reference:System.Windows.Forms.dll /win32icon:..\clara_playout\clara.ico "/out:app\Clara Studio.exe" launcher.cs

$iscc = "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe"
if (-not (Test-Path $iscc)) { Run choco install innosetup -y --no-progress }
Run $iscc /Qp "/DVersion=$version" setup.iss
Get-Item out\*.exe | ForEach-Object { "{0}: {1:n0} MB" -f $_.Name, ($_.Length / 1MB) }
