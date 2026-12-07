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

function getStorage(): BrowserStorage {
  const globals = globalThis as typeof globalThis & {
    readonly browser?: { readonly storage: BrowserStorage };
    readonly chrome?: { readonly storage: BrowserStorage };
  };
  return globals.browser?.storage ?? globals.chrome!.storage;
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
  const storage = getStorage();
  try {
    const values = await storage.local.get(stateKey);
    const state = values[stateKey];
    if (!isRecord(state)) return;
    const rawCounts = isRecord(state.cookieConsentCounts) ? state.cookieConsentCounts : {};
    const current =
      typeof rawCounts[status] === 'number' && Number.isSafeInteger(rawCounts[status])
        ? (rawCounts[status] as number)
        : 0;
    await storage.local.set({
      [stateKey]: {
        ...state,
        cookieConsentStatus: status,
        cookieConsentCounts: {
          NOT_DETECTED: typeof rawCounts.NOT_DETECTED === 'number' ? rawCounts.NOT_DETECTED : 0,
          DETECTED: typeof rawCounts.DETECTED === 'number' ? rawCounts.DETECTED : 0,
          REJECTION_ATTEMPTED:
            typeof rawCounts.REJECTION_ATTEMPTED === 'number' ? rawCounts.REJECTION_ATTEMPTED : 0,
          REJECTED: typeof rawCounts.REJECTED === 'number' ? rawCounts.REJECTED : 0,
          VERIFICATION_FAILED:
            typeof rawCounts.VERIFICATION_FAILED === 'number' ? rawCounts.VERIFICATION_FAILED : 0,
          UNSUPPORTED: typeof rawCounts.UNSUPPORTED === 'number' ? rawCounts.UNSUPPORTED : 0,
          ERROR: typeof rawCounts.ERROR === 'number' ? rawCounts.ERROR : 0,
          [status]: current + 1,
        },
      },
    });
  } catch {
    // Consent outcome storage failure must not disable page filtering.
  }
}

let consentAttempted = false;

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
    const result = attemptConsentRejection(document);
    await recordConsentStatus(result.status);
    return;
  }

  consentAttempted = true;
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
  if (Object.hasOwn(changes, stateKey)) void refresh();
});
