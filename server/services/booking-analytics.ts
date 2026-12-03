import { readFile } from "node:fs/promises";
import { and, eq, isNull, sql } from "drizzle-orm";
import { bookingAnalytics, bookings } from "@shared/schema";
import { db } from "../db";
import { confirmedDepositPayload, isRecordedDeposit } from "./deposit-event";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

let ready = false;

function configuration() {
  const measurementId = process.env.GA4_MEASUREMENT_ID?.trim();
  const apiSecret = process.env.GA4_API_SECRET?.trim();
  return measurementId && apiSecret ? { measurementId, apiSecret } : null;
}

export async function rememberBookingAnalytics(bookingId: number, clientId?: string) {
  if (!ready || !clientId || !/^\d{1,20}\.\d{1,20}$/.test(clientId)) return;
  try {
    await db.insert(bookingAnalytics).values({ bookingId, clientId }).onConflictDoNothing();
  } catch {
    // Attribution must never stop a booking request from reaching the team.
    console.error("[booking analytics] could not store attribution");
  }
}

export async function revokeBookingAnalytics(clientId?: string) {
  if (!ready || !clientId || !/^\d{1,20}\.\d{1,20}$/.test(clientId)) return;
  await db.delete(bookingAnalytics).where(eq(bookingAnalytics.clientId, clientId));
}

export async function recordConfirmedDeposit(
  tx: Transaction,
  bookingId: number,
  change: { bookingStatus?: string; paymentStatus?: string },
) {
  if (!ready || !isRecordedDeposit(change)) return;
  await tx.update(bookingAnalytics)
    .set({ paidAt: new Date() })
    .where(and(eq(bookingAnalytics.bookingId, bookingId), isNull(bookingAnalytics.paidAt)));
}

export async function startBookingAnalytics() {
  const config = configuration();
  if (!config) return;

  try {
    const migration = await readFile("migrations/0009_booking_analytics.sql", "utf8");
    await db.transaction(async tx => {
      await tx.execute(sql`select pg_advisory_xact_lock(784331, 1)`);
      await tx.execute(sql.raw(migration));
    });
    ready = true;
  } catch {
    console.error("[booking analytics] could not initialize deposit tracking");
    return;
  }

  const endpoint = new URL("https://www.google-analytics.com/mp/collect");
  endpoint.searchParams.set("measurement_id", config.measurementId);
  endpoint.searchParams.set("api_secret", config.apiSecret);

  const sendNext = async () => {
    await db.delete(bookingAnalytics).where(sql`
      ${bookingAnalytics.clientId} IS NOT NULL AND
      (COALESCE(${bookingAnalytics.paidAt}, ${bookingAnalytics.createdAt}) <
        now() - CASE WHEN ${bookingAnalytics.paidAt} IS NULL THEN interval '90 days' ELSE interval '3 days' END)
    `);

    for (let i = 0; i < 10; i++) {
      const found = await db.transaction(async tx => {
        const [row] = await tx
          .select({
            bookingId: bookingAnalytics.bookingId,
            clientId: bookingAnalytics.clientId,
            paidAt: bookingAnalytics.paidAt,
            reference: bookings.bookingReference,
          })
          .from(bookingAnalytics)
          .innerJoin(bookings, eq(bookings.id, bookingAnalytics.bookingId))
          .where(sql`
            ${bookingAnalytics.clientId} IS NOT NULL AND ${bookingAnalytics.paidAt} IS NOT NULL AND
            ${bookingAnalytics.nextAttemptAt} <= now() AND
            (${bookings.bookingStatus} IN ('confirmed', 'in_progress', 'completed') OR ${bookings.paymentStatus} = 'paid') AND
            ${bookings.bookingStatus} IS DISTINCT FROM 'cancelled' AND
            ${bookings.paymentStatus} IS DISTINCT FROM 'refunded' AND
            ${bookings.paymentStatus} IS DISTINCT FROM 'failed'
          `)
          .orderBy(bookingAnalytics.nextAttemptAt)
          .limit(1)
          .for("update", { of: bookingAnalytics, skipLocked: true });
        if (!row?.clientId || !row.paidAt) return false;

        let accepted = false;
        try {
          const response = await fetch(endpoint, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(confirmedDepositPayload(row.clientId, row.reference, row.paidAt)),
            signal: AbortSignal.timeout(5000),
          });
          accepted = response.ok;
        } catch {
          // Keep the row for the next attempt; never log credentials or client IDs.
        }
        if (!accepted) console.warn("[booking analytics] deposit event will retry");
        await tx.update(bookingAnalytics)
          .set(accepted
            ? { sentAt: new Date(), clientId: null }
            : { nextAttemptAt: new Date(Date.now() + 15 * 60_000) })
          .where(eq(bookingAnalytics.bookingId, row.bookingId));
        return true;
      });
      if (!found) break;
    }
  };

  let sending = false;
  const tick = async () => {
    if (sending) return;
    sending = true;
    try {
      await sendNext();
    } catch {
      console.error("[booking analytics] deposit queue could not be processed");
    } finally {
      sending = false;
    }
  };

  void tick();
  setInterval(() => void tick(), 60_000).unref();
}
