import { describe, expect, it } from 'vitest';
import { parseConfiguration } from '../src/index.js';

describe('core package skeleton', () => {
  it('exports configuration validation to platform adapters', () => {
    expect(typeof parseConfiguration).toBe('function');
  });
});
