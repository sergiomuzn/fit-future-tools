import { test } from "node:test";
import { strictEqual } from "node:assert";
import { needsReservedNoteRow, newCancellationIncidence } from "./reserved-session-note";

test("Marta's cancellation needs a separate carrier for a reserved-tab note", () => {
  strictEqual(needsReservedNoteRow([{ estado: "cancelada", client_id: "Marta" }], "Nota de Reservados"), true);
});
test("an existing empty active row stores the reserved note without duplicating the session", () => {
  strictEqual(needsReservedNoteRow([{ estado: "cancelada" }, { estado: "reservada", client_id: null }], "Nota"), false);
});
test("a blank reserved note never creates a carrier", () => {
  strictEqual(needsReservedNoteRow([{ estado: "cancelada" }], "  "), false);
});
test("queue clients do not own a reserved-tab note", () => {
  strictEqual(needsReservedNoteRow([{ estado: "cancelada" }, { estado: "reservada", booking_tipo: "cola" }], "Nota"), true);
});
test("new cancellation incidences contain only the individual cancellation note", () => {
  strictEqual(newCancellationIncidence("Motivo de Marta"), "Motivo de Marta");
  strictEqual(newCancellationIncidence(""), null);
});