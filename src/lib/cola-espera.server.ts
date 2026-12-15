import { asignarReservasAHuecos } from "./slot-propagation-core";
/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Lógica de servidor de la cola de espera.
 *
 * Una entrada de cola identifica al cliente y la "clave" de la sesión
 * (`hueco|<id>` o `<grupo>|<fecha>|<hora>`), la misma que usa el portal.
 */
import { centroDb, getCentroIdForUser } from "./centro-scope.server";
import {
  parseColaConfig,
  colaTiempoParaServicio,
  colaTiempoLabel,
  type ColaConfig,
} from "./cola-espera";
import { formatDateShort } from "./utils";
import { availableBookingPlaces, canBookWithQueue, queueOfferCandidates } from "./queue-capacity";
import { sessionEditorMembers } from "./agenda-presentation-members";
import { reservedSessionPlaces } from "./session-places";
import { MANUAL_QUEUE_PREFIX, manualQueueKey } from "./manual-queue-key";

export interface ColaEntry {
  id: string;
  /** null: the centre queued a client who has no app access. */
  user_id: string | null;
  client_id: string;
  clave: string;
  servicio_slug: string | null;
  group_id: string | null;
  fecha: string;
  hora_inicio: string;
  hora_fin: string;
  estado: string;
  ofrecida_at: string | null;
  expira_at: string | null;
  created_at: string;
}

export interface ColaInfo {
  total: number;
  posicion: number | null;
  estado: "en_cola" | "ofrecida" | null;
  colaId: string | null;
  expiraAt: string | null;
}

export async function getColaConfig(centroId: string): Promise<ColaConfig> {
  const db = centroDb(centroId);
  const { data } = await db.from("center_config").select("avisos").eq("id", true).maybeSingle();
  return parseColaConfig((data as { avisos?: unknown } | null)?.avisos);
}

function hoyIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

async function activasDelCentro(centroId: string): Promise<ColaEntry[]> {
  const db = centroDb(centroId);
  const { data, error } = await db
    .from("reserva_cola")
    .select("*")
    .in("estado", ["en_cola", "ofrecida"])
    .gte("fecha", hoyIso())
    .order("created_at", { ascending: true });
  if (error) throw new Error(error.message);
  return (data ?? []) as ColaEntry[];
}

async function colaDeSesion(centroId: string, clave: string): Promise<ColaEntry[]> {
  const { data, error } = await centroDb(centroId).from("reserva_cola").select("*")
    .eq("clave", clave).in("estado", ["en_cola", "ofrecida"]).order("created_at").order("id");
  if (error) throw new Error(error.message);
  return (data ?? []) as ColaEntry[];
}

/** Recheck the exact queue on the server; only its offered client owns a held place. */
export async function assertQueueBooking(centroId: string, clave: string, userId: string | null, capacity: number, occupied: number): Promise<void> {
  const entries = await colaDeSesion(centroId, clave);
  const mine = userId ? entries.find((entry) => entry.user_id === userId) : undefined;
  if (mine?.estado === "en_cola") throw new Error("Debes esperar tu turno en la cola");
  if (!canBookWithQueue(capacity, occupied, entries.length, mine?.estado === "ofrecida")) {
    throw new Error("Las plazas libres están reservadas para los clientes en cola");
  }
}

/** Consume an offer only after the reservation is saved, then advance remaining free places. */
export async function completeQueueBooking(centroId: string, clave: string, userId: string): Promise<void> {
  const db = centroDb(centroId);
  const { data, error } = await db.from("reserva_cola").update({ estado: "aceptada", expira_at: null })
    .eq("clave", clave).eq("user_id", userId).eq("estado", "ofrecida").select("id");
  if (error) throw new Error(error.message);
  for (const entry of data ?? []) await db.from("notificaciones").delete().eq("session_id", entry.id);
  if (data?.length) await ofrecerPlazaSiguiente(centroId, clave);
}

