import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { enterToSave } from "@/lib/enter-to-save";
import { supabase, prettyBonoNombre, colorEstadoFor, type Client, type ClientBono, type BonoCatalogo, type Session, type Invoice } from "@/lib/db";
import { bonoSesionesContratadas } from "@/lib/bono-closed-sessions";
import { bonoHistoryIsTrial } from "@/lib/bono-history-trial";
import { PRUEBA_LABEL, PRUEBA_SLUG } from "@/lib/prueba";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { ChevronLeft, ChevronRight, Pencil } from "lucide-react";
import { cn, formatDateShort, formatNameTitle } from "@/lib/utils";
import { useServicios } from "@/lib/servicios";
import { chipStyle, useColores } from "@/lib/colors";

export type ClientDetailsTab = "info" | "historial" | "calendario";

export function ClientDetailsDialog({
  client: clientProp,
  defaultTab = "info",
  onOpenChange,
}: {
  client: Client | null;
  defaultTab?: ClientDetailsTab;
  onOpenChange: (open: boolean) => void;
}) {
  const qc = useQueryClient();
  const [saved, setSaved] = useState<Client | null>(null);
  const [editing, setEditing] = useState<Partial<Client> | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => { setSaved(null); setEditing(null); }, [clientProp?.id]);
  const client = clientProp ? (saved && saved.id === clientProp.id ? saved : clientProp) : null;

  async function saveInfo() {
    if (!client || !editing || saving) return;
    if (!editing.nombre?.trim()) { toast.error("Nombre requerido"); return; }
    const payload = {
      nombre: formatNameTitle(editing.nombre),
      telefono: editing.telefono || null,
      email: editing.email || null,
      fecha_inicio: editing.fecha_inicio || null,
      cumpleanos: editing.cumpleanos || null,
      sexo: editing.sexo ?? null,
      notas: editing.notas || null,
      activo: editing.activo ?? true,
    };
    setSaving(true);
    const { error } = await supabase.from("clients").update(payload).eq("id", client.id);
    setSaving(false);
    if (error) { toast.error(error.message); return; }
    setSaved({ ...client, ...payload } as Client);
    setEditing(null);
    toast.success("Cliente guardado");
    qc.invalidateQueries({ queryKey: ["clients"] });
  }
  const { data: bonos = [] } = useQuery({
    queryKey: ["client_bonos"],
    queryFn: async () => (await supabase.from("client_bonos").select("*")).data as ClientBono[] ?? [],
  });
  const { data: catalogo = [] } = useQuery({
    queryKey: ["bonos_catalogo"],
    queryFn: async () => (await supabase.from("bonos_catalogo").select("*").order("orden")).data as BonoCatalogo[] ?? [],
  });
  const catMap = new Map(catalogo.map((c) => [c.id, c]));
  const { data: servicios = [] } = useServicios();
  const servMap = new Map(servicios.map((s) => [s.slug, s.nombre]));
  const { servicioColor, tipoColor } = useColores();
  const { data: historyTrials = [] } = useQuery({
    queryKey: ["client-history-trials", client?.id],
    enabled: !!client,
    queryFn: async () => {
      const { data, error } = await supabase.from("sessions")
        .select("client_id,fecha,servicio_slug,tipo,estado")
        .eq("client_id", client!.id)
        .or("tipo.eq.prueba,estado.eq.prueba");
      if (error) throw error;
      return data ?? [];
    },
  });

  const history = client
    ? bonos
        .filter((b) => b.client_id === client.id)
        .sort((a, b) =>
          Number(b.activo) - Number(a.activo) ||
          (b.ultimo_bono_fecha ?? b.fecha_inicio ?? "").localeCompare(a.ultimo_bono_fecha ?? a.fecha_inicio ?? ""),
        )
    : [];
  const activos = history.filter((b) => b.activo);
  // Las pruebas no siempre conservan fila de bono (se retira al contratar el primero);
  // se muestran como bono anterior de 1 sesión a partir de la sesión de prueba realizada.
  const pruebasVirtuales: ClientBono[] = [];
  if (client) {
    const conPrueba = new Set(history.filter((b) => bonoHistoryIsTrial(b, catMap.get(b.bono_catalogo_id ?? "")?.tipo, historyTrials)).map((b) => b.servicio_slug));
    const primeras = new Map<string, string>();
    for (const t of historyTrials) {
      if (t.estado === "cancelada" || t.estado === "reservada") continue;
      const slug = t.servicio_slug ?? "";
      if (conPrueba.has(slug)) continue;
      const prev = primeras.get(slug);
      if (!prev || t.fecha < prev) primeras.set(slug, t.fecha);
    }
    primeras.forEach((fecha, slug) => pruebasVirtuales.push({
      id: `prueba-historial-${slug}`, client_id: client.id, bono_catalogo_id: null, activo: false,
      fecha_inicio: fecha, ultimo_bono_fecha: fecha, ultimo_bono_nombre: null, servicio_slug: slug,
      tipo: "prueba", sesiones_disponibles: 0, sesiones_realizadas: 1, modalidad: null,
    } as unknown as ClientBono));
  }
  const anteriores = [...history.filter((b) => !b.activo), ...pruebasVirtuales]
    .sort((a, b) => (b.ultimo_bono_fecha ?? b.fecha_inicio ?? "").localeCompare(a.ultimo_bono_fecha ?? a.fecha_inicio ?? ""));
  const sesionesDe = (b: ClientBono) => b.tipo === "prueba" && !b.bono_catalogo_id ? 1 : bonoSesionesContratadas(b, catMap);

  return (
    <Dialog open={!!client} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-5xl overflow-x-hidden p-0 gap-0">
        <div className="page-tabbed overflow-x-hidden">
          <DialogHeader className="px-6 pt-5 pb-2">
            <DialogTitle>{formatNameTitle(client?.nombre)}</DialogTitle>
          </DialogHeader>
          {client && (
          <Tabs defaultValue={defaultTab} className="min-w-0 w-full overflow-x-hidden">
            <TabsList className="w-full min-w-0 px-6 [&::after]:left-0 [&::after]:right-0">
              <TabsTrigger value="info">Información</TabsTrigger>
              <TabsTrigger value="historial">Historial de bonos</TabsTrigger>
              <TabsTrigger value="calendario">Calendario</TabsTrigger>
            </TabsList>
            <TabsContent value="info" className="min-w-0 overflow-x-hidden">
              <div className="px-6 pb-5">
              {editing ? (
                <div className="grid gap-3" onKeyDown={enterToSave(saveInfo)}>
                  <div className="space-y-1.5"><Label>Nombre</Label><Input autoComplete="nope" value={editing.nombre ?? ""} onChange={(e) => setEditing({ ...editing, nombre: e.target.value })} /></div>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1.5"><Label>Teléfono</Label><Input autoComplete="nope" value={editing.telefono ?? ""} onChange={(e) => setEditing({ ...editing, telefono: e.target.value })} /></div>
                    <div className="space-y-1.5"><Label>Email</Label><Input type="email" autoComplete="nope" value={editing.email ?? ""} onChange={(e) => setEditing({ ...editing, email: e.target.value })} /></div>
                    <div className="space-y-1.5"><Label>Fecha de inicio</Label><Input type="date" value={editing.fecha_inicio ?? ""} onChange={(e) => setEditing({ ...editing, fecha_inicio: e.target.value })} /></div>
                    <div className="space-y-1.5"><Label>Fecha de nacimiento</Label><Input type="date" value={editing.cumpleanos ?? ""} onChange={(e) => setEditing({ ...editing, cumpleanos: e.target.value })} /></div>
                  </div>
                  <div className="space-y-1.5">
                    <Label>Sexo</Label>
                    <Select value={editing.sexo ?? "sin"} onValueChange={(v) => setEditing({ ...editing, sexo: v === "sin" ? null : v })}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="sin">Sin especificar</SelectItem>
                        <SelectItem value="hombre">Hombre</SelectItem>
                        <SelectItem value="mujer">Mujer</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5"><Label>Notas</Label><Textarea rows={2} value={editing.notas ?? ""} onChange={(e) => setEditing({ ...editing, notas: e.target.value })} /></div>
                  <div className="flex items-center gap-2">
                    <Checkbox id="detail-activo" checked={editing.activo ?? true} onCheckedChange={(v) => setEditing({ ...editing, activo: Boolean(v) })} />
                    <Label htmlFor="detail-activo" className="cursor-pointer">Activo</Label>
                  </div>
                  <div className="flex justify-end gap-2">
                    <Button variant="outline" onClick={() => setEditing(null)}>Cancelar</Button>
                    <Button onClick={saveInfo} disabled={saving}>Guardar</Button>
                  </div>
                </div>
              ) : (
              <div className="relative">
              <Button variant="ghost" size="icon" className="absolute right-0 top-0 h-8 w-8" aria-label="Editar información" title="Editar información" onClick={() => setEditing({ ...client })}>
                <Pencil className="h-4 w-4" />
              </Button>
              <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm">
                <Field label="Nombre" value={formatNameTitle(client.nombre)} />
                <Field label="Estado" value={
                  <span className={`text-xs px-2 py-0.5 rounded-full ${client.activo ? "bg-state-prueba/30 text-state-prueba-fg" : "bg-red-500/15 text-red-600 dark:text-red-400 border border-red-500/20"}`}>
                    {client.activo ? "Activo" : "Inactivo"}
                  </span>
                } />
                <Field label="Teléfono" value={client.telefono ?? "—"} />
                <Field label="Email" value={client.email ?? "—"} />
                <Field label="Fecha de inicio" value={formatDateShort(client.fecha_inicio)} />
                <Field label="Fecha de nacimiento" value={formatDateShort(client.cumpleanos)} />
                <Field label="Sexo" value={client.sexo === "hombre" ? "Hombre" : client.sexo === "mujer" ? "Mujer" : "—"} />
              </dl>
              {client.notas && (
                <div className="mt-4">
                  <div className="text-xs text-muted-foreground mb-1">Notas</div>
                  <div className="text-sm whitespace-pre-wrap">{client.notas}</div>
                </div>
              )}
                            </div>
              )}
              </div>
            </TabsContent>
            <TabsContent value="historial" className="min-w-0 overflow-x-hidden">
              <div className="px-6 pb-5">
              {history.length === 0 ? (
                <p className="text-sm text-muted-foreground py-4">Sin bonos.</p>
              ) : (
                <div className="min-w-0">
                  {activos.length > 0 && (
                    <div className="mb-4">
                      <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Bono actual</h3>
                      <Table className="table-fixed mt-1">
                        <TableHeader>
                          <TableRow>
                            <TableHead className="w-[20%]">Bono</TableHead>
                            <TableHead className="w-[32%]">Servicio</TableHead>
                            <TableHead className="w-[12%] whitespace-nowrap">Fecha</TableHead>
<TableHead className="w-[10%] px-1 text-center text-xs">Sesiones</TableHead>
                            <TableHead className="w-[11%] px-1 text-center text-xs">Realizadas</TableHead>
                            <TableHead className="w-[15%] whitespace-nowrap px-1 text-center text-[11px]">Restantes</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {activos.map((b) => {
                            const cat = catMap.get(b.bono_catalogo_id ?? "");
                            const slug = cat?.servicio_slug ?? b.servicio_slug;
                            const trial = bonoHistoryIsTrial(b, cat?.tipo, historyTrials);
                            const nombreBono = prettyBonoNombre(cat?.nombre ?? b.ultimo_bono_nombre);
                            return (
                              <TableRow key={b.id} className="bg-muted/40">
                                <TableCell className="truncate">
                                  <div className="flex min-w-0 items-center gap-1.5">
                                    {trial && (
                                      <span className="min-w-0 truncate font-medium">{PRUEBA_LABEL}</span>
                                    )}
                                    {(!trial || nombreBono !== "—") && (
                                      <span className="min-w-0 truncate font-medium">{nombreBono}</span>
                                    )}
                                  </div>
                                </TableCell>
                                <TableCell>
                                  {slug ? (
                                    <div className="flex min-w-0 items-center gap-1.5">
                                      {bonoHistoryIsTrial(b, cat?.tipo, historyTrials) && (
                                        <span className="shrink-0 rounded-full px-2 py-0.5 text-xs font-medium" style={chipStyle(tipoColor(PRUEBA_SLUG) ?? "#1CDB14")}>
                                          {PRUEBA_LABEL}
                                        </span>
                                      )}
                                      <span
                                        className="min-w-0 truncate rounded-full px-2 py-0.5 text-xs font-medium"
                                        style={chipStyle(servicioColor(slug) ?? "#888888")}
                                      >
                                        {servMap.get(slug) ?? slug}
                                      </span>
                                      {(cat?.modalidad ?? b.modalidad) && (
                                        <span className="shrink-0 whitespace-nowrap rounded-full border bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
                                          {cat?.modalidad ?? b.modalidad}
                                        </span>
                                      )}
                                    </div>
                                  ) : "—"}
                                </TableCell>
                                <TableCell className="whitespace-nowrap">{formatDateShort(b.fecha_inicio)}</TableCell>
                                <TableCell className="px-1 text-center">{sesionesDe(b) ?? "—"}</TableCell>
<TableCell className="px-1 text-center">{b.sesiones_realizadas}</TableCell>
                                <TableCell className="px-1 text-center">{b.sesiones_disponibles}</TableCell>
                              </TableRow>
                            );
                          })}
                        </TableBody>
                      </Table>
                    </div>
                  )}
                  {anteriores.length > 0 && (
                    <div>
                      <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Bonos anteriores</h3>
                      <div className="mt-1 max-h-[12rem] overflow-y-auto overscroll-contain">
                        <Table className="table-fixed">
                          <TableHeader className="sticky top-0 z-10 bg-card">
                            <TableRow className="h-8">
                              <TableHead className="w-[20%]">Bono</TableHead>
                              <TableHead className="w-[32%]">Servicio</TableHead>
                              <TableHead className="w-[12%] whitespace-nowrap">Fecha</TableHead>
<TableHead className="w-[10%] px-1 text-center text-xs">Sesiones</TableHead>
                              <TableHead className="w-[11%] px-1 text-center text-xs">Realizadas</TableHead>
                              <TableHead className="w-[15%] whitespace-nowrap px-1 text-center text-[11px]">Restantes al cerrar</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {anteriores.map((b) => {
                              const cat = catMap.get(b.bono_catalogo_id ?? "");
                              const slug = cat?.servicio_slug ?? b.servicio_slug;
                              const trial = bonoHistoryIsTrial(b, cat?.tipo, historyTrials);
                              const nombreBono = prettyBonoNombre(cat?.nombre ?? b.ultimo_bono_nombre);
                              return (
                                <TableRow key={b.id} className="h-10">
                                  <TableCell className="truncate">
                                    <div className="flex min-w-0 items-center gap-1.5">
                                      {trial && (
                                        <span className="min-w-0 truncate">{PRUEBA_LABEL}</span>
                                      )}
                                      {(!trial || nombreBono !== "—") && (
                                        <span className="min-w-0 truncate">{nombreBono}</span>
                                      )}
                                    </div>
                                  </TableCell>
                                  <TableCell>
                                    {slug ? (
                                      <div className="flex min-w-0 items-center gap-1.5">
                                        {bonoHistoryIsTrial(b, cat?.tipo, historyTrials) && (
                                          <span className="shrink-0 rounded-full px-2 py-0.5 text-xs font-medium" style={chipStyle(tipoColor(PRUEBA_SLUG) ?? "#1CDB14")}>
                                            {PRUEBA_LABEL}
                                          </span>
                                        )}
                                        <span
                                          className="min-w-0 truncate rounded-full px-2 py-0.5 text-xs font-medium"
                                          style={chipStyle(servicioColor(slug) ?? "#888888")}
                                        >
                                          {servMap.get(slug) ?? slug}
                                        </span>
                                        {(cat?.modalidad ?? b.modalidad) && (
                                          <span className="shrink-0 whitespace-nowrap rounded-full border bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
                                            {cat?.modalidad ?? b.modalidad}
                                          </span>
                                        )}
                                      </div>
                                    ) : "—"}
                                  </TableCell>
                                  <TableCell className="whitespace-nowrap">{formatDateShort(b.ultimo_bono_fecha ?? b.fecha_inicio)}</TableCell>
                                  <TableCell className="px-1 text-center">{sesionesDe(b) ?? "—"}</TableCell>
<TableCell className="px-1 text-center">{b.sesiones_realizadas}</TableCell>
                                  <TableCell className={cn("px-1 text-center", b.sesiones_disponibles < 0 && "text-red-500")}>{b.sesiones_disponibles}</TableCell>
                                </TableRow>
                              );
                            })}
                          </TableBody>
                        </Table>
                      </div>
                    </div>
                  )}
                </div>
              )}
              </div>
            </TabsContent>
            <TabsContent value="calendario" className="min-w-0 overflow-x-hidden">
              <div className="px-6">
                <ClientCalendar clientId={client.id} />
              </div>
            </TabsContent>
          </Tabs>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Field({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5">{value}</dd>
    </div>
  );
}

const MONTHS = ["enero","febrero","marzo","abril","mayo","junio","julio","agosto","septiembre","octubre","noviembre","diciembre"];
const DOW = ["L","M","X","J","V","S","D"];

const ESTADO_DOT: Record<string, string> = {
  reservada: "bg-state-reservada",
  realizada: "bg-state-realizada",
  cancelada: "bg-state-cancelada",
  prueba: "bg-state-prueba",
  renovacion: "bg-state-renovacion",
};

function ClientCalendar({ clientId }: { clientId: string }) {
  const { servicioColor } = useColores();
  const { data: servicios = [] } = useServicios();
  const today = new Date();
  const [cursor, setCursor] = useState(new Date(today.getFullYear(), today.getMonth(), 1));

  const monthStart = new Date(cursor.getFullYear(), cursor.getMonth(), 1);
  const monthEnd = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0);

  // Build grid range (lunes primero) incluyendo días fuera del mes
  const firstDow = (monthStart.getDay() + 6) % 7;
  const totalDays = monthEnd.getDate();
  const gridStart = new Date(monthStart);
  gridStart.setDate(gridStart.getDate() - firstDow);
  const totalCells = Math.ceil((firstDow + totalDays) / 7) * 7;
  const gridEnd = new Date(gridStart);
  gridEnd.setDate(gridEnd.getDate() + totalCells - 1);
  const toIso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
  const isoStart = toIso(gridStart);
  const isoEnd = toIso(gridEnd);

  const { data: sessions = [] } = useQuery({
    queryKey: ["client-sessions", clientId, isoStart, isoEnd],
    queryFn: async () => {
      const { data } = await supabase
        .from("sessions")
        .select("*")
        .eq("client_id", clientId)
        .gte("fecha", isoStart)
        .lte("fecha", isoEnd)
        .order("hora_inicio");
      return (data ?? []) as Session[];
    },
  });

  const { data: invoices = [] } = useQuery({
    queryKey: ["client-invoices", clientId, isoStart, isoEnd],
    queryFn: async () => {
      const { data } = await supabase
        .from("invoices")
        .select("*")
        .eq("client_id", clientId)
        .gte("fecha", isoStart)
        .lte("fecha", isoEnd);
      return (data ?? []) as Invoice[];
    },
  });

  const { data: catalogo = [] } = useQuery({
    queryKey: ["bonos_catalogo"],
    queryFn: async () => (await supabase.from("bonos_catalogo").select("*").order("orden")).data as BonoCatalogo[] ?? [],
  });
  const catMap = new Map(catalogo.map((c) => [c.id, c]));

  const { data: allBonos = [] } = useQuery({
    queryKey: ["client-bonos-all", clientId],
    queryFn: async () => {
      const { data } = await supabase
        .from("client_bonos")
        .select("*")
        .eq("client_id", clientId);
      return (data ?? []) as ClientBono[];
    },
  });
  const closedBonos = allBonos.filter((b) => !b.activo);
  // map por fecha de cierre → bono cerrado (para "restantes al cerrar")
  const closedByDate = new Map<string, ClientBono>();
  closedBonos.forEach((b) => {
    if (b.ultimo_bono_fecha) closedByDate.set(b.ultimo_bono_fecha, b);
  });
  // notas de bonos por fecha de inicio
  const notaByDate = new Map<string, string>();
  allBonos.forEach((b) => {
    const nota = (b.nota ?? "").trim();
    if (nota && b.fecha_inicio) {
      notaByDate.set(b.fecha_inicio, [notaByDate.get(b.fecha_inicio), nota].filter(Boolean).join("\n"));
    }
  });

  const sessionsByDate = new Map<string, Session[]>();
  sessions.forEach((s) => {
    const arr = sessionsByDate.get(s.fecha) ?? [];
    arr.push(s);
    sessionsByDate.set(s.fecha, arr);
  });
  const invoicesByDate = new Map<string, Invoice[]>();
  invoices.forEach((i) => {
    const arr = invoicesByDate.get(i.fecha) ?? [];
    arr.push(i);
    invoicesByDate.set(i.fecha, arr);
  });

  // Colores que aparecen de verdad en el calendario de este mes.
  const presentServiceSlugs = new Set<string>();
  const presentEstados = new Set<string>();
  // Sesiones sin servicio: salen con el color de estado, no con el de servicio.
  const presentFallback = new Set<string>();
  sessions.forEach((s) => {
    const estadoColor = colorEstadoFor(s);
    if (estadoColor === "reservada" || estadoColor === "realizada") {
      if (s.servicio_slug) presentServiceSlugs.add(s.servicio_slug);
      else presentFallback.add(estadoColor);
    } else {
      presentEstados.add(estadoColor);
    }
  });
  const legendServices = servicios.filter((s) => presentServiceSlugs.has(s.slug));
  const orphanServiceSlugs = [...presentServiceSlugs]
    .filter((slug) => !servicios.some((s) => s.slug === slug))
    .sort();
  const legendHasItems =
    legendServices.length > 0 ||
    orphanServiceSlugs.length > 0 ||
    presentFallback.size > 0 ||
    presentEstados.size > 0 ||
    invoices.length > 0;

  type Cell = { date: Date; iso: string; isOutside: boolean };
  const todayIso = toIso(today);
  const cells: Cell[] = [];
  for (let i = 0; i < totalCells; i++) {
    const d = new Date(gridStart);
    d.setDate(d.getDate() + i);
    cells.push({ date: d, iso: toIso(d), isOutside: d.getMonth() !== cursor.getMonth() });
  }

  return (
    <TooltipProvider delayDuration={100}>
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <Button variant="ghost" size="icon" onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() - 1, 1))}>
          <ChevronLeft className="h-4 w-4" />
        </Button>
        <div className="font-semibold capitalize">{MONTHS[cursor.getMonth()]} {cursor.getFullYear()}</div>
        <Button variant="ghost" size="icon" onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1))}>
          <ChevronRight className="h-4 w-4" />
        </Button>
      </div>
      <div className="grid grid-cols-7 gap-0.5 text-[10px] text-muted-foreground text-center">
        {DOW.map((d) => <div key={d}>{d}</div>)}
      </div>
      <div className="grid grid-cols-7 gap-0.5">
        {cells.map(({ date, iso, isOutside }, i) => {
          const day = date.getDate();
          const daySessions = sessionsByDate.get(iso) ?? [];
          const dayInvoices = invoicesByDate.get(iso) ?? [];
          const isToday = today.getFullYear() === date.getFullYear() && today.getMonth() === date.getMonth() && today.getDate() === day;
          // Los días posteriores a hoy se ven difuminados para distinguirlos del presente y del pasado.
          const isFuture = iso > todayIso;
          return (
            <div
              key={i}
              className={cn(
                "h-10 rounded border p-0.5 text-[10px] flex flex-col gap-0.5 overflow-hidden",
                isToday ? "border-primary bg-primary/5" : "border-border",
                isOutside && "bg-muted/20",
                isOutside ? "opacity-60" : isFuture && "opacity-45",
              )}
            >
              <div className="flex items-center justify-between gap-0.5">
                <span className={cn("font-semibold", isToday && "text-primary", isOutside && "text-muted-foreground/40")}>{day}</span>
                <span className="flex items-center gap-0.5">
                {daySessions.some((s) => s.incidencia?.trim()) && <Tooltip><TooltipTrigger asChild><span aria-label="Sesiones con incidencia" className="font-bold text-destructive cursor-default">!</span></TooltipTrigger><TooltipContent className="max-w-56 whitespace-pre-wrap">{daySessions.filter((s) => s.incidencia?.trim()).map((s) => <div key={s.id}>{s.hora_inicio.slice(0, 5)} · Incidencia: {s.incidencia}</div>)}</TooltipContent></Tooltip>}
                {notaByDate.has(iso) && (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <span className="text-[9px] leading-none text-muted-foreground cursor-default">✎</span>
                    </TooltipTrigger>
                    <TooltipContent className="max-w-56 whitespace-pre-wrap">
                      <span className="font-medium">Nota</span>
                      <div>{notaByDate.get(iso)}</div>
                    </TooltipContent>
                  </Tooltip>
                )}
                {dayInvoices.length > 0 && (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <span className="h-1.5 w-1.5 rounded-full bg-amber-500 cursor-default" />
                    </TooltipTrigger>
                    <TooltipContent className="max-w-56">
                      <div className="font-medium">Renovación</div>
                      {dayInvoices.map((iv) => {
                        const nombre = prettyBonoNombre(catMap.get(iv.bono_catalogo_id ?? "")?.nombre) ?? "Bono";
                        const cerrado = closedByDate.get(iv.fecha);
                        const contratadas = cerrado ? bonoSesionesContratadas(cerrado, catMap) : null;
                        return (
                          <div key={iv.id}>
                            <div>{nombre}</div>
                            {contratadas != null && (
                              <div>
                                Cerró con {contratadas} {contratadas === 1 ? "sesión" : "sesiones"}
                              </div>
                            )}
                            {cerrado && <div>Restantes al cerrar: {cerrado.sesiones_disponibles}</div>}
                          </div>
                        );
                      })}
                    </TooltipContent>
                  </Tooltip>
                )}
                </span>
              </div>
              <div className="flex flex-col gap-0.5 overflow-hidden">
                {daySessions.slice(0, 2).map((s) => {
                  const isNC = s.estado === "cancelada" && (s as any).no_contabilizar;
                  const inc = (s.incidencia ?? "").trim();
                  const isPorConfirmar = s.estado === "reservada" && (s as any).por_confirmar;
                  const estadoColor = colorEstadoFor(s);
                  // Booked and performed sessions take their service colour.
                  const svcColor = (estadoColor === "reservada" || estadoColor === "realizada") && s.servicio_slug ? servicioColor(s.servicio_slug) : null;
                  const dot = svcColor ? "" : ESTADO_DOT[estadoColor] ?? "bg-muted";
                  return (
                    <Tooltip key={s.id}>
                      <TooltipTrigger asChild>
                        <div
                          className={cn(
                            "flex items-center gap-1 rounded px-1 leading-tight text-[9px] truncate text-white cursor-default",
                            dot,
                            isNC && "opacity-60 border border-dashed border-white/60",
                          )}
                          style={{
                            backgroundColor: svcColor ?? undefined,
                            backgroundImage: isPorConfirmar
                              ? "repeating-linear-gradient(45deg, rgba(255,255,255,0.25) 0 3px, transparent 3px 6px)"
                              : undefined,
                          }}
                        >
                          <span className="truncate">{s.hora_inicio.slice(0,5)}{isNC ? " NC" : ""}</span>
                          {inc && <span className="font-bold">!</span>}
                        </div>
                      </TooltipTrigger>
                      <TooltipContent className="max-w-56 whitespace-pre-wrap">
                        <div className="font-medium">
                          {s.hora_inicio.slice(0,5)} · {s.estado}
                          {isNC ? " (NC)" : ""}
                          {isPorConfirmar ? " (Por confirmar)" : ""}
                        </div>
                        {inc && <div>Incidencia: {inc}</div>}
                      </TooltipContent>
                    </Tooltip>
                  );
                })}
                {daySessions.length > 2 && (
                  <div className="text-[9px] text-muted-foreground">+{daySessions.length - 2}</div>
                )}
              </div>
            </div>
          );
        })}
      </div>
      {legendHasItems && (
        <div className="flex flex-wrap items-center gap-3 text-[10px] text-muted-foreground pt-2 border-t">
          {legendServices.map((s) => (
            <LegendDot key={s.slug} colorHex={servicioColor(s.slug) ?? "#888888"} label={s.nombre} />
          ))}
          {orphanServiceSlugs.map((slug) => (
            <LegendDot key={slug} colorHex={servicioColor(slug) ?? "#888888"} label={slug} />
          ))}
          {presentFallback.has("reservada") && <LegendDot color="bg-state-reservada" label="Sin servicio" />}
          {presentFallback.has("realizada") && <LegendDot color="bg-state-realizada" label="Sin servicio" />}
          {presentEstados.has("renovacion") && <LegendDot color="bg-state-renovacion" label="Renovación" />}
          {presentEstados.has("cancelada") && <LegendDot color="bg-state-cancelada" label="Cancelada" />}
          {presentEstados.has("prueba") && <LegendDot color="bg-state-prueba" label="Prueba" />}
          {invoices.length > 0 && <LegendDot color="bg-amber-500" label="Renovación" />}
        </div>
      )}
    </div>
    </TooltipProvider>
  );
}

function LegendDot({ color, colorHex, label }: { color?: string; colorHex?: string; label: string }) {
  return (
    <div className="flex items-center gap-1">
      <span
        className={cn("h-2 w-2 rounded-sm", color)}
        style={colorHex ? { backgroundColor: colorHex } : undefined}
      />
      <span>{label}</span>
    </div>
  );
}