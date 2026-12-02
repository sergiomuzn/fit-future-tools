export type SessionClientTab = "reservados" | "cola" | "cancelados";

/** Opening preference only; never changes booking state or a user's chosen tab. */
export function sessionInitialTab(reservedCount: number, queueCount: number, cancelled: boolean): SessionClientTab {
  if (reservedCount === 0 && queueCount > 0) return "cola";
  return cancelled && reservedCount === 0 ? "cancelados" : "reservados";
}