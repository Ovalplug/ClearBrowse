param()

$ErrorActionPreference = 'Stop'

function Assert-Administrator {
  $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
  $principal = [Security.Principal.WindowsPrincipal]::new($identity)
  if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'Run this uninstaller from an elevated PowerShell window.'
  }
}

Assert-Administrator
$installRoot = Join-Path $env:ProgramFiles 'ClearBrowse'
$cliPath = Join-Path $installRoot 'CLI\clearbrowse-windows.exe'
$service = Get-Service -Name ClearBrowseDns -ErrorAction SilentlyContinue
if ($null -ne $service -and $service.Status -ne 'Running') {
  Start-Service -Name ClearBrowseDns
}
if (Test-Path $cliPath) {
  $restored = $false
  for ($attempt = 0; $attempt -lt 10; $attempt++) {
    & $cliPath uninstall
    if ($LASTEXITCODE -eq 0) {
      $restored = $true
      break
    }

    Start-Sleep -Milliseconds 500
  }
  if (-not $restored) {
    throw 'ClearBrowse refused uninstall before DNS restoration completed.'
  }
}

sc.exe stop ClearBrowseDns 2>$null
sc.exe delete ClearBrowseDns
if ($LASTEXITCODE -ne 0) {
  throw "Windows service removal failed with exit code $LASTEXITCODE."
}

Remove-Item -LiteralPath $installRoot -Recurse -Force
Write-Host 'ClearBrowse DNS service removed after owned DNS restoration.'
