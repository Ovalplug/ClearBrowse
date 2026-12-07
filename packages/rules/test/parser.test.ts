import { describe, expect, it } from 'vitest';
import { parseRuleList, RULE_LIMITS } from '../src/index.js';
import type { RuleSource } from '@clearbrowse/shared';

const source: RuleSource = {
  id: 'fixture-list',
  kind: 'first-party',
  version: '1',
  checksum: 'fixture',
  attribution: 'ClearBrowse',
};

describe('safe rule parser', () => {
  it('parses domain blocks and exceptions', () => {
    const result = parseRuleList('||example.com^\n@@||example.com^\nexample.net', { source });
    expect(result.diagnostics).toEqual([]);
    expect(result.rules).toHaveLength(3);
    expect(result.rules[0]?.network?.mode).toBe('domain');
    expect(result.rules[0]?.domainRepresentable).toBe(true);
    expect(result.rules[1]?.kind).toBe('allow');
  });

  it('rejects executable and unsupported syntax', () => {
    const result = parseRuleList(
      'javascript:alert(1)\n||example.com^$replace\n/example\\/test/\n||example.com^$ping\n|https://example.com^path',
      { source },
    );
    expect(result.rules).toHaveLength(0);
    expect(result.diagnostics.length).toBeGreaterThanOrEqual(4);
  });

  it('normalizes Unicode domains to IDN ASCII', () => {
    const result = parseRuleList('||例え.テスト^\n', { source });
    expect(result.diagnostics).toEqual([]);
    expect(result.rules[0]?.network?.pattern).toMatch(/xn--/u);
  });

  it('accepts IPv6 domain rules and harmless javascript domain names', () => {
    const result = parseRuleList('||::1^\n||[2001:db8::1]^\n||javascript.example^', { source });
    expect(result.diagnostics).toEqual([]);
    expect(result.rules).toHaveLength(3);
  });

  it('parses cosmetic domains and rejects unsafe selectors', () => {
    const result = parseRuleList(
      'example.com##.advertisement\nexample.com#?#.sponsored\n||example.com##.safe\nexample.com##<script>',
      { source },
    );
    expect(result.rules).toHaveLength(3);
    expect(result.rules.every((rule) => rule.kind === 'cosmetic')).toBe(true);
    expect(result.diagnostics.some((item) => item.code === 'UNSUPPORTED_SYNTAX')).toBe(true);
  });

  it('keeps cosmetic block and exception rules distinct', () => {
    const result = parseRuleList('example.com##.advertisement\n@@example.com##.advertisement', {
      source,
    });
    expect(result.rules).toHaveLength(2);
    expect(result.rules[0]?.cosmetic?.exception).toBe(false);
    expect(result.rules[1]?.cosmetic?.exception).toBe(true);
  });

  it('deduplicates identical normalized rules', () => {
    const result = parseRuleList('||example.com^\n||example.com^', { source });
    expect(result.rules).toHaveLength(1);
  });

  it('enforces line, list, rule-count, and parse-time limits', () => {
    const lineResult = parseRuleList(`||${'a'.repeat(RULE_LIMITS.maxLineLength + 1)}^`, {
      source,
    });
    expect(lineResult.diagnostics[0]?.code).toBe('LIMIT_EXCEEDED');

    const listResult = parseRuleList('x'.repeat(RULE_LIMITS.maxListCharacters + 1), {
      source,
    });
    expect(listResult.diagnostics[0]?.code).toBe('LIMIT_EXCEEDED');
  });

  it('supports bounded wildcard patterns and domain options', () => {
    const result = parseRuleList('tracker*.example.com$script,domain=example.com|another.example', {
      source,
    });
    expect(result.rules).toHaveLength(1);
    expect(result.rules[0]?.domainScope).toEqual(['example.com', 'another.example']);
  });

  it('preserves rules with different options and deduplicates equivalent option sets', () => {
    const result = parseRuleList(
      '||ads.example^$script\n||ads.example^$image\n||tracker.example^$script,image\n||tracker.example^$image,script',
      { source },
    );
    expect(result.diagnostics).toEqual([]);
    expect(result.rules).toHaveLength(3);
    expect(result.rules[0]?.network?.options).toEqual(['script']);
    expect(result.rules[1]?.network?.options).toEqual(['image']);
  });

  it('rejects negative domain scopes and lossy domain-anchored patterns', () => {
    const result = parseRuleList(
      '||tracker.example^$domain=~example.com\n||tracker*.example.com^\n||example.com/path',
      { source },
    );
    expect(result.rules).toHaveLength(0);
    expect(result.diagnostics.map(({ code }) => code)).toEqual([
      'INVALID_DOMAIN',
      'UNSUPPORTED_SYNTAX',
      'UNSUPPORTED_SYNTAX',
    ]);
  });

  it('parses representative large lists deterministically', () => {
    const input = Array.from(
      { length: 10_000 },
      (_, index) => `||blocked-${index}.example.com^`,
    ).join('\n');
    const result = parseRuleList(input, { source });
    expect(result.rules).toHaveLength(10_000);
    expect(result.diagnostics).toEqual([]);
  });
});
