# BOLTYARD: install the watchdog (issue #52). Run by the OWNER, as administrator, once (and again to re-apply).
#
# Adds a scheduled task that checks the game server every minute and writes an alert line to
# C:\boltyard\logs\watchdog.log when it is down (2 failed checks in a row), slow (event-loop delay,
# room ticks or heap over their limits for 3 checks) or its /metrics cannot be read, again every
# hour while that lasts, and once when it is over. Optionally (set in C:\boltyard\watchdog.cmd, off
# by default) it also posts those lines to a Discord webhook and checks the game domain through
# the tunnel. The check itself is C:\boltyard\dist-server\watchdog.mjs, shipped with every build.
# See deploy/windows/README.md, "Is it healthy?".
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File install-watchdog.ps1 -WhatIf     # the plan; changes nothing
#   powershell -NoProfile -ExecutionPolicy Bypass -File install-watchdog.ps1             # install / re-apply
#   powershell -NoProfile -ExecutionPolicy Bypass -File install-watchdog.ps1 -Uninstall  # remove the task
#   -Root <path>          the server folder (default C:\boltyard)
#   -EveryMinutes <n>     how often it checks (default 1; an outage is alerted within about 2-3 minutes)
#   -Source <path>        watchdog.cmd.example to start from (default: the one next to this script)
#
# Changes ONLY: C:\boltyard\watchdog.cmd (created from the example if missing, never overwritten:
# your settings stay; its permissions are set to Administrators + SYSTEM full, LOCAL SERVICE read,
# because it may hold the webhook address) and the scheduled task \BoltyardWatchdog (runs
# watchdog.cmd as NT AUTHORITY\LOCAL SERVICE every -EveryMinutes, a second start while one runs is
# ignored, stopped after 2 minutes). Not the Boltyard task, not run.cmd, not data\, not the
# firewall or any account. The watchdog writes only in logs\ (watchdog.log, watchdog-state.json,
# watchdog-errors.log), where LOCAL SERVICE already has modify rights.
# Undo: -Uninstall (removes the task; watchdog.cmd and the logs stay, delete them by hand).
[CmdletBinding(SupportsShouldProcess = $true)]
param(
  [switch]$Uninstall,
  [string]$Root = 'C:\boltyard',
  [ValidateRange(1, 60)][int]$EveryMinutes = 1,
  [string]$Source = ''
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 2

$TaskName = 'BoltyardWatchdog'
$Cmd = Join-Path $Root 'watchdog.cmd'
$Bundle = Join-Path $Root 'dist-server\watchdog.mjs'
$Logs = Join-Path $Root 'logs'
$CmdExe = Join-Path $env:SystemRoot 'System32\cmd.exe'
if (-not $Source) { $Source = Join-Path $PSScriptRoot 'watchdog.cmd.example' }
$Dry = [bool]$WhatIfPreference
$WhatIfPreference = $false   # every change below is gated by Change, not by -WhatIf on each cmdlet

function Say([string]$m) { Write-Host $m }
function Change([string]$what, [scriptblock]$do) {
  if ($Dry) { Say "WOULD: $what"; return }
  & $do
  Say "DONE:  $what"
}

$id = [Security.Principal.WindowsIdentity]::GetCurrent()
$elevated = (New-Object Security.Principal.WindowsPrincipal $id).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
Say "install-watchdog: running as $($id.Name), elevated=$elevated$(if ($Dry) { ', DRY RUN (nothing will be changed)' })"
if (-not $elevated -and -not $Dry) {
  Say 'REFUSED: this must run as administrator (an elevated PowerShell on the PC). Nothing was changed.'
  Say 'Add -WhatIf to see the plan without elevation.'
  exit 1
}

function Get-TaskOrNull {
  try { return Get-ScheduledTask -TaskName $TaskName -ErrorAction Stop } catch { return $null }
}

# ---------------------------------------------------------------- uninstall
if ($Uninstall) {
  if ($elevated) { $t = Get-TaskOrNull } else { $t = $null; Say 'note: cannot read scheduled tasks without elevation; assuming the task may exist' }
  if ($t -or -not $elevated) { Change "remove scheduled task $TaskName" { Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false } }
  else { Say "scheduled task ${TaskName}: not present" }
  Say "kept: $Cmd and the watchdog files in $Logs (delete them by hand if you want them gone)"
  if ($Dry) { Say 'Dry run: nothing changed.' }
  exit 0
}

# ---------------------------------------------------------------- checks (no changes yet)
$problems = @()
if (-not (Test-Path -LiteralPath $Bundle -PathType Leaf)) { $problems += "$Bundle is missing: deploy a build that has the watchdog (issue #52) first" }
if (-not (Test-Path -LiteralPath $Logs -PathType Container)) { $problems += "$Logs is missing: the server's LOG_DIR (see README, 'Privacy notice') must exist first" }
if (-not (Test-Path -LiteralPath $Cmd -PathType Leaf) -and -not (Test-Path -LiteralPath $Source -PathType Leaf)) { $problems += "no $Cmd and no example to start from at $Source" }
if ($problems.Count) {
  foreach ($p in $problems) { Say "$(if ($Dry) { 'WOULD REFUSE' } else { 'REFUSED' }): $p" }
  if (-not $Dry) { Say 'Nothing was changed.'; exit 1 }
}

# ---------------------------------------------------------------- watchdog.cmd
if (Test-Path -LiteralPath $Cmd -PathType Leaf) {
  Say "kept: $Cmd (your settings stay; compare it with $Source after an update of the example)"
} else {
  # The example names C:\boltyard; another -Root gets its own paths.
  Change "create $Cmd from $Source with the paths under $Root (edit it there: ALERT_WEBHOOK_URL, WATCHDOG_PUBLIC_URL, limits)" {
    $text = [IO.File]::ReadAllText($Source).Replace('C:\boltyard', $Root.TrimEnd('\'))
    [IO.File]::WriteAllText($Cmd, $text, (New-Object Text.ASCIIEncoding))
  }
}
# It may hold the webhook address: Administrators + SYSTEM full, LOCAL SERVICE read, nothing inherited.
Change "set the permissions of ${Cmd}: Administrators and SYSTEM full control, LOCAL SERVICE read, inheritance removed" {
  & icacls $Cmd /inheritance:r /grant:r '*S-1-5-32-544:(F)' '*S-1-5-18:(F)' '*S-1-5-19:(RX)' | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "icacls failed on $Cmd" }
}

# ---------------------------------------------------------------- the task
$existing = if ($elevated) { Get-TaskOrNull } else { $null }
if ($existing) { Change "replace the existing scheduled task $TaskName" { Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false } }
Change "register scheduled task \$TaskName : every $EveryMinutes min from a minute from now, indefinitely; runs `"$CmdExe /d /c $Cmd`" as NT AUTHORITY\LOCAL SERVICE; a second start while one runs is ignored; stopped after 2 min" {
  $action = New-ScheduledTaskAction -Execute $CmdExe -Argument "/d /c `"$Cmd`"" -WorkingDirectory $Root
  # No -RepetitionDuration: on Windows 10 / 11 the repetition then lasts indefinitely (checked below).
  $trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes $EveryMinutes)
  $principal = New-ScheduledTaskPrincipal -UserId 'NT AUTHORITY\LOCAL SERVICE' -LogonType ServiceAccount
  $settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 2) -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
  Register-ScheduledTask -TaskName $TaskName -TaskPath '\' -Action $action -Trigger $trigger -Principal $principal -Settings $settings `
    -Description 'BOLTYARD watchdog (issue #52): checks the game server on 127.0.0.1 and writes alerts to logs\watchdog.log' | Out-Null
}

