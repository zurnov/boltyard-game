# Replace the running build on the Windows host with a new one.
# Before running: copy the build archive to C:\boltyard\boltyard-build.tgz (dist + dist-server)
# and, if run.cmd changed, the new one to C:\boltyard\run.new.cmd.
# Refuses to restart while players are connected unless -Force is given.
param([switch]$Force)
$ErrorActionPreference = 'Stop'
try {
  $h = (Invoke-WebRequest -UseBasicParsing -TimeoutSec 5 http://127.0.0.1:8080/healthz).Content | ConvertFrom-Json
  if ($h.clients -gt 0 -and -not $Force) {
    "NOT DEPLOYED: $($h.clients) player(s) connected in $($h.rooms) room(s). Try again later or pass -Force."
    exit 3
  }
} catch { "server not answering; continuing" }
if (-not (Test-Path C:\boltyard\boltyard-build.tgz)) { "NOT DEPLOYED: C:\boltyard\boltyard-build.tgz is missing"; exit 2 }
Stop-ScheduledTask -TaskName Boltyard -ErrorAction SilentlyContinue
Get-CimInstance Win32_Process -Filter "name='node.exe'" | ? { $_.CommandLine -like '*boltyard*' } | % { Stop-Process -Id $_.ProcessId -Force }
Start-Sleep 1
Remove-Item C:\boltyard\dist, C:\boltyard\dist-server -Recurse -Force -ErrorAction SilentlyContinue
tar -xzf C:\boltyard\boltyard-build.tgz -C C:\boltyard
Remove-Item C:\boltyard\boltyard-build.tgz
if (Test-Path C:\boltyard\run.new.cmd) { Move-Item C:\boltyard\run.new.cmd C:\boltyard\run.cmd -Force }
if (-not (Test-Path C:\boltyard\data)) { New-Item -ItemType Directory C:\boltyard\data | Out-Null }
Start-ScheduledTask -TaskName Boltyard
Start-Sleep 6
"task: " + (Get-ScheduledTask -TaskName Boltyard).State
"healthz: " + (Invoke-WebRequest -UseBasicParsing http://127.0.0.1:8080/healthz).Content
"config: " + (Invoke-WebRequest -UseBasicParsing http://127.0.0.1:8080/config.json).Content
# Issue #32: accounts live in data\boltyard.db; the server log says how many it loaded.
"accounts: " + ((Select-String -Path C:\boltyard\logs\server.log -Pattern '\[accounts\] (ON|OFF|imported)' -ErrorAction SilentlyContinue | Select-Object -Last 2 | ForEach-Object { $_.Line }) -join ' | ')
Get-Content C:\boltyard\logs\server.log -Tail 2
