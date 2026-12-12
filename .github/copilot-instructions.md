# ClearBrowse Copilot Instructions

## Repository status and source of truth

- ClearBrowse is a local-first, privacy-preserving content blocker. Phases 0-8 are implemented
  across the TypeScript workspace, browser extension, DNS engine, and standalone Windows service.
  Android, the dashboard, the optional backend, and Proton integration are still planned. Real-device
  compatibility remains separately gated and must not be inferred from builds or unit tests.
- Invoke the `/caveman` skill for substantive work in this repository when it is available. If the
  skill is unavailable in the current AI host, proceed with these repository instructions and
  state that the skill was not available; do not claim it was run.
- Read `docs/design-doc.md` for non-negotiable product requirements and `plan.md` for phase
  dependencies, acceptance checks, and current implementation status. Keep implementation claims
  aligned with both the code and the roadmap; placeholder directories are not implemented
  features.
- `AGENTS.md` contains repository-wide architecture, safety, privacy, and validation rules. The
  more detailed decisions in `docs/architecture-decisions.md`, `docs/rule-subset.md`,
  `docs/rule-lifecycle.md`, and `docs/browser-extension.md` are normative when changing those
  areas.

## Toolchain and commands

- Use Node `22.23.3` from `.nvmrc` and pnpm `12.26.0` pinned in `package.json`. Install with
  `pnpm install --frozen-lockfile`.
- Run workspace commands from the repository root:
  - `pnpm format:check`
  - `pnpm lint`
  - `pnpm test`
  - `pnpm typecheck`
  - `pnpm build`
- `lint` currently runs TypeScript checking in each package; it is not an ESLint task.
- Run a single test file through its package:
  `pnpm --filter @clearbrowse/rules exec vitest run test/matcher.test.ts`
- Run one named test by adding Vitest's `-t` selector:
  `pnpm --filter @clearbrowse/extension exec vitest run test/controller.test.ts -t "test name"`
- Run the Playwright Chromium integration harness with
  `pnpm --filter @clearbrowse/extension test:browser`. This rebuilds both extension targets before
  running the browser fixture.
- `pnpm build` creates the Chromium extension. Build Firefox separately with
  `pnpm --filter @clearbrowse/extension build:firefox`. Browser build directories under
  `apps/extension/dist` are generated output and must not be committed.
- CI runs format, native DNS/Windows Release checks, then TypeScript lint, unit tests, typecheck,
  build, and the Chromium browser integration. For shared package/configuration changes, run the
  workspace-level checks; otherwise use the narrowest affected package test and typecheck first.

## Architecture and ownership

- `packages/shared` owns platform-neutral domain types and stable contracts.
- `packages/rules` is the core rules implementation: constrained ABP-style parsing, normalization,
  matching, first-party list metadata, and the atomic/offline rule-list lifecycle. Parsed rules retain
  source metadata and diagnostics.
- `packages/config` owns versioned local configuration, migration, validation, and persistence
  interfaces. It must not contain platform storage APIs.
- `packages/core` is the public shared-engine facade over configuration, rules, and shared types.
- `packages/site-cleanup` compiles bounded cosmetic selectors. `packages/cookies` models and detects
  explicit consent rejection outcomes. Neither package owns browser APIs or page execution.
- `apps/extension` is the only current application. Browser-specific logic is split between:
  - `controller.ts` for state transitions and DNR application/rollback;
  - `compiler.ts` for normalized-rule to Declarative Net Request compilation;
  - `state.ts` for bounded, validated browser-local persistence;
  - `background.ts` for message validation and serializing concurrent operations;
  - `content.ts` plus popup-cleanup modules for DOM-limited cosmetic, consent, and manual popup
    behavior.
- The extension, including its content and background scripts, must remain usable without the DNS
  service, dashboard, or optional backend.
