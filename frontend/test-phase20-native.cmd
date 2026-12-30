@echo off
setlocal
cd /d "%~dp0"
if not exist test-phase19-final.cmd (
 echo Apply the previous Phase 19 packages first.
 exit /b 1
)
set "NEXT_PUBLIC_ONEHUB_NATIVE_DIAGNOSTICS=false"
call node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts\test-phase20-native-contract.mjs
if errorlevel 1 exit /b 1
call test-phase19-final.cmd
if errorlevel 1 exit /b 1
echo ALL PHASE 20A LOCAL STATIC CHECKS PASSED
echo Run build-phase20-diagnostic.cmd for the isolated device test.
