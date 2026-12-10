import { describe, expect, it } from 'vitest';
import {
  attemptConsentRejection,
  completePreferenceCenterRejection,
  detectConsentCandidate,
  detectPreferenceTrigger,
  verifyConsentRejection,
  type ConsentElement,
  type ConsentRoot,
} from '../src/index.js';

function element(text = '', onClick?: () => void): ConsentElement {
  return { textContent: text, click: onClick ?? (() => undefined) };
}

function root(
  elements: Record<string, ConsentElement | null>,
  all: Record<string, ConsentElement[]> = {},
): ConsentRoot {
  return {
    querySelector: (selector) => elements[selector] ?? null,
    querySelectorAll: (selector) => all[selector] ?? [],
  };
}

describe('cookie consent outcomes', () => {
  it('detects OneTrust and distinguishes attempted from rejected', () => {
    let clicked = false;
    const reject = element('Reject All', () => {
      clicked = true;
    });
    const candidateRoot = root({ '#onetrust-reject-all-handler': reject });
    expect(attemptConsentRejection(candidateRoot)).toEqual({
      status: 'REJECTION_ATTEMPTED',
      platform: 'onetrust',
    });
    expect(clicked).toBe(true);

    const candidate = detectConsentCandidate(candidateRoot)!;
    expect(verifyConsentRejection(root({}), candidate).status).toBe('REJECTED');
  });

  it('reports verification failure when the banner remains unchanged', () => {
    const reject = element('Reject All');
    const candidateRoot = root({
      '#onetrust-reject-all-handler': reject,
      '#onetrust-banner-sdk': element(),
    });
    const candidate = detectConsentCandidate(candidateRoot)!;
    expect(verifyConsentRejection(candidateRoot, candidate).status).toBe('VERIFICATION_FAILED');
  });

  it('does not report rejection when only the reject control disappears', () => {
    const reject = element('Reject All');
    const candidateRoot = root({
      '#onetrust-reject-all-handler': reject,
      '#onetrust-banner-sdk': element(),
    });
    const candidate = detectConsentCandidate(candidateRoot)!;
    const changedRoot = root({ '#onetrust-banner-sdk': element() });
    expect(verifyConsentRejection(changedRoot, candidate).status).toBe('VERIFICATION_FAILED');
  });

  it('returns not detected when no recognized or confident generic banner exists', () => {
    expect(attemptConsentRejection(root({}, { 'button, [role="button"]': [] })).status).toBe(
      'NOT_DETECTED',
    );
  });

  it('reports unsupported when a recognized banner has no supported reject control', () => {
    const candidateRoot = root({ '#onetrust-banner-sdk': element() });
    expect(attemptConsentRejection(candidateRoot)).toEqual({
      status: 'UNSUPPORTED',
      platform: 'onetrust',
    });
  });

  it('supports confident generic Reject All detection without accept fallback', () => {
    const reject = element('Reject All');
    const dialog: ConsentElement = {
      ...element('This site uses cookies'),
      querySelectorAll: () => [reject],
    };
    const candidateRoot = root(
      {},
      {
        '[role="dialog"], dialog': [dialog],
        'button, [role="button"]': [reject],
      },
    );
    expect(attemptConsentRejection(candidateRoot)).toEqual({
      status: 'REJECTION_ATTEMPTED',
      platform: 'generic',
    });
  });

  it('does not inspect unrelated buttons outside a cookie dialog', () => {
    const unrelatedReject = element('Reject All');
    const dialog: ConsentElement = {
      ...element('This site uses cookies'),
      querySelectorAll: () => [],
    };
    const candidateRoot = root(
      {},
      {
        '[role="dialog"], dialog': [dialog],
        'button, [role="button"]': [unrelatedReject],
      },
    );
    expect(detectConsentCandidate(candidateRoot)).toBeNull();
  });

  it('opens OneTrust Manage Options, unchecks optional toggles, and saves choices', () => {
    let manageClicked = false;
    let analyticsUnchecked = false;
    let necessaryClicked = false;
    let saveClicked = false;

    const manageButton = element('Manage Options', () => {
      manageClicked = true;
    });
    const analyticsToggle: ConsentElement = {
      textContent: '',
      checked: true,
      click: () => {
        analyticsUnchecked = true;
      },
      closest: () => element('Performance Cookies'),
    };
    const necessaryToggle: ConsentElement = {
      textContent: '',
      checked: true,
      disabled: true,
      click: () => {
        necessaryClicked = true;
      },
      closest: () => element('Strictly Necessary Cookies'),
    };
    const saveButton = element('Confirm My Choices', () => {
      saveClicked = true;
    });
    const pcSdk: ConsentElement = {
      textContent: 'Privacy Preference Center',
      click: () => undefined,
      querySelectorAll: (selector) =>
        selector.includes('checkbox') ? [necessaryToggle, analyticsToggle] : [saveButton],
    };

    const initialRoot = root({
      '#onetrust-pc-btn-handler': manageButton,
      '#onetrust-banner-sdk': element(),
    });
    const trigger = detectPreferenceTrigger(initialRoot);
    expect(trigger?.platform).toBe('onetrust');
    trigger?.element.click();
    expect(manageClicked).toBe(true);

    const pcRoot = root({
      '#onetrust-pc-sdk': pcSdk,
      '#onetrust-pc-sdk .save-preference-btn-handler': saveButton,
    });
    const result = completePreferenceCenterRejection(pcRoot, 'onetrust');
    expect(result.status).toBe('REJECTION_ATTEMPTED');
    expect(analyticsUnchecked).toBe(true);
    expect(necessaryClicked).toBe(false);
    expect(saveClicked).toBe(true);
    expect(verifyConsentRejection(root({}), result.candidate!).status).toBe('REJECTED');
  });

  it('unchecks generic manage-options switches and refuses Accept All fallback', () => {
    let acceptClicked = false;
    let switchUnchecked = false;
    let confirmClicked = false;

    const manageButton = element('Manage options');
    const acceptButton = element('Accept All', () => {
      acceptClicked = true;
    });
    const confirmButton = element('Confirm choices', () => {
      confirmClicked = true;
    });
    const marketingSwitch: ConsentElement = {
      textContent: '',
      getAttribute: (name) => (name === 'aria-checked' ? 'true' : null),
      click: () => {
        switchUnchecked = true;
      },
    };
    const bannerDialog: ConsentElement = {
      textContent: 'Your privacy and cookies',
      click: () => undefined,
      querySelectorAll: () => [manageButton, acceptButton],
    };
    expect(
      detectPreferenceTrigger(root({}, { '[role="dialog"], dialog': [bannerDialog] }))?.platform,
    ).toBe('generic');

    const prefsDialog: ConsentElement = {
      textContent: 'Manage cookie preferences',
      click: () => undefined,
      querySelectorAll: (selector) =>
        selector.includes('checkbox') ? [marketingSwitch] : [acceptButton, confirmButton],
    };
    const result = completePreferenceCenterRejection(
      root({}, { '[role="dialog"], dialog': [prefsDialog] }),
      'generic',
    );
    expect(result.status).toBe('REJECTION_ATTEMPTED');
    expect(switchUnchecked).toBe(true);
    expect(confirmClicked).toBe(true);
    expect(acceptClicked).toBe(false);

    const noSaveDialog: ConsentElement = {
      textContent: 'Manage cookie preferences',
      click: () => undefined,
      querySelectorAll: (selector) =>
        selector.includes('checkbox') ? [marketingSwitch] : [acceptButton],
    };
    expect(
      completePreferenceCenterRejection(
        root({}, { '[role="dialog"], dialog': [noSaveDialog] }),
        'generic',
      ).status,
    ).toBe('UNSUPPORTED');
    expect(acceptClicked).toBe(false);
  });

  it('skips hidden dialogs and unchecks aria-pressed=true legitimate interest toggles', () => {
    let consentToggled = false;
    let legitimateInterestToggled = false;
    let confirmClicked = false;

    const consentToggle: ConsentElement = {
      textContent: '',
      getAttribute: (name) => (name === 'aria-pressed' ? 'false' : null),
      click: () => {
        consentToggled = true;
      },
    };
    const legitimateInterestToggle: ConsentElement = {
      textContent: '',
      getAttribute: (name) => (name === 'aria-pressed' ? 'true' : null),
      click: () => {
        legitimateInterestToggled = true;
      },
    };
    const confirmButton = element('Confirm choices', () => {
      confirmClicked = true;
    });
    const hiddenChoiceDialog: ConsentElement = {
      textContent: 'Welcome This site asks for consent to use your data',
      getAttribute: (name) => (name === 'style' ? 'display: none !important;' : null),
      click: () => undefined,
      querySelectorAll: () => [],
    };
    const visibleDataPrefsDialog: ConsentElement = {
      textContent: 'Manage your data Legitimate interest (46 vendors)',
      getAttribute: () => null,
      click: () => undefined,
      querySelectorAll: (selector) =>
        selector.includes('checkbox') ? [consentToggle, legitimateInterestToggle] : [confirmButton],
    };

    const result = completePreferenceCenterRejection(
      root({}, { '[role="dialog"], dialog': [hiddenChoiceDialog, visibleDataPrefsDialog] }),
      'generic',
    );
    expect(result.status).toBe('REJECTION_ATTEMPTED');
    expect(consentToggled).toBe(false);
    expect(legitimateInterestToggled).toBe(true);
    expect(confirmClicked).toBe(true);
  });
});