type ManualRow = {
  id: string;
  estado: string;
  fecha: string;
  hora_inicio: string;
  hora_fin: string;
  client_id: string | null;
  titulo: string | null;
  trainer_id: string | null;
  servicio_slug: string | null;
  booked_by_user_id: string | null;
  booking_tipo: string | null;
  ocupacion: number;
  recurrencia_id: string | null;
  reemplaza_session_id: string | null;
  slot_instance_id: string | null;
  group_id: string | null;
  plazas: number | null;
};

export interface ManualQueueBlock {
  anchor: ManualRow;
  /** Exact block: same manual session plus explicitly linked cancellations. */
  members: ManualRow[];
  active: ManualRow[];
  capacidad: number;
  ocupadas: number;
}

/** Exact manual Agenda session behind a `sesion|<id>` queue key; never matched by time. */
export async function manualQueueBlock(centroId: string, sessionId: string): Promise<ManualQueueBlock | null> {
  const db = centroDb(centroId);
  const { data: anchorRow } = await db.from("sessions").select("*").eq("id", sessionId).maybeSingle();
  const anchor = anchorRow as ManualRow | null;
  if (!anchor || anchor.slot_instance_id || anchor.group_id) return null;
  const [{ data: rows }, { data: service }] = await Promise.all([
    db.from("sessions").select("*").eq("fecha", anchor.fecha),
    anchor.servicio_slug
      ? db.from("servicios").select("capacidad_default").eq("slug", anchor.servicio_slug).maybeSingle()
      : Promise.resolve({ data: null as { capacidad_default: number | null } | null }),
  ]);
  const members = sessionEditorMembers(anchor, (rows ?? []) as ManualRow[]);
  const plazas = members.map((row) => row.plazas).find((n) => n != null);
  return {
    anchor,
    members,
    active: members.filter((row) => row.estado !== "cancelada"),
    capacidad: Math.max(1, plazas ?? service?.capacidad_default ?? 1),
    ocupadas: reservedSessionPlaces(members),
  };
}

/** Active manual queue that owns this exact session row, if any. */
async function manualClaveDeFila(centroId: string, sessionId: string, fecha: string): Promise<string | null> {
  const db = centroDb(centroId);
  const { data: entries } = await db.from("reserva_cola").select("clave")
    .eq("fecha", fecha).in("estado", ["en_cola", "ofrecida"]).like("clave", `${MANUAL_QUEUE_PREFIX}%`);
  const claves = [...new Set(((entries ?? []) as { clave: string }[]).map((entry) => entry.clave))];
  if (!claves.length) return null;
  if (claves.includes(manualQueueKey(sessionId))) return manualQueueKey(sessionId);
  const { data: rows } = await db.from("sessions").select("*").eq("fecha", fecha);
  const list = (rows ?? []) as ManualRow[];
  for (const clave of claves) {
    const anchor = list.find((row) => row.id === clave.slice(MANUAL_QUEUE_PREFIX.length));
    if (anchor && sessionEditorMembers(anchor, list).some((row) => row.id === sessionId)) return clave;
  }
  return null;
}

