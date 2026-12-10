import { parseRuleList } from '@clearbrowse/rules';
import type { RuleSource } from '@clearbrowse/shared';
import { getWebExtensionApi } from './browser-api.js';
import { normalizeDnrDomain } from './compiler.js';
import type { ProtectionControlState, ProtectionStatus } from './types.js';

const builderRuleSource: RuleSource = {
  id: 'clearbrowse-local',
  kind: 'user',
  version: '1',
  checksum: 'local-user-input',
  attribution: 'Rules entered locally by the user',
  category: 'custom',
};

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

type ResultTone = 'info' | 'success' | 'error';

function setText(element: HTMLElement | null, text: string): void {
  if (element) element.textContent = text;
}

function setResult(element: HTMLElement | null, text: string, tone: ResultTone = 'info'): void {
  if (!element) return;
  element.textContent = text;
  if (text) {
    element.dataset.tone = tone;
  } else {
    delete element.dataset.tone;
  }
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

type StatusNoticeAction = 'reapply' | 'clear-rules' | 'retry' | 'reset-state' | 'open-rules';

function openAdvancedRules(): void {
  const advancedRules = document.querySelector<HTMLDetailsElement>('#advanced-rules');
  if (!advancedRules) return;
  for (const other of document.querySelectorAll<HTMLDetailsElement>('details.accordion')) {
    other.open = other === advancedRules;
  }
  advancedRules.scrollIntoView({ block: 'nearest' });
}

function setNoticeAction(
  button: HTMLButtonElement | null,
  label: string | null,
  action: StatusNoticeAction | null,
): void {
  if (!button) return;
  if (!label || !action) {
    button.hidden = true;
    button.textContent = '';
    delete button.dataset.action;
    return;
  }
  button.hidden = false;
  button.disabled = false;
  button.textContent = label;
  button.dataset.action = action;
}

function renderStatusNotice(status: ProtectionStatus | null, fallbackMessage?: string): void {
  const notice = document.querySelector<HTMLElement>('#status-notice');
  const text = document.querySelector<HTMLElement>('#status-notice-text');
  const primary = document.querySelector<HTMLButtonElement>('#status-action-primary');
  const secondary = document.querySelector<HTMLButtonElement>('#status-action-secondary');
  if (!notice || !text) return;

  if (!status) {
    notice.hidden = false;
    notice.dataset.tone = 'error';
    text.textContent = fallbackMessage ?? 'Could not reach the extension background service.';
    setNoticeAction(primary, 'Retry', 'retry');
    setNoticeAction(secondary, null, null);
    return;
  }

  switch (status.state) {
    case 'unavailable': {
      notice.hidden = false;
      notice.dataset.tone = 'error';
      text.textContent =
        status.configuredRuleCount > 0 && status.appliedRuleCount === 0
          ? `Saved rules (${status.configuredRuleCount}) are not currently installed in the browser.`
          : `Active browser rules (${status.appliedRuleCount}) do not match saved rules (${status.configuredRuleCount}).`;
      setNoticeAction(primary, 'Re-apply saved rules', 'reapply');
      setNoticeAction(secondary, 'Open rules', 'open-rules');
      return;
    }
    case 'failed': {
      notice.hidden = false;
      notice.dataset.tone = 'error';
      const detailByCode: Record<string, string> = {
        STORAGE_READ_FAILED: 'Local extension storage could not be read.',
        INVALID_LOCAL_STATE: 'Saved local extension state is invalid or corrupted.',
        READ_DYNAMIC_RULES_FAILED: 'Browser declarativeNetRequest rules could not be read.',
      };
      const base =
        (status.errorCode ? detailByCode[status.errorCode] : undefined) ??
        'Protection status could not be verified.';
      text.textContent = status.errorCode ? `${base} (${status.errorCode})` : base;
      setNoticeAction(primary, 'Retry', 'retry');
      setNoticeAction(
        secondary,
        status.errorCode === 'INVALID_LOCAL_STATE' ? 'Reset local state' : 'Open rules',
        status.errorCode === 'INVALID_LOCAL_STATE' ? 'reset-state' : 'open-rules',
      );
      return;
    }
    case 'rules-still-active': {
      notice.hidden = false;
      notice.dataset.tone = 'warning';
      text.textContent = `Protection is paused, but ${status.appliedRuleCount} browser ${status.appliedRuleCount === 1 ? 'rule remains' : 'rules remain'} active.`;
      setNoticeAction(primary, 'Clear active rules', 'clear-rules');
      setNoticeAction(secondary, null, null);
      return;
    }
    case 'partial': {
      notice.hidden = false;
      notice.dataset.tone = 'warning';
      text.textContent = `Only ${status.appliedRuleCount} of ${status.configuredRuleCount} saved rules could be applied.`;
      setNoticeAction(primary, 'Open rules', 'open-rules');
      setNoticeAction(secondary, null, null);
      return;
    }
    default: {
      notice.hidden = true;
      text.textContent = '';
      setNoticeAction(primary, null, null);
      setNoticeAction(secondary, null, null);
    }
  }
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
  renderStatusNotice(status);
  const button = document.querySelector<HTMLButtonElement>('#toggle');
  if (button) {
    const shouldOfferDisable = status.enabled === true || status.enabled === null;
    const actionLabel = shouldOfferDisable ? 'Pause protection' : 'Resume saved protection';
    button.ariaLabel = actionLabel;
    button.title = actionLabel;
    button.setAttribute('aria-pressed', String(shouldOfferDisable));
    button.disabled =
      !shouldOfferDisable &&
      (status.configuredRuleCount === 0 || status.state === 'inactive-no-rules');
    button.dataset.enabled = String(shouldOfferDisable);
    setText(document.querySelector('#toggle-label'), shouldOfferDisable ? 'On' : 'Paused');
  }
  const cookieButton = document.querySelector<HTMLButtonElement>('#toggle-cookie-consent');
  if (cookieButton) {
    setText(
      document.querySelector('#toggle-cookie-consent-label'),
      status.cookieConsentEnabled ? 'Reject non-essential cookies' : 'Cookie rejection paused',
    );
    cookieButton.dataset.enabled = String(status.cookieConsentEnabled);
    cookieButton.setAttribute('aria-checked', String(status.cookieConsentEnabled));
  }
  const autoCloseButton = document.querySelector<HTMLButtonElement>('#toggle-auto-close');
  if (autoCloseButton) {
    setText(
      document.querySelector('#toggle-auto-close-label'),
      status.autoCloseBlockedTabs ? 'Auto-close blocked tabs' : 'Auto-close blocked tabs',
    );
    autoCloseButton.dataset.enabled = String(status.autoCloseBlockedTabs);
    autoCloseButton.setAttribute('aria-checked', String(status.autoCloseBlockedTabs));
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
  const siteChip = document.querySelector<HTMLElement>('#site-chip');
  const blockSiteButton = document.querySelector<HTMLButtonElement>('#block-current-site');
  const restoreButton = document.querySelector<HTMLButtonElement>('#restore-popup');
  if (!tab) {
    setText(domainLabel, 'Open a web page to use site tools');
    if (siteChip) siteChip.dataset.active = 'false';
    if (blockSiteButton) blockSiteButton.disabled = true;
    if (restoreButton) restoreButton.disabled = true;
    updateDomainRulePreview();
    return;
  }
  setText(domainLabel, tab.domain);
  if (siteChip) siteChip.dataset.active = 'true';
  if (blockSiteButton) blockSiteButton.disabled = false;
  if (restoreButton) restoreButton.disabled = false;
  for (const id of ['site-domain', 'cosmetic-domain', 'domain-rule-domain']) {
    const input = document.querySelector<HTMLInputElement>(`#${id}`);
    if (input && !input.value) input.value = tab.domain;
  }
  updateDomainRulePreview();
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
      setResult(
        document.querySelector('#popup-result'),
        'Popup cleanup could not be verified.',
        'error',
      );
      return;
    }
    if (!result.ok) {
      setResult(document.querySelector('#popup-result'), result.message as string, 'error');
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
        setResult(
          document.querySelector('#popup-result'),
          `Popup cleared once, but the site rule could not be saved (${String(saved.errorCode ?? 'SAVE_FAILED')}).`,
          'error',
        );
        return;
      }
      setResult(
        document.querySelector('#popup-result'),
        'Popup cleared. This site rule is saved locally and can be deleted below.',
        'success',
      );
      await loadSavedPopupRule();
    } else {
      setResult(document.querySelector('#popup-result'), result.message as string, 'success');
    }
    await loadPopupCandidates();
  } catch {
    setResult(
      document.querySelector('#popup-result'),
      'Popup cleanup failed on the active page.',
      'error',
    );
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
    setResult(
      document.querySelector('#popup-result'),
      result ? (result.message as string) : 'The page could not be restored.',
      result?.ok ? 'success' : 'error',
    );
    await loadPopupCandidates();
  } catch {
    setResult(
      document.querySelector('#popup-result'),
      'The active page could not be restored.',
      'error',
    );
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
      setResult(
        document.querySelector('#popup-result'),
        'No saved rule exists for this site.',
        'info',
      );
      return;
    }
    const removed = await send({
      type: 'set-popup-cleanup-recipe',
      recipe,
      enabled: false,
    });
    const result = operationResult(removed);
    if (result?.state === 'failed') {
      setResult(
        document.querySelector('#popup-result'),
        'The saved site rule could not be deleted.',
        'error',
      );
      return;
    }
    setResult(
      document.querySelector('#popup-result'),
      'Saved popup rule deleted. Existing page changes can be restored above.',
      'success',
    );
    await loadSavedPopupRule();
  } catch {
    setResult(
      document.querySelector('#popup-result'),
      'The saved site rule could not be deleted.',
      'error',
    );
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

async function handleStatusNoticeAction(event: Event): Promise<void> {
  const button = event.currentTarget;
  if (!(button instanceof HTMLButtonElement)) return;
  const action = button.dataset.action as StatusNoticeAction | undefined;
  if (!action) return;

  if (action === 'open-rules') {
    openAdvancedRules();
    return;
  }

  button.disabled = true;
  try {
    if (action === 'retry') {
      await loadStatus();
      return;
    }
    if (action === 'clear-rules' || action === 'reset-state') {
      const response = parseStatusResponse(await send({ type: 'set-enabled', enabled: false }));
      if (response) {
        renderStatus(response.status);
        return;
      }
      await loadStatus();
      return;
    }
    if (action === 'reapply') {
      const rulesResponse = await send({ type: 'rules' });
      const ruleText =
        isRecord(rulesResponse) &&
        rulesResponse.ok === true &&
        typeof rulesResponse.ruleText === 'string'
          ? rulesResponse.ruleText
          : (document.querySelector<HTMLTextAreaElement>('#rules')?.value ?? '');
      const response = parseStatusResponse(await send({ type: 'set-rules', ruleText }));
      if (response) {
        renderStatus(response.status);
        return;
      }
      await loadStatus();
    }
  } catch {
    renderStatusNotice(null, 'The recovery action could not reach the extension service.');
  } finally {
    button.disabled = false;
  }
}

document
  .querySelector('#status-action-primary')
  ?.addEventListener('click', (event) => void handleStatusNoticeAction(event));
document
  .querySelector('#status-action-secondary')
  ?.addEventListener('click', (event) => void handleStatusNoticeAction(event));

async function loadStatus(): Promise<void> {
  try {
    const response = parseStatusResponse(await send({ type: 'status' }));
    if (!response) {
      const statusCard = document.querySelector<HTMLElement>('#status-card');
      if (statusCard) statusCard.dataset.state = 'failed';
      setText(document.querySelector('#status'), 'Unable to read local protection status.');
      setText(document.querySelector('#details'), 'Extension returned an unrecognized response.');
      setText(document.querySelector('#status-indicator-label'), 'Attention');
      renderStatusNotice(null, 'Extension status response could not be verified.');
      return;
    }
    renderStatus(response.status);
  } catch {
    const statusCard = document.querySelector<HTMLElement>('#status-card');
    if (statusCard) statusCard.dataset.state = 'failed';
    setText(document.querySelector('#status'), 'Extension service is unavailable.');
    setText(document.querySelector('#details'), 'Background service worker did not respond.');
    setText(document.querySelector('#status-indicator-label'), 'Attention');
    renderStatusNotice(null, 'Could not connect to the extension background service.');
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
  setResult(resultElement, 'Adding and applying site block…', 'info');
  try {
    const tab = await activeTab();
    const displayedDomain = document.querySelector<HTMLElement>('#current-domain')?.textContent;
    const domain = tab?.domain ?? normalizeDnrDomain(displayedDomain ?? '');
    if (!domain) {
      setResult(resultElement, 'Open a web page before blocking its domain.', 'error');
      return;
    }
    const rulesResponse = await send({ type: 'rules' });
    if (
      !isRecord(rulesResponse) ||
      rulesResponse.ok !== true ||
      typeof rulesResponse.ruleText !== 'string'
    ) {
      setResult(resultElement, 'Saved rules could not be read.', 'error');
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
      setResult(
        resultElement,
        `The domain was not blocked (${errorCode}). Existing rules remain.`,
        'error',
      );
      return;
    }
    const textarea = document.querySelector<HTMLTextAreaElement>('#rules');
    if (textarea) textarea.value = ruleText;
    renderStatus(status.status);
    setResult(
      resultElement,
      ruleExists
        ? `${domain} is already blocked by a saved rule.`
        : `${domain} is now blocked, including future page navigation.`,
      'success',
    );
  } catch {
    setResult(resultElement, 'The domain could not be blocked. Existing rules remain.', 'error');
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
      setResult(
        document.querySelector('#block-current-site-result'),
        'Auto-close update failed.',
        'error',
      );
      return;
    }
    renderStatus(response.status);
    setResult(
      document.querySelector('#block-current-site-result'),
      enabled
        ? 'Tabs that navigate to explicitly blocked domains will close automatically.'
        : 'Blocked tabs will remain open.',
      'success',
    );
  } catch {
    setResult(
      document.querySelector('#block-current-site-result'),
      'Auto-close update failed.',
      'error',
    );
  } finally {
    autoCloseToggle.disabled = false;
  }
});

