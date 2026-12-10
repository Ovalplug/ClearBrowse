import { normalizeDnrDomain } from './compiler.js';
import { validatePopupCleanupRecipes } from './popup-cleanup.js';
import type {
  DnrCondition,
  DnrResourceType,
  DnrRule,
  ExtensionLocalState,
  ExtensionStateLoadResult,
  ExtensionStateStore,
} from './types.js';

export const EXTENSION_STATE_KEY = 'clearbrowse.extension.state.v1';
export const MAX_LOCAL_RULE_TEXT_CHARACTERS = 256 * 1024;
export const MAX_SITE_ALLOWLIST_ENTRIES = 1000;

const cookieConsentStatuses = [
  'NOT_DETECTED',
  'DETECTED',
  'REJECTION_ATTEMPTED',
  'REJECTED',
  'VERIFICATION_FAILED',
  'UNSUPPORTED',
  'ERROR',
] as const;

function emptyCookieConsentCounts(): Record<(typeof cookieConsentStatuses)[number], number> {
  return {
    NOT_DETECTED: 0,
    DETECTED: 0,
    REJECTION_ATTEMPTED: 0,
    REJECTED: 0,
    VERIFICATION_FAILED: 0,
    UNSUPPORTED: 0,
    ERROR: 0,
  };
}

function validCookieConsentCounts(value: unknown): boolean {
  if (!isRecord(value)) return false;
  return (
    onlyFields(value, [...cookieConsentStatuses]) &&
    cookieConsentStatuses.every(
      (status) =>
        typeof value[status] === 'number' &&
        Number.isSafeInteger(value[status]) &&
        (value[status] as number) >= 0,
    )
  );
}

