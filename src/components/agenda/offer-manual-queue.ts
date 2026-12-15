import { supabase } from "@/lib/db";
import { manualQueueKey } from "@/lib/manual-queue-key";
import { ofrecerPlazasLiberadas } from "@/lib/notificaciones.functions";

/**
 * After a save that may free a place in a manual Agenda session, offer it to its
 * queue. Reads the key again because deleting the anchored row moves the queue to
 * another row of the same block; offering is a no-op while the session is full.
 */
export async function offerManualQueuePlaces(sessionIds: readonly string[]): Promise<void> {
  const ids = [...new Set(sessionIds.filter(Boolean))];
  if (!ids.length) return;
  const { data } = await supabase.from("reserva_cola").select("clave")
    .in("clave", ids.map(manualQueueKey)).in("estado", ["en_cola", "ofrecida"]);
  const claves = [...new Set((data ?? []).map((row) => row.clave))];
  if (claves.length) await ofrecerPlazasLiberadas({ data: { claves } });
}
