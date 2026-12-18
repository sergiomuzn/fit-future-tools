/** Queue entries and cancellation incidences are not reserved attendees or shared notes. */
export function noteOnlySessionPending(note: string | null | undefined, clientIds: readonly (string | null)[], clientNames: readonly string[]): boolean {
  return !!note?.trim() && !clientIds.some(Boolean) && !clientNames.some((name) => !!name.trim());
}