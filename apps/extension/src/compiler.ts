import type { AllowBlockOverride } from '@clearbrowse/config';
import type { CompilerDiagnostic, NetworkRuleOption, ParsedRule } from '@clearbrowse/shared';
import { normalizeHostname } from '@clearbrowse/rules';
import type { DnrCompilationResult, DnrCondition, DnrResourceType, DnrRule } from './types.js';

export const CONSERVATIVE_DYNAMIC_RULE_LIMIT = 5000;
export const MAX_DNR_URL_FILTER_LENGTH = 2000;

export interface DnrCompileOptions {
  readonly maxRuleCount?: number;
  readonly userOverrides?: readonly AllowBlockOverride[];
  readonly siteAllowlist?: readonly string[];
}

interface Candidate {
  readonly ownerId: string;
  readonly priority: number;
  readonly action: 'allow' | 'block';
  readonly condition: DnrCondition;
  readonly order: number;
}

const resourceTypes: Partial<Record<NetworkRuleOption, DnrResourceType>> = {
  document: 'main_frame',
  image: 'image',
  script: 'script',
  stylesheet: 'stylesheet',
  xhr: 'xmlhttprequest',
  subdocument: 'sub_frame',
  websocket: 'websocket',
};

function makeDiagnostic(
  code: CompilerDiagnostic['code'],
  ruleId: string,
  sourceLine: number,
  message: string,
): CompilerDiagnostic {
  return { code, ruleId, sourceLine, message };
}

