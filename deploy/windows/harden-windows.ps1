# BOLTYARD host hardening for a Windows machine whose port 8080 is forwarded from the internet.
# Run once in an ADMIN PowerShell:   powershell -ExecutionPolicy Bypass -File C:\boltyard\harden-windows.ps1
# Add -CheckOnly to see what it would do without changing anything.
#
# It changes two things, both about remote administration (the game itself is not touched):
#   1. SSH accepts keys only (no password logins).
#   2. The SSH firewall rule only admits the home network (and Tailscale addresses).
# Undo: copy sshd_config.bak back over sshd_config and restart the sshd service;
#       Set-NetFirewallRule -Name OpenSSH-Server-In-TCP -RemoteAddress Any
param([switch]$CheckOnly)
$ErrorActionPreference = 'Stop'
$cfg = 'C:\ProgramData\ssh\sshd_config'
$keys = 'C:\ProgramData\ssh\administrators_authorized_keys'
$sshd = "$env:WINDIR\System32\OpenSSH\sshd.exe"

if (-not (Test-Path $keys) -or -not (Get-Content $keys | Where-Object { $_ -match '^(ssh-|ecdsa-)' })) {
  throw "No authorised key in $keys - turning passwords off would lock SSH. Nothing changed."
}

# Global options must come before the first Match block, so they go at the top.
$managed = '^\s*(PasswordAuthentication|KbdInteractiveAuthentication|PermitEmptyPasswords|PubkeyAuthentication)\s'
$new = @('PubkeyAuthentication yes', 'PasswordAuthentication no', 'KbdInteractiveAuthentication no', 'PermitEmptyPasswords no') +
  (Get-Content $cfg | Where-Object { $_ -notmatch $managed })
$candidate = Join-Path $env:TEMP 'sshd_config.boltyard-candidate'
$new | Set-Content $candidate -Encoding ascii
& $sshd -t -f $candidate
$valid = $LASTEXITCODE -eq 0
Remove-Item $candidate -Force
if (-not $valid) { throw 'The new sshd_config did not validate. Nothing changed.' }
"sshd_config: new settings validate (keys only, no passwords)"

$rule = Get-NetFirewallRule -Name OpenSSH-Server-In-TCP
"ssh firewall rule now: profile=$($rule.Profile) remote=$(($rule | Get-NetFirewallAddressFilter).RemoteAddress -join ',')"
if ($CheckOnly) { 'Check only: nothing changed.'; return }

Copy-Item $cfg "$cfg.bak" -Force
$new | Set-Content $cfg -Encoding ascii
Restart-Service sshd
Set-NetFirewallRule -Name OpenSSH-Server-In-TCP -RemoteAddress LocalSubnet, 100.64.0.0/10
$rule = Get-NetFirewallRule -Name OpenSSH-Server-In-TCP
"DONE. SSH: keys only. SSH firewall rule: profile=$($rule.Profile) remote=$(($rule | Get-NetFirewallAddressFilter).RemoteAddress -join ',')"
"sshd service: $((Get-Service sshd).Status)"
