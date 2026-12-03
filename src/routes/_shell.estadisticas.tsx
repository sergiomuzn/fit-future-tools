import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { trainerSessionUnits } from "@/lib/trainer-session-count";
import { supabase, type Session, type Trainer, type Client, type ClientBono, type BonoCatalogo, type BonoTipo } from "@/lib/db";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Download, Info } from "lucide-react";
import { Tooltip as UITooltip, TooltipContent as UITooltipContent, TooltipProvider as UITooltipProvider, TooltipTrigger as UITooltipTrigger } from "@/components/ui/tooltip";
import {
  Bar, Area, XAxis, YAxis, ResponsiveContainer, CartesianGrid,
  Legend as RLegend, Tooltip as RTooltip, Line, ComposedChart, Cell, Customized,
} from "recharts";
import { StatsComparisonLabels } from "@/components/stats-comparison-labels";
import {
  useCenterConfig, openMinutesOfDay, openMinutesInHour, eachDate,
  type HorarioBase, type SpecialDay,
} from "@/lib/center-schedule";
import { trainerColor } from "@/lib/trainer-colors";
import { applyStackRank } from "@/lib/stats-stack-order";
import { useServicios } from "@/lib/servicios";
import { useModalidades } from "@/lib/modalidades";
import { Checkbox } from "@/components/ui/checkbox";

import { servicioColorOf } from "@/lib/colors";
import { cn, formatDateShort } from "@/lib/utils";
import { useStatsConfig, isDefaultCompat, type StatsKpiKey } from "@/lib/stats-config";
import { useBehaviorConfig, getBehaviorConfig, sessionCountsAsTraining } from "@/lib/behavior-config";
import { hasAttendee, countsInSessionTotal, sessionsInMonthTotal, fetchAllSessionPages } from "@/lib/stats-sessions";
import { trainerActiveOnDate, trainerAvailableInMonth } from "@/lib/trainer-availability";
import { trainerMonthComparison } from "@/lib/stats-trainer-comparison";
import { trainerShiftHistory } from "@/lib/stats-trainer-shift-history";
import { contarPorSexo } from "@/lib/stats-sexo";

export const Route = createFileRoute("/_shell/estadisticas")({
  head: () => ({ meta: [
    { title: "Estadísticas · Tracli" },
    { name: "description", content: "Sesiones mensuales y estadísticas del centro en Tracli." },
    { property: "og:title", content: "Estadísticas · Tracli" },
    { property: "og:description", content: "Sesiones mensuales y estadísticas del centro en Tracli." },
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary" },
  ] }),
  component: StatsPage,
});

// ============================================================
// Constants
// ============================================================
const SLOTS = 3; // 3 espacios simultáneos disponibles
// Franja horaria del centro: 6:45 – 22:00 → buckets horarios 6..21
const HORA_MIN = 6;
const HORA_MAX = 21;
const HOURS = Array.from({ length: HORA_MAX - HORA_MIN + 1 }, (_, i) => HORA_MIN + i); // 6..21
const DOW_LABEL = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];
const MES_LABEL = ["Ene","Feb","Mar","Abr","May","Jun","Jul","Ago","Sep","Oct","Nov","Dic"];
const MES_FULL = ["Enero","Febrero","Marzo","Abril","Mayo","Junio","Julio","Agosto","Septiembre","Octubre","Noviembre","Diciembre"];

function spacesFor(tipo: Session["tipo"]): number {
  if (tipo === "grupal") return 2;
  return 1; // individual, pareja, prueba, null
}
// Una sesión cuenta como entrenamiento si está realizada, o cancelada según el
// ajuste Configuración → Funcionamiento → Cancelaciones.
function countsAsTraining(s: Session): boolean {
  if (!hasAttendee(s)) return false;
  return sessionCountsAsTraining(s.estado, s.no_contabilizar, getBehaviorConfig().canceladasCuentanModo, s.cancelada_online_sin_cargo);
}
// Aplica la preferencia "Contabilizar grupales sin asistentes" del apartado
// Configuración → Funcionamiento. Si está desactivada, las sesiones grupales
// sin ningún cliente asignado no cuentan en estadísticas.
function passesGroupAttendance(
  s: Session,
  grupalesSinAsistentesCuentan: boolean,
  groupClientsMap: Map<string, string[]>,
): boolean {
  if (grupalesSinAsistentesCuentan) return true;
  const isGroup = !!s.group_id || s.ocupacion === 2 || s.tipo === "grupal";
  if (!isGroup) return true;
  if (s.client_id) return true;
  if (s.group_id) {
    const members = groupClientsMap.get(s.group_id) ?? [];
    if (members.length > 0) return true;
  }
  return false;
}
function hourOf(hhmm: string): number { return Number(hhmm.split(":")[0]); }
function durMin(hi?: string | null, hf?: string | null): number {
  if (!hi || !hf) return 0;
  const [h1, m1] = hi.split(":").map(Number);
  const [h2, m2] = hf.split(":").map(Number);
  return Math.max(0, (h2 * 60 + m2) - (h1 * 60 + m1));
}
function ymd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
}
function monthStart(y: number, m: number): Date { return new Date(y, m, 1); }
function monthEnd(y: number, m: number): Date { return new Date(y, m + 1, 0); }
function daysInMonth(y: number, m: number): number { return monthEnd(y, m).getDate(); }

// ============================================================
// Page
// ============================================================
function StatsPage() {
  const { horario, specialsMap, precios } = useCenterConfig();
  const { data: sessions = [] } = useQuery({
    queryKey: ["sessions", "statistics-all"],
    queryFn: () => fetchAllSessionPages<Session>(async (from, to) => {
      const { data, error } = await supabase.from("sessions").select("*").order("id").range(from, to);
      if (error) throw error;
      return data ?? [];
    }),
  });
  const { data: trainers = [] } = useQuery({
    queryKey: ["trainers", "all"],
    queryFn: async () => (await supabase.from("trainers").select("*")).data as Trainer[] ?? [],
  });
  const { data: clients = [] } = useQuery({
    queryKey: ["clients"],
    queryFn: async () => (await supabase.from("clients").select("*")).data as Client[] ?? [],
  });
  const { data: events = [] } = useQuery({
    queryKey: ["client_events"],
    queryFn: async () => (await supabase.from("client_events").select("*")).data as ClientEvent[] ?? [],
  });
  const { data: clientBonos = [] } = useQuery({
    queryKey: ["client_bonos"],
    queryFn: async () => (await supabase.from("client_bonos").select("*")).data as ClientBono[] ?? [],
  });
  const { data: catalogo = [] } = useQuery({
    queryKey: ["bonos_catalogo"],
    queryFn: async () => (await supabase.from("bonos_catalogo").select("*").order("orden")).data as BonoCatalogo[] ?? [],
  });
  const { data: groupMembers = [] } = useQuery({
    queryKey: ["group_members"],
    queryFn: async () => (await supabase.from("group_members").select("*")).data as { group_id: string; client_id: string }[] ?? [],
  });
  const clientTipoMap = useMemo(() => {
    const catMap = new Map(catalogo.map((b) => [b.id, b]));
    const sorted = [...clientBonos].sort((a, b) => (b.created_at ?? "").localeCompare(a.created_at ?? ""));
    const m = new Map<string, BonoTipo>();
    for (const cb of sorted) {
      if (m.has(cb.client_id)) continue;
      const cat = cb.bono_catalogo_id ? catMap.get(cb.bono_catalogo_id) : null;
      const slug = cat?.servicio_slug ?? cb.servicio_slug;
      if (slug) m.set(cb.client_id, slug);
    }
    return m;
  }, [clientBonos, catalogo]);
  // Precio por sesión por cliente, según su bono más reciente.
  // - Individual/Pareja/Grupal/Prueba: precio del bono / sesiones incluidas.
  // - Gympass: se toma de Configuración → precios (gympass_ep / gympass_gr).
  // - Clientes genéricos ClassPass: precios.classpass.
  const clientPricePerSessionMap = useMemo(() => {
    const catMap = new Map(catalogo.map((b) => [b.id, b]));
    const nameById = new Map(clients.map((c) => [c.id, c.nombre]));
    const sorted = [...clientBonos].sort((a, b) => (b.created_at ?? "").localeCompare(a.created_at ?? ""));
    const m = new Map<string, number>();
    for (const cb of sorted) {
      if (m.has(cb.client_id)) continue;
      const cat = cb.bono_catalogo_id ? catMap.get(cb.bono_catalogo_id) : null;
      const nombreCli = (nameById.get(cb.client_id) ?? "").toLowerCase();
      const isClassPass = /classpass|claspas/.test(nombreCli);
      if (isClassPass) { m.set(cb.client_id, precios.classpass); continue; }
      if (!cat) continue;
      if (cat.tipo === "gympass") {
        const n = (cat.nombre ?? "").toLowerCase();
        const isGr = /\bgr\b|grup/.test(n);
        m.set(cb.client_id, isGr ? precios.gympass_gr : precios.gympass_ep);
        continue;
      }
      const ses = cat.sesiones_incluidas ?? 0;
      const price = ses > 0 ? (Number(cat.precio) || 0) / ses : 0;
      m.set(cb.client_id, price);
    }
    return m;
  }, [clientBonos, catalogo, clients, precios]);
  const groupClientsMap = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const gm of groupMembers) {
      const arr = m.get(gm.group_id) ?? [];
      arr.push(gm.client_id);
      m.set(gm.group_id, arr);
    }
    return m;
  }, [groupMembers]);
  const clientSexoMap = useMemo(() => {
    const out = new Map<string, string>();
    for (const c of clients) out.set(c.id, (c as { sexo?: string | null }).sexo ?? "");
    return out;
  }, [clients]);
  const clientNacMap = useMemo(() => {
    const out = new Map<string, string>();
    for (const c of clients) out.set(c.id, c.cumpleanos ?? "");
    return out;
  }, [clients]);
  const clientNombreMap = useMemo(() => {
    const out = new Map<string, string>();
    for (const c of clients) out.set(c.id, c.nombre);
    return out;
  }, [clients]);

  // Filtra sesiones según los ajustes de "Funcionamiento": si el usuario ha
  // desactivado "Contabilizar grupales sin asistentes", omitimos aquí las
  // grupales vacías para que no aparezcan en ningún KPI ni gráfica.
  const behavior = useBehaviorConfig();
  const filteredSessions = useMemo(() => {
    if (behavior.grupalesSinAsistentesCuentan) return sessions;
    return sessions.filter((s) =>
      passesGroupAttendance(s, behavior.grupalesSinAsistentesCuentan, groupClientsMap),
    );
  }, [sessions, behavior.grupalesSinAsistentesCuentan, groupClientsMap]);

  const nowPage = new Date();
  const currentMonthKey = `${nowPage.getFullYear()}-${String(nowPage.getMonth() + 1).padStart(2, "0")}`;
  const [selectedMonth, setSelectedMonth] = useState(currentMonthKey);
  // Si por cualquier motivo el mes seleccionado queda en el futuro, volver al actual.
  const handleSelectedMonth = (v: string) => {
    const [y, m] = v.split("-").map(Number);
    const selected = new Date(y, m - 1, 1);
    const current = new Date(nowPage.getFullYear(), nowPage.getMonth(), 1);
    if (selected.getTime() > current.getTime()) {
      setSelectedMonth(currentMonthKey);
      return;
    }
    setSelectedMonth(v);
  };

  return (
    <div className="p-6 space-y-6">
      <div>
        <h1 className="text-2xl font-display font-semibold">Estadísticas</h1>
      </div>

      <KpiPanel ym={selectedMonth} onYmChange={handleSelectedMonth} sessions={filteredSessions} totalSessions={sessions} clients={clients} events={events} horario={horario} specialsMap={specialsMap} clientPricePerSessionMap={clientPricePerSessionMap} groupClientsMap={groupClientsMap} />

      <ComparisonModule month={selectedMonth} sessions={filteredSessions} totalSessions={sessions} trainers={trainers} events={events} horario={horario} specialsMap={specialsMap} clientTipoMap={clientTipoMap} clientPricePerSessionMap={clientPricePerSessionMap} groupClientsMap={groupClientsMap} clientSexoMap={clientSexoMap} clientNacMap={clientNacMap} clientNombreMap={clientNombreMap} />
    </div>
  );
}

type ClientEvent = {
  id: string;
  client_id: string;
  tipo: "alta" | "baja";
  fecha: string;
  created_at: string;
};

