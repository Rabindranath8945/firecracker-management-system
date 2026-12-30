@echo off
setlocal
cd /d "%~dp0"
call node scripts\check-phase20-test-url.mjs
if errorlevel 1 exit /b 1
echo WARNING: Confirm your LOCAL backend is connected to an isolated test database, not production Atlas.
choice /c YN /n /m "Isolated local test database verified? [Y/N] "
if errorlevel 2 exit /b 1
set "NEXT_PUBLIC_ONEHUB_NATIVE_DIAGNOSTICS=false"
set "NEXT_PUBLIC_ONEHUB_SYNC_TEST_WRITES=true"
set "NEXT_PUBLIC_API_URL=%ONEHUB_TEST_API_URL%"
call npm run build
if errorlevel 1 exit /b 1
call npx cap sync android
if errorlevel 1 exit /b 1
echo Test-only normal app synced. Build debug APK and install on test device only.
