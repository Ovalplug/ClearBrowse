import {
  applyNetworkRules,
  recordCookieConsentStatus,
  readProtectionStatus,
  setAutoCloseBlockedTabs,
  setCookieConsentEnabled,
  setProtectionEnabled,
  setPopupCleanupRecipe,
  updateCosmeticDisabled,
  updateSiteAllowlist,
} from './controller.js';
import { getWebExtensionApi } from './browser-api.js';
import { createExtensionStateStore, MAX_LOCAL_RULE_TEXT_CHARACTERS } from './state.js';
import { parseRuleList } from '@clearbrowse/rules';
import type { RuleSource } from '@clearbrowse/shared';
import type { CookieConsentStatus } from '@clearbrowse/cookies';
import { shouldAutoCloseTab } from './auto-close.js';

interface StatusMessage {
  readonly type: 'status';
}

interface SetEnabledMessage {
  readonly type: 'set-enabled';
  readonly enabled: boolean;
}

interface SetRulesMessage {
  readonly type: 'set-rules';
  readonly ruleText: string;
}

interface RulesMessage {
  readonly type: 'rules';
}

interface SetSiteAllowlistMessage {
  readonly type: 'set-site-allowlist';
  readonly domain: string;
  readonly allowed: boolean;
}

interface SetCosmeticDisabledMessage {
  readonly type: 'set-cosmetic-disabled';
  readonly domain: string;
  readonly disabled: boolean;
}

interface SetCookieConsentMessage {
  readonly type: 'set-cookie-consent';
  readonly enabled: boolean;
}

interface SetAutoCloseMessage {
  readonly type: 'set-auto-close';
  readonly enabled: boolean;
}

interface RecordCookieConsentStatusMessage {
  readonly type: 'record-cookie-consent-status';
  readonly status: CookieConsentStatus;
}

interface SetPopupCleanupRecipeMessage {
  readonly type: 'set-popup-cleanup-recipe';
  readonly recipe: unknown;
  readonly enabled: boolean;
}

interface PopupCleanupRecipesMessage {
  readonly type: 'popup-cleanup-recipes';
}

const localRuleSource: RuleSource = {
  id: 'clearbrowse-local',
  kind: 'user',
  version: '1',
  checksum: 'local-user-input',
  attribution: 'Rules entered locally by the user',
  category: 'custom',
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isMessage(
  value: unknown,
): value is
  | StatusMessage
  | SetEnabledMessage
  | SetRulesMessage
  | RulesMessage
  | SetSiteAllowlistMessage
  | SetCosmeticDisabledMessage
  | SetCookieConsentMessage
  | SetAutoCloseMessage
  | RecordCookieConsentStatusMessage
  | SetPopupCleanupRecipeMessage
  | PopupCleanupRecipesMessage {
  const cookieConsentStatuses: readonly string[] = [
    'NOT_DETECTED',
    'DETECTED',
    'REJECTION_ATTEMPTED',
    'REJECTED',
    'VERIFICATION_FAILED',
    'UNSUPPORTED',
    'ERROR',
  ];
  return (
    isRecord(value) &&
    (value.type === 'status' ||
      value.type === 'rules' ||
      value.type === 'popup-cleanup-recipes' ||
      (value.type === 'set-enabled' && typeof value.enabled === 'boolean') ||
      (value.type === 'set-rules' && typeof value.ruleText === 'string') ||
      (value.type === 'set-site-allowlist' &&
        typeof value.domain === 'string' &&
        typeof value.allowed === 'boolean') ||
      (value.type === 'set-cosmetic-disabled' &&
        typeof value.domain === 'string' &&
        typeof value.disabled === 'boolean') ||
      (value.type === 'set-cookie-consent' && typeof value.enabled === 'boolean') ||
      (value.type === 'set-auto-close' && typeof value.enabled === 'boolean') ||
      (value.type === 'record-cookie-consent-status' &&
        typeof value.status === 'string' &&
        cookieConsentStatuses.includes(value.status)) ||
      (value.type === 'set-popup-cleanup-recipe' &&
        typeof value.enabled === 'boolean' &&
        'recipe' in value))
  );
}

const extension = getWebExtensionApi();
const api = extension.namespace.declarativeNetRequest;
const store = createExtensionStateStore(extension.namespace.storage.local);

async function closeBlockedTabs(): Promise<void> {
  const loaded = await store.load();
  if (!loaded.ok || !loaded.state.enabled || !loaded.state.autoCloseBlockedTabs) return;
  const tabs = await extension.namespace.tabs.query({});
  await Promise.all(
    tabs
      .filter(
        (tab): tab is { readonly id: number; readonly url: string } =>
          tab.id !== undefined &&
          typeof tab.url === 'string' &&
          shouldAutoCloseTab(loaded.state.ruleText, tab.url),
      )
      .map((tab) => extension.namespace.tabs.remove(tab.id)),
  );
}

extension.namespace.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (typeof changeInfo.url !== 'string') return;
  void store
    .load()
    .then(async (loaded) => {
      if (
        !loaded.ok ||
        !loaded.state.enabled ||
        !loaded.state.autoCloseBlockedTabs ||
        !shouldAutoCloseTab(loaded.state.ruleText, changeInfo.url as string)
      ) {
        return;
      }
      await extension.namespace.tabs.remove(tabId);
    })
    .catch(() => console.error('ClearBrowse could not auto-close a blocked tab.'));
});

