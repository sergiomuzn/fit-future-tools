import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { MoreHorizontal, UserMinus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { ClientPicker } from "@/components/clients/client-picker";
import { centroApuntarCola, centroQuitarCola } from "@/lib/cola-espera.functions";

/** Saved session the centre queues clients on: its queue key, or its row for manual sessions. */
export type QueueTarget = { clave?: string | null; sessionId?: string | null };

const QUEUE_QUERY_KEYS = ["hueco-panel", "session-editor-queue", "reserva-cola-dia", "reserva-cola-range", "agenda-booking-details", "sessions", "sessions-range", "notificaciones"];

function useRefreshQueue() {
  const qc = useQueryClient();
  return () => { for (const key of QUEUE_QUERY_KEYS) void qc.invalidateQueries({ queryKey: [key] }); };
}

/** Immediate, like the client joining from the app: queue entries are never part of the Save draft. */
export function QueueAddClient({ target, servicioSlug }: { target: QueueTarget | null; servicioSlug?: string }) {
  const add = useServerFn(centroApuntarCola);
  const refresh = useRefreshQueue();
  const [resetKey, setResetKey] = useState(0);
  const [busy, setBusy] = useState(false);
  if (!target || (!target.clave && !target.sessionId)) {
    return <p className="text-xs text-muted-foreground">Guarda la sesión para poder añadir clientes a la cola.</p>;
  }
  async function onPick(clientId: string | null) {
    if (!clientId || busy) return;
    setBusy(true);
    try {
      const result = await add({ data: { clave: target?.clave ?? null, sessionId: target?.sessionId ?? null, clientId } });
      toast.success(`Cliente añadido a la cola, posición ${result.posicion}º`);
      refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "No se pudo añadir a la cola");
    } finally {
      setBusy(false);
      setResetKey((k) => k + 1);
    }
  }
  return (
    <div className="space-y-1" aria-busy={busy}>
      <span className="text-[10px] font-bold uppercase text-muted-foreground">Añadir cliente a la cola</span>
      <p className="text-xs text-muted-foreground">Se añade al momento, sin pulsar Guardar.</p>
      <ClientPicker key={resetKey} value={null} hideClearButton {...(servicioSlug ? { servicioSlug } : {})} onChange={(clientId) => void onPick(clientId)} />
    </div>
  );
}

export function QueueRemoveMenu({ colaId, nombre }: { colaId: string; nombre: string }) {
  const remove = useServerFn(centroQuitarCola);
  const refresh = useRefreshQueue();
  const [busy, setBusy] = useState(false);
  async function quitar() {
    if (busy) return;
    setBusy(true);
    try {
      await remove({ data: { colaId } });
      toast.success(`${nombre} ya no está en la cola`);
      refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "No se pudo quitar de la cola");
    } finally {
      setBusy(false);
    }
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="ghost" size="icon" className="h-8 w-8 shrink-0" disabled={busy} aria-label={`Opciones de ${nombre} en cola`} title="Opciones del cliente"><MoreHorizontal className="h-4 w-4" /></Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => void quitar()}><UserMinus />Quitar de la cola</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
