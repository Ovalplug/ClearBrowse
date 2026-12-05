export type RuleKind = 'block' | 'allow' | 'cosmetic';
export type RuleSourceKind = 'first-party' | 'community' | 'user';

export interface RuleSource {
  readonly id: string;
  readonly kind: RuleSourceKind;
  readonly version: string;
  readonly checksum: string;
  readonly attribution: string;
  readonly license?: string;
  readonly category?: 'ads' | 'trackers' | 'cookies' | 'annoyances' | 'malware' | 'custom';
  readonly updateIntervalHours?: number;
}

export interface ParsedRule {
  readonly id: string;
  readonly kind: RuleKind;
  readonly normalized: string;
  readonly source: RuleSource;
  readonly sourceLine: number;
  readonly domainScope?: readonly string[];
  readonly domainRepresentable: boolean;
  readonly network?: ParsedNetworkRule;
  readonly cosmetic?: ParsedCosmeticRule;
}

export type NetworkRuleMode = 'domain' | 'url' | 'pattern';

export interface ParsedNetworkRule {
  readonly mode: NetworkRuleMode;
  readonly pattern: string;
  readonly anchorStart: boolean;
  readonly anchorEnd: boolean;
  readonly options: readonly NetworkRuleOption[];
}

export type NetworkRuleOption =
  | 'document'
  | 'image'
  | 'script'
  | 'stylesheet'
  | 'xhr'
  | 'subdocument'
  | 'websocket'
  | 'third-party'
  | 'not-third-party';

export interface ParsedCosmeticRule {
  readonly selector: string;
  readonly domains: readonly string[];
  readonly exception: boolean;
  readonly extended: boolean;
}

export type ParseDiagnosticCode =
  'MALFORMED' | 'UNSUPPORTED_SYNTAX' | 'INVALID_DOMAIN' | 'LIMIT_EXCEEDED';

export interface ParseDiagnostic {
  readonly code: ParseDiagnosticCode;
  readonly ruleId?: string;
  readonly sourceLine: number;
  readonly message: string;
}

export type MatchScheme = 'http' | 'https';
export type MatchResourceType =
  'document' | 'image' | 'script' | 'stylesheet' | 'xhr' | 'subdocument' | 'websocket' | 'other';

export interface MatchRequest {
  readonly hostname: string;
  readonly url: string;
  readonly topLevelHostname?: string;
  readonly isThirdParty?: boolean;
  readonly resourceType: MatchResourceType;
  readonly port?: number;
  readonly scheme: MatchScheme;
}

export type MatchDecisionReason = 'user-allow' | 'user-block' | 'list-exception' | 'list-block';

export interface MatchDecision {
  readonly action: 'allow' | 'block' | 'none';
  readonly matchedRuleId?: string;
  readonly reason?: MatchDecisionReason;
}

export type CompilerDiagnosticCode =
  'SUPPORTED' | 'UNSUPPORTED_SYNTAX' | 'QUOTA_LIMIT' | 'CONFLICT' | 'SAFE_DOMAIN_ONLY';

export interface CompilerDiagnostic {
  readonly code: CompilerDiagnosticCode;
  readonly ruleId: string;
  readonly sourceLine: number;
  readonly message: string;
}

export interface PlatformCompiler {
  compile(rules: readonly ParsedRule[]): {
    appliedRuleIds: readonly string[];
    diagnostics: readonly CompilerDiagnostic[];
  };
}
