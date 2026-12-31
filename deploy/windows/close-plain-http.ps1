# BOLTYARD: close the old direct plain-HTTP address (issue #41). Run ONCE by the owner, as administrator.
#
# After this the game is reachable only over HTTPS/WSS through the Cloudflare Tunnel: the game
# server listens on 127.0.0.1 (the tunnel connects on this machine), accepts the game domain's
# https page only, and the Windows firewall no longer lets the game port in.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File close-plain-http.ps1 -WhatIf     # the plan, changes nothing
#   powershell -NoProfile -ExecutionPolicy Bypass -File close-plain-http.ps1             # do it
#   -Domain <name>        the game domain, e.g. game.example.com (default: the https:// origin
#                         already listed in ALLOWED_ORIGINS in run.cmd)
#   -RunCmd <path>        the server's start file (default C:\boltyard\run.cmd)
#   -FirewallRule <name>  the inbound rule for the game port (default boltyard-8080)
#   -TaskName <name>      the scheduled task that runs the server (default Boltyard)
#
# Changes ONLY:
#   1. run.cmd: HOST=127.0.0.1, ALLOWED_ORIGINS=https://<domain>, TRUST_PROXY=1 (kept or added).
#      The old file is kept next to it as run.cmd.before-https-only.bak. Other lines (the join
#      code among them) are copied unchanged and never printed.
#   2. Windows firewall: removes the inbound rule for the game port (-FirewallRule).
#   3. Restarts the game server (the Boltyard task) so the new settings apply, then checks it.
# It refuses while /healthz shows players connected (or cannot be read), so it never cuts off a
# match. Not touched: dist, dist-server, data, logs, cloudflared, sshd, accounts, other rules.
# The router and the Cloudflare dashboard cannot be changed from here: the steps are printed at
# the end. Non-interactive: safe to run over SSH with the administrator key.
#
# Undo (elevated):
#   Copy-Item C:\boltyard\run.cmd.before-https-only.bak C:\boltyard\run.cmd -Force
#   New-NetFirewallRule -Name boltyard-8080 -DisplayName boltyard-8080 -Direction Inbound -Protocol TCP -LocalPort 8080 -Action Allow
#   then restart the Boltyard task (see the end of this script's output) and re-add the router forward.
[CmdletBinding(SupportsShouldProcess = $true)]
param(
  [string]$Domain = '',
  [string]$RunCmd = 'C:\boltyard\run.cmd',
  [string]$FirewallRule = 'boltyard-8080',
  [string]$TaskName = 'Boltyard'
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 2

$Dry = [bool]$WhatIfPreference
$WhatIfPreference = $false   # every change below is gated by Change, not by -WhatIf on each cmdlet
$Backup = "$RunCmd.before-https-only.bak"

function Say([string]$m) { Write-Host $m }
function Change([string]$what, [scriptblock]$do) {
  if ($Dry) { Say "WOULD: $what"; return }
  & $do
  Say "DONE:  $what"
}

$id = [Security.Principal.WindowsIdentity]::GetCurrent()
$elevated = (New-Object Security.Principal.WindowsPrincipal $id).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
Say "close-plain-http: running as $($id.Name), elevated=$elevated$(if ($Dry) { ', DRY RUN (nothing will be changed)' })"
if (-not $elevated -and -not $Dry) {
  Say 'REFUSED: this must run as administrator (an elevated PowerShell on the PC, or over SSH with the'
  Say 'administrator key). Nothing was changed. Add -WhatIf to see the plan without elevation.'
  exit 1
}

# ---------------------------------------------------------------- read run.cmd (no changes yet)
if (-not (Test-Path -LiteralPath $RunCmd -PathType Leaf)) { Say "REFUSED: $RunCmd not found. Nothing was changed."; exit 1 }
$raw = [IO.File]::ReadAllText($RunCmd)
# The file is written back as ASCII; anything else (an accented join code, say) would be mangled.
if ($raw -match '[^\x00-\x7F]') { Say "REFUSED: $RunCmd has non-ASCII characters; edit the three settings by hand (README). Nothing was changed."; exit 1 }
$logFile = Join-Path (Split-Path -Parent $RunCmd) 'logs\server.log'
if ($raw.Contains("`r`n")) { $nl = "`r`n" } else { $nl = "`n" }
$lines = New-Object System.Collections.Generic.List[string]
foreach ($l in ($raw -split "`r?`n")) { $lines.Add($l) }
if ($lines.Count -gt 0 -and $lines[$lines.Count - 1] -eq '') { $lines.RemoveAt($lines.Count - 1); $endsWithNewline = $true } else { $endsWithNewline = $false }

function Find-Set([string]$name) {
  for ($i = 0; $i -lt $lines.Count; $i++) {
    if ($lines[$i] -match "^\s*set\s+`"?$name=") { return $i }
  }
  return -1
}
function Get-SetValue([string]$name) {
  $i = Find-Set $name
  if ($i -lt 0) { return $null }
  return ($lines[$i] -replace "^\s*set\s+`"?$name=", '' -replace '"\s*$', '').Trim()
}

$port = Get-SetValue 'PORT'
if (-not $port) { $port = '8080' }
if ($port -notmatch '^\d{1,5}$') { Say "REFUSED: PORT in $RunCmd is not a number. Nothing was changed."; exit 1 }
$oldHost = Get-SetValue 'HOST'
$oldOrigins = Get-SetValue 'ALLOWED_ORIGINS'
$oldTrust = Get-SetValue 'TRUST_PROXY'

# The game domain: the parameter, or the https:// origin run.cmd already lists.
if (-not $Domain -and $oldOrigins) {
  $https = @($oldOrigins.Split(',') | ForEach-Object { $_.Trim() } | Where-Object { $_ -match '^https://' })
  if ($https.Count -eq 1) { $Domain = $https[0] }
  elseif ($https.Count -gt 1) { Say "REFUSED: ALLOWED_ORIGINS lists more than one https:// origin; name the game domain with -Domain. Nothing was changed."; exit 1 }
}
$Domain = ($Domain -replace '^https?://', '' -replace '/+$', '').ToLowerInvariant()
if (-not $Domain) { Say "REFUSED: no game domain. Pass -Domain <name> (e.g. -Domain game.example.com). Nothing was changed."; exit 1 }
$label = '[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?'
if ($Domain -notmatch "^$label(\.$label)+$" -or $Domain -match '^[0-9.]+$') {
  Say "REFUSED: '$Domain' is not a domain name (an IP address has no certificate behind the tunnel). Nothing was changed."; exit 1
}
$origin = "https://$Domain"
$health = "http://127.0.0.1:$port"

Say ''
Say "game domain:   $origin"
Say "game port:     $port (on this machine only, after the change)"
Say "start file:    $RunCmd"

# ---------------------------------------------------------------- players gate
# Go ahead only when /healthz says nobody is connected, or the server is not running at all
# (connection refused). A timeout or an unreadable answer is doubt: refuse.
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
if (-not (Test-Players 'before' 'Try again later. Nothing was changed.')) {
  if (-not $Dry) { exit 3 }
  Say '(dry run: the plan follows anyway; a real run would stop here)'
}

# ---------------------------------------------------------------- 1. run.cmd
function Set-Line([string]$name, [string]$value, [string]$after) {
  $i = Find-Set $name
  $new = "set $name=$value"
  if ($i -ge 0) { $lines[$i] = $new; return }
  $j = Find-Set $after
  if ($j -lt 0) { $j = Find-Set 'PORT' }
  if ($j -lt 0) { $j = 0 }
  $lines.Insert($j + 1, $new)
}
Set-Line 'HOST' '127.0.0.1' 'PORT'
Set-Line 'ALLOWED_ORIGINS' $origin 'HOST'
Set-Line 'TRUST_PROXY' '1' 'ALLOWED_ORIGINS'
$text = ($lines -join $nl)
if ($endsWithNewline) { $text += $nl }

Say ''
Say 'run.cmd settings (old -> new):'
Say "  HOST            $(if ($null -eq $oldHost) { '(not set: 0.0.0.0)' } else { $oldHost }) -> 127.0.0.1"
Say "  ALLOWED_ORIGINS $(if ($null -eq $oldOrigins) { '(not set: same host)' } else { $oldOrigins }) -> $origin"
Say "  TRUST_PROXY     $(if ($null -eq $oldTrust) { '(not set)' } else { $oldTrust }) -> 1"
if ($text -ceq $raw) {
  Say 'run.cmd: already closed, not rewritten'
} else {
  Change "keep the old start file as $Backup" { Copy-Item -LiteralPath $RunCmd -Destination $Backup -Force }
  # Rewritten in place, so the file keeps its permissions (administrators write, the service reads).
  Change "write the three settings into $RunCmd (every other line unchanged)" { [IO.File]::WriteAllText($RunCmd, $text, (New-Object Text.ASCIIEncoding)) }
}

# ---------------------------------------------------------------- 2. firewall
Say ''
$rules = @(Get-NetFirewallRule -Name $FirewallRule -ErrorAction SilentlyContinue)
if ($rules.Count -eq 0) { $rules = @(Get-NetFirewallRule -DisplayName $FirewallRule -ErrorAction SilentlyContinue) }
if ($rules.Count -eq 0) {
  Say "firewall rule ${FirewallRule}: not present"
} else {
  foreach ($r in $rules) {
    $pf = $r | Get-NetFirewallPortFilter
    $rn = $r.Name
    Change "remove firewall rule $($r.DisplayName) (inbound $($pf.Protocol) $($pf.LocalPort), $($r.Action), profile $($r.Profile))" { Remove-NetFirewallRule -Name $rn }
  }
}
# Other inbound allow rules for the port are only reported: with HOST=127.0.0.1 nothing from
# outside reaches the server anyway, but they are worth a look.
$others = @(Get-NetFirewallPortFilter -Protocol TCP -ErrorAction SilentlyContinue | Where-Object { @($_.LocalPort) -contains $port } | Get-NetFirewallRule -ErrorAction SilentlyContinue |
  Where-Object { $_.Direction -eq 'Inbound' -and $_.Action -eq 'Allow' -and $_.Enabled -eq 'True' -and ($rules | ForEach-Object { $_.Name }) -notcontains $_.Name })
foreach ($o in $others) { Say "note: another inbound rule still allows TCP ${port}: $($o.DisplayName) (review it by hand)" }

# ---------------------------------------------------------------- 3. restart and check
Say ''
$lan = @(Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue | Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' } | ForEach-Object { $_.IPAddress })
function Test-Port([string]$address) {
  $c = New-Object Net.Sockets.TcpClient
  try {
    $a = $c.BeginConnect($address, [int]$port, $null, $null)
    if (-not $a.AsyncWaitHandle.WaitOne(1500)) { return $false }
    $c.EndConnect($a); return $true
  } catch { return $false } finally { $c.Close() }
}

if ($Dry) {
  Say "WOULD: check /healthz again, then restart the scheduled task $TaskName so the new settings apply"
  Say "WOULD: check $health/healthz answers, $(if ($lan.Count) { ($lan | ForEach-Object { "${_}:$port" }) -join ', ' } else { 'the network addresses' }) do not, and $origin/healthz (through the tunnel) is 200 and $origin/status is 404"
} else {
  if (-not (Test-Players 'right before the restart' 'run.cmd and the firewall ARE changed, but the server still runs the old settings; run this script again when nobody plays (it finishes the restart).')) { exit 3 }
  Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
  # A node that the task stop already ended is fine: do not let its "not found" stop the script here.
  Get-CimInstance Win32_Process -Filter "name='node.exe'" | Where-Object { $_.CommandLine -like '*boltyard*serve.mjs*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  Start-Sleep 1
  Start-ScheduledTask -TaskName $TaskName
  Say "DONE:  restarted the scheduled task $TaskName"
  $up = $false
  for ($i = 0; $i -lt 20 -and -not $up; $i++) { Start-Sleep 1; $up = (Get-Players) -is [int] }
  $problems = @()
  if ($up) { Say "check: $health/healthz answers" } else { $problems += "the server does not answer on $health" }
  foreach ($a in $lan) {
    if (Test-Port $a) { $problems += "${a}:$port still answers" } else { Say "check: ${a}:$port does not answer (direct address closed on this machine)" }
  }
  try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch { }
  try {
    $t = Invoke-WebRequest -UseBasicParsing -TimeoutSec 15 "$origin/healthz"
    Say "check: $origin/healthz through the tunnel: $($t.StatusCode)"
  } catch { $problems += "$origin/healthz through the tunnel failed: $($_.Exception.Message)" }
  try {
    $s = Invoke-WebRequest -UseBasicParsing -TimeoutSec 15 "$origin/status"
    $problems += "$origin/status answered $($s.StatusCode) (must be 404 from outside)"
  } catch [System.Net.WebException] {
    $code = $null
    if ($_.Exception.Response) { $code = [int]$_.Exception.Response.StatusCode }
    if ($code -eq 404) { Say "check: $origin/status is 404 from outside" } else { $problems += "$origin/status: $($_.Exception.Message)" }
  } catch {
    $problems += "$origin/status: $($_.Exception.Message)"
  }
  if (Test-Path -LiteralPath $logFile) { Get-Content -LiteralPath $logFile -Tail 8 | Where-Object { $_ -match '\[boltyard\] (serving|WARNING)' } | ForEach-Object { Say "log: $($_ -replace 'join code \S+', 'join code ...')" } }
  if ($problems.Count) {
    Say ''
    Say 'PROBLEMS:'
    foreach ($p in $problems) { Say "  - $p" }
    Say "If the tunnel cannot reach the server: in the Cloudflare dashboard set the tunnel route's service to"
    Say "http://127.0.0.1:$port (not localhost). To undo everything, see the Undo lines at the top of this script."
  }
}

# ---------------------------------------------------------------- what only the owner can do
Say ''
Say 'BY HAND, after this script (it cannot reach the router or the Cloudflare dashboard):'
Say "  1. Router: delete the port forward 'external TCP $port -> this PC'. Nothing else needs forwarding:"
Say '     the tunnel connects outwards. Keep UPnP off.'
Say "  2. Cloudflare dashboard, the zone of $Domain, SSL/TLS > Edge Certificates:"
Say '     - Always Use HTTPS: On.'
Say '     - HTTP Strict Transport Security (HSTS): enable with a short Max Age (1 day = 86400 s) first;'
Say '       Include subdomains Off, Preload Off, No-Sniff On. HSTS covers every proxied name in the zone,'
Say '       so first check nothing else in the zone still needs plain HTTP. Raise Max Age after a quiet week.'
Say '     - Minimum TLS Version: 1.2.'
Say "  3. Tunnel route (Networking > Tunnels > the tunnel > Published application routes): the service"
Say "     may stay http://localhost:$port; http://127.0.0.1:$port is the exact match for HOST=127.0.0.1."
Say "  4. From a phone on mobile data: http://<your public address>:$port must not load;"
Say "     $origin must load the game and join online."
if ($Dry) { Say ''; Say 'Dry run: nothing changed.' }
