// The other parties a page talks to: analytics, chat, consent tools, payment
// and booking providers, and so on, read from the requests the page makes.
//
// What a page is built with (tech.ts) is read from the page itself. This is
// the other half: whatever the browser fetched from a host that is not the
// site's own. A host that is known is given its service's name and kind; one
// that is not is listed by its domain, so nothing the page called is left out.

import { hostOf, siteOf } from './hosts.js';

export type ServiceKind =
  | 'analytics'
  | 'tags'
  | 'ads'
  | 'chat'
  | 'consent'
  | 'payments'
  | 'booking'
  | 'video'
  | 'maps'
  | 'fonts'
  | 'cdn'
  | 'errors'
  | 'testing'
  | 'marketing'
  | 'forms'
  | 'auth'
  | 'social'
  | 'search'
  | 'media'
  | 'security'
  | 'hosting';

export interface ThirdParty {
  /** The service's name, when the host is a known one. */
  name?: string;
  kind?: ServiceKind;
  /** The name the hosts are registered under. */
  domain: string;
  /** Hosts the page called, at most five. */
  hosts: string[];
  requests: number;
  /** As the responses stated their size; absent ones count as nothing. */
  bytes: number;
  /** Kinds of thing fetched: script, image, xhr, font and so on. */
  types: string[];
}

type Known = [name: string, kind: ServiceKind];

/** By full host, for names whose domain serves several things. Looked up before DOMAINS. */
const HOSTS: Record<string, Known> = {
  'fonts.googleapis.com': ['Google Fonts', 'fonts'],
  'fonts.gstatic.com': ['Google Fonts', 'fonts'],
  'maps.googleapis.com': ['Google Maps', 'maps'],
  'maps.gstatic.com': ['Google Maps', 'maps'],
  'maps.google.com': ['Google Maps', 'maps'],
  'ajax.googleapis.com': ['Google Hosted Libraries', 'cdn'],
  'storage.googleapis.com': ['Google Cloud Storage', 'hosting'],
  'firebasestorage.googleapis.com': ['Firebase', 'hosting'],
  'accounts.google.com': ['Google Sign-In', 'auth'],
  'www.gstatic.com': ['Google', 'cdn'],
  'pagead2.googlesyndication.com': ['Google Ads', 'ads'],
  'js.stripe.com': ['Stripe', 'payments'],
  'm.stripe.network': ['Stripe', 'payments'],
  'connect.facebook.net': ['Meta Pixel', 'ads'],
  'www.facebook.com': ['Meta Pixel', 'ads'],
  'platform.twitter.com': ['X', 'social'],
  'static.ads-twitter.com': ['X Ads', 'ads'],
  'analytics.twitter.com': ['X Ads', 'ads'],
  'snap.licdn.com': ['LinkedIn Insight', 'ads'],
  'px.ads.linkedin.com': ['LinkedIn Insight', 'ads'],
  'challenges.cloudflare.com': ['Cloudflare Turnstile', 'security'],
  'static.cloudflareinsights.com': ['Cloudflare Web Analytics', 'analytics'],
  'cdnjs.cloudflare.com': ['cdnjs', 'cdn'],
  'player.vimeo.com': ['Vimeo', 'video'],
  'js.hs-scripts.com': ['HubSpot', 'marketing'],
  'cdn.shopify.com': ['Shopify', 'hosting'],
  'use.typekit.net': ['Adobe Fonts', 'fonts'],
  'p.typekit.net': ['Adobe Fonts', 'fonts'],
  'assets.calendly.com': ['Calendly', 'booking'],
  'api.fontshare.com': ['Fontshare', 'fonts'],
  'cdn.fontshare.com': ['Fontshare', 'fonts'],
};

