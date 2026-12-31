# BOLTYARD: update the game server WITHOUT cutting a match (issue #50). Run as administrator.
#
# Asks the running server to drain, waits until its last match is over and nobody is connected,
# then runs the update script, then calls the drain off. While it drains, the server opens no
# new rooms (players see "Server updating - back in a few minutes"), closes lobbies that have
# not started, lets running matches play to their end, and then lets the players still looking
# at the room list go - so the update script, which refuses while anyone is connected, goes ahead.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File drain-update.ps1 -Zip boltyard-abc1234.zip -WhatIf   # the plan; changes nothing
#   powershell -NoProfile -ExecutionPolicy Bypass -File drain-update.ps1 -Zip boltyard-abc1234.zip           # drain, update, done
#   -Zip <file>            passed on to the update script as -Zip <file> (leave out for one without -Zip)
#   -UpdateScript <path>   what updates the server once it is empty
#                          (default C:\boltyard\update\update-boltyard.ps1; deploy\windows\redeploy.ps1 works too)
#   -DataDir <path>        the server's DATA_DIR, where the drain request is written (default C:\boltyard\data)
#   -HealthUrl <url>       the server's /healthz (default http://127.0.0.1:8080/healthz)
#   -TimeoutMinutes <n>    give up after this long and open the server again (default 20)
#   -PollSeconds <n>       how often to look (default 5)
#
# How it asks: it writes DATA_DIR\drain and touches it every few seconds while it waits. The
# server (server/drainFlag.ts) drains while that file was touched after the server started and
# within the last 5 minutes, so a file left behind never drains the NEW server, and if this
# script is stopped the old server opens again by itself within 5 minutes. Only administrators
# (and the server) can write DATA_DIR. The file is deleted at the end, whatever happened.
#
# Exit codes: 0 updated (or the update script's own code), 1 refused (not elevated / bad
# arguments), 3 not updated: the server did not drain in time (it is open again), or it runs a
# build without drain support and has players. The FIRST deploy of a build with drain support
# is still made the old way (wait until /healthz shows no clients): the build running before it
# cannot drain. -WhatIf only reads /healthz (a GET) and prints what it would do.
[CmdletBinding(SupportsShouldProcess = $true)]
param(
  [string]$Zip = '',
  [string]$UpdateScript = 'C:\boltyard\update\update-boltyard.ps1',
  [string]$DataDir = 'C:\boltyard\data',
  [string]$HealthUrl = 'http://127.0.0.1:8080/healthz',
  [double]$TimeoutMinutes = 20,
  [int]$PollSeconds = 5
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 2

$Dry = [bool]$WhatIfPreference
$WhatIfPreference = $false   # every change below is gated by Change, not by -WhatIf on each cmdlet
function Say([string]$m) { Write-Host "$(Get-Date -Format 'HH:mm:ss') $m" }
function Change([string]$what, [scriptblock]$do) {
  if ($Dry) { Say "WOULD: $what"; return }
  & $do
}

# /healthz as an object, or $null when the server does not answer (stopped, starting, 503 while stopping).
function Get-Health {
  try {
    return (Invoke-WebRequest -UseBasicParsing -TimeoutSec 5 -Uri $HealthUrl).Content | ConvertFrom-Json
  } catch {
    return $null
  }
}
function Has([object]$o, [string]$name) { return $null -ne $o -and $null -ne $o.PSObject.Properties[$name] }
# Is the server draining? False for a server that does not answer or runs a build without drain support.
function Test-Draining([object]$h) { return (Has $h 'draining') -and [bool]$h.draining }
function Describe([object]$h) {
  if ($null -eq $h) { return 'server not answering' }
  $d = if (Test-Draining $h) { 'draining' } else { 'open' }
  return "$d, $($h.rooms) room(s), $($h.clients) client(s)"
}
function Touch-Flag { [IO.File]::WriteAllText($Flag, "drain requested by drain-update.ps1, last touched $(Get-Date -Format o)`r`n") }
function Remove-Flag {
  Change "call the drain off: delete $Flag" {
    if (Test-Path -LiteralPath $Flag) { Remove-Item -LiteralPath $Flag -Force }
  }
}

# ---------------------------------------------------------------- checks (nothing changed yet)
$id = [Security.Principal.WindowsIdentity]::GetCurrent()
$elevated = (New-Object Security.Principal.WindowsPrincipal $id).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
Say "drain-update: running as $($id.Name), elevated=$elevated$(if ($Dry) { ', DRY RUN (nothing will be changed)' })"
if (-not $elevated -and -not $Dry) { Say 'REFUSED: run this as administrator (it writes DATA_DIR and the update stops the server). Add -WhatIf for the plan.'; exit 1 }
# The server lets a drain request lapse after 5 minutes without a touch: poll well inside that.
if ($TimeoutMinutes -le 0 -or $PollSeconds -lt 1 -or $PollSeconds -gt 60) { Say 'REFUSED: -TimeoutMinutes must be above 0 and -PollSeconds from 1 to 60.'; exit 1 }
if (-not (Test-Path -LiteralPath $UpdateScript -PathType Leaf)) { Say "REFUSED: update script $UpdateScript not found. Nothing was changed."; exit 1 }
if ($Zip) {
  # Refuse a typo now, not after a 6-minute drain: the update script finds the file next to
  # the current folder or next to itself.
  $near = Join-Path (Split-Path -Parent $UpdateScript) $Zip
  if (-not (Test-Path -LiteralPath $Zip -PathType Leaf) -and -not (Test-Path -LiteralPath $near -PathType Leaf)) { Say "REFUSED: $Zip not found (here or next to $UpdateScript). Nothing was changed."; exit 1 }
}
if (-not (Test-Path -LiteralPath $DataDir -PathType Container)) { Say "REFUSED: DATA_DIR $DataDir not found. Nothing was changed."; exit 1 }
# A full path: .NET file calls resolve a relative one against the process folder, not this shell's.
$Flag = Join-Path (Resolve-Path -LiteralPath $DataDir).ProviderPath 'drain'

$updateArgs = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $UpdateScript)
if ($Zip) { $updateArgs += @('-Zip', $Zip) }

