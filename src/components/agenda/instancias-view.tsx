import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ChevronLeft, ChevronRight, Trash2 } from "lucide-react";
import { notificarReservasCanceladas, ofrecerPlazasLiberadas } from "@/lib/notificaciones.functions";
import { deleteSlotSession } from "@/lib/delete-slot-session.functions";
import { useConfirm } from "@/components/confirm-dialog";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { capacidadDeServicio, useServicios } from "@/lib/servicios";
import { hhmm, type ServiceSlot } from "@/lib/service-slots";
import { asignarReservasAHuecos, mondayOf, weekDates, ymdLocal, useSlotInstances, type SlotInstance } from "@/lib/slot-propagation";
import { useCenterConfig, isOutsideOpening } from "@/lib/center-schedule";
import { FueraHorarioAviso } from "@/components/fuera-horario-aviso";
import { SlotsWeekGrid } from "./slots-week-grid";
import { enterToSave } from "@/lib/enter-to-save";
import { formatDateShort } from "@/lib/utils";
import { useColores } from "@/lib/colors";
import { HuecoPanel, type HuecoPanelDraft } from "./hueco-panel";
import { saveSessionClients } from "./save-session-clients";
import { saveQueueDraft } from "./session-queue-editor";
import { missingSlotRepetitions } from "@/lib/session-repetitions";
import type { Session } from "@/lib/db";
import { isSelfBooking } from "./online-booking";
import { requiresDeletionReason } from "@/lib/centre-cancellation";

/** Sesión reservada asociada a un hueco propagado. */
interface Reserva {
  id: string;
  fecha: string;
  hora_inicio: string;
  servicio_slug: string | null;
  trainer_id: string | null;
  client_id: string | null;
  estado: string;
  titulo: string | null;
  booking_tipo: string | null;
  booked_by_user_id: string | null;
  clients: { nombre: string } | null;
}

function toMin(t: string) {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
}
function toTime(min: number) {
  const c = Math.max(0, Math.min(min, 23 * 60 + 45));
  return `${String(Math.floor(c / 60)).padStart(2, "0")}:${String(c % 60).padStart(2, "0")}:00`;
}
function dowOf(fecha: string) {
  return new Date(`${fecha}T00:00:00`).getDay();
}

interface Props {
  servicioSlug: string;
  view?: "dia" | "semana";
  date?: Date;
  paintServicioSlug?: string | null;
  /** Fecha o rango de la semana, mostrado sobre los días. */
  label?: string;
  /** Navega la fecha N días (positivo o negativo). */
  onNavigate?: (days: number) => void;
}

/**
 * Modo vista: muestra los huecos ya propagados a fechas concretas
 * (`service_slot_instances`). Se pueden crear, mover o eliminar sin tocar la
 * plantilla semanal; los huecos con reserva quedan bloqueados.
 */
