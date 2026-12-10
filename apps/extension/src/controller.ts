import type { AllowBlockOverride } from '@clearbrowse/config';
import type { ParsedRule } from '@clearbrowse/shared';
import { compileDnrRules, normalizeDnrDomain } from './compiler.js';
import { MAX_SITE_ALLOWLIST_ENTRIES } from './state.js';
import { MAX_POPUP_RECIPES, validatePopupCleanupRecipe } from './popup-cleanup.js';
import type { CookieConsentStatus } from '@clearbrowse/cookies';
import type {
  DeclarativeNetRequestApi,
  DnrCompilationResult,
  DnrRule,
  ExtensionLocalState,
  ExtensionStateStore,
  ProtectionStatus,
  PopupCleanupRecipe,
} from './types.js';

export type ApplyRulesState = 'applied' | 'partial' | 'disabled' | 'no-rules' | 'failed';

export interface ApplyRulesResult {
  readonly state: ApplyRulesState;
  readonly appliedRuleCount: number;
  readonly diagnostics: DnrCompilationResult['diagnostics'];
  readonly errorCode?: string;
  readonly rollbackError?: string;
}

export interface ProtectionControlResult {
  readonly state: 'enabled' | 'disabled' | 'no-rules' | 'failed';
  readonly enabled: boolean | null;
  readonly appliedRuleCount: number;
  readonly errorCode?: string;
  readonly rollbackError?: string;
}

function isSiteAllowRule(rule: DnrRule): boolean {
  return (
    rule.priority === 200 &&
    rule.action.type === 'allow' &&
    rule.condition.urlFilter === undefined &&
    rule.condition.initiatorDomains?.length === 1
  );
}

function reassignIds(rules: readonly DnrRule[]): DnrRule[] {
  return rules.map((rule, index) => ({ ...rule, id: index + 1 }));
}

function hasBlockingRules(rules: readonly DnrRule[]): boolean {
  return rules.some((rule) => rule.action.type === 'block');
}

function canonicalRule(rule: DnrRule): string {
  const condition = Object.fromEntries(
    Object.entries(rule.condition)
      .filter(([key, value]) => {
        if (value === undefined || value === null) return false;
        if (key === 'isUrlFilterCaseSensitive' && value === false) return false;
        if (Array.isArray(value) && value.length === 0) return false;
        return true;
      })
      .map(([key, value]) => [key, Array.isArray(value) ? [...value].sort() : value])
      .sort(([left], [right]) => left.localeCompare(right)),
  );
  return JSON.stringify({
    id: rule.id,
    priority: rule.priority,
    action: rule.action.type,
    condition,
  });
}

function rulesMatch(expected: readonly DnrRule[], actual: readonly DnrRule[]): boolean {
  if (expected.length !== actual.length) return false;
  const expectedRules = [...expected].sort((left, right) => left.id - right.id);
  const actualRules = [...actual].sort((left, right) => left.id - right.id);
  return expectedRules.every((rule, index) => {
    const applied = actualRules[index];
    return applied !== undefined && canonicalRule(rule) === canonicalRule(applied);
  });
}

async function loadCurrentState(store: ExtensionStateStore) {
  try {
    return await store.load();
  } catch {
    return { ok: false as const, code: 'STORAGE_READ_FAILED' as const };
  }
}

async function restoreState(
  store: ExtensionStateStore,
  state: ExtensionLocalState,
): Promise<string | undefined> {
  try {
    await store.save(state);
    return undefined;
  } catch {
    return 'STATE_ROLLBACK_FAILED';
  }
}

async function replaceRules(
  api: DeclarativeNetRequestApi,
  store: ExtensionStateStore,
  previousState: ExtensionLocalState,
  nextState: ExtensionLocalState,
): Promise<{ readonly errorCode?: string; readonly rollbackError?: string }> {
  let existingRules: readonly DnrRule[];
  try {
    existingRules = await api.getDynamicRules();
  } catch {
    return { errorCode: 'READ_DYNAMIC_RULES_FAILED' };
  }
  try {
    await store.save(nextState);
  } catch {
    return { errorCode: 'SAVE_STATE_FAILED' };
  }
  try {
    await api.updateDynamicRules({
      removeRuleIds: existingRules.map((rule) => rule.id),
      addRules: nextState.enabled ? nextState.dynamicRules : [],
    });
    return {};
  } catch {
    const rollbackError = await restoreState(store, previousState);
    return {
      errorCode: 'UPDATE_DYNAMIC_RULES_FAILED',
      ...(rollbackError === undefined ? {} : { rollbackError }),
    };
  }
}

