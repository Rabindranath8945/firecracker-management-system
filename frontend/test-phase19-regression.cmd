@echo off
setlocal
cd /d "%~dp0"
if not exist package.json (
 echo Extract this ZIP into the frontend directory.
 exit /b 1
)
if not exist node_modules\typescript\bin\tsc (
 echo Install frontend dependencies using the existing lockfile.
 exit /b 1
)
call node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts\test-phase19-contract.mjs
if errorlevel 1 exit /b 1
call node node_modules\typescript\bin\tsc --noEmit
if errorlevel 1 exit /b 1
call npm run build
if errorlevel 1 exit /b 1
echo ALL PHASE 19 LOCAL STATIC REGRESSION CHECKS PASSED
echo Native Android, existing form integration and live backend verification are still pending.
