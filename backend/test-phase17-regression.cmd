@echo off
setlocal
cd /d "%~dp0"
echo ONEHUB PHASE 17 - LOCAL REGRESSION ONLY
call npm run type-check
if errorlevel 1 goto failed
call npm run build
if errorlevel 1 goto failed
call npx tsx src/scripts/test-phase17-http-integration.ts
if errorlevel 1 goto failed
for %%T in (test-migration-bson test-migration-engine test-migration-index-codec test-migration-indexes test-migration-policy test-migration-transaction test-customer-money test-expense-values test-dashboard-values test-dashboard-isolation test-report-values test-report-isolation test-product-excel-mapping test-product-import-isolation test-party-expense-import-isolation test-business-backup-isolation test-business-recovery-isolation) do (
  if not exist "src\scripts\%%T.ts" (
    echo Missing existing regression script: %%T.ts
    goto failed
  )
  call npx tsx "src\scripts\%%T.ts"
  if errorlevel 1 goto failed
)
if not exist test-phase14-16-regression.cmd (
  echo Missing previous Phase 14-16 regression runner.
  goto failed
)
call test-phase14-16-regression.cmd
if errorlevel 1 goto failed
echo ALL PHASE 17 LOCAL BACKEND REGRESSION TESTS PASSED
echo Production deployment checks and real frontend/mobile integration remain pending.
exit /b 0
:failed
echo PHASE 17 STOPPED - REVIEW THE ERROR ABOVE
exit /b 1
