type Repetition = {
  recurrencia_id: string | null;
  fecha: string;
  client_id: string | null;
  titulo?: string | null;
};

/** An existing occurrence owns its date, even if moved or cancelled. */
export function missingSessionRepetitions<T extends Repetition>(
  candidates: T[],
  existing: { recurrencia_id: string | null; fecha: string }[],
): T[] {
  const occupied = new Set(existing.filter((row) => row.recurrencia_id).map((row) => JSON.stringify([row.recurrencia_id, row.fecha])));
  const members = new Set<string>();
  return candidates.filter((row) => {
    if (!row.recurrencia_id) return false;
    if (occupied.has(JSON.stringify([row.recurrencia_id, row.fecha]))) return false;
    const key = JSON.stringify([row.recurrencia_id, row.fecha, row.client_id, row.client_id ? null : row.titulo?.trim() || null]);
    if (members.has(key)) return false;
    members.add(key);
    return true;
  });
}

export function missingSlotRepetitions<T extends { service_slot_id: string | null; fecha: string }>(candidates: T[], existing: { service_slot_id: string | null; fecha: string }[]): T[] {
  const occupied = new Set(existing.filter((row) => row.service_slot_id).map((row) => JSON.stringify([row.service_slot_id, row.fecha])));
  return candidates.filter((row) => {
    if (!row.service_slot_id) return true;
    const key = JSON.stringify([row.service_slot_id, row.fecha]);
    if (occupied.has(key)) return false;
    occupied.add(key);
    return true;
  });
}