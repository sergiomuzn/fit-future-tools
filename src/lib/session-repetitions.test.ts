import { test } from "node:test";
import { deepStrictEqual } from "node:assert";
import { missingSessionRepetitions, missingSlotRepetitions } from "./session-repetitions";

const row = { recurrencia_id: "serie-a", fecha: "2026-12-17", client_id: "cliente-a" };

test("repetir dos veces no crea otra sesión en las fechas existentes", () => {
  const candidates = [row, { ...row, fecha: "2026-12-24" }];
  const first = missingSessionRepetitions(candidates, []);
  deepStrictEqual(missingSessionRepetitions(candidates, first), []);
  deepStrictEqual(missingSessionRepetitions(candidates, [row]), [candidates[1]]);
});
test("una sesión de la serie movida de hora o cancelada no se recrea", () => {
  const existing = { ...row, hora_inicio: "12:00:00", estado: "cancelada" };
  deepStrictEqual(missingSessionRepetitions([row], [existing]), []);
});
test("una sesión independiente a la misma hora no impide repetir", () => {
  deepStrictEqual(missingSessionRepetitions([row], [{ ...row, recurrencia_id: "otra-serie" }]), [row]);
});
test("conserva todos los clientes sin copiar dos veces al mismo miembro", () => {
  const other = { ...row, client_id: "cliente-b" };
  deepStrictEqual(missingSessionRepetitions([row, row, other], []), [row, other]);
});
test("conserva nombres manuales distintos y evita repetir la misma fila vacía", () => {
  const empty = { ...row, client_id: null };
  const named = { ...empty, titulo: "Ana" };
  const other = { ...empty, titulo: "Luis" };
  deepStrictEqual(missingSessionRepetitions([empty, empty, named, named, other], []), [empty, named, other]);
});
test("los huecos propagados se distinguen por plantilla y fecha, no por hora", () => {
  const slot = { service_slot_id: "plantilla-a", fecha: row.fecha };
  const other = { ...slot, service_slot_id: "plantilla-b" };
  deepStrictEqual(missingSlotRepetitions([slot, slot, other], [slot]), [other]);
});