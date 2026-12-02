import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { cancellationNotice, withCancellationReason } from "./centre-cancellation";

/** Deletes the exact slot, including offered places; never offers it to the next client. */
export const deleteSlotSession = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({
    slotInstanceId: z.string().uuid(),
    motivo: z.string().trim().min(1, "Indica el motivo de la eliminación"),
  }).parse(input))
  .handler(async ({ data, context }) => {
    const [{ data: admin }, { data: trainer }] = await Promise.all([
      context.supabase.rpc("has_role", { _user_id: context.userId, _role: "admin" }),
      context.supabase.rpc("has_role", { _user_id: context.userId, _role: "entrenador" }),
    ]);
    if (!admin && !trainer) throw new Error("Sin permiso");
    const { centroDb, getCentroIdForUser } = await import("./centro-scope.server");
    const centroId = await getCentroIdForUser(context.userId);
    const db = centroDb(centroId);
    const { data: slot, error: slotError } = await db.from("service_slot_instances").select("*").eq("id", data.slotInstanceId).maybeSingle();
    if (slotError) throw slotError;
    if (!slot) throw new Error("Sesión no encontrada");
    const clave = `hueco|${slot.id}`;
    const [{ data: bookings, error: bookingError }, { data: queue, error: queueError }, { data: service }] = await Promise.all([
      db.from("sessions").select("id,booked_by_user_id,estado,por_confirmar").eq("slot_instance_id", slot.id),
      db.from("reserva_cola").select("id,user_id").eq("clave", clave).in("estado", ["en_cola", "ofrecida"]),
      db.from("servicios").select("nombre").eq("slug", slot.servicio_slug).maybeSingle(),
    ]);
    if (bookingError) throw bookingError;
    if (queueError) throw queueError;
    const recipients = new Set([
      ...(bookings ?? []).filter((row) => row.estado !== "cancelada").map((row) => row.booked_by_user_id),
      ...(queue ?? []).map((row) => row.user_id),
    ].filter((id): id is string => !!id));
    // Disable before withdrawing offers so neither acceptance nor expiry can rebook it.
    const { error: disableError } = await db.from("service_slot_instances").update({ activo: false }).eq("id", slot.id);
    if (disableError) throw disableError;
    const { error: withdrawError } = await db.from("reserva_cola").update({ estado: "cancelada", expira_at: null }).eq("clave", clave).in("estado", ["en_cola", "ofrecida"]);
    if (withdrawError) throw withdrawError;
    const { resolverAvisoCentro, crearNotificaciones, describeSesion } = await import("./notificaciones.server");
    for (const row of bookings ?? []) if (row.por_confirmar) await resolverAvisoCentro(centroId, row.id, "denegada");
    const queueIds = (queue ?? []).map((row) => row.id);
    if (queueIds.length) {
      const { error } = await db.from("notificaciones").delete().in("session_id", queueIds);
      if (error) throw error;
    }
    const { error: deleteBookingsError } = await db.from("sessions").delete().eq("slot_instance_id", slot.id);
    if (deleteBookingsError) throw deleteBookingsError;
    const { error: deleteSlotError } = await db.from("service_slot_instances").delete().eq("id", slot.id);
    if (deleteSlotError) throw deleteSlotError;
    const notice = cancellationNotice("centro", service?.nombre ?? "tu sesión", describeSesion(slot.fecha, slot.hora_inicio));
    await crearNotificaciones([...recipients].map((userId) => ({
      userId, tipo: "reserva_cancelada", titulo: notice.titulo,
      mensaje: withCancellationReason(notice.mensaje, data.motivo),
    })), centroId);
    return { deletedIds: (bookings ?? []).map((row) => row.id), notified: recipients.size };
  });