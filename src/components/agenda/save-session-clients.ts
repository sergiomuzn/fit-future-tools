import { supabase, type Session } from "@/lib/db";
import { commitAgendaRows, removeAgendaRows } from "@/lib/agenda-session-cache";
import { sessionDraftChanges } from "@/lib/session-draft-clients";
import { clientRemovalAction, EMPTY_SESSION_CLIENT } from "./remove-session-client";
import { notificarReservasCanceladas, notificarSesionesAsignadas, ofrecerPlazasLiberadas } from "@/lib/notificaciones.functions";
import { isSelfBooking, sessionQueueKey } from "./online-booking";
import { validCancellationReason } from "@/lib/centre-cancellation";
import type { HuecoPanelDraft } from "./hueco-panel";
import type { QueryClient } from "@tanstack/react-query";
import { reservedSessionPlaces } from "@/lib/session-places";
import { newCancellationIncidence } from "@/lib/reserved-session-note";
import { saveReservedSessionNote } from "./save-reserved-session-note";
import { sessionReplacementId } from "@/lib/session-replacement";
import { offerManualQueuePlaces } from "./offer-manual-queue";

/** Called only by Save: edit-time actions never write rows or emit notices. */
export async function saveSessionClients(qc: QueryClient, rows: Session[], draft: HuecoPanelDraft, base: Session) {
  const changes = sessionDraftChanges(rows, draft.removedSessionIds, draft.cancelledClients);
  for (const row of changes.removed) {
    if (isSelfBooking(row) && !validCancellationReason(draft.removalReasons?.[row.id] ?? "")) throw new Error("Indica el motivo de la cancelación de la reserva online.");
  }
  let next = [...rows];
  const notices: string[] = [];
  const queueKeys = new Set<string>();
  // Buffer cache writes and publish them once, so the Agenda never renders a
  // half-saved block (e.g. members split between old and new grouping).
  const committed = new Map<string, Session>();
  const removedIds: string[] = [];
  const accept = (row: Session) => { next = [...next.filter((r) => r.id !== row.id), row]; committed.set(row.id, row); };
  try {
  for (const c of draft.cancelledClients.filter((c) => c.sessionId)) {
    const original = rows.find((r) => r.id === c.sessionId);
    if (!original) throw new Error("La reserva ya no está disponible. Vuelve a abrir la sesión.");
    if (original.por_confirmar) {
      const { error } = await supabase.from("sessions").update({ por_confirmar: false }).eq("id", original.id);
      if (error) throw error;
    }
    const { data, error } = await supabase.from("sessions").update({ estado: "cancelada", por_confirmar: false, no_contabilizar: c.noContabilizar, incidencia: newCancellationIncidence(c.incidencia) }).eq("id", original.id).select("*").single();
    if (error) throw error;
    accept(data as Session); notices.push(original.id);
    const key = sessionQueueKey(original); if (key) queueKeys.add(key);
  }
  const newCancellations = draft.cancelledClients.filter((c) => !c.sessionId);
  for (const original of changes.removed) {
    const others = next.filter((r) => r.id !== original.id && !draft.removedSessionIds.includes(r.id));
    const keepsCancellation = next.some((r) => r.estado === "cancelada") || newCancellations.length > 0;
    const action = clientRemovalAction(!!base.slot_instance_id, reservedSessionPlaces(others), keepsCancellation);
    if (isSelfBooking(original)) {
      await notificarReservasCanceladas({ data: { sessionIds: [original.id], motivo: draft.removalReasons?.[original.id] } });
    }
    const key = sessionQueueKey(original); if (key) queueKeys.add(key);
    if (action === "clear") {
      const { data, error } = await supabase.from("sessions").update(EMPTY_SESSION_CLIENT).eq("id", original.id).select("*").single();
      if (error) throw error; accept(data as Session);
    } else {
      const { error } = await supabase.from("sessions").delete().eq("id", original.id);
      if (error) throw error;
      next = next.filter((r) => r.id !== original.id); committed.delete(original.id); removedIds.push(original.id);
    }
  }
  const additions = draft.clientIds.map((clientId) => ({ clientId, cancellation: null as typeof newCancellations[number] | null, nombre: null as string | null }));
  // Nombres escritos a mano: ocupan plaza sin cliente registrado (titulo).
  const nameAdditions = (draft.clientNames ?? []).map((nombre) => ({ clientId: null as string | null, cancellation: null as typeof newCancellations[number] | null, nombre }));
  const members = [...additions, ...nameAdditions, ...newCancellations.map((cancellation) => ({ clientId: cancellation.clientId as string | null, cancellation, nombre: null as string | null }))];
  let rec = base.recurrencia_id;
  // Cancelled rows never turn a single-place session into a group.
  const grouped = !base.slot_instance_id && (next.filter((r) => r.estado !== "cancelada" && !!r.client_id).length + additions.length + nameAdditions.length > 1 || (draft.plazas ?? 1) > 1);
  if (grouped) {
    rec = rec ?? crypto.randomUUID();
    if (next.length) {
      const { data, error } = await supabase.from("sessions").update({ recurrencia_id: rec, ocupacion: 2 }).in("id", next.map((r) => r.id)).select("*");
      if (error) throw error; for (const row of data ?? []) accept(row as Session);
    }
  }
  for (const { clientId, cancellation, nombre } of members) {
    // Un hueco con nombre escrito a mano ya está ocupado: no se reutiliza.
    const empty = cancellation ? undefined : next.find((r) => !r.client_id && !r.titulo && r.estado !== "cancelada");
    const payload = {
      fecha: base.fecha, hora_inicio: `${draft.horaInicio}:00`, hora_fin: `${draft.horaFin}:00`,
      servicio_slug: draft.servicioSlug, trainer_id: draft.trainerId, client_id: clientId,
      titulo: clientId ? null : (nombre ?? null),
      estado: cancellation ? "cancelada" : draft.estado, por_confirmar: cancellation ? false : draft.porConfirmar,
      no_contabilizar: cancellation?.noContabilizar ?? false, tipo: !cancellation && clientId && draft.pruebaClientIds.includes(clientId) ? "prueba" : null,
      incidencia: cancellation ? newCancellationIncidence(cancellation.incidencia) : draft.notas || null, plazas: draft.plazas, booking_tipo: "centro",
      slot_instance_id: base.slot_instance_id ?? null, recurrencia_id: rec, ocupacion: grouped ? 2 : base.ocupacion,
      reemplaza_session_id: sessionReplacementId(base, next, empty),
    };
    const { data, error } = empty
      ? await supabase.from("sessions").update(payload as any).eq("id", empty.id).select("*").single()
      : await supabase.from("sessions").insert(payload as any).select("*").single();
    if (error) throw error; accept(data as Session);
    if (!cancellation && clientId) void notificarSesionesAsignadas({ data: { sesiones: [{ clientId, fecha: base.fecha, hora: payload.hora_inicio }] } }).catch(() => {});
  }
  for (const [id, value] of Object.entries(draft.noContabilizar)) {
    const { data, error } = await supabase.from("sessions").update({ no_contabilizar: value }).eq("id", id).select("*").single();
    if (error) throw error; accept(data as Session);
  }
  } finally {
    if (removedIds.length) removeAgendaRows(qc, removedIds);
    if (committed.size) commitAgendaRows(qc, [...committed.values()]);
  }
  // El centro ha marcado que ha cancelado el propio cliente: no se le avisa.
  if (notices.length) void notificarReservasCanceladas({ data: { sessionIds: notices, origen: "cliente" } }).catch(() => {});
  if (queueKeys.size) void ofrecerPlazasLiberadas({ data: { claves: [...queueKeys] } }).catch(() => {});
  // Manual sessions: a place freed here goes to the queue the centre built for them.
  const freed = draft.cancelledClients.some((c) => c.sessionId) || changes.removed.length > 0;
  if (freed && !base.slot_instance_id && !base.group_id) void offerManualQueuePlaces(next.map((row) => row.id)).catch(() => {});
  return saveReservedSessionNote(qc, next, base, draft.notas);
}