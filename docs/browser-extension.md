# Browser Extension

The Phase 5 extension implements local network-rule filtering through Manifest V3
`declarativeNetRequest`. It does not depend on ClearBrowse DNS services or a backend.

## Current behavior

- Paste a supported rule list into the popup. Input is validated before replacing the active rules;
  invalid input leaves the last-known-good rules in place.
- The extension stores the pasted rule text, compiled DNR rules, enable state, and manually managed
  per-site exceptions in browser-local storage.
- The popup distinguishes request-origin exceptions (requests initiated by the listed site) from
  destination-domain rules (requests sent to a domain). A domain-rule builder can block or allow all
  request types, top-level navigation only, or block navigation away from an origin domain to
  third-party sites. Generated rules are added to the editor and must be validated and applied.
- The Current site section can immediately block all requests to the active HTTP(S) domain. The
  action appends `||domain^` to the saved rule list, validates it, and applies it atomically.
- Blocked-tab auto-close is opt-in. When enabled, HTTP(S) tabs are closed if their hostname or a
  parent hostname has an explicit all-request block such as `||example.com^`. Exact allow rules
  suppress auto-close, and tab URLs are never stored.
- The advanced rule editor accepts the documented ABP-style syntax. Allow rules written there apply
  to matching destination requests regardless of their initiator.
- Use the emergency-disable control to remove this extension's dynamic rules. Re-enabling restores
  the last saved compiled rules.
- Protection status compares installed rules with the saved snapshot. It distinguishes active,
  partial, disabled, unavailable, failed, and no-blocking-rules states.
- Network and cosmetic filtering are both implemented. Cosmetic failures do not change network
  filtering. There are no built-in rule lists; checked-in list templates are empty and disabled.
- Rule input is bounded to 256 KiB and 5,000 parsed rules. The compiler uses a conservative
  5,000-rule dynamic-rule cap; actual browser quotas may be lower.
- The extension declares `activeTab`, `declarativeNetRequest`, `storage`, and `tabs`. The `tabs`
  permission supports opt-in blocked-tab auto-close; observed URLs are used transiently and never
  stored. Its HTTP/HTTPS content script receives page DOM access on every matched site for
  cosmetic filtering and consent handling. It does not store browsing history or visited URLs, but
  installation warnings reflect this broad DOM access.

## Build

From the repository root:

```powershell
pnpm install --frozen-lockfile
pnpm build
pnpm --filter @clearbrowse/extension build:firefox
pnpm --filter @clearbrowse/extension package:firefox
```

The Chromium package is written to `apps/extension/dist/chromium`; the Firefox package is written to
`apps/extension/dist/firefox`. The final command rebuilds and lints the Firefox package, then writes
a versioned `.zip` to `apps/extension/dist/packages` for Mozilla signing. Load the directory
containing `manifest.json` as an unpacked extension. Build output is generated and must not be
committed.

### Load locally

- **Chrome:** Open `chrome://extensions`, enable Developer mode, select **Load unpacked**, and
  choose `apps/extension/dist/chromium`.
- **Edge:** Open `edge://extensions`, enable Developer mode, select **Load unpacked**, and choose
  `apps/extension/dist/chromium`.
- **Firefox desktop:** Open `about:debugging#/runtime/this-firefox`, select **Load Temporary
  Add-on**, and choose `apps/extension/dist/firefox/manifest.json`. Temporary add-ons are removed
  when Firefox exits.

### Install on Firefox for Android

Release and beta builds of Firefox for Android require an extension signed by Mozilla. Unsigned
local build directories and `.zip` files cannot be installed permanently.

1. Run `pnpm --filter @clearbrowse/extension package:firefox`.
2. In the AMO Developer Hub, submit the resulting versioned `.zip` as an unlisted
   self-distributed extension.
3. Keep `clearbrowse@ovalplug.github.io` unchanged in `manifest.firefox.json`; changing it creates a
   different extension for storage and upgrades.
4. Keep `https://ovalplug.github.io/ClearBrowse/updates.json` published. Self-hosted installations
   use the update manifest at this HTTPS URL for future versions. GitHub Pages serves the files in
   `site/`; the initial `site/updates.json` has no releases yet. For each signed release, add an
   entry for the matching version and a stable HTTPS `update_link` to its signed `.xpi`, then deploy
   the updated file. Do not point it at the unsigned ZIP.
5. Wait for Mozilla signing, then download the signed `.xpi` from the submission page.
6. Transfer the signed `.xpi` to the Android device.
7. In Firefox, open **Settings**, then **About Firefox**.
8. Tap the Firefox logo five times to enable the hidden install menu.
9. Open **Settings**, choose **Install Extension from File**, and select the signed `.xpi`.

This packaging workflow does not sign or upload anything. AMO account credentials and submission
approval remain explicit publisher actions. Firefox Android behavior is not claimed until the
manual checks below pass on the actual device and Firefox version.

### GitHub Pages hosting

The repository deploys the static `site/` directory to GitHub Pages from the `main` branch using
GitHub Actions. Enable it once in the repository settings: **Settings → Pages → Build and deployment
→ Source → GitHub Actions**. After that, pushes changing `site/` deploy the site at
`https://ovalplug.github.io/ClearBrowse/`, including the update manifest at
`https://ovalplug.github.io/ClearBrowse/updates.json`.

