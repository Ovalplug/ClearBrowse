import type { CompilerDiagnostic } from '@clearbrowse/shared';
import type { CookieConsentStatus } from '@clearbrowse/cookies';

export type DnrResourceType =
  | 'main_frame'
  | 'sub_frame'
  | 'stylesheet'
  | 'script'
  | 'image'
  | 'xmlhttprequest'
  | 'websocket'
  | 'other';

export interface DnrCondition {
  readonly urlFilter?: string;
  readonly resourceTypes?: readonly DnrResourceType[];
  readonly initiatorDomains?: readonly string[];
  readonly requestDomains?: readonly string[];
  readonly domainType?: 'firstParty' | 'thirdParty';
}

export interface DnrRule {
  readonly id: number;
  readonly priority: number;
  readonly action: { readonly type: 'allow' | 'block' };
  readonly condition: DnrCondition;
}

export interface DnrCompilationResult {
  readonly rules: readonly DnrRule[];
  readonly appliedRuleIds: readonly string[];
  readonly diagnostics: readonly CompilerDiagnostic[];
}

export interface DeclarativeNetRequestApi {
  getDynamicRules(): Promise<readonly DnrRule[]>;
  updateDynamicRules(options: {
    readonly removeRuleIds: readonly number[];
    readonly addRules: readonly DnrRule[];
  }): Promise<void>;
}

export interface ExtensionLocalState {
  readonly schemaVersion: 1;
  readonly enabled: boolean;
  readonly networkStatus: 'active' | 'partial' | 'no-rules';
  readonly autoCloseBlockedTabs: boolean;
  readonly siteAllowlist: readonly string[];
  readonly cosmeticDisabledDomains: readonly string[];
  readonly cookieConsentEnabled: boolean;
  readonly cookieConsentStatus: CookieConsentStatus;
  readonly cookieConsentCounts: Readonly<Record<CookieConsentStatus, number>>;
  readonly popupCleanupRecipes: readonly PopupCleanupRecipe[];
  readonly ruleText: string;
  readonly dynamicRules: readonly DnrRule[];
}

export interface PopupCleanupRecipe {
  readonly schemaVersion: 1;
  readonly domain: string;
  readonly popupSelector: string;
  readonly removeHtmlClasses: readonly string[];
  readonly release: {
    readonly bodyPosition: boolean;
    readonly bodyOverflow: boolean;
    readonly bodyWidth: boolean;
    readonly htmlOverflow: boolean;
    readonly bodyAriaHidden: boolean;
    readonly htmlAriaHidden: boolean;
  };
}

export interface PopupCandidate {
  readonly id: string;
  readonly label: string;
  readonly tagName: string;
}

export type PopupCleanupStatus =
  | 'NOT_DETECTED'
  | 'DETECTED'
  | 'REMOVAL_ATTEMPTED'
  | 'REMOVED'
  | 'RESTORED'
  | 'RESTORATION_FAILED'
  | 'UNSUPPORTED'
  | 'ERROR';

export interface PopupCleanupResult {
  readonly ok: boolean;
  readonly status: PopupCleanupStatus;
  readonly message: string;
  readonly recipe?: PopupCleanupRecipe;
}

export type ExtensionStateLoadResult =
  | { readonly ok: true; readonly state: ExtensionLocalState; readonly isNew: boolean }
  | { readonly ok: false; readonly code: 'STORAGE_READ_FAILED' | 'INVALID_LOCAL_STATE' };

export interface ExtensionStateStore {
  load(): Promise<ExtensionStateLoadResult>;
  save(state: ExtensionLocalState): Promise<void>;
}

export type ProtectionControlState =
  | 'active'
  | 'partial'
  | 'inactive-no-rules'
  | 'disabled'
  | 'rules-still-active'
  | 'unavailable'
  | 'failed';

export interface ProtectionStatus {
  readonly state: ProtectionControlState;
  readonly enabled: boolean | null;
  readonly configuredRuleCount: number;
  readonly appliedRuleCount: number;
  readonly siteAllowlist: readonly string[];
  readonly cosmeticDisabledDomains: readonly string[];
  readonly cookieConsentEnabled: boolean;
  readonly cookieConsentStatus: CookieConsentStatus;
  readonly autoCloseBlockedTabs: boolean;
  readonly errorCode?: string;
}
