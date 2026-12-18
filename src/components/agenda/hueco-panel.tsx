import { OnlineCancellationTime } from "./online-cancellation-time";
import { noteOnlySessionPending } from "@/lib/note-only-session";
import { OnlineNoChargeHint } from "./online-no-charge-hint";
import { SessionClientStripe } from "@/components/clients/session-client-stripe";
import { QueueOfferStatus } from "./queue-offer-status";
import { QueueDraftPicker, QueueRemoveMenu } from "./session-queue-editor";
import type { QueueDraftClient } from "@/lib/session-queue-draft";
import { sessionSharedNote } from "@/lib/session-note-presentation";
import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { MoreHorizontal, UserMinus, Ban, Pencil, FlaskConical } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { ClientPicker } from "@/components/clients/client-picker";
import { ClientDetailsDialog } from "@/components/clients/client-details-dialog";
import { FueraHorarioAviso } from "@/components/fuera-horario-aviso";
import { useCenterConfig, isOutsideOpening } from "@/lib/center-schedule";
import { estadoColorOf, servicioColorOf } from "@/lib/colors";
import { useBehaviorConfig } from "@/lib/behavior-config";
import { type Client, type SesionEstado } from "@/lib/db";
import { hhmm } from "@/lib/service-slots";
import type { SlotInstance } from "@/lib/slot-propagation";
import { cn, formatDateShort } from "@/lib/utils";
import { activeTrainerOptions } from "@/lib/trainer-availability";
import { canEditSessionPending, normalizeQueueKey } from "./online-booking";
import { sessionInitialTab, type SessionClientTab } from "./session-initial-tab";
import { enterToSave } from "@/lib/enter-to-save";
import { automaticSessionState, clientCancellationFields } from "@/lib/session-state";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useConfirm } from "@/components/confirm-dialog";
import { cancelDraftClient, draftClientNames, resizeClientPickerRows, retainSessionEditorRows, type DraftCancellation } from "@/lib/session-draft-clients";
import { clientCancellationTitle } from "@/lib/centre-cancellation";
import { reservedSessionPlaces, sessionPlaces } from "@/lib/session-places";
import { immediateOnlineRemoval } from "./remove-session-client";
import { removeOnlineReservationNow } from "./cancel-online-reservation";

type Pestana = SessionClientTab;

export interface PanelReserva {
  id: string;
  client_id: string | null;
  titulo: string | null;
  clients: { nombre: string } | null;
  /** La reserva la hizo el propio cliente desde su portal. */
  online?: boolean;
  pending?: boolean;
  /** El cliente está en Sesión de Prueba en esta sesión (tipo = prueba). */
  prueba?: boolean;
}

export interface HuecoPanelDraft {
  queueClientIds?: string[];
  servicioSlug: string;
  horaInicio: string;
  horaFin: string;
  trainerId: string | null;
  estado: SesionEstado;
  /** Filas guardadas cuyo cliente queda en Sesión de Prueba. */
  pruebaSessionIds: string[];
  /** Clientes nuevos añadidos en Sesión de Prueba. */
  pruebaClientIds: string[];
  porConfirmar: boolean;
  repeatWeeks: number;
  notas: string;
  clientIds: string[];
  /** Nombres escritos a mano en huecos sin cliente registrado. */
  clientNames: string[];
  /** Plazas disponibles propias de la sesión; null = las del servicio. */
  plazas: number | null;
  cancelledClients: DraftCancellation[];
  removedSessionIds: string[];
  removalReasons?: Record<string, string>;
  /** Valores de "No contabilizar" marcados antes de guardar (id de sesión → valor). */
  noContabilizar: Record<string, boolean>;
}

interface Props {
  inst: SlotInstance | null;
  servicioNombre: string;
  color: string;
  trainerNombre: string | null;
  trainers?: { id: string; nombre: string; activo?: boolean }[];
  servicios?: { slug: string; nombre: string; capacidad_default: number | null }[];
  isNew?: boolean;
  reservas: PanelReserva[];
  queueKey?: string | null;
  /** Persisted manual session row: lets the centre start its queue when it has none yet. */
  queueSessionId?: string | null;
  queueCount?: number;
  estadoInicial?: SesionEstado;
  porConfirmarInicial?: boolean;
  notasIniciales?: string | null;
  /** Plazas disponibles guardadas en la sesión; null = las del servicio. */
  plazasIniciales?: number | null;
  /** Id real del hueco propagado; null cuando la sesión es manual de Agenda. */
  slotInstanceId?: string | null;
  /** Fila de sesión vacía existente que se rellena con el primer cliente. */
  fillSessionId?: string | null;
  /** Sesión manual de varias plazas: ids del bloque y su recurrencia_id/ocupación actuales. */
  grupoManual?: { recurrenciaId: string | null; ocupacion: number; ids: string[] };
  /** Sesiones manuales canceladas que pertenecen a este bloque (enlace explícito). */
  canceladasIds?: string[];
  onClose: () => void;
  onSave?: (draft: HuecoPanelDraft) => Promise<boolean | void> | boolean | void;
  onDelete?: () => void;
  /** Elimina esta sesión y sus repeticiones posteriores. */
  onDeleteFuture?: () => void;
}