/** By the name the host is registered under. */
const DOMAINS: Record<string, Known> = {
  // Analytics
  'google-analytics.com': ['Google Analytics', 'analytics'],
  'analytics.google.com': ['Google Analytics', 'analytics'],
  'plausible.io': ['Plausible', 'analytics'],
  'usefathom.com': ['Fathom', 'analytics'],
  'simpleanalyticscdn.com': ['Simple Analytics', 'analytics'],
  'posthog.com': ['PostHog', 'analytics'],
  'mixpanel.com': ['Mixpanel', 'analytics'],
  'mxpnl.com': ['Mixpanel', 'analytics'],
  'amplitude.com': ['Amplitude', 'analytics'],
  'segment.com': ['Segment', 'analytics'],
  'segment.io': ['Segment', 'analytics'],
  'heap.io': ['Heap', 'analytics'],
  'heapanalytics.com': ['Heap', 'analytics'],
  'hotjar.com': ['Hotjar', 'analytics'],
  'hotjar.io': ['Hotjar', 'analytics'],
  'clarity.ms': ['Microsoft Clarity', 'analytics'],
  'fullstory.com': ['FullStory', 'analytics'],
  'logrocket.com': ['LogRocket', 'analytics'],
  'lr-ingest.io': ['LogRocket', 'analytics'],
  'matomo.cloud': ['Matomo', 'analytics'],
  'umami.is': ['Umami', 'analytics'],
  'vercel-insights.com': ['Vercel Analytics', 'analytics'],
  'vercel-scripts.com': ['Vercel Analytics', 'analytics'],
  'pirsch.io': ['Pirsch', 'analytics'],
  'goatcounter.com': ['GoatCounter', 'analytics'],
  'chartbeat.com': ['Chartbeat', 'analytics'],
  'scorecardresearch.com': ['Comscore', 'analytics'],
  'newrelic.com': ['New Relic', 'analytics'],
  'nr-data.net': ['New Relic', 'analytics'],
  'datadoghq.com': ['Datadog', 'analytics'],
  'datadoghq-browser-agent.com': ['Datadog', 'analytics'],
  'koala.live': ['Koala', 'analytics'],
  'june.so': ['June', 'analytics'],
  'rudderstack.com': ['RudderStack', 'analytics'],
  'rudderlabs.com': ['RudderStack', 'analytics'],
  // Tag managers
  'googletagmanager.com': ['Google Tag Manager', 'tags'],
  'tealiumiq.com': ['Tealium', 'tags'],
  'adobedtm.com': ['Adobe Launch', 'tags'],
  // Ads
  'doubleclick.net': ['Google Ads', 'ads'],
  'googlesyndication.com': ['Google Ads', 'ads'],
  'googleadservices.com': ['Google Ads', 'ads'],
  'facebook.net': ['Meta Pixel', 'ads'],
  'tiktok.com': ['TikTok Pixel', 'ads'],
  'redditstatic.com': ['Reddit Pixel', 'ads'],
  'bing.com': ['Microsoft Ads', 'ads'],
  'amazon-adsystem.com': ['Amazon Ads', 'ads'],
  'adsrvr.org': ['The Trade Desk', 'ads'],
  'rlcdn.com': ['LiveRamp', 'ads'],
  't.co': ['X Ads', 'ads'],
  'reddit.com': ['Reddit Pixel', 'ads'],
  'tiktokw.us': ['TikTok Pixel', 'ads'],
  'yimg.jp': ['Yahoo Japan Ads', 'ads'],
  'yahoo.co.jp': ['Yahoo Japan Ads', 'ads'],
  'criteo.com': ['Criteo', 'ads'],
  'criteo.net': ['Criteo', 'ads'],
  'taboola.com': ['Taboola', 'ads'],
  'outbrain.com': ['Outbrain', 'ads'],
  'pinimg.com': ['Pinterest', 'social'],
  'pinterest.com': ['Pinterest Tag', 'ads'],
  'snapchat.com': ['Snap Pixel', 'ads'],
  'sc-static.net': ['Snap Pixel', 'ads'],
  'adroll.com': ['AdRoll', 'ads'],
  // Chat and support
  'intercom.io': ['Intercom', 'chat'],
  'intercomcdn.com': ['Intercom', 'chat'],
  'crisp.chat': ['Crisp', 'chat'],
  'drift.com': ['Drift', 'chat'],
  'driftt.com': ['Drift', 'chat'],
  'zendesk.com': ['Zendesk', 'chat'],
  'zdassets.com': ['Zendesk', 'chat'],
  'zopim.com': ['Zendesk', 'chat'],
  'tawk.to': ['Tawk.to', 'chat'],
  'tidio.co': ['Tidio', 'chat'],
  'tidiochat.com': ['Tidio', 'chat'],
  'livechatinc.com': ['LiveChat', 'chat'],
  'olark.com': ['Olark', 'chat'],
  'front.com': ['Front', 'chat'],
  'frontapp.com': ['Front', 'chat'],
  'helpscout.net': ['Help Scout', 'chat'],
  'freshchat.com': ['Freshchat', 'chat'],
  'gorgias.chat': ['Gorgias', 'chat'],
  'pylon.com': ['Pylon', 'chat'],
  'usepylon.com': ['Pylon', 'chat'],
  'plain.com': ['Plain', 'chat'],
  // Consent
  'cookielaw.org': ['OneTrust', 'consent'],
  'onetrust.com': ['OneTrust', 'consent'],
  'cookiebot.com': ['Cookiebot', 'consent'],
  'usercentrics.eu': ['Usercentrics', 'consent'],
  'trustarc.com': ['TrustArc', 'consent'],
  'osano.com': ['Osano', 'consent'],
  'iubenda.com': ['iubenda', 'consent'],
  'termly.io': ['Termly', 'consent'],
  'cookieyes.com': ['CookieYes', 'consent'],
  'cookie-script.com': ['Cookie-Script', 'consent'],
  'didomi.io': ['Didomi', 'consent'],
  'privacy-mgmt.com': ['Sourcepoint', 'consent'],
  'quantcast.com': ['Quantcast', 'consent'],
  'ketchcdn.com': ['Ketch', 'consent'],
  'transcend.io': ['Transcend', 'consent'],
  'transcend-cdn.com': ['Transcend', 'consent'],
  // Payments
  'stripe.com': ['Stripe', 'payments'],
  'paypal.com': ['PayPal', 'payments'],
  'paypalobjects.com': ['PayPal', 'payments'],
  'braintreegateway.com': ['Braintree', 'payments'],
  'squareup.com': ['Square', 'payments'],
  'squarecdn.com': ['Square', 'payments'],
  'klarna.com': ['Klarna', 'payments'],
  'klarnacdn.net': ['Klarna', 'payments'],
  'affirm.com': ['Affirm', 'payments'],
  'afterpay.com': ['Afterpay', 'payments'],
  'paddle.com': ['Paddle', 'payments'],
  'lemonsqueezy.com': ['Lemon Squeezy', 'payments'],
  'gumroad.com': ['Gumroad', 'payments'],
  'adyen.com': ['Adyen', 'payments'],
  'shop.app': ['Shop Pay', 'payments'],
  'chargebee.com': ['Chargebee', 'payments'],
  // Booking
  'calendly.com': ['Calendly', 'booking'],
  'cal.com': ['Cal.com', 'booking'],
  'savvycal.com': ['SavvyCal', 'booking'],
  'acuityscheduling.com': ['Acuity', 'booking'],
  'chilipiper.com': ['Chili Piper', 'booking'],
  'opentable.com': ['OpenTable', 'booking'],
  'resy.com': ['Resy', 'booking'],
  'mindbodyonline.com': ['Mindbody', 'booking'],
  'eventbrite.com': ['Eventbrite', 'booking'],
  // Video and media
  'youtube.com': ['YouTube', 'video'],
  'youtube-nocookie.com': ['YouTube', 'video'],
  'ytimg.com': ['YouTube', 'video'],
  'vimeo.com': ['Vimeo', 'video'],
  'vimeocdn.com': ['Vimeo', 'video'],
  'wistia.com': ['Wistia', 'video'],
  'wistia.net': ['Wistia', 'video'],
  'mux.com': ['Mux', 'video'],
  'loom.com': ['Loom', 'video'],
  'vidyard.com': ['Vidyard', 'video'],
  'gotolstoy.com': ['Tolstoy', 'video'],
  'jwplayer.com': ['JW Player', 'video'],
  'jwpcdn.com': ['JW Player', 'video'],
  'brightcove.com': ['Brightcove', 'video'],
  'brightcove.net': ['Brightcove', 'video'],
  'cloudinary.com': ['Cloudinary', 'media'],
  'imgix.net': ['imgix', 'media'],
  'ctfassets.net': ['Contentful', 'media'],
  'sanity.io': ['Sanity', 'media'],
  'datocms-assets.com': ['DatoCMS', 'media'],
  'prismic.io': ['Prismic', 'media'],
  'storyblok.com': ['Storyblok', 'media'],
  'unsplash.com': ['Unsplash', 'media'],
  'lottiefiles.com': ['LottieFiles', 'media'],
  'lottie.host': ['LottieFiles', 'media'],
  'spline.design': ['Spline', 'media'],
  'rive.app': ['Rive', 'media'],
  'soundcloud.com': ['SoundCloud', 'media'],
  'spotify.com': ['Spotify', 'media'],
  'scdn.co': ['Spotify', 'media'],
  // Maps
  'mapbox.com': ['Mapbox', 'maps'],
  'openstreetmap.org': ['OpenStreetMap', 'maps'],
  'maptiler.com': ['MapTiler', 'maps'],
  // Fonts
  'typekit.net': ['Adobe Fonts', 'fonts'],
  'bunny.net': ['Bunny Fonts', 'fonts'],
  'fontshare.com': ['Fontshare', 'fonts'],
  'fonts.net': ['Monotype Fonts', 'fonts'],
  'typography.com': ['Hoefler&Co', 'fonts'],
  'fontawesome.com': ['Font Awesome', 'fonts'],
  // Libraries from a public store
  'jsdelivr.net': ['jsDelivr', 'cdn'],
  'unpkg.com': ['unpkg', 'cdn'],
  'esm.sh': ['esm.sh', 'cdn'],
  'skypack.dev': ['Skypack', 'cdn'],
  'bootstrapcdn.com': ['BootstrapCDN', 'cdn'],
  'jquery.com': ['jQuery CDN', 'cdn'],
  // Errors
  'sentry.io': ['Sentry', 'errors'],
  'sentry-cdn.com': ['Sentry', 'errors'],
  'bugsnag.com': ['Bugsnag', 'errors'],
  'rollbar.com': ['Rollbar', 'errors'],
  'honeybadger.io': ['Honeybadger', 'errors'],
  // Testing and personalising
  'optimizely.com': ['Optimizely', 'testing'],
  'vwo.com': ['VWO', 'testing'],
  'visualwebsiteoptimizer.com': ['VWO', 'testing'],
  'launchdarkly.com': ['LaunchDarkly', 'testing'],
  'statsig.com': ['Statsig', 'testing'],
  'statsigapi.net': ['Statsig', 'testing'],
  'growthbook.io': ['GrowthBook', 'testing'],
  'mutinycdn.com': ['Mutiny', 'testing'],
  'intellimize.co': ['Intellimize', 'testing'],
  // Marketing and customer records
  'hubspot.com': ['HubSpot', 'marketing'],
  'hs-scripts.com': ['HubSpot', 'marketing'],
  'hs-analytics.net': ['HubSpot', 'marketing'],
  'hs-banner.com': ['HubSpot', 'marketing'],
  'hsforms.net': ['HubSpot', 'marketing'],
  'hsforms.com': ['HubSpot', 'marketing'],
  'hubapi.com': ['HubSpot', 'marketing'],
  'hsappstatic.net': ['HubSpot', 'marketing'],
  'hubspotvideo.com': ['HubSpot', 'marketing'],
  'hubspotusercontent-na1.net': ['HubSpot', 'marketing'],
  'hubspotusercontent-eu1.net': ['HubSpot', 'marketing'],
  'cdn-cookieyes.com': ['CookieYes', 'consent'],
  'usemessages.com': ['HubSpot', 'marketing'],
  'hscollectedforms.net': ['HubSpot', 'marketing'],
  'marketo.net': ['Marketo', 'marketing'],
  'marketo.com': ['Marketo', 'marketing'],
  'mktoresp.com': ['Marketo', 'marketing'],
  'pardot.com': ['Pardot', 'marketing'],
  'salesforce.com': ['Salesforce', 'marketing'],
  'klaviyo.com': ['Klaviyo', 'marketing'],
  'mailchimp.com': ['Mailchimp', 'marketing'],
  'list-manage.com': ['Mailchimp', 'marketing'],
  'chimpstatic.com': ['Mailchimp', 'marketing'],
  'convertkit.com': ['Kit', 'marketing'],
  'customer.io': ['Customer.io', 'marketing'],
  'braze.com': ['Braze', 'marketing'],
  'attentivemobile.com': ['Attentive', 'marketing'],
  'attn.tv': ['Attentive', 'marketing'],
  'clearbit.com': ['Clearbit', 'marketing'],
  'clearbitjs.com': ['Clearbit', 'marketing'],
  '6sc.co': ['6sense', 'marketing'],
  'demandbase.com': ['Demandbase', 'marketing'],
  'company-target.com': ['Demandbase', 'marketing'],
  'zi-scripts.com': ['ZoomInfo', 'marketing'],
  'rebuyengine.com': ['Rebuy', 'marketing'],
  'metricool.com': ['Metricool', 'analytics'],
  'zoominfo.com': ['ZoomInfo', 'marketing'],
  'rb2b.com': ['RB2B', 'marketing'],
  'apollo.io': ['Apollo', 'marketing'],
  'qualified.com': ['Qualified', 'marketing'],
  'yotpo.com': ['Yotpo', 'marketing'],
  'trustpilot.com': ['Trustpilot', 'marketing'],
  'beehiiv.com': ['beehiiv', 'marketing'],
  'substack.com': ['Substack', 'marketing'],
  // Forms
  'typeform.com': ['Typeform', 'forms'],
  'tally.so': ['Tally', 'forms'],
  'jotform.com': ['Jotform', 'forms'],
  'formspree.io': ['Formspree', 'forms'],
  'airtable.com': ['Airtable', 'forms'],
  // Signing in
  'clerk.com': ['Clerk', 'auth'],
  'clerk.dev': ['Clerk', 'auth'],
  'clerk.accounts.dev': ['Clerk', 'auth'],
  'auth0.com': ['Auth0', 'auth'],
  'okta.com': ['Okta', 'auth'],
  // Social
  'twitter.com': ['X', 'social'],
  'x.com': ['X', 'social'],
  'twimg.com': ['X', 'social'],
  'instagram.com': ['Instagram', 'social'],
  'cdninstagram.com': ['Instagram', 'social'],
  'linkedin.com': ['LinkedIn', 'social'],
  'licdn.com': ['LinkedIn', 'social'],
  'facebook.com': ['Facebook', 'social'],
  'fbcdn.net': ['Facebook', 'social'],
  'github.com': ['GitHub', 'social'],
  'githubusercontent.com': ['GitHub', 'social'],
  'discord.com': ['Discord', 'social'],
  'addthis.com': ['AddThis', 'social'],
  'sharethis.com': ['ShareThis', 'social'],
  'disqus.com': ['Disqus', 'social'],
  'gravatar.com': ['Gravatar', 'social'],
  // Search
  'algolia.net': ['Algolia', 'search'],
  'algolianet.com': ['Algolia', 'search'],
  'algolia.io': ['Algolia', 'search'],
  // Security
  'recaptcha.net': ['reCAPTCHA', 'security'],
  'hcaptcha.com': ['hCaptcha', 'security'],
  'arkoselabs.com': ['Arkose Labs', 'security'],
  'datadome.co': ['DataDome', 'security'],
  'perimeterx.net': ['HUMAN', 'security'],
  // Hosting of the site's own files on another name
  'shopifycdn.com': ['Shopify', 'hosting'],
  'shopify.com': ['Shopify', 'hosting'],
  'shopifysvc.com': ['Shopify', 'hosting'],
  'website-files.com': ['Webflow', 'hosting'],
  'webflow.com': ['Webflow', 'hosting'],
  'framerusercontent.com': ['Framer', 'hosting'],
  'framer.com': ['Framer', 'hosting'],
  'squarespace-cdn.com': ['Squarespace', 'hosting'],
  'squarespace.com': ['Squarespace', 'hosting'],
  'wixstatic.com': ['Wix', 'hosting'],
  'parastorage.com': ['Wix', 'hosting'],
  'wp.com': ['WordPress.com', 'hosting'],
  'supabase.co': ['Supabase', 'hosting'],
  'vercel.com': ['Vercel', 'hosting'],
  'cloudfront.net': ['Amazon CloudFront', 'hosting'],
  'amazonaws.com': ['Amazon Web Services', 'hosting'],
  'azureedge.net': ['Azure CDN', 'hosting'],
  'b-cdn.net': ['Bunny CDN', 'hosting'],
  'fastly.net': ['Fastly', 'hosting'],
  'akamaihd.net': ['Akamai', 'hosting'],
  'akamaized.net': ['Akamai', 'hosting'],
};