const applyRules = document.querySelector<HTMLButtonElement>('#apply-rules');
applyRules?.addEventListener('click', async () => {
  const textarea = document.querySelector<HTMLTextAreaElement>('#rules');
  if (!textarea) return;
  applyRules.disabled = true;
  setResult(document.querySelector('#rules-result'), 'Validating rules…', 'info');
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
      setResult(
        document.querySelector('#rules-result'),
        `Rules were not applied (${errorCode}).${diagnostics.length ? ` ${diagnostics.join('; ')}` : ''}`,
        'error',
      );
      return;
    }
    const status = parseStatusResponse(response);
    if (!status) {
      setResult(
        document.querySelector('#rules-result'),
        'The rule update could not be verified.',
        'error',
      );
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
      setResult(
        document.querySelector('#rules-result'),
        `Rule update failed (${errorCode}).${rollbackError}`,
        'error',
      );
      return;
    }
    const diagnostics = result ? operationDiagnostics(result) : [];
    setResult(
      document.querySelector('#rules-result'),
      `Rule update: ${typeof result?.state === 'string' ? result.state : status.status.state}; ${typeof result?.appliedRuleCount === 'number' ? result.appliedRuleCount : status.status.configuredRuleCount} compiled rules.${diagnostics.length ? ` ${diagnostics.join('; ')}` : ''}`,
      'success',
    );
  } catch {
    setResult(document.querySelector('#rules-result'), 'The rule update failed.', 'error');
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
      setResult(
        document.querySelector('#site-tools-result'),
        `Site exception failed (${errorCode}).`,
        'error',
      );
      return;
    }
    renderStatus(status.status);
    setResult(
      document.querySelector('#site-tools-result'),
      result?.state === 'partial'
        ? `Request-origin exception partially applied. ${operationDiagnostics(result).join('; ')}`
        : 'Requests initiated by this site will bypass blocking rules.',
      result?.state === 'partial' ? 'info' : 'success',
    );
  } catch {
    setResult(
      document.querySelector('#site-tools-result'),
      'The site exception update failed.',
      'error',
    );
  } finally {
    siteAllowButton.disabled = false;
  }
});

