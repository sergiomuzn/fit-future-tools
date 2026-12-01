import { test } from "node:test";
import { strictEqual } from "node:assert";
import { sessionCancelledClientCount } from "./session-cancelled-count";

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