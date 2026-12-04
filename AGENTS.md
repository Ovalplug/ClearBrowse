# ClearBrowse Repository Guidelines

Read [docs/design-doc.md](docs/design-doc.md) for product requirements and [plan.md](plan.md) for
the staged implementation sequence. The repository is an early scaffold: distinguish implemented
behavior from planned behavior in code, tests, and documentation.

use vscode ask questions tool if clarification is required for anything (ask normally if tool is unavailable)

## Architecture and boundaries

- Keep reusable rule parsing, normalization, matching, and platform-neutral filtering logic in
  TypeScript packages. Keep browser APIs in `apps/extension`, Vue UI in `apps/dashboard`, Windows
  system integration in `apps/windows`, and Android integration in `apps/android`.
- The FastAPI backend is optional. Filtering and core configuration must not depend on a cloud
  account or backend availability.
- Browser filtering must work independently of device-wide DNS filtering.
- Android and Windows native applications are not Node workspace projects. Do not move native
  implementation into the TypeScript workspace merely to share build tooling.
- Keep DNS rules limited to safe domain-level representations; do not imply DNS filtering can
  reproduce browser request or cosmetic filtering.

## Non-negotiable safety and privacy requirements

- Never disconnect, replace, or weaken Proton VPN or another active VPN. Never start a competing
  VPN service when another VPN is active.
- Never silently change DNS, routes, adapters, or other system network settings. Detect ownership,
  preserve prior values, report failures, and restore only settings ClearBrowse changed.
- When VPN/DNS compatibility or resolver reachability is uncertain, keep browser protection,
  explain the limitation, and fail safely. Do not claim Proton compatibility before the design
  document's compatibility checks pass.
- Do not expose an unrestricted public DNS resolver. Do not collect browsing history or full URLs;
  keep statistics and configuration local by default.
- Treat downloaded filter lists as untrusted data: validate them, constrain parser behavior, and
  never evaluate rule content as JavaScript or code.
- Cookie handling must prefer rejecting non-essential cookies. Never accept them as a fallback, and
  report attempted, verified, unsupported, and failed outcomes distinctly.

## TypeScript and workspace conventions

- Use the Node version in `.nvmrc` and the pnpm version pinned in `package.json`. Use pnpm for
  workspace dependency operations; do not add npm or Yarn lockfiles.
- Workspace packages belong under `apps/*`, `packages/*`, or `services/*` only when they are
  JavaScript/TypeScript projects. Add a package manifest and task scripts before relying on a
  package in a Turborepo task.
- Extend `tsconfig.base.json`; retain strict type checking, exact optional property types, and
  unchecked-index protection. Prefer explicit domain types and validated inputs over casts.
- Follow `.editorconfig` and `.prettierrc.json`. Keep dependencies scoped to the smallest package
  that needs them.
- Do not add community filter lists until redistribution terms and attribution requirements have
  been checked and documented.

## Validation and documentation

- Run the narrowest relevant tests and checks, then workspace-level checks when shared behavior or
  configuration changes.
- Keep tests beside or within the package they validate, and cover failure/fallback paths as well as
  successful behavior.
- Do not report a command as passing if no relevant task/test ran. State when functionality or
  validation remains unimplemented.
- Update README or design documentation when setup, supported behavior, privacy claims, or
  architecture changes. Treat the design document's Proton limitations and acceptance criteria as
  requirements, not assumptions.
