import { clientCancellationFields } from "./session-state";

export interface DraftCancellation {
  id: string;
  clientId: string;
  /** Existing reservation to cancel at Save; absent for a new draft client. */
  sessionId?: string;
  noContabilizar: boolean;
  incidencia?: string;
}

/** Live cache rows only initialize an editor; refreshes cannot alter its draft. */
export function retainSessionEditorRows<T>(snapshot: { key: string | null; rows: T[] }, key: string | null, rows: T[]) {
  return snapshot.key === key ? snapshot : { key, rows: key === null ? [] : [...rows] };
}

/** Initialize every exact-block attendee, regardless of legacy occupancy/recurrence metadata. */
export function sessionClientPickerDraft(rows: readonly { estado: string; client_id: string | null; titulo?: string | null }[], capacity: number) {
  const active = rows.filter((row) => row.estado !== "cancelada");
  const ids = active.map((row) => row.client_id).filter((id): id is string => !!id);
  const names = active.filter((row) => !row.client_id && row.titulo?.trim()).map((row) => row.titulo?.trim() ?? "");
  const size = Math.max(capacity, ids.length + names.length);
  const clientIds: (string | null)[] = [...ids, ...Array.from({ length: size - ids.length }, () => null)];
  const texts = Array.from({ length: size }, (_, index) => names[index - ids.length] ?? "");
  return { clientIds, texts, firstName: ids.length === 0 ? texts[0] ?? "" : "" };
}

/** Resize free rows without moving a selected client into an earlier empty row. */
export function resizeClientPickerRows(selected: (string | null)[], count: number) {
  const next = [...selected];
  const size = Math.max(0, count);
  while (next.length > size) {
    const empty = next.lastIndexOf(null);
    if (empty < 0) return next.slice(0, size);
    next.splice(empty, 1);
  }
  return [...next, ...Array.from({ length: size - next.length }, () => null)];
}

/** A cancelled session's edited incidence is local, never a recurring-series note. */
export function sessionIncidenceEdits(edited: string | null, cancelled: boolean) {
  return {
    current: { incidencia: edited },
    future: cancelled ? {} : { incidencia: edited },
  };
}

export function cancelDraftClient(selected: (string | null)[], cancelled: DraftCancellation[], clientId: string, pending: boolean, defaultNoCount: boolean, incidencia?: string) {
  return {
    selected: selected.map((id) => id === clientId ? null : id),
    cancelled: [...cancelled, { id: crypto.randomUUID(), clientId, incidencia, noContabilizar: clientCancellationFields(pending, defaultNoCount).no_contabilizar }],
  };
}

/** A typed-in name in a row without a selected client occupies a place as free text. */
export function draftClientNames(selected: (string | null)[], texts: string[]): string[] {
  return selected.map((id, i) => (id ? "" : (texts[i] ?? "").trim())).filter(Boolean);
}

/** Empty sessions get a placeholder only when there is no cancellation row. */
export function draftSessionMembers(selected: (string | null)[], cancelled: DraftCancellation[], reservedNote?: string | null) {
  const active = selected.filter((id): id is string => !!id).map((clientId) => ({ clientId, cancellation: null as DraftCancellation | null }));
  const rows: { clientId: string | null; cancellation: DraftCancellation | null }[] = [...active, ...cancelled.map((cancellation) => ({ clientId: cancellation.clientId, cancellation }))];
  if (!active.length && cancelled.length && reservedNote?.trim()) rows.push({ clientId: null, cancellation: null });
  return rows.length ? rows : [{ clientId: null, cancellation: null }];
}
/** Derive saved membership without mutating persisted rows while editing. */
export function sessionDraftChanges<T extends { id: string; estado: string; client_id: string | null }>(rows: T[], removedIds: string[], cancellations: DraftCancellation[]) {
  const removed = new Set(removedIds);
  const cancelled = new Set(cancellations.map((c) => c.sessionId).filter(Boolean));
  return {
    active: rows.filter((r) => r.estado !== "cancelada" && !removed.has(r.id) && !cancelled.has(r.id)),
    removed: rows.filter((r) => removed.has(r.id) && !cancelled.has(r.id)),
    cancelled: rows.filter((r) => r.estado === "cancelada" || cancelled.has(r.id)),
  };
}
