# enable-room-workers.ps1 - issue #53: let the game server run each match in a worker thread.
#
# Run once, as administrator, on the game PC, when nobody plays (or after a drain):
#   powershell -ExecutionPolicy Bypass -File enable-room-workers.ps1 -WhatIf     # the plan, nothing changed
#   powershell -ExecutionPolicy Bypass -File enable-room-workers.ps1             # do it
#
# Parameters:
#   -Workers <n>      ROOM_WORKERS: room cores (default: this PC's logical cores minus one; 0 = every
#                     match on the main thread, as before)
#   -MaxRooms <n>     MAX_ROOMS: also raise the room ceiling (default: leave MAX_ROOMS as it is)
#   -HeapMb <n>       ROOM_WORKER_HEAP_MB: each room worker's V8 heap cap (default: leave it; the server's is 256)
#   -RunCmd <path>    the server's start file (default C:\boltyard\run.cmd)
#
# What it changes, in run.cmd only (every other line kept; the old file is kept as
# run.cmd.before-room-workers.bak next to it):
#   1. the node line gets --allow-worker (Node's permission model refuses worker threads without
#      it) and --disable-warning=PERM0006 (Node's start-up warning that --allow-worker is a broad
#      flag). A worker thread inherits every other limit: it reads and writes only what the
#      --allow-fs-* flags allow, starts no child process, loads no add-on.
#   2. set ROOM_WORKERS=<n> (and MAX_ROOMS / ROOM_WORKER_HEAP_MB when given), before the node line.
# Then, only when /healthz says nobody is connected (or the server is not running), it restarts the
# scheduled task Boltyard and shows the server's start-up line ("each match in a worker thread").
# The server without --allow-worker still runs: every match on the main thread, and its log says so.
#
# Undo:
#   Copy-Item C:\boltyard\run.cmd.before-room-workers.bak C:\boltyard\run.cmd -Force
#   then restart the task when nobody plays (Stop-ScheduledTask Boltyard; Start-ScheduledTask Boltyard).

