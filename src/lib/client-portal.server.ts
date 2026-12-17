import { asignarReservasAHuecos } from "./slot-propagation-core";
import { supabaseAdmin as rootAdmin } from "@/integrations/supabase/client.server";
import { centroDb, getCentroIdForUser, getCentroIdOfRow } from "./centro-scope.server";
import { clientCanCancelBooking } from "./portal-cancel-policy";
import {
  parseAntelacion,
  parseAntelacionPorServicio,
  antelacionParaServicio,
  puedeReservarse,
  type AntelacionConfig,
} from "./booking-antelacion";
import {
  parseCancelacionMin,
  parseCancelacionPorServicio,
  cancelacionParaServicio,
  cancelaSinContabilizar,
  onlineCancellationFields,
  type CancelacionConfig,
} from "./cancelacion-antelacion";
import type {
  AccesoCliente,
  BonoResumen,
  BonoTipoCliente,
  ClaseGrupal,
  PortalProfile,
  ResumenCliente,
  SesionPersonal,
} from "./client-portal-types";

function iso(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function minutesBetween(a: string, b: string): number {
  const [ah, am] = a.split(":").map(Number);
  const [bh, bm] = b.split(":").map(Number);
  return bh * 60 + bm - (ah * 60 + am);
}

function hm(v: string): number {
  const [h, m] = v.slice(0, 5).split(":").map(Number);
  return h * 60 + m;
}

type DaySlot = { open: string; close: string } | null;
const DEFAULT_HORARIO_BASE: Record<string, DaySlot> = {
  "0": null,
  "1": { open: "06:45", close: "22:00" },
  "2": { open: "06:45", close: "22:00" },
  "3": { open: "06:45", close: "22:00" },
  "4": { open: "06:45", close: "22:00" },
  "5": { open: "06:45", close: "22:00" },
  "6": { open: "09:00", close: "14:00" },
};

/**
 * Devuelve un predicado que indica si el centro está abierto para el tramo
 * dado, teniendo en cuenta el horario base y los días especiales
 * (cerrado / horario especial) definidos en configuración → calendario.
 */
export async function buildAperturaFilter(centroId: string): Promise<
  (fecha: string, horaInicio: string, horaFin: string) => boolean
> {
  const supabaseAdmin = centroDb(centroId);
  const [{ data: cfg }, { data: specials }] = await Promise.all([
    supabaseAdmin.from("center_config").select("horario_base").eq("id", true).maybeSingle(),
    supabaseAdmin.from("special_days").select("fecha,tipo,hora_apertura,hora_cierre"),
  ]);
  const horario =
    ((cfg as { horario_base?: Record<string, DaySlot> } | null)?.horario_base as
      | Record<string, DaySlot>
      | undefined) ?? DEFAULT_HORARIO_BASE;
  const specialByDate = new Map(
    ((specials ?? []) as {
      fecha: string;
      tipo: string;
      hora_apertura: string | null;
      hora_cierre: string | null;
    }[]).map((s) => [s.fecha, s]),
  );

  return (fecha, horaInicio, horaFin) => {
    const sp = specialByDate.get(fecha);
    let ventana: { openMin: number; closeMin: number } | null = null;
    if (sp) {
      if (sp.tipo === "cerrado") return false;
      if (sp.hora_apertura && sp.hora_cierre) {
        ventana = { openMin: hm(sp.hora_apertura), closeMin: hm(sp.hora_cierre) };
      }
    }
    if (!ventana) {
      const base = horario[String(new Date(`${fecha}T00:00:00`).getDay())] ?? null;
      if (!base) return false;
      ventana = { openMin: hm(base.open), closeMin: hm(base.close) };
    }
    return hm(horaInicio) >= ventana.openMin && hm(horaFin) <= ventana.closeMin;
  };
}

/** Rango: hoy → domingo de la semana actual + 2 semanas. */
export function portalRange(): { from: string; to: string } {
  const today = new Date();
  const from = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const dow = from.getDay(); // 0 = domingo
  const daysToSunday = dow === 0 ? 0 : 7 - dow;
  const to = new Date(from);
  to.setDate(to.getDate() + daysToSunday + 14);
  return { from: iso(from), to: iso(to) };
}

/** Margen de antelación configurado (minutos) para reservas de clientes. */
export async function getAntelacionConfig(centroId: string): Promise<AntelacionConfig> {
  const supabaseAdmin = centroDb(centroId);
  const { data } = await supabaseAdmin
    .from("center_config")
    .select("avisos")
    .eq("id", true)
    .maybeSingle();
  const avisos = ((data as { avisos?: Record<string, unknown> } | null)?.avisos ?? {}) as {
    antelacion_reserva_min?: unknown;
    antelacion_reserva_por_servicio?: unknown;
  };
  return {
    general: parseAntelacion(avisos.antelacion_reserva_min),
    porServicio: parseAntelacionPorServicio(avisos.antelacion_reserva_por_servicio),
  };
}

export async function getAntelacionReservaMin(centroId: string): Promise<number> {
  return (await getAntelacionConfig(centroId)).general;
}

/** Margen de antelación configurado (minutos) para cancelaciones sin cargo. */
export async function getCancelacionConfig(centroId: string): Promise<CancelacionConfig> {
  const supabaseAdmin = centroDb(centroId);
  const { data } = await supabaseAdmin
    .from("center_config")
    .select("avisos")
    .eq("id", true)
    .maybeSingle();
  const avisos = ((data as { avisos?: Record<string, unknown> } | null)?.avisos ?? {}) as {
    cancelacion_antelacion_min?: unknown;
    cancelacion_antelacion_por_servicio?: unknown;
  };
  return {
    general: parseCancelacionMin(avisos.cancelacion_antelacion_min),
    porServicio: parseCancelacionPorServicio(avisos.cancelacion_antelacion_por_servicio),
  };
}


export async function getPortalProfile(userId: string): Promise<PortalProfile | null> {
  const supabaseAdmin = rootAdmin;
  const { data } = await supabaseAdmin
    .from("client_profiles")
    .select("id,nombre,email,bono_tipo,activo,acceso")
    .eq("id", userId)
    .maybeSingle();
  if (!data || !data.activo) return null;
  return {
    id: data.id,
    nombre: data.nombre,
    email: data.email,
    bonoTipo: data.bono_tipo as BonoTipoCliente,
    activo: data.activo,
    acceso: ((data as { acceso?: string }).acceso ?? "grupos") as AccesoCliente,
  };
}

/** client_id de la ficha asociada al usuario, o null si no tiene. */
async function getClientIdForUser(userId: string): Promise<string | null> {
  const supabaseAdmin = rootAdmin;
  const { data } = await supabaseAdmin
    .from("client_profiles")
    .select("client_id")
    .eq("id", userId)
    .maybeSingle();
  return data?.client_id ?? null;
}

async function requireClientRow(userId: string): Promise<string> {
  const supabaseAdmin = rootAdmin;
  const { data } = await supabaseAdmin
    .from("client_profiles")
    .select("client_id")
    .eq("id", userId)
    .maybeSingle();
  if (!data?.client_id) throw new Error("Tu cuenta no tiene ficha de cliente asociada");
  return data.client_id;
}

type Row = {
  id: string;
  group_id: string | null;
  fecha: string;
  hora_inicio: string;
  hora_fin: string;
  estado: string;
  client_id: string | null;
  trainer_id: string | null;
  titulo: string | null;
  booked_by_user_id: string | null;
  booking_tipo: string | null;
  recurrencia_id: string | null;
  no_contabilizar: boolean;
  por_confirmar: boolean;
  servicio_slug: string | null;
};

const FALLBACK_SERVICIO_PALETTE = [
  "#3CC0F3", "#7C6CF6", "#F59E0B", "#E959DE", "#14B8A6", "#F43F5E", "#22C55E", "#0EA5E9",
];

function defaultServicioColor(slug: string): string {
  let h = 0;
  for (let i = 0; i < slug.length; i++) h = (h * 31 + slug.charCodeAt(i)) >>> 0;
  return FALLBACK_SERVICIO_PALETTE[h % FALLBACK_SERVICIO_PALETTE.length];
}

async function loadBlocks(from: string, to: string, centroId: string) {
  const supabaseAdmin = centroDb(centroId);
  const [{ data: sessions }, { data: groups }, { data: trainers }] = await Promise.all([
    supabaseAdmin
      .from("sessions")
      .select(
        "id,group_id,fecha,hora_inicio,hora_fin,estado,client_id,trainer_id,titulo,booked_by_user_id,booking_tipo,recurrencia_id,no_contabilizar,por_confirmar,servicio_slug",
      )
      .eq("ocupacion", 2)
      .not("group_id", "is", null)
      .gte("fecha", from)
      .lte("fecha", to),
    supabaseAdmin.from("groups").select("id,nombre,capacidad,activo,acceso_clientes"),
    supabaseAdmin.from("trainers").select("id,nombre"),
  ]);
  const [{ data: cfgColores }, { data: servicios }] = await Promise.all([
    supabaseAdmin.from("center_config").select("colores").eq("id", true).maybeSingle(),
    supabaseAdmin.from("servicios").select("slug,nombre"),
  ]);
  const colores = ((cfgColores as { colores?: Record<string, string> } | null)?.colores) ?? {};
  const nombreServicio = new Map((servicios ?? []).map((s) => [s.slug as string, s.nombre as string]));
  const slugs = (servicios ?? []).map((s) => s.slug as string);
  const defaultGroupSlug =
    slugs.find((s) => s.includes("grupo")) ?? slugs[0] ?? null;


  const groupById = new Map((groups ?? []).map((g) => [g.id, g]));
  const trainerById = new Map((trainers ?? []).map((t) => [t.id, t]));
  const blocks = new Map<string, Row[]>();
  for (const s of (sessions ?? []) as Row[]) {
    if (s.estado === "cancelada") continue;
    const key = `${s.group_id}|${s.fecha}|${s.hora_inicio}`;
    const arr = blocks.get(key);
    if (arr) arr.push(s);
    else blocks.set(key, [s]);
  }
  return { blocks, groupById, trainerById, colores, defaultGroupSlug, nombreServicio };
}

export async function listUpcomingClasses(userId: string): Promise<ClaseGrupal[]> {
  const centroId = await getCentroIdForUser(userId);
  const { from, to } = portalRange();
  const [{ blocks, groupById, trainerById, colores, defaultGroupSlug, nombreServicio }, antelacion, clientId] =
    await Promise.all([loadBlocks(from, to, centroId), getAntelacionConfig(centroId), getClientIdForUser(userId)]);

  const out: ClaseGrupal[] = [];
  for (const [key, rows] of blocks) {
    const first = rows[0];
    const group = first.group_id ? groupById.get(first.group_id) : null;
    if (!group || group.activo === false || group.acceso_clientes === false) continue;
    const mine =
      rows.find((r) => r.booked_by_user_id === userId) ??
      (clientId ? (rows.find((r) => r.client_id === clientId) ?? null) : null);
    const trainerId = rows.find((r) => r.trainer_id)?.trainer_id ?? null;
    const slug =
      rows.find((r) => r.servicio_slug)?.servicio_slug ?? defaultGroupSlug ?? null;
    out.push({
      key,
      groupId: group.id,
      nombre: first.titulo || group.nombre,
      fecha: first.fecha,
      horaInicio: first.hora_inicio.slice(0, 5),
      horaFin: first.hora_fin.slice(0, 5),
      duracionMin: minutesBetween(first.hora_inicio, first.hora_fin),
      entrenador: trainerId ? (trainerById.get(trainerId)?.nombre ?? null) : null,
      capacidad: Math.max(1, group.capacidad ?? 1),
      ocupadas: rows.filter((r) => !!r.client_id).length,
      reservada: !!mine,
      porConfirmar: !!mine?.por_confirmar && mine?.estado === "reservada",
      asistida: mine?.estado === "realizada",
      miSesionId: mine?.id ?? null,
      servicioSlug: slug,
      servicioNombre: slug ? (nombreServicio.get(slug) ?? null) : null,
      reservable: puedeReservarse(
        first.fecha,
        first.hora_inicio,
        antelacionParaServicio(antelacion, slug),
      ),
      color: slug ? (colores[`srv:${slug}`] ?? defaultServicioColor(slug)) : null,
    });
  }

  out.push(...(await listPropagatedHuecos(userId)));
  out.push(...(await listManualQueueSessions(userId, centroId)));
  // Una sesión desaparece del portal en cuanto termina.
  const vigentes = out.filter((c) => !yaTerminada(c.fecha, c.horaFin));
  vigentes.sort((a, b) => (a.fecha + a.horaInicio).localeCompare(b.fecha + b.horaInicio));
  await enrichCola(vigentes, userId, centroId);
  return vigentes;
}

/** true si la sesión ya ha finalizado (hora de fin pasada, horario del centro). */
function yaTerminada(fecha: string, horaFin: string): boolean {
  const ahora = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Europe/Madrid",
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hour12: false,
  }).format(new Date()); // "YYYY-MM-DD HH:mm"
  return `${fecha} ${horaFin.slice(0, 5)}` <= ahora;
}

