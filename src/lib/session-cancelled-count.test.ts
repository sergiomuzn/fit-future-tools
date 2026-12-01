import { test } from "node:test";
import { strictEqual } from "node:assert";
import { sessionCancelledClientCount, sessionCancelledBadgeCount } from "./session-cancelled-count";

test("a cancelled client counts even without active reservations", () => {
  strictEqual(sessionCancelledClientCount([{ estado: "cancelada", client_id: "client-1" }]), 1);
});
test("cancelled clients count independently of remaining reservations", () => {
  strictEqual(sessionCancelledClientCount([
    { estado: "reservada", client_id: "active" },
    { estado: "cancelada", client_id: "cancelled-1" },
    { estado: "cancelada", client_id: "cancelled-2" },
  ]), 2);
});
test("cancelled typed-in names also count", () => {
  strictEqual(sessionCancelledClientCount([{ estado: "cancelada", client_id: null, titulo: "Nombre sin registrar" }]), 1);
});
test("empty rows and active clients do not count as cancelled clients", () => {
  strictEqual(sessionCancelledClientCount([
    { estado: "cancelada", client_id: null, titulo: " " },
    { estado: "reservada", client_id: "active" },
  ]), 0);
});
test("Paloma alone and cancelled has no cancellation badge", () => {
  strictEqual(sessionCancelledBadgeCount([{ estado: "cancelada", client_id: "paloma" }]), 0);
});
test("all cancelled clients have no badge even with an empty reserved row", () => {
  strictEqual(sessionCancelledBadgeCount([
    { estado: "cancelada", client_id: "a" },
    { estado: "cancelada", client_id: "b" },
    { estado: "reservada", client_id: null, titulo: " " },
  ]), 0);
});
test("mixed reservations show the number of cancelled clients", () => {
  strictEqual(sessionCancelledBadgeCount([
    { estado: "reservada", client_id: "reserved" },
    { estado: "cancelada", client_id: "a" },
    { estado: "cancelada", client_id: null, titulo: "Nombre manual" },
  ]), 2);
});
test("a waiting queue client keeps the cancellation badge visible", () => {
  strictEqual(sessionCancelledBadgeCount([{ estado: "cancelada", client_id: "a" }], 1), 1);
});
test("an offered queue client shown in the block keeps the badge visible", () => {
  strictEqual(sessionCancelledBadgeCount([
    { estado: "cancelada", client_id: "a" },
    { estado: "reservada", client_id: "queue-client" },
  ]), 1);
});
test("a typed reserved name also keeps the badge visible", () => {
  strictEqual(sessionCancelledBadgeCount([
    { estado: "cancelada", client_id: "a" },
    { estado: "reservada", client_id: null, titulo: "Nombre manual" },
  ]), 1);
});
test("a queue without cancellations never adds a cancellation badge", () => {
  strictEqual(sessionCancelledBadgeCount([], 2), 0);
});

test("a reserved-tab note without clients shows Marta's cancellation badge", () => {
  strictEqual(sessionCancelledBadgeCount([
    { estado: "reservada", client_id: null, incidencia: "Preparar material" },
    { estado: "cancelada", client_id: "marta", incidencia: "Motivo individual" },
  ]), 1);
});