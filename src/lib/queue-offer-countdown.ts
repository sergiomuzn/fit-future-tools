/** Presentation only: the stored offer deadline remains authoritative. */
export function queueOfferSecondsRemaining(expiraAt: string | null, now: number): number | null {
  if (!expiraAt) return null;
  const deadline = Date.parse(expiraAt);
  if (!Number.isFinite(deadline)) return null;
  return Math.max(0, Math.ceil((deadline - now) / 1000));
}

export function queueOfferCountdown(seconds: number): string {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainder = seconds % 60;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}`;
}