const networkScopeValues = new Set([
  'all',
  'document',
  'outbound',
  'script',
  'image',
  'stylesheet',
  'xhr',
  'subdocument',
  'websocket',
]);

function parseContextDomains(
  raw: string,
): { ok: true; domains: string[] } | { ok: false; error: string } {
  const entries = raw
    .split(/[\s,|]+/u)
    .map((entry) => entry.trim())
    .filter(Boolean);
  if (entries.length === 0) return { ok: true, domains: [] };
  if (entries.length > 64) {
    return { ok: false, error: 'At most 64 initiator domains are allowed.' };
  }
  const normalized: string[] = [];
  for (const entry of entries) {
    const domain = normalizeDnrDomain(entry);
    if (!domain) return { ok: false, error: `Invalid initiator domain: ${entry}` };
    normalized.push(domain);
  }
  return { ok: true, domains: [...new Set(normalized)] };
}

function buildRuleFromBuilder():
  { readonly ok: true; readonly rule: string } | { readonly ok: false; readonly error: string } {
  const kind = document.querySelector<HTMLSelectElement>('#domain-rule-kind')?.value ?? 'domain';
  const action = document.querySelector<HTMLSelectElement>('#domain-rule-action')?.value ?? 'block';
  const targetRaw = document.querySelector<HTMLInputElement>('#domain-rule-domain')?.value ?? '';
  const selectorRaw =
    document.querySelector<HTMLInputElement>('#domain-rule-selector')?.value ?? '';
  const scope = document.querySelector<HTMLSelectElement>('#domain-rule-scope')?.value ?? 'all';
  const party = document.querySelector<HTMLSelectElement>('#domain-rule-party')?.value ?? 'any';
  const contextRaw = document.querySelector<HTMLInputElement>('#domain-rule-context')?.value ?? '';

  if (action !== 'block' && action !== 'allow') {
    return { ok: false, error: 'Choose a valid action.' };
  }
  const exception = action === 'allow' ? '@@' : '';

  if (kind === 'cosmetic') {
    const domain = normalizeDnrDomain(targetRaw);
    if (!domain) return { ok: false, error: 'Enter a valid site domain.' };
    const selector = selectorRaw.trim();
    if (!selector) return { ok: false, error: 'Enter a CSS selector.' };
    const candidate = `${exception}${domain}##${selector}`;
    const parsed = parseRuleList(candidate, { source: builderRuleSource });
    if (parsed.diagnostics.length > 0 || parsed.rules.length === 0) {
      return {
        ok: false,
        error: parsed.diagnostics[0]?.message ?? 'Invalid cosmetic rule.',
      };
    }
    return { ok: true, rule: candidate };
  }

  if (!networkScopeValues.has(scope)) {
    return { ok: false, error: 'Choose a valid request scope.' };
  }

  if (scope === 'outbound') {
    if (kind !== 'domain') {
      return {
        ok: false,
        error: 'Navigation away from a domain requires Domain rule mode.',
      };
    }
    if (action !== 'block') {
      return { ok: false, error: 'Navigation away from a domain can only be blocked.' };
    }
    const domain = normalizeDnrDomain(targetRaw);
    if (!domain) return { ok: false, error: 'Enter a valid origin domain.' };
    return { ok: true, rule: `*$document,domain=${domain},third-party` };
  }

  let pattern: string;
  if (kind === 'domain') {
    const domain = normalizeDnrDomain(targetRaw);
    if (!domain) return { ok: false, error: 'Enter a valid destination domain.' };
    pattern = `||${domain}^`;
  } else if (kind === 'url') {
    const trimmed = targetRaw.trim();
    if (!trimmed) return { ok: false, error: 'Enter a URL or wildcard pattern.' };
    pattern = trimmed;
  } else {
    return { ok: false, error: 'Choose a valid rule type.' };
  }

  const options: string[] = [];
  if (scope !== 'all') options.push(scope);
  if (party === 'third-party' || party === 'not-third-party') options.push(party);
  else if (party !== 'any') return { ok: false, error: 'Choose a valid party filter.' };

  const context = parseContextDomains(contextRaw);
  if (!context.ok) return { ok: false, error: context.error };
  if (context.domains.length > 0) options.push(`domain=${context.domains.join('|')}`);

  const candidate = `${exception}${pattern}${options.length > 0 ? `$${options.join(',')}` : ''}`;
  const parsed = parseRuleList(candidate, { source: builderRuleSource });
  if (parsed.diagnostics.length > 0 || parsed.rules.length === 0) {
    return {
      ok: false,
      error: parsed.diagnostics[0]?.message ?? 'Rule syntax is not supported.',
    };
  }
  return { ok: true, rule: candidate };
}

