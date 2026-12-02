import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { isSelfBooking } from "@/components/agenda/online-booking";
import { cancellationNotice, withCancellationReason } from "./centre-cancellation";

/** Removes only the stored booking, never saving session-editor drafts or deleting the slot. */
export const cancelOnlineReservation = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({
    sessionId: z.string().uuid(),
    motivo: z.string().trim().min(1, "Indica el motivo de la cancelación"),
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
    const { data: booking, error: readError } = await db.from("sessions").select("*").eq("id", data.sessionId).maybeSingle();
    if (readError) throw readError;
    if (!booking) return { removedId: data.sessionId };
    if (!isSelfBooking(booking) || !booking.slot_instance_id || booking.estado !== "reservada") throw new Error("Esta reserva online ya no está disponible");
    const { crearNotificaciones, describeSesion, resolverAvisoCentro } = await import("./notificaciones.server");
    if (booking.por_confirmar) await resolverAvisoCentro(centroId, booking.id, "denegada");
    const { data: deleted, error: deleteError } = await db.from("sessions").delete().eq("id", booking.id).eq("estado", "reservada").select("id");
    if (deleteError) throw deleteError;
    if (!deleted?.length) return { removedId: booking.id };
    const { data: service } = await db.from("servicios").select("nombre").eq("slug", booking.servicio_slug ?? "").maybeSingle();
    const notice = cancellationNotice("centro", service?.nombre ?? "tu sesión", describeSesion(booking.fecha, booking.hora_inicio));
    await crearNotificaciones([{
      userId: booking.booked_by_user_id, tipo: "reserva_cancelada", titulo: notice.titulo,
      mensaje: withCancellationReason(notice.mensaje, data.motivo),
    }], centroId);
    const { ofrecerPlazaSiguiente } = await import("./cola-espera.server");
    await ofrecerPlazaSiguiente(centroId, `hueco|${booking.slot_instance_id}`);
    return { removedId: booking.id };
  });