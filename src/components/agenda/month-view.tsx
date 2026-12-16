import { agendaPresentationMembers, agendaQueuePresentationMembers } from "@/lib/agenda-presentation-members";
import { blockAllTrial } from "@/lib/session-trial";
import { reservedSessionPlaces } from "@/lib/session-places";
import { sessionProtagonistPresentation } from "@/lib/session-note-presentation";
import { markUnregistered } from "@/lib/unregistered-client";
import { SessionSummaryHover, type HoverName } from "./session-summary-hover";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase, type Session, type Trainer, type Client, colorEstadoFor, ESTADO_BG } from "@/lib/db";
import { formatDateISO } from "./types";
import { SessionDialog } from "./session-dialog";
import { cn } from "@/lib/utils";
import { sessionFillColor, colorCercaDeRojo, colorCercaDeAmbar, estadoColorOf } from "@/lib/colors";
import { useCenterConfig, getDayScheduleFor } from "@/lib/center-schedule";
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

const DOW = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];

export function MonthView({ date, trainers, onSelectDay }: Props) {
  const { colores, horario, specialsMap } = useCenterConfig();
  const behavior = useBehaviorConfig();
  const mostrarAbrev = behavior.mostrarAbreviaturaServicio;
  const [dialogOpen, setDialogOpen] = useState(false);
  const [dialogSession, setDialogSession] = useState<Partial<Session> | null>(null);

  const cells = useMemo(() => {
    const first = new Date(date.getFullYear(), date.getMonth(), 1);
    const startOffset = (first.getDay() + 6) % 7;
    const total = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
    const arr: { d: Date; outside: boolean }[] = [];
    for (let i = startOffset; i > 0; i--) {
      arr.push({ d: new Date(date.getFullYear(), date.getMonth(), 1 - i), outside: true });
    }
    for (let i = 1; i <= total; i++) arr.push({ d: new Date(date.getFullYear(), date.getMonth(), i), outside: false });
    while (arr.length % 7 !== 0) {
      const last = arr[arr.length - 1].d;
      const n = new Date(last);
      n.setDate(n.getDate() + 1);
      arr.push({ d: n, outside: true });
    }
    return arr;
  }, [date]);

  const from = formatDateISO(cells[0].d);
  const to = formatDateISO(cells[cells.length - 1].d);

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
  const clientMap = useMemo(() => new Map(clients.map((c) => [c.id, c])), [clients]);
  const { data: colaMes = [] } = useQuery({
    queryKey: ["reserva-cola-range", from, to],
    queryFn: async () => {
      const { data, error } = await supabase.from("reserva_cola").select("id,client_id,clave").gte("fecha", from).lte("fecha", to).in("estado", ["en_cola", "ofrecida"]).order("created_at").order("id");
      if (error) throw error;
      return data ?? [];
    },
    refetchInterval: 1000,
  });
  const colaCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const row of colaMes) {
      const key = normalizeQueueKey(row.clave);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return counts;
  }, [colaMes]);
  const manualQueueKeys = useMemo(() => agendaManualQueueKeys(sessions, colaMes), [sessions, colaMes]);
  const { data: servicios = [] } = useServicios();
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
    const seen = new Set<string>();
    for (const s of visibleSessions) {
      if (s.recurrencia_id && s.ocupacion === 2) {
        const key = `${s.fecha}|${s.recurrencia_id}|${s.hora_inicio}|${s.hora_fin}`;
        if (seen.has(key)) continue;
        seen.add(key);
      }
      const arr = m.get(s.fecha);
      if (arr) arr.push(s); else m.set(s.fecha, [s]);
    }
    return m;
  }, [visibleSessions]);

  const todayKey = formatDateISO(new Date());

  return (
    <>
      <div className="h-full overflow-y-auto overflow-x-hidden p-3">
        <div className="grid grid-cols-7 gap-1 pb-1 text-center text-xs text-muted-foreground">
          {DOW.map((d) => <div key={d}>{d}</div>)}
        </div>
        <div className="grid grid-cols-7 gap-1">
          {cells.map(({ d, outside }) => {
            const key = formatDateISO(d);
            const list = byDay.get(key) ?? [];
            const closed = getDayScheduleFor(d, horario, specialsMap) === null;
            return (
              <div
                key={key}
                className={cn(
                  "min-h-28 rounded-md border p-1 flex flex-col gap-0.5",
                  outside && "opacity-45",
                  closed && "bg-destructive/10 border-destructive/30",
                  key === todayKey && "ring-1 ring-primary",
                )}
              >
                <button
                  onClick={() => onSelectDay(d)}
                  className="self-start rounded px-1 text-xs font-medium hover:bg-accent"
                  title="Ver día"
                >
                  {d.getDate()}
                </button>
                <div className="flex flex-col gap-0.5 overflow-hidden">
                  {list.slice(0, 4).map((s) => {
                    const isGroup = s.ocupacion === 2;
                    const slug =
                      (isGroup
                        ? groupSlugMap.get(`${s.fecha}|${s.recurrencia_id}|${s.hora_inicio}|${s.hora_fin}`)
                        : null) ??
                      (s as any).servicio_slug ??
                      (isGroup ? servicioGrupoSlug : "") ??
                      "";
                    const colaKey = sessionQueueKey(s, manualQueueKeys);
                    const enCola = colaKey ? colaCounts.get(colaKey) ?? 0 : 0;
                    const presentationMembers = agendaQueuePresentationMembers(s, agendaPresentationMembers(s, sessions),
                      colaMes.filter((entry) => colaKey !== null && normalizeQueueKey(entry.clave) === colaKey));
                    const notePresentation = sessionProtagonistPresentation(presentationMembers, enCola);
                    const nombresConPrueba: HoverName[] = notePresentation.protagonists
                      .map((m) => ({ nombre: m.client_id ? clientMap.get(m.client_id)?.nombre ?? "?" : markUnregistered(m.titulo ?? "?"), prueba: m.tipo === "prueba", clientId: m.client_id }));
                    const nombres = nombresConPrueba.map((n) => n.nombre);
                    const ocupados = reservedSessionPlaces(agendaBlockMembers(s, sessions));
                    const plazas = servicioCapMap.get(slug) ?? (isGroup ? Math.max(2, ocupados) : 1);
                    // Regla común: 1 plaza → cliente; 2-3 → nombres; 4+ → "N personas".
                    // Sin clientes, la nota de la sesión ocupa el sitio del nombre.
                    const name = sessionMainLabel(plazas, nombres, 100, notePresentation.nota) || s.titulo || "";
                    const notaComoNombre = nombres.length === 0 && !!notePresentation.nota?.trim();
                    const abrev = mostrarAbrev ? (servicioAbrevMap.get(slug) ?? "") : "";
                    const todoPrueba = blockAllTrial(agendaBlockMembers(s, sessions));
                    const { cancelledBadgeCount: cancelados, queueBadgeCount: colaIndicador } = notePresentation;
                    const colorBloque = notePresentation.kind === "cancelados" ? "cancelada" : notePresentation.kind === "cola" || notePresentation.noteOnlyReserved ? "reservada" : todoPrueba ? "prueba" : s.estado;
                    const fill = sessionFillColor(colores, { ...(s as any), servicio_slug: slug }, colorBloque);
                    return (
                      <SessionSummaryHover
                        key={s.id}
                        servicioSlug={slug}
                        servicio={servicios.find((x) => x.slug === slug)?.nombre ?? s.titulo ?? "Sesión"}
                        color={fill ?? null}
                        horario={`${s.hora_inicio.slice(0, 5)} – ${s.hora_fin.slice(0, 5)}`}
                        plazas={`${ocupados}/${plazas}`}
                        entrenador={s.trainer_id ? trainers.find((t) => t.id === s.trainer_id)?.nombre ?? null : null}
                        nombres={notePresentation.kind !== "cancelados" ? nombresConPrueba.map((n) => ({ nombre: String(n.nombre).toUpperCase(), prueba: n.prueba, clientId: n.clientId ?? null })) : []}
                        cancelados={notePresentation.cancelled.map((row) => ({ nombre: row.client_id ? clientMap.get(row.client_id)?.nombre ?? "Cliente" : markUnregistered(row.titulo ?? "Cliente"), incidencia: notePresentation.kind === "cancelados" ? row.incidencia : null }))}
                        nota={notePresentation.kind === "cancelados" ? null : notePresentation.nota}
                        tipoClientes={notePresentation.kind === "cola" ? "cola" : "reservados"}
                        tailTop="top-0"
                      >
                      <button
                        data-online-booking={hasOnlineBookingDistinction(behavior.distinguirReservasOnline, agendaBlockMembers(s, sessions)) || undefined}
                        onClick={() => { setDialogSession(s); setDialogOpen(true); }}
                        className={cn(
                          "relative overflow-hidden truncate rounded px-1 text-left text-[10px] leading-tight",
                          cancelados > 0 && colaIndicador > 0 ? "pr-10" : (cancelados > 0 || colaIndicador > 0) && "pr-5",
                          fill ? "text-white" : isGroup && colorBloque !== "prueba" && colorBloque !== "cancelada" ? "bg-state-grupo text-state-grupo-fg" : ESTADO_BG[colorBloque],
                          hasOnlineBookingDistinction(behavior.distinguirReservasOnline, agendaBlockMembers(s, sessions)) && "agenda-online-booking",
                        )}
                        style={{ backgroundColor: fill ?? undefined }}
                        title={`${s.hora_inicio.slice(0, 5)} ${abrev ? `${abrev} · ` : ""}(${ocupados}/${plazas}) ${name}${notePresentation.nota && nombres.length ? ` · ${notePresentation.nota}` : ""}`}
                      >
                        {s.hora_inicio.slice(0, 5)}{" "}
                        {abrev && <span className="font-semibold">{abrev}</span>}
                        {abrev && " · "}
                        {notaComoNombre ? name : name.toUpperCase()} ({ocupados}/{plazas})
                        {notePresentation.nota && nombres.length > 0 && <span className="italic opacity-90"> · {notePresentation.nota}</span>}
                        {cancelados > 0 && <span aria-label={`${cancelados} cancelaciones`} title={`Cancelados: ${cancelados}`} className={cn("absolute right-1 bottom-0 rounded-sm bg-state-cancelada px-1 text-[9px] font-semibold text-state-cancelada-fg shadow-sm", colorCercaDeRojo(fill ?? (colorBloque === "cancelada" ? estadoColorOf(colores, "cancelada") : null)) && "ring-1 ring-background")}>{cancelados}</span>}
                        {colaIndicador > 0 && <span aria-label={`${colaIndicador} en cola`} className={cn("absolute bottom-0 rounded-sm bg-state-cola px-1 text-[9px] font-semibold text-state-cola-fg shadow-sm", cancelados > 0 ? "right-6" : "right-1", colorCercaDeAmbar(fill) && "ring-1 ring-background")}>{colaIndicador}</span>}
                      </button>
                      </SessionSummaryHover>
                    );
                  })}
                  {list.length > 4 && (
                    <button
                      onClick={() => onSelectDay(d)}
                      className="px-1 text-left text-[10px] text-muted-foreground hover:underline"
                    >
                      +{list.length - 4} más
                    </button>
                  )}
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