function syncRuleBuilderFields(): void {
  const kind = document.querySelector<HTMLSelectElement>('#domain-rule-kind')?.value ?? 'domain';
  const scope = document.querySelector<HTMLSelectElement>('#domain-rule-scope')?.value ?? 'all';
  const label = document.querySelector<HTMLElement>('#domain-rule-domain-label');
  const domainInput = document.querySelector<HTMLInputElement>('#domain-rule-domain');
  const selectorField = document.querySelector<HTMLElement>('#domain-rule-selector-field');
  const networkOptions = document.querySelector<HTMLElement>('#domain-rule-network-options');
  const partyField = document.querySelector<HTMLElement>('#domain-rule-party-field');
  const contextField = document.querySelector<HTMLElement>('#domain-rule-context-field');
  const helper = document.querySelector<HTMLElement>('#domain-rule-scope-help');

  const isCosmetic = kind === 'cosmetic';
  const isUrl = kind === 'url';
  const isOutbound = !isCosmetic && scope === 'outbound';

  if (selectorField) selectorField.hidden = !isCosmetic;
  if (networkOptions) networkOptions.hidden = isCosmetic;
  if (partyField) partyField.hidden = isCosmetic || isOutbound;
  if (contextField) contextField.hidden = isCosmetic || isOutbound;

  if (label) {
    label.textContent = isCosmetic
      ? 'Site domain'
      : isUrl
        ? 'URL or wildcard pattern'
        : isOutbound
          ? 'Origin domain'
          : 'Destination domain';
  }
  if (domainInput) {
    domainInput.placeholder = isUrl ? 'https://example.com/ads/*' : 'example.com';
  }
  if (helper) {
    helper.textContent = isCosmetic
      ? 'Hide matching CSS selectors on the specified site without running scripts.'
      : isOutbound
        ? 'Block navigation started on this domain when the destination is a third-party site.'
        : isUrl
          ? 'Match bounded URL or wildcard patterns (*, leading/trailing |) with optional filters.'
          : 'Block or allow requests to the destination domain with optional type, party, or site filters.';
  }
  updateDomainRulePreview();
}

