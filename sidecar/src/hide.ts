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
  '#cookiescript_injected_wrapper',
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
  // HubSpot, and the popups it lays over a page
  '#hs-eu-cookie-confirmation',
  '#hs-web-interactives-top-anchor',
  '#hs-web-interactives-bottom-anchor',
  '#hs-interactives-modal-overlay',
  '[id^="hs-overlay-cta-"]',
  // Shopify
  '#shopify-pc__banner',
  // Axeptio
  '#axeptio_overlay',
  // Transcend
  '#transcend-consent-manager',
  // Klaro
  '.klaro .cookie-notice',
  '.klaro .cookie-modal',
];

/**
 * Containers of widely used chat tools: the button in the corner and the
 * panel it opens. Many open by themselves and cover the top of the page.
 */
export const CHAT_WIDGET_SELECTORS: readonly string[] = [
  // Intercom
  '#intercom-container',
  '.intercom-lightweight-app',
  '.intercom-app',
  '.intercom-messenger-frame',
  '.intercom-launcher',
  '.intercom-launcher-frame',
  // Drift
  '#drift-widget',
  '#drift-frame-controller',
  '#drift-frame-chat',
  // HubSpot
  '#hubspot-messages-iframe-container',
  // Crisp
  '.crisp-client',
  // Zendesk
  'iframe#launcher',
  'iframe#webWidget',
  '[data-product="web_widget"]',
  // Qualified
  '#qualified-multimodal-host',
  '#q-messenger-frame',
  // Gorgias
  '#gorgias-chat-container',
  'iframe#chat-button',
  // Tidio
  '#tidio-chat',
  // Tawk
  '.tawk-min-container',
  // Olark
  '#olark-wrapper',
  '#hbl-live-chat-wrapper',
  // Freshchat
  '#fc_frame',
  // LiveChat
  '#chat-widget-container',
  // Front
  '#front-chat-iframe',
  '#front-chat-container',
  // Help Scout
  '#beacon-container',
  // Ada
  '#ada-button-frame',
  '#ada-chat-frame',
  // Kustomer
  '#kustomer-ui-sdk-iframe',
  // Chatwoot
  '.woot-widget-holder',
  '.woot--bubble-holder',
  // Salesforce
  '.embeddedServiceHelpButton',
  '#embedded-messaging',
  // Botpress
  '#bp-web-widget',
  // Pylon
  '#pylon-chat',
];

/**
 * Combines the built-in lists (when enabled) with the user's own selectors.
 * The one setting covers all that is laid over a page: banners, popups and
 * chat widgets.
 */
