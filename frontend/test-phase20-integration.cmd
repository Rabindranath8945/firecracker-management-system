@echo off
setlocal
cd /d "%~dp0"
if not exist test-phase20-native.cmd (
 echo Apply Phase 20A and all previous fixes first.
 exit /b 1
)
set "NEXT_PUBLIC_ONEHUB_NATIVE_DIAGNOSTICS=false"
set "NEXT_PUBLIC_ONEHUB_SYNC_TEST_WRITES=false"
call node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts\test-phase20-integration.mjs
if errorlevel 1 exit /b 1
call test-phase20-native.cmd
if errorlevel 1 exit /b 1
echo ALL PHASE 20B THROUGH 20O LOCAL STATIC REGRESSION CHECKS PASSED
echo Actual authenticated Android module and isolated backend tests still required.
