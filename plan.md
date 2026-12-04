# ClearBrowse Incremental Implementation Plan

This plan turns [the design specification](docs/design-doc.md) into small, verifiable increments.
Each step should produce reviewable code, tests, and updated documentation. Do not advance past a
safety gate because a later phase depends on it.

## Delivery rules

1. Keep the product local-first; no phase may make cloud services necessary for filtering.
2. Keep the browser extension usable on its own.
3. Keep the shared TypeScript engine platform-neutral. Platform adapters translate capabilities;
   they must not silently change the meaning of rules.
4. Treat system networking and VPN interaction as high-risk. Never disconnect or replace a VPN,
   change system DNS without explicit consent and ownership checks, or claim compatibility based on
   assumptions.
5. Use deterministic fixtures for unit tests and real-device/manual test records for platform
   behavior. Clearly label unverified compatibility.
6. Preserve the last-known-good configuration/rules on parse, download, persistence, or application
   failure.

## Phase 0 — Repository foundation (current scaffold)

### 0.1 Establish repeatable Node tooling

- Pin the Node release in `.nvmrc` and declare the supported range in the root package manifest.
- Pin pnpm with `packageManager`; define the TypeScript workspace and Turborepo task graph.
- Add repository ignore/editor/formatting configuration and a lockfile.
- Confirm install, workspace discovery, and formatting commands on the pinned runtime.

**Acceptance:** a clean checkout can install from the lockfile with the pinned Node/pnpm versions;
no generated dependency/build output is tracked.

### 0.2 Establish contributor and product references

- Keep `AGENTS.md` focused on repository-wide architecture, safety, privacy, and validation rules.
- Use this plan for implementation sequencing and acceptance checks.
- Make the README distinguish current scaffold from planned features and state the core safety
  commitments.

**Acceptance:** documentation makes no claim that unimplemented filtering or Proton compatibility
already works.

## Phase 1 — Architecture decisions and risk spikes

### 1.1 Resolve platform and rule-format decisions

- Record supported browser API differences for Chrome/Edge Manifest V3 and Firefox.
- Define the initial supported subset of Adblock Plus-compatible syntax and explicitly reject
  unsupported or unsafe constructs.
- Define stable shared interfaces for parsed rules, domain matching, allow exceptions, and platform
  compiler diagnostics.
- Decide which settings/statistics are local to each platform and how the dashboard talks to local
  applications without making a backend mandatory.

**Acceptance:** decision records identify scope, limitations, migration costs, and testable
acceptance criteria; no platform is promised unsupported semantics.

### 1.2 Run Proton/DNS feasibility tests before final native DNS architecture

- Test Proton Custom DNS setup and resolver reachability on supported Windows and Android versions.
- Verify whether a local resolver is reachable through Proton; specifically test rather than assume
  that `127.0.0.1` works as a custom DNS target.
- Test Proton NetShield interactions, kill-switch behavior, VPN disconnect/reconnect, DNS leaks,
  IPv4/IPv6, and resolver unavailability.
- Record the exact app/OS versions, configuration, expected result, observed result, and limitations.
- If direct reachability is not viable, evaluate a secure deployment path; do not expose an
  unrestricted public resolver.

**Gate:** do not finalize or ship Proton mode, standalone automatic mode selection, or DNS server
deployment until a tested architecture exists. If feasibility is unresolved, ship browser-only
behavior and explicit setup guidance rather than unsafe automation.

## Phase 2 — Shared types, configuration, and test infrastructure

### 2.1 Create the shared package skeleton

- Create package manifests and build/test/typecheck scripts for `packages/shared`, `packages/config`,
  `packages/rules`, and `packages/core`.
- Configure package exports and TypeScript project references/build output consistently.
- Establish Vitest conventions, fixtures, and a CI check that installs with the lockfile and runs
  formatting, tests, type checks, and builds.

### 2.2 Define versioned local configuration

- Model protection preferences, rule-list metadata, allow/block overrides, update metadata, and
  privacy-safe aggregate counters.
- Validate configuration at load boundaries; provide explicit version migration and invalid-data
  reporting.
- Add import/export with schema validation and no browsing-history fields.
- Add persistence interfaces; keep platform storage implementations separate (IndexedDB, SQLite,
  Room, or local configuration API).