/** Datos de la sesión referenciada por una clave del portal. */
async function slotInfo(
  centroId: string,
  clave: string,
): Promise<{
  servicioSlug: string | null;
  groupId: string | null;
  fecha: string;
  horaInicio: string;
  horaFin: string;
  capacidad: number;
  ocupadas: number;
  userIds: (string | null)[];
  clientIds: (string | null)[];
} | null> {
  const db = centroDb(centroId);

  if (clave.startsWith(MANUAL_QUEUE_PREFIX)) {
    const block = await manualQueueBlock(centroId, clave.slice(MANUAL_QUEUE_PREFIX.length));
    if (!block) return null;
    return {
      servicioSlug: block.anchor.servicio_slug,
      groupId: null,
      fecha: block.anchor.fecha,
      horaInicio: block.anchor.hora_inicio,
      horaFin: block.anchor.hora_fin,
      capacidad: block.capacidad,
      ocupadas: block.ocupadas,
      userIds: block.active.map((row) => row.booked_by_user_id),
      clientIds: block.active.map((row) => row.client_id),
    };
  }

  if (clave.startsWith("hueco|")) {
    const { data: hueco } = await db
      .from("service_slot_instances")
      .select("id,servicio_slug,fecha,hora_inicio,hora_fin,capacidad,activo,trainer_id")
      .eq("id", clave.slice("hueco|".length))
      .maybeSingle();
    if (!hueco || hueco.activo === false) return null;
    const [{ data: rows }, { data: hermanos }] = await Promise.all([
      db
        .from("sessions")
        .select("id,client_id,booked_by_user_id,booking_tipo,servicio_slug,fecha,hora_inicio,trainer_id,slot_instance_id")
        .is("group_id", null)
        .eq("fecha", hueco.fecha)
        .eq("hora_inicio", hueco.hora_inicio)
        .eq("servicio_slug", hueco.servicio_slug)
        .neq("estado", "cancelada"),
      db
        .from("service_slot_instances")
        .select("id,servicio_slug,fecha,hora_inicio,capacidad,trainer_id")
        .eq("activo", true)
        .eq("fecha", hueco.fecha)
        .eq("hora_inicio", hueco.hora_inicio)
        .eq("servicio_slug", hueco.servicio_slug),
    ]);
    type Fila = {
      client_id: string | null;
      booked_by_user_id: string | null;
      booking_tipo: string | null;
      servicio_slug: string | null;
      fecha: string;
      hora_inicio: string;
      trainer_id: string | null;
    };
    const grupo = (hermanos ?? []) as {
      id: string;
      servicio_slug: string;
      fecha: string;
      hora_inicio: string;
      capacidad: number;
      trainer_id: string | null;
    }[];
    if (!grupo.some((h) => h.id === hueco.id)) grupo.push(hueco);
    const portal = ((rows ?? []) as Fila[]).filter(
      (r) => !!r.client_id && (!!r.booked_by_user_id || !!r.booking_tipo),
    );
    const list = asignarReservasAHuecos(grupo, portal).get(hueco.id) ?? [];
    return {
      servicioSlug: hueco.servicio_slug,
      groupId: null,
      fecha: hueco.fecha,
      horaInicio: hueco.hora_inicio,
      horaFin: hueco.hora_fin,
      capacidad: Math.max(1, hueco.capacidad ?? 1),
      ocupadas: list.filter((r) => !!r.client_id).length,
      userIds: list.map((r) => r.booked_by_user_id),
      clientIds: list.map((r) => r.client_id),
    };
  }

  const [groupId, fecha, horaInicio] = clave.split("|");
  if (!groupId || !fecha || !horaInicio) return null;
  const [{ data: rows }, { data: group }] = await Promise.all([
    db
      .from("sessions")
      .select("id,client_id,booked_by_user_id,hora_fin,servicio_slug,estado")
      .eq("group_id", groupId)
      .eq("fecha", fecha)
      .eq("hora_inicio", horaInicio),
    db.from("groups").select("capacidad").eq("id", groupId).maybeSingle(),
  ]);
  const list = ((rows ?? []) as {
    client_id: string | null;
    booked_by_user_id: string | null;
    hora_fin: string;
    servicio_slug: string | null;
    estado: string;
  }[]).filter((r) => r.estado !== "cancelada");
  if (!list.length) return null;
  return {
    servicioSlug: list.find((r) => r.servicio_slug)?.servicio_slug ?? null,
    groupId,
    fecha,
    horaInicio,
    horaFin: list[0]!.hora_fin,
    capacidad: Math.max(1, group?.capacidad ?? 1),
    ocupadas: list.filter((r) => !!r.client_id).length,
    userIds: list.map((r) => r.booked_by_user_id),
    clientIds: list.map((r) => r.client_id),
  };
}

