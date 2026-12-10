import { describe, expect, it } from 'vitest';
import { compileCosmeticRules } from '../src/index.js';
import { parseRuleList } from '@clearbrowse/rules';

const source = {
  id: 'fixtures',
  kind: 'first-party' as const,
  version: '1',
  checksum: 'fixture',
  attribution: 'ClearBrowse',
};

describe('platform-neutral cosmetic compiler', () => {
  it('compiles generic ad and overlay selectors for matching domains', () => {
    const result = parseRuleList(
      'example.com##.advertisement\nexample.com##.overlay\nunrelated.test##.sponsored',
      { source },
    );
    const compiled = compileCosmeticRules(result.rules, { hostname: 'news.example.com' });
    expect(compiled.css).toContain('.advertisement');
    expect(compiled.css).toContain('.overlay');
    expect(compiled.css).not.toContain('.sponsored');
  });

  it('applies cosmetic exceptions and per-site disables', () => {
    const result = parseRuleList('example.com##.advertisement\n@@example.com##.advertisement', {
      source,
    });
    expect(compileCosmeticRules(result.rules, { hostname: 'example.com' }).css).toBe('');
    expect(
      compileCosmeticRules(result.rules, {
        hostname: 'example.com',
        disabledDomains: ['example.com'],
      }).css,
    ).toBe('');
  });

  it('applies an exception regardless of its position in the list', () => {
    const result = parseRuleList('@@example.com##.advertisement\nexample.com##.advertisement', {
      source,
    });
    expect(compileCosmeticRules(result.rules, { hostname: 'example.com' }).css).toBe('');
  });

  it('reports procedural extended selectors without applying them', () => {
    const result = parseRuleList('example.com#?#.sponsored:has(a)', { source });
    const compiled = compileCosmeticRules(result.rules, { hostname: 'example.com' });
    expect(compiled.css).toBe('');
    expect(compiled.diagnostics[0]).toContain('extended selectors');
  });

  it('compiles a representative 2,000-rule cosmetic set within budget', () => {
    const lines = Array.from({ length: 2000 }, (_, index) =>
      index % 10 === 0 ? `example.com##.ad-slot-${index}` : `other-${index}.test##.banner-${index}`,
    ).join('\n');
    const parsed = parseRuleList(lines, { source });
    const start = performance.now();
    const compiled = compileCosmeticRules(parsed.rules, { hostname: 'news.example.com' });
    const elapsedMs = performance.now() - start;
    expect(compiled.appliedRuleIds.length).toBe(200);
    expect(elapsedMs).toBeLessThan(500);
  });
});
