import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { cancellationNotice, cancellationNotificationType, withCancellationReason } from "./centre-cancellation";
import { isSelfBooking } from "@/components/agenda/online-booking";

/**
 * Avisa a los clientes cuyas reservas han sido canceladas por el administrador.
 * Solo ejecutable por administradores.
 */
export const notificarReservasCanceladas = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({
      sessionIds: z.array(z.string().uuid()).min(1).max(50),
      motivo: z.string().trim().optional(),
      // "cliente" = el centro ha marcado «Cliente cancela»: se avisa de que lo gestionó por él.
      origen: z.enum(["centro", "cliente"]).optional(),
    }).parse(d),
  )
  .handler(async ({ data, context }) => {
    const { data: isAdmin } = await context.supabase.rpc("has_role", {
      _user_id: context.userId,
      _role: "admin",
    });
    if (!isAdmin) throw new Error("Solo administradores");

    const { centroDb, getCentroIdForUser } = await import("./centro-scope.server");
    const centroId = await getCentroIdForUser(context.userId);
    const supabaseAdmin = centroDb(centroId);
    const { crearNotificaciones, describeSesion } = await import("./notificaciones.server");

    const { data: rows } = await supabaseAdmin
      .from("sessions")
      .select("id,fecha,hora_inicio,titulo,servicio_slug,client_id,estado,booking_tipo,booked_by_user_id,por_confirmar,group_id,trainer_id,slot_instance_id")
      .in("id", data.sessionIds);
    const { data: cfgRow } = await supabaseAdmin
      .from("center_config")
      .select("nombre")
      .eq("id", true)
      .maybeSingle();
    const centroNombre = (cfgRow as { nombre?: string } | null)?.nombre || "El centro";

    const servicioSlugs = [
      ...new Set((rows ?? []).map((r) => r.servicio_slug).filter((slug): slug is string => !!slug)),
    ];
    const { data: servicios } = servicioSlugs.length
      ? await supabaseAdmin.from("servicios").select("slug,nombre").in("slug", servicioSlugs)
      : { data: [] };
    const nombreServicio = new Map((servicios ?? []).map((s) => [s.slug, s.nombre]));

    const items = (rows ?? [])
      .filter(isSelfBooking)
      .map((r) => {
        const donde =
          (r.servicio_slug ? nombreServicio.get(r.servicio_slug) : null) ?? r.titulo ?? "tu sesión";
        // Eliminar por el centro no es denegar una solicitud ni una oferta de cola.
        if (cancellationNotificationType(!!r.por_confirmar, data.origen) === "reserva_denegada") {
          const cuando = describeSesion(r.fecha, r.hora_inicio).replace(" · ", " a las ");
          return {
            userId: r.booked_by_user_id,
            tipo: "reserva_denegada",
            titulo: "Reserva no confirmada",
            mensaje: withCancellationReason(`${centroNombre} no ha podido confirmar tu reserva de ${donde} el ${cuando}`, data.motivo),
          };
        }
        const aviso = cancellationNotice(data.origen, donde, describeSesion(r.fecha, r.hora_inicio));
        return {
          userId: r.booked_by_user_id,
          tipo: "reserva_cancelada",
          titulo: aviso.titulo,
          // La incidencia de «Cliente cancela» es interna del centro.
          mensaje: data.origen === "cliente" ? aviso.mensaje : withCancellationReason(aviso.mensaje, data.motivo),
        };
      });

    // Los avisos de "confirmar/denegar" del centro para estas sesiones ya no aplican.
    const pendientesIds = (rows ?? []).filter((r) => r.por_confirmar).map((r) => r.id);
    const { resolverAvisoCentro } = await import("./notificaciones.server");
    for (const id of pendientesIds) await resolverAvisoCentro(centroId, id, "denegada");

    await crearNotificaciones(items, centroId);
    // Claves de cola de las plazas que se liberan: el cliente llama a
    // ofrecerPlazasLiberadas tras quitar la reserva para avisar al siguiente.
    const { claveDeSesion } = await import("./cola-espera.server");
    const claves: string[] = [];
    for (const r of (rows ?? []) as any[]) {
      const clave = await claveDeSesion(centroId, r);
      if (clave && !claves.includes(clave)) claves.push(clave);
    }
    return { notified: items.length, claves };
  });

/** Ofrece al primero de la cola las plazas liberadas por el centro. */
export const ofrecerPlazasLiberadas = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ claves: z.array(z.string().min(1).max(200)).max(50) }).parse(d))
  .handler(async ({ data, context }) => {
    const { data: isAdmin } = await context.supabase.rpc("has_role", { _user_id: context.userId, _role: "admin" });
    if (!isAdmin) throw new Error("Solo administradores");
    const { getCentroIdForUser } = await import("./centro-scope.server");
    const centroId = await getCentroIdForUser(context.userId);
    const { ofrecerPlazaSiguiente } = await import("./cola-espera.server");
    for (const clave of data.claves) await ofrecerPlazaSiguiente(centroId, clave);
    return { ok: true };
  });