// ============================================================
// KPI Panel
// ============================================================
function KpiPanel({ ym, onYmChange, sessions, totalSessions, clients, events, horario, specialsMap, clientPricePerSessionMap, groupClientsMap }: {
  ym: string; onYmChange: (v: string) => void;
  sessions: Session[]; totalSessions: Session[]; clients: Client[]; events: ClientEvent[];
  horario: HorarioBase; specialsMap: Map<string, SpecialDay>;
  clientPricePerSessionMap: Map<string, number>;
  groupClientsMap: Map<string, string[]>;
}) {
  const now = new Date();
  const [ys, ms] = ym.split("-").map(Number);
  const y = ys;
  const m = ms - 1;
  const start = ymd(monthStart(y, m));
  const end = ymd(monthEnd(y, m));

  // Sólo mostrar meses/años con actividad real (sesiones realizadas o eventos),
  // más el mes en curso. Nunca se ofrecen meses futuros.
  const activityMonths = useMemo(() => {
    const set = new Set<string>();
    set.add(`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`);
    for (const s of totalSessions) if (s.fecha && countsInSessionTotal(s)) set.add(s.fecha.slice(0, 7));
    for (const e of events) if (e.fecha) set.add(e.fecha.slice(0, 7));
    return set;
  }, [totalSessions, events, now]);

  const monthSessions = sessions.filter((s) => s.fecha >= start && s.fecha <= end);
  // Se lee la config para re-renderizar cuando cambia el criterio de canceladas.
  useBehaviorConfig();
  const realizadas = monthSessions.filter(countsAsTraining);
  // Una clase compartida cuenta una vez en el total, como para el entrenador; los bonos siguen descontando por cliente.
  const totalMes = sessionsInMonthTotal(trainerSessionUnits(totalSessions, (x) => countsInSessionTotal(x, now)), ym, now);
  const mananas = totalMes.filter((s) => hourOf(s.hora_inicio) < 14).length;
  const tardes = totalMes.length - mananas;

  // Ocupación media: sólo cuenta hasta hoy si el mes seleccionado es el actual
  // (ocupación real acumulada vs. capacidad disponible transcurrida).
  const isCurrentMonth = y === now.getFullYear() && m === now.getMonth();
  const capEnd = isCurrentMonth ? now : monthEnd(y, m);
  const capEndStr = ymd(capEnd);
  const occupiedMin = realizadas
    .filter((s) => s.fecha <= capEndStr)
    .reduce((acc, s) => acc + durMin(s.hora_inicio, s.hora_fin) * spacesFor(s.tipo), 0);
  let capacityMin = 0;
  for (const d of eachDate(monthStart(y, m), capEnd)) {
    capacityMin += openMinutesOfDay(d, horario, specialsMap) * SLOTS;
  }
  const ocupacionMedia = capacityMin > 0 ? (occupiedMin / capacityMin) * 100 : 0;

  const altasMes = events.filter((e) => e.tipo === "alta" && e.fecha >= start && e.fecha <= end).length;
  const bajasMes = events.filter((e) => e.tipo === "baja" && e.fecha >= start && e.fecha <= end).length;

  // KPIs adicionales configurables
  const facturacionMes = useMemo(() => {
    let total = 0;
    for (const s of realizadas) {
      if (s.client_id) total += clientPricePerSessionMap.get(s.client_id) ?? 0;
      else if (s.group_id) {
        const members = groupClientsMap.get(s.group_id) ?? [];
        for (const cid of members) total += clientPricePerSessionMap.get(cid) ?? 0;
      }
    }
    return Math.round(total);
  }, [realizadas, clientPricePerSessionMap, groupClientsMap]);
  const cancelacionesMes = monthSessions.filter((s) => s.estado === "cancelada").length;
  const sesionesGrupalesMes = realizadas.filter(
    (s) => !!s.group_id || s.tipo === "grupal" || s.ocupacion === 2,
  ).length;
  const clientesActivos = clients.filter((c) => c.activo).length;

  const statsConfig = useStatsConfig();
  const allKpis: { id: StatsKpiKey; label: string; value: string; hint: string; info: string }[] = [
    {
      id: "entrenamientos",
      label: "Entrenamientos totales",
      value: String(totalMes.length),
      hint: `${mananas} mañana · ${tardes} tarde`,
      info: "Suma de las sesiones realizadas y canceladas contabilizadas del mes (una clase con varios clientes cuenta como una sola sesión), de todos los servicios y también sin clientes. Incluye pruebas y renovaciones realizadas; si conservan ese estado, cuentan al terminar. Excluye las pendientes de confirmar y las marcadas como 'No contabilizar'. Se separan en mañana (inicio < 14:00) y tarde (inicio ≥ 14:00).",
    },
    {
      id: "ocupacion",
      label: "Ocupación media del centro",
      value: `${ocupacionMedia.toFixed(1)}%`,
      hint: isCurrentMonth ? "Acumulado hasta hoy" : `${MES_LABEL[m]} ${y}`,
      info:
        `Minutos ocupados ÷ minutos disponibles del centro × 100.\n\n` +
        `• Minutos ocupados: duración de cada sesión que cuenta como entrenamiento (realizada o cancelada contabilizada) × espacios que usa ` +
        `(individual/pareja/prueba = 1 espacio, grupal = 2 espacios).\n` +
        `• Minutos disponibles: minutos que el centro está abierto × 3 espacios simultáneos, ` +
        `sumando todos los días del periodo.\n` +
        (isCurrentMonth
          ? `• Al ser el mes en curso, sólo se cuenta hasta hoy (ocupación real, no proyectada).\n\n`
          : `\n`) +
        `Actual: ${Math.round(occupiedMin)} min ocupados de ${Math.round(capacityMin)} min disponibles.`,
    },
    {
      id: "altas",
      label: "Altas del mes",
      value: String(altasMes),
      hint: `Nuevos clientes en ${MES_LABEL[m]} ${y}`,
      info: "Número de clientes cuyo primer bono (individual, pareja o grupal) se ha registrado dentro del mes seleccionado. No cuenta bonos de prueba ni pases genéricos (Gympass/ClassPass).",
    },
    {
      id: "bajas",
      label: "Bajas del mes",
      value: String(bajasMes),
      hint: `Clientes que pasaron a inactivo`,
      info: "Número de clientes con bono contratado marcados como inactivos durante el mes seleccionado (los de solo prueba no cuentan). Si un cliente se reactiva, su baja deja de contar.",
    },
    {
      id: "facturacionMes",
      label: "Facturación estimada del mes",
      value: `${facturacionMes} €`,
      hint: `Sesiones realizadas y canceladas contabilizadas`,
      info: "Suma del precio por sesión de cada entrenamiento del mes (realizadas + canceladas contabilizadas). Precio por sesión = precio del bono ÷ sesiones incluidas. Gympass/ClassPass usan los precios de Configuración → Precios.",
    },
    {
      id: "cancelacionesMes",
      label: "Cancelaciones del mes",
      value: String(cancelacionesMes),
      hint: "Incluye las marcadas como No contabilizar",
      info: "Número de sesiones en estado 'cancelada' dentro del mes seleccionado, incluyendo las marcadas como 'No contabilizar'.",
    },
    {
      id: "sesionesGrupales",
      label: "Sesiones grupales del mes",
      value: String(sesionesGrupalesMes),
      hint: `${MES_LABEL[m]} ${y}`,
      info: "Entrenamientos grupales contabilizados en el mes (realizadas + canceladas contabilizadas). Depende del ajuste 'Contabilizar grupales sin asistentes' de Configuración → Funcionamiento.",
    },
    {
      id: "clientesActivos",
      label: "Clientes activos",
      value: String(clientesActivos),
      hint: "Total actual",
      info: "Número total de clientes marcados como activos en este momento (independiente del mes seleccionado).",
    },
  ];
  const kpis = allKpis.filter((k) => statsConfig.kpis[k.id]);

  return (
    <div className="space-y-3">
      <KpiMonthSelector value={ym} onChange={onYmChange} activityMonths={activityMonths} now={now} />
      <UITooltipProvider delayDuration={150}>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {kpis.map((k) => (
          <Card key={k.label}>
            <CardHeader className="pb-2">
              <CardTitle className="text-xs font-medium text-muted-foreground uppercase tracking-wide flex items-center gap-1.5">
                <span>{k.label}</span>
                <UITooltip>
                  <UITooltipTrigger asChild>
                    <button type="button" className="inline-flex items-center justify-center rounded-full text-muted-foreground/70 hover:text-foreground focus:outline-none focus:ring-1 focus:ring-ring" aria-label="Explicación">
                      <Info className="h-3.5 w-3.5" />
                    </button>
                  </UITooltipTrigger>
                  <UITooltipContent side="top" className="max-w-xs whitespace-pre-line text-xs normal-case tracking-normal font-normal">
                    {k.info}
                  </UITooltipContent>
                </UITooltip>
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="text-3xl font-display font-semibold">{k.value}</div>
              <div className="text-xs text-muted-foreground mt-1">{k.hint}</div>
            </CardContent>
          </Card>
        ))}
      </div>
      </UITooltipProvider>
    </div>
  );
}

