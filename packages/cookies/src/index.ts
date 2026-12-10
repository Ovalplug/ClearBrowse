export type CookieConsentStatus =
  | 'NOT_DETECTED'
  | 'DETECTED'
  | 'REJECTION_ATTEMPTED'
  | 'REJECTED'
  | 'VERIFICATION_FAILED'
  | 'UNSUPPORTED'
  | 'ERROR';

export type ConsentPlatform = 'onetrust' | 'cookiebot' | 'didomi' | 'usercentrics' | 'generic';

export interface ConsentElement {
  readonly textContent: string | null;
  click(): void;
  readonly isConnected?: boolean;
  readonly checked?: boolean;
  readonly disabled?: boolean;
  getAttribute?(name: string): string | null;
  matches?(selector: string): boolean;
  closest?(selector: string): ConsentElement | null;
  querySelector?(selector: string): ConsentElement | null;
  querySelectorAll?(selector: string): Iterable<ConsentElement>;
}

export interface ConsentRoot {
  querySelector(selector: string): ConsentElement | null;
  querySelectorAll(selector: string): Iterable<ConsentElement>;
}

export interface ConsentCandidate {
  readonly platform: ConsentPlatform;
  readonly rejectSelector: string;
  readonly bannerSelector: string;
  readonly element: ConsentElement;
}

export interface ConsentAttemptResult {
  readonly status: CookieConsentStatus;
  readonly platform?: ConsentPlatform;
  readonly candidate?: ConsentCandidate;
}

export interface PreferenceTrigger {
  readonly platform: ConsentPlatform;
  readonly bannerSelector: string;
  readonly element: ConsentElement;
}

const platformDefinitions: readonly {
  readonly platform: ConsentPlatform;
  readonly rejectSelector: string;
  readonly bannerSelector: string;
}[] = [
  {
    platform: 'onetrust',
    rejectSelector: '#onetrust-reject-all-handler',
    bannerSelector: '#onetrust-banner-sdk',
  },
  {
    platform: 'cookiebot',
    rejectSelector: '#CybotCookiebotDialogBodyButtonDecline',
    bannerSelector: '#CybotCookiebotDialog',
  },
  {
    platform: 'didomi',
    rejectSelector: '[data-testid="didomi-notice-disagree-button"]',
    bannerSelector: '#didomi-host',
  },
  {
    platform: 'usercentrics',
    rejectSelector: '[data-testid="uc-deny-all-button"]',
    bannerSelector: '[data-testid="uc-cc-overlay"]',
  },
];

function normalizedText(element: ConsentElement): string {
  return (element.textContent ?? '').replace(/\s+/gu, ' ').trim().toLowerCase();
}

export function detectConsentCandidate(root: ConsentRoot): ConsentCandidate | null {
  for (const definition of platformDefinitions) {
    const element = root.querySelector(definition.rejectSelector);
    if (element) return { ...definition, element };
  }

  const rejectText = new Set([
    'reject all',
    'reject optional',
    'decline optional cookies',
    'only necessary',
  ]);
  for (const dialog of root.querySelectorAll('[role="dialog"], dialog')) {
    const dialogText = normalizedText(dialog);
    if (!dialogText.includes('cookie') && !dialogText.includes('consent')) continue;
    const buttons = dialog.querySelectorAll?.('button, [role="button"]');
    if (!buttons) continue;
    for (const button of buttons) {
      if (normalizedText(button) === 'reject all') {
        return {
          platform: 'generic',
          rejectSelector: 'button',
          bannerSelector: '[role="dialog"], dialog',
          element: button,
        };
      }
      if (rejectText.has(normalizedText(button))) {
        return {
          platform: 'generic',
          rejectSelector: 'button',
          bannerSelector: '[role="dialog"], dialog',
          element: button,
        };
      }
    }
  }
  return null;
}

const preferenceTriggerLabels = new Set([
  'manage options',
  'manage settings',
  'cookie settings',
  'manage preferences',
  'customize',
  'preferences',
  'more options',
]);

