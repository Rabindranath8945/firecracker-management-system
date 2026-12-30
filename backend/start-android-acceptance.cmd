@echo off
setlocal
cd /d "%~dp0"
if not exist src\scripts\start-android-acceptance.ts (
 echo Extract into the backend folder with source directory intact.
 exit /b 1
)
if not defined ONEHUB_ANDROID_BIND (
 echo First run ipconfig and set ONEHUB_ANDROID_BIND to your PC's private LAN IPv4.
 exit /b 1
)
call npx tsx src/scripts/start-android-acceptance.ts
exit /b %errorlevel%
