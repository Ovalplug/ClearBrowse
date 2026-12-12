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
5. Proton integration is deferred until final native-DNS integration. Build and ship browser,
   shared-engine, standalone-DNS, dashboard, and local features independently of Proton success.
6. Use deterministic fixtures for unit tests and real-device/manual test records for platform
   behavior. Clearly label unverified compatibility.
7. Preserve the last-known-good configuration/rules on parse, download, persistence, or application
   failure.

## Phase 0 — Repository foundation (complete)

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

## Phase 1 — Architecture decisions (complete; Proton feasibility deferred)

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

**Status:** Complete. The browser, rule-format, shared-contract, and local communication decisions
are recorded in [docs/architecture-decisions.md](docs/architecture-decisions.md).

### 1.2 Proton/DNS feasibility gate (deferred to final integration)

- Test Proton Custom DNS setup and resolver reachability on supported Windows and Android versions.
- Verify whether a local resolver is reachable through Proton; specifically test rather than assume
  that `127.0.0.1` works as a custom DNS target.
- Test Proton NetShield interactions, kill-switch behavior, VPN disconnect/reconnect, DNS leaks,
  IPv4/IPv6, and resolver unavailability.
- Record the exact app/OS versions, configuration, expected result, observed result, and limitations.
- If direct reachability is not viable, evaluate a secure deployment path; do not expose an
  unrestricted public resolver.

**Gate:** do not finalize or ship Proton mode, standalone automatic mode selection, or a third-party
DNS deployment until a tested architecture exists. If feasibility is unresolved, finish and ship
browser-only behavior plus explicit setup guidance rather than unsafe automation.

**Status:** Documentation and test matrix are complete, but real-device feasibility remains
unresolved and intentionally deferred to Phase 12. Standalone browser and native-DNS work may
continue through Phase 11 behind explicit, platform-neutral interfaces. The evidence template and
fallback requirements are recorded in [docs/proton-dns-feasibility.md](docs/proton-dns-feasibility.md).
No Proton or DNS compatibility is claimed until real test records exist.

## Phase 2 — Shared types, configuration, and test infrastructure (complete)

### 2.1 Create the shared package skeleton

- Create package manifests and build/test/typecheck scripts for `packages/shared`, `packages/config`,
  `packages/rules`, and `packages/core`.
- Configure package exports and TypeScript project references/build output consistently.
- Establish Vitest conventions, fixtures, and a CI check that installs with the lockfile and runs
  formatting, tests, type checks, and builds.

**Status:** Complete. Strict TypeScript manifests, exports, build outputs, Vitest conventions,
workspace fixtures, and CI validation are established for `packages/shared`, `packages/config`,
`packages/rules`, and `packages/core`.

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

**Status:** Complete. The first versioned local configuration is implemented with legacy schema
migration, JSON validation, round-trip export, no-history/privacy validation, and a platform-
independent persistence interface.

## Phase 3 — Rule parser, validator, and matcher (complete)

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

**Status:** Complete. The shared rules package now provides bounded parsing, stable diagnostics,
IDN/IPv4 normalization, cosmetic/network validation, domain/request matching, and user/list
precedence. The supported syntax and limits are documented in
[docs/rule-subset.md](docs/rule-subset.md).

## Phase 4 — Rule lifecycle and first-party lists (complete; templates contain no active rules)

- Define provenance, license/attribution, update interval, checksum, and version metadata per list.
- Add first-party ClearBrowse list format and review process for ads, trackers, cookie consent,
  annoyances, malware, and custom entries.
- Evaluate community list compatibility and redistribution terms before bundling any source.
- Download to a temporary version, validate fully, then atomically activate; retain the
  last-known-good version on failure.
- Support offline use, manual refresh, update timestamps, and clear diagnostics.

**Acceptance:** invalid or unavailable updates do not replace working rules; list origin and
attribution are inspectable; community redistribution is documented.

**Status:** Complete for the shared lifecycle and list format. Provenance, license/attribution,
category, update interval, checksum, version, timestamps, strict whole-list validation, temporary
staging, atomic activation contract, offline loading, and explicit failure results are implemented.
The six checked-in first-party category documents are empty and disabled by default; no community
lists are bundled. Platform fetch/storage adapters and legal approval of distributable rule content
remain future work. See [docs/rule-lifecycle.md](docs/rule-lifecycle.md).

## Phase 5 — Browser extension: network filtering

### 5.1 Build the first browser target

- Scaffold a Manifest V3 extension with a least-privilege permission set and reproducible build.
- Compile supported network rules to `declarativeNetRequest`; report rules that cannot be
  represented rather than silently dropping semantics.
