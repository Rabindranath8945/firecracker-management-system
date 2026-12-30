@echo off
setlocal
cd /d "%~dp0"
if not exist android\gradlew.bat (
 echo Existing Capacitor Android project required.
 exit /b 1
)
set "NEXT_PUBLIC_ONEHUB_NATIVE_DIAGNOSTICS=true"
set "NEXT_PUBLIC_ONEHUB_SYNC_TEST_WRITES=false"
set "NEXT_PUBLIC_API_URL=http://127.0.0.1:1/api/v1"
call npm run build
if errorlevel 1 exit /b 1
call npx cap sync android
if errorlevel 1 exit /b 1
echo Isolated diagnostic assets installed in Android project.
echo Use Android Studio Run on a clean test emulator only. Do not distribute this build.