export function normalizeDnrDomain(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed || /\s|[/?#@*]/u.test(trimmed)) return null;
  if (trimmed.includes(':')) {
    const literal =
      trimmed.startsWith('[') && trimmed.endsWith(']') ? trimmed.slice(1, -1) : trimmed;
    try {
      const url = new URL(`http://[${literal}]`);
      if (url.port || url.username || url.password) return null;
      const hostname = url.hostname.replace(/^\[|\]$/g, '');
      return hostname.includes(':') ? hostname : null;
    } catch {
      return null;
    }
  }
  try {
    const url = new URL(`http://${trimmed}`);
    if (
      url.port ||
      url.username ||
      url.password ||
      url.pathname !== '/' ||
      url.search ||
      url.hash
    ) {
      return null;
    }
    const hostname = normalizeHostname(url.hostname);
    return hostname.length > 0 ? hostname : null;
  } catch {
    return null;
  }
}

function urlFilterFor(rule: ParsedRule): string | null {
  const network = rule.network;
  if (!network || !network.pattern || /[\u0000-\u001f]/u.test(network.pattern)) return null;
  if (network.mode === 'domain') {
    const domain = normalizeDnrDomain(network.pattern);
    return domain ? `||${domain}^` : null;
  }
  const prefix = network.anchorStart ? '|' : '';
  const suffix = network.anchorEnd ? '|' : '';
  const filter = `${prefix}${network.pattern}${suffix}`;
  if (filter.length > MAX_DNR_URL_FILTER_LENGTH || filter.includes('\\')) return null;
  return filter;
}

function conditionFor(rule: ParsedRule, diagnostics: CompilerDiagnostic[]): DnrCondition | null {
  const network = rule.network;
  const urlFilter = urlFilterFor(rule);
  if (!network || !urlFilter) {
    diagnostics.push(
      makeDiagnostic(
        'UNSUPPORTED_SYNTAX',
        rule.id,
        rule.sourceLine,
        'Rule pattern cannot be represented safely by declarativeNetRequest',
      ),
    );
    return null;
  }

  const condition: {
    urlFilter: string;
    resourceTypes?: DnrResourceType[];
    initiatorDomains?: string[];
    domainType?: 'firstParty' | 'thirdParty';
  } = { urlFilter };

  if (rule.domainScope && rule.domainScope.length > 0) {
    const domains = rule.domainScope.map(normalizeDnrDomain);
    if (domains.some((domain) => domain === null)) {
      diagnostics.push(
        makeDiagnostic(
          'UNSUPPORTED_SYNTAX',
          rule.id,
          rule.sourceLine,
          'Invalid initiator domain scope',
        ),
      );
      return null;
    }
    condition.initiatorDomains = domains.filter((domain): domain is string => domain !== null);
  }

  const options = network.options;
  if (options.includes('third-party') && options.includes('not-third-party')) {
    diagnostics.push(
      makeDiagnostic('CONFLICT', rule.id, rule.sourceLine, 'Conflicting party-type options'),
    );
    return null;
  }
  const requestedTypes = options
    .map((option) => resourceTypes[option])
    .filter((type): type is DnrResourceType => type !== undefined);
  if (requestedTypes.length > 0) {
    condition.resourceTypes = [...new Set(requestedTypes)];
  }
  if (options.includes('third-party')) condition.domainType = 'thirdParty';
  if (options.includes('not-third-party')) condition.domainType = 'firstParty';
  return condition;
}

function conditionsIncludingMainFrame(condition: DnrCondition): readonly DnrCondition[] {
  if (condition.resourceTypes !== undefined) return [condition];
  return [{ ...condition, resourceTypes: ['main_frame'] }, condition];
}

export function compileDnrRules(
  rules: readonly ParsedRule[],
  options: DnrCompileOptions = {},
): DnrCompilationResult {
  const maxRuleCount = options.maxRuleCount ?? CONSERVATIVE_DYNAMIC_RULE_LIMIT;
  const diagnostics: CompilerDiagnostic[] = [];
  const candidates: Candidate[] = [];
  let order = 0;

  if (!Number.isSafeInteger(maxRuleCount) || maxRuleCount < 0) {
    return {
      rules: [],
      appliedRuleIds: [],
      diagnostics: [makeDiagnostic('QUOTA_LIMIT', 'compiler', 0, 'Invalid dynamic rule quota')],
    };
  }

  for (const rule of rules) {
    if (rule.kind === 'cosmetic') {
      diagnostics.push(
        makeDiagnostic(
          'UNSUPPORTED_SYNTAX',
          rule.id,
          rule.sourceLine,
          'Cosmetic filtering is not compiled in the network-filtering phase',
        ),
      );
      continue;
    }
    const condition = conditionFor(rule, diagnostics);
    if (!condition) continue;
    for (const compiledCondition of conditionsIncludingMainFrame(condition)) {
      candidates.push({
        ownerId: rule.id,
        priority: rule.kind === 'allow' ? 100 : 10,
        action: rule.kind === 'allow' ? 'allow' : 'block',
        condition: compiledCondition,
        order: order++,
      });
    }
  }

  for (const override of options.userOverrides ?? []) {
    const domain = normalizeDnrDomain(override.domain);
    if (!domain) {
      diagnostics.push(
        makeDiagnostic('UNSUPPORTED_SYNTAX', override.id, 0, 'User override domain is invalid'),
      );
      continue;
    }
    for (const condition of conditionsIncludingMainFrame({
      urlFilter: `||${domain}^`,
      requestDomains: [domain],
    })) {
      candidates.push({
        ownerId: override.id,
        priority: override.action === 'allow' ? 400 : 300,
        action: override.action,
        condition,
        order: order++,
      });
    }
  }

  const seenSites = new Set<string>();
  for (const [index, rawDomain] of (options.siteAllowlist ?? []).entries()) {
    const domain = normalizeDnrDomain(rawDomain);
    if (!domain) {
      diagnostics.push(
        makeDiagnostic(
          'UNSUPPORTED_SYNTAX',
          `site-allowlist:${index}`,
          0,
          'Per-site allowlist entry is not a valid domain',
        ),
      );
      continue;
    }
    if (seenSites.has(domain)) continue;
    seenSites.add(domain);
    for (const condition of conditionsIncludingMainFrame({ initiatorDomains: [domain] })) {
      candidates.push({
        ownerId: `site-allowlist:${domain}`,
        priority: 200,
        action: 'allow',
        condition,
        order: order++,
      });
    }
  }

  candidates.sort((left, right) => right.priority - left.priority || left.order - right.order);
  const compiled: DnrRule[] = [];
  const appliedRuleIds: string[] = [];
  const appliedRuleIdSet = new Set<string>();
  const supportedRuleIds = new Set<string>();
  const seenConditions = new Set<string>();

  for (const candidate of candidates) {
    const fingerprint = JSON.stringify([candidate.action, candidate.condition]);
    if (seenConditions.has(fingerprint)) {
      diagnostics.push(
        makeDiagnostic('CONFLICT', candidate.ownerId, 0, 'Duplicate compiled rule was omitted'),
      );
      continue;
    }
    seenConditions.add(fingerprint);

    if (compiled.length >= maxRuleCount) {
      diagnostics.push(
        makeDiagnostic(
          'QUOTA_LIMIT',
          candidate.ownerId,
          0,
          `Dynamic rule limit of ${maxRuleCount} reached`,
        ),
      );
      continue;
    }
    const id = compiled.length + 1;
    compiled.push({
      id,
      priority: candidate.priority,
      action: { type: candidate.action },
      condition: candidate.condition,
    });
    if (!appliedRuleIdSet.has(candidate.ownerId)) {
      appliedRuleIds.push(candidate.ownerId);
      appliedRuleIdSet.add(candidate.ownerId);
    }
    if (!supportedRuleIds.has(candidate.ownerId)) {
      diagnostics.push(
        makeDiagnostic(
          'SUPPORTED',
          candidate.ownerId,
          0,
          'Rule compiled for declarativeNetRequest',
        ),
      );
      supportedRuleIds.add(candidate.ownerId);
    }
  }

  return { rules: compiled, appliedRuleIds, diagnostics };
}
