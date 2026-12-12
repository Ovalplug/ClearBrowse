# ClearBrowse

ClearBrowse is a local-first privacy and content-blocking project for browsers, Windows, and
Android. Its goal is to block ads and trackers, reject cookie consent where possible, and remove
annoyances without disrupting Proton VPN.

> **Project status:** Phases 0–8 are implemented. The browser extension has a local rule editor,
> DNR compiler, cosmetic filtering, consent rejection, and per-site controls. The .NET DNS engine
> and Windows service now provide explicit, ownership-safe standalone DNS control, without Proton
> integration or automatic mode selection. No rule lists are bundled, so filtering needs supplied
> rules. Browser and native Windows behavior still requires the documented real-device release
> matrices. Dashboard, Android, optional backend, and Proton integration remain unimplemented and
> gated.

## Principles

- **VPN-safe:** Never disconnect or replace an existing VPN, or silently change network settings.
- **Local-first and private:** Core filtering must work offline; browsing history and full URLs are
  not collected or uploaded.
- **Browser filtering is independent:** The extension must work even when device-wide DNS filtering
  is unavailable.
- **Safe fallback:** If DNS integration cannot be verified, retain browser filtering and explain the
  limitation rather than weakening network or VPN protection.
- **Rules are data:** Downloaded filter rules must be validated and must never execute arbitrary
  JavaScript.

## Planned architecture

| Component                         | Planned technology           | Responsibility                                                  |
| --------------------------------- | ---------------------------- | --------------------------------------------------------------- |
| Shared filtering engine and rules | TypeScript                   | Parse, validate, normalize, match, and compile rules            |
| Browser extension                 | TypeScript and WebExtensions | Local network-rule filtering and browser controls               |
| Dashboard                         | Vue 3 and TypeScript         | Local settings, protection status, and rule management          |
| Windows app                       | C# / .NET                    | Device-wide DNS filtering and Windows integration               |
| Android app                       | Kotlin                       | Device-wide DNS filtering when no other VPN is active           |
| Optional backend                  | FastAPI                      | Future optional sync/distribution; never required for filtering |

The extension remains independent of native DNS filtering. Windows and Android must not run a
competing VPN when Proton is active. Proton Custom DNS, NetShield interactions, resolver reachability,
and DNS leak behavior require real compatibility testing before support is claimed.

## Repository map

```text
apps/
  dashboard/       Vue dashboard (planned)
  extension/       MV3 browser extension (runtime verification pending)
  android/         Android app (planned; native project)
  windows/         Windows DNS service and status/control CLI (real-device verification pending)
backend/app/       Optional FastAPI backend (planned)
docs/
  design-doc.md    Product and technical design
  architecture-decisions.md
                   Phase 1 browser, rule, interface, and local communication decisions
  proton-dns-feasibility.md
                   Required Proton/DNS test matrix and current feasibility gate status
  rule-subset.md   Supported and rejected rule syntax
  rule-lifecycle.md
                   List metadata, validation, activation, and redistribution review process
packages/
  core/            Shared filtering engine
  rules/           Safe rule parser, validator, and matcher
  cookies/         Consent handling
  site-cleanup/    Cosmetic filtering
  shared/          Shared types and utilities
  config/          Versioned local configuration and validation
services/dns/      Tested standalone DNS resolver engine
rules/             Empty, disabled first-party category templates (no active rules yet)
docs/browser-extension.md
                   Extension build, install, permissions, and verification notes
plan.md            Incremental implementation plan
AGENTS.md          Repository-specific contributor and agent guidance
```

The TypeScript projects use a pnpm workspace and Turborepo. Android, Windows, and the Python
backend are native projects and are not Node workspace packages. Windows uses .NET 9 outside the
pnpm workspace.

## Prerequisites

- Node.js `22.23.3` (see `.nvmrc`)
- Corepack (included with supported Node distributions) and pnpm `12.26.0`
- Git
- .NET 9 SDK (only for `services/dns`)

On Windows with nvm-windows:

```powershell
nvm install 22.23.3
nvm use 22.23.3
corepack enable
```

Then from the repository root:

```powershell
pnpm install
```

Corepack reads the pinned `packageManager` version from `package.json`. Use `pnpm install --frozen-lockfile` for repeatable installs.

## Common commands

