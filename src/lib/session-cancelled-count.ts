/** Presentation only: count cancelled clients, including typed-in names. */
export function sessionCancelledClientCount(rows: readonly { estado: string; client_id: string | null; titulo?: string | null }[]): number {
  return rows.filter((row) => row.estado === "cancelada" && (row.client_id || row.titulo?.trim())).length;
}

/** A cancelled-only block already explains its state; only mixed blocks need a badge. */
export function sessionCancelledBadgeCount(rows: readonly { estado: string; client_id: string | null; titulo?: string | null; incidencia?: string | null }[], queueCount = 0): number {
  const hasOtherClient = queueCount > 0 || rows.some((row) => row.estado !== "cancelada" && (row.client_id || row.titulo?.trim() || row.incidencia?.trim()));
  return hasOtherClient ? sessionCancelledClientCount(rows) : 0;
}