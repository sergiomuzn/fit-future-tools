import { test } from "node:test";
import { deepStrictEqual } from "node:assert";
import { agendaPresentationMembers, agendaQueuePresentationMembers, sessionEditorMembers } from "./agenda-presentation-members";
import { sessionCancelledBadgeCount } from "./session-cancelled-count";
import { reservedSessionPlaces } from "./session-places";
import { sessionProtagonistPresentation } from "./session-note-presentation";

test("Ilenia's explicit replacement retains Ana's cancellation and a badge of one", () => {
  const ana = { id: "ana", client_id: "Ana Gilabert", estado: "cancelada" };
  const ilenia = { id: "ilenia", client_id: "Ilenia Gympass", estado: "reservada", reemplaza_session_id: "ana" };
  const independent = { id: "raquel", client_id: "Raquel Cogolludo", estado: "cancelada" };
  const members = agendaPresentationMembers(ilenia, [ana, ilenia, independent]);
  deepStrictEqual(members.map((row) => row.id), ["ilenia", "ana"]);
  deepStrictEqual(sessionCancelledBadgeCount(members), 1);
});

test("same-time independent sessions never contribute cancellations", () => {
  const reserved = { id: "reserved", client_id: "one", estado: "reservada", hora_inicio: "19:00" };
  const cancelled = { id: "cancelled", client_id: "two", estado: "cancelada", hora_inicio: "19:00" };
  deepStrictEqual(agendaPresentationMembers(reserved, [reserved, cancelled]), [reserved]);
});

test("replacement chains preserve each cancellation once", () => {
  const first = { id: "first", estado: "cancelada" };
  const second = { id: "second", estado: "cancelada", reemplaza_session_id: "first" };
  const third = { id: "third", estado: "reservada", reemplaza_session_id: "second" };
  deepStrictEqual(agendaPresentationMembers(third, [first, second, third]).map((row) => row.id), ["third", "second", "first"]);
});

test("waiting clients lead over cancellation without occupying reserved places", () => {
  const cancelled = { id: "cancelled", client_id: "Ana", estado: "cancelada", incidencia: "Motivo" };
  const rows = agendaQueuePresentationMembers(cancelled, [cancelled], [{ id: "waiting", client_id: "Queue client" }]);
  deepStrictEqual(sessionProtagonistPresentation(rows, 1).kind, "cola");
  deepStrictEqual(sessionProtagonistPresentation(rows, 1).nota, null);
  deepStrictEqual(reservedSessionPlaces(rows), 0);
  deepStrictEqual(sessionCancelledBadgeCount(rows, 1), 1);
});

test("an offered queue client is not duplicated by waiting presentation rows", () => {
  const offered = { id: "cola-waiting", client_id: "Queue client", estado: "reservada", booking_tipo: "cola" };
  deepStrictEqual(agendaQueuePresentationMembers(offered, [offered], [{ id: "waiting", client_id: "Queue client" }]), [{ ...offered, __queueOrder: 0 }]);
});

test("the first queue client alone leads while the second is counted without reserving places", () => {
  const offered = { id: "cola-first", client_id: "Cliente Preview", estado: "reservada", booking_tipo: "cola", por_confirmar: true };
  const rows = agendaQueuePresentationMembers(offered, [offered], [
    { id: "first", client_id: "Cliente Preview" },
    { id: "second", client_id: "Sergio" },
  ]);
  const result = sessionProtagonistPresentation(rows, 2);
  deepStrictEqual(result.protagonists.map(row => row.client_id), ["Cliente Preview"]);
  deepStrictEqual(result.queueBadgeCount, 1);
  deepStrictEqual(reservedSessionPlaces(rows), 0);
});

test("opening Marta's cancellation finds Sergio or the reserved-note carrier without merging another session", () => {
  const marta = { id: "marta", estado: "cancelada" };
  const sergio = { id: "sergio", estado: "reservada", reemplaza_session_id: "marta" };
  const other = { id: "other", estado: "reservada" };
  deepStrictEqual(sessionEditorMembers(marta, [marta, sergio, other]).map((row) => row.id), ["marta", "sergio"]);
  deepStrictEqual(sessionEditorMembers(sergio, [marta, sergio, other]).map((row) => row.id), ["sergio", "marta"]);
});

test("a cancellation linked to the same replaced cancellation stays in the booking's card", () => {
  const first = { id: "first", estado: "cancelada" };
  const sibling = { id: "sibling", estado: "cancelada", reemplaza_session_id: "first" };
  const booking = { id: "booking", estado: "reservada", reemplaza_session_id: "first" };
  const other = { id: "other", estado: "cancelada" };
  deepStrictEqual(agendaPresentationMembers(booking, [first, sibling, booking, other]).map((row) => row.id), ["booking", "first", "sibling"]);
});