export async function applyNetworkRules(
  api: DeclarativeNetRequestApi,
  store: ExtensionStateStore,
  rules: readonly ParsedRule[],
  options: {
    readonly userOverrides?: readonly AllowBlockOverride[];
    readonly ruleText?: string;
  } = {},
): Promise<ApplyRulesResult> {
  const loaded = await loadCurrentState(store);
  if (!loaded.ok) {
    return {
      state: 'failed',
      appliedRuleCount: 0,
      diagnostics: [],
      errorCode: loaded.code,
    };
  }
  const previousState = loaded.state;
  const compiled = compileDnrRules(rules, {
    ...(options.userOverrides === undefined ? {} : { userOverrides: options.userOverrides }),
    siteAllowlist: previousState.siteAllowlist,
  });
  const nextState: ExtensionLocalState = {
    ...previousState,
    networkStatus: !hasBlockingRules(compiled.rules)
      ? 'no-rules'
      : compiled.diagnostics.some((diagnostic) => diagnostic.code !== 'SUPPORTED')
        ? 'partial'
        : 'active',
    dynamicRules: compiled.rules,
    ...(options.ruleText === undefined ? {} : { ruleText: options.ruleText }),
  };
  const replaced = await replaceRules(api, store, previousState, nextState);
  if (replaced.errorCode) {
    return {
      state: 'failed',
      appliedRuleCount: 0,
      diagnostics: compiled.diagnostics,
      errorCode: replaced.errorCode,
      ...(replaced.rollbackError === undefined ? {} : { rollbackError: replaced.rollbackError }),
    };
  }

  if (!nextState.enabled) {
    return {
      state: 'disabled',
      appliedRuleCount: 0,
      diagnostics: compiled.diagnostics,
    };
  }
  const partial = compiled.diagnostics.some((diagnostic) => diagnostic.code !== 'SUPPORTED');
  return {
    state: !hasBlockingRules(compiled.rules) ? 'no-rules' : partial ? 'partial' : 'applied',
    appliedRuleCount: compiled.rules.length,
    diagnostics: compiled.diagnostics,
  };
}

export async function setProtectionEnabled(
  api: DeclarativeNetRequestApi,
  store: ExtensionStateStore,
  enabled: boolean,
): Promise<ProtectionControlResult> {
  const loaded = await loadCurrentState(store);
  if (!loaded.ok) {
    if (!enabled) {
      let existingRules: readonly DnrRule[];
      try {
        existingRules = await api.getDynamicRules();
        await api.updateDynamicRules({
          removeRuleIds: existingRules.map((rule) => rule.id),
          addRules: [],
        });
      } catch {
        return {
          state: 'failed',
          enabled: null,
          appliedRuleCount: 0,
          errorCode: 'EMERGENCY_DISABLE_FAILED',
        };
      }
      try {
        await store.save({
          schemaVersion: 1,
          enabled: false,
          networkStatus: 'no-rules',
          autoCloseBlockedTabs: false,
          siteAllowlist: [],
          cosmeticDisabledDomains: [],
          cookieConsentEnabled: false,
          cookieConsentStatus: 'NOT_DETECTED',
          cookieConsentCounts: {
            NOT_DETECTED: 0,
            DETECTED: 0,
            REJECTION_ATTEMPTED: 0,
            REJECTED: 0,
            VERIFICATION_FAILED: 0,
            UNSUPPORTED: 0,
            ERROR: 0,
          },
          popupCleanupRecipes: [],
          ruleText: '',
          dynamicRules: [],
        });
      } catch {
        return {
          state: 'failed',
          enabled: false,
          appliedRuleCount: 0,
          errorCode: 'LOCAL_STATE_RESET_FAILED',
        };
      }
      return { state: 'disabled', enabled: false, appliedRuleCount: 0 };
    }
    return {
      state: 'failed',
      enabled: null,
      appliedRuleCount: 0,
      errorCode: loaded.code,
    };
  }
  const previousState = loaded.state;
  if (enabled && !hasBlockingRules(previousState.dynamicRules)) {
    return { state: 'no-rules', enabled: false, appliedRuleCount: 0 };
  }
  const nextState: ExtensionLocalState = { ...previousState, enabled };
  const replaced = await replaceRules(api, store, previousState, nextState);
  if (replaced.errorCode) {
    return {
      state: 'failed',
      enabled: previousState.enabled,
      appliedRuleCount: 0,
      errorCode: replaced.errorCode,
      ...(replaced.rollbackError === undefined ? {} : { rollbackError: replaced.rollbackError }),
    };
  }
  return {
    state: enabled ? 'enabled' : 'disabled',
    enabled,
    appliedRuleCount: enabled ? nextState.dynamicRules.length : 0,
  };
}

