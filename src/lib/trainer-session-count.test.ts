import { test } from "node:test";
import { strictEqual } from "node:assert";
import { trainerSessionUnits } from "./trainer-session-count";

const base = { trainer_id: "t", fecha: "2026-12-01", hora_inicio: "10:00:00", hora_fin: "11:00:00", slot_instance_id: null, recurrencia_id: null, ocupacion: 1, group_id: null };

test("group class with five clients counts once for the trainer", () => {
  const rows = [1, 2, 3, 4, 5].map((n) => ({ ...base, id: `r${n}`, recurrencia_id: "g", ocupacion: 2 }));
  strictEqual(trainerSessionUnits(rows).length, 1);
});
test("propagated slot with several clients counts once", () => {
  const rows = [1, 2].map((n) => ({ ...base, id: `r${n}`, slot_instance_id: "s" }));
  strictEqual(trainerSessionUnits(rows).length, 1);
});
test("independent sessions at the same time count separately", () => {
  strictEqual(trainerSessionUnits([{ ...base, id: "a" }, { ...base, id: "b" }]).length, 2);
});
test("a counting row represents the class", () => {
  const rows = [{ ...base, id: "x", slot_instance_id: "s", c: false }, { ...base, id: "y", slot_instance_id: "s", c: true }];
  strictEqual(trainerSessionUnits(rows, (r) => r.c)[0].id, "y");
});
test("centre total equals the sum of trainer sessions for a group class", () => {
  const rows = [1, 2, 3, 4, 5].map((n) => ({ ...base, id: `g${n}`, slot_instance_id: "s" }));
  strictEqual(trainerSessionUnits([...rows, { ...base, id: "solo", hora_inicio: "12:00:00" }]).length, 2);
});
