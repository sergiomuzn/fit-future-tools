import { describe, test } from "node:test";
import { strictEqual } from "node:assert";
import { noteOnlySessionPending } from "./note-only-session";

describe("note-only sessions are pending", () => {
  test("a shared note without reserved clients activates pending", () => {
    strictEqual(noteOnlySessionPending("Reunión", [null, null], []), true);
  });
  test("a registered reserved client prevents automatic activation", () => {
    strictEqual(noteOnlySessionPending("Reunión", [null, "client"], []), false);
  });
  test("an unregistered reserved name also prevents automatic activation", () => {
    strictEqual(noteOnlySessionPending("Reunión", [null], ["Invitado"]), false);
  });
  test("empty notes do not activate pending", () => {
    for (const note of [null, undefined, "", "  "]) strictEqual(noteOnlySessionPending(note, [], []), false);
  });
});