function updateDomainRulePreview(): void {
  const preview = document.querySelector<HTMLElement>('#domain-rule-preview');
  if (!preview) return;
  const built = buildRuleFromBuilder();
  if (!built.ok) {
    preview.hidden = true;
    preview.textContent = '';
    return;
  }
  preview.hidden = false;
  preview.textContent = `Rule preview: ${built.rule}`;
}

const domainRuleButton = document.querySelector<HTMLButtonElement>('#add-domain-rule');
const domainRuleKind = document.querySelector<HTMLSelectElement>('#domain-rule-kind');
const domainRuleDomain = document.querySelector<HTMLInputElement>('#domain-rule-domain');
const domainRuleSelector = document.querySelector<HTMLInputElement>('#domain-rule-selector');
const domainRuleAction = document.querySelector<HTMLSelectElement>('#domain-rule-action');
const domainRuleScope = document.querySelector<HTMLSelectElement>('#domain-rule-scope');
const domainRuleParty = document.querySelector<HTMLSelectElement>('#domain-rule-party');
const domainRuleContext = document.querySelector<HTMLInputElement>('#domain-rule-context');

domainRuleKind?.addEventListener('change', syncRuleBuilderFields);
domainRuleScope?.addEventListener('change', syncRuleBuilderFields);
domainRuleDomain?.addEventListener('input', updateDomainRulePreview);
domainRuleSelector?.addEventListener('input', updateDomainRulePreview);
domainRuleAction?.addEventListener('change', updateDomainRulePreview);
domainRuleParty?.addEventListener('change', updateDomainRulePreview);
domainRuleContext?.addEventListener('input', updateDomainRulePreview);

