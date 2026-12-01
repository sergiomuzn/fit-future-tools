/** Presentation only: count cancelled clients, including typed-in names. */
export function sessionCancelledClientCount(rows: readonly { estado: string; client_id: string | null; titulo?: string | null }[]): number {
  return rows.filter((row) => row.estado === "cancelada" && (row.client_id || row.titulo?.trim())).length;
}