const NONE = "__none";


export function HuecoPanel({
  inst,
  servicioNombre,
  color,
  trainerNombre,
  trainers = [],
  servicios = [],
  isNew = false,
  reservas,
  queueKey = null,
  queueSessionId = null,
  queueCount = 0,
  estadoInicial,
  porConfirmarInicial = false,
  notasIniciales,
  plazasIniciales = null,
  slotInstanceId,
  fillSessionId,
  grupoManual,
  canceladasIds,
  onClose,
  onSave,
  onDelete,
  onDeleteFuture,
}: Props) {
  const qc = useQueryClient();
  const { horario, specialsMap, colores } = useCenterConfig();
  const behavior = useBehaviorConfig();
  const graceMs = Math.max(0, behavior.graciaAutoRealizadaMin) * 60 * 1000;
  const fechaInst = inst?.fecha;
  const finInst = inst ? hhmm(inst.hora_fin) : "";
  const [tab, setTab] = useState<Pestana>("reservados");
  const initialTabPending = useRef(true);
  function chooseTab(next: Pestana) {
    initialTabPending.current = false;
    setTab(next);
  }
  const [horaInicio, setHoraInicio] = useState("");
  const [horaFin, setHoraFin] = useState("");
  const [trainerId, setTrainerId] = useState<string | null>(null);
  // Sesión de Prueba por cliente: id de fila guardada / id de cliente nuevo → activado.
  const [pruebaRows, setPruebaRows] = useState<Record<string, boolean>>({});
  const [pruebaNuevos, setPruebaNuevos] = useState<Record<string, boolean>>({});
  const [manualPorConfirmar, setPorConfirmar] = useState(false);
  const { confirm, dialog: cancelDialog } = useConfirm();
  const [repeatWeeks, setRepeatWeeks] = useState(0);
  const [notas, setNotas] = useState("");
  const [plazasOverride, setPlazasOverride] = useState<number | null>(null);
  const [editPlazas, setEditPlazas] = useState(false);
  const [plazasTexto, setPlazasTexto] = useState("");
  const [pickerValues, setPickerValues] = useState<(string | null)[]>([]);
  const [pickerTexts, setPickerTexts] = useState<string[]>([]);
  const porConfirmar = manualPorConfirmar || noteOnlySessionPending(notas, pickerValues, draftClientNames(pickerValues, pickerTexts));
  const estado = automaticSessionState(inst?.fecha ?? "", `${horaFin || finInst}:00`, behavior.graciaAutoRealizadaMin, porConfirmar);
  const [draftCancelled, setDraftCancelled] = useState<DraftCancellation[]>([]);
  const [noContLocal, setNoContLocal] = useState<Record<string, boolean>>({});
  const [saving, setSaving] = useState(false);
  const [queueDraft, setQueueDraft] = useState<QueueDraftClient[]>([]);
  const [servicioSlug, setServicioSlug] = useState("");
  const [perfilCliente, setPerfilCliente] = useState<Client | null>(null);
  const [removedIds, setRemovedIds] = useState<string[]>([]);
  const [immediatelyRemovedIds, setImmediatelyRemovedIds] = useState<string[]>([]);
  const [removalReasons, setRemovalReasons] = useState<Record<string, string>>({});
  const [pendientes, setPendientes] = useState<PanelReserva[]>([]);
  const [reservasSnapshot, setReservasSnapshot] = useState<{ key: string | null; rows: PanelReserva[] }>({ key: null, rows: [] });
  const editorKey = inst ? `${inst.id}|${inst.fecha}` : null;
  const editorSnapshot = retainSessionEditorRows(reservasSnapshot, editorKey, reservas);
  // Reset with the editor identity, not with saving: successful cache writes
  // must never become extra rows in the still-visible draft or closing frame.
  if (editorSnapshot !== reservasSnapshot) setReservasSnapshot(editorSnapshot);
  // Una fila reutilizada para otro cliente se muestra con su cliente nuevo hasta que llega el refresco.
  const reservasAll = useMemo(() => {
    const source = editorSnapshot.rows;
    const vigentes = source.map((r) => pendientes.find((x) => x.id === r.id) ?? r);
    return [...vigentes, ...pendientes.filter((p) => !source.some((r) => r.id === p.id))];
  }, [editorSnapshot.rows, pendientes]);
  const reservasVisibles = reservasAll.filter((r) => !removedIds.includes(r.id) && !immediatelyRemovedIds.includes(r.id));
  const puedeMarcarPorConfirmar = canEditSessionPending(estado, reservasVisibles.some((r) => r.online === true), porConfirmarInicial, isOutsideOpening(inst?.fecha ?? "", horaInicio, horaFin, horario, specialsMap));
  async function quitarCliente(reserva: PanelReserva) {
    // The explicit online withdrawal is immediate only for a propagated slot.
    if (reserva.online) {
      let reason = "";
      const ok = await confirm({ title: "Cancelar la reserva", description: `Se cancelará la reserva que ${reserva.clients?.nombre ?? "este cliente"} hizo de forma online.`, confirmText: "Cancelar reserva", textInput: { label: "Motivo de la cancelación", required: true, onConfirm: (value) => { reason = value.trim(); } } });
      if (!ok) return;
      if (immediateOnlineRemoval(true, slotInstanceId === null ? null : slotInstanceId ?? inst?.id) && !grupoManual) {
        setSaving(true);
        try {
          await removeOnlineReservationNow(qc, reserva.id, reason);
          setImmediatelyRemovedIds((old) => [...new Set([...old, reserva.id])]);
          toast.success("Reserva cancelada");
        } catch (error) {
          toast.error(error instanceof Error ? error.message : "No se pudo cancelar la reserva");
        } finally { setSaving(false); }
        return;
      }
      setRemovalReasons((old) => ({ ...old, [reserva.id]: reason }));
    }
    setRemovedIds((old) => [...new Set([...old, reserva.id])]);
  }
  const { data: allClients = [] } = useQuery({ queryKey: ["clients"], queryFn: async () => (await supabase.from("clients").select("*")).data as Client[] ?? [] });
  const abrirPerfil = (clientId: string | null | undefined) => {
    const c = allClients.find((x) => x.id === clientId);
    if (c) setPerfilCliente(c);
  };

  const esPruebaReserva = (r: PanelReserva) => pruebaRows[r.id] ?? !!r.prueba;
  const pruebaItem = (activo: boolean, toggle: () => void) => (
    <DropdownMenuItem onSelect={toggle}><FlaskConical />{activo ? "Quitar Sesión de Prueba" : "Sesión de Prueba"}</DropdownMenuItem>
  );

  useEffect(() => {
    if (!inst) return;
    initialTabPending.current = true;
    setTab(sessionInitialTab(reservedSessionPlaces(reservas), queueCount, estadoInicial === "cancelada"));
    setPlazasOverride(plazasIniciales ?? null);
    setEditPlazas(false);
    setHoraInicio(hhmm(inst.hora_inicio));
    setHoraFin(hhmm(inst.hora_fin));
    setTrainerId(inst.trainer_id);
    setPruebaRows({});
    setPruebaNuevos({});
    setPorConfirmar(porConfirmarInicial);
    setRepeatWeeks(0);
    setNotas(sessionSharedNote({ ...(estadoInicial ? { estado: estadoInicial } : {}), ...(notasIniciales !== undefined ? { incidencia: notasIniciales } : {}) }) ?? "");
    setServicioSlug(inst.servicio_slug);
    setPickerValues([]);
    setPickerTexts([]);
    setDraftCancelled([]);
    setQueueDraft([]);
    setNoContLocal({});
    setRemovedIds([]);
    setImmediatelyRemovedIds([]);
    setRemovalReasons({});
    setPendientes([]);
  }, [inst?.id, inst?.fecha]);

  const { data: extra } = useQuery({
    queryKey: ["hueco-panel", inst?.id, inst?.fecha, inst?.hora_inicio, canceladasIds?.join(","), queueKey],
    enabled: !!inst,
    staleTime: 0,
    refetchOnMount: "always",
    refetchInterval: 15_000,
    queryFn: async () => {
      if (!inst) return { cola: [], cancelados: [] };
      const [cola, canc] = await Promise.all([
        supabase.from("reserva_cola").select("id,client_id,clave,estado,expira_at,created_at").eq("fecha", inst.fecha).in("estado", ["en_cola", "ofrecida"]).order("created_at").order("id"),
        supabase.from("sessions").select("id,client_id,titulo,hora_inicio,servicio_slug,slot_instance_id,recurrencia_id,hora_fin,no_contabilizar,cancelada_online_sin_cargo,cancelada_online_at,incidencia,clients(nombre)").eq("fecha", inst.fecha).eq("estado", "cancelada"),
      ]);
      const colaRows = (cola.data ?? [])
        .filter((c) => queueKey !== null && normalizeQueueKey(c.clave) === queueKey);
      const nombres = new Map<string, string>();
      if (colaRows.length) {
        const { data } = await supabase.from("clients").select("id,nombre").in("id", colaRows.map((c) => c.client_id));
        for (const c of data ?? []) nombres.set(c.id, c.nombre);
      }
      const cancelados = ((canc.data ?? []) as any[]).filter((s) =>
        canceladasIds !== undefined && slotInstanceId === null
          ? canceladasIds.includes(s.id) || (grupoManual?.recurrenciaId && s.recurrencia_id === grupoManual.recurrenciaId && hhmm(s.hora_inicio) === hhmm(inst.hora_inicio) && hhmm(s.hora_fin) === hhmm(inst.hora_fin))
          : s.slot_instance_id ? s.slot_instance_id === inst.id : hhmm(s.hora_inicio) === hhmm(inst.hora_inicio) && s.servicio_slug === inst.servicio_slug,
      );
      return {
        cola: colaRows.map((c) => ({ id: c.id, clientId: c.client_id, nombre: nombres.get(c.client_id) ?? "Cliente", estadoCola: c.estado, expiraAt: c.expira_at })),
        cancelados: cancelados.map((s) => ({ id: s.id as string, clientId: s.client_id as string | null, nombre: (s.clients?.nombre ?? s.titulo ?? "Cliente") as string, cancelledAt: s.cancelada_online_at as string | null, sinCargoOnline: !!s.cancelada_online_sin_cargo, noContabilizar: !!s.no_contabilizar, incidencia: s.incidencia as string | null })),
      };
    },
  });

  useEffect(() => {
    if (!inst || !extra || !initialTabPending.current) return;
    initialTabPending.current = false;
    setTab(sessionInitialTab(reservedSessionPlaces(reservas), extra.cola.length, estadoInicial === "cancelada"));
  }, [inst?.id, inst?.fecha, extra]);

  const capacidadServicio = Math.max(1, servicios.find((service) => service.slug === servicioSlug)?.capacidad_default ?? inst?.capacidad ?? 1);
  const capacidad = Math.max(1, plazasOverride ?? capacidadServicio);
  function confirmarPlazas() {
    const n = Number.parseInt(plazasTexto, 10);
    if (Number.isFinite(n) && n >= 1) setPlazasOverride(n === capacidadServicio ? null : Math.min(n, 99));
    setEditPlazas(false);
  }
  const selectedNewCount = pickerValues.filter(Boolean).length;
  const places = sessionPlaces(capacidad, reservedSessionPlaces(reservasVisibles) + selectedNewCount);
  useEffect(() => {
    if (saving) return;
    const rows = capacidad - reservasVisibles.length;
    setPickerValues((old) => resizeClientPickerRows(old, rows));
    setPickerTexts((old) => resizeClientPickerRows(old, rows).map((t) => t ?? ""));
  }, [capacidad, reservasVisibles.length, inst?.id, saving]);

  async function pedirCancelacion(reserva: PanelReserva) {
    if (!reserva.client_id && !reserva.titulo) return;
    let incidencia = "";
    if (!(await confirm({ title: clientCancellationTitle(reserva.clients?.nombre ?? reserva.titulo), confirmText: "Cliente Cancela", cancelText: "Cerrar", textInput: { label: "Incidencia", onConfirm: (value) => { incidencia = value; } } }))) return;
    const cancellation: DraftCancellation = {
      id: reserva.id, sessionId: reserva.id, clientId: reserva.client_id ?? "",
      incidencia,
      noContabilizar: clientCancellationFields(reserva.pending ?? porConfirmar, behavior.cancelacionDefaultNoContabilizar).no_contabilizar,
    };
    setRemovedIds((old) => [...new Set([...old, reserva.id])]);
    setDraftCancelled((old) => [...old.filter((c) => c.id !== reserva.id), cancellation]);
    chooseTab("cancelados");
  }
  const listas: Record<Pestana, { id: string; clientId?: string | null; nombre: string; reserva?: PanelReserva; noContabilizar?: boolean; sinCargoOnline?: boolean; cancelledAt?: string | null; incidencia?: string | null; estadoCola?: string; expiraAt?: string | null }[]> = {
    reservados: reservasVisibles.map((r) => ({ id: r.id, clientId: r.client_id, nombre: r.clients?.nombre ?? r.titulo ?? "Cliente", unregistered: !r.client_id && !!r.titulo, reserva: r })),
    cola: extra?.cola ?? [],
    cancelados: [...(isNew ? [] : extra?.cancelados ?? []).map((c) => ({ ...c, noContabilizar: noContLocal[c.id] ?? c.noContabilizar })), ...draftCancelled.map((c) => ({ id: c.id, clientId: c.clientId, nombre: allClients.find((client) => client.id === c.clientId)?.nombre ?? reservasAll.find((r) => r.id === c.sessionId)?.titulo ?? "Cliente", noContabilizar: c.noContabilizar, incidencia: c.incidencia ?? null }))],
  };

  async function cancelarSeleccion(clientId: string, row: number) {
    let incidencia = "";
    const nombre = allClients.find((c) => c.id === clientId)?.nombre;
    if (!(await confirm({ title: clientCancellationTitle(nombre), confirmText: "Cliente Cancela", cancelText: "Cerrar", textInput: { label: "Incidencia", onConfirm: (value) => { incidencia = value; } } }))) return;
    const result = cancelDraftClient(pickerValues, draftCancelled, clientId, porConfirmar, behavior.cancelacionDefaultNoContabilizar, incidencia);
    setPickerValues(result.selected);
    setDraftCancelled(result.cancelled);
    chooseTab("cancelados");
  }

  async function quitarSeleccion(clientId: string, row: number) {
    setPickerValues((old) => old.map((id, index) => index === row && id === clientId ? null : id));
  }

  async function guardar() {
    if (!inst || !onSave || saving) return;
    if (!horaInicio || !horaFin || horaFin <= horaInicio) {
      toast.error("Revisa las horas de la sesión");
      return;
    }
    setSaving(true);
    try {
      const clientNames = draftClientNames(pickerValues, pickerTexts);
      const result = await onSave({ queueClientIds: queueDraft.map((row) => row.id), servicioSlug, horaInicio, horaFin, trainerId, estado, pruebaSessionIds: reservasVisibles.filter(esPruebaReserva).map((r) => r.id), pruebaClientIds: pickerValues.filter((id): id is string => !!id && !!pruebaNuevos[id]), porConfirmar, repeatWeeks, notas, clientIds: pickerValues.filter((id): id is string => !!id), clientNames, cancelledClients: draftCancelled, removedSessionIds: removedIds.filter((id) => !draftCancelled.some((c) => c.sessionId === id)), removalReasons, noContabilizar: noContLocal, plazas: plazasOverride });
      if (result !== false) {
        // Las listas de cola/cancelados quedan en caché por hueco: se refrescan
        // para que, al reabrir, los clientes recién cancelados aparezcan ya.
        void qc.invalidateQueries({ queryKey: ["hueco-panel"] });
        onClose();
      }
    } finally {
      setSaving(false);
    }
  }

  // El punto de la cabecera siempre sigue el color del servicio elegido,
  // sea cual sea el estado de la sesión.
  const dotColor = servicioColorOf(colores, servicioSlug || null) ?? color;
  const fechaDia = inst
    ? new Intl.DateTimeFormat("es-ES", { weekday: "long" }).format(new Date(`${inst.fecha}T12:00:00`))
    : "";
  const iniciales = (nombre: string) => nombre
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((parte) => parte.charAt(0).toUpperCase())
    .join("");

  return (
    <>
    <Dialog open={!!inst} onOpenChange={(open) => !open && onClose()}>
      <DialogContent onKeyDown={enterToSave(guardar)} className="flex max-h-[calc(100dvh-1.5rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-lg [&>button.absolute]:!bg-transparent [&>button.absolute]:!text-primary-foreground [&>button.absolute]:opacity-90 [&>button.absolute_svg]:h-5 [&>button.absolute_svg]:w-5">
        {inst && (
          <>
            <DialogDescription className="sr-only">Detalle y edición de la sesión</DialogDescription>
            <div className="relative shrink-0 bg-primary px-6 pb-5 pt-5 text-primary-foreground">
              <div className="mb-4 flex min-w-0 items-center gap-3 pr-7">
                <DialogTitle className="flex min-w-0 items-center gap-2.5 text-lg">
                  <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: dotColor }} />
                  {servicios.length > 0 ? (
                    <Select value={servicioSlug} onValueChange={setServicioSlug}>
                      <SelectTrigger className="h-8 w-auto min-w-0 max-w-72 justify-start gap-1.5 border-0 bg-transparent px-0 text-lg font-semibold text-primary-foreground shadow-none focus:ring-0 [&>span]:line-clamp-1"><SelectValue /></SelectTrigger>
                      <SelectContent>{servicios.map((service) => <SelectItem key={service.slug} value={service.slug}>{service.nombre}</SelectItem>)}</SelectContent>
                    </Select>
                  ) : <span className="truncate">{servicioNombre}</span>}
                </DialogTitle>
                {editPlazas ? (
                  <span className="flex shrink-0 items-center gap-1 text-sm font-normal text-primary-foreground/65">
                    ({places.reserved}/
                    <Input
                      aria-label="Plazas disponibles"
                      type="number"
                      min={1}
                      max={99}
                      autoFocus
                      value={plazasTexto}
                      onChange={(e) => setPlazasTexto(e.target.value)}
                      onBlur={confirmarPlazas}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); confirmarPlazas(); }
                        if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setEditPlazas(false); }
                      }}
                      className="h-6 w-10 border-0 bg-primary-foreground/10 p-0 text-center text-sm text-primary-foreground shadow-none [appearance:textfield] focus-visible:ring-1 focus-visible:ring-primary-foreground/40 [&::-webkit-inner-spin-button]:appearance-none"
                    />)
                  </span>
                ) : (
                  <span className="flex shrink-0 items-center gap-1 text-sm font-normal text-primary-foreground/65">
                    ({places.label})
                    <button
                      type="button"
                      aria-label="Editar plazas disponibles"
                      title="Editar plazas disponibles"
                      onClick={() => { setPlazasTexto(String(capacidad)); setEditPlazas(true); }}
                      className="rounded p-0.5 text-primary-foreground/60 hover:text-primary-foreground"
                    >
                      <Pencil className="h-3 w-3" />
                    </button>
                  </span>
                )}
              </div>

              <div className="mb-4 flex flex-wrap items-center gap-2">
                <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-sm font-medium">
                  <span className="whitespace-nowrap text-primary-foreground/85">{fechaDia.charAt(0).toUpperCase() + fechaDia.slice(1)}. {formatDateShort(inst.fecha)}</span>
                  <span className="mx-0.5 text-primary-foreground/40">·</span>
                  <div className="flex flex-wrap items-center gap-2">
                  <div className="flex shrink-0 items-center gap-1">
                    <Input
                      aria-label="Hora de inicio"
                      type="time"
                      value={horaInicio}
                      onChange={(e) => setHoraInicio(e.target.value)}
                      className="h-7 w-[3rem] shrink-0 border-0 bg-transparent p-0 [&::-webkit-calendar-picker-indicator]:hidden [&::-webkit-datetime-edit]:p-0 [&::-webkit-datetime-edit-fields-wrapper]:p-0 [&::-webkit-datetime-edit-ampm-field]:hidden text-center text-sm font-semibold tabular-nums text-primary-foreground shadow-none focus-visible:ring-1 focus-visible:ring-primary-foreground/40"
                    />
                    <span className="text-primary-foreground/45">—</span>
                    <Input
                      aria-label="Hora de fin"
                      type="time"
                      value={horaFin}
                      onChange={(e) => setHoraFin(e.target.value)}
                      className="h-7 w-[3rem] shrink-0 border-0 bg-transparent p-0 [&::-webkit-calendar-picker-indicator]:hidden [&::-webkit-datetime-edit]:p-0 [&::-webkit-datetime-edit-fields-wrapper]:p-0 [&::-webkit-datetime-edit-ampm-field]:hidden text-center text-sm font-semibold tabular-nums text-primary-foreground shadow-none focus-visible:ring-1 focus-visible:ring-primary-foreground/40"
                    />
                  </div>
                  <Select value={trainerId ?? NONE} onValueChange={(v) => setTrainerId(v === NONE ? null : v)}>
                    <SelectTrigger className="ml-2 h-8 w-auto max-w-36 rounded-full border-primary-foreground/20 bg-primary-foreground/10 px-2 text-xs text-primary-foreground shadow-none focus:ring-0">
                      <SelectValue placeholder="Sin entrenador" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NONE}>Sin entrenador</SelectItem>
                      {activeTrainerOptions(trainers).map((t) => <SelectItem key={t.id} value={t.id}>{t.nombre}</SelectItem>)}
                    </SelectContent>
                  </Select>
                  </div>
                </div>
              </div>

              <FueraHorarioAviso show={isOutsideOpening(inst.fecha, horaInicio, horaFin, horario, specialsMap)} />

            </div>

            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 py-5">
              <h3 className="text-[11px] font-bold uppercase text-muted-foreground">Clientes</h3>
              <div className="grid grid-cols-3 border-b">
                {(["reservados", "cola", "cancelados"] as Pestana[]).map((key) => {
                  const label = key === "reservados" ? "Reservados" : key === "cola" ? "En cola" : "Cancelados";
                  const count = listas[key].length + (key === "reservados" ? selectedNewCount : key === "cola" ? queueDraft.length : 0);
                  // El contador se rellena de color solo cuando hay clientes: en cola
                  // (ámbar) y cancelados (el color configurado para cancelaciones).
                  // Reservados mantiene siempre su apariencia neutra.
                  const relleno =
                    count > 0
                      ? key === "cola"
                        ? "#F5A524"
                        : key === "cancelados"
                          ? estadoColorOf(colores, "cancelada")
                          : null
                      : null;
                  return (
                    <Button key={key} type="button" variant="ghost" aria-pressed={tab === key} onClick={() => chooseTab(key)} className={cn("h-9 rounded-none border-b-2 px-1 text-xs sm:px-3", tab === key ? "border-primary text-primary" : "border-transparent text-muted-foreground")}>
                      <span className="truncate">{label}</span>
                      <span style={relleno ? { backgroundColor: relleno } : undefined} className={cn("ml-1 flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-[10px]", relleno ? "text-primary-foreground" : tab === key ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground")}>{count}</span>
                    </Button>
                  );
                })}
              </div>

              <div className="space-y-2">
                {listas[tab].map((item) => item.reserva && item.reserva.client_id && tab !== "cancelados" ? (
                  <div key={item.id} className="flex min-w-0 items-start gap-2">
                    <div className="relative min-w-0 flex-1 [&>div>div>input]:rounded-l-none"><SessionClientStripe clientId={item.reserva.client_id} servicioSlug={servicioSlug} prueba={esPruebaReserva(item.reserva as PanelReserva)} /><ClientPicker
                      hideClearButton
                      value={item.reserva.client_id}
                      showRemainingSessions={behavior.mostrarSesionesRestantesEnSesion}
                      servicioSlug={servicioSlug}
                      onChange={(clientId) => {
                        if (!clientId) void quitarCliente(item.reserva as PanelReserva);
                      }}
                      onNameClick={(c) => setPerfilCliente(c)}
                    /></div>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild><Button variant="ghost" size="icon" className="h-10 w-8 shrink-0" aria-label={`Opciones de ${item.nombre}`} title="Opciones del cliente"><MoreHorizontal className="h-4 w-4" /></Button></DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onSelect={() => void quitarCliente(item.reserva as PanelReserva)}><UserMinus />Quitar cliente</DropdownMenuItem>
                        {pruebaItem(esPruebaReserva(item.reserva as PanelReserva), () => { const r = item.reserva as PanelReserva; setPruebaRows((old) => ({ ...old, [r.id]: !esPruebaReserva(r) })); })}
                        <DropdownMenuItem onSelect={() => void pedirCancelacion(item.reserva as PanelReserva)} className="text-destructive focus:bg-destructive/10 focus:text-destructive"><Ban />Cliente Cancela</DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                ) : (
                  <div key={item.id} className="relative rounded-md border bg-muted/35 px-3">
                    <div className="flex min-h-10 items-center justify-between gap-2 py-1.5">
                    {tab === "reservados" && <SessionClientStripe clientId={item.clientId} servicioSlug={servicioSlug} prueba={!!item.reserva && esPruebaReserva(item.reserva as PanelReserva)} fullHeight />}
                    <button type="button" onClick={() => abrirPerfil(item.clientId)} className="min-w-0 break-words text-left text-sm font-medium hover:underline">{item.nombre}</button>
                    {tab === "cola" && <div className="ml-auto flex shrink-0 items-center gap-1"><QueueOfferStatus estado={item.estadoCola} expiraAt={item.expiraAt} /><QueueRemoveMenu colaId={item.id} nombre={item.nombre} /></div>}
                    {"unregistered" in item && !!item.unregistered && <span className="shrink-0 rounded border border-dashed px-1 text-[10px] text-muted-foreground">No registrado</span>}
                    {tab === "reservados" && "reserva" in item && !!item.reserva && <DropdownMenu>
                      <DropdownMenuTrigger asChild><Button variant="ghost" size="icon" className="ml-auto h-8 w-8 shrink-0" aria-label={`Opciones de ${item.nombre}`} title="Opciones del cliente"><MoreHorizontal className="h-4 w-4" /></Button></DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onSelect={() => void quitarCliente(item.reserva as PanelReserva)}><UserMinus />Quitar cliente</DropdownMenuItem>
                        {pruebaItem(esPruebaReserva(item.reserva as PanelReserva), () => { const r = item.reserva as PanelReserva; setPruebaRows((old) => ({ ...old, [r.id]: !esPruebaReserva(r) })); })}
                        <DropdownMenuItem onSelect={() => void pedirCancelacion(item.reserva as PanelReserva)} className="text-destructive focus:bg-destructive/10 focus:text-destructive"><Ban />Cliente Cancela</DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>}
                    {tab === "cancelados" && (
                      <OnlineNoChargeHint locked={!!item.sinCargoOnline}>
                      <label className={cn("flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground", item.sinCargoOnline ? "cursor-not-allowed" : "cursor-pointer")}>
                        <Checkbox
                          checked={!!item.noContabilizar}
                          disabled={item.sinCargoOnline}
                          onCheckedChange={(value) => {
                            if (draftCancelled.some((c) => c.id === item.id)) setDraftCancelled((old) => old.map((c) => c.id === item.id ? { ...c, noContabilizar: !!value } : c));
                            else setNoContLocal((old) => ({ ...old, [item.id]: !!value }));
                          }}
                        />
                        No contabilizar
                      </label>
                      </OnlineNoChargeHint>
                    )}
                    </div>
                    {tab === "cancelados" && <OnlineCancellationTime value={item.cancelledAt} />}
                    {tab === "cancelados" && item.incidencia?.trim() && <div className="border-t pb-2 pt-2 text-xs"><span className="font-medium text-muted-foreground">Incidencia</span><p className="mt-1 whitespace-pre-wrap break-words">{item.incidencia}</p></div>}
                  </div>
                ))}
                {tab === "cola" && <QueueDraftPicker rows={queueDraft} onChange={setQueueDraft} servicioSlug={servicioSlug} />}
                {tab === "reservados" && pickerValues.map((value, row) => (
                  <div key={`free-${row}`} className="flex min-w-0 items-start gap-2"><div className="relative min-w-0 flex-1 [&>div>div>input]:rounded-l-none"><SessionClientStripe clientId={value} servicioSlug={servicioSlug} prueba={!!value && !!pruebaNuevos[value]} />
                    <ClientPicker
                      hideClearButton
                      value={value}
                      showRemainingSessions={behavior.mostrarSesionesRestantesEnSesion}
                      servicioSlug={servicioSlug}
                      autoFocus={row === 0}
                      onTextChange={(t) => setPickerTexts((old) => old.map((item, index) => index === row ? t : item))}
                      onChange={(clientId) => {
                        setPickerValues((old) => old.map((item, index) => index === row ? clientId : item));
                      }}
                      onNameClick={(c) => setPerfilCliente(c)}
                    /></div>
                    {value && <DropdownMenu>
                      <DropdownMenuTrigger asChild><Button variant="ghost" size="icon" className="h-10 w-8 shrink-0" aria-label="Opciones del cliente" title="Opciones del cliente"><MoreHorizontal className="h-4 w-4" /></Button></DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onSelect={() => void quitarSeleccion(value, row)}><UserMinus />Quitar cliente</DropdownMenuItem>
                        {pruebaItem(!!pruebaNuevos[value], () => setPruebaNuevos((old) => ({ ...old, [value]: !old[value] })))}
                        <DropdownMenuItem className="text-destructive focus:bg-destructive/10 focus:text-destructive" onSelect={() => void cancelarSeleccion(value, row)}><Ban />Cliente Cancela</DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>}
                  </div>
                ))}
              </div>

              {tab === "reservados" && (
                <>
                  <div className="flex items-start gap-3">
                    <div className="space-y-1.5">
                      <Label htmlFor="panel-repeat" className="text-[10px] font-bold uppercase text-muted-foreground">Repetir semanas</Label>
                      <Input id="panel-repeat" type="number" min={0} max={52} value={repeatWeeks || ""} placeholder="0" onChange={(e) => setRepeatWeeks(Number(e.target.value) || 0)} className="h-9 w-24" />
                    </div>
                    <div className="flex-1 space-y-1.5">
                      <Label htmlFor="panel-notas" className="text-[10px] font-bold uppercase text-muted-foreground">Notas</Label>
                      <Input id="panel-notas" value={notas} onChange={(e) => setNotas(e.target.value)} className="h-9 rounded-lg" />
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {puedeMarcarPorConfirmar ? (
                      <TooltipProvider delayDuration={150}>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <span className="flex items-center gap-2">
                              <Checkbox id="panel-confirmar" checked={estado === "reservada" && porConfirmar} onCheckedChange={(value) => { if (puedeMarcarPorConfirmar) setPorConfirmar(!!value); }} />
                              <Label htmlFor="panel-confirmar" className="cursor-pointer text-sm">Por confirmar</Label>
                            </span>
                          </TooltipTrigger>
                          <TooltipContent side="top">Mientras esta casilla esté activada, la sesión no se contabiliza.</TooltipContent>
                        </Tooltip>
                      </TooltipProvider>
                    ) : (
                      <TooltipProvider delayDuration={150}>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <span className="flex cursor-not-allowed items-center gap-2" aria-disabled="true">
                              <Checkbox id="panel-confirmar" disabled checked={estado === "reservada" && porConfirmar} tabIndex={-1} />
                              <span className="text-sm text-muted-foreground">Por confirmar</span>
                            </span>
                          </TooltipTrigger>
                          <TooltipContent side="top" className="whitespace-nowrap">No se puede poner como pendiente una sesión ya confirmada</TooltipContent>
                        </Tooltip>
                      </TooltipProvider>
                    )}
                  </div>
                </>
              )}
            </div>

            <DialogFooter className="shrink-0 border-t bg-muted/30 px-6 py-4 sm:justify-between">
              <div className="flex gap-1">
                {onDelete && <Button variant="ghost" className="text-xs font-bold uppercase text-destructive hover:text-destructive" onClick={onDelete}>Eliminar sesión</Button>}
                {onDeleteFuture && <Button variant="ghost" className="text-xs font-bold uppercase text-destructive hover:text-destructive" onClick={onDeleteFuture}>Eliminar sesiones futuras</Button>}
              </div>
              <Button disabled={!onSave || saving} onClick={guardar}>Guardar</Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
    {cancelDialog}
    <ClientDetailsDialog client={perfilCliente} defaultTab="calendario" onOpenChange={(o) => { if (!o) setPerfilCliente(null); }} />
    </>
  );
}