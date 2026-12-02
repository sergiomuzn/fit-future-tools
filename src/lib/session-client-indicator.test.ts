import { test } from "node:test";
import { strictEqual } from "node:assert";
import { sessionClientIndicator } from "./session-client-indicator";

const bono = { client_id: "ana", activo: true, fecha_inicio: "2026-11-01", bono_catalogo_id: "pack", sesiones_disponibles: 4, servicio_slug: "grupos", fecha_caducidad: "2026-11-29" };
const catalogo = [{ id: "pack", tipo: "individual" }];
test("trial takes precedence over renewal and expiration", () => {
  strictEqual(sessionClientIndicator(true, "ana", [bono], catalogo, "grupos", "2026-11-30"), "Prueba");
});
test("expired passes indicate expiration even with remaining sessions", () => {
  strictEqual(sessionClientIndicator(false, "ana", [bono], catalogo, "grupos", "2026-11-30"), "Caducado");
  strictEqual(sessionClientIndicator(false, "ana", [bono], catalogo, "grupos", "2026-11-29"), null);
});
test("renewal retains the existing last-session threshold", () => {
  for (const sesiones_disponibles of [1, 0, -1]) {
    strictEqual(sessionClientIndicator(false, "ana", [{ ...bono, fecha_caducidad: null, sesiones_disponibles }], catalogo, "grupos"), "Renovar");
  }
  strictEqual(sessionClientIndicator(false, "ana", [{ ...bono, fecha_caducidad: null, sesiones_disponibles: 2 }], catalogo, "grupos"), null);
});
test("renewal is scoped to the chosen service without hiding clients without a pass", () => {
  strictEqual(sessionClientIndicator(false, "ana", [bono], catalogo, "personal"), "Renovar");
  strictEqual(sessionClientIndicator(false, null, [bono], catalogo, "grupos"), null);
});
test("gympass retains its exemption from session-balance renewal", () => {
  strictEqual(sessionClientIndicator(false, "ana", [bono], [{ id: "pack", tipo: "gympass" }], "grupos"), null);
});

test("reduced-group Gympass with a custom type never requires renewal", () => {
  const gympassCatalogo = [{ id: "pack", tipo: "grupos", nombre: "Gympass" }];
  for (const sesiones_disponibles of [1, 0, -1]) {
    strictEqual(sessionClientIndicator(false, "ana", [{ ...bono, sesiones_disponibles }], gympassCatalogo, "grupos", "2026-12-02"), null);
  }
});

test("Gympass exemption applies only to each contracted service", () => {
  const gympassCatalogo = [{ id: "pack", tipo: "grupos", nombre: "Gympass" }, { id: "personal-pack", tipo: "individual" }];
  const personal = { ...bono, bono_catalogo_id: "personal-pack", servicio_slug: "personal", sesiones_disponibles: 0, fecha_caducidad: null };
  strictEqual(sessionClientIndicator(false, "ana", [bono, personal], gympassCatalogo, "grupos", "2026-12-02"), null);
  strictEqual(sessionClientIndicator(false, "ana", [bono, personal], gympassCatalogo, "personal", "2026-12-02"), "Renovar");
  strictEqual(sessionClientIndicator(false, "ana", [{ ...personal, bono_catalogo_id: "pack" }], gympassCatalogo, "personal", "2026-12-02"), null);
});

test("an active Gympass is not overridden by another newer pass for the same service", () => {
  const newer = { ...bono, bono_catalogo_id: "ordinary", fecha_inicio: "2026-12-01", sesiones_disponibles: 0, fecha_caducidad: null };
  const gympassCatalogo = [{ id: "pack", tipo: "grupos", nombre: "Gympass" }, { id: "ordinary", tipo: "grupal" }];
  strictEqual(sessionClientIndicator(false, "ana", [bono, newer], gympassCatalogo, "grupos", "2026-12-02"), null);
  strictEqual(sessionClientIndicator(false, "ana", [{ ...bono, activo: false }, newer], gympassCatalogo, "grupos", "2026-12-02"), "Renovar");
});