/** Añade a cada sesión el estado de su cola de espera para este cliente. */
async function enrichCola(clases: ClaseGrupal[], userId: string, centroId: string): Promise<void> {
  const { getColaConfig, procesarCaducidades, colaInfoParaUsuario } = await import(
    "./cola-espera.server"
  );
  const cfg = await getColaConfig(centroId);
  await procesarCaducidades(centroId);
  const { colaTiempoParaServicio } = await import("./cola-espera");
  const info = await colaInfoParaUsuario(centroId, userId);
  for (const c of clases) {
    const i = info.get(c.key);
    c.colaTotal = i?.total ?? 0;
    c.colaPosicion = i?.posicion ?? null;
    c.colaEstado = i?.estado ?? null;
    c.colaId = i?.colaId ?? null;
    c.colaExpiraAt = i?.expiraAt ?? null;
    c.colaAvisoMin = cfg.caducidadActiva
      ? colaTiempoParaServicio(cfg, c.servicioSlug)
      : null;
  }
}

/**
 * Sesiones manuales de Agenda en cuya cola el centro ha apuntado a este cliente.
 * Solo las ve él: no están propagadas y nunca se ofrecen a los demás.
 */
async function listManualQueueSessions(userId: string, centroId: string): Promise<ClaseGrupal[]> {
  const { misColasManuales } = await import("./cola-espera.server");
  const colas = await misColasManuales(centroId, userId);
  if (!colas.length) return [];
  const db = centroDb(centroId);
  const [{ data: trainers }, { data: cfgColores }, { data: servicios }, antelacion] = await Promise.all([
    db.from("trainers").select("id,nombre"),
    db.from("center_config").select("colores").eq("id", true).maybeSingle(),
    db.from("servicios").select("slug,nombre"),
    getAntelacionConfig(centroId),
  ]);
  const trainerById = new Map((trainers ?? []).map((t) => [t.id, t.nombre as string]));
  const colores = ((cfgColores as { colores?: Record<string, string> } | null)?.colores) ?? {};
  const nombreServicio = new Map((servicios ?? []).map((s) => [s.slug as string, s.nombre as string]));
  return colas.map(({ clave, block }) => {
    const base = block.active[0] ?? block.anchor;
    const slug = block.members.find((row) => row.servicio_slug)?.servicio_slug ?? null;
    const trainerId = block.active.find((row) => row.trainer_id)?.trainer_id ?? base.trainer_id;
    const nombre = (slug ? nombreServicio.get(slug) : null) ?? "Sesión";
    return {
      key: clave,
      groupId: "",
      nombre,
      fecha: base.fecha,
      horaInicio: base.hora_inicio.slice(0, 5),
      horaFin: base.hora_fin.slice(0, 5),
      duracionMin: minutesBetween(base.hora_inicio, base.hora_fin),
      entrenador: trainerId ? (trainerById.get(trainerId) ?? null) : null,
      capacidad: block.capacidad,
      ocupadas: block.ocupadas,
      reservada: false,
      porConfirmar: false,
      asistida: false,
      miSesionId: null,
      servicioSlug: slug,
      servicioNombre: slug ? (nombreServicio.get(slug) ?? slug) : null,
      reservable: puedeReservarse(base.fecha, base.hora_inicio, antelacionParaServicio(antelacion, slug)),
      color: slug ? (colores[`srv:${slug}`] ?? defaultServicioColor(slug)) : null,
    } satisfies ClaseGrupal;
  });
}