if ($Dry) {
  Say 'WOULD: start the task once now and show its result'
  Say 'Dry run: nothing changed.'
  exit 0
}

# ---------------------------------------------------------------- check
$t = Get-TaskOrNull
$rep = $t.Triggers[0].Repetition
Say "task $TaskName : state=$($t.State), runs as $($t.Principal.UserId), every $($rep.Interval), for $(if ($rep.Duration) { $rep.Duration } else { 'indefinitely' })"
if ($rep.Duration) { Say "WARNING: the repetition ends after $($rep.Duration); set it to Indefinitely in Task Scheduler (Triggers > Edit > for a duration of: Indefinitely)" }
$state = Join-Path $Logs 'watchdog-state.json'
$before = if (Test-Path -LiteralPath $state) { (Get-Item -LiteralPath $state).LastWriteTimeUtc } else { [datetime]::MinValue }
Start-ScheduledTask -TaskName $TaskName
# 267009 = running, 267011 = not run yet: wait (at most 30 s) for the run to finish.
$deadline = (Get-Date).AddSeconds(30)
do { Start-Sleep -Seconds 1; $info = Get-ScheduledTaskInfo -TaskName $TaskName } while ((Get-Date) -lt $deadline -and ($info.LastTaskResult -eq 267009 -or $info.LastTaskResult -eq 267011 -or (Get-ScheduledTask -TaskName $TaskName).State -eq 'Running'))
$after = if (Test-Path -LiteralPath $state) { (Get-Item -LiteralPath $state).LastWriteTimeUtc } else { [datetime]::MinValue }
Say "first run: result $($info.LastTaskResult) (0 = ok); state file $(if ($after -gt $before) { 'written' } else { 'NOT written - see logs\watchdog-errors.log' })"
Say "Installed. Alerts: $Logs\watchdog.log. Settings: $Cmd. Remove: install-watchdog.ps1 -Uninstall"
