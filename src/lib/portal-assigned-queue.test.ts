import { test } from "node:test";
import { deepStrictEqual } from "node:assert";
import { calendarPersonalSessions, portalVisibleClasses } from "./client-portal-types";

const clases = [
  { id: "public", reservada: false, colaEstado: null },
  { id: "waiting", reservada: false, colaEstado: "en_cola" },
  { id: "offer", reservada: false, colaEstado: "ofrecida" },
  { id: "booking", reservada: true, colaEstado: null },
];

test("a personal-only client sees centre-assigned queues and bookings, not public group slots", () => {
  deepStrictEqual(portalVisibleClasses(clases, "personal").map((row) => row.id), ["waiting", "offer", "booking"]);
});

test("leaving a private queue removes its session from the list without publishing it", () => {
  const afterLeaving = clases.map((row) => row.id === "waiting" ? { ...row, colaEstado: null } : row);
  deepStrictEqual(portalVisibleClasses(afterLeaving, "personal").map((row) => row.id), ["offer", "booking"]);
});

test("existing access to group classes is preserved", () => {
  deepStrictEqual(portalVisibleClasses(clases, "grupos"), clases);
});
test("a cancelled assigned session disappears from the client calendar", () => {
  const sesiones = [
    { id: "active", estado: "reservada" },
    { id: "cancelled", estado: "cancelada" },
    { id: "listed", estado: "reservada" },
  ];
  deepStrictEqual(calendarPersonalSessions(sesiones, new Set(["listed"])).map((s) => s.id), ["active"]);
});