let operationQueue: Promise<unknown> = Promise.resolve();

extension.namespace.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!isMessage(message)) {
    sendResponse({ ok: false, errorCode: 'INVALID_MESSAGE' });
    return false;
  }

  const operation = async (): Promise<unknown> =>
    message.type === 'status'
      ? readProtectionStatus(api, store).then((status) => ({ ok: true, status }))
      : message.type === 'rules'
        ? store
            .load()
            .then((loaded) =>
              loaded.ok
                ? { ok: true, ruleText: loaded.state.ruleText }
                : { ok: false, errorCode: loaded.code },
            )
        : message.type === 'set-enabled'
          ? setProtectionEnabled(api, store, message.enabled).then(async (result) => ({
              ok: true,
              result,
              status: await readProtectionStatus(api, store),
            }))
          : message.type === 'set-cosmetic-disabled'
            ? updateCosmeticDisabled(store, message.domain, message.disabled).then(
                async (result) => ({
                  ok: true,
                  result,
                  status: await readProtectionStatus(api, store),
                }),
              )
            : message.type === 'set-auto-close'
              ? setAutoCloseBlockedTabs(store, message.enabled).then(async (result) => {
                  if (message.enabled && result.state === 'applied') await closeBlockedTabs();
                  return {
                    ok: true,
                    result,
                    status: await readProtectionStatus(api, store),
                  };
                })
              : message.type === 'set-cookie-consent'
                ? setCookieConsentEnabled(store, message.enabled).then(async (result) => ({
                    ok: true,
                    result,
                    status: await readProtectionStatus(api, store),
                  }))
                : message.type === 'record-cookie-consent-status'
                  ? recordCookieConsentStatus(store, message.status)
                  : message.type === 'popup-cleanup-recipes'
                    ? store
                        .load()
                        .then((loaded) =>
                          loaded.ok
                            ? { ok: true, recipes: loaded.state.popupCleanupRecipes }
                            : { ok: false, errorCode: loaded.code },
                        )
                    : message.type === 'set-popup-cleanup-recipe'
                      ? setPopupCleanupRecipe(store, message.recipe, message.enabled).then(
                          (result) => ({
                            ok: true,
                            result,
                          }),
                        )
                      : message.type === 'set-site-allowlist'
                        ? updateSiteAllowlist(api, store, message.domain, message.allowed).then(
                            async (result) => ({
                              ok: true,
                              result,
                              status: await readProtectionStatus(api, store),
                            }),
                          )
                        : (() => {
                            if (message.ruleText.length > MAX_LOCAL_RULE_TEXT_CHARACTERS) {
                              return Promise.resolve({
                                ok: false,
                                errorCode: 'RULE_TEXT_LIMIT_EXCEEDED',
                              });
                            }
                            const parsed = parseRuleList(message.ruleText, {
                              source: localRuleSource,
                              limits: {
                                maxListCharacters: MAX_LOCAL_RULE_TEXT_CHARACTERS,
                                maxRules: 5000,
                              },
                            });
                            if (parsed.diagnostics.length > 0) {
                              return Promise.resolve({
                                ok: false,
                                errorCode: 'RULE_LIST_INVALID',
                                diagnostics: parsed.diagnostics,
                              });
                            }
                            return applyNetworkRules(api, store, parsed.rules, {
                              ruleText: message.ruleText,
                            }).then(async (result) => {
                              if (result.state !== 'failed') await closeBlockedTabs();
                              return {
                                ok: true,
                                result,
                                status: await readProtectionStatus(api, store),
                              };
                            });
                          })();

  const response = operationQueue.then(operation, operation);
  operationQueue = response.then(
    () => undefined,
    () => undefined,
  );
  void response
    .then(sendResponse)
    .catch(() => sendResponse({ ok: false, errorCode: 'EXTENSION_OPERATION_FAILED' }));
  return true;
});
