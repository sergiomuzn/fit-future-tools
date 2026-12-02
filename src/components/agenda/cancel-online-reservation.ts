import type { QueryClient } from "@tanstack/react-query";
import { cancelOnlineReservation } from "@/lib/cancel-online-reservation.functions";
import { refreshAgenda, removeAgendaRows } from "@/lib/agenda-session-cache";

/** Explicit confirmation writes only one booking; all other editor fields stay local. */
export async function removeOnlineReservationNow(qc: QueryClient, sessionId: string, motivo: string) {
  const result = await cancelOnlineReservation({ data: { sessionId, motivo } });
  removeAgendaRows(qc, [result.removedId]);
  refreshAgenda(qc);
  for (const key of ["sessions-range", "hueco-panel", "reserva-cola-dia", "notificaciones", "notificaciones-pendientes", "client_bonos", "client-sessions", "sessions-past"]) {
    void qc.invalidateQueries({ queryKey: [key] });
  }
}