import { analyticsClientId, BOOKING_ANALYTICS_HEADER, readConsent } from "./consent";
import { isPrerendering } from "./prerender";

// Define the gtag function globally
declare global {
  interface Window {
    dataLayer: any[];
    gtag: (...args: any[]) => void;
  }
}

/**
 * Property IDs for the live AffordEgypt account.
 *
 * These are NOT secrets. GA4 measurement IDs and Google Ads conversion IDs are
 * public by design — they ship in the page source of every site that uses them,
 * and `client/index.html` has hardcoded G-MWY0T7465M and GTM-WJ597P5W in the
 * document head since launch.
 *
 * They live here as defaults because the previous arrangement — index.html
 * hardcoding the GA ID while this module read `import.meta.env` — meant the two
 * could disagree, and in production they did: the env vars were never set in the
 * build environment, so this module silently disabled itself on every deploy
 * while index.html kept reporting pageviews. VITE_* values are inlined into the
 * public bundle at build time regardless, so sourcing them from env bought no
 * secrecy — only a way to forget them.
 *
 * The env vars still win when present, so a staging build can point elsewhere.
 */
const GA_MEASUREMENT_ID = import.meta.env.VITE_GA_MEASUREMENT_ID || 'G-MWY0T7465M';
const GOOGLE_ADS_ID = import.meta.env.VITE_GOOGLE_ADS_ID || 'AW-17431672142';

export function isAdminPath(path: string): boolean {
  return /^\/admin(?:\/|$)/i.test(path);
}

function canTrack(): boolean {
  return typeof window !== "undefined" && typeof window.gtag === "function" &&
    !isAdminPath(window.location.pathname) && !isPrerendering();
}

/** Only a visitor who granted analytics consent can be matched to a later deposit. */
export function bookingAnalyticsHeaders(): Record<string, string> {
  if (!canTrack() || readConsent() !== "granted") return {};
  const clientId = analyticsClientId();
  return clientId ? { [BOOKING_ANALYTICS_HEADER]: clientId } : {};
}

// Initialize Google Analytics and Google Ads
export const initGA = () => {
  if (!canTrack()) return;
  const googleAdsId = GOOGLE_ADS_ID;

  // Google Analytics is now loaded directly in HTML head, so we just need to handle Google Ads
  if (!googleAdsId) {
    console.warn('Missing Google Ads tracking ID: VITE_GOOGLE_ADS_ID');
    return;
  }

  // Initialize dataLayer if not already done
  window.dataLayer = window.dataLayer || [];
  function gtag(...args: any[]) { window.dataLayer.push(args); }
  
  // Add gtag function to window if not already available
  if (!(window as any).gtag) {
    (window as any).gtag = gtag;
  }

  // Configure Google Ads. gtag queues commands until the library loads, so the
  // config can be pushed straight away instead of waiting for onload.
  (window as any).gtag('config', googleAdsId);

  // Load the Ads library only once. The prerender snapshot (Puppeteer) already
  // serialises the <script> this function injected while it rendered, so on a
  // real visit the tag is usually in the HTML before React mounts; appending a
  // second copy loaded gtag.js twice.
  const src = `https://www.googletagmanager.com/gtag/js?id=${googleAdsId}`;
  if (!document.querySelector(`script[src="${src}"]`)) {
    const adsScript = document.createElement('script');
    adsScript.async = true;
    adsScript.src = src;
    document.head.appendChild(adsScript);
  }

  initContactLinkTracking();
};

/**
 * Contact-link conversions: WhatsApp, email and phone.
 *
 * GA's enhanced measurement only records these as a generic outbound `click`,
 * which cannot be marked as a key event on its own. One delegated listener
 * (capture phase, so it runs before handlers that navigate away) covers every
 * link on every page, including ones added later, without touching each
 * component. Event names are stable join keys if they are ever imported into
 * Google Ads; do not rename them.
 */
export type ContactLinkEvent = 'whatsapp_click' | 'email_click' | 'phone_click';

export function classifyContactLink(
  href: string,
): { event: ContactLinkEvent; linkUrl: string } | null {
  const raw = href.trim();
  const lower = raw.toLowerCase();
  if (lower.startsWith('mailto:')) return { event: 'email_click', linkUrl: raw.split('?')[0] };
  if (lower.startsWith('tel:')) return { event: 'phone_click', linkUrl: raw };
  if (lower.startsWith('whatsapp:')) return { event: 'whatsapp_click', linkUrl: 'whatsapp:' };
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  if (
    host === 'wa.me' ||
    host === 'api.whatsapp.com' ||
    host === 'web.whatsapp.com' ||
    (host === 'www.whatsapp.com' && url.pathname.startsWith('/send'))
  ) {
    // Drop ?text= — the prefilled message can carry quote details.
    return { event: 'whatsapp_click', linkUrl: `${url.protocol}//${url.host}${url.pathname}` };
  }
  return null;
}

let contactTrackingInstalled = false;

export function initContactLinkTracking(): void {
  if (contactTrackingInstalled || typeof document === 'undefined') return;
  contactTrackingInstalled = true;
  document.addEventListener(
    'click',
    (e) => {
      const target = e.target as Element | null;
      const a = target?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!a) return;
      const hit = classifyContactLink(a.getAttribute('href') ?? '');
      if (!hit || !canTrack()) return;
      window.gtag('event', hit.event, {
        link_url: hit.linkUrl,
        link_text: (a.textContent ?? '').trim().slice(0, 100) || undefined,
        page_path: window.location.pathname,
      });
    },
    true,
  );
}

// Track page views - useful for single-page applications
export const trackPageView = (url: string) => {
  if (!canTrack()) return;
  
  const measurementId = GA_MEASUREMENT_ID;
  const googleAdsId = GOOGLE_ADS_ID;

  // Track page view for Google Analytics
  if (measurementId) {
    window.gtag('config', measurementId, {
      page_path: url
    });
  }
  
  // Track page view for Google Ads
  if (googleAdsId) {
    window.gtag('config', googleAdsId, {
      page_path: url
    });
  }
};

// Track events
export const trackEvent = (
  action: string, 
  category?: string, 
  label?: string, 
  value?: number
) => {
  if (!canTrack()) return;
  
  window.gtag('event', action, {
    event_category: category,
    event_label: label,
    value: value,
  });
};

/** All booking entry points call this only after a successful server response. */
export function trackBookingRequest(
  booking: { bookingReference?: string; totalAmount?: string | number; currency?: string },
  source: "quote_builder" | "saved_quote" | "package" | "transfer",
): void {
  if (!booking.bookingReference || !canTrack()) return;
  const marker = `booking_request_sent:${booking.bookingReference}`;
  try {
    if (localStorage.getItem(marker)) return;
  } catch {
    // Storage restrictions should not suppress the request event.
  }

  trackEvent("booking_request", source);
  // Google Ads already imports qualify_lead. Keep the name, and record it
  // once the traveler submits their details instead of on a quote page view.
  const value = Number(booking.totalAmount);
  window.gtag("event", "qualify_lead", {
    event_category: source,
    ...(Number.isFinite(value) && value > 0 ? { value, currency: booking.currency ?? "EGP" } : {}),
  });
  try {
    localStorage.setItem(marker, "1");
  } catch {
    // Requests still work with storage disabled.
  }
}
