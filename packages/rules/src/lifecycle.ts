import type { ParseDiagnostic, ParsedRule, RuleSource } from '@clearbrowse/shared';
import type { RuleListCategory, RuleListDefinition } from './catalog.js';
import { parseClearBrowseRuleListDocument } from './list-format.js';

export interface RuleListDownload {
  readonly content: string;
  readonly sha256: string;
}

export interface RuleListFetcher {
  fetch(definition: RuleListDefinition): Promise<RuleListDownload>;
}

export interface InstalledRuleList {
  readonly id: string;
  readonly name: string;
  readonly category: RuleListCategory;
  readonly source: RuleListDefinition['source'];
  readonly enabled: boolean;
  readonly license: string;
  readonly attribution: string;
  readonly updateIntervalHours: number;
  readonly version: string;
  readonly checksum: string;
  readonly content: string;
  readonly rules: readonly ParsedRule[];
  readonly activatedAt: string;
  readonly lastAttemptedUpdateAt: string;
}

export interface StagedRuleList {
  readonly token: string;
}

export interface RuleListStorage {
  loadActive(id: string): Promise<InstalledRuleList | null>;
  recordAttempt(id: string, attemptedAt: string): Promise<void>;
  stage(candidate: InstalledRuleList): Promise<StagedRuleList>;
  activate(staged: StagedRuleList): Promise<void>;
  discard(staged: StagedRuleList): Promise<void>;
}

export type RuleListUpdateState =
  | 'activated'
  | 'fetch-failed'
  | 'checksum-failed'
  | 'invalid-document'
  | 'rule-validation-failed'
  | 'stage-failed'
  | 'activation-failed'
  | 'storage-failed'
  | 'invalid-definition';

export interface RuleListUpdateResult {
  readonly state: RuleListUpdateState;
  readonly attemptedAt: string;
  readonly active: InstalledRuleList | null;
  readonly previousVersionRetained: boolean;
  readonly diagnostics: readonly ParseDiagnostic[];
  readonly errorCode?: string;
  readonly cleanupError?: string;
}

export type OfflineRuleListResult =
  | { readonly state: 'loaded'; readonly active: InstalledRuleList }
  | { readonly state: 'unavailable'; readonly active: null }
  | { readonly state: 'storage-failed'; readonly active: null };

