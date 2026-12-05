import { describe, expect, it } from 'vitest';
import { matchRules, normalizeHostname, parseRuleList } from '../src/index.js';
import type { RuleSource } from '@clearbrowse/shared';

const source: RuleSource = {
  id: 'fixture-list',
  kind: 'first-party',
  version: '1',
  checksum: 'fixture',
  attribution: 'ClearBrowse',
};

describe('domain and request matcher', () => {
  it('normalizes hostnames, trailing dots, and IDN values', () => {
    expect(normalizeHostname('  Ads.Example.COM.  ')).toBe('ads.example.com');
    expect(normalizeHostname('例え.テスト')).toMatch(/xn--/u);
  });

  it('matches exact and subdomains for domain rules', () => {
    const result = parseRuleList('||example.com^', { source });
    expect(
      matchRules(
        {
          hostname: 'example.com',
          url: 'https://example.com/',
          resourceType: 'document',
          scheme: 'https',
        },
        { rules: result.rules },
      ).action,
    ).toBe('block');

    expect(
      matchRules(
        {
          hostname: 'ads.example.com',
          url: 'https://ads.example.com/script.js',
          resourceType: 'script',
          scheme: 'https',
        },
        { rules: result.rules },
      ).action,
    ).toBe('block');
  });

  it('does not match a sibling domain', () => {
    const result = parseRuleList('||example.com^', { source });
    expect(
      matchRules(
        {
          hostname: 'notexample.com',
          url: 'https://notexample.com/',
          resourceType: 'document',
          scheme: 'https',
        },
        { rules: result.rules },
      ).action,
    ).toBe('none');
  });

  it('applies user allow before user block and list rules', () => {
    const result = parseRuleList('||example.com^', { source });
    expect(
      matchRules(
        {
          hostname: 'ads.example.com',
          url: 'https://ads.example.com/',
          resourceType: 'document',
          scheme: 'https',
        },
        {
          rules: result.rules,
          overrides: [
            { id: 'block-user', domain: 'example.com', action: 'block' },
            { id: 'allow-user', domain: 'ads.example.com', action: 'allow' },
          ],
        },
      ),
    ).toEqual({
      action: 'allow',
      matchedRuleId: 'allow-user',
      reason: 'user-allow',
    });
  });

  it('allows list exceptions to override list blocks but not user blocks', () => {
    const result = parseRuleList('||example.com^\n@@||ads.example.com^', { source });
    expect(
      matchRules(
        {
          hostname: 'ads.example.com',
          url: 'https://ads.example.com/',
          resourceType: 'document',
          scheme: 'https',
        },
        { rules: result.rules },
      ).reason,
    ).toBe('list-exception');

    expect(
      matchRules(
        {
          hostname: 'ads.example.com',
          url: 'https://ads.example.com/',
          resourceType: 'document',
          scheme: 'https',
        },
        {
          rules: result.rules,
          overrides: [{ id: 'block-user', domain: 'ads.example.com', action: 'block' }],
        },
      ).reason,
    ).toBe('user-block');
  });

  it('handles IP literals and wildcard URL patterns', () => {
    const result = parseRuleList('||127.0.0.1^\n|https://example.com/*/pixel|', { source });
    expect(
      matchRules(
        {
          hostname: '127.0.0.1',
          url: 'http://127.0.0.1/',
          resourceType: 'document',
          scheme: 'http',
        },
        { rules: result.rules },
      ).action,
    ).toBe('block');

    expect(
      matchRules(
        {
          hostname: 'example.com',
          url: 'https://example.com/a/pixel',
          resourceType: 'image',
          scheme: 'https',
        },
        { rules: result.rules },
      ).action,
    ).toBe('block');
  });

  it('matches unanchored wildcard patterns as URL substrings', () => {
    const result = parseRuleList('tracker*.example.com', { source });
    expect(
      matchRules(
        {
          hostname: 'example.com',
          url: 'https://cdn.example.com/tracker-123.example.com.js',
          resourceType: 'script',
          scheme: 'https',
        },
        { rules: result.rules },
      ).action,
    ).toBe('block');
  });

  it('honors resource-type and explicit party constraints', () => {
    const result = parseRuleList('||ads.example^$script,third-party', { source });
    const baseRequest = {
      hostname: 'ads.example',
      url: 'https://ads.example/script.js',
      resourceType: 'script' as const,
      scheme: 'https' as const,
    };

    expect(
      matchRules({ ...baseRequest, resourceType: 'document' }, { rules: result.rules }).action,
    ).toBe('none');
    expect(matchRules(baseRequest, { rules: result.rules }).action).toBe('none');
    expect(
      matchRules({ ...baseRequest, isThirdParty: false }, { rules: result.rules }).action,
    ).toBe('none');
    expect(matchRules({ ...baseRequest, isThirdParty: true }, { rules: result.rules }).action).toBe(
      'block',
    );
  });
});