/** The service a host belongs to, when it is a known one. */
export function knownService(host: string): { name: string; kind: ServiceKind } | null {
  const name = host.toLowerCase();
  let known: Known | undefined = HOSTS[name];
  // The longest ending first: "clerk.accounts.dev" before "accounts.dev"
  const labels = name.split('.');
  for (let i = 0; !known && i < labels.length - 1; i++) known = DOMAINS[labels.slice(i).join('.')];
  return known ? { name: known[0], kind: known[1] } : null;
}

/** A page that reports its responses. */
export interface ServiceObservablePage {
  on?: (event: string, handler: (arg: any) => void) => unknown;
}

const MAX_PARTIES = 60;

/**
 * Starts noting what the page fetches. Call before navigating. The function
 * returned takes the page's address as it ended up, and gives back every
 * other party the page called, known services first and then by requests.
 */
export function watchServices(page: ServiceObservablePage): (pageUrl: string) => ThirdParty[] {
  const seen: { host: string; type: string; bytes: number }[] = [];
  if (page.on) {
    page.on('response', (res) => {
      try {
        if (seen.length >= 5000) return;
        const request = res?.request?.();
        const host = hostOf(String(res?.url?.() ?? ''));
        if (!host) return;
        const length = Number(res?.headers?.()?.['content-length']);
        seen.push({ host, type: String(request?.resourceType?.() ?? 'other'), bytes: Number.isFinite(length) && length > 0 ? length : 0 });
      } catch {
        // A response that cannot be inspected is skipped
      }
    });
  }

  return (pageUrl) => {
    const own = siteOf(hostOf(pageUrl));
    // A site's own files often sit under a second name of its own: stripe.com's on stripecdn.com
    // Only with an ending such names have: "shop.com" does not own "shopify.com"
    const brand = own.split('.')[0].replace(/[^a-z0-9-]/g, '');
    const ownOther = new RegExp(`^${brand}-?(cdn|assets?|static|img|images|media|usercontent|content|files|data|svc|api|edge|cache)?$`);
    const parties = new Map<string, ThirdParty & { hostSet: Set<string>; typeSet: Set<string> }>();
    for (const { host, type, bytes } of seen) {
      const domain = siteOf(host);
      if (!own || domain === own) continue;
      if (brand.length >= 4 && ownOther.test(domain.split('.')[0])) continue;
      const known = knownService(host);
      const key = known?.name ?? domain;
      let party = parties.get(key);
      if (!party) {
        party = { ...(known ?? {}), domain, hosts: [], requests: 0, bytes: 0, types: [], hostSet: new Set(), typeSet: new Set() };
        parties.set(key, party);
      }
      party.requests++;
      party.bytes += bytes;
      party.hostSet.add(host);
      party.typeSet.add(type);
    }
    return [...parties.values()]
      .sort((a, b) => Number(Boolean(b.name)) - Number(Boolean(a.name)) || b.requests - a.requests || a.domain.localeCompare(b.domain))
      .slice(0, MAX_PARTIES)
      .map(({ hostSet, typeSet, ...party }) => ({ ...party, hosts: [...hostSet].sort().slice(0, 5), types: [...typeSet].sort() }));
  };
}
