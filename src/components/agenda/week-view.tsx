import { agendaPresentationMembers, agendaQueuePresentationMembers } from "@/lib/agenda-presentation-members";
import { blockAllTrial } from "@/lib/session-trial";
import { sessionProtagonistPresentation } from "@/lib/session-note-presentation";
import { markUnregistered } from "@/lib/unregistered-client";
import { SessionSummaryHover, type HoverName } from "./session-summary-hover";
import { sessionBlockKey, sessionBlockSummary } from "@/lib/session-state";
import { reservedSessionPlaces, sessionPlaces } from "@/lib/session-places";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase, type Session, type Trainer, type Client, colorEstadoFor, ESTADO_BG } from "@/lib/db";
import { HOUR_START, HOUR_END, SLOT_MIN, SLOT_PX, TOTAL_PX, timeToMin, formatDateISO } from "./types";
import { SessionDialog } from "./session-dialog";
import { cn } from "@/lib/utils";
import { useCenterConfig } from "@/lib/center-schedule";
import { sessionFillColor, colorCercaDeRojo, colorCercaDeAmbar, estadoColorOf } from "@/lib/colors";
import { useServicios } from "@/lib/servicios";
import { abreviaturaServicio, sessionMainLabel } from "@/lib/session-label";
import { useBehaviorConfig } from "@/lib/behavior-config";
import { agendaManualQueueKeys, hasOnlineBookingDistinction, normalizeQueueKey, sessionQueueKey } from "./online-booking";
import { agendaBlockMembers, useOnlineAgendaVisibility } from "./use-online-bookings";

interface Props {
  date: Date;
  trainers: Trainer[];
  onSelectDay: (d: Date) => void;
}

const DOW_SHORT = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];

export function startOfWeek(d: Date) {
  const r = new Date(d);
  r.setHours(0, 0, 0, 0);
  const off = (r.getDay() + 6) % 7;
  r.setDate(r.getDate() - off);
  return r;
}

function layoutDay(sessions: Session[]) {
  const sorted = [...sessions].sort((a, b) => a.hora_inicio.localeCompare(b.hora_inicio) || a.id.localeCompare(b.id));
  const out: { session: Session; col: number; cols: number }[] = [];
  let group: Session[] = [];
  let end = "";
  const flush = () => {
    if (!group.length) return;
    const cols: string[] = [];
    const assign = new Map<string, number>();
    for (const s of group) {
      // Best-fit: columna libre que acaba más tarde → columnas compactas.
      let placed = -1;
      let bestEnd = "";
      for (let i = 0; i < cols.length; i++) {
        if (cols[i] <= s.hora_inicio && cols[i] >= bestEnd) { bestEnd = cols[i]; placed = i; }
      }
      if (placed === -1) { cols.push(s.hora_fin); placed = cols.length - 1; }
      else cols[placed] = s.hora_fin;
      assign.set(s.id, placed);
    }
    for (const s of group) out.push({ session: s, col: assign.get(s.id)!, cols: cols.length });
    group = [];
  };
  for (const s of sorted) {
    if (group.length === 0 || s.hora_inicio < end) {
      group.push(s);
      if (s.hora_fin > end) end = s.hora_fin;
    } else {
      flush();
      group = [s];
      end = s.hora_fin;
    }
  }
  flush();
  return out;
}

