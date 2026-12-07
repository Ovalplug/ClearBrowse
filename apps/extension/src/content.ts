import { parseRuleList } from '@clearbrowse/rules';
import { compileCosmeticRules } from '@clearbrowse/site-cleanup';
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
}

interface BrowserStorage {
  readonly local: {
    get(key: string): Promise<Record<string, unknown>>;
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

async function refresh(): Promise<void> {
  const storage = getStorage();
  try {
    const values = await storage.local.get(stateKey);
    applyState(values[stateKey]);
  } catch {
    applyState(undefined);
  }
}

void refresh();

const storage = getStorage();
storage.onChanged?.addListener((changes) => {
  if (Object.hasOwn(changes, stateKey)) void refresh();
});
