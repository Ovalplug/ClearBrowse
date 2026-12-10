import { describe, expect, it } from 'vitest';
import { parseRuleList } from '@clearbrowse/rules';
import type { RuleSource } from '@clearbrowse/shared';
import {
  applyNetworkRules,
  recordCookieConsentStatus,
  readProtectionStatus,
  setAutoCloseBlockedTabs,
  setCookieConsentEnabled,
  setPopupCleanupRecipe,
  setProtectionEnabled,
  updateCosmeticDisabled,
  updateSiteAllowlist,
} from '../src/controller.js';
import type {
  DeclarativeNetRequestApi,
  DnrRule,
  ExtensionLocalState,
  ExtensionStateLoadResult,
  ExtensionStateStore,
} from '../src/types.js';
import { validateExtensionLocalState } from '../src/state.js';

const source: RuleSource = {
  id: 'fixture-list',
  kind: 'first-party',
  version: '1',
  checksum: 'fixture',
  attribution: 'Fixture',
};

function parse(input: string) {
  return parseRuleList(input, { source }).rules;
}

class MemoryDnr implements DeclarativeNetRequestApi {
  rules: readonly DnrRule[] = [];
  failUpdate = false;
  failRead = false;

  async getDynamicRules(): Promise<readonly DnrRule[]> {
    if (this.failRead) throw new Error('test read failure');
    return this.rules;
  }

  async updateDynamicRules(options: {
    readonly removeRuleIds: readonly number[];
    readonly addRules: readonly DnrRule[];
  }): Promise<void> {
    if (this.failUpdate) throw new Error('test update failure');
    const removed = new Set(options.removeRuleIds);
    this.rules = [...this.rules.filter((rule) => !removed.has(rule.id)), ...options.addRules];
  }
}

class MemoryStore implements ExtensionStateStore {
  state: ExtensionLocalState = {
    schemaVersion: 1,
    enabled: true,
    networkStatus: 'no-rules',
    autoCloseBlockedTabs: false,
    siteAllowlist: [],
    cosmeticDisabledDomains: [],
    cookieConsentEnabled: true,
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
  };
  error: 'STORAGE_READ_FAILED' | 'INVALID_LOCAL_STATE' | null = null;
  failSave = false;

  async load(): Promise<ExtensionStateLoadResult> {
    const error = this.error;
    if (error !== null) return { ok: false, code: error };
    return { ok: true, isNew: false, state: this.state };
  }

  async save(state: ExtensionLocalState): Promise<void> {
    if (this.failSave) throw new Error('test save failure');
    this.state = state;
    this.error = null;
  }
}