/**
 * Avisa a los clientes con acceso al portal de que el centro les ha reservado
 * manualmente una sesión desde la agenda.
 */
export const notificarSesionesAsignadas = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        sesiones: z
          .array(
            z.object({
              clientId: z.string().uuid(),
              fecha: z.string(),
              hora: z.string(),
            }),
          )
          .min(1)
          .max(100),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const { data: isAdmin } = await context.supabase.rpc("has_role", {
      _user_id: context.userId,
      _role: "admin",
    });
    const { data: isTrainer } = await context.supabase.rpc("has_role", {
      _user_id: context.userId,
      _role: "entrenador",
    });
    if (!isAdmin && !isTrainer) throw new Error("Sin permiso");

    const { centroDb, getCentroIdForUser } = await import("./centro-scope.server");
    const centroId = await getCentroIdForUser(context.userId);
    const supabaseAdmin = centroDb(centroId);
    const { crearNotificaciones, describeSesion } = await import("./notificaciones.server");

    const clientIds = [...new Set(data.sesiones.map((s) => s.clientId))];
    const { data: perfiles } = await supabaseAdmin
      .from("client_profiles")
      .select("id,client_id,activo")
      .in("client_id", clientIds);
    const userByClient = new Map(
      (perfiles ?? [])
        .filter((p) => p.activo && p.client_id)
        .map((p) => [p.client_id as string, p.id]),
    );
    if (!userByClient.size) return { notified: 0 };

    const { data: cfg } = await supabaseAdmin
      .from("center_config")
      .select("nombre")
      .eq("id", true)
      .maybeSingle();
    const centro = (cfg as { nombre?: string } | null)?.nombre || "El centro";

    const items = data.sesiones
      .map((s) => ({ userId: userByClient.get(s.clientId), s }))
      .filter((x) => !!x.userId)
      .map(({ userId, s }) => ({
        userId,
        tipo: "sesion_asignada",
        titulo: "Nueva sesión reservada",
        mensaje: `${centro} te ha reservado una sesión el ${describeSesion(s.fecha, s.hora).replace(" · ", " a las ")}`,
      }));

    await crearNotificaciones(items, centroId);
    return { notified: items.length };
  });

/**
 * Marca una reserva ya confirmada como "pendiente de confirmar": el cliente
 * la verá como pendiente en su portal y recibe un aviso en el buzón.
 */
export const marcarReservaPorConfirmar = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ sessionId: z.string().uuid() }).parse(d),
  )
  .handler(async ({ data, context }) => {
    const [{ data: isAdmin }, { data: isTrainer }] = await Promise.all([
      context.supabase.rpc("has_role", { _user_id: context.userId, _role: "admin" }),
      context.supabase.rpc("has_role", { _user_id: context.userId, _role: "entrenador" }),
    ]);
    if (!isAdmin && !isTrainer) throw new Error("Sin permiso");

    const { centroDb, getCentroIdForUser } = await import("./centro-scope.server");
    const centroId = await getCentroIdForUser(context.userId);
    const supabaseAdmin = centroDb(centroId);
    const { crearNotificaciones, describeSesion } = await import("./notificaciones.server");

    const { data: row } = await supabaseAdmin
      .from("sessions")
      .select("id,fecha,hora_inicio,titulo,servicio_slug,booked_by_user_id,estado")
      .eq("id", data.sessionId)
      .maybeSingle();
    if (!row) return { ok: false as const, reason: "no_existe" as const };

    await supabaseAdmin
      .from("sessions")
      .update({ por_confirmar: true, estado: "reservada" as never })
      .eq("id", data.sessionId);

    const { data: cfg } = await supabaseAdmin
      .from("center_config")
      .select("nombre")
      .eq("id", true)
      .maybeSingle();
    const centro = (cfg as { nombre?: string } | null)?.nombre || "El centro";
    const cuando = describeSesion(row.fecha, row.hora_inicio).replace(" · ", " a las ");
    const donde = row.titulo || row.servicio_slug || "tu sesión";

    if (row.booked_by_user_id) {
      await crearNotificaciones(
        [
          {
            userId: row.booked_by_user_id,
            tipo: "reserva_pendiente",
            titulo: "Reserva pendiente de confirmar",
            mensaje: `${centro} ha dejado pendiente de confirmar tu reserva de ${donde} el ${cuando}`,
          },
        ],
        centroId,
      );
    }
    return { ok: true as const };
  });

