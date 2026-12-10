import { getWebExtensionApi } from './browser-api.js';
import { normalizeDnrDomain } from './compiler.js';
import type { ProtectionControlState, ProtectionStatus } from './types.js';

interface StatusResponse {
  readonly ok: true;
  readonly status: ProtectionStatus;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isProtectionControlState(value: unknown): value is ProtectionControlState {
  return (
    value === 'active' ||
    value === 'partial' ||
    value === 'inactive-no-rules' ||
    value === 'disabled' ||
    value === 'rules-still-active' ||
    value === 'unavailable' ||
    value === 'failed'
  );
}

function parseStatusResponse(value: unknown): StatusResponse | null {
  const status = isRecord(value) ? value.status : undefined;
  if (
    !isRecord(value) ||
    value.ok !== true ||
    !isRecord(status) ||
    !isProtectionControlState(status.state) ||
    (status.enabled !== null && typeof status.enabled !== 'boolean') ||
    typeof status.configuredRuleCount !== 'number' ||
    typeof status.appliedRuleCount !== 'number' ||
    !Array.isArray(status.siteAllowlist) ||
    !status.siteAllowlist.every((domain) => typeof domain === 'string') ||
    !Array.isArray(status.cosmeticDisabledDomains) ||
    !status.cosmeticDisabledDomains.every((domain) => typeof domain === 'string') ||
    typeof status.cookieConsentEnabled !== 'boolean' ||
    typeof status.cookieConsentStatus !== 'string' ||
    typeof status.autoCloseBlockedTabs !== 'boolean' ||
    (status.errorCode !== undefined && typeof status.errorCode !== 'string')
  ) {
    return null;
  }
  return {
    ok: true,
    status: {
      state: status.state,
      enabled: status.enabled,
      configuredRuleCount: status.configuredRuleCount,
      appliedRuleCount: status.appliedRuleCount,
      siteAllowlist: status.siteAllowlist,
      cosmeticDisabledDomains: status.cosmeticDisabledDomains,
      cookieConsentEnabled: status.cookieConsentEnabled,
      cookieConsentStatus: status.cookieConsentStatus as ProtectionStatus['cookieConsentStatus'],
      autoCloseBlockedTabs: status.autoCloseBlockedTabs,
      ...(typeof status.errorCode === 'string' ? { errorCode: status.errorCode } : {}),
    },
  };
}

function setText(element: HTMLElement | null, text: string): void {
  if (element) element.textContent = text;
}

function operationResult(value: unknown): Record<string, unknown> | null {
  return isRecord(value) && isRecord(value.result) ? value.result : null;
}

function operationDiagnostics(result: Record<string, unknown>): string[] {
  return Array.isArray(result.diagnostics)
    ? result.diagnostics
        .filter(
          (item): item is Record<string, unknown> =>
            isRecord(item) && typeof item.message === 'string',
        )
        .flatMap((item) => (typeof item.message === 'string' ? [item.message] : []))
    : [];
}

function statusMessage(status: ProtectionStatus): string {
  switch (status.state) {
    case 'active':
      return `Filtering is active with ${status.appliedRuleCount} rules.`;
    case 'partial':
      return `${status.appliedRuleCount} rules are active; some rules could not be applied.`;
    case 'inactive-no-rules':
      return 'Ready to protect you, with no blocking rules added yet.';
    case 'disabled':
      return 'Protection is paused.';
    case 'rules-still-active':
      return 'Protection is paused, but some browser rules remain active.';
    case 'unavailable':
      return 'Saved rules are not currently applied.';
    case 'failed':
      return `Status could not be verified (${status.errorCode ?? 'unknown error'}).`;
  }
}

function statusIndicator(status: ProtectionStatus): string {
  if (status.state === 'active') return 'Protected';
  if (status.state === 'partial') return 'Limited';
  if (status.state === 'disabled' || status.state === 'rules-still-active') return 'Paused';
  if (status.state === 'inactive-no-rules') return 'Ready';
  return 'Attention';
}

function renderStatus(status: ProtectionStatus): void {
  const statusCard = document.querySelector<HTMLElement>('#status-card');
  if (statusCard) statusCard.dataset.state = status.state;
  setText(document.querySelector('#status'), statusMessage(status));
  setText(
    document.querySelector('#details'),
    `${status.configuredRuleCount} configured · ${status.appliedRuleCount} applied · Cookie consent ${status.cookieConsentEnabled ? status.cookieConsentStatus.toLowerCase().replaceAll('_', ' ') : 'disabled'}`,
  );
  setText(document.querySelector('#status-indicator-label'), statusIndicator(status));
  const button = document.querySelector<HTMLButtonElement>('#toggle');
  if (!button) return;
  const shouldOfferDisable = status.enabled === true || status.enabled === null;
  const actionLabel = shouldOfferDisable ? 'Pause protection' : 'Resume saved protection';
  button.ariaLabel = actionLabel;
  button.title = actionLabel;
  button.disabled =
    !shouldOfferDisable &&
    (status.configuredRuleCount === 0 || status.state === 'inactive-no-rules');
  button.dataset.enabled = String(shouldOfferDisable);
  const cookieButton = document.querySelector<HTMLButtonElement>('#toggle-cookie-consent');
  if (cookieButton) {
    cookieButton.textContent = status.cookieConsentEnabled
      ? 'Disable cookie rejection'
      : 'Enable cookie rejection';
    cookieButton.dataset.enabled = String(status.cookieConsentEnabled);
  }
  const autoCloseButton = document.querySelector<HTMLButtonElement>('#toggle-auto-close');
  if (autoCloseButton) {
    autoCloseButton.textContent = status.autoCloseBlockedTabs
      ? 'Stop auto-closing blocked tabs'
      : 'Auto-close blocked tabs';
    autoCloseButton.dataset.enabled = String(status.autoCloseBlockedTabs);
  }
  renderAllowlist(status.siteAllowlist);
}

async function send(message: unknown): Promise<unknown> {
  return getWebExtensionApi().namespace.runtime.sendMessage(message);
}

interface ActiveTab {
  readonly id: number;
  readonly domain: string;
}

async function activeTab(): Promise<ActiveTab | null> {
  const tabs = await getWebExtensionApi().namespace.tabs.query({
    active: true,
    currentWindow: true,
  });
  const tab = tabs[0];
  if (tab?.id === undefined || typeof tab.url !== 'string') return null;
  let url: URL;
  try {
    url = new URL(tab.url);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  return { id: tab.id, domain: url.hostname.toLowerCase() };
}

async function loadActiveSite(): Promise<void> {
  let tab: ActiveTab | null;
  try {
    tab = await activeTab();
  } catch {
    tab = null;
  }
  const domainLabel = document.querySelector<HTMLElement>('#current-domain');
  if (!tab) {
    setText(domainLabel, 'Open a web page to use site tools');
    return;
  }
  setText(domainLabel, tab.domain);
  for (const id of ['site-domain', 'cosmetic-domain', 'domain-rule-domain']) {
    const input = document.querySelector<HTMLInputElement>(`#${id}`);
    if (input && !input.value) input.value = tab.domain;
  }
}

async function sendToActiveTab(message: unknown): Promise<unknown> {
  const tab = await activeTab();
  if (!tab) throw new Error('Active page unavailable');
  return getWebExtensionApi().namespace.tabs.sendMessage(tab.id, message);
}

function cleanupResult(value: unknown): Record<string, unknown> | null {
  return isRecord(value) &&
    typeof value.ok === 'boolean' &&
    typeof value.status === 'string' &&
    typeof value.message === 'string'
    ? value
    : null;
}

async function loadPopupCandidates(): Promise<void> {
  const select = document.querySelector<HTMLSelectElement>('#popup-candidate');
  const clearButton = document.querySelector<HTMLButtonElement>('#clear-popup');
  if (!select || !clearButton) return;
  select.replaceChildren();
  try {
    const response = await sendToActiveTab({ type: 'list-popup-candidates' });
    const candidates =
      isRecord(response) && response.ok === true && Array.isArray(response.candidates)
        ? response.candidates.filter(
            (candidate): candidate is Record<string, unknown> =>
              isRecord(candidate) &&
              typeof candidate.id === 'string' &&
              typeof candidate.label === 'string',
          )
        : [];
    if (candidates.length === 0) {
      const option = document.createElement('option');
      option.value = '';
      option.textContent = 'No qualifying popup detected';
      select.append(option);
      select.disabled = true;
      clearButton.disabled = true;
      return;
    }
    for (const candidate of candidates) {
      const option = document.createElement('option');
      option.value = candidate.id as string;
      option.textContent = candidate.label as string;
      select.append(option);
    }
    select.disabled = false;
    clearButton.disabled = false;
  } catch {
    const option = document.createElement('option');
    option.value = '';
    option.textContent = 'Popup cleanup unavailable on this page';
    select.append(option);
    select.disabled = true;
    clearButton.disabled = true;
  }
}

async function loadSavedPopupRule(): Promise<void> {
  const deleteButton = document.querySelector<HTMLButtonElement>('#delete-popup-rule');
  if (!deleteButton) return;
  let tab: ActiveTab | null;
  try {
    tab = await activeTab();
  } catch {
    tab = null;
  }
  if (!tab) {
    deleteButton.hidden = true;
    return;
  }
  try {
    const response = await send({ type: 'popup-cleanup-recipes' });
    const saved =
      isRecord(response) &&
      response.ok === true &&
      Array.isArray(response.recipes) &&
      response.recipes.some(
        (recipe) => isRecord(recipe) && recipe.schemaVersion === 1 && recipe.domain === tab.domain,
      );
    deleteButton.hidden = !saved;
  } catch {
    deleteButton.hidden = true;
  }
}

document.querySelector('#clear-popup')?.addEventListener('click', async (event) => {
  const button = event.target;
  const select = document.querySelector<HTMLSelectElement>('#popup-candidate');
  const always = document.querySelector<HTMLInputElement>('#popup-always');
  if (!(button instanceof HTMLButtonElement) || !select || !select.value) return;
  button.disabled = true;
  try {
    const rawResult = await sendToActiveTab({
      type: 'clear-popup',
      candidateId: select.value,
    });
    const result = cleanupResult(rawResult);
    if (!result) {
      setText(document.querySelector('#popup-result'), 'Popup cleanup could not be verified.');
      return;
    }
    if (!result.ok) {
      setText(document.querySelector('#popup-result'), result.message as string);
      return;
    }
    if (always?.checked && isRecord(result.recipe)) {
      const saved = operationResult(
        await send({
          type: 'set-popup-cleanup-recipe',
          recipe: result.recipe,
          enabled: true,
        }),
      );
      if (saved?.state === 'failed') {
        setText(
          document.querySelector('#popup-result'),
          `Popup cleared once, but the site rule could not be saved (${String(saved.errorCode ?? 'SAVE_FAILED')}).`,
        );
        return;
      }
      setText(
        document.querySelector('#popup-result'),
        'Popup cleared. This site rule is saved locally and can be deleted below.',
      );
      await loadSavedPopupRule();
    } else {
      setText(document.querySelector('#popup-result'), result.message as string);
    }
    await loadPopupCandidates();
  } catch {
    setText(document.querySelector('#popup-result'), 'Popup cleanup failed on the active page.');
  } finally {
    button.disabled = false;
  }
});

document.querySelector('#restore-popup')?.addEventListener('click', async (event) => {
  const button = event.target;
  if (!(button instanceof HTMLButtonElement)) return;
  button.disabled = true;
  try {
    const result = cleanupResult(await sendToActiveTab({ type: 'restore-popup' }));
    setText(
      document.querySelector('#popup-result'),
      result ? (result.message as string) : 'The page could not be restored.',
    );
    await loadPopupCandidates();
  } catch {
    setText(document.querySelector('#popup-result'), 'The active page could not be restored.');
  } finally {
    button.disabled = false;
  }
});

document.querySelector('#delete-popup-rule')?.addEventListener('click', async (event) => {
  const button = event.target;
  if (!(button instanceof HTMLButtonElement)) return;
  button.disabled = true;
  try {
    const tab = await activeTab();
    const response = await send({ type: 'popup-cleanup-recipes' });
    const recipe =
      tab && isRecord(response) && response.ok === true && Array.isArray(response.recipes)
        ? response.recipes.find(
            (entry) => isRecord(entry) && entry.schemaVersion === 1 && entry.domain === tab.domain,
          )
        : null;
    if (!recipe) {
      setText(document.querySelector('#popup-result'), 'No saved rule exists for this site.');
      return;
    }
    const removed = await send({
      type: 'set-popup-cleanup-recipe',
      recipe,
      enabled: false,
    });
    const result = operationResult(removed);
    if (result?.state === 'failed') {
      setText(document.querySelector('#popup-result'), 'The saved site rule could not be deleted.');
      return;
    }
    setText(
      document.querySelector('#popup-result'),
      'Saved popup rule deleted. Existing page changes can be restored above.',
    );
    await loadSavedPopupRule();
  } catch {
    setText(document.querySelector('#popup-result'), 'The saved site rule could not be deleted.');
  } finally {
    button.disabled = false;
  }
});

document.querySelector('#toggle-cookie-consent')?.addEventListener('click', async (event) => {
  const button = event.target;
  if (!(button instanceof HTMLButtonElement)) return;
  button.disabled = true;
  try {
    const enabled = button.dataset.enabled !== 'true';
    const response = parseStatusResponse(await send({ type: 'set-cookie-consent', enabled }));
    if (response) renderStatus(response.status);
  } finally {
    button.disabled = false;
  }
});

async function loadStatus(): Promise<void> {
  try {
    const response = parseStatusResponse(await send({ type: 'status' }));
    if (!response) {
      setText(document.querySelector('#status'), 'Unable to read local protection status.');
      return;
    }
    renderStatus(response.status);
  } catch {
    setText(document.querySelector('#status'), 'Extension service is unavailable.');
  }
}

async function loadRuleText(): Promise<void> {
  try {
    const response = await send({ type: 'rules' });
    const textarea = document.querySelector<HTMLTextAreaElement>('#rules');
    if (
      isRecord(response) &&
      response.ok === true &&
      typeof response.ruleText === 'string' &&
      textarea
    ) {
      textarea.value = response.ruleText;
    } else {
      setText(document.querySelector('#rules-result'), 'Unable to load saved local rules.');
    }
  } catch {
    setText(document.querySelector('#rules-result'), 'Extension service is unavailable.');
  }
}

function allowsDomain(line: string, domain: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.startsWith('@@')) return false;
  let pattern = trimmed.slice(2).split('$', 1)[0] ?? '';
  if (pattern.startsWith('||')) pattern = pattern.slice(2);
  else if (pattern.startsWith('|')) pattern = pattern.slice(1);
  if (pattern.endsWith('^')) pattern = pattern.slice(0, -1);
  return pattern.toLowerCase() === domain;
}

const blockCurrentSite = document.querySelector<HTMLButtonElement>('#block-current-site');
blockCurrentSite?.addEventListener('click', async () => {
  const resultElement = document.querySelector<HTMLElement>('#block-current-site-result');
  blockCurrentSite.disabled = true;
  setText(resultElement, 'Adding and applying site block…');
  try {
    const tab = await activeTab();
    const displayedDomain = document.querySelector<HTMLElement>('#current-domain')?.textContent;
    const domain = tab?.domain ?? normalizeDnrDomain(displayedDomain ?? '');
    if (!domain) {
      setText(resultElement, 'Open a web page before blocking its domain.');
      return;
    }
    const rulesResponse = await send({ type: 'rules' });
    if (
      !isRecord(rulesResponse) ||
      rulesResponse.ok !== true ||
      typeof rulesResponse.ruleText !== 'string'
    ) {
      setText(resultElement, 'Saved rules could not be read.');
      return;
    }
    const siteRule = `||${domain}^`;
    const existingLines = rulesResponse.ruleText
      .split(/\r?\n/u)
      .filter((line) => !allowsDomain(line, domain));
    const ruleExists = existingLines.some((line) => line.trim() === siteRule);
    const ruleText = ruleExists
      ? existingLines.join('\n')
      : `${existingLines.join('\n').trimEnd()}${existingLines.some((line) => line.trim()) ? '\n' : ''}${siteRule}`;
    const response = await send({ type: 'set-rules', ruleText });
    const status = parseStatusResponse(response);
    const result = operationResult(response);
    if (
      !status ||
      !isRecord(response) ||
      response.ok !== true ||
      (isRecord(result) && result.state === 'failed')
    ) {
      const errorCode =
        isRecord(result) && typeof result.errorCode === 'string'
          ? result.errorCode
          : isRecord(response) && typeof response.errorCode === 'string'
            ? response.errorCode
            : 'RULE_UPDATE_FAILED';
      setText(resultElement, `The domain was not blocked (${errorCode}). Existing rules remain.`);
      return;
    }
    const textarea = document.querySelector<HTMLTextAreaElement>('#rules');
    if (textarea) textarea.value = ruleText;
    renderStatus(status.status);
    setText(
      resultElement,
      ruleExists
        ? `${domain} is already blocked by a saved rule.`
        : `${domain} is now blocked, including future page navigation.`,
    );
  } catch {
    setText(resultElement, 'The domain could not be blocked. Existing rules remain.');
  } finally {
    blockCurrentSite.disabled = false;
  }
});

const toggle = document.querySelector<HTMLButtonElement>('#toggle');
toggle?.addEventListener('click', async () => {
  toggle.disabled = true;
  const enabled = toggle.dataset.enabled === 'true';
  try {
    const rawResponse = await send({ type: 'set-enabled', enabled: !enabled });
    const response = parseStatusResponse(rawResponse);
    if (!response) {
      setText(document.querySelector('#status'), 'The protection change could not be verified.');
    } else {
      renderStatus(response.status);
      const result = operationResult(rawResponse);
      if (result?.state === 'failed') {
        const errorCode =
          typeof result.errorCode === 'string' ? result.errorCode : 'PROTECTION_CHANGE_FAILED';
        const rollbackError =
          typeof result.rollbackError === 'string'
            ? ` State rollback also failed (${result.rollbackError}); protection state may be inconsistent.`
            : '';
        setText(
          document.querySelector('#rules-result'),
          `Protection change failed (${errorCode}).${rollbackError}`,
        );
      } else {
        setText(document.querySelector('#rules-result'), '');
      }
    }
  } catch {
    setText(document.querySelector('#status'), 'The protection change failed.');
  } finally {
    await loadStatus();
  }
});

const autoCloseToggle = document.querySelector<HTMLButtonElement>('#toggle-auto-close');
autoCloseToggle?.addEventListener('click', async () => {
  autoCloseToggle.disabled = true;
  try {
    const enabled = autoCloseToggle.dataset.enabled !== 'true';
    const response = parseStatusResponse(await send({ type: 'set-auto-close', enabled }));
    if (!response) {
      setText(document.querySelector('#block-current-site-result'), 'Auto-close update failed.');
      return;
    }
    renderStatus(response.status);
    setText(
      document.querySelector('#block-current-site-result'),
      enabled
        ? 'Tabs that navigate to explicitly blocked domains will close automatically.'
        : 'Blocked tabs will remain open.',
    );
  } catch {
    setText(document.querySelector('#block-current-site-result'), 'Auto-close update failed.');
  } finally {
    autoCloseToggle.disabled = false;
  }
});

const applyRules = document.querySelector<HTMLButtonElement>('#apply-rules');
applyRules?.addEventListener('click', async () => {
  const textarea = document.querySelector<HTMLTextAreaElement>('#rules');
  if (!textarea) return;
  applyRules.disabled = true;
  setText(document.querySelector('#rules-result'), 'Validating rules…');
  try {
    const response = await send({ type: 'set-rules', ruleText: textarea.value });
    if (!isRecord(response) || response.ok !== true) {
      const errorCode =
        isRecord(response) && typeof response.errorCode === 'string'
          ? response.errorCode
          : 'RULE_UPDATE_FAILED';
      const diagnostics =
        isRecord(response) && Array.isArray(response.diagnostics)
          ? response.diagnostics
              .filter(
                (item): item is Record<string, unknown> =>
                  isRecord(item) &&
                  typeof item.sourceLine === 'number' &&
                  typeof item.message === 'string',
              )
              .map((item) => `Line ${item.sourceLine}: ${item.message}`)
          : [];
      setText(
        document.querySelector('#rules-result'),
        `Rules were not applied (${errorCode}).${diagnostics.length ? ` ${diagnostics.join('; ')}` : ''}`,
      );
      return;
    }
    const status = parseStatusResponse(response);
    if (!status) {
      setText(document.querySelector('#rules-result'), 'The rule update could not be verified.');
      return;
    }
    renderStatus(status.status);
    const result = operationResult(response);
    if (result?.state === 'failed') {
      const errorCode =
        typeof result.errorCode === 'string' ? result.errorCode : 'RULE_UPDATE_FAILED';
      const rollbackError =
        typeof result.rollbackError === 'string'
          ? ` Settings rollback also failed (${result.rollbackError}); protection state may be inconsistent.`
          : ' The previous rules were retained.';
      setText(
        document.querySelector('#rules-result'),
        `Rule update failed (${errorCode}).${rollbackError}`,
      );
      return;
    }
    const diagnostics = result ? operationDiagnostics(result) : [];
    setText(
      document.querySelector('#rules-result'),
      `Rule update: ${typeof result?.state === 'string' ? result.state : status.status.state}; ${typeof result?.appliedRuleCount === 'number' ? result.appliedRuleCount : status.status.configuredRuleCount} compiled rules.${diagnostics.length ? ` ${diagnostics.join('; ')}` : ''}`,
    );
  } catch {
    setText(document.querySelector('#rules-result'), 'The rule update failed.');
  } finally {
    applyRules.disabled = false;
  }
});

const siteDomain = document.querySelector<HTMLInputElement>('#site-domain');
const siteAllowButton = document.querySelector<HTMLButtonElement>('#allow-site');
siteAllowButton?.addEventListener('click', async () => {
  if (!siteDomain) return;
  siteAllowButton.disabled = true;
  try {
    const response = await send({
      type: 'set-site-allowlist',
      domain: siteDomain.value,
      allowed: true,
    });
    const status = parseStatusResponse(response);
    const result = operationResult(response);
    if (!status || result?.state === 'failed') {
      const errorCode =
        result && typeof result.errorCode === 'string'
          ? result.errorCode
          : 'SITE_ALLOWLIST_UPDATE_FAILED';
      setText(
        document.querySelector('#site-tools-result'),
        `Site exception failed (${errorCode}).`,
      );
      return;
    }
    renderStatus(status.status);
    setText(
      document.querySelector('#site-tools-result'),
      result?.state === 'partial'
        ? `Request-origin exception partially applied. ${operationDiagnostics(result).join('; ')}`
        : 'Requests initiated by this site will bypass blocking rules.',
    );
  } catch {
    setText(document.querySelector('#site-tools-result'), 'The site exception update failed.');
  } finally {
    siteAllowButton.disabled = false;
  }
});

const domainRuleButton = document.querySelector<HTMLButtonElement>('#add-domain-rule');
const domainRuleScope = document.querySelector<HTMLSelectElement>('#domain-rule-scope');
domainRuleScope?.addEventListener('change', () => {
  const label = document.querySelector<HTMLElement>('#domain-rule-domain-label');
  const helper = document.querySelector<HTMLElement>('#domain-rule-scope-help');
  if (!label || !helper) return;
  const outbound = domainRuleScope.value === 'outbound';
  label.textContent = outbound ? 'Origin domain' : 'Destination domain';
  helper.textContent = outbound
    ? 'Block navigation started on this domain when the destination is a third-party site.'
    : 'Block all matching requests or page navigation to the destination domain.';
});

domainRuleButton?.addEventListener('click', () => {
  const domainInput = document.querySelector<HTMLInputElement>('#domain-rule-domain');
  const actionInput = document.querySelector<HTMLSelectElement>('#domain-rule-action');
  const scopeInput = document.querySelector<HTMLSelectElement>('#domain-rule-scope');
  const textarea = document.querySelector<HTMLTextAreaElement>('#rules');
  if (!domainInput || !actionInput || !scopeInput || !textarea) return;

  const domain = normalizeDnrDomain(domainInput.value);
  if (!domain) {
    setText(document.querySelector('#rules-result'), 'Enter a valid destination domain.');
    return;
  }
  if (
    (actionInput.value !== 'block' && actionInput.value !== 'allow') ||
    (scopeInput.value !== 'all' &&
      scopeInput.value !== 'document' &&
      scopeInput.value !== 'outbound')
  ) {
    setText(document.querySelector('#rules-result'), 'Choose a valid action and request scope.');
    return;
  }
  if (scopeInput.value === 'outbound' && actionInput.value !== 'block') {
    setText(
      document.querySelector('#rules-result'),
      'Navigation away from a domain can only be blocked.',
    );
    return;
  }

  const exception = actionInput.value === 'allow' ? '@@' : '';
  const rule =
    scopeInput.value === 'outbound'
      ? `*$document,domain=${domain},third-party`
      : `${exception}||${domain}^${scopeInput.value === 'document' ? '$document' : ''}`;
  if (textarea.value.split(/\r?\n/u).some((line) => line.trim() === rule)) {
    setText(document.querySelector('#rules-result'), 'That domain rule is already in the editor.');
    return;
  }

  const existingText = textarea.value.trimEnd();
  textarea.value = existingText ? `${existingText}\n${rule}` : rule;
  const advancedRules = document.querySelector<HTMLDetailsElement>('#advanced-rules');
  if (advancedRules) advancedRules.open = true;
  setText(
    document.querySelector('#rules-result'),
    'Rule added to the editor. Validate and apply it to activate filtering.',
  );
});

async function updateCosmeticSetting(disabled: boolean): Promise<void> {
  const input = document.querySelector<HTMLInputElement>('#cosmetic-domain');
  if (!input) return;
  const response = await send({
    type: 'set-cosmetic-disabled',
    domain: input.value,
    disabled,
  });
  const status = parseStatusResponse(response);
  if (!status) {
    setText(document.querySelector('#site-tools-result'), 'Cosmetic site setting failed.');
    return;
  }
  renderStatus(status.status);
  setText(
    document.querySelector('#site-tools-result'),
    disabled
      ? 'Cosmetic filtering disabled on this site.'
      : 'Cosmetic filtering enabled on this site.',
  );
}

document.querySelector('#disable-cosmetics')?.addEventListener('click', () => {
  void updateCosmeticSetting(true);
});
document.querySelector('#enable-cosmetics')?.addEventListener('click', () => {
  void updateCosmeticSetting(false);
});

document.querySelector('#site-allowlist')?.addEventListener('click', async (event) => {
  const target = event.target;
  if (!(target instanceof HTMLButtonElement) || !target.dataset.domain) return;
  target.disabled = true;
  try {
    const response = await send({
      type: 'set-site-allowlist',
      domain: target.dataset.domain,
      allowed: false,
    });
    const status = parseStatusResponse(response);
    const result = operationResult(response);
    if (!status || result?.state === 'failed') {
      const errorCode =
        result && typeof result.errorCode === 'string'
          ? result.errorCode
          : 'SITE_ALLOWLIST_UPDATE_FAILED';
      setText(
        document.querySelector('#site-tools-result'),
        `Site exception failed (${errorCode}).`,
      );
      return;
    }
    renderStatus(status.status);
    setText(
      document.querySelector('#site-tools-result'),
      result?.state === 'partial'
        ? `Per-site exception partially applied. ${operationDiagnostics(result).join('; ')}`
        : 'Per-site exception removed.',
    );
  } catch {
    setText(document.querySelector('#site-tools-result'), 'The site exception update failed.');
  } finally {
    target.disabled = false;
  }
});

function renderAllowlist(domains: readonly string[]): void {
  const list = document.querySelector<HTMLUListElement>('#site-allowlist');
  if (!list) return;
  list.replaceChildren();
  for (const domain of domains) {
    const item = document.createElement('li');
    const label = document.createElement('span');
    label.textContent = domain;
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.dataset.domain = domain;
    remove.textContent = 'Remove';
    item.append(label, remove);
    list.append(item);
  }
  setText(
    document.querySelector('#allowlist-summary'),
    domains.length === 0
      ? 'No request-origin exceptions'
      : `${domains.length} saved ${domains.length === 1 ? 'site' : 'sites'}`,
  );
  const emptyState = document.querySelector<HTMLElement>('#allowlist-empty');
  if (emptyState) emptyState.hidden = domains.length > 0;
}

void loadStatus();
void loadRuleText();
void loadPopupCandidates();
void loadSavedPopupRule();
void loadActiveSite();

for (const details of document.querySelectorAll<HTMLDetailsElement>('details.accordion')) {
  details.addEventListener('toggle', () => {
    if (!details.open) return;
    for (const other of document.querySelectorAll<HTMLDetailsElement>('details.accordion')) {
      if (other !== details) other.open = false;
    }
  });
}