/**
 * El cliente confirma la plaza que la cola le ha ofrecido en una sesión manual.
 * Solo quien tiene la oferta puede entrar: la sesión no está publicada.
 */
async function bookManualSessionForUser(
  userId: string,
  clientId: string,
  profile: PortalProfile,
  key: string,
  centroId: string,
): Promise<void> {
  const db = centroDb(centroId);
  const { manualQueueBlock, assertQueueBooking } = await import("./cola-espera.server");
  const { MANUAL_QUEUE_PREFIX } = await import("./manual-queue-key");
  const block = await manualQueueBlock(centroId, key.slice(MANUAL_QUEUE_PREFIX.length));
  if (!block) throw new Error("Esta sesión ya no está disponible");
  const { data: oferta } = await db.from("reserva_cola").select("id")
    .eq("clave", key).eq("user_id", userId).eq("estado", "ofrecida").limit(1);
  if (!oferta?.length) throw new Error("Esta sesión no está disponible para reservar");
  const { anchor, active } = block;
  await assertReservable(anchor.fecha, anchor.hora_inicio, centroId, anchor.servicio_slug);
  if (active.some((row) => row.client_id === clientId)) throw new Error("Ya tienes esta reserva");
  if (block.ocupadas >= block.capacidad) throw new Error("Esta sesión está completa");
  await assertQueueBooking(centroId, key, userId, block.capacidad, block.ocupadas);

  const booking = {
    client_id: clientId,
    titulo: null,
    booked_by_user_id: userId,
    booking_tipo: profile.bonoTipo,
    por_confirmar: false,
  };
  const empty = active.find((row) => !row.client_id && !row.titulo);
  if (empty) {
    const { error } = await db.from("sessions").update(booking).eq("id", empty.id);
    if (error) throw new Error(error.message);
  } else {
    const base = active[0] ?? anchor;
    // Joining other attendees: same exact block identity as the Agenda editor uses.
    let recurrenciaId = base.recurrencia_id;
    let ocupacion = base.ocupacion;
    if (active.length) {
      recurrenciaId = recurrenciaId ?? crypto.randomUUID();
      ocupacion = 2;
      const { error } = await db.from("sessions")
        .update({ recurrencia_id: recurrenciaId, ocupacion }).in("id", active.map((row) => row.id));
      if (error) throw new Error(error.message);
    }
    // Link to the latest cancellation of the chain so earlier ones stay in the same session.
    const { sessionReplacementId } = await import("./session-replacement");
    const replacedId = sessionReplacementId({}, block.members);
    const { error } = await db.from("sessions").insert({
      ...booking,
      trainer_id: base.trainer_id,
      fecha: base.fecha,
      hora_inicio: base.hora_inicio,
      hora_fin: base.hora_fin,
      estado: "reservada",
      ocupacion,
      servicio_slug: base.servicio_slug,
      recurrencia_id: recurrenciaId,
      plazas: block.members.map((row) => row.plazas).find((n) => n != null) ?? null,
      // Only an explicit link ties the new booking to the cancellation it replaces.
      reemplaza_session_id: active.length ? null : replacedId,
    } as never);
    if (error) throw new Error(error.message);
  }

  const { crearNotificaciones, describeSesion } = await import("./notificaciones.server");
  await crearNotificaciones(
    [{
      targetRole: "admin",
      tipo: "reserva_creada",
      titulo: `Plaza de la cola confirmada por ${profile.nombre}`,
      mensaje: `en ${anchor.servicio_slug ?? "Sesión"} (${describeSesion(anchor.fecha, anchor.hora_inicio)})`,
    }],
    centroId,
  );
}

/**
 * Huecos de la semana tipo ya propagados a fechas concretas
 * (`service_slot_instances`): son las sesiones que el cliente puede reservar.
 */
