import type {
  MatchDecision,
  MatchRequest,
  MatchResourceType,
  NetworkRuleOption,
  ParsedRule,
} from '@clearbrowse/shared';

interface RuleOverride {
  readonly id: string;
  readonly domain: string;
  readonly action: 'allow' | 'block';
}

export interface MatchRulesOptions {
  readonly rules: readonly ParsedRule[];
  readonly overrides?: readonly RuleOverride[];
}

const optionResourceTypes: Partial<Record<NetworkRuleOption, MatchResourceType>> = {
  document: 'document',
  image: 'image',
  script: 'script',
  stylesheet: 'stylesheet',
  xhr: 'xhr',
  subdocument: 'subdocument',
  websocket: 'websocket',
};

export function normalizeHostname(hostname: string): string {
  let value = hostname.trim().toLowerCase();
  if (value.startsWith('[') && value.endsWith(']')) {
    value = value.slice(1, -1);
  }
  value = value.replace(/^\*\./u, '').replace(/\.$/u, '');
  if (!value) return '';
  if (value.includes(':')) {
    try {
      const url = new URL(`http://[${value}]`);
      return url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/u, '');
    } catch {
      return '';
    }
  }
  try {
    const url = new URL(`http://${value}`);
    return url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/u, '');
  } catch {
    return value.replace(/[^a-z0-9.:[\]-]/gu, '');
  }
}

function domainMatches(hostname: string, domain: string): boolean {
  return hostname === domain || hostname.endsWith(`.${domain}`);
}

function ruleAppliesToRequest(rule: ParsedRule, request: MatchRequest): boolean {
  const hostname = normalizeHostname(request.hostname);
  if (rule.domainScope && rule.domainScope.length > 0) {
    const topLevel = normalizeHostname(request.topLevelHostname ?? hostname);
    if (!rule.domainScope.some((domain) => domainMatches(topLevel, normalizeHostname(domain)))) {
      return false;
    }
  }

  const network = rule.network;
  if (!network) return false;
  const constrainedResourceTypes = network.options
    .map((option) => optionResourceTypes[option])
    .filter((type): type is MatchResourceType => type !== undefined);
  if (
    constrainedResourceTypes.length > 0 &&
    !constrainedResourceTypes.includes(request.resourceType)
  ) {
    return false;
  }
  const requiresThirdParty = network.options.includes('third-party');
  const requiresFirstParty = network.options.includes('not-third-party');
  if (
    (requiresThirdParty && requiresFirstParty) ||
    (requiresThirdParty && request.isThirdParty !== true) ||
    (requiresFirstParty && request.isThirdParty !== false)
  ) {
    return false;
  }
  if (network.mode === 'domain') {
    return domainMatches(hostname, normalizeHostname(network.pattern));
  }

  let requestUrl = request.url;
  try {
    const url = new URL(requestUrl);
    if (
      network.mode === 'url' &&
      network.anchorStart &&
      !network.anchorEnd &&
      !network.pattern.includes('*')
    ) {
      return url.href.startsWith(network.pattern);
    }
  } catch {
    return false;
  }

  if (network.pattern.includes('*')) {
    const escaped = network.pattern
      .split('*')
      .map((part) => part.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'))
      .join('.*');
    const start = network.anchorStart ? '^' : '';
    const end = network.anchorEnd ? '$' : '';
    return new RegExp(`${start}${escaped}${end}`, 'u').test(requestUrl);
  }
  if (network.anchorStart && network.anchorEnd) {
    return requestUrl === network.pattern;
  }
  if (network.anchorStart) {
    return requestUrl.startsWith(network.pattern);
  }
  if (network.anchorEnd) {
    return requestUrl.endsWith(network.pattern);
  }
  return requestUrl.includes(network.pattern);
}

export function matchRules(request: MatchRequest, options: MatchRulesOptions): MatchDecision {
  const hostname = normalizeHostname(request.hostname);

  const overrides = options.overrides ?? [];
  for (const override of overrides) {
    if (
      override.action === 'allow' &&
      domainMatches(hostname, normalizeHostname(override.domain))
    ) {
      return {
        action: 'allow',
        matchedRuleId: override.id,
        reason: 'user-allow',
      };
    }
  }
  for (const override of overrides) {
    if (
      override.action === 'block' &&
      domainMatches(hostname, normalizeHostname(override.domain))
    ) {
      return { action: 'block', matchedRuleId: override.id, reason: 'user-block' };
    }
  }

  let listBlock: ParsedRule | undefined;
  for (const rule of options.rules) {
    if (!ruleAppliesToRequest(rule, request)) continue;
    if (rule.kind === 'allow') {
      return {
        action: 'allow',
        matchedRuleId: rule.id,
        reason: 'list-exception',
      };
    }
    listBlock ??= rule;
  }

  if (listBlock) {
    return {
      action: 'block',
      matchedRuleId: listBlock.id,
      reason: 'list-block',
    };
  }
  return { action: 'none' };
}
