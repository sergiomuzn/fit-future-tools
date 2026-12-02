import { describe, test } from "node:test";
import { deepStrictEqual, strictEqual } from "node:assert";
import { clientRemovalAction, immediateOnlineRemoval, EMPTY_SESSION_CLIENT } from "./remove-session-client";
import { reservedSessionPlaces } from "@/lib/session-places";

describe("removing a client is not cancelling a session", () => {
  test("online removal from a propagated session takes effect immediately", () => {
    strictEqual(immediateOnlineRemoval(true, "slot"), true);
  });
  test("manual assignments in propagated sessions still wait for Save", () => {
    strictEqual(immediateOnlineRemoval(false, "slot"), false);
  });
  test("online removal in a manual session keeps its existing draft workflow", () => {
    strictEqual(immediateOnlineRemoval(true, null), false);
  });
  test("last manual client leaves an empty session", () => {
    strictEqual(clientRemovalAction(false, 0), "clear");
  });
  test("manual group removes only the selected client row", () => {
    strictEqual(clientRemovalAction(false, 1), "delete");
  });
  test("removing the replacement of a cancelled client leaves the cancelled session, not an empty one", () => {
    strictEqual(clientRemovalAction(false, 0, true), "delete");
  });
  test("propagated slot removes its booking without cancelling the slot", () => {
    strictEqual(clientRemovalAction(true, 0), "delete");
  });
  test("clearing a client preserves session state including performed and trial sessions", () => {
    for (const estado of ["reservada", "realizada", "prueba", "renovacion"]) {
      const original = { estado, client_id: "client" };
      const result = { ...original, ...EMPTY_SESSION_CLIENT };
      strictEqual(result.estado, estado);
      strictEqual(result.client_id, null);
      strictEqual(result.booked_by_user_id, null);
    }
    deepStrictEqual(Object.keys(EMPTY_SESSION_CLIENT).sort(), ["booked_by_user_id", "booking_tipo", "client_id", "por_confirmar", "titulo"]);
  });
  test("removing the last unregistered name clears its reservation but preserves the note and session", () => {
    const original = { id: "manual", client_id: null, titulo: "Nombre sin registrar", incidencia: "Nota de la sesión", estado: "reservada" };
    strictEqual(clientRemovalAction(false, 0), "clear");
    const saved = { ...original, ...EMPTY_SESSION_CLIENT };
    strictEqual(saved.titulo, null);
    strictEqual(reservedSessionPlaces([saved]), 0);
    strictEqual(saved.incidencia, "Nota de la sesión");
    strictEqual(saved.estado, "reservada");
    strictEqual(saved.id, "manual");
  });
  test("remaining unregistered attendees keep a manual group alive without an extra empty row", () => {
    const remaining = [{ client_id: null, titulo: "Otra persona sin registrar", estado: "reservada" }];
    strictEqual(clientRemovalAction(false, reservedSessionPlaces(remaining)), "delete");
  });
});