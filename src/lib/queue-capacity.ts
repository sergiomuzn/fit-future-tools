/** Queue entries and pending offers each hold a place in their exact session. */
export function availableBookingPlaces(capacity: number, occupied: number, queueTotal = 0): number {
  return Math.max(0, capacity - occupied - queueTotal);
}

/** Only a live offered place can bypass the ordinary queue hold. */
export function canBookWithQueue(capacity: number, occupied: number, queueTotal: number, hasOffer: boolean): boolean {
  return occupied < capacity && (hasOffer || availableBookingPlaces(capacity, occupied, queueTotal) > 0);
}