- Add local rule storage, update validation, per-site allowlisting, and an emergency disable control.
- Add unit tests for compiler output and browser integration tests for allow/block outcomes.

### 5.2 Add browser compatibility

- Build a Firefox-specific manifest and bundle without changing shared matcher semantics.
- Validate Chrome, Edge, and Firefox behavior and document API/quotas/feature differences.
- Add upgrade, storage corruption, rule quota, offline, and extension disable/re-enable tests.

**Acceptance:** browser filtering functions without DNS services or backend; controls accurately
reflect applied rules; failures are visible and do not claim protection is active when it is not.

**Status:** Complete for implementation and Playwright Chromium integration coverage. The extension
implementation includes local user-supplied rules, bounded storage validation, per-site exceptions,
emergency control, the DNR compiler, Chromium/Firefox bundles, unit tests, and a real-browser
Chromium harness. No filter lists are bundled. Unit tests cover compiler precedence,
quota/unsupported diagnostics, corrupted state, update rollback, disable/re-enable, and truthful
inactive status. The browser harness covers real DNR block/exception behavior and rollback. Run it
with `pnpm --filter @clearbrowse/extension test:browser`. Chrome, Edge, and Firefox remain manual
distribution-prerequisite checks because Chrome and Edge removed command-line extension
side-loading and Firefox is not installed in every build environment. See
[docs/browser-extension.md](docs/browser-extension.md).

## Phase 6 — Cosmetic filtering

- Compile supported cosmetic selectors into extension-controlled CSS/declarative behavior.
- Keep downloaded lists data-only; isolate any site-specific cleanup code and review it as trusted
  source code.
- Add tests for generic ad containers, empty placeholders, overlays, and unsupported selectors.
- Measure performance on representative pages and provide per-site disable/report controls.

**Acceptance:** cosmetic failures never prevent page navigation or network filtering; only documented,
bounded selector behavior is applied.

**Status:** Complete. A reusable platform-neutral cosmetic compiler is implemented in
`packages/site-cleanup`, with bounded selector compilation, domain matching, cosmetic exceptions,
procedural/extended-selector rejection, and per-site disables. The extension bundle includes a
data-only content script that applies validated CSS locally and removes stale styles on rule or
disable updates. Generic ad, overlay, exception, unsupported, and per-site tests are included;
network filtering remains independent if cosmetic compilation or application fails.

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

**Status:** Complete for initial rejection detection and deterministic fixtures. The
`@clearbrowse/cookies` package models the required status set and recognizes OneTrust, Cookiebot,
Didomi, and Usercentrics reject controls plus a confidence-gated generic Reject All flow. It never
performs an accept action. Rejection is reported as attempted until banner/reject-control
disappearance is verified; unverifiable and unsupported banners remain distinct. Minimal aggregate
outcome counts are stored locally, without domains or browsing history. The extension content
script runs the detector at document idle and on its storage-change path, and the popup exposes an
enable/disable control. Real site integration evidence remains browser-specific and must be
recorded per CMP version under the same manual matrix discipline. Post-choice popup cleanup is a
separate capability described below.

### 7.3 Add verified post-choice popup cleanup

- Separate cookie rejection from visual popup removal. Hiding or removing a popup must not change
  a consent outcome to `REJECTED`.
- Add a user-initiated `Clear popups from this page` action to the extension. Scope manual cleanup
  to the active origin by default; do not collect, display, or persist full page paths.
- Present two manual cleanup modes:
  - `Once`: clear the currently visible qualifying popup and release its scroll lock until
    navigation; and
  - `Always on this site`: apply the resulting reviewed selector/scroll-lock recipe on future
    visits, with a visible per-site enable, disable, and delete control.
- Let the user select a popup when more than one qualifying modal is present or automatic
  classification is uncertain. Highlight the candidate without changing it, then require an
  explicit confirmation before removal.
- Preserve the popup node and affected page styles in memory so a `Restore page` action can reverse
  manual cleanup for the current document. Persist only a bounded, validated site recipe for the
  user-approved mode, never captured page content or arbitrary downloaded scripts.
- Report automatic and user-requested cleanup distinctly. Manual cleanup must not count as cookie
  rejection, and the UI must warn that it does not record a consent choice and may bypass a site's
  consent-or-access gate.
- Apply automatic cleanup only after ClearBrowse has evidence that optional consent was rejected or
  the CMP exposes a privacy-safe equivalent state. Continue to report `UNSUPPORTED` when neither an
  explicit free rejection control nor a trustworthy rejection state is available.