export async function listPropagatedHuecos(userId: string): Promise<ClaseGrupal[]> {
  const centroId = await getCentroIdForUser(userId);
  const supabaseAdmin = centroDb(centroId);
  const { from, to } = portalRange();
  const [abierto, antelacion, clientId] = await Promise.all([
    buildAperturaFilter(centroId),
    getAntelacionConfig(centroId),
    getClientIdForUser(userId),
  ]);
  const [{ data: instancias }, { data: sesiones }, { data: trainers }, { data: cfgColores }, { data: servicios }] =
    await Promise.all([
      supabaseAdmin
        .from("service_slot_instances")
        .select("id,servicio_slug,fecha,hora_inicio,hora_fin,capacidad,trainer_id,activo")
        .eq("activo", true)
        .gte("fecha", from)
        .lte("fecha", to),
      supabaseAdmin
        .from("sessions")
        .select("id,fecha,hora_inicio,servicio_slug,trainer_id,client_id,estado,booked_by_user_id,booking_tipo,por_confirmar,slot_instance_id")
        .is("group_id", null)
        .gte("fecha", from)
        .lte("fecha", to)
        .neq("estado", "cancelada"),
      supabaseAdmin.from("trainers").select("id,nombre"),
      supabaseAdmin.from("center_config").select("colores").eq("id", true).maybeSingle(),
      supabaseAdmin.from("servicios").select("slug,nombre"),
    ]);

  const trainerById = new Map((trainers ?? []).map((t) => [t.id, t.nombre as string]));
  const colores = ((cfgColores as { colores?: Record<string, string> } | null)?.colores) ?? {};
  const nombreServicio = new Map(
    (servicios ?? []).map((s) => [s.slug as string, s.nombre as string]),
  );

  type Sesion = {
    id: string;
    fecha: string;
    hora_inicio: string;
    servicio_slug: string | null;
    trainer_id: string | null;
    client_id: string | null;
    estado: string;
    booked_by_user_id: string | null;
    booking_tipo: string | null;
    por_confirmar: boolean;
    slot_instance_id: string | null;
  };
  type Hueco = {
    id: string;
    servicio_slug: string;
    fecha: string;
    hora_inicio: string;
    hora_fin: string;
    capacidad: number;
    trainer_id: string | null;
  };
  const huecos = (instancias ?? []) as Hueco[];
  // Igual que la pestaña Reservas: solo ocupan plaza las reservas hechas desde
  // el portal; las sesiones creadas a mano en Agenda no ocupan huecos propagados.
  const reservasPortal = ((sesiones ?? []) as Sesion[]).filter(
    (s) => !!s.client_id && (!!s.booked_by_user_id || !!s.booking_tipo),
  );
  const sesionesPorHueco = asignarReservasAHuecos(huecos, reservasPortal);

  return huecos
    .filter((h) => abierto(h.fecha, h.hora_inicio, h.hora_fin))
    .map((h) => {
    const rows = sesionesPorHueco.get(h.id) ?? [];
    const mine =
      rows.find((r) => r.booked_by_user_id === userId) ??
      (clientId ? (rows.find((r) => r.client_id === clientId) ?? null) : null);
    return {
      key: `hueco|${h.id}`,
      groupId: "",
      nombre: nombreServicio.get(h.servicio_slug) ?? h.servicio_slug,
      fecha: h.fecha,
      horaInicio: h.hora_inicio.slice(0, 5),
      horaFin: h.hora_fin.slice(0, 5),
      duracionMin: minutesBetween(h.hora_inicio, h.hora_fin),
      entrenador: h.trainer_id ? (trainerById.get(h.trainer_id) ?? null) : null,
      capacidad: Math.max(1, h.capacidad ?? 1),
      ocupadas: rows.filter((r) => !!r.client_id).length,
      reservada: !!mine,
      porConfirmar: !!mine?.por_confirmar && mine?.estado === "reservada",
      asistida: mine?.estado === "realizada",
      miSesionId: mine?.id ?? null,
      servicioSlug: h.servicio_slug,
      servicioNombre: nombreServicio.get(h.servicio_slug) ?? h.servicio_slug,
      reservable: puedeReservarse(
        h.fecha,
        h.hora_inicio,
        antelacionParaServicio(antelacion, h.servicio_slug),
      ),
      color: colores[`srv:${h.servicio_slug}`] ?? defaultServicioColor(h.servicio_slug),
    } satisfies ClaseGrupal;
  });
}

export async function listMyBookings(userId: string): Promise<ClaseGrupal[]> {
  return (await listUpcomingClasses(userId)).filter((c) => c.reservada);
}


/** Resumen del cliente: bono, último pago, próxima sesión y cancelaciones. */
const DEFAULT_TIPO_COLORES: Record<string, string> = {
  individual: "#3b82f6",
  pareja: "#a855f7",
  grupal: "#f59e0b",
  gympass: "#ec4899",
  prueba: "#1CDB14",
};

/** Todos los bonos activos del cliente, con servicio, tipo y color configurado. */
async function listActiveBonos(clientId: string, centroId: string): Promise<BonoResumen[]> {
  const supabaseAdmin = centroDb(centroId);
  const [{ data: bonos }, { data: cfg }, { data: servicios }] = await Promise.all([
    supabaseAdmin
      .from("client_bonos")
      .select("id,fecha_inicio,fecha_caducidad,sesiones_disponibles,sesiones_realizadas,ultimo_bono_nombre,bono_catalogo_id")
      .eq("client_id", clientId)
      .eq("activo", true)
      .order("created_at", { ascending: false }),
    supabaseAdmin.from("center_config").select("colores").eq("id", true).maybeSingle(),
    supabaseAdmin.from("servicios").select("slug,nombre"),
  ]);
  if (!bonos?.length) return [];

  const colores: Record<string, string> = {
    ...DEFAULT_TIPO_COLORES,
    ...(((cfg as { colores?: Record<string, string> } | null)?.colores) ?? {}),
  };
  const servicioBySlug = new Map((servicios ?? []).map((s) => [s.slug, s.nombre]));

  const catIds = bonos.map((b) => b.bono_catalogo_id).filter((v): v is string => !!v);
  const catById = new Map<string, { nombre: string; tipo: string; servicio_slug: string }>();
  if (catIds.length) {
    const { data: cats } = await supabaseAdmin
      .from("bonos_catalogo")
      .select("id,nombre,tipo,servicio_slug")
      .in("id", catIds);
    for (const c of cats ?? []) catById.set(c.id, c);
  }

  const out: BonoResumen[] = [];
  for (const b of bonos) {
    const cat = b.bono_catalogo_id ? catById.get(b.bono_catalogo_id) : null;
    const [{ count }, { count: countNC }] = await Promise.all([
      supabaseAdmin
        .from("sessions")
        .select("id", { count: "exact", head: true })
        .eq("client_id", clientId)
        .eq("estado", "cancelada")
        .eq("no_contabilizar", false)
        .gte("fecha", b.fecha_inicio),
      supabaseAdmin
        .from("sessions")
        .select("id", { count: "exact", head: true })
        .eq("client_id", clientId)
        .eq("estado", "cancelada")
        .eq("no_contabilizar", true)
        .gte("fecha", b.fecha_inicio),
    ]);
    out.push({
      id: b.id,
      servicio: cat ? (servicioBySlug.get(cat.servicio_slug) ?? cat.servicio_slug) : null,
      tipo: cat?.tipo ?? null,
      nombre: cat?.nombre ?? b.ultimo_bono_nombre ?? null,
      color: cat?.tipo ? (colores[cat.tipo] ?? null) : null,
      fechaInicio: b.fecha_inicio,
      fechaCaducidad: b.fecha_caducidad ?? null,
      sesionesRestantes: b.sesiones_disponibles,
      sesionesRealizadas: b.sesiones_realizadas,
      cancelaciones: count ?? 0,
      cancelacionesNC: countNC ?? 0,
    });
  }
  return out;
}

