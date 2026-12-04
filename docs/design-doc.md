# ClearBrowse — Technical Design Specification

**Version:** 2.0  
**Status:** Proposed  
**Platforms:** Windows 11, Android, Chrome, Edge and Firefox  
**Primary goal:** Local-first ad blocking, tracker protection, cookie consent rejection and annoyance removal, without interfering with Proton VPN.

---

# 1. Project Overview

ClearBrowse is a cross-platform privacy and content-blocking application.

It combines:

- Browser-based ad and tracker blocking.
- Automatic cookie consent rejection.
- Removal of annoying banners, pop-ups and overlays.
- Device-wide DNS filtering.
- A shared filtering engine and rule system.
- A desktop dashboard and browser extension interfaces.
- Android and Windows applications.

ClearBrowse must work independently but also support users who already have Proton VPN installed.

## Core design principles

1. **Proton-compatible:** Never disrupt or disconnect Proton VPN.
2. **Local-first:** Filtering should work without a cloud service.
3. **Privacy-first:** Do not collect browsing histories or full URLs.
4. **Shared logic:** Reuse filtering rules and processing logic across platforms.
5. **Fail safely:** Never silently disable VPN protection or change network settings.
6. **User-controlled:** Provide clear settings for filtering behaviour.

---

# 2. Platform Architecture

ClearBrowse consists of five main applications.

| Application | Technology | Purpose |
|---|---|---|
| Dashboard | Vue 3 + TypeScript | Main interface and configuration |
| Browser extension | TypeScript + WebExtensions | Browser filtering and cookie management |
| Windows application | C# / .NET | Desktop DNS filtering and management |
| Android application | Kotlin | Mobile DNS filtering and management |
| Shared engine | TypeScript | Rules, filtering logic and configuration |

A shared rules repository supplies all applications.

## Architecture overview

```text
                 ClearBrowse
                      |
          Shared Rules & Filter Engine
                      |
       +--------------+--------------+
       |              |              |
    Browser         Windows        Android
   Extension       Application    Application
       |              |              |
   Browser         DNS Proxy       DNS Filter
   Filtering       Service        VPNService
       |              |              |
       +--------------+--------------+
                      |
               Configuration
                      |
                Vue Dashboard
                      |
             Optional FastAPI API
```

The browser extension always works independently of the DNS filtering system.

---

# 3. Proton VPN Integration

This is a core architectural requirement, not an optional future feature.

Proton VPN supports custom DNS servers on both Windows and Android. ClearBrowse should use this functionality when possible rather than attempting to run a second VPN connection.

Official Proton documentation:

- https://protonvpn.com/support/custom-dns
- https://protonvpn.com/support/protonvpn-windows-vpn-application

## 3.1 Operating modes

ClearBrowse should offer three modes.

### Automatic

The recommended default.

- Detect whether another VPN is active.
- If Proton is active, use the Proton-compatible DNS configuration.
- If Proton is inactive, use ClearBrowse's own DNS filtering.
- If the required DNS server is unavailable, retain the existing VPN connection and fall back to browser filtering.
- Never attempt to replace an active VPN connection.

Automatic detection must be treated as best-effort. ClearBrowse cannot assume it can reliably identify or control Proton's internal connection state.

### Always use Proton

- Never start ClearBrowse's own VPN service.
- Use Proton Custom DNS where configured and reachable.
- Continue browser-level filtering regardless.
- Display a warning if device-wide DNS filtering is unavailable.

### Standalone

- Use ClearBrowse's own device-wide DNS filtering.
- Do not configure Proton Custom DNS automatically.
- If Proton is active, warn the user that standalone VPN-based filtering cannot run alongside it.
- Never disconnect Proton automatically.

## 3.2 Proton integration limitations

ClearBrowse cannot directly control Proton's connection or change Proton settings without user involvement.

The integration should therefore:

1. Provide setup instructions for Proton Custom DNS.
2. Display the DNS address the user needs to enter.
3. Detect whether ClearBrowse's resolver is reachable.
4. Provide a test to confirm that filtering is working.
5. Explain when Proton NetShield must be disabled.

On Android, Proton explicitly states that Custom DNS and NetShield cannot be used together.

On Windows, compatibility between Custom DNS, NetShield and ClearBrowse must be tested before being declared supported.

**Important:** Proton Custom DNS sends queries to a third-party resolver. ClearBrowse must explain this clearly and must not claim that Proton's own DNS filtering remains active.

---

