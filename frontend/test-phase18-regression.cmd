@echo off
setlocal
cd /d "%~dp0"
if not exist package.json (
  echo Extract the ZIP directly into the frontend directory.
  exit /b 1
)
if not exist node_modules\typescript\bin\tsc (
  echo Install the frontend dependencies using the existing lockfile before continuing.
  exit /b 1
)
call node test-phase18-contract.mjs
if errorlevel 1 exit /b 1
call node node_modules\typescript\bin\tsc --noEmit
if errorlevel 1 exit /b 1
call npm run build
if errorlevel 1 exit /b 1
echo ALL PHASE 18 STATIC REGRESSION CHECKS PASSED
echo Live API, business isolation, Android and offline verification are still required.
