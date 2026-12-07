import type { ParsedRule } from '@clearbrowse/shared';

export interface CosmeticCompileOptions {
  readonly hostname: string;
  readonly disabledDomains?: readonly string[];
  readonly maxCssCharacters?: number;
}

export interface CosmeticCompileResult {
  readonly css: string;
  readonly appliedRuleIds: readonly string[];
  readonly diagnostics: readonly string[];
}

function normalizeHostname(value: string): string {
  let hostname = value.trim().toLowerCase().replace(/^\*\./u, '').replace(/\.$/u, '');
  if (hostname.startsWith('[') && hostname.endsWith(']')) hostname = hostname.slice(1, -1);
  return hostname;
}

function domainMatches(hostname: string, domain: string): boolean {
  return hostname === domain || hostname.endsWith(`.${domain}`);
}

export function compileCosmeticRules(
  rules: readonly ParsedRule[],
  options: CosmeticCompileOptions,
): CosmeticCompileResult {
  const hostname = normalizeHostname(options.hostname);
  const disabledDomains = (options.disabledDomains ?? []).map(normalizeHostname);
  if (!hostname || disabledDomains.some((domain) => domainMatches(hostname, domain))) {
    return { css: '', appliedRuleIds: [], diagnostics: [] };
  }

  const selectors: string[] = [];
  const appliedRuleIds: string[] = [];
  const diagnostics: string[] = [];
  const maxCssCharacters = options.maxCssCharacters ?? 512 * 1024;

  for (const rule of rules) {
    const cosmetic = rule.cosmetic;
    if (!cosmetic) continue;
    if (cosmetic.extended) {
      diagnostics.push(`Rule ${rule.id}: extended selectors are unsupported`);
      continue;
    }
    if (
      cosmetic.domains.length > 0 &&
      !cosmetic.domains.some((domain) => domainMatches(hostname, normalizeHostname(domain)))
    ) {
      continue;
    }
    if (cosmetic.exception) {
      selectors.splice(
        0,
        selectors.length,
        ...selectors.filter((selector) => selector !== cosmetic.selector),
      );
      continue;
    }
    if (!selectors.includes(cosmetic.selector)) {
      selectors.push(cosmetic.selector);
      appliedRuleIds.push(rule.id);
    }
  }

  if (selectors.length === 0) return { css: '', appliedRuleIds, diagnostics };
  const css = `${selectors.join(',\n')} {\n  display: none !important;\n}\n`;
  if (css.length > maxCssCharacters) {
    return {
      css: '',
      appliedRuleIds: [],
      diagnostics: [...diagnostics, 'Cosmetic CSS exceeds the maximum size'],
    };
  }
  return { css, appliedRuleIds, diagnostics };
}
