# BOLTYARD: one-time setup of unattended deploys (run ONCE by the owner, as administrator).
#
# Gives ONE account (default: User) the standing right to run ONE fixed operation without a
# Windows permission prompt: "install the archive I dropped as the game server's build, safely".
# The operation is C:\boltyard-deploy\agent-deploy.ps1, run as SYSTEM by the on-demand
# scheduled task BoltyardDeploy. The account can drop a file into C:\boltyard-deploy\incoming
# and start the task; it cannot change the script, the task, or pass anything to them.
# See deploy/windows/README.md, "Unattended deploys".
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File setup-agent-deploy.ps1            # install / update
#   powershell -NoProfile -ExecutionPolicy Bypass -File setup-agent-deploy.ps1 -WhatIf    # print the plan only
#   powershell -NoProfile -ExecutionPolicy Bypass -File setup-agent-deploy.ps1 -Uninstall # remove it all
#   -Account <name>   the local account allowed to deploy (default User)
#   -Source <path>    agent-deploy.ps1 to install (default: the one next to this script)
#
# Changes ONLY: the folder C:\boltyard-deploy (and what is in it) and the scheduled task
# BoltyardDeploy (including its permission list). Not C:\boltyard, not the Boltyard task,
# not sshd, UAC, the firewall or any account. Running it again re-applies everything (this is
# also how a new agent-deploy.ps1 is installed). Non-interactive: safe to run over SSH.
[CmdletBinding(SupportsShouldProcess = $true)]
param(
  [string]$Account = 'User',
  [switch]$Uninstall,
  [string]$Source = ''
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 2

$Root = 'C:\boltyard-deploy'
$TaskName = 'BoltyardDeploy'
$Script = Join-Path $Root 'agent-deploy.ps1'
$PowerShellExe = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$TaskArgs = "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$Script`""
if (-not $Source) { $Source = Join-Path $PSScriptRoot 'agent-deploy.ps1' }
$Dry = [bool]$WhatIfPreference
$WhatIfPreference = $false   # every change below is gated by Change, not by -WhatIf on each cmdlet

$SidSystem = New-Object Security.Principal.SecurityIdentifier 'S-1-5-18'
$SidAdmins = New-Object Security.Principal.SecurityIdentifier 'S-1-5-32-544'

function Say([string]$m) { Write-Host $m }
function Change([string]$what, [scriptblock]$do) {
  if ($Dry) { Say "WOULD: $what"; return }
  & $do
  Say "DONE:  $what"
}

$id = [Security.Principal.WindowsIdentity]::GetCurrent()
$elevated = (New-Object Security.Principal.WindowsPrincipal $id).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
Say "setup-agent-deploy: running as $($id.Name), elevated=$elevated$(if ($Dry) { ', DRY RUN (nothing will be changed)' })"
if (-not $elevated -and -not $Dry) {
  Say 'REFUSED: this must run as administrator (an elevated PowerShell on the PC, or over SSH with the'
  Say 'administrator key). Nothing was changed. Add -WhatIf to see the plan without elevation.'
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
  if (Test-Path -LiteralPath $Root) {
    # rmdir /s does not follow junctions (Remove-Item -Recurse in PowerShell 5.1 can)
    Change "delete folder $Root and everything in it" {
      & "$env:SystemRoot\System32\cmd.exe" /d /c rmdir /s /q "$Root"
      if (Test-Path -LiteralPath $Root) { throw "$Root could not be removed completely" }
    }
  } else { Say "folder $Root : not present" }
  Say $(if ($Dry) { 'Dry run: nothing changed.' } else { 'Uninstalled. C:\boltyard and the Boltyard task were not touched.' })
  exit 0
}

# ---------------------------------------------------------------- checks (no changes yet)
try {
  $sid = (New-Object Security.Principal.NTAccount $Account).Translate([Security.Principal.SecurityIdentifier])
} catch { Say "REFUSED: account '$Account' not found. Nothing was changed."; exit 1 }
$local = Get-LocalUser -SID $sid -ErrorAction SilentlyContinue
if (-not $local) { Say "REFUSED: '$Account' ($sid) is not a local user account (groups and service accounts are not accepted). Nothing was changed."; exit 1 }
Say "deploying account: $($local.Name) = $sid"

if (-not (Test-Path -LiteralPath $Source -PathType Leaf)) { Say "REFUSED: $Source not found. Nothing was changed."; exit 1 }
$tokens = $null; $errs = $null
[void][System.Management.Automation.Language.Parser]::ParseFile((Resolve-Path -LiteralPath $Source).Path, [ref]$tokens, [ref]$errs)
if ($errs.Count -gt 0) { Say "REFUSED: $Source has syntax errors ($($errs[0].Message)). Nothing was changed."; exit 1 }
$srcHash = (Get-FileHash -LiteralPath $Source -Algorithm SHA256).Hash.ToLowerInvariant()
Say "script to install: $Source (sha256 $srcHash)"

# Anyone may create folders in C:\ ; a folder made by someone else would stay theirs (and its
# owner can always rewrite its permissions). So an existing C:\boltyard-deploy must be owned by
# Administrators or SYSTEM and must not be a link.
if (Test-Path -LiteralPath $Root) {
  $item = Get-Item -LiteralPath $Root -Force
  if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { Say "REFUSED: $Root is a link/junction. Remove it by hand and run again. Nothing was changed."; exit 1 }
  $owner = (Get-Acl -LiteralPath $Root).GetOwner([Security.Principal.SecurityIdentifier])
  if ($owner -ne $SidAdmins -and $owner -ne $SidSystem) {
    Say "REFUSED: $Root already exists and is owned by $($owner.Translate([Security.Principal.NTAccount])), not Administrators."
    Say "Someone else created it; inspect and delete it by hand, then run again. Nothing was changed."
    exit 1
  }
  foreach ($sub in 'incoming', 'log', 'staging') {
    $p = Join-Path $Root $sub
    if ((Test-Path -LiteralPath $p) -and ((Get-Item -LiteralPath $p -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
      Say "REFUSED: $p is a link/junction. Remove it by hand and run again. Nothing was changed."; exit 1
    }
  }
}

# ---------------------------------------------------------------- permissions
$IF_None = [Security.AccessControl.InheritanceFlags]::None
$IF_Obj = [Security.AccessControl.InheritanceFlags]::ObjectInherit
$IF_Both = [Security.AccessControl.InheritanceFlags]'ContainerInherit, ObjectInherit'
$PF_None = [Security.AccessControl.PropagationFlags]::None
$PF_NoProp = [Security.AccessControl.PropagationFlags]::NoPropagateInherit
$PF_InhOnly = [Security.AccessControl.PropagationFlags]::InheritOnly
$R = [Security.AccessControl.FileSystemRights]

function Rule($who, $rights, $inherit, $prop) {
  New-Object Security.AccessControl.FileSystemAccessRule($who, $rights, $inherit, $prop, [Security.AccessControl.AccessControlType]::Allow)
}

# Exact permission lists (inheritance from C:\ cut off; owner Administrators).
$Acls = [ordered]@{
  $Root = @(
    (Rule $SidSystem $R::FullControl $IF_Both $PF_None),
    (Rule $SidAdmins $R::FullControl $IF_Both $PF_None),
    # the account may list the folder and read agent-deploy.ps1 (to compare its hash), nothing below
    (Rule $sid $R::ReadAndExecute $IF_Obj $PF_NoProp)
  )
  (Join-Path $Root 'incoming') = @(
    (Rule $SidSystem $R::FullControl $IF_Both $PF_None),
    (Rule $SidAdmins $R::FullControl $IF_Both $PF_None),
    # the folder: list it and create files in it (no sub-folders, cannot delete or rename it)
    (Rule $sid ([Security.AccessControl.FileSystemRights]'ReadAndExecute, CreateFiles') $IF_None $PF_None),
    # files in it: write, rename, delete (its own drops)
    (Rule $sid $R::Modify $IF_Obj $PF_InhOnly)
  )
  (Join-Path $Root 'log') = @(
    (Rule $SidSystem $R::FullControl $IF_Both $PF_None),
    (Rule $SidAdmins $R::FullControl $IF_Both $PF_None),
    (Rule $sid $R::ReadAndExecute $IF_Both $PF_None)
  )
  (Join-Path $Root 'staging') = @(
    (Rule $SidSystem $R::FullControl $IF_Both $PF_None),
    (Rule $SidAdmins $R::FullControl $IF_Both $PF_None)
  )
}

function Set-ExactAcl([string]$path, $rules) {
  $sec = New-Object Security.AccessControl.DirectorySecurity
  $sec.SetOwner($SidAdmins)
  $sec.SetAccessRuleProtection($true, $false)
  foreach ($r in $rules) { $sec.AddAccessRule($r) }
  [IO.Directory]::SetAccessControl($path, $sec)
}

function Describe($rules) {
  ($rules | ForEach-Object {
    $n = try { $_.IdentityReference.Translate([Security.Principal.NTAccount]).Value } catch { $_.IdentityReference.Value }
    "$n=$($_.FileSystemRights)[$($_.InheritanceFlags)/$($_.PropagationFlags)]"
  }) -join '; '
}

foreach ($path in $Acls.Keys) {
  $rules = $Acls[$path]
  if (-not (Test-Path -LiteralPath $path)) {
    Change "create folder $path" { New-Item -ItemType Directory -Path $path | Out-Null }
  }
  Change "set permissions of $path (owner Administrators, not inherited): $(Describe $rules)" { Set-ExactAcl $path $rules }
}

# ---------------------------------------------------------------- the script
Change "copy $Source -> $Script (permissions inherited from ${Root}: SYSTEM/Administrators full, $($local.Name) read)" {
  Copy-Item -LiteralPath $Source -Destination $Script -Force
  & "$env:SystemRoot\System32\icacls.exe" $Script /reset /Q | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "icacls /reset $Script failed" }
  & "$env:SystemRoot\System32\icacls.exe" $Script /setowner '*S-1-5-32-544' /Q | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "icacls /setowner $Script failed" }
  $h = (Get-FileHash -LiteralPath $Script -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($h -ne $srcHash) { throw "installed script hash $h differs from the source $srcHash" }
}

# ---------------------------------------------------------------- the task
Change "register scheduled task $TaskName (no triggers = on demand only; runs as SYSTEM, highest; action: $PowerShellExe $TaskArgs; one instance at a time, a second start is ignored; stopped after 15 min)" {
  $action = New-ScheduledTaskAction -Execute $PowerShellExe -Argument $TaskArgs -WorkingDirectory $Root
  $principal = New-ScheduledTaskPrincipal -UserId 'NT AUTHORITY\SYSTEM' -LogonType ServiceAccount -RunLevel Highest
  $settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 15) `
    -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
  Register-ScheduledTask -TaskName $TaskName -TaskPath '\' -Action $action -Principal $principal -Settings $settings `
    -Description 'BOLTYARD: install C:\boltyard-deploy\incoming\boltyard-build.tgz as the game server build (setup-agent-deploy.ps1). Result: C:\boltyard-deploy\log\status.json' `
    -Force | Out-Null
}

# The task's own permission list: one entry letting the account read and run the task (generic
# read + execute = 0x1200a9). A non-elevated session of an Administrators member is refused by
# default because that group is "deny only" in its token. The action takes no arguments, so
# running the task cannot change what it does.
$Ace = "(A;;GRGX;;;$($sid.Value))"
Change "add ONE entry $Ace to the permission list of task $TaskName (read + run for $($local.Name); any older entry for that account is replaced)" {
  $svc = New-Object -ComObject Schedule.Service
  $svc.Connect()
  $task = $svc.GetFolder('\').GetTask($TaskName)
  $before = $task.GetSecurityDescriptor(4)   # 4 = DACL
  Say "       task permissions before: $before"
  $clean = [regex]::Replace($before, '\([^()]*;;;' + [regex]::Escape($sid.Value) + '\)', '')
  $task.SetSecurityDescriptor($clean + $Ace, 0)
  $after = $svc.GetFolder('\').GetTask($TaskName).GetSecurityDescriptor(4)
  Say "       task permissions after:  $after"
  if ($after -notmatch ('\(A;;(GRGX|0x1200a9|FRFX);;;' + [regex]::Escape($sid.Value) + '\)')) { throw 'the new task permission entry is not there after setting it' }
}

# ---------------------------------------------------------------- summary
if ($Dry) {
  if (-not $elevated) { Say 'note: not elevated, so the existing task (if any) could not be read; the plan above is what a real run does.' }
  Say 'Dry run: nothing changed.'
  exit 0
}
$t = Get-TaskOrNull
Say ''
Say "Installed. Task $TaskName : state=$($t.State), runs as $($t.Principal.UserId), action=$($t.Actions[0].Execute) $($t.Actions[0].Arguments)"
Say "Script $Script sha256 $srcHash (compare with: git show <commit>:deploy/windows/agent-deploy.ps1 | sha256sum, line endings permitting)"
Say 'Not touched: C:\boltyard, the Boltyard task, sshd, UAC, the firewall, accounts.'
Say "Check from a NON-elevated shell as $($local.Name):  schtasks /query /tn $TaskName   (must list the task, not 'Access is denied')"
