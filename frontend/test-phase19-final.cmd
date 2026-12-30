@echo off
setlocal
cd /d "%~dp0"
if not exist test-phase19-remaining.cmd (
 echo Apply Phase 19 A-K, taxonomy, 19.2-19.14 and type fix first.
 exit /b 1
)
call node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts\test-phase19-financial.mjs
if errorlevel 1 exit /b 1
call test-phase19-remaining.cmd
if errorlevel 1 exit /b 1
echo ALL PHASE 19.15 THROUGH 19.19 LOCAL STATIC REGRESSION CHECKS PASSED
echo Native Android and live isolated backend acceptance are still required.
