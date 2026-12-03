import { test } from "node:test";
import { strictEqual } from "node:assert";
import { queueOfferHasDeadline, queueOfferSecondsRemaining } from "./queue-offer-countdown";

test("an offered place retains the configured two hours from its stored deadline", () => {
  strictEqual(queueOfferSecondsRemaining("2026-12-03T21:02:00Z", Date.parse("2026-12-03T19:02:00Z")), 7200);
});
test("remaining confirmation time decreases without restarting the offer", () => {
  strictEqual(queueOfferSecondsRemaining("2026-12-03T21:02:00Z", Date.parse("2026-12-03T19:02:01Z")), 7199);
});
test("the confirmation window ends at the stored deadline and never becomes negative", () => {
  strictEqual(queueOfferSecondsRemaining("2026-12-03T21:02:00Z", Date.parse("2026-12-03T21:02:00Z")), 0);
  strictEqual(queueOfferSecondsRemaining("2026-12-03T21:02:00Z", Date.parse("2026-12-03T21:03:00Z")), 0);
});
test("an offer without expiry has no invented confirmation deadline", () => {
  strictEqual(queueOfferSecondsRemaining(null, Date.parse("2026-12-03T19:02:00Z")), null);
});
test("the first queued client without a confirmation deadline has no timer", () => {
  strictEqual(queueOfferHasDeadline(null), false);
  strictEqual(queueOfferHasDeadline(undefined), false);
  strictEqual(queueOfferHasDeadline(""), false);
});
test("an offered client with a stored confirmation deadline retains the timer", () => {
  strictEqual(queueOfferHasDeadline("2026-12-03T21:02:00Z"), true);
  strictEqual(queueOfferHasDeadline("invalid"), false);
});