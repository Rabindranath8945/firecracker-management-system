@echo off
setlocal
cd /d "%~dp0"
node scripts\phase21-live-readiness.cjs verify
exit /b %errorlevel%
