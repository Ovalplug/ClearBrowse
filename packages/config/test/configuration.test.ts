import { describe, expect, it } from 'vitest';
import {
  parseConfiguration,
  serializeConfiguration,
  validateConfiguration,
  type ClearBrowseConfiguration,
} from '../src/index.js';

const validConfiguration: ClearBrowseConfiguration = {
  schemaVersion: 1,
  protection: {
    ads: true,
    trackers: true,
    cookies: true,
    annoyances: false,
    malware: true,
  },
  ruleLists: [
    {
      id: 'clearbrowse-ads',
      name: 'ClearBrowse Ads',
      enabled: true,
      source: 'first-party',
      version: '2026.12.04',
      attribution: 'ClearBrowse',
    },
  ],
  overrides: [{ id: 'allow-example', domain: 'example.com', action: 'allow' }],
  updates: { offlineMode: false },
  counters: {
    blockedRequests: 12,
    blockedDomains: 3,
    cookieRejections: 2,
    updatedAt: '2026-12-04T21:00:00.000Z',
  },
};

describe('versioned local configuration', () => {
  it('round-trips valid configuration through JSON', () => {
    const serialized = serializeConfiguration(validConfiguration);
    expect(serialized.ok).toBe(true);
    if (!serialized.ok) return;
    expect(serialized.serialized).toBeDefined();

    const parsed = parseConfiguration(serialized.serialized ?? '');
    expect(parsed).toEqual({ ok: true, value: validConfiguration });
  });

  it('migrates a legacy schema 0 configuration', () => {
    const legacy = { ...validConfiguration, schemaVersion: 0 };
    const result = parseConfiguration(JSON.stringify(legacy));
    expect(result.ok).toBe(true);
  });

  it('rejects unsupported values and unsafe network settings', () => {
    const invalid = {
      ...validConfiguration,
      counters: { ...validConfiguration.counters, blockedRequests: -1 },
    };
    expect(validateConfiguration(invalid).ok).toBe(false);
  });

  it('rejects browsing-history fields', () => {
    const unsafe = { ...validConfiguration, fullUrl: 'https://example.com/private' };
    const result = validateConfiguration(unsafe);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics).toContainEqual(
      expect.objectContaining({ code: 'PRIVACY_FIELD', path: '$.fullUrl' }),
    );
  });

  it('rejects malformed allow/block override domains', () => {
    for (const domain of [
      'https://example.com',
      'example.com/path',
      'example.com:443',
      ' example.com',
    ]) {
      const result = validateConfiguration({
        ...validConfiguration,
        overrides: [{ id: 'invalid', domain, action: 'block' }],
      });
      expect(result.ok).toBe(false);
    }
  });

  it('accepts list provenance and update metadata and rejects invalid intervals', () => {
    const withProvenance: ClearBrowseConfiguration = {
      ...validConfiguration,
      ruleLists: [
        {
          ...validConfiguration.ruleLists[0]!,
          category: 'ads',
          license: 'UNLICENSED',
          updateIntervalHours: 24,
          lastAttemptedUpdateAt: '2026-12-04T20:00:00.000Z',
        },
      ],
    };
    expect(validateConfiguration(withProvenance).ok).toBe(true);

    const invalid = {
      ...withProvenance,
      ruleLists: [{ ...withProvenance.ruleLists[0], updateIntervalHours: 0 }],
    };
    expect(validateConfiguration(invalid).ok).toBe(false);
  });

  it('reports invalid JSON', () => {
    expect(parseConfiguration('{')).toEqual({
      ok: false,
      diagnostics: [
        {
          code: 'INVALID_JSON',
          path: '$',
          message: 'Configuration is not valid JSON',
        },
      ],
    });
  });
});
