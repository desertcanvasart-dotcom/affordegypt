import { describe, expect, it } from "vitest";
import { confirmedDepositPayload, isRecordedDeposit } from "./deposit-event";

describe("staff-recorded deposit", () => {
  it("waits for staff to confirm the booking or record a payment", () => {
    expect(isRecordedDeposit({ bookingStatus: "pending", paymentStatus: "pending" })).toBe(false);
    expect(isRecordedDeposit({ bookingStatus: "cancelled" })).toBe(false);
    expect(isRecordedDeposit({ bookingStatus: "confirmed" })).toBe(true);
    expect(isRecordedDeposit({ paymentStatus: "paid" })).toBe(true);
  });

  it("keeps the imported purchase event and reports no unverified revenue", () => {
    const paidAt = new Date("2026-12-03T12:00:00Z");
    const payload = confirmedDepositPayload("123.456", "AE-42", paidAt);
    expect(payload.timestamp_micros).toBe(paidAt.getTime() * 1000);
    expect(payload.events[0].name).toBe("purchase");
    expect(payload.events[0].params.transaction_id).toBe("AE-42");
    expect(payload.events[0].params).not.toHaveProperty("value");
  });
});
