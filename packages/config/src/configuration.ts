import { normalizeHostname } from '@clearbrowse/rules';

export interface ProtectionPreferences {
  readonly ads: boolean;
  readonly trackers: boolean;
  readonly cookies: boolean;
  readonly annoyances: boolean;
  readonly malware: boolean;
}

export type RuleListCategory = 'ads' | 'trackers' | 'cookies' | 'annoyances' | 'malware' | 'custom';

export interface RuleListMetadata {
  readonly id: string;
  readonly name: string;
  readonly enabled: boolean;
  readonly source: 'first-party' | 'community';
  readonly category?: RuleListCategory;
  readonly version: string;
  readonly license?: string;
  readonly updateIntervalHours?: number;
  readonly checksum?: string;
  readonly attribution: string;
  readonly lastAttemptedUpdateAt?: string;
  readonly lastSuccessfulUpdateAt?: string;
}

export interface AllowBlockOverride {
  readonly id: string;
  readonly domain: string;
  readonly action: 'allow' | 'block';
}

export interface UpdateMetadata {
  readonly lastAttemptAt?: string;
  readonly lastSuccessfulAt?: string;
  readonly offlineMode: boolean;
}

export interface AggregateCounters {
  readonly blockedRequests: number;
  readonly blockedDomains: number;
  readonly cookieRejections: number;
  readonly updatedAt: string;
}

export interface ClearBrowseConfiguration {
  readonly schemaVersion: 1;
  readonly protection: ProtectionPreferences;
  readonly ruleLists: readonly RuleListMetadata[];
  readonly overrides: readonly AllowBlockOverride[];
  readonly updates: UpdateMetadata;
  readonly counters: AggregateCounters;
}

export type ConfigurationDiagnosticCode =
  'INVALID_JSON' | 'INVALID_VALUE' | 'UNKNOWN_FIELD' | 'UNSUPPORTED_VERSION' | 'PRIVACY_FIELD';

export interface ConfigurationDiagnostic {
  readonly code: ConfigurationDiagnosticCode;
  readonly path: string;
  readonly message: string;
}

export type ConfigurationLoadResult =
  | { readonly ok: true; readonly value: ClearBrowseConfiguration }
  | { readonly ok: false; readonly diagnostics: readonly ConfigurationDiagnostic[] };

export interface ConfigurationPersistence {
  load(): Promise<string | null>;
  save(serialized: string): Promise<void>;
}

const prohibitedPrivacyFields = new Set([
  'url',
  'urls',
  'history',
  'browsingHistory',
  'fullUrl',
  'fullUrls',
  'visitedUrls',
]);

const defaultConfiguration = (): ClearBrowseConfiguration => ({
  schemaVersion: 1,
  protection: {
    ads: true,
    trackers: true,
    cookies: true,
    annoyances: true,
    malware: true,
  },
  ruleLists: [],
  overrides: [],
  updates: { offlineMode: false },
  counters: {
    blockedRequests: 0,
    blockedDomains: 0,
    cookieRejections: 0,
    updatedAt: new Date(0).toISOString(),
  },
});

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isBoolean = (value: unknown): value is boolean => typeof value === 'boolean';

const isNonNegativeInteger = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

const isString = (value: unknown): value is string => typeof value === 'string' && value.length > 0;
const isRuleListCategory = (value: unknown): value is RuleListCategory =>
  value === 'ads' ||
  value === 'trackers' ||
  value === 'cookies' ||
  value === 'annoyances' ||
  value === 'malware' ||
  value === 'custom';

const isIsoTimestamp = (value: unknown): value is string =>
  typeof value === 'string' &&
  /^\d{4}-\d{2}-\d{2}T/.test(value) &&
  Number.isFinite(Date.parse(value));

function diagnostic(
  code: ConfigurationDiagnosticCode,
  path: string,
  message: string,
): ConfigurationDiagnostic {
  return { code, path, message };
}

