# Phase 1 Architecture Decisions

**Status:** Proposed
**Scope:** Browser targeting, rule formats, shared contracts, and local application communication

These decisions are implementation inputs for later phases. They do not claim that any browser,
DNS, VPN, or dashboard behavior has been implemented.

## 1. Browser and WebExtension targets

### Chrome

- Target Manifest V3.
- Use `declarativeNetRequest` for supported network rules.
- Keep least-privilege host permissions.
- Report rules excluded by browser quotas or unsupported syntax as compiler diagnostics.
- Do not infer page navigation or cosmetic behavior from network-rule results.

### Microsoft Edge

- Target Chromium Edge Manifest V3.
- Reuse the Chrome adapter unless Edge-specific verification identifies a behavior or quota
  difference.
- Validate behavior through browser integration tests before claiming support.

### Firefox

- Use the appropriate WebExtensions APIs and Firefox-specific manifest adaptation.
- Preserve the shared rule semantics; do not make Firefox compilation the source of truth.
- Verify Manifest V3 support, storage behavior, rule limits, and API availability at the pinned
  Firefox version used for testing.
- If a rule is not representable, return a diagnostic rather than silently changing its meaning.

### Browser support acceptance

- Chrome and Edge can compile and apply the documented initial network subset.
- Firefox can adapt the same normalized rules without changing shared precedence.
- Browser integration tests cover allow, block, exception, upgrade, and offline behavior.
- Unsupported browser APIs or quotas are visible in status output.
- Browser protection remains usable if the native DNS service is unavailable.

Migration cost: changing browser manifests or permission models requires browser integration
retesting and an explicit storage/upgrade migration if extension identifiers or local schemas change.

## 2. Initial Adblock Plus-compatible rule subset

The parser's initial input is a constrained Adblock Plus-style subset. Unsupported constructs must
be rejected with a stable source-line diagnostic.

### Supported initially

| Syntax                                        | Meaning                                                           |
| --------------------------------------------- | ----------------------------------------------------------------- |
| `                                             |                                                                   | example.com^` | Block a domain and its subdomains |
| `                                             | https://example.com/path                                          | `             | Exact or anchored URL pattern     |
| `@@                                           |                                                                   | example.com^` | Allow/exception rule              |
| `@@\|https://example.com/path\|`              | Anchored allow/exception rule                                     |
| `example.com##.selector`                      | Cosmetic selector for an exact domain                             |
| `example.com#?#.selector`                     | Cosmetic selector containing a constrained supported pseudo-class |
| `domain=example.com\|another.example`         | Restrict a rule to a set of domain contexts                       |
| Basic network separator and wildcard patterns | Match bounded request patterns                                    |
| Basic resource options                        | Compile only options the target adapter explicitly supports       |

The precise grammar and limits will be frozen during Phase 3. The engine must represent parsed
rules independently of browser-specific compilation.

### Rejected initially

- JavaScript, scriptlets, HTML injection, redirects, and inline code.
- `$replace`, `$rewrite`, `$csp`, and `$badfilter`.
- Regex-only constructs with no documented bounded representation.
- Procedural cosmetic filters and non-deterministic selector extensions.
- Nested, recursive, encrypted, or otherwise executable list syntax.
- Unknown or conflicting options.
- Rules that exceed documented line, list, nesting, parse-time, or platform-rule limits.

Source files and individual lines are data. Rule content must never be passed to `eval`,
`Function`, a shell, or an unsafe dynamic execution API.

### Compiler diagnostics

Every platform compiler must distinguish at least:

- `SUPPORTED`: the rule has a representable compiler output.
- `UNSUPPORTED_SYNTAX`: the shared parser recognizes or rejects syntax this platform cannot use.
- `QUOTA_LIMIT`: the platform cannot add the rule under its current limits.
- `CONFLICT`: a platform-specific precedence or duplicate resolution conflict exists.
- `SAFE_DOMAIN_ONLY`: the rule is valid for browser matching but cannot be represented safely as
  a DNS domain rule.

Diagnostics include a stable code, source list ID, source line, normalized rule ID, and
human-readable reason. The compiler must not silently downgrade an exception or cosmetic behavior
to an unrelated network rule.

### Acceptance

