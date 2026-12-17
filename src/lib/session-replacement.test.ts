import { test } from "node:test";
import { strictEqual } from "node:assert";
import { sessionReplacementId } from "./session-replacement";

test("adding Sergio to Marta's reserved note retains Marta's cancellation link", () => {
  const note = { id: "nota", reemplaza_session_id: "marta" };
  strictEqual(sessionReplacementId(note, [note], note), "marta");
});
test("a new reservation in Marta's cancelled session links to Marta", () => {
  strictEqual(sessionReplacementId({ id: "marta", estado: "cancelada" }, [{ id: "marta", estado: "cancelada" }]), "marta");
});
test("reusing a note preserves its exact cancellation rather than another cancelled row", () => {
  strictEqual(sessionReplacementId({}, [{ id: "otra", estado: "cancelada" }], { reemplaza_session_id: "marta" }), "marta");
});
test("propagated reservations keep slot identity without a manual replacement", () => {
  strictEqual(sessionReplacementId({ slot_instance_id: "hueco", reemplaza_session_id: "marta" }, []), null);
});
test("adding a client to a session with two chained cancellations links to the latest one", () => {
  const first = { id: "preview", estado: "cancelada" };
  const latest = { id: "sergio", estado: "cancelada", reemplaza_session_id: "preview" };
  strictEqual(sessionReplacementId(latest, [first, latest]), "sergio");
  strictEqual(sessionReplacementId({}, [first, latest]), "sergio");
});
