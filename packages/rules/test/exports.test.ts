import { describe, expect, it } from 'vitest';
import type { ParsedRule } from '../src/index.js';

describe('rules package skeleton', () => {
  it('exports shared parsed-rule contracts', () => {
    const rule: ParsedRule = {
      id: 'fixture',
      kind: 'block',
      normalized: '||example.com^',
      source: {
        id: 'fixture-list',
        kind: 'community',
        version: '1',
        checksum: 'fixture',
        attribution: 'Fixture',
      },
      sourceLine: 1,
      domainRepresentable: true,
    };
    expect(rule.normalized).toBe('||example.com^');
  });
});