export async function updateSiteAllowlist(
  api: DeclarativeNetRequestApi,
  store: ExtensionStateStore,
  domainInput: string,
  allowed: boolean,
): Promise<ApplyRulesResult> {
  const domain = normalizeDnrDomain(domainInput);
  if (!domain) {
    return {
      state: 'failed',
      appliedRuleCount: 0,
      diagnostics: [],
      errorCode: 'INVALID_ALLOWLIST_DOMAIN',
    };
  }
  const loaded = await loadCurrentState(store);
  if (!loaded.ok) {
    return {
      state: 'failed',
      appliedRuleCount: 0,
      diagnostics: [],
      errorCode: loaded.code,
    };
  }
  const previousState = loaded.state;
  const siteAllowlist = new Set(previousState.siteAllowlist);
  if (allowed) siteAllowlist.add(domain);
  else siteAllowlist.delete(domain);
  if (siteAllowlist.size > MAX_SITE_ALLOWLIST_ENTRIES) {
    return {
      state: 'failed',
      appliedRuleCount: 0,
      diagnostics: [],
      errorCode: 'SITE_ALLOWLIST_LIMIT_EXCEEDED',
    };
  }
  const normalizedAllowlist = [...siteAllowlist].sort();
  const baseRules = previousState.dynamicRules.filter((rule) => !isSiteAllowRule(rule));
  const compiledAllowlist = compileDnrRules([], {
    maxRuleCount: Math.max(0, 5000 - baseRules.length),
    siteAllowlist: normalizedAllowlist,
  });
  const diagnostics = compiledAllowlist.diagnostics;
  const nextRules = reassignIds([...baseRules, ...compiledAllowlist.rules]);
  const nextState: ExtensionLocalState = {
    ...previousState,
    siteAllowlist: normalizedAllowlist,
    dynamicRules: nextRules,
    networkStatus: !hasBlockingRules(nextRules)
      ? 'no-rules'
      : diagnostics.some((diagnostic) => diagnostic.code !== 'SUPPORTED')
        ? 'partial'
        : previousState.networkStatus,
  };
  const replaced = await replaceRules(api, store, previousState, nextState);
  if (replaced.errorCode) {
    return {
      state: 'failed',
      appliedRuleCount: 0,
      diagnostics,
      errorCode: replaced.errorCode,
      ...(replaced.rollbackError === undefined ? {} : { rollbackError: replaced.rollbackError }),
    };
  }
  const partial = diagnostics.some((diagnostic) => diagnostic.code !== 'SUPPORTED');
  return {
    state: partial ? 'partial' : nextRules.length === 0 ? 'no-rules' : 'applied',
    appliedRuleCount: nextRules.length,
    diagnostics,
  };
}

