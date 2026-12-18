import { OnlineCancellationTime } from "./online-cancellation-time";
import { noteOnlySessionPending } from "@/lib/note-only-session";
import { OnlineNoChargeHint } from "./online-no-charge-hint";
import { saveReservedSessionNote } from "./save-reserved-session-note";
import { QueueOfferStatus } from "./queue-offer-status";
import { QueueDraftPicker, QueueRemoveMenu, saveQueueDraft } from "./session-queue-editor";
import { queueSavedSessionId, type QueueDraftClient } from "@/lib/session-queue-draft";
import { manualQueueKeyFor } from "@/lib/manual-queue-key";
import { offerManualQueuePlaces } from "./offer-manual-queue";
import { removeOnlineReservationNow } from "./cancel-online-reservation";
import { immediateOnlineRemoval } from "./remove-session-client";
import { sessionReplacementId } from "@/lib/session-replacement";
import { sessionEditorMembers } from "@/lib/agenda-presentation-members";
import { newCancellationIncidence } from "@/lib/reserved-session-note";
import { SessionClientStripe } from "@/components/clients/session-client-stripe";
import { sessionSharedNote } from "@/lib/session-note-presentation";
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { enterToSave } from "@/lib/enter-to-save";
import { MoreHorizontal, Ban, UserMinus, FlaskConical } from "lucide-react";
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { clientCancellationFields } from "@/lib/session-state";
import { cancelDraftClient, draftClientNames, draftSessionMembers, sessionIncidenceEdits, sessionClientPickerDraft, type DraftCancellation } from "@/lib/session-draft-clients";
import { isOnlyClientCancellation } from "@/lib/session-scope-ask";
import { missingSessionRepetitions } from "@/lib/session-repetitions";
import { commitAgendaRows } from "@/lib/agenda-session-cache";
import { automaticSessionState } from "@/lib/session-state";
import { sessionPlaces } from "@/lib/session-places";
import { refreshAgenda } from "@/lib/agenda-session-cache";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { supabase, type Trainer, type Session, type SesionEstado, ESTADO_LABEL, type Client } from "@/lib/db";
import { useQueryClient } from "@tanstack/react-query";
import { ClientPicker } from "@/components/clients/client-picker";
import { ClientDetailsDialog } from "@/components/clients/client-details-dialog";
import { formatDateISO } from "./types";
import { toast } from "sonner";
import { useBehaviorConfig } from "@/lib/behavior-config";
import { useCenterConfig, isOutsideOpening } from "@/lib/center-schedule";
import { FueraHorarioAviso } from "@/components/fuera-horario-aviso";
import { useServicios } from "@/lib/servicios";
import {
  notificarReservasCanceladas,
  notificarSesionesAsignadas,
  resolverReservaPendiente,
  marcarReservaPorConfirmar,
} from "@/lib/notificaciones.functions";
import { useConfirm } from "@/components/confirm-dialog";
import { formatDateShort } from "@/lib/utils";
import { activeTrainerOptions } from "@/lib/trainer-availability";
import { canEditSessionPending, isSelfBooking, normalizeQueueKey, sessionQueueKey } from "./online-booking";
import { clientCancellationTitle, requiresDeletionReason } from "@/lib/centre-cancellation";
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
  open: boolean;
  onClose: () => void;
  session: Partial<Session> | null;
  trainers: Trainer[];
}