/** Clave de portal correspondiente a una sesión concreta. */
export async function claveDeSesion(
  centroId: string,
  row: {
    id?: string;
    group_id: string | null;
    fecha: string;
    hora_inicio: string;
    servicio_slug: string | null;
    trainer_id?: string | null;
    slot_instance_id?: string | null;
  },
): Promise<string | null> {
  if (row.group_id) return `${row.group_id}|${row.fecha}|${row.hora_inicio}`;
  if (row.slot_instance_id) return `hueco|${row.slot_instance_id}`;
  if (row.id) {
    const manual = await manualClaveDeFila(centroId, row.id, row.fecha);
    if (manual) return manual;
  }
  if (!row.servicio_slug) return null;
  const db = centroDb(centroId);
  const { data } = await db
    .from("service_slot_instances")
    .select("id,trainer_id")
    .eq("fecha", row.fecha)
    .eq("hora_inicio", row.hora_inicio)
    .eq("servicio_slug", row.servicio_slug)
    .order("id");
  const lista = (data ?? []) as { id: string; trainer_id: string | null }[];
  // Si hay varios huecos a la misma hora, el del entrenador de la reserva.
  const hueco =
    lista.find((h) => row.trainer_id && h.trainer_id === row.trainer_id) ?? lista[0];
  return hueco ? `hueco|${hueco.id}` : null;
}

function describe(fecha: string, hora: string): string {
  return `${formatDateShort(fecha)} a las ${hora.slice(0, 5)}`;
}

async function notificar(
  centroId: string,
  items: {
    userId: string | null;
    tipo: string;
    titulo: string;
    mensaje: string;
    sessionId?: string | null;
  }[],
): Promise<void> {
  // Clients queued by the centre without app access have nobody to notify.
  const conUsuario = items.filter((item) => !!item.userId);
  if (!conUsuario.length) return;
  const { crearNotificaciones } = await import("./notificaciones.server");
  await crearNotificaciones(conUsuario, centroId);
}

/** Offers each actually free place in queue order, retaining existing pending offers. */
export async function ofrecerPlazaSiguiente(centroId: string, clave: string): Promise<void> {
  const db = centroDb(centroId);
  const cfg = await getColaConfig(centroId);
  if (!cfg.activa) return;

  const [entries, info] = await Promise.all([colaDeSesion(centroId, clave), slotInfo(centroId, clave)]);
  if (!entries.length || !info) return;
  const candidates = queueOfferCandidates(entries, info.capacidad, info.ocupadas);
  for (const primero of candidates) {
    const hayMasDetras = entries.indexOf(primero) < entries.length - 1;
    const minutos = colaTiempoParaServicio(cfg, primero.servicio_slug);
    const expira =
      cfg.caducidadActiva && hayMasDetras && minutos > 0
        ? new Date(Date.now() + minutos * 60_000).toISOString()
        : null;

    const { data: offered, error } = await db
      .from("reserva_cola")
      .update({ estado: "ofrecida", ofrecida_at: new Date().toISOString(), expira_at: expira })
      .eq("id", primero.id).eq("estado", "en_cola").select("id");
    if (error) throw new Error(error.message);
    if (!offered?.length) continue;

    await notificar(centroId, [{
      userId: primero.user_id,
      tipo: "cola_plaza_libre",
      titulo: "Ha quedado una plaza libre",
      mensaje: `Puedes confirmar tu plaza del ${describe(primero.fecha, primero.hora_inicio)}${
        expira ? ` · tienes ${colaTiempoLabel(minutos)} para confirmarla` : ""
      }`,
      sessionId: primero.id,
    }]);
  }
}

