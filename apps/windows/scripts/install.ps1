param(
  [ValidateSet('Release', 'Debug')]
  [string]$Configuration = 'Release'
)

$ErrorActionPreference = 'Stop'

function Assert-Administrator {
  $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
  $principal = [Security.Principal.WindowsPrincipal]::new($identity)
  if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'Run this installer from an elevated PowerShell window.'
  }
}

Assert-Administrator
$windowsRoot = Split-Path -Parent $PSScriptRoot
$solution = Join-Path $windowsRoot 'ClearBrowse.Windows.sln'
$installRoot = Join-Path $env:ProgramFiles 'ClearBrowse'
$servicePath = Join-Path $installRoot 'Service\ClearBrowse.Windows.Service.exe'
$cliPath = Join-Path $installRoot 'CLI\clearbrowse-windows.exe'

dotnet restore $solution --locked-mode
if ($LASTEXITCODE -ne 0) {
  throw "dotnet restore failed with exit code $LASTEXITCODE."
}
dotnet publish (Join-Path $windowsRoot 'src\ClearBrowse.Windows.Service\ClearBrowse.Windows.Service.csproj') `
  -c $Configuration -r win-x64 --self-contained false -o (Join-Path $installRoot 'Service')
if ($LASTEXITCODE -ne 0) {
  throw "Service publish failed with exit code $LASTEXITCODE."
}
dotnet publish (Join-Path $windowsRoot 'src\ClearBrowse.Windows.Cli\ClearBrowse.Windows.Cli.csproj') `
  -c $Configuration -r win-x64 --self-contained false -o (Join-Path $installRoot 'CLI')
if ($LASTEXITCODE -ne 0) {
  throw "CLI publish failed with exit code $LASTEXITCODE."
}

sc.exe create ClearBrowseDns `
  binPath= "`"$servicePath`"" `
  DisplayName= "ClearBrowse DNS Filter" `
  start= demand
if ($LASTEXITCODE -ne 0) {
  throw "Windows service creation failed with exit code $LASTEXITCODE."
}
sc.exe description ClearBrowseDns "Local standalone DNS filtering. Does not run with a competing VPN."
Start-Service -Name ClearBrowseDns

Write-Host "Installed ClearBrowse DNS service and CLI."
Write-Host "The service is running idle; DNS is unchanged."
Write-Host "Status command: $cliPath status"
