import type { Session } from "@/lib/db";

type SessionIdentity = Pick<Session, "id" | "estado" | "slot_instance_id"> & {
  reemplaza_session_id?: string | null;
};

/**
 * Manual sessions are independent; only an explicit link hides a cancellation:
 * the same propagated slot, or a row (active or cancelled) that replaces it (reemplaza_session_id).
 */
export function visibleAgendaSessions<T extends SessionIdentity>(sessions: T[]): T[] {
  const activos = sessions.filter((s) => s.estado !== "cancelada");
  const activeSlots = new Set(activos.flatMap((s) => (s.slot_instance_id ? [s.slot_instance_id] : [])));
  // A later cancellation that replaced an earlier one carries it as a member of the same card.
  const reemplazadas = new Set(sessions.flatMap((s) => (s.reemplaza_session_id ? [s.reemplaza_session_id] : [])));
  // Safety net: rows linked to the same cancellation are one session. A cancelled sibling
  // never gets its own card when an active sibling exists, and only one cancelled sibling leads.
  const activeTargets = reemplazadasPor(activos);
  const cancelledLead = new Map<string, string>();
  for (const s of sessions) {
    if (s.estado === "cancelada" && s.reemplaza_session_id && !reemplazadas.has(s.id) && !cancelledLead.has(s.reemplaza_session_id)) {
      cancelledLead.set(s.reemplaza_session_id, s.id);
    }
  }
  return sessions.filter((session) => {
    if (session.estado !== "cancelada") return true;
    if (reemplazadas.has(session.id)) return false;
    if (session.slot_instance_id) return !activeSlots.has(session.slot_instance_id);
    const target = session.reemplaza_session_id;
    if (target && (activeTargets.has(target) || cancelledLead.get(target) !== session.id)) return false;
    return true;
  });
}

function reemplazadasPor<T extends SessionIdentity>(rows: T[]) {
  return new Set(rows.flatMap((s) => (s.reemplaza_session_id ? [s.reemplaza_session_id] : [])));
}

/** Expand visible blocks without restoring cancellations replaced by active rows. */
export function expandVisibleAgendaBlocks<T extends SessionIdentity>(sessions: T[], blocks: T[][]): T[] {
  const eligible = new Set(visibleAgendaSessions(sessions).map((session) => session.id));
  const seen = new Set<string>();
  return blocks.flat().filter((session) => {
    if (!eligible.has(session.id) || seen.has(session.id)) return false;
    seen.add(session.id);
    return true;
  });
}