- Model a separate popup outcome, including `NOT_DETECTED`, `DETECTED`, `REMOVAL_ATTEMPTED`,
  `REMOVED`, `RESTORATION_FAILED`, `UNSUPPORTED`, and `ERROR`.
- Support both layers of a modal:
  - hide the host-page wrapper when the consent UI is in a cross-origin iframe; and
  - restore any page-owned scroll, position, focus, and inert/aria side effects only through a
    reviewed, site-specific adapter.
- Keep generic cosmetic hiding data-only. Isolate trusted site-specific restoration code in the
  extension and review it as source code rather than downloaded rule content.
- Make cleanup idempotent, handle delayed insertion/reinsertion, and preserve the prior state for
  teardown, per-site disable, navigation, or extension updates.
- Gate arbitrary manual recipes behind trusted extension code and a versioned schema. Allow only
  bounded CSS selectors and declared style/class restorations; reject executable code, event
  handlers, network requests, cookie writes, and broad selectors such as `body`, `html`, or `*`.
- Never click `Accept`, `Accept All`, subscription, payment, or login controls as a fallback.
- Never remove an access gate that conceals, withholds, or substitutes the requested page content.
  Paywalls, consent-or-pay purchase flows, authentication walls, and other commercial access
  controls remain visible and report `UNSUPPORTED`.

**Acceptance:** a verified rejection can lead to removal of the remaining non-content-gating popup,
while `Clear popups from this page` can perform an explicit, reversible manual cleanup and optional
per-site repeat. Normal page interaction is restored, and failure to restore scrolling/focus is
visible as `RESTORATION_FAILED`. The action never clicks accept/pay controls; no cleanup writes
cookies, consent storage, or browsing history; and popup removal is never counted as consent
rejection.

**Status:** The extension now provides user-confirmed, origin-scoped `Clear popups from this page`
controls for the current document or future visits, candidate selection, in-document restoration,
per-site recipe deletion, and delayed-popup cleanup. Recipes are validated and bounded, contain no
full paths or scripts, and are applied separately from cookie outcomes. Bundled-Chromium coverage
verifies detection, removal, scroll restoration, undo, persistence, and reload behavior. Automatic
consent-or-pay cleanup remains gated as documented below.

### 7.4 Validate the reject-and-pay example

A manual feasibility check on BBC Good Food's macaroni-cheese recipe was performed on 2026-12-07.
The observed Sourcepoint CMP is a full-viewport, fixed host-page dialog containing a cross-origin
consent iframe. It offers `Reject & Pay` and `Accept All & Continue`; no free `Reject All` control
was present. The host page places the body in a fixed, non-scrolling state while the modal is open.

The visual removal is technically feasible without accessing the iframe: a domain-scoped cosmetic
rule can hide the host wrapper, and a trusted site-specific adapter can restore scrolling. A
temporary browser probe confirmed that the rendered recipe remained available and scrolling could
be restored after hiding the wrapper. The wrapper identifier and Sourcepoint markup are
version-sensitive, so this evidence is not yet a stable integration.

This example is **technically feasible but not currently acceptance-ready for automatic removal**:
the displayed choice is a consent-or-pay gate, not a completed rejection, and the rejection action
already belongs to a paid path. Before implementation, record a real CMP-version test matrix for:

- an explicit free-reject outcome, a paid path, an accept path, and no prior choice;
- Sourcepoint wrapper changes and delayed/reinserted dialogs;
- cookie/TCF state before and after cleanup;
- body/html scroll state, focus, modal `aria` state, and the back button;
- whether the underlying content is complete and equivalent without the modal; and
- Chrome, Edge, and Firefox behavior.

If the site later provides a verified free-rejection state, a narrowly scoped integration may
automatically remove only the remaining nuisance overlay. If it continues to provide only consent,
payment, or authentication choices, ClearBrowse must leave the dialog visible and report the CMP as
unsupported rather than bypass it or fabricate a rejection.

**Gate:** do not ship a BBC Good Food or generic consent-or-pay cleanup rule until the test matrix
demonstrates that the rule runs only after a verified rejection, does not bypass an access gate, and
fully restores interaction state without writing consent.

## Phase 8 — DNS engine and standalone Windows application

### 8.1 Define and test the resolver boundary

- Specify DNS request/response interfaces and domain-only rule inputs shared with the engine.
- Implement UDP and TCP DNS, IPv4/IPv6, upstream resolver configuration, caching, and timeouts.
- Add tests for malformed requests, upstream failure, blocked/allowed domains, concurrency, and
  shutdown. Avoid logging queried domains by default.

