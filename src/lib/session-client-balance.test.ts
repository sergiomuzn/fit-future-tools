import { test } from "node:test";
import { deepStrictEqual, strictEqual } from "node:assert";
import { DEFAULT_SHOW_SESSION_CLIENT_BALANCE, sessionClientBalance, parseSessionBalanceServices, showSessionBalanceForService, isGympassBono } from "./session-client-balance";

const bonos = [{ client_id: "client", activo: true, fecha_inicio: "2026-11-01", bono_catalogo_id: "pack", sesiones_disponibles: 7, servicio_slug: "personal" }];
const catalogo = [{ id: "pack", tipo: "individual" }];

test("reduced-group Gympass is exempt by catalogue name even with a custom type", () => {
  const groups = [{ id: "pack", tipo: "grupos", nombre: "Gympass" }];
  strictEqual(isGympassBono(bonos[0]!, groups), true);
  strictEqual(isGympassBono(bonos[0]!, catalogo), false);
  for (const sesiones_disponibles of [1, 0, -8]) {
    strictEqual(sessionClientBalance(true, "client", [{ ...bonos[0]!, servicio_slug: "grupos", sesiones_disponibles }], groups, "grupos"), null);
  }
});

test("uncatalogued Gympass and Yimpas passes are exempt without exempting ordinary groups", () => {
  for (const ultimo_bono_nombre of ["Gympass", "Yimpas", "Wellhub"]) {
    strictEqual(isGympassBono({ bono_catalogo_id: null, tipo: "grupos", ultimo_bono_nombre }, []), true);
  }
  strictEqual(isGympassBono({ bono_catalogo_id: null, tipo: "grupal", ultimo_bono_nombre: "2 días/semana" }, []), false);
});

test("remaining sessions are disabled by default", () => {
  strictEqual(DEFAULT_SHOW_SESSION_CLIENT_BALANCE, false);
  strictEqual(sessionClientBalance(undefined, "client", bonos, catalogo, "personal"), null);
});
test("an empty client input never shows remaining sessions", () => {
  strictEqual(sessionClientBalance(true, null, bonos, catalogo, "personal"), null);
});
test("enabled selection shows the selected client's balance", () => {
  strictEqual(sessionClientBalance(true, "client", bonos, catalogo, "personal"), 7);
  strictEqual(sessionClientBalance(false, "client", bonos, catalogo, "personal"), null);
});
test("balance uses the latest active bono and preserves zero and negative values", () => {
  for (const balance of [0, -2]) {
    strictEqual(sessionClientBalance(true, "client", [...bonos,
      { ...bonos[0], fecha_inicio: "2026-11-09", sesiones_disponibles: balance },
      { ...bonos[0], activo: false, fecha_inicio: "2026-11-10", sesiones_disponibles: 99 },
    ], catalogo, "personal"), balance);
  }
});
test("clients without a bono and non-session passes keep their existing treatment", () => {
  strictEqual(sessionClientBalance(true, "other", bonos, catalogo, "personal"), "Sin bono");
  strictEqual(sessionClientBalance(true, "client", bonos, [{ id: "pack", tipo: "gympass" }], "personal"), null);
});

test("two active services show their own balance even when the other bono is newer", () => {
  const both = [...bonos, { ...bonos[0], servicio_slug: "grupal", fecha_inicio: "2026-11-09", sesiones_disponibles: 12 }];
  strictEqual(sessionClientBalance(true, "client", both, catalogo, "personal"), 7);
  strictEqual(sessionClientBalance(true, "client", both, catalogo, "grupal"), 12);
});

test("a service without an active bono never falls back to another service", () => {
  strictEqual(sessionClientBalance(true, "client", bonos, catalogo, "grupal"), "Sin bono");
  strictEqual(sessionClientBalance(true, "client", [...bonos, { ...bonos[0], servicio_slug: "grupal", activo: false }], catalogo, "grupal"), "Sin bono");
});

test("no balance is shown before a service is selected", () => {
  strictEqual(sessionClientBalance(true, "client", bonos, catalogo, null), null);
  strictEqual(sessionClientBalance(true, "client", bonos, catalogo, ""), null);
});

test("remaining sessions appear only in services selected by the centre", () => {
  strictEqual(showSessionBalanceForService(true, ["personal"], "personal"), true);
  strictEqual(showSessionBalanceForService(true, ["personal"], "grupal"), false);
  strictEqual(showSessionBalanceForService(true, ["personal", "grupal"], "grupal"), true);
});

test("the main switch disables balances even in selected services", () => {
  strictEqual(showSessionBalanceForService(false, ["personal"], "personal"), false);
});

test("all services preserves existing settings while selecting none hides all", () => {
  strictEqual(parseSessionBalanceServices(undefined), null);
  strictEqual(showSessionBalanceForService(true, null, "personal"), true);
  strictEqual(showSessionBalanceForService(true, [], "personal"), false);
  strictEqual(showSessionBalanceForService(true, null, ""), false);
  deepStrictEqual(parseSessionBalanceServices(["personal", "personal", 2, ""]), ["personal"]);
});test("an expired bono shows caducado instead of its remaining sessions", () => {
  const expired = [{ ...bonos[0]!, fecha_caducidad: "2026-11-20" }];
  strictEqual(sessionClientBalance(true, "client", expired, catalogo, "personal", "2026-11-23"), "caducado");
  strictEqual(sessionClientBalance(true, "client", expired, catalogo, "personal", "2026-11-20"), 7);
});
