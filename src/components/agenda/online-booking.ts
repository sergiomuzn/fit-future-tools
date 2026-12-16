import { sessionEditorMembers } from "@/lib/agenda-presentation-members";
import { manualQueueKeys } from "@/lib/manual-queue-key";

type Booking = {
  client_id?: string | null;
  booked_by_user_id?: string | null;
  booking_tipo?: string | null;
  estado: string;
};

export function isSelfBooking(session: Booking): boolean {
  return !!session.client_id && !!session.booked_by_user_id && session.booking_tipo !== "centro";
}

/** Online reservations may be confirmed, but never marked pending again. */
export function canMarkSessionPending(estado: string, hasOnlineBooking: boolean, outsideOpening = false): boolean {
  return (estado === "reservada" || (outsideOpening && estado === "realizada")) && !hasOnlineBooking;
}

/**
 * The pending checkbox is editable for centre bookings, and for online bookings
 * still awaiting confirmation (so the centre can confirm them, or undo before Save).
 */
export function canEditSessionPending(estado: string, hasOnlineBooking: boolean, initiallyPending: boolean, outsideOpening = false): boolean {
  return canMarkSessionPending(estado, hasOnlineBooking, outsideOpening) || (estado === "reservada" && initiallyPending);
}

export function hasOnlineBookingDistinction(enabled: boolean, bookings: Booking[]): boolean {
  return enabled && bookings.some((session) => session.estado !== "cancelada" && isSelfBooking(session));
}

export function hideCancelledSelfBooking(session: Booking, capacity: number, hasQueue: boolean): boolean {
  // Client cancellations remain accessible, even if they were the last place.
  return false;
}

/**
 * `manualKeys` (from `agendaManualQueueKeys`) resolves sessions the centre has not
 * published: their queue is anchored on an exact row, never inferred from the time.
 */
export function sessionQueueKey(session: {
  id?: string;
  slot_instance_id?: string | null;
  group_id?: string | null;
  fecha: string;
  hora_inicio: string;
}, manualKeys?: ReadonlyMap<string, string>): string | null {
  if (session.slot_instance_id) return `hueco|${session.slot_instance_id}`;
  if (session.group_id) return `${session.group_id}|${session.fecha}|${session.hora_inicio.slice(0, 5)}:00`;
  return (session.id ? manualKeys?.get(session.id) : undefined) ?? null;
}

/** Manual queue key of every session row that belongs to an anchored exact block. */
export function agendaManualQueueKeys<T extends Parameters<typeof sessionEditorMembers>[0]>(
  sessions: readonly T[],
  entries: readonly { clave: string }[],
): Map<string, string> {
  return manualQueueKeys(sessions, entries, (anchor, rows) => sessionEditorMembers(anchor, rows));
}

export function normalizeQueueKey(key: string): string {
  const parts = key.split("|");
  return parts.length === 3 ? `${parts[0]}|${parts[1]}|${parts[2].slice(0, 5)}:00` : key;
}