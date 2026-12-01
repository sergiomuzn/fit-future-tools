type NoteRow = {
  id: string;
  estado?: string;
  client_id?: string | null;
  titulo?: string | null;
  incidencia?: string | null;
};

/** Cancellation incidences never initialize a shared reservation note. */
export function sessionSharedNote(row: { estado?: string; incidencia?: string | null } | null | undefined): string | null {
  return row?.estado === "cancelada" ? null : row?.incidencia ?? null;
}

/** Read-only partition for Agenda summaries, without changing stored notes. */
export function sessionNotePresentation<T extends NoteRow>(rows: readonly T[]) {
  const active = rows.filter((row) => row.estado !== "cancelada");
  const cancelled = rows.filter((row) => row.estado === "cancelada");
  return { active, cancelled, nota: active.find((row) => row.incidencia?.trim())?.incidencia ?? null };
}