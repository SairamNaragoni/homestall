# Installs or updates HomeStall on Windows 10 and 11. Safe to run again: your apps, people and files are kept.
#   powershell -ExecutionPolicy Bypass -c "irm https://raw.githubusercontent.com/SairamNaragoni/homestall/main/install.ps1 | iex"
# or, from a copy of the repo, double-click "Install HomeStall.cmd".
param([switch]$Check)
$ErrorActionPreference = 'Stop'
# Run from a copy of the repo, build that copy. Run from the web, Docker fetches the repo itself.
if ($PSScriptRoot) { Set-Location $PSScriptRoot; $From = '.' } else { $From = 'https://github.com/SairamNaragoni/homestall.git#main' }
$Port = if ($env:HOMESTALL_PORT) { [int]$env:HOMESTALL_PORT } else { 4700 }
$Ports = if ($env:HOMESTALL_PORTS) { [int]$env:HOMESTALL_PORTS } else { 20 }

function Stop-Here($Text) { Write-Host "`n$Text" -ForegroundColor Yellow; exit 1 }
function Update-Path {
  $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User') + ";$env:USERPROFILE\.rd\bin;$env:LOCALAPPDATA\Programs\Rancher Desktop\resources\resources\win32\bin;$env:ProgramFiles\Rancher Desktop\resources\resources\win32\bin"
}
# Windows PowerShell turns anything a program prints as a warning into an error, so run Docker with that switched off
function Invoke-Docker {
  $old = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  try { $script:Out = & docker @args 2>&1 | ForEach-Object { "$_" }; return $LASTEXITCODE -eq 0 } catch { return $false } finally { $ErrorActionPreference = $old }
}
function Test-Docker { return [bool](Get-Command docker -ErrorAction SilentlyContinue) -and (Invoke-Docker info) }

# 1. Docker
Update-Path
Write-Host 'Checking Docker...'
if (-not (Test-Docker)) {
  if ($Check) { Stop-Here 'Not ready: Docker is missing or not running. Run this again without -Check to set it up.' }
  if (-not (Get-Command rdctl -ErrorAction SilentlyContinue)) {
    if (-not (Get-Command winget -ErrorAction SilentlyContinue)) { Stop-Here "HomeStall needs Rancher Desktop, which is free and open source.`nDownload it from https://rancherdesktop.io, open it once, choose `"dockerd (moby)`", then run this again." }
    $answer = Read-Host 'HomeStall needs Rancher Desktop (free, open source) to run apps. Install it now? [y/N]'
    if ($answer -notmatch '^(y|yes)$') { Stop-Here 'Nothing was changed.' }
    & wsl.exe --status *> $null
    if ($LASTEXITCODE -ne 0) {
      Write-Host 'Turning on the Windows Subsystem for Linux. Windows will ask for permission.'
      Start-Process wsl.exe -ArgumentList '--install', '--no-distribution' -Verb RunAs -Wait
      & wsl.exe --status *> $null
      if ($LASTEXITCODE -ne 0) { Stop-Here 'Please restart the computer, then run this installer again.' }
    }
    & winget install --exact --id SUSE.RancherDesktop --source winget
    Update-Path
    if (-not (Get-Command rdctl -ErrorAction SilentlyContinue)) { Stop-Here 'Rancher Desktop was not installed. Install it from https://rancherdesktop.io, then run this again.' }
  }
  Write-Host 'Starting Rancher Desktop. The first start can take a few minutes...'
  & rdctl start --container-engine.name=moby --kubernetes.enabled=false
  for ($i = 0; -not (Test-Docker); $i++) {
    if ($i -gt 100) { Stop-Here 'Docker did not start in time. Open Rancher Desktop, wait until it is running, then run this again.' }
    Start-Sleep 3
  }
}

# 2. New enough to cut apps off from the internet
if (-not (Invoke-Docker version --format '{{.Server.Version}}')) { Stop-Here 'Docker did not answer. Please try again.' }
$Version = "$($Out | Select-Object -Last 1)".Trim()
if ([int]($Version -split '\.')[0] -lt 28) { Stop-Here "Docker $Version is too old. HomeStall needs version 28 or newer to keep apps off the internet.`nUpdate it, then run this again." }
Write-Host "Docker $Version is ready."

# 3. This computer's address on the home network
$Route = Get-NetRoute -DestinationPrefix '0.0.0.0/0' -ErrorAction SilentlyContinue | Sort-Object { $_.RouteMetric + $_.InterfaceMetric } | Select-Object -First 1
$Ip = ''
if ($Route) { $Ip = (Get-NetIPAddress -InterfaceIndex $Route.InterfaceIndex -AddressFamily IPv4 -ErrorAction SilentlyContinue | Select-Object -First 1).IPAddress }
if (-not $Ip) { Write-Host 'No home network found. HomeStall will only open on this computer until you run this again.' }

$Installed = Invoke-Docker container inspect -f '{{range .Config.Env}}{{println .}}{{end}}' homestall
if ($Installed) {
  # Keep the ports chosen last time: phones have them saved
  foreach ($Line in $Out) {
    if ($Line -match '^HOMESTALL_PORT=(\d+)' -and -not $env:HOMESTALL_PORT) { $Port = [int]$Matches[1] }
    if ($Line -match '^HOMESTALL_PORTS=(\d+)' -and -not $env:HOMESTALL_PORTS) { $Ports = [int]$Matches[1] }
  }
}
$Last = $Port + $Ports - 1
if (-not $Installed -and (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue)) { Stop-Here "Port $Port is already used by another program." }
if ($Check) { Write-Host 'This computer is ready for HomeStall.'; exit 0 }

# 4. Build first, so a failed build never touches a working HomeStall
Write-Host 'Preparing HomeStall...'
if (-not (Invoke-Docker build -q -t homestall:latest $From)) { Stop-Here "HomeStall could not be built:`n$($Out | Select-Object -Last 12 | Out-String)" }
$Code = [guid]::NewGuid().ToString('N')
if ($Installed) { $null = Invoke-Docker rm -f homestall }
$Started = Invoke-Docker run -d --name homestall --hostname homestall --restart unless-stopped --log-opt max-size=5m -p "0.0.0.0:${Port}-${Last}:${Port}-${Last}" -v /var/run/docker.sock:/var/run/docker.sock -v homestall-hub:/data -e HOMESTALL_CONTAINER=homestall -e "HOMESTALL_PORT=$Port" -e "HOMESTALL_PORTS=$Ports" -e "HOMESTALL_IP=$Ip" -e "HOMESTALL_SETUP_CODE=$Code" homestall:latest
if (-not $Started) { Stop-Here "HomeStall could not start:`n$($Out | Select-Object -Last 6 | Out-String)" }

# 5. Make sure it really answers
$Link = ''
for ($i = 0; -not $Link; $i++) {
  if ($i -gt 60) { Stop-Here "HomeStall did not start:`n$($Out | Select-Object -Last 15 | Out-String)" }
  Start-Sleep 1
  $null = Invoke-Docker logs homestall
  $Link = [regex]::Matches(($Out -join "`n"), "http://localhost:$Port\S*") | Select-Object -Last 1 -ExpandProperty Value
}
Write-Host "`nHomeStall is running. Open this on this computer:`n`n  $Link`n" -ForegroundColor Green
Write-Host 'If Windows asks about network access, choose Private networks. On your phones, scan the code under "Use on phone" in HomeStall.'
Start-Process $Link
