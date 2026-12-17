import { agendaPresentationMembers, agendaQueuePresentationMembers } from "@/lib/agenda-presentation-members";
import { sessionClientBalance } from "@/lib/session-client-balance";
import { markUnregistered } from "@/lib/unregistered-client";
import { sessionProtagonistPresentation, sessionSharedNote } from "@/lib/session-note-presentation";
import { SessionSummaryHover, type HoverName } from "./session-summary-hover";
import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { formatDateShort } from "@/lib/utils";
import { supabase, type Session, type Trainer, type Client, type ClientBono, ESTADO_BG } from "@/lib/db";
import { HOUR_START, HOUR_END, SLOT_MIN, SLOT_PX, TOTAL_PX, pxToMin, pxToMinRaw, snapMin, minToTime, timeToMin, formatDateISO } from "./types";
import { HuecoPanel, type HuecoPanelDraft } from "./hueco-panel";
import { saveSessionClients } from "./save-session-clients";
import { saveQueueDraft } from "./session-queue-editor";
import { queueSavedSessionId } from "@/lib/session-queue-draft";
import { newCancellationIncidence } from "@/lib/reserved-session-note";
import { draftSessionMembers } from "@/lib/session-draft-clients";
import { missingSessionRepetitions } from "@/lib/session-repetitions";
import { isOnlyClientCancellationPanel } from "@/lib/session-scope-ask";
import { reservedSessionPlaces, sessionPlaces } from "@/lib/session-places";
import { automaticSessionState, sessionBlockSummary, sessionBlockKey } from "@/lib/session-state";
import { agendaBlockMembers } from "./use-online-bookings";
import { blockAllTrial } from "@/lib/session-trial";
import { visibleAgendaSessions } from "./session-visibility";
import { agendaManualQueueKeys, hasOnlineBookingDistinction, isSelfBooking, normalizeQueueKey, sessionQueueKey } from "./online-booking";
import { requiresDeletionReason } from "@/lib/centre-cancellation";
import { deleteSlotSession } from "@/lib/delete-slot-session.functions";
import { clientRemovalAction, EMPTY_SESSION_CLIENT } from "./remove-session-client";
import { commitAgendaRows, refreshAgenda, removeAgendaRows } from "@/lib/agenda-session-cache";
import { useOnlineAgendaVisibility } from "./use-online-bookings";
import { ESTADO_LABEL, type SesionEstado } from "@/lib/db";
import { servicioColorOf } from "@/lib/colors";
import { useConfirm } from "@/components/confirm-dialog";
import { marcarReservaPorConfirmar, notificarReservasCanceladas, ofrecerPlazasLiberadas, resolverReservaPendiente } from "@/lib/notificaciones.functions";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { useBehaviorConfig } from "@/lib/behavior-config";
import { useCenterConfig } from "@/lib/center-schedule";
import { sessionFillColor, colorCercaDeRojo, colorCercaDeAmbar, estadoColorOf } from "@/lib/colors";
import { useServicios } from "@/lib/servicios";
import { abreviaturaServicio, sessionMainLabel } from "@/lib/session-label";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
  AlertDialogAction,
} from "@/components/ui/alert-dialog";

interface Props {
  date: Date;
  trainers: Trainer[];
  paintTrainerId: string | null;
}

interface DraftSession {
  startMin: number;
  endMin: number;
}

interface LayoutInfo {
  session: Session;
  col: number;
  cols: number;
  span: number;
}

function formatNameUpper(name: string | null | undefined): string {
  return (name ?? "").toUpperCase();
}

const layoutCache = new Map<string, LayoutInfo[]>();

function computeLayout(sessions: Session[]): LayoutInfo[] {
  const cacheKey = sessions
    .map((s) => `${s.id}:${s.hora_inicio}-${s.hora_fin}`)
    .sort()
    .join("|");
  const cached = layoutCache.get(cacheKey);
  if (cached) {
    // El caché sólo guarda posiciones: siempre se reasocian con las sesiones
    // actuales para que cambios como el entrenador se reflejen al instante.
    const byId = new Map(sessions.map((s) => [s.id, s]));
    return cached.map((i) => ({ ...i, session: byId.get(i.session.id) ?? i.session }));
  }


  // Presupuesto de tiempo total: el layout se recalcula en cada píxel de
  // arrastre, así que nunca puede bloquear el hilo principal.
  const deadline =
    (typeof performance !== "undefined" ? performance.now() : Date.now()) + 12;
  const ahora = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

  // Orden estable: por hora_inicio y, en caso de empate, por id.
  // Evita que las tarjetas cambien de columna al re-consultar sesiones
  // (por ejemplo tras asignar un entrenador en modo pintar).
  const sorted = [...sessions].sort((a, b) => {
    const t = a.hora_inicio.localeCompare(b.hora_inicio);
    if (t !== 0) return t;
    return a.id.localeCompare(b.id);
  });
  const result: LayoutInfo[] = [];

  // Greedy column assignment within overlap groups
  const groups: Session[][] = [];
  let current: Session[] = [];
  let currentEnd = "";
  for (const s of sorted) {
    if (current.length === 0 || s.hora_inicio < currentEnd) {
      current.push(s);
      if (s.hora_fin > currentEnd) currentEnd = s.hora_fin;
    } else {
      groups.push(current);
      current = [s];
      currentEnd = s.hora_fin;
    }
  }
  if (current.length) groups.push(current);

  for (const g of groups) {
    const cols: { end: string }[] = [];
    const assignments = new Map<string, number>();
    for (const s of g) {
      let placed = -1;
      // Best-fit: entre las columnas libres elegimos la que acaba más tarde,
      // para que cada columna quede compacta (sin huecos) antes de abrir otra.
      let bestEnd = "";
      for (let i = 0; i < cols.length; i++) {
        if (cols[i].end <= s.hora_inicio && cols[i].end >= bestEnd) {
          bestEnd = cols[i].end;
          placed = i;
        }
      }
      if (placed !== -1) cols[placed] = { end: s.hora_fin };
      if (placed === -1) {
        cols.push({ end: s.hora_fin });
        placed = cols.length - 1;
      }
      assignments.set(s.id, placed);
    }
    const colCount = cols.length;

    const overlaps = (a: Session, b: Session) =>
      a.hora_inicio < b.hora_fin && a.hora_fin > b.hora_inicio;

    /** ¿Puede la sesión ocupar la columna k sin chocar con otra asignada ahí? */
    const colLibre = (k: number, s: Session, asg: Map<string, number>) =>
      k >= 0 &&
      k < colCount &&
      !g.some((o) => o.id !== s.id && asg.get(o.id) === k && overlaps(o, s));

    const dur = (s: Session) =>
      Math.max(1, timeToMin(s.hora_fin) - timeToMin(s.hora_inicio));

    /**
     * Expande cada sesión hacia los lados mientras haya hueco libre.
     * El orden de expansión importa (el primero reclama el hueco), por eso
     * probamos varios órdenes y nos quedamos con el mejor.
     */
    const expandir = (asg: Map<string, number>, orden: Session[]) => {
      const claimed: { col: number; ini: string; fin: string }[] = [];
      const spans = new Map<string, { start: number; end: number }>();
      for (const s of orden) {
        const c = asg.get(s.id)!;
        const libre = (k: number) =>
          colLibre(k, s, asg) &&
          !claimed.some((cl) => cl.col === k && cl.ini < s.hora_fin && cl.fin > s.hora_inicio);
        let start = c;
        while (libre(start - 1)) start--;
        let end = c;
        while (libre(end + 1)) end++;
        for (let k = start; k <= end; k++) claimed.push({ col: k, ini: s.hora_inicio, fin: s.hora_fin });
        spans.set(s.id, { start, end });
      }
      // Mantenemos el orden original de `g` para que el render sea estable.
      return g.map((s) => {
        const sp = spans.get(s.id)!;
        return { session: s, col: sp.start, cols: colCount, span: sp.end - sp.start + 1 };
      });
    };

    /** Área cubierta (ancho ponderado por duración): menos huecos en blanco. */
    const area = (l: LayoutInfo[]) => l.reduce((acc, i) => acc + i.span * dur(i.session), 0);

    const ordenesPara = (asg: Map<string, number>): Session[][] => {
      const porDuracion = [...g].sort((a, b) => dur(b) - dur(a) || a.id.localeCompare(b.id));
      return [
        g,
        porDuracion,
        [...porDuracion].reverse(),
        [...g].sort((a, b) => (asg.get(b.id) ?? 0) - (asg.get(a.id) ?? 0) || a.id.localeCompare(b.id)),
        // Cada sesión tiene una oportunidad explícita de reclamar primero
        // todo su hueco lateral. Esto evita favorecer siempre a las más largas.
        ...g.map((prioritaria) => [prioritaria, ...porDuracion.filter((s) => s.id !== prioritaria.id)]),
      ];
    };

    const mejorPara = (asg: Map<string, number>) => {
      const ordenes = ordenesPara(asg);
      let best = expandir(asg, ordenes[0] ?? g);
      let bestA = area(best);
      for (let i = 1; i < ordenes.length; i++) {
        const orden = ordenes[i];
        if (!orden) continue;
        const l = expandir(asg, orden);
        const a = area(l);
        if (a > bestA) {
          best = l;
          bestA = a;
        }
      }
      return { layout: best, area: bestA };
    };

    // Buscamos recolocaciones conjuntas, no movimientos aislados. Así podemos
    // desplazar varias sesiones aunque cada paso intermedio no mejore el ancho:
    // lo importante es el resultado final con la menor superficie vacía.
    let mejor = mejorPara(assignments);
    let mejorFirma = mejor.layout.map((item) => `${item.col}:${item.span}`).join("|");
    const candidata = new Map<string, number>();
    let combinaciones = 0;
    // Presupuesto adaptado al tamaño del grupo: en grupos grandes la búsqueda
    // exhaustiva crece exponencialmente y congelaba la interfaz al arrastrar.
    const MAX_COMBINACIONES = g.length <= 4 ? 4_000 : g.length <= 6 ? 1_500 : 300;
    let agotado = false;

    const sinTiempo = () => {
      if (agotado) return true;
      if (combinaciones >= MAX_COMBINACIONES || ahora() > deadline) {
        agotado = true;
        return true;
      }
      return false;
    };

    const evaluar = () => {
      const evaluada = mejorPara(candidata);
      const firma = evaluada.layout.map((item) => `${item.col}:${item.span}`).join("|");
      if (evaluada.area > mejor.area || (evaluada.area === mejor.area && firma < mejorFirma)) {
        mejor = evaluada;
        mejorFirma = firma;
      }
    };

    const buscar = (indice: number) => {
      if (sinTiempo()) return;
      if (indice === g.length) {
        combinaciones++;
        evaluar();
        return;
      }
      const sesion = g[indice];
      if (!sesion) return;
      for (let columna = 0; columna < colCount; columna++) {
        const choca = g.slice(0, indice).some((otra) =>
          candidata.get(otra.id) === columna && overlaps(otra, sesion),
        );
        if (choca) continue;
        candidata.set(sesion.id, columna);
        buscar(indice + 1);
        candidata.delete(sesion.id);
        if (sinTiempo()) return;
      }
    };

    if (g.length > 1 && colCount > 1) buscar(0);
    result.push(...mejor.layout);
  }

  if (layoutCache.size > 200) layoutCache.clear();
  layoutCache.set(cacheKey, result.map((i) => ({ ...i })));
  return result;
}