function validateKeys(
  value: Record<string, unknown>,
  allowed: readonly string[],
  path: string,
  diagnostics: ConfigurationDiagnostic[],
): void {
  for (const key of Object.keys(value)) {
    if (prohibitedPrivacyFields.has(key)) {
      diagnostics.push(
        diagnostic('PRIVACY_FIELD', `${path}.${key}`, 'Full URL or history data is prohibited'),
      );
    } else if (!allowed.includes(key)) {
      diagnostics.push(
        diagnostic('UNKNOWN_FIELD', `${path}.${key}`, 'Unknown configuration field'),
      );
    }
  }
}

function validateProtection(
  value: unknown,
  diagnostics: ConfigurationDiagnostic[],
): ProtectionPreferences | null {
  if (!isObject(value)) {
    diagnostics.push(diagnostic('INVALID_VALUE', 'protection', 'Expected an object'));
    return null;
  }

  const keys = ['ads', 'trackers', 'cookies', 'annoyances', 'malware'] as const;
  validateKeys(value, keys, 'protection', diagnostics);
  for (const key of keys) {
    if (!isBoolean(value[key])) {
      diagnostics.push(diagnostic('INVALID_VALUE', `protection.${key}`, 'Expected a boolean'));
      return null;
    }
  }

  return {
    ads: value.ads as boolean,
    trackers: value.trackers as boolean,
    cookies: value.cookies as boolean,
    annoyances: value.annoyances as boolean,
    malware: value.malware as boolean,
  };
}

function validateRuleLists(
  value: unknown,
  diagnostics: ConfigurationDiagnostic[],
): readonly RuleListMetadata[] | null {
  if (!Array.isArray(value)) {
    diagnostics.push(diagnostic('INVALID_VALUE', 'ruleLists', 'Expected an array'));
    return null;
  }

  const lists: RuleListMetadata[] = [];
  for (const [index, item] of value.entries()) {
    const path = `ruleLists.${index}`;
    if (!isObject(item)) {
      diagnostics.push(diagnostic('INVALID_VALUE', path, 'Expected an object'));
      return null;
    }
    validateKeys(
      item,
      [
        'id',
        'name',
        'enabled',
        'source',
        'category',
        'version',
        'license',
        'updateIntervalHours',
        'checksum',
        'attribution',
        'lastAttemptedUpdateAt',
        'lastSuccessfulUpdateAt',
      ],
      path,
      diagnostics,
    );
    if (
      !isString(item.id) ||
      !isString(item.name) ||
      !isBoolean(item.enabled) ||
      (item.source !== 'first-party' && item.source !== 'community') ||
      !isString(item.version) ||
      !isString(item.attribution) ||
      (item.category !== undefined && !isRuleListCategory(item.category)) ||
      (item.license !== undefined && !isString(item.license)) ||
      (item.updateIntervalHours !== undefined &&
        (!Number.isSafeInteger(item.updateIntervalHours) ||
          (item.updateIntervalHours as number) < 1 ||
          (item.updateIntervalHours as number) > 8760))
    ) {
      diagnostics.push(diagnostic('INVALID_VALUE', path, 'Invalid rule-list metadata'));
      return null;
    }

    const checksum = item.checksum;
    if (checksum !== undefined && !isString(checksum)) {
      diagnostics.push(diagnostic('INVALID_VALUE', `${path}.checksum`, 'Expected a string'));
      return null;
    }
    const lastSuccessfulUpdateAt = item.lastSuccessfulUpdateAt;
    const lastAttemptedUpdateAt = item.lastAttemptedUpdateAt;
    if (
      (lastSuccessfulUpdateAt !== undefined && !isIsoTimestamp(lastSuccessfulUpdateAt)) ||
      (lastAttemptedUpdateAt !== undefined && !isIsoTimestamp(lastAttemptedUpdateAt))
    ) {
      diagnostics.push(
        diagnostic('INVALID_VALUE', path, 'Update timestamps must be ISO timestamps'),
      );
      return null;
    }

    lists.push({
      id: item.id,
      name: item.name,
      enabled: item.enabled,
      source: item.source,
      version: item.version,
      attribution: item.attribution,
      ...(isRuleListCategory(item.category) ? { category: item.category } : {}),
      ...(item.license === undefined ? {} : { license: item.license as string }),
      ...(item.updateIntervalHours === undefined
        ? {}
        : { updateIntervalHours: item.updateIntervalHours as number }),
      ...(checksum === undefined ? {} : { checksum }),
      ...(lastAttemptedUpdateAt === undefined
        ? {}
        : { lastAttemptedUpdateAt: lastAttemptedUpdateAt as string }),
      ...(lastSuccessfulUpdateAt === undefined ? {} : { lastSuccessfulUpdateAt }),
    });
  }
  return lists;
}