export async function updateCosmeticDisabled(
  store: ExtensionStateStore,
  domainInput: string,
  disabled: boolean,
): Promise<ApplyRulesResult> {
  const domain = normalizeDnrDomain(domainInput);
  if (!domain) {
    return {
      state: 'failed',
      appliedRuleCount: 0,
      diagnostics: [],
      errorCode: 'INVALID_COSMETIC_DOMAIN',
    };
  }
  const loaded = await loadCurrentState(store);
  if (!loaded.ok) {
    return {
      state: 'failed',
      appliedRuleCount: 0,
      diagnostics: [],
      errorCode: loaded.code,
    };
  }
  const domains = new Set(loaded.state.cosmeticDisabledDomains);
  if (disabled) domains.add(domain);
  else domains.delete(domain);
  if (domains.size > MAX_SITE_ALLOWLIST_ENTRIES) {
    return {
      state: 'failed',
      appliedRuleCount: 0,
      diagnostics: [],
      errorCode: 'COSMETIC_DOMAIN_LIMIT_EXCEEDED',
    };
  }
  const nextState: ExtensionLocalState = {
    ...loaded.state,
    cosmeticDisabledDomains: [...domains].sort(),
  };
  try {
    await store.save(nextState);
  } catch {
    return {
      state: 'failed',
      appliedRuleCount: 0,
      diagnostics: [],
      errorCode: 'LOCAL_STATE_SAVE_FAILED',
    };
  }
  return {
    state: 'applied',
    appliedRuleCount: loaded.state.dynamicRules.length,
    diagnostics: [],
  };
}

export async function setCookieConsentEnabled(
  store: ExtensionStateStore,
  enabled: boolean,
): Promise<ApplyRulesResult> {
  const loaded = await loadCurrentState(store);
  if (!loaded.ok) {
    return {
      state: 'failed',
      appliedRuleCount: 0,
      diagnostics: [],
      errorCode: loaded.code,
    };
  }
  try {
    await store.save({ ...loaded.state, cookieConsentEnabled: enabled });
  } catch {
    return {
      state: 'failed',
      appliedRuleCount: 0,
      diagnostics: [],
      errorCode: 'LOCAL_STATE_SAVE_FAILED',
    };
  }
  return {
    state: 'applied',
    appliedRuleCount: loaded.state.dynamicRules.length,
    diagnostics: [],
  };
}

export async function setAutoCloseBlockedTabs(
  store: ExtensionStateStore,
  enabled: boolean,
): Promise<ApplyRulesResult> {
  const loaded = await loadCurrentState(store);
  if (!loaded.ok) {
    return {
      state: 'failed',
      appliedRuleCount: 0,
      diagnostics: [],
      errorCode: loaded.code,
    };
  }
  try {
    await store.save({ ...loaded.state, autoCloseBlockedTabs: enabled });
  } catch {
    return {
      state: 'failed',
      appliedRuleCount: 0,
      diagnostics: [],
      errorCode: 'LOCAL_STATE_SAVE_FAILED',
    };
  }
  return {
    state: 'applied',
    appliedRuleCount: loaded.state.dynamicRules.length,
    diagnostics: [],
  };
}

export async function recordCookieConsentStatus(
  store: ExtensionStateStore,
  status: CookieConsentStatus,
): Promise<ApplyRulesResult> {
  const loaded = await loadCurrentState(store);
  if (!loaded.ok) {
    return {
      state: 'failed',
      appliedRuleCount: 0,
      diagnostics: [],
      errorCode: loaded.code,
    };
  }

  const currentCount = loaded.state.cookieConsentCounts[status];
  try {
    await store.save({
      ...loaded.state,
      cookieConsentStatus: status,
      cookieConsentCounts: {
        ...loaded.state.cookieConsentCounts,
        [status]: Math.min(Number.MAX_SAFE_INTEGER, currentCount + 1),
      },
    });
  } catch {
    return {
      state: 'failed',
      appliedRuleCount: 0,
      diagnostics: [],
      errorCode: 'LOCAL_STATE_SAVE_FAILED',
    };
  }

  return {
    state: 'applied',
    appliedRuleCount: loaded.state.dynamicRules.length,
    diagnostics: [],
  };
}