const secondaryRejectLabels = new Set([
  'reject all',
  'refuse all',
  'decline all',
  'reject optional',
  'decline optional cookies',
  'only necessary',
]);

const savePreferenceLabels = new Set([
  'confirm my choices',
  'confirm choices',
  'save preferences',
  'save my preferences',
  'save settings',
  'save & exit',
  'save and exit',
  'confirm',
]);

function isElementVisible(element: ConsentElement): boolean {
  if (element.getAttribute?.('aria-hidden') === 'true') return false;
  const hiddenAttr = element.getAttribute?.('hidden');
  if (hiddenAttr !== null && hiddenAttr !== undefined) return false;
  const style = element.getAttribute?.('style') ?? '';
  if (/display\s*:\s*none/iu.test(style) || /visibility\s*:\s*hidden/iu.test(style)) {
    return false;
  }
  return true;
}

function isToggleActive(toggle: ConsentElement): boolean {
  const ariaPressed = toggle.getAttribute?.('aria-pressed');
  if (ariaPressed === 'true') return true;
  if (ariaPressed === 'false') return false;
  const ariaChecked = toggle.getAttribute?.('aria-checked');
  if (ariaChecked === 'true') return true;
  if (ariaChecked === 'false') return false;
  return toggle.checked === true;
}

function isDisabledControl(element: ConsentElement): boolean {
  return element.disabled === true || element.getAttribute?.('aria-disabled') === 'true';
}

function isEssentialToggle(element: ConsentElement): boolean {
  const ownLabel = (element.getAttribute?.('aria-label') ?? '').toLowerCase();
  const containerText = (
    element.closest?.('.ot-cat-item, [role="listitem"], fieldset, li, tr, div')?.textContent ?? ''
  ).toLowerCase();
  const combined = `${ownLabel} ${containerText}`;
  return (
    combined.includes('strictly necessary') ||
    combined.includes('always active') ||
    combined.includes('essential cookies only')
  );
}

export function detectPreferenceTrigger(root: ConsentRoot): PreferenceTrigger | null {
  const onetrustManage = root.querySelector('#onetrust-pc-btn-handler');
  if (onetrustManage) {
    return {
      platform: 'onetrust',
      bannerSelector: '#onetrust-banner-sdk',
      element: onetrustManage,
    };
  }
  for (const dialog of root.querySelectorAll('[role="dialog"], dialog')) {
    if (!isElementVisible(dialog)) continue;
    const dialogText = normalizedText(dialog);
    if (!dialogText.includes('cookie') && !dialogText.includes('consent')) continue;
    const buttons = dialog.querySelectorAll?.('button, [role="button"]');
    if (!buttons) continue;
    for (const button of buttons) {
      if (preferenceTriggerLabels.has(normalizedText(button))) {
        return {
          platform: 'generic',
          bannerSelector: '[role="dialog"], dialog',
          element: button,
        };
      }
    }
  }
  return null;
}