describe('extension rule application and controls', () => {
  it('applies compiled rules only after local state is saved', async () => {
    const api = new MemoryDnr();
    const store = new MemoryStore();
    const result = await applyNetworkRules(api, store, parse('||ads.example^'), {
      ruleText: '||ads.example^',
    });
    expect(result.state).toBe('applied');
    expect(api.rules).toHaveLength(2);
    expect(store.state.dynamicRules).toEqual(api.rules);
    expect(store.state.ruleText).toBe('||ads.example^');
    expect(await readProtectionStatus(api, store)).toMatchObject({
      state: 'active',
      enabled: true,
      configuredRuleCount: 2,
      appliedRuleCount: 2,
    });
  });

  it('retains the last applied rules if a new DNR update fails', async () => {
    const api = new MemoryDnr();
    const store = new MemoryStore();
    await applyNetworkRules(api, store, parse('||old.example^'), {
      ruleText: '||old.example^',
    });
    const originalRules = api.rules;
    const originalState = store.state;
    api.failUpdate = true;

    const result = await applyNetworkRules(api, store, parse('||new.example^'), {
      ruleText: '||new.example^',
    });
    expect(result.state).toBe('failed');
    expect(result.errorCode).toBe('UPDATE_DYNAMIC_RULES_FAILED');
    expect(api.rules).toBe(originalRules);
    expect(store.state).toBe(originalState);
  });

  it('does not apply rules while emergency-disabled and can restore saved rules', async () => {
    const api = new MemoryDnr();
    const store = new MemoryStore();
    await applyNetworkRules(api, store, parse('||ads.example^'));
    expect((await setProtectionEnabled(api, store, false)).state).toBe('disabled');
    expect(api.rules).toEqual([]);

    const skipped = await applyNetworkRules(api, store, parse('||new.example^'));
    expect(skipped.state).toBe('disabled');
    expect(api.rules).toEqual([]);

    const enabled = await setProtectionEnabled(api, store, true);
    expect(enabled.state).toBe('enabled');
    expect(api.rules).toHaveLength(2);
  });

  it('stores rule updates while disabled and restores the new set when enabled', async () => {
    const api = new MemoryDnr();
    const store = new MemoryStore();
    await applyNetworkRules(api, store, parse('||old.example^'));
    await setProtectionEnabled(api, store, false);

    const updated = await applyNetworkRules(api, store, parse('||new.example^'), {
      ruleText: '||new.example^',
    });
    expect(updated.state).toBe('disabled');
    expect(store.state.ruleText).toBe('||new.example^');
    expect(api.rules).toEqual([]);

    await setProtectionEnabled(api, store, true);
    expect(api.rules[0]?.condition.urlFilter).toBe('||new.example^');
  });

  it('updates per-site exceptions without losing base rules', async () => {
    const api = new MemoryDnr();
    const store = new MemoryStore();
    await applyNetworkRules(api, store, parse('||ads.example^'));
    const added = await updateSiteAllowlist(api, store, 'Example.com', true);
    expect(added.state).toBe('applied');
    expect(store.state.siteAllowlist).toEqual(['example.com']);
    expect(api.rules).toHaveLength(4);
    expect(
      api.rules.filter((rule) => rule.condition.initiatorDomains?.[0] === 'example.com'),
    ).toHaveLength(2);

    await updateSiteAllowlist(api, store, 'example.com', false);
    expect(store.state.siteAllowlist).toEqual([]);
    expect(api.rules).toHaveLength(2);
  });

  it('toggles cookie rejection independently of network rules', async () => {
    const store = new MemoryStore();
    expect((await setCookieConsentEnabled(store, false)).state).toBe('applied');
    expect(store.state.cookieConsentEnabled).toBe(false);
    expect((await setCookieConsentEnabled(store, true)).state).toBe('applied');
    expect(store.state.cookieConsentEnabled).toBe(true);
  });

  it('toggles blocked-tab auto-close independently of network rules', async () => {
    const store = new MemoryStore();
    expect((await setAutoCloseBlockedTabs(store, true)).state).toBe('applied');
    expect(store.state.autoCloseBlockedTabs).toBe(true);
    expect((await setAutoCloseBlockedTabs(store, false)).state).toBe('applied');
    expect(store.state.autoCloseBlockedTabs).toBe(false);
  });

  it('records consent outcomes without replacing network settings', async () => {
    const store = new MemoryStore();
    await applyNetworkRules(new MemoryDnr(), store, parse('||ads.example^'), {
      ruleText: '||ads.example^',
    });
    const originalRules = store.state.dynamicRules;
    const result = await recordCookieConsentStatus(store, 'REJECTED');
    expect(result.state).toBe('applied');
    expect(store.state.cookieConsentStatus).toBe('REJECTED');
    expect(store.state.cookieConsentCounts.REJECTED).toBe(1);
    expect(store.state.dynamicRules).toBe(originalRules);
  });

  it('stores one bounded popup cleanup recipe per site and can delete it', async () => {
    const store = new MemoryStore();
    const recipe = {
      schemaVersion: 1,
      domain: 'example.com',
      popupSelector: '[id="consent-dialog"]',
      removeHtmlClasses: ['sp-message-open'],
      release: {
        bodyPosition: true,
        bodyOverflow: true,
        bodyWidth: true,
        htmlOverflow: false,
        bodyAriaHidden: false,
        htmlAriaHidden: false,
      },
    };
    expect((await setPopupCleanupRecipe(store, recipe, true)).state).toBe('applied');
    expect(store.state.popupCleanupRecipes).toEqual([recipe]);
    expect((await setPopupCleanupRecipe(store, recipe, false)).state).toBe('applied');
    expect(store.state.popupCleanupRecipes).toEqual([]);
  });

  it('rejects unsafe or non-origin popup cleanup recipes', async () => {
    const store = new MemoryStore();
    const recipe = {
      schemaVersion: 1,
      domain: 'example.com',
      popupSelector: 'body',
      removeHtmlClasses: ['sp-message-open'],
      release: {
        bodyPosition: true,
        bodyOverflow: true,
        bodyWidth: true,
        htmlOverflow: false,
        bodyAriaHidden: false,
        htmlAriaHidden: false,
      },
    };
    expect((await setPopupCleanupRecipe(store, recipe, true)).state).toBe('failed');
    expect(
      (
        await setPopupCleanupRecipe(
          store,
          {
            ...recipe,
            popupSelector: '[id="dialog"]',
            domain: 'https://example.com/path',
          },
          true,
        )
      ).state,
    ).toBe('failed');
    expect(store.state.popupCleanupRecipes).toEqual([]);
  });

  it('preserves partial application in status after the rule operation completes', async () => {
    const api = new MemoryDnr();
    const store = new MemoryStore();
    const rules = [...parse('||ads.example^'), ...parse('example.com##.ad')];
    const applied = await applyNetworkRules(api, store, rules);
    expect(applied.state).toBe('partial');
    expect((await readProtectionStatus(api, store)).state).toBe('partial');
  });

  it('stores per-site cosmetic disables separately from network rules', async () => {
    const store = new MemoryStore();
    await updateCosmeticDisabled(store, 'Example.com', true);
    expect(store.state.cosmeticDisabledDomains).toEqual(['example.com']);
    await updateCosmeticDisabled(store, 'example.com', false);
    expect(store.state.cosmeticDisabledDomains).toEqual([]);
  });

  it('fails closed on corrupted settings and still offers emergency disable', async () => {
    const api = new MemoryDnr();
    const store = new MemoryStore();
    await applyNetworkRules(api, store, parse('||ads.example^'));
    store.error = 'INVALID_LOCAL_STATE';

    const status = await readProtectionStatus(api, store);
    expect(status.state).toBe('failed');
    const disabled = await setProtectionEnabled(api, store, false);
    expect(disabled.state).toBe('disabled');
    expect(api.rules).toEqual([]);
    expect(store.state.enabled).toBe(false);
  });

  it('does not claim filtering is active when there are no configured rules', async () => {
    const result = await readProtectionStatus(new MemoryDnr(), new MemoryStore());
    expect(result.state).toBe('inactive-no-rules');
    expect(result.appliedRuleCount).toBe(0);
  });

  it('does not report active filtering when only site exceptions are compiled', async () => {
    const api = new MemoryDnr();
    const store = new MemoryStore();
    await updateSiteAllowlist(api, store, 'example.com', true);
    expect(api.rules).toHaveLength(2);
    expect((await readProtectionStatus(api, store)).state).toBe('inactive-no-rules');
  });

  it('does not claim active protection when browser rules differ from saved rules', async () => {
    const api = new MemoryDnr();
    const store = new MemoryStore();
    await applyNetworkRules(api, store, parse('||ads.example^'));
    api.rules = [];
    expect((await readProtectionStatus(api, store)).state).toBe('unavailable');
  });

  it('treats browser-populated default DNR condition fields as matching saved rules', async () => {
    const api = new MemoryDnr();
    const store = new MemoryStore();
    await applyNetworkRules(api, store, parse('||ads.example^'));
    api.rules = api.rules.map((rule) => ({
      ...rule,
      condition: {
        ...rule.condition,
        isUrlFilterCaseSensitive: false,
        excludedResourceTypes: [],
        regexFilter: null,
        excludedInitiatorDomains: null,
        tabIds: null,
      } as unknown as typeof rule.condition,
    }));
    expect((await readProtectionStatus(api, store)).state).toBe('active');
  });

  it('rejects corrupted or history-bearing extension storage state', () => {
    expect(
      validateExtensionLocalState({
        schemaVersion: 1,
        enabled: true,
        siteAllowlist: [],
        dynamicRules: [],
        browsingHistory: [],
      }).ok,
    ).toBe(false);
    expect(
      validateExtensionLocalState({
        schemaVersion: 1,
        enabled: true,
        siteAllowlist: ['https://example.com/path'],
        dynamicRules: [],
      }).ok,
    ).toBe(false);
  });
});
