import { describe, expect, it } from 'vitest';
import { parseRuleList } from '@clearbrowse/rules';
import type { RuleSource } from '@clearbrowse/shared';
import { compileDnrRules } from '../src/compiler.js';

const source: RuleSource = {
  id: 'fixture-list',
  kind: 'first-party',
  version: '1',
  checksum: 'fixture',
  attribution: 'Fixture',
};

function parse(input: string) {
  const parsed = parseRuleList(input, { source });
  expect(parsed.diagnostics).toEqual([]);
  return parsed.rules;
}

describe('declarativeNetRequest compiler', () => {
  it('compiles domain, resource type, and initiator constraints', () => {
    const result = compileDnrRules(
      parse('||ads.example^\n||tracker.example^$script,domain=site.example'),
    );
    expect(result.rules).toEqual([
      {
        id: 1,
        priority: 10,
        action: { type: 'block' },
        condition: { urlFilter: '||ads.example^', resourceTypes: ['main_frame'] },
      },
      {
        id: 2,
        priority: 10,
        action: { type: 'block' },
        condition: { urlFilter: '||ads.example^' },
      },
      {
        id: 3,
        priority: 10,
        action: { type: 'block' },
        condition: {
          urlFilter: '||tracker.example^',
          initiatorDomains: ['site.example'],
          resourceTypes: ['script'],
        },
      },
    ]);
    expect(result.diagnostics.every((item) => item.code === 'SUPPORTED')).toBe(true);
    expect(result.appliedRuleIds).toHaveLength(2);
  });

  it('assigns explicit priorities to list exceptions and user decisions', () => {
    const rules = parse('||ads.example^\n@@||ads.example^');
    const result = compileDnrRules(rules, {
      userOverrides: [
        { id: 'user-block', domain: 'ads.example', action: 'block' },
        { id: 'user-allow', domain: 'ads.example', action: 'allow' },
      ],
    });
    expect(result.rules.map((rule) => [rule.priority, rule.action.type])).toEqual([
      [400, 'allow'],
      [400, 'allow'],
      [300, 'block'],
      [300, 'block'],
      [100, 'allow'],
      [100, 'allow'],
      [10, 'block'],
      [10, 'block'],
    ]);
  });

  it('compiles per-site exceptions against initiator domains only', () => {
    const result = compileDnrRules(parse('||tracker.example^'), {
      siteAllowlist: ['Example.com', 'example.com'],
    });
    const allowRules = result.rules.filter((rule) => rule.action.type === 'allow');
    expect(allowRules).toHaveLength(2);
    expect(allowRules.map((rule) => rule.condition)).toEqual([
      { initiatorDomains: ['example.com'], resourceTypes: ['main_frame'] },
      { initiatorDomains: ['example.com'] },
    ]);
    expect(allowRules.every((rule) => rule.priority === 200)).toBe(true);
  });

  it('compiles navigation-away rules only for third-party destinations', () => {
    const result = compileDnrRules(parse('*$document,domain=site.example,third-party'));
    expect(result.rules).toEqual([
      {
        id: 1,
        priority: 10,
        action: { type: 'block' },
        condition: {
          urlFilter: '*',
          initiatorDomains: ['site.example'],
          resourceTypes: ['main_frame'],
          domainType: 'thirdParty',
        },
      },
    ]);
  });

  it('keeps explicit user blocks above per-site allowlists', () => {
    const result = compileDnrRules(parse('||tracker.example^'), {
      userOverrides: [{ id: 'user-block', domain: 'tracker.example', action: 'block' }],
      siteAllowlist: ['tracker.example'],
    });
    expect(result.rules.find((rule) => rule.action.type === 'block')?.priority).toBe(300);
    expect(result.rules.find((rule) => rule.condition.initiatorDomains)?.priority).toBe(200);
  });

  it('reports cosmetic, unsafe, invalid, and over-quota rules', () => {
    const rules = parse('||ads.example^\n||tracker.example^\n||site.example##.ad');
    const result = compileDnrRules(rules, {
      maxRuleCount: 1,
      siteAllowlist: ['invalid/domain'],
    });
    expect(result.rules).toHaveLength(1);
    expect(result.diagnostics.map((item) => item.code)).toContain('UNSUPPORTED_SYNTAX');
    expect(result.diagnostics.map((item) => item.code)).toContain('QUOTA_LIMIT');
  });

  it('compiles anchored URL patterns and rejects an invalid quota', () => {
    const urlRules = parse('|https://example.com/pixel|');
    expect(compileDnrRules(urlRules).rules[0]?.condition.urlFilter).toBe(
      '|https://example.com/pixel|',
    );
    expect(compileDnrRules(urlRules, { maxRuleCount: -1 }).diagnostics[0]?.code).toBe(
      'QUOTA_LIMIT',
    );
  });
});
