import { parseRuleList } from '@clearbrowse/rules';
import { compileCosmeticRules } from '@clearbrowse/site-cleanup';
import {
  attemptConsentRejection,
  detectConsentCandidate,
  verifyConsentRejection,
  type ConsentCandidate,
  type CookieConsentStatus,
} from '@clearbrowse/cookies';
import type { RuleSource } from '@clearbrowse/shared';

const localRuleSource: RuleSource = {
  id: 'clearbrowse-local',
  kind: 'user',
  version: '1',
  checksum: 'local-user-input',
  attribution: 'Rules entered locally by the user',
  category: 'custom',
};

const stateKey = 'clearbrowse.extension.state.v1';
const styleId = 'clearbrowse-cosmetic-filter';

interface StorageState {
  readonly enabled?: unknown;
  readonly ruleText?: unknown;
  readonly cosmeticDisabledDomains?: unknown;
  readonly cookieConsentEnabled?: unknown;
}

interface BrowserStorage {
  readonly local: {
    get(key: string): Promise<Record<string, unknown>>;
    set(items: Record<string, unknown>): Promise<void>;
  };
  readonly onChanged?: {
    addListener(listener: (changes: Record<string, unknown>) => void): void;
  };
}

interface BrowserRuntime {
  readonly runtime: {
    sendMessage(message: unknown): Promise<unknown>;
  };
}

function getStorage(): BrowserStorage {
  const globals = globalThis as typeof globalThis & {
    readonly browser?: { readonly storage: BrowserStorage };
    readonly chrome?: { readonly storage: BrowserStorage };
  };
  return globals.browser?.storage ?? globals.chrome!.storage;
}

function sendRuntimeMessage(message: unknown): Promise<unknown> {
  const globals = globalThis as typeof globalThis & {
    readonly browser?: BrowserRuntime;
    readonly chrome?: BrowserRuntime;
  };
  return (globals.browser ?? globals.chrome!).runtime.sendMessage(message);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function applyState(value: unknown): void {
  let existing = document.getElementById(styleId);
  if (existing) existing.remove();

  if (!isRecord(value)) return;
  const state = value as StorageState;
  if (state.enabled !== true || typeof state.ruleText !== 'string') return;

  const disabledDomains = Array.isArray(state.cosmeticDisabledDomains)
    ? state.cosmeticDisabledDomains.filter((domain): domain is string => typeof domain === 'string')
    : [];
  const parsed = parseRuleList(state.ruleText, { source: localRuleSource });
  const compiled = compileCosmeticRules(parsed.rules, {
    hostname: location.hostname,
    disabledDomains,
  });
  if (!compiled.css) return;

  const style = document.createElement('style');
  style.id = styleId;
  style.textContent = compiled.css;
  (document.head ?? document.documentElement).append(style);
}

async function recordConsentStatus(status: CookieConsentStatus): Promise<void> {
  try {
    await sendRuntimeMessage({ type: 'record-cookie-consent-status', status });
  } catch {
    // Consent outcome storage failure must not disable page filtering.
  }
}

let consentAttempted = false;
let notDetectedRecorded = false;
let consentCheckScheduled = false;

async function runConsentCheck(): Promise<void> {
  if (consentAttempted) return;
  const storage = getStorage();
  let values: Record<string, unknown>;
  try {
    values = await storage.local.get(stateKey);
  } catch {
    await recordConsentStatus('ERROR');
    return;
  }
  const state = values[stateKey];
  if (!isRecord(state) || state.cookieConsentEnabled !== true) return;

  const candidate = detectConsentCandidate(document);
  if (!candidate) {
    if (notDetectedRecorded) return;
    notDetectedRecorded = true;
    const result = attemptConsentRejection(document);
    await recordConsentStatus(result.status);
    return;
  }

  consentAttempted = true;
  await recordConsentStatus('DETECTED');
  const attempted = attemptConsentRejection(document);
  await recordConsentStatus(attempted.status);
  if (attempted.status !== 'REJECTION_ATTEMPTED') return;
  window.setTimeout(async () => {
    const result = verifyConsentRejection(document, candidate);
    await recordConsentStatus(result.status);
  }, 1200);
}

async function refresh(): Promise<void> {
  const storage = getStorage();
  try {
    const values = await storage.local.get(stateKey);
    applyState(values[stateKey]);
    await runConsentCheck();
  } catch {
    applyState(undefined);
  }
}

void refresh();

const storage = getStorage();
storage.onChanged?.addListener((changes) => {
  if (!Object.hasOwn(changes, stateKey)) return;
  const change = changes[stateKey];
  if (!isRecord(change)) return;
  const oldValue = change.oldValue;
  const newValue = change.newValue;
  if (
    isRecord(oldValue) &&
    isRecord(newValue) &&
    oldValue.enabled === newValue.enabled &&
    oldValue.ruleText === newValue.ruleText &&
    JSON.stringify(oldValue.cosmeticDisabledDomains) ===
      JSON.stringify(newValue.cosmeticDisabledDomains) &&
    oldValue.cookieConsentEnabled === newValue.cookieConsentEnabled
  ) {
    return;
  }
  void refresh();
});

function scheduleConsentCheck(): void {
  if (consentCheckScheduled || consentAttempted) return;
  consentCheckScheduled = true;
  window.setTimeout(() => {
    consentCheckScheduled = false;
    void runConsentCheck();
  }, 250);
}

const consentObserver = new MutationObserver(scheduleConsentCheck);
consentObserver.observe(document.documentElement, { childList: true, subtree: true });