/** Caduca las ofertas vencidas y pasa el turno al siguiente de la cola. */
export async function procesarCaducidades(centroId: string): Promise<void> {
  const db = centroDb(centroId);
  const { data } = await (db as any)
    .from("reserva_cola")
    .select("*")
    .eq("estado", "ofrecida")
    .not("expira_at", "is", null)
    .lt("expira_at", new Date().toISOString());
  const vencidas = (data ?? []) as ColaEntry[];
  for (const e of vencidas) {
    const { data: expired, error } = await db.from("reserva_cola").update({ estado: "caducada" })
      .eq("id", e.id).eq("estado", "ofrecida").lt("expira_at", new Date().toISOString()).select("id");
    if (error) throw new Error(error.message);
    if (!expired?.length) continue;
    await (db as any).from("notificaciones").delete().eq("session_id", e.id);
    await notificar(centroId, [
      {
        userId: e.user_id,
        tipo: "cola_caducada",
        titulo: "Plaza no confirmada a tiempo",
        mensaje: `Se ha ofrecido a la siguiente persona de la cola la plaza del ${describe(e.fecha, e.hora_inicio)}`,
      },
    ]);
    await ofrecerPlazaSiguiente(centroId, e.clave);
  }
}

/** Entries the centre created before this client had app access become theirs. */
export async function vincularColaDeUsuario(centroId: string, userId: string): Promise<void> {
  const db = centroDb(centroId);
  const { data: perfil } = await db.from("client_profiles").select("client_id").eq("id", userId).maybeSingle();
  const clientId = (perfil as { client_id: string | null } | null)?.client_id;
  if (!clientId) return;
  await db.from("reserva_cola").update({ user_id: userId })
    .eq("client_id", clientId).is("user_id", null).in("estado", ["en_cola", "ofrecida"]);
}

/** Manual Agenda sessions where this client is waiting; visible to nobody else. */
export async function misColasManuales(
  centroId: string,
  userId: string,
): Promise<{ clave: string; block: ManualQueueBlock }[]> {
  await vincularColaDeUsuario(centroId, userId);
  const { data } = await centroDb(centroId).from("reserva_cola").select("clave")
    .eq("user_id", userId).in("estado", ["en_cola", "ofrecida"])
    .like("clave", `${MANUAL_QUEUE_PREFIX}%`).gte("fecha", hoyIso());
  const out: { clave: string; block: ManualQueueBlock }[] = [];
  for (const clave of new Set(((data ?? []) as { clave: string }[]).map((entry) => entry.clave))) {
    const block = await manualQueueBlock(centroId, clave.slice(MANUAL_QUEUE_PREFIX.length));
    if (block) out.push({ clave, block });
  }
  return out;
}

/** Estado de la cola para cada clave, desde el punto de vista de un cliente. */
export async function colaInfoParaUsuario(
  centroId: string,
  userId: string,
): Promise<Map<string, ColaInfo>> {
  await vincularColaDeUsuario(centroId, userId);
  const entries = await activasDelCentro(centroId);
  const porClave = new Map<string, ColaEntry[]>();
  for (const e of entries) {
    const arr = porClave.get(e.clave) ?? [];
    arr.push(e);
    porClave.set(e.clave, arr);
  }
  const out = new Map<string, ColaInfo>();
  for (const [clave, list] of porClave) {
    const idx = list.findIndex((e) => e.user_id === userId);
    const mine = idx >= 0 ? list[idx]! : null;
    out.set(clave, {
      total: list.length,
      posicion: mine ? idx + 1 : null,
      estado: mine ? (mine.estado as "en_cola" | "ofrecida") : null,
      colaId: mine?.id ?? null,
      expiraAt: mine?.expira_at ?? null,
    });
  }
  return out;
}

/**
 * Si delante hay una oferta viva sin contador (no tenía a nadie detrás),
 * el plazo de confirmación arranca ahora que existe alguien esperando.
 */
