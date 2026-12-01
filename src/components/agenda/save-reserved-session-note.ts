import { supabase, type Session } from "@/lib/db";
import { needsReservedNoteRow } from "@/lib/reserved-session-note";
import { commitAgendaRows } from "@/lib/agenda-session-cache";
import { sessionReplacementId } from "@/lib/session-replacement";
import type { QueryClient } from "@tanstack/react-query";

/** Save-only note carrier: preserve cancelled rows and their individual incidences. */
export async function saveReservedSessionNote(qc: QueryClient, rows: Session[], base: Session, note: string | null | undefined) {
  if (!needsReservedNoteRow(rows, note)) return rows;
  const { data, error } = await supabase.from("sessions").insert({
    fecha: base.fecha, hora_inicio: base.hora_inicio, hora_fin: base.hora_fin,
    servicio_slug: base.servicio_slug, trainer_id: base.trainer_id,
    client_id: null, titulo: null, incidencia: note?.trim() || null,
    estado: "reservada", por_confirmar: false, no_contabilizar: true,
    booking_tipo: "centro", ocupacion: base.ocupacion,
    recurrencia_id: base.recurrencia_id, slot_instance_id: base.slot_instance_id,
    group_id: base.group_id, plazas: base.plazas,
    reemplaza_session_id: sessionReplacementId(base, rows),
  }).select("*").single();
  if (error) throw error;
  const created = data as Session;
  commitAgendaRows(qc, [created]);
  return [...rows, created];
}