import { test } from "node:test";
import { strictEqual } from "node:assert";
import { clientCanCancelBooking } from "./portal-cancel-policy";

const base = { client_id: "c1", booked_by_user_id: null, estado: "reservada" };

test("a client can cancel a session the centre assigned to them", () => {
  strictEqual(clientCanCancelBooking(base, "u1", "c1"), true);
});

test("a client can cancel a session they booked themselves", () => {
  strictEqual(clientCanCancelBooking({ ...base, client_id: null, booked_by_user_id: "u1" }, "u1", null), true);
});

test("another client's session cannot be cancelled", () => {
  strictEqual(clientCanCancelBooking(base, "u2", "c2"), false);
  strictEqual(clientCanCancelBooking({ ...base, client_id: null }, "u2", null), false);
});

test("finished or already cancelled sessions cannot be cancelled", () => {
  strictEqual(clientCanCancelBooking({ ...base, estado: "realizada" }, "u1", "c1"), false);
  strictEqual(clientCanCancelBooking({ ...base, estado: "cancelada" }, "u1", "c1"), false);
});