- `apps/windows` owns Windows service lifecycle, DNS ownership, adapter control, and local status.
  `services/dns` owns the platform-neutral .NET resolver. `apps/android` remains a planned native
  project; `apps/dashboard` is a planned Vue application. These projects are not pnpm workspace
  packages. Keep system networking in native owners, Vue UI in the dashboard, and browser APIs in
  the extension.
- `backend/app` is a planned optional boundary. DNS adapters consume only safe domain-representable
  rules; the optional FastAPI backend must never be required for filtering.

## Safety and semantic invariants

- Treat protection quality as adversarial: prioritize reliable cookie rejection, prevention of
  unintentional redirects/new ad pages, pop-up cleanup, and truthful handling of unsupported or
  changed sites. Cover consent, navigation, and popup changes with deterministic negative and
  ambiguity cases as well as positive cases.
- Never disconnect, replace, weaken, or compete with Proton VPN or another active VPN. Never
  silently change DNS, routes, adapters, or other network settings. Native networking code must
  record ownership, preserve prior values, reject external/unknown ownership changes, and restore
  only settings it changed.
- Proton/DNS compatibility is an evidence-gated final phase. Do not claim Chrome/Edge/Firefox or
  Proton support from successful compilation alone. Preserve browser-only fallback whenever VPN,
  DNS, or resolver behavior is uncertain.
- Keep configuration, counters, and status local by default. Do not add browsing-history or full-URL
  fields, logs, telemetry, or dashboard/backend transport fields.
- Downloaded and locally supplied rules are untrusted data. Parse and validate them with documented
  bounds; never evaluate rule text or selectors as JavaScript, shell code, or an injected script.
- Preserve semantic loss visibility. Unsupported syntax, quota limits, conflicts, partial
  compilation, and `SAFE_DOMAIN_ONLY` cases must remain explicit diagnostics, never silently
  dropped conversions.
- Rule matching precedence is specific: user allow overrides user block and list rules; list
  exceptions override list blocks but not user blocks. Preserve source/list provenance and stable
  source-line diagnostics.
- Rule update and extension state operations preserve last-known-good behavior. A failed validation
  or save/application must not replace working rules; when browser dynamic-rule updates fail,
  restore the previous persisted state and report rollback failure if restoration also fails.
- Cookie consent outcomes are distinct: `NOT_DETECTED`, `DETECTED`, `REJECTION_ATTEMPTED`,
  `REJECTED`, `VERIFICATION_FAILED`, `UNSUPPORTED`, and `ERROR`. Clicking a control is only an
  attempt; `REJECTED` requires verification. Never click Accept/Accept All, payment, subscription,
  or login controls as a fallback.
- Manual popup removal is separate from cookie consent. It must remain user-confirmed, origin-scoped,
  reversible, bounded, and unable to write cookies/consent state or store full page paths. Do not
  count removal as rejection or bypass a consent-or-pay/access gate.

## TypeScript and package conventions

- All TypeScript packages are strict ESM projects extending `tsconfig.base.json`. Retain
  `exactOptionalPropertyTypes`, `noUncheckedIndexedAccess`, and `verbatimModuleSyntax`.
- Use `.js` suffixes for relative imports in TypeScript and package-name imports across workspace
  boundaries. Export public package APIs through each package's `src/index.ts`; package consumers
  import from `@clearbrowse/...`, not another package's internal files.
- Keep dependencies scoped to the package that uses them. Add packages only under `apps/*`,
  `packages/*`, or `services/*`, and define scripts/exports before relying on them from Turborepo.
- Keep tests beside the package in `test/`. Exercise invalid, bounded, rollback, and fallback paths,
  not only successful behavior.
- Follow `.editorconfig` and `.prettierrc.json`: two-space indentation, LF endings, single quotes,
  trailing commas, and a 100-column print width.
- Validate unknown persistence/message/rule input at boundaries. Prefer explicit discriminated
  result types and stable error codes over casts or throw-only control flow.
- Checked-in first-party rule category files are empty and disabled. Do not add community filter
  lists without recording redistribution terms and attribution first.
