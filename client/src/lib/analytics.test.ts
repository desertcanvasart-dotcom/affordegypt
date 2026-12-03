import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  bookingAnalyticsHeaders,
  classifyContactLink,
  isAdminPath,
  trackBookingRequest,
} from "./analytics";

describe("booking conversion tracking", () => {
  const gtag = vi.fn();
  const data = new Map<string, string>();
  const booking = { bookingReference: "AE-1", totalAmount: "5050", currency: "EGP" };

  beforeEach(() => {
    gtag.mockClear();
    data.clear();
    vi.stubGlobal("window", { gtag, location: { pathname: "/" } });
    vi.stubGlobal("document", { cookie: "other=value; _ga=GA1.1.123456.1234567890" });
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => data.get(key),
      setItem: (key: string, value: string) => data.set(key, value),
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  it("counts the successful request once and keeps the imported Ads lead event", () => {
    trackBookingRequest(booking, "quote_builder");
    trackBookingRequest(booking, "quote_builder");
    expect(gtag.mock.calls.map(args => args[1])).toEqual(["booking_request", "qualify_lead"]);
    expect(gtag.mock.calls[1][2]).toEqual({ event_category: "quote_builder", value: 5050, currency: "EGP" });
  });

  it("records neither a request nor a lead from an admin page", () => {
    window.location.pathname = "/admin/service-catalog";
    trackBookingRequest(booking, "quote_builder");
    expect(gtag).not.toHaveBeenCalled();
    expect(isAdminPath("/administrator-guide")).toBe(false);
  });

  it("includes the GA client ID only with analytics consent and a valid GA cookie", () => {
    expect(bookingAnalyticsHeaders()).toEqual({});
    data.set("ae:cookie-consent", "granted");
    expect(bookingAnalyticsHeaders()).toEqual({ "X-Booking-Analytics-Client": "123456.1234567890" });
    document.cookie = "_ga=invalid";
    expect(bookingAnalyticsHeaders()).toEqual({});
  });
});

describe("classifyContactLink", () => {
  it("classifies WhatsApp links and strips the prefilled text", () => {
    expect(classifyContactLink("https://wa.me/201100765283?text=Quote%20AE-9")).toEqual({
      event: "whatsapp_click",
      linkUrl: "https://wa.me/201100765283",
    });
    expect(classifyContactLink("https://api.whatsapp.com/send?phone=20110")?.event).toBe("whatsapp_click");
    expect(classifyContactLink("whatsapp://send?phone=20110")?.event).toBe("whatsapp_click");
  });

  it("classifies email and phone links", () => {
    expect(classifyContactLink("mailto:info@affordegypt.com?subject=Hi")).toEqual({
      event: "email_click",
      linkUrl: "mailto:info@affordegypt.com",
    });
    expect(classifyContactLink("tel:+201100765283")?.event).toBe("phone_click");
  });

  it("ignores everything else", () => {
    expect(classifyContactLink("/destinations")).toBeNull();
    expect(classifyContactLink("https://www.whatsapp.com/")).toBeNull();
    expect(classifyContactLink("https://affordegypt.com/book")).toBeNull();
    expect(classifyContactLink("")).toBeNull();
  });
});
