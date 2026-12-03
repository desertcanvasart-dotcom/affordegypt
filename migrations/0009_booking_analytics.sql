-- Private attribution for deposits recorded by staff. Booking and quote
-- responses never expose this table or its client ID.
CREATE TABLE IF NOT EXISTS booking_analytics (
  booking_id integer PRIMARY KEY REFERENCES bookings(id) ON DELETE CASCADE,
  client_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  paid_at timestamptz,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz
);
