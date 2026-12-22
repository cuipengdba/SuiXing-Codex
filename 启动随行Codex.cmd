@echo off
setlocal
cd /d "%~dp0"
where.exe node.exe >nul 2>nul || goto missing
where.exe npm.cmd >nul 2>nul || goto missing
if not exist "node_modules\qrcode\package.json" (
  call npm.cmd ci --ignore-scripts --no-audit --no-fund
  if errorlevel 1 goto failed
)
call npm.cmd start
if errorlevel 1 goto failed
exit /b 0
:missing
echo Node.js 22.14+ and npm are required. See README.md.
:failed
pause
exit /b 1
