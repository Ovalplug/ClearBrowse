import { parseRuleList } from '@clearbrowse/rules';
import type { RuleSource } from '@clearbrowse/shared';

const localRuleSource: RuleSource = {
  id: 'clearbrowse-auto-close',
  kind: 'user',
  version: '1',
  checksum: 'local-auto-close-check',
  attribution: 'Rules entered locally by the user',
  category: 'custom',
};

function matchesDomain(hostname: string, domain: string): boolean {
  return hostname === domain || hostname.endsWith(`.${domain}`);
}

export function shouldAutoCloseTab(ruleText: string, urlText: string): boolean {
  let url: URL;
  try {
    url = new URL(urlText);
  } catch {
    return false;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;

  const parsed = parseRuleList(ruleText, {
    source: localRuleSource,
    limits: { maxListCharacters: 256 * 1024, maxRules: 5000 },
  });
  if (parsed.diagnostics.length > 0) return false;

  const domainRules = parsed.rules.flatMap((rule) => {
    const network = rule.network;
    if (
      rule.domainScope !== undefined ||
      network?.mode !== 'domain' ||
      network.options.length !== 0
    ) {
      return [];
    }
    return [{ kind: rule.kind, pattern: network.pattern }];
  });
  const hostname = url.hostname.toLowerCase();
  const blocked = domainRules.some(
    (rule) => rule.kind === 'block' && matchesDomain(hostname, rule.pattern),
  );
  const allowed = domainRules.some(
    (rule) => rule.kind === 'allow' && matchesDomain(hostname, rule.pattern),
  );
  return blocked && !allowed;
}
