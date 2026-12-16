import { describe, it } from "node:test";
import { strictEqual } from "node:assert";
import { availableBookingPlaces, canBookWithQueue, queueJoinBlocked, queueOfferCandidates } from "./queue-capacity";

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
  it("offers both released places to the first two waiting clients", () => {
    const entries = ["first", "second", "third"].map((id) => ({ id, estado: "en_cola" }));
    strictEqual(queueOfferCandidates(entries, 2, 0).map((entry) => entry.id).join(","), "first,second");
  });
  it("retains existing offers and offers only the remaining free place", () => {
    const entries = [{ id: "first", estado: "ofrecida" }, { id: "second", estado: "en_cola" }, { id: "third", estado: "en_cola" }];
    strictEqual(queueOfferCandidates(entries, 2, 0).map((entry) => entry.id).join(","), "second");
    strictEqual(queueOfferCandidates(entries, 2, 1).length, 0);
  });
  it("does not offer an occupied place or a terminal queue entry", () => {
    strictEqual(queueOfferCandidates([{ estado: "en_cola" }], 1, 1).length, 0);
    strictEqual(queueOfferCandidates([{ estado: "aceptada" }, { estado: "caducada" }], 2, 0).length, 0);
  });
});
describe("queueJoinBlocked", () => {
  it("lets the centre queue a client in a multi-place session with free places", () => {
    strictEqual(queueJoinBlocked("centro", 6, 2, 0), false);
    strictEqual(queueJoinBlocked("centro", 1, 1, 0), false);
  });
  it("keeps clients out of the queue while places remain", () => {
    strictEqual(queueJoinBlocked("cliente", 6, 2, 0), true);
    strictEqual(queueJoinBlocked("cliente", 6, 5, 1), false);
  });
});
