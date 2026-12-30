@echo off
setlocal
cd /d "%~dp0"
if not exist scripts\test-phase19-contract.mjs (
 echo Apply Phase 19 A-K first.
 exit /b 1
)
call node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts\test-phase19-taxonomy.mjs
if errorlevel 1 exit /b 1
call test-phase19-regression.cmd
if errorlevel 1 exit /b 1
echo ALL PHASE 19 TAXONOMY LOCAL REGRESSION CHECKS PASSED
echo Native Android and live test backend remain to be verified.
