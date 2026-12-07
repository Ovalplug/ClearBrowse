import type {
  ParsedCosmeticRule,
  ParsedNetworkRule,
  ParsedRule,
  ParseDiagnostic,
  RuleSource,
  NetworkRuleOption,
} from '@clearbrowse/shared';

export const RULE_LIMITS = {
  maxListCharacters: 10 * 1024 * 1024,
  maxRules: 100_000,
  maxLineLength: 4096,
  maxParseMilliseconds: 5_000,
  maxDomainScope: 64,
  maxSelectorLength: 4096,
} as const;

export interface ParseRuleListOptions {
  readonly source: RuleSource;
  readonly limits?: Partial<Record<keyof typeof RULE_LIMITS, number>>;
}

export interface RuleParseResult {
  readonly rules: readonly ParsedRule[];
  readonly diagnostics: readonly ParseDiagnostic[];
}

const blockedUnsafeText =
  /(?:<script|javascript\s*:|<iframe|<img|<style|@import|url\s*\(|data\s*:)/i;

const safeCosmeticSelector = /^(?:[.#\[\]:>\s\-=*"'\w\u0080-\uffff|~,()+]+)$/u;

function normalizedDomain(value: string): string | null {
  const trimmed = value.trim().toLowerCase();
  if (!trimmed || trimmed.length > 253) return null;
  if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(trimmed)) return trimmed;
  if (trimmed.includes(':')) {
    const literal =
      trimmed.startsWith('[') && trimmed.endsWith(']') ? trimmed.slice(1, -1) : trimmed;
    try {
      const url = new URL(`http://[${literal}]`);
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
      const hostname = url.hostname.replace(/^\[|\]$/g, '');
      return hostname && hostname.includes(':') ? hostname : null;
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
    const hostname = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '');
    if (!hostname || hostname.length > 253 || /[\s/@]/u.test(hostname)) return null;
    return hostname;
  } catch {
    return null;
  }
}

function diagnostic(
  code: ParseDiagnostic['code'],
  sourceLine: number,
  message: string,
  ruleId?: string,
): ParseDiagnostic {
  return ruleId === undefined
    ? { code, sourceLine, message }
    : { code, ruleId, sourceLine, message };
}

function parseDomainScope(raw: string): readonly string[] | null {
  const items = raw
    .split('|')
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
  if (items.length === 0 || items.length > RULE_LIMITS.maxDomainScope) return null;
  if (items.some((item) => item.startsWith('~'))) return null;
  const domains: string[] = [];
  for (const item of items) {
    const domain = normalizedDomain(item);
    if (!domain) return null;
    domains.push(domain);
  }
  return domains;
}

function parseOptions(raw: string): readonly NetworkRuleOption[] | null {
  const options: NetworkRuleOption[] = [];
  for (const option of raw.split(',')) {
    const supported = new Set<NetworkRuleOption>([
      'document',
      'image',
      'script',
      'stylesheet',
      'xhr',
      'subdocument',
      'websocket',
      'third-party',
      'not-third-party',
    ]);
    if (supported.has(option as NetworkRuleOption)) {
      options.push(option as NetworkRuleOption);
      continue;
    }
    if (option.startsWith('domain=')) continue;
    if (option === '3p') {
      options.push('third-party');
      continue;
    }
    if (option === '~3p') {
      options.push('not-third-party');
      continue;
    }
    return null;
  }
  return options;
}

function parseCosmetic(
  line: string,
  lineNumber: number,
  source: RuleSource,
  extended: boolean,
): { rule: ParsedRule } | { diagnostic: ParseDiagnostic } {
  const marker = extended ? '#?#' : '##';
  const markerIndex = line.indexOf(marker);
  if (markerIndex < 0) {
    return { diagnostic: diagnostic('MALFORMED', lineNumber, 'Missing cosmetic marker') };
  }
  const domainPart = line.slice(0, markerIndex);
  const selector = line.slice(markerIndex + marker.length).trim();
  if (!selector || selector.length > RULE_LIMITS.maxSelectorLength) {
    return {
      diagnostic: diagnostic(
        'LIMIT_EXCEEDED',
        lineNumber,
        'Cosmetic selector is missing or too long',
      ),
    };
  }
  if (blockedUnsafeText.test(selector) || !safeCosmeticSelector.test(selector)) {
    return {
      diagnostic: diagnostic(
        'UNSUPPORTED_SYNTAX',
        lineNumber,
        'Unsafe or unsupported cosmetic selector',
      ),
    };
  }

  const exception = line.startsWith('@@');
  const domainText = exception
    ? domainPart.slice(2).replace(/^\|\|?/, '')
    : domainPart.replace(/^\|\|?/, '');
  let domains: readonly string[] = [];
  if (domainText) {
    const parsed = parseDomainScope(domainText.split(',').join('|'));
    if (!parsed) {
      return {
        diagnostic: diagnostic('INVALID_DOMAIN', lineNumber, 'Invalid cosmetic domain scope'),
      };
    }
    domains = parsed;
  }

  const cosmetic: ParsedCosmeticRule = {
    selector,
    domains,
    exception,
    extended,
  };
  const normalized = `${exception ? '@@' : ''}${domainText ? `${domainText}${marker}` : marker}${selector}`;
  const id = `${source.id}:${lineNumber}`;
  return {
    rule: {
      id,
      kind: exception ? 'allow' : 'cosmetic',
      normalized,
      source,
      sourceLine: lineNumber,
      ...(domains.length > 0 ? { domainScope: domains } : {}),
      domainRepresentable: false,
      cosmetic,
    },
  };
}

export function parseRuleList(input: string, options: ParseRuleListOptions): RuleParseResult {
  const limits = { ...RULE_LIMITS, ...options.limits };
  const diagnostics: ParseDiagnostic[] = [];
  const rules: ParsedRule[] = [];
  if (input.length > limits.maxListCharacters) {
    return {
      rules: [],
      diagnostics: [
        diagnostic('LIMIT_EXCEEDED', 1, `Rule list exceeds ${limits.maxListCharacters} characters`),
      ],
    };
  }

  const started = Date.now();
  const seen = new Set<string>();
  const lines = input.split(/\r?\n/u);
  for (let index = 0; index < lines.length; index += 1) {
    if (Date.now() - started > limits.maxParseMilliseconds) {
      diagnostics.push(
        diagnostic(
          'LIMIT_EXCEEDED',
          index + 1,
          `Rule parsing exceeded ${limits.maxParseMilliseconds} milliseconds`,
        ),
      );
      break;
    }
    if (rules.length >= limits.maxRules) {
      diagnostics.push(
        diagnostic('LIMIT_EXCEEDED', index + 1, `Rule count exceeds ${limits.maxRules}`),
      );
      break;
    }

    const lineNumber = index + 1;
    const line = (lines[index] ?? '').trim();
    if (!line || line.startsWith('!') || line.startsWith('[')) continue;
    if (line.length > limits.maxLineLength) {
      diagnostics.push(
        diagnostic(
          'LIMIT_EXCEEDED',
          lineNumber,
          `Rule line exceeds ${limits.maxLineLength} characters`,
        ),
      );
      continue;
    }
    if (blockedUnsafeText.test(line)) {
      diagnostics.push(
        diagnostic('UNSUPPORTED_SYNTAX', lineNumber, 'Executable or unsafe rule content'),
      );
      continue;
    }
    if (line.includes('/')) {
      const regexLike =
        (line.startsWith('/') && line.endsWith('/')) || (line.match(/\//g)?.length ?? 0) >= 2;
      if (regexLike && !line.includes('https://') && !line.includes('http://')) {
        diagnostics.push(
          diagnostic('UNSUPPORTED_SYNTAX', lineNumber, 'Regex rules are not supported'),
        );
        continue;
      }
    }

    let cosmeticMarker: '##' | '#?#' | null = null;
    if (line.includes('#?#')) cosmeticMarker = '#?#';
    else if (line.includes('##') && !line.includes('#@#')) cosmeticMarker = '##';
    if (cosmeticMarker) {
      const cosmetic = parseCosmetic(line, lineNumber, options.source, cosmeticMarker === '#?#');
      if ('diagnostic' in cosmetic) {
        diagnostics.push(cosmetic.diagnostic);
      } else {
        if (!seen.has(cosmetic.rule.normalized)) {
          seen.add(cosmetic.rule.normalized);
          rules.push(cosmetic.rule);
        }
      }
      continue;
    }

    const exception = line.startsWith('@@');
    let expression = exception ? line.slice(2) : line;
    let domainScope: readonly string[] | undefined;
    let base = expression;
    let optionsText: string | undefined;
    const dollar = expression.indexOf('$');
    if (dollar >= 0) {
      base = expression.slice(0, dollar);
      optionsText = expression.slice(dollar + 1);
      const domainOption = optionsText.split(',').find((option) => option.startsWith('domain='));
      if (domainOption) {
        const parsed = parseDomainScope(domainOption.slice('domain='.length));
        if (!parsed) {
          diagnostics.push(diagnostic('INVALID_DOMAIN', lineNumber, 'Invalid domain option'));
          continue;
        }
        domainScope = parsed;
      }
      if (
        !optionsText
          .split(',')
          .every(
            (option) =>
              option.startsWith('domain=') ||
              [
                'document',
                'image',
                'script',
                'stylesheet',
                'xhr',
                'subdocument',
                'websocket',
                'third-party',
                'not-third-party',
                '3p',
                '~3p',
              ].includes(option),
          )
      ) {
        diagnostics.push(
          diagnostic('UNSUPPORTED_SYNTAX', lineNumber, 'Unsupported network rule option'),
        );
        continue;
      }
    }

    const domainAnchor = base.startsWith('||');
    const anchorStart = base.startsWith('|');
    const anchorEnd = base.endsWith('|') && !base.endsWith('||');
    if (base.startsWith('||')) base = base.slice(2);
    else if (anchorStart) base = base.slice(1);
    if (anchorEnd) base = base.slice(0, -1);

    if (!base) {
      diagnostics.push(diagnostic('MALFORMED', lineNumber, 'Empty rule pattern'));
      continue;
    }
    if (domainAnchor && (base.includes('*') || base.includes('/'))) {
      diagnostics.push(
        diagnostic(
          'UNSUPPORTED_SYNTAX',
          lineNumber,
          'Domain-anchored wildcards and URL paths are not supported',
        ),
      );
      continue;
    }
    if (base.includes('^')) {
      if (
        !base.endsWith('^') ||
        base.indexOf('^') !== base.length - 1 ||
        base.includes('*') ||
        base.includes('/')
      ) {
        diagnostics.push(
          diagnostic(
            'UNSUPPORTED_SYNTAX',
            lineNumber,
            'Separator syntax is supported only at the end of domain rules',
          ),
        );
        continue;
      }
      base = base.slice(0, -1);
    }
    let mode: ParsedNetworkRule['mode'] = 'pattern';
    let domain: string | null = null;
    if (domainAnchor) {
      domain = normalizedDomain(base);
      if (!domain) {
        diagnostics.push(diagnostic('INVALID_DOMAIN', lineNumber, 'Invalid domain pattern'));
        continue;
      }
      mode = 'domain';
    } else if (
      !anchorStart &&
      !anchorEnd &&
      !base.includes('*') &&
      !base.includes('^') &&
      !base.includes('/')
    ) {
      domain = normalizedDomain(base);
      if (domain) mode = 'domain';
    } else if (!base.includes('*') && !base.includes('/') && base.length <= 253) {
      domain = normalizedDomain(base);
      if (domain) mode = 'domain';
    }
    if (anchorStart || mode === 'domain') {
      if (!base.includes('*') && !base.includes('/')) {
        domain = normalizedDomain(base);
        if (domain) mode = 'domain';
      }
    }
    if (!domain && base.includes('/') && anchorStart === false && anchorEnd === false) {
      mode = 'url';
    }

    if (mode === 'domain' && !domain) {
      diagnostics.push(diagnostic('INVALID_DOMAIN', lineNumber, 'Invalid domain pattern'));
      continue;
    }
    const pattern = mode === 'domain' ? (domain as string) : base;
    const networkOptions = optionsText ? parseOptions(optionsText) : [];
    if (networkOptions === null) {
      diagnostics.push(
        diagnostic('UNSUPPORTED_SYNTAX', lineNumber, 'Unsupported network rule option'),
      );
      continue;
    }

    const network: ParsedNetworkRule = {
      mode,
      pattern,
      anchorStart,
      anchorEnd,
      options: networkOptions,
    };
    const normalizedOptions = [
      ...new Set(networkOptions),
      ...(domainScope === undefined ? [] : [`domain=${domainScope.join('|')}`]),
    ].sort();
    const normalized = `${exception ? '@@' : ''}${network.mode === 'domain' ? '||' : anchorStart ? '|' : ''}${pattern}${anchorEnd ? '|' : ''}${normalizedOptions.length > 0 ? `$${normalizedOptions.join(',')}` : ''}`;
    const id = `${options.source.id}:${lineNumber}`;
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    rules.push({
      id,
      kind: exception ? 'allow' : 'block',
      normalized,
      source: options.source,
      sourceLine: lineNumber,
      ...(domainScope ? { domainScope } : {}),
      domainRepresentable: network.mode === 'domain',
      network,
    });
  }
  return { rules, diagnostics };
}