# 4. Windows Application

Windows requires its own native application.

**Technology:** C# / .NET

The Windows application manages device-wide DNS filtering, Proton integration and local configuration.

## 4.1 Standalone DNS filtering

When Proton is inactive:

1. Run a local DNS filtering service.
2. Listen on a local DNS address.
3. Receive DNS requests from Windows.
4. Compare requested domains against ClearBrowse rules.
5. Block unwanted domains.
6. Forward permitted requests to the configured upstream resolver.
7. Return the response to Windows.

Requirements:

- UDP and TCP DNS support.
- IPv4 and IPv6 support.
- Configurable upstream DNS.
- Optional DNS-over-HTTPS upstream.
- Local caching.
- Blocklist updates.
- Windows service lifecycle management.
- Safe restoration of previous DNS settings.

The service must detect DNS configuration changes and avoid overwriting settings it does not own.

## 4.2 Proton mode

When Proton VPN is active:

- Do not change Proton's VPN adapter configuration.
- Do not attempt to create another VPN connection.
- Use Proton Custom DNS with the ClearBrowse resolver if the resolver is reachable through Proton.
- Otherwise, retain browser-only filtering.

The Windows implementation must test whether a local resolver can be reached through Proton's Custom DNS configuration.

Do not assume that a resolver bound to `127.0.0.1` will work through Proton. This requires a compatibility test.

If local DNS integration is not viable, the design must support a separately hosted ClearBrowse DNS resolver.

## 4.3 Windows interface

The Windows application should provide:

- Current filtering status.
- Current network mode.
- Proton compatibility status.
- DNS resolver status.
- Blocked request statistics.
- Rule list management.
- Custom allow/block rules.
- Start, stop and pause filtering.
- Automatic/manual operating mode.

The application should run in the background as a Windows service, with a separate user interface.

---

# 5. Android Application

**Technology:** Kotlin

Android has an important limitation: only one VPN connection can be active for a user at a time.

ClearBrowse must not compete with Proton VPN.

## 5.1 Standalone mode

When Proton is inactive:

- Use Android's `VpnService`.
- Create a local DNS-only VPN interface.
- Intercept DNS requests.
- Apply ClearBrowse filtering rules.
- Forward permitted DNS requests to the configured resolver.

The service must support:

- IPv4 and IPv6.
- UDP and TCP DNS.
- Network changes.
- VPN lifecycle management.
- Android battery and background restrictions.

ClearBrowse must not route general internet traffic through its own VPN.

## 5.2 Proton mode

When Proton is active:

- Do not start ClearBrowse's `VpnService`.
- Use Proton Custom DNS.
- Point Proton to the ClearBrowse DNS resolver.
- Verify that the resolver can be reached through the active Proton connection.
- Continue browser-level filtering.

The user must configure Proton Custom DNS through the Proton application.

ClearBrowse should provide a guided setup process.

## 5.3 Remote access limitation

A self-hosted DNS resolver running on the Windows PC may be reachable from Android while both devices are on the home network.

However, that does not guarantee it will be reachable when the phone is away from home and connected to Proton.

We must not expose an unrestricted DNS resolver to the public internet.

Remote Proton-compatible DNS access is a separate technical requirement. It needs a secure, tested solution before being advertised as supported.

If no suitable resolver is available, ClearBrowse should fall back to browser-only filtering rather than interfere with Proton.

---

# 6. Browser Extension

**Technology:** TypeScript + WebExtensions

Supported browsers:

- Chrome
- Microsoft Edge
- Firefox

The extension is independent of the Windows and Android DNS services.

## 6.1 Network filtering

Use Manifest V3 `declarativeNetRequest` where supported.

Features:

- Advertisement blocking.
- Tracker blocking.
- Malicious domain blocking.
- Third-party request blocking.
- Custom domain rules.
- Per-site allowlisting.

Firefox should use the appropriate WebExtensions APIs.

## 6.2 Cosmetic filtering

Remove:

- Advertisement containers.
- Sponsored content.
- Empty advertisement placeholders.
- Cookie banners.
- Newsletter pop-ups.
- Annoying overlays.
- Auto-playing promotional elements.

Use CSS and declarative rules where possible.

Downloaded rules must never execute arbitrary JavaScript.

## 6.3 Cookie consent management

The cookie manager should:

1. Detect recognised consent management platforms.
2. Identify available rejection options.
3. Select Reject All or the equivalent.
4. Confirm whether the choice was accepted.
5. Store the result locally.
6. Report failures accurately.

