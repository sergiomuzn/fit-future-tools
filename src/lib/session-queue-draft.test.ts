import { test } from "node:test";
import { deepStrictEqual, strictEqual } from "node:assert";
import { addQueueDraftClient, queueSavedSessionId } from "./session-queue-draft";

test("clients can be selected without a saved session and retain selection order", () => {
  const first = addQueueDraftClient([], { id: "a", nombre: "Ana" });
  deepStrictEqual(addQueueDraftClient(first, { id: "b", nombre: "Bea" }), [{ id: "a", nombre: "Ana" }, { id: "b", nombre: "Bea" }]);
});
test("selecting the same client twice does not duplicate the queue draft", () => {
  const row = { id: "a", nombre: "Ana" };
  deepStrictEqual(addQueueDraftClient([row], row), [row]);
});
test("queue selection belongs to the saved current occurrence only", () => {
  strictEqual(queueSavedSessionId([{ id: "future", fecha: "2026-12-23" }, { id: "current", fecha: "2026-12-16" }], "2026-12-16"), "current");
  strictEqual(queueSavedSessionId([], "2026-12-16"), null);
});