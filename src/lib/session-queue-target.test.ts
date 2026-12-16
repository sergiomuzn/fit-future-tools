import { test } from "node:test";
import { deepStrictEqual, strictEqual } from "node:assert";
import { sessionQueueTarget } from "./session-queue-target";

test("joining an existing propagated slot does not require saving a booking", () => {
  deepStrictEqual(sessionQueueTarget("hueco|slot-a", null, true), { clave: "hueco|slot-a" });
});

test("joining an existing group does not require saving a booking", () => {
  deepStrictEqual(sessionQueueTarget("group-a|2026-12-20|10:00:00", "", true), { clave: "group-a|2026-12-20|10:00:00" });
});

test("an existing manual session can start a queue without another Save", () => {
  deepStrictEqual(sessionQueueTarget(null, "manual-a"), { sessionId: "manual-a" });
});

test("an unsaved manual draft is not mistaken for an existing session", () => {
  strictEqual(sessionQueueTarget(null, "", true), null);
  strictEqual(sessionQueueTarget(null, "synthetic-id", true), null);
});