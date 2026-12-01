type LinkedSession = { id?: string; estado?: string; slot_instance_id?: string | null; reemplaza_session_id?: string | null };

/** Keep the exact cancellation identity when reusing an empty reserved-note row. */
export function sessionReplacementId(base: LinkedSession, rows: readonly LinkedSession[], reused?: LinkedSession): string | null {
  if (base.slot_instance_id) return null;
  return reused?.reemplaza_session_id ?? base.reemplaza_session_id ?? rows.find((row) => row.estado === "cancelada")?.id ?? null;
}