# ClearBrowse DNS resolver engine

This project implements Phase 8.1 of the implementation plan. It provides a bounded .NET DNS
resolver engine for the future standalone Windows application.

## Current behavior

- Accepts domain-only block and allow inputs through `DnsDomainRule`.
- Preserves the shared rule precedence: user allow, user block, list allow, then list block.
- Rejects paths, wildcards, ports, and other non-domain input as `SAFE_DOMAIN_ONLY`.
- Serves IPv4 or IPv6 listeners over UDP and TCP.
- Forwards allowed queries to an explicitly configured plain-DNS `IPEndPoint`.
- Retries truncated UDP responses over TCP.
- Bounds request length, cache size, concurrent query processing, and upstream timeouts.
- Returns DNS `FORMERR`, `SERVFAIL`, or `NXDOMAIN` responses for malformed input, upstream failure,
  and blocked domains.
- Caches bounded positive and negative responses using DNS TTLs and rewrites transaction IDs and
  remaining TTLs on cache hits.
- Exposes listener operation failures through `DnsServer.LastFailure`.
- Does not record query domains, URLs, or full packets in logs. The engine does not contain logging.

The engine itself does not inspect or change adapters, routes, DNS settings, or VPN state. Windows
service ownership and restoration live in `apps/windows`. Neither project provides DNS-over-HTTPS,
Proton integration, automatic mode selection, or a network-facing resolver.

## Rule boundary

Windows integration must compile only rules that have been normalized as safe DNS domains before
passing them to `DnsRuleSet.Compile`. Raw Adblock Plus syntax, URLs, executable selectors, and
browser-only options must not cross this boundary.

`DnsRuleSource.User` identifies local overrides. `DnsRuleSource.List` identifies normalized list
rules. A `SAFE_DOMAIN_ONLY` diagnostic means the input was rejected, not silently downgraded.

## Build and test

Use the .NET 9 SDK:

```powershell
Set-Location services\dns
dotnet restore ClearBrowse.Dns.sln --locked-mode
dotnet build ClearBrowse.Dns.sln --no-restore
dotnet test ClearBrowse.Dns.sln --no-build --no-restore
```

The test suite covers malformed requests, rule rejection and precedence, blocked and allowed
domains, upstream failure, caller cancellation, cache transaction IDs and TTL aging, concurrent
queries, UDP/TCP serving, and clean shutdown.