async function iniciarPlazoDeOfertaViva(
  centroId: string,
  cfg: ColaConfig,
  lista: ColaEntry[],
  servicioSlug: string | null,
): Promise<void> {
  const db = centroDb(centroId);
  const oferta = lista.find((e) => e.estado === "ofrecida" && !e.expira_at);
  if (!oferta || !cfg.caducidadActiva || lista.indexOf(oferta) === lista.length - 1) return;
  const minutos = colaTiempoParaServicio(cfg, oferta.servicio_slug ?? servicioSlug);
  if (minutos <= 0) return;
  const expira = new Date(Date.now() + minutos * 60_000).toISOString();
  await (db as any).from("reserva_cola").update({ expira_at: expira }).eq("id", oferta.id);
  await (db as any).from("notificaciones").delete().eq("session_id", oferta.id);
  await notificar(centroId, [
    {
      userId: oferta.user_id,
      tipo: "cola_plaza_libre",
      titulo: "Alguien más se ha apuntado a la cola",
      mensaje: `Ahora tienes ${colaTiempoLabel(minutos)} para confirmar tu plaza del ${describe(
        oferta.fecha,
        oferta.hora_inicio,
      )}`,
      sessionId: oferta.id,
    },
  ]);
}

/**
 * El centro apunta a un cliente a la cola. La entrada es idéntica a la que crea
 * el propio cliente; sin acceso a la app queda sin usuario y nadie recibe avisos.
 */
export async function centroApuntarEnCola(
  centroId: string,
  input: { clave?: string | null; sessionId?: string | null; clientId: string },
): Promise<{ clave: string; posicion: number }> {
  const db = centroDb(centroId);
  const cfg = await getColaConfig(centroId);
  if (!cfg.activa) throw new Error("Activa la cola de espera en Configuración → Funcionamiento para usarla");
  await procesarCaducidades(centroId);

  let clave = input.clave ?? null;
  if (!clave && input.sessionId) {
    const { data: row } = await db.from("sessions")
      .select("id,group_id,fecha,hora_inicio,slot_instance_id").eq("id", input.sessionId).maybeSingle();
    if (!row) throw new Error("Guarda la sesión antes de añadir clientes a la cola");
    clave = row.group_id
      ? `${row.group_id}|${row.fecha}|${row.hora_inicio}`
      : row.slot_instance_id
        ? `hueco|${row.slot_instance_id}`
        : (await manualClaveDeFila(centroId, row.id, row.fecha)) ?? manualQueueKey(row.id);
  }
  if (!clave) throw new Error("Guarda la sesión antes de añadir clientes a la cola");

  const info = await slotInfo(centroId, clave);
  if (!info) throw new Error("Esta sesión ya no está disponible");
  const { data: cliente } = await db.from("clients").select("id,nombre").eq("id", input.clientId).maybeSingle();
  if (!cliente) throw new Error("Cliente no encontrado");
  if (info.clientIds.includes(input.clientId)) throw new Error("Este cliente ya tiene una reserva en esta sesión");
  const activeQueue = await colaDeSesion(centroId, clave);
  if (activeQueue.some((entry) => entry.client_id === input.clientId)) throw new Error("Este cliente ya está en la cola de esta sesión");
  if (availableBookingPlaces(info.capacidad, info.ocupadas, activeQueue.length) > 0) {
    throw new Error("Todavía quedan plazas libres: añade al cliente en Reservados");
  }

  const { data: perfil } = await db.from("client_profiles").select("id")
    .eq("client_id", input.clientId).eq("activo", true).limit(1).maybeSingle();
  const userId = (perfil as { id: string } | null)?.id ?? null;
  const { error } = await (db as any).from("reserva_cola").insert({
    client_id: input.clientId,
    user_id: userId,
    clave,
    servicio_slug: info.servicioSlug,
    group_id: info.groupId,
    fecha: info.fecha,
    hora_inicio: info.horaInicio,
    hora_fin: info.horaFin,
    estado: "en_cola",
  });
  if (error) throw new Error(error.message);

  const lista = await colaDeSesion(centroId, clave);
  const posicion = lista.findIndex((entry) => entry.client_id === input.clientId) + 1;
  await iniciarPlazoDeOfertaViva(centroId, cfg, lista, info.servicioSlug);
  await notificar(centroId, [{
    userId,
    tipo: "sesion_asignada",
    titulo: "El centro te ha apuntado a una cola",
    mensaje: `Estás en la cola de la sesión del ${describe(info.fecha, info.horaInicio)}, posición ${posicion || lista.length}º. Te avisaremos si queda una plaza libre`,
  }]);
  return { clave, posicion: posicion || lista.length };
}

