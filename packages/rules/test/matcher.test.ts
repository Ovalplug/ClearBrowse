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
});