export async function getClientSummary(userId: string): Promise<ResumenCliente> {
  const centroId = await getCentroIdForUser(userId);
  const supabaseAdmin = centroDb(centroId);
  const { data: prof } = await supabaseAdmin
    .from("client_profiles")
    .select("nombre,email,client_id")
    .eq("id", userId)
    .maybeSingle();
  if (!prof) throw new Error("Cuenta de cliente no activa");

  const clientId = prof.client_id;
  const base: ResumenCliente = {
    nombre: prof.nombre,
    email: prof.email,
    telefono: null,
    bonoNombre: null,
    bonoTipo: null,
    ultimoPago: null,
    sesionesRestantes: null,
    sesionesRealizadas: null,
    proximaSesion: null,
    cancelaciones: 0,
    cancelacionesNC: 0,
    bonos: [],
  };
  if (!clientId) return base;

  const hoy = iso(new Date());
  const [{ data: cli }, { data: bono }, { data: invoice }, { data: proximas }, { data: groups }] =
    await Promise.all([
      supabaseAdmin.from("clients").select("telefono,email").eq("id", clientId).maybeSingle(),
      supabaseAdmin
        .from("client_bonos")
        .select("id,fecha_inicio,sesiones_disponibles,sesiones_realizadas,ultimo_bono_nombre,bono_catalogo_id")
        .eq("client_id", clientId)
        .eq("activo", true)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
      supabaseAdmin
        .from("invoices")
        .select("fecha")
        .eq("client_id", clientId)
        .order("fecha", { ascending: false })
        .limit(1)
        .maybeSingle(),
      supabaseAdmin
        .from("sessions")
        .select("fecha,hora_inicio,titulo,group_id,estado")
        .eq("client_id", clientId)
        .gte("fecha", hoy)
        .neq("estado", "cancelada")
        .order("fecha", { ascending: true })
        .order("hora_inicio", { ascending: true })
        .limit(5),
      supabaseAdmin.from("groups").select("id,nombre"),
    ]);

  base.telefono = cli?.telefono ?? null;
  if (cli?.email) base.email = cli.email;
  base.ultimoPago = invoice?.fecha ?? null;

  if (bono) {
    base.sesionesRestantes = bono.sesiones_disponibles;
    base.sesionesRealizadas = bono.sesiones_realizadas;
    base.bonoNombre = bono.ultimo_bono_nombre;
    if (bono.bono_catalogo_id) {
      const { data: cat } = await supabaseAdmin
        .from("bonos_catalogo")
        .select("nombre,tipo")
        .eq("id", bono.bono_catalogo_id)
        .maybeSingle();
      if (cat) {
        base.bonoNombre = cat.nombre;
        base.bonoTipo = cat.tipo;
      }
    }
    const [{ count }, { count: countNC }] = await Promise.all([
      supabaseAdmin
        .from("sessions")
        .select("id", { count: "exact", head: true })
        .eq("client_id", clientId)
        .eq("estado", "cancelada")
        .eq("no_contabilizar", false)
        .gte("fecha", bono.fecha_inicio),
      supabaseAdmin
        .from("sessions")
        .select("id", { count: "exact", head: true })
        .eq("client_id", clientId)
        .eq("estado", "cancelada")
        .eq("no_contabilizar", true)
        .gte("fecha", bono.fecha_inicio),
    ]);
    base.cancelaciones = count ?? 0;
    base.cancelacionesNC = countNC ?? 0;
  }

  base.bonos = await listActiveBonos(clientId, centroId);

  const groupById = new Map((groups ?? []).map((g) => [g.id, g.nombre]));
  const next = (proximas ?? [])[0];
  if (next) {
    base.proximaSesion = {
      fecha: next.fecha,
      horaInicio: next.hora_inicio.slice(0, 5),
      nombre:
        next.titulo ||
        (next.group_id ? (groupById.get(next.group_id) ?? "Clase grupal") : "Entrenamiento personal"),
    };
  }
  return base;
}

/** Sesiones de entrenamiento personal (no grupales) del cliente. */
export async function listMyPersonalSessions(userId: string): Promise<SesionPersonal[]> {
  const supabaseAdmin = centroDb(await getCentroIdForUser(userId));
  const clientId = await requireClientRow(userId);
  const { from, to } = portalRange();
  const [{ data: sessions }, { data: trainers }, { data: servicios }] = await Promise.all([
    supabaseAdmin
      .from("sessions")
      .select(
        "id,fecha,hora_inicio,hora_fin,estado,titulo,trainer_id,por_confirmar,group_id,servicio_slug,booked_by_user_id,client_id",
      )
      .eq("client_id", clientId)
      .is("group_id", null)
      .gte("fecha", from)
      .lte("fecha", to),
    supabaseAdmin.from("trainers").select("id,nombre"),
    supabaseAdmin.from("servicios").select("slug,nombre"),
  ]);
  const { data: cfgColores } = await supabaseAdmin
    .from("center_config")
    .select("colores")
    .eq("id", true)
    .maybeSingle();
  const colores = ((cfgColores as { colores?: Record<string, string> } | null)?.colores) ?? {};
  const trainerById = new Map((trainers ?? []).map((t) => [t.id, t.nombre]));
  const servicioBySlug = new Map((servicios ?? []).map((s) => [s.slug as string, s.nombre as string]));
  return (sessions ?? [])
    .map((s) => {
      const slug = (s.servicio_slug as string | null) ?? null;
      return {
        id: s.id,
        fecha: s.fecha,
        horaInicio: s.hora_inicio.slice(0, 5),
        horaFin: s.hora_fin.slice(0, 5),
        duracionMin: minutesBetween(s.hora_inicio, s.hora_fin),
        titulo: s.titulo,
        entrenador: s.trainer_id ? (trainerById.get(s.trainer_id) ?? null) : null,
        estado: s.estado,
        porConfirmar: !!s.por_confirmar,
        servicioSlug: slug,
        servicioNombre: slug ? (servicioBySlug.get(slug) ?? slug) : null,
        color: slug ? (colores[`srv:${slug}`] ?? defaultServicioColor(slug)) : null,
        // Puede cancelar sus sesiones reservadas, las haya reservado él o el centro.
        puedeCancelar: s.estado === "reservada" && clientCanCancelBooking(s, userId, clientId),
      };
    })
    .sort((a, b) => (a.fecha + a.horaInicio).localeCompare(b.fecha + b.horaInicio));
}

