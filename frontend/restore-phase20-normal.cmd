@echo off
setlocal
cd /d "%~dp0"
set "NEXT_PUBLIC_ONEHUB_NATIVE_DIAGNOSTICS=false"
set "NEXT_PUBLIC_ONEHUB_SYNC_TEST_WRITES=false"
call npm run build
if errorlevel 1 exit /b 1
call npx cap sync android
if errorlevel 1 exit /b 1
echo Normal app assets restored with test writes disabled.
echo Review configured API URL before opening the app.
