import { test } from "node:test";
import { strictEqual } from "node:assert";
import { sessionInitialTab } from "./session-initial-tab";
import { reservedSessionPlaces } from "@/lib/session-places";

test("no reserved clients and one waiting client opens the queue", () => {
  strictEqual(sessionInitialTab(0, 1, false), "cola");
});
test("multiple waiting clients still open the queue", () => {
  strictEqual(sessionInitialTab(0, 2, false), "cola");
});
test("a pending queue offer is not a reserved client", () => {
  const reserved = reservedSessionPlaces([{ client_id: "preview", booking_tipo: "cola", __cola: true }]);
  strictEqual(sessionInitialTab(reserved, 1, false), "cola");
});
test("queue takes precedence over cancelled clients", () => {
  strictEqual(sessionInitialTab(0, 1, true), "cola");
});
test("reserved clients retain the reserved tab even with a queue", () => {
  strictEqual(sessionInitialTab(1, 2, false), "reservados");
});
test("empty sessions retain the reserved tab", () => {
  strictEqual(sessionInitialTab(0, 0, false), "reservados");
});
test("cancelled-only sessions retain the cancelled tab", () => {
  strictEqual(sessionInitialTab(0, 0, true), "cancelados");
});