**Acceptance:** valid data round-trips, invalid or unsafe values are rejected, supported prior
versions migrate, and the schema does not contain history or full-URL collection fields.

## Phase 3 — Rule parser, validator, and matcher

### 3.1 Define safe rule subset

- Document supported network, domain, exception, and cosmetic rule syntax.
- Set limits for line length, list size, nesting/complexity, and parse time.
- Reject unsupported options with source-line diagnostics; never execute downloaded content.

### 3.2 Implement parser and validation

- Parse lines into typed normalized rules with source/list metadata.
- Validate domains, options, anchors, separators, exceptions, and cosmetic selectors.
- Return stable diagnostics for invalid or unsupported rules.
- Test malformed, oversized, duplicate, contradictory, Unicode/IDN, wildcard, exception, and
  boundary inputs.

### 3.3 Implement domain/request matching

- Normalize hostnames safely and handle subdomains, exact matches, ports, schemes, and IP literals.
- Implement precedence for user allow/block rules and list exceptions.
- Add deterministic tests for precedence and edge cases; benchmark representative large lists.

**Acceptance:** the shared implementation is deterministic, bounded, and exposes the same documented
semantics to each adapter. DNS adapters consume only domain-representable rules.

## Phase 4 — Rule lifecycle and first-party lists

- Define provenance, license/attribution, update interval, checksum, and version metadata per list.
- Add first-party ClearBrowse list format and review process for ads, trackers, cookie consent,
  annoyances, malware, and custom entries.
- Evaluate community list compatibility and redistribution terms before bundling any source.
- Download to a temporary version, validate fully, then atomically activate; retain the
  last-known-good version on failure.
- Support offline use, manual refresh, update timestamps, and clear diagnostics.

**Acceptance:** invalid or unavailable updates do not replace working rules; list origin and
attribution are inspectable; community redistribution is documented.

## Phase 5 — Browser extension: network filtering

### 5.1 Build the first browser target

- Scaffold a Manifest V3 extension with a least-privilege permission set and reproducible build.
- Compile supported network rules to `declarativeNetRequest`; report rules that cannot be
  represented rather than silently dropping semantics.
- Add local rule storage, update validation, per-site allowlisting, and an emergency disable control.
- Add unit tests for compiler output and browser integration tests for allow/block outcomes.

### 5.2 Add browser compatibility

- Implement Firefox-specific API adaptation without changing shared matcher semantics.
- Validate Chrome, Edge, and Firefox behavior and document API/quotas/feature differences.
- Add upgrade, storage corruption, rule quota, offline, and extension disable/re-enable tests.

**Acceptance:** browser filtering functions without DNS services or backend; controls accurately
reflect applied rules; failures are visible and do not claim protection is active when it is not.

## Phase 6 — Cosmetic filtering

- Compile supported cosmetic selectors into extension-controlled CSS/declarative behavior.
- Keep downloaded lists data-only; isolate any site-specific cleanup code and review it as trusted
  source code.
- Add tests for generic ad containers, empty placeholders, overlays, and unsupported selectors.
- Measure performance on representative pages and provide per-site disable/report controls.

**Acceptance:** cosmetic failures never prevent page navigation or network filtering; only documented,
bounded selector behavior is applied.

## Phase 7 — Cookie consent detection and rejection

### 7.1 Model consent outcomes

- Implement the design status model: `NOT_DETECTED`, `DETECTED`, `REJECTION_ATTEMPTED`,
  `REJECTED`, `VERIFICATION_FAILED`, `UNSUPPORTED`, and `ERROR`.
- Store only minimal local status/statistics, not page URLs or browsing history.

### 7.2 Add integrations incrementally

- Start with a small, testable set of recognized consent platforms and site fixtures.
- Prefer explicit Reject All / equivalent controls; never use Accept All or accept non-essential
  cookies as fallback.
- Verify whether rejection was accepted where possible; distinguish an attempted click from a
  verified rejection.
- Add generic detection only when confidence is sufficient; otherwise report unsupported/uncertain.

**Acceptance:** each integration has positive, negative, ambiguous, and changed-page tests;
unsupported or unverifiable outcomes are not reported as successful rejection.