/** Añade un asistente a un bloque de clase grupal. Devuelve el id de sesión creada. */
export async function addAttendeeToBlock(params: {
  groupId: string;
  fecha: string;
  horaInicio: string;
  clientId: string;
  bookedByUserId: string | null;
  bookingTipo: BonoTipoCliente;
  porConfirmar?: boolean;
}): Promise<string> {
  const centroId = await getCentroIdOfRow("groups", params.groupId);
  const supabaseAdmin = centroDb(centroId);
  const { data: rows } = await supabaseAdmin
    .from("sessions")
    .select(
      "id,group_id,fecha,hora_inicio,hora_fin,estado,client_id,trainer_id,titulo,booked_by_user_id,booking_tipo,recurrencia_id,no_contabilizar,por_confirmar,servicio_slug",
    )
    .eq("group_id", params.groupId)
    .eq("fecha", params.fecha)
    .eq("hora_inicio", params.horaInicio);

  const block = ((rows ?? []) as Row[]).filter((r) => r.estado !== "cancelada");
  if (!block.length) throw new Error("La clase ya no existe");

  const { data: group } = await supabaseAdmin
    .from("groups")
    .select("capacidad")
    .eq("id", params.groupId)
    .maybeSingle();
  const capacidad = Math.max(1, group?.capacidad ?? 1);
  const ocupadas = block.filter((r) => !!r.client_id).length;
  if (ocupadas >= capacidad) throw new Error("La clase está completa");
  if (block.some((r) => r.client_id === params.clientId)) throw new Error("Ya estás en esta clase");
  // Shared by portal and provider bookings; neither can take places held by the queue.
  const { assertQueueBooking } = await import("./cola-espera.server");
  await assertQueueBooking(centroId, `${params.groupId}|${params.fecha}|${params.horaInicio}`, params.bookedByUserId, capacidad, ocupadas);

  const template = block[0];
  const placeholder = block.find((r) => !r.client_id);
  const payload = {
    client_id: params.clientId,
    booked_by_user_id: params.bookedByUserId,
    booking_tipo: params.bookingTipo,
    ...(params.porConfirmar ? { por_confirmar: true, estado: "reservada" as never } : {}),
  };

  if (placeholder) {
    const { error } = await supabaseAdmin.from("sessions").update(payload).eq("id", placeholder.id);
    if (error) throw new Error(error.message);
    return placeholder.id;
  }

  const { data: inserted, error } = await supabaseAdmin
    .from("sessions")
    .insert([
      {
        group_id: params.groupId,
        fecha: params.fecha,
        hora_inicio: template.hora_inicio,
        hora_fin: template.hora_fin,
        // Una reserva nueva nunca hereda "realizada" o "cancelada" de otra
        // fila del bloque; empieza reservada y, si corresponde, pendiente.
        estado: "reservada" as never,
        ocupacion: 2,
        titulo: template.titulo,
        trainer_id: template.trainer_id,
        recurrencia_id: template.recurrencia_id,
        no_contabilizar: false,
        servicio_slug: template.servicio_slug,
        ...payload,
      },
    ])
    .select("id")
    .single();
  if (error) throw new Error(error.message);
  return inserted!.id;
}

/** ¿La reserva de este bloque necesita confirmación del admin? */
async function bookingNeedsConfirmation(
  groupId: string,
  fecha: string,
  horaInicio: string,
  centroId: string,
): Promise<boolean> {
  const supabaseAdmin = centroDb(centroId);
  const { parseConfirmacionReservas, requiereConfirmacion } = await import("./booking-confirmation");
  const [{ data: cfg }, { data: rows }] = await Promise.all([
    supabaseAdmin.from("center_config").select("avisos").eq("id", true).maybeSingle(),
    supabaseAdmin
      .from("sessions")
      .select("servicio_slug")
      .eq("group_id", groupId)
      .eq("fecha", fecha)
      .eq("hora_inicio", horaInicio),
  ]);
  const conf = parseConfirmacionReservas(
    (((cfg as { avisos?: Record<string, unknown> } | null)?.avisos ?? {}) as {
      confirmacion_reservas?: unknown;
    }).confirmacion_reservas,
  );
  const slug =
    (rows ?? []).map((r) => (r as { servicio_slug: string | null }).servicio_slug).find(Boolean) ??
    null;
  return requiereConfirmacion(conf, slug);
}

/** Reserva de un hueco propagado (`service_slot_instances`). */
async function bookHuecoForUser(
  userId: string,
  clientId: string,
  profile: PortalProfile,
  instanceId: string,
  centroId: string,
): Promise<void> {
  const supabaseAdmin = centroDb(centroId);
  const { data: hueco } = await supabaseAdmin
    .from("service_slot_instances")
    .select("id,servicio_slug,fecha,hora_inicio,hora_fin,capacidad,trainer_id,activo")
    .eq("id", instanceId)
    .maybeSingle();
  if (!hueco || hueco.activo === false) throw new Error("Este hueco ya no está disponible");

  const abierto = await buildAperturaFilter(centroId);
  if (!abierto(hueco.fecha, hueco.hora_inicio, hueco.hora_fin)) {
    throw new Error("El centro está cerrado en ese horario");
  }
  await assertReservable(hueco.fecha, hueco.hora_inicio, centroId, hueco.servicio_slug);

  const [{ data: existentes }, { data: hermanos }] = await Promise.all([
    supabaseAdmin
      .from("sessions")
      .select("id,client_id,booked_by_user_id,booking_tipo,servicio_slug,fecha,hora_inicio,trainer_id,slot_instance_id")
      .is("group_id", null)
      .eq("fecha", hueco.fecha)
      .eq("hora_inicio", hueco.hora_inicio)
      .eq("servicio_slug", hueco.servicio_slug)
      .neq("estado", "cancelada"),
    supabaseAdmin
      .from("service_slot_instances")
      .select("id,servicio_slug,fecha,hora_inicio,capacidad,trainer_id")
      .eq("activo", true)
      .eq("fecha", hueco.fecha)
      .eq("hora_inicio", hueco.hora_inicio)
      .eq("servicio_slug", hueco.servicio_slug),
  ]);
  // Mismo criterio que el listado del portal: solo ocupan plaza las reservas
  // hechas desde el portal; las sesiones creadas a mano en Agenda no cuentan.
  const todas = ((existentes ?? []) as {
    id: string;
    client_id: string | null;
    booked_by_user_id: string | null;
    booking_tipo: string | null;
    servicio_slug: string | null;
    fecha: string;
    hora_inicio: string;
    trainer_id: string | null;
    slot_instance_id: string | null;
  }[]).filter((r) => !!r.client_id && (!!r.booked_by_user_id || !!r.booking_tipo));
  if (todas.some((r) => r.booked_by_user_id === userId)) throw new Error("Ya tienes esta reserva");
  const grupo = (hermanos ?? []) as {
    id: string;
    servicio_slug: string;
    fecha: string;
    hora_inicio: string;
    capacidad: number;
    trainer_id: string | null;
  }[];
  if (!grupo.some((h) => h.id === hueco.id)) grupo.push(hueco);
  const rows = asignarReservasAHuecos(grupo, todas).get(hueco.id) ?? [];
  if (rows.length >= Math.max(1, hueco.capacidad ?? 1)) {
    throw new Error("Este hueco está completo");
  }
  const { assertQueueBooking } = await import("./cola-espera.server");
  await assertQueueBooking(centroId, `hueco|${hueco.id}`, userId, Math.max(1, hueco.capacidad ?? 1), rows.length);

  const { parseConfirmacionReservas, requiereConfirmacion } = await import("./booking-confirmation");
  const { data: cfg } = await supabaseAdmin
    .from("center_config")
    .select("avisos")
    .eq("id", true)
    .maybeSingle();
  const conf = parseConfirmacionReservas(
    (((cfg as { avisos?: Record<string, unknown> } | null)?.avisos ?? {}) as {
      confirmacion_reservas?: unknown;
    }).confirmacion_reservas,
  );
  const porConfirmar = requiereConfirmacion(conf, hueco.servicio_slug);


  const { data: nueva, error } = await supabaseAdmin
    .from("sessions")
    .insert({
      client_id: clientId,
      trainer_id: hueco.trainer_id,
      fecha: hueco.fecha,
      hora_inicio: hueco.hora_inicio,
      hora_fin: hueco.hora_fin,
      estado: "reservada",
      ocupacion: 1,
      servicio_slug: hueco.servicio_slug,
      booked_by_user_id: userId,
      booking_tipo: profile.bonoTipo,
      por_confirmar: porConfirmar,
      slot_instance_id: hueco.id,
    })
    .select("id")
    .single();
  if (error) throw new Error(error.message);

  const { crearNotificaciones, describeSesion } = await import("./notificaciones.server");
  await crearNotificaciones(
    [
    {
      targetRole: "admin",
      tipo: porConfirmar ? "reserva_pendiente" : "reserva_creada",
      titulo: porConfirmar
        ? `Reserva pendiente de confirmar de ${profile.nombre}`
        : `Reserva creada por ${profile.nombre}`,
        mensaje: `en ${hueco.servicio_slug} (${describeSesion(hueco.fecha, hueco.hora_inicio)})`,
        sessionId: porConfirmar ? (nueva?.id ?? null) : null,
      },
    ],
    centroId,
  );
}

