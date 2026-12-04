# Proton and DNS Feasibility Record

**Status:** Not executed
**Gate state:** Blocked pending real-device evidence
**Last reviewed:** 2026-12-04

This record describes the required feasibility tests and is not evidence that Proton compatibility
has been verified. No Proton mode, automatic native DNS architecture, or resolver deployment may be
advertised as supported until the tests below have recorded passing results.

## Safety fallback

Until tested compatibility exists:

- Keep browser filtering independent and available.
- Do not disconnect or replace any active VPN.
- Do not start a competing VPN service.
- Do not automatically change DNS, routes, adapters, or upstream resolver configuration.
- Show device-wide DNS filtering as unavailable or unverified.
- Keep Proton and the current system network settings unchanged.
- Do not expose a public unrestricted resolver.

## Required test matrix

For each supported Windows and Android combination, record exact app and OS versions.

| Test                              | Required evidence                                                          |
| --------------------------------- | -------------------------------------------------------------------------- |
| Proton Custom DNS setup           | Steps, exact settings screen, configured resolver, NetShield state         |
| Loopback resolver reachability    | Test `127.0.0.1` and verify whether Proton routes or rejects it            |
| LAN/private resolver reachability | Test from the same network and record bind address and firewall behavior   |
| Remote resolver reachability      | Test only through an authenticated, restricted resolver deployment         |
| Resolver failure                  | Query behavior when the resolver is stopped, unreachable, or misconfigured |
| Proton NetShield interaction      | Enabled, disabled, and unsupported combinations                            |
| Kill switch                       | Filtering result during normal operation and expected block behavior       |
| VPN disconnect/reconnect          | Connection state before, during, and after reconnect                       |
| DNS leak test                     | IPv4, IPv6, TCP, UDP, and resolver identity observations                   |
| Standalone DNS                    | Behavior while Proton is inactive, including safe restoration              |
| Active competing VPN              | Confirm ClearBrowse does not start or replace a VPN                        |

For every test, record:

- Date and operator
- Windows build or Android version
- Proton application version
- VPN server location
- DNS resolver address and bind scope
- NetShield state
- IPv4/IPv6 state
- Expected result
- Observed result
- Screenshots or sanitized network logs
- Failure and recovery behavior
- Limitations and unknowns

## Windows hypotheses

1. A resolver bound only to `127.0.0.1` may not be reachable through Proton's custom-DNS path.
2. Windows standalone DNS may require explicit ownership detection and safe restoration.
3. Proton Custom DNS, NetShield, kill-switch behavior, and IPv6 require version-specific testing.
4. A separately hosted resolver would require authenticated access and must never become an
   unrestricted public DNS resolver.

Windows native DNS architecture must remain provisional until these hypotheses are observed.

## Android hypotheses

1. Android allows only one active VPN tunnel for the user, so ClearBrowse must not start a tunnel
   while Proton is active.
2. Proton Custom DNS and NetShield may not be usable together on Android.
3. A LAN-only resolver is not necessarily reachable while the phone is away from the LAN or tunneled
   through Proton.
4. Browser-only filtering is the safe fallback until remote resolver reachability is demonstrated.

Android native DNS architecture must remain provisional until these hypotheses are observed.

## Architecture decision

Until feasibility is tested:

- Browser filtering may be implemented first and remains independent of every native-DNS decision.
- Standalone native-DNS architecture may define interfaces, safe state models, and explicit user-
  controlled activation, but must not assume a supported Proton mode.
- Standalone DNS may proceed when no competing VPN is active; it must leave existing network settings
  owned by another service unchanged.
- Automatic and Proton modes remain prohibited from claiming support.
- Standalone mode may be designed only with explicit ownership, failure, and restoration behavior.
- A hosted resolver requires a threat model, access control, abuse prevention, logging limits,
  and operational evidence before implementation.

## Completion evidence still required

This feasibility record becomes passing evidence only after real test records show:

- The exact resolver deployment that is reachable.
- The exact Proton/OS/app versions tested.
- Safe behavior for disconnect, reconnect, kill switch, NetShield, and unavailable resolvers.
- No DNS leak or unexpected network-setting change.
- No competing VPN is started.
- A reproducible recovery path for browser-only fallback.