/** El centro retira a un cliente de la cola. Si tenía la plaza ofrecida, pasa al siguiente. */
export async function centroQuitarDeCola(centroId: string, colaId: string): Promise<void> {
  const db = centroDb(centroId);
  const { data } = await db.from("reserva_cola").select("*").eq("id", colaId).maybeSingle();
  const entry = data as ColaEntry | null;
  if (!entry || (entry.estado !== "en_cola" && entry.estado !== "ofrecida")) return;
  await (db as any).from("reserva_cola").delete().eq("id", entry.id);
  await (db as any).from("notificaciones").delete().eq("session_id", entry.id);
  await notificar(centroId, [{
    userId: entry.user_id,
    tipo: "reserva_cancelada",
    titulo: "El centro te ha quitado de una cola",
    mensaje: `Ya no estás en la cola de la sesión del ${describe(entry.fecha, entry.hora_inicio)}`,
  }]);
  if (entry.estado === "ofrecida") await ofrecerPlazaSiguiente(centroId, entry.clave);
}

/** El cliente entra en la cola de una sesión completa. */
export async function apuntarseEnCola(
  userId: string,
  clave: string,
): Promise<{ posicion: number; avisoMin: number | null }> {
  const centroId = await getCentroIdForUser(userId);
  const db = centroDb(centroId);
  const cfg = await getColaConfig(centroId);
  if (!cfg.activa) throw new Error("La cola de espera no está disponible");
  // Sessions the centre has not published only take queue entries from the centre.
  if (clave.startsWith(MANUAL_QUEUE_PREFIX)) throw new Error("Esta sesión no está disponible");

  await procesarCaducidades(centroId);

  const info = await slotInfo(centroId, clave);
  if (!info) throw new Error("Esta sesión ya no está disponible");

  const { data: perfil } = await db
    .from("client_profiles")
    .select("client_id,activo")
    .eq("id", userId)
    .maybeSingle();
  const clientId = (perfil as { client_id: string | null; activo: boolean } | null)?.client_id;
  if (!clientId || !perfil?.activo) throw new Error("Cuenta de cliente no activa");

  if (info.userIds.includes(userId) || info.clientIds.includes(clientId)) {
    throw new Error("Ya tienes una reserva en esta sesión");
  }
  const activeQueue = await colaDeSesion(centroId, clave);
  if (availableBookingPlaces(info.capacidad, info.ocupadas, activeQueue.length) > 0) {
    throw new Error("Todavía quedan plazas libres");
  }

  const { data: existentes } = await (db as any)
    .from("reserva_cola")
    .select("id")
    .eq("clave", clave)
    .in("estado", ["en_cola", "ofrecida"])
    .eq("user_id", userId);
  if ((existentes ?? []).length) throw new Error("Ya estás en la cola de esta sesión");

  const { error } = await (db as any).from("reserva_cola").insert({
    client_id: clientId,
    user_id: userId,
    clave,
    servicio_slug: info.servicioSlug,
    group_id: info.groupId,
    fecha: info.fecha,
    hora_inicio: info.horaInicio,
    hora_fin: info.horaFin,
    estado: "en_cola",
  });
  if (error) throw new Error(error.message);

  const lista = await colaDeSesion(centroId, clave);
  const posicion = lista.findIndex((e) => e.user_id === userId) + 1;
  await iniciarPlazoDeOfertaViva(centroId, cfg, lista, info.servicioSlug);

  return {
    posicion: posicion || lista.length,
    avisoMin: cfg.caducidadActiva ? colaTiempoParaServicio(cfg, info.servicioSlug) : null,
  };
}

