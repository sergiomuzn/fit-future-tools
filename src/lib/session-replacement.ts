type LinkedSession = { id?: string; estado?: string; slot_instance_id?: string | null; reemplaza_session_id?: string | null };

/**
 * Keep the exact cancellation identity when reusing an empty reserved-note row.
 * A new booking links to the latest cancellation of the chain (the one no other row
 * replaces), so earlier cancellations stay in the same card instead of splitting off.
 */
export function sessionReplacementId(base: LinkedSession, rows: readonly LinkedSession[], reused?: LinkedSession): string | null {
  if (base.slot_instance_id) return null;
  if (reused?.reemplaza_session_id) return reused.reemplaza_session_id;
  if (base.estado === "cancelada" && base.id) return base.id;
  if (base.reemplaza_session_id) return base.reemplaza_session_id;
  const replaced = new Set(rows.flatMap((row) => (row.reemplaza_session_id ? [row.reemplaza_session_id] : [])));
  const cancelled = rows.filter((row) => row.estado === "cancelada");
  return (cancelled.find((row) => row.id && !replaced.has(row.id)) ?? cancelled[0])?.id ?? null;
}
