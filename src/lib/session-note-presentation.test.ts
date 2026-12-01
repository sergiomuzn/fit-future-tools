import { test } from "node:test";
import { strictEqual } from "node:assert";
import { sessionNotePresentation, sessionSharedNote } from "./session-note-presentation";

test("Marta's cancellation incidence is not a reserved-session note", () => {
  const row = { id: "marta", estado: "cancelada", incidencia: "Avisó de su cancelación" };
  const result = sessionNotePresentation([row]);
  strictEqual(result.nota, null);
  strictEqual(result.active.length, 0);
  strictEqual(result.cancelled[0]?.incidencia, "Avisó de su cancelación");
});
test("mixed sessions keep common notes separate from each cancellation", () => {
  const result = sessionNotePresentation([
    { id: "active", estado: "realizada", incidencia: "Nota de los reservados" },
    { id: "cancelled", estado: "cancelada", incidencia: "Motivo individual" },
  ]);
  strictEqual(result.nota, "Nota de los reservados");
  strictEqual(result.cancelled[0]?.incidencia, "Motivo individual");
});
test("adding a client to a cancelled session never copies the cancellation incidence", () => {
  strictEqual(sessionSharedNote({ estado: "cancelada", incidencia: "Motivo individual" }), null);
  strictEqual(sessionSharedNote({ estado: "reservada", incidencia: "Nota común" }), "Nota común");
});