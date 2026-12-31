// Saved times → the real moment. The server sends every saved time marked as UTC ("…Z"), whichever clock wrote it.
// Times the app saves in UTC (a ticket's due date, checklist steps, invoice requests) need no change: use new Date().

const IST = 5.5 * 60 * 60 * 1000;
// The database clock ran on UTC until 21 Dec 2026 and on India time after that
const INDIA_CLOCK_FROM = Date.parse('2026-12-22T00:00:00Z');

/** A time saved as India time: device purchase, expiry and renewal, an invoice's due date. */
export const indiaTime = (value) => new Date(value ? new Date(value).getTime() - IST : NaN);

/** A time the database fills in itself: created_at, started_at, allocated_at. */
export const dbTime = (value) => (value && new Date(value).getTime() < INDIA_CLOCK_FROM ? new Date(value) : indiaTime(value));