export function completePreferenceCenterRejection(
  root: ConsentRoot,
  platform: ConsentPlatform,
): ConsentAttemptResult {
  const visibleDialogs = [...root.querySelectorAll('[role="dialog"], dialog')].filter(
    isElementVisible,
  );
  const pcContainer =
    platform === 'onetrust'
      ? (root.querySelector('#onetrust-pc-sdk') ?? visibleDialogs[0] ?? null)
      : (visibleDialogs.find((dialog) => {
          const text = normalizedText(dialog);
          return (
            text.includes('cookie') ||
            text.includes('consent') ||
            text.includes('privacy') ||
            text.includes('preference') ||
            text.includes('manage your data') ||
            text.includes('legitimate interest')
          );
        }) ?? null);

  if (!pcContainer) {
    return { status: 'UNSUPPORTED', platform };
  }

  const bannerSelector =
    platform === 'onetrust' ? '#onetrust-pc-sdk, #onetrust-banner-sdk' : '[role="dialog"], dialog';

  if (platform === 'onetrust') {
    const refuseAll = root.querySelector('#onetrust-pc-sdk .ot-pc-refuse-all-handler');
    if (refuseAll && !isDisabledControl(refuseAll)) {
      try {
        refuseAll.click();
        return {
          status: 'REJECTION_ATTEMPTED',
          platform,
          candidate: {
            platform,
            rejectSelector: '#onetrust-pc-sdk .ot-pc-refuse-all-handler',
            bannerSelector,
            element: refuseAll,
          },
        };
      } catch {
        return { status: 'ERROR', platform };
      }
    }
  }

  const buttons = pcContainer.querySelectorAll?.('button, [role="button"]') ?? [];
  for (const button of buttons) {
    if (!isDisabledControl(button) && secondaryRejectLabels.has(normalizedText(button))) {
      try {
        button.click();
        return {
          status: 'REJECTION_ATTEMPTED',
          platform,
          candidate: {
            platform,
            rejectSelector: 'button',
            bannerSelector,
            element: button,
          },
        };
      } catch {
        return { status: 'ERROR', platform };
      }
    }
  }

  const toggles = pcContainer.querySelectorAll?.('input[type="checkbox"], [role="switch"]') ?? [];
  try {
    for (const toggle of toggles) {
      if (isDisabledControl(toggle) || isEssentialToggle(toggle)) continue;
      if (isToggleActive(toggle)) toggle.click();
    }
  } catch {
    return { status: 'ERROR', platform };
  }

  const saveButton =
    (platform === 'onetrust'
      ? root.querySelector('#onetrust-pc-sdk .save-preference-btn-handler')
      : null) ??
    [...buttons].find(
      (button) => !isDisabledControl(button) && savePreferenceLabels.has(normalizedText(button)),
    ) ??
    null;

  if (!saveButton) {
    return { status: 'UNSUPPORTED', platform };
  }

  try {
    saveButton.click();
  } catch {
    return { status: 'ERROR', platform };
  }
  return {
    status: 'REJECTION_ATTEMPTED',
    platform,
    candidate: {
      platform,
      rejectSelector:
        platform === 'onetrust' ? '#onetrust-pc-sdk .save-preference-btn-handler' : 'button',
      bannerSelector,
      element: saveButton,
    },
  };
}

export function detectConsentBanner(root: ConsentRoot): ConsentPlatform | null {
  for (const definition of platformDefinitions) {
    if (root.querySelector(definition.bannerSelector)) return definition.platform;
  }
  return null;
}

export function attemptConsentRejection(root: ConsentRoot): ConsentAttemptResult {
  const candidate = detectConsentCandidate(root);
  if (!candidate) {
    const bannerPlatform = detectConsentBanner(root);
    return bannerPlatform
      ? { status: 'UNSUPPORTED', platform: bannerPlatform }
      : { status: 'NOT_DETECTED' };
  }

  try {
    candidate.element.click();
  } catch {
    return { status: 'ERROR', platform: candidate.platform };
  }
  return { status: 'REJECTION_ATTEMPTED', platform: candidate.platform };
}

export function verifyConsentRejection(
  root: ConsentRoot,
  candidate: ConsentCandidate,
): ConsentAttemptResult {
  try {
    const remainingBanners = [...root.querySelectorAll(candidate.bannerSelector)];
    const bannerGone =
      remainingBanners.length === 0
        ? root.querySelector(candidate.bannerSelector) === null
        : remainingBanners.every((banner) => !isElementVisible(banner));
    const rejectGone =
      candidate.element.isConnected === false ||
      (candidate.element.isConnected === undefined &&
        root.querySelector(candidate.rejectSelector) === null);
    if (bannerGone && rejectGone) {
      return { status: 'REJECTED', platform: candidate.platform };
    }
  } catch {
    return { status: 'ERROR', platform: candidate.platform };
  }
  return { status: 'VERIFICATION_FAILED', platform: candidate.platform };
}
