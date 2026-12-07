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
  matches?(selector: string): boolean;
  closest?(selector: string): ConsentElement | null;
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
    const bannerGone = root.querySelector(candidate.bannerSelector) === null;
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
