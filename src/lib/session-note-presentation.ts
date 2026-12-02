type NoteRow = {
  id: string;
  estado?: string;
  client_id?: string | null;
  titulo?: string | null;
  incidencia?: string | null;
  booking_tipo?: string | null;
  __cola?: boolean;
  __queueOrder?: number;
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

/** Display-only priority; never use this to initialize or persist shared editor notes. */
export function sessionProtagonistPresentation<T extends NoteRow>(rows: readonly T[], queueCount = 0) {
  const partition = sessionNotePresentation(rows);
  const named = (row: T) => !!(row.client_id || row.titulo?.trim());
  const queued = (row: T) => row.booking_tipo === "cola" || !!row.__cola;
  const reserved = partition.active.filter((row) => (named(row) || row.incidencia?.trim()) && !queued(row));
  const queue = partition.active.filter((row) => named(row) && queued(row))
    .sort((a, b) => (a.__queueOrder ?? Number.MAX_SAFE_INTEGER) - (b.__queueOrder ?? Number.MAX_SAFE_INTEGER));
  const protagonists = reserved.length ? reserved : queue.length || queueCount > 0 ? queue.slice(0, 1) : partition.cancelled.filter(named);
  const kind = reserved.length ? "reservados" : queue.length || queueCount > 0 ? "cola" : protagonists.length ? "cancelados" : "vacia";
  const notes = (kind === "vacia" ? partition.active : protagonists).flatMap((row) => row.incidencia?.trim() ? [row.incidencia.trim()] : []);
  const queueTotal = Math.max(queueCount, queue.length);
  const queueBadgeCount = kind === "reservados" ? queueTotal : kind === "cola" ? Math.max(0, queueTotal - 1) : 0;
  const cancelledBadgeCount = kind === "reservados" || kind === "cola" ? partition.cancelled.filter(named).length : 0;
  return { ...partition, protagonists: protagonists.filter(named), kind, nota: [...new Set(notes)].join("\n") || null, noteOnlyReserved: kind === "reservados" && !reserved.some(named), queueBadgeCount, cancelledBadgeCount };
}