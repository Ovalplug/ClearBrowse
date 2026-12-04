import { describe, expect, it } from 'vitest';
import {
  FIRST_PARTY_RULE_LISTS,
  loadActiveRuleListOffline,
  refreshRuleList,
  validateRuleListDefinition,
  type InstalledRuleList,
  type RuleListDefinition,
  type RuleListDownload,
  type RuleListFetcher,
  type RuleListStorage,
  type StagedRuleList,
} from '../src/index.js';

const definition = FIRST_PARTY_RULE_LISTS[0] as RuleListDefinition;
const timestamp = '2026-12-04T22:00:00.000Z';

function document(version: string, rules: readonly string[]): string {
  return JSON.stringify({
    format: 'clearbrowse-rule-list',
    formatVersion: 1,
    id: definition.id,
    version,
    rules,
  });
}

async function checksum(content: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(content));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

class MemoryStorage implements RuleListStorage {
  active: InstalledRuleList | null = null;
  staged: InstalledRuleList | null = null;
  attempts: string[] = [];
  failStage = false;
  failActivate = false;
  failDiscard = false;
  discarded = false;

  async loadActive(): Promise<InstalledRuleList | null> {
    return this.active;
  }

  async recordAttempt(_id: string, attemptedAt: string): Promise<void> {
    this.attempts.push(attemptedAt);
    if (this.active) {
      this.active = { ...this.active, lastAttemptedUpdateAt: attemptedAt };
    }
  }

  async stage(candidate: InstalledRuleList): Promise<StagedRuleList> {
    if (this.failStage) throw new Error('test stage failure');
    this.staged = candidate;
    return { token: 'staged' };
  }

  async activate(): Promise<void> {
    if (this.failActivate) throw new Error('test activation failure');
    if (!this.staged) throw new Error('no staged version');
    this.active = this.staged;
    this.staged = null;
  }

  async discard(): Promise<void> {
    if (this.failDiscard) throw new Error('test discard failure');
    this.discarded = true;
    this.staged = null;
  }
}

function fetcher(download: RuleListDownload | Error): RuleListFetcher {
  return {
    async fetch() {
      if (download instanceof Error) throw download;
      return download;
    },
  };
}

async function createDownload(content: string): Promise<RuleListDownload> {
  return { content, sha256: await checksum(content) };
}

describe('rule list lifecycle', () => {
  it('defines attributed first-party categories without enabling empty templates', () => {
    expect(FIRST_PARTY_RULE_LISTS).toHaveLength(6);
    expect(FIRST_PARTY_RULE_LISTS.every(validateRuleListDefinition)).toBe(true);
    expect(FIRST_PARTY_RULE_LISTS.every((list) => !list.enabledByDefault)).toBe(true);
    expect(FIRST_PARTY_RULE_LISTS.every((list) => list.license.startsWith('UNLICENSED'))).toBe(
      true,
    );
  });

  it('rejects invalid list definitions before accessing storage', async () => {
    const storage = new MemoryStorage();
    const invalid = { ...definition, updateIntervalHours: 0 };
    const result = await refreshRuleList(invalid, fetcher(new Error('must not fetch')), storage);
    expect(result.state).toBe('invalid-definition');
    expect(storage.attempts).toEqual([]);
  });

  it('validates, stages, and activates a list with provenance and timestamps', async () => {
    const storage = new MemoryStorage();
    const content = document('1.0.0', ['||ads.example^']);
    const result = await refreshRuleList(
      definition,
      fetcher(await createDownload(content)),
      storage,
      { now: () => new Date(timestamp) },
    );

    expect(result.state).toBe('activated');
    expect(result.active?.rules).toHaveLength(1);
    expect(result.active?.enabled).toBe(false);
    expect(result.active?.rules[0]?.source.license).toBe(definition.license);
    expect(result.active?.activatedAt).toBe(timestamp);
    expect(storage.attempts).toEqual([timestamp]);
    expect(storage.active?.version).toBe('1.0.0');
  });

  it('rejects a checksum mismatch and retains the active version', async () => {
    const storage = new MemoryStorage();
    const existing = await createDownload(document('old', ['||old.example^']));
    const seeded = await refreshRuleList(definition, fetcher(existing), storage);
    expect(seeded.state).toBe('activated');

    const result = await refreshRuleList(
      definition,
      fetcher({ content: document('new', ['||new.example^']), sha256: '0'.repeat(64) }),
      storage,
      { now: () => new Date(timestamp) },
    );
    expect(result.state).toBe('checksum-failed');
    expect(result.previousVersionRetained).toBe(true);
    expect(storage.active?.version).toBe('old');
  });

  it('reports fetch, document, and rule validation failures without replacing active rules', async () => {
    const storage = new MemoryStorage();
    await refreshRuleList(
      definition,
      fetcher(await createDownload(document('good', ['||good.example^']))),
      storage,
    );

    const unavailable = await refreshRuleList(definition, fetcher(new Error('offline')), storage);
    expect(unavailable.state).toBe('fetch-failed');
    expect(unavailable.previousVersionRetained).toBe(true);

    const invalidDocument = await refreshRuleList(
      definition,
      fetcher(await createDownload('{"wrong":true}')),
      storage,
    );
    expect(invalidDocument.state).toBe('invalid-document');

    const invalidRules = await refreshRuleList(
      definition,
      fetcher(await createDownload(document('bad', ['||bad.example^$rewrite=x']))),
      storage,
    );
    expect(invalidRules.state).toBe('rule-validation-failed');
    expect(invalidRules.diagnostics.length).toBeGreaterThan(0);
    expect(storage.active?.version).toBe('good');
  });

  it('retains the active version when staging or atomic activation fails', async () => {
    const storage = new MemoryStorage();
    await refreshRuleList(
      definition,
      fetcher(await createDownload(document('old', ['||old.example^']))),
      storage,
    );

    storage.failStage = true;
    const stageFailure = await refreshRuleList(
      definition,
      fetcher(await createDownload(document('new', ['||new.example^']))),
      storage,
    );
    expect(stageFailure.state).toBe('stage-failed');
    expect(storage.active?.version).toBe('old');

    storage.failStage = false;
    storage.failActivate = true;
    const activationFailure = await refreshRuleList(
      definition,
      fetcher(await createDownload(document('new', ['||new.example^']))),
      storage,
    );
    expect(activationFailure.state).toBe('activation-failed');
    expect(storage.active?.version).toBe('old');
    expect(storage.discarded).toBe(true);
  });

  it('surfaces staged cleanup failure instead of hiding it', async () => {
    const storage = new MemoryStorage();
    storage.failActivate = true;
    storage.failDiscard = true;
    const result = await refreshRuleList(
      definition,
      fetcher(await createDownload(document('new', ['||new.example^']))),
      storage,
    );
    expect(result.state).toBe('activation-failed');
    expect(result.cleanupError).toBe('STAGED_VERSION_CLEANUP_FAILED');
  });

  it('loads the last-known-good list offline and reports a missing list', async () => {
    const storage = new MemoryStorage();
    const missing = await loadActiveRuleListOffline(storage, definition.id);
    expect(missing.state).toBe('unavailable');

    await refreshRuleList(
      definition,
      fetcher(await createDownload(document('offline-ready', ['||cached.example^']))),
      storage,
    );
    const offline = await loadActiveRuleListOffline(storage, definition.id);
    expect(offline.state).toBe('loaded');
    if (offline.state === 'loaded') {
      expect(offline.active.rules[0]?.network?.pattern).toBe('cached.example');
    }
  });
});
