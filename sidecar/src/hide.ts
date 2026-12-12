// Hiding page furniture (cookie banners, chat widgets, popups) before a
// screenshot is taken.

/**
 * Containers used by widely deployed consent tools. Kept to vendor-specific
 * ids and classes so ordinary page content is never hidden by accident.
 */
export const COOKIE_BANNER_SELECTORS: readonly string[] = [
  // OneTrust
  '#onetrust-consent-sdk',
  '#onetrust-banner-sdk',
  // Cookiebot
  '#CybotCookiebotDialog',
  '#CybotCookiebotDialogBodyUnderlay',
  // Usercentrics
  '#usercentrics-root',
  '#usercentrics-cmp-ui',
  // Didomi
  '#didomi-host',
  '#didomi-popup',
  // Quantcast Choice
  '.qc-cmp2-container',
  // TrustArc
  '#truste-consent-track',
  '#consent_blackbar',
  '.truste_overlay',
  '.truste_box_overlay',
  // CookieYes / GDPR Cookie Consent
  '#cookie-law-info-bar',
  '.cky-consent-container',
  '.cky-overlay',
  // Osano / cookieconsent
  '.cc-window',
  '.osano-cm-window',
  // Complianz
  '#cmplz-cookiebanner-container',
  '.cmplz-cookiebanner',
  // iubenda
  '#iubenda-cs-banner',
  // CookieScript
  '#cookiescript_injected',
  // Termly
  '#termly-code-snippet-support',
  // Sourcepoint
  '[id^="sp_message_container_"]',
  // Google Funding Choices
  '.fc-consent-root',
  // Cookie Notice, Moove GDPR, Borlabs (WordPress)
  '#cookie-notice',
  '#moove_gdpr_cookie_info_bar',
  '#BorlabsCookieBox',
  // HubSpot
  '#hs-eu-cookie-confirmation',
  // Shopify
  '#shopify-pc__banner',
  // Axeptio
  '#axeptio_overlay',
];

/** Combines the built-in banner list (when enabled) with the user's own selectors. */
export function resolveHideSelectors(hideCookieBanners?: boolean, custom?: string[]): string[] {
  const own = (custom ?? []).map((s) => s.trim()).filter((s) => s.length > 0);
  const all = hideCookieBanners ? [...COOKIE_BANNER_SELECTORS, ...own] : own;
  return [...new Set(all)];
}

/**
 * Runs in the page. Hides every element matching the selectors with an inline
 * style, which works even on sites whose content security policy would block
 * an injected stylesheet. A selector that is not valid CSS is skipped.
 * Returns how many elements were hidden.
 */
export function hideElementsInPage(selectors: string[]): number {
  let hidden = 0;
  for (const selector of selectors) {
    let matches: NodeListOf<Element>;
    try {
      matches = document.querySelectorAll(selector);
    } catch {
      continue;
    }
    for (const el of matches) {
      (el as HTMLElement).style.setProperty('display', 'none', 'important');
      hidden++;
    }
  }
  return hidden;
}

/**
 * Runs in the page. Hides what is laid over the page and is not part of it,
 * whoever made it: consent banners, and boxes that open by themselves to ask
 * for an email address or to announce something. The list above only knows
 * the widely used consent tools; this goes by what an element is.
 *
 * A banner is something pinned to the window that talks about cookies or
 * consent and has a button. A popup is a modal dialog, or a pinned box with a
 * field for an email address. Neither may hold the page's own navigation or
 * main content, so a page built inside one pinned element is left alone. The
 * dimmed sheet behind a popup goes with it, and a page that a popup had
 * stopped from scrolling scrolls again.
 *
 * Self-contained, with no named inner functions: it is serialised and sent to
 * the browser.
 */
export function hideOverlaysInPage(): { banners: number; popups: number } {
  const BANNER = /\bcookies?\b|\bconsent\b|\baccept all\b|\breject all\b|\bwe value your privacy\b|\bprivacy (?:settings|preferences|choices)\b/i;
  const MAX_SCANNED = 8000;
  const viewWidth = window.innerWidth;
  const viewHeight = window.innerHeight;
  let banners = 0;
  let popups = 0;
  if (!document.body) return { banners, popups };

  const all = Array.from(document.body.querySelectorAll<HTMLElement>('*')).slice(0, MAX_SCANNED);
  const hidden: HTMLElement[] = [];
  for (const el of all) {
    const style = getComputedStyle(el);
    const dialog = el.matches('dialog[open], [aria-modal="true"]');
    if (style.position !== 'fixed' && !dialog) continue;
    if (style.display === 'none' || style.visibility === 'hidden') continue;
    // Already inside something hidden on this pass
    if (hidden.some((h) => h.contains(el))) continue;
    const rect = el.getBoundingClientRect();
    if (rect.width < 120 || rect.height < 40) continue;
    if (rect.bottom <= 0 || rect.top >= viewHeight || rect.right <= 0 || rect.left >= viewWidth) continue;
    // The page itself, built inside one pinned element
    if (el.querySelector('main, nav, [role="main"], [role="navigation"]')) continue;
    const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
    if (text.length < 10 || text.length > 3000) continue;
    if (!el.querySelector('button, a[href], [role="button"], input[type="submit"], input[type="button"]')) continue;

    const banner = BANNER.test(text);
    const popup = !banner && text.length < 1500 && (dialog || el.querySelector('input[type="email"]') !== null);
    if (!banner && !popup) continue;

    // A wrapper that holds nothing but this is the sheet it sits on: take that too
    let top = el;
    while (
      top.parentElement &&
      top.parentElement !== document.body &&
      getComputedStyle(top.parentElement).position === 'fixed' &&
      (top.parentElement.textContent ?? '').replace(/\s+/g, ' ').trim().length <= text.length + 40
    ) {
      top = top.parentElement;
    }
    top.style.setProperty('display', 'none', 'important');
    hidden.push(top);
    if (banner) banners++;
    else popups++;
  }
  if (hidden.length === 0) return { banners, popups };

  // The sheet behind it, when that is an element of its own: pinned over the
  // whole window, see-through, and empty
  for (const el of all) {
    if (hidden.some((h) => h === el || h.contains(el))) continue;
    const style = getComputedStyle(el);
    if (style.position !== 'fixed' || style.display === 'none') continue;
    const rect = el.getBoundingClientRect();
    if (rect.width < viewWidth * 0.95 || rect.height < viewHeight * 0.95) continue;
    if ((el.textContent ?? '').trim().length > 0 || el.querySelector('img, video, canvas, svg, iframe')) continue;
    const alpha = /rgba\([^)]*,\s*([\d.]+)\s*\)/.exec(style.backgroundColor);
    const seeThrough = (alpha !== null && Number(alpha[1]) > 0 && Number(alpha[1]) < 1) || (Number(style.opacity) > 0 && Number(style.opacity) < 1);
    if (!seeThrough && style.backdropFilter === 'none') continue;
    el.style.setProperty('display', 'none', 'important');
  }

  // A popup stops the page behind it from scrolling; let it scroll again
  if (popups > 0) {
    for (const el of [document.documentElement, document.body]) {
      const style = getComputedStyle(el);
      if (style.overflowY === 'hidden') el.style.setProperty('overflow-y', 'auto', 'important');
      if (el === document.body && style.position === 'fixed') el.style.setProperty('position', 'static', 'important');
    }
  }
  return { banners, popups };
}