export function AgendaGrid({ date, trainers, paintTrainerId }: Props) {
  const qc = useQueryClient();
  const isoDate = formatDateISO(date);
  const gridRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const draftRef = useRef<DraftSession | null>(null);
  const autoScrollRef = useRef<{ dir: number; speed: number; raf: number | null; lastY: number }>({ dir: 0, speed: 0, raf: null, lastY: 0 });

  // reloj en vivo para la línea horaria
  const [now, setNow] = useState(() => new Date());
  const { colores } = useCenterConfig();
  const behavior = useBehaviorConfig();
  const mostrarAbrev = behavior.mostrarAbreviaturaServicio;
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(id);
  }, []);
  const isToday =
    now.getFullYear() === date.getFullYear() &&
    now.getMonth() === date.getMonth() &&
    now.getDate() === date.getDate();
  const nowMin = now.getHours() * 60 + now.getMinutes() - HOUR_START * 60;
  const nowTop = (nowMin / SLOT_MIN) * SLOT_PX;

  const confirmingPortalRef = useRef(false);
  const paintingTrainerCountRef = useRef(0);
  const pendingPanelWrites = useRef(0);
  const { data: sessions = [] } = useQuery({
    queryKey: ["sessions", isoDate],
    queryFn: async () => {
      const [{ data, error }, cola] = await Promise.all([
        supabase.from("sessions").select("*").eq("fecha", isoDate).order("hora_inicio"),
        (supabase as any).from("reserva_cola").select("id,client_id,user_id,clave,servicio_slug,group_id,hora_inicio,hora_fin").eq("fecha", isoDate).eq("estado", "ofrecida"),
      ]);
      if (error) throw error;
      const rows = (data ?? []) as Session[];
      // Plaza ofrecida al primero de la cola: la sesión sigue visible como
      // reservada "por confirmar" a su nombre mientras decide.
      const ofertas = ((cola?.data ?? []) as any[]).filter((c) => String(c.clave).startsWith("hueco|"));
      if (!ofertas.length) return rows;
      const instIds = ofertas.map((c) => String(c.clave).slice(6));
      const { data: insts } = await supabase.from("service_slot_instances").select("id,trainer_id,hora_inicio,hora_fin,servicio_slug,capacidad").in("id", instIds);
      const instMap = new Map(((insts ?? []) as any[]).map((i) => [i.id, i]));
      const extra: Session[] = [];
      for (const c of ofertas) {
        const inst = instMap.get(String(c.clave).slice(6));
        if (!inst) continue;
        const activos = rows.filter((r) => (r as any).slot_instance_id === inst.id && r.client_id && r.estado !== "cancelada").length;
        if (activos >= Math.max(1, inst.capacidad ?? 1)) continue;
        extra.push({
          id: `cola-${c.id}`, client_id: c.client_id, trainer_id: inst.trainer_id, fecha: isoDate,
          hora_inicio: inst.hora_inicio, hora_fin: inst.hora_fin, estado: "reservada", ocupacion: 1,
          tipo: null, incidencia: null, recurrencia_id: null, created_at: "", updated_at: "", titulo: null,
          no_contabilizar: false, por_confirmar: true, group_id: null, booked_by_user_id: c.user_id,
          booking_tipo: "cola", servicio_slug: inst.servicio_slug, slot_instance_id: inst.id, __cola: true,
        } as unknown as Session);
      }
      return [...rows, ...extra].sort((a, b) => a.hora_inicio.localeCompare(b.hora_inicio));
    },
    // Sin sondeo mientras se guarda: el guardado no compite con lecturas y no hay parpadeos.
    refetchInterval: () => (confirmingPortalRef.current || paintingTrainerCountRef.current > 0 || pendingPanelWrites.current > 0 || qc.isMutating() > 0 ? false : 1000),
  });

  // Personas en cola (esperando o con plaza ofrecida) por sesión del día.
  const { data: colaDia = [] } = useQuery({
    queryKey: ["reserva-cola-dia", isoDate],
    queryFn: async () => {
      const { data } = await (supabase as any)
        .from("reserva_cola")
        .select("id,client_id,clave")
        .eq("fecha", isoDate)
        .in("estado", ["en_cola", "ofrecida"])
        .order("created_at").order("id");
      return (data ?? []) as { id: string; client_id: string; clave: string }[];
    },
    refetchInterval: 1000,
  });
  const colaCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const c of colaDia) {
      const k = normalizeQueueKey(c.clave);
      m.set(k, (m.get(k) ?? 0) + 1);
    }
    return m;
  }, [colaDia]);
  const manualQueueKeys = useMemo(() => agendaManualQueueKeys(sessions, colaDia), [sessions, colaDia]);

  const { data: clients = [] } = useQuery({
    queryKey: ["clients"],
    queryFn: async () => {
      const { data } = await supabase.from("clients").select("*").order("nombre");
      return (data ?? []) as Client[];
    },
  });

  const { data: bonos = [] } = useQuery({
    queryKey: ["client_bonos"],
    queryFn: async () => {
      const { data } = await supabase.from("client_bonos").select("*");
      return (data ?? []) as ClientBono[];
    },
  });

  const { data: catalogo = [] } = useQuery({
    queryKey: ["bonos_catalogo"],
    queryFn: async () => {
      const { data } = await supabase.from("bonos_catalogo").select("*").order("orden");
      return data ?? [];
    },
  });

  const { data: servicios = [] } = useServicios();
  // Plazas de cada sesión: las define el servicio (Servicios → capacidad por sesión).
  const servicioCapMap = useMemo(
    () => new Map(servicios.map((s) => [s.slug, Math.max(1, s.capacidad_default ?? 1)])),
    [servicios],
  );
  const servicioGrupoSlug = useMemo(
    () => servicios.find((s) => Math.max(1, s.capacidad_default ?? 1) > 1)?.slug ?? "",
    [servicios],
  );
  const servicioAbrevMap = useMemo(
    () => new Map(servicios.map((s) => [s.slug, abreviaturaServicio(s.nombre, s.abreviatura)])),
    [servicios],
  );
  /** Clientes apuntados a la misma franja de un servicio con varias plazas. */
  const slotClientsMap = useMemo(() => {
    const m = new Map<string, { id: string | null; titulo: string | null; prueba: boolean }[]>();
    for (const s of sessions) {
      if (s.ocupacion === 2 || (!s.client_id && !s.titulo) || s.estado === "cancelada") continue;
      const key = `${(s as { servicio_slug?: string | null }).servicio_slug ?? ""}|${s.hora_inicio}`;
      const entry = { id: s.client_id, titulo: s.titulo ?? null, prueba: s.tipo === "prueba" };
      const arr = m.get(key);
      if (arr) arr.push(entry); else m.set(key, [entry]);
    }
    return m;
  }, [sessions]);

  // Huecos de Reservas del día: su capacidad puede editarse y manda sobre la del servicio.
  const { data: huecosDia = [] } = useQuery({
    queryKey: ["slot-instances-day", isoDate],
    queryFn: async () => {
      const { data } = await supabase
        .from("service_slot_instances")
        .select("id,servicio_slug,hora_inicio,capacidad,activo")
        .eq("fecha", isoDate)
        .eq("activo", true);
      return (data ?? []) as { id: string; servicio_slug: string; hora_inicio: string; capacidad: number }[];
    },
  });
  const huecoCapMap = useMemo(() => {
    const m = new Map<string, number>();
    for (const h of huecosDia) {
      m.set(`${h.servicio_slug}|${h.hora_inicio}`, Math.max(1, h.capacidad ?? 1));
    }
    return m;
  }, [huecosDia]);
  /** Reservas ocupadas por franja de hueco (clientes con plaza, sin canceladas). */
  const huecoOcupadosMap = useMemo(() => {
    const m = new Map<string, number>();
    for (const s of sessions) {
      if (!s.client_id || s.estado === "cancelada") continue;
      const key = `${(s as { servicio_slug?: string | null }).servicio_slug ?? ""}|${s.hora_inicio}`;
      if (!huecoCapMap.has(key)) continue;
      m.set(key, (m.get(key) ?? 0) + 1);
    }
    return m;
  }, [sessions, huecoCapMap]);
  /** Capacidad y ocupación por instancia exacta: dos sesiones a la misma hora son independientes. */
  const instCapMap = useMemo(() => new Map(huecosDia.map((h: any) => [h.id as string, Math.max(1, h.capacidad ?? 1)])), [huecosDia]);
  const instOcupadosMap = useMemo(() => {
    const m = new Map<string, number>();
    for (const s of sessions) {
      const id = (s as any).slot_instance_id as string | null;
      if (!id || !s.client_id || s.estado === "cancelada") continue;
      m.set(id, (m.get(id) ?? 0) + 1);
    }
    return m;
  }, [sessions]);
  const clientMap = useMemo(() => new Map(clients.map((c) => [c.id, c])), [clients]);
  const trainerMap = useMemo(() => new Map(trainers.map((t) => [t.id, t])), [trainers]);

  // Agrupar sesiones de grupo (mismo recurrencia_id + misma franja) en un solo bloque visual.
  const onlineVisible = useOnlineAgendaVisibility(sessions, isoDate, isoDate, servicioCapMap);
  const { displaySessions, groupMembers } = useMemo(() => {
    const groups = new Map<string, Session[]>();
    const display: Session[] = [];
    const members = new Map<string, Session[]>(); // primary.id -> member sessions
    for (const s of sessions) {
      if (s.slot_instance_id || (s.recurrencia_id && s.ocupacion === 2)) {
        const key = sessionBlockKey(s);
        const arr = groups.get(key);
        if (arr) arr.push(s); else groups.set(key, [s]);
      } else {
        display.push(s);
      }
    }
    for (const arr of groups.values()) {
      // Representante: una sesión activa (no cancelada) con servicio, para que
      // el bloque vuelva a "reservada" en cuanto entra una nueva reserva.
      const conServicio = (s: Session) => !!(s as { servicio_slug?: string | null }).servicio_slug;
      const primary = sessionBlockSummary(arr, behavior.graciaAutoRealizadaMin).representative;
      if (!primary) continue;
      display.push(primary);
      members.set(primary.id, arr);
    }
    // Una cancelación no ocupa bloque propio si la misma sesión ya tiene otra
    // reserva activa: el cliente cancelado se ve en la pestaña Cancelados.
    const visibleIds = new Set(onlineVisible.map((session) => session.id));
    const visibles = visibleAgendaSessions(display).filter((session) => visibleIds.has(session.id) ||
      (members.get(session.id)?.some((member) => visibleIds.has(member.id)) ?? false));
    return { displaySessions: visibles, groupMembers: members };
  }, [sessions, onlineVisible, behavior.graciaAutoRealizadaMin]);

  // Drag-to-create
  const [draft, setDraft] = useState<DraftSession | null>(null);
  const dragStartRef = useRef<number | null>(null);

  function onMouseDown(e: React.MouseEvent<HTMLDivElement>) {
    if ((e.target as HTMLElement).closest("[data-session]")) return;
    const rect = gridRef.current!.getBoundingClientRect();
    const y = e.clientY - rect.top;
    const m = Math.max(0, pxToMin(y));
    dragStartRef.current = m;
    const d = { startMin: m, endMin: m + 30 };
    draftRef.current = d;
    setDraft(d);
  }

  // Drag-to-move existing
  const [moving, setMoving] = useState<{ id: string; offset: number; dur: number } | null>(null);
  const [movePreview, setMovePreview] = useState<number | null>(null);
  const movedRef = useRef(false);
  const suppressClickRef = useRef(false);

  // Resize existing
  const [resizing, setResizing] = useState<{ id: string; edge: "top" | "bottom"; startMin: number; endMin: number } | null>(null);
  const [resizePreview, setResizePreview] = useState<{ startMin: number; endMin: number } | null>(null);

  // Layout recomputed live so that a session being dragged/resized adapts its
  // width to whatever slot it is hovering over.
  const layout = useMemo(() => {
    let sessionsForLayout = displaySessions;
    if (moving && movePreview !== null) {
      sessionsForLayout = displaySessions.map((s) => {
        if (s.id !== moving.id) return s;
        const newStart = minToTime(movePreview);
        const newEnd = minToTime(movePreview + moving.dur);
        return { ...s, hora_inicio: newStart, hora_fin: newEnd };
      });
    } else if (resizing && resizePreview) {
      sessionsForLayout = displaySessions.map((s) => {
        if (s.id !== resizing.id) return s;
        return {
          ...s,
          hora_inicio: minToTime(resizePreview.startMin),
          hora_fin: minToTime(resizePreview.endMin),
        };
      });
    }
    return computeLayout(sessionsForLayout);
  }, [displaySessions, moving, movePreview, resizing, resizePreview]);

  // Pending time-change on a series → ask scope (this / future).
  const [pendingTimeEdit, setPendingTimeEdit] = useState<{
    id: string;
    recurrencia_id: string;
    fecha: string;
    hora_inicio: string;
    hora_fin: string;
  } | null>(null);

  // Un bloque de grupo son varias filas (una por cliente): mover/redimensionar
  // debe afectar a todas ellas, no solo a la representante.
  function blockIds(id: string) {
    // Busca el bloque que contiene la fila, aunque ya no sea la representante
    // (al añadir clientes la representante puede cambiar).
    const direct = groupMembers.get(id);
    if (direct && direct.length) return direct.map((m) => m.id);
    for (const members of groupMembers.values()) {
      if (members.some((m) => m.id === id)) return members.map((m) => m.id);
    }
    return [id];
  }

  async function applyTimeEdit(scope: "one" | "future") {
    if (!pendingTimeEdit) return;
    const p = pendingTimeEdit;
    if (scope === "one") {
      const { error } = await supabase.from("sessions").update({ hora_inicio: p.hora_inicio, hora_fin: p.hora_fin }).in("id", blockIds(p.id));
      if (error) toast.error(error.message);
    } else {
      const { error } = await supabase.from("sessions")
        .update({ hora_inicio: p.hora_inicio, hora_fin: p.hora_fin })
        .eq("recurrencia_id", p.recurrencia_id)
        .gte("fecha", p.fecha);
      if (error) toast.error(error.message);
      else toast.success("Serie futura actualizada");
    }
    setPendingTimeEdit(null);
    qc.invalidateQueries({ queryKey: ["sessions"] });
  }

  // Edición de horario sobre una sesión con reservas hechas por clientes desde la app.
  const [pendingPortalEdit, setPendingPortalEdit] = useState<{
    sess: Session;
    newStart: string;
    newEnd: string;
    portalIds: string[];
  } | null>(null);

  function isPortalRow(s: Session) {
    const r = s as Session & { booked_by_user_id?: string | null; booking_tipo?: string | null };
    return !!s.client_id && !!r.booked_by_user_id && r.booking_tipo !== "centro";
  }

  async function confirmPortalEdit() {
    const p = pendingPortalEdit;
    if (!p) return;
    confirmingPortalRef.current = true;
    setPendingPortalEdit(null);
    const ids = blockIds(p.sess.id);
    const restantes = ids.filter((id) => !p.portalIds.includes(id));
    let toDelete = p.portalIds;
    let keep: string | null = null;
    if (restantes.length === 0) {
      const [k, ...rest] = p.portalIds;
      keep = k;
      toDelete = rest;
    }
    // Actualización optimista inmediata en la agenda.
    await qc.cancelQueries({ queryKey: ["sessions", isoDate] });
    const idSet = new Set(ids);
    const delSet = new Set(toDelete);
    qc.setQueryData<Session[]>(["sessions", isoDate], (old) =>
      (old ?? [])
        .filter((s) => !delSet.has(s.id))
        .map((s) => {
          if (!idSet.has(s.id)) return s;
          const base = { ...s, hora_inicio: p.newStart, hora_fin: p.newEnd } as Session;
          return s.id === keep
            ? ({ ...base, client_id: null, booked_by_user_id: null, booking_tipo: null, por_confirmar: false } as Session)
            : base;
        }),
    );
    // Aviso a clientes antes de borrar las filas (el servidor necesita leerlas).
    await notificarReservasCanceladas({ data: { sessionIds: p.portalIds } }).catch(() => {});
    if (keep) {
      const { error } = await supabase
        .from("sessions")
        .update({ client_id: null, booked_by_user_id: null, booking_tipo: null, por_confirmar: false })
        .eq("id", keep);
      if (error) toast.error(error.message);
    }
    if (toDelete.length) {
      const { error } = await supabase.from("sessions").delete().in("id", toDelete);
      if (error) toast.error(error.message);
    }
    qc.invalidateQueries({ queryKey: ["notificaciones-pendientes"] });
    try {
      await handleTimeChange(p.sess, p.newStart, p.newEnd, true);
    } finally {
      confirmingPortalRef.current = false;
    }
  }

  async function handleTimeChange(sess: Session, newStart: string, newEnd: string, skipPortalCheck = false) {
    if (!skipPortalCheck) {
      const blockSet = new Set(blockIds(sess.id));
      const portalIds = sessions.filter((s) => blockSet.has(s.id) && isPortalRow(s)).map((s) => s.id);
      if (portalIds.length) {
        setPendingPortalEdit({ sess, newStart, newEnd, portalIds });
        return;
      }
    }
    // Si la sesión estaba "realizada" y se mueve al futuro, revertir a "reservada".
    const newEndDate = new Date(`${sess.fecha}T${newEnd}`);
    const revertToReservada = sess.estado === "realizada" && newEndDate > new Date();
    const extra = revertToReservada ? { estado: "reservada" as const } : {};
    const ids = blockIds(sess.id);
    if (!sess.recurrencia_id) {
      const { error } = await supabase.from("sessions").update({ hora_inicio: newStart, hora_fin: newEnd, ...extra }).in("id", ids);
      if (error) toast.error(error.message);
      qc.invalidateQueries({ queryKey: ["sessions"] });
      qc.invalidateQueries({ queryKey: ["client_bonos"] });
      return;
    }
    // Solo preguntar por el "scope" si existen hermanas futuras en la serie.
    const { count } = await supabase
      .from("sessions")
      .select("id", { count: "exact", head: true })
      .eq("recurrencia_id", sess.recurrencia_id)
      .gt("fecha", sess.fecha);
    if ((count ?? 0) > 0) {
      setPendingTimeEdit({
        id: sess.id,
        recurrencia_id: sess.recurrencia_id,
        fecha: sess.fecha,
        hora_inicio: newStart,
        hora_fin: newEnd,
      });
    } else {
      const { error } = await supabase.from("sessions").update({ hora_inicio: newStart, hora_fin: newEnd, ...extra }).in("id", ids);
      if (error) toast.error(error.message);
      qc.invalidateQueries({ queryKey: ["sessions"] });
      qc.invalidateQueries({ queryKey: ["client_bonos"] });
    }
  }

  useEffect(() => {
    function stopAutoScroll() {
      if (autoScrollRef.current.raf !== null) {
        cancelAnimationFrame(autoScrollRef.current.raf);
        autoScrollRef.current.raf = null;
      }
      autoScrollRef.current.dir = 0;
    }
    function up() {
      stopAutoScroll();
      if (dragStartRef.current !== null && draftRef.current) {
        const d = draftRef.current;
        setPanelSession({
          id: "",
          fecha: isoDate,
          hora_inicio: minToTime(d.startMin),
          hora_fin: minToTime(d.endMin),
          trainer_id: paintTrainerId,
          estado: "reservada",
          ocupacion: 1,
          servicio_slug: servicios[0]?.slug ?? "",
        } as Session);
        dragStartRef.current = null;
        draftRef.current = null;
        setDraft(null);
      }
      if (moving && movePreview !== null) {
        if (movedRef.current) suppressClickRef.current = true;
        const snapped = snapMin(movePreview);
        const newStart = minToTime(snapped);
        const newEnd = minToTime(snapped + moving.dur);
        const movingId = moving.id;
        const movingSession = sessions.find((s) => s.id === movingId);
        const movingIds = new Set(blockIds(movingId));
        qc.setQueryData<Session[]>(["sessions", isoDate], (old) =>
          (old ?? []).map((s) => (movingIds.has(s.id) ? { ...s, hora_inicio: newStart, hora_fin: newEnd } : s)),
        );
        if (movingSession && movedRef.current) {
          void handleTimeChange(movingSession, newStart, newEnd);
        }
      }
      setMoving(null);
      setMovePreview(null);
      movedRef.current = false;
      if (resizing && resizePreview) {
        suppressClickRef.current = true;
        const newStart = minToTime(snapMin(resizePreview.startMin));
        const newEnd = minToTime(snapMin(resizePreview.endMin));
        const resizingId = resizing.id;
        const resizingSession = sessions.find((s) => s.id === resizingId);
        const resizingIds = new Set(blockIds(resizingId));
        qc.setQueryData<Session[]>(["sessions", isoDate], (old) =>
          (old ?? []).map((s) => (resizingIds.has(s.id) ? { ...s, hora_inicio: newStart, hora_fin: newEnd } : s)),
        );
        if (resizingSession) {
          void handleTimeChange(resizingSession, newStart, newEnd);
        }
      }
      setResizing(null);
      setResizePreview(null);
    }
    function autoScrollTick() {
      if (autoScrollRef.current.dir === 0 || !scrollRef.current || !gridRef.current) {
        autoScrollRef.current.raf = null;
        return;
      }
      const scrollEl = scrollRef.current;
      scrollEl.scrollTop += autoScrollRef.current.dir * autoScrollRef.current.speed;
      const maxScroll = scrollEl.scrollHeight - scrollEl.clientHeight;
      scrollEl.scrollTop = Math.max(0, Math.min(scrollEl.scrollTop, maxScroll));

      const rect = gridRef.current.getBoundingClientRect();
      const clientY = autoScrollRef.current.lastY;
      if (moving) {
        const y = clientY - rect.top - moving.offset;
        const next = Math.max(0, snapMin(pxToMinRaw(y)));
        setMovePreview((prev) => {
          if (prev !== null && prev !== next) movedRef.current = true;
          return next;
        });
      } else if (resizing) {
        const m = Math.max(0, snapMin(pxToMinRaw(clientY - rect.top)));
        if (resizing.edge === "top") {
          const newStart = Math.min(m, resizing.endMin - SLOT_MIN);
          setResizePreview({ startMin: newStart, endMin: resizing.endMin });
        } else {
          const newEnd = Math.max(m, resizing.startMin + SLOT_MIN);
          setResizePreview({ startMin: resizing.startMin, endMin: newEnd });
        }
      } else if (dragStartRef.current !== null) {
        const y = clientY - rect.top;
        const m = snapMin(pxToMinRaw(y));
        const start = dragStartRef.current;
        const end = Math.max(m, start + 15);
        const d = { startMin: start, endMin: end };
        draftRef.current = d;
        setDraft(d);
      }
      autoScrollRef.current.raf = requestAnimationFrame(autoScrollTick);
    }
    function move(e: MouseEvent) {
      if (!gridRef.current) return;
      autoScrollRef.current.lastY = e.clientY;
      const rect = gridRef.current.getBoundingClientRect();
      if (moving) {
        const y = e.clientY - rect.top - moving.offset;
        const next = Math.max(0, snapMin(pxToMinRaw(y)));
        setMovePreview((prev) => {
          if (prev !== null && prev !== next) movedRef.current = true;
          return next;
        });
      } else if (resizing) {
        const m = Math.max(0, snapMin(pxToMinRaw(e.clientY - rect.top)));
        if (resizing.edge === "top") {
          const newStart = Math.min(m, resizing.endMin - SLOT_MIN);
          setResizePreview({ startMin: newStart, endMin: resizing.endMin });
        } else {
          const newEnd = Math.max(m, resizing.startMin + SLOT_MIN);
          setResizePreview({ startMin: resizing.startMin, endMin: newEnd });
        }
      } else if (dragStartRef.current !== null) {
        const y = e.clientY - rect.top;
        const m = snapMin(pxToMinRaw(y));
        const start = dragStartRef.current;
        const end = Math.max(m, start + 15);
        const d = { startMin: start, endMin: end };
        draftRef.current = d;
        setDraft(d);
      }
      if (scrollRef.current && (moving || resizing || dragStartRef.current !== null)) {
        const sRect = scrollRef.current.getBoundingClientRect();
        const MARGIN = 40;
        if (e.clientY < sRect.top + MARGIN) {
          autoScrollRef.current.dir = -1;
          autoScrollRef.current.speed = Math.min(20, Math.max(4, (sRect.top + MARGIN - e.clientY) / 4));
        } else if (e.clientY > sRect.bottom - MARGIN) {
          autoScrollRef.current.dir = 1;
          autoScrollRef.current.speed = Math.min(20, Math.max(4, (e.clientY - (sRect.bottom - MARGIN)) / 4));
        } else {
          autoScrollRef.current.dir = 0;
        }
        if (autoScrollRef.current.dir !== 0 && autoScrollRef.current.raf === null) {
          autoScrollRef.current.raf = requestAnimationFrame(autoScrollTick);
        }
      }
    }
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
    return () => {
      stopAutoScroll();
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
    };
  }, [moving, movePreview, resizing, resizePreview, qc, isoDate, sessions, paintTrainerId, servicios]);

  // Dialog
  const [panelSession, setPanelSession] = useState<Session | null>(null);
  // Solo se ofrece "Eliminar sesiones futuras" si la serie tiene repeticiones posteriores.
  const { data: futureSeries = false } = useQuery({
    queryKey: ["future-series", panelSession?.recurrencia_id ?? null, panelSession?.fecha ?? null],
    enabled: !!panelSession?.recurrencia_id && !!panelSession?.id,
    queryFn: async () => {
      const { count } = await supabase.from("sessions").select("id", { count: "exact", head: true }).eq("recurrencia_id", panelSession!.recurrencia_id!).gt("fecha", panelSession!.fecha);
      return (count ?? 0) > 0;
    },
  });
  const { confirm: confirmPanel, dialog: confirmPanelDialog } = useConfirm();

  // Click on a session — if paintMode, just assign trainer
  async function handleSessionClick(s: Session, e: React.MouseEvent) {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      e.stopPropagation();
      return;
    }
    if (paintTrainerId) {
      e.stopPropagation();
      const newTrainerId = s.trainer_id === paintTrainerId ? null : paintTrainerId;
      const ids = blockIds(s.id);
      const idSet = new Set(ids);
      paintingTrainerCountRef.current += 1;
      try {
        await qc.cancelQueries({ queryKey: ["sessions", isoDate] });
        const previous = qc.getQueryData<Session[]>(["sessions", isoDate]);
        // Actualización optimista de todo el bloque: refleja las iniciales al instante
        // y evita que una recarga ya iniciada restaure temporalmente el entrenador anterior.
        qc.setQueryData<Session[]>(["sessions", isoDate], (old) =>
          (old ?? []).map((x) => (idSet.has(x.id) ? { ...x, trainer_id: newTrainerId } : x)),
        );
        const { error } = await supabase.from("sessions").update({ trainer_id: newTrainerId }).in("id", ids);
        if (error) {
          toast.error(error.message);
          qc.setQueryData(["sessions", isoDate], previous);
        } else {
          void qc.invalidateQueries({ queryKey: ["trainer-month-counts"] });
        }
      } finally {
        paintingTrainerCountRef.current = Math.max(0, paintingTrainerCountRef.current - 1);
      }
      return;
    }
    setPanelSession(s);
  }

  async function savePanelSession(ps: Session, draft: HuecoPanelDraft): Promise<boolean> {
    if ((ps as any).__cola) {
      toast.info("La plaza está ofrecida al primero en cola; podrás editarla cuando confirme o rechace.");
      return false;
    }
    if (!ps.id) {
      const capacity = Math.max(1, draft.plazas ?? servicioCapMap.get(draft.servicioSlug) ?? 1);
      const selected = draft.clientIds.slice(0, capacity);
      const members = draftSessionMembers(selected, draft.cancelledClients, draft.notas);
      const grouped = capacity > 1 || members.length > 1;
      const recurrenciaId = draft.repeatWeeks > 0 || grouped ? crypto.randomUUID() : null;
      const inserts = Array.from({ length: draft.repeatWeeks + 1 }, (_, week) => (week === 0 ? members : draftSessionMembers(selected, [])).map(({ clientId, cancellation }) => {
        const fecha = new Date(`${ps.fecha}T00:00:00`);
        fecha.setDate(fecha.getDate() + week * 7);
        return {
          fecha: formatDateISO(fecha),
          hora_inicio: `${draft.horaInicio}:00`,
          hora_fin: `${draft.horaFin}:00`,
          trainer_id: week === 0 ? draft.trainerId : null,
          servicio_slug: draft.servicioSlug,
          client_id: clientId,
          estado: cancellation ? "cancelada" : automaticSessionState(formatDateISO(fecha), `${draft.horaFin}:00`, behavior.graciaAutoRealizadaMin, draft.porConfirmar),
          tipo: week === 0 && clientId && draft.pruebaClientIds.includes(clientId) ? "prueba" : null,
          por_confirmar: !cancellation && draft.estado === "reservada" && draft.porConfirmar,
          no_contabilizar: cancellation?.noContabilizar ?? false,
          incidencia: cancellation ? newCancellationIncidence(cancellation.incidencia) : draft.notas || null,
          ocupacion: grouped ? 2 : 1,
          recurrencia_id: recurrenciaId,
          plazas: draft.plazas,
        };
      })).flat();
      await qc.cancelQueries({ queryKey: ["sessions", isoDate] });
      const { data: created, error } = await supabase.from("sessions").insert(inserts as any).select("*");
      if (error) return toast.error(error.message), false;
      commitAgendaRows(qc, (created ?? []) as Session[]);
      const queueSessionId = queueSavedSessionId(created ?? [], ps.fecha);
      if (queueSessionId) await saveQueueDraft(draft.queueClientIds ?? [], { sessionId: queueSessionId });
      void qc.invalidateQueries({ queryKey: ["reserva-cola-dia"] });
      void qc.invalidateQueries({ queryKey: ["reserva-cola-range"] });
      const assigned = inserts.filter((row) => !!row.client_id && row.estado !== "cancelada").map((row) => ({ clientId: row.client_id as string, fecha: row.fecha, hora: row.hora_inicio }));
      if (assigned.length) void import("@/lib/notificaciones.functions").then(({ notificarSesionesAsignadas }) => notificarSesionesAsignadas({ data: { sesiones: assigned.slice(0, 100) } })).catch(() => {});
      refreshAgenda(qc);
      toast.success(draft.repeatWeeks ? `Sesión creada (+${draft.repeatWeeks} repeticiones)` : "Sesión creada");
      return true;
    }
    const blockIdList = [...new Set([...blockIds(ps.id), ...agendaPresentationMembers(ps, sessions).map((row) => row.id)])];
    // Lee el estado actual: las cancelaciones hechas en el panel abierto y los
    // clientes que sustituyen a una cancelación pertenecen a esta misma sesión.
    const [{ data: freshBlock }, { data: replacements }] = await Promise.all([
      supabase.from("sessions").select("*").in("id", blockIdList),
      supabase.from("sessions").select("*").in("reemplaza_session_id", blockIdList).neq("estado", "cancelada"),
    ]);
    const freshRows = [...((freshBlock ?? []) as Session[]), ...((replacements ?? []) as Session[]).filter((r) => !blockIdList.includes(r.id))];
    let allRows = freshRows.length ? freshRows : sessions.filter((row) => blockIdList.includes(row.id));
    try { allRows = await saveSessionClients(qc, allRows, draft, ps); }
    catch (error) { toast.error(error instanceof Error ? error.message : "No se pudieron guardar los clientes"); return false; }
    const allIds = allRows.map((row) => row.id);
    // Las cancelaciones de clientes se conservan tal cual (siguen contabilizando):
    // nunca se reescribe su estado. Si solo quedan cancelaciones, se guardan
    // en ellas los datos comunes de la sesión (hora, entrenador, servicio, notas).
    const hayActivas = allRows.some((row) => row.estado !== "cancelada");
    const ids = allRows.filter((row) => row.estado !== "cancelada").map((row) => row.id);
    const idSet = new Set(ids);
    const cancelledOnlyIds = hayActivas ? [] : allIds;
    const rows = allRows.filter((row) => idSet.has(row.id));
    // Sesión de Prueba es de cada cliente: filas guardadas marcadas o clientes nuevos marcados.
    const esFilaPrueba = (row: Session) => draft.pruebaSessionIds.includes(row.id) || (!!row.client_id && draft.pruebaClientIds.includes(row.client_id));
    const pendingPortalIds = rows.filter((row) => !!row.por_confirmar && isPortalRow(row)).map((row) => row.id);
    const portalIds = rows.filter(isPortalRow).map((row) => row.id);
    const changesBookedSlot =
      ps.hora_inicio.slice(0, 5) !== draft.horaInicio ||
      ps.hora_fin.slice(0, 5) !== draft.horaFin ||
      (ps.trainer_id ?? null) !== draft.trainerId;
    if (changesBookedSlot && portalIds.length) {
      const proceed = await confirmPanel({
        title: "Esta sesión tiene reservas de clientes",
        description: portalIds.length > 1
          ? `Hay ${portalIds.length} clientes que reservaron esta sesión desde la app. Si editas la sesión, sus reservas se cancelarán y se les avisará.`
          : "Un cliente reservó esta sesión desde la app. Si editas la sesión, su reserva se cancelará y se le avisará.",
        confirmText: "Continuar",
        cancelText: "Cancelar",
        destructive: false,
      });
      if (!proceed) return false;
      await notificarReservasCanceladas({ data: { sessionIds: portalIds } }).catch(() => {});
      const portalSet = new Set(portalIds);
      const retainedId = rows.length === portalIds.length ? portalIds[0] : null;
      const toDelete = portalIds.filter((id) => id !== retainedId);
      if (retainedId) {
        const { error } = await supabase.from("sessions").update({ client_id: null, booked_by_user_id: null, booking_tipo: null, por_confirmar: false }).eq("id", retainedId);
        if (error) return toast.error(error.message), false;
      }
      if (toDelete.length) {
        const { error } = await supabase.from("sessions").delete().in("id", toDelete);
        if (error) return toast.error(error.message), false;
      }
      for (const id of portalSet) idSet.delete(id);
      if (retainedId) idSet.add(retainedId);
    }
    if (pendingPortalIds.length && !draft.porConfirmar && draft.estado === "reservada") {
      await Promise.all(pendingPortalIds.map((id) => resolverReservaPendiente({ data: { sessionId: id, accion: "confirmar" } }).catch(() => {})));
    } else if (!pendingPortalIds.length && draft.porConfirmar && draft.estado === "reservada") {
      await Promise.all(portalIds.map((id) => marcarReservaPorConfirmar({ data: { sessionId: id } }).catch(() => {})));
    }
    const nextEstado = automaticSessionState(ps.fecha, `${draft.horaFin}:00`, behavior.graciaAutoRealizadaMin, draft.porConfirmar);
    await qc.cancelQueries({ queryKey: ["sessions", isoDate] });
    const previous = qc.getQueryData<Session[]>(["sessions", isoDate]);
    qc.setQueryData<Session[]>(["sessions", isoDate], (old) => (old ?? []).map((row) => idSet.has(row.id) ? ({
      ...row,
      servicio_slug: draft.servicioSlug,
      hora_inicio: `${draft.horaInicio}:00`,
      hora_fin: `${draft.horaFin}:00`,
      trainer_id: draft.trainerId,
      estado: nextEstado,
      tipo: esFilaPrueba(row) ? "prueba" : null,
      por_confirmar: draft.estado === "reservada" && draft.porConfirmar,
      incidencia: draft.notas || null,
      plazas: draft.plazas,
    } as Session) : row));
    const updateIds = Array.from(idSet);
    const { error } = updateIds.length ? await supabase.from("sessions").update({
      hora_inicio: `${draft.horaInicio}:00`,
      hora_fin: `${draft.horaFin}:00`,
      servicio_slug: draft.servicioSlug,
      trainer_id: draft.trainerId,
      estado: nextEstado,
      por_confirmar: draft.estado === "reservada" && draft.porConfirmar,
      incidencia: draft.notas || null,
      plazas: draft.plazas,
    } as any).in("id", updateIds) : { error: null };
    if (!error && updateIds.length) {
      const pruebaIds = allRows.filter((row) => updateIds.includes(row.id) && esFilaPrueba(row)).map((row) => row.id);
      const normalIds = updateIds.filter((id) => !pruebaIds.includes(id));
      if (pruebaIds.length) await supabase.from("sessions").update({ tipo: "prueba" } as any).in("id", pruebaIds);
      if (normalIds.length) await supabase.from("sessions").update({ tipo: null } as any).in("id", normalIds);
    }
    if (error) {
      qc.setQueryData(["sessions", isoDate], previous);
      toast.error(error.message);
      return false;
    }
    // Las plazas son de toda la sesión: también se guardan en sus cancelaciones.
    const restoIds = allIds.filter((id) => !idSet.has(id) && !cancelledOnlyIds.includes(id));
    if (restoIds.length) await supabase.from("sessions").update({ plazas: draft.plazas } as any).in("id", restoIds);
    if (cancelledOnlyIds.length) {
      const { error: cancelledError } = await supabase.from("sessions").update({
        hora_inicio: `${draft.horaInicio}:00`,
        hora_fin: `${draft.horaFin}:00`,
        servicio_slug: draft.servicioSlug,
        trainer_id: draft.trainerId,
        plazas: draft.plazas,
      } as any).in("id", cancelledOnlyIds);
      if (cancelledError) return toast.error(cancelledError.message), false;
      // Reserved notes live on active rows, never on a client's cancellation.
    }
    // Marcas de "No contabilizar" hechas en el panel antes de guardar.
    for (const [sessionId, value] of Object.entries(draft.noContabilizar ?? {})) {
      await supabase.from("sessions").update({ no_contabilizar: value } as any).eq("id", sessionId);
    }
    // Si el único cambio es la cancelación de uno o varios clientes, no se
    // pregunta por el alcance: la cancelación se guarda siempre solo en la
    // sesión presente, nunca en las futuras de la serie.
    const filasBloque = sessions.filter((row) => blockIdList.includes(row.id));
    const activasOrig = filasBloque.filter((row) => row.estado !== "cancelada");
    const canceladosSessionIds = new Set(draft.cancelledClients.map((c) => c.sessionId).filter((id): id is string => !!id));
    const soloCancelacionClientes = isOnlyClientCancellationPanel({
      hasCancellation: draft.cancelledClients.length > 0 || Object.keys(draft.noContabilizar ?? {}).length > 0,
      removedCount: draft.removedSessionIds.length,
      repeatWeeks: draft.repeatWeeks,
      horaInicioOriginal: ps.hora_inicio ?? "",
      horaFinOriginal: ps.hora_fin ?? "",
      horaInicio: draft.horaInicio,
      horaFin: draft.horaFin,
      trainerOriginal: ps.trainer_id ?? null,
      trainerId: draft.trainerId,
      servicioOriginal: ps.servicio_slug ?? "",
      servicioSlug: draft.servicioSlug,
      esPruebaOriginal: false,
      esPrueba: draft.pruebaClientIds.length > 0 || activasOrig.some((row) => (row.tipo === "prueba") !== draft.pruebaSessionIds.includes(row.id)),
      porConfirmarOriginal: !!ps.por_confirmar,
      porConfirmar: draft.porConfirmar,
      notasOriginal: sessionSharedNote(ps) ?? "",
      notas: draft.notas,
      plazasOriginal: (ps as any).plazas ?? null,
      plazas: draft.plazas,
      noContabilizarCount: Object.keys(draft.noContabilizar ?? {}).length,
      clientesOriginales: activasOrig.map((row) => row.client_id).filter((id): id is string => !!id),
      cancelledClientIds: draft.cancelledClients.map((c) => c.clientId),
      clientIds: draft.clientIds,
      nombresEsperados: activasOrig
        .filter((row) => !row.client_id && row.titulo && !canceladosSessionIds.has(row.id))
        .map((row) => (row.titulo as string).trim()),
      nombresActuales: draft.clientNames.map((nombre) => nombre.trim()).filter(Boolean),
    });
    if (draft.repeatWeeks === 0 && ps.recurrencia_id && futureSeries && !soloCancelacionClientes) {
      const aplicar = await confirmPanel({
        title: "Esta sesión se repite en semanas futuras",
        description: "¿Quieres aplicar los cambios también a las sesiones futuras o solo a esta sesión?",
        confirmText: "Aplicar a sesiones futuras",
        cancelText: "Solo esta sesión",
        destructive: false,
      });
      if (aplicar) {
        const { error: futureError } = await applyToFutureSessions(ps.recurrencia_id, ps.fecha, draft);
        if (futureError) toast.error(futureError);
      }
    }
    if (draft.repeatWeeks > 0) {
      const originals = cancelledOnlyIds.length ? allRows : allRows.filter((row) => idSet.has(row.id));
      // Las repeticiones comparten recurrencia_id con la sesión original para
      // poder eliminarlas después como "sesiones futuras".
      const serieId = originals.find((row) => row.recurrencia_id)?.recurrencia_id ?? crypto.randomUUID();
      const sinSerie = originals.filter((row) => !row.recurrencia_id).map((row) => row.id);
      if (sinSerie.length) {
        const { error: seriesError } = await supabase.from("sessions").update({ recurrencia_id: serieId } as any).in("id", sinSerie);
        if (seriesError) return toast.error(seriesError.message), false;
      }
      const candidates = Array.from({ length: draft.repeatWeeks }, (_, index) => index + 1).flatMap((week) => originals.map((row) => {
        const fecha = new Date(`${row.fecha}T00:00:00`);
        fecha.setDate(fecha.getDate() + week * 7);
        return {
          client_id: row.client_id,
          servicio_slug: draft.servicioSlug,
          group_id: (row as any).group_id ?? null,
          modalidad: (row as any).modalidad ?? null,
          titulo: row.titulo ?? null,
          ocupacion: row.ocupacion ?? 1,
          recurrencia_id: serieId,
          slot_instance_id: null,
          booking_tipo: "centro",
          no_contabilizar: false,
          fecha: formatDateISO(fecha),
          hora_inicio: `${draft.horaInicio}:00`,
          hora_fin: `${draft.horaFin}:00`,
          trainer_id: null,
          estado: automaticSessionState(formatDateISO(fecha), `${draft.horaFin}:00`, behavior.graciaAutoRealizadaMin, draft.porConfirmar),
          tipo: null,
          por_confirmar: draft.estado === "reservada" && draft.porConfirmar,
          incidencia: draft.notas || null,
          plazas: draft.plazas,
        };
      }));
      const dates = [...new Set(candidates.map((row) => row.fecha))];
      const { data: existing, error: repeatReadError } = dates.length
        ? await supabase.from("sessions").select("recurrencia_id,fecha").eq("recurrencia_id", serieId).in("fecha", dates)
        : { data: [], error: null };
      if (repeatReadError) return toast.error(repeatReadError.message), false;
      const inserts = missingSessionRepetitions(candidates, existing ?? []);
      if (inserts.length) {
        const { error: repeatError } = await supabase.from("sessions").insert(inserts as any);
        if (repeatError) return toast.error(repeatError.message), false;
      }
      const added = new Set(inserts.map((row) => row.fecha)).size;
      refreshAgenda(qc);
      void qc.invalidateQueries({ queryKey: ["client_bonos"] });
      void qc.invalidateQueries({ queryKey: ["client-sessions"] });
      void qc.invalidateQueries({ queryKey: ["sessions-past"] });
      await saveQueueDraft(draft.queueClientIds ?? [], { sessionId: allRows.find((row) => row.estado !== "cancelada")?.id ?? ps.id });
      void qc.invalidateQueries({ queryKey: ["reserva-cola-dia"] });
      void qc.invalidateQueries({ queryKey: ["reserva-cola-range"] });
      toast.success(added ? `Sesión actualizada (+${added} repeticiones)` : "Sesión actualizada (sin repeticiones nuevas)");
      return true;
    }
    refreshAgenda(qc);
    void qc.invalidateQueries({ queryKey: ["client_bonos"] });
    void qc.invalidateQueries({ queryKey: ["client-sessions"] });
    void qc.invalidateQueries({ queryKey: ["sessions-past"] });
    await saveQueueDraft(draft.queueClientIds ?? [], { sessionId: allRows.find((row) => row.estado !== "cancelada")?.id ?? ps.id });
    void qc.invalidateQueries({ queryKey: ["reserva-cola-dia"] });
    void qc.invalidateQueries({ queryKey: ["reserva-cola-range"] });
    toast.success(draft.repeatWeeks ? `Sesión actualizada (+${draft.repeatWeeks} repeticiones)` : "Sesión actualizada");
    return true;
  }

  /** Copia los datos y el conjunto de clientes de la sesión actual a sus repeticiones posteriores. */
  async function applyToFutureSessions(serieId: string, fecha: string, draft: HuecoPanelDraft): Promise<{ error: string | null }> {
    const [{ data: actuales, error: e1 }, { data: futuras, error: e2 }] = await Promise.all([
      supabase.from("sessions").select("client_id").eq("recurrencia_id", serieId).eq("fecha", fecha).neq("estado", "cancelada"),
      supabase.from("sessions").select("*").eq("recurrencia_id", serieId).gt("fecha", fecha).neq("estado", "realizada").neq("estado", "cancelada"),
    ]);
    const readError = e1 ?? e2;
    if (readError) return { error: readError.message };
    const clientesActuales = [...new Set((actuales ?? []).map((row) => row.client_id).filter((id): id is string => !!id))];
    const porFecha = new Map<string, any[]>();
    for (const row of (futuras ?? []) as any[]) porFecha.set(row.fecha, [...(porFecha.get(row.fecha) ?? []), row]);
    const comunes = {
      hora_inicio: `${draft.horaInicio}:00`,
      hora_fin: `${draft.horaFin}:00`,
      servicio_slug: draft.servicioSlug,
      trainer_id: draft.trainerId,
      incidencia: draft.notas || null,
      plazas: draft.plazas,
    };
    const updIds = ((futuras ?? []) as any[]).map((row) => row.id as string);
    if (updIds.length) {
      const { error } = await supabase.from("sessions").update(comunes as any).in("id", updIds);
      if (error) return { error: error.message };
    }
    const inserts: any[] = [];
    const deletes: string[] = [];
    const vacias: string[] = [];
    for (const [dia, rows] of porFecha) {
      const base = rows[0];
      const presentes = new Set(rows.map((row) => row.client_id).filter(Boolean));
      // Filas reutilizables: vacías o de clientes que ya no están en la sesión.
      const libres = rows.filter((row) => !row.client_id || !clientesActuales.includes(row.client_id));
      const nuevos = clientesActuales.filter((id) => !presentes.has(id));
      // Cambiar de cliente reutiliza la misma fila: la sesión nunca se duplica.
      for (const clientId of nuevos) {
        const fila = libres.shift();
        if (fila) { inserts.push({ __fill: fila.id, client_id: clientId }); continue; }
        inserts.push({
          ...comunes,
          fecha: dia,
          client_id: clientId,
          recurrencia_id: serieId,
          ocupacion: base.ocupacion ?? 1,
          estado: automaticSessionState(dia, `${draft.horaFin}:00`, behavior.graciaAutoRealizadaMin, draft.porConfirmar),
          por_confirmar: draft.estado === "reservada" && draft.porConfirmar,
          booking_tipo: "centro",
        });
      }
      // Sobrantes: se borran, salvo que la sesión se quede sin filas (queda vacía).
      const ocupadas = rows.length - libres.length + nuevos.length;
      for (const fila of libres) {
        if (!fila.client_id) { if (ocupadas > 0 || libres.indexOf(fila) > 0) deletes.push(fila.id); continue; }
        if (ocupadas > 0 || libres.indexOf(fila) > 0) deletes.push(fila.id); else vacias.push(fila.id);
      }
    }
    for (const fill of inserts.filter((x) => x.__fill)) {
      const { error } = await supabase.from("sessions").update({ client_id: fill.client_id, booked_by_user_id: null, booking_tipo: "centro" } as any).eq("id", fill.__fill);
      if (error) return { error: error.message };
    }
    const nuevas = inserts.filter((x) => !x.__fill);
    if (nuevas.length) {
      const { error } = await supabase.from("sessions").insert(nuevas as any);
      if (error) return { error: error.message };
    }
    if (vacias.length) {
      const { error } = await supabase.from("sessions").update(EMPTY_SESSION_CLIENT).in("id", vacias);
      if (error) return { error: error.message };
    }
    if (deletes.length) {
      const { error } = await supabase.from("sessions").delete().in("id", deletes);
      if (error) return { error: error.message };
    }
    return { error: null };
  }

  async function deleteFutureSessions(ps: Session) {
    if (!ps.recurrencia_id) return;
    const { data: rows, error: readError } = await supabase.from("sessions").select("*").eq("recurrencia_id", ps.recurrencia_id).gte("fecha", ps.fecha).neq("estado", "realizada");
    if (readError) return toast.error(readError.message);
    const all = (rows ?? []) as Session[];
    let motivo = "";
    const ok = await confirmPanel({
      title: "¿Eliminar sesiones futuras?",
      description: `Se eliminarán esta sesión y todas sus repeticiones desde el ${formatDateShort(ps.fecha)}. Las sesiones anteriores se conservan.`,
      confirmText: "Eliminar",
      textInput: requiresDeletionReason(all) ? { label: "Motivo de la eliminación", required: true, onConfirm: (value) => { motivo = value.trim(); } } : undefined,
    });
    if (!ok) return;
    pendingPanelWrites.current += 1;
    setPanelSession(null);
    try {
      const portalIds = all.filter((row) => isPortalRow(row as Session)).map((row) => row.id as string);
      for (let i = 0; i < portalIds.length; i += 50) await notificarReservasCanceladas({ data: { sessionIds: portalIds.slice(i, i + 50), motivo, origen: "centro" } });
      const ids = all.map((row) => row.id as string);
      if (ids.length) {
        removeAgendaRows(qc, ids);
        const { error } = await supabase.from("sessions").delete().in("id", ids);
        if (error) throw error;
      }
      toast.success(ids.length === 1 ? "Sesión eliminada" : `${ids.length} sesiones eliminadas`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "No se pudieron eliminar las sesiones");
    } finally {
      pendingPanelWrites.current = Math.max(0, pendingPanelWrites.current - 1);
      refreshAgenda(qc);
    }
  }

  async function deletePanelSession(ps: Session) {
    const offered = ps.slot_instance_id && sessions.some((row) => row.slot_instance_id === ps.slot_instance_id && (row as Session & { __cola?: boolean }).__cola);
    if (offered && ps.slot_instance_id) {
      let motivo = "";
      const ok = await confirmPanel({ title: "¿Eliminar sesión?", description: "Se cancelará la sesión, incluida la plaza pendiente de confirmar, y se avisará a los clientes con el motivo. Esta sesión no se ofrecerá para reservas ese día.", confirmText: "Eliminar", textInput: { label: "Motivo de la eliminación", required: true, onConfirm: (value) => { motivo = value.trim(); } } });
      if (!ok) return;
      pendingPanelWrites.current += 1;
      try {
        const result = await deleteSlotSession({ data: { slotInstanceId: ps.slot_instance_id, motivo } });
        removeAgendaRows(qc, [...result.deletedIds, ...sessions.filter((row) => row.slot_instance_id === ps.slot_instance_id).map((row) => row.id)]);
        setPanelSession(null);
        void qc.invalidateQueries({ queryKey: ["reserva-cola-dia"] });
        void qc.invalidateQueries({ queryKey: ["notificaciones"] });
        void qc.invalidateQueries({ queryKey: ["service_slot_instances"] });
        void qc.invalidateQueries({ queryKey: ["slot-instances-day"] });
        toast.success("Sesión eliminada");
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "No se pudo eliminar la sesión");
      } finally {
        pendingPanelWrites.current = Math.max(0, pendingPanelWrites.current - 1);
        refreshAgenda(qc);
      }
      return;
    }
    const ids = blockIds(ps.id);
    const block = sessions.filter((row) => ids.includes(row.id));
    const portalIds = block.filter((row) => row.estado !== "cancelada" && isPortalRow(row)).map((row) => row.id);
    let motivo = "";
    // Eliminar por el centro cancela también las reservas pendientes.
    const pendingIds = sessions.filter((row) => ids.includes(row.id) && row.por_confirmar && isSelfBooking(row)).map((row) => row.id);
    const ok = await confirmPanel({
      title: pendingIds.length ? "¿Eliminar una sesión pendiente de confirmar?" : "¿Eliminar sesión?",
      description: pendingIds.length
        ? "Se cancelará la sesión y el cliente recibirá un aviso con el motivo, aunque aún no haya confirmado. Esta sesión no se ofrecerá para reservas ese día."
        : "La sesión se eliminará de la agenda.",
      confirmText: "Eliminar",
      textInput: requiresDeletionReason(block) ? { label: "Motivo de la eliminación", required: true, onConfirm: (value) => { motivo = value.trim(); } } : undefined,
    });
    if (!ok) return;
    pendingPanelWrites.current += 1;
    await qc.cancelQueries({ queryKey: ["sessions", isoDate] });
    const removed = sessions.filter((row) => ids.includes(row.id));
    removeAgendaRows(qc, ids);
    setPanelSession(null);
    try {
    for (let i = 0; i < portalIds.length; i += 50) await notificarReservasCanceladas({ data: { sessionIds: portalIds.slice(i, i + 50), motivo, origen: "centro" } });
    const { error } = await supabase.from("sessions").delete().in("id", ids);
    if (error) {
      commitAgendaRows(qc, removed);
      toast.error(error.message);
      return;
    }
    void qc.invalidateQueries({ queryKey: ["notificaciones-pendientes"] });
    toast.success("Sesión eliminada");
    } catch (error) {
      commitAgendaRows(qc, removed);
      toast.error(error instanceof Error ? error.message : "No se pudo eliminar la sesión");
    } finally {
      pendingPanelWrites.current = Math.max(0, pendingPanelWrites.current - 1);
      refreshAgenda(qc);
    }
  }

  // Auto-paso a "realizada" para las sesiones individuales pasadas
  // (los grupos se excluyen para no tocar sus futuras ocurrencias).
  useEffect(() => {
    const cfg = behavior;
    const GRACE_MS = Math.max(0, cfg.graciaAutoRealizadaMin) * 60 * 1000;
    const now = Date.now();
    const toUpdate = sessions.filter((s) => {
      if (s.estado !== "reservada" && s.estado !== "prueba") return false;
      if ((s as any).por_confirmar) return false;
      const isGroup = !!(s as any).group_id || s.ocupacion === 2;
      // Respeta los ajustes de autocompletado por tipo de sesión.
      if (isGroup && !cfg.autoCompletarGrupales) return false;
      if (!isGroup && !cfg.autoCompletarIndividuales) return false;
      // Grupales sin ningún integrante: sólo se marcan como realizadas si el ajuste lo permite.
      if (isGroup && !s.client_id && !cfg.grupalesSinAsistentesCuentan) return false;
      const end = new Date(`${s.fecha}T${s.hora_fin}`).getTime();
      return end + GRACE_MS < now;
    });
    if (toUpdate.length === 0) return;
    (async () => {
      const { error } = await supabase
        .from("sessions")
        .update({ estado: "realizada" })
        .in("id", toUpdate.map((s) => s.id));
      if (!error) {
        qc.invalidateQueries({ queryKey: ["sessions"] });
        qc.invalidateQueries({ queryKey: ["sessions-past"] });
      }
    })();
  }, [sessions, qc, behavior]);

  const hours = Array.from({ length: HOUR_END - HOUR_START + 1 }, (_, i) => HOUR_START + i);

  return (
    <>
      <div ref={scrollRef} className="h-full overflow-y-auto">
        <div className="flex" style={{ minHeight: TOTAL_PX }}>
          {/* time gutter (scrolls with sessions) */}
          <div className="w-14 shrink-0 bg-card/40 text-xs">
            <div className="border-r" style={{ height: TOTAL_PX, position: "relative", marginTop: 8 }}>
              {hours.map((h) => (
                <div
                  key={h}
                  style={{ position: "absolute", top: Math.max(0, (h - HOUR_START) * (60 / SLOT_MIN) * SLOT_PX - 6) }}
                  className="w-full text-right pr-2"
                >
                  {String(h).padStart(2, "0")}:00
                </div>
              ))}
              {isToday && nowMin >= 0 && nowMin <= (HOUR_END - HOUR_START) * 60 && (
                <div
                  className="absolute right-1 -translate-y-1/2 rounded bg-destructive px-1 py-0.5 text-[10px] font-semibold text-destructive-foreground"
                  style={{ top: nowTop }}
                >
                  {String(now.getHours()).padStart(2,"0")}:{String(now.getMinutes()).padStart(2,"0")}
                </div>
              )}
            </div>
          </div>

          {/* grid */}
          <div className="flex-1">
            <div
            ref={gridRef}
            className="relative w-full select-none"
            style={{ height: TOTAL_PX, marginTop: 8 }}
            onMouseDown={onMouseDown}
          >
            {/* hour lines */}
            {hours.map((h) => (
              <div
                key={h}
                className="absolute left-0 right-0 border-t border-border/80"
                style={{ top: (h - HOUR_START) * (60 / SLOT_MIN) * SLOT_PX }}
              />
            ))}
            {/* half-hour lines */}
            {hours.map((h) => (
              <div
                key={`half-${h}`}
                className="absolute left-0 right-0 border-t border-border/20"
                style={{ top: ((h - HOUR_START) * (60 / SLOT_MIN) + 2) * SLOT_PX }}
              />
            ))}

            {/* línea de tiempo actual */}
            {isToday && nowMin >= 0 && nowMin <= (HOUR_END - HOUR_START) * 60 && (
              <div
                className="absolute left-0 right-0 pointer-events-none z-20"
                style={{ top: nowTop }}
              >
                <div className="h-px bg-destructive shadow-[0_0_4px_var(--color-destructive)]" />
                <div className="absolute -left-1 -top-1 h-2 w-2 rounded-full bg-destructive" />
              </div>
            )}

            {/* draft */}
            {draft && (
              <div
                className="absolute rounded-md bg-primary/20 border border-primary/60 pointer-events-none"
                style={{
                  top: (draft.startMin / SLOT_MIN) * SLOT_PX,
                  height: ((draft.endMin - draft.startMin) / SLOT_MIN) * SLOT_PX,
                  left: 4,
                  right: 4,
                }}
              />
            )}

            {/* sessions */}
            {layout.map(({ session, col, cols, span }) => {
              const startMin = timeToMin(session.hora_inicio);
              const endMin = timeToMin(session.hora_fin);
              const colWidthPct = 96 / cols; // 96% total, deja 4% lateral para click-add
              const widthPct = colWidthPct * span;
              const leftPct = 2 + col * colWidthPct;
              const isMoving = moving?.id === session.id;
              const isResizing = resizing?.id === session.id;
              const effStart = isResizing && resizePreview ? resizePreview.startMin
                : isMoving && movePreview !== null ? movePreview
                : startMin;
              const effEnd = isResizing && resizePreview ? resizePreview.endMin
                : isMoving && movePreview !== null ? movePreview + (moving!.dur)
                : endMin;
              const rawTop = (effStart / SLOT_MIN) * SLOT_PX;
              const rawHeight = ((effEnd - effStart) / SLOT_MIN) * SLOT_PX;
              // Pequeño margen para que sesiones contiguas (verticales y horizontales) no se toquen.
              const V_GAP = 2;
              const top = rawTop + V_GAP / 2;
              const height = Math.max(rawHeight - V_GAP, 8);
              const client = session.client_id ? clientMap.get(session.client_id) : null;
              const trainer = session.trainer_id ? trainerMap.get(session.trainer_id) : null;
              // Renovación: futura sin bono o con <= 1 sesión disponible
              // Consideramos "aún no realizada" durante los 15 min de gracia tras
              // el fin, para conservar el color de "renovación" en ese margen.
              const GRACE_MS_RENEW = 15 * 60 * 1000;
              const endDate = new Date(`${session.fecha}T${session.hora_fin}`);
              const isFuture = endDate.getTime() + GRACE_MS_RENEW > Date.now();
              const clientNeedsRenewal = (clientId: string | null | undefined) => {
                if (!clientId) return false;
                const slug = session.servicio_slug ?? groupMembers.get(session.id)?.find((m) => m.servicio_slug)?.servicio_slug ?? (session.ocupacion === 2 ? servicioGrupoSlug : "");
                const balance = sessionClientBalance(true, clientId, bonos, catalogo, slug, session.fecha);
                return balance === "Sin bono" || balance === "caducado" || (typeof balance === "number" && balance <= 1);
              };

              const renewalContext =
                isFuture && session.estado === "reservada" && !(session as any).por_confirmar;
              const needsRenewal = renewalContext && clientNeedsRenewal(session.client_id);
              const isGroup = session.ocupacion === 2;
              const members = groupMembers.get(session.id);
              const groupMemberCount = isGroup
                ? (members ?? [session]).filter((m) => !!m.client_id && m.estado !== "cancelada").length
                : 0;
              // Servicio efectivo: si el representante del grupo no lo tiene guardado,
              // se toma el de cualquier otra sesión del mismo grupo.
              const servicioSlug: string =
                ((session as any).servicio_slug as string | null) ??
                (members?.find((m) => (m as any).servicio_slug) as any)?.servicio_slug ??
                (isGroup ? servicioGrupoSlug : "") ??
                "";
              // Plazas disponibles: las define el servicio de la sesión. Solo las
              // sesiones que vienen de una reserva online usan la capacidad
              // editada del hueco de Reservas para esa franja.
              const huecoKey = `${servicioSlug}|${session.hora_inicio}`;
              const esReservaOnline =
                !!(session as any).booked_by_user_id && (session as any).booking_tipo !== "centro";
              const instId = (session as any).slot_instance_id as string | null;
              const instCap = instId ? instCapMap.get(instId) : undefined;
              const huecoCap = instCap ?? (esReservaOnline ? huecoCapMap.get(huecoKey) : undefined);
              // Las plazas siempre son las del servicio.
              const plazasSesion = agendaBlockMembers(session, sessions).map((m) => (m as any).plazas as number | null).find((n) => n != null);
              const plazas =
                plazasSesion ??
                servicioCapMap.get(servicioSlug) ??
                huecoCap ??
                (isGroup ? Math.max(2, groupMemberCount) : 1);
              // Con más de una plaza no se pinta la sesión en amarillo.
              const multiPlaza = plazas > 1;
              const renovarSufijo = (_clientId: string | null | undefined) => "";
              const summary = sessionBlockSummary(agendaBlockMembers(session, sessions), behavior.graciaAutoRealizadaMin);
              const colaKey = sessionQueueKey(session, manualQueueKeys);
              const enCola = colaKey ? colaCounts.get(colaKey) ?? 0 : 0;
              const presentationMembers = agendaQueuePresentationMembers(session, agendaPresentationMembers(session, sessions),
                colaDia.filter((entry) => colaKey !== null && normalizeQueueKey(entry.clave) === colaKey));
              const notePresentation = sessionProtagonistPresentation(presentationMembers, enCola);
              const todoPrueba = blockAllTrial(agendaBlockMembers(session, sessions));
              const estadoForColor = notePresentation.kind === "cola" || notePresentation.noteOnlyReserved ? "reservada" : notePresentation.kind === "cancelados" ? "cancelada" : todoPrueba
                ? "prueba"
                : needsRenewal && !multiPlaza
                  ? "renovacion"
                  : summary.estado;
              // Same exact block and reserved/available rule as the session panel.
              const groupCountLabel = sessionPlaces(plazas, reservedSessionPlaces(agendaBlockMembers(session, sessions))).label;
              // Clientes de la sesión (grupo, franja compartida o sesión suelta).
              const nameEntries = notePresentation.protagonists
                .map((m) => ({ id: m.client_id, titulo: m.titulo ?? null, prueba: m.tipo === "prueba" }));
              const nombresConPrueba: HoverName[] = nameEntries
                .map((e) => ({
                  nombre: e.id
                    ? `${formatNameUpper(clientMap.get(e.id)?.nombre) ?? "?"}${renovarSufijo(e.id)}`
                    : (e.titulo ? markUnregistered(formatNameUpper(e.titulo) ?? e.titulo) : ""),
                  prueba: e.prueba,
                  clientId: e.id ?? null,
                }))
                .filter((n) => n.nombre);
              const nombres = nombresConPrueba.map((n) => n.nombre);
              // Regla común: 1 plaza → cliente; 2-3 → nombres; 4+ → "N personas".
              // Sin clientes, la nota de la sesión ocupa el sitio del nombre.
              const displayName =
                sessionMainLabel(plazas, nombres, widthPct, notePresentation.nota) ||
                formatNameUpper(session.titulo ?? client?.nombre ?? "");
              const abrev = mostrarAbrev ? (servicioAbrevMap.get(servicioSlug) ?? "") : "";


              const isUltraCompact = height <= 20;
              const isCompact = height <= 36;
              const isCanceladaNC = notePresentation.kind !== "cola" && !notePresentation.noteOnlyReserved && summary.estado === "cancelada" && summary.cancelled.every((row) => row.no_contabilizar);
              const isPorConfirmar = session.estado === "reservada" && (session as any).por_confirmar;
              const fill = sessionFillColor(colores, { ...(session as any), servicio_slug: servicioSlug }, estadoForColor);
              const { cancelledBadgeCount: cancelados, queueBadgeCount: colaIndicador } = notePresentation;
              const blockBookings = session.slot_instance_id
                ? sessions.filter((row) => row.slot_instance_id === session.slot_instance_id)
                : members ?? [session];
              const onlineDistinction = hasOnlineBookingDistinction(behavior.distinguirReservasOnline, blockBookings);
              return (
                <SessionSummaryHover
                  key={session.id}
                  servicioSlug={servicioSlug}
                  servicio={servicios.find((x) => x.slug === servicioSlug)?.nombre ?? session.titulo ?? "Sesión"}
                  color={fill ?? null}
                  horario={`${session.hora_inicio.slice(0, 5)} – ${session.hora_fin.slice(0, 5)}`}
                  plazas={groupCountLabel}
                  entrenador={session.trainer_id ? trainers.find((t) => t.id === session.trainer_id)?.nombre ?? null : null}
                  nombres={notePresentation.kind !== "cancelados" ? nombresConPrueba : []}
                  cancelados={notePresentation.cancelled.map((row) => ({ nombre: row.client_id ? clientMap.get(row.client_id)?.nombre ?? "Cliente" : markUnregistered(row.titulo ?? "Cliente"), incidencia: notePresentation.kind === "cancelados" ? row.incidencia : null }))}
                  nota={notePresentation.kind === "cancelados" ? null : notePresentation.nota}
                  tipoClientes={notePresentation.kind === "cola" ? "cola" : "reservados"}
                >
                <div
                  data-session
                  data-online-booking={onlineDistinction || undefined}
                  className={cn(
                    "absolute rounded-md shadow-sm cursor-pointer overflow-hidden border border-black/5 transition-shadow hover:shadow-md",
                    isUltraCompact ? "px-1 py-0 text-[9px]" : notePresentation.nota ? "px-2 py-0.5 text-xs" : "px-2 py-1 text-xs",
                    fill
                      ? "text-white"
                      : isGroup && (multiPlaza || !!(session as any).group_id) && estadoForColor !== "cancelada" && estadoForColor !== "prueba"
                        ? "bg-state-grupo text-state-grupo-fg border-state-grupo"
                        : ESTADO_BG[estadoForColor],
                    isCanceladaNC && !isGroup && "opacity-70 border-dashed border-white/60",
                    isPorConfirmar && "ring-1 ring-inset ring-white/40",
                    onlineDistinction && "agenda-online-booking",
                  )}
                  style={{
                    top,
                    height,
                    left: `calc(${leftPct}% + 1px)`,
                    width: `calc(${widthPct}% - 3px)`,
                    opacity: isMoving ? 0.7 : 1,
                    backgroundColor: fill ?? undefined,
                    backgroundImage: isPorConfirmar
                      ? "repeating-linear-gradient(45deg, rgba(255,255,255,0.18) 0 6px, transparent 6px 12px)"
                      : undefined,
                  }}
                  onMouseDown={(e) => {
                    if (paintTrainerId || (session as any).__cola) return;
                    e.stopPropagation();
                    const rect = gridRef.current!.getBoundingClientRect();
                    const offset = e.clientY - rect.top - top;
                    setMoving({ id: session.id, offset, dur: endMin - startMin });
                  }}
                  onClick={(e) => handleSessionClick(session, e)}
                >
                  <div
                    className={cn(
                      "absolute left-0 right-0 cursor-ns-resize z-10",
                      isUltraCompact ? "top-0 h-[3px]" : "top-0 h-1.5"
                    )}
                    onMouseDown={(e) => {
                      if (paintTrainerId || (session as any).__cola) return;
                      e.stopPropagation();
                      setResizing({ id: session.id, edge: "top", startMin, endMin });
                      setResizePreview({ startMin, endMin });
                    }}
                    onClick={isUltraCompact ? undefined : (e) => e.stopPropagation()}
                  />
                  <div
                    className={cn(
                      "absolute left-0 right-0 cursor-ns-resize z-10",
                      isUltraCompact ? "bottom-0 h-[3px]" : "bottom-0 h-1.5"
                    )}
                    onMouseDown={(e) => {
                      if (paintTrainerId || (session as any).__cola) return;
                      e.stopPropagation();
                      setResizing({ id: session.id, edge: "bottom", startMin, endMin });
                      setResizePreview({ startMin, endMin });
                    }}
                    onClick={isUltraCompact ? undefined : (e) => e.stopPropagation()}
                  />
                  {cancelados > 0 && <span aria-label={`${cancelados} cancelaciones`} title={`Cancelados: ${cancelados}`} className={cn("absolute right-1 bottom-0.5 z-10 rounded-sm bg-state-cancelada px-1 text-[10px] font-semibold text-state-cancelada-fg shadow-sm", colorCercaDeRojo(fill ?? (estadoForColor === "cancelada" ? estadoColorOf(colores, "cancelada") : null)) && "ring-1 ring-background")}>{cancelados}</span>}
                  {colaIndicador > 0 && <span aria-label={`${colaIndicador} en cola`} className={cn("absolute bottom-0.5 z-10 rounded-sm bg-state-cola px-1 text-[10px] font-semibold text-state-cola-fg shadow-sm", cancelados > 0 ? "right-7" : "right-1", colorCercaDeAmbar(fill ?? (estadoForColor === "renovacion" ? estadoColorOf(colores, "renovacion") : null)) && "ring-1 ring-background")}>{colaIndicador}</span>}
                  {isCompact ? (
                    <div className={cn("flex items-center h-full", isUltraCompact ? "gap-1" : "gap-1.5")}>
                      <div className={cn("shrink-0 font-semibold leading-none", isUltraCompact ? "text-[9px]" : "text-[11px]")}>
                        {isUltraCompact
                          ? session.hora_inicio.slice(0,5)
                          : `${session.hora_inicio.slice(0,5)}–${session.hora_fin.slice(0,5)}`}
                      </div>
                      <div className={cn("font-medium truncate leading-none flex-1 min-w-0", isUltraCompact ? "text-[9px]" : "text-[11px]")}>
                        {abrev && <span className="font-semibold">{abrev}</span>}
                        {abrev && <span className="mx-1">·</span>}
                        {`${isCanceladaNC ? (displayName ? `NC · ${displayName}` : "NC") : (displayName || "—")} (${groupCountLabel})`}
                      </div>
                      {trainer && (
                        <div className={cn("shrink-0 rounded bg-black/25 px-1 font-semibold text-white leading-none", isUltraCompact ? "text-[8px]" : "text-[10px]")}>
                          {trainer.iniciales}
                        </div>
                      )}
                    </div>
                  ) : (
                    <>
                      <div className="flex items-center justify-between gap-1">
                        <div className="font-semibold text-xs leading-tight">
                          {session.hora_inicio.slice(0,5)}–{session.hora_fin.slice(0,5)}
                        </div>
                        {trainer && (
                          <div className="shrink-0 rounded bg-black/25 px-1 text-[10px] font-semibold text-white">
                            {trainer.iniciales}
                          </div>
                        )}
                      </div>
                      <div className="font-medium text-xs truncate leading-tight">
                        {abrev && <span className="font-semibold">{abrev}</span>}
                        {abrev && <span className="mx-1">·</span>}
                        {`${isCanceladaNC ? (displayName ? `NC · ${displayName}` : "NC") : (displayName || "—")} (${groupCountLabel})`}
                      </div>
                      {notePresentation.nota && nombres.length > 0 && (
                        <div
                          className="truncate text-[10px] leading-tight opacity-90 italic"
                        >
                          {notePresentation.nota.replace(/\n/g, " · ")}
                        </div>
                      )}
                    </>
                  )}
                </div>
                </SessionSummaryHover>
              );
            })}
            {draft && (
              <div
                className="absolute z-40 flex justify-center pointer-events-none"
                style={{
                  top: (draft.startMin / SLOT_MIN) * SLOT_PX + 4,
                  left: 4,
                  right: 4,
                }}
              >
                <span className="rounded bg-primary px-1.5 py-0.5 text-[11px] font-semibold text-primary-foreground shadow-sm">
                  {minToTime(draft.startMin).slice(0, 5)} – {minToTime(draft.endMin).slice(0, 5)}
                </span>
              </div>
            )}
            </div>
          </div>
        </div>
      </div>

      {(() => {
        const ps = panelSession;
        const isNewPanel = ps?.id === "";
        const block = ps && !isNewPanel ? agendaBlockMembers(ps, sessions) : [];
        const activos = block.filter((x) => (x.client_id || x.titulo) && x.estado !== "cancelada" && !(x as any).__cola);
        const est = (ps?.estado ?? "reservada") as SesionEstado;
        return (
          <HuecoPanel
            inst={ps ? ({ id: (ps as any).slot_instance_id ?? ps.id, fecha: ps.fecha, hora_inicio: ps.hora_inicio, hora_fin: ps.hora_fin, servicio_slug: ps.servicio_slug ?? "", trainer_id: ps.trainer_id, capacidad: Math.max(1, servicioCapMap.get(ps.servicio_slug ?? "") ?? ((ps as any).slot_instance_id ? instCapMap.get((ps as any).slot_instance_id) : undefined) ?? block.length) } as any) : null}
            servicioNombre={ps ? (servicios.find((x) => x.slug === ps.servicio_slug)?.nombre ?? ps.titulo ?? "Sesión") : ""}
            color={ps ? (servicioColorOf(colores, ps.servicio_slug) ?? "#888888") : "#888888"}
            trainerNombre={ps?.trainer_id ? (trainers.find((t) => t.id === ps.trainer_id)?.nombre ?? null) : null}
            trainers={trainers}
            servicios={servicios}
            isNew={isNewPanel}
            reservas={activos.map((x) => ({ id: x.id, client_id: x.client_id, titulo: x.titulo, clients: x.client_id ? { nombre: clientMap.get(x.client_id)?.nombre ?? "Cliente" } : null, pending: !!x.por_confirmar, prueba: x.tipo === "prueba", online: !!(x as any).booked_by_user_id && (x as any).booking_tipo !== "centro" }))}
            queueKey={ps ? sessionQueueKey(ps, manualQueueKeys) : null}
            queueSessionId={ps && !isNewPanel && !(ps as any).__cola ? ps.id : null}
            queueCount={ps ? colaCounts.get(sessionQueueKey(ps, manualQueueKeys) ?? "") ?? 0 : 0}
            estadoInicial={est}
            porConfirmarInicial={!!ps?.por_confirmar && !(ps as any)?.__cola}
            notasIniciales={ps?.incidencia}
            plazasIniciales={block.map((x) => (x as any).plazas as number | null).find((n) => n != null) ?? null}
            slotInstanceId={(ps as any)?.slot_instance_id ?? null}
            fillSessionId={ps && !isNewPanel && !ps.client_id && !ps.titulo && !(ps as any).__cola ? ps.id : null}
            grupoManual={ps && !isNewPanel && !(ps as any).slot_instance_id && !(ps as any).__cola ? { recurrenciaId: ps.recurrencia_id ?? null, ocupacion: ps.ocupacion ?? 1, ids: block.filter((x) => !(x as any).__cola).map((x) => x.id) } : undefined}
            canceladasIds={ps && !(ps as any).slot_instance_id ? (() => {
              const ids = new Set(block.filter((x) => x.estado === "cancelada").map((x) => x.id));
              for (const x of block) if ((x as any).reemplaza_session_id) ids.add((x as any).reemplaza_session_id);
              // Follow the whole chain: every earlier cancellation stays in Cancelados.
              for (const x of block) for (const m of agendaPresentationMembers(x, sessions)) if (m.estado === "cancelada") ids.add(m.id);
              return [...ids];
            })() : undefined}
            onClose={() => setPanelSession(null)}
            onSave={async (draft) => {
              if (!ps) return false;
              pendingPanelWrites.current += 1;
              try { return await savePanelSession(ps, draft); }
              finally { pendingPanelWrites.current = Math.max(0, pendingPanelWrites.current - 1); }
            }}
            onDeleteFuture={!isNewPanel && ps && !(ps as any).__cola && ps.recurrencia_id && futureSeries ? () => { void deleteFutureSessions(ps); } : undefined}
            onDelete={isNewPanel ? undefined : () => { if (ps) void deletePanelSession(ps); }}
          />
        );
      })()}
      {confirmPanelDialog}
      <AlertDialog open={!!pendingPortalEdit} onOpenChange={(o) => { if (!o && !confirmingPortalRef.current) { setPendingPortalEdit(null); qc.invalidateQueries({ queryKey: ["sessions"] }); } }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Esta sesión tiene reservas de clientes</AlertDialogTitle>
            <AlertDialogDescription>
              {pendingPortalEdit && pendingPortalEdit.portalIds.length > 1
                ? `Hay ${pendingPortalEdit.portalIds.length} clientes que reservaron esta sesión desde la app.`
                : "Un cliente reservó esta sesión desde la app."}{" "}
              Si editas la sesión, sus reservas se cancelarán por parte del centro y se les avisará.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction onClick={() => void confirmPortalEdit()}>Continuar</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={!!pendingTimeEdit} onOpenChange={(o) => { if (!o) { setPendingTimeEdit(null); qc.invalidateQueries({ queryKey: ["sessions"] }); } }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Editar sesión en serie</AlertDialogTitle>
            <AlertDialogDescription>
              Esta sesión se repite en varias semanas. ¿Quieres cambiar el horario sólo de esta sesión o también de las siguientes de la serie?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction onClick={() => applyTimeEdit("one")}>Sólo esta sesión</AlertDialogAction>
            <AlertDialogAction onClick={() => applyTimeEdit("future")}>Serie futura</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}