**Status:** Complete for the platform-neutral .NET resolver boundary. `services/dns` now provides
bounded domain-only compilation, shared allow/block precedence, UDP/TCP serving, IPv4/IPv6 listen
addresses, configured plain-DNS upstream forwarding, TCP fallback, timeout handling, bounded
TTL-aware caching, concurrency limits, explicit failure responses, operation-failure state, and
deterministic tests. It does not change system DNS and contains no VPN or Proton integration.

### 8.2 Implement Windows service safely

- Build a .NET service and separate UI/status interface.
- Require explicit user consent before changing DNS; record exactly which settings ClearBrowse owns.
- Detect external changes and do not overwrite settings that ClearBrowse does not own.
- Restore only owned prior values on stop/uninstall; define crash/reboot recovery and test it.
- Test admin/non-admin paths, adapter changes, IPv4/IPv6, TCP/UDP, service failure, and uninstall.

**Status:** Complete for implementation and deterministic safety coverage. `apps/windows` now
provides a .NET Windows service, a separate local named-pipe status/control CLI, explicit
consent-gated adapter activation, VPN refusal, bounded local domain rules, journaled
automatic/static IPv4/IPv6 ownership, crash recovery, drift detection, partial-apply rollback,
resolver failure restoration, and uninstall restoration. CI builds and tests the native projects.
Real-device Windows, adapter-driver, and VPN compatibility evidence remains a Phase 13 release
prerequisite.

**Gate:** this phase implements only standalone DNS behavior when no competing VPN is active.
Do not enable automatic or Proton DNS modes. Keep browser filtering as the independent fallback.
If another VPN is detected, leave it unchanged and do not start or configure a competing DNS service.

**Acceptance:** DNS changes are recoverable and observable; application shutdown or failure does not
silently leave the machine with unusable DNS or weaken VPN protection.

## Phase 9 — Standalone Android application

- Scaffold the Kotlin application and local Room-backed configuration.
- Implement standalone DNS-only `VpnService`; do not route general internet traffic through it.
- Enforce Android's single-VPN constraint and never start while another VPN is active.
- Handle VPN permission denial, process death, network changes, battery/background restrictions,
  and safe stop/recovery behavior.
- Defer Proton Custom DNS guidance and integration until Phase 12.
- Test on physical/emulated Android versions with Proton disconnected, connected, reconnecting,
  and unavailable. An active VPN must not trigger or compete with ClearBrowse DNS filtering.

**Acceptance:** no competing VPN starts; standalone filtering works when eligible; Proton remains
connected and unchanged; unsupported Proton scenarios fall back to browser-only behavior.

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

## Phase 12 — Proton integration (final, gated)

- Run the complete real-device matrix in
  [docs/proton-dns-feasibility.md](docs/proton-dns-feasibility.md).
- Record exact Proton, operating-system, app, server, resolver, NetShield, IPv4/IPv6, and
  kill-switch configurations for every supported case.
- Add Proton detection and setup guidance only to the tested Windows and Android matrix.
- Verify loopback, LAN, or restricted remote resolver reachability before advertising a route.
- Add automatic mode selection only if detection and fallback behavior are proven reliable.
- If reachability is unresolved, keep browser-only protection and mark Proton/DNS integration
  unsupported rather than changing VPN or network settings.
- Test Proton disconnect/reconnect, unavailability, DNS leaks, competing-VPN detection, and
  fail-safe browser fallback end to end.
- Do not start a competing VPN or expose an unrestricted public resolver.

**Gate:** this phase may proceed only with reproducible real-device evidence and no unresolved DNS
leak or network-ownership issue.

**Acceptance:** Proton support applies only to the exact tested matrix; no tested or untested
scenario silently changes VPN, DNS, routes, or adapters; browser filtering remains active on every
fallback path.

## Phase 13 — Integration, release, and maintenance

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
  -> architecture decisions
  -> shared types/configuration
  -> rule parser/matcher and lifecycle
  -> browser network filtering
  -> cosmetic filtering, cookie rejection, and verified popup cleanup
  -> standalone Windows and Android DNS
  -> dashboard and optional backend
  -> Proton integration, gated by real-device feasibility
  -> integration/release
```

Browser, shared-engine, standalone-DNS, dashboard, and optional-backend work can proceed without
Proton evidence. Native DNS implementation must not use a speculative Proton architecture. Proton
integration is attempted only after standalone delivery paths are complete and gated by real-device
feasibility. Consent popup cleanup follows the same evidence-first approach: visual feasibility does
not override a missing free-rejection path or convert a consent-or-pay gate into a rejected-consent
outcome.