/** Bloquea reservas de sesiones pasadas o fuera del margen de antelación. */
async function assertReservable(
  fecha: string,
  horaInicio: string,
  centroId: string,
  servicioSlug?: string | null,
): Promise<void> {
  const cfg = await getAntelacionConfig(centroId);
  const antelacion = antelacionParaServicio(cfg, servicioSlug);
  if (puedeReservarse(fecha, horaInicio, antelacion)) return;
  const { yaComenzo, antelacionLabel } = await import("./booking-antelacion");
  if (yaComenzo(fecha, horaInicio)) throw new Error("Esta sesión ya ha comenzado");
  throw new Error(
    `Las reservas se cierran ${antelacionLabel(antelacion).toLowerCase()} antes del inicio`,
  );
}


export async function bookClassForUser(userId: string, key: string): Promise<void> {

  const profile = await getPortalProfile(userId);
  if (!profile) throw new Error("Cuenta de cliente no activa");
  const clientId = await requireClientRow(userId);
  const centroId = await getCentroIdForUser(userId);
  const supabaseAdmin = centroDb(centroId);

  const { procesarCaducidades, completeQueueBooking } = await import("./cola-espera.server");
  await procesarCaducidades(centroId);
  if (key.startsWith("hueco|")) {
    await bookHuecoForUser(userId, clientId, profile, key.slice("hueco|".length), centroId);
    await completeQueueBooking(centroId, key, userId);
    return;
  }
  if (key.startsWith("sesion|")) {
    await bookManualSessionForUser(userId, clientId, profile, key, centroId);
    await completeQueueBooking(centroId, key, userId);
    return;
  }

  const [groupId, fecha, horaInicio] = key.split("|");
  const { data: slugRow } = await supabaseAdmin
    .from("sessions")
    .select("servicio_slug")
    .eq("group_id", groupId!)
    .eq("fecha", fecha!)
    .eq("hora_inicio", horaInicio!)
    .not("servicio_slug", "is", null)
    .limit(1)
    .maybeSingle();
  await assertReservable(fecha!, horaInicio!, centroId, slugRow?.servicio_slug ?? null);
  const porConfirmar = await bookingNeedsConfirmation(groupId, fecha, horaInicio, centroId);

  const sesionId = await addAttendeeToBlock({
    groupId,
    fecha,
    horaInicio,
    clientId,
    bookedByUserId: userId,
    bookingTipo: profile.bonoTipo,
    porConfirmar,
  });

  const { data: group } = await supabaseAdmin
    .from("groups")
    .select("nombre")
    .eq("id", groupId)
    .maybeSingle();
  const { crearNotificaciones, describeSesion } = await import("./notificaciones.server");
  await crearNotificaciones(
    [
    {
      targetRole: "admin",
      tipo: porConfirmar ? "reserva_pendiente" : "reserva_creada",
      titulo: porConfirmar
        ? `Reserva pendiente de confirmar de ${profile.nombre}`
        : `Reserva creada por ${profile.nombre}`,
        mensaje: `en ${group?.nombre ?? "Clase grupal"} (${describeSesion(fecha, horaInicio)})`,
        sessionId: porConfirmar ? sesionId : null,
      },
    ],
    centroId,
  );
  await completeQueueBooking(centroId, key, userId);
}

/**
 * A group block exists only through its non-cancelled rows. When the last active
 * attendee cancels, add a free placeholder so the class stays bookable (queue
 * offers included) while the cancelled row is retained for history.
 */
async function keepGroupBlockOpen(db: ReturnType<typeof centroDb>, cancelledId: string) {
  const { data: src } = await db.from("sessions").select("*").eq("id", cancelledId).maybeSingle();
  if (!src?.group_id) return;
  const { count } = await db
    .from("sessions")
    .select("id", { count: "exact", head: true })
    .eq("group_id", src.group_id)
    .eq("fecha", src.fecha)
    .eq("hora_inicio", src.hora_inicio)
    .neq("estado", "cancelada");
  if ((count ?? 0) > 0) return;
  const {
    id: _id, created_at: _c, updated_at: _u, client_id: _cl, booked_by_user_id: _b,
    booking_tipo: _t, estado: _e, no_contabilizar: _n, por_confirmar: _p,
    cancelada_online_sin_cargo: _s, cancelada_online_at: _at, incidencia: _i, reemplaza_session_id: _r,
    ...rest
  } = src as Record<string, unknown>;
  const { error } = await db.from("sessions").insert({
    ...rest,
    client_id: null,
    booked_by_user_id: null,
    booking_tipo: null,
    estado: "reservada",
    no_contabilizar: false,
    por_confirmar: false,
  } as never);
  if (error) throw new Error(error.message);
}

