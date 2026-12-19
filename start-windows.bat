@echo off
setlocal
cd /d "%~dp0"

echo Starting Stepframe...
node -e "const [major,minor]=process.versions.node.split('.').map(Number);process.exit(major>22||(major===22&&minor>=19)?0:1)" >nul 2>nul
if errorlevel 1 (
  echo Node.js v22.19+ is required.
  echo Download it from https://nodejs.org/
  pause
  exit /b 1
)

node scripts\prepare-local.mjs
if errorlevel 1 (
  pause
  exit /b 1
)

node server\local\server.mjs
pause
