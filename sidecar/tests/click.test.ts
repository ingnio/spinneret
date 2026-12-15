import { describe, expect, it } from 'vitest';
import { resolveClicks } from '../src/click.js';

describe('resolveClicks', () => {
  it('drops blanks and trims the rest, keeping their order', () => {
    expect(resolveClicks([' Enter site ', '', '  ', '#age-yes'])).toEqual(['Enter site', '#age-yes']);
  });

  it('is empty when nothing was asked for', () => {
    expect(resolveClicks(undefined)).toEqual([]);
    expect(resolveClicks([])).toEqual([]);
  });
});
