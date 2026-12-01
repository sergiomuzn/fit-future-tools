import { test } from "node:test";
import { deepStrictEqual, strictEqual } from "node:assert";
import { sessionNotePresentation, sessionProtagonistPresentation, sessionSharedNote } from "./session-note-presentation";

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

const ana = { id: "ana", client_id: "Ana", estado: "cancelada", incidencia: "Cancela por dolor en el brazo" };
test("cancelled-only protagonists expose their cancellation incidence", () => {
  const result = sessionProtagonistPresentation([ana]);
  strictEqual(result.kind, "cancelados");
  strictEqual(result.nota, "Cancela por dolor en el brazo");
});
test("reserved clients hide cancellation incidences even without their own note", () => {
  const ilenia = { id: "ilenia", client_id: "Ilenia", estado: "reservada", incidencia: null };
  const result = sessionProtagonistPresentation([ana, ilenia]);
  strictEqual(result.kind, "reservados");
  strictEqual(result.nota, null);
  deepStrictEqual(result.protagonists, [ilenia]);
});
test("queue clients hide cancellation incidences when there are no reservations", () => {
  const queue = { id: "queue", client_id: "Queue", estado: "reservada", booking_tipo: "cola", incidencia: "Nota de cola" };
  const result = sessionProtagonistPresentation([ana, queue]);
  strictEqual(result.kind, "cola");
  strictEqual(result.nota, "Nota de cola");
});
test("external queue counts suppress cancellation notes without inventing queue notes", () => {
  strictEqual(sessionProtagonistPresentation([ana], 1).nota, null);
  strictEqual(sessionProtagonistPresentation([ana], 1).kind, "cola");
});
test("reservations take precedence over queue notes", () => {
  const reserved = { id: "reserved", client_id: "Reserved", estado: "reservada", incidencia: "Nota reservada" };
  const queue = { id: "queue", client_id: "Queue", estado: "reservada", __cola: true, incidencia: "Nota cola" };
  strictEqual(sessionProtagonistPresentation([ana, queue, reserved], 1).nota, "Nota reservada");
});
test("every cancelled protagonist keeps their incidence; empty active rows are not protagonists", () => {
  const second = { ...ana, id: "second", client_id: "Second", incidencia: "Segundo motivo" };
  const empty = { id: "empty", client_id: null, estado: "reservada", incidencia: null };
  strictEqual(sessionProtagonistPresentation([ana, second, empty]).nota, "Cancela por dolor en el brazo\nSegundo motivo");
});

test("a reserved-tab note without clients outranks Marta's cancellation without becoming a client", () => {
  const note = { id: "note", client_id: null, estado: "reservada", incidencia: "Preparar material" };
  const result = sessionProtagonistPresentation([ana, note]);
  strictEqual(result.kind, "reservados");
  strictEqual(result.noteOnlyReserved, true);
  strictEqual(result.nota, "Preparar material");
  deepStrictEqual(result.protagonists, []);
  strictEqual(result.cancelled[0]?.incidencia, "Cancela por dolor en el brazo");
});