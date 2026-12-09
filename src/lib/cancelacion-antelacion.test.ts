import { test } from "node:test";
import { strictEqual, deepStrictEqual } from "node:assert";
import { cancelaSinContabilizar, cancelacionParaServicio, onlineCancellationFields } from "./cancelacion-antelacion";
import { sessionMinutes } from "./booking-antelacion";
import { countsInSessionTotal } from "./stats-sessions";
import { sessionCountsAsTraining } from "./behavior-config";
import { availableBookingPlaces } from "./queue-capacity";

test("online cancellation more than the configured two hours ahead stays cancelled without charge", () => {
  const sinCargo = cancelaSinContabilizar("2026-12-05", "10:00", 120, sessionMinutes("2026-12-03", "16:41"));
  strictEqual(sinCargo, true);
  deepStrictEqual(onlineCancellationFields(sinCargo, "2026-12-09T19:52:00.000Z"), { estado: "cancelada", no_contabilizar: true, por_confirmar: false, cancelada_online_sin_cargo: true, cancelada_online_at: "2026-12-09T19:52:00.000Z" });
});
test("the exact notice boundary remains free and one minute late retains the existing charge rule", () => {
  strictEqual(cancelaSinContabilizar("2026-12-05", "10:00", 120, sessionMinutes("2026-12-05", "08:00")), true);
  strictEqual(onlineCancellationFields(cancelaSinContabilizar("2026-12-05", "10:00", 120, sessionMinutes("2026-12-05", "08:01"))).no_contabilizar, false);
});
test("service-specific notice takes precedence over the centre default", () => {
  strictEqual(cancelacionParaServicio({ general: 120, porServicio: { grupal: 1440 } }, "grupal"), 1440);
});
test("timely online cancellations never count even if the centre counts all cancellations", () => {
  for (const modo of ["siempre", "segunNC", "nunca"] as const) strictEqual(sessionCountsAsTraining("cancelada", true, modo, true), false);
  strictEqual(countsInSessionTotal({ fecha: "2026-12-05", hora_fin: "11:00", client_id: "sergio", ...onlineCancellationFields(true) }), false);
});
test("a freed place goes to the waiting client rather than being offered to others", () => {
  strictEqual(availableBookingPlaces(1, 0, 1), 0);
  strictEqual(availableBookingPlaces(2, 0, 1), 1);
});
