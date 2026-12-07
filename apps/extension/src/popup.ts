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
      return `Network filtering active (${status.appliedRuleCount} rules).`;
    case 'partial':
      return `Network filtering is partially applied (${status.appliedRuleCount} rules). Some requested rules were unsupported or exceeded browser limits.`;
    case 'inactive-no-rules':
      return 'No blocking rules installed. Filtering is not active.';
    case 'disabled':
      return 'Network filtering is disabled.';
    case 'rules-still-active':
      return 'Protection is disabled, but browser rules are still present.';
    case 'unavailable':
      return 'Rules are configured but not applied. Filtering is unavailable.';
    case 'failed':
      return `Unable to verify protection status (${status.errorCode ?? 'unknown error'}).`;
  }
}

function renderStatus(status: ProtectionStatus): void {
  setText(document.querySelector('#status'), statusMessage(status));
  setText(
    document.querySelector('#details'),
    `Configured: ${status.configuredRuleCount}; applied: ${status.appliedRuleCount}. Cookie consent: ${status.cookieConsentEnabled ? status.cookieConsentStatus : 'disabled'}.`,
  );
  const button = document.querySelector<HTMLButtonElement>('#toggle');
  if (!button) return;
  const shouldOfferDisable = status.enabled === true || status.enabled === null;
  button.textContent = shouldOfferDisable ? 'Emergency disable' : 'Enable saved rules';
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
  renderAllowlist(status.siteAllowlist);
}

async function send(message: unknown): Promise<unknown> {
  return getWebExtensionApi().namespace.runtime.sendMessage(message);
}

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
      setText(document.querySelector('#rules-result'), `Site exception failed (${errorCode}).`);
      return;
    }
    renderStatus(status.status);
    siteDomain.value = '';
    setText(
      document.querySelector('#rules-result'),
      result?.state === 'partial'
        ? `Request-origin exception partially applied. ${operationDiagnostics(result).join('; ')}`
        : 'Requests initiated by this site will bypass blocking rules.',
    );
  } catch {
    setText(document.querySelector('#rules-result'), 'The site exception update failed.');
  } finally {
    siteAllowButton.disabled = false;
  }
});

const domainRuleButton = document.querySelector<HTMLButtonElement>('#add-domain-rule');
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
    (scopeInput.value !== 'all' && scopeInput.value !== 'document')
  ) {
    setText(document.querySelector('#rules-result'), 'Choose a valid action and request scope.');
    return;
  }

  const exception = actionInput.value === 'allow' ? '@@' : '';
  const resourceOption = scopeInput.value === 'document' ? '$document' : '';
  const rule = `${exception}||${domain}^${resourceOption}`;
  if (textarea.value.split(/\r?\n/u).some((line) => line.trim() === rule)) {
    setText(document.querySelector('#rules-result'), 'That domain rule is already in the editor.');
    return;
  }

  const existingText = textarea.value.trimEnd();
  textarea.value = existingText ? `${existingText}\n${rule}` : rule;
  domainInput.value = '';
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
    setText(document.querySelector('#rules-result'), 'Cosmetic site setting failed.');
    return;
  }
  renderStatus(status.status);
  input.value = '';
  setText(
    document.querySelector('#rules-result'),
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
      setText(document.querySelector('#rules-result'), `Site exception failed (${errorCode}).`);
      return;
    }
    renderStatus(status.status);
    setText(
      document.querySelector('#rules-result'),
      result?.state === 'partial'
        ? `Per-site exception partially applied. ${operationDiagnostics(result).join('; ')}`
        : 'Per-site exception removed.',
    );
  } catch {
    setText(document.querySelector('#rules-result'), 'The site exception update failed.');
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
}

void loadStatus();
void loadRuleText();