## Phase 8 — DNS engine and Windows application

### 8.1 Define and test the resolver boundary

- Specify DNS request/response interfaces and domain-only rule inputs shared with the engine.
- Implement UDP and TCP DNS, IPv4/IPv6, upstream resolver configuration, caching, and timeouts.
- Add tests for malformed requests, upstream failure, blocked/allowed domains, concurrency, and
  shutdown. Avoid logging queried domains by default.

### 8.2 Implement Windows service safely

- Build a .NET service and separate UI/status interface.
- Require explicit user consent before changing DNS; record exactly which settings ClearBrowse owns.
- Detect external changes and do not overwrite settings that ClearBrowse does not own.
- Restore only owned prior values on stop/uninstall; define crash/reboot recovery and test it.
- Test admin/non-admin paths, adapter changes, IPv4/IPv6, TCP/UDP, service failure, and uninstall.

**Gate:** do not enable automatic or Proton DNS modes until Phase 1.2 succeeds on supported
configurations. Otherwise offer browser-only mode and clear status.

**Acceptance:** DNS changes are recoverable and observable; application shutdown or failure does not
silently leave the machine with unusable DNS or weaken VPN protection.

## Phase 9 — Android application

- Scaffold the Kotlin application and local Room-backed configuration.
- Implement standalone DNS-only `VpnService`; do not route general internet traffic through it.
- Enforce Android's single-VPN constraint and never start while another VPN is active.
- Handle VPN permission denial, process death, network changes, battery/background restrictions,
  and safe stop/recovery behavior.
- Add Proton Custom DNS guidance based on tested Phase 1.2 findings. Never configure Proton
  without user action.
- Test on physical/emulated Android versions with Proton disconnected, connected, reconnecting,
  and unavailable.

**Acceptance:** no competing VPN starts; standalone filtering works when eligible; Proton remains
connected; unsupported remote resolver reachability falls back to browser-only behavior.

## Phase 10 — Dashboard and local control

- Build the Vue 3 dashboard with an overview, protection settings, network status, rule management,
  and local configuration export/import.
- Define a versioned local API/interface with authentication/origin protections appropriate to its
  local threat model.
- Display actual component health and per-platform limitations; do not infer active protection from
  saved preferences alone.
- Add keyboard/accessibility, failure-state, stale-data, and disconnected-native-app tests.

**Acceptance:** dashboard works without account/cloud services and clearly distinguishes configured,
available, active, degraded, and unsupported states.

## Phase 11 — Optional backend

- Only after local flows are complete, design optional sync/rule distribution as a separate,
  opt-in capability.
- Minimize data; never upload browsing histories or full URLs.
- Threat-model authentication, device enrollment, update integrity, and account deletion before
  implementation.
- Ensure filtering continues if the backend is offline or removed.

**Acceptance:** disabling or losing the backend does not disable filtering; data collection is
explicit, documented, and user controlled.

## Phase 12 — Integration, release, and maintenance

- Run cross-platform compatibility, accessibility, performance, privacy, and security reviews.
- Test clean install, upgrade, rollback, rule update failure, offline operation, service/app crash,
  VPN transitions, and uninstall/restore behavior.
- Create signed/reproducible browser packages, Windows installer, and Android distribution builds.
- Document support matrix, limitations, permissions, data flows, rule licenses, incident handling,
  and recovery steps.
- Add release checks for dependency/license review, lockfile install, tests, typecheck, lint,
  packaging, and security scans.

**Release gate:** every critical acceptance criterion in the design specification has reproducible
evidence. Proton support is limited to the exact tested OS/app/configuration matrix; unverified
scenarios are clearly marked unsupported.

## Dependency order at a glance

```text
Repository foundation
  -> architecture/risk spikes (especially Proton DNS feasibility)
  -> shared types/configuration
  -> rule parser/matcher and lifecycle
  -> browser network filtering
  -> cosmetic filtering and cookie rejection
  -> Windows DNS and Android DNS, gated by feasibility
  -> dashboard/local control
  -> optional backend
  -> cross-platform release
```

Browser work can proceed while native DNS feasibility is investigated. Native DNS implementation
must not use a speculative Proton architecture. Optional backend work is intentionally last.
