@echo off
setlocal
cd /d "%~dp0"
echo This changes only approved indexes and empty internal collections on your Atlas ERP database.
echo Stop all ERP writers, background sync, and older servers before running.
choice /C YN /N /M "Have you verified the backup, reviewed the read-only audit and paused all writers? [Y/N] "
if errorlevel 2 exit /b 1
set "ONEHUB_PHASE21_CONFIRM=PAUSED_AND_APPROVED"
node scripts\phase21-live-readiness.cjs apply
exit /b %errorlevel%
