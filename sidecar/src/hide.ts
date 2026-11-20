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
