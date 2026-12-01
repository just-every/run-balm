-- Preserve booking-only consent and the existing booking and delivery history.
ALTER TABLE bm_integration_hooks ADD COLUMN event_type TEXT NOT NULL DEFAULT 'appointment.booked'
 CHECK(event_type IN ('appointment.booked','payment.posted'));

-- NULL identifies the existing booking events. Recorded invoice payments already
-- have an appointment through their invoice and share the same event custody.
ALTER TABLE bm_integration_events ADD COLUMN payment_id TEXT REFERENCES bm_payments(id);
CREATE UNIQUE INDEX bm_integration_payment_event ON bm_integration_events(payment_id) WHERE payment_id IS NOT NULL;