export interface RuleListUpdateOptions {
  readonly now?: () => Date;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function validateRuleListDefinition(value: unknown): value is RuleListDefinition {
  if (!isRecord(value)) return false;
  const definition = value;
  const allowedFields = [
    'id',
    'name',
    'category',
    'source',
    'license',
    'attribution',
    'updateIntervalHours',
    'enabledByDefault',
  ];
  if (Object.keys(definition).some((key) => !allowedFields.includes(key))) return false;
  return (
    typeof definition.id === 'string' &&
    /^[a-z0-9][a-z0-9-]{0,63}$/u.test(definition.id) &&
    typeof definition.name === 'string' &&
    definition.name.trim().length > 0 &&
    typeof definition.category === 'string' &&
    ['ads', 'trackers', 'cookies', 'annoyances', 'malware', 'custom'].includes(
      definition.category,
    ) &&
    (definition.source === 'first-party' || definition.source === 'community') &&
    typeof definition.license === 'string' &&
    definition.license.trim().length > 0 &&
    typeof definition.attribution === 'string' &&
    definition.attribution.trim().length > 0 &&
    typeof definition.updateIntervalHours === 'number' &&
    Number.isSafeInteger(definition.updateIntervalHours) &&
    definition.updateIntervalHours >= 1 &&
    definition.updateIntervalHours <= 8760 &&
    typeof definition.enabledByDefault === 'boolean'
  );
}

async function sha256(content: string): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error('Web Crypto SHA-256 is unavailable');
  const digest = await subtle.digest('SHA-256', new TextEncoder().encode(content));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function isSha256(value: string): boolean {
  return /^[a-f0-9]{64}$/iu.test(value);
}

function createSource(
  definition: RuleListDefinition,
  version: string,
  checksum: string,
): RuleSource {
  return {
    id: definition.id,
    kind: definition.source,
    version,
    checksum,
    attribution: definition.attribution,
    license: definition.license,
    category: definition.category,
    updateIntervalHours: definition.updateIntervalHours,
  };
}

function result(
  state: RuleListUpdateState,
  attemptedAt: string,
  active: InstalledRuleList | null,
  diagnostics: readonly ParseDiagnostic[] = [],
  errorCode?: string,
  cleanupError?: string,
): RuleListUpdateResult {
  return {
    state,
    attemptedAt,
    active,
    previousVersionRetained: active !== null && state !== 'activated',
    diagnostics,
    ...(errorCode === undefined ? {} : { errorCode }),
    ...(cleanupError === undefined ? {} : { cleanupError }),
  };
}

export async function refreshRuleList(
  definition: RuleListDefinition,
  fetcher: RuleListFetcher,
  storage: RuleListStorage,
  options: RuleListUpdateOptions = {},
): Promise<RuleListUpdateResult> {
  const attemptedAt = (options.now?.() ?? new Date()).toISOString();
  if (!validateRuleListDefinition(definition)) {
    return result('invalid-definition', attemptedAt, null, [], 'INVALID_DEFINITION');
  }

  let active: InstalledRuleList | null;
  try {
    active = await storage.loadActive(definition.id);
  } catch {
    return result('storage-failed', attemptedAt, null, [], 'LOAD_ACTIVE_FAILED');
  }
  try {
    await storage.recordAttempt(definition.id, attemptedAt);
  } catch {
    return result('storage-failed', attemptedAt, active, [], 'RECORD_ATTEMPT_FAILED');
  }

  let download: RuleListDownload;
  try {
    download = await fetcher.fetch(definition);
  } catch {
    return result('fetch-failed', attemptedAt, active, [], 'FETCH_FAILED');
  }

  if (
    typeof download.content !== 'string' ||
    typeof download.sha256 !== 'string' ||
    !isSha256(download.sha256)
  ) {
    return result('checksum-failed', attemptedAt, active, [], 'INVALID_CHECKSUM_FORMAT');
  }

  let actualChecksum: string;
  try {
    actualChecksum = await sha256(download.content);
  } catch {
    return result('checksum-failed', attemptedAt, active, [], 'CHECKSUM_UNAVAILABLE');
  }
  if (actualChecksum !== download.sha256.toLowerCase()) {
    return result('checksum-failed', attemptedAt, active, [], 'CHECKSUM_MISMATCH');
  }

  let envelope: unknown;
  try {
    envelope = JSON.parse(download.content) as unknown;
  } catch {
    return result('invalid-document', attemptedAt, active, [], 'INVALID_JSON');
  }
  if (!isRecord(envelope) || typeof envelope.version !== 'string') {
    return result('invalid-document', attemptedAt, active, [], 'INVALID_ENVELOPE');
  }
  const version = envelope.version;
  const source = createSource(definition, version, actualChecksum);
  const parsed = parseClearBrowseRuleListDocument(download.content, definition.id, source);
  if (!parsed.document) {
    return result('invalid-document', attemptedAt, active, parsed.diagnostics, 'INVALID_DOCUMENT');
  }
  if (parsed.diagnostics.length > 0) {
    return result(
      'rule-validation-failed',
      attemptedAt,
      active,
      parsed.diagnostics,
      'RULE_VALIDATION_FAILED',
    );
  }

  const candidate: InstalledRuleList = {
    id: definition.id,
    name: definition.name,
    category: definition.category,
    source: definition.source,
    enabled: definition.enabledByDefault,
    license: definition.license,
    attribution: definition.attribution,
    updateIntervalHours: definition.updateIntervalHours,
    version: parsed.document.version,
    checksum: actualChecksum,
    content: download.content,
    rules: parsed.rules,
    activatedAt: attemptedAt,
    lastAttemptedUpdateAt: attemptedAt,
  };

  let staged: StagedRuleList;
  try {
    staged = await storage.stage(candidate);
  } catch {
    return result('stage-failed', attemptedAt, active, [], 'STAGE_FAILED');
  }

  try {
    await storage.activate(staged);
  } catch {
    let cleanupError: string | undefined;
    try {
      await storage.discard(staged);
    } catch {
      cleanupError = 'STAGED_VERSION_CLEANUP_FAILED';
    }
    return result(
      'activation-failed',
      attemptedAt,
      active,
      [],
      'ATOMIC_ACTIVATION_FAILED',
      cleanupError,
    );
  }

  return result('activated', attemptedAt, candidate);
}

export async function loadActiveRuleListOffline(
  storage: RuleListStorage,
  id: string,
): Promise<OfflineRuleListResult> {
  try {
    const active = await storage.loadActive(id);
    return active === null ? { state: 'unavailable', active: null } : { state: 'loaded', active };
  } catch {
    return { state: 'storage-failed', active: null };
  }
}
