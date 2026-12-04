# Rule List Lifecycle

**Status:** Shared lifecycle implemented; platform fetch and persistence adapters are not yet
implemented.

## Metadata and provenance

Every list definition carries:

- Stable ID, display name, and category
- Origin (`first-party` or `community`)
- License and attribution text
- Update interval in hours
- Enabled-by-default preference

Installed lists additionally record their version, SHA-256 digest, last attempted update time, and
last successful activation time. Parsed rules retain source ID, origin, version, checksum,
attribution, and available license/category metadata.

Update intervals are scheduling hints, not permission to fetch in the background. The Phase 4
engine exposes explicit refresh; a platform scheduler may be added later with user controls.

## ClearBrowse list document format

Lists use UTF-8 JSON with this shape:

```json
{
  "format": "clearbrowse-rule-list",
  "formatVersion": 1,
  "id": "clearbrowse-ads",
  "version": "0.1.0",
  "rules": ["||ads.example^"]
}
```

Unknown top-level fields, wrong IDs, unsupported format versions, invalid rule arrays, oversized
documents, and any invalid or unsupported rule cause validation to fail. The whole candidate is
rejected; valid lines are not partially activated. Rule strings are parsed as data and never
executed.

The six checked-in category files are empty templates, disabled by default, and provide no
protection until reviewed rules are added. Their `UNLICENSED` metadata prevents redistribution
claims before the project license and content terms are resolved.

## Refresh and activation

1. A platform fetch adapter returns document text and the expected SHA-256 digest.
2. The shared lifecycle validates the digest, envelope, version, and every rule.
3. Only a fully valid list is passed to temporary staging.
4. The storage adapter atomically switches the active version after successful staging.
5. On fetch, integrity, parse, staging, or activation failure, the prior active version remains
   active. Failed staging is discarded; cleanup errors are returned explicitly.
6. The active version remains loadable offline. Manual refresh calls the same lifecycle directly.

`RuleListStorage.activate` must provide atomic semantics: on rejection or process failure, the
previous active version remains available. Temporary files, transactions, and active pointers are
owned by platform adapters and must be tested there.

The digest detects mismatch/corruption against the fetch adapter's expected value. It is not a
signature and does not authenticate a publisher by itself; production fetch adapters must use a
trusted transport and a separately reviewed publisher-integrity strategy.

## Review and redistribution process

Before adding or enabling a non-empty first-party list:

1. Record its category, rule intent, version, source owner, license, attribution, and update cadence.
2. Review every proposed rule against the documented parser subset and test representative
   allow/block cases to avoid overblocking.
3. Keep the change reviewable and include deterministic parser/matcher fixtures for behavior.
4. Have a maintainer review the rule source and update the list version and checksum.
5. Do not enable or distribute the list until licensing and attribution are explicitly approved.

Before bundling any community list:

1. Identify the canonical source and its maintainer.
2. Review the license and redistribution/hosting terms, including attribution requirements.
3. Record the exact source revision, checksum, license, and required notice.
4. Confirm the rules fit the supported safe syntax and add compatibility fixtures.
5. Obtain explicit maintainer approval before copying or packaging any entries.

No community lists are bundled by this repository at this stage.
