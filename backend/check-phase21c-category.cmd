@echo off
setlocal
cd /d "%~dp0"
if not exist "scripts\check-phase21c-category.cjs" (
 echo Missing scripts folder. Re-extract ZIP with folder structure.
 exit /b 1
)
call npm run type-check
if errorlevel 1 exit /b 1
call npm run build
if errorlevel 1 exit /b 1
node scripts\test-phase21c-category-guards.cjs
if errorlevel 1 exit /b 1
node scripts\check-phase21c-category.cjs
exit /b %errorlevel%
