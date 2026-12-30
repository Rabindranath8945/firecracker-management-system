@echo off
setlocal
cd /d "%~dp0"
if not exist test-phase19-taxonomy.cmd (
 echo Apply Phase 19 A-K and the taxonomy ZIP first.
 exit /b 1
)
call node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts\test-phase19-remaining.mjs
if errorlevel 1 exit /b 1
call test-phase19-taxonomy.cmd
if errorlevel 1 exit /b 1
echo ALL PHASE 19.2 THROUGH 19.14 LOCAL STATIC REGRESSION CHECKS PASSED
echo Native Android and live local backend acceptance are still required.
