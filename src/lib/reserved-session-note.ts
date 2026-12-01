/** A note-only reservation has no attendance or balance effect. */
export function needsReservedNoteRow(rows: readonly { estado?: string; client_id?: string | null; titulo?: string | null; booking_tipo?: string | null }[], note: string | null | undefined) {
  return !!note?.trim() && rows.some((row) => row.estado === "cancelada") && !rows.some((row) => row.estado !== "cancelada" && row.booking_tipo !== "cola");
}

/** Reserved notes must never be composed into a client's cancellation incidence. */
export function newCancellationIncidence(note: string | null | undefined) {
  return note?.trim() || null;
}