- Malformed and unsafe input returns diagnostics instead of throwing or executing.
- DNS compilation includes only domain-representable rules.
- Browser compilation reports semantic loss and never claims full application when it was partial.
- The same normalized match result is reused across platforms where their capabilities overlap.

Migration cost: widening or changing the parser grammar requires versioned configuration, parser
fixture updates, and recompilation of stored normalized rules.

## 3. Stable shared contracts

The TypeScript packages should expose domain types similar to these contracts. These are
architecture contracts, not an implementation or claim of a current package API.

```ts
type RuleKind = 'block' | 'allow' | 'cosmetic';
type RuleSourceKind = 'first-party' | 'community' | 'user';

interface RuleSource {
  id: string;
  kind: RuleSourceKind;
  version: string;
  checksum: string;
  attribution: string;
}

interface ParsedRule {
  id: string;
  kind: RuleKind;
  normalized: string;
  source: RuleSource;
  sourceLine: number;
  domainScope?: readonly string[];
  domainRepresentable: boolean;
}

interface ParseDiagnostic {
  code: 'MALFORMED' | 'UNSUPPORTED_SYNTAX' | 'INVALID_DOMAIN' | 'LIMIT_EXCEEDED';
  ruleId?: string;
  sourceLine: number;
  message: string;
}

interface MatchRequest {
  hostname: string;
  url: string;
  topLevelHostname?: string;
  resourceType: string;
  port?: number;
  scheme: 'http' | 'https';
}

interface MatchDecision {
  action: 'allow' | 'block' | 'none';
  matchedRuleId?: string;
  reason: 'user-allow' | 'user-block' | 'list-exception' | 'list-block';
}

interface CompilerDiagnostic {
  code: 'SUPPORTED' | 'UNSUPPORTED_SYNTAX' | 'QUOTA_LIMIT' | 'CONFLICT' | 'SAFE_DOMAIN_ONLY';
  ruleId: string;
  sourceLine: number;
  message: string;
}

interface PlatformCompiler {
  compile(rules: readonly ParsedRule[]): {
    appliedRuleIds: readonly string[];
    diagnostics: readonly CompilerDiagnostic[];
  };
}
```

Required semantics:

- Hostnames are normalized once and used consistently across platforms.
- User allow rules take precedence over user block rules.
- An allow rule is an explicit exception; list exceptions do not silently remove user blocks.
- DNS matching receives only `domainRepresentable` rules.
- Requests without a match return `none`.
- The match result and diagnostics are deterministic for the same inputs.
- Source-list metadata remains attached to parsed rules for provenance and diagnostics.

## 4. Local configuration and dashboard communication

### Ownership by platform

- The browser extension owns extension-local protection preferences, per-site browser controls, and
  browser-aggregate counters.
- Windows owns Windows-only DNS status, adapter ownership, resolver status, and Windows aggregate
  statistics.
- Android owns Android-only VPN status, consent, resolver status, and Android aggregate
  statistics.
- The TypeScript shared package owns schemas, validation, migration, normalization, and platform-
  neutral model types.
- Platform applications own persistence implementations. Browser storage, SQLite, Room, and local
  configuration APIs must not leak into the shared package.

### Privacy boundary

- No browsing history or full-URL fields are accepted by configuration schemas.
- Statistics are coarse, aggregate, and local by default.
- Settings and counters must not be uploaded unless a later, separate opt-in sync design is added.
- Cookie status is modeled as outcome state and aggregate counts, not captured page history.

### Dashboard transport

- The dashboard is a local interface. Its primary integration is a local IPC or loopback API owned
  by each native application.
- Browser access to native applications must use an explicitly reviewed extension/native messaging
  bridge if needed.
- The optional FastAPI backend is never required for filtering or local status.
- Local HTTP services must bind only to loopback or an authenticated local transport. They must not
  expose unrestricted network endpoints.
- Communication failures are displayed as unavailable status; they must not be interpreted as
  protection success.

### Dashboard acceptance

- Browser-only operation does not require Windows or Android services.
- Native status is clear when a service is stopped, unavailable, or uncertain.
- No full URLs or browsing history cross the dashboard or bridge.
- Local transport failures fall back to visible offline/unavailable states.
- A later backend can add distribution or sync only as an optional feature.