domainRuleButton?.addEventListener('click', () => {
  const textarea = document.querySelector<HTMLTextAreaElement>('#rules');
  if (!textarea) return;

  const built = buildRuleFromBuilder();
  if (!built.ok) {
    setResult(document.querySelector('#rules-result'), built.error, 'error');
    const advancedRules = document.querySelector<HTMLDetailsElement>('#advanced-rules');
    if (advancedRules) advancedRules.open = true;
    return;
  }

  const rule = built.rule;
  if (textarea.value.split(/\r?\n/u).some((line) => line.trim() === rule)) {
    setResult(
      document.querySelector('#rules-result'),
      'That rule is already in the editor.',
      'info',
    );
    const advancedRules = document.querySelector<HTMLDetailsElement>('#advanced-rules');
    if (advancedRules) advancedRules.open = true;
    return;
  }

  const existingText = textarea.value.trimEnd();
  textarea.value = existingText ? `${existingText}\n${rule}` : rule;
  const advancedRules = document.querySelector<HTMLDetailsElement>('#advanced-rules');
  if (advancedRules) advancedRules.open = true;
  setResult(
    document.querySelector('#rules-result'),
    'Rule added to the editor. Validate and apply it to activate filtering.',
    'info',
  );
});

async function updateCosmeticSetting(
  disabled: boolean,
  trigger?: HTMLButtonElement,
): Promise<void> {
  const input = document.querySelector<HTMLInputElement>('#cosmetic-domain');
  if (!input) return;
  if (trigger) trigger.disabled = true;
  try {
    const response = await send({
      type: 'set-cosmetic-disabled',
      domain: input.value,
      disabled,
    });
    const status = parseStatusResponse(response);
    if (!status) {
      setResult(
        document.querySelector('#site-tools-result'),
        'Cosmetic site setting failed.',
        'error',
      );
      return;
    }
    renderStatus(status.status);
    setResult(
      document.querySelector('#site-tools-result'),
      disabled
        ? 'Cosmetic filtering disabled on this site.'
        : 'Cosmetic filtering enabled on this site.',
      'success',
    );
  } catch {
    setResult(
      document.querySelector('#site-tools-result'),
      'Cosmetic site setting failed.',
      'error',
    );
  } finally {
    if (trigger) trigger.disabled = false;
  }
}

document.querySelector('#disable-cosmetics')?.addEventListener('click', (event) => {
  const button = event.currentTarget instanceof HTMLButtonElement ? event.currentTarget : undefined;
  void updateCosmeticSetting(true, button);
});
document.querySelector('#enable-cosmetics')?.addEventListener('click', (event) => {
  const button = event.currentTarget instanceof HTMLButtonElement ? event.currentTarget : undefined;
  void updateCosmeticSetting(false, button);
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