function KpiMonthSelector({ value, onChange, activityMonths, now }: {
  value: string; onChange: (v: string) => void; activityMonths: Set<string>; now: Date;
}) {
  const [ys, ms] = value.split("-");
  const y = Number(ys); const m = Number(ms);
  const curY = now.getFullYear(); const curM = now.getMonth() + 1;
  const yearsSet = new Set<number>();
  for (const key of activityMonths) yearsSet.add(Number(key.slice(0, 4)));
  const years = Array.from(yearsSet).filter((yy) => Number.isFinite(yy)).sort((a, b) => b - a);
  const monthsForYearFn = (yy: number): number[] => {
    const out: number[] = [];
    for (let mm = 1; mm <= 12; mm++) {
      const key = `${yy}-${String(mm).padStart(2, "0")}`;
      if (activityMonths.has(key)) out.push(mm);
    }
    return out.sort((a, b) => a - b);
  };
  const months = monthsForYearFn(y);
  const setYear = (yy: string) => {
    const ny = Number(yy);
    const opts = monthsForYearFn(ny);
    let nm = m;
    if (!opts.includes(nm)) nm = opts.length ? opts[opts.length - 1] : (ny === curY ? curM : 12);
    onChange(`${yy}-${String(nm).padStart(2, "0")}`);
  };
  const setMonth = (mm: string) => onChange(`${ys}-${mm}`);
  return (
    <div className="flex items-end gap-2">
      <div className="space-y-1.5">
        <Label className="text-xs">Mes</Label>
        <div className="flex gap-2">
          <Select value={ms} onValueChange={setMonth}>
            <SelectTrigger className="w-36"><SelectValue /></SelectTrigger>
            <SelectContent>
              {months.map((mm) => (
                <SelectItem key={mm} value={String(mm).padStart(2, "0")}>{MES_FULL[mm - 1]}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={ys} onValueChange={setYear}>
            <SelectTrigger className="w-24"><SelectValue /></SelectTrigger>
            <SelectContent>
              {years.map((yy) => <SelectItem key={yy} value={String(yy)}>{yy}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      </div>
      <Button
        variant="outline" size="sm" className="h-9"
        onClick={() => onChange(`${curY}-${String(curM).padStart(2, "0")}`)}
        disabled={y === curY && m === curM}
      >
        Mes actual
      </Button>
    </div>
  );
}

// ============================================================
// Comparison Module
// ============================================================
type Metric = "ocupacion" | "sesiones" | "cancelaciones" | "porEntrenador" | "facturacion" | "altasBajas" | "sexo" | "edad";
type Desglose = "franja" | "turno" | "dow" | "tipoSesion" | "total";
type PeriodMode = "mesUnico" | "comparar" | "historico";

type UnclassifiedInfo = {
  count: number;
  reasons: { sinCliente: number; tipoPrueba: number; otro: number };
  samples: { id: string; fecha: string; hora: string; reason: string }[];
};

const METRIC_LABEL: Record<Metric, string> = {
  ocupacion: "Ocupación del centro (%)",
  sesiones: "Nº sesiones",
  cancelaciones: "Cancelaciones (incl. NC)",
  porEntrenador: "Sesiones por entrenador",
  facturacion: "Facturación estimada (€)",
  altasBajas: "Altas y bajas por mes",
  sexo: "Clientes por sexo",
  edad: "Clientes por edad",
};
const DESGLOSE_LABEL: Record<Desglose, string> = {
  franja: "Franja horaria (6:45–22:00)",
  turno: "Turno (mañana / tarde)",
  dow: "Día de la semana",
  tipoSesion: "Servicio",
  total: "Sin desglosar",
};
const PERIOD_LABEL: Record<PeriodMode, string> = {
  mesUnico: "Mes actual",
  comparar: "Comparar meses",
  historico: "Histórico (todos los meses)",
};

// Reglas de combinaciones válidas (métrica, desglose, periodo) por DEFECTO.
// La compatibilidad métrica × desglose puede ampliarse/restringirse desde
// Configuración → Estadísticas. Las restricciones de PERIODO se mantienen aquí.
const NON_MVT_PERIODS: PeriodMode[] = ["mesUnico", "comparar", "historico"];
function isValidComboDefault(metric: Metric, desglose: Desglose, period: PeriodMode): boolean {
  if (metric === "altasBajas" || metric === "sexo" || metric === "edad") {
    return desglose === "total";
  }
  // "Sin desglosar" es válido para cualquier métrica y periodo.
  if (desglose === "total") return true;
  if (metric === "ocupacion") {
    if (desglose === "turno" || desglose === "dow") return true;
    return false;
  }
  if (metric === "sesiones") {
    if (desglose === "franja") return period === "mesUnico";
    return true;
  }
  if (metric === "cancelaciones") {
    if (desglose === "franja") return period === "mesUnico";
    if (desglose === "tipoSesion") return false;
    return true;
  }
  if (metric === "porEntrenador") {
    if (period !== "mesUnico") return false;
    if (desglose === "turno" || desglose === "dow") return true;
    return false;
  }
  if (metric === "facturacion") {
    if (desglose === "franja" || desglose === "tipoSesion") return false;
    return true;
  }
  return true;
}
function isDesgloseAllowedDefault(metric: Metric, desglose: Desglose): boolean {
  if (metric === "altasBajas" || metric === "sexo" || metric === "edad") return desglose === "total";
  if (desglose === "total") return true;
  if (desglose === "tipoSesion") return metric === "sesiones";
  if (metric === "ocupacion") return desglose === "turno" || desglose === "dow";
  if (metric === "porEntrenador") return desglose === "turno" || desglose === "dow";
  if (metric === "facturacion" && desglose === "franja") return false;
  return true;
}
// Las restricciones de periodo se configuran en Configuración → Estadísticas.

function getChartInfo(metric: Metric, desglose: Desglose, period: PeriodMode): string {
  const metricInfo: Record<Metric, string> = {
    ocupacion:
      "Ocupación del centro (%): minutos ocupados ÷ minutos disponibles × 100.\n" +
      "• Minutos ocupados: duración de cada sesión que cuenta como entrenamiento (realizada o cancelada contabilizada; NC excluida) × espacios que usa (individual/pareja/prueba = 1, grupal = 2).\n" +
      "• Minutos disponibles: minutos que el centro está abierto × 3 espacios simultáneos, sumando los días del periodo.",
    sesiones:
      "Nº de sesiones: suma de realizadas y canceladas contabilizadas de todos los servicios, también sin clientes. Incluye pruebas y renovaciones realizadas; si conservan ese estado, cuentan al terminar. Excluye reservadas, pendientes de confirmar y sesiones marcadas como 'No contabilizar'.",
    cancelaciones:
      "Cancelaciones: total de sesiones en estado 'cancelada' dentro del periodo, incluyendo las marcadas como 'No contabilizar' (NC).",
    porEntrenador:
      "Sesiones por entrenador: número de entrenamientos (realizadas + canceladas contabilizadas, NC excluidas) asignados a cada entrenador dentro del periodo. Sólo se muestra el mes actual.",
    facturacion:
      "Facturación estimada (€): suma, para cada sesión contabilizada (realizada o cancelada contabilizada) del periodo, del precio por sesión del bono del cliente.\n" +
      "• Precio por sesión = precio del bono ÷ sesiones incluidas (Individual, Pareja, Grupal, Prueba).\n" +
      "• Bonos Gympass (EP/GR) y ClassPass usan el precio fijado en Configuración → Precios.\n" +
      "• Sesiones grupales sin cliente asignado suman el precio por sesión de todos los miembros del grupo.",
    altasBajas:
      "Altas y bajas por mes:\n" +
      "• Altas: clientes cuyo primer bono (individual/pareja/grupal) se registró en el mes. No cuenta bonos de prueba ni pases genéricos (Gympass/ClassPass).\n" +
      "• Bajas: clientes con bono contratado marcados como inactivos en el mes (los de solo prueba no cuentan). Si un cliente se reactiva su baja deja de contar.",
    sexo:
      "Clientes por sexo: número de clientes distintos con al menos una sesión contabilizada en el periodo (realizada o cancelada contabilizada), agrupados por el sexo indicado en su ficha (Hombre o Mujer). Los clientes sin sexo indicado no se cuentan.",
    edad:
      "Clientes por edad: número de clientes distintos con al menos una sesión contabilizada en el periodo, agrupados por tramos de edad calculados con su fecha de nacimiento. Los clientes sin fecha de nacimiento se indican en un aviso sobre la gráfica.",
  };
  const desgloseInfo: Partial<Record<Desglose, string>> = {
    franja: "Desglose por franja horaria: cada punto agrupa las sesiones que empiezan en esa hora (6:00–21:00).",
    turno: "Desglose por turno: mañana (inicio < 14:00) y tarde (inicio ≥ 14:00).",
    dow: "Desglose por día de la semana: se suma en cada día (Lun–Dom) el total del periodo.",
    tipoSesion:
      "Desglose por servicio: se agrupa por el servicio de la sesión (o el del bono activo del cliente). Los colores se configuran en Configuración → Colores por servicio.",
    total: "Sin desglosar: se muestra el valor total del periodo sin subdivisiones.",
  };
  const periodInfo: Record<PeriodMode, string> = {
    mesUnico: "Periodo: mes actual seleccionado.",
    comparar: "Periodo: comparación entre los meses elegidos, mostrados en paralelo.",
    historico: "Periodo: histórico cronológico de todos los meses con datos.",
  };
  return [
    metricInfo[metric],
    desgloseInfo[desglose],
    periodInfo[period],
  ]
    .filter(Boolean)
    .join("\n\n");
}

function ComparisonModule({ month, sessions: filteredSessions, totalSessions, trainers, events, horario, specialsMap, clientTipoMap, clientPricePerSessionMap, groupClientsMap, clientSexoMap, clientNacMap, clientNombreMap }: {
  month: string;
  sessions: Session[]; totalSessions: Session[]; trainers: Trainer[]; events: ClientEvent[];
  horario: HorarioBase; specialsMap: Map<string, SpecialDay>;
  clientTipoMap: Map<string, BonoTipo>;
  clientPricePerSessionMap: Map<string, number>;
  groupClientsMap: Map<string, string[]>;
  clientSexoMap: Map<string, string>;
  clientNacMap: Map<string, string>;
  clientNombreMap: Map<string, string>;
}) {
  const { colores: tipoColores } = useCenterConfig();
  const { data: trainerHistory = [] } = useQuery({
    queryKey: ["trainers", "activity-history"],
    queryFn: () => fetchAllSessionPages(async (from, to) => {
      const { data, error } = await supabase.from("trainer_activity_history").select("*").order("effective_at").order("id").range(from, to);
      if (error) throw error;
      return data ?? [];
    }),
  });
  const { data: serviciosList = [] } = useServicios();
  const { data: modalidadesList = [] } = useModalidades();
  // Modalidades agrupadas por servicio (para desglosar el servicio en modalidades).
  const modalidadesByServicio = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const md of modalidadesList) {
      const arr = m.get(md.servicio_slug) ?? [];
      if (!arr.includes(md.nombre)) arr.push(md.nombre);
      m.set(md.servicio_slug, arr);
    }
    return m;
  }, [modalidadesList]);
  const hayModalidades = modalidadesList.length > 0;
  const [splitModalidad, setSplitModalidad] = useState(false);

  const catalogoTiposList = useMemo(() => serviciosList.map((sv) => sv.slug), [serviciosList]);
  const servicioNombreMap = useMemo(
    () => new Map<string, string>(serviciosList.map((sv) => [sv.slug, sv.nombre])),
    [serviciosList],
  );
  const [metric, setMetric] = useState<Metric>("sesiones");
  const sourceSessions = metric === "sesiones" ? totalSessions : filteredSessions;
  const sessions = useMemo(() => metric === "porEntrenador"
    ? trainerSessionUnits(sourceSessions.filter((s) => !s.trainer_id || trainerActiveOnDate(s.trainer_id, s.fecha, trainerHistory)), countsAsTraining)
    : metric === "sesiones"
      ? trainerSessionUnits(sourceSessions, (x) => countsInSessionTotal(x))
      : sourceSessions, [metric, sourceSessions, trainerHistory]);
  const [desglose, setDesglose] = useState<Desglose>("total");
  const [period, setPeriod] = useState<PeriodMode>("mesUnico");
  const [selectedTrainerIds, setSelectedTrainerIds] = useState<string[]>([]);
  const statsConfig = useStatsConfig();
  const canceladasModo = useBehaviorConfig().canceladasCuentanModo;

  // Compatibilidad efectiva: sólo la métrica × desglose configurada por el usuario.
  const isDesgloseAllowedForMetric = (mm: Metric, dd: Desglose): boolean =>
    !!statsConfig.compat[mm]?.[dd];
  const isValidCombo = (mm: Metric, dd: Desglose, _pp: PeriodMode): boolean =>
    isDesgloseAllowedForMetric(mm, dd);
  const firstValidDesglose = (mm: Metric, pp: PeriodMode): Desglose => {
    const order: Desglose[] = ["total", "turno", "dow", "franja", "tipoSesion"];
    for (const d of order) if (isValidCombo(mm, d, pp)) return d;
    return "total";
  };
  const firstValidPeriod = (_mm: Metric, _dd: Desglose): PeriodMode => {
    return "mesUnico";
  };

  // Al cambiar de métrica limpiamos la selección para evitar estados raros.
  useEffect(() => { setSelectedTrainerIds([]); }, [metric]);

  function toggleTrainer(id: string) {
    setSelectedTrainerIds((cur) => {
      if (cur.includes(id)) return cur.filter((x) => x !== id);
      if (cur.length >= 3) return cur; // máximo 3
      return [...cur, id];
    });
  }
  // Al cambiar métrica, corregir desglose/periodo si la combinación deja de ser válida.
  useEffect(() => {
    if (!isValidCombo(metric, desglose, period)) {
      const d = isDesgloseAllowedForMetric(metric, desglose) ? desglose : firstValidDesglose(metric, period);
      const p = isValidCombo(metric, d, period) ? period : firstValidPeriod(metric, d);
      if (d !== desglose) setDesglose(d);
      if (p !== period) setPeriod(p);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [metric]);

  const handleDesgloseChange = (v: string) => {
    const d = v as Desglose;
    setDesglose(d);
    if (!isValidCombo(metric, d, period)) setPeriod(firstValidPeriod(metric, d));
  };
  const handlePeriodChange = (v: string) => {
    const p = v as PeriodMode;
    setPeriod(p);
    if (!isValidCombo(metric, desglose, p)) setDesglose(firstValidDesglose(metric, p));
  };

  const now = new Date();
  const monthA = month;
  const [compareMonths, setCompareMonths] = useState<string[]>(() => {
    const out: string[] = [];
    for (let i = 1; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      out.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`);
    }
    return out;
  });

  // Meses con actividad real (sesiones realizadas o eventos) + mes en curso.
  // No se ofrecen meses futuros.
  const activityMonthsCmp = useMemo(() => {
    const set = new Set<string>();
    const nowD = new Date();
    set.add(`${nowD.getFullYear()}-${String(nowD.getMonth() + 1).padStart(2, "0")}`);
    for (const s of sessions) if (s.fecha && countsAsTraining(s)) set.add(s.fecha.slice(0, 7));
    for (const e of events) if (e.fecha) set.add(e.fecha.slice(0, 7));
    return set;
  }, [sessions, events]);
  const availableYears = useMemo(() => {
    const ys = new Set<number>();
    for (const key of activityMonthsCmp) ys.add(Number(key.slice(0, 4)));
    return Array.from(ys).filter((y) => Number.isFinite(y)).sort((a, b) => b - a).map(String);
  }, [activityMonthsCmp]);
  const monthsForYear = (yStr: string): number[] => {
    const y = Number(yStr);
    const out: number[] = [];
    for (let mm = 1; mm <= 12; mm++) {
      if (activityMonthsCmp.has(`${y}-${String(mm).padStart(2, "0")}`)) out.push(mm - 1);
    }
    return out;
  };

  const availableTrainers = useMemo(() => {
    const months = period === "mesUnico" ? [monthA]
      : period === "comparar" ? compareMonths : [...activityMonthsCmp];
    const monthSet = new Set(months);
    // Sesiones hechas por entrenador en los meses seleccionados (orden y filtro).
    const counts = new Map<string, number>();
    for (const sess of trainerSessionUnits(sourceSessions, (x) => x.estado !== "cancelada")) {
      if (!sess.trainer_id || sess.estado === "cancelada" || !monthSet.has(sess.fecha.slice(0, 7))) continue;
      counts.set(sess.trainer_id, (counts.get(sess.trainer_id) ?? 0) + 1);
    }
    return trainers
      .filter((trainer) => (counts.get(trainer.id) ?? 0) > 0 && months.some((selectedMonth) =>
        trainerAvailableInMonth(trainer, selectedMonth, trainerHistory, sourceSessions)))
      .sort((x, y) => (counts.get(y.id) ?? 0) - (counts.get(x.id) ?? 0));
  }, [period, monthA, compareMonths, activityMonthsCmp, trainers, trainerHistory, sourceSessions]);
  // Colores únicos y bien diferenciados por entrenador dentro de Estadísticas.
  const statsTrainerColors = useMemo(() => {
    const pal = ["#2563EB", "#DC2626", "#16A34A", "#9333EA", "#EA580C", "#0891B2", "#CA8A04", "#DB2777", "#0D9488", "#4F46E5", "#65A30D", "#78350F", "#475569", "#BE123C"];
    // Fixed per trainer: same color in every chart, period and breakdown.
    const stable = [...trainers].sort((x, y) => x.id.localeCompare(y.id));
    return new Map(stable.map((t, i) => [t.id, pal[i % pal.length]]));
  }, [trainers]);
  const trainerMap = useMemo(() => new Map(availableTrainers.map((t) => [t.id, t])), [availableTrainers]);
  const selectedTrainers = useMemo(() => availableTrainers.filter((t) => selectedTrainerIds.includes(t.id)), [availableTrainers, selectedTrainerIds]);
  const trainerColorByInitials = useMemo(() => new Map(availableTrainers.map((t) => [t.iniciales, statsTrainerColors.get(t.id) ?? trainerColor(t.id)])), [availableTrainers, statsTrainerColors]);
  useEffect(() => {
    setSelectedTrainerIds((ids) => {
      const next = ids.filter((id) => availableTrainers.some((t) => t.id === id));
      return next.length === ids.length ? ids : next;
    });
  }, [availableTrainers]);

  // ¿Se puede desglosar el servicio en modalidades?
  const puedeSplitModalidad = desglose === "tipoSesion" && hayModalidades;
  const splitModalidadActive = puedeSplitModalidad && splitModalidad;

  // Build series: [{ bucket, seriesA, seriesB?, ... }]
  const { rows, seriesKeys, isLineChart, unclassified, notice, stackMap, seriesColors, areas, mediaKeys, labelEvery, matrix, avgAge, turnoBarColors, trainerSeries, barKeys, barStackMap, stackOrder } = useMemo(
    () => unifyLineChart(metric, buildSeries({ sessions, events, metric, desglose, period, monthA, compareMonths, trainerMap, horario, specialsMap, clientTipoMap, clientPricePerSessionMap, groupClientsMap, clientSexoMap, clientNacMap, clientNombreMap, selectedTrainerIds, catalogoTipos: catalogoTiposList, servicioNombres: servicioNombreMap, splitModalidad: splitModalidadActive, modalidadesByServicio })),
    [sessions, events, metric, desglose, period, monthA, compareMonths, trainerMap, horario, specialsMap, clientTipoMap, clientPricePerSessionMap, groupClientsMap, clientSexoMap, clientNacMap, clientNombreMap, selectedTrainerIds, catalogoTiposList, servicioNombreMap, canceladasModo, splitModalidadActive, modalidadesByServicio],
  );


  function handleCsvExport() {
    if (rows.length === 0) return;
    const headers = ["bucket", ...seriesKeys];
    const lines = [headers.join(",")];
    for (const r of rows) {
      lines.push(headers.map((h) => JSON.stringify((r as Record<string, unknown>)[h] ?? "")).join(","));
    }
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `estadisticas-${metric}-${desglose}-${period}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const palette = ["var(--primary)", "hsl(24 90% 55%)", "hsl(150 60% 45%)", "hsl(280 60% 55%)", "hsl(340 70% 55%)", "hsl(200 70% 50%)"];
  const colorForSeries = (name: string, idx: number): string => {
    const lower = name.toLowerCase();
    const owner = trainerSeries?.[name];
    if (owner) return statsTrainerColors.get(owner.trainerId) ?? "var(--color-muted-foreground)";
    const trainerSeriesColor = metric === "porEntrenador" ? trainerColorByInitials.get(name) : undefined;
    if (trainerSeriesColor) return trainerSeriesColor;
    if (seriesColors?.[name]) return seriesColors[name];
    if (desglose === "turno" && TURNO_BAR_COLORS[name]) return TURNO_BAR_COLORS[name];
    if (metric === "porEntrenador") {
      if (name === "Total") return "#94a3b8"; // neutro cuando no hay selección
      const c = trainerColorByInitials.get(name);
      if (c) return c;
    }
    if (lower.startsWith("alta")) return "hsl(150 65% 42%)";
    if (lower.startsWith("baja")) return "hsl(0 72% 55%)";
    // Color del servicio a partir de su nombre (admite "Servicio · Modalidad").
    const base = lower.split(" · ")[0];
    for (const sv of serviciosList) {
      if (sv.nombre.toLowerCase() === base) {

        const hex = servicioColorOf(tipoColores, sv.slug);
        if (hex) return hex;
      }
    }
    return palette[idx % palette.length];
  };

  // Ya no se dibuja línea de total superpuesta sobre las barras.
  const rowsWithTotal = rows;
  // Barras apiladas: dentro de cada barra, de mayor (abajo) a menor (arriba).
  const barSeries = barKeys ?? seriesKeys;
  const stackOf = (k: string) => (barKeys ? barStackMap?.[k] : stackMap?.[k]);
  const nameAtRank = (rank: number, rowIdx: number) => stackOrder?.[rowIdx]?.[rank] ?? "";
  const seriesColorOf = new Map(seriesKeys.map((k, i) => [k, colorForSeries(k, i)]));
  const barCellColors = barKeys
    ? Object.fromEntries(barKeys.map((k, i) => [k, rows.map((_r, idx) => seriesColorOf.get(nameAtRank(i, idx)) ?? "var(--color-muted-foreground)")]))
    : undefined;
  const barCellNames = barKeys
    ? Object.fromEntries(barKeys.map((k, i) => [k, rows.map((_r, idx) => nameAtRank(i, idx))]))
    : undefined;
  const legendContent = (p: Parameters<typeof renderStatsLegend>[0]) =>
    renderStatsLegend(barKeys ? { payload: seriesKeys.map((k) => ({ value: k, color: seriesColorOf.get(k) ?? "", dataKey: k })) } : p);
  // Ejes: cuando hay muchas etiquetas (franja horaria) se rotan y reducen.
  const manyTicks = rows.length > 10;
  const xAxisProps = manyTicks
    ? { tick: { fontSize: 10 }, angle: -45, textAnchor: "end" as const, height: 60, interval: 0 }
    : { tick: { fontSize: 12 } };
  const chartMargin = { top: isLineChart ? 10 : 36, right: 10, left: 0, bottom: manyTicks ? 24 : 0 };

  const chartInfo = getChartInfo(metric, desglose, period);

  return (
    <div className="space-y-4">
      <div className="grid gap-4 md:grid-cols-3">
        <div className="space-y-1.5">
          <Label>Métrica</Label>
          <Select value={metric} onValueChange={(v) => setMetric(v as Metric)}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              {Object.entries(METRIC_LABEL).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label>Desglose</Label>
          <Select
            value={desglose}
            onValueChange={handleDesgloseChange}
          >
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              {(Object.entries(DESGLOSE_LABEL) as [Desglose, string][])
                .filter(([k]) => isDesgloseAllowedForMetric(metric, k))
                .map(([k, v]) => (
                  <SelectItem key={k} value={k}>{v}</SelectItem>
                ))}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1.5">
          <Label>Periodo</Label>
          <Select value={period} onValueChange={handlePeriodChange}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              {(Object.entries(PERIOD_LABEL) as [PeriodMode, string][])
                .filter(([k]) => isValidCombo(metric, desglose, k))
                .map(([k, v]) => (
                  <SelectItem key={k} value={k}>{v}</SelectItem>
                ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="flex flex-wrap gap-4 items-end">
        {period === "comparar" && (
          <div className="flex flex-wrap gap-2 items-end">
            {[...compareMonths]
              .map((mm, i) => ({ mm, i }))
              .sort((a, b) => a.mm.localeCompare(b.mm))
              .map(({ mm, i }, orderIdx) => (
                <div key={i} className="flex items-end gap-1">
                  <MonthYearPicker
                    label={`Mes ${orderIdx + 1}`}
                    value={mm}
                    onChange={(v) => setCompareMonths((cm) => cm.map((x, idx) => (idx === i ? v : x)))}
                    years={availableYears}
                    monthsForYear={monthsForYear}
                  />
                  {compareMonths.length > 1 && (
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-9 w-9"
                      onClick={() => setCompareMonths((cm) => cm.filter((_, idx) => idx !== i))}
                      aria-label="Quitar mes"
                    >×</Button>
                  )}
                </div>
              ))}
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                const sorted = [...compareMonths].sort();
                const earliest = sorted[0] ?? `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
                const [ey, em] = earliest.split("-").map(Number);
                const d = new Date(ey, em - 2, 1);
                const next = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
                setCompareMonths((cm) => (cm.includes(next) ? cm : [...cm, next]));
              }}
            >
              + Añadir mes
            </Button>
          </div>
        )}
        {puedeSplitModalidad && (
          <label className="flex items-center gap-2 text-sm cursor-pointer">
            <Checkbox
              checked={splitModalidad}
              onCheckedChange={(v) => setSplitModalidad(v === true)}
            />
            Desglosar en modalidades
          </label>
        )}
        <div className="ml-auto">
          <Button variant="outline" size="sm" onClick={handleCsvExport} disabled={rows.length === 0}>
            <Download className="h-4 w-4 mr-1.5" /> Exportar CSV
          </Button>
        </div>
      </div>

      <div className="rounded-lg border bg-card p-4">
        <UITooltipProvider delayDuration={150}>
          <div className="flex items-center gap-1.5 mb-3">
            <h3 className="text-sm font-semibold">{METRIC_LABEL[metric]}</h3>
            <span className="text-xs text-muted-foreground">
              · {DESGLOSE_LABEL[desglose]} · {PERIOD_LABEL[period]}
            </span>
            <UITooltip>
              <UITooltipTrigger asChild>
                <button
                  type="button"
                  className="inline-flex items-center justify-center rounded-full text-muted-foreground/70 hover:text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
                  aria-label="Explicación de la gráfica"
                >
                  <Info className="h-3.5 w-3.5" />
                </button>
              </UITooltipTrigger>
              <UITooltipContent
                side="top"
                className="max-w-sm whitespace-pre-line text-xs normal-case tracking-normal font-normal"
              >
                {chartInfo}
              </UITooltipContent>
            </UITooltip>
          </div>
        </UITooltipProvider>
        {unclassified && unclassified.count > 0 && (
          <div className="mb-3 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-xs">
            <div className="flex items-start gap-2">
              <Info className="h-4 w-4 mt-0.5 text-amber-600 dark:text-amber-400 shrink-0" />
              <div className="space-y-1">
                <div className="font-semibold text-amber-900 dark:text-amber-200">
                  {unclassified.count} {unclassified.count === 1 ? "sesión realizada sin clasificar" : "sesiones realizadas sin clasificar"}
                </div>
                <ul className="list-disc pl-4 text-amber-900/90 dark:text-amber-100/90 space-y-0.5">
                  {unclassified.reasons.sinCliente > 0 && (
                    <li>{unclassified.reasons.sinCliente} sin cliente ni grupo asignado.</li>
                  )}
                  {unclassified.reasons.otro > 0 && (
                    <li>{unclassified.reasons.otro} con cliente sin bono activo válido.</li>
                  )}
                </ul>
                {unclassified.samples.length > 0 && (
                  <details className="mt-1">
                    <summary className="cursor-pointer text-amber-800 dark:text-amber-200 hover:underline">
                      Ver ejemplos ({unclassified.samples.length}{unclassified.count > unclassified.samples.length ? ` de ${unclassified.count}` : ""})
                    </summary>
                    <ul className="mt-1 space-y-0.5 pl-1">
                      {unclassified.samples.map((s) => (
                        <li key={s.id} className="font-mono text-[11px]">
                           {formatDateShort(s.fecha)} {s.hora} — {s.reason}
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </div>
            </div>
          </div>
        )}
        {notice && (
          <div className="mb-3 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-xs">
            <div className="flex items-start gap-2">
              <Info className="h-4 w-4 mt-0.5 text-amber-600 dark:text-amber-400 shrink-0" />
              <div className="space-y-1">
                <div className="font-semibold text-amber-900 dark:text-amber-200">{notice.title}</div>
                <ul className="list-disc pl-4 text-amber-900/90 dark:text-amber-100/90 space-y-0.5">
                  {notice.items.map((it) => (
                    <li key={it}>{it}</li>
                  ))}
                </ul>
                {notice.samples && notice.samples.length > 0 && (
                  <details className="mt-1">
                    <summary className="cursor-pointer text-amber-800 dark:text-amber-200 hover:underline">
                      Ver ejemplos ({notice.samples.length})
                    </summary>
                    <ul className="mt-1 space-y-0.5 pl-1">
                      {notice.samples.map((s) => (
                        <li key={s} className="font-mono text-[11px]">{s}</li>
                      ))}
                    </ul>
                  </details>
                )}
              </div>
            </div>
          </div>
        )}
        {avgAge !== undefined && (
          <div className="mb-3 rounded-md border border-primary/30 bg-primary/10 p-3 text-xs">
            <div className="flex items-center gap-2">
              <Info className="h-4 w-4 text-primary shrink-0" />
              <div>
                <span className="font-semibold">Edad media: {avgAge} años</span>
                <p className="text-muted-foreground">Media de edad de los clientes contabilizados en el periodo.</p>
              </div>
            </div>
          </div>
        )}
        {metric === "porEntrenador" && (
          <div className="mb-3 space-y-1.5">
            <div className="text-xs text-muted-foreground">
              {matrix?.trainerGroups ? "" : "Selecciona hasta 3 entrenadores para comparar. Sin selección se muestra el total global."}
            </div>
            <div className="flex flex-wrap gap-2">
              {availableTrainers.map((t) => {
                const active = selectedTrainerIds.includes(t.id);
                const disabled = !active && selectedTrainerIds.length >= 3;
                const color = statsTrainerColors.get(t.id) ?? trainerColor(t.id);
                return (
                  <Button
                    key={t.id}
                    type="button"
                    onClick={() => toggleTrainer(t.id)}
                    disabled={disabled}
                    title={t.nombre}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                      active
                        ? "text-white border-transparent"
                        : "bg-muted text-foreground border-border hover:bg-muted/70",
                      disabled && "opacity-40 cursor-not-allowed hover:bg-muted",
                    )}
                    style={active ? { backgroundColor: color, borderColor: color } : undefined}
                  >
                    <span
                      className="h-2.5 w-2.5 rounded-full border border-white/40"
                      style={{ backgroundColor: color }}
                    />
                    {t.iniciales}
                    <span className="opacity-80 font-normal">· {t.nombre}</span>
                  </Button>
                );
              })}
            </div>
          </div>
        )}
        {matrix ? (
          matrix.kind === "ranking" ? (
            <RankingTable matrix={matrix} />
          ) : (
            <HeatmapTable matrix={matrix} trainerColors={statsTrainerColors} />
          )
        ) : (
        <div className="h-[420px] overflow-x-hidden">
          <div
            className="h-full"
            style={desglose === "franja" || trainerSeries ? undefined : { minWidth: Math.max(rows.length * 48, 240) }}
          >
          {rows.length === 0 ? (
            <div className="h-full flex items-center justify-center text-sm text-muted-foreground">Sin datos para esta combinación.</div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              {isLineChart ? (
                <ComposedChart data={rows} margin={chartMargin}>
                  <CartesianGrid strokeDasharray="3 3" className="stroke-border" />
                  <XAxis dataKey="bucket" {...xAxisProps} />
                  <YAxis tick={{ fontSize: 12 }} domain={[0, (max: number) => Math.ceil((max || 1) * 1.15)]} allowDecimals={false} />
                   {(metric !== "porEntrenador" || !!trainerSeries || !!seriesColors || (desglose === "total" && period !== "mesUnico")) && <RLegend content={renderStatsLegend} />}
                  {!!trainerSeries && <RTooltip contentStyle={{ background: "var(--card)", border: "1px solid var(--border)", fontSize: 12 }} />}
                  {(mediaKeys ?? []).map((mk) => (
                    <Line
                      key={mk}
                      type="linear"
                      dataKey={mk}
                      name={(mediaKeys ?? []).length > 1 ? `Media ${mk.replace("__media__", "")}` : "Media"}
                      stroke={colorForSeries(mk.replace("__media__", ""), seriesKeys.indexOf(mk.replace("__media__", "")))}
                      strokeWidth={1.5}
                      strokeDasharray="5 5"
                      dot={false}
                      activeDot={false}
                      isAnimationActive={false}
                    />
                  ))}
                   {areas && seriesKeys.map((k, i) => (
                     <Area
                       key={`a-${k}`}
                       type="monotone"
                       dataKey={k}
                       fill={colorForSeries(k, i)}
                       fillOpacity={0.1}
                       stroke="none"
                       legendType="none"
                       tooltipType="none"
                       isAnimationActive={false}
                       connectNulls
                     />
                   ))}
                   {seriesKeys.map((k, i) => (
                    <Line
                      key={k}
                      type="monotone"
                      dataKey={k}
                      stroke={colorForSeries(k, i)}
                      strokeWidth={
                        metric === "porEntrenador" && desglose === "total" && period === "historico" && selectedTrainerIds.length === 0
                          ? 0
                          : 2
                      }
                      strokeDasharray={trainerSeries?.[k]?.variant ? ["", "6 4", "2 3", "10 3 2 3"][trainerSeries[k].variant % 4] : undefined}
                      connectNulls
                      dot={{ r: 4, fill: colorForSeries(k, i), stroke: "#ffffff", strokeWidth: 2 }}
                      activeDot={{ r: 6, fill: colorForSeries(k, i), stroke: "#ffffff", strokeWidth: 2 }}
                      isAnimationActive={false}
                    >
                    </Line>
                  ))}
                  {!!mediaKeys?.length && <Customized component={
                    <StatsComparisonLabels seriesKeys={mediaKeys} colors={mediaKeys.map((mk) => colorForSeries(mk.replace("__media__", ""), seriesKeys.indexOf(mk.replace("__media__", ""))))} leftLabels />
                  } />}
                    <Customized component={
                      <StatsComparisonLabels seriesKeys={seriesKeys} colors={seriesKeys.map(colorForSeries)} labelEvery={labelEvery} />
                    } />
                </ComposedChart>
              ) : (
                <ComposedChart data={rowsWithTotal} margin={chartMargin}>
                  <CartesianGrid strokeDasharray="3 3" className="stroke-border" />
                  <XAxis dataKey="bucket" {...xAxisProps} />
                  <YAxis tick={{ fontSize: 12 }} domain={[0, (max: number) => Math.ceil((max || 1) * 1.15)]} allowDecimals={false} />
                  {(metric !== "porEntrenador" || !!trainerSeries || !!seriesColors || (desglose === "total" && period !== "mesUnico")) && <RLegend content={legendContent} />}
                  {barSeries.map((k, i) => (
                    <Bar key={k} dataKey={k} stackId={stackOf(k)} fill={colorForSeries(k, i)} fillOpacity={trainerSeries?.[k]?.variant === 1 ? 0.6 : 1} radius={stackOf(k) && barSeries.slice(i + 1).some((o) => stackOf(o) === stackOf(k)) ? 0 : [4, 4, 0, 0]} isAnimationActive={false}>
                      {barKeys
                        ? rows.map((r, idx) => <Cell key={`c-${idx}`} fill={colorForSeries(nameAtRank(i, idx), i)} />)
                        : turnoBarColors && seriesKeys.length === 1
                        ? rowsWithTotal.map((r, idx) => (
                            <Cell key={`c-${idx}`} fill={TURNO_BAR_COLORS[String((r as { bucket: string }).bucket)] ?? palette[0]} />
                          ))
                        : desglose === "tipoSesion" && seriesKeys.length === 1 &&
                          rowsWithTotal.map((r, idx) => (
                            <Cell key={`c-${idx}`} fill={colorForSeries(String((r as { bucket: string }).bucket), idx)} />
                          ))}
                    </Bar>
                  ))}
                  <Customized component={
                    <StatsComparisonLabels seriesKeys={barSeries} colors={barSeries.map((k, i) => colorForSeries(k, i))} bars cellColors={barCellColors} cellNames={barCellNames} />
                  } />
                  {(!!stackMap || !!trainerSeries) && (
                    barKeys ? (
                      <RTooltip
                        cursor={{ fill: "var(--muted)", opacity: 0.4 }}
                        content={(p: unknown) => <StatsStackTooltip {...(p as { active?: boolean; payload?: Array<{ payload?: SeriesRow }>; label?: unknown })} rows={rows} stackOrder={stackOrder} colorOf={(n) => seriesColorOf.get(n) ?? "var(--color-muted-foreground)"} />}
                      />
                    ) : (
                      <RTooltip
                        cursor={{ fill: "var(--muted)", opacity: 0.4 }}
                        contentStyle={{ background: "var(--card)", border: "1px solid var(--border)", borderRadius: 8, fontSize: 12 }}
                        formatter={(v: unknown, n: unknown) => [String(v), n === "NC" ? "No contabilizada" : String(n)]}
                      />
                    )
                  )}
                </ComposedChart>
              )}
            </ResponsiveContainer>
          )}
          </div>
        </div>
        )}
        {metric === "porEntrenador" && !(selectedTrainers.length === 0 && (seriesColors || trainerSeries || matrix)) && (
          <div className="mt-3 flex flex-wrap items-center gap-3 text-xs">
            {selectedTrainers.length === 0 ? (
              <div className="flex items-center gap-1.5 text-muted-foreground">
                <span className="h-3 w-3 rounded-sm" style={{ backgroundColor: "#94a3b8" }} />
                Total global (sin entrenador seleccionado)
              </div>
            ) : (
              selectedTrainers.map((t) => (
                <div key={t.id} className="flex items-center gap-1.5">
                  <span className="h-3 w-3 rounded-sm" style={{ backgroundColor: statsTrainerColors.get(t.id) ?? trainerColor(t.id) }} />
                  <span className="font-medium">{t.iniciales}</span>
                  <span className="text-muted-foreground">{t.nombre}</span>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function MonthYearPicker({ label, value, onChange, years, monthsForYear }: {
  label: string; value: string; onChange: (v: string) => void;
  years: string[]; monthsForYear: (y: string) => number[];
}) {
  const [y, m] = value.split("-");
  const monthOptions = monthsForYear(y);
  const setMonth = (mm: string) => onChange(`${y}-${mm}`);
  const setYear = (yy: string) => {
    const opts = monthsForYear(yy);
    let mm = m;
    const currentIdx = Number(m) - 1;
    if (!opts.includes(currentIdx)) {
      const last = opts.length ? opts[opts.length - 1] : 0;
      mm = String(last + 1).padStart(2, "0");
    }
    onChange(`${yy}-${mm}`);
  };
  return (
    <div className="flex gap-2 items-end">
      <div className="space-y-1.5">
        <Label>{label}</Label>
        <Select value={m} onValueChange={setMonth}>
          <SelectTrigger className="w-36"><SelectValue /></SelectTrigger>
          <SelectContent>
            {monthOptions.map((i) => <SelectItem key={i} value={String(i + 1).padStart(2, "0")}>{MES_FULL[i]}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-1.5">
        <Label>&nbsp;</Label>
        <Select value={y} onValueChange={setYear}>
          <SelectTrigger className="w-24"><SelectValue /></SelectTrigger>
          <SelectContent>
            {years.map((yy) => <SelectItem key={yy} value={yy}>{yy}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>
    </div>
  );
}

function YearSelect({ label, value, onChange, years }: {
  label: string; value: string; onChange: (v: string) => void; years: string[];
}) {
  return (
    <div className="space-y-1.5">
      <Label>{label}</Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger className="w-24"><SelectValue /></SelectTrigger>
        <SelectContent>
          {years.map((yy) => <SelectItem key={yy} value={yy}>{yy}</SelectItem>)}
        </SelectContent>
      </Select>
    </div>
  );
}

// ============================================================
// Series builder
// ============================================================
type SeriesRow = { bucket: string; [key: string]: string | number };

function buildSeriesRaw(args: {
  sessions: Session[]; events: ClientEvent[]; metric: Metric; desglose: Desglose; period: PeriodMode;
  monthA: string; compareMonths: string[];
  trainerMap: Map<string, Trainer>;
  horario: HorarioBase; specialsMap: Map<string, SpecialDay>;
  clientTipoMap: Map<string, BonoTipo>;
  clientPricePerSessionMap: Map<string, number>;
  groupClientsMap: Map<string, string[]>;
  clientSexoMap?: Map<string, string>;
  clientNacMap?: Map<string, string>;
  clientNombreMap?: Map<string, string>;
  selectedTrainerIds?: string[];
  catalogoTipos?: string[];
  servicioNombres?: Map<string, string>;
  splitModalidad?: boolean;
  modalidadesByServicio?: Map<string, string[]>;

}): {
  rows: SeriesRow[]; seriesKeys: string[]; isLineChart: boolean; turnoBarColors?: boolean;
  unclassified?: UnclassifiedInfo;
  notice?: { title: string; items: string[]; samples?: string[] };
  stackMap?: Record<string, string>;
  barKeys?: string[];
  barStackMap?: Record<string, string>;
  stackOrder?: string[][];
  seriesColors?: Record<string, string>;
  areas?: boolean;
  mediaKeys?: string[];
  labelEvery?: number;
  matrix?: MatrixData;
  avgAge?: number;
  trainerSeries?: Record<string, { trainerId: string; variant: number }>;
} {
  const { sessions, events, metric, desglose, period, monthA, compareMonths, trainerMap, horario, specialsMap, clientTipoMap, clientPricePerSessionMap, groupClientsMap, clientSexoMap = new Map<string, string>(), clientNacMap = new Map<string, string>(), clientNombreMap = new Map<string, string>(), selectedTrainerIds = [], catalogoTipos = [], servicioNombres, splitModalidad = false, modalidadesByServicio = new Map<string, string[]>() } = args;
  const knownTipos = Array.from(new Set<string>(catalogoTipos));
  const labelTipo = (t: string) => servicioNombres?.get(t) ?? t;
  // Servicio de la sesión (o el del bono activo del cliente).
  const tipoOf = (s: Session): string | null => {
    if (s.servicio_slug) return s.servicio_slug;
    if (s.client_id) return clientTipoMap.get(s.client_id) ?? null;
    return null;
  };

  // Lista cronológica de meses según el modo de periodo.
  const parseYmTop = (ym: string) => { const [y, m] = ym.split("-").map(Number); return { y, m: m - 1 }; };
  const monthLblTop = (y: number, m: number) => `${MES_LABEL[m]} ${y}`;
  const collectMonthList = (source: "sessions" | "events" | "both"): { y: number; m: number; key: string }[] => {
    if (period === "mesUnico") {
      const { y, m } = parseYmTop(monthA);
      return [{ y, m, key: monthLblTop(y, m) }];
    }
    if (period === "comparar") {
      const seen = new Set<string>();
      return [...compareMonths]
        .filter((mm) => { if (seen.has(mm)) return false; seen.add(mm); return true; })
        .sort()
        .map((mm) => { const { y, m } = parseYmTop(mm); return { y, m, key: monthLblTop(y, m) }; });
    }
    // historico: rango desde el mes más antiguo con datos hasta el mes actual
    const all: string[] = [];
    if (source !== "events") for (const s of sessions) if (s.fecha) all.push(s.fecha);
    if (source !== "sessions") for (const e of events) if (e.fecha) all.push(e.fecha);
    all.sort();
    const now = new Date();
    const start = all[0] ? new Date(all[0] + "T00:00:00") : new Date(now.getFullYear(), now.getMonth(), 1);
    const out: { y: number; m: number; key: string }[] = [];
    const cur = new Date(start.getFullYear(), start.getMonth(), 1);
    const endD = new Date(now.getFullYear(), now.getMonth(), 1);
    while (cur.getTime() <= endD.getTime()) {
      out.push({ y: cur.getFullYear(), m: cur.getMonth(), key: monthLblTop(cur.getFullYear(), cur.getMonth()) });
      cur.setMonth(cur.getMonth() + 1);
    }
    return out;
  };

  // -------- Altas / Bajas metric (bucketed by month, independent of desglose) --------
  if (metric === "altasBajas") {
    const buckets = collectMonthList("events");
    const rows: SeriesRow[] = buckets.map(({ key, y, m }) => {
      const s = ymd(monthStart(y, m));
      const e = ymd(monthEnd(y, m));
      const altas = events.filter((ev) => ev.tipo === "alta" && ev.fecha >= s && ev.fecha <= e).length;
      const bajas = events.filter((ev) => ev.tipo === "baja" && ev.fecha >= s && ev.fecha <= e).length;
      return { bucket: key, Altas: altas, Bajas: bajas };
    });
    return { rows, seriesKeys: ["Altas", "Bajas"], isLineChart: period === "historico" };
  }

  // -------- Clientes por sexo (clientes distintos con sesiones en el mes) --------
  // «Sin especificar» no es una categoría: los clientes sin sexo indicado no
  // se cuentan en ninguna barra (aviso aparte, igual que en «Clientes por edad»).
  if (metric === "sexo") {
    const buckets = collectMonthList("sessions");
    const sinSexo = new Set<string>();
    const rows: SeriesRow[] = buckets.map(({ key, y, m }) => {
      const ini = ymd(monthStart(y, m));
      const fin = ymd(monthEnd(y, m));
      const ids = new Set<string>();
      for (const s of sessions) {
        if (s.fecha < ini || s.fecha > fin) continue;
        if (!countsAsTraining(s)) continue;
        if (s.client_id) ids.add(s.client_id);
        else if (s.group_id) for (const cid of groupClientsMap.get(s.group_id) ?? []) ids.add(cid);
      }
      const cuenta = contarPorSexo(ids, (id) => clientSexoMap.get(id));
      for (const id of cuenta.sinSexo) sinSexo.add(id);
      return { bucket: key, Hombres: cuenta.hombres, Mujeres: cuenta.mujeres };
    });
    const notice = sinSexo.size > 0
      ? {
          title: `${sinSexo.size} ${sinSexo.size === 1 ? "cliente sin sexo" : "clientes sin sexo"}`,
          items: ["No se incluyen en ninguna barra. Indícalo en la ficha del cliente."],
          samples: Array.from(sinSexo).slice(0, 20).map((id) => clientNombreMap.get(id) ?? id),
        }
      : undefined;
    return {
      rows,
      seriesKeys: ["Hombres", "Mujeres"],
      isLineChart: period === "historico",
      notice,
    };
  }

  // -------- Clientes por edad (tramos, según fecha de nacimiento) --------
  if (metric === "edad") {
    const tramos = ["<18", "18-29", "30-39", "40-49", "50-59", "60+"];
    const tramoDe = (edad: number): string => {
      if (edad < 18) return "<18";
      if (edad < 30) return "18-29";
      if (edad < 40) return "30-39";
      if (edad < 50) return "40-49";
      if (edad < 60) return "50-59";
      return "60+";
    };
    const buckets = collectMonthList("sessions");
    const sinFecha = new Set<string>();
    // Edad media de todos los clientes contabilizados en el periodo mostrado
    const lastFinD = buckets.length > 0 ? monthEnd(buckets[buckets.length - 1].y, buckets[buckets.length - 1].m) : new Date();
    const firstIni = buckets.length > 0 ? ymd(monthStart(buckets[0].y, buckets[0].m)) : "";
    const lastFin = ymd(lastFinD);
    const allIds = new Set<string>();
    for (const s of sessions) {
      if (firstIni && (s.fecha < firstIni || s.fecha > lastFin)) continue;
      if (!countsAsTraining(s)) continue;
      if (s.client_id) allIds.add(s.client_id);
      else if (s.group_id) for (const cid of groupClientsMap.get(s.group_id) ?? []) allIds.add(cid);
    }
    let totalAge = 0;
    let countAge = 0;
    for (const id of allIds) {
      const nac = clientNacMap.get(id) ?? "";
      if (!nac) { sinFecha.add(id); continue; }
      const [ny, nm, nd] = nac.split("-").map(Number);
      if (!ny) { sinFecha.add(id); continue; }
      let edad = lastFinD.getFullYear() - ny;
      const cumpleEsteAnio = new Date(lastFinD.getFullYear(), (nm || 1) - 1, nd || 1);
      if (cumpleEsteAnio > lastFinD) edad -= 1;
      if (edad < 0 || edad > 120) { sinFecha.add(id); continue; }
      totalAge += edad;
      countAge++;
    }
    const avgAge = countAge > 0 ? Math.round(totalAge / countAge) : undefined;
    const rows: SeriesRow[] = buckets.map(({ key, y, m }) => {
      const ini = ymd(monthStart(y, m));
      const finD = monthEnd(y, m);
      const fin = ymd(finD);
      const ids = new Set<string>();
      for (const s of sessions) {
        if (s.fecha < ini || s.fecha > fin) continue;
        if (!countsAsTraining(s)) continue;
        if (s.client_id) ids.add(s.client_id);
        else if (s.group_id) for (const cid of groupClientsMap.get(s.group_id) ?? []) ids.add(cid);
      }
      const row: SeriesRow = { bucket: key };
      for (const t of tramos) row[t] = 0;
      for (const id of ids) {
        const nac = clientNacMap.get(id) ?? "";
        if (!nac) { sinFecha.add(id); continue; }
        const [ny, nm, nd] = nac.split("-").map(Number);
        if (!ny) { sinFecha.add(id); continue; }
        let edad = finD.getFullYear() - ny;
        const cumpleEsteAnio = new Date(finD.getFullYear(), (nm || 1) - 1, nd || 1);
        if (cumpleEsteAnio > finD) edad -= 1;
        if (edad < 0 || edad > 120) { sinFecha.add(id); continue; }
        const t = tramoDe(edad);
        row[t] = (row[t] as number) + 1;
      }
      return row;
    });
    const notice = sinFecha.size > 0
      ? {
          title: `${sinFecha.size} ${sinFecha.size === 1 ? "cliente sin fecha de nacimiento" : "clientes sin fecha de nacimiento"}`,
          items: ["No se incluyen en ningún tramo de edad. Añade su fecha de nacimiento en la ficha del cliente."],
          samples: Array.from(sinFecha).slice(0, 20).map((id) => clientNombreMap.get(id) ?? id),
        }
      : undefined;
    return { rows, seriesKeys: tramos, isLineChart: period === "historico", notice, avgAge };
  }

  // -------- Facturación estimada (por turno, día de la semana o total) --------
  // Precio por sesión derivado del bono real del cliente:
  //   • Individual / Pareja / Grupal / Prueba → precio del bono / sesiones incluidas.
  //   • Gympass (EP/GR) y ClassPass → precios configurados en Configuración.
  // Para sesiones grupales sin cliente asignado se suman los precios por sesión
  // de todos los miembros del grupo.
  if (metric === "facturacion") {
    const monthsFact = collectMonthList("sessions");
    const inRange = (s: Session, y: number, m: number) =>
      s.fecha >= ymd(monthStart(y, m)) && s.fecha <= ymd(monthEnd(y, m));
    const periodsFact = monthsFact.map(({ y, m, key }) => ({
      key, y, m, filter: (s: Session) => inRange(s, y, m),
    }));
    const amountOf = (s: Session): number => {
      if (!countsAsTraining(s)) return 0;
      if (s.client_id) return clientPricePerSessionMap.get(s.client_id) ?? 0;
      if (s.group_id) {
        const members = groupClientsMap.get(s.group_id) ?? [];
        let total = 0;
        for (const cid of members) total += clientPricePerSessionMap.get(cid) ?? 0;
        return total;
      }
      return 0;
    };
    const DOW_KEYS = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"] as const;
    // Devuelve el índice 0..5 (Lun..Sáb) o -1 si es domingo (se omite).
    const dowIdx = (s: Session) => {
      const d = new Date(s.fecha + "T00:00:00").getDay(); // 0=Dom
      return d === 0 ? -1 : d - 1;
    };
    if (period === "mesUnico") {
      const p = periodsFact[0];
      if (!p) return { rows: [], seriesKeys: [], isLineChart: false };
      const filtered = sessions.filter(p.filter);
      if (desglose === "total") {
        let total = 0;
        for (const s of filtered) total += amountOf(s);
        return { rows: [{ bucket: "Total", [p.key]: Math.round(total) }], seriesKeys: [p.key], isLineChart: false };
      }
      if (desglose === "dow") {
        const acc = new Array(6).fill(0) as number[];
        for (const s of filtered) {
          const i = dowIdx(s);
          if (i < 0) continue;
          acc[i] += amountOf(s);
        }
        const rows: SeriesRow[] = DOW_KEYS.map((k, i) => ({ bucket: k, [p.key]: Math.round(acc[i]) }));
        return { rows, seriesKeys: [p.key], isLineChart: false };
      }
      // turno
      let am = 0, pm = 0;
      for (const s of filtered) {
        const amt = amountOf(s);
        if (amt === 0) continue;
        if (hourOf(s.hora_inicio) < 14) am += amt; else pm += amt;
      }
      const rows: SeriesRow[] = [
        { bucket: "Mañana", [p.key]: Math.round(am) },
        { bucket: "Tarde", [p.key]: Math.round(pm) },
        { bucket: "Total", [p.key]: Math.round(am + pm) },
      ];
      return { rows, seriesKeys: [p.key], isLineChart: false, turnoBarColors: true };
    }
    // comparar / historico: X = meses; series según desglose
    const rows: SeriesRow[] = [];
    for (const p of periodsFact) {
      const filtered = sessions.filter(p.filter);
      const row: SeriesRow = { bucket: p.key };
      if (desglose === "turno") {
        let am = 0, pm = 0;
        for (const s of filtered) {
          const amt = amountOf(s);
          if (amt === 0) continue;
          if (hourOf(s.hora_inicio) < 14) am += amt; else pm += amt;
        }
        row["Mañana"] = Math.round(am);
        row["Tarde"] = Math.round(pm);
      } else if (desglose === "dow") {
        const acc = new Array(6).fill(0) as number[];
        for (const s of filtered) {
          const i = dowIdx(s);
          if (i < 0) continue;
          acc[i] += amountOf(s);
        }
        for (let i = 0; i < 6; i++) row[DOW_KEYS[i]] = Math.round(acc[i]);
      } else {
        let total = 0;
        for (const s of filtered) total += amountOf(s);
        row["Total"] = Math.round(total);
      }
      rows.push(row);
    }
    const seriesKeys =
      desglose === "turno" ? ["Mañana", "Tarde"] :
      desglose === "dow" ? [...DOW_KEYS] :
      ["Total"];
    if (period === "comparar" && desglose === "dow") {
      // X = días de la semana; una línea por mes.
      const monthKeys = rows.map((r) => String(r.bucket));
      const rowsD: SeriesRow[] = DOW_KEYS.map((d) => {
        const row: SeriesRow = { bucket: d };
        for (const r of rows) row[String(r.bucket)] = Number(r[d] ?? 0);
        return row;
      });
      return { rows: rowsD, seriesKeys: monthKeys, isLineChart: true, areas: true, mediaKeys: attachMedia(rowsD, monthKeys, 0) };
    }
    if (period === "comparar" && desglose === "turno") {
      return { rows, seriesKeys, isLineChart: true, areas: true, mediaKeys: attachMedia(rows, seriesKeys, 0) };
    }
    if (period === "historico") {
      if (desglose === "dow") {
        return { rows, seriesKeys, isLineChart: false, matrix: buildHeatmap(rows, seriesKeys, "€") };
      }
      return {
        rows, seriesKeys, isLineChart: true, areas: true,
        mediaKeys: attachMedia(rows, seriesKeys, 0),
        labelEvery: desglose === "turno" ? 3 : 1,
      };
    }
    return { rows, seriesKeys, isLineChart: false };
  }

  // Determine periods (label + filter fn)
  const periods: { key: string; filter: (s: Session) => boolean; days: number }[] = [];
  const inMonth = (s: Session, y: number, m: number) => {
    const start = ymd(monthStart(y, m));
    const end = ymd(monthEnd(y, m));
    return s.fecha >= start && s.fecha <= end;
  };
  const monthsForPeriods = collectMonthList("sessions");
  for (const { y, m, key } of monthsForPeriods) {
    periods.push({ key, filter: (s: Session) => inMonth(s, y, m), days: daysInMonth(y, m) });
  }

  if (metric === "porEntrenador" && desglose === "turno" && period === "historico") {
    const history = trainerShiftHistory(sessions.filter(countsAsTraining), [...trainerMap.values()],
      monthsForPeriods.map(({ y, m, key }) => ({ month: `${y}-${String(m + 1).padStart(2, "0")}`, label: key })), selectedTrainerIds);
    return {
      rows: history.rows, seriesKeys: history.colLabels, isLineChart: false,
      matrix: { kind: "heatmap", rowLabels: history.rowLabels, colLabels: history.colLabels, values: history.values,
        trainerGroups: history.groups.map((g) => ({ trainerId: g.trainerId, name: g.name })) },
    };
  }

  // Sesiones por entrenador · mes actual (sin desglosar / turno) y comparar · turno:
  // una serie por entrenador (todos con sesiones, o solo los seleccionados).
  // Sin desglosar → barras normales; turno → barras apiladas de mañana y tarde.
  if (
    metric === "porEntrenador" &&
    ((period === "mesUnico" && (desglose === "total" || desglose === "turno" || desglose === "dow")) ||
      (period === "comparar" && desglose === "turno"))
  ) {
    const counted = sessions.filter((s) => countsAsTraining(s) && !!s.trainer_id && periods.some((p) => p.filter(s)));
    const baseIds = selectedTrainerIds.length ? selectedTrainerIds : Array.from(trainerMap.keys());
    const totals = new Map<string, number>();
    for (const s of counted) totals.set(s.trainer_id!, (totals.get(s.trainer_id!) ?? 0) + 1);
    const ids = baseIds
      .filter((id) => trainerMap.has(id) && ((totals.get(id) ?? 0) > 0 || selectedTrainerIds.includes(id)))
      .sort((a, b) => (totals.get(b) ?? 0) - (totals.get(a) ?? 0));
    const ini = (id: string) => trainerMap.get(id)?.iniciales ?? "—";
    const buckets: { bucket: string; match: (s: Session) => boolean }[] = [];
    for (const p of periods) {
      if (desglose === "total") buckets.push({ bucket: p.key, match: p.filter });
      else if (desglose === "dow") {
        (["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"] as const).forEach((d, i) => {
          buckets.push({ bucket: d, match: (s) => p.filter(s) && (new Date(s.fecha + "T00:00:00").getDay() + 6) % 7 === i });
        });
      }
      else for (const turno of ["Mañana", "Tarde"] as const) {
        buckets.push({
          bucket: period === "comparar" ? `${p.key} · ${turno}` : turno,
          match: (s) => p.filter(s) && (hourOf(s.hora_inicio) < 14) === (turno === "Mañana"),
        });
      }
    }
    const rowsAll: SeriesRow[] = buckets.map(({ bucket, match }) => {
      const row: SeriesRow = { bucket };
      for (const id of ids) row[ini(id)] = counted.filter((s) => s.trainer_id === id && match(s)).length;
      return row;
    });
    const keysE = ids.map(ini);
    const rowsE = rowsAll.filter((r) => r.bucket !== "Dom" || keysE.some((k) => Number(r[k]) > 0));
    return {
      rows: rowsE,
      seriesKeys: keysE,
      isLineChart: false,
      stackMap: desglose !== "total" ? Object.fromEntries(keysE.map((k) => [k, "ent"])) : undefined,
      seriesColors: Object.fromEntries(ids.map((id) => [ini(id), trainerColor(id)])),
    };
  }

  if (metric === "porEntrenador" && period === "comparar" && (desglose === "turno" || desglose === "dow")) {
    const selected = selectedTrainerIds.flatMap((id) => {
      const trainer = trainerMap.get(id);
      return trainer ? [{ id, nombre: trainer.nombre }] : [];
    });
    const comparison = trainerMonthComparison(sessions.filter(countsAsTraining), selected,
      monthsForPeriods.map(({ y, m, key }) => ({ month: `${y}-${String(m + 1).padStart(2, "0")}`, label: key })), desglose);
    if (desglose === "dow") {
      // Comparar meses · día de la semana: tabla como en histórico (fila = entrenador · mes).
      const days = comparison.rows.map((r) => String(r.bucket));
      const tRows: SeriesRow[] = comparison.series.map((s) => {
        const row: SeriesRow = { bucket: s.key };
        for (const r of comparison.rows) row[String(r.bucket)] = Number(r[s.key] ?? 0);
        return row;
      });
      return { rows: tRows, seriesKeys: days, isLineChart: false, matrix: buildHeatmap(tRows, days, "") };
    }
    return {
      rows: comparison.rows,
      seriesKeys: comparison.series.map((s) => s.key),
      trainerSeries: Object.fromEntries(comparison.series.map((s) => [s.key, { trainerId: s.trainerId, variant: s.variant }])),
      isLineChart: false,
    };
  }

  // ---------------------------------------------------------------
  // Casos especiales de comparación por meses
  // ---------------------------------------------------------------
  const MONTH_PALETTE = ["#0EA5E9", "#F97316", "#22C55E", "#A855F7", "#EF4444", "#EAB308", "#14B8A6", "#EC4899", "#6366F1", "#84CC16", "#F43F5E", "#06B6D4"];
  const MONTH_PALETTE_NC = ["#075985", "#9A3412", "#166534", "#6B21A8", "#991B1B", "#854D0E", "#115E59", "#9D174D", "#3730A3", "#3F6212", "#9F1239", "#155E75"];

  // Cancelaciones · comparar meses
  if (metric === "cancelaciones" && period === "comparar") {
    const isCanc = (s: Session) => s.estado === "cancelada";
    if (desglose === "total") {
      // X = meses. Cada barra apila: cancelaciones contabilizadas + NC.
      const rowsC: SeriesRow[] = periods.map((p) => {
        const list = sessions.filter((s) => p.filter(s) && isCanc(s));
        return {
          bucket: p.key,
          Cancelada: list.filter((s) => !s.no_contabilizar).length,
          NC: list.filter((s) => !!s.no_contabilizar).length,
        };
      });
      return {
        rows: rowsC,
        seriesKeys: ["Cancelada", "NC"],
        isLineChart: false,
        stackMap: { Cancelada: "canc", NC: "canc" },
        seriesColors: { Cancelada: MONTH_PALETTE[0], NC: MONTH_PALETTE[1] },
      };
    }
    if (desglose === "turno" && false) {
      // X = Mañana / Tarde. Una barra apilada (Cancelada + NC) por cada mes.
      const keys: string[] = [];
      const stackMap: Record<string, string> = {};
      const seriesColors: Record<string, string> = {};
      periods.forEach((p, i) => {
        const kc = `${p.key} · Cancelada`;
        const kn = `${p.key} · NC`;
        keys.push(kc, kn);
        stackMap[kc] = p.key;
        stackMap[kn] = p.key;
        seriesColors[kc] = MONTH_PALETTE[i % MONTH_PALETTE.length];
        seriesColors[kn] = MONTH_PALETTE_NC[i % MONTH_PALETTE_NC.length];
      });
      const rowsC: SeriesRow[] = (["Mañana", "Tarde"] as const).map((turno) => {
        const row: SeriesRow = { bucket: turno };
        for (const p of periods) {
          const list = sessions.filter(
            (s) => p.filter(s) && isCanc(s) &&
              ((hourOf(s.hora_inicio) < 14) === (turno === "Mañana")),
          );
          row[`${p.key} · Cancelada`] = list.filter((s) => !s.no_contabilizar).length;
          row[`${p.key} · NC`] = list.filter((s) => !!s.no_contabilizar).length;
        }
        return row;
      });
      return { rows: rowsC, seriesKeys: keys, isLineChart: false, stackMap, seriesColors };
    }
    if (desglose === "dow") {
      // X = días de la semana. Sólo totales (NC incluidas), una barra por mes.
      const DOWS = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];
      const idxLbl = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];
      const seriesColors: Record<string, string> = {};
      periods.forEach((p, i) => { seriesColors[p.key] = MONTH_PALETTE[i % MONTH_PALETTE.length]; });
      const rowsC: SeriesRow[] = DOWS.map((d) => {
        const row: SeriesRow = { bucket: d };
        for (const p of periods) {
          row[p.key] = sessions.filter(
            (s) => p.filter(s) && isCanc(s) &&
              idxLbl[new Date(s.fecha + "T00:00:00").getDay()] === d,
          ).length;
        }
        return row;
      });
      const keysD = periods.map((p) => p.key);
      return {
        rows: rowsC,
        seriesKeys: keysD,
        isLineChart: true,
        areas: true,
        mediaKeys: attachMedia(rowsC, keysD, 0),
        seriesColors,
      };
    }
  }

  // Sesiones por entrenador · sin desglosar · comparar / histórico
  if (metric === "porEntrenador" && desglose === "total" && period !== "mesUnico") {
    const ids = selectedTrainerIds.length
      ? selectedTrainerIds
      : Array.from(trainerMap.keys());
    const initialsOf = (id: string) => trainerMap.get(id)?.iniciales ?? "—";
    const countFor = (id: string, p: { filter: (s: Session) => boolean }) =>
      sessions.filter((s) => p.filter(s) && countsAsTraining(s) && s.trainer_id === id).length;
    // comparar e histórico → barras apiladas: X = meses, una serie por entrenador.
    const totalsById = new Map<string, number>();
    for (const id of ids) {
      let t = 0;
      for (const p of periods) t += countFor(id, p);
      totalsById.set(id, t);
    }
    const orderedIds = [...ids]
      .filter((id) => (totalsById.get(id) ?? 0) > 0 || selectedTrainerIds.includes(id))
      .sort((a, b) => (totalsById.get(b) ?? 0) - (totalsById.get(a) ?? 0));
    const finalIds = orderedIds.length ? orderedIds : ids;
    const rowsT: SeriesRow[] = periods.map((p) => {
      const row: SeriesRow = { bucket: p.key };
      for (const id of finalIds) row[initialsOf(id)] = countFor(id, p);
      return row;
    });
    return {
      rows: rowsT,
      seriesKeys: finalIds.map(initialsOf),
      isLineChart: false,
      stackMap: Object.fromEntries(finalIds.map((id) => [initialsOf(id), "ent"])),
      seriesColors: Object.fromEntries(finalIds.map((id) => [initialsOf(id), trainerColor(id)])),
    };
  }

  // Cancelaciones · sin desglosar · histórico → dos líneas (Canceladas y NC)
  if (metric === "cancelaciones" && period === "historico" && desglose === "total") {
    const rowsC: SeriesRow[] = periods.map((p) => {
      const list = sessions.filter((s) => p.filter(s) && s.estado === "cancelada");
      return {
        bucket: p.key,
        Cancelada: list.filter((s) => !s.no_contabilizar).length,
        NC: list.filter((s) => !!s.no_contabilizar).length,
      };
    });
    return {
      rows: rowsC,
      seriesKeys: ["Cancelada", "NC"],
      isLineChart: true,
      areas: true,
      mediaKeys: attachMedia(rowsC, ["Cancelada", "NC"], 0),
      seriesColors: { Cancelada: MONTH_PALETTE[0], NC: MONTH_PALETTE[1] },
    };
  }

  // Buckets
  const bucketKeys: string[] = (() => {
    if (desglose === "franja") return HOURS.map((h) => `${String(h).padStart(2, "0")}:00`);
    if (desglose === "turno") return ["Mañana", "Tarde"];
    if (desglose === "dow") return ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];
    if (desglose === "total") return ["Total"];
    if (splitModalidad) {
      const out: string[] = [];
      for (const t of knownTipos) {
        const mods = modalidadesByServicio.get(t) ?? [];
        if (!mods.length) { out.push(labelTipo(t)); continue; }
        for (const m of mods) out.push(`${labelTipo(t)} · ${m}`);
        out.push(`${labelTipo(t)} · Sin modalidad`);
      }
      return out;
    }
    return knownTipos.map((t) => labelTipo(t));
  })();

  const bucketOf = (s: Session): string | null => {
    if (desglose === "total") return "Total";
    if (desglose === "franja") {
      const h = hourOf(s.hora_inicio);
      if (h < HORA_MIN || h > HORA_MAX) return null;
      return `${String(h).padStart(2, "0")}:00`;
    }
    if (desglose === "turno") return hourOf(s.hora_inicio) < 14 ? "Mañana" : "Tarde";
    if (desglose === "dow") {
      const d = new Date(s.fecha + "T00:00:00");
      const idx = d.getDay(); // 0=Dom
      return ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"][idx];
    }
    // tipoSesion → servicio de la sesión
    const t = tipoOf(s);
    if (!t) return null;
    if (!knownTipos.includes(t)) return null;
    const label = labelTipo(t);
    if (!splitModalidad) return label;
    const mods = modalidadesByServicio.get(t) ?? [];
    if (!mods.length) return label;
    const m = (s as { modalidad?: string | null }).modalidad;
    return `${label} · ${m && mods.includes(m) ? m : "Sin modalidad"}`;
  };


  // For metric = porEntrenador we produce multiple series per period.
  // For simplicity when comparing periods too, we combine: seriesKey = `${periodKey} · ${breakdownKey}` if periods > 1.
  const isMultiSeries = metric === "porEntrenador";

  // Sesiones por entrenador · histórico · con desglose y entrenadores
  // seleccionados → comparar entrenadores entre sí: X = desglose, series = entrenadores.
  if (
    metric === "porEntrenador" &&
    period === "historico" &&
    desglose !== "total" &&
    selectedTrainerIds.length > 0
  ) {
    const initialsOf2 = (id: string) => trainerMap.get(id)?.iniciales ?? "—";
    const inRange = sessions.filter((s) => periods.some((p) => p.filter(s)) && countsAsTraining(s));
    const rowsE: SeriesRow[] = bucketKeys.map((b) => {
      const row: SeriesRow = { bucket: b };
      for (const id of selectedTrainerIds) {
        row[initialsOf2(id)] = inRange.filter((s) => s.trainer_id === id && bucketOf(s) === b).length;
      }
      return row;
    });
    const keysE = selectedTrainerIds.map(initialsOf2);
    const nzE = rowsE.filter((r) => keysE.some((k) => Number(r[k]) !== 0));
    return {
      rows: nzE.length ? nzE : rowsE,
      seriesKeys: keysE,
      isLineChart: false,
      seriesColors: Object.fromEntries(selectedTrainerIds.map((id) => [initialsOf2(id), trainerColor(id)])),
    };
  }

  const seriesKeysSet = new Set<string>();
  const acc = new Map<string, Map<string, number>>(); // bucket -> series -> value
  const capacityByBucketPeriod = new Map<string, number>(); // for ocupacion: bucket|period -> capacity

  const trackUnclassified = metric === "sesiones" && desglose === "tipoSesion";
  const unclassified: UnclassifiedInfo = {
    count: 0,
    reasons: { sinCliente: 0, tipoPrueba: 0, otro: 0 },
    samples: [],
  };

  function addTo(bucket: string, series: string, val: number) {
    seriesKeysSet.add(series);
    if (!acc.has(bucket)) acc.set(bucket, new Map());
    const m = acc.get(bucket)!;
    m.set(series, (m.get(series) ?? 0) + val);
  }

  for (const p of periods) {
    const periodSessions = sessions.filter(p.filter);

    // Compute capacity per bucket for the period (for ocupacion metric).
    // Capacity is measured in "espacios·minuto" = openMinutes × SLOTS,
    // usando el horario real del centro (días festivos y horarios especiales).
    if (metric === "ocupacion") {
      const [py, pm] = periodMonthOfPeriod(p, monthA);
      const isMananaTurno = p.key.startsWith("Mañana ·");
      const isTardeTurno = p.key.startsWith("Tarde ·");
      const capByBucket = new Map<string, number>();
      const addCap = (b: string, min: number) => capByBucket.set(b, (capByBucket.get(b) ?? 0) + min * SLOTS);
      // El mes en curso no se extrapola: sólo cuentan los días transcurridos.
      const todayD = new Date();
      const isCurrentMonth = py === todayD.getFullYear() && pm === todayD.getMonth();
      const capEnd = isCurrentMonth
        ? new Date(todayD.getFullYear(), todayD.getMonth(), todayD.getDate())
        : monthEnd(py, pm);
      for (const d of eachDate(monthStart(py, pm), capEnd)) {
        const dayOpen = openMinutesOfDay(d, horario, specialsMap);
        if (dayOpen === 0) continue;
        if (desglose === "franja") {
          for (const b of bucketKeys) {
            const h = Number(b.slice(0, 2));
            if (isMananaTurno && h >= 14) continue;
            if (isTardeTurno && h < 14) continue;
            addCap(b, openMinutesInHour(d, h, horario, specialsMap));
          }
        } else if (desglose === "turno") {
          let am = 0, pmMin = 0;
          for (let h = 0; h < 24; h++) {
            const om = openMinutesInHour(d, h, horario, specialsMap);
            if (h < 14) am += om; else pmMin += om;
          }
          if (!isTardeTurno) addCap("Mañana", am);
          if (!isMananaTurno) addCap("Tarde", pmMin);
        } else if (desglose === "dow") {
          const dowLabel = ["Dom","Lun","Mar","Mié","Jue","Vie","Sáb"][d.getDay()];
          let usable = dayOpen;
          if (isMananaTurno || isTardeTurno) {
            usable = 0;
            for (let h = 0; h < 24; h++) {
              const om = openMinutesInHour(d, h, horario, specialsMap);
              if (isMananaTurno && h < 14) usable += om;
              if (isTardeTurno && h >= 14) usable += om;
            }
          }
          addCap(dowLabel, usable);
        } else if (desglose === "tipoSesion") {
          let usable = dayOpen;
          if (isMananaTurno || isTardeTurno) {
            usable = 0;
            for (let h = 0; h < 24; h++) {
              const om = openMinutesInHour(d, h, horario, specialsMap);
              if (isMananaTurno && h < 14) usable += om;
              if (isTardeTurno && h >= 14) usable += om;
            }
          }
          for (const b of bucketKeys) addCap(b, usable);
        } else if (desglose === "total") {
          let usable = dayOpen;
          if (isMananaTurno || isTardeTurno) {
            usable = 0;
            for (let h = 0; h < 24; h++) {
              const om = openMinutesInHour(d, h, horario, specialsMap);
              if (isMananaTurno && h < 14) usable += om;
              if (isTardeTurno && h >= 14) usable += om;
            }
          }
          addCap("Total", usable);
        }
      }
      for (const [b, cap] of capByBucket) capacityByBucketPeriod.set(`${b}||${p.key}`, cap);
    }

    for (const s of periodSessions) {
      const b = bucketOf(s);
      if (!b) {
        if (trackUnclassified && countsAsTraining(s)) {
          unclassified.count += 1;
          let reason: string;
          if (!s.client_id && !s.group_id) {
            unclassified.reasons.sinCliente += 1;
            reason = "Sin cliente ni grupo asignado";
          } else {
            unclassified.reasons.otro += 1;
            reason = "Cliente sin bono activo válido";
          }
          if (unclassified.samples.length < 20) {
            unclassified.samples.push({ id: s.id, fecha: s.fecha, hora: s.hora_inicio, reason });
          }
        }
        continue;
      }

      if (metric === "sesiones") {
        if (!countsInSessionTotal(s)) continue;
        addTo(b, p.key, 1);
      } else if (metric === "cancelaciones") {
        if (s.estado !== "cancelada") continue;
        const key = s.no_contabilizar ? `${p.key} · NC` : `${p.key} · Cancelada`;
        addTo(b, key, 1);
      } else if (metric === "ocupacion") {
        if (!countsAsTraining(s)) continue;
        addTo(b, p.key, durMin(s.hora_inicio, s.hora_fin) * spacesFor(s.tipo));
      } else if (metric === "porEntrenador") {
        if (!countsAsTraining(s)) continue;
        if (selectedTrainerIds.length === 0) {
          // Sin selección → total global neutro en una sola serie "Total".
          const series = periods.length > 1 ? `${p.key} · Total` : "Total";
          addTo(b, series, 1);
        } else {
          if (!s.trainer_id || !selectedTrainerIds.includes(s.trainer_id)) continue;
          const tname = trainerMap.get(s.trainer_id)?.iniciales ?? "—";
          const series = periods.length > 1 ? `${p.key} · ${tname}` : tname;
          addTo(b, series, 1);
        }
      }
    }
  }

  // Occupation by shift also gets a Total bucket: booked minutes over open minutes of both shifts.
  const ocupTurnoTotal = new Map<string, number>();
  if (metric === "ocupacion" && desglose === "turno") {
    for (const s of seriesKeysSet) {
      let v = 0, cap = 0;
      for (const b of ["Mañana", "Tarde"]) {
        v += acc.get(b)?.get(s) ?? 0;
        cap += capacityByBucketPeriod.get(`${b}||${s}`) ?? 0;
      }
      ocupTurnoTotal.set(s, cap > 0 ? Math.round((v / cap) * 1000) / 10 : 0);
    }
  }

  // Convert to percentages for ocupacion
  if (metric === "ocupacion") {
    for (const [b, m] of acc) {
      for (const [s, v] of m) {
        const cap = capacityByBucketPeriod.get(`${b}||${s}`) ?? 0;
        m.set(s, cap > 0 ? Math.round((v / cap) * 1000) / 10 : 0);
      }
    }
  }

  const seriesKeys = Array.from(seriesKeysSet);
  const rows: SeriesRow[] = bucketKeys.map((b) => {
    const row: SeriesRow = { bucket: b };
    for (const k of seriesKeys) row[k] = Number(acc.get(b)?.get(k) ?? 0);
    return row;
  });
  if (ocupTurnoTotal.size) {
    const totalRow: SeriesRow = { bucket: "Total" };
    for (const k of seriesKeys) totalRow[k] = ocupTurnoTotal.get(k) ?? 0;
    rows.push(totalRow);
  }

  // Para comparar/histórico: transponer para que X = meses y series = slots de desglose.
  if (period !== "mesUnico") {
    // Comparar meses con desgloses categóricos ordenados (franja, día de la
    // semana, turno): X = buckets del desglose y cada mes es una serie propia.
    if (
      period === "comparar" &&
      (desglose === "franja" || desglose === "dow" || desglose === "turno" || desglose === "tipoSesion") &&
      metric !== "porEntrenador" &&
      !((metric === "cancelaciones" || metric === "sesiones") && desglose === "turno")
    ) {
      const monthSeries = periods.map((p) => p.key).filter((k) => seriesKeys.includes(k));
      const finalSeriesM = monthSeries.length ? monthSeries : seriesKeys;
      const keepAll = desglose === "franja";
      const rowsM = keepAll
        ? rows
        : (rows.filter((r) => finalSeriesM.some((k) => Number(r[k]) !== 0)).length
            ? rows.filter((r) => finalSeriesM.some((k) => Number(r[k]) !== 0))
            : rows);
      if (metric === "cancelaciones" && desglose === "dow") {
        return {
          rows: rowsM,
          seriesKeys: finalSeriesM,
          isLineChart: true,
          areas: true,
          mediaKeys: attachMedia(rowsM, finalSeriesM, 0),
          unclassified: trackUnclassified ? unclassified : undefined,
        };
      }
      return {
        rows: rowsM,
        seriesKeys: finalSeriesM,
        isLineChart: desglose === "franja" || desglose === "dow",
        mediaKeys: metric === "sesiones" && desglose === "dow" ? attachMedia(rowsM, finalSeriesM, 1) : undefined,
        unclassified: trackUnclassified ? unclassified : undefined,
      };
    }
    const monthOrder = periods.map((p) => p.key);
    const slotOrder = bucketKeys.filter((b) => seriesKeys.some((k) => k === b || k.endsWith(` · ${b}`)) || acc.get(b));
    // Recolectar todas las "series" reales: bucketKeys que aparecen como bucket.
    const usedSlots = bucketKeys.filter((b) => (acc.get(b)?.size ?? 0) > 0);
    const slots = usedSlots.length ? usedSlots : bucketKeys;
    const trows: SeriesRow[] = monthOrder.map((mk) => {
      const row: SeriesRow = { bucket: mk };
      for (const slot of slots) {
        // Serie puede llamarse tal cual mk (caso general) o `${mk} · X` (porTipo/porEntrenador con multiples periodos)
        let val = Number(acc.get(slot)?.get(mk) ?? 0);
        if (!val) {
          // sumar variantes con prefijo del mes
          let sum = 0;
          for (const [k, v] of (acc.get(slot) ?? new Map())) {
            if (typeof k === "string" && k.startsWith(`${mk} · `)) sum += Number(v);
          }
          val = sum;
        }
        row[slot] = val;
      }
      return row;
    });
    // filtrar meses todo cero para evitar ruido en histórico
    const nzT = trows.filter((r) => slots.some((k) => Number(r[k]) !== 0));
    void slotOrder;
    const finalT = nzT.length ? nzT : trows;
    // Histórico de facturación / ocupación: áreas sombreadas, línea de media
    // en "sin desglosar" y etiquetas espaciadas en el desglose por turno.
    if (period === "historico" && metric === "ocupacion" && desglose !== "dow") {
      return {
        rows: finalT,
        seriesKeys: slots,
        isLineChart: true,
        areas: true,
        mediaKeys: attachMedia(finalT, slots, 1),
        labelEvery: desglose === "turno" ? 3 : 1,
        unclassified: trackUnclassified ? unclassified : undefined,
      };
    }
    // Histórico (meses cronológicos consecutivos) → línea con puntos.
    // Comparar meses (selección puntual en paralelo) → barras.
    if (period === "historico") {
      if (desglose === "dow" || desglose === "franja") {
        return {
          rows: finalT,
          seriesKeys: slots,
          isLineChart: false,
          unclassified: trackUnclassified ? unclassified : undefined,
          matrix: buildHeatmap(finalT, slots, metric === "ocupacion" ? "%" : ""),
        };
      }
      if (desglose === "turno" && metric === "porEntrenador") {
        return {
          rows: finalT,
          seriesKeys: slots,
          isLineChart: false,
          unclassified: trackUnclassified ? unclassified : undefined,
          matrix: buildHeatmap(finalT, slots, ""),
        };
      }
      return {
        rows: finalT,
        seriesKeys: slots,
        isLineChart: true,
        areas: true,
        mediaKeys: attachMedia(finalT, slots, 0),
        unclassified: trackUnclassified ? unclassified : undefined,
      };
    }
    // Cancelaciones · turno · comparar meses: mismo formato que el histórico.
    if ((metric === "cancelaciones" || metric === "sesiones") && desglose === "turno") {
      return {
        rows: finalT,
        seriesKeys: slots,
        isLineChart: true,
        areas: true,
        mediaKeys: attachMedia(finalT, slots, 0),
        unclassified: trackUnclassified ? unclassified : undefined,
      };
    }
    return { rows: finalT, seriesKeys: slots, isLineChart: false, unclassified: trackUnclassified ? unclassified : undefined };
  }

  // filter rows with all zero (for tipoSesion when nothing exists)
  const nonZero = rows.filter((r) => seriesKeys.some((k) => Number(r[k]) !== 0));

  // En mesUnico ninguna vista es puramente lineal: franja/dow se dibujan como
  // barras con línea de puntos superpuesta; el resto son barras.
  // Franja horaria: siempre líneas con puntos conectados.
  // Sesiones por entrenador · día de la semana · mes actual: líneas convencionales.
  const isLineChart = desglose === "franja" || (metric === "porEntrenador" && desglose === "dow");
  // Para franja horaria mantenemos TODAS las horas (aunque valgan 0) para que
  // la línea sea continua de izquierda a derecha sin huecos.
  const finalRows = isLineChart ? rows : (nonZero.length ? nonZero : rows);
  const finalSeries = seriesKeys.length ? seriesKeys : ["value"];
  // Cancelaciones · día de la semana · mes actual: mismo formato que el histórico.
  if (metric === "cancelaciones" && desglose === "dow") {
    return {
      rows: finalRows,
      seriesKeys: finalSeries,
      isLineChart: true,
      areas: true,
      mediaKeys: attachMedia(finalRows, finalSeries, 0),
      unclassified: trackUnclassified ? unclassified : undefined,
    };
  }
  return { rows: finalRows, seriesKeys: finalSeries, isLineChart, unclassified: trackUnclassified ? unclassified : undefined };

  // suppress unused
  void isMultiSeries;
}

// Stacked bars always read biggest at the bottom, smallest at the top.
function buildSeries(args: Parameters<typeof buildSeriesRaw>[0]): ReturnType<typeof buildSeriesRaw> {
  return applyStackRank(buildSeriesRaw(args));
}

function periodMonthOfPeriod(_p: { key: string }, monthA: string): [number, number] {
  // Parse from period key: "MMM YYYY"
  const parts = _p.key.split(" ");
  const lastPart = parts[parts.length - 1];
  const monthPart = parts[parts.length - 2];
  const y = Number(lastPart);
  const m = MES_LABEL.indexOf(monthPart);
  if (!isNaN(y) && m >= 0) return [y, m];
  // fallback
  const [ya, ma] = monthA.split("-").map(Number);
  return [ya, ma - 1];
}


// ============================================================
// Matrices (mapa de calor y tabla de ranking)
// ============================================================
type MatrixData = {
  kind: "heatmap" | "ranking";
  rowLabels: string[];
  colLabels: string[];
  values: number[][]; // [fila][columna]
  colColors?: string[];
  trainerGroups?: { trainerId: string; name: string }[];
  unit?: string;
};

const HEAT_COLOR = "#00ADE2";
const DOW_ORDER = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];

// Media constante por serie → campo __media__<serie> en cada fila.
function attachMedia(rows: SeriesRow[], keys: string[], decimals = 0): string[] {
  const out: string[] = [];
  if (!rows.length) return out;
  const f = Math.pow(10, decimals);
  for (const k of keys) {
    const vals = rows.map((r) => Number(r[k]) || 0);
    const avg = Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * f) / f;
    const mk = `__media__${k}`;
    for (const r of rows) r[mk] = avg;
    out.push(mk);
  }
  return out;
}

// rows: una fila por mes (bucket = mes); keys: buckets del desglose.
function buildHeatmap(rows: SeriesRow[], keys: string[], unit: string): MatrixData {
  const isDow = keys.every((k) => DOW_ORDER.includes(k));
  let rowLabels = [...keys];
  if (isDow) {
    rowLabels = DOW_ORDER.filter((d) => keys.includes(d));
    // El domingo sólo se muestra si tiene algún valor.
    rowLabels = rowLabels.filter((d) => d !== "Dom" || rows.some((r) => Number(r[d]) !== 0));
  }
  const colLabels = rows.map((r) => String(r.bucket));
  const values = rowLabels.map((k) => rows.map((r) => Number(r[k]) || 0));
  return { kind: "heatmap", rowLabels, colLabels, values, unit };
}

function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace("#", "");
  const full = h.length === 3 ? h.split("").map((c) => c + c).join("") : h;
  return [
    parseInt(full.slice(0, 2), 16),
    parseInt(full.slice(2, 4), 16),
    parseInt(full.slice(4, 6), 16),
  ];
}

// Interpola de blanco al color indicado según t ∈ [0,1].
function mixWhite(hex: string, t: number): string {
  const [r, g, b] = hexToRgb(hex);
  const k = Math.max(0, Math.min(1, t));
  const mix = (c: number) => Math.round(255 + (c - 255) * k);
  return `rgb(${mix(r)}, ${mix(g)}, ${mix(b)})`;
}

function fmtVal(v: number, unit?: string): string {
  const n = Number.isInteger(v) ? String(v) : String(Math.round(v * 10) / 10);
  return unit ? `${n}${unit === "€" ? " €" : unit}` : n;
}

function useIsNarrow() {
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 640px)");
    const on = () => setNarrow(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return narrow;
}

const TURNO_BAR_COLORS: Record<string, string> = { "Mañana": "var(--primary)", Tarde: "hsl(24 90% 55%)", Total: "#94a3b8" };
const MEDIA_HEAT_COLOR = "#f59e0b";

function HeatmapTable({ matrix, trainerColors }: { matrix: MatrixData; trainerColors?: Map<string, string> }) {
  const flat = matrix.values.flat();
  const max = flat.length ? Math.max(...flat) : 0;
  const min = flat.length ? Math.min(...flat) : 0;
  const scrollRef = useRef<HTMLDivElement>(null);
  const narrow = useIsNarrow();
  // Por defecto se muestran los meses más recientes (a la derecha).
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollLeft = el.scrollWidth;
  }, [matrix.colLabels.length, matrix.rowLabels.length, narrow]);
  const groupW = matrix.trainerGroups ? (narrow ? 84 : 144) : 0;
  const labelW = matrix.trainerGroups ? (narrow ? 58 : 72) : (narrow ? 40 : 48);
  const mediaW = narrow ? 68 : 72;
  const colW = 60;
  // La media es por mes: la columna «Total» no entra en el cálculo.
  const monthCols = matrix.colLabels.map((c, j) => (c === "Total" ? -1 : j)).filter((j) => j >= 0);
  const means = matrix.values.map((row) =>
    monthCols.length ? monthCols.reduce((a, j) => a + (row[j] ?? 0), 0) / monthCols.length : 0,
  );
  const meanMax = means.length ? Math.max(...means) : 0;
  const stickyBg = "bg-card";
  return (
    <div className="space-y-3">
      <div ref={scrollRef} className="overflow-x-auto pb-2">
        <table
          className="w-full table-fixed border-separate"
          style={{ borderSpacing: 1, minWidth: groupW + labelW + mediaW + matrix.colLabels.length * colW }}
        >
          <colgroup>
            {matrix.trainerGroups && <col style={{ width: groupW }} />}
            <col style={{ width: labelW }} />
            <col style={{ width: mediaW }} />
            {matrix.colLabels.map((c) => <col key={c} style={{ width: colW }} />)}
          </colgroup>
          <thead>
            <tr>
              {matrix.trainerGroups && <th className={`sticky left-0 z-20 ${stickyBg} text-left text-xs font-semibold text-muted-foreground px-1.5 py-1`}>Entrenador</th>}
              <th className={`sticky z-20 ${stickyBg} px-1.5 py-1`} style={{ left: groupW }} />
              <th className={`sticky z-20 ${stickyBg} px-1.5 py-1 text-[11px] font-semibold text-muted-foreground align-bottom`} style={{ left: groupW + labelW }}>
                Media
              </th>
              {matrix.colLabels.map((c) => (
                <th key={c} className="px-1.5 py-1 text-[11px] font-semibold text-muted-foreground whitespace-normal break-words leading-tight align-bottom">
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {matrix.rowLabels.map((r, i) => (
              <tr key={`${r}-${i}`}>
                {matrix.trainerGroups && i % 2 === 0 && (
                  <th rowSpan={2} scope="rowgroup" className={`sticky left-0 z-10 ${stickyBg} text-left text-xs font-semibold px-1.5 py-1 whitespace-normal break-words`}>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: trainerColors?.get(matrix.trainerGroups[i / 2].trainerId) }} />
                      {matrix.trainerGroups[i / 2].name}
                    </span>
                  </th>
                )}
                <th className={`sticky z-10 ${stickyBg} text-left text-xs font-semibold px-1.5 py-1 whitespace-nowrap`} style={{ left: groupW }}>{r}</th>
                <td
                  className={`sticky z-10 ${stickyBg} p-0 text-center text-xs font-semibold tabular-nums`}
                  style={{ left: groupW + labelW }}
                  title={`${r} · Media: ${fmtVal(means[i], matrix.unit)}`}
                >
                  <span
                    className="block whitespace-nowrap rounded-md px-1 py-1.5"
                    style={{
                      backgroundColor: means[i] === 0 ? "#f1f5f9" : mixWhite(MEDIA_HEAT_COLOR, 0.1 + (meanMax > 0 ? means[i] / meanMax : 0) * 0.6),
                      color: "var(--heatmap-value-foreground, #111827)",
                    }}
                  >{fmtVal(Math.round(means[i] * 10) / 10, matrix.unit)}</span>
                </td>
                {matrix.values[i].map((v, j) => {
                  const t = max > 0 ? v / max : 0;
                  const bg = v === 0 ? "#f1f5f9" : mixWhite(HEAT_COLOR, 0.12 + t * 0.88);
                  const dark = v !== 0 && t > 0.55;
                  return (
                    <td
                      key={j}
                      className="rounded-md px-1.5 py-1.5 text-center text-xs font-semibold tabular-nums"
                      style={{ backgroundColor: bg, color: matrix.trainerGroups ? "var(--heatmap-value-foreground, #111827)" : dark ? "#ffffff" : "var(--heatmap-value-foreground, #111827)" }}
                      title={`${matrix.trainerGroups ? `${matrix.trainerGroups[Math.floor(i / 2)].name} · ` : ""}${r} · ${matrix.colLabels[j]}: ${fmtVal(v, matrix.unit)}`}
                    >
                      {v === 0 ? "" : fmtVal(v, matrix.unit)}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <span>{fmtVal(min, matrix.unit)}</span>
        <span
          className="h-3 w-40 rounded-sm border"
          style={{ background: `linear-gradient(to right, #ffffff, ${HEAT_COLOR})` }}
        />
        <span>{fmtVal(max, matrix.unit)}</span>
      </div>
    </div>
  );
}

function RankingTable({ matrix }: { matrix: MatrixData }) {
  const colTotals = matrix.colLabels.map((_, j) =>
    matrix.values.reduce((a, row) => a + (row[j] ?? 0), 0),
  );
  const colMax = matrix.colLabels.map((_, j) =>
    matrix.values.reduce((a, row) => Math.max(a, row[j] ?? 0), 0),
  );
  const rowTotals = matrix.values.map((row) => row.reduce((a, b) => a + b, 0));
  return (
    <div className="overflow-x-hidden">
      <table className="w-full border-separate" style={{ borderSpacing: 2 }}>
        <thead>
          <tr>
            <th className="sticky left-0 z-10 bg-card text-left text-xs font-semibold text-muted-foreground px-2 py-1">Mes</th>
            {matrix.colLabels.map((c, j) => (
              <th key={c} className="px-2 py-1 text-[11px] font-semibold whitespace-nowrap">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: matrix.colColors?.[j] ?? HEAT_COLOR }} />
                  {c}
                </span>
              </th>
            ))}
            <th className="px-2 py-1 text-[11px] font-semibold text-muted-foreground">Total</th>
          </tr>
        </thead>
        <tbody>
          {matrix.rowLabels.map((r, i) => {
            const rowMax = Math.max(...matrix.values[i], 0);
            return (
              <tr key={r}>
                <th className="sticky left-0 z-10 bg-card text-left text-xs font-medium px-2 py-1 whitespace-nowrap">{r}</th>
                {matrix.values[i].map((v, j) => {
                  const color = matrix.colColors?.[j] ?? HEAT_COLOR;
                  const t = colMax[j] > 0 ? v / colMax[j] : 0;
                  const isTop = v > 0 && v === rowMax;
                  return (
                    <td
                      key={j}
                      className="rounded-md px-2 py-2 text-center text-xs font-semibold tabular-nums"
                      style={{
                        backgroundColor: v === 0 ? "#f8fafc" : mixWhite(color, 0.12 + t * 0.88),
                        color: v !== 0 && t > 0.55 ? "#ffffff" : "var(--color-foreground)",
                      }}
                    >
                      <span className="inline-flex items-center gap-1">
                        {v === 0 ? "" : v}
                        {isTop && <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: v !== 0 && t > 0.55 ? "#ffffff" : color }} />}
                      </span>
                    </td>
                  );
                })}
                <td className="rounded-md bg-muted px-2 py-2 text-center text-xs font-semibold tabular-nums">{rowTotals[i]}</td>
              </tr>
            );
          })}
          <tr>
            <th className="sticky left-0 z-10 bg-card text-left text-xs font-semibold px-2 py-1">Total</th>
            {colTotals.map((t, j) => (
              <td key={j} className="rounded-md bg-muted px-2 py-2 text-center text-xs font-bold tabular-nums">{t}</td>
            ))}
            <td className="rounded-md bg-muted px-2 py-2 text-center text-xs font-bold tabular-nums">
              {colTotals.reduce((a, b) => a + b, 0)}
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

// Legend with a dashed marker for mean lines, matching how they are drawn.
// Tooltip for stacked bars whose series are rendered as per-bar rank slots:
// the real name of each segment comes from the row's stack order.
function StatsStackTooltip({
  active, payload, label, rows, stackOrder, colorOf,
}: {
  active?: boolean;
  payload?: Array<{ payload?: SeriesRow }>;
  label?: unknown;
  rows: SeriesRow[];
  stackOrder?: string[][];
  colorOf: (name: string) => string;
}) {
  if (!active || !payload?.length) return null;
  const row = payload[0]?.payload;
  if (!row) return null;
  let idx = rows.indexOf(row);
  if (idx < 0) idx = rows.findIndex((r) => r.bucket === label);
  const names = stackOrder?.[idx] ?? [];
  const pretty = (n: string) => (n === "NC" ? "No contabilizada" : n);
  return (
    <div style={{ background: "var(--card)", border: "1px solid var(--border)", borderRadius: 8, fontSize: 12, padding: "6px 9px" }}>
      <div style={{ fontWeight: 600, marginBottom: 3 }}>{String(label ?? "")}</div>
      {names.map((n) => {
        const v = Number(row[n]) || 0;
        if (!v) return null;
        return (
          <div key={n} style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <span style={{ width: 8, height: 8, borderRadius: 2, background: colorOf(n), display: "inline-block" }} />
            <span>{pretty(n)}</span>
            <span style={{ marginLeft: "auto", fontWeight: 600 }}>{v}</span>
          </div>
        );
      })}
    </div>
  );
}

function renderStatsLegend(props: { payload?: ReadonlyArray<{ value?: unknown; color?: string; dataKey?: unknown; type?: string; payload?: { strokeDasharray?: string | number; fillOpacity?: number } }> }) {
  // Hide entries with legendType="none" (e.g. shaded areas) and repeated series.
  const seen = new Set<string>();
  const entries = (props.payload ?? []).filter((entry) => {
    if (entry.type === "none") return false;
    const id = `${String(entry.dataKey ?? "")}|${String(entry.value ?? "")}`;
    const label = String(entry.value ?? "");
    if (seen.has(id) || seen.has(`label:${label}`)) return false;
    seen.add(id);
    seen.add(`label:${label}`);
    return true;
  });
  // Group "Prefix · Suffix" entries so the shared prefix (e.g. a month) is shown once.
  const pretty = (t: string) => (t === "NC" ? "No contabilizada" : t);
  const groups: { title: string | null; items: typeof entries[number][] }[] = [];
  for (const entry of entries) {
    const label = String(entry.value ?? "");
    const idx = label.lastIndexOf(" · ");
    const title = idx > 0 ? label.slice(0, idx) : null;
    const last = groups[groups.length - 1];
    if (title && last && last.title === title) last.items.push(entry);
    else groups.push({ title, items: [entry] });
  }
  const marker = (entry: typeof entries[number]) => {
    const isMedia = String(entry.dataKey ?? "").startsWith("__media__") || /^media/i.test(String(entry.value ?? ""));
    return (
      <svg width="14" height="10" aria-hidden>
        <line x1="0" y1="5" x2="14" y2="5" stroke={entry.color} opacity={entry.payload?.fillOpacity ?? 1} strokeWidth={2.5} strokeDasharray={isMedia ? "4 3" : entry.payload?.strokeDasharray} />
      </svg>
    );
  };
  return (
    <ul className="flex flex-wrap justify-center gap-x-4 gap-y-1 text-xs">
      {groups.map((g, gi) => (
        <li key={gi} className="flex flex-wrap items-center justify-center gap-1.5">
          {g.title && <span className="font-medium text-foreground">{g.title}:</span>}
          {g.items.map((entry, i) => {
            const label = String(entry.value ?? "");
            const text = g.title ? label.slice(g.title.length + 3) : label;
            return (
              <span key={i} className="flex items-center gap-1" style={{ color: entry.color }}>
                {marker(entry)}
                {pretty(text)}
              </span>
            );
          })}
        </li>
      ))}
    </ul>
  );
}

/** Every line chart shares the Cancelaciones · Turno · Histórico format: shaded areas plus a dashed mean per series. */
function unifyLineChart<T extends { rows: any[]; seriesKeys: string[]; isLineChart: boolean; areas?: boolean; mediaKeys?: string[]; turnoBarColors?: boolean }>(metric: string, r: T): T {
  if (!r.isLineChart) {
    // Turno bars with only Mañana/Tarde always get a third Total bar (sums; occupation % is not additive).
    const buckets = r.rows.map((row) => String(row.bucket));
    if (metric === "ocupacion") {
      return r.seriesKeys.length === 1 && buckets.join("|") === "Mañana|Tarde|Total" ? { ...r, turnoBarColors: true } : r;
    }
    if (r.seriesKeys.length === 1 && buckets.length === 2 && buckets[0] === "Mañana" && buckets[1] === "Tarde") {
      const k = r.seriesKeys[0];
      const total = r.rows.reduce((a, row) => a + (Number(row[k]) || 0), 0);
      return { ...r, rows: [...r.rows, { bucket: "Total", [k]: Math.round(total * 100) / 100 }], turnoBarColors: true };
    }
    if (r.seriesKeys.length === 2 && r.seriesKeys[0] === "Mañana" && r.seriesKeys[1] === "Tarde") {
      return { ...r, seriesKeys: [...r.seriesKeys, "Total"], rows: r.rows.map((row) => ({ ...row, Total: (Number(row["Mañana"]) || 0) + (Number(row["Tarde"]) || 0) })) };
    }
    return r;
  }
  if (r.rows.length === 0) return r;
  let mediaKeys = r.mediaKeys;
  let rows = r.rows;
  if (!mediaKeys?.length) {
    mediaKeys = r.seriesKeys.map((k) => `__media__${k}`);
    const means = r.seriesKeys.map((k) => {
      const vals = rows.map((row) => Number(row[k])).filter((v) => Number.isFinite(v));
      return vals.length ? Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 10) / 10 : 0;
    });
    rows = rows.map((row) => {
      const out = { ...row };
      r.seriesKeys.forEach((k, i) => { out[`__media__${k}`] = means[i]; });
      return out;
    });
  }
  return { ...r, rows, areas: true, mediaKeys };
}