The checked-in update manifest starts with an empty update list, so it enables hosting but does not
offer an update until a signed XPI URL and version are added. Keep each previous update entry until
the oldest installed version no longer needs to discover a newer release. The URL in the installed
manifest is effectively fixed: if the update-manifest URL changes, existing installations will not
discover the new location automatically.

## Browser targets and limitations

- **Chrome:** Chromium MV3 service worker, minimum version 120.
- **Edge:** Uses the Chromium package; Edge-specific runtime behavior has not been verified.
- **Firefox:** Separate MV3 manifest with module background scripts and minimum versions of Firefox
  140 on desktop and Firefox 142 on Android. These minimums cover the declared data-collection
  metadata. The stable Gecko extension ID is used across updates.

The Firefox background model and DNR API differ from Chromium. Separate manifests and bundles keep
those differences explicit while sharing the same compiler and controller. Bundled Chromium is
covered by automated integration. Chrome, Edge, and Firefox distribution builds, quotas, storage
behavior, and runtime filtering still require manual verification. Build success is not a complete
browser-compatibility claim.

## Manual integration check

For each target browser, load the corresponding build directory and verify:

1. Apply `||example.com^` and navigate to `https://www.example.com/`; confirm the top-level
   navigation is blocked, along with requests to that host.
2. Apply `@@||example.com^` alongside a blocking rule and confirm exception precedence.
3. Add a request-origin exception for `example.com`. It should exempt requests initiated by pages on
   that domain, but a direct address-bar navigation to `example.com` remains blocked by step 1.
4. Use the domain-rule builder to add an allow rule for `example.com` with **Top-level navigation
   only**; apply it and confirm direct navigation is allowed. Remove it afterward.
5. Use the rule builder to block **Navigation away from this domain** for a test origin. Verify
   links within the same site remain available while links to a third-party site are blocked.
6. Navigate to a test site and use **Block all requests to this domain**. Verify future navigation
   to that domain is blocked.
7. Enable blocked-tab auto-close, then navigate to an explicitly blocked domain. Verify the tab
   closes; disable auto-close and verify future blocked navigation leaves the tab open.
8. Submit malformed or unsupported input and confirm the previous working rules remain installed.
9. Disable and re-enable protection; inspect status and confirm the installed rule count changes.
10. Start with no rules and confirm the popup does not claim filtering is active.

Do not advertise browser support until these checks pass on the documented browser versions.

## Automated Chromium integration

The repository provides `pnpm --filter @clearbrowse/extension test:browser`. It builds both bundles,
starts a local fixture server, installs Playwright's Chromium and loads the Chromium bundle, applies
real dynamic rules, verifies block/exception navigation behavior, malformed-input rollback, and
disable/re-enable status.

Google Chrome and Microsoft Edge remove command-line extension side-loading flags, so actual Chrome
and Edge versions are verified through the manual matrix above. Firefox requires a manual or
web-ext integration run because Firefox is not installed in every build environment.

## Cosmetic filtering

Cosmetic rules are parsed as data-only rules and compiled by `@clearbrowse/site-cleanup`. The
content script applies bounded CSS only on matching domains. Cosmetic exceptions remove matching
selectors, and `#?#` procedural/extended selectors are reported unsupported rather than executed.
The popup provides a per-site cosmetic disable control. Cosmetic failure does not alter or disable
network rule installation.

## Cookie consent management

The content script recognizes explicit reject controls for OneTrust, Cookiebot, Didomi,
Usercentrics, and a generic dialog-only `Reject All` flow. It never clicks Accept All or accepts
non-essential cookies. Detection is initially reported as `DETECTED`; a click is
`REJECTION_ATTEMPTED`; removal of both the banner and reject control is required for `REJECTED`.
`VERIFICATION_FAILED`, `UNSUPPORTED`, `ERROR`, and `NOT_DETECTED` remain separate outcomes.
The popup can enable or disable consent handling. Outcome counts are aggregate and local; they do
not store visited domains or full URLs. The content script rechecks DOM mutations for delayed CMPs,
and consent outcomes are sent through the service worker so they cannot overwrite newer extension
configuration.

## Manual popup cleanup

The extension popup offers a user-confirmed `Clear popups from this page` flow. ClearBrowse lists
visible, viewport-covering dialogs with stable DOM identities and lets the user choose a candidate
before removal. The action can apply once for the current document or save a bounded rule for the
current hostname. The popup pre-fills site controls with the active page's hostname and keeps
secondary tools in collapsible sections. A one-time cleanup can be reversed with `Restore page`,
and saved site rules can be deleted from the popup.

Cleanup removes only the selected wrapper and restores the scroll/visibility state that the wrapper
caused. The observer reapplies cleanup if the same selected popup is inserted again. Site recipes
store a hostname, a bounded stable selector, and declared class/style restorations. They never
store page paths, page content, scripts, cookies, or browsing history.

Manual removal is deliberately separate from cookie consent. It does not click an accept, reject,
payment, subscription, or login control, and it is not counted as `REJECTED`. The popup warns that
manual removal does not record consent and may bypass a consent-or-access gate. Automatic cleanup of
consent-or-pay gates remains disabled pending verified rejection and site-specific evidence.
