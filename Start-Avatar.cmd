@echo off
setlocal
cd /d "%~dp0axis-editor"
if not exist "node_modules\electron\dist\electron.exe" (
  call npm ci
  if errorlevel 1 (
    pause
    exit /b 1
  )
)
if not exist "node_modules\electron\dist\electron.exe" (
  call node node_modules\electron\install.js
  if errorlevel 1 (
    pause
    exit /b 1
  )
)
start "" "%CD%\node_modules\electron\dist\electron.exe" "%CD%\desktop\main.cjs"
