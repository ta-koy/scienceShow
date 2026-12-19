@echo off
setlocal
cd /d "%~dp0axis-editor" || exit /b 1

node -e "const [major, minor] = process.versions.node.split('.').map(Number); process.exit(major > 22 || (major === 22 && minor >= 12) ? 0 : 1)" >nul 2>&1
if errorlevel 1 (
  echo Install Node.js 22.12 or later, then run Start-Avatar.cmd again.
  goto :failed
)
python -c "import sys; sys.exit(0 if sys.version_info[:2] >= (3, 10) else 1)" >nul 2>&1
if errorlevel 1 (
  echo Install Python 3.10 or later and make sure the python command is on PATH.
  goto :failed
)
python -c "import numpy" >nul 2>&1
if errorlevel 1 (
  echo Installing Python dependencies...
  python -m pip install -r "..\requirements.txt"
  if errorlevel 1 goto :failed
)

if not exist "node_modules\electron\dist\electron.exe" (
  echo Installing Electron dependencies...
  call npm ci --include=dev
  if errorlevel 1 goto :failed
)
if not exist "node_modules\electron\dist\electron.exe" (
  call node node_modules\electron\install.js
  if errorlevel 1 goto :failed
)
if not exist "node_modules\electron\dist\electron.exe" goto :failed
start "" "%CD%\node_modules\electron\dist\electron.exe" "%CD%\desktop\main.cjs"
if errorlevel 1 goto :failed
exit /b 0

:failed
echo Setup or launch failed. See the message above for details.
pause
exit /b 1
