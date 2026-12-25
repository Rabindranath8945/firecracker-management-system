@echo off
setlocal
cd /d "%~dp0"
call npx tsx src/scripts/check-phase17-production-config.ts
exit /b %errorlevel%
