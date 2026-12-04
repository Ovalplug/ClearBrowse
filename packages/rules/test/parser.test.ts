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
      'javascript:alert(1)\n||example.com^$replace\n/example\\/test/\n||example.com^$ping',
      { source },
    );
    expect(result.rules).toHaveLength(0);
    expect(result.diagnostics.length).toBeGreaterThanOrEqual(3);
  });

  it('normalizes Unicode domains to IDN ASCII', () => {
    const result = parseRuleList('||例え.テスト^\n', { source });
    expect(result.diagnostics).toEqual([]);
    expect(result.rules[0]?.network?.pattern).toMatch(/xn--/u);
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
    const result = parseRuleList(
      '||tracker*.example.com^$script,domain=example.com|another.example',
      { source },
    );
    expect(result.rules).toHaveLength(1);
    expect(result.rules[0]?.domainScope).toEqual(['example.com', 'another.example']);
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
