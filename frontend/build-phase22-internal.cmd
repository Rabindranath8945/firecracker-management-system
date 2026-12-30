@echo off
setlocal
cd /d "%~dp0"
node scripts\check-phase22-url.mjs
if errorlevel 1 exit /b 1
echo INTERNAL APK ONLY: no automatic offline uploads. Normal online ERP actions still write to the configured backend.
choice /c YN /n /m "Verified HTTPS deployment, credentials rotated, backed up source and app data? [Y/N] "
if errorlevel 2 exit /b 1
set "NEXT_PUBLIC_ONEHUB_NATIVE_DIAGNOSTICS=false"
set "NEXT_PUBLIC_ONEHUB_SYNC_TEST_WRITES=false"
set "NEXT_PUBLIC_ONEHUB_INTERNAL_APK=true"
set "NEXT_PUBLIC_ONEHUB_INTERNAL_API_URL=%ONEHUB_INTERNAL_API_URL%"
set "NEXT_PUBLIC_API_URL=%ONEHUB_INTERNAL_API_URL%"
call npm run build
if errorlevel 1 exit /b 1
if not exist out\index.html (
 echo Static export missing. Check next.config.ts output export.
 exit /b 1
)
call npx cap sync android
if errorlevel 1 exit /b 1
cd android
call gradlew.bat assembleDebug
if errorlevel 1 exit /b 1
echo INTERNAL APK: %CD%\app\build\outputs\apk\debug\app-debug.apk
echo Do not publish or uninstall an existing app with pending business drafts.