export function SessionDialog({ open, onClose, session, trainers }: Props) {
  const qc = useQueryClient();
  const isNew = !session?.id;
  const { confirm, dialog: confirmDialog } = useConfirm();
  const [clientId, setClientId] = useState<string | null>(null);
  const [trainerId, setTrainerId] = useState<string | null>(null);

  const [esPrueba, setEsPrueba] = useState(false);
  const [incidencia, setIncidencia] = useState("");
  const [grupo, setGrupo] = useState(false);
  const [servicioSlug, setServicioSlug] = useState<string>("");
  const [groupClientIds, setGroupClientIds] = useState<(string | null)[]>([]);
  const [queueDraft, setQueueDraft] = useState<QueueDraftClient[]>([]);
  const [groupClientNames, setGroupClientNames] = useState<string[]>([]);
  const [initializedSessionId, setInitializedSessionId] = useState<string | null>(null);
  const initializedMembersRef = useRef<string | null>(null);
  const [repeatWeeks, setRepeatWeeks] = useState(0);
  const [horaInicio, setHoraInicio] = useState("");
  const [horaFin, setHoraFin] = useState("");
  const [nombreLibre, setNombreLibre] = useState("");
  const [pickerResetKey, setPickerResetKey] = useState(0);
  const [noContabilizar, setNoContabilizar] = useState(false);
  const [manualPorConfirmar, setPorConfirmar] = useState(false);
  const porConfirmar = manualPorConfirmar || noteOnlySessionPending(
    incidencia,
    grupo ? groupClientIds : [clientId],
    grupo ? groupNameOnly() : clientId ? [] : [nombreLibre],
  );
  const [scopeAsk, setScopeAsk] = useState(false);
  const [cancelledIds, setCancelledIds] = useState<string[]>([]);
  const [cancelledOverrides, setCancelledOverrides] = useState<Session[]>([]);
  const [draftCancelled, setDraftCancelled] = useState<DraftCancellation[]>([]);
  const [removalReasons, setRemovalReasons] = useState<Record<string, string>>({});
  const [deleteAsk, setDeleteAsk] = useState(false);
  const [perfilCliente, setPerfilCliente] = useState<Client | null>(null);
  const notasRef = useRef<HTMLTextAreaElement>(null);

  function ajustarAlturaNotas() {
    const el = notasRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }

  const recurrenciaId = (session as any)?.recurrencia_id as string | null | undefined;

  // Hermanas futuras en la misma serie (fecha > actual). Solo pedimos el
  // "scope" al editar cuando existen series futuras Y los cambios podrían
  // afectarlas realmente.
  const { data: futureSiblings = [] } = useQuery({
    queryKey: ["series-future-rows", recurrenciaId, session?.fecha],
    queryFn: async () => {
      if (!recurrenciaId || !session?.fecha) return [] as Session[];
      const { data } = await supabase
        .from("sessions")
        .select("*")
        .eq("recurrencia_id", recurrenciaId)
        .gt("fecha", session.fecha);
      return (data ?? []) as Session[];
    },
    enabled: open && !isNew && !!recurrenciaId,
    staleTime: 0,
    gcTime: 0,
    refetchOnMount: "always",
  });
  const isSeries = !isNew && !!recurrenciaId && futureSiblings.length > 0;

  const { data: queueDay = [] } = useQuery({
    queryKey: ["session-editor-queue", session?.fecha],
    enabled: open && !!session?.id && !!session?.fecha,
    staleTime: 0,
    refetchInterval: 15_000,
    queryFn: async () => {
      if (!session?.fecha) return [];
      const { data, error } = await supabase.from("reserva_cola")
        .select("id,client_id,clave,estado,expira_at,clients(nombre)")
        .eq("fecha", session.fecha).in("estado", ["en_cola", "ofrecida"])
        .order("created_at").order("id");
      if (error) throw error;
      return data ?? [];
    },
  });

  // Fetch group members (same recurrencia_id + fecha + hora_inicio) when editing a group.
  const { data: groupMembersData, isFetching: membersFetching } = useQuery({
    queryKey: ["group-members", session?.id, recurrenciaId, session?.fecha, session?.hora_inicio, session?.reemplaza_session_id],
    queryFn: async () => {
      if (!session?.id || !session.fecha) return [] as Session[];
      const { data, error } = await supabase
        .from("sessions")
        .select("*")
        .eq("fecha", session.fecha);
      if (error) throw error;
      const current = (data ?? []).find((row) => row.id === session.id);
      return current ? sessionEditorMembers(current, data ?? []) as Session[] : [];
    },
    enabled: open && !isNew,
    // Siempre datos frescos: si se guardan miembros antiguos en caché, al
    // cambiar un cliente por otro la sesión no se actualizaría correctamente.
    staleTime: 0,
    gcTime: 0,
    refetchOnMount: "always",
  });

  // Sesiones no propagadas: su cola va anclada a una fila exacta del bloque.
  const queueKey = session
    ? sessionQueueKey(session as Session) ?? manualQueueKeyFor(
        [...(session.id ? [session.id] : []), ...(groupMembersData ?? []).map((row) => row.id)],
        queueDay.map((row) => row.clave),
      )
    : null;
  const queueClients = queueKey ? queueDay.filter((row) => normalizeQueueKey(row.clave) === queueKey) : [];

  // Configuración de funcionamiento del centro (para valores por defecto al crear).
  const behaviorCfg = useBehaviorConfig();
  const estado = automaticSessionState(session?.fecha ?? "", `${horaFin}:00`, behaviorCfg.graciaAutoRealizadaMin, porConfirmar);
  const cfgBehaviorRef = useRef(behaviorCfg);
  useEffect(() => {
    cfgBehaviorRef.current = behaviorCfg;
  }, [behaviorCfg]);

  // Filas de esta sesión (o de todo el bloque de grupo) que son reservas del
  // portal del cliente: sirven para avisarle al confirmar, denegar o volver a
  // dejar la reserva pendiente.
  const filasReserva = ((groupMembersData ?? []).length
    ? (groupMembersData as any[])
    : session?.id
      ? [session as any]
      : []) as Array<{ id: string; client_id?: string | null; por_confirmar?: boolean | null; booked_by_user_id?: string | null; booking_tipo?: string | null; estado?: string }>;
  // Solo las reservas online pendientes: si el centro marcó "por confirmar"
  // a mano, eliminar no muestra el cuadro de denegación.
  const pendientesIds = filasReserva
    .filter((r) => r?.por_confirmar && isSelfBooking(r as any))
    .map((r) => r.id);
  const reservasPortalIds = filasReserva
    .filter((r) => r?.booked_by_user_id)
    .map((r) => r.id);

  const { colores, horario, specialsMap } = useCenterConfig();
  const { data: servicios = [] } = useServicios();
  // Servicio de grupos (grupos reducidos) y servicio individual por defecto.
  const servicioGrupo = servicios.find((s) => /grupo/i.test(s.slug));
  const servicioIndividual =
    servicios.find((s) => s.slug === "personal") ?? servicios.find((s) => !/grupo/i.test(s.slug));
  const servicioActual = servicios.find((s) => s.slug === servicioSlug);
  // Las sesiones de prueba solo existen en Entrenamiento personal.
  // Plazas del servicio (definidas en Servicios). 1 plaza = sesión individual.
  const plazas = Math.max(1, servicioActual?.capacidad_default ?? 1);

  function cambiarServicio(slug: string) {
    setServicioSlug(slug);
    const cap = Math.max(1, servicios.find((s) => s.slug === slug)?.capacidad_default ?? 1);
    setGrupo(cap > 1);
  }

  // Si los servicios cargan después de abrir el diálogo, fija el valor por defecto.
  useEffect(() => {
    if (!open || servicioSlug || servicios.length === 0) return;
    setServicioSlug(grupo ? (servicioGrupo?.slug ?? "") : (servicioIndividual?.slug ?? ""));
  }, [open, servicioSlug, servicios.length, grupo, servicioGrupo?.slug, servicioIndividual?.slug]);
  // Mantener `grupo` sincronizado con las plazas del servicio elegido.
  useEffect(() => {
    if (!open || !servicioActual) return;
    setGrupo(plazas > 1);
  }, [open, servicioActual?.slug, plazas]);

  // Sin cliente seleccionado, el nombre de la sesión es el texto libre escrito
  // en el buscador; si se deja vacío se usa el nombre del servicio.

  useEffect(() => {
    initializedMembersRef.current = null;
    setInitializedSessionId(null);
    if (!open) return;
    setCancelledIds([]);
    setCancelledOverrides([]);
    setDraftCancelled([]);
    setQueueDraft([]);
    setRemovalReasons({});
    setClientId(session?.estado === "cancelada" ? null : session?.client_id ?? null);
    setTrainerId(session?.trainer_id ?? null);
    setEsPrueba(session?.estado === "prueba" || (session as any)?.tipo === "prueba");
    setIncidencia(sessionSharedNote(session) ?? "");
    setGrupo((session?.ocupacion ?? 1) === 2);
    setServicioSlug(
      ((session as any)?.servicio_slug as string | null | undefined) ??
        ((session?.ocupacion ?? 1) === 2 ? (servicioGrupo?.slug ?? "") : (servicioIndividual?.slug ?? "")),
    );
    setRepeatWeeks(0);
    setHoraInicio((session?.hora_inicio ?? "").slice(0,5));
    setHoraFin((session?.hora_fin ?? "").slice(0,5));
    setNombreLibre(session?.estado !== "cancelada" && !session?.client_id ? (session?.titulo ?? "") : "");
    setGroupClientNames([]);
    setPickerResetKey((key) => key + 1);

    const isNewSession = !session?.id;
    const cfgBehavior = cfgBehaviorRef.current;
    setNoContabilizar(
      isNewSession
        ? cfgBehavior.cancelacionDefaultNoContabilizar
        : !!(session as any)?.no_contabilizar,
    );
    setPorConfirmar(!!(session as any)?.por_confirmar);
    // Al crear una sesión nueva los clientes siempre empiezan vacíos,
    // sin arrastrar los de la sesión editada anteriormente.
    setGroupClientIds(session?.estado !== "cancelada" && session?.client_id ? [session.client_id] : []);
  }, [open, session]);

  useEffect(() => {
    ajustarAlturaNotas();
  }, [incidencia]);

  // Las plazas de las sesiones con varios clientes salen del servicio
  // (Servicios → capacidad por sesión). Ya no existen grupos con nombre.
  useEffect(() => {
    if (!open || !grupo) return;
    setGroupClientIds((prev) => {
      if (prev.length === plazas) return prev;
      if (prev.length > plazas) return prev.slice(0, plazas);
      const next = [...prev];
      while (next.length < plazas) next.push(null);
      return next;
    });
    setGroupClientNames((prev) => {
      if (prev.length === plazas) return prev;
      if (prev.length > plazas) return prev.slice(0, plazas);
      const next = [...prev];
      while (next.length < plazas) next.push("");
      return next;
    });
  }, [open, grupo, plazas]);

  // Cuando llegan los miembros de la sesión desde BD, rellenar los pickers.
  useEffect(() => {
    if (!open || isNew || !session?.id || membersFetching || !groupMembersData?.length || initializedMembersRef.current === session.id) return;
    // The service determines the picker layout, not the stored ocupacion flag:
    // portal slot bookings can have ocupacion=1 and no recurrence in a multi-place service.
    const draft = sessionClientPickerDraft(groupMembersData, plazas);
    const active = groupMembersData.find((row) => row.estado !== "cancelada");
    setClientId(active?.client_id ?? null);
    setIncidencia(sessionSharedNote(active) ?? "");
    setGroupClientIds(draft.clientIds);
    setNombreLibre(draft.firstName);
    setGroupClientNames(draft.texts);
    initializedMembersRef.current = session.id;
    setInitializedSessionId(session.id);
    setPickerResetKey((key) => key + 1);
  }, [open, isNew, session?.id, groupMembersData, membersFetching, plazas]);


  /** Nombres escritos a mano en huecos de grupo sin cliente registrado. */
  function groupNameOnly(): string[] {
    if (!grupo) return [];
    return draftClientNames(groupClientIds, groupClientIds.map((_, i) => (i === 0 ? nombreLibre : groupClientNames[i] ?? "")));
  }

  /**
   * ¿Aplicar los cambios "a las siguientes" alteraría algo en las sesiones
   * futuras de la serie? Si ya son idénticas a lo que se propagaría, no tiene
   * sentido preguntar por el alcance. El entrenador se excluye porque las
   * repeticiones nacen sin entrenador y se pintan una a una.
   */
  function futureWouldChange(): boolean {
    if (!futureSiblings.length) return false;
    const hi = `${horaInicio}:00`;
    const hf = `${horaFin}:00`;
    const nombreLibreTrim = nombreLibre.trim();
    const sinClientes = grupo ? groupClientIds.every((id) => !id) && groupNameOnly().length === 0 : !clientId;
    // Sin cliente seleccionado, el texto escrito en el buscador actúa como
    // nombre libre; si está vacío se usa el nombre del servicio.
    const tituloDeseado = sinClientes ? (nombreLibreTrim || null) : null;

    const incidenciaDeseada = incidencia || null;
    const localCancellation = !grupo && (session?.estado === "cancelada" || cancelledIds.includes(session?.id ?? ""));

    const byDate = new Map<string, Session[]>();
    for (const r of futureSiblings) {
      const arr = byDate.get(r.fecha!);
      if (arr) arr.push(r);
      else byDate.set(r.fecha!, [r]);
    }

    const sharedDiffers = (r: Session) =>
      (r.hora_inicio ?? null) !== hi ||
      (r.hora_fin ?? null) !== hf ||
      ((r.titulo as string | null) ?? null) !== tituloDeseado ||
      (!localCancellation && ((r.incidencia as string | null) ?? null) !== incidenciaDeseada) ||
      (r.ocupacion ?? 1) !== (grupo ? 2 : 1);

    if (grupo) {
      const desired = new Set(groupClientIds.filter((id): id is string => !!id));
      for (const [, rows] of byDate) {
        if (rows.some(sharedDiffers)) return true;
        const existing = new Set(
          rows.map((r) => r.client_id).filter((id): id is string => !!id),
        );
        if (existing.size !== desired.size) return true;
        for (const id of desired) if (!existing.has(id)) return true;
      }
      return false;
    }

    return futureSiblings.some(
      (r) => sharedDiffers(r) || (r.client_id ?? null) !== (clientId ?? null),
    );
  }

  async function cancelarCliente(row: Session) {
    let note = "";
    const nombre = clientsForCancelled.find((c) => c.id === row.client_id)?.nombre ?? (row.client_id ? undefined : row.titulo ?? undefined);
    if (!(await confirm({ title: clientCancellationTitle(nombre), confirmText: "Cliente Cancela", cancelText: "Cerrar", textInput: { label: "Incidencia", onConfirm: (value) => { note = value; } } }))) return;
    const updated = { ...row, ...clientCancellationFields(row.por_confirmar, behaviorCfg.cancelacionDefaultNoContabilizar), incidencia: newCancellationIncidence(note) } as Session;
    setCancelledIds((old) => [...old, row.id]);
    setCancelledOverrides((old) => [...old.filter((r) => r.id !== row.id), updated]);
    if (row.client_id === clientId) setClientId(null);
    setGroupClientIds((old) => old.map((id) => id === row.client_id ? null : id));
  }

  /** Actions for a hand-written (unregistered) name, matching registered clients. */
  function freeNameMenu(text: string, row: Session | undefined, clear: () => void) {
    const name = text.trim();
    if (!name) return null;
    const savedRow = row && !row.client_id && row.titulo === name && row.estado !== "cancelada" && !cancelledIds.includes(row.id) ? row : undefined;
    return <DropdownMenu><DropdownMenuTrigger asChild><Button size="icon" variant="ghost" aria-label="Opciones del cliente" title="Opciones del cliente"><MoreHorizontal className="h-4 w-4" /></Button></DropdownMenuTrigger><DropdownMenuContent align="end"><DropdownMenuItem onSelect={clear}><UserMinus />Quitar cliente</DropdownMenuItem>{savedRow && <DropdownMenuItem className="text-destructive focus:bg-destructive/10 focus:text-destructive" onSelect={async () => { await cancelarCliente(savedRow); clear(); }}><Ban />Cliente Cancela</DropdownMenuItem>}</DropdownMenuContent></DropdownMenu>;
  }
  function clientMenu(selectedId: string | null, row: Session | undefined, remove: () => void) {
    if (!selectedId) return null;
    const savedRow = row?.client_id === selectedId && row.estado !== "cancelada" && !cancelledIds.includes(row.id) ? row : undefined;
    return <DropdownMenu><DropdownMenuTrigger asChild><Button size="icon" variant="ghost" aria-label="Opciones del cliente" title="Opciones del cliente"><MoreHorizontal className="h-4 w-4" /></Button></DropdownMenuTrigger><DropdownMenuContent align="end"><DropdownMenuItem onSelect={async () => { if (savedRow && !(await confirmOnlineRemoval(savedRow, true))) return; remove(); }}><UserMinus />Quitar cliente</DropdownMenuItem>{!grupo && <DropdownMenuItem onSelect={() => setEsPrueba((v) => !v)}><FlaskConical />{esPrueba ? "Quitar Sesión de Prueba" : "Sesión de Prueba"}</DropdownMenuItem>}<DropdownMenuItem className="text-destructive focus:bg-destructive/10 focus:text-destructive" onSelect={async () => {
      if (savedRow) { await cancelarCliente(savedRow); return; }
      let note = "";
      const nombre = clientsForCancelled.find((c) => c.id === selectedId)?.nombre;
      if (!(await confirm({ title: clientCancellationTitle(nombre), confirmText: "Cliente Cancela", cancelText: "Cerrar", textInput: { label: "Incidencia", onConfirm: (value) => { note = value; } } }))) return;
      const result = cancelDraftClient(grupo ? groupClientIds : [clientId], draftCancelled, selectedId, porConfirmar, behaviorCfg.cancelacionDefaultNoContabilizar, note);
      setDraftCancelled(result.cancelled);
      remove();
    }}><Ban />Cliente Cancela</DropdownMenuItem></DropdownMenuContent></DropdownMenu>;
  }
  async function confirmOnlineRemoval(row: Session, explicitRemoval = false): Promise<boolean> {
    if (!isSelfBooking(row)) return true;
    let motivo = "";
    const name = clientsForCancelled.find((client) => client.id === row.client_id)?.nombre ?? "este cliente";
    const ok = await confirm({ title: "Cancelar la reserva", description: `Se cancelará la reserva que ${name} hizo de forma online.`, confirmText: "Cancelar reserva", textInput: { label: "Motivo de la cancelación", required: true, onConfirm: (value) => { motivo = value.trim(); } } });
    if (ok && explicitRemoval && immediateOnlineRemoval(true, row.slot_instance_id)) {
      try {
        await removeOnlineReservationNow(qc, row.id, motivo);
        // Close this row-based editor once its stored anchor has been deleted;
        // unlike slot-based panels it cannot save against a vanished booking.
        onClose();
        toast.success("Reserva cancelada");
        return true;
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "No se pudo cancelar la reserva");
        return false;
      }
    }
    if (ok) setRemovalReasons((old) => ({ ...old, [row.id]: motivo }));
    return ok;
  }
  const { data: clientsForCancelled = [] } = useQuery({ queryKey: ["clients"], queryFn: async () => (await supabase.from("clients").select("*")).data ?? [] });
  const cancelledRows = (groupMembersData?.length ? groupMembersData : session?.id ? [session as Session] : []).map((row) => cancelledOverrides.find((r) => r.id === row.id) ?? row).filter((row) => row.estado === "cancelada" || cancelledIds.includes(row.id));

  /**
   * ¿El único cambio del borrador es la cancelación de uno o varios clientes?
   * Entonces no se pregunta por el alcance: la cancelación se guarda siempre
   * solo en la sesión presente, nunca en las futuras de la serie.
   */
  function onlyClientCancellation(): boolean {
    if (!session?.id) return false;
    // Editar una cancelación (incluido "No contabilizar") también cuenta.
    const editaCancelada = session.estado === "cancelada" || cancelledOverrides.length > 0;
    if (!cancelledIds.length && !draftCancelled.length && !editaCancelada) return false;
    const slugResuelto = servicioSlug || (grupo ? (servicioGrupo?.slug ?? null) : (servicioIndividual?.slug ?? null));
    const slugSesion =
      ((session as any)?.servicio_slug as string | null | undefined) ??
      ((session?.ocupacion ?? 1) === 2 ? (servicioGrupo?.slug ?? null) : (servicioIndividual?.slug ?? null));
    const rows = groupMembersData?.length ? groupMembersData : [session as Session];
    const cancelledClientIds = [
      ...cancelledIds.map((id) => rows.find((r) => r.id === id)?.client_id).filter((id): id is string => !!id),
      ...draftCancelled.map((c) => c.clientId),
      ...(session.estado === "cancelada" && session.client_id ? [session.client_id] : []),
    ];
    return isOnlyClientCancellation({
      hasCancellation: true,
      session: {
        hora_inicio: session.hora_inicio ?? null,
        hora_fin: session.hora_fin ?? null,
        trainer_id: session.trainer_id ?? null,
        servicio_slug: slugSesion,
        esPrueba: session.estado === "prueba" || (session as any)?.tipo === "prueba",
        por_confirmar: !!(session as any)?.por_confirmar,
        ocupacion: session.ocupacion ?? 1,
        client_id: session.client_id ?? null,
        titulo: (session as any)?.titulo ?? null,
      },
      horaInicio,
      horaFin,
      trainerId,
      servicioSlug: slugResuelto,
      esPrueba,
      porConfirmar,
      grupo,
      repeatWeeks,
      incidencia: incidencia || null,
      expectedIncidencia: sessionSharedNote(session),
      clientId,
      nombreLibre,
      sessionCancelada: cancelledIds.includes(session.id) || session.estado === "cancelada",
      cancelledClientIds,
      groupClientIds,
      groupNameOnlyCount: groupNameOnly().length,
      originalGroupClientIds: (groupMembersData ?? [])
        .filter((m) => m.estado !== "cancelada")
        .map((m) => m.client_id)
        .filter((id): id is string => !!id),
    });
  }

  function requestSave() {
    if (!isNew && initializedSessionId !== session?.id) return;
    if (isSeries && futureWouldChange() && !onlyClientCancellation()) {
      setScopeAsk(true);
    } else {
      void doSave("one");
    }
  }

  async function doSave(scope: "one" | "future") {
    if (!session) return;
    if (!isNew && initializedSessionId !== session.id) return;
    if (!horaInicio || !horaFin || horaFin <= horaInicio) {
      toast.error("Revisa las horas de la sesión");
      return;
    }
    const saveRemovalReasons = { ...removalReasons };
    const desiredClients = new Set(grupo ? groupClientIds.filter(Boolean) : [clientId]);
    const affectedRows = [...(groupMembersData?.length ? groupMembersData : session.id ? [session as Session] : []), ...(scope === "future" ? futureSiblings : [])];
    for (const row of affectedRows) {
      if (!isSelfBooking(row) || row.estado === "cancelada" || cancelledIds.includes(row.id) || desiredClients.has(row.client_id)) continue;
      if (!saveRemovalReasons[row.id]) {
        const source = affectedRows.find((other) => other.client_id === row.client_id && saveRemovalReasons[other.id]);
        if (source) saveRemovalReasons[row.id] = saveRemovalReasons[source.id];
        else {
          let motivo = "";
          const ok = await confirm({ title: "Justificar la cancelación", description: "Se quitará una reserva online al guardar estos cambios.", confirmText: "Cancelar reserva", textInput: { label: "Motivo de la cancelación", required: true, onConfirm: (value) => { motivo = value.trim(); } } });
          if (!ok) return;
          saveRemovalReasons[row.id] = motivo;
        }
      }
    }
    const ocupacion = grupo ? 2 : 1;
    const nombreLibreTrim = nombreLibre.trim();
    const nameOnly = groupNameOnly();
    // Las plazas las define el servicio (Servicios → capacidad por sesión).
    if (grupo) {
      const pickedMembers = groupClientIds.filter((id): id is string => !!id);
      if (pickedMembers.length + nameOnly.length > plazas) {
        toast.error(`Plazas máximas del servicio: ${plazas}`);
        return;
      }
    }

    // Cerrar el diálogo al instante: el guardado continúa en segundo plano.
    setScopeAsk(false);
    onClose();

    const cancellationsToSave = cancelledRows.filter((row) => row.id === session.id || cancelledOverrides.some((override) => override.id === row.id));
    for (const row of cancellationsToSave) {
      if (cancelledIds.includes(row.id)) {
        const { error: pendingError } = await supabase.from("sessions").update({ por_confirmar: false }).eq("id", row.id);
        if (pendingError) return toast.error(pendingError.message);
      }
      const { error } = await supabase.from("sessions").update({ estado: "cancelada", por_confirmar: false, no_contabilizar: !!row.no_contabilizar, incidencia: row.incidencia }).eq("id", row.id);
      if (error) return toast.error(error.message);
    }
    // El centro ha marcado que ha cancelado el propio cliente: no se le avisa.
    if (cancelledIds.length) void notificarReservasCanceladas({ data: { sessionIds: cancelledIds, origen: "cliente" } }).then((r) => {
      if (r?.claves?.length) return import("@/lib/notificaciones.functions").then(({ ofrecerPlazasLiberadas }) => ofrecerPlazasLiberadas({ data: { claves: r.claves } }));
    }).catch(() => {});

    // Cambios en la casilla "Por confirmar" de una reserva hecha desde el
    // portal del cliente:
    //  - se desmarca  → la reserva queda confirmada y se avisa al cliente.
    //  - se marca     → la reserva vuelve a pendiente en la vista del cliente.
    if (!isNew && estado === "reservada") {
      if (pendientesIds.length && !porConfirmar) {
        quitarAvisosPendientes(pendientesIds);
        await Promise.all(
          pendientesIds.filter((id) => !cancelledIds.includes(id)).map((id) =>
            resolverReservaPendiente({ data: { sessionId: id, accion: "confirmar" } }).catch(() => {}),
          ),
        );
        qc.invalidateQueries({ queryKey: ["notificaciones-pendientes"] });
        qc.invalidateQueries({ queryKey: ["notificaciones"] });
      } else if (!pendientesIds.length && porConfirmar && reservasPortalIds.length) {
        await Promise.all(
          reservasPortalIds.map((id) =>
            marcarReservaPorConfirmar({ data: { sessionId: id } }).catch(() => {}),
          ),
        );
      }
    }



    const base = {
      client_id: grupo ? null : clientId,
      trainer_id: trainerId,
      fecha: session.fecha!,
      hora_inicio: `${horaInicio}:00`,
      hora_fin: `${horaFin}:00`,
      // La casilla "Sesión de prueba" marca el tipo; el estado sigue siendo
      // automático por fecha y hora; el tipo conserva el color de prueba.
      estado: estado as SesionEstado,
      tipo: esPrueba ? "prueba" : null,
      ocupacion,
      incidencia: incidencia || null,
      // Nombre de la sesión: el texto libre del buscador (cuando no hay
      // cliente seleccionado) o, si está vacío, el nombre del servicio.
      titulo: (grupo ? groupClientIds.every((id) => !id) && nameOnly.length === 0 : !clientId)
        ? (nombreLibreTrim || null)
        : null,
      no_contabilizar: false,
      por_confirmar: estado === "reservada" ? porConfirmar : false,
      group_id: null,

      // Servicio al que pertenece la sesión: determina de qué bono se descuenta.
      servicio_slug:
        servicioSlug ||
        (grupo ? (servicioGrupo?.slug ?? null) : (servicioIndividual?.slug ?? null)),
    };
    const savedMemberIds: string[] = [];
    // Auto-realizada si la sesión reservada es pasada (con 15 min de margen tras la hora de fin).
    // - "Prueba" se respeta siempre, aunque sea pasada.
    // - "Por confirmar" nunca pasa automáticamente a realizada.
    // - Si el estado guardado era "realizada" pero la nueva hora está en el futuro,
    //   se revierte a "reservada".
    const estadoForDate = (fecha: string): SesionEstado => automaticSessionState(fecha, base.hora_fin, behaviorCfg.graciaAutoRealizadaMin, base.por_confirmar);

    if (isNew) {
      // Para grupo, insertar una sesión por cada hueco con cliente seleccionado.
      const memberIds = grupo
        ? groupClientIds.filter((id): id is string => !!id)
        : [clientId];
      const dates = [session.fecha!];
      for (let w = 1; w <= repeatWeeks; w++) {
        const d = new Date(session.fecha!);
        d.setDate(d.getDate() + 7 * w);
        dates.push(formatDateISO(d));
      }
      // Recurrencia: compartida entre todas las fechas de la serie (para poder
      // cancelar la serie futura más adelante). Para grupos también agrupa a
      // los miembros del mismo día.
      const members = draftSessionMembers(memberIds, draftCancelled, incidencia);
      // Nombres escritos a mano en huecos sin cliente: ocupan plaza con titulo.
      const nameRows = nameOnly.map((nombre) => ({ clientId: null as string | null, cancellation: null as DraftCancellation | null, nombre }));
      // Si solo hay nombres a mano, el hueco vacío genérico no hace falta.
      const onlyPlaceholder = members.length === 1 && !members[0]!.clientId && !members[0]!.cancellation;
      const allMembers: { clientId: string | null; cancellation: DraftCancellation | null; nombre?: string | null }[] =
        [...(onlyPlaceholder && nameRows.length ? [] : members), ...nameRows];
      const seriesId = (repeatWeeks > 0 || grupo || members.length > 1)
        ? (crypto.randomUUID?.() ?? `${Date.now()}-${Math.random()}`)
        : null;
      const inserts = dates.flatMap((fecha) => {
        const isRepeat = fecha !== session.fecha;
        const fechaMembers: { clientId: string | null; cancellation: DraftCancellation | null; nombre?: string | null }[] =
          isRepeat ? draftSessionMembers(memberIds, []) : allMembers;
        return fechaMembers.map(({ clientId: cid, cancellation, nombre }) => ({
          ...base,
          titulo: cid ? base.titulo : (nombre ?? base.titulo),
          fecha,
          estado: cancellation ? "cancelada" as const : estadoForDate(fecha),
          por_confirmar: cancellation ? false : base.por_confirmar,
          no_contabilizar: cancellation?.noContabilizar ?? false,
          incidencia: cancellation ? newCancellationIncidence(cancellation.incidencia) : base.incidencia,
          ocupacion: grupo || members.length > 1 ? 2 : 1,
          client_id: cid,
          recurrencia_id: seriesId,
          // Las repeticiones futuras nacen sin entrenador asignado.
          trainer_id: isRepeat ? null : base.trainer_id,
        }));
      });
      const { data: createdRows, error } = await supabase.from("sessions").insert(inserts).select("id,fecha");
      if (error) { toast.error(error.message); return; }
      const queueSessionId = queueSavedSessionId(createdRows ?? [], session.fecha!);
      if (queueSessionId) await saveQueueDraft(queueDraft.map((row) => row.id), { sessionId: queueSessionId });
      toast.success(`Sesión creada${repeatWeeks > 0 ? ` (+${repeatWeeks} repeticiones)` : ""}`);
      // Aviso al buzón de los clientes con acceso al portal.
      if (!error) {
        const avisos = inserts
          .filter((i) => !!i.client_id && i.estado !== "cancelada")
          .map((i) => ({
            clientId: i.client_id as string,
            fecha: i.fecha as string,
            hora: String(i.hora_inicio),
          }));
        if (avisos.length) {
          // En segundo plano: el aviso no debe retrasar la aparición de la sesión.
          void notificarSesionesAsignadas({ data: { sesiones: avisos.slice(0, 100) } }).catch(() => {
            /* la sesión es válida aunque falle el aviso */
          });
        }
      }
      // No se crea ningún bono: el tipo "Prueba" se deriva de la propia sesión
      // hasta que se registre un bono real (Bonos o Facturación).
      if (!error && !grupo && clientId && esPrueba) {
        qc.invalidateQueries({ queryKey: ["clients"] });
      }
    } else {
      // Campos compartidos entre miembros de un grupo (mismo día).
      // Importante: se conserva el grupo y el servicio de la sesión para que al
      // quitar o añadir miembros no cambien el color ni las plazas del bloque.
      const sharedGroupFields = {
        trainer_id: base.trainer_id,
        hora_inicio: base.hora_inicio,
        hora_fin: base.hora_fin,
        estado: base.estado,
        tipo: base.tipo,
        titulo: base.titulo,
        no_contabilizar: base.no_contabilizar,
        por_confirmar: base.por_confirmar,
        group_id: ((session as any).group_id as string | null) ?? null,
        servicio_slug: base.servicio_slug,
        incidencia: base.incidencia,
      };


      let updateErr: any = null;

      if (grupo) {
        const currentGroupRec = recurrenciaId ?? crypto.randomUUID();
        if (!recurrenciaId) {
          const blockIds = (groupMembersData?.length ? groupMembersData : [session]).map((row) => row.id).filter((id): id is string => !!id);
          const { error } = await supabase.from("sessions").update({ recurrencia_id: currentGroupRec, ocupacion: 2 }).in("id", blockIds);
          if (error) { toast.error(error.message); return; }
        }
        // ---- Sincronizar miembros del grupo para esta fecha ----
        const desiredIds = groupClientIds.filter((id): id is string => !!id);
        const existing = (groupMembersData ?? []).filter((m) => m.estado !== "cancelada" && !cancelledIds.includes(m.id));
        const existingWithClient = existing.filter((m) => !!m.client_id);
        const existingIds = new Set(existingWithClient.map((m) => m.client_id as string));
        const desiredSet = new Set(desiredIds);
        const toRemove = existingWithClient.filter((m) => !desiredSet.has(m.client_id as string));
        const toAdd = desiredIds.filter((id) => !existingIds.has(id));
        // Un hueco con nombre escrito a mano ya está ocupado: no es placeholder.
        const placeholder = existing.find((m) => !m.client_id && !m.titulo);

        // Aplicar campos compartidos (incluida la nota/incidencia) a TODOS los
        // miembros existentes del bloque para que la nota quede persistida
        // aunque la sesión clicada sea el placeholder o vaya a ser eliminada.
        // Las filas con nombre escrito a mano conservan su titulo.
        const namedRows = existing.filter((m) => !m.client_id && m.titulo);
        const sharedTargets = existing.filter((m) => !!m.client_id || !m.titulo);
        if (sharedTargets.length) {
          await supabase.from("sessions").update({
            ...sharedGroupFields,
            estado: estadoForDate(session.fecha!),
            ocupacion: 2,
          }).in("id", sharedTargets.map((m) => m.id));
        }
        if (namedRows.length) {
          const { titulo: _tituloGuardado, ...sharedSinTitulo } = sharedGroupFields;
          await supabase.from("sessions").update({
            ...sharedSinTitulo,
            estado: estadoForDate(session.fecha!),
            ocupacion: 2,
          }).in("id", namedRows.map((m) => m.id));
        }

        // Actualizar miembros existentes que se mantienen (campos compartidos).
        const keepIds = existingWithClient.filter((m) => desiredSet.has(m.client_id as string)).map((m) => m.id);
        if (keepIds.length) {
          await supabase.from("sessions").update({
            ...sharedGroupFields,
            estado: estadoForDate(session.fecha!),
            ocupacion: 2,
          }).in("id", keepIds);
        }

        // Añadir nuevos miembros.
        if (toAdd.length) {
          // Si existe placeholder sin cliente, reasignar el primero a él.
          const inserts: any[] = [];
          let addQueue = [...toAdd];
          if (placeholder && addQueue.length) {
            const first = addQueue.shift()!;
            await supabase.from("sessions").update({
              ...sharedGroupFields,
              estado: estadoForDate(session.fecha!),
              ocupacion: 2,
              client_id: first,
            }).eq("id", placeholder.id);
          }
          for (const cid of addQueue) {
            inserts.push({
              ...sharedGroupFields,
              fecha: session.fecha!,
              estado: estadoForDate(session.fecha!),
              ocupacion: 2,
              client_id: cid,
              recurrencia_id: currentGroupRec,
            });
          }
          if (inserts.length) {
            const { error: e } = await supabase.from("sessions").insert(inserts);
            if (e) updateErr = e;
          }
        } else if (desiredIds.length === 0 && !nameOnly.length && !placeholder && cancelledRows.length === 0 && draftCancelled.length === 0) {
          // Grupo sin clientes: mantener un placeholder para que exista el bloque.
          const { error: e } = await supabase.from("sessions").insert([{
            ...sharedGroupFields,
            fecha: session.fecha!,
            estado: estadoForDate(session.fecha!),
            ocupacion: 2,
            client_id: null,
            recurrencia_id: currentGroupRec,
          }]);
          if (e) updateErr = e;
        }

        // Nombres escritos a mano en huecos sin cliente: ocupan plaza con titulo.
        // Emparejar con las filas con nombre ya guardadas: solo se insertan los
        // nombres nuevos y se borran las filas cuyo nombre se ha quitado.
        const namedActivas = namedRows.filter((m) => m.estado !== "cancelada");
        const pendientesNombre = [...namedActivas];
        const nombresNuevos: string[] = [];
        for (const nombre of nameOnly) {
          const idx = pendientesNombre.findIndex((m) => (m.titulo ?? "").trim() === nombre.trim());
          if (idx >= 0) pendientesNombre.splice(idx, 1);
          else nombresNuevos.push(nombre);
        }
        if (pendientesNombre.length) {
          await supabase.from("sessions").delete().in("id", pendientesNombre.map((m) => m.id));
        }
        if (nombresNuevos.length) {
          const { error: e } = await supabase.from("sessions").insert(nombresNuevos.map((nombre) => ({
            ...sharedGroupFields,
            fecha: session.fecha!,
            estado: estadoForDate(session.fecha!),
            ocupacion: 2,
            client_id: null,
            titulo: nombre,
            recurrencia_id: currentGroupRec,
          })));
          if (e) updateErr = e;
        }

        // Quitar miembros eliminados.
        if (toRemove.length) {
          const canceladas = toRemove.filter(isSelfBooking).map((m) => m.id);
          if (canceladas.length) {
            try {
              for (const id of canceladas) await notificarReservasCanceladas({ data: { sessionIds: [id], motivo: saveRemovalReasons[id] } });
            } catch (error) {
              toast.error(error instanceof Error ? error.message : "No se pudo guardar el motivo de la cancelación");
              return;
            }
          }
          await supabase.from("sessions").delete().in("id", toRemove.map((m) => m.id));
        }

        // Si scope=future, propagar los campos compartidos al resto de fechas de la serie.
        if (scope === "future" && recurrenciaId) {
          const { data: futureRows } = await supabase
            .from("sessions")
            .select("*")
            .eq("recurrencia_id", recurrenciaId)
            .gt("fecha", session.fecha!);
          const desiredIds2 = groupClientIds.filter((id): id is string => !!id);
          const desiredSet2 = new Set(desiredIds2);
          const futureDates = Array.from(new Set((futureRows ?? []).map((r) => r.fecha)));
          for (const fecha of futureDates) {
            const rows = (futureRows ?? []).filter((r) => r.fecha === fecha && r.estado !== "cancelada");
            const existingWithClient2 = rows.filter((r) => !!r.client_id);
            const existingIds2 = new Set(existingWithClient2.map((r) => r.client_id as string));
            const placeholder2 = rows.find((r) => !r.client_id && !r.titulo);
            const keepIds2 = existingWithClient2.filter((r) => desiredSet2.has(r.client_id as string)).map((r) => r.id);
            const removeIds2 = existingWithClient2.filter((r) => !desiredSet2.has(r.client_id as string)).map((r) => r.id);
            let addQueue2 = desiredIds2.filter((id) => !existingIds2.has(id));

            if (keepIds2.length) {
              await supabase.from("sessions").update({
                trainer_id: sharedGroupFields.trainer_id,
                hora_inicio: sharedGroupFields.hora_inicio,
                hora_fin: sharedGroupFields.hora_fin,
                titulo: sharedGroupFields.titulo,
                incidencia: sharedGroupFields.incidencia,
                servicio_slug: sharedGroupFields.servicio_slug,
                ocupacion: 2,
              }).in("id", keepIds2);
            }
            if (placeholder2 && addQueue2.length) {
              const first = addQueue2.shift()!;
              await supabase.from("sessions").update({
                trainer_id: sharedGroupFields.trainer_id,
                hora_inicio: sharedGroupFields.hora_inicio,
                hora_fin: sharedGroupFields.hora_fin,
                titulo: sharedGroupFields.titulo,
                incidencia: sharedGroupFields.incidencia,
                servicio_slug: sharedGroupFields.servicio_slug,
                ocupacion: 2,
                client_id: first,
              }).eq("id", placeholder2.id);
            }
            if (addQueue2.length) {
              const inserts2 = addQueue2.map((cid) => ({
                trainer_id: sharedGroupFields.trainer_id,
                hora_inicio: sharedGroupFields.hora_inicio,
                hora_fin: sharedGroupFields.hora_fin,
                titulo: sharedGroupFields.titulo,
                incidencia: sharedGroupFields.incidencia,
                servicio_slug: sharedGroupFields.servicio_slug,
                group_id: (rows[0] as any)?.group_id ?? sharedGroupFields.group_id,
                no_contabilizar: false,
                fecha,
                estado: "reservada" as SesionEstado,
                ocupacion: 2,
                client_id: cid,
                recurrencia_id: recurrenciaId,
              }));
              const { error: eIns } = await supabase.from("sessions").insert(inserts2);
              if (eIns) updateErr = eIns;
            }
            if (removeIds2.length) {
              for (const row of rows.filter((row) => removeIds2.includes(row.id) && isSelfBooking(row))) {
                try { await notificarReservasCanceladas({ data: { sessionIds: [row.id], motivo: saveRemovalReasons[row.id] } }); }
                catch (error) { toast.error(error instanceof Error ? error.message : "No se pudo guardar el motivo de la cancelación"); return; }
              }
              await supabase.from("sessions").delete().in("id", removeIds2);
            }
            // Si el grupo queda vacío en esta fecha, mantener un placeholder.
            if (desiredIds2.length === 0 && !placeholder2) {
              await supabase.from("sessions").insert([{
                trainer_id: sharedGroupFields.trainer_id,
                hora_inicio: sharedGroupFields.hora_inicio,
                hora_fin: sharedGroupFields.hora_fin,
                titulo: sharedGroupFields.titulo,
                incidencia: sharedGroupFields.incidencia,
                servicio_slug: sharedGroupFields.servicio_slug,
                group_id: (rows[0] as any)?.group_id ?? sharedGroupFields.group_id,
                no_contabilizar: false,
                fecha,
                estado: "reservada" as SesionEstado,
                ocupacion: 2,
                client_id: null,
                recurrencia_id: recurrenciaId,
              }]);
            }

          }
        }
      } else {
        // Sesión individual.
        if (session.id && session.client_id !== clientId && isSelfBooking(session as Session) && !cancelledIds.includes(session.id) && session.estado !== "cancelada") {
          await notificarReservasCanceladas({ data: { sessionIds: [session.id], motivo: saveRemovalReasons[session.id] } });
        }
        const activeRow = (groupMembersData ?? []).find((row) => row.estado !== "cancelada" && !cancelledIds.includes(row.id));
        const editingCancelled = session.estado === "cancelada" || cancelledIds.includes(session.id ?? "");
        if (editingCancelled && (clientId || nombreLibreTrim || activeRow)) {
          // Keep the cancelled attendee untouched; reuse the note carrier or add
          // a reservation with the exact original cancellation identity.
          const replacement = {
            ...base, estado: estadoForDate(base.fecha),
            booking_tipo: "centro", no_contabilizar: !clientId && !nombreLibreTrim,
            recurrencia_id: activeRow?.recurrencia_id ?? recurrenciaId ?? null,
            slot_instance_id: session.slot_instance_id ?? null,
            reemplaza_session_id: sessionReplacementId(session, cancelledRows, activeRow),
          };
          const { data, error } = activeRow
            ? await supabase.from("sessions").update(replacement).eq("id", activeRow.id).select("*").single()
            : await supabase.from("sessions").insert(replacement).select("*").single();
          if (error) updateErr = error;
          if (data) { savedMemberIds.push(data.id); commitAgendaRows(qc, [data]); }
        } else {
        const cancelledRow = cancelledRows.find((r) => r.id === session.id);
        const incidenceEdits = sessionIncidenceEdits(cancelledRow ? cancelledRow.incidencia : base.incidencia, !!cancelledRow);
        const payload = { ...base, ...incidenceEdits.current, titulo: cancelledRow ? cancelledRow.titulo : base.titulo, estado: session.estado === "cancelada" || cancelledIds.includes(session.id ?? "") ? "cancelada" as SesionEstado : estadoForDate(session.fecha!), no_contabilizar: cancelledRow?.no_contabilizar ?? false, client_id: session.estado === "cancelada" || cancelledIds.includes(session.id ?? "") ? session.client_id : clientId };
        if (scope === "future" && recurrenciaId) {
          // Aplicar a todas las sesiones futuras de la serie (misma serie, fecha >= actual).
          // Excluimos "fecha" del payload para no colapsar todas al mismo día.
          const { fecha: _f, estado: _e, incidencia: _i, ...rest } = payload as any;
          const { error: eSelf } = await supabase.from("sessions").update(payload).eq("id", session.id!);
          if (eSelf) updateErr = eSelf;
          await supabase.from("sessions").update({
            ...rest,
            ...incidenceEdits.future,
            // Recalcular estado por fecha en el cliente sería ideal; para futuras dejamos "reservada"
            // salvo que el usuario haya elegido explícitamente otro estado distinto de reservada.
            estado: "reservada",
          }).eq("recurrencia_id", recurrenciaId).gt("fecha", session.fecha!).neq("estado", "cancelada");
        } else {
          const { error } = await supabase.from("sessions").update(payload).eq("id", session.id!);
          if (error) updateErr = error;
        }
        }
      }

      if (updateErr) { toast.error(updateErr.message); }
      else {
        // Repetir en serie también al editar: crea N copias semanales tras la fecha actual.
        if (repeatWeeks > 0) {
          let seriesId: string | null = (session as any).recurrencia_id ?? null;
          if (!seriesId) {
            seriesId = crypto.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;
            const { error: seriesError } = await supabase.from("sessions").update({ recurrencia_id: seriesId }).eq("id", session.id!);
            if (seriesError) return toast.error(seriesError.message);
          }
          const memberIds = grupo
            ? groupClientIds.filter((id): id is string => !!id)
            : [clientId];
          const ids = grupo && memberIds.length === 0 ? [null] : memberIds;
          const extraDates: string[] = [];
          for (let w = 1; w <= repeatWeeks; w++) {
            const d = new Date(session.fecha!);
            d.setDate(d.getDate() + 7 * w);
            extraDates.push(formatDateISO(d));
          }
          // La fecha pertenece a la serie aunque su hora o estado hayan cambiado.
          const { data: existingSeries, error: seriesReadError } = await supabase
            .from("sessions")
            .select("recurrencia_id,fecha")
            .eq("recurrencia_id", seriesId)
            .in("fecha", extraDates);
          if (seriesReadError) return toast.error(seriesReadError.message);
          const candidates = extraDates.flatMap((fecha) =>
            ids.map((cid) => ({
              ...base,
              fecha,
              estado: estadoForDate(fecha),
              client_id: cid,
              recurrencia_id: seriesId,
              // Las repeticiones futuras nacen sin entrenador asignado.
              trainer_id: null,
            }))
          );
          const inserts = missingSessionRepetitions(candidates, existingSeries ?? []);
          if (inserts.length) {
            const { error: e2 } = await supabase.from("sessions").insert(inserts);
            if (e2) return toast.error(e2.message);
          }
          const added = new Set(inserts.map((row) => row.fecha)).size;
          toast.success(added > 0 ? `Sesión actualizada (+${added} repeticiones)` : "Sesión actualizada (sin repeticiones nuevas)");
        } else {
          toast.success(scope === "future" ? "Series futuras actualizadas" : "Sesión actualizada");
        }
      }
    }
    if (!isNew && session.id && draftCancelled.length) {
      // New cancellations join only this exact block, never a coincident session.
      const rec = recurrenciaId ?? crypto.randomUUID();
      const blockIds = (groupMembersData?.length ? groupMembersData : [session]).map((row) => row.id).filter((id): id is string => !!id);
      const { error: groupError } = await supabase.from("sessions").update({ recurrencia_id: rec, ocupacion: 2 }).in("id", blockIds);
      if (groupError) { toast.error(groupError.message); return; }
      const { data, error } = await supabase.from("sessions").insert(draftCancelled.map((c) => ({ ...base, incidencia: newCancellationIncidence(c.incidencia), client_id: c.clientId, estado: "cancelada" as const, por_confirmar: false, no_contabilizar: c.noContabilizar, recurrencia_id: rec, ocupacion: 2 }))).select("*");
      if (error) { toast.error(error.message); return; }
      commitAgendaRows(qc, data ?? []);
    }
    if (!isNew && session.id) {
      const ids = [...new Set([session.id, ...savedMemberIds, ...(groupMembersData ?? []).map((row) => row.id)])];
      const { data: currentRows, error: noteReadError } = await supabase.from("sessions").select("*").in("id", ids);
      if (noteReadError) { toast.error(noteReadError.message); return; }
      const noteBase = currentRows?.find((row) => row.id === session.id);
      if (noteBase) {
        try { await saveReservedSessionNote(qc, currentRows ?? [], noteBase as Session, incidencia); }
        catch (error) { toast.error(error instanceof Error ? error.message : "No se pudo guardar la nota de Reservados"); return; }
      }
    }
    if (!isNew && session.id) await saveQueueDraft(queueDraft.map((row) => row.id), { sessionId: session.id });
    void qc.invalidateQueries({ queryKey: ["session-editor-queue"] });
    void qc.invalidateQueries({ queryKey: ["reserva-cola-dia"] });
    void qc.invalidateQueries({ queryKey: ["reserva-cola-range"] });
    // Las sesiones de prueba no generan bono; el tipo "Prueba" se deriva de la sesión.
    refreshAgenda(qc);
    qc.invalidateQueries({ queryKey: ["client_bonos"] });
    void qc.invalidateQueries({ queryKey: ["client-sessions"] });
    void qc.invalidateQueries({ queryKey: ["sessions-past"] });
    qc.removeQueries({ queryKey: ["group-members"] });
    qc.removeQueries({ queryKey: ["series-future-rows"] });
    // Sesión no propagada: una plaza liberada al guardar pasa a su cola.
    if (session?.id && !session.slot_instance_id && !session.group_id) {
      void offerManualQueuePlaces([session.id, ...(groupMembersData ?? []).map((row) => row.id)]).catch(() => {});
    }
    setScopeAsk(false);
    onClose();
  }

  async function requestDelete() {
    if (isSeries) setDeleteAsk(true);
    else void doDelete("one");
  }

  // Oculta al instante del buzón los avisos de confirmar/denegar ya resueltos a mano.
  function quitarAvisosPendientes(ids: string[]) {
    const set = new Set(ids);
    qc.setQueriesData<string[]>({ queryKey: ["notificaciones-pendientes"] }, (old) =>
      old ? old.filter((id) => !set.has(id)) : old,
    );
  }

  async function doDelete(scope: "one" | "future") {
    if (!session?.id) return;
    const deletionRows = scope === "future" ? [...filasReserva, ...futureSiblings] : filasReserva;
    let motivo = "";
    if (requiresDeletionReason(deletionRows as Session[])) {
      const ok = await confirm({ title: "Justificar la eliminación", description: "Se cancelarán las reservas de esta sesión, incluidas las pendientes de confirmar, y se avisará a los clientes con el motivo.", confirmText: "Eliminar", textInput: { label: "Motivo de la eliminación", required: true, onConfirm: (value) => { motivo = value.trim(); } } });
      if (!ok) return;
    }
    const onlineRows = deletionRows.filter((row) => isSelfBooking(row as Session) && row.estado !== "cancelada");
    if (onlineRows.length) {
      try { for (let i = 0; i < onlineRows.length; i += 50) await notificarReservasCanceladas({ data: { sessionIds: onlineRows.slice(i, i + 50).map((row) => row.id), motivo, origen: "centro" } }); }
      catch (error) { return toast.error(error instanceof Error ? error.message : "No se pudo enviar el motivo de la cancelación"); }
    }
    // Cerrar al instante: el borrado continúa en segundo plano.
    setDeleteAsk(false);
    onClose();
    const pendingDeletionIds = deletionRows.filter((row) => row.por_confirmar && isSelfBooking(row as Session)).map((row) => row.id);
    if (pendingDeletionIds.length) {
      quitarAvisosPendientes(pendingDeletionIds);
      // No denegar ni ofrecer al siguiente una sesión que se está eliminando.
      qc.invalidateQueries({ queryKey: ["notificaciones-pendientes"] });
      qc.invalidateQueries({ queryKey: ["notificaciones"] });
    }
    if (scope === "future" && recurrenciaId && session.fecha) {
      const { error } = await supabase
        .from("sessions")
        .delete()
        .eq("recurrencia_id", recurrenciaId)
        .gte("fecha", session.fecha);
      if (error) toast.error(error.message);
      else toast.success("Sesiones futuras eliminadas");
    } else if (grupo && recurrenciaId && session.fecha && session.hora_inicio) {
      // Grupo: eliminar todos los miembros del bloque en esta fecha/hora.
      const { error } = await supabase
        .from("sessions")
        .delete()
        .eq("recurrencia_id", recurrenciaId)
        .eq("fecha", session.fecha)
        .eq("hora_inicio", session.hora_inicio);
      if (error) toast.error(error.message);
      else toast.success("Sesión de grupo eliminada");
    } else {
      const { error } = await supabase.from("sessions").delete().eq("id", session.id);
      if (error) toast.error(error.message);
      else toast.success("Sesión eliminada");
    }
    refreshAgenda(qc);
    qc.invalidateQueries({ queryKey: ["client_bonos"] });
    qc.removeQueries({ queryKey: ["group-members"] });
    qc.removeQueries({ queryKey: ["series-future-rows"] });
    setDeleteAsk(false);
    onClose();
  }

  if (!session) return null;

  return (
    <>
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent onKeyDown={enterToSave(requestSave)} className="max-w-2xl gap-3 p-5">
        <DialogHeader>
          <DialogTitle>{isNew ? "Nueva sesión" : "Editar sesión"}</DialogTitle>
        </DialogHeader>
        <div className="grid gap-2.5">
           <div className="-mt-1 text-xs text-muted-foreground">{formatDateShort(session.fecha)}</div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>Hora inicio</Label>
              <Input type="time" value={horaInicio} onChange={(e) => setHoraInicio(e.target.value)} step={300} />
            </div>
            <div className="space-y-1.5">
              <Label>Hora fin</Label>
              <Input type="time" value={horaFin} onChange={(e) => setHoraFin(e.target.value)} step={300} />
            </div>
          </div>
          {isOutsideOpening(session.fecha ?? "", horaInicio, horaFin, horario, specialsMap) && (
            <FueraHorarioAviso show />
          )}


          <div className="space-y-1.5">
            <Label>Servicio</Label>
            <Select value={servicioSlug} onValueChange={cambiarServicio}>
              <SelectTrigger><SelectValue placeholder="Selecciona un servicio" /></SelectTrigger>
              <SelectContent>
                {servicios.map((s) => (
                  <SelectItem key={s.id} value={s.slug}>{s.nombre}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>Entrenador</Label>
              <Select value={trainerId ?? ""} onValueChange={(v) => setTrainerId(v || null)}>
                <SelectTrigger><SelectValue placeholder="—" /></SelectTrigger>
                <SelectContent>
                  {activeTrainerOptions(trainers).map((t) => <SelectItem key={t.id} value={t.id}>{t.nombre} ({t.iniciales})</SelectItem>)}
                </SelectContent>
              </Select>
            </div>

          </div>

          <div className="space-y-1.5">
            <Label>
              {plazas > 1
                ? `Clientes (${sessionPlaces(plazas, groupClientIds.filter(Boolean).length + groupNameOnly().length).label})`
                : "Cliente"}
            </Label>
            {plazas > 1 ? (
              <div className="flex flex-col gap-2">
              {groupClientIds.map((cid, i) => (
                <div key={i} className="flex items-center gap-2">
                  <div className="relative flex-1 min-w-0 [&>div>div>input]:rounded-l-none">
                    <SessionClientStripe clientId={cid} servicioSlug={servicioSlug} prueba={(groupMembersData ?? []).some((row) => row.client_id === cid && row.tipo === "prueba" && row.estado !== "cancelada")} />
                    <ClientPicker key={`p-${i}-${pickerResetKey}`}
                      hideClearButton
                      value={cid}
                      showRemainingSessions={behaviorCfg.mostrarSesionesRestantesEnSesion}
                      servicioSlug={servicioSlug}
                      autoFocus={isNew && i === 0}
                      initialText={i === 0 ? nombreLibre : groupClientNames[i] || undefined}
                      onTextChange={(t) => { if (i === 0) setNombreLibre(t); else setGroupClientNames((old) => old.map((x, idx) => (idx === i ? t : x))); }}
                      onChange={async (id) => {
                        if (cid && id !== cid) {
                          const reserva = (groupMembersData ?? []).find(
                            (m) =>
                              m.client_id === cid &&
                              isSelfBooking(m),
                          );
                          if (reserva) {
                            if (!(await confirmOnlineRemoval(reserva))) return;
                          }
                        }
                        setGroupClientIds((prev) => prev.map((p, idx) => (idx === i ? id : p)));
                      }}
                      onNameClick={(c) => setPerfilCliente(c)}
                    />
                  </div>
                  {clientMenu(cid, (groupMembersData ?? []).find((row) => row.client_id === cid), () => setGroupClientIds((old) => old.map((id, index) => index === i ? null : id)))}
                  {!cid && (() => { const text = i === 0 ? nombreLibre : groupClientNames[i] ?? ""; return freeNameMenu(text, (groupMembersData ?? []).find((row) => !row.client_id && row.titulo === text.trim()), () => { if (i === 0) setNombreLibre(""); else setGroupClientNames((old) => old.map((x, idx) => (idx === i ? "" : x))); setPickerResetKey((k) => k + 1); }); })()}
                </div>
              ))}
              </div>
            ) : (
              <div className="flex items-start gap-2"><div className="relative min-w-0 flex-1 [&>div>div>input]:rounded-l-none"><SessionClientStripe clientId={clientId} servicioSlug={servicioSlug} prueba={esPrueba} />
                <ClientPicker key={`p-${pickerResetKey}`}
                      hideClearButton
                  value={clientId}
                  showRemainingSessions={behaviorCfg.mostrarSesionesRestantesEnSesion}
                  servicioSlug={servicioSlug}
                  onChange={async (id) => { if (clientId && id !== clientId && session?.id && !(await confirmOnlineRemoval(session as Session))) return; setClientId(id); }}
                  autoFocus={isNew}
                  initialText={nombreLibre}
                  onTextChange={(t) => setNombreLibre(t)}
                  onNameClick={(c) => setPerfilCliente(c)}
                /></div>{clientMenu(clientId, session?.id ? session as Session : undefined, () => setClientId(null))}
                {!clientId && freeNameMenu(nombreLibre, session?.id ? session as Session : undefined, () => { setNombreLibre(""); setPickerResetKey((k) => k + 1); })}
              </div>
            )}
          </div>


          {<div className="space-y-2">
            <Label>En cola ({queueClients.length + queueDraft.length})</Label>
            {queueClients.map((row) => <div key={row.id} className="relative rounded-md border bg-muted/35 px-3">
              <div className="flex min-h-10 items-center justify-between gap-2 py-1.5">
                <span className="min-w-0 break-words text-sm font-medium">{row.clients?.nombre ?? "Cliente"}</span>
                <div className="ml-auto flex shrink-0 items-center gap-1"><QueueOfferStatus estado={row.estado} expiraAt={row.expira_at} /><QueueRemoveMenu colaId={row.id} nombre={row.clients?.nombre ?? "Cliente"} /></div>
              </div>
            </div>)}
            <QueueDraftPicker rows={queueDraft} onChange={setQueueDraft} servicioSlug={servicioSlug} />
          </div>}
          {(cancelledRows.length > 0 || draftCancelled.length > 0) && <div className="space-y-2">
            <Label>Cancelados ({cancelledRows.length + draftCancelled.length})</Label>
            {cancelledRows.map((row) => <div key={row.id} className="space-y-2 rounded-md border p-2 text-sm">
              <div className="flex items-center justify-between gap-2"><span>{clientsForCancelled.find((c) => c.id === row.client_id)?.nombre ?? row.titulo ?? "Cliente"}</span><OnlineNoChargeHint locked={!!row.cancelada_online_sin_cargo}><label className="flex items-center gap-2 text-xs"><Checkbox checked={!!row.no_contabilizar} disabled={row.cancelada_online_sin_cargo} onCheckedChange={(v) => { setCancelledOverrides((old) => [...old.filter((r) => r.id !== row.id), { ...row, no_contabilizar: !!v }]); }} />No contabilizar</label></OnlineNoChargeHint></div>
              <OnlineCancellationTime value={row.cancelada_online_at} />
              <Label htmlFor={`cancel-incidence-${row.id}`}>Incidencia</Label>
              <Textarea id={`cancel-incidence-${row.id}`} value={row.incidencia ?? ""} rows={2} onChange={(e) => setCancelledOverrides((old) => [...old.filter((r) => r.id !== row.id), { ...row, incidencia: e.target.value }])} />
            </div>)}
            {draftCancelled.map((c) => <div key={c.id} className="space-y-2 rounded-md border p-2 text-sm">
              <div className="flex items-center justify-between gap-2"><span>{clientsForCancelled.find((client) => client.id === c.clientId)?.nombre ?? "Cliente"}</span><label className="flex items-center gap-2 text-xs"><Checkbox checked={c.noContabilizar} onCheckedChange={(v) => setDraftCancelled((old) => old.map((row) => row.id === c.id ? { ...row, noContabilizar: !!v } : row))} />No contabilizar</label></div>
              <Label htmlFor={`cancel-incidence-${c.id}`}>Incidencia</Label>
              <Textarea id={`cancel-incidence-${c.id}`} value={c.incidencia ?? ""} rows={2} onChange={(e) => setDraftCancelled((old) => old.map((row) => row.id === c.id ? { ...row, incidencia: e.target.value } : row))} />
            </div>)}
          </div>}
          <div className="grid grid-cols-2 gap-3">
            <div className="flex items-center gap-2">
              {canEditSessionPending(estado, reservasPortalIds.length > 0, !!(session as any)?.por_confirmar, isOutsideOpening(session.fecha ?? "", horaInicio, horaFin, horario, specialsMap)) ? (
                <TooltipProvider delayDuration={150}>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <span className="flex items-center gap-2">
                        <Checkbox id="porconfirmar" checked={estado === "reservada" && porConfirmar} onCheckedChange={(v) => { if (canEditSessionPending(estado, reservasPortalIds.length > 0, !!(session as any)?.por_confirmar, isOutsideOpening(session.fecha ?? "", horaInicio, horaFin, horario, specialsMap))) setPorConfirmar(!!v); }} />
                        <Label htmlFor="porconfirmar" className="cursor-pointer">Por confirmar</Label>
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
                        <Checkbox id="porconfirmar" disabled checked={estado === "reservada" && porConfirmar} tabIndex={-1} />
                        <span className="text-sm text-muted-foreground">Por confirmar</span>
                      </span>
                    </TooltipTrigger>
                    <TooltipContent side="top" className="whitespace-nowrap">No se puede poner como pendiente una sesión ya confirmada</TooltipContent>
                  </Tooltip>
                </TooltipProvider>
              )}
            </div>
          </div>
          <div className="space-y-1.5">
            <Label>Repetir semanas</Label>
            <Input type="number" min={0} max={52} placeholder="0" value={repeatWeeks === 0 ? "" : repeatWeeks} onChange={(e) => setRepeatWeeks(Number(e.target.value) || 0)} />
          </div>
          <div className="space-y-1.5">
            <Label>Notas</Label>
            <Textarea
              ref={notasRef}
              value={incidencia}
              onChange={(e) => setIncidencia(e.target.value)}
              rows={1}
              className="min-h-[36px] resize-none overflow-hidden"
            />
          </div>
        </div>
        <DialogFooter className="gap-2">
          {!isNew && <Button variant="destructive" onClick={requestDelete}>Eliminar</Button>}
          <Button variant="outline" onClick={onClose}>Cancelar</Button>
          <Button onClick={requestSave} disabled={!isNew && initializedSessionId !== session?.id}>{isNew ? "Crear" : "Guardar"}</Button>
        </DialogFooter>
      </DialogContent>
      <AlertDialog open={scopeAsk} onOpenChange={setScopeAsk}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Editar sesión en serie</AlertDialogTitle>
            <AlertDialogDescription>
              Esta sesión se repite en varias semanas. ¿Quieres aplicar los cambios sólo a esta sesión o también a las siguientes de la serie?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction onClick={() => doSave("one")}>Sólo esta sesión</AlertDialogAction>
            <AlertDialogAction onClick={() => doSave("future")}>Sesiones futuras</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={deleteAsk} onOpenChange={setDeleteAsk}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Eliminar sesión en serie</AlertDialogTitle>
            <AlertDialogDescription>
              Esta sesión se repite en varias semanas. ¿Quieres eliminar sólo esta sesión o también las siguientes de la serie?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction onClick={() => doDelete("one")}>Sólo esta sesión</AlertDialogAction>
            <AlertDialogAction onClick={() => doDelete("future")}>Sesiones futuras</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Dialog>
    {confirmDialog}
    <ClientDetailsDialog
      client={perfilCliente}
      defaultTab="calendario"
      onOpenChange={(o) => { if (!o) setPerfilCliente(null); }}
    />
    </>
  );
}