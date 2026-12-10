import { describe, expect, it } from 'vitest';
import { shouldAutoCloseTab } from '../src/auto-close.js';

describe('blocked tab auto-close matching', () => {
  it('closes blocked domains and their subdomains', () => {
    expect(shouldAutoCloseTab('||example.com^', 'https://example.com/path')).toBe(true);
    expect(shouldAutoCloseTab('||example.com^', 'https://sub.example.com/')).toBe(true);
  });

  it('does not close unrelated, partial-scope, or allowed navigation', () => {
    expect(shouldAutoCloseTab('||example.com^', 'https://notexample.com/')).toBe(false);
    expect(shouldAutoCloseTab('||example.com^$script', 'https://example.com/')).toBe(false);
    expect(shouldAutoCloseTab('||example.com^\n@@||example.com^', 'https://example.com/')).toBe(
      false,
    );
  });

  it('does not inspect non-web URLs or invalid rule lists', () => {
    expect(shouldAutoCloseTab('||example.com^', 'chrome://extensions/')).toBe(false);
    expect(shouldAutoCloseTab('javascript:alert(1)', 'https://example.com/')).toBe(false);
  });
});