export function WeekView({ date, trainers, onSelectDay }: Props) {
  const { colores } = useCenterConfig();
  const behavior = useBehaviorConfig();
  const mostrarAbrev = behavior.mostrarAbreviaturaServicio;
  const weekStart = useMemo(() => startOfWeek(date), [date]);
  const days = useMemo(
    () => Array.from({ length: 7 }, (_, i) => {
      const d = new Date(weekStart);
      d.setDate(d.getDate() + i);
      return d;
    }),
    [weekStart],
  );
  const from = formatDateISO(days[0]);
  const to = formatDateISO(days[6]);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [dialogSession, setDialogSession] = useState<Partial<Session> | null>(null);

  const { data: sessions = [] } = useQuery({
    queryKey: ["sessions-range", from, to],
    queryFn: async () => {
      const { data } = await supabase.from("sessions").select("*").gte("fecha", from).lte("fecha", to).order("hora_inicio");
      return (data ?? []) as Session[];
    },
    refetchInterval: 1000,
  });

  const { data: clients = [] } = useQuery({
    queryKey: ["clients"],
    queryFn: async () => {
      const { data } = await supabase.from("clients").select("*").order("nombre");
      return (data ?? []) as Client[];
    },
  });
  // Personas en cola (esperando o con plaza ofrecida) por sesión de la semana.
  const { data: colaSemana = [] } = useQuery({
    queryKey: ["reserva-cola-range", from, to],
    queryFn: async () => {
      const { data } = await (supabase as any)
        .from("reserva_cola")
        .select("id,client_id,clave")
        .gte("fecha", from)
        .lte("fecha", to)
        .in("estado", ["en_cola", "ofrecida"])
        .order("created_at").order("id");
      return (data ?? []) as { id: string; client_id: string; clave: string }[];
    },
    refetchInterval: 1000,
  });
  const colaCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const c of colaSemana) {
      const k = normalizeQueueKey(c.clave);
      m.set(k, (m.get(k) ?? 0) + 1);
    }
    return m;
  }, [colaSemana]);
  const manualQueueKeys = useMemo(() => agendaManualQueueKeys(sessions, colaSemana), [sessions, colaSemana]);
  const clientMap = useMemo(() => new Map(clients.map((c) => [c.id, c])), [clients]);
  const trainerMap = useMemo(() => new Map(trainers.map((t) => [t.id, t])), [trainers]);
  const { data: servicios = [] } = useServicios();
  // Plazas por servicio (Servicios → capacidad por sesión).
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
  // Clientes apuntados por sesión de grupo (misma recurrencia + franja + fecha).
  const groupNamesMap = useMemo(() => {
    const m = new Map<string, HoverName[]>();
    for (const s of sessions) {
      if (s.recurrencia_id && s.ocupacion === 2 && (s.client_id || s.titulo) && s.estado !== "cancelada") {
        const key = `${s.fecha}|${s.recurrencia_id}|${s.hora_inicio}|${s.hora_fin}`;
        const nombre = s.client_id ? clientMap.get(s.client_id)?.nombre ?? "?" : markUnregistered(s.titulo ?? "?");
        const entry = { nombre, prueba: s.tipo === "prueba", clientId: s.client_id };
        const arr = m.get(key);
        if (arr) arr.push(entry); else m.set(key, [entry]);
      }
    }
    return m;
  }, [sessions, clientMap]);
  // Servicio del bloque de grupo: alguna sesión del grupo puede no tenerlo guardado.
  const groupSlugMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const s of sessions) {
      if (!s.recurrencia_id || s.ocupacion !== 2) continue;
      const slug = (s as any).servicio_slug as string | null | undefined;
      if (!slug) continue;
      m.set(`${s.fecha}|${s.recurrencia_id}|${s.hora_inicio}|${s.hora_fin}`, slug);
    }
    return m;
  }, [sessions]);
  // Clientes apuntados a una misma franja de un servicio con varias plazas.
  const slotNamesMap = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const s of sessions) {
      if (s.ocupacion === 2 || (!s.client_id && !s.titulo) || s.estado === "cancelada") continue;
      const key = `${s.fecha}|${(s as any).servicio_slug ?? ""}|${s.hora_inicio}`;
      const nombre = s.client_id ? clientMap.get(s.client_id)?.nombre ?? "?" : markUnregistered(s.titulo ?? "?");
      const arr = m.get(key);
      if (arr) arr.push(nombre); else m.set(key, [nombre]);
    }
    return m;
  }, [sessions, clientMap]);


  const visibleSessions = useOnlineAgendaVisibility(sessions, from, to, servicioCapMap);
  const byDay = useMemo(() => {
    const m = new Map<string, Session[]>();
    for (const s of visibleSessions) {
      // Colapsa sesiones de grupo (mismo recurrencia_id + franja) en una tarjeta
      const arr = m.get(s.fecha);
      if (arr) arr.push(s); else m.set(s.fecha, [s]);
    }
    for (const [k, arr] of m) {
      const blocks = new Map<string, Session[]>();
      for (const row of arr) { const key = sessionBlockKey(row); blocks.set(key, [...(blocks.get(key) ?? []), row]); }
      m.set(k, [...blocks.values()].flatMap((rows) => {
        const summary = sessionBlockSummary(rows, behavior.graciaAutoRealizadaMin);
        return summary.representative ? [{ ...summary.representative, estado: summary.estado }] : [];
      }));
    }
    return m;
  }, [visibleSessions, behavior.graciaAutoRealizadaMin]);

  const hours = Array.from({ length: HOUR_END - HOUR_START + 1 }, (_, i) => HOUR_START + i);
  const todayKey = formatDateISO(new Date());

  return (
    <>
      <div className="h-full overflow-y-auto overflow-x-hidden">
        <div className="flex min-w-[860px]">
          {/* gutter */}
          <div className="w-14 shrink-0">
            <div className="sticky top-0 z-20 h-10 border-b bg-background" />
            <div className="relative text-[10px] text-muted-foreground" style={{ height: TOTAL_PX }}>
              {hours.map((h) => (
                <div
                  key={h}
                  className="absolute w-full pr-2 text-right"
                  style={{ top: (h - HOUR_START) * (60 / SLOT_MIN) * SLOT_PX - 6 }}
                >
                  {String(h).padStart(2, "0")}:00
                </div>
              ))}
            </div>
          </div>

          {days.map((d) => {
            const key = formatDateISO(d);
            const daySessions = byDay.get(key) ?? [];
            return (
              <div key={key} className="flex-1 min-w-[110px] border-l">
                <button
                  onClick={() => onSelectDay(d)}
                  className={cn(
                    "sticky top-0 z-20 h-10 w-full border-b bg-background text-xs font-medium hover:bg-accent",
                    key === todayKey && "text-primary",
                  )}
                >
                  <span className="capitalize">{DOW_SHORT[(d.getDay() + 6) % 7]}</span> {d.getDate()}
                </button>
                <div className="relative" style={{ height: TOTAL_PX }}>
                  {hours.map((h) => (
                    <div
                      key={h}
                      className="absolute left-0 right-0 border-t border-border/70"
                      style={{ top: (h - HOUR_START) * (60 / SLOT_MIN) * SLOT_PX }}
                    />
                  ))}
                  {layoutDay(daySessions).map(({ session, col, cols }) => {
                    const startMin = timeToMin(session.hora_inicio);
                    const endMin = timeToMin(session.hora_fin);
                    const top = (startMin / SLOT_MIN) * SLOT_PX;
                    const height = Math.max(((endMin - startMin) / SLOT_MIN) * SLOT_PX - 2, 10);
                    const w = 100 / cols;
                    const isGroup = session.ocupacion === 2;
                    const trainer = session.trainer_id ? trainerMap.get(session.trainer_id) : null;
                    const slug =
                      (isGroup
                        ? groupSlugMap.get(`${session.fecha}|${session.recurrencia_id}|${session.hora_inicio}|${session.hora_fin}`)
                        : null) ??
                      (session as any).servicio_slug ??
                      (isGroup ? servicioGrupoSlug : "") ??
                      "";
                    const colaKey = sessionQueueKey(session, manualQueueKeys);
                    const enCola = colaKey ? colaCounts.get(colaKey) ?? 0 : 0;
                    const presentationMembers = agendaQueuePresentationMembers(session, agendaPresentationMembers(session, sessions),
                      colaSemana.filter((entry) => colaKey !== null && normalizeQueueKey(entry.clave) === colaKey));
                    const notePresentation = sessionProtagonistPresentation(presentationMembers, enCola);
                    const nombresConPrueba: HoverName[] = notePresentation.protagonists
                      .map((m) => ({ nombre: m.client_id ? clientMap.get(m.client_id)?.nombre ?? "?" : markUnregistered(m.titulo ?? "?"), prueba: m.tipo === "prueba", clientId: m.client_id }));
                    const nombres = nombresConPrueba.map((n) => n.nombre);
                    const ocupados = reservedSessionPlaces(agendaBlockMembers(session, sessions));
                    const plazas = agendaBlockMembers(session, sessions).map((m) => (m as any).plazas as number | null).find((n) => n != null) ?? servicioCapMap.get(slug) ?? (isGroup ? Math.max(2, ocupados) : 1);
                    const places = sessionPlaces(plazas, ocupados);
                    // Regla común: 1 plaza → cliente; 2-3 → nombres; 4+ → "N personas".
                    // Sin clientes, la nota de la sesión ocupa el sitio del nombre.
                    const name = sessionMainLabel(plazas, nombres, w, notePresentation.nota) || session.titulo || "";
                    const notaComoNombre = nombres.length === 0 && !!notePresentation.nota?.trim();
                    const abrev = mostrarAbrev ? (servicioAbrevMap.get(slug) ?? "") : "";
                    const summary = sessionBlockSummary(agendaBlockMembers(session, sessions), behavior.graciaAutoRealizadaMin);
                    const todoPrueba = blockAllTrial(agendaBlockMembers(session, sessions));
                    const blockColor = notePresentation.kind === "cola" || notePresentation.noteOnlyReserved ? "reservada" : notePresentation.kind === "cancelados" ? "cancelada" : todoPrueba ? "prueba" : summary.estado;
                    const fill = sessionFillColor(colores, { ...(session as any), servicio_slug: slug }, blockColor);
                    const { cancelledBadgeCount: cancelados, queueBadgeCount: colaIndicador } = notePresentation;
                    return (
                      <SessionSummaryHover
                        key={session.id}
                        servicioSlug={slug}
                        servicio={servicios.find((x) => x.slug === slug)?.nombre ?? session.titulo ?? "Sesión"}
                        color={fill ?? null}
                        horario={`${session.hora_inicio.slice(0, 5)} – ${session.hora_fin.slice(0, 5)}`}
                        plazas={places.label}
                        entrenador={trainerMap.get(session.trainer_id ?? "")?.nombre ?? null}
                        nombres={notePresentation.kind !== "cancelados" ? nombresConPrueba.map((n) => ({ nombre: String(n.nombre).toUpperCase(), prueba: n.prueba, clientId: n.clientId ?? null })) : []}
                        cancelados={notePresentation.cancelled.map((row) => ({ nombre: row.client_id ? clientMap.get(row.client_id)?.nombre ?? "Cliente" : markUnregistered(row.titulo ?? "Cliente"), incidencia: notePresentation.kind === "cancelados" ? row.incidencia : null }))}
                        nota={notePresentation.kind === "cancelados" ? null : notePresentation.nota}
                        tipoClientes={notePresentation.kind === "cola" ? "cola" : "reservados"}
                      >
                      <button
                        data-online-booking={hasOnlineBookingDistinction(behavior.distinguirReservasOnline, agendaBlockMembers(session, sessions)) || undefined}
                        onClick={() => { setDialogSession(sessions.find((row) => row.id === session.id) ?? session); setDialogOpen(true); }}
                        className={cn(
                          "absolute overflow-hidden rounded px-1 text-left text-[10px] leading-tight shadow-sm border border-black/5",
                          fill ? "text-white" : isGroup && blockColor !== "cancelada" && blockColor !== "prueba" ? "bg-state-grupo text-state-grupo-fg" : ESTADO_BG[blockColor],
                          hasOnlineBookingDistinction(behavior.distinguirReservasOnline, agendaBlockMembers(session, sessions)) && "agenda-online-booking",
                        )}
                        style={{ top, height, left: `calc(${col * w}% + 1px)`, width: `calc(${w}% - 2px)`, backgroundColor: fill ?? undefined }}
                        title={`${session.hora_inicio.slice(0, 5)} ${abrev ? `${abrev} · ` : ""}(${places.label}) ${name}${notePresentation.nota && nombres.length ? ` · ${notePresentation.nota}` : ""}`}
                      >
                        {cancelados > 0 && <span aria-label={`${cancelados} cancelaciones`} title={`Cancelados: ${cancelados}`} className={cn("absolute right-1 bottom-0.5 rounded-sm bg-state-cancelada px-1 font-semibold text-state-cancelada-fg shadow-sm", colorCercaDeRojo(fill ?? (blockColor === "cancelada" ? estadoColorOf(colores, "cancelada") : null)) && "ring-1 ring-background")}>{cancelados}</span>}
                        {colaIndicador > 0 && <span aria-label={`${colaIndicador} en cola`} className={cn("absolute bottom-0.5 rounded-sm bg-state-cola px-1 font-semibold text-state-cola-fg shadow-sm", cancelados > 0 ? "right-6" : "right-1", colorCercaDeAmbar(fill) && "ring-1 ring-background")}>{colaIndicador}</span>}
                        <div className="font-semibold">{session.hora_inicio.slice(0, 5)}</div>
                        {height > 22 && (
                          <div className="flex items-center gap-1 min-w-0">
                            {abrev && <span className="shrink-0 font-semibold">{abrev}</span>}
                            {abrev && <span className="shrink-0">·</span>}
                            <span className="truncate">{(notaComoNombre ? name : name.toUpperCase())} ({places.label})</span>
                          </div>
                        )}
                        {trainer && height > 34 && <div className="truncate opacity-90">{trainer.iniciales}</div>}
                        {notePresentation.nota && height > 42 && <div className="truncate italic opacity-90">{notePresentation.nota}</div>}

                      </button>
                      </SessionSummaryHover>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <SessionDialog
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        session={dialogSession}
        trainers={trainers}
      />
    </>
  );
}