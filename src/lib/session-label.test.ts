import { test } from "node:test";
import { deepStrictEqual, strictEqual } from "node:assert";
import { sessionLabelClients, sessionMainLabel } from "./session-label";

const cancelledClients = [
  { client_id: "santiago", titulo: null, nombre: "Santiago Muñoz Muñoz", estado: "cancelada", incidencia: "iujkn" },
  { client_id: "sergio", titulo: null, nombre: "Aasergio Muñoz Gomez", estado: "cancelada", incidencia: "weewcwec" },
];

test("two cancelled clients remain the title clients instead of their incidences", () => {
  deepStrictEqual(sessionLabelClients(cancelledClients).map((row) => row.client_id), ["santiago", "sergio"]);
});

test("a third reserved client replaces both cancelled clients in the title", () => {
  const reserved = { client_id: "third", titulo: null, nombre: "Ana García", estado: "reservada", incidencia: null };
  deepStrictEqual(sessionLabelClients([...cancelledClients, reserved]), [reserved]);
});

test("an empty active placeholder does not hide cancelled clients", () => {
  const empty = { client_id: null, titulo: null, nombre: "", estado: "reservada", incidencia: null };
  deepStrictEqual(sessionLabelClients([...cancelledClients, empty]), cancelledClients);
});

test("cancelled unregistered attendees retain their names", () => {
  const manual = { client_id: null, titulo: "Paloma Prueba", estado: "cancelada" };
  deepStrictEqual(sessionLabelClients([manual]), [manual]);
});

test("a session with no clients and no note still says Sin clientes", () => {
  strictEqual(sessionMainLabel(2, [], 100), "Sin clientes");
});

test("a session with no clients but a note shows the note instead of Sin clientes", () => {
  strictEqual(sessionMainLabel(2, [], 100, "Cerrado por feriado"), "Cerrado por feriado");
});

test("a blank note does not replace Sin clientes", () => {
  strictEqual(sessionMainLabel(2, [], 100, "   "), "Sin clientes");
});

test("clients keep the label even when the session has a note", () => {
  strictEqual(sessionMainLabel(2, ["Ana García"], 100, "Cerrado por feriado"), "Ana García");
});
