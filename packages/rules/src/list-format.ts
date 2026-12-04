import type { ParseDiagnostic, ParsedRule, RuleSource } from '@clearbrowse/shared';
import { parseRuleList, RULE_LIMITS } from './parser.js';

export const RULE_LIST_FORMAT = 'clearbrowse-rule-list' as const;
export const RULE_LIST_FORMAT_VERSION = 1 as const;

export interface ClearBrowseRuleListDocument {
  readonly format: typeof RULE_LIST_FORMAT;
  readonly formatVersion: typeof RULE_LIST_FORMAT_VERSION;
  readonly id: string;
  readonly version: string;
  readonly rules: readonly string[];
}

export interface RuleListDocumentResult {
  readonly document?: ClearBrowseRuleListDocument;
  readonly rules: readonly ParsedRule[];
  readonly diagnostics: readonly ParseDiagnostic[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function documentDiagnostic(code: ParseDiagnostic['code'], message: string): ParseDiagnostic {
  return { code, sourceLine: 1, message };
}

export function parseClearBrowseRuleListDocument(
  content: string,
  expectedId: string,
  source: RuleSource,
): RuleListDocumentResult {
  if (content.length > RULE_LIMITS.maxListCharacters) {
    return {
      rules: [],
      diagnostics: [
        documentDiagnostic(
          'LIMIT_EXCEEDED',
          `List document exceeds ${RULE_LIMITS.maxListCharacters} characters`,
        ),
      ],
    };
  }

  let value: unknown;
  try {
    value = JSON.parse(content) as unknown;
  } catch {
    return {
      rules: [],
      diagnostics: [documentDiagnostic('MALFORMED', 'List document is not valid JSON')],
    };
  }

  if (!isRecord(value)) {
    return {
      rules: [],
      diagnostics: [documentDiagnostic('MALFORMED', 'List document must be an object')],
    };
  }
  const allowedFields = ['format', 'formatVersion', 'id', 'version', 'rules'];
  const unknownFields = Object.keys(value).filter((key) => !allowedFields.includes(key));
  if (unknownFields.length > 0) {
    return {
      rules: [],
      diagnostics: [
        documentDiagnostic('UNSUPPORTED_SYNTAX', 'List document contains unknown metadata fields'),
      ],
    };
  }
  if (value.format !== RULE_LIST_FORMAT || value.formatVersion !== RULE_LIST_FORMAT_VERSION) {
    return {
      rules: [],
      diagnostics: [
        documentDiagnostic('UNSUPPORTED_SYNTAX', 'Unsupported ClearBrowse list format version'),
      ],
    };
  }
  if (value.id !== expectedId) {
    return {
      rules: [],
      diagnostics: [
        documentDiagnostic('MALFORMED', 'List document ID does not match its definition'),
      ],
    };
  }
  if (
    typeof value.version !== 'string' ||
    !/^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/u.test(value.version)
  ) {
    return {
      rules: [],
      diagnostics: [documentDiagnostic('MALFORMED', 'List version is missing or invalid')],
    };
  }
  if (!Array.isArray(value.rules) || value.rules.length > RULE_LIMITS.maxRules) {
    return {
      rules: [],
      diagnostics: [
        documentDiagnostic(
          'LIMIT_EXCEEDED',
          `List rules must be an array of at most ${RULE_LIMITS.maxRules} entries`,
        ),
      ],
    };
  }
  if (!value.rules.every((rule) => typeof rule === 'string')) {
    return {
      rules: [],
      diagnostics: [documentDiagnostic('MALFORMED', 'Every list rule must be a string')],
    };
  }

  const document: ClearBrowseRuleListDocument = {
    format: RULE_LIST_FORMAT,
    formatVersion: RULE_LIST_FORMAT_VERSION,
    id: expectedId,
    version: value.version,
    rules: value.rules,
  };
  const parsed = parseRuleList(value.rules.join('\n'), { source });
  return {
    document,
    rules: parsed.rules,
    diagnostics: parsed.diagnostics,
  };
}