[CmdletBinding(SupportsShouldProcess = $true)]
param(
  [int]$Workers = -1,
  [int]$MaxRooms = 0,
  [int]$HeapMb = 0,
  [string]$RunCmd = 'C:\boltyard\run.cmd',
  [string]$TaskName = 'Boltyard'
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 2

$Dry = [bool]$WhatIfPreference
$WhatIfPreference = $false   # every change below is gated by Change, not by -WhatIf on each cmdlet
$Backup = "$RunCmd.before-room-workers.bak"

function Say([string]$m) { Write-Host $m }
function Change([string]$what, [scriptblock]$do) {
  if ($Dry) { Say "WOULD: $what"; return }
  & $do
  Say "DONE:  $what"
}

$id = [Security.Principal.WindowsIdentity]::GetCurrent()
$elevated = (New-Object Security.Principal.WindowsPrincipal $id).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
Say "enable-room-workers: running as $($id.Name), elevated=$elevated$(if ($Dry) { ', DRY RUN (nothing will be changed)' })"
if (-not $elevated -and -not $Dry) {
  Say 'REFUSED: this must run as administrator. Nothing was changed. Add -WhatIf to see the plan without elevation.'
  exit 1
}

if ($Workers -lt 0) { $Workers = [Math]::Max(0, [Environment]::ProcessorCount - 1) }
if ($Workers -gt 64) { Say 'REFUSED: -Workers is at most 64. Nothing was changed.'; exit 1 }
if ($MaxRooms -lt 0 -or $MaxRooms -gt 100) { Say 'REFUSED: -MaxRooms is 1..100. Nothing was changed.'; exit 1 }
if ($HeapMb -ne 0 -and ($HeapMb -lt 32 -or $HeapMb -gt 4096)) { Say 'REFUSED: -HeapMb is 32..4096. Nothing was changed.'; exit 1 }

# ---------------------------------------------------------------- read run.cmd (no changes yet)
if (-not (Test-Path -LiteralPath $RunCmd -PathType Leaf)) { Say "REFUSED: $RunCmd not found. Nothing was changed."; exit 1 }
$raw = [IO.File]::ReadAllText($RunCmd)
if ($raw -match '[^\x00-\x7F]') { Say "REFUSED: $RunCmd has non-ASCII characters; make the change by hand (deploy/windows/README.md). Nothing was changed."; exit 1 }
$logFile = Join-Path (Split-Path -Parent $RunCmd) 'logs\server.log'
if ($raw.Contains("`r`n")) { $nl = "`r`n" } else { $nl = "`n" }
$lines = New-Object System.Collections.Generic.List[string]
foreach ($l in ($raw -split "`r?`n")) { $lines.Add($l) }
if ($lines.Count -gt 0 -and $lines[$lines.Count - 1] -eq '') { $lines.RemoveAt($lines.Count - 1); $endsWithNewline = $true } else { $endsWithNewline = $false }

function Find-Set([string]$name) {
  for ($i = 0; $i -lt $lines.Count; $i++) { if ($lines[$i] -match "^\s*set\s+`"?$name=") { return $i } }
  return -1
}
function Get-SetValue([string]$name) {
  $i = Find-Set $name
  if ($i -lt 0) { return $null }
  return ($lines[$i] -replace "^\s*set\s+`"?$name=", '' -replace '"\s*$', '').Trim()
}

# The node line: the one that starts serve.mjs.
$nodeAt = -1
for ($i = 0; $i -lt $lines.Count; $i++) { if ($lines[$i] -match 'node(\.exe)?"?\s' -and $lines[$i] -match 'serve\.mjs') { $nodeAt = $i; break } }
if ($nodeAt -lt 0) { Say "REFUSED: no node line starting serve.mjs in $RunCmd. Nothing was changed."; exit 1 }
$nodeLine = $lines[$nodeAt]
$hasPermission = $nodeLine -match '\s--permission(\s|$)'
$newNode = $nodeLine
if ($hasPermission -and $newNode -notmatch '\s--allow-worker(\s|$)') { $newNode = $newNode -replace '(\s--permission)(\s|$)', '$1 --allow-worker$2' }
if ($hasPermission -and $newNode -notmatch 'PERM0006') { $newNode = $newNode -replace '(\s--permission)(\s|$)', ' --disable-warning=PERM0006$1$2' }
$lines[$nodeAt] = $newNode

$port = Get-SetValue 'PORT'
if (-not $port) { $port = '8080' }
if ($port -notmatch '^\d{1,5}$') { Say "REFUSED: PORT in $RunCmd is not a number. Nothing was changed."; exit 1 }
$health = "http://127.0.0.1:$port"
$old = @{ ROOM_WORKERS = (Get-SetValue 'ROOM_WORKERS'); MAX_ROOMS = (Get-SetValue 'MAX_ROOMS'); ROOM_WORKER_HEAP_MB = (Get-SetValue 'ROOM_WORKER_HEAP_MB') }

function Set-Line([string]$name, [string]$value) {
  $i = Find-Set $name
  $new = "set $name=$value"
  if ($i -ge 0) { $lines[$i] = $new; return }
  # before the node line (and its comment lines), so the server sees it
  $at = $nodeAt
  while ($at -gt 0 -and $lines[$at - 1] -match '^\s*rem\s') { $at-- }
  $lines.Insert($at, $new)
  $script:nodeAt++
}
Set-Line 'ROOM_WORKERS' "$Workers"
if ($MaxRooms -gt 0) { Set-Line 'MAX_ROOMS' "$MaxRooms" }
if ($HeapMb -gt 0) { Set-Line 'ROOM_WORKER_HEAP_MB' "$HeapMb" }
$text = ($lines -join $nl)
if ($endsWithNewline) { $text += $nl }

Say ''
Say "start file:    $RunCmd"
Say "node flags:    $(if ($hasPermission) { '--permission: adding --allow-worker and --disable-warning=PERM0006 (unless there)' } else { 'no --permission: nothing to add' })"
if ($newNode -cne $nodeLine) { Say "node line:     $newNode" }
Say "ROOM_WORKERS   $(if ($null -eq $old.ROOM_WORKERS) { '(not set: cores - 1)' } else { $old.ROOM_WORKERS }) -> $Workers"
if ($MaxRooms -gt 0) { Say "MAX_ROOMS      $(if ($null -eq $old.MAX_ROOMS) { '(not set: 8)' } else { $old.MAX_ROOMS }) -> $MaxRooms" }
if ($HeapMb -gt 0) { Say "ROOM_WORKER_HEAP_MB $(if ($null -eq $old.ROOM_WORKER_HEAP_MB) { '(not set)' } else { $old.ROOM_WORKER_HEAP_MB }) -> $HeapMb" }

# ---------------------------------------------------------------- players gate
function Get-Players {
  try {
    $r = Invoke-WebRequest -UseBasicParsing -TimeoutSec 5 "$health/healthz"
  } catch [System.Net.WebException] {
    if ($_.Exception.Status -eq [System.Net.WebExceptionStatus]::ConnectFailure) { return 'down' }
    return "unreadable ($($_.Exception.Message))"
  } catch {
    return "unreadable ($($_.Exception.Message))"
  }
  try { $j = $r.Content | ConvertFrom-Json } catch { return 'unreadable (not JSON)' }
  if ($null -eq $j -or -not ($j.PSObject.Properties.Name -contains 'clients')) { return 'unreadable (no clients count)' }
  return [int]$j.clients
}
function Test-Players([string]$when, [string]$outcome) {
  $p = Get-Players
  if ($p -is [int] -and $p -eq 0) { Say "healthz ($when): nobody connected"; return $true }
  if ($p -is [string] -and $p -eq 'down') { Say "healthz ($when): server not running (connection refused)"; return $true }
  if ($p -is [int]) { Say "REFUSED ($when): $p player(s) connected. $outcome"; return $false }
  Say "REFUSED ($when): /healthz is $p. $outcome"
  return $false
}

Say ''
if ($text -ceq $raw) {
  Say 'run.cmd: already set, not rewritten'
} else {
  Change "keep the old start file as $Backup" { Copy-Item -LiteralPath $RunCmd -Destination $Backup -Force }
  # Rewritten in place, so the file keeps its permissions (administrators write, the service reads).
  Change "write the settings into $RunCmd (every other line unchanged)" { [IO.File]::WriteAllText($RunCmd, $text, (New-Object Text.ASCIIEncoding)) }
}

# ---------------------------------------------------------------- restart and check
if ($Dry) {
  Say "WOULD: check /healthz (nobody connected), restart the scheduled task $TaskName, and show its start-up line"
  exit 0
}
if (-not (Test-Players 'right before the restart' 'run.cmd IS changed, but the server still runs the old settings; run this script again when nobody plays (it finishes the restart).')) { exit 3 }
Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
Get-CimInstance Win32_Process -Filter "name='node.exe'" | Where-Object { $_.CommandLine -like '*boltyard*serve.mjs*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Start-Sleep 1
Start-ScheduledTask -TaskName $TaskName
Say "DONE:  restarted the scheduled task $TaskName"
$up = $false
for ($i = 0; $i -lt 20 -and -not $up; $i++) { Start-Sleep 1; $up = (Get-Players) -is [int] }
if ($up) { Say "check: $health/healthz answers" } else { Say "PROBLEM: the server does not answer on $health - see $logFile and logs\console.log; undo with the line at the top" }
if (Test-Path -LiteralPath $logFile) {
  Get-Content -LiteralPath $logFile -Tail 10 | Where-Object { $_ -match '\[boltyard\] (serving|WARNING)' } | ForEach-Object { Say "log: $($_ -replace 'join code \S+', 'join code ...')" }
}
