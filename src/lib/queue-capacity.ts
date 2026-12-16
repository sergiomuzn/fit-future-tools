/** Queue entries and pending offers each hold a place in their exact session. */
export function availableBookingPlaces(capacity: number, occupied: number, queueTotal = 0): number {
  return Math.max(0, capacity - occupied - queueTotal);
}

/** Only a live offered place can bypass the ordinary queue hold. */
export function canBookWithQueue(capacity: number, occupied: number, queueTotal: number, hasOffer: boolean): boolean {
  return occupied < capacity && (hasOffer || availableBookingPlaces(capacity, occupied, queueTotal) > 0);
}

/** Entries arrive in queue order; existing offers already hold one free place each. */
export function queueOfferCandidates<T extends { estado: string }>(entries: T[], capacity: number, occupied: number): T[] {
  const offers = entries.filter((entry) => entry.estado === "ofrecida").length;
  return entries.filter((entry) => entry.estado === "en_cola")
    .slice(0, availableBookingPlaces(capacity, occupied, offers));
}

/** Clients queue only for full sessions; the centre may queue anyone whatever the service or free places. */
export function queueJoinBlocked(origin: "cliente" | "centro", capacity: number, occupied: number, queueTotal: number): boolean {
  return origin === "cliente" && availableBookingPlaces(capacity, occupied, queueTotal) > 0;
}