/** El cliente abandona la cola. Si tenía la plaza ofrecida, pasa al siguiente. */
export async function salirDeCola(userId: string, clave: string): Promise<void> {
  const centroId = await getCentroIdForUser(userId);
  const db = centroDb(centroId);
  const { data } = await (db as any)
    .from("reserva_cola")
    .select("id,estado")
    .eq("clave", clave)
    .eq("user_id", userId)
    .in("estado", ["en_cola", "ofrecida"]);
  const entries = (data ?? []) as { id: string; estado: string }[];
  if (!entries.length) return;
  const teniaOferta = entries.some((e) => e.estado === "ofrecida");
  for (const e of entries) {
    await (db as any).from("reserva_cola").delete().eq("id", e.id);
    await (db as any).from("notificaciones").delete().eq("session_id", e.id);
  }
  if (teniaOferta) await ofrecerPlazaSiguiente(centroId, clave);
}

/** Ofertas de plaza vivas del cliente (para mostrar botones en el buzón). */
export async function misOfertasCola(userId: string): Promise<
  { id: string; clave: string; fecha: string; horaInicio: string; expiraAt: string | null }[]
> {
  let centroId: string;
  try {
    centroId = await getCentroIdForUser(userId);
  } catch {
    return [];
  }
  await procesarCaducidades(centroId);
  const db = centroDb(centroId);
  const { data } = await (db as any)
    .from("reserva_cola")
    .select("id,clave,fecha,hora_inicio,expira_at")
    .eq("user_id", userId)
    .eq("estado", "ofrecida");
  return ((data ?? []) as any[]).map((r) => ({
    id: r.id as string,
    clave: r.clave as string,
    fecha: r.fecha as string,
    horaInicio: r.hora_inicio as string,
    expiraAt: r.expira_at as string | null,
  }));
}

/** El cliente acepta o rechaza la plaza que se le ha ofrecido. */
export async function responderOferta(
  userId: string,
  colaId: string,
  accion: "aceptar" | "rechazar",
): Promise<{ ok: boolean; mensaje?: string }> {
  const centroId = await getCentroIdForUser(userId);
  const db = centroDb(centroId);
  await procesarCaducidades(centroId);

  const { data } = await (db as any)
    .from("reserva_cola")
    .select("*")
    .eq("id", colaId)
    .maybeSingle();
  const entry = data as ColaEntry | null;
  if (!entry || entry.user_id !== userId) throw new Error("Oferta no encontrada");
  if (entry.estado !== "ofrecida") throw new Error("Esta oferta ya no está disponible");

  if (accion === "aceptar") {
    const { bookClassForUser } = await import("./client-portal.server");
    try {
      await bookClassForUser(userId, entry.clave);
    } catch (e) {
      // La plaza se ha perdido (ya completa, fuera de plazo...): cerramos la oferta
      // y se la pasamos al siguiente en vez de romper la pantalla del cliente.
      await (db as any).from("reserva_cola").update({ estado: "caducada" }).eq("id", entry.id);
      await (db as any).from("notificaciones").delete().eq("session_id", entry.id);
      await ofrecerPlazaSiguiente(centroId, entry.clave);
      return {
        ok: false,
        mensaje: e instanceof Error ? e.message : "Ya no hay plaza disponible",
      };
    }
    return { ok: true };
  }

  await (db as any).from("reserva_cola").update({ estado: "rechazada" }).eq("id", entry.id);
  await (db as any).from("notificaciones").delete().eq("session_id", entry.id);
  await ofrecerPlazaSiguiente(centroId, entry.clave);
  return { ok: true };
}

/** Barrido global de caducidades (cron). */
export async function procesarCaducidadesTodosLosCentros(): Promise<{ centros: number }> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data } = await (supabaseAdmin as any).from("centros").select("id").eq("estado", "activo");
  const centros = (data ?? []) as { id: string }[];
  for (const c of centros) await procesarCaducidades(c.id);
  return { centros: centros.length };
}