/**
 * Confirma o deniega una reserva pendiente hecha por un cliente.
 * Confirmar: la sesión se queda en la agenda sin "por confirmar".
 * Denegar: la sesión se elimina (o la plaza del grupo queda libre).
 * En ambos casos se avisa al cliente en su buzón.
 */
export const resolverReservaPendiente = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        sessionId: z.string().uuid(),
        accion: z.enum(["confirmar", "denegar"]),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const [{ data: isAdmin }, { data: isTrainer }] = await Promise.all([
      context.supabase.rpc("has_role", { _user_id: context.userId, _role: "admin" }),
      context.supabase.rpc("has_role", { _user_id: context.userId, _role: "entrenador" }),
    ]);
    if (!isAdmin && !isTrainer) throw new Error("Sin permiso");

    const { centroDb, getCentroIdForUser } = await import("./centro-scope.server");
    const centroId = await getCentroIdForUser(context.userId);
    const supabaseAdmin = centroDb(centroId);
    const { crearNotificaciones, describeSesion } = await import("./notificaciones.server");

    const { data: row } = await supabaseAdmin
      .from("sessions")
      .select("id,group_id,fecha,hora_inicio,titulo,servicio_slug,trainer_id,booked_by_user_id,por_confirmar,slot_instance_id")
      .eq("id", data.sessionId)
      .maybeSingle();
    if (!row) return { ok: false as const, reason: "no_existe" as const };
    if (row.por_confirmar !== true) {
      return { ok: false as const, reason: "ya_resuelta" as const };
    }

    const { data: cfg } = await supabaseAdmin
      .from("center_config")
      .select("nombre")
      .eq("id", true)
      .maybeSingle();
    const centro = (cfg as { nombre?: string } | null)?.nombre || "El centro";
    const cuando = describeSesion(row.fecha, row.hora_inicio).replace(" · ", " a las ");
    const donde = row.titulo || row.servicio_slug || "tu sesión";

    const { resolverAvisoCentro } = await import("./notificaciones.server");
    await resolverAvisoCentro(
      centroId,
      data.sessionId,
      data.accion === "confirmar" ? "confirmada" : "denegada",
    );

    if (data.accion === "confirmar") {
      await supabaseAdmin
        .from("sessions")
        .update({ por_confirmar: false })
        .eq("id", data.sessionId);
    } else if (row.group_id) {
      const { count } = await supabaseAdmin
        .from("sessions")
        .select("id", { count: "exact", head: true })
        .eq("group_id", row.group_id)
        .eq("fecha", row.fecha)
        .eq("hora_inicio", row.hora_inicio);
      if ((count ?? 0) <= 1) {
        await supabaseAdmin
          .from("sessions")
          .update({
            client_id: null,
            booked_by_user_id: null,
            booking_tipo: null,
            por_confirmar: false,
          })
          .eq("id", data.sessionId);
      } else {
        await supabaseAdmin.from("sessions").delete().eq("id", data.sessionId);
      }
    } else {
      await supabaseAdmin.from("sessions").delete().eq("id", data.sessionId);
    }

    if (data.accion === "denegar") {
      // La plaza liberada se ofrece al primero de la cola de espera.
      const { claveDeSesion, ofrecerPlazaSiguiente } = await import("./cola-espera.server");
      const clave = await claveDeSesion(centroId, row);
      if (clave) await ofrecerPlazaSiguiente(centroId, clave);
    }

    if (row.booked_by_user_id) {
      await crearNotificaciones(
        [
          {
            userId: row.booked_by_user_id,
            tipo: data.accion === "confirmar" ? "reserva_confirmada" : "reserva_denegada",
            titulo:
              data.accion === "confirmar" ? "Reserva confirmada" : "Reserva no confirmada",
            mensaje:
              data.accion === "confirmar"
                ? `${centro} ha confirmado tu reserva de ${donde} el ${cuando}`
                : `${centro} no ha podido confirmar tu reserva de ${donde} el ${cuando}`,
          },
        ],
        centroId,
      );
    }

    return { ok: true as const, accion: data.accion };
  });

/**
 * Deniega las reservas pendientes de confirmar cuya sesión ya ha empezado.
 * Lo puede lanzar cualquier usuario del centro (se ejecuta periódicamente).
 */
export const procesarPendientesVencidas = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { getCentroIdForUser } = await import("./centro-scope.server");
    const centroId = await getCentroIdForUser(context.userId);
    if (!centroId) return { denegadas: 0 };
    const { denegarPendientesVencidas } = await import("./pendientes-vencidas.server");
    return { denegadas: await denegarPendientesVencidas(centroId) };
  });
