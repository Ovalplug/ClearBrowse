import { describe, expect, it } from 'vitest';
import type { MatchDecision, MatchRequest, ParsedRule } from '../src/index.js';

describe('shared domain contracts', () => {
  it('represent a deterministic allow/block decision', () => {
    const request: MatchRequest = {
      hostname: 'ads.example.com',
      url: 'https://ads.example.com/banner.js',
      resourceType: 'script',
      scheme: 'https',
    };
    const decision: MatchDecision = {
      action: 'allow',
      matchedRuleId: 'user-example',
      reason: 'user-allow',
    };
    expect(request.hostname).toBe('ads.example.com');
    expect(decision.action).toBe('allow');
  });

  it('retain domain and source metadata on parsed rules', () => {
    const rule: ParsedRule = {
      id: 'rule-1',
      kind: 'block',
      normalized: '||example.com^',
      source: {
        id: 'clearbrowse-ads',
        kind: 'first-party',
        version: '1',
        checksum: 'fixture',
        attribution: 'ClearBrowse',
      },
      sourceLine: 1,
      domainRepresentable: true,
    };
    expect(rule.domainRepresentable).toBe(true);
  });
});