export function InstanciasView({ servicioSlug, view = "semana", date, paintServicioSlug, label, onNavigate }: Props) {
  const qc = useQueryClient();
  const { data: servicios = [] } = useServicios();
  const { servicioColor } = useColores();
  const { confirm, dialog: confirmDialog } = useConfirm();
  const { horario, specialsMap } = useCenterConfig();
  const notificarCanceladas = useServerFn(notificarReservasCanceladas);
  const base = date ?? new Date();

  const fechas = useMemo(
    () => (view === "dia" ? [ymdLocal(base)] : weekDates(mondayOf(base))),
    [view, base.getTime()],
  );
  const from = fechas[0]!;
  const to = fechas[fechas.length - 1]!;
  const fechaPorDia = useMemo(() => {
    const m = new Map<number, string>();
    for (const f of fechas) m.set(dowOf(f), f);
    return m;
  }, [fechas]);
  const dias = view === "dia" ? [dowOf(from)] : undefined;

  const { data: instancias = [] } = useSlotInstances(from, to);
  const { data: trainers = [] } = useQuery({
    queryKey: ["trainers", "active"],
    queryFn: async () => {
      const { data } = await supabase.from("trainers").select("*").eq("activo", true).order("nombre");
      return (data ?? []) as { id: string; nombre: string }[];
    },
  });

  /** Sesiones reales del rango: sirven para detectar huecos con reserva. */
  const { data: sesiones = [] } = useQuery({
    queryKey: ["sessions-range", from, to],
    queryFn: async () => {
      const { data } = await supabase
        .from("sessions")
        .select(
          "id,fecha,hora_inicio,servicio_slug,trainer_id,client_id,estado,titulo,tipo,booking_tipo,booked_by_user_id,slot_instance_id,clients(nombre)",
        )
        .gte("fecha", from)
        .lte("fecha", to);
      return (data ?? []) as unknown as Reserva[];
    },
  });

  /**
   * Reservas activas indexadas por hueco (servicio|fecha|hora).
   * Solo cuentan las reservas hechas por clientes desde el portal: las sesiones
   * creadas manualmente en Agenda nunca ocupan un hueco propagado.
   */
  const visibles = useMemo(
    () => instancias.filter((i) => (servicioSlug ? i.servicio_slug === servicioSlug : true)),
    [instancias, servicioSlug],
  );

  const asSlots = useMemo<ServiceSlot[]>(
    () =>
      visibles.map((i) => ({
        id: i.id,
        servicio_slug: i.servicio_slug,
        dia_semana: dowOf(i.fecha),
        hora_inicio: i.hora_inicio,
        hora_fin: i.hora_fin,
        capacidad: i.capacidad,
        activo: i.activo,
        nota: null,
        trainer_id: i.trainer_id,
      })),
    [visibles],
  );
  const instById = useMemo(() => new Map(visibles.map((i) => [i.id, i])), [visibles]);
  /**
   * Reservas activas por hueco propagado. Solo cuentan las reservas hechas por
   * clientes desde el portal: las sesiones creadas manualmente en Agenda nunca
   * ocupan un hueco. Varios huecos a la misma hora se reparten las reservas.
   */
  const reservasPorHueco = useMemo(() => {
    const portal = sesiones.filter(
      (r) => !!r.client_id && r.estado !== "cancelada" && !!r.booked_by_user_id && r.booking_tipo !== "centro",
    );
    return asignarReservasAHuecos(instancias, portal);
  }, [sesiones, instancias]);
  const lockedIds = useMemo(
    () => visibles.filter((i) => (reservasPorHueco.get(i.id)?.length ?? 0) > 0).map((i) => i.id),
    [visibles, reservasPorHueco],
  );
  const lockedSet = useMemo(() => new Set(lockedIds), [lockedIds]);

  const [pending, setPending] = useState<{ fecha: string; inicio: string; fin: string; slug: string } | null>(null);
  /** Hueco con reservas abierto en el diálogo de clientes. */
  const [reservasDe, setReservasDe] = useState<SlotInstance | null>(null);

  const nombreServicio = (slug: string) => servicios.find((s) => s.slug === slug)?.nombre ?? slug;
  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["service_slot_instances"] });
    qc.invalidateQueries({ queryKey: ["sessions-range"] });
  };

  const reservasDeHueco = (i: SlotInstance) =>
    reservasPorHueco.get(i.id) ?? [];

  /**
   * Si los huecos tienen reservas hechas por clientes desde la app, avisa (igual
   * que la agenda) y, al continuar, las cancela por parte del centro: notifica a
   * los clientes y elimina la reserva sin contabilizarla nunca.
   */
  async function confirmarEdicionReservadas(insts: SlotInstance[]): Promise<boolean> {
    const reservas = insts.flatMap((i) => reservasDeHueco(i));
    if (!reservas.length) return true;
    const ok = await confirm({
      title: "Esta sesión tiene reservas de clientes",
      description: `${
        reservas.length > 1
          ? `Hay ${reservas.length} clientes que reservaron esta sesión desde la app.`
          : "Un cliente reservó esta sesión desde la app."
      } Si editas la sesión, sus reservas se cancelarán por parte del centro y se les avisará.`,
      confirmText: "Continuar",
      cancelText: "Cancelar",
      destructive: false,
    });
    if (!ok) return false;
    const ids = reservas.map((r) => r.id);
    const idSet = new Set(ids);
    qc.setQueriesData<Reserva[]>({ queryKey: ["sessions-range"] }, (old) => old?.filter((r) => !idSet.has(r.id)));
    void (async () => {
      try {
        await notificarCanceladas({ data: { sessionIds: ids } });
      } catch {
        /* el aviso es best-effort */
      }
      const { error } = await supabase.from("sessions").delete().in("id", ids);
      if (error) toast.error(error.message);
      qc.invalidateQueries({ queryKey: ["sessions-range"] });
      qc.invalidateQueries({ queryKey: ["sessions"] });
      qc.invalidateQueries({ queryKey: ["notificaciones-pendientes"] });
    })();
    return true;
  }

  const cancelarReserva = useMutation({
    mutationFn: async (sessionId: string) => {
      let claves: string[] = [];
      try {
        claves = (await notificarCanceladas({ data: { sessionIds: [sessionId] } }))?.claves ?? [];
      } catch {
        /* la cancelación es válida aunque falle el aviso */
      }
      const { error } = await supabase
        .from("sessions")
        .delete()
        .eq("id", sessionId);
      if (error) throw error;
      if (claves.length) void ofrecerPlazasLiberadas({ data: { claves } }).catch(() => {});
    },
    onSuccess: () => {
      invalidate();
      qc.invalidateQueries({ queryKey: ["sessions"] });
      qc.invalidateQueries({ queryKey: ["hueco-panel"] });
      qc.invalidateQueries({ queryKey: ["client_bonos"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  async function savePanelHueco(inst: SlotInstance, draft: HuecoPanelDraft): Promise<boolean> {
    const serviceChanged = draft.servicioSlug !== inst.servicio_slug;
    const timeOrTrainerChanged =
      hhmm(inst.hora_inicio) !== draft.horaInicio ||
      hhmm(inst.hora_fin) !== draft.horaFin ||
      (inst.trainer_id ?? null) !== draft.trainerId ||
      serviceChanged;
    if (timeOrTrainerChanged && !(await confirmarEdicionReservadas([inst]))) return false;
    const { error } = await supabase.from("service_slot_instances").update({
      hora_inicio: `${draft.horaInicio}:00`,
      hora_fin: `${draft.horaFin}:00`,
      trainer_id: draft.trainerId,
      servicio_slug: draft.servicioSlug,
      capacidad: capacidadDeServicio(servicios, draft.servicioSlug),
    }).eq("id", inst.id);
    if (error) {
      toast.error(error.message);
      return false;
    }
    const { data: savedRows, error: readError } = await supabase.from("sessions").select("*").eq("slot_instance_id", inst.id);
    if (readError) return toast.error(readError.message), false;
    let activeReservations: Session[];
    try {
      const base = { ...(savedRows?.[0] ?? {}), fecha: inst.fecha, slot_instance_id: inst.id, ocupacion: 1, recurrencia_id: null } as Session;
      activeReservations = (await saveSessionClients(qc, (savedRows ?? []) as Session[], draft, base)).filter((row) => row.estado !== "cancelada");
    } catch (error) { return toast.error(error instanceof Error ? error.message : "No se pudo guardar"), false; }
    if (activeReservations.length && !timeOrTrainerChanged) {
      const nextEstado = draft.estado;
      const { error: sessionError } = await supabase.from("sessions").update({
        estado: nextEstado,
        por_confirmar: draft.estado === "reservada" && draft.porConfirmar,
        hora_inicio: `${draft.horaInicio}:00`,
        hora_fin: `${draft.horaFin}:00`,
        trainer_id: draft.trainerId,
        servicio_slug: draft.servicioSlug,
        incidencia: draft.notas || null,
      }).in("id", activeReservations.map((reservation) => reservation.id));
      if (!sessionError) {
        const esFila = (r: Session) => draft.pruebaSessionIds.includes(r.id) || (!!r.client_id && draft.pruebaClientIds.includes(r.client_id));
        const pruebaIds = activeReservations.filter(esFila).map((r) => r.id);
        const normalIds = activeReservations.filter((r) => !esFila(r)).map((r) => r.id);
        if (pruebaIds.length) await supabase.from("sessions").update({ tipo: "prueba" } as any).in("id", pruebaIds);
        if (normalIds.length) await supabase.from("sessions").update({ tipo: null } as any).in("id", normalIds);
      }
      if (sessionError) {
        toast.error(sessionError.message);
        return false;
      }
    }
    // Marcas de "No contabilizar" hechas en el panel antes de guardar.
    for (const [sessionId, value] of Object.entries(draft.noContabilizar ?? {})) {
      await supabase.from("sessions").update({ no_contabilizar: value } as any).eq("id", sessionId);
    }
    const saveQueue = async () => {
      await saveQueueDraft(draft.queueClientIds ?? [], { clave: `hueco|${inst.id}` });
      void qc.invalidateQueries({ queryKey: ["reserva-cola-dia"] });
      void qc.invalidateQueries({ queryKey: ["reserva-cola-range"] });
    };
    if (draft.repeatWeeks > 0) {
      const candidates = Array.from({ length: draft.repeatWeeks }, (_, index) => {
        const fecha = new Date(`${inst.fecha}T00:00:00`);
        fecha.setDate(fecha.getDate() + (index + 1) * 7);
        return {
          service_slot_id: inst.service_slot_id,
          servicio_slug: draft.servicioSlug,
          fecha: ymdLocal(fecha),
          hora_inicio: `${draft.horaInicio}:00`,
          hora_fin: `${draft.horaFin}:00`,
          capacidad: capacidadDeServicio(servicios, draft.servicioSlug),
          trainer_id: null,
          activo: true,
          origen: "vista",
        };
      });
      const { data: existing, error: repeatReadError } = inst.service_slot_id
        ? await supabase.from("service_slot_instances").select("service_slot_id,fecha").eq("service_slot_id", inst.service_slot_id).in("fecha", candidates.map((row) => row.fecha))
        : { data: [], error: null };
      if (repeatReadError) return toast.error(repeatReadError.message), false;
      const inserts = missingSlotRepetitions(candidates, existing ?? []);
      if (inserts.length) {
        const { error: repeatError } = await supabase.from("service_slot_instances").insert(inserts);
        if (repeatError) return toast.error(repeatError.message), false;
      }
      await saveQueue();
      invalidate();
      toast.success(inserts.length ? `Sesión actualizada (+${inserts.length} repeticiones)` : "Sesión actualizada (sin repeticiones nuevas)");
      return true;
    }
    await saveQueue();
    invalidate();
    toast.success(draft.repeatWeeks ? `Sesión actualizada (+${draft.repeatWeeks} repeticiones)` : "Sesión actualizada");
    return true;
  }

  async function deletePanelHueco(inst: SlotInstance) {
    const { data: rows, error: readError } = await supabase.from("sessions").select("*").eq("slot_instance_id", inst.id);
    if (readError) return toast.error(readError.message);
    const online = (rows ?? []).filter((r) => isSelfBooking(r) && r.estado !== "cancelada");
    const { data: queue, error: queueError } = await supabase.from("reserva_cola").select("id").eq("clave", `hueco|${inst.id}`).in("estado", ["en_cola", "ofrecida"]);
    if (queueError) return toast.error(queueError.message);
    const hasQueue = !!queue?.length;
    let motivo = "";
    const ok = await confirm({ title: "¿Eliminar sesión?", description: online.length || hasQueue ? "La sesión se eliminará de Reservas y se avisará a los clientes, incluidos los pendientes de confirmar, con el motivo." : "La sesión se eliminará de Reservas.", confirmText: "Eliminar", textInput: hasQueue || requiresDeletionReason(online) ? { label: "Motivo de la eliminación", required: true, onConfirm: (value) => { motivo = value.trim(); } } : undefined });
    if (!ok) return;
    if (hasQueue) {
      try { await deleteSlotSession({ data: { slotInstanceId: inst.id, motivo } }); }
      catch (error) { return toast.error(error instanceof Error ? error.message : "No se pudo eliminar la sesión"); }
      setReservasDe(null);
      invalidate();
      toast.success("Sesión eliminada");
      return;
    }
    if (online.length) {
      try {
        await notificarCanceladas({ data: { sessionIds: online.map((r) => r.id), motivo, origen: "centro" } });
        const { error } = await supabase.from("sessions").delete().in("id", online.map((r) => r.id));
        if (error) throw error;
      } catch (error) { return toast.error(error instanceof Error ? error.message : "No se pudo cancelar la reserva"); }
    }
    const { error } = await supabase.from("service_slot_instances").delete().eq("id", inst.id);
    if (error) return toast.error(error.message);
    setReservasDe(null);
    invalidate();
    toast.success("Sesión eliminada");
  }

  const eliminarSemana = useMutation({
    mutationFn: async () => {
      const ids = visibles.filter((i) => !lockedSet.has(i.id)).map((i) => i.id);
      if (!ids.length) throw new Error("No hay huecos propagados que eliminar");
      const { error } = await supabase.from("service_slot_instances").delete().in("id", ids);
      if (error) throw error;
      return ids.length;
    },
    onSuccess: (n) => {
      invalidate();
      toast.success(`${n} huecos eliminados`);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const create = useMutation({
    mutationFn: async (p: { fecha: string; inicio: string; fin: string; slug: string }) => {
      const { error } = await supabase.from("service_slot_instances").insert([
        {
          service_slot_id: null,
          servicio_slug: p.slug,
          fecha: p.fecha,
          hora_inicio: p.inicio,
          hora_fin: p.fin,
          capacidad: capacidadDeServicio(servicios, p.slug),
          origen: "vista",
        },
      ]);
      if (error) throw error;
    },
    onSuccess: () => { invalidate(); setPending(null); toast.success("Hueco añadido"); },
    onError: (e: Error) => toast.error(e.message),
  });

  const moveMany = useMutation({
    onMutate: (updates: { id: string; fecha: string; hora_inicio: string; hora_fin: string }[]) => {
      const byId = new Map(updates.map((u) => [u.id, u]));
      qc.setQueriesData<SlotInstance[]>({ queryKey: ["service_slot_instances"] }, (old) =>
        old?.map((s) => {
          const u = byId.get(s.id);
          return u ? { ...s, fecha: u.fecha, hora_inicio: u.hora_inicio, hora_fin: u.hora_fin } : s;
        }),
      );
    },
    mutationFn: async (updates: { id: string; fecha: string; hora_inicio: string; hora_fin: string }[]) => {
      for (const u of updates) {
        const { error } = await supabase
          .from("service_slot_instances")
          .update({ fecha: u.fecha, hora_inicio: u.hora_inicio, hora_fin: u.hora_fin })
          .eq("id", u.id);
        if (error) throw error;
      }
    },
    onSuccess: () => invalidate(),
    onError: (e: Error) => { invalidate(); toast.error(e.message); },
  });

  const ordenDias = useMemo(() => [...fechaPorDia.keys()], [fechaPorDia]);

  async function moveSelection(deltaDias: number, deltaMin: number, ids: string[]): Promise<boolean> {
    if (!deltaDias && !deltaMin) return true;
    const orden = view === "dia" ? ordenDias : [1, 2, 3, 4, 5, 6, 0];
    const conReserva = ids.filter((id) => lockedSet.has(id)).map((id) => instById.get(id)).filter((i): i is SlotInstance => !!i);
    if (conReserva.length && !(await confirmarEdicionReservadas(conReserva))) return false;
    const updates = ids
      .map((id) => instById.get(id))
      .filter((i): i is SlotInstance => !!i)
      .map((i) => {
        const idx = orden.indexOf(dowOf(i.fecha));
        const nextIdx = Math.max(0, Math.min(orden.length - 1, idx + deltaDias));
        const fecha = fechaPorDia.get(orden[nextIdx] ?? dowOf(i.fecha)) ?? i.fecha;
        return {
          id: i.id,
          fecha,
          hora_inicio: toTime(toMin(i.hora_inicio) + deltaMin),
          hora_fin: toTime(toMin(i.hora_fin) + deltaMin),
        };
      });
    if (updates.length) moveMany.mutate(updates);
    return true;
  }

  async function resizeInstance(id: string, deltaMin: number): Promise<boolean> {
    const i = instById.get(id);
    if (!i || !deltaMin) return true;
    if (lockedSet.has(id) && !(await confirmarEdicionReservadas([i]))) return false;
    moveMany.mutate([{ id: i.id, fecha: i.fecha, hora_inicio: i.hora_inicio, hora_fin: toTime(toMin(i.hora_fin) + deltaMin) }]);
    return true;
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 border-b bg-card px-3 py-2 text-xs">
        <div />
        <div className="flex items-center justify-center gap-1">
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            onClick={() => onNavigate?.(view === "dia" ? -1 : -7)}
          >
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            onClick={() => onNavigate?.(view === "dia" ? 1 : 7)}
          >
            <ChevronRight className="h-4 w-4" />
          </Button>
          <div className="font-display text-base font-semibold capitalize">{label}</div>
        </div>

        <div className="flex justify-end">
          <Button
            size="sm"
            variant="outline"
            className="h-8 gap-1.5 text-destructive"
            disabled={eliminarSemana.isPending}
            onClick={async () => {
              const ok = await confirm({
                title: view === "dia" ? "Eliminar huecos del día" : "Eliminar huecos de la semana",
                description:
                  "Se eliminarán los huecos propagados visibles. Los huecos con reservas se mantienen.",
                confirmText: "Eliminar",
              });
              if (ok) eliminarSemana.mutate();
            }}
          >
            <Trash2 className="h-3.5 w-3.5" />
            {view === "dia" ? "Eliminar día propagado" : "Eliminar semana propagada"}
          </Button>
        </div>
      </div>
      <div className="min-h-0 flex-1">
        <SlotsWeekGrid
          slots={asSlots}
          dias={dias}
          nombreServicio={nombreServicio}
          editable
          lockedIds={lockedIds}
          lockedMark="reservado"
          onMoveSelection={moveSelection}
          onResize={resizeInstance}
          onCreate={(dia, inicio, fin) => {
            const fecha = fechaPorDia.get(dia);
            if (!fecha) return;
            const slug = servicioSlug || paintServicioSlug || "";
            if (slug) create.mutate({ fecha, inicio, fin, slug });
            else setPending({ fecha, inicio, fin, slug: servicios[0]?.slug ?? "" });
          }}
          onSelect={(s) => {
            const inst = instById.get(s.id);
            if (!inst) return;
            setReservasDe(inst);
          }}
        />
      </div>

      {/* Nuevo hueco */}
      <Dialog open={!!pending} onOpenChange={(o) => !o && setPending(null)}>
        <DialogContent
          className="sm:max-w-sm"
          onKeyDown={enterToSave(() => pending?.slug && create.mutate(pending))}
        >
          <DialogHeader>
            <DialogTitle>Nuevo hueco</DialogTitle>
          </DialogHeader>
          {pending && (
            <div className="space-y-3">
               <p className="text-sm text-muted-foreground">{formatDateShort(pending.fecha)}</p>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label>Hora de inicio</Label>
                  <Input
                    type="time"
                    value={hhmm(pending.inicio)}
                    onChange={(e) => setPending({ ...pending, inicio: e.target.value })}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Hora de fin</Label>
                  <Input
                    type="time"
                    value={hhmm(pending.fin)}
                    onChange={(e) => setPending({ ...pending, fin: e.target.value })}
                  />
                </div>
              </div>
              <FueraHorarioAviso
                show={isOutsideOpening(pending.fecha, pending.inicio, pending.fin, horario, specialsMap)}
              />
              <div className="space-y-1.5">
                <Label>Servicio</Label>
                <Select value={pending.slug} onValueChange={(v) => setPending({ ...pending, slug: v })}>
                  <SelectTrigger><SelectValue placeholder="Selecciona un servicio" /></SelectTrigger>
                  <SelectContent>
                    {servicios.map((s) => (
                      <SelectItem key={s.id} value={s.slug}>{s.nombre}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          )}
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setPending(null)}>Cancelar</Button>
            <Button disabled={!pending?.slug} onClick={() => pending && create.mutate(pending)}>Crear</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Panel del hueco */}
      <HuecoPanel
        inst={reservasDe}
        queueKey={reservasDe ? `hueco|${reservasDe.id}` : null}
        servicioNombre={reservasDe ? nombreServicio(reservasDe.servicio_slug) : ""}
        color={reservasDe ? (servicioColor(reservasDe.servicio_slug) ?? "#888888") : "#888888"}
        trainerNombre={reservasDe?.trainer_id ? (trainers.find((t) => t.id === reservasDe.trainer_id)?.nombre ?? null) : null}
        trainers={trainers}
        servicios={servicios}
        reservas={reservasDe ? reservasDeHueco(reservasDe).map((r) => ({ ...r, online: isSelfBooking(r), prueba: (r as any).tipo === "prueba" })) : []}
        estadoInicial={(reservasDe && reservasDeHueco(reservasDe)[0]?.estado as any) ?? "reservada"}
        porConfirmarInicial={false}
        onClose={() => setReservasDe(null)}
        onSave={(draft) => reservasDe ? savePanelHueco(reservasDe, draft) : false}
        onDelete={() => { if (reservasDe) void deletePanelHueco(reservasDe); }}
      />
      {confirmDialog}
    </div>
  );
}