```powershell
pnpm build         # Build workspace packages that define a build task
pnpm build --minor # Increment the extension minor version, then build
pnpm build --major # Increment the extension major version, then build
pnpm build --release # Alias for --major
pnpm dev           # Run available development tasks
pnpm test          # Run available workspace tests
pnpm lint          # Run available workspace lint tasks
pnpm typecheck     # Run available workspace typecheck tasks
pnpm format        # Format supported files with Prettier
pnpm format:check  # Check formatting without modifying files
pnpm --filter @clearbrowse/extension build:firefox # Build Firefox MV3 package
```

The root `pnpm build` increments the extension patch version, builds the Chromium extension, and
builds shared TypeScript packages. `--minor` increments the middle version component and resets the
patch to zero. `--major` and `--release` increment the first component and reset the other
components to zero. The version in `apps/extension/package.json` is the source and is synchronized
to both browser manifests. The root package version remains independent.

The Firefox bundle is built separately because its Manifest V3 background entry point differs. See
[docs/browser-extension.md](docs/browser-extension.md) before loading either package. The extension
has not yet been verified in a real Chrome, Edge, or Firefox installation.

## Releasing a Firefox update

Firefox release and beta builds require Mozilla-signed extensions. ClearBrowse uses AMO only to
sign the extension; the signed files and update manifest are hosted on GitHub Pages. Follow these
steps for every Firefox release:

1. Choose the next extension version. From the repository root, run `pnpm build` to increment the
   patch version, or use `pnpm build --minor` / `pnpm build --major` when appropriate. This updates
   the version in `apps/extension/package.json` and both browser manifests. Commit the version
   change.
2. Build the Firefox upload package:

   ```powershell
   pnpm --filter @clearbrowse/extension package:firefox
   ```

   The versioned ZIP will be in `apps/extension/dist/packages/`. Upload that ZIP in the [AMO
   Developer Hub](https://addons.mozilla.org/developers/) as an **unlisted, self-distributed**
   version. Do not submit the Chromium package.
3. When Mozilla has signed it, download the signed `.xpi`. Keep the add-on ID
   `clearbrowse@ovalplug.github.io` and update URL
   `https://ovalplug.github.io/ClearBrowse/updates.json` unchanged.
4. Copy the signed XPI into `site/releases/`, naming it with its version, for example
   `site/releases/clearbrowse-1.3.7.xpi`. Add this version to `site/updates.json` under
   `addons.clearbrowse@ovalplug.github.io.updates`. Use the direct Pages URL for `update_link`:

   ```json
   {
     "version": "1.3.7",
     "update_link": "https://ovalplug.github.io/ClearBrowse/releases/clearbrowse-1.3.7.xpi"
   }
   ```

   Keep the existing entries in the `updates` array and append the new version. Replace `1.3.7`
   above with the actual version. The version must match the signed XPI's manifest version.
5. Commit the XPI and `site/updates.json`, then push to `main`. The **Deploy GitHub Pages** workflow
   publishes them. Check that the XPI URL and `https://ovalplug.github.io/ClearBrowse/updates.json`
   load successfully after deployment.

Users who already installed the signed extension do not need to download each update from the site:
Firefox checks the update manifest and installs a newer signed version automatically. For the first
installation on Firefox for Android, send or download the signed XPI and follow the manual install
steps in [docs/browser-extension.md](docs/browser-extension.md).

The native DNS resolver is independent of the pnpm workspace:

```powershell
dotnet restore services\dns\ClearBrowse.Dns.sln --locked-mode
dotnet test services\dns\ClearBrowse.Dns.sln --no-restore
dotnet restore apps\windows\ClearBrowse.Windows.sln --locked-mode
dotnet test apps\windows\ClearBrowse.Windows.sln --no-restore
```

## Development sequence

Read [docs/design-doc.md](docs/design-doc.md) for product constraints and architecture. Use
[plan.md](plan.md) for the incremental implementation sequence, acceptance checks, and dependency
gates. Proton/DNS assumptions are tested in a final gated integration phase, after browser and
standalone features. Real-device evidence is required before Proton support or automatic DNS mode
is claimed.

## Privacy and safety

- No mandatory account, cloud service, or telemetry.
- Do not log full URLs or browsing histories.
- Do not silently alter DNS/network settings or claim VPN compatibility without evidence.
- Do not expose an unrestricted DNS resolver to the public internet.
- Preserve the last known working rules and fall back safely when an update or DNS integration
  fails.

## Contributing

Follow [AGENTS.md](AGENTS.md) for repository-wide implementation requirements. Keep platform-specific
code in its owning project, shared filtering logic in TypeScript packages, and update relevant tests
and documentation whenever behavior or setup changes.
