$ErrorActionPreference = "Stop"

$Server = "root@192.168.2.203"
$RemoteDir = "/opt/hosxp-report"

Write-Host "[1/4] Checking TypeScript & running unit tests..." -ForegroundColor Cyan
npm run typecheck
if ($LASTEXITCODE -ne 0) { throw "typecheck failed" }
npm test
if ($LASTEXITCODE -ne 0) { throw "tests failed" }

Write-Host "[2/4] Uploading project files to $Server`:$RemoteDir ..." -ForegroundColor Cyan
$rootFiles = @(
  "server.ts",
  "config.ts",
  "aiSqlGenerator.ts",
  "hosxpCatalog.ts",
  "sqlGuardrail.ts",
  "templateStore.ts",
  "reportExporter.ts",
  "test-phase2-guardrail.ts",
  "test-store-and-export.ts",
  "package.json",
  "package-lock.json",
  "tsconfig.json",
  ".env.example",
  ".gitignore",
  "USER_MANUAL.md",
  "USER_MANUAL.docx"
)

scp @rootFiles "${Server}:${RemoteDir}/"
if ($LASTEXITCODE -ne 0) { throw "scp root files failed" }

scp "public/index.html" "${Server}:${RemoteDir}/public/index.html"
if ($LASTEXITCODE -ne 0) { throw "scp public/index.html failed" }

Write-Host "[3/4] Restarting pm2 service (hosxp-report)..." -ForegroundColor Cyan
ssh $Server "cd $RemoteDir && pm2 restart hosxp-report"
if ($LASTEXITCODE -ne 0) { throw "pm2 restart failed" }

Write-Host "[4/4] Done! Web app updated at: http://192.168.2.203:3000" -ForegroundColor Green
