import { test } from "node:test";
import { strictEqual } from "node:assert";
import { onlineCancellationTime } from "./online-cancellation-time";
import { onlineCancellationFields } from "./cancelacion-antelacion";

test("online cancellation records its exact moment with and without charge", () => {
  for (const noCharge of [true, false]) {
    strictEqual(onlineCancellationFields(noCharge, "2026-12-09T19:52:00.000Z").cancelada_online_at, "2026-12-09T19:52:00.000Z");
  }
});
test("cancellation day and hour use Madrid time without seconds", () => {
  strictEqual(onlineCancellationTime("2026-12-09T19:52:37.000Z"), "09/12/26 a las 20:52");
  strictEqual(onlineCancellationTime("2026-12-09T23:30:00.000Z"), "10/12/26 a las 00:30");
  strictEqual(onlineCancellationTime("2026-07-09T22:30:00.000Z"), "10/07/26 a las 00:30");
});
test("historical and manual cancellations without a timestamp do not invent a date", () => {
  strictEqual(onlineCancellationTime(null), null);
  strictEqual(onlineCancellationTime(undefined), null);
  strictEqual(onlineCancellationTime("invalid"), null);
});