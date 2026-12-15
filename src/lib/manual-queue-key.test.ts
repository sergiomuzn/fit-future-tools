import { describe, test } from "node:test";
import { deepStrictEqual, strictEqual } from "node:assert";
import { manualQueueKey, manualQueueKeyFor, manualQueueKeys } from "./manual-queue-key";
import { sessionEditorMembers } from "./agenda-presentation-members";
import { agendaManualQueueKeys, sessionQueueKey } from "@/components/agenda/online-booking";

const base = { fecha: "2026-12-20", hora_inicio: "10:00:00", hora_fin: "10:45:00", ocupacion: 1, recurrencia_id: null, slot_instance_id: null, group_id: null, reemplaza_session_id: null, estado: "reservada" };

describe("queue of sessions the centre has not published", () => {
  test("is anchored on the exact session row", () => {
    strictEqual(manualQueueKey("a"), "sesion|a");
    strictEqual(manualQueueKeyFor(["b", "a"], ["hueco|x", "sesion|a"]), "sesion|a");
    strictEqual(manualQueueKeyFor(["b"], ["sesion|a"]), null);
  });
  test("two manual sessions at the same time keep separate queues", () => {
    const rows = [{ ...base, id: "a" }, { ...base, id: "b" }];
    const keys = agendaManualQueueKeys(rows, [{ clave: "sesion|a" }]);
    strictEqual(sessionQueueKey(rows[0]!, keys), "sesion|a");
    strictEqual(sessionQueueKey(rows[1]!, keys), null);
  });
  test("the booking that replaces a cancellation keeps the cancelled row's queue", () => {
    const rows = [{ ...base, id: "a", estado: "cancelada" }, { ...base, id: "n", reemplaza_session_id: "a" }];
    const keys = manualQueueKeys(rows, [{ clave: "sesion|a" }], sessionEditorMembers);
    deepStrictEqual([...keys], [["a", "sesion|a"], ["n", "sesion|a"]]);
  });
  test("every attendee of a multi-place manual session shares its queue", () => {
    const group = { ...base, ocupacion: 2, recurrencia_id: "r" };
    const rows = [{ ...group, id: "a" }, { ...group, id: "b" }, { ...group, id: "other", hora_inicio: "11:00:00" }];
    const keys = agendaManualQueueKeys(rows, [{ clave: "sesion|b" }]);
    strictEqual(keys.get("a"), "sesion|b");
    strictEqual(keys.has("other"), false);
  });
  test("propagated and group sessions keep their own keys", () => {
    const keys = new Map([["a", "sesion|a"]]);
    strictEqual(sessionQueueKey({ ...base, id: "a", slot_instance_id: "s" }, keys), "hueco|s");
    strictEqual(sessionQueueKey({ ...base, id: "a", group_id: "g" }, keys), "g|2026-12-20|10:00:00");
  });
});