function Run-Update {
  $code = 0
  Change "run powershell.exe $($updateArgs -join ' ')" {
    Say "updating: $UpdateScript$(if ($Zip) { " -Zip $Zip" })"
    # Out-Host: its output is shown, not returned as this function's result.
    & powershell.exe @updateArgs | Out-Host
    $script:updateCode = $LASTEXITCODE
  }
  if (-not $Dry) { $code = $script:updateCode; Say "update script finished with exit code $code" }
  return $code
}

# ---------------------------------------------------------------- what the server says now
$h = Get-Health
Say "server: $(Describe $h) ($HealthUrl)"
if ($null -eq $h) {
  Say 'nothing to drain: the server does not answer. Updating straight away.'
  exit (Run-Update)
}
if (-not (Has $h 'draining')) {
  if ($h.clients -eq 0) { Say 'this build cannot drain, but nobody is connected. Updating straight away.'; exit (Run-Update) }
  Say "NOT UPDATED: the running build cannot drain (an older build) and $($h.clients) client(s) are connected. Try again when /healthz shows no clients."
  exit 3
}

# ---------------------------------------------------------------- drain, update, call it off
$exitCode = 3
try {
  Change "ask the server to drain: write $Flag and touch it every $PollSeconds s" { Touch-Flag }
  $started = Get-Date
  $deadline = $started.AddMinutes($TimeoutMinutes)
  $last = ''
  $warned = $false
  $drained = $false
  while ($true) {
    if (-not $Dry) { Touch-Flag }
    $h = Get-Health
    $now = Get-Date
    $line = Describe $h
    if ($line -ne $last) { Say "server: $line"; $last = $line }
    if ((Test-Draining $h) -and $h.rooms -eq 0 -and $h.clients -eq 0) { $drained = $true; break }
    # A dry run asks for nothing, so the server will not drain: one look is the whole plan.
    if ($Dry) { break }
    if (-not $warned -and $null -ne $h -and -not (Test-Draining $h) -and ($now - $started).TotalSeconds -gt 15) {
      Say "WARNING: the server has not started draining after 15 s. Can its account read $Flag (DATA_DIR in run.cmd, Node's --allow-fs-read)?"
      $warned = $true
    }
    if ($now -gt $deadline) { break }
    Start-Sleep -Seconds $PollSeconds
  }
  $took = (Get-Date) - $started
  $tookText = '{0}:{1:00}' -f [int][Math]::Floor($took.TotalMinutes), $took.Seconds
  if ($Dry -and -not $drained) {
    Say "WOULD: keep touching $Flag and wait (up to $TimeoutMinutes min) until /healthz shows draining with 0 rooms and 0 clients, then run the update"
    $exitCode = 0
  } elseif (-not $drained) {
    Say "NOT UPDATED: still $(Describe $h) after $tookText (limit $TimeoutMinutes min). The drain is called off and the server takes players again."
    $exitCode = 3
  } else {
    Say "drained in ${tookText}: no matches left, nobody connected."
    $exitCode = Run-Update
  }
} finally {
  # Also on Ctrl+C. A NEW server ignores the file anyway (touched before it started).
  Remove-Flag
}
exit $exitCode
