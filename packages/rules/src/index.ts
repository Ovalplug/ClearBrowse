export {
  type CompilerDiagnostic,
  type CompilerDiagnosticCode,
  type MatchDecision,
  type MatchRequest,
  type NetworkRuleMode,
  type NetworkRuleOption,
  type ParseDiagnostic,
  type ParseDiagnosticCode,
  type ParsedRule,
  type ParsedCosmeticRule,
  type ParsedNetworkRule,
  type PlatformCompiler,
  type RuleKind,
  type RuleSource,
  type RuleSourceKind,
} from '@clearbrowse/shared';

export { parseRuleList, RULE_LIMITS } from './parser.js';
export type { ParseRuleListOptions, RuleParseResult } from './parser.js';
export { normalizeHostname, matchRules } from './matcher.js';
export type { MatchRulesOptions } from './matcher.js';