export async function setPopupCleanupRecipe(
  store: ExtensionStateStore,
  recipeInput: unknown,
  enabled: boolean,
): Promise<ApplyRulesResult> {
  const recipe = validatePopupCleanupRecipe(recipeInput);
  if (!recipe) {
    return {
      state: 'failed',
      appliedRuleCount: 0,
      diagnostics: [],
      errorCode: 'INVALID_POPUP_CLEANUP_RECIPE',
    };
  }
  const loaded = await loadCurrentState(store);
  if (!loaded.ok) {
    return {
      state: 'failed',
      appliedRuleCount: 0,
      diagnostics: [],
      errorCode: loaded.code,
    };
  }
  const recipes = new Map(loaded.state.popupCleanupRecipes.map((entry) => [entry.domain, entry]));
  if (enabled) recipes.set(recipe.domain, recipe);
  else recipes.delete(recipe.domain);
  if (recipes.size > MAX_POPUP_RECIPES) {
    return {
      state: 'failed',
      appliedRuleCount: 0,
      diagnostics: [],
      errorCode: 'POPUP_CLEANUP_RECIPE_LIMIT_EXCEEDED',
    };
  }
  const popupCleanupRecipes: PopupCleanupRecipe[] = [...recipes.values()].sort((left, right) =>
    left.domain.localeCompare(right.domain),
  );
  try {
    await store.save({ ...loaded.state, popupCleanupRecipes });
  } catch {
    return {
      state: 'failed',
      appliedRuleCount: 0,
      diagnostics: [],
      errorCode: 'LOCAL_STATE_SAVE_FAILED',
    };
  }
  return {
    state: 'applied',
    appliedRuleCount: loaded.state.dynamicRules.length,
    diagnostics: [],
  };
}

export async function readProtectionStatus(
  api: DeclarativeNetRequestApi,
  store: ExtensionStateStore,
): Promise<ProtectionStatus> {
  const loaded = await loadCurrentState(store);
  if (!loaded.ok) {
    return {
      state: 'failed',
      enabled: null,
      configuredRuleCount: 0,
      appliedRuleCount: 0,
      siteAllowlist: [],
      cosmeticDisabledDomains: [],
      cookieConsentEnabled: false,
      cookieConsentStatus: 'NOT_DETECTED',
      autoCloseBlockedTabs: false,
      errorCode: loaded.code,
    };
  }
  let dynamicRules: readonly DnrRule[];
  try {
    dynamicRules = await api.getDynamicRules();
  } catch {
    return {
      state: 'failed',
      enabled: loaded.state.enabled,
      configuredRuleCount: loaded.state.dynamicRules.length,
      appliedRuleCount: 0,
      siteAllowlist: loaded.state.siteAllowlist,
      cosmeticDisabledDomains: loaded.state.cosmeticDisabledDomains,
      cookieConsentEnabled: loaded.state.cookieConsentEnabled,
      cookieConsentStatus: loaded.state.cookieConsentStatus,
      autoCloseBlockedTabs: loaded.state.autoCloseBlockedTabs,
      errorCode: 'READ_DYNAMIC_RULES_FAILED',
    };
  }
  const state = !loaded.state.enabled
    ? dynamicRules.length > 0
      ? 'rules-still-active'
      : hasBlockingRules(loaded.state.dynamicRules)
        ? 'disabled'
        : 'inactive-no-rules'
    : rulesMatch(loaded.state.dynamicRules, dynamicRules)
      ? hasBlockingRules(loaded.state.dynamicRules)
        ? loaded.state.networkStatus === 'partial'
          ? 'partial'
          : 'active'
        : 'inactive-no-rules'
      : dynamicRules.length > 0 || loaded.state.dynamicRules.length > 0
        ? 'unavailable'
        : 'inactive-no-rules';
  return {
    state,
    enabled: loaded.state.enabled,
    configuredRuleCount: loaded.state.dynamicRules.length,
    appliedRuleCount: dynamicRules.length,
    siteAllowlist: loaded.state.siteAllowlist,
    cosmeticDisabledDomains: loaded.state.cosmeticDisabledDomains,
    cookieConsentEnabled: loaded.state.cookieConsentEnabled,
    cookieConsentStatus: loaded.state.cookieConsentStatus,
    autoCloseBlockedTabs: loaded.state.autoCloseBlockedTabs,
  };
}
