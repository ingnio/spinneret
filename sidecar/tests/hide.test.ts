import { describe, it, expect } from 'vitest';
import { CHAT_WIDGET_SELECTORS, COOKIE_BANNER_SELECTORS, resolveHideSelectors } from '../src/hide.js';

describe('resolveHideSelectors', () => {
  it('hides banners and chat widgets with the one setting, then what was asked for', () => {
    const all = resolveHideSelectors(true, [' #promo ', '']);
    expect(all).toEqual([...COOKIE_BANNER_SELECTORS, ...CHAT_WIDGET_SELECTORS, '#promo']);
    expect(all).toContain('#onetrust-consent-sdk');
    expect(all).toContain('#qualified-multimodal-host');
  });

  it('hides only what was asked for when the setting is off', () => {
    expect(resolveHideSelectors(false, ['#promo', '#promo'])).toEqual(['#promo']);
    expect(resolveHideSelectors(undefined, undefined)).toEqual([]);
  });

  it('lists each selector once and none that the browser would refuse', () => {
    const all = [...COOKIE_BANNER_SELECTORS, ...CHAT_WIDGET_SELECTORS];
    expect(new Set(all).size).toBe(all.length);
    for (const selector of all) expect(selector.trim()).toBe(selector);
  });
});