export async function cancelBookingForUser(userId: string, sessionId: string): Promise<void> {
  const centroId = await getCentroIdForUser(userId);
  const supabaseAdmin = centroDb(centroId);
  const { data: row } = await supabaseAdmin
    .from("sessions")
    .select("id,group_id,fecha,hora_inicio,titulo,servicio_slug,trainer_id,booked_by_user_id,por_confirmar,slot_instance_id,client_id,estado")
    .eq("id", sessionId)
    .maybeSingle();
  if (!row || !clientCanCancelBooking(row, userId, await getClientIdForUser(userId))) {
    throw new Error("Reserva no encontrada");
  }
  // A session the centre assigned stays in the Agenda as cancelled, even when
  // the centre marked it pending; only the client's own request is withdrawn.
  const solicitudPropia = row.booked_by_user_id === userId;

  const estabaPendiente = row.por_confirmar === true;
  const cancelCfg = await getCancelacionConfig(centroId);
  const margen = cancelacionParaServicio(cancelCfg, row.servicio_slug);
  const sinCargo = estabaPendiente || cancelaSinContabilizar(row.fecha, row.hora_inicio, margen);

  if (estabaPendiente && solicitudPropia) {
    // Una solicitud pendiente todavía no es una reserva confirmada. Se elimina
    // siempre, también en grupos, y nunca pasa por el estado "cancelada".
    const { error } = await supabaseAdmin.from("sessions").delete().eq("id", sessionId);
    if (error) throw new Error(error.message);
    // El aviso deja de ser accionable en cuanto el cliente retira la solicitud.
    // Se elimina para que tampoco permanezca visible con botones obsoletos.
    await supabaseAdmin.from("notificaciones").delete().eq("session_id", sessionId);
  } else {
    if (estabaPendiente) {
      // Pending rows cannot be cancelled directly; clear the centre's mark first.
      const { error: pendingError } = await supabaseAdmin
        .from("sessions").update({ por_confirmar: false }).eq("id", sessionId);
      if (pendingError) throw new Error(pendingError.message);
    }
    // Retain the exact attendee row for history; cancelled rows never occupy a place.
    const { error } = await supabaseAdmin
      .from("sessions")
      .update(onlineCancellationFields(sinCargo))
      .eq("id", sessionId);
    if (error) throw new Error(error.message);
    if (row.group_id) await keepGroupBlockOpen(supabaseAdmin, sessionId);
  }

  // Al liberarse la plaza se ofrece al primero de la cola de espera.
  {
    const { claveDeSesion, ofrecerPlazaSiguiente } = await import("./cola-espera.server");
    const clave = await claveDeSesion(centroId, row);
    if (clave) await ofrecerPlazaSiguiente(centroId, clave);
  }

  const [profile, { data: group }] = await Promise.all([
    getPortalProfile(userId),
    row.group_id
      ? supabaseAdmin.from("groups").select("nombre").eq("id", row.group_id).maybeSingle()
      : Promise.resolve({ data: null as { nombre: string } | null }),
  ]);

  const { crearNotificaciones, describeSesion } = await import("./notificaciones.server");
  await crearNotificaciones(
    [
    {
      targetRole: "admin",
      tipo: "reserva_cancelada_cliente",
      titulo: `Reserva cancelada por ${profile?.nombre ?? "Cliente"}`,
        mensaje: `en ${row.titulo || group?.nombre || row.servicio_slug || "Sesión"} (${describeSesion(row.fecha, row.hora_inicio)})${sinCargo ? "" : " · fuera de plazo: la sesión se le contabiliza"}`,
      },
    ],
    centroId,
  );
}
/** Preferencias del centro que afectan a la vista del cliente. */
export async function getPortalPrefs(userId: string): Promise<{
  clienteVeCanceladas: boolean;
  canceladasNCSumanTotal: boolean;
  colaActiva: boolean;
}> {
  const supabaseAdmin = centroDb(await getCentroIdForUser(userId));
  const { data } = await supabaseAdmin
    .from("center_config")
    .select("avisos")
    .eq("id", true)
    .maybeSingle();
  const raw = (data as { avisos?: Record<string, unknown> } | null)?.avisos ?? {};
  const avisos = raw as {
    cliente_ve_canceladas?: boolean;
    canceladas_nc_suman?: boolean;
  };
  const { parseColaConfig } = await import("./cola-espera");
  return {
    clienteVeCanceladas: avisos.cliente_ve_canceladas ?? false,
    canceladasNCSumanTotal: avisos.canceladas_nc_suman ?? false,
    colaActiva: parseColaConfig(raw).activa,
  };
}

/* ------------------------------------------------------------------ */
/* Huecos de reserva según el modo configurado                         */
/* ------------------------------------------------------------------ */

export interface HuecoDisponible {
  id: string;
  servicio_slug: string;
  dia_semana: number;
  hora_inicio: string;
  hora_fin: string;
  capacidad: number;
  activo: boolean;
  nota: string | null;
  trainer_id: string | null;
}

/**
 * Devuelve los huecos visibles para el cliente aplicando el modo de reservas.
 * Cada hueco se evalúa contra la próxima ocurrencia de su día dentro de 7 días.
 */
export async function listHuecosDisponibles(
  slugs: string[],
  userId: string,
): Promise<{ modo: string; slots: HuecoDisponible[] }> {
  const supabaseAdmin = centroDb(await getCentroIdForUser(userId));
  const { parseBookingMode, slotVisibleForMode } = await import("./booking-mode");

  const { data: cfg } = await supabaseAdmin
    .from("center_config")
    .select("avisos")
    .eq("id", true)
    .maybeSingle();
  const modo = parseBookingMode(
    (((cfg as { avisos?: Record<string, unknown> } | null)?.avisos ?? {}) as { modo_reservas?: string })
      .modo_reservas,
  );

  let q = supabaseAdmin
    .from("service_slots")
    .select("id,servicio_slug,dia_semana,hora_inicio,hora_fin,capacidad,activo,nota,trainer_id")
    .eq("activo", true)
    .order("dia_semana")
    .order("hora_inicio");
  if (slugs.length > 0) q = q.in("servicio_slug", slugs);
  const { data } = await q;
  const slots = (data ?? []) as HuecoDisponible[];

  if (modo === "independiente" || slots.length === 0) return { modo, slots };

  // Próxima ocurrencia (hoy incluido) de cada día de la semana
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const dateByDow = new Map<number, string>();
  for (let i = 0; i < 7; i++) {
    const d = new Date(today);
    d.setDate(d.getDate() + i);
    if (!dateByDow.has(d.getDay())) dateByDow.set(d.getDay(), iso(d));
  }
  const fechas = Array.from(dateByDow.values());

  const { data: sesiones } = await supabaseAdmin
    .from("sessions")
    .select("fecha,hora_inicio,hora_fin,estado")
    .in("fecha", fechas)
    .neq("estado", "cancelada");

  const byFecha = new Map<string, { inicio: string; fin: string }[]>();
  for (const s of (sesiones ?? []) as { fecha: string; hora_inicio: string; hora_fin: string }[]) {
    const arr = byFecha.get(s.fecha) ?? [];
    arr.push({ inicio: s.hora_inicio, fin: s.hora_fin });
    byFecha.set(s.fecha, arr);
  }

  const visibles = slots.filter((s) => {
    const fecha = dateByDow.get(s.dia_semana);
    const sesionesDia = fecha ? (byFecha.get(fecha) ?? []) : [];
    return slotVisibleForMode({ inicio: s.hora_inicio, fin: s.hora_fin }, sesionesDia, modo);
  });

  return { modo, slots: visibles };
}

/* ------------------------------------------------------------------ */
/* Avisos de política de cancelación aceptados por el cliente          */
/* ------------------------------------------------------------------ */

export interface AvisosCancelacion {
  /** Configuración vigente del centro. */
  config: CancelacionConfig;
  /** Minutos de antelación que el cliente aceptó "no volver a mostrar" por servicio. */
  aceptados: Record<string, number>;
}

export async function getAvisosCancelacion(userId: string): Promise<AvisosCancelacion> {
  const centroId = await getCentroIdForUser(userId);
  const config = await getCancelacionConfig(centroId);
  const db = centroDb(centroId);
  const { data } = await db
    .from("client_aviso_cancelacion")
    .select("servicio_slug,cancelacion_min")
    .eq("user_id", userId);
  const aceptados: Record<string, number> = {};
  for (const r of (data ?? []) as { servicio_slug: string; cancelacion_min: number }[]) {
    aceptados[r.servicio_slug] = r.cancelacion_min;
  }
  return { config, aceptados };
}

export async function saveAvisoCancelacion(
  userId: string,
  servicioSlug: string,
  cancelacionMin: number,
): Promise<void> {
  const centroId = await getCentroIdForUser(userId);
  const db = centroDb(centroId);
  await db
    .from("client_aviso_cancelacion")
    .upsert(
      { user_id: userId, servicio_slug: servicioSlug, cancelacion_min: cancelacionMin, centro_id: centroId },
      { onConflict: "user_id,servicio_slug" },
    );
}

export async function resetAvisosCancelacion(userId: string): Promise<void> {
  const centroId = await getCentroIdForUser(userId);
  const db = centroDb(centroId);
  await db.from("client_aviso_cancelacion").delete().eq("user_id", userId);
}
