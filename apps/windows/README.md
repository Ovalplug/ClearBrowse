# ClearBrowse for Windows

This native .NET solution implements Phase 8.2: standalone DNS filtering when no competing VPN is
active. It contains a Windows service, a separate status/control CLI, and a platform-neutral
coordinator tested without changing the host machine.

## Safety model

Protection does not start automatically. The CLI must provide both a selected adapter and the
explicit `--confirm-dns-change` flag. The service then:

1. Rejects activation when a connected Windows VPN connection or likely VPN/tunnel adapter is
   active.
2. Captures the adapter's IPv4 and IPv6 automatic/static origin and DNS values.
3. Atomically journals that ownership record before applying loopback DNS.
4. Starts the loopback resolver before pointing the adapter at it.
5. Refuses to restore or overwrite DNS that changed outside ClearBrowse.
6. Restores the recorded values and automatic/static origin before stopping or uninstalling.

The service runs only with plain-DNS upstreams configured by the user. It binds the resolver to
`127.0.0.1` and `::1`. It never exposes a network listener, creates a VPN, changes routes, or
configures Proton.

## Local files

Windows state is stored under `%ProgramData%\ClearBrowse`:

- `windows-dns-ownership.json`: the sole active consent and ownership record.
- `windows-dns-ownership.json.bak`: the previous atomic state file.
- `dns-rules.txt`: optional bounded domain rules.

Rule files accept only:

```text
block ads.example
allow list-safe.example
allow user safe.ads.example
```

URL paths, wildcards, Adblock options, scripts, and other browser-only syntax are rejected. The file
is limited to 1 MiB and 10,000 lines. No queried domains, full URLs, or browsing history are stored.

## Build and test

Windows service installation requires Windows 11, an installed .NET 9 runtime, and an elevated
PowerShell prompt. Build and test commands also require the .NET 9 SDK.

```powershell
Set-Location apps\windows
dotnet restore ClearBrowse.Windows.sln --locked-mode
dotnet build ClearBrowse.Windows.sln -c Release --no-restore
dotnet test ClearBrowse.Windows.sln -c Release --no-build --no-restore
```

The tests cover explicit consent, VPN blocking, adapter ownership journaling, partial apply failure,
external DNS drift, non-admin failure, automatic/static restoration, resolver restart failure,
reboot/crash-style recovery, bounded rule input, and uninstall restoration.

## Install

Run from an elevated PowerShell prompt:

```powershell
apps\windows\scripts\install.ps1
```

Installation registers and starts the service in an idle state. It does not enable protection or
change DNS. The CLI is installed at:

```text
%ProgramFiles%\ClearBrowse\CLI\clearbrowse-windows.exe
```

## Use

List adapters and request status as a normal user:

```powershell
clearbrowse-windows.exe adapters
clearbrowse-windows.exe status
```

Review the adapter first. Then request the service to start filtering:

```powershell
clearbrowse-windows.exe enable `
  --adapter 12 `
  --upstream 1.1.1.1 `
  --confirm-dns-change
```

The upstream address is explicit user configuration. Choose a trusted resolver. ClearBrowse does not
claim DNS-over-HTTPS support in this phase.

Stop and restore owned DNS:

```powershell
clearbrowse-windows.exe disable
```

Before removing the service, use the verified restoration path:

```powershell
apps\windows\scripts\uninstall.ps1
```

## Recovery and failures

- A missing ownership record means the service stays inactive.
- A crash/reboot leaves the journaled values in place. Service startup restarts the resolver only if
  current DNS still matches the owned values.
- If a VPN is detected during recovery, ClearBrowse restores its owned DNS and remains stopped.
- If the adapter or DNS values changed externally, status becomes `OWNERSHIP_CONFLICT` and
  ClearBrowse does not overwrite them.
- Resolver-listener failure triggers restoration before service shutdown.
- Invalid or corrupt state is reported as an error instead of inferred as active protection.
- Browser filtering remains independent and is the fallback.

## Current verification boundary

Automated tests prove state-machine and rollback behavior through deterministic adapter/resolver
fakes. They do not prove a specific Windows build, network adapter driver, or VPN behavior.
Real-device checks for VPN detection, admin/non-admin installation, adapter changes, IPv4/IPv6,
TCP/UDP, crash/reboot recovery, and uninstall remain release evidence required by Phase 13.
