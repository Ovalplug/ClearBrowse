import { describe, expect, it } from 'vitest';
import {
  attemptConsentRejection,
  detectConsentCandidate,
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
});
