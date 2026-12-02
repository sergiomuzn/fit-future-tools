import { describe, it } from "node:test";
import { strictEqual } from "node:assert";
import { availableBookingPlaces, canBookWithQueue } from "./queue-capacity";

describe("priority of queued clients", () => {
  it("holds the only free place for one waiting or offered client", () => {
    strictEqual(availableBookingPlaces(1, 0, 1), 0);
    strictEqual(canBookWithQueue(1, 0, 1, false), false);
  });
  it("offers one surplus place with two free places and one queued client", () => {
    strictEqual(availableBookingPlaces(2, 0, 1), 1);
    strictEqual(canBookWithQueue(2, 0, 1, false), true);
  });
  it("holds all places when the queue equals the available capacity", () => {
    strictEqual(availableBookingPlaces(2, 0, 2), 0);
  });
  it("subtracts reservations as well as the entire active queue", () => {
    strictEqual(availableBookingPlaces(2, 1, 1), 0);
    strictEqual(availableBookingPlaces(2, 0, 3), 0);
  });
  it("allows the offered client to accept their held place", () => {
    strictEqual(canBookWithQueue(1, 0, 2, true), true);
  });
  it("never exceeds capacity even for an offered client", () => {
    strictEqual(canBookWithQueue(1, 1, 1, true), false);
  });
  it("does not give waiting clients an offer bypass", () => {
    strictEqual(canBookWithQueue(1, 0, 1, false), false);
  });
});