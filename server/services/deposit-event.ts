/** These are the existing staff actions used to record a cleared deposit. */
export function isRecordedDeposit(change: { bookingStatus?: string; paymentStatus?: string }) {
  return change.bookingStatus === "confirmed" || change.paymentStatus === "paid";
}

export function confirmedDepositPayload(clientId: string, bookingReference: string, paidAt: Date) {
  return {
    client_id: clientId,
    timestamp_micros: paidAt.getTime() * 1000,
    consent: { ad_user_data: "DENIED", ad_personalization: "DENIED" },
    events: [{
      // Google Ads already imports purchase. The payment record has no
      // cleared amount, so report the milestone without booking value.
      name: "purchase",
      params: {
        transaction_id: bookingReference,
        items: [{ item_id: "affordegypt_deposit", item_name: "Booking deposit" }],
      },
    }],
  };
}