export function resolveHideSelectors(hideCookieBanners?: boolean, custom?: string[]): string[] {
  const own = (custom ?? []).map((s) => s.trim()).filter((s) => s.length > 0);
  const all = hideCookieBanners ? [...COOKIE_BANNER_SELECTORS, ...CHAT_WIDGET_SELECTORS, ...own] : own;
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
 * whoever made it: consent banners, boxes that open by themselves to ask for
 * an email address or to announce something, and chat widgets. The lists above
 * only know the widely used tools; this goes by what an element is.
 *
 * A banner is something pinned to the window that talks about cookies or
 * consent and has a button. A popup is a dialog that is open, or a pinned box
 * with a field for an email address: nobody has pressed anything, so a dialog
 * that is open opened by itself. A widget is a small frame pinned to the
 * window, which is how chat buttons are put on a page. None may hold the
 * page's main content, and only a dialog may hold navigation, so a page built
 * inside one pinned element is left alone. The dimmed sheet behind goes with
 * it, and a page that had been stopped from scrolling scrolls again.
 *
 * Many of these are built inside a shadow root to keep the page's styles off
 * them, so open shadow roots are looked into as well.
 *
 * With `keep`, it goes on looking after it returns, since some popups open
 * ten seconds in, after the last look and before the screenshot is done.
 *
 * Self-contained, with no named inner functions: it is serialised and sent to
 * the browser. It calls itself by name, which holds because it is sent as it
 * is written here.
 */
export function hideOverlaysInPage(keep?: { forMs: number; selectors: string[] }): { banners: number; popups: number; widgets: number } {
  const BANNER = /\bcookies?\b|\bconsent\b|\baccept all\b|\breject all\b|\bwe value your privacy\b|\bprivacy (?:settings|preferences|choices)\b|\bweb trackers\b/i;
  const CHAT = /\bchat\b|\bai assistant\b|\bvirtual (?:rep|assistant|agent)\b|\bask (?:\w+ ){0,3}(?:a question|anything)\b|\bhow can (?:i|we) help\b/i;
  // Not every field for an email address says so by its type
  const EMAIL = 'input[type="email"], input[autocomplete="email"], input[name*="email" i], input[id*="email" i], input[placeholder*="email" i], input[placeholder*="e-mail" i]';
  const DIALOG = 'dialog[open], [aria-modal="true"], [role="dialog"], [role="alertdialog"]';
  const MAX_SCANNED = 8000;
  const MAX_IN_SHADOW = 4000;
  const viewWidth = window.innerWidth;
  const viewHeight = window.innerHeight;
  let banners = 0;
  let popups = 0;
  let widgets = 0;
  if (!document.body) return { banners, popups, widgets };

  // Asked to keep watch: look again every half second until the time is up,
  // for what opens after this and before the screenshot is done. The listed
  // selectors are hidden on each look as well.
  if (keep && !(window as unknown as { __spinneretWatch?: boolean }).__spinneretWatch) {
    (window as unknown as { __spinneretWatch?: boolean }).__spinneretWatch = true;
    const until = Date.now() + keep.forMs;
    const timer = setInterval(() => {
      if (Date.now() > until) {
        clearInterval(timer);
        return;
      }
      for (const selector of keep.selectors) {
        try {
          for (const el of document.querySelectorAll(selector)) (el as HTMLElement).style.setProperty('display', 'none', 'important');
        } catch {
          // Not a selector this browser knows
        }
      }
      try {
        hideOverlaysInPage();
      } catch {
        // The page is going away
      }
    }, 500);
  }

  // Every element, with those inside open shadow roots after the page's own.
  // A long page is looked at only so far down, but what it keeps in shadow
  // roots is looked at wherever the root hangs: that is where banners live.
  const all: HTMLElement[] = [];
  // From the document's root, not its body: some tools hang theirs beside the body
  const roots: ParentNode[] = [document.documentElement];
  let inShadow = 0;
  for (let r = 0; r < roots.length; r++) {
    let taken = 0;
    for (const el of Array.from(roots[r].querySelectorAll<HTMLElement>('*'))) {
      if (el.shadowRoot && roots.length < 200) roots.push(el.shadowRoot);
      if (r === 0 ? taken >= MAX_SCANNED : inShadow >= MAX_IN_SHADOW) continue;
      all.push(el);
      taken++;
      if (r > 0) inShadow++;
    }
  }

  const hidden: HTMLElement[] = [];
  let unlock = false;
  for (const el of all) {
    if (!el.isConnected) continue;
    const style = getComputedStyle(el);
    const dialog = el.matches(DIALOG);
    // Pinned itself, or the one thing inside a shadow root whose host is pinned
    const root = el.getRootNode();
    const host = root instanceof ShadowRoot && el.parentNode === root ? (root.host as HTMLElement) : null;
    const pinned = style.position === 'fixed' || (host !== null && getComputedStyle(host).position === 'fixed');
    if (!pinned && !dialog) continue;
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) continue;
    // Already inside something hidden on this pass
    if (hidden.some((h) => h.contains(el))) continue;
    const rect = el.getBoundingClientRect();
    if (rect.bottom <= 0 || rect.top >= viewHeight || rect.right <= 0 || rect.left >= viewWidth) continue;

    // A frame, or a box holding nothing but one. Pinned and narrow, it is a
    // chat button or the chat it opens; in a dialog, it is a popup whose
    // words are in the frame, where they cannot be read from here.
    const frame = el.tagName === 'IFRAME' || (el.children.length === 1 && el.firstElementChild?.tagName === 'IFRAME');
    if (frame || (dialog && el.querySelector('iframe') !== null && (el.innerText ?? '').trim().length < 10)) {
      const small = rect.width >= 30 && rect.height >= 30 && rect.width <= viewWidth * 0.45;
      const boxed = dialog && rect.width >= 120 && rect.height >= 40 && rect.width <= viewWidth * 0.9;
      if ((pinned && small) || boxed) {
        el.style.setProperty('display', 'none', 'important');
        hidden.push(el);
        if (boxed) {
          popups++;
          unlock = true;
        } else widgets++;
      }
      continue;
    }

    if (rect.width < 120 || rect.height < 40) continue;
    // The page itself, built inside one pinned element
    if (el.querySelector('main, [role="main"]')) continue;
    if (!dialog && el.querySelector('nav, [role="navigation"]')) continue;
    // What is shown, so that styles and scripts written inside do not count
    const text = (el.innerText ?? el.textContent ?? '').replace(/\s+/g, ' ').trim();
    if (text.length < 10 || text.length > 3000) continue;
    if (!el.querySelector('button, a[href], [role="button"], input[type="submit"], input[type="button"]')) continue;

    const banner = BANNER.test(text);
    const popup = !banner && text.length < 1500 && (dialog || el.querySelector(EMAIL) !== null);
    // A chat that opened by itself: a narrow pinned box that says it is one
    const chat = !banner && !popup && pinned && text.length < 1500 && rect.width <= viewWidth * 0.45 && CHAT.test(text);
    if (!banner && !popup && !chat) continue;

    // A wrapper that holds nothing but this is the sheet it sits on: take that too
    let top = el;
    while (
      top.parentElement &&
      top.parentElement !== document.body &&
      top.parentElement !== document.documentElement &&
      !top.parentElement.querySelector('main, nav, [role="main"], [role="navigation"]') &&
      (top.parentElement.innerText ?? top.parentElement.textContent ?? '').replace(/\s+/g, ' ').trim().length <= text.length + 40 &&
      (getComputedStyle(top.parentElement).position === 'fixed' || top.parentElement.children.length === 1)
    ) {
      top = top.parentElement;
    }
    top.style.setProperty('display', 'none', 'important');
    hidden.push(top);
    if (dialog || (rect.width >= viewWidth * 0.9 && rect.height >= viewHeight * 0.9)) unlock = true;
    if (banner) banners++;
    else if (popup) popups++;
    else widgets++;
  }
  if (hidden.length === 0) return { banners, popups, widgets };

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

  // A dialog stops the page behind it from scrolling; let it scroll again
  if (unlock) {
    for (const el of [document.documentElement, document.body]) {
      const style = getComputedStyle(el);
      if (style.overflowY === 'hidden') el.style.setProperty('overflow-y', 'auto', 'important');
      if (el === document.body && style.position === 'fixed') el.style.setProperty('position', 'static', 'important');
    }
  }
  return { banners, popups, widgets };
}