Never accept non-essential cookies as a fallback.

Cookie management status:

- `NOT_DETECTED`
- `DETECTED`
- `REJECTION_ATTEMPTED`
- `REJECTED`
- `VERIFICATION_FAILED`
- `UNSUPPORTED`
- `ERROR`

Site-specific integrations should be added when generic detection is insufficient.

---

# 7. Shared Filtering Engine

**Technology:** TypeScript

This is the central component shared across platforms.

Responsibilities:

- Parse filter lists.
- Validate rules.
- Normalise rules.
- Match domains and requests.
- Manage exceptions.
- Compile rules for individual platforms.
- Provide filtering statistics.

## 7.1 Rule sources

Use a combination of community-maintained and ClearBrowse rules.

Community sources to evaluate:

- EasyList
- EasyPrivacy
- uBlock Origin filter lists
- Annoyances filter lists

ClearBrowse custom lists:

- ClearBrowse Ads
- ClearBrowse Trackers
- ClearBrowse Cookie Consent
- ClearBrowse Annoyances
- ClearBrowse Malware
- ClearBrowse Custom Rules

Check redistribution licences before bundling or hosting community lists.

## 7.2 Rule format

Use Adblock Plus-compatible syntax as the primary format.

Create platform-specific adapters for:

- Browser declarative network rules.
- Windows DNS filtering.
- Android DNS filtering.
- Cosmetic filtering.

DNS filtering must only use rules that can be represented safely at the domain level.

## 7.3 Updates

- Download updated community lists.
- Validate before applying.
- Store the last known working version.
- Apply updates locally.
- Allow manual updates.
- Display the last successful update time.

Filtering must continue when the internet is unavailable.

---

# 8. Dashboard

**Technology:** Vue 3 + TypeScript

The dashboard is the central interface for managing ClearBrowse.

It should work locally without requiring an online account.

## Main sections

### Overview

- Overall protection status.
- Browser extension status.
- Windows/Android DNS status.
- Proton integration status.
- Blocked ads and trackers.
- Cookie rejection statistics.

### Protection

- Advertisement blocking.
- Tracker blocking.
- Cookie rejection.
- Annoyance removal.
- Malware domain blocking.

### Network

- Automatic / Proton / Standalone mode.
- Current DNS resolver.
- Resolver connectivity.
- Proton setup guidance.
- DNS filtering status.

### Rules

- Community lists.
- ClearBrowse lists.
- Custom rules.
- Allowlisted domains.
- Blocked domains.

### Settings

- Update frequency.
- Filtering preferences.
- Privacy settings.
- Local statistics.
- Export/import configuration.

---

# 9. Backend and Storage

The backend is optional.

The initial implementation should not require a cloud account or paid hosting.

## Local storage

| Platform | Storage |
|---|---|
| Browser | IndexedDB |
| Windows | SQLite |
| Android | Room / SQLite |
| Dashboard | Local configuration API |

The existing self-hosted FastAPI modular-monolith API can later provide:

- Configuration synchronisation.
- Rule distribution.
- Device management.
- Optional remote dashboard access.

The backend must not be required for filtering to function.

No browsing history or complete visited URLs should be uploaded.

---

# 10. Repository Structure

Use pnpm workspaces and Turborepo.

```text
clearbrowse/
│
├── apps/
│   ├── dashboard/          # Vue 3 dashboard
│   ├── extension/          # Browser extension
│   ├── android/            # Kotlin Android app
│   └── windows/            # C#/.NET application
│
├── packages/
│   ├── core/               # Shared filtering engine
│   ├── rules/              # Rule parsing and management
│   ├── cookies/            # Cookie consent logic
│   ├── site-cleanup/       # Cosmetic filtering
│   ├── shared/             # Shared types and utilities
│   └── config/             # Shared configuration
│
├── services/
│   └── dns/                # DNS resolver and filtering service
│
├── backend/
│   └── app/                # Optional FastAPI backend
│
├── rules/
│   ├── ads/
│   ├── trackers/
│   ├── annoyances/
│   ├── cookies/
│   ├── malware/
│   └── custom/
│
├── docs/
│
├── package.json
├── pnpm-workspace.yaml
└── turbo.json
```

The DNS service should expose a stable interface so Windows, Android and any future DNS deployment can reuse its filtering behaviour.

---

# 11. Development Roadmap

## Phase 1 — Foundation

