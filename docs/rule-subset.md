# Initial Safe Rule Subset

**Status:** Implemented for the shared parser and matcher

The Phase 3 engine accepts a bounded, data-only subset of Adblock Plus-style rules. Downloaded
content is never executed.

## Limits

- Maximum list size: 10 MiB
- Maximum rule count: 100,000
- Maximum line length: 4,096 characters
- Maximum parse time: 5 seconds
- Maximum domain scope: 64 domains
- Maximum cosmetic selector length: 4,096 characters

## Supported network rules

| Syntax                                                                           | Supported behavior                   |
| -------------------------------------------------------------------------------- | ------------------------------------ |
| <code>&#124;&#124;example.com^</code>                                            | Exact domain and subdomains          |
| `example.com`                                                                    | Exact domain and subdomains          |
| <code>@@&#124;&#124;example.com^</code>                                          | Exception/allow rule                 |
| <code>&#124;https://example.com/path&#124;</code>                                | Start/end anchored URL pattern       |
| `*` in a URL pattern                                                             | Bounded wildcard                     |
| `$domain=...`                                                                    | Positive domain context restrictions |
| `$script,image,stylesheet,document,xhr,subdocument,websocket,third-party,~3p,3p` | Bounded resource options             |

The `^` separator is currently accepted only as the final character of a domain rule. Separator
patterns inside URL/path patterns, domain-anchored wildcards, and domain-anchored URL paths are
rejected rather than approximated. Negative `$domain=~...` scopes are also rejected.

IPv4 and normalized IPv6 literals are accepted. Domain names are lowercased and converted to
punycode when the platform URL parser provides an IDN representation.
The shared matcher honors resource-type options. Party-constrained rules require callers to provide
`MatchRequest.isThirdParty`; without that context, those rules are treated as non-applicable.

## Supported cosmetic rules

| Syntax                     | Supported behavior                          |
| -------------------------- | ------------------------------------------- |
| `example.com##.selector`   | Exact-domain cosmetic selector              |
| `example.com#?#.selector`  | Domain cosmetic selector marked as extended |
| `@@example.com##.selector` | Cosmetic allow/exception marker             |

Cosmetic selectors are constrained to selector text and do not execute JavaScript or load code.
Executable HTML, script tags, CSS imports, `url(...)`, and data URLs are rejected.

## Rejected constructs

The parser rejects:

- Regex-only rules
- `$replace`, `$rewrite`, `$csp`, `$badfilter`, `$popup`, `$ping`, and unknown options
- Scriptlets, JavaScript, HTML injection, CSS imports, and redirects
- Procedural or non-deterministic selector behavior
- Lines or lists exceeding the documented limits
- Invalid domains and malformed URL patterns

## Diagnostics

Stable parse diagnostics:

- `MALFORMED`
- `UNSUPPORTED_SYNTAX`
- `INVALID_DOMAIN`
- `LIMIT_EXCEEDED`

Duplicate normalized rules are discarded without creating a diagnostic. Contradictory list rules
are resolved by matcher precedence.

## Match precedence

1. User allow override
2. User block override
3. List exception
4. List block
5. No match

Only domain-representable network rules are returned for DNS compilation. Request matching remains
deterministic for the same rule and request inputs.