export interface BrowserLocalStorageArea {
  get(key: string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
}

const resourceTypes = new Set<DnrResourceType>([
  'main_frame',
  'sub_frame',
  'stylesheet',
  'script',
  'image',
  'xmlhttprequest',
  'websocket',
  'other',
]);

function hasBlockingRules(rules: readonly DnrRule[]): boolean {
  return rules.some((rule) => rule.action.type === 'block');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function onlyFields(value: Record<string, unknown>, fields: readonly string[]): boolean {
  return Object.keys(value).every((key) => fields.includes(key));
}

function isStringArray(value: unknown, domains = false): value is string[] {
  return (
    Array.isArray(value) &&
    value.every((item) => {
      if (typeof item !== 'string') return false;
      return !domains || normalizeDnrDomain(item) === item;
    })
  );
}

function validateCondition(value: unknown): value is DnrCondition {
  if (
    !isRecord(value) ||
    !onlyFields(value, [
      'urlFilter',
      'resourceTypes',
      'initiatorDomains',
      'requestDomains',
      'domainType',
    ])
  ) {
    return false;
  }
  if (value.urlFilter !== undefined) {
    if (
      typeof value.urlFilter !== 'string' ||
      value.urlFilter.length === 0 ||
      value.urlFilter.length > 2000 ||
      /[\u0000-\u001f]/u.test(value.urlFilter)
    ) {
      return false;
    }
  }
  if (
    value.resourceTypes !== undefined &&
    (!Array.isArray(value.resourceTypes) ||
      !value.resourceTypes.every(
        (type): type is DnrResourceType =>
          typeof type === 'string' && resourceTypes.has(type as DnrResourceType),
      ))
  ) {
    return false;
  }
  if (value.initiatorDomains !== undefined && !isStringArray(value.initiatorDomains, true)) {
    return false;
  }
  if (value.requestDomains !== undefined && !isStringArray(value.requestDomains, true)) {
    return false;
  }
  if (
    value.domainType !== undefined &&
    value.domainType !== 'firstParty' &&
    value.domainType !== 'thirdParty'
  ) {
    return false;
  }
  return (
    typeof value.urlFilter === 'string' ||
    (Array.isArray(value.initiatorDomains) && value.initiatorDomains.length > 0) ||
    (Array.isArray(value.requestDomains) && value.requestDomains.length > 0)
  );
}

function validateDnrRule(value: unknown): value is DnrRule {
  if (!isRecord(value) || !onlyFields(value, ['id', 'priority', 'action', 'condition'])) {
    return false;
  }
  return (
    typeof value.id === 'number' &&
    Number.isSafeInteger(value.id) &&
    value.id > 0 &&
    typeof value.priority === 'number' &&
    Number.isSafeInteger(value.priority) &&
    value.priority > 0 &&
    isRecord(value.action) &&
    onlyFields(value.action, ['type']) &&
    (value.action.type === 'allow' || value.action.type === 'block') &&
    validateCondition(value.condition)
  );
}

export function validateExtensionLocalState(value: unknown): ExtensionStateLoadResult {
  if (!isRecord(value)) {
    return { ok: false, code: 'INVALID_LOCAL_STATE' };
  }
  if (
    !onlyFields(value, [
      'schemaVersion',
      'enabled',
      'networkStatus',
      'autoCloseBlockedTabs',
      'siteAllowlist',
      'cosmeticDisabledDomains',
      'cookieConsentEnabled',
      'cookieConsentStatus',
      'cookieConsentCounts',
      'popupCleanupRecipes',
      'ruleText',
      'dynamicRules',
    ]) ||
    value.schemaVersion !== 1 ||
    typeof value.enabled !== 'boolean' ||
    (value.autoCloseBlockedTabs !== undefined && typeof value.autoCloseBlockedTabs !== 'boolean') ||
    (value.networkStatus !== undefined &&
      value.networkStatus !== 'active' &&
      value.networkStatus !== 'partial' &&
      value.networkStatus !== 'no-rules') ||
    !isStringArray(value.siteAllowlist, true) ||
    value.siteAllowlist.length > MAX_SITE_ALLOWLIST_ENTRIES ||
    (value.cosmeticDisabledDomains !== undefined &&
      (!isStringArray(value.cosmeticDisabledDomains, true) ||
        value.cosmeticDisabledDomains.length > MAX_SITE_ALLOWLIST_ENTRIES)) ||
    (value.cookieConsentEnabled !== undefined && typeof value.cookieConsentEnabled !== 'boolean') ||
    (value.cookieConsentStatus !== undefined &&
      !cookieConsentStatuses.includes(
        value.cookieConsentStatus as (typeof cookieConsentStatuses)[number],
      )) ||
    (value.cookieConsentCounts !== undefined &&
      !validCookieConsentCounts(value.cookieConsentCounts)) ||
    (value.popupCleanupRecipes !== undefined &&
      validatePopupCleanupRecipes(value.popupCleanupRecipes) === null) ||
    typeof value.ruleText !== 'string' ||
    value.ruleText.length > MAX_LOCAL_RULE_TEXT_CHARACTERS ||
    !Array.isArray(value.dynamicRules)
  ) {
    return { ok: false, code: 'INVALID_LOCAL_STATE' };
  }
  const dynamicRules: DnrRule[] = [];
  for (const rule of value.dynamicRules) {
    if (!validateDnrRule(rule)) return { ok: false, code: 'INVALID_LOCAL_STATE' };
    dynamicRules.push(rule);
  }
  const ids = dynamicRules.map((rule) => rule.id);
  if (
    new Set(ids).size !== ids.length ||
    new Set(value.siteAllowlist).size !== value.siteAllowlist.length ||
    new Set(value.cosmeticDisabledDomains === undefined ? [] : value.cosmeticDisabledDomains)
      .size !==
      (value.cosmeticDisabledDomains === undefined ? 0 : value.cosmeticDisabledDomains.length)
  ) {
    return { ok: false, code: 'INVALID_LOCAL_STATE' };
  }
  return {
    ok: true,
    isNew: false,
    state: {
      schemaVersion: 1,
      enabled: value.enabled,
      autoCloseBlockedTabs:
        value.autoCloseBlockedTabs === undefined ? false : value.autoCloseBlockedTabs,
      networkStatus:
        value.networkStatus === undefined
          ? hasBlockingRules(dynamicRules)
            ? 'active'
            : 'no-rules'
          : value.networkStatus,
      siteAllowlist: value.siteAllowlist,
      cosmeticDisabledDomains:
        value.cosmeticDisabledDomains === undefined ? [] : value.cosmeticDisabledDomains,
      cookieConsentEnabled:
        value.cookieConsentEnabled === undefined ? true : value.cookieConsentEnabled,
      cookieConsentStatus:
        value.cookieConsentStatus === undefined
          ? 'NOT_DETECTED'
          : (value.cookieConsentStatus as (typeof cookieConsentStatuses)[number]),
      cookieConsentCounts:
        value.cookieConsentCounts === undefined
          ? emptyCookieConsentCounts()
          : (value.cookieConsentCounts as Record<(typeof cookieConsentStatuses)[number], number>),
      popupCleanupRecipes:
        value.popupCleanupRecipes === undefined
          ? []
          : (validatePopupCleanupRecipes(value.popupCleanupRecipes) ?? []),
      ruleText: value.ruleText,
      dynamicRules,
    },
  };
}

export function createExtensionStateStore(area: BrowserLocalStorageArea): ExtensionStateStore {
  return {
    async load(): Promise<ExtensionStateLoadResult> {
      let values: Record<string, unknown>;
      try {
        values = await area.get(EXTENSION_STATE_KEY);
      } catch {
        return { ok: false, code: 'STORAGE_READ_FAILED' };
      }
      if (!Object.hasOwn(values, EXTENSION_STATE_KEY)) {
        return {
          ok: true,
          isNew: true,
          state: {
            schemaVersion: 1,
            enabled: true,
            networkStatus: 'no-rules',
            autoCloseBlockedTabs: false,
            siteAllowlist: [],
            cosmeticDisabledDomains: [],
            cookieConsentEnabled: true,
            cookieConsentStatus: 'NOT_DETECTED',
            cookieConsentCounts: emptyCookieConsentCounts(),
            popupCleanupRecipes: [],
            ruleText: '',
            dynamicRules: [],
          },
        };
      }
      const validated = validateExtensionLocalState(values[EXTENSION_STATE_KEY]);
      return validated.ok ? { ...validated, isNew: false } : validated;
    },
    async save(state: ExtensionLocalState): Promise<void> {
      const validated = validateExtensionLocalState(state);
      if (!validated.ok) throw new Error('Refusing to persist invalid extension state');
      await area.set({ [EXTENSION_STATE_KEY]: validated.state });
    },
  };
}