- Create monorepo.
- Configure pnpm and Turborepo.
- Establish shared TypeScript types.
- Build rule parser and validator.
- Create basic configuration storage.
- Implement test framework.

## Phase 2 — Shared Filtering Engine

- Implement domain matching.
- Add ABP-compatible rule support.
- Add community filter sources.
- Implement custom allow/block rules.
- Add rule compilation and validation.

## Phase 3 — Browser Extension

- Build Chrome/Edge extension.
- Add Firefox compatibility.
- Implement network filtering.
- Implement cosmetic filtering.
- Build extension popup.
- Add per-site controls.

## Phase 4 — Cookie Management

- Add consent platform detection.
- Implement rejection integrations.
- Add generic detection.
- Add site-specific rules.
- Implement rejection verification.
- Add cookie management statistics.

## Phase 5 — Windows Standalone DNS Application

- Build .NET DNS service.
- Implement local DNS proxy.
- Add IPv4/IPv6 and UDP/TCP.
- Add Windows DNS configuration management with explicit user consent.
- Implement safe restoration.
- Build desktop interface.
- Add background service management.
- Leave existing VPN and network settings unchanged; do not enable Proton or automatic VPN modes.

## Phase 6 — Android Standalone Application

- Build Android application.
- Implement standalone DNS filtering while no competing VPN is active.
- Implement VPNService.
- Defer Proton-compatible mode and automatic mode selection to the final integration phase.
- Add Android configuration and statistics.
- Test network switching and background behaviour.
- Do not start ClearBrowse VPN when Proton or another VPN is active.

## Phase 7 — Dashboard

- Build Vue 3 dashboard.
- Add protection overview.
- Add network mode controls.
- Add rule management.
- Add configuration management.
- Add statistics.

## Phase 8 — Optional Backend

- Implement sync or distribution only as an opt-in capability.
- Keep filtering fully operational offline.
- Do not collect browsing history or full URLs.

## Phase 9 — Proton Integration (deferred final gate)

This phase happens only after browser, standalone DNS, dashboard, and local flows are complete.
It must not block the rest of the project.

- Test Proton Custom DNS on Windows and Android.
- Test ClearBrowse resolver reachability through Proton.
- Test NetShield interactions, kill switch behaviour, DNS leaks, and unexpected disconnect/reconnect.
- Build Proton setup guidance.
- Implement safe automatic mode selection only after the evidence gate passes.
- Confirm browser-only fallback remains active when integration is unavailable.

Do not claim Proton compatibility until real tests pass.

## Phase 10 — Integration and Release

- Cross-platform testing.
- Performance optimisation.
- Security review.
- Installer creation.
- Update mechanism.
- Documentation.
- Private distribution.

---

# 12. Critical Acceptance Criteria

The project is not complete until these requirements are met.

## Proton compatibility

- ClearBrowse never disconnects Proton.
- ClearBrowse never starts a second VPN while another VPN is active.
- Proton Custom DNS works where the resolver is reachable.
- Standalone mode works when Proton is disconnected.
- ClearBrowse safely falls back to browser-only filtering when DNS integration is unavailable.
- No silent DNS leaks or unexpected network configuration changes.

## Windows

- DNS filtering works without Proton.
- Proton remains connected when ClearBrowse is enabled.
- DNS settings are restored safely.
- Windows continues working if ClearBrowse stops unexpectedly.

## Android

- DNS filtering works without Proton.
- Proton remains connected when ClearBrowse is enabled.
- ClearBrowse does not attempt to start a competing VPN.
- Android network changes are handled correctly.

## Browser

- Ads and trackers are blocked.
- Cookie rejection works on supported sites.
- Failed rejection is reported accurately.
- Browser filtering works regardless of VPN state.

## Privacy

- No mandatory cloud service.
- No browsing history collection.
- No full URL collection.
- No telemetry without explicit consent.
- Configuration and statistics remain local by default.

---

# 13. Initial Development Priorities

Build in this order:

1. Shared filtering engine.
2. Browser extension.
3. Cookie management.
4. Windows standalone DNS service.
5. Android standalone DNS application.
6. Vue dashboard.
7. Optional backend synchronisation.
8. Proton compatibility testing and integration.

**Important architectural decision:** Proton compatibility is deferred until final integration, but
it must not delay the browser or standalone application. Shared interfaces must isolate Proton
behavior from browser and standalone-DNS implementations.

The primary objective is to create one filtering system that works across all platforms, while allowing Proton VPN to remain the user's active VPN.