function validateOverrides(
  value: unknown,
  diagnostics: ConfigurationDiagnostic[],
): readonly AllowBlockOverride[] | null {
  if (!Array.isArray(value)) {
    diagnostics.push(diagnostic('INVALID_VALUE', 'overrides', 'Expected an array'));
    return null;
  }

  const overrides: AllowBlockOverride[] = [];
  for (const [index, item] of value.entries()) {
    const path = `overrides.${index}`;
    if (!isObject(item)) {
      diagnostics.push(diagnostic('INVALID_VALUE', path, 'Expected an object'));
      return null;
    }
    validateKeys(item, ['id', 'domain', 'action'], path, diagnostics);
    if (
      !isString(item.id) ||
      !isString(item.domain) ||
      (item.action !== 'allow' && item.action !== 'block')
    ) {
      diagnostics.push(diagnostic('INVALID_VALUE', path, 'Invalid allow/block override'));
      return null;
    }
    const domain = item.domain.trim();
    if (
      !domain ||
      domain !== item.domain ||
      /\s|[/?#@*]/u.test(domain) ||
      (domain.includes(':') && !/^(\[[0-9a-f:.]+\]|[0-9a-f:.]*:[0-9a-f:.]+)$/iu.test(domain))
    ) {
      diagnostics.push(diagnostic('INVALID_VALUE', `${path}.domain`, 'Invalid override domain'));
      return null;
    }
    const normalized = normalizeHostname(domain);
    if (!normalized) {
      diagnostics.push(diagnostic('INVALID_VALUE', `${path}.domain`, 'Invalid override domain'));
      return null;
    }
    overrides.push({ id: item.id, domain: normalized, action: item.action });
  }
  return overrides;
}

function validateUpdates(
  value: unknown,
  diagnostics: ConfigurationDiagnostic[],
): UpdateMetadata | null {
  if (!isObject(value)) {
    diagnostics.push(diagnostic('INVALID_VALUE', 'updates', 'Expected an object'));
    return null;
  }
  validateKeys(value, ['lastAttemptAt', 'lastSuccessfulAt', 'offlineMode'], 'updates', diagnostics);
  if (!isBoolean(value.offlineMode)) {
    diagnostics.push(diagnostic('INVALID_VALUE', 'updates.offlineMode', 'Expected a boolean'));
    return null;
  }
  for (const key of ['lastAttemptAt', 'lastSuccessfulAt'] as const) {
    if (value[key] !== undefined && !isIsoTimestamp(value[key])) {
      diagnostics.push(diagnostic('INVALID_VALUE', `updates.${key}`, 'Expected an ISO timestamp'));
      return null;
    }
  }

  return {
    ...(value.lastAttemptAt === undefined ? {} : { lastAttemptAt: value.lastAttemptAt as string }),
    ...(value.lastSuccessfulAt === undefined
      ? {}
      : { lastSuccessfulAt: value.lastSuccessfulAt as string }),
    offlineMode: value.offlineMode,
  };
}

function validateCounters(
  value: unknown,
  diagnostics: ConfigurationDiagnostic[],
): AggregateCounters | null {
  if (!isObject(value)) {
    diagnostics.push(diagnostic('INVALID_VALUE', 'counters', 'Expected an object'));
    return null;
  }
  validateKeys(
    value,
    ['blockedRequests', 'blockedDomains', 'cookieRejections', 'updatedAt'],
    'counters',
    diagnostics,
  );
  for (const key of ['blockedRequests', 'blockedDomains', 'cookieRejections'] as const) {
    if (!isNonNegativeInteger(value[key])) {
      diagnostics.push(
        diagnostic('INVALID_VALUE', `counters.${key}`, 'Expected a non-negative integer'),
      );
      return null;
    }
  }
  if (!isIsoTimestamp(value.updatedAt)) {
    diagnostics.push(
      diagnostic('INVALID_VALUE', 'counters.updatedAt', 'Expected an ISO timestamp'),
    );
    return null;
  }

  return {
    blockedRequests: value.blockedRequests as number,
    blockedDomains: value.blockedDomains as number,
    cookieRejections: value.cookieRejections as number,
    updatedAt: value.updatedAt as string,
  };
}

export function validateConfiguration(value: unknown): ConfigurationLoadResult {
  const diagnostics: ConfigurationDiagnostic[] = [];
  if (!isObject(value)) {
    return {
      ok: false,
      diagnostics: [diagnostic('INVALID_VALUE', '$', 'Expected a configuration object')],
    };
  }

  validateKeys(
    value,
    ['schemaVersion', 'protection', 'ruleLists', 'overrides', 'updates', 'counters'],
    '$',
    diagnostics,
  );
  if (value.schemaVersion !== 1) {
    diagnostics.push(
      diagnostic('UNSUPPORTED_VERSION', 'schemaVersion', 'Configuration schema version must be 1'),
    );
  }

  const protection = validateProtection(value.protection, diagnostics);
  const ruleLists = validateRuleLists(value.ruleLists, diagnostics);
  const overrides = validateOverrides(value.overrides, diagnostics);
  const updates = validateUpdates(value.updates, diagnostics);
  const counters = validateCounters(value.counters, diagnostics);

  if (
    diagnostics.length > 0 ||
    protection === null ||
    ruleLists === null ||
    overrides === null ||
    updates === null ||
    counters === null
  ) {
    return { ok: false, diagnostics };
  }

  return {
    ok: true,
    value: {
      schemaVersion: 1,
      protection,
      ruleLists,
      overrides,
      updates,
      counters,
    },
  };
}

function migrateLegacyConfiguration(value: Record<string, unknown>): unknown {
  const defaults = defaultConfiguration();
  return {
    schemaVersion: 1,
    protection: isObject(value.protection) ? value.protection : defaults.protection,
    ruleLists: Array.isArray(value.ruleLists) ? value.ruleLists : defaults.ruleLists,
    overrides: Array.isArray(value.overrides) ? value.overrides : defaults.overrides,
    updates: isObject(value.updates) ? value.updates : defaults.updates,
    counters: isObject(value.counters) ? value.counters : defaults.counters,
  };
}

export function parseConfiguration(input: string): ConfigurationLoadResult {
  let value: unknown;
  try {
    value = JSON.parse(input) as unknown;
  } catch {
    return {
      ok: false,
      diagnostics: [diagnostic('INVALID_JSON', '$', 'Configuration is not valid JSON')],
    };
  }

  if (!isObject(value)) {
    return validateConfiguration(value);
  }
  if (value.schemaVersion === undefined || value.schemaVersion === 0) {
    return validateConfiguration(migrateLegacyConfiguration(value));
  }
  return validateConfiguration(value);
}

export function serializeConfiguration(
  configuration: ClearBrowseConfiguration,
): ConfigurationLoadResult & { readonly serialized?: string } {
  const validated = validateConfiguration(configuration);
  if (!validated.ok) {
    return validated;
  }
  return { ...validated, serialized: JSON.stringify(validated.value, null, 2) };
}
