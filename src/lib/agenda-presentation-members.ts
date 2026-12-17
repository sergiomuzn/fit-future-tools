type AgendaRow = {
  id: string;
  estado?: string;
  slot_instance_id?: string | null;
  ocupacion?: number;
  recurrencia_id?: string | null;
  fecha?: string;
  hora_inicio?: string;
  hora_fin?: string;
  reemplaza_session_id?: string | null;
};

/** Presentation only: exact block plus explicitly replaced cancellations, never time-based merging. */
export function agendaPresentationMembers<T extends AgendaRow>(session: T, rows: readonly T[]): T[] {
  const exact = session.slot_instance_id
    ? rows.filter((row) => row.slot_instance_id === session.slot_instance_id)
    : session.ocupacion === 2 && session.recurrencia_id
      ? rows.filter((row) => row.ocupacion === 2 && row.recurrencia_id === session.recurrencia_id && row.fecha === session.fecha && row.hora_inicio === session.hora_inicio && row.hora_fin === session.hora_fin)
      : [session];
  const result = [...exact];
  const seen = new Set(result.map((row) => row.id));
  const byId = new Map(rows.map((row) => [row.id, row]));
  for (let i = 0; i < result.length; i++) {
    const row = result[i];
    const replaced = row?.reemplaza_session_id ? byId.get(row.reemplaza_session_id) : undefined;
    if (!replaced || replaced.estado !== "cancelada" || seen.has(replaced.id)) continue;
    seen.add(replaced.id);
    result.push(replaced);
  }
  // Safety net: any other cancellation explicitly linked to a cancellation of this card
  // belongs to the same session, so it can never split off as a duplicate card.
  for (let i = 0; i < result.length; i++) {
    const member = result[i];
    if (!member || member.estado !== "cancelada") continue;
    for (const row of rows) {
      if (row.estado !== "cancelada" || row.reemplaza_session_id !== member.id || seen.has(row.id)) continue;
      seen.add(row.id);
      result.push(row);
    }
  }
  return result;
}

/** Editors follow explicit links in either direction, including an empty note carrier. */
export function sessionEditorMembers<T extends AgendaRow>(session: T, rows: readonly T[]): T[] {
  const result = agendaPresentationMembers(session, rows);
  const seen = new Set(result.map((row) => row.id));
  for (let i = 0; i < result.length; i++) {
    const member = result[i];
    if (!member) continue;
    for (const linked of agendaPresentationMembers(member, rows)) {
      if (!seen.has(linked.id)) { seen.add(linked.id); result.push(linked); }
    }
    for (const linked of rows) {
      if (linked.reemplaza_session_id === member.id && !seen.has(linked.id)) {
        seen.add(linked.id); result.push(linked);
      }
    }
  }
  return result;
}

/** Add waiting clients only to display rows; they never reserve or persist a place. */
export function agendaQueuePresentationMembers<T extends { id: string }>(session: T, members: readonly T[], queue: readonly { id: string; client_id: string }[]) {
  const seen = new Set(members.map((row) => row.id));
  const order = new Map(queue.map((row, index) => [`cola-${row.id}`, index]));
  const orderedMembers = members.map((row) => {
    const position = order.get(row.id);
    return position === undefined ? row : { ...row, __queueOrder: position };
  });
  return [...orderedMembers, ...queue.filter((row) => !seen.has(`cola-${row.id}`)).map((row) => ({
    ...session, id: `cola-${row.id}`, client_id: row.client_id, titulo: null,
    incidencia: null, estado: "reservada" as const, booking_tipo: "cola", __cola: true,
    __queueOrder: order.get(`cola-${row.id}`) ?? Number.MAX_SAFE_INTEGER,
  }))];
}