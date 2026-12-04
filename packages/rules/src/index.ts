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
export {
  RULE_LIST_FORMAT,
  RULE_LIST_FORMAT_VERSION,
  parseClearBrowseRuleListDocument,
} from './list-format.js';
export type { ClearBrowseRuleListDocument, RuleListDocumentResult } from './list-format.js';
export { FIRST_PARTY_RULE_LISTS } from './catalog.js';
export type { RuleListCategory, RuleListDefinition } from './catalog.js';
export {
  refreshRuleList,
  loadActiveRuleListOffline,
  validateRuleListDefinition,
} from './lifecycle.js';
export type {
  InstalledRuleList,
  OfflineRuleListResult,
  RuleListDownload,
  RuleListFetcher,
  RuleListStorage,
  RuleListUpdateOptions,
  RuleListUpdateResult,
  RuleListUpdateState,
  StagedRuleList,
} from